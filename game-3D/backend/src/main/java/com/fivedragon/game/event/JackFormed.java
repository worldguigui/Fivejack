package com.fivedragon.game.event;

/**
 * 玩家 Jack：初始两张牌 21 点，固定收益 400（不乘庄家倍率），
 * 结算后退出后续操作与普通比点。触发专属特效与音效。
 */
public record JackFormed(
        String handId,
        long bonus
) implements GameEvent {
}
