package com.fivedragon.online;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.state.Rules;

/**
 * 快速匹配：按身份（玩家/庄家）排队组桌。
 *
 * <p>规则（GAME_DESIGN.md §9.5）：
 * <ul>
 *   <li>凑满 5 人（1庄+4玩家 或 5玩家+系统庄）立即开局；</li>
 *   <li>最早入队者等待满 3 秒且至少 2 人 → 立即以现有成员开局
 *      （无庄家时自动补系统庄）；</li>
 *   <li>庄家单独排队满 60 秒无人匹配 → 自动取消并通知。</li>
 * </ul>
 * 组桌成功后复用 {@link RoomService#createSystemRoom}，后续流程与自建房间完全一致。</p>
 */
@Service
public class MatchmakingService {

    private static final Logger log = LoggerFactory.getLogger(MatchmakingService.class);

   /** 提前开局的等待门槛：最早入队者等待满 3 秒后允许以 ≥2 人开局（非匹配超时）。 */
    private static final long START_THRESHOLD_MS = 3_000;
    /** 庄家单独等待 60 秒后自动取消。 */
    private static final long SOLO_DEALER_CANCEL_MS = 60_000;

    private final RoomService roomService;
    private final SessionRegistry registry;
    private final ObjectMapper mapper;

    /**
     * 队列锁：join/cancel/断线来自 WS 线程池，sweep 来自清扫线程，
     * 两队列的全部访问都必须持锁——ArrayDeque 无锁并发会打坏迭代器状态
     * （CME 反复抛出、组桌与超时清扫永久失效）。
     */
    private final Object lock = new Object();

    /** 排队记录（entry.uid 全局唯一，两队列合计不会重复出现同一 uid）。 */
    private record Entry(UserRecord user, TableConfig.SeatRole role, int handCount, long queuedAtMs) {
    }

    private final Deque<Entry> playerQueue = new ArrayDeque<>();
    private final Deque<Entry> dealerQueue = new ArrayDeque<>();

