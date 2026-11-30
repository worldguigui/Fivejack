package com.fivedragon.game.action;

import java.util.List;

/**
 * 多人同桌开局配置（联机模式专用；练习模式仍走 {@link StartConfig}）。
 *
 * @param baseBet          每组手牌底注
 * @param operationSeconds 每名玩家第三轮操作时长（秒）
 * @param seats            座位列表（玩家 + 至多一名庄家），庄家座位无手牌与余额
 */
public record TableConfig(long baseBet, int operationSeconds, List<SeatConfig> seats) {

    /**
     * @param playerId        座位标识（联机层直接使用用户 uid）
     * @param playerName      座位昵称
     * @param role            角色：玩家或庄家
     * @param handCount       手牌组数（2~14，庄家座位忽略）
     * @param startingBalance 起始筹码（庄家座位忽略）
     */
    public record SeatConfig(String playerId, String playerName, SeatRole role,
                             int handCount, long startingBalance) {
    }

    public enum SeatRole {
        PLAYER,
        DEALER
    }
}
