package com.fivedragon.game.event;

/**
 * 倍率变化（按张数倍率表：3 张→2x、4 张→4x、5 张→8x 或 12x）。
 * 第 5 张的倍率区分爆牌（8x）与五小龙（12x），对非拥有者隐藏（视图层过滤）。
 */
public record MultiplierChanged(
        String handId,
        int oldValue,
        int newValue,
        String reason
) implements GameEvent {
}
