package com.fivedragon.online;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.fivedragon.game.action.GameEngine;

/**
 * 房间（内存态）：等待 → 对局 → 结算 的状态机。
 *
 * <p>引擎实例一局一个（round 递增）；游戏状态全在引擎内，房间只持有
 * 引用与联机辅助状态（每人事件游标、局前余额、庄家回合截止时刻）。</p>
 */
public final class Room {

    public enum Status {
        WAITING,
        PLAYING,
        SETTLED
    }

    public static final int MAX_SEATS = 5;
    /** 庄家/系统庄每步间隔（毫秒），与练习模式节奏一致。 */
    public static final long DEALER_STEP_INTERVAL_MS = 1100;
    /** 庄家回合决策窗口（秒）；超时或断线由系统 AI 接管（§12.3）。 */
    public static final int DEALER_DECISION_SECONDS = 90;
    /** 局间断线的局间宽限（毫秒）。 */
    public static final long OFFLINE_GRACE_MS = 60_000;
    /** 匹配房结算后的运行时保留窗口（毫秒）：窗口内可断线重连恢复最终结果，过后销毁运行时资源。 */
    public static final long SETTLED_RETENTION_MS = 60_000;

    private final String roomId;
    private final boolean allowHumanDealer;
    private final long createdAtMs;

    private String hostUid;
    private Status status = Status.WAITING;
    private final long baseBet = 100;
    private final int operationSeconds = 90;
    private int round = 0;
    /** 是否为快速匹配创建的对局房（每局一个 Room ID；结算并保留窗口后销毁运行时资源）。 */
    private boolean matched = false;
    /** 结算完成时刻（epoch millis）；0 表示未结算。 */
    private long settledAtMs = 0;

    private final List<Seat> seats = new ArrayList<>();
    private GameEngine engine;
    /** 每座位事件游标（增量推送用）。 */
    private final Map<String, Long> cursors = new HashMap<>();
    /** 本局开局前各玩家的余额（结算净盈亏用）。 */
    private final Map<String, Long> balancesBefore = new HashMap<>();
    /** 庄家回合截止时刻（进入 DEALER_TURN 时盖戳）；0 表示未进入。 */
    private long dealerDeadlineMs = 0;
    private long lastDealerStepMs = 0;
    /** 本局系统庄是否已执行过自动提前比点（每局一次）。 */
    private boolean autoCompared = false;
    /** 本局是否已记录过“庄家 AI 接管”日志。 */
    private boolean aiTakeoverLogged = false;
    /** 已逐笔落库的庄家余额净变化（幂等游标）。 */
    private long dealerDeltaPersisted = 0;

    public Room(String roomId, String hostUid, boolean allowHumanDealer, long createdAtMs) {
        this.roomId = roomId;
        this.hostUid = hostUid;
        this.allowHumanDealer = allowHumanDealer;
        this.createdAtMs = createdAtMs;
    }

    public String roomId() {
        return roomId;
    }

    public boolean isAllowHumanDealer() {
        return allowHumanDealer;
    }

    public long createdAtMs() {
        return createdAtMs;
    }

    public String hostUid() {
        return hostUid;
    }

    public void setHostUid(String hostUid) {
        this.hostUid = hostUid;
    }

    public Status status() {
        return status;
    }

    public void setStatus(Status status) {
        this.status = status;
    }

    public long baseBet() {
        return baseBet;
    }

    public int operationSeconds() {
        return operationSeconds;
    }

    public int round() {
        return round;
    }

    public void incrementRound() {
        this.round++;
    }

    public boolean isMatched() {
        return matched;
    }

    public void setMatched(boolean matched) {
        this.matched = matched;
    }

    public long settledAtMs() {
        return settledAtMs;
    }

    public void markSettledAt(long settledAtMs) {
        this.settledAtMs = settledAtMs;
    }

    /** 测试专用：回拨结算时刻以验证保留窗口。 */
    void backdateSettledMs(long settledAtMs) {
        this.settledAtMs = settledAtMs;
    }

    public List<Seat> seats() {
        return seats;
    }

    public GameEngine engine() {
        return engine;
    }

    public void setEngine(GameEngine engine) {
        this.engine = engine;
    }

    public Map<String, Long> cursors() {
        return cursors;
    }

    public Map<String, Long> balancesBefore() {
        return balancesBefore;
    }

    public long dealerDeadlineMs() {
        return dealerDeadlineMs;
    }

    public void stampDealerDeadline(long deadlineMs) {
        this.dealerDeadlineMs = deadlineMs;
        this.lastDealerStepMs = System.currentTimeMillis();
    }

    public long lastDealerStepMs() {
        return lastDealerStepMs;
    }

    public void setLastDealerStepMs(long lastDealerStepMs) {
        this.lastDealerStepMs = lastDealerStepMs;
    }

    public boolean isAutoCompared() {
        return autoCompared;
    }

    public void markAutoCompared() {
        this.autoCompared = true;
    }

    public void setAutoCompared(boolean autoCompared) {
        this.autoCompared = autoCompared;
    }

    public boolean isAiTakeoverLogged() {
        return aiTakeoverLogged;
    }

    public void markAiTakeoverLogged() {
        this.aiTakeoverLogged = true;
    }

    public void setAiTakeoverLogged(boolean aiTakeoverLogged) {
        this.aiTakeoverLogged = aiTakeoverLogged;
    }

    public long dealerDeltaPersisted() {
        return dealerDeltaPersisted;
    }

    public void setDealerDeltaPersisted(long dealerDeltaPersisted) {
        this.dealerDeltaPersisted = dealerDeltaPersisted;
    }

    public Seat seatOf(String uid) {
        return seats.stream().filter(s -> s.uid().equals(uid)).findFirst().orElse(null);
    }

    public Seat dealerSeat() {
        return seats.stream()
                .filter(s -> s.role() == com.fivedragon.game.action.TableConfig.SeatRole.DEALER)
                .findFirst().orElse(null);
    }

    public List<Seat> playerSeats() {
        return seats.stream()
                .filter(s -> s.role() == com.fivedragon.game.action.TableConfig.SeatRole.PLAYER)
                .toList();
    }
}
