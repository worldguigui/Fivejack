package com.fivedragon.game;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;

/**
 * 爆牌操作状态与庄家爆牌结算（§5.2/§9.3/§9.4）：
 *
 * <p>场景A：玩家爆牌但未主动 STAND——操作状态保持 PLAYING、不能继续 HIT、
 * 庄家不可提前比点、主动 STAND 后才进入可比点状态；<br>
 * 场景B：玩家爆牌后抽满五张——操作自动结束（BUST 终态）、可比点、比点揭示真实牌型；<br>
 * 场景C：玩家爆牌未比点 + 庄家爆牌——玩家获胜并按双方倍率赔付；<br>
 * 场景D：玩家已提前比点结算 + 庄家随后爆牌——已结算手牌保持原结果、其余未比点手牌获胜；<br>
 * 场景E：多组手牌混合状态 + 庄家爆牌——已结算保持原结果、未比点全部获胜、不重复支付。</p>
 */
class BustFlowTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** 庄家 AI：始终抽牌（用于构造庄家爆牌终局）。 */
    private static final com.fivedragon.game.dealer.DealerAi DEALER_ALWAYS_HITS = ctx -> true;

    private static HandSettled settledOf(List<GameEvent> events, String handId) {
        return TestSupport.of(events, HandSettled.class).stream()
                .filter(s -> s.handId().equals(handId))
                .findFirst()
                .orElseThrow();
    }

    private static long settledCount(List<GameEvent> events, String handId) {
        return TestSupport.of(events, HandSettled.class).stream()
                .filter(s -> s.handId().equals(handId))
                .count();
    }

    /** 庄家回合逐步推进直到终局（停牌/爆牌/五小龙）；庄家行为由引擎注入的 AI 决定。 */
    private static List<GameEvent> playDealerTurn(GameEngine engine) {
        var events = new java.util.ArrayList<GameEvent>();
        int guard = 0;
        while (engine.game().phase() == GamePhase.DEALER_TURN && guard++ < 20) {
            events.addAll(engine.dealerStep().events());
        }
        return events;
    }

    // ------------------------------------------------------------------
    // 场景A：玩家爆牌但没有主动 STAND
    // ------------------------------------------------------------------

    @Test
    void scenarioAbustKeepsPlayingUntilPlayerStands() {
        // h1：10♠10♦ + 10♣ = 30 爆（3 张 2x）；h2：2♥3♦；庄：9♠8♦
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.SPADES, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.TEN));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");

        // 内部已记录爆牌，但操作状态仍为 PLAYING（不自动结束、不切换为已结束状态）
        var h1 = TestSupport.hand(engine, "hand-1");
        assertTrue(h1.isBusted(), "服务端内部记录真实 BUST");
        assertEquals(HandStatus.PLAYING, h1.status(), "爆牌不得自动结束操作状态");
        assertFalse(h1.isCompareEligible(), "未停牌的爆牌手牌不得进入可比点列表");

        // 玩家不能继续 HIT（错误只回给拥有者本人）
        org.junit.jupiter.api.Assertions.assertThrows(
                GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));

        // 手牌仍占操作位：全员未结束操作，阶段不推进
        assertEquals(GamePhase.OPERATION, engine.game().phase());

        // 玩家主动 STAND 后才结束操作、进入可比点状态
        var events = engine.playerStand("player-1", "hand-1");
        assertEquals(HandStatus.STAND, h1.status());
        assertTrue(h1.isCompareEligible());
        assertEquals(1, TestSupport.of(events, HandStood.class).size());

        // 停牌后再 HIT / 重复 STAND 均被拒绝
        org.junit.jupiter.api.Assertions.assertThrows(
                GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
        org.junit.jupiter.api.Assertions.assertThrows(
                GameRuleException.class, () -> engine.playerStand("player-1", "hand-1"));
    }

    @Test
    void scenarioAbustHandAutoStandsOnTimeout() {
        // 爆牌未停牌的手牌在超时后自动 STAND（保留第三轮超时兜底，§9.3 倒计时结束）
        GameEngine clock0 = TestSupport.engine(new TestSupport.LongSupplierClock(0),
                c(Suit.SPADES, Rank.NINE),
                c(Suit.SPADES, Rank.TEN),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.TEN));
        TestSupport.start(clock0, 2);
        clock0.playerHit("player-1", "hand-1");
        assertEquals(HandStatus.PLAYING, TestSupport.hand(clock0, "hand-1").status());

        var events = clock0.forceOperationTimeout();
        assertEquals(HandStatus.STAND, TestSupport.hand(clock0, "hand-1").status());
        var stood = TestSupport.of(events, HandStood.class).stream()
                .filter(s -> s.handId().equals("hand-1")).findFirst().orElseThrow();
        assertTrue(stood.byTimeout(), "超时自动停牌必须带 byTimeout 标记");
        assertEquals(GamePhase.DEALER_TURN, clock0.game().phase());
    }

    // ------------------------------------------------------------------
    // 场景B：玩家爆牌后抽满五张
    // ------------------------------------------------------------------

    @Test
    void scenarioBfiveCardBustAutoFinishesAndIsComparable() {
        // h1：2♠3♦ → 4♣ 5♥ K♠ = 24 爆（5 张 8x）；h2：2♥3♥；庄：9♥8♦（17）
        GameEngine engine = TestSupport.engine(
                c(Suit.HEARTS, Rank.NINE),
                c(Suit.SPADES, Rank.TWO),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.HEARTS, Rank.THREE),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.HEARTS, Rank.FIVE),
                c(Suit.SPADES, Rank.KING));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");
        var events = engine.playerHit("player-1", "hand-1");

        // 抽满五张：自动结束操作，记录为爆牌结束状态（可比点）
        var h1 = TestSupport.hand(engine, "hand-1");
        assertTrue(h1.isBusted());
        assertEquals(HandStatus.BUST, h1.status(), "五张爆牌抽满自动结束为 BUST 终态");
        assertTrue(h1.isDecided());
        assertTrue(h1.isCompareEligible());
        assertEquals(8, h1.multiplier());
        assertFalse(h1.isSettled());

        // BUST 终态不能再 HIT / STAND
        org.junit.jupiter.api.Assertions.assertThrows(
                GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
        org.junit.jupiter.api.Assertions.assertThrows(
                GameRuleException.class, () -> engine.playerStand("player-1", "hand-1"));

        // 庄家在允许的时机（第三轮即可）选择比点：揭暗牌并按真实牌型结算
        var compareEvents = engine.dealerCompare("hand-1");
        // 正式比点揭示全部暗牌（2 张暗牌 → CardRevealed）
        assertEquals(2, TestSupport.of(compareEvents, CardRevealed.class).size());
        HandSettled settled = settledOf(compareEvents, "hand-1");
        assertEquals(HandOutcome.LOSE, settled.outcome()); // 24 爆 vs 庄 17
        assertEquals(800, settled.amount()); // 100×8×1
        assertEquals(-800, settled.playerDelta());
        assertTrue(settled.earlyComparison());
    }

    // ------------------------------------------------------------------
    // 场景C：玩家爆牌未比点 + 庄家爆牌 → 玩家获胜
    // ------------------------------------------------------------------

    @Test
    void scenarioCunrevealedBustWinsOnDealerBust() {
        // h1：2♠3♦ → 4♣ 5♥ K♠ = 24 爆（5 张 8x），玩家停牌但未比点；h2：2♥3♥（1x）
        // 庄：2♥3♠ → 10♦（15）→ K♣（25 爆，4 张 4x）
        GameEngine engine = TestSupport.engine(DEALER_ALWAYS_HITS,
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.SPADES, Rank.TWO),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.SPADES, Rank.THREE),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.HEARTS, Rank.THREE),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.HEARTS, Rank.FIVE),
                c(Suit.SPADES, Rank.KING),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.CLUBS, Rank.KING));
        TestSupport.start(engine, 2);
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1"); // 5 张爆 8x → 自动 BUST
        engine.playerStand("player-1", "hand-2"); // h2 结束操作 → 进入庄家回合

        assertTrue(TestSupport.hand(engine, "hand-1").isBusted());
        assertFalse(TestSupport.hand(engine, "hand-1").isSettled());

        var events = playDealerTurn(engine);

        HandSettled h1 = settledOf(events, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome(), "庄家爆牌：未比点的内部爆牌手牌按玩家获胜");
        assertEquals(3200, h1.amount()); // 100×8×4（任务示例：玩家 8x × 庄家最终 4x）
        assertEquals(3200, h1.playerDelta());
        assertEquals(4, h1.dealerMultiplier());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.WIN, h2.outcome());
        assertEquals(400, h2.amount()); // 100×1×4

        assertEquals(8600, TestSupport.player(engine).balance()); // 5000 +3200 +400
        assertEquals(-3600, engine.game().dealerDelta());
        // 幂等：每组手牌恰好一次结算
        assertEquals(1, settledCount(events, "hand-1"));
        assertEquals(1, settledCount(events, "hand-2"));
    }

    // ------------------------------------------------------------------
    // 场景D：已提前比点结算 + 庄家随后爆牌
    // ------------------------------------------------------------------

    @Test
    void scenarioDearlyComparedHandKeepsResultWhenDealerBusts() {
        // h1：10♥K♦（20）提前比点锁定；h2：2♠3♠（1x）；庄：5♠4♦ → 10♣（19）→ K♥（29 爆，4 张 4x）
        GameEngine engine = TestSupport.engine(DEALER_ALWAYS_HITS,
                c(Suit.SPADES, Rank.FIVE),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.SPADES, Rank.TWO),
                c(Suit.DIAMONDS, Rank.FOUR),
                c(Suit.DIAMONDS, Rank.KING),
                c(Suit.SPADES, Rank.THREE),
                c(Suit.CLUBS, Rank.TEN),
                c(Suit.HEARTS, Rank.KING));
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2"); // 全员结束 → 庄家回合
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 庄家提前比点 h1：20 vs 9 → 玩家胜 100×1×1，当场锁定
        var earlyEvents = engine.dealerCompare("hand-1");
        HandSettled early = settledOf(earlyEvents, "hand-1");
        assertEquals(HandOutcome.WIN, early.outcome());
        assertEquals(100, early.amount());
        assertTrue(early.earlyComparison());

        // 庄家继续抽牌并爆牌：h1 已结算不受影响；h2 未比点按庄家爆牌获胜
        var events = playDealerTurn(engine);
        var allEvents = new java.util.ArrayList<GameEvent>(earlyEvents);
        allEvents.addAll(events);

        HandSettled h1 = settledOf(allEvents, "hand-1");
        assertEquals(HandOutcome.WIN, h1.outcome(), "已比点结算的手牌不因庄家爆牌追溯改变");
        assertEquals(100, h1.amount(), "已锁定的结算金额不得被庄家最终倍率放大");
        assertTrue(h1.earlyComparison());

        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.WIN, h2.outcome());
        assertEquals(400, h2.amount()); // 100×1×4

        assertEquals(5500, TestSupport.player(engine).balance()); // 5000 +100 +400
        assertEquals(-500, engine.game().dealerDelta());
        assertEquals(1, settledCount(allEvents, "hand-1"));
        assertEquals(1, settledCount(events, "hand-2"));
    }

    // ------------------------------------------------------------------
    // 场景E：多组手牌混合状态 + 庄家爆牌
    // ------------------------------------------------------------------

    @Test
    void scenarioEmixedHandsOnDealerBust() {
        // 单玩家 4 组手牌：h1 普通提前比点已结算；h2 爆牌已停牌未比点；h3 普通未比点；h4 五小龙。
        // 庄：6♠5♦（11）→ 9♣（20）→ K♠（30 爆，4 张 4x）
        GameEngine engine = TestSupport.engine(DEALER_ALWAYS_HITS,
                c(Suit.SPADES, Rank.SIX),      // 庄 暗1
                c(Suit.HEARTS, Rank.TEN),      // h1 暗1
                c(Suit.SPADES, Rank.TEN),      // h2 暗1
                c(Suit.HEARTS, Rank.FOUR),     // h3 暗1
                c(Suit.DIAMONDS, Rank.ACE),    // h4 暗1
                c(Suit.DIAMONDS, Rank.FIVE),   // 庄 暗2
                c(Suit.HEARTS, Rank.KING),     // h1 暗2（20）
                c(Suit.SPADES, Rank.NINE),     // h2 暗2（19）
                c(Suit.HEARTS, Rank.THREE),    // h3 暗2（7）
                c(Suit.DIAMONDS, Rank.TWO),    // h4 暗2（3）
                c(Suit.SPADES, Rank.EIGHT),    // h2 HIT → 27 爆（3 张 2x）
                c(Suit.DIAMONDS, Rank.THREE),  // h4 HIT（6）
                c(Suit.DIAMONDS, Rank.FOUR),   // h4 HIT（10）
                c(Suit.CLUBS, Rank.TWO),       // h4 HIT（12 五小龙 12x）
                c(Suit.CLUBS, Rank.NINE),      // 庄 第3张（20）
                c(Suit.SPADES, Rank.KING));    // 庄 第4张（30 爆）
        TestSupport.start(engine, 4);

        engine.playerStand("player-1", "hand-1"); // 20
        engine.playerHit("player-1", "hand-2");   // 爆牌（仍 PLAYING）
        engine.playerStand("player-1", "hand-2"); // 爆牌停牌（暗牌未揭示）
        engine.playerStand("player-1", "hand-3"); // 7
        // h4：五小龙（第 5 张抽满自动结束操作）
        engine.playerHit("player-1", "hand-4");   // 6
        engine.playerHit("player-1", "hand-4");   // 10
        engine.playerHit("player-1", "hand-4");   // 12 五小龙
        assertEquals(HandStatus.FIVE_DRAGON, TestSupport.hand(engine, "hand-4").status());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 庄家提前比点 h1（20 vs 11）：锁定 WIN 100×1×1
        var earlyEvents = engine.dealerCompare("hand-1");
        assertEquals(HandOutcome.WIN, settledOf(earlyEvents, "hand-1").outcome());
        assertEquals(100, settledOf(earlyEvents, "hand-1").amount());

        // 庄家抽牌至爆牌：其余未比点手牌统一获胜
        var events = playDealerTurn(engine);
        var allEvents = new java.util.ArrayList<GameEvent>(earlyEvents);
        allEvents.addAll(events);

        // 已结算：保持原结果，不重复支付
        HandSettled h1 = settledOf(allEvents, "hand-1");
        assertEquals(100, h1.amount());
        assertTrue(h1.earlyComparison());
        assertEquals(1, settledCount(allEvents, "hand-1"));

        // 内部爆牌未比点：获胜并按倍率赔付（100×2×4）
        HandSettled h2 = settledOf(events, "hand-2");
        assertEquals(HandOutcome.WIN, h2.outcome(), "内部爆牌未揭示的手牌在庄家爆牌时获胜");
        assertTrue(TestSupport.hand(engine, "hand-2").isBusted());
        assertEquals(800, h2.amount());

        // 普通未比点：获胜（100×1×4）
        HandSettled h3 = settledOf(events, "hand-3");
        assertEquals(HandOutcome.WIN, h3.outcome());
        assertEquals(400, h3.amount());

        // 五小龙未比点：获胜（100×12×4）
        HandSettled h4 = settledOf(events, "hand-4");
        assertEquals(HandOutcome.WIN, h4.outcome());
        assertEquals(4800, h4.amount());

        // 无重复支付：总额 = 100 + 800 + 400 + 4800
        assertEquals(11100, TestSupport.player(engine).balance());
        assertEquals(-6100, engine.game().dealerDelta());
        for (String id : List.of("hand-1", "hand-2", "hand-3", "hand-4")) {
            assertEquals(1, settledCount(allEvents, id), id + " 必须恰好结算一次");
        }
        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }
}
