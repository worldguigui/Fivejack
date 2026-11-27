package com.fivedragon.game.event;

/** 庄家爆牌（超过 21 点）。 */
public record DealerBusted(int total) implements GameEvent {
}
