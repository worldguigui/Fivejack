package com.fivedragon.game;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.GamePhase;

/**
 * 第三轮玩家操作规则（§9.3）：多组手牌独立操作与互不干扰；
 * HIT/STAND 阶段与状态校验；全部停牌后提前进入第四轮。
 */
class PlayerOperationTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** h1 = 2♥3♦（5）、h2 = 10♥9♦（19）、庄 = 9♠8♦（17）；h1 的抽牌是 4♣。 */
    private static GameEngine started() {
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.DIAMONDS, Rank.NINE),
                c(Suit.CLUBS, Rank.FOUR)); // h1 第 3 张（HIT）
        TestSupport.start(engine, 2);
        return engine;
    }

    @Test
    void hitAddsVisibleThirdCard() {
        GameEngine engine = started();
        var events = engine.playerHit("player-1", "hand-1"); // 4♣
        var dealt = TestSupport.first(events, com.fivedragon.game.event.CardDealt.class);
        assertTrue(dealt.faceUp()); // 第三张起为明牌（§6.1）
        assertEquals(3, TestSupport.hand(engine, "hand-1").cardCount());
        assertEquals(9, TestSupport.hand(engine, "hand-1").totalPoints(engine.rules()));
        assertEquals(2, TestSupport.hand(engine, "hand-1").multiplier()); // 3 张 → 2x
    }

    @Test
    void standBlocksFurtherActionAndIsIdempotent() {
        GameEngine engine = started();
        var events = engine.playerStand("player-1", "hand-1");
        assertEquals(HandStatus.STAND, TestSupport.hand(engine, "hand-1").status());
        assertEquals(1, TestSupport.of(events, HandStood.class).size());
        assertFalse(TestSupport.of(events, HandStood.class).get(0).byTimeout());

        assertThrows(GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
        assertThrows(GameRuleException.class, () -> engine.playerStand("player-1", "hand-1"));
    }

    @Test
    void handsAreIndependent() {
        GameEngine engine = started();
        engine.playerHit("player-1", "hand-1"); // h1 → 3 张 2x
        // h2 不受影响：2 张、19 点、1x、仍在操作中
        assertEquals(2, TestSupport.hand(engine, "hand-2").cardCount());
        assertEquals(19, TestSupport.hand(engine, "hand-2").totalPoints(engine.rules()));
        assertEquals(1, TestSupport.hand(engine, "hand-2").multiplier());
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-2").status());

        engine.playerStand("player-1", "hand-2");
        assertEquals(HandStatus.STAND, TestSupport.hand(engine, "hand-2").status());
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-1").status());
    }

    @Test
    void allDecidedAdvancesToDealerTurn() {
        GameEngine engine = started();
        assertEquals(GamePhase.OPERATION, engine.game().phase());
        engine.playerStand("player-1", "hand-1");
        engine.playerStand("player-1", "hand-2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        // 玩家不能再操作（§9.4）
        assertThrows(GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
    }

    @Test
    void wrongPlayerAndUnknownHandRejected() {
        GameEngine engine = started();
        // 不存在的手牌
        assertThrows(GameRuleException.class, () -> engine.playerHit("player-1", "hand-9"));
        // 不存在的玩家
        assertThrows(GameRuleException.class, () -> engine.playerHit("ghost", "hand-1"));
    }

    @Test
    void bustedHandCannotDrawOrSettle() {
        // h1：10♠10♦ + 10♣ = 30 爆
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

        // 爆牌只标记内部牌型：操作状态保持 PLAYING（不自动结束、不向庄家泄露，§5.2）
        assertTrue(TestSupport.hand(engine, "hand-1").isBusted());
        assertEquals(HandStatus.PLAYING, TestSupport.hand(engine, "hand-1").status());
        // 爆牌不结算（§5.2）
        assertFalse(TestSupport.hand(engine, "hand-1").isSettled());
        assertTrue(TestSupport.of(engine.game().events(), HandSettled.class).isEmpty());
        // 余额未变
        assertEquals(5000, TestSupport.player(engine).balance());
        // 不能继续抽，但可以主动 STAND 结束操作
        assertThrows(GameRuleException.class, () -> engine.playerHit("player-1", "hand-1"));
        engine.playerStand("player-1", "hand-1");
        assertEquals(HandStatus.STAND, TestSupport.hand(engine, "hand-1").status());
    }
}
