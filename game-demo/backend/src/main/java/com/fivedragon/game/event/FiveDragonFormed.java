package com.fivedragon.game.event;

/** 五小龙达成：五张牌且总点数不超过 21，额外倍率 ×3 并结束操作。 */
public record FiveDragonFormed(
        String handId,
        int multiplier,
        int points
) implements GameEvent {
}