    private final ScheduledExecutorService sweeper =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "matchmaking-sweeper");
                t.setDaemon(true);
                return t;
            });

    @Autowired
    public MatchmakingService(RoomService roomService, SessionRegistry registry,
                              ObjectMapper mapper) {
        this(roomService, registry, mapper, System::currentTimeMillis);
    }

    private final LongSupplier clockMs;

    /** 包内可见：测试注入假时钟。 */
    MatchmakingService(RoomService roomService, SessionRegistry registry,
                       ObjectMapper mapper, LongSupplier clockMs) {
        this.roomService = roomService;
        this.registry = registry;
        this.mapper = mapper;
        this.clockMs = clockMs;
        sweeper.scheduleWithFixedDelay(this::sweepSafely, 500, 500, TimeUnit.MILLISECONDS);
    }

    // ------------------------------------------------------------------
    // 公开接口（由 WS 消息触发）
    // ------------------------------------------------------------------

    /** 加入匹配队列；已在房间或队列中、余额为负则拒绝（§16.3）。 */
    public void join(UserRecord user, TableConfig.SeatRole role, int handCount) {
        synchronized (lock) {
            // §16.3：余额 < 0 禁止快速匹配（含庄家身份）；= 0 放行。
            if (user.balance() < 0) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION,
                        "余额为负（当前 " + user.balance() + "），不能参与快速匹配");
            }
            if (isQueued(user.uid())) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION, "已在匹配队列中");
            }
            int hands = 0;
            if (role == TableConfig.SeatRole.PLAYER) {
                Rules rules = Rules.defaults();
                if (handCount < rules.minHands() || handCount > rules.maxHands()) {
                    throw new GameRuleException(GameRuleException.INVALID_HAND_COUNT,
                            "手牌组数必须在 " + rules.minHands() + "~" + rules.maxHands() + " 之间");
                }
                hands = handCount;
            }
            Entry entry = new Entry(user, role, hands, clockMs.getAsLong());
            (role == TableConfig.SeatRole.DEALER ? dealerQueue : playerQueue).addLast(entry);
            tryFormTable();
        }
    }

    /** 退出匹配队列；不在队列中为空操作。 */
    public void cancel(String uid) {
        synchronized (lock) {
            removeFromQueues(uid);
        }
    }

    /** 断线时移出队列（重连后可重新匹配）。 */
    public void onDisconnected(String uid) {
        synchronized (lock) {
            removeFromQueues(uid);
        }
    }

    public boolean isQueued(String uid) {
        synchronized (lock) {
            return playerQueue.stream().anyMatch(e -> e.user().uid().equals(uid))
                    || dealerQueue.stream().anyMatch(e -> e.user().uid().equals(uid));
        }
    }

    // ------------------------------------------------------------------
    // 组桌与清扫
    // ------------------------------------------------------------------

    private void sweepSafely() {
        try {
            sweep();
        } catch (Exception e) {
            log.warn("匹配清扫异常", e);
        }
    }

    /** 包内可见：测试直接驱动清扫。 */
    void sweep() {
        synchronized (lock) {
            long now = clockMs.getAsLong();

            // 庄家落单超时：从未匹配到任何玩家且等待超 60 秒 → 取消并通知。
            Iterator<Entry> it = dealerQueue.iterator();
            List<String> cancelled = new ArrayList<>();
            while (it.hasNext()) {
                Entry dealer = it.next();
                if (playerQueue.isEmpty() && now - dealer.queuedAtMs() > SOLO_DEALER_CANCEL_MS) {
                    it.remove();
                    cancelled.add(dealer.user().uid());
                }
            }
            for (String uid : cancelled) {
                notify(uid, "match.cancelled", "匹配超时：60 秒内没有玩家加入，已自动取消");
            }

            // 超上限玩家（§16.2）只能进人类庄桌：60 秒无庄家排队则取消并通知。
            Iterator<Entry> pit = playerQueue.iterator();
            List<String> cancelledPlayers = new ArrayList<>();
            while (pit.hasNext()) {
                Entry player = pit.next();
                if (dealerQueue.isEmpty()
                        && player.user().balance() > RoomService.SYSTEM_DEALER_BALANCE_CAP
                        && now - player.queuedAtMs() > SOLO_DEALER_CANCEL_MS) {
                    pit.remove();
                    cancelledPlayers.add(player.user().uid());
                }
            }
            for (String uid : cancelledPlayers) {
                notify(uid, "match.cancelled",
                        "匹配超时：60 秒内没有庄家加入（余额超过 " + RoomService.SYSTEM_DEALER_BALANCE_CAP
                                + " 不能与系统庄对战），已自动取消");
            }

            // 最早入队者等待满 3 秒且合计 ≥2 人 → 立即开局。
            long oldest = oldestQueuedAtMs();
            if (oldest > 0 && now - oldest >= START_THRESHOLD_MS) {
                tryFormTable();
            }
        }
    }

    /** 系统庄桌资格：余额 ≤ 500（§16.2）；人类庄桌不受限。 */
    private static boolean eligibleForSystemTable(Entry entry) {
        return entry.user().balance() <= RoomService.SYSTEM_DEALER_BALANCE_CAP;
    }

    /** 按队列顺序取 n 名玩家；skipOverCap 时跳过超上限条目（保留在队列中等待人类庄）。 */
    private List<Seat> takePlayers(int n, boolean skipOverCap) {
        List<Seat> seats = new ArrayList<>();
        int taken = 0;
        Iterator<Entry> it = playerQueue.iterator();
        while (it.hasNext() && taken < n) {
            Entry entry = it.next();
            if (skipOverCap && !eligibleForSystemTable(entry)) {
                continue;
            }
            it.remove();
            seats.add(toSeat(entry));
            taken++;
        }
        return seats;
    }

    /**
     * 尝试组桌：满足任一条件即组桌并开局——
     * ① 1 庄 + ≥4 玩家（截取前 4 名玩家，余额不限）＝满桌 5 人；
     * ② ≥5 名合规玩家 ＝ 5 玩家 + 系统庄（§16.2：超上限玩家不进系统庄桌）；
     * ③ 等待满 3 秒且 1 庄 + ≥1 玩家（余额不限）或 ≥2 名合规玩家。
     */
    private void tryFormTable() {
        if (dealerQueue.size() >= 1 && playerQueue.size() >= 4) {
            Entry dealer = dealerQueue.pollFirst();
            List<Seat> seats = takePlayers(4, false);
            if (seats.size() >= 4) {
                seats.add(toSeat(dealer));
                startTable(seats, true);
                return;
            }
            dealerQueue.addFirst(dealer); // 玩家不足（理论上不会发生），回滚
        }
        List<Seat> systemCandidates = new ArrayList<>();
        for (Entry e : playerQueue) {
            if (eligibleForSystemTable(e)) {
                systemCandidates.add(toSeat(e));
            }
        }
        if (systemCandidates.size() >= 5) {
            List<Seat> seats = takePlayers(5, true);
            startTable(seats, false); // 系统庄
            return;
        }
        long oldest = oldestQueuedAtMs();
        if (oldest > 0 && clockMs.getAsLong() - oldest >= START_THRESHOLD_MS) {
            if (dealerQueue.size() >= 1 && !playerQueue.isEmpty()) {
                Entry dealer = dealerQueue.pollFirst();
                List<Seat> seats = takePlayers(playerQueue.size(), false);
                seats.add(toSeat(dealer));
                startTable(seats, true);
            } else if (systemCandidates.size() >= 2) {
                List<Seat> seats = takePlayers(systemCandidates.size(), true);
                startTable(seats, false); // 系统庄
            }
        }
    }

    /** 组桌：创建房间并立即开局；座位按 玩家…庄家 排列，与自建房间一致。 */
    private void startTable(List<Seat> seats, boolean humanDealer) {
        Room room = roomService.createSystemRoom(seats, humanDealer);
        log.info("匹配组桌成功 room={} seats={} humanDealer={}",
                room.roomId(), seats.size(), humanDealer);
    }

    private Seat toSeat(Entry entry) {
        // 筹码属于账号：庄家座位同样记录其真实账号余额（结算对称支付，§16.3）。
        return new Seat(entry.user().uid(), entry.user().nickname(), entry.role(),
                entry.handCount(), entry.user().balance());
    }

    private long oldestQueuedAtMs() {
        long oldest = Long.MAX_VALUE;
        for (Entry e : playerQueue) {
            oldest = Math.min(oldest, e.queuedAtMs());
        }
        for (Entry e : dealerQueue) {
            oldest = Math.min(oldest, e.queuedAtMs());
        }
        return oldest == Long.MAX_VALUE ? 0 : oldest;
    }

    private void removeFromQueues(String uid) {
        playerQueue.removeIf(e -> e.user().uid().equals(uid));
        dealerQueue.removeIf(e -> e.user().uid().equals(uid));
    }

    private void notify(String uid, String type, String message) {
        registry.send(uid, envelope(new RoomService.Envelope(type, message)));
    }

    private String envelope(RoomService.Envelope data) {
        try {
            return mapper.writeValueAsString(data);
        } catch (Exception e) {
            throw new IllegalStateException("序列化推送失败", e);
        }
    }
}
