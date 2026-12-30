package com.fivedragon.application.view;

import java.util.List;

import com.fivedragon.game.hand.HandStatus;

/**
 * 前端可见的一组手牌状态（按观察者权限过滤）。
 *
 * <p>信息权限：自己的手牌含暗牌；他人未结算的手牌只有明牌，
 * 且爆牌/五小龙状态统一脱敏（不泄露）、5 张未结算手牌的倍率隐藏（8x/12x 会区分爆牌与五小龙）。
 * 已结算的手牌全场公开完整牌面与结算结果。</p>
 */
public record HandView(
        String id,
        List<CardView> cards,
        /** 观察者可见点数（自己的手牌含暗牌；他人的手牌只有明牌）。 */
        int visiblePoints,
        /** 倍率；5 张未结算手牌对非拥有者为 null（避免泄露爆牌/五小龙）。 */
        Integer multiplier,
        /** 已按权限脱敏的操作状态（他人的爆牌/五小龙结束状态不直接暴露）。 */
        HandStatus status,
        /**
         * 内部爆牌标记（§5.2/§6.2）：仅拥有者本人与已结算（全场公开）手牌可见；
         * 他人的未结算手牌恒为 null——非 null 值本身即可让庄家推断爆牌与否，必须缺省。
         * 拥有者视角：爆牌但未停牌时 status 仍为 PLAYING，凭本标记禁用 HIT、提示只能停牌。
         */
        Boolean busted,
        boolean settled,
        HandSettlementView result
) {
}
