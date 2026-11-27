package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.event.PhaseChanged;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.GamePhase;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.first;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：15.第三轮超时（所有操作中的牌组自动进入待比点状态）。 */
class TimeoutTest {

    @Test
    @DisplayName("超时后所有 ACTIVE 牌组自动 STAND 并进入庄家回合")
    void timeoutAutoStandsAllHands() {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌
                card(Suit.SPADES, Rank.EIGHT),  // hand-1 暗牌
                card(Suit.HEARTS, Rank.TWO),    // hand-2 暗牌
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        // hand-1 已主动 STAND，hand-2 仍在操作
        engine.playerStand("player-1", "hand-1");
        List<GameEvent> events = engine.forceOperationTimeout();

        assertEquals(1, of(events, OperationTimedOut.class).size());
        List<HandStood> stood = of(events, HandStood.class);
        assertEquals(1, stood.size(), "只有超时的 hand-2 需要 auto stand");
        assertEquals("hand-2", stood.get(0).handId());
        assertTrue(stood.get(0).byTimeout());

        assertEquals(HandStatus.STOOD, hand(engine, "hand-2").status());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        assertEquals("DEALER_TURN",
                first(of(events, PhaseChanged.class), PhaseChanged.class).newPhase());

        // 已 STAND 的 hand-1 不受影响（没有新的 HandStood 事件）
        assertTrue(of(events, HandStood.class).stream().noneMatch(s -> s.handId().equals("hand-1")));
    }

    @Test
    @DisplayName("超时是幂等的：非第三轮阶段调用返回空事件")
    void timeoutIdempotent() {
        GameEngine engine = engine(card(Suit.SPADES, Rank.TWO));
        start(engine, 2);

        engine.forceOperationTimeout();
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // 庄家回合中再次超时 → 无事件
        assertTrue(engine.forceOperationTimeout().isEmpty());
    }

    @Test
    @DisplayName("超时后庄家正常完成回合并结算")
    void dealerCompletesAfterTimeout() {
        GameEngine engine = engine(
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
                card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌
                card(Suit.SPADES, Rank.EIGHT),  // hand-1 暗牌
                card(Suit.HEARTS, Rank.TWO)     // hand-2 暗牌
        );
        start(engine, 2);

        engine.forceOperationTimeout();
        GameEngine.DealerStepResult reveal = engine.dealerStep();
        assertFalse(reveal.dealerDone(), "揭暗牌后还需决策");
        GameEngine.DealerStepResult stand = engine.dealerStep();
        assertTrue(stand.dealerDone(), "17 ≥ 17 停牌结束");

        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }
}
