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
import org.springframework.transaction.support.TransactionTemplate;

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
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.settlement.PayoutPolicy;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

/**
 * 房间服务：房间状态机 + 对局驱动 + 断线宽限 + 结算落库。
 *
 * <p>并发模型：每个房间一个监视器锁（synchronized on Room），房间之间互不阻塞；
 * 定时清扫线程只负责节奏性动作（按人超时、庄家自动步进、系统庄提前比点、离线宽限），
 * 所有状态变更都先拿房间锁。推送经 {@link SessionRegistry}，会话已并发安全。</p>
 *
 * <p>筹码规则（GAME_DESIGN.md §16.3）：筹码属于账号——庄家与玩家共用同一账号余额；
 * 结算直接加减、允许负数、不做支付前校验；余额 &lt; 0 禁止参与新 PVP（开局/入座/匹配），
 * = 0 放行；余额 &gt; 500 不能与系统庄对战（§16.2）。系统庄是 NPC，不入账。</p>
 *
 * <p>落库策略：每笔结算事件即时把余额绝对值写库（幂等，崩溃最多丢“尚未结算”的部分，
 * 而未结算本就没有资金变化）；局末再在单个事务里校正余额并写入战绩，保证
 * 结算记录与余额变更一致。</p>
 */
@Service
public class RoomService {

    private static final Logger log = LoggerFactory.getLogger(RoomService.class);

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String ROOM_ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    /** 与系统庄对战的玩家余额上限（§16.2 已确认）。 */
    public static final long SYSTEM_DEALER_BALANCE_CAP = 500;

