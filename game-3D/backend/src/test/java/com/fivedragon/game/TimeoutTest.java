package com.fivedragon.game;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.GamePhase;

/**
 * 第三轮超时规则（§9.3/§16.4）：窗口 = 60 秒 + 4 秒×手牌组数；
 * 超时后 PLAYING 手牌自动 STAND；联机按人计时互不影响；幂等（重复触发不重复结算）。
 */
class TimeoutTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    @Test
    void operationDeadlineUsesFormula60Plus4PerHand() {
        var clock = new TestSupport.LongSupplierClock(1_000_000L);
        GameEngine engine = TestSupport.engine(clock);
        TestSupport.start(engine, 3); // 60 + 4×3 = 72 秒
        assertEquals(1_000_000L + 72_000L, engine.game().operationDeadlineMs());
        assertEquals(72_000L, engine.game().operationDurationMs());
    }

    @Test
    void timeoutForcesStandOnPlayingHands() {
        var clock = new TestSupport.LongSupplierClock(0L);
        // 庄 9♠8♦（17 阈值停牌）、h1 2♥3♦（5）、h2 10♥9♦（19）
        GameEngine engine = TestSupport.engine(clock,
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.NINE));
        TestSupport.start(engine, 2);
        engine.playerStand("player-1", "hand-2");

        clock.advance(68_000L + 1); // 越过 68 秒窗口
        var events = engine.forceOperationTimeout();
        assertEquals(1, TestSupport.of(events, OperationTimedOut.class).size());
        assertEquals(HandStatus.STAND, TestSupport.hand(engine, "hand-1").status());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 幂等：重复触发返回空
        assertTrue(engine.forceOperationTimeout().isEmpty());

        // 庄家回合自动完成（暗牌已自动揭开，首次步进即决策）
        engine.dealerStep();
        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }

    @Test
    void playerTimeoutIsScopedToThatPlayer() {
        // 联机桌：u1 两组、u2 两组，按人截止时刻互不影响
        var clock = new TestSupport.LongSupplierClock(0L);
        GameEngine engine = TestSupport.engine(clock);
        engine.startTable(new TableConfig(100, 68,
                java.util.List.of(
                        new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                        new TableConfig.SeatConfig("u2", "乙", TableConfig.SeatRole.PLAYER, 2, 5000))));

        engine.game().setPlayerDeadline("u1", 0, 68_000); // 只让 u1 超时
        var events = engine.forcePlayerTimeout("u1");
        assertEquals(1, TestSupport.of(events, OperationTimedOut.class).size());
        assertTrue(engine.game().allHands().stream()
                .filter(h -> h.ownerId().equals("u1"))
                .allMatch(h -> h.status() == HandStatus.STAND));
        // u2 未受影响
        assertTrue(engine.game().allHands().stream()
                .filter(h -> h.ownerId().equals("u2"))
                .allMatch(h -> h.status() == HandStatus.PLAYING));
        assertEquals(GamePhase.OPERATION, engine.game().phase());

        // u2 也超时 → 全员结束 → 庄家回合
        engine.forcePlayerTimeout("u2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 幂等：再次触发为空
        assertTrue(engine.forcePlayerTimeout("u2").isEmpty());
    }

    @Test
    void perPlayerDeadlineFormulaByHandCount() {
        var clock = new TestSupport.LongSupplierClock(0L);
        GameEngine engine = TestSupport.engine(clock);
        engine.startTable(new TableConfig(100, 68,
                java.util.List.of(
                        new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                        new TableConfig.SeatConfig("u2", "乙", TableConfig.SeatRole.PLAYER, 14, 5000))));
        // u1：60+8=68s；u2：60+56=116s（§16.4，按各自组数）
        assertEquals(68_000L, engine.game().playerDeadline("u1"));
        assertEquals(116_000L, engine.game().playerDeadline("u2"));
    }
}
