package com.fivedragon.application.view;

import java.util.List;

import com.fivedragon.game.hand.HandStatus;

/**
 * 前端可见的一组手牌状态（按观察者权限过滤）。
 *
 * <p>信息权限：自己的手牌含暗牌；他人未结算的手牌只有明牌，
 * 且爆牌/五小龙状态统一显示为 STAND（不泄露）、5 张未结算手牌的倍率隐藏（8x/12x 会区分爆牌与五小龙）。
 * 已结算的手牌全场公开完整牌面与结算结果。</p>
 */
public record HandView(
        String id,
        List<CardView> cards,
        /** 观察者可见点数（自己的手牌含暗牌；他人的手牌只有明牌）。 */
        int visiblePoints,
        /** 倍率；5 张未结算手牌对非拥有者为 null（避免泄露爆牌/五小龙）。 */
        Integer multiplier,
        /** 已按权限脱敏的状态（他人的 BUST/FIVE_DRAGON 显示为 STAND）。 */
        HandStatus status,
        boolean settled,
        HandSettlementView result
) {
}