    private final UserDao userDao;
    private final RecordDao recordDao;
    private final SessionRegistry registry;
    private final ObjectMapper mapper;
    private final TransactionTemplate tx;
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
                       ObjectMapper mapper, TransactionTemplate tx) {
        this.userDao = userDao;
        this.recordDao = recordDao;
        this.registry = registry;
        this.mapper = mapper;
        this.tx = tx;
        sweeper.scheduleWithFixedDelay(this::sweepSafely, 500, 500, TimeUnit.MILLISECONDS);
    }

    // ------------------------------------------------------------------
    // PVP 参与资格（GAME_DESIGN.md §16.3：结算时不校验，参与新对局时校验）
    // ------------------------------------------------------------------

    /**
     * 以 DB 最新余额重新读取账号：WS 会话持有的是连接时刻的 UserRecord 快照，
     * 任何 PVP 准入判断都不允许信任它（否则连接后转负的账号仍能凭旧正余额通过门禁）。
     */
    private UserRecord freshUser(UserRecord user) {
        return userDao.findByUid(user.uid()).orElse(user);
    }

    /** 余额 &lt; 0 禁止参与任何身份的新 PVP；= 0 放行。错误码 CHIPS_INSUFFICIENT_FOR_PVP。 */
    private static void requirePvpEligible(UserRecord user) {
        if (user.balance() < 0) {
            throw new GameRuleException(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP,
                    "余额为负（当前 " + user.balance() + "），不能参与 PVP，请先通过单人模式恢复余额");
        }
    }

    /** 系统庄桌的玩家余额上限校验（§16.2）：超过 500 不能与固定策略系统庄对战。 */
    private static void requireSystemDealerEligible(UserRecord user) {
        if (user.balance() > SYSTEM_DEALER_BALANCE_CAP) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION,
                    "余额超过 " + SYSTEM_DEALER_BALANCE_CAP + "，不能与系统庄家对战，请加入人类庄家房间");
        }
    }

    /** 该房间是否由系统庄主持（未占用的庄家位由系统庄兜底）。 */
    private static boolean isSystemDealerRoom(Room room) {
        return room.dealerSeat() == null;
    }

    // ------------------------------------------------------------------
    // 房间生命周期（由 WS 消息触发，均以房间锁保护）
    // ------------------------------------------------------------------

    /**
     * 创建房间：创建者自动入座为玩家并成为房主。准入以 DB 最新余额为准。
     * 若创建者仍有未结束的房间/对局，先回到原房间（已结算房间则释放座位后正常建房）。
     */
    public RoomView createRoom(UserRecord user, boolean allowHumanDealer, int handCount) {
        if (resumeUnfinishedRoom(user.uid())) {
            return roomViewOf(user.uid());
        }
        UserRecord fresh = freshUser(user);
        requirePvpEligible(fresh);
        // 防御并发入口：正常路径上 resumeUnfinishedRoom 已保证成员索引为空
        if (membership.containsKey(user.uid())) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "已在其他房间中，请先退出");
        }
        int hands = requireValidHands(handCount);
        synchronized (roomCreateLock) {
            Room room = new Room(generateRoomId(), user.uid(), allowHumanDealer,
                    System.currentTimeMillis());
            room.seats().add(new Seat(fresh.uid(), fresh.nickname(),
                    TableConfig.SeatRole.PLAYER, hands, fresh.balance()));
            rooms.put(room.roomId(), room);
            membership.put(user.uid(), room.roomId());
            broadcastRoom(room);
            return roomView(room);
        }
    }

    /** 房号生成互斥锁（避免并发撞号）。 */
    private final Object roomCreateLock = new Object();

    /**
     * 凭房号加入房间（对局进行中不可加入；庄家位需开启且空缺）。准入以 DB 最新余额为准。
     * 若加入者仍有未结束的房间/对局，先回到原房间（已结算房间则释放座位后正常加入）。
     */
    public RoomView joinRoom(UserRecord user, String roomId, TableConfig.SeatRole role,
                             int handCount) {
        if (resumeUnfinishedRoom(user.uid())) {
            return roomViewOf(user.uid());
        }
        UserRecord fresh = freshUser(user);
        requirePvpEligible(fresh);
        // 防御并发入口：正常路径上 resumeUnfinishedRoom 已保证成员索引为空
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
            } else {
                if (room.playerSeats().size() >= (room.isAllowHumanDealer() ? 4 : 5)) {
                    throw new GameRuleException(GameRuleException.INVALID_ACTION, "玩家座位已满");
                }
                // 仅无庄家位的房间（必然由系统庄主持）在入座时校验 500 上限；
                // 开启庄家位的房间尚待人类庄入座，开局门禁（startRoundInternal）兜底。
                if (!room.isAllowHumanDealer()) {
                    requireSystemDealerEligible(fresh);
                }
            }
            room.seats().add(new Seat(fresh.uid(), fresh.nickname(), role, hands, fresh.balance()));
            membership.put(user.uid(), room.roomId());
            broadcastRoom(room);
            return roomView(room);
        }
    }

    /** 主动退出：局内视为断线（座位保留至本局结算），局间立即移出。 */
    public void leave(UserRecord user) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            // 房间可能已被生命周期清扫销毁（匹配房保留窗口后）：同样补推一次最新余额，
            // 保证"退出即见最新筹码"，不依赖页面刷新。
            syncBalance(user.uid(), userDao.findByUid(user.uid())
                    .map(UserRecord::balance).orElse(0L));
            return;
        }
        synchronized (room) {
            Seat seat = room.seatOf(user.uid());
            if (seat == null) {
                return;
            }
            if (room.status() == Room.Status.PLAYING) {
                seat.setOnline(false);
                onSeatOffline(room, seat);
                broadcastRoom(room);
                // 局内退出同样立即同步最新账号余额（此后结算变化仍会逐笔推送）
                syncBalance(user.uid(), userDao.findByUid(user.uid())
                        .map(UserRecord::balance).orElse(0L));
                return;
            }
            removeSeat(room, seat);
            broadcastRoom(room);
            // 退出即同步最新账号余额（无需刷新页面/重新登录）
            syncBalance(user.uid(), userDao.findByUid(user.uid())
                    .map(UserRecord::balance).orElse(0L));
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
            Seat seat = room.seatOf(user.uid());
            if (seat == null || !seat.isOnline()) {
                // 断线期间不允许提交操作（§12.2）；半开连接的残留请求在此被拒。
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "连接已断开，重连后再操作");
            }
            if (!"HIT".equals(actionType) && !"STAND".equals(actionType)) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION,
                        "未知操作类型: " + actionType);
            }
            List<GameEvent> produced = "HIT".equals(actionType)
                    ? room.engine().playerHit(user.uid(), handId)
                    : room.engine().playerStand(user.uid(), handId);
            fanout(room, produced);
            persistBalanceEvents(room, produced);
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
            requireHumanDealer(room, game, user);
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
            persistBalanceEvents(room, result.events());
            if (result.dealerDone()) {
                settle(room);
            }
        }
    }

    /**
     * 人类庄家的提前比点：指定一组已结束操作、尚未结算的手牌。
     * 第三轮（玩家操作阶段）即可对已停牌手牌比点，无需等到全员结束操作或庄家回合。
     */
    public void dealerCompare(UserRecord user, String handId) {
        Room room = locateRoom(user.uid());
        if (room == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "不在房间中");
        }
        synchronized (room) {
            Game game = requireGame(room);
            requireHumanDealer(room, game, user);
            if (game.phase() == GamePhase.DEALER_TURN
                    && room.dealerDeadlineMs() > 0
                    && System.currentTimeMillis() > room.dealerDeadlineMs()) {
                throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED, "庄家决策已超时，由系统接管");
            }
            List<GameEvent> produced = room.engine().dealerCompare(handId);
            fanout(room, produced);
            persistBalanceEvents(room, produced);
        }
    }

    private static void requireHumanDealer(Room room, Game game, UserRecord user) {
        if (game.humanDealerId() == null || !game.humanDealerId().equals(user.uid())) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "你不是本桌庄家");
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

    /**
     * 所有房间入口（创建 / 加入 / 快速匹配）的"一人一座"统一准备。
     *
     * <ul>
     *   <li>仍在房间且房间<b>未结束</b>（WAITING / PLAYING）→ 恢复在线并补发快照，
     *       返回 true：调用方应停止新的入口动作，前端按推送回到自己的房间/对局；</li>
     *   <li>房间<b>已结算</b>（SETTLED）→ 主动放弃结算保留期内的座位并返回 false：
     *       保留期只是回看结算的便利窗口，任何情况下都不得阻塞用户开始下一局；</li>
     *   <li>不在房间（或成员索引残留）→ 清理残留并返回 false。</li>
     * </ul>
     *
     * <p>局内主动退出只是把座位置为离线（座位保留到本局结算），账号仍在成员索引上；
     * 再次发起入口动作时按上述规则恢复，而不是被"已在其他房间中"挡住。</p>
     *
     * @return true 表示已恢复到未结束的房间并推送快照（调用方不应再执行新入口动作）
     */
    public boolean resumeUnfinishedRoom(String uid) {
        Room room = locateRoom(uid);
        if (room == null) {
            membership.remove(uid); // 成员索引残留（房间已随生命周期清扫销毁）
            return false;
        }
        synchronized (room) {
            Seat seat = room.seatOf(uid);
            if (seat == null) {
                membership.remove(uid, room.roomId()); // 索引与座位不一致的残留
                return false;
            }
            if (room.status() == Room.Status.SETTLED) {
                // 已结束的对局：保留期不得影响下一局——主动发起新动作即释放座位（其余玩家
                // 的回看保留不受影响；座位清空时 removeSeat 会顺带销毁空房）。
                removeSeat(room, seat);
                broadcastRoom(room);
                return false;
            }
            seat.setOnline(true);
            broadcastRoom(room);
            if (room.engine() != null && room.engine().game() != null) {
                sendFullGameView(room, uid);
            }
            return true;
        }
    }

    /** WS 断开后调用：标记离线并执行断线规则（玩家自动停牌 / 庄家 AI 接管）。 */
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
            onSeatOffline(room, seat);
            broadcastRoom(room);
        }
    }

    /** 断线规则（§12.2/§12.3）：玩家 PLAYING 手牌立即自动 STAND；庄家立即由系统 AI 接管。 */
    private void onSeatOffline(Room room, Seat seat) {
        Game game = room.engine() == null ? null : room.engine().game();
        if (game == null || room.status() != Room.Status.PLAYING) {
            return;
        }
        if (seat.role() == TableConfig.SeatRole.PLAYER && game.phase() == GamePhase.OPERATION) {
            List<GameEvent> produced = room.engine().forcePlayerTimeout(seat.uid());
            fanout(room, produced);
            if (game.phase() == GamePhase.SETTLED) {
                settle(room);
            }
            return;
        }
        if (game.humanDealerId() != null && game.humanDealerId().equals(seat.uid())
                && game.phase() == GamePhase.DEALER_TURN) {
            // 庄家断线：把决策窗口截止时刻拨到当前，清扫线程随即让系统 AI 接管（§12.3）。
            room.stampDealerDeadline(System.currentTimeMillis());
        }
    }

    /** 供匹配服务组桌：按座位直接建房并立即开局（跳过房主校验）。每局独立 Room ID，结算后销毁运行时。 */
    public Room createSystemRoom(List<Seat> seats, boolean allowHumanDealer) {
        String hostUid = seats.get(0).uid();
        Room room = new Room(generateRoomId(), hostUid, allowHumanDealer,
                System.currentTimeMillis());
        room.setMatched(true);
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
    // 清扫：按人超时、庄家自动步进与提前比点、离线宽限（全部先拿房间锁）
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

        // 1) 第三轮按人超时（在线与否都照常执行——断线已在 onDisconnected 即时停牌，此处兜底）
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

        // 2) 庄家回合：盖戳 + 自动步进（系统庄立即步进；人类庄超时/断线后由 AI 接管）
        if (game != null && game.phase() == GamePhase.DEALER_TURN) {
            if (room.dealerDeadlineMs() == 0) {
                room.stampDealerDeadline(now + Room.DEALER_DECISION_SECONDS * 1000L);
            }
            boolean humanDealer = game.humanDealerId() != null;
            boolean dealerAuto = !humanDealer || now >= room.dealerDeadlineMs();
            if (dealerAuto && humanDealer && !room.isAiTakeoverLogged()) {
                room.markAiTakeoverLogged();
                log.info("人类庄超时/断线，系统 AI 接管 room={} dealer={}", room.roomId(), game.humanDealerId());
            }
            if (dealerAuto) {
                // 系统庄（或接管后的 AI）：按 §16.5 随机提前比点约一半，再逐步抽牌。
                if (!room.isAutoCompared()) {
                    room.markAutoCompared();
                    List<GameEvent> compared = room.engine().dealerAutoCompare();
                    fanout(room, compared);
                    persistBalanceEvents(room, compared);
                }
                if (now - room.lastDealerStepMs() >= Room.DEALER_STEP_INTERVAL_MS) {
                    GameEngine.DealerStepResult result = room.engine().dealerStep();
                    room.setLastDealerStepMs(now);
                    fanout(room, result.events());
                    persistBalanceEvents(room, result.events());
                    if (result.dealerDone()) {
                        settle(room);
                        return;
                    }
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

        // 4) 匹配房生命周期：结算后的保留窗口（供断线重连恢复最终结果）过后，
        //    销毁运行时房间（历史战绩已落 game_records，不受影响）。重复清理天然幂等。
        if (room.isMatched() && room.status() == Room.Status.SETTLED
                && room.settledAtMs() > 0
                && now - room.settledAtMs() > Room.SETTLED_RETENTION_MS) {
            destroyRoom(room);
        }
    }

    /** 销毁匹配房的运行时资源（房间对象 + 成员索引）；对局历史记录已持久化，不受影响。 */
    private void destroyRoom(Room room) {
        for (Seat seat : room.seats()) {
            membership.remove(seat.uid(), room.roomId());
        }
        rooms.remove(room.roomId());
        log.info("匹配房已销毁 room={} round={} settledAt={}", room.roomId(), room.round(),
                room.settledAtMs());
    }

    // ------------------------------------------------------------------
    // 内部流转
    // ------------------------------------------------------------------

    /**
     * 开局（等待/结算阶段）：读库刷新余额、剔除不具备新局资格的座位
     * （负余额任意身份；系统庄桌玩家余额超上限），构建引擎并全员推快照。
     */
    private void startRoundInternal(Room room) {
        // 资格门禁在开局时再执行一遍：上一局结算可能使余额转负或越过系统庄上限（§16.3）。
        boolean removed = false;
        for (Seat seat : new ArrayList<>(room.seats())) {
            UserRecord fresh = userDao.findByUid(seat.uid()).orElse(null);
            long balance = fresh != null ? fresh.balance() : 0;
            boolean ineligible = balance < 0
                    || (seat.role() == TableConfig.SeatRole.PLAYER && isSystemDealerRoom(room)
                            && balance > SYSTEM_DEALER_BALANCE_CAP);
            if (ineligible) {
                removeSeat(room, seat);
                notify(seat.uid(), "room.removed",
                        "余额 " + balance + " 不满足本桌参与条件，已被移出房间");
                syncBalance(seat.uid(), balance);
                removed = true;
            } else {
                seat.setBalance(balance);
            }
        }
        if (removed) {
            broadcastRoom(room);
        }

        List<Seat> players = room.playerSeats();
        if (players.isEmpty()) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "至少需要一名玩家才能开局");
        }

        List<TableConfig.SeatConfig> seatConfigs = new ArrayList<>();
        room.balancesBefore().clear();
        for (Seat seat : players) {
            room.balancesBefore().put(seat.uid(), seat.balance());
            seatConfigs.add(new TableConfig.SeatConfig(seat.uid(), seat.nickname(),
                    TableConfig.SeatRole.PLAYER, seat.handCount(), seat.balance()));
        }
        Seat dealer = room.dealerSeat();
        if (room.isAllowHumanDealer() && dealer != null) {
            room.balancesBefore().put(dealer.uid(), dealer.balance());
            seatConfigs.add(new TableConfig.SeatConfig(dealer.uid(), dealer.nickname(),
                    TableConfig.SeatRole.DEALER, 0, dealer.balance()));
        }

        GameEngine engine = new GameEngine(Rules.defaults(), new RandomShuffler(),
                new PayoutPolicy(), new ThresholdDealerAi(), System::currentTimeMillis);
        engine.startTable(new TableConfig(room.baseBet(), room.operationSeconds(), seatConfigs));

        // 开局发牌阶段即可能产生 Jack 结算：把最新余额同步回座位。
        for (Seat seat : room.seats()) {
            if (seat.role() == TableConfig.SeatRole.PLAYER) {
                engine.game().players().stream()
                        .filter(p -> p.id().equals(seat.uid())).findFirst()
                        .ifPresent(p -> seat.setBalance(p.balance()));
            }
        }

        room.setEngine(engine);
        room.setDealerDeltaPersisted(0);
        room.setAutoCompared(false);
        room.setAiTakeoverLogged(false);
        room.incrementRound();
        room.setStatus(Room.Status.PLAYING);
        room.cursors().clear();
        for (Seat seat : room.seats()) {
            room.cursors().put(seat.uid(), 0L);
        }

        broadcastRoom(room);
        // 开局阶段已发生的 Jack 结算即时落库（与局中逐笔落库同一口径）。
        persistBalanceEvents(room, engine.game().events());
        for (Seat seat : room.seats()) {
            if (seat.isOnline()) {
                sendFullGameView(room, seat.uid());
            }
        }
    }

    /**
     * 逐笔余额落库：扫描本批事件的 BalanceChanged，把受影响账号的余额绝对值幂等写库，
     * 并向对应客户端推送最新账号余额（玩家与庄家同一机制）。
     */
    private void persistBalanceEvents(Room room, List<GameEvent> produced) {
        if (room.engine() == null || produced.isEmpty()) {
            return;
        }
        Game game = room.engine().game();
        for (GameEvent event : produced) {
            if (event instanceof BalanceChanged(String playerId, long before, long after,
                                                long delta, String reason)) {
                userDao.updateBalance(playerId, after);
                Seat seat = room.seatOf(playerId);
                if (seat != null) {
                    seat.setBalance(after);
                }
                syncBalance(playerId, after);
            }
        }
        if (game.humanDealerId() != null) {
            long dealerDelta = game.dealerDelta();
            if (dealerDelta != room.dealerDeltaPersisted()) {
                Seat dealerSeat = room.dealerSeat();
                if (dealerSeat != null) {
                    long balance = room.balancesBefore().getOrDefault(dealerSeat.uid(),
                            dealerSeat.balance()) + dealerDelta;
                    userDao.updateBalance(dealerSeat.uid(), balance);
                    dealerSeat.setBalance(balance);
                    syncBalance(dealerSeat.uid(), balance);
                }
                room.setDealerDeltaPersisted(dealerDelta);
            }
        }
    }

    /** 统一余额同步：账号余额变化后向对应客户端推送服务端权威值（玩家与庄家同一机制）。 */
    private void syncBalance(String uid, long balance) {
        registry.send(uid, envelope("balance.sync", Map.of("balance", balance)));
    }

    /**
     * 本局结算：事务内校正余额并写入战绩（战绩与余额一致），广播房间视图。
     * 幂等：仅在 PLAYING 状态执行一次（进入即置 SETTLED），房间锁保证串行。
     */
    private void settle(Room room) {
        if (room.status() != Room.Status.PLAYING) {
            return;
        }
        Game game = room.engine().game();
        long now = System.currentTimeMillis();
        tx.executeWithoutResult(status -> {
            for (Seat seat : room.playerSeats()) {
                var player = game.players().stream()
                        .filter(p -> p.id().equals(seat.uid())).findFirst().orElse(null);
                if (player == null) {
                    continue;
                }
                long balanceAfter = player.balance();
                long net = balanceAfter - room.balancesBefore().getOrDefault(seat.uid(), balanceAfter);
                userDao.updateBalance(seat.uid(), balanceAfter);
                seat.setBalance(balanceAfter);
                recordDao.insert(new GameRecord(0, seat.uid(), game.gameId(), room.roomId(),
                        "PLAYER", seat.handCount(), net, balanceAfter, now));
            }
            Seat dealer = room.dealerSeat();
            if (dealer != null) {
                long before = room.balancesBefore().getOrDefault(dealer.uid(), dealer.balance());
                long balanceAfter = before + game.dealerDelta();
                userDao.updateBalance(dealer.uid(), balanceAfter);
                dealer.setBalance(balanceAfter);
                recordDao.insert(new GameRecord(0, dealer.uid(), game.gameId(), room.roomId(),
                        "DEALER", 0, game.dealerDelta(), balanceAfter, now));
            }
        });
        room.setStatus(Room.Status.SETTLED);
        room.markSettledAt(now);
        broadcastRoom(room);
        fanout(room, List.of());
        // 结算完成后统一同步所有座位（玩家与庄家同一机制）的最新账号余额
        for (Seat seat : room.seats()) {
            syncBalance(seat.uid(), seat.balance());
        }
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

    private void notify(String uid, String type, String message) {
        registry.send(uid, envelope(type, message));
    }

    private Room locateRoom(String uid) {
        String roomId = membership.get(uid);
        return roomId == null ? null : rooms.get(roomId);
    }

    /** 该账号当前是否仍在某个房间的座位/成员索引上（匹配准入的互斥校验用）。 */
    public boolean isInRoom(String uid) {
        return membership.containsKey(uid);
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
            GameView view = viewFactory.toView(game, seat.uid(), since,
                    System.currentTimeMillis(), dealerAccountBalance(room, game));
            registry.send(seat.uid(), envelope("game.view", view));
        }
    }

    /** 重连/开局时的全量快照（since=0，前端按“首次接入直接构建”路径处理）。 */
    private void sendFullGameView(Room room, String uid) {
        Game game = room.engine().game();
        room.cursors().put(uid, (long) game.events().size());
        GameView view = viewFactory.toView(game, uid, 0,
                System.currentTimeMillis(), dealerAccountBalance(room, game));
        registry.send(uid, envelope("game.view", view));
    }

    /**
     * 庄家账号余额快照（balancesBefore + 本局庄家净变化，与 balance.sync 同源同值）。
     * 公开字段（与 room.view 座位余额同一口径）；无人类庄时为 null。
     */
    private Long dealerAccountBalance(Room room, Game game) {
        if (game.humanDealerId() == null) {
            return null;
        }
        Seat dealerSeat = room.dealerSeat();
        if (dealerSeat == null) {
            return null;
        }
        long before = room.balancesBefore().getOrDefault(dealerSeat.uid(), dealerSeat.balance());
        return before + game.dealerDelta();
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
