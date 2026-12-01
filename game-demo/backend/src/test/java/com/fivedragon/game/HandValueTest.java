package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.hand.DealtCard;
import com.fivedragon.game.rule.HandValueCalculator;
import com.fivedragon.game.state.Rules;

/**
 * 点数计算规则（§2.2/§2.3）：A=1/11、大小王=0/10 自适应，
 * 优先取不超过 21 的最大点数；所有组合均爆时取最小合法总点数。
 */
class HandValueTest {

    private static final Rules RULES = Rules.defaults();

    private static int points(Card... cards) {
        List<DealtCard> dealt = new java.util.ArrayList<>();
        for (Card card : cards) {
            dealt.add(new DealtCard(card, true));
        }
        return HandValueCalculator.points(dealt, RULES);
    }

    private static Card c(Rank rank) {
        return new Card(Suit.SPADES, rank);
    }

    @Test
    void aceCountsAsOneOrEleven() {
        assertEquals(20, points(c(Rank.ACE), c(Rank.NINE)));          // A+9 → 20
        assertEquals(15, points(c(Rank.ACE), c(Rank.NINE), c(Rank.FIVE))); // A+9+5 → 15
        assertEquals(21, points(c(Rank.ACE), c(Rank.KING)));          // A+K → 21
        assertEquals(12, points(c(Rank.ACE), c(Rank.ACE)));           // A+A → 12（一张 11 一张 1）
        assertEquals(12, points(c(Rank.ACE), c(Rank.ACE), c(Rank.TEN))); // 双 A 均按 1 → 12
    }

    @Test
    void jokersCountAsZeroOrTen() {
        assertEquals(10, points(c(Rank.JOKER_BIG)));                  // 大王单独 → 10（0+10 升值）
        assertEquals(10, points(c(Rank.JOKER_SMALL)));                // 小王单独 → 10
        assertEquals(21, points(c(Rank.ACE), c(Rank.JOKER_BIG)));     // A(11)+王(10) → 21
        assertEquals(20, points(c(Rank.JOKER_SMALL), c(Rank.JOKER_BIG))); // 王+王 → 20
        assertEquals(15, points(c(Rank.JOKER_SMALL), c(Rank.FIVE)));  // 王(10)+5 → 15
    }

    @Test
    void faceCardsAreTen() {
        assertEquals(10, points(c(Rank.JACK)));
        assertEquals(10, points(c(Rank.QUEEN)));
        assertEquals(10, points(c(Rank.KING)));
        assertEquals(10, points(c(Rank.TEN)));
        assertEquals(20, points(c(Rank.QUEEN), c(Rank.KING)));
    }

    @Test
    void bustUsesMinimumLegalTotal() {
        // A+K+Q+2：所有组合均超过 21 → 爆牌，展示最小合法总点数 23
        assertEquals(23, points(c(Rank.ACE), c(Rank.KING), c(Rank.QUEEN), c(Rank.TWO)));
        assertTrue(RULES.isBust(points(c(Rank.ACE), c(Rank.KING), c(Rank.QUEEN), c(Rank.TWO))));
        assertFalse(RULES.isBust(points(c(Rank.ACE), c(Rank.KING))));
    }

    @Test
    void fiveDragonEligibilityRequiresUnderBustLimit() {
        assertTrue(RULES.isFiveDragonEligible(5, 20));
        assertFalse(RULES.isFiveDragonEligible(5, 22));
        assertFalse(RULES.isFiveDragonEligible(4, 20));
    }

    @Test
    void multiplierTableByCardCount() {
        // §3.1：1~2 张 1x、3 张 2x、4 张 4x、5 张爆 8x、5 张五小龙 12x
        assertEquals(1, RULES.multiplierFor(1, false));
        assertEquals(1, RULES.multiplierFor(2, false));
        assertEquals(2, RULES.multiplierFor(3, false));
        assertEquals(4, RULES.multiplierFor(4, false));
        assertEquals(8, RULES.multiplierFor(5, true));
        assertEquals(12, RULES.multiplierFor(5, false));
    }

    @Test
    void operationSecondsFormula() {
        // §16.4：60 秒基础 + 每组 4 秒
        assertEquals(68, RULES.operationSecondsFor(2));
        assertEquals(116, RULES.operationSecondsFor(14));
    }
}
