package com.fivedragon.game.event;

/** 一组手牌爆牌，失去本组收益。 */
public record HandBusted(
        String handId,
        int points
) implements GameEvent {
}
