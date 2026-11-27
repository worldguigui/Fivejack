package com.fivedragon.game.event;

import com.fivedragon.game.card.Card;

/** 庄家揭开暗牌（第四轮开场的戏剧节点）。 */
public record DealerHoleRevealed(
        Card card,
        int total
) implements GameEvent {
}
