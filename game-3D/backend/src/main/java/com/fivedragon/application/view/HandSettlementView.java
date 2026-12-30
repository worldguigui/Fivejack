package com.fivedragon.application.view;

import com.fivedragon.game.settlement.HandOutcome;

/**
 * 前端可见的单组结算结果（结算后全场公开）。
 */
public record HandSettlementView(
        HandOutcome outcome,
        int playerMultiplier,
        int dealerMultiplier,
        long amount,
        long playerDelta,
        boolean earlyComparison,
        String note
) {
}
