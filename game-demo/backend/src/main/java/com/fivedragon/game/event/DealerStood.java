package com.fivedragon.game.event;

/** 庄家停止抽牌。 */
public record DealerStood(int total) implements GameEvent {
}
