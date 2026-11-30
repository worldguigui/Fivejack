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
 *   <li>最早入队者等待满 10 秒且至少 2 人 → 立即以现有成员开局
 *      （无庄家时自动补系统庄）；</li>
 *   <li>庄家单独排队满 60 秒无人匹配 → 自动取消并通知。</li>
 * </ul>
 * 组桌成功后复用 {@link RoomService#createSystemRoom}，后续流程与自建房间完全一致。</p>
 */
@Service
public class MatchmakingService {

    private static final Logger log = LoggerFactory.getLogger(MatchmakingService.class);

    /** 等待满 10 秒后允许以 ≥2 人开局。 */
    private static final long START_THRESHOLD_MS = 10_000;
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

    /** 加入匹配队列；已在房间或队列中则拒绝。 */
    public void join(UserRecord user, TableConfig.SeatRole role, int handCount) {
        synchronized (lock) {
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

            // 最早入队者等待满 10 秒且合计 ≥2 人 → 立即开局。
            long oldest = oldestQueuedAtMs();
            if (oldest > 0 && now - oldest >= START_THRESHOLD_MS) {
                tryFormTable();
            }
        }
    }

    /**
     * 尝试组桌：满足任一条件即组桌并开局——
     * ① 1 庄 + ≥4 玩家（截取前 4 名玩家）＝满桌 5 人；
     * ② ≥5 玩家 ＝ 5 玩家 + 系统庄；
     * ③ 等待满 10 秒且 1 庄 + ≥1 玩家 或 ≥2 玩家。
     */
    private void tryFormTable() {
        if (dealerQueue.size() >= 1 && playerQueue.size() >= 4) {
            Entry dealer = dealerQueue.pollFirst();
            List<Seat> seats = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                seats.add(toSeat(playerQueue.pollFirst()));
            }
            seats.add(toSeat(dealer));
            startTable(seats, true);
            return;
        }
        if (playerQueue.size() >= 5) {
            List<Seat> seats = new ArrayList<>();
            for (int i = 0; i < 5; i++) {
                seats.add(toSeat(playerQueue.pollFirst()));
            }
            startTable(seats, false); // 系统庄
            return;
        }
        long oldest = oldestQueuedAtMs();
        if (oldest > 0 && clockMs.getAsLong() - oldest >= START_THRESHOLD_MS) {
            if (dealerQueue.size() >= 1 && playerQueue.size() >= 1) {
                Entry dealer = dealerQueue.pollFirst();
                List<Seat> seats = new ArrayList<>();
                while (!playerQueue.isEmpty()) {
                    seats.add(toSeat(playerQueue.pollFirst()));
                }
                seats.add(toSeat(dealer));
                startTable(seats, true);
            } else if (playerQueue.size() >= 2) {
                List<Seat> seats = new ArrayList<>();
                while (!playerQueue.isEmpty()) {
                    seats.add(toSeat(playerQueue.pollFirst()));
                }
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
        // 庄家不参与下注，座位余额记 0（与自建房人类庄入座一致）
        long balance = entry.role() == TableConfig.SeatRole.DEALER ? 0 : entry.user().balance();
        return new Seat(entry.user().uid(), entry.user().nickname(), entry.role(),
                entry.handCount(), balance);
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
