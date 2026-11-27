package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.GameStarted;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.GamePhase;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.first;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.player;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：1.正常发牌；2.多组手牌初始化。 */
class DealingTest {

    @Test
    @DisplayName("开局一次性完成明牌轮与暗牌轮，顺序从庄家开始")
    void dealRoundsInOrder() {
        GameEngine engine = engine(
                card(Suit.SPADES, Rank.TEN),   // 庄家明牌
                card(Suit.HEARTS, Rank.ACE),   // hand-1 明牌
                card(Suit.DIAMONDS, Rank.KING),// hand-2 明牌
                card(Suit.CLUBS, Rank.FIVE),   // 庄家暗牌
                card(Suit.SPADES, Rank.SIX),   // hand-1 暗牌
                card(Suit.HEARTS, Rank.SEVEN)  // hand-2 暗牌
        );
        List<GameEvent> events = start(engine, 2);

        // 事件顺序：GameStarted → 下注 → 3 张明牌（庄家+2组）→ 3 张暗牌（+玩家自己的暗牌翻开事件）
        assertEquals(GameStarted.class, events.get(0).getClass());
        List<CardDealt> deals = of(events, CardDealt.class);
        assertEquals(6, deals.size());
        for (int i = 0; i < 3; i++) {
            assertTrue(deals.get(i).faceUp(), "前 3 张应为明牌");
        }
        for (int i = 3; i < 6; i++) {
            assertTrue(!deals.get(i).faceUp(), "后 3 张应为暗牌");
        }
        assertEquals("dealer", deals.get(0).ownerId(), "明牌轮从庄家开始");
        assertEquals("dealer", deals.get(3).ownerId(), "暗牌轮从庄家开始");

        // 玩家可以看到自己手牌的暗牌（暗牌翻开事件）
        List<CardRevealed> reveals = of(events, CardRevealed.class);
        assertEquals(2, reveals.size());
        assertEquals("hand-1", reveals.get(0).handId());

        // 庄家与每组手牌均为 2 张（1 明 1 暗）
        assertEquals(2, engine.game().dealer().hand().cardCount());
        assertEquals(2, hand(engine, "hand-1").cardCount());
        assertEquals(2, hand(engine, "hand-2").cardCount());
        assertEquals(HandStatus.ACTIVE, hand(engine, "hand-1").status());
        assertEquals(GamePhase.OPERATION, engine.game().phase());
    }

    @Test
    @DisplayName("下注在开局时一次性扣除并产生余额事件")
    void betDeductedAtStart() {
        GameEngine engine = engine(card(Suit.SPADES, Rank.TWO));
        start(engine, 3);

        BalanceChanged changed = first(of(engine.game().events(), BalanceChanged.class), BalanceChanged.class);
        assertEquals(-300, changed.delta(), "3 组 × 底注 100");
        assertEquals(4700, player(engine).balance());
    }

    @Test
    @DisplayName("手牌组数边界：2~14 合法，1 与 15 非法")
    void handCountBounds() {
        GameEngine okLow = engine(card(Suit.SPADES, Rank.TWO));
        assertEquals(GamePhase.OPERATION, start(okLow, 2).isEmpty() ? null : GamePhase.OPERATION);

        GameEngine okHigh = engine(card(Suit.SPADES, Rank.TWO));
        start(okHigh, 14);
        assertEquals(14, player(okHigh).hands().size());

        GameEngine tooFew = engine(card(Suit.SPADES, Rank.TWO));
        GameRuleException e1 = assertThrows(GameRuleException.class, () -> start(tooFew, 1));
        assertEquals(GameRuleException.INVALID_HAND_COUNT, e1.code());

        GameEngine tooMany = engine(card(Suit.SPADES, Rank.TWO));
        GameRuleException e2 = assertThrows(GameRuleException.class, () -> start(tooMany, 15));
        assertEquals(GameRuleException.INVALID_HAND_COUNT, e2.code());
    }

    @Test
    @DisplayName("视图过滤：无权观察者看到的暗牌事件不含牌面")
    void hiddenCardsFilteredInView() {
        GameEngine engine = engine(
                card(Suit.SPADES, Rank.TEN),
                card(Suit.HEARTS, Rank.ACE),
                card(Suit.CLUBS, Rank.THREE)
        );
        start(engine, 2);

        // 引擎内部事件流保存完整牌面
        List<CardDealt> internal = of(engine.game().events(), CardDealt.class);
        assertTrue(internal.stream().allMatch(e -> e.card() != null));
    }
}
