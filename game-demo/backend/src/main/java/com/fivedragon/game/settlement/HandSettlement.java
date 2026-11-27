package com.fivedragon.game.settlement;

/**
 * 一组手牌的结算结果。
 *
 * @param payout  总返还金额（含底注本身；输掉时为 0）
 * @param netProfit 净利润（payout - bet；输掉时为负的底注）
 * @param earlyComparison 是否为第三轮提前比点
 */
public record HandSettlement(
        String handId,
        HandOutcome outcome,
        int multiplier,
        long bet,
        long payout,
        long netProfit,
        boolean earlyComparison,
        String note
) {
}
