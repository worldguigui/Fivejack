package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.FiveDragonFormed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandBusted;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;

/**
 * 倍率规则（§3.1）：按张数 1/1/2/4，第五张爆牌 8x、五小龙 12x；
 * 爆牌不改变倍率结构（8x 保留）；庄家倍率同表。
 */
class MultiplierTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** 两手初始：h1 = 2♥3♦（5 点）、h2 = 2♠3♣（5 点）、庄 = A♥A♦（12 点）；h1 抽牌 4♣ 5♠ 6♥。 */
    private static GameEngine startedForPlayerHits() {
        GameEngine engine = TestSupport.engine(
                c(Suit.HEARTS, Rank.ACE),      // 庄 暗1
                c(Suit.HEARTS, Rank.TWO),      // h1 暗1
                c(Suit.SPADES, Rank.TWO),      // h2 暗1
                c(Suit.DIAMONDS, Rank.ACE),    // 庄 暗2
                c(Suit.DIAMONDS, Rank.THREE),  // h1 暗2
                c(Suit.CLUBS, Rank.THREE),     // h2 暗2
                c(Suit.CLUBS, Rank.FOUR),      // h1 HIT 1
                c(Suit.SPADES, Rank.FIVE),     // h1 HIT 2
                c(Suit.HEARTS, Rank.SIX));     // h1 HIT 3 → 五小龙
        TestSupport.start(engine, 2);
        return engine;
    }

    /** 同上，但 h2 的抽牌为 4♦ 5♥ K♣（用于爆牌用例）。 */
    private static GameEngine startedForBust() {
        GameEngine engine = TestSupport.engine(
                c(Suit.HEARTS, Rank.ACE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.SPADES, Rank.TWO),
                c(Suit.DIAMONDS, Rank.ACE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.FOUR),   // h2 HIT 1 → 9
                c(Suit.HEARTS, Rank.FIVE),     // h2 HIT 2 → 14
                c(Suit.CLUBS, Rank.KING));     // h2 HIT 3 → 24 爆
        TestSupport.start(engine, 2);
        return engine;
    }

    @Test
    void hitMultiplierProgression() {
        GameEngine engine = startedForPlayerHits();
        // h1：2♥3♦=5 → HIT 4♣（3张 2x）→ HIT 5♠（4张 4x）
        var e1 = engine.playerHit("player-1", "hand-1");
        assertEquals(1, TestSupport.of(e1, MultiplierChanged.class).size());
        assertEquals(2, TestSupport.hand(engine, "hand-1").multiplier());

        var e2 = engine.playerHit("player-1", "hand-1");
        assertEquals(4, TestSupport.hand(engine, "hand-1").multiplier());

        // 第三张、第四张之间：明牌事件 faceUp=true（§6.1）
        assertEquals(1, TestSupport.of(e2, CardDealt.class).stream()
                .filter(CardDealt::faceUp).count());
    }

    @Test
    void fiveDragonGetsTwelveAndAutoStands() {
        GameEngine engine = startedForPlayerHits();
        engine.playerHit("player-1", "hand-1"); // 4♣ → 8 点 2x
        engine.playerHit("player-1", "hand-1"); // 5♠ → 12 点 4x
        var events = engine.playerHit("player-1", "hand-1"); // 6♥ → 18 点 五小龙

        FiveDragonFormed dragon = TestSupport.first(events, FiveDragonFormed.class);
        assertEquals("hand-1", dragon.handId());
        assertEquals(12, dragon.multiplier());
        assertEquals(HandStatus.FIVE_DRAGON, TestSupport.hand(engine, "hand-1").status());

        // 五小龙后该组不能再抽（§4.2）
        org.junit.jupiter.api.Assertions.assertThrows(
                com.fivedragon.game.action.GameRuleException.class,
                () -> engine.playerHit("player-1", "hand-1"));

        // 五小龙不立即结算：等待庄家最终倍率（无 HandSettled 事件）
        assertTrue(TestSupport.of(events, HandSettled.class).isEmpty());
    }

    @Test
    void fiveCardBustKeepsEightX() {
        GameEngine engine = startedForBust();
        // h2：2♠3♣=5 → HIT 4♦（9 点 2x）→ 5♥（14 点 4x）→ K♣（24 点 爆 8x）
        engine.playerHit("player-1", "hand-2");
        engine.playerHit("player-1", "hand-2");
        var events = engine.playerHit("player-1", "hand-2");

        HandBusted bust = TestSupport.first(events, HandBusted.class);
        assertEquals("hand-2", bust.handId());
        assertEquals(24, bust.points());

        // 爆牌：8x 保留；状态 BUST；不结算、无 HandSettled（§5.2）
        assertEquals(8, TestSupport.hand(engine, "hand-2").multiplier());
        assertEquals(HandStatus.BUST, TestSupport.hand(engine, "hand-2").status());
        assertTrue(TestSupport.of(events, HandSettled.class).isEmpty());
        org.junit.jupiter.api.Assertions.assertFalse(
                TestSupport.hand(engine, "hand-2").isSettled());

        // 爆牌后不能再抽（§5.2-4）
        org.junit.jupiter.api.Assertions.assertThrows(
                com.fivedragon.game.action.GameRuleException.class,
                () -> engine.playerHit("player-1", "hand-2"));
    }

    @Test
    void multiplierChangedOnlyFromThirdCard() {
        GameEngine engine = startedForPlayerHits();
        var e1 = engine.playerHit("player-1", "hand-1"); // 第 3 张 → 1x→2x
        List<MultiplierChanged> changes = TestSupport.of(e1, MultiplierChanged.class);
        assertEquals(1, changes.size());
        assertEquals(1, changes.get(0).oldValue());
        assertEquals(2, changes.get(0).newValue());
    }
}
