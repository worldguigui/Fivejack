package com.fivedragon.online;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.application.GameViewFactory;
import com.fivedragon.application.view.GameView;
import com.fivedragon.db.RecordDao;
import com.fivedragon.db.GameRecord;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.DealerChoice;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.RandomShuffler;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.settlement.PayoutPolicy;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

/**
 * 房间服务：房间状态机 + 对局驱动 + 断线宽限 + 结算落库。
 *
 * <p>并发模型：每个房间一个监视器锁（synchronized on Room），房间之间互不阻塞；
 * 定时清扫线程只负责节奏性动作（按人超时、庄家自动步进、离线宽限），所有状态变更
 * 都先拿房间锁。推送经 {@link SessionRegistry}，会话已并发安全。</p>
 */
@Service
public class RoomService {

    private static final Logger log = LoggerFactory.getLogger(RoomService.class);

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String ROOM_ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final long REFILL_BALANCE = 5000;
    private static final long MIN_BET_BALANCE = 100;

    private final UserDao userDao;
    private final RecordDao recordDao;
    private final SessionRegistry registry;
    private final ObjectMapper mapper;
    private final GameViewFactory viewFactory = new GameViewFactory();

    private final Map<String, Room> rooms = new ConcurrentHashMap<>();
    private final Map<String, String> membership = new ConcurrentHashMap<>();

