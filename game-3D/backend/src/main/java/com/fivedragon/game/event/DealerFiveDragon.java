package com.fivedragon.game.event;

/** 庄家组成五小龙（五张牌且不超过 21 点）。 */
public record DealerFiveDragon(int total) implements GameEvent {
}
