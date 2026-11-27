package com.fivedragon.game.event;

/**
 * JACK（黑杰克）：玩家初始两张牌 21 点，直接四倍收益，不参与后续比点。
 * 触发专属特效与音效。
 */
public record JackFormed(
        String handId,
        int multiplier
) implements GameEvent {
}
