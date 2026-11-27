package com.fivedragon.application.view;

import java.util.List;

import com.fivedragon.game.hand.HandStatus;

/**
 * 前端可见的一组手牌状态。
 */
public record HandView(
        String id,
        List<CardView> cards,
        /** 观察者可见点数（自己的手牌含暗牌；他人的手牌只有明牌）。 */
        int visiblePoints,
        int multiplier,
        HandStatus status,
        long bet,
        boolean settled,
        HandSettlementView result
) {
}
