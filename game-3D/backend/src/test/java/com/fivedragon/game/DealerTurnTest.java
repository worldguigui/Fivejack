package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.DealerChoice;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.DealerContext;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DealerBlackjack;
import com.fivedragon.game.event.DealerHoleRevealed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;

/**
 * 第四轮庄家规则（§9.4/§10）：揭全部暗牌 → 可提前比点（只能选已结束操作、
 * 未结算的手牌；比点揭玩家暗牌并当场锁定）→ 抽牌/停牌 → 终局统一结算；
 * 系统庄随机提前比点约一半（向下取整，§16.5）；庄家 Jack（21 点）正常比点。
 */
class DealerTurnTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    private static final DealerAi DEALER_HITS_ONCE = new DealerAi() {
        @Override
        public boolean shouldHit(DealerContext context) {
            return context.cardCount() < 3;
        }
    };

    private static HandSettled settledOf(List<GameEvent> events, String handId) {
        return TestSupport.of(events, HandSettled.class).stream()
                .filter(s -> s.handId().equals(handId))
                .findFirst()
                .orElseThrow();
    }

    /** 基础局：庄 9♠8♦（17，后续 HIT A♣→18）、h1 10♥9♦（19）、h2 2♥3♦（5）。 */
    private static GameEngine baseEngine(DealerAi ai) {
        return TestSupport.engine(ai,
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.ACE));
    }

    @Test
    void dealerTurnRevealsBothHoleCards() {
        GameEngine engine = baseEngine(new com.fivedragon.game.dealer.ThresholdDealerAi());
        TestSupport.start(engine, 2);
        // 所有人结束操作 → 进入庄家回合的瞬间，庄家暗牌自动亮出（无需庄家先行动）
        var standEvents = engine.playerStand("player-1", "hand-1");
        assertFalse(engine.game().dealer().isHoleRevealed(), "仅一手停牌时尚未进入庄家回合，暗牌未揭");
        var events = engine.playerStand("player-1", "hand-2").stream()
                .filter(e -> e instanceof CardRevealed || e instanceof DealerHoleRevealed)
                .toList();
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        assertTrue(engine.game().dealer().isHoleRevealed(), "进入庄家回合时庄家暗牌应自动揭开");

        List<CardRevealed> reveals = TestSupport.of(events, CardRevealed.class);
        assertEquals(2, reveals.size());
        assertEquals("dealer", reveals.get(0).handId());
        assertEquals(0, reveals.get(0).cardIndex());
        assertEquals(1, reveals.get(1).cardIndex());
        assertEquals(17, TestSupport.first(events, DealerHoleRevealed.class).total());
        assertTrue(engine.game().dealer().isHoleRevealed());
    }

    @Test
    void dealerCanCompareDuringPlayerOperationPhase() {
        // §10.1：第三轮玩家操作阶段，庄家即可对已停牌手牌提前比点（无需等全员结束）
        GameEngine engine = baseEngine(new com.fivedragon.game.dealer.ThresholdDealerAi());
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1"); // h1 已停牌；h2 仍在操作中
        assertEquals(GamePhase.OPERATION, engine.game().phase());

        var events = engine.dealerCompare("hand-1");
        assertEquals(1, TestSupport.of(events, HandSettled.class).size());
        assertEquals(5100, TestSupport.player(engine).balance()); // 19 vs 庄 17 → +100

        // 比点不揭示庄家暗牌、不推进阶段；h2 仍可继续操作
        assertFalse(engine.game().dealer().isHoleRevealed());
        assertEquals(GamePhase.OPERATION, engine.game().phase());
        engine.playerStand("player-1", "hand-2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
    }

    @Test
    void earlyCompareRevealsAndLocksSettlement() {
        GameEngine engine = baseEngine(DEALER_HITS_ONCE);
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1"); // h1 = 19，可提前比点
        engine.playerStand("player-1", "hand-2"); // h2 留待终局结算
        // 进入庄家回合庄家暗牌已自动揭开；此时庄家仍为 2 张 17（1x）——先比点锁定

        var events = engine.dealerCompare("hand-1").stream()
                .filter(e -> !(e instanceof com.fivedragon.game.event.CardRevealed))
                .toList();
        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome()); // 19 vs 17
        assertEquals(100, h1.amount()); // 100×1×1：比点时庄家 1x
        assertEquals(1, h1.dealerMultiplier());
        assertEquals(5100, TestSupport.player(engine).balance());

        // 庄家继续抽牌 → 倍率变 2x，但 h1 已锁定：不再重新结算
        engine.dealerStep(); // HIT：A♣ → 18，3 张 2x
        engine.dealerStep(); // STAND → 终局结算 h2

        // h1 只结算一次
        assertEquals(1, TestSupport.of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).count());
        // h2 终局：5 vs 18 → 100×1×2 = 200 由玩家支付
        HandSettled h2 = settledOf(engine.game().events(), "hand-2");
        assertEquals(HandOutcome.LOSE, h2.outcome());
        assertEquals(200, h2.amount());
        assertEquals(2, h2.dealerMultiplier());
        assertEquals(4900, TestSupport.player(engine).balance());
        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }

    @Test
    void earlyCompareValidations() {
        GameEngine engine = baseEngine(DEALER_HITS_ONCE);
        TestSupport.start(engine, 2);

        // 操作中的手牌不能比点（即使还在第三轮）
        GameRuleException playing = assertThrows(GameRuleException.class,
                () -> engine.dealerCompare("hand-1"));
        assertEquals(GameRuleException.HAND_NOT_ACTIVE, playing.code());

        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");
        engine.dealerCompare("hand-1");
        // 重复比点同一组拒绝
        GameRuleException settled = assertThrows(GameRuleException.class,
                () -> engine.dealerCompare("hand-1"));
        assertEquals(GameRuleException.INVALID_ACTION, settled.code());

        // 不存在的手牌
        assertThrows(GameRuleException.class, () -> engine.dealerCompare("hand-9"));
    }

    @Test
    void autoCompareSettlesHalfOfEligibleHands() {
        // 2 组可比点 → floor(2/2)=1 组被随机比点
        GameEngine engine = baseEngine(new com.fivedragon.game.dealer.ThresholdDealerAi());
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        var events = engine.dealerAutoCompare();
        long settled = TestSupport.of(events, HandSettled.class).size();
        assertEquals(1, settled);
        // 剩余 1 组等待终局结算；庄家回合尚未结束
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        assertEquals(1, engine.earlyCompareCandidates().size());
    }

    @Test
    void autoCompareWorksWhenEnteringDealerTurn() {
        // 3 组手牌全部结束操作（h1 停牌 / h2 爆牌 / h3 停牌）→ 可比点 3 组 → floor(3/2)=1
        // 庄 9♠8♦(+A♣)、h1 10♥9♦、h2 10♣10♠(+K♥ 爆)、h3 2♣3♣
        GameEngine engine = TestSupport.engine(new com.fivedragon.game.dealer.ThresholdDealerAi(),
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.CLUBS, Rank.TEN),
                c(Suit.CLUBS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.SPADES, Rank.TEN),
                c(Suit.CLUBS, Rank.THREE),
                c(Suit.HEARTS, Rank.KING),   // h2 HIT → 30 爆牌
                c(Suit.CLUBS, Rank.ACE));
        TestSupport.start(engine, 3);
        engine.playerStand("player-1", "hand-1");
        engine.playerHit("player-1", "hand-2"); // h2 爆牌（30）：操作状态保持 PLAYING（§5.2）
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-2").status());
        engine.playerStand("player-1", "hand-2"); // 玩家主动停牌后进入待比点
        engine.playerStand("player-1", "hand-3");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 进入庄家回合时庄家暗牌已自动亮出；系统庄自动比点照常工作
        assertTrue(engine.game().dealer().isHoleRevealed(), "庄家暗牌在阶段切换时自动揭开");
        assertEquals(3, engine.earlyCompareCandidates().size());
        var events = engine.dealerAutoCompare();
        assertEquals(1, TestSupport.of(events, HandSettled.class).size()); // 向下取整 3/2 = 1
        assertEquals(2, engine.earlyCompareCandidates().size());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
    }

    @Test
    void dealerJackPlaysEventButComparesNormally() {
        // 庄 = A♠K♥（21，庄家 Jack）；h1 = 10♥9♦（19）；h2 = 2♥3♦
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.ACE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.KING),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.DIAMONDS, Rank.THREE));
        var events = TestSupport.start(engine, 2);

        // 庄家 Jack 无固定收益：无玩家 Jack 事件、余额未变
        assertTrue(TestSupport.of(events, com.fivedragon.game.event.JackFormed.class).isEmpty());
        assertEquals(5000, TestSupport.player(engine).balance());

        // 进入庄家回合自动揭暗牌，庄家 Jack 特效事件随揭示下发（21 点按普通比点继续）
        var reveal = new java.util.ArrayList<GameEvent>();
        reveal.addAll(engine.playerStand("player-1", "hand-1"));
        reveal.addAll(engine.playerStand("player-1", "hand-2"));
        assertEquals(21, TestSupport.first(reveal, DealerBlackjack.class).total());

        var rest = engine.dealerStep().events(); // 阈值 17 → 21 停牌，终局结算
        HandSettled h1 = settledOf(rest, "hand-1");
        assertEquals(HandOutcome.LOSE, h1.outcome()); // 19 负庄家 21
        assertEquals(-100, h1.playerDelta());
        // 庄家 21 点没有额外收益：金额就是 100×1×1
        assertEquals(100, h1.amount());
    }

    @Test
    void playerJackNotSettledAgainInFinalCompare() {
        // h1 = A♠K♥（21 → Jack +400）；h2 = 2♥3♦；庄 = 9♠8♦
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.SPADES, Rank.ACE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.HEARTS, Rank.KING),
                c(Suit.DIAMONDS, Rank.THREE));
        var events = TestSupport.start(engine, 2);

        // Jack 立即结算：+400
        HandSettled jack = TestSupport.first(events, HandSettled.class);
        assertEquals("hand-1", jack.handId());
        assertEquals(HandOutcome.JACK_WIN, jack.outcome());
        assertEquals(400, jack.amount());
        assertEquals(400, jack.playerDelta());
        assertEquals(-400, jack.dealerDelta());
        assertEquals(5400, TestSupport.player(engine).balance());

        engine.playerStand("player-1", "hand-2");
        playToEnd(engine);

        // 终局只结算 hand-2：Jack 组不参与二次结算（§4.1）
        long jackSettlements = TestSupport.of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).count();
        assertEquals(1, jackSettlements);
        // 余额 = 5400（Jack）− 100（h2 = 5 点负庄家 17）
        assertEquals(5300, TestSupport.player(engine).balance());
        assertEquals(HandStatus.JACK, TestSupport.hand(engine, "hand-1").status());
    }

    @Test
    void humanDealerChoiceInjectionAndTimeoutFallback() {
        GameEngine engine = baseEngine(new com.fivedragon.game.dealer.ThresholdDealerAi());
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");
        // 庄家暗牌已在阶段切换时自动揭开；人类庄第一次决策直接生效
        assertTrue(engine.game().dealer().isHoleRevealed());
        var result = engine.dealerStep(DealerChoice.STAND);
        assertTrue(result.dealerDone());
        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }

    private static void playToEnd(GameEngine engine) {
        engine.dealerStep();
        int guard = 0;
        while (engine.game().phase() == GamePhase.DEALER_TURN && guard++ < 20) {
            engine.dealerStep();
        }
    }
}
