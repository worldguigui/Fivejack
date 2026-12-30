package com.fivedragon.game.event;

import com.fivedragon.game.card.Card;

/**
 * 暗牌翻开（庄家揭暗牌 / 玩家看到自己的暗牌）。
 */
public record CardRevealed(
        String handId,
        int cardIndex,
        Card card
) implements GameEvent {
}
