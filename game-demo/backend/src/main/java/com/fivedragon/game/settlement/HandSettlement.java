package com.fivedragon.game.settlement;

/**
 * 一组手牌的结算结果（结算即锁定，后续庄家倍率变化不再影响）。
 *
 * @param playerMultiplier 结算时锁定的玩家倍率
 * @param dealerMultiplier 结算时锁定的庄家倍率
 * @param amount           结算基数金额 = 底注×玩家倍率×庄家倍率（Jack 固定 400；平局为 0）
 * @param playerDelta      玩家账号余额变化（胜 +amount / 负 −amount / 平 0 / Jack +400）
 * @param dealerDelta      庄家账号余额变化（与玩家对称；系统庄不入账）
 * @param earlyComparison  是否为第四轮庄家提前比点
 */
public record HandSettlement(
        String handId,
        HandOutcome outcome,
        int playerMultiplier,
        int dealerMultiplier,
        long amount,
        long playerDelta,
        long dealerDelta,
        boolean earlyComparison,
        String note
) {
}
