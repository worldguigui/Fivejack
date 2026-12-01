package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.StartConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Deck;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Shuffler;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DeckReshuffled;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.JackFormed;
import com.fivedragon.game.hand.HandStatus;

/**
 * 发牌规则（§2.1/§6.1/§9.1/§9.2）：54 张牌、两轮全暗牌（庄家 → 各组依次）、
 * 玩家自己的暗牌发牌后即可见、组数 2~14。
 */
class DealingTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    @Test
    void deckContains54CardsIncludingJokers() {
        Deck deck = Deck.standard(true, cards -> cards);
        assertEquals(54, deck.remaining());
        Deck noJokers = Deck.standard(false, cards -> cards);
        assertEquals(52, noJokers.remaining());
    }

    @Test
    void dealTwoHiddenRoundsInOrder() {
        // 2 组手牌 → 发牌顺序：庄暗1, h1暗1, h2暗1, 庄暗2, h1暗2, h2暗2
        GameEngine engine = TestSupport.engine(
                c(Suit.HEARTS, Rank.TWO),      // 庄 暗1
                c(Suit.SPADES, Rank.THREE),    // h1 暗1
                c(Suit.CLUBS, Rank.FOUR),      // h2 暗1
                c(Suit.HEARTS, Rank.FIVE),     // 庄 暗2
                c(Suit.SPADES, Rank.SIX),      // h1 暗2
                c(Suit.CLUBS, Rank.SEVEN));    // h2 暗2
        List<GameEvent> events = TestSupport.start(engine, 2);

        List<CardDealt> deals = TestSupport.of(events, CardDealt.class);
        // 全部暗牌：第三张及之后才是明牌
        assertEquals(6, deals.size());
        assertTrue(deals.stream().noneMatch(CardDealt::faceUp));

        // 庄家两张暗牌对玩家不可见（无 CardRevealed 庄家事件）
        List<CardRevealed> reveals = TestSupport.of(events, CardRevealed.class);
        assertEquals(4, reveals.size()); // h1 两张 + h2 两张（庄家暗牌无提前可见事件）
        assertTrue(reveals.stream().allMatch(r -> !r.handId().equals("dealer")));
        // 顺序：h1暗1(0) → h2暗1(0) → h1暗2(1) → h2暗2(1)
        assertEquals(0, reveals.get(0).cardIndex());
        assertEquals(0, reveals.get(1).cardIndex());
        assertEquals(1, reveals.get(2).cardIndex());
        assertEquals(1, reveals.get(3).cardIndex());

        // 各组两张暗牌，点数已可内部计算（h1 = 3+6 = 9）
        assertEquals(2, TestSupport.hand(engine, "hand-1").cardCount());
        assertEquals(9, TestSupport.hand(engine, "hand-1").totalPoints(engine.rules()));
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-1").status());
        assertEquals(11, TestSupport.hand(engine, "hand-2").totalPoints(engine.rules()));
    }

    @Test
    void handCountBounds() {
        GameEngine engine = TestSupport.engine();
        assertThrows(GameRuleException.class, () -> TestSupport.start(engine, 1));
        assertThrows(GameRuleException.class, () -> TestSupport.start(engine, 15));
        TestSupport.start(engine, 2);
        TestSupport.start(engine, 14);
    }

    @Test
    void playerJackDetectedAtSecondDealRound() {
        // h1 = A♠ + K♥ → 21 → Jack：+400 立即结算
        GameEngine engine = TestSupport.engine(
                c(Suit.HEARTS, Rank.TWO),      // 庄 暗1
                c(Suit.SPADES, Rank.ACE),      // h1 暗1
                c(Suit.CLUBS, Rank.FOUR),      // h2 暗1
                c(Suit.HEARTS, Rank.KING),     // 庄 暗2
                c(Suit.DIAMONDS, Rank.KING),   // h1 暗2 → 21
                c(Suit.CLUBS, Rank.FIVE));     // h2 暗2
        List<GameEvent> events = TestSupport.start(engine, 2);

        JackFormed jack = TestSupport.first(events, JackFormed.class);
        assertEquals("hand-1", jack.handId());
        assertEquals(400, jack.bonus());

        // 立即结算：+400，余额 5400
        assertEquals(5400, TestSupport.player(engine).balance());
        assertTrue(TestSupport.hand(engine, "hand-1").isSettled());
        assertEquals(HandStatus.JACK, TestSupport.hand(engine, "hand-1").status());
        // 未抽到 Jack 的组仍在操作中
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-2").status());
    }

    @Test
    void deckReshufflesWhenExhausted() {
        Deck deck = Deck.standard(true, cards -> cards);
        for (int i = 0; i < 54; i++) {
            deck.draw();
        }
        assertTrue(deck.isEmpty());
        // 引擎抽牌时自动重洗（此处直接验证 Deck.reset 语义 + 事件在引擎测试中覆盖）
        deck.reset();
        assertEquals(54, deck.remaining());

        // 引擎层面：把牌堆打空后 HIT 触发 DeckReshuffled
        GameEngine engine = TestSupport.engine();
        TestSupport.start(engine, 2);
        var deckRef = engine.game().deck();
        while (!deckRef.isEmpty()) {
            deckRef.draw();
        }
        var events = engine.playerHit("player-1", "hand-1");
        assertEquals(1, TestSupport.of(events, DeckReshuffled.class).size());
    }

    @Test
    void startRequiresPositiveConfig() {
        GameEngine engine = TestSupport.engine();
        assertThrows(GameRuleException.class, () -> engine.startGame(
                new StartConfig(2, 0, 60, "玩家", 5000)));
        assertThrows(GameRuleException.class, () -> engine.startGame(
                new StartConfig(2, 100, 0, "玩家", 5000)));
    }
}
