package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.EarlyComparePolicy;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.player;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：13.庄家提前比点权限；14.玩家未放弃时庄家不能提前比点；16.已提前比点的牌组不参与最终结算。 */
class EarlyCompareTest {

    /** 庄家 10+7=17；hand-1 = 9+9=18；hand-2 = 5+3=8。 */
    private static final Card[] ORDER = {
            card(Suit.SPADES, Rank.TEN),    // 庄家明牌
            card(Suit.HEARTS, Rank.NINE),   // hand-1 明牌
            card(Suit.DIAMONDS, Rank.FIVE), // hand-2 明牌
            card(Suit.CLUBS, Rank.SEVEN),   // 庄家暗牌
            card(Suit.SPADES, Rank.NINE),   // hand-1 暗牌
            card(Suit.HEARTS, Rank.THREE),  // hand-2 暗牌
    };

    @Test
    @DisplayName("IMMEDIATE 策略：STAND 后庄家立即比点，结果带 earlyComparison 标记")
    void immediateEarlyCompare() {
        GameEngine engine = engine(Rules.defaults(),
                new ThresholdDealerAi(17, EarlyComparePolicy.IMMEDIATE), ORDER);
        start(engine, 2);

        List<GameEvent> events = engine.playerStand("player-1", "hand-1");
        HandSettled settled = com.fivedragon.game.TestSupport.first(events, HandSettled.class);
        assertEquals("hand-1", settled.handId());
        assertTrue(settled.earlyComparison());
        assertEquals(HandOutcome.WIN, settled.outcome(), "18 > 17 立即获胜");
        assertEquals(200, settled.payout());
        assertTrue(hand(engine, "hand-1").isSettled());

        // hand-2 仍在操作，游戏保持第三轮
        assertEquals(GamePhase.OPERATION, engine.game().phase());
        assertFalse(hand(engine, "hand-2").isSettled());

        engine.playerStand("player-1", "hand-2"); // 8 < 17 → LOSE
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
    }

    @Test
    @DisplayName("默认 NEVER 策略：STAND 后不比点，留到第四轮")
    void neverPolicyWaitsForRoundFour() {
        GameEngine engine = engine(Rules.defaults(), new ThresholdDealerAi(), ORDER);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1");
        assertEquals(0, of(engine.game().events(), HandSettled.class).size(), "未提前比点");
        assertFalse(hand(engine, "hand-1").isSettled());
    }

    @Test
    @DisplayName("庄家在第三轮不能对未 STAND 的牌组比点（引擎不提供此入口且不发结算事件）")
    void dealerCannotCompareActiveHands() {
        GameEngine engine = engine(Rules.defaults(),
                new ThresholdDealerAi(17, EarlyComparePolicy.IMMEDIATE), ORDER);
        start(engine, 2);

        // hand-1、hand-2 都在操作中：没有任何提前比点发生
        engine.playerHit("player-1", "hand-1");
        assertEquals(0, of(engine.game().events(), HandSettled.class).size(),
                "未结束操作的牌组不能被比点");

        // 第三轮中调用庄家步进被规则拒绝
        GameRuleException e = assertThrows(GameRuleException.class, engine::dealerStep);
        assertEquals(GameRuleException.PHASE_NOT_ALLOWED, e.code());
    }

    @Test
    @DisplayName("已提前比点的牌组不参与最终结算（不重复结算、不重复入账）")
    void earlyComparedHandExcludedFromFinalSettlement() {
        GameEngine engine = engine(Rules.defaults(),
                new ThresholdDealerAi(17, EarlyComparePolicy.IMMEDIATE), ORDER);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1"); // 18 > 17，立即 WIN
        // hand-2 保持 ACTIVE，超时自动停牌（超时走第四轮结算）
        engine.forceOperationTimeout();
        engine.dealerStep(); // 揭暗牌 17
        engine.dealerStep(); // 停牌，结算 hand-2

        assertEquals(GamePhase.SETTLED, engine.game().phase());

        List<HandSettled> h1Settlements = of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).toList();
        assertEquals(1, h1Settlements.size(), "提前比点只结算一次");
        assertTrue(h1Settlements.get(0).earlyComparison());

        // 余额：5000 − 200 下注 + 200（hand-1 赢）+ 0（hand-2 8<17 输）
        assertEquals(5000, player(engine).balance());

        List<BalanceChanged> balanceEvents = of(engine.game().events(), BalanceChanged.class);
        long winCount = balanceEvents.stream().filter(b -> b.delta() == 200).count();
        assertEquals(1, winCount, "hand-1 的收益只入账一次");
    }
}
