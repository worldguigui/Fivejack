package com.fivedragon.game.event;

/**
 * 倍率变化（HIT 翻倍 / 五小龙额外 ×3 / JACK 直接定为 4）。
 */
public record MultiplierChanged(
        String handId,
        int oldValue,
        int newValue,
        String reason
) implements GameEvent {
}
