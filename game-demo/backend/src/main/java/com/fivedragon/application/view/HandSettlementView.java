package com.fivedragon.application.view;

import com.fivedragon.game.settlement.HandOutcome;

/**
 * 前端可见的单组结算结果。
 */
public record HandSettlementView(
        HandOutcome outcome,
        long bet,
        long payout,
        long netProfit,
        boolean earlyComparison,
        String note
) {
}
