package com.fivedragon.application.view;

/**
 * 前端展示用的规则摘要。
 */
public record RulesView(
        int bustLimit,
        int fiveDragonCardCount,
        long baseBet,
        long jackFixedBonus,
        int minHands,
        int maxHands,
        boolean withJokers
) {
}
