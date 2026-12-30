package com.fivedragon.online;

import com.fivedragon.game.action.TableConfig;

/**
 * 房间座位（内存态）。玩家与（可选的）人类庄家共用；
 * 庄家座位 handCount 恒为 0，balance 为其账号真实余额（筹码属于账号，§16.3）。
 */
public final class Seat {

    private final String uid;
    private final String nickname;
    private final TableConfig.SeatRole role;
    /** 玩家的手牌组数偏好（2~14），庄家座位忽略。 */
    private int handCount;
    private boolean online;
    /** 断线时刻（epoch millis）；0 表示在线。 */
    private long offlineSinceMs;
    /** 已持久化的筹码余额（庄家恒 0）。 */
    private long balance;

    public Seat(String uid, String nickname, TableConfig.SeatRole role, int handCount, long balance) {
        this.uid = uid;
        this.nickname = nickname;
        this.role = role;
        this.handCount = handCount;
        this.balance = balance;
        this.online = true;
    }

    public String uid() {
        return uid;
    }

    public String nickname() {
        return nickname;
    }

    public TableConfig.SeatRole role() {
        return role;
    }

    public int handCount() {
        return handCount;
    }

    public void setHandCount(int handCount) {
        this.handCount = handCount;
    }

    public boolean isOnline() {
        return online;
    }

    public void setOnline(boolean online) {
        this.online = online;
        this.offlineSinceMs = online ? 0 : System.currentTimeMillis();
    }

    public long offlineSinceMs() {
        return offlineSinceMs;
    }

    /** 测试专用：回拨断线时刻以验证宽限踢出逻辑。 */
    void backdateOfflineMs(long offlineSinceMs) {
        this.offlineSinceMs = offlineSinceMs;
    }

    public long balance() {
        return balance;
    }

    public void setBalance(long balance) {
        this.balance = balance;
    }
}