    private final ScheduledExecutorService sweeper =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "room-sweeper");
                t.setDaemon(true);
                return t;
            });

    public RoomService(UserDao userDao, RecordDao recordDao, SessionRegistry registry,
                       ObjectMapper mapper) {
        this.userDao = userDao;
        this.recordDao = recordDao;
        this.registry = registry;
        this.mapper = mapper;
        sweeper.scheduleWithFixedDelay(this::sweepSafely, 500, 500, TimeUnit.MILLISECONDS);
    }

    // ------------------------------------------------------------------
    // 房间生命周期（由 WS 消息触发，均以房间锁保护）
    // ------------------------------------------------------------------

    /** 创建房间：创建者自动入座为玩家并成为房主。 */
    public RoomView createRoom(UserRecord user, boolean allowHumanDealer, int handCount) {
        if (membership.containsKey(user.uid())) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "已在其他房间中，请先退出");
        }
        int hands = requireValidHands(handCount);
        synchronized (roomCreateLock) {
            Room room = new Room(generateRoomId(), user.uid(), allowHumanDealer,
                    System.currentTimeMillis());
            room.seats().add(new Seat(user.uid(), user.nickname(),
                    TableConfig.SeatRole.PLAYER, hands, user.balance()));
            rooms.put(room.roomId(), room);
            membership.put(user.uid(), room.roomId());
            broadcastRoom(room);
            return roomView(room);
        }
    }

    /** 房号生成互斥锁（避免并发撞号）。 */
    private final Object roomCreateLock = new Object();

    /** 凭房号加入房间（对局进行中不可加入；庄家位需开启且空缺）。 */
    public RoomView joinRoom(UserRecord user, String roomId, TableConfig.SeatRole role,
                             int handCount) {
        if (membership.containsKey(user.uid())) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "已在其他房间中，请先退出");
        }
        Room room = rooms.get(roomId);
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "房间不存在或已解散: " + roomId);
        }
        synchronized (room) {
            if (room.status() == Room.Status.PLAYING) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "对局进行中，无法加入");
            }
            if (room.seats().size() >= Room.MAX_SEATS) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "房间已满（5 人）");
            }
            int hands = role == TableConfig.SeatRole.DEALER ? 0 : requireValidHands(handCount);
            if (role == TableConfig.SeatRole.DEALER) {
                if (!room.isAllowHumanDealer()) {
                    throw new GameRuleException(GameRuleException.INVALID_ACTION, "该房间未开启庄家位");
                }
                if (room.dealerSeat() != null) {
                    throw new GameRuleException(GameRuleException.INVALID_ACTION, "庄家位已被占用");
                }
            } else if (room.playerSeats().size() >= (room.isAllowHumanDealer() ? 4 : 5)) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "玩家座位已满");
            }
            room.seats().add(new Seat(user.uid(), user.nickname(), role, hands,
                    role == TableConfig.SeatRole.DEALER ? 0 : user.balance()));
            membership.put(user.uid(), room.roomId());
            broadcastRoom(room);
            return roomView(room);
        }
    }

    /** 主动退出：局内视为断线（座位保留至本局结算），局间立即移出。 */
    public void leave(UserRecord user) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            return;
        }
        synchronized (room) {
            Seat seat = room.seatOf(user.uid());
            if (seat == null) {
                return;
            }
            if (room.status() == Room.Status.PLAYING) {
                seat.setOnline(false);
                broadcastRoom(room);
                return;
            }
            removeSeat(room, seat);
            broadcastRoom(room);
        }
    }

    /** 修改自己的手牌组数偏好（仅等待/结算阶段）。 */
    public RoomView setHands(UserRecord user, int handCount) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "不在房间中");
        }
        synchronized (room) {
            if (room.status() == Room.Status.PLAYING) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "对局中不能修改手牌组数");
            }
            Seat seat = room.seatOf(user.uid());
            if (seat == null || seat.role() != TableConfig.SeatRole.PLAYER) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "只有玩家可以设置手牌组数");
            }
            seat.setHandCount(requireValidHands(handCount));
            broadcastRoom(room);
            return roomView(room);
        }
    }

    /** 房主开局 / 再来一局（等待、结算阶段均可发起）。 */
    public RoomView startRound(UserRecord user) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "不在房间中");
        }
        synchronized (room) {
            if (!room.hostUid().equals(user.uid())) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "只有房主可以开局");
            }
            if (room.status() == Room.Status.PLAYING) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "对局尚未结束");
            }
            startRoundInternal(room);
            return roomView(room);
        }
    }

    // ------------------------------------------------------------------
    // 对局操作
    // ------------------------------------------------------------------

    public void action(UserRecord user, String handId, String actionType) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "不在房间中");
        }
        synchronized (room) {
            Game game = requireGame(room);
            if (!"HIT".equals(actionType) && !"STAND".equals(actionType)) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION,
                        "未知操作类型: " + actionType);
            }
            List<GameEvent> produced = "HIT".equals(actionType)
                    ? room.engine().playerHit(user.uid(), handId)
                    : room.engine().playerStand(user.uid(), handId);
            fanout(room, produced);
            if (game.phase() == GamePhase.SETTLED) {
                settle(room);
            }
        }
    }

    /** 人类庄家的第四轮决策；超时后由系统庄接管，提交会被拒绝。 */
    public void dealerChoice(UserRecord user, String choice) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "不在房间中");
        }
        synchronized (room) {
            Game game = requireGame(room);
            if (game.humanDealerId() == null || !game.humanDealerId().equals(user.uid())) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "你不是本桌庄家");
            }
            if (game.phase() != GamePhase.DEALER_TURN) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "当前不是庄家回合");
            }
            if (room.dealerDeadlineMs() > 0 && System.currentTimeMillis() > room.dealerDeadlineMs()) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "庄家决策已超时，由系统接管");
            }
            DealerChoice resolved = "HIT".equals(choice) ? DealerChoice.HIT
                    : "STAND".equals(choice) ? DealerChoice.STAND : null;
            if (resolved == null) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "未知庄家决策: " + choice);
            }
            GameEngine.DealerStepResult result = room.engine().dealerStep(resolved);
            fanout(room, result.events());
            if (result.dealerDone()) {
                settle(room);
            }
        }
    }

    // ------------------------------------------------------------------
    // 连接事件（重连 / 断线）
    // ------------------------------------------------------------------

    /** WS 建立后调用：在房间内则恢复在线并补发全量快照。 */
    public void onConnected(UserRecord user) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            return;
        }
        synchronized (room) {
            Seat seat = room.seatOf(user.uid());
            if (seat == null) {
                return;
            }
            seat.setOnline(true);
            broadcastRoom(room);
            if (room.engine() != null) {
                sendFullGameView(room, user.uid());
            }
        }
    }

    /** WS 断开后调用：标记离线；宽限内的重连由 onConnected 恢复。 */
    public void onDisconnected(String uid) {
        Room room = locateRoom(uid);
        if (room == null) {
            return;
        }
        synchronized (room) {
            Seat seat = room.seatOf(uid);
            if (seat == null) {
                return;
            }
            seat.setOnline(false);
            broadcastRoom(room);
        }
    }

    /** 供匹配服务组桌：按座位直接建房并立即开局（跳过房主校验）。 */
    public Room createSystemRoom(List<Seat> seats, boolean allowHumanDealer) {
        String hostUid = seats.get(0).uid();
        Room room = new Room(generateRoomId(), hostUid, allowHumanDealer,
                System.currentTimeMillis());
        room.seats().addAll(seats);
        for (Seat seat : seats) {
            membership.put(seat.uid(), room.roomId());
        }
        rooms.put(room.roomId(), room);
        synchronized (room) {
            broadcastRoom(room);
            startRoundInternal(room);
        }
        return room;
    }

    // ------------------------------------------------------------------
    // 清扫：按人超时、庄家自动步进、离线宽限（全部先拿房间锁）
    // ------------------------------------------------------------------

    private void sweepSafely() {
        try {
            sweep();
        } catch (Exception e) {
            log.warn("清扫异常", e);
        }
    }

    /** 包内可见：测试直接驱动清扫（绕过定时线程）。 */
    void sweep() {
        long now = System.currentTimeMillis();
        for (Room room : rooms.values()) {
            synchronized (room) {
                sweepRoom(room, now);
            }
        }
    }

    private void sweepRoom(Room room, long now) {
        Game game = room.engine() == null ? null : room.engine().game();

        // 1) 第三轮按人超时（在线与否都照常执行——断线照常超时规则）
        if (game != null && game.phase() == GamePhase.OPERATION) {
            for (Seat seat : room.playerSeats()) {
                Long deadline = game.playerDeadline(seat.uid());
                if (deadline != null && now >= deadline) {
                    List<GameEvent> produced = room.engine().forcePlayerTimeout(seat.uid());
                    fanout(room, produced);
                }
            }
            game = room.engine().game();
        }

        // 2) 庄家回合：盖戳 + 自动步进（系统庄立即步进；人类庄超时后由 AI 接管）
        if (game != null && game.phase() == GamePhase.DEALER_TURN) {
            if (room.dealerDeadlineMs() == 0) {
                room.stampDealerDeadline(now + room.operationSeconds() * 1000L);
            }
            boolean humanDealer = game.humanDealerId() != null;
            boolean dealerAuto = !humanDealer || now >= room.dealerDeadlineMs();
            if (dealerAuto && now - room.lastDealerStepMs() >= Room.DEALER_STEP_INTERVAL_MS) {
                GameEngine.DealerStepResult result = room.engine().dealerStep();
                room.setLastDealerStepMs(now);
                fanout(room, result.events());
                if (result.dealerDone()) {
                    settle(room);
                    return;
                }
            }
        }

        // 3) 离线宽限：局间（等待/结算）断线超过宽限期移出；局内保留至结算
        boolean seatRemoved = false;
        for (Seat seat : new ArrayList<>(room.seats())) {
            if (!seat.isOnline() && seat.offlineSinceMs() > 0
                    && room.status() != Room.Status.PLAYING
                    && now - seat.offlineSinceMs() > Room.OFFLINE_GRACE_MS) {
                removeSeat(room, seat);
                seatRemoved = true;
            }
        }
        if (seatRemoved) {
            broadcastRoom(room);
        }
    }

    // ------------------------------------------------------------------
    // 内部流转
    // ------------------------------------------------------------------

    /** 开局（等待/结算阶段）：读库取余额、缺注补齐、构建引擎并全员推快照。 */
    private void startRoundInternal(Room room) {
        List<Seat> players = room.playerSeats();
        if (players.isEmpty()) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "至少需要一名玩家才能开局");
        }

        List<TableConfig.SeatConfig> seatConfigs = new ArrayList<>();
        room.balancesBefore().clear();
        for (Seat seat : players) {
            UserRecord fresh = userDao.findByUid(seat.uid()).orElse(null);
            long balance = fresh != null ? fresh.balance() : REFILL_BALANCE;
            if (balance < MIN_BET_BALANCE) {
                balance = REFILL_BALANCE; // 余额不足一注：自动补充（9.6）
                userDao.updateBalance(seat.uid(), balance);
            }
            seat.setBalance(balance);
            // 局前余额在扣底注前记录，保证战绩净盈亏含本金（镜像战绩一致）
            room.balancesBefore().put(seat.uid(), balance);
            seatConfigs.add(new TableConfig.SeatConfig(seat.uid(), seat.nickname(),
                    TableConfig.SeatRole.PLAYER, seat.handCount(), balance));
        }
        Seat dealer = room.dealerSeat();
        if (room.isAllowHumanDealer() && dealer != null) {
            seatConfigs.add(new TableConfig.SeatConfig(dealer.uid(), dealer.nickname(),
                    TableConfig.SeatRole.DEALER, 0, 0));
        }

        GameEngine engine = new GameEngine(Rules.defaults(), new RandomShuffler(),
                new PayoutPolicy(), new ThresholdDealerAi(), System::currentTimeMillis);
        engine.startTable(new TableConfig(room.baseBet(), room.operationSeconds(), seatConfigs));

        // 底注已在引擎内扣除：把扣除后的余额同步回座位（结算时再落库）。
        for (Seat seat : players) {
            engine.game().players().stream()
                    .filter(p -> p.id().equals(seat.uid())).findFirst()
                    .ifPresent(p -> seat.setBalance(p.balance()));
        }

        room.setEngine(engine);
        room.incrementRound();
        room.setStatus(Room.Status.PLAYING);
        room.cursors().clear();
        for (Seat seat : players) {
            room.cursors().put(seat.uid(), 0L);
        }
        if (dealer != null && room.isAllowHumanDealer()) {
            room.cursors().put(dealer.uid(), 0L);
        }

        broadcastRoom(room);
        for (Seat seat : room.seats()) {
            if (seat.isOnline()) {
                sendFullGameView(room, seat.uid());
            }
        }
    }

    /** 本局结算：落余额、写战绩、广播房间视图。 */
    private void settle(Room room) {
        if (room.status() != Room.Status.PLAYING) {
            return;
        }
        Game game = room.engine().game();
        long now = System.currentTimeMillis();
        long playerNetSum = 0;
        for (Seat seat : room.playerSeats()) {
            var player = game.players().stream()
                    .filter(p -> p.id().equals(seat.uid())).findFirst().orElse(null);
            if (player == null) {
                continue;
            }
            long balanceAfter = player.balance();
            long net = balanceAfter - room.balancesBefore().getOrDefault(seat.uid(), balanceAfter);
            playerNetSum += net;
            userDao.updateBalance(seat.uid(), balanceAfter);
            seat.setBalance(balanceAfter);
            recordDao.insert(new GameRecord(0, seat.uid(), game.gameId(), room.roomId(),
                    "PLAYER", seat.handCount(), net, balanceAfter, now));
        }
        Seat dealer = room.dealerSeat();
        if (dealer != null) {
            recordDao.insert(new GameRecord(0, dealer.uid(), game.gameId(), room.roomId(),
                    "DEALER", 0, -playerNetSum, dealer.balance(), now));
        }
        room.setStatus(Room.Status.SETTLED);
        broadcastRoom(room);
        fanout(room, List.of());
    }

    /** 移出座位（含房主转移与空房销毁）。 */
    private void removeSeat(Room room, Seat seat) {
        room.seats().remove(seat);
        membership.remove(seat.uid(), room.roomId());
        room.cursors().remove(seat.uid());
        if (room.seats().isEmpty()) {
            rooms.remove(room.roomId());
            return;
        }
        if (room.hostUid().equals(seat.uid())) {
            room.setHostUid(room.seats().get(0).uid()); // 房主转移给最早加入的座位
        }
    }

    private Room locateRoom(String uid) {
        String roomId = membership.get(uid);
        return roomId == null ? null : rooms.get(roomId);
    }

    /** 包内可见：测试取房间内部状态用。 */
    Room roomOf(String uid) {
        return locateRoom(uid);
    }

    /** 包内可见：测试取房间视图用。 */
    RoomView roomViewOf(String uid) {
        Room room = locateRoom(uid);
        return room == null ? null : roomView(room);
    }

    private Game requireGame(Room room) {
        if (room.engine() == null || room.engine().game() == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "本局尚未开始");
        }
        if (room.status() != Room.Status.PLAYING) {
            throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "当前不在对局中");
        }
        return room.engine().game();
    }

    /** 增量推送：按每座位游标生成观察者过滤视图；首连用 {@link #sendFullGameView}。 */
    private void fanout(Room room, List<GameEvent> produced) {
        if (room.engine() == null) {
            return;
        }
        Game game = room.engine().game();
        long size = game.events().size();
        for (Seat seat : room.seats()) {
            if (!seat.isOnline()) {
                continue;
            }
            long since = room.cursors().getOrDefault(seat.uid(), 0L);
            room.cursors().put(seat.uid(), size);
            if (since >= size) {
                continue;
            }
            GameView view = viewFactory.toView(game, seat.uid(), since, System.currentTimeMillis());
            registry.send(seat.uid(), envelope("game.view", view));
        }
    }

    /** 重连/开局时的全量快照（since=0，前端按“首次接入直接构建”路径处理）。 */
    private void sendFullGameView(Room room, String uid) {
        Game game = room.engine().game();
        room.cursors().put(uid, (long) game.events().size());
        GameView view = viewFactory.toView(game, uid, 0, System.currentTimeMillis());
        registry.send(uid, envelope("game.view", view));
    }

    private void broadcastRoom(Room room) {
        RoomView view = roomView(room);
        for (Seat seat : room.seats()) {
            if (seat.isOnline()) {
                registry.send(seat.uid(), envelope("room.view", view));
            }
        }
    }

    private RoomView roomView(Room room) {
        Game game = room.engine() == null ? null : room.engine().game();
        long now = System.currentTimeMillis();
        List<SeatView> seats = new ArrayList<>();
        for (Seat seat : room.seats()) {
            Long remaining = null;
            if (game != null && room.status() == Room.Status.PLAYING
                    && game.phase() == GamePhase.OPERATION
                    && seat.role() == TableConfig.SeatRole.PLAYER) {
                Long deadline = game.playerDeadline(seat.uid());
                if (deadline != null) {
                    remaining = Math.max(0, deadline - now);
                }
            }
            seats.add(new SeatView(seat.uid(), seat.nickname(), seat.role().name(),
                    seat.handCount(), seat.isOnline(), seat.balance(), remaining));
        }
        return new RoomView(room.roomId(), room.status().name(), room.hostUid(),
                room.isAllowHumanDealer(), room.baseBet(), room.operationSeconds(), room.round(),
                game == null ? null : game.humanDealerId(), seats);
    }

    private String envelope(String type, Object data) {
        try {
            return mapper.writeValueAsString(new Envelope(type, data));
        } catch (Exception e) {
            throw new IllegalStateException("序列化推送失败: " + type, e);
        }
    }

    /** 统一推送信封：{type, data}。 */
    public record Envelope(String type, Object data) {
    }

    private int requireValidHands(int handCount) {
        Rules rules = Rules.defaults();
        if (handCount < rules.minHands() || handCount > rules.maxHands()) {
            throw new GameRuleException(GameRuleException.INVALID_HAND_COUNT,
                    "手牌组数必须在 " + rules.minHands() + "~" + rules.maxHands() + " 之间");
        }
        return handCount;
    }

    private static String generateRoomId() {
        StringBuilder sb = new StringBuilder(6);
        for (int i = 0; i < 6; i++) {
            sb.append(ROOM_ID_ALPHABET.charAt(RANDOM.nextInt(ROOM_ID_ALPHABET.length())));
        }
        return sb.toString();
    }
}
