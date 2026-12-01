package com.fivedragon.game.event;

/**
 * 五小龙达成：五张牌且总点数不超过 21，倍率锁定 12x 并自动结束操作。
 * 不立即结算：等待庄家最终倍率（或提前比点时的当前倍率）。
 * 该事件只对拥有者可见（他人不应得知该组未爆）。
 */
public record FiveDragonFormed(
        String handId,
        int multiplier,
        int points
) implements GameEvent {
}
