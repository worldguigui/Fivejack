package com.fivedragon.application;

import java.time.Instant;
import java.util.concurrent.ScheduledFuture;

import com.fivedragon.game.action.GameEngine;

/**
 * 一个正在进行的对局会话：引擎 + 定时任务句柄。
 */
public final class GameSession {

    private final GameEngine engine;
    private final Instant createdAt;
    /** 第三轮超时任务。 */
    private volatile ScheduledFuture<?> timeoutFuture;
    /** 第四轮庄家自动行动任务。 */
    private volatile ScheduledFuture<?> dealerStepFuture;

    public GameSession(GameEngine engine) {
        this.engine = engine;
        this.createdAt = Instant.now();
    }

    public GameEngine engine() {
        return engine;
    }

    public Instant createdAt() {
        return createdAt;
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
