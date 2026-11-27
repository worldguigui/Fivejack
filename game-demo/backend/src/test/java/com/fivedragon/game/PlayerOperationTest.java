package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.HandBusted;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.event.PhaseChanged;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：3.HIT 后倍率翻倍；4.STAND 后禁止操作；5.爆牌；阶段流转限制。 */
class PlayerOperationTest {

    /** 牌序：庄家 10+9（19，直接停牌），hand-1 = 3+6=9，hand-2 = 2+2=4。后继抽牌 S2,S3,S4,S5… */
    private static final Card[] ORDER = {
            card(Suit.CLUBS, Rank.TEN),    // 庄家明牌
            card(Suit.HEARTS, Rank.THREE), // hand-1 明牌
            card(Suit.DIAMONDS, Rank.TWO), // hand-2 明牌
            card(Suit.CLUBS, Rank.NINE),   // 庄家暗牌
            card(Suit.SPADES, Rank.SIX),   // hand-1 暗牌
            card(Suit.HEARTS, Rank.TWO),   // hand-2 暗牌
            card(Suit.SPADES, Rank.TWO),   // 抽牌 #1
            card(Suit.SPADES, Rank.THREE), // 抽牌 #2
            card(Suit.SPADES, Rank.FOUR),  // 抽牌 #3
            card(Suit.SPADES, Rank.FIVE)   // 抽牌 #4
    };

    /** 爆牌用牌序：hand-1 = 9 点，抽 S10 → 19，再抽 H10 → 29 爆牌。 */
    private static final Card[] BUST_ORDER = {
            card(Suit.CLUBS, Rank.TEN),    // 庄家明牌
            card(Suit.HEARTS, Rank.THREE), // hand-1 明牌
            card(Suit.DIAMONDS, Rank.TWO), // hand-2 明牌
            card(Suit.CLUBS, Rank.NINE),   // 庄家暗牌
            card(Suit.SPADES, Rank.SIX),   // hand-1 暗牌
            card(Suit.HEARTS, Rank.TWO),   // hand-2 暗牌
            card(Suit.SPADES, Rank.TEN),   // hand-1 抽1 → 19
            card(Suit.HEARTS, Rank.TEN)    // hand-1 抽2 → 29 爆牌
    };

    @Test
    @DisplayName("每次 HIT 倍率 ×2：1 → 2 → 4")
    void hitDoublesMultiplier() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        // hand-1 = 9 点，补 H4、H5 到 18 点
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");

        List<MultiplierChanged> changes = of(engine.game().events(), MultiplierChanged.class);
        assertEquals(2, changes.size());
        assertEquals(1, changes.get(0).oldValue());
        assertEquals(2, changes.get(0).newValue());
        assertEquals(2, changes.get(1).oldValue());
        assertEquals(4, changes.get(1).newValue());
        assertEquals(4, hand(engine, "hand-1").multiplier());
        assertEquals(HandStatus.ACTIVE, hand(engine, "hand-1").status());
    }

    @Test
    @DisplayName("STAND 后禁止继续操作该组")
    void standBlocksFurtherAction() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1");
        assertEquals(HandStatus.STOOD, hand(engine, "hand-1").status());
        assertFalse(hand(engine, "hand-1").isSettled(), "默认策略下 STAND 不立即结算");

        GameRuleException e = assertThrows(GameRuleException.class,
                () -> engine.playerHit("player-1", "hand-1"));
        assertEquals(GameRuleException.HAND_NOT_ACTIVE, e.code());
        // hand-2 仍在操作中，游戏未进入庄家回合
        assertEquals(GamePhase.OPERATION, engine.game().phase());
    }

    @Test
    @DisplayName("爆牌：超过 21 点损失 底注×倍率，无法继续操作或比点")
    void bustLosesImmediately() {
        GameEngine engine = engine(BUST_ORDER);
        start(engine, 2);

        // hand-1 = 9 点，补 S10（19，×2）→ H10（29，×4）爆牌：损失 100×4 = 400
        engine.playerHit("player-1", "hand-1");
        List<GameEvent> burst = engine.playerHit("player-1", "hand-1");

        assertEquals(HandStatus.BUSTED, hand(engine, "hand-1").status());
        HandBusted busted = com.fivedragon.game.TestSupport.first(burst, HandBusted.class);
        assertEquals(29, busted.points());

        HandSettled settled = com.fivedragon.game.TestSupport.first(burst, HandSettled.class);
        assertEquals(HandOutcome.BUST_LOSS, settled.outcome());
        assertEquals(-300, settled.payout(), "总返还 = 底注 − 底注×4（负值表示额外赔付差额）");
        assertEquals(-400, settled.netProfit(), "净损失 = 底注×倍率");
        assertEquals(4, hand(engine, "hand-1").multiplier());
        assertTrue(hand(engine, "hand-1").isSettled());

        assertThrows(GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
        assertThrows(GameRuleException.class, () -> engine.playerStand("player-1", "hand-1"));
    }

    @Test
    @DisplayName("所有手牌结束操作后自动进入庄家回合")
    void autoAdvanceToDealerTurn() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        engine.playerStand("player-1", "hand-1");
        assertEquals(GamePhase.OPERATION, engine.game().phase(), "仍有手牌在操作，不能进入庄家回合");

        engine.playerStand("player-1", "hand-2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        PhaseChanged changed = com.fivedragon.game.TestSupport.first(
                of(engine.game().events(), PhaseChanged.class), PhaseChanged.class);
        assertEquals("DEALER_TURN", changed.newPhase());
    }

    @Test
    @DisplayName("庄家回合中玩家不能再 HIT/STAND")
    void noPlayerActionDuringDealerTurn() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");

        GameRuleException e = assertThrows(GameRuleException.class,
                () -> engine.playerHit("player-1", "hand-1"));
        assertEquals(GameRuleException.PHASE_NOT_ALLOWED, e.code());
    }

    @Test
    @DisplayName("发牌顺序校验：抽牌事件只追加在本组手牌上")
    void hitAddsCardToCorrectHand() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        engine.playerHit("player-1", "hand-2");
        assertEquals(3, hand(engine, "hand-2").cardCount());
        assertEquals(2, hand(engine, "hand-1").cardCount());
        List<CardDealt> deals = of(engine.playerHit("player-1", "hand-2"), CardDealt.class);
        assertEquals("hand-2", deals.get(deals.size() - 1).handId());
    }
}
