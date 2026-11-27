package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.DealerBusted;
import com.fivedragon.game.event.DealerFiveDragon;
import com.fivedragon.game.event.DealerHoleRevealed;
import com.fivedragon.game.event.DealerStood;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.first;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：8.庄家初始21；9.庄家后续爆牌；10.庄家后续五小龙；11.双方同时五小龙；12.平局退款。 */
class DealerScenariosTest {

    private static java.util.Optional<HandSettled> settledFor(List<GameEvent> events, String handId) {
        return of(events, HandSettled.class).stream()
                .filter(s -> s.handId().equals(handId)).findFirst();
    }

    @Test
    @DisplayName("庄家初始 21（黑杰克）：播放特效后继续按普通点数比点，不做特殊结算")
    void dealerInitialTwentyOneComparesNormally() {
        Card[] order = {
                card(Suit.HEARTS, Rank.ACE),    // 庄家明牌
                card(Suit.SPADES, Rank.FIVE),   // hand-1 明牌
                card(Suit.CLUBS, Rank.TWO),     // hand-2 明牌
                card(Suit.CLUBS, Rank.KING),    // 庄家暗牌 → A(11)+K = 21（黑杰克）
                card(Suit.SPADES, Rank.SIX),    // hand-1 暗牌 → 11 点
                card(Suit.DIAMONDS, Rank.THREE),// hand-2 暗牌 → 5 点
                card(Suit.HEARTS, Rank.FIVE),   // hand-2 抽1 → 10
                card(Suit.SPADES, Rank.TWO),    // hand-2 抽2 → 12
                card(Suit.CLUBS, Rank.THREE)    // hand-2 抽3 → 15，五张 五小龙 mult=8×3=24
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        engine.playerHit("player-1", "hand-2");
        engine.playerHit("player-1", "hand-2");
        engine.playerHit("player-1", "hand-2");
        assertEquals(HandStatus.FIVE_DRAGON, hand(engine, "hand-2").status());
        assertEquals(24, hand(engine, "hand-2").multiplier());

        engine.playerStand("player-1", "hand-1"); // 11 点
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 庄家回合：揭暗牌发现黑杰克 → 播放特效事件，但仍按普通点数继续
        engine.dealerStep();
        List<com.fivedragon.game.event.DealerBlackjack> blackjacks =
                of(engine.game().events(), com.fivedragon.game.event.DealerBlackjack.class);
        assertEquals(1, blackjacks.size(), "庄家黑杰克播放独家特效");
        assertEquals(21, blackjacks.get(0).total());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase(), "特效后仍在庄家比点阶段");

        engine.dealerStep(); // 庄家 21 停牌（AI: ≥21 不抽）→ 结算
        assertEquals(GamePhase.SETTLED, engine.game().phase());

        // hand-1: 11 点 vs 庄家 21 点 → 普通比点落败（庄家 21 无特殊结算）
        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.LOSE, h1.outcome());
        assertEquals(0, h1.payout());

