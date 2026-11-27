package com.fivedragon.game.event;

import com.fivedragon.game.card.Card;

/** 庄家抽了一张明牌。 */
public record DealerDrew(
        Card card,
        int total
) implements GameEvent {
}
