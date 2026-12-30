package com.fivedragon.game.hand;

import com.fivedragon.game.card.Card;

/**
 * 一张已经发出的牌：牌面 + 是否明牌。
 */
public record DealtCard(Card card, boolean faceUp) {
}
