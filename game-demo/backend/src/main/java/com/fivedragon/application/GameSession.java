package com.fivedragon.application;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ScheduledFuture;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.StartConfig;

/**
 * 一个正在进行的单人模式（练习）会话：引擎 + 定时任务句柄 + 会话标识。
 *
 * <p>单人模式使用独立的游戏内筹码，与账号筹码相互独立；进行过程中不修改账号筹码。
 * 退出时由 {@link GameSessionService#exitPractice} 依据会话唯一标识执行一次结算。</p>
 */
public final class GameSession {

    private final GameEngine engine;
    /** 会话唯一标识（每次开局新生成，贯穿退出结算与日志）。 */
    private final String sessionId;
    /** 会话归属账号（匿名练习为 ANONYMOUS_UID，不参与退出结算）。 */
    private final String uid;
    private final Instant createdAt;
    private StartConfig lastConfig;
    /** 刷新后尚未重开：下一次"再来一局"由服务端从初始筹码开始（游戏内筹码，非账号筹码）。 */
    private volatile boolean freshRestartPending;
    /** 退出结算是否已执行（同一会话只结算一次）。 */
    private volatile boolean settled;
    /** 第三轮超时任务。 */
    private volatile ScheduledFuture<?> timeoutFuture;
    /** 第四轮庄家自动行动任务。 */
    private volatile ScheduledFuture<?> dealerStepFuture;

    public GameSession(GameEngine engine, String uid) {
        this.engine = engine;
        this.uid = uid;
        this.sessionId = "ps-" + UUID.randomUUID().toString().substring(0, 12);
        this.createdAt = Instant.now();
    }

    public GameEngine engine() {
        return engine;
    }

    public String sessionId() {
        return sessionId;
    }

    public String uid() {
        return uid;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public StartConfig lastConfig() {
        return lastConfig;
    }

    public void setLastConfig(StartConfig lastConfig) {
        this.lastConfig = lastConfig;
    }

    public boolean isFreshRestartPending() {
        return freshRestartPending;
    }

    public void markFreshRestartPending() {
        this.freshRestartPending = true;
    }

    public void clearFreshRestartPending() {
        this.freshRestartPending = false;
    }

    public boolean isSettled() {
        return settled;
    }

    public void markSettled() {
        this.settled = true;
    }

    public ScheduledFuture<?> timeoutFuture() {
        return timeoutFuture;
    }

    public void setTimeoutFuture(ScheduledFuture<?> timeoutFuture) {
        this.timeoutFuture = timeoutFuture;
    }

    public ScheduledFuture<?> dealerStepFuture() {
        return dealerStepFuture;
    }

    public void setDealerStepFuture(ScheduledFuture<?> dealerStepFuture) {
        this.dealerStepFuture = dealerStepFuture;
    }

    public void cancelTimers() {
        ScheduledFuture<?> t = timeoutFuture;
        if (t != null) {
            t.cancel(false);
        }
        ScheduledFuture<?> d = dealerStepFuture;
        if (d != null) {
            d.cancel(false);
        }
    }
}
