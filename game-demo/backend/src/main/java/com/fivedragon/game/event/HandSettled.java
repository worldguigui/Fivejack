package com.fivedragon.game.event;

import com.fivedragon.game.settlement.HandOutcome;

/**
 * 一组手牌结算完成。
 *
 * <p>胜负结果一律由后端产生，前端不得自行推断。</p>
 *
 * @param earlyComparison 是否为第三轮庄家提前比点（此类牌组不再参与终局结算）
 */
public record HandSettled(
        String handId,
        HandOutcome outcome,
        long bet,
        long payout,
        long netProfit,
        int multiplier,
        boolean earlyComparison,
        String note
) implements GameEvent {
}
