package com.fivedragon.application.view;

/**
 * 前端展示用的规则摘要。
 */
public record RulesView(
        int bustLimit,
        int fiveDragonCardCount,
        int fiveDragonBonusMultiplier,
        int jackMultiplier,
        int minHands,
        int maxHands,
        boolean withJokers
) {
}