        // hand-2: 玩家五小龙独立获得特殊正向收益，不受庄家 21 影响
        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.FIVE_DRAGON_WIN, h2.outcome());
        assertEquals(100 + 100 * 24 * 3, h2.payout());
    }

    @Test
    @DisplayName("平点比牌数：玩家牌少者胜（同 17 点，2 张 vs 3 张）")
    void tieBreakFewerCardsWins() {
        Card[] order = {
                card(Suit.SPADES, Rank.SIX),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.CLUBS, Rank.TWO),     // hand-2 明牌
                card(Suit.SPADES, Rank.SEVEN),  // 庄家暗牌 → 13 点
                card(Suit.HEARTS, Rank.EIGHT),  // hand-1 暗牌 → 17 点（2 张）
                card(Suit.CLUBS, Rank.SIX),     // hand-2 暗牌 → 8 点
                card(Suit.DIAMONDS, Rank.FOUR)  // 庄家抽1 → 17 点（3 张）
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1"); // 17 点 2 张
        engine.playerStand("player-1", "hand-2"); // 8 点

        engine.dealerStep(); // 揭暗牌 13
        engine.dealerStep(); // 13 < 17 抽牌 → 17（3 张），AI 待决策
        engine.dealerStep(); // 17 ≥ 17 停牌 → 结算

        assertEquals(GamePhase.SETTLED, engine.game().phase());

        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.WIN, h1.outcome(), "同 17 点，2 张胜庄家 3 张");
        assertEquals(200, h1.payout());
        assertTrue(h1.note().contains("牌少者胜"));

        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome());
    }

    @Test
    @DisplayName("平点比牌数：庄家牌少时玩家落败（同 17 点，3 张 vs 2 张）")
    void tieBreakMoreCardsLoses() {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.SEVEN),  // hand-1 明牌
                card(Suit.DIAMONDS, Rank.TWO),  // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌 → 17 点（2 张）
                card(Suit.SPADES, Rank.SIX),    // hand-1 暗牌 → 13 点
                card(Suit.HEARTS, Rank.THREE),  // hand-2 暗牌 → 5 点
                card(Suit.CLUBS, Rank.FOUR)     // hand-1 抽1 → 17 点（3 张）
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        engine.playerHit("player-1", "hand-1");  // 13 → 17（3 张）
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2"); // 5 点

        engine.dealerStep(); // 揭暗牌 17
        engine.dealerStep(); // 17 ≥ 17 停牌结算

        assertEquals(GamePhase.SETTLED, engine.game().phase());

        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.LOSE, h1.outcome(), "同 17 点，庄家 2 张胜玩家 3 张");
        assertTrue(h1.note().contains("牌少者胜"));
        assertEquals(0, h1.payout());

        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome());
    }

    @Test
    @DisplayName("庄家后续爆牌：所有未提前比点的普通牌组获得正向收益")
    void dealerBusts() {
        Card[] order = {
                card(Suit.SPADES, Rank.SIX),    // 庄家明牌
                card(Suit.HEARTS, Rank.FOUR),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.TWO),  // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌 → 13 点
                card(Suit.SPADES, Rank.FIVE),   // hand-1 暗牌 → 9 点
                card(Suit.HEARTS, Rank.THREE),  // hand-2 暗牌 → 5 点
                card(Suit.DIAMONDS, Rank.TEN)   // 庄家抽牌 → 23 爆牌
        };
        GameEngine engine = engine(Rules.defaults(), new ThresholdDealerAi(), order);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1"); // 9 点
        engine.playerStand("player-1", "hand-2"); // 5 点

        engine.dealerStep(); // 揭暗牌 13
        engine.dealerStep(); // 抽牌 → 23 爆牌 → 结算

        assertEquals(GamePhase.SETTLED, engine.game().phase());
        assertEquals(1, of(engine.game().events(), DealerBusted.class).size());
        assertTrue(hand(engine, "hand-1").isSettled());

        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.WIN, h1.outcome(), "9 点弱牌也因庄家爆牌获胜");
        assertEquals(200, h1.payout(), "未抽牌倍率 1，总返还 = 100 + 100");
        assertEquals(100, h1.netProfit());

        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.WIN, h2.outcome());
    }

    @Test
    @DisplayName("庄家后续五小龙：普通牌组仍按点数比较，玩家点数高则胜")
    void dealerFiveDragonNormalHandsStillCompare() {
        Card[] order = {
                card(Suit.SPADES, Rank.TWO),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
                card(Suit.CLUBS, Rank.THREE),   // 庄家暗牌 → 5 点
                card(Suit.SPADES, Rank.SEVEN),  // hand-1 暗牌 → 16 点
                card(Suit.HEARTS, Rank.SEVEN),  // hand-2 暗牌 → 12 点
                card(Suit.DIAMONDS, Rank.TWO),  // 庄家抽1 → 7
                card(Suit.CLUBS, Rank.FOUR),    // 庄家抽2 → 11
                card(Suit.HEARTS, Rank.FOUR)    // 庄家抽3 → 15，五张 五小龙
        };
        GameEngine engine = engine(Rules.defaults(), new ThresholdDealerAi(), order);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1"); // 16
        engine.playerStand("player-1", "hand-2"); // 12

        engine.dealerStep(); // 揭暗牌 5
        engine.dealerStep(); // 抽 → 7
        engine.dealerStep(); // 抽 → 11
        engine.dealerStep(); // 抽 → 15 五小龙 → 结算

        assertEquals(GamePhase.SETTLED, engine.game().phase());
        assertEquals(1, of(engine.game().events(), DealerFiveDragon.class).size());
        assertTrue(engine.game().dealer().isFiveDragon());

        // 庄家 15 点：hand-1 16 点胜，hand-2 12 点负
        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.WIN, h1.outcome(), "16 > 15，庄家五小龙不影响普通比点");
        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome());
    }

    @Test
    @DisplayName("双方同时五小龙：特殊收益独立计算，互不抵消")
    void bothFiveDragon() {
        Card[] fixed = {
                card(Suit.SPADES, Rank.TWO),    // 庄家明牌
                card(Suit.HEARTS, Rank.TWO),    // hand-1 明牌
                card(Suit.DIAMONDS, Rank.NINE), // hand-2 明牌
                card(Suit.CLUBS, Rank.THREE),   // 庄家暗牌 → 5 点
                card(Suit.SPADES, Rank.THREE),  // hand-1 暗牌 → 5 点
                card(Suit.HEARTS, Rank.SEVEN),  // hand-2 暗牌 → 16 点
                card(Suit.DIAMONDS, Rank.TWO),  // 庄家抽1 → 7
                card(Suit.CLUBS, Rank.TWO),     // 庄家抽2 → 9
                card(Suit.HEARTS, Rank.THREE),  // 庄家抽3 → 12
                card(Suit.SPADES, Rank.FIVE),   // 庄家抽4 → 17，五张 五小龙
                card(Suit.HEARTS, Rank.FOUR),   // hand-1 抽1 → 9
                card(Suit.DIAMONDS, Rank.FOUR), // hand-1 抽2 → 13
                card(Suit.HEARTS, Rank.FIVE)    // hand-1 抽3 → 18，五张 五小龙 mult=8×3=24
        };
        GameEngine engine2 = engine(Rules.defaults(), new ThresholdDealerAi(), fixed);
        start(engine2, 2);

        engine2.playerHit("player-1", "hand-1");
        engine2.playerHit("player-1", "hand-1");
        engine2.playerHit("player-1", "hand-1");
        assertEquals(HandStatus.FIVE_DRAGON, hand(engine2, "hand-1").status());

        engine2.playerStand("player-1", "hand-2"); // 16 点 vs 庄家五小龙 18 点 → LOSE

        // 消耗顺序：h1 三次 HIT 先抽走 D2/C2/H3（→ 12 点五小龙），
        // 庄家回合再抽 S5/H4/D4（5→10→14→18，第五张 → 庄家五小龙 → 结算）
        engine2.dealerStep(); // 揭暗牌 5
        engine2.dealerStep(); // 抽 → 10
        engine2.dealerStep(); // 抽 → 14
        engine2.dealerStep(); // 抽 → 18，第五张牌 → 庄家五小龙 → 结算

        assertEquals(GamePhase.SETTLED, engine2.game().phase());
        assertEquals(1, of(engine2.game().events(), DealerFiveDragon.class).size());
        assertEquals(18, engine2.game().dealer().hand().totalPoints(engine2.game().rules()));

        HandSettled h1 = settledFor(engine2.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.FIVE_DRAGON_WIN, h1.outcome());
        assertEquals(12, hand(engine2, "hand-1").totalPoints(engine2.game().rules()));
        assertEquals(100 + 100 * 24 * 3, h1.payout(), "双方五小龙互不抵消，玩家五小龙足额获得特殊收益");

        HandSettled h2 = settledFor(engine2.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome(), "16 < 18，庄家五小龙不影响普通比点");
    }

    @Test
    @DisplayName("普通点数相同退款，庄家停牌后结算")
    void pushOnEqualPoints() {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌 → 17 点
                card(Suit.SPADES, Rank.EIGHT),  // hand-1 暗牌 → 17 点
                card(Suit.HEARTS, Rank.TWO),    // hand-2 暗牌 → 7 点
        };
        GameEngine engine = engine(Rules.defaults(), new ThresholdDealerAi(), order);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1"); // 17
        engine.playerStand("player-1", "hand-2"); // 7

        engine.dealerStep(); // 揭暗牌 17
        engine.dealerStep(); // 停牌（≥17）

        assertEquals(1, of(engine.game().events(), DealerStood.class).size());
        HandSettled h1 = settledFor(engine.game().events(), "hand-1").orElseThrow();
        assertEquals(HandOutcome.PUSH, h1.outcome());
        assertEquals(100, h1.payout(), "平局退还底注");
        assertEquals(0, h1.netProfit());

        HandSettled h2 = settledFor(engine.game().events(), "hand-2").orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome());
    }

    @Test
    @DisplayName("庄家揭暗牌前，暗牌事件对玩家隐藏牌面")
    void dealerHoleHiddenUntilReveal() {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌
                card(Suit.SPADES, Rank.EIGHT),  // hand-1 暗牌
                card(Suit.HEARTS, Rank.TWO),    // hand-2 暗牌
        };
        GameEngine engine = engine(Rules.defaults(), new ThresholdDealerAi(), order);
        start(engine, 2);

        // 发牌阶段：庄家暗牌的 CardDealt 事件是暗牌（faceUp=false）
        List<CardDealt> dealerDeals = of(engine.game().events(), CardDealt.class).stream()
                .filter(e -> e.ownerId().equals("dealer")).toList();
        assertEquals(2, dealerDeals.size());
        assertFalse(dealerDeals.get(1).faceUp());

        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");

        GameEngine.DealerStepResult step = engine.dealerStep();
        DealerHoleRevealed reveal = first(step.events(), DealerHoleRevealed.class);
        assertEquals(17, reveal.total(), "揭牌事件携带完整点数");
        assertTrue(engine.game().dealer().isHoleRevealed());
    }
}
