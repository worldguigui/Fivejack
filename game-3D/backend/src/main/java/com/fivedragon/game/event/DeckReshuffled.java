package com.fivedragon.game.event;

/**
 * 牌堆耗尽后重洗。单副 52 张在极端多手牌对局里可能不够，
 * 此时重洗一副新牌（可能带来极小概率的重复牌面，Demo 可接受）。
 */
public record DeckReshuffled() implements GameEvent {
}
