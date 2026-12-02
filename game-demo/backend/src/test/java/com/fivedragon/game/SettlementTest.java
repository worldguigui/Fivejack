package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.DealerContext;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;

/**
 * 比点与结算规则（§7/§8）：结算金额 = 100×玩家倍率×庄家倍率，双向转移；
 * 正式比点时爆牌最低；庄家爆牌时未比点手牌统一玩家获胜（§9.4）；
 * 同点牌少者胜、同点同张平局；五小龙层级；Jack 固定 400。
 */
class SettlementTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** 庄家 AI：只在张数不足 minCards 时抽牌，便于控制庄家终态。 */
    private static DealerAi dealerHitsUntil(int minCards) {
        return new DealerAi() {
            @Override
            public boolean shouldHit(DealerContext context) {
                return context.cardCount() < minCards;
            }
        };
    }

    private static final DealerAi DEALER_NEVER_HITS = ctx -> false;

    /** 全部玩家手牌 STAND，进入庄家回合，并让庄家按 AI 走完（返回全部事件）。 */
    private static List<GameEvent> playDealerTurn(GameEngine engine) {
        var events = new java.util.ArrayList<GameEvent>();
        for (var hand : engine.game().allHands()) {
            if (hand.status() == HandStatus.PLAYING) {
                events.addAll(engine.playerStand("player-1", hand.id()));
            }
        }
        int guard = 0;
        while (engine.game().phase() == GamePhase.DEALER_TURN && guard++ < 20) {
            events.addAll(engine.dealerStep().events());
        }
        return events;
    }

    private static HandSettled settledOf(List<GameEvent> events, String handId) {
        return TestSupport.of(events, HandSettled.class).stream()
                .filter(s -> s.handId().equals(handId))
                .findFirst()
                .orElseThrow();
    }

    @Test
    void settlementIsBaseBetTimesBothMultipliers() {
        // h1 = 10♥J♦（20，1x）、h2 = 2♥3♦（5，1x）、庄 = 9♠8♦（17，停牌，1x）
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.JACK),
                c(Suit.DIAMONDS, Rank.THREE));
        TestSupport.start(engine, 2);
        var events = playDealerTurn(engine);

        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome());
        assertEquals(100, h1.amount()); // 100×1×1
        assertEquals(100, h1.playerDelta());
        assertEquals(-100, h1.dealerDelta());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.LOSE, h2.outcome());
        assertEquals(-100, h2.playerDelta());
        assertEquals(100, h2.dealerDelta());

        // 余额：+100 −100 → 5000 不变；庄家增量 0
        assertEquals(5000, TestSupport.player(engine).balance());
        assertEquals(0, engine.game().dealerDelta());
    }

    @Test
    void playerMultiplierRaisesStakeBothWays() {
        // h1 抽两张 → 4 张 4x（2♥3♦4♣5♠=14）；庄 9♠3♦=12 停牌 1x
        GameEngine engine = TestSupport.engine(DEALER_NEVER_HITS,
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.SPADES, Rank.FIVE));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1"); // h1 → 4 张 14 点 4x
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);
        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome()); // 14 vs 12
        assertEquals(400, h1.amount()); // 100×4×1
        assertEquals(4, h1.playerMultiplier());
        assertEquals(1, h1.dealerMultiplier());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.LOSE, h2.outcome()); // 5 vs 12
        assertEquals(-100, h2.playerDelta()); // 100×1×1

        assertEquals(5300, TestSupport.player(engine).balance()); // 5000 +400 −100
        assertEquals(-300, engine.game().dealerDelta());
    }

    @Test
    void dealerBustPaysUnrevealedBustedHandAsWin() {
        // h1：10♥9♦ + 8♣ = 27 爆（2x，未比点）；h2：2♥3♦（1x）；庄：9♠8♦ + 10♠ = 27 爆（2x）
        // 庄家爆牌时，尚未正式比点的 h1 即使内部已爆也按玩家获胜结算（§9.4 庄家爆牌），
        // 不判"双方爆牌平局"——玩家暗牌未被揭示前，爆牌不是可用于比点的公开结果。
        GameEngine engine = TestSupport.engine(dealerHitsUntil(3),
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.EIGHT),
                c(Suit.SPADES, Rank.TEN));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1"); // h1 爆（仍 PLAYING）
        engine.playerStand("player-1", "hand-1"); // 玩家主动停牌（未比点，暗牌未揭示）
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);

        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome()); // 庄家爆牌 → 未比点手牌获胜
        assertEquals(400, h1.amount()); // 100×2×2（庄家 3 张爆 → 2x）
        assertEquals(400, h1.playerDelta());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.WIN, h2.outcome()); // 普通未爆胜庄家爆牌
        assertEquals(200, h2.amount()); // 100×1×2
        assertEquals(2, h2.dealerMultiplier());

        assertEquals(5600, TestSupport.player(engine).balance()); // 5000 +400 +200
        assertEquals(-600, engine.game().dealerDelta());
    }

    @Test
    void bustLosesToAnyNonBust() {
        // h1：10♥10♦ + 10♣ = 30 爆（3 张 2x）；庄：9♠8♦ = 17 停牌（1x）
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.TEN));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1"); // 爆 30
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);
        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.LOSE, h1.outcome());
        assertEquals(200, h1.amount()); // 100×2×1：爆牌保留倍率参与公式
        assertEquals(2, h1.playerMultiplier());
        assertEquals(-200, h1.playerDelta());
    }

    @Test
    void fiveDragonBeatsNormalHand() {
        // h1：2♥3♦+4♣5♠6♥ = 20 五小龙 12x；h2：10♥9♦=19（2 张 1x）；庄：9♠10♦=19（1x）
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.SPADES, Rank.FIVE),
                c(Suit.HEARTS, Rank.SIX));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1"); // 五小龙 12x

        var events = playDealerTurn(engine);
        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome()); // 五小龙胜普通未爆牌
        assertEquals(1200, h1.amount()); // 100×12×1
        assertEquals(1200, h1.playerDelta());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.PUSH, h2.outcome()); // 19 vs 19，均 2 张 → 平局
        assertEquals(0, h2.playerDelta());

        assertEquals(6200, TestSupport.player(engine).balance()); // 5000 +1200
        assertEquals(-1200, engine.game().dealerDelta());
    }

    @Test
    void fiveDragonCanLoseAndUsesNormalFormula() {
        // h1 五小龙（20 点 12x）；庄：2♠3♥ → 阈值 AI 抽到五张五小龙（12x）→ 双五龙平局
        // h2：9♥8♦（17，1x）负庄家五小龙 → 100×1×12 = 1200 由玩家支付
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.TWO),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.NINE),
                c(Suit.HEARTS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.SPADES, Rank.FIVE),
                c(Suit.HEARTS, Rank.SIX),
                c(Suit.DIAMONDS, Rank.FOUR),
                c(Suit.CLUBS, Rank.FIVE),
                c(Suit.SPADES, Rank.SIX));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1"); // h1 五小龙 20
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);

        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.PUSH, h1.outcome()); // 双方五小龙平局
        assertEquals(0, h1.playerDelta());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.LOSE, h2.outcome());
        assertEquals(1200, h2.amount()); // 100×1×12
        assertEquals(-1200, h2.playerDelta());
        assertEquals(12, h2.dealerMultiplier());

        assertEquals(3800, TestSupport.player(engine).balance()); // 5000 −1200
        assertEquals(1200, engine.game().dealerDelta());
    }

    @Test
    void equalPointsFewerCardsWins() {
        // 庄：10♠8♦A♣ = 19（3 张，2x）；h1：10♥9♦ = 19（2 张 1x）→ 牌少者胜
        GameEngine engine = TestSupport.engine(dealerHitsUntil(3),
                c(Suit.SPADES, Rank.TEN),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.ACE));
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);

        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome());
        assertEquals(200, h1.amount()); // 100×1×2（庄 3 张 → 2x）
        assertEquals(2, h1.dealerMultiplier());
        assertTrue(h1.note().contains("牌少者胜"));

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.LOSE, h2.outcome()); // 5 vs 19
        assertEquals(-200, h2.playerDelta());
    }

    @Test
    void equalPointsAndCardsIsPush() {
        // 庄：10♠8♦A♣ = 19（3 张 2x）；h1：8♥9♦+2♥ = 19（3 张 2x）→ 同点同张平局
        GameEngine engine = TestSupport.engine(dealerHitsUntil(3),
                c(Suit.SPADES, Rank.TEN),
                c(Suit.HEARTS, Rank.EIGHT),
                c(Suit.CLUBS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.CLUBS, Rank.ACE));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1"); // h1 第 3 张 2♥ → 19
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");

        var events = playDealerTurn(engine);
        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.PUSH, h1.outcome()); // 19 点 3 张 vs 19 点 3 张
        assertEquals(0, h1.playerDelta());
        // h2（2♣3♦ = 5）负庄家 19：100×1×2 = 200 由玩家支付
        assertEquals(200, engine.game().dealerDelta());
    }
}
