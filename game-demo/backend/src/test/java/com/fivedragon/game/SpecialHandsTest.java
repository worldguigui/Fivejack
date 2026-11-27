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
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.FiveDragonFormed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.JackFormed;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.rule.HandValueCalculator;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.Rules;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.dealt;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.first;
import static com.fivedragon.game.TestSupport.hand;
import static com.fivedragon.game.TestSupport.of;
import static com.fivedragon.game.TestSupport.start;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：五小龙；弹性点数（A=1/11、王=0/10）；初始 21 正常进入比点环节。 */
class SpecialHandsTest {

    /** 庄家 10+8（18，停牌），hand-1 = 2+3，hand-2 = 2+2。 */
    private static final Card[] ORDER = {
            card(Suit.SPADES, Rank.TEN),   // 庄家明牌
            card(Suit.HEARTS, Rank.TWO),   // hand-1 明牌
            card(Suit.DIAMONDS, Rank.TWO), // hand-2 明牌
            card(Suit.CLUBS, Rank.EIGHT),  // 庄家暗牌
            card(Suit.SPADES, Rank.THREE), // hand-1 暗牌
            card(Suit.HEARTS, Rank.FOUR),  // hand-2 暗牌
            card(Suit.SPADES, Rank.FIVE),  // 抽牌序列
            card(Suit.HEARTS, Rank.FIVE),
            card(Suit.DIAMONDS, Rank.FOUR),
            card(Suit.CLUBS, Rank.SEVEN)
    };

    @Test
    @DisplayName("五小龙：五张牌 ≤21，额外倍率 ×3 并结束该组操作")
    void fiveDragonFormed() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        // hand-1: 2+3=5 → 抽 5(10) → 4(14) → 5(19)：共 5 张 19 点
        engine.playerHit("player-1", "hand-1");  // mult=2
        engine.playerHit("player-1", "hand-1");  // mult=4
        List<GameEvent> last = engine.playerHit("player-1", "hand-1"); // mult=8×3=24

        assertEquals(HandStatus.FIVE_DRAGON, hand(engine, "hand-1").status());
        assertEquals(24, hand(engine, "hand-1").multiplier(), "3 次 HIT ×8，五小龙 ×3 → 24");
        assertEquals(19, hand(engine, "hand-1").totalPoints(engine.game().rules()));
        assertEquals(5, hand(engine, "hand-1").cardCount());

        FiveDragonFormed formed = first(last, FiveDragonFormed.class);
        assertEquals(24, formed.multiplier());
        assertEquals(19, formed.points());

        assertTrue(hand(engine, "hand-1").isDecided());
        assertEquals(HandStatus.ACTIVE, hand(engine, "hand-2").status());
    }

    @Test
    @DisplayName("五小龙无论庄家状态如何都获得特殊正向收益")
    void fiveDragonWinsRegardlessOfDealer() {
        GameEngine engine = engine(ORDER);
        start(engine, 2);

        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1");
        engine.playerHit("player-1", "hand-1"); // 五小龙 19 点 mult=24

        engine.playerStand("player-1", "hand-2"); // 6 点，庄家 18 点 → LOSE
        assertEquals(HandStatus.STOOD, hand(engine, "hand-2").status());

        engine.dealerStep(); // 揭暗牌（18 ≥17 停牌）
        engine.dealerStep(); // 停牌结算

        HandSettled h1 = of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).findFirst().orElseThrow();
        assertEquals(HandOutcome.FIVE_DRAGON_WIN, h1.outcome());
        assertEquals(7200, h1.netProfit(), "净收益 = 100 × 24 × 3");
        assertEquals(7300, h1.payout());

        HandSettled h2 = of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-2")).findFirst().orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome());
    }

    @Test
    @DisplayName("弹性点数：A=1/11、王=0/10，取不超过 21 的最大值")
    void flexiblePointValues() {
        var rules = Rules.defaults();

        // A + K = 1+10 → 升值 11+10 = 21
        assertEquals(21, HandValueCalculator.points(
                List.of(dealt(card(Suit.SPADES, Rank.ACE)), dealt(card(Suit.SPADES, Rank.KING))), rules));
        // A + K + 5：基础 1+10+5=16，+10=26 超 21 → 保持 16
        assertEquals(16, HandValueCalculator.points(
                List.of(dealt(card(Suit.SPADES, Rank.ACE)), dealt(card(Suit.HEARTS, Rank.KING)),
                        dealt(card(Suit.CLUBS, Rank.FIVE))), rules));
        // A + A + 9：基础 1+1+9=11，一张升值 → 21（两张都升 = 31 超线）
        assertEquals(21, HandValueCalculator.points(
                List.of(dealt(card(Suit.SPADES, Rank.ACE)), dealt(card(Suit.HEARTS, Rank.ACE)),
                        dealt(card(Suit.CLUBS, Rank.NINE))), rules));
        // 王 + 9 + 2：基础 0+9+2=11 → 升值 → 21
        assertEquals(21, HandValueCalculator.points(
                List.of(dealt(card(Suit.JOKER, Rank.JOKER_BIG)), dealt(card(Suit.HEARTS, Rank.NINE)),
                        dealt(card(Suit.CLUBS, Rank.TWO))), rules));
        // 王 + K + 2：基础 0+10+2=12，+10=22 超线 → 保持 12
        assertEquals(12, HandValueCalculator.points(
                List.of(dealt(card(Suit.JOKER, Rank.JOKER_SMALL)), dealt(card(Suit.HEARTS, Rank.KING)),
                        dealt(card(Suit.CLUBS, Rank.TWO))), rules));
    }

    @Test
    @DisplayName("玩家初始两张 21 = JACK：四倍收益即时结算，不参与后续比点")
    void playerJackSettlesImmediately() {
        Card[] order = {
                card(Suit.CLUBS, Rank.ACE),     // 庄家明牌
                card(Suit.HEARTS, Rank.ACE),    // hand-1 明牌
                card(Suit.DIAMONDS, Rank.TWO),  // hand-2 明牌
                card(Suit.CLUBS, Rank.KING),    // 庄家暗牌 → A+K = 21，庄家黑杰克（仅特效）
                card(Suit.SPADES, Rank.KING),   // hand-1 暗牌 → A+K = 21 → JACK
                card(Suit.HEARTS, Rank.THREE),  // hand-2 暗牌 → 5 点
                card(Suit.SPADES, Rank.SIX)     // hand-2 抽1 → 11 点
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        // JACK：状态 + 四倍倍率 + 即时结算
        assertEquals(HandStatus.JACK, hand(engine, "hand-1").status());
        assertEquals(4, hand(engine, "hand-1").multiplier(), "JACK 倍率 ×4");
        assertTrue(hand(engine, "hand-1").isSettled());
        assertEquals(1, of(engine.game().events(), JackFormed.class).size());

        HandSettled jackSettled = of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).findFirst().orElseThrow();
        assertEquals(HandOutcome.JACK_WIN, jackSettled.outcome());
        assertEquals(500, jackSettled.payout(), "底注 100 + 100×4");
        assertEquals(400, jackSettled.netProfit());
        assertEquals(5300, engine.game().players().get(0).balance(), "5000 − 200 下注 + 500 JACK 返还");

        // JACK 牌组不能再操作
        com.fivedragon.game.action.GameRuleException e =
                org.junit.jupiter.api.Assertions.assertThrows(
                        com.fivedragon.game.action.GameRuleException.class,
                        () -> engine.playerHit("player-1", "hand-1"));
        assertEquals(com.fivedragon.game.action.GameRuleException.HAND_NOT_ACTIVE, e.code());

        // 其余牌组正常比点：庄家黑杰克仅播特效，仍按普通点数比较
        engine.playerHit("player-1", "hand-2"); // 5 → 11
        engine.playerStand("player-1", "hand-2");
        engine.dealerStep(); // 揭暗牌 → DealerBlackjack
        assertTrue(of(engine.game().events(), com.fivedragon.game.event.DealerBlackjack.class).size() == 1);
        engine.dealerStep(); // 庄家 21 停牌 → 结算

        // hand-1 只结算一次（JACK 不参与第四轮）
        assertEquals(1, of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-1")).count());

        HandSettled h2 = of(engine.game().events(), HandSettled.class).stream()
                .filter(s -> s.handId().equals("hand-2")).findFirst().orElseThrow();
        assertEquals(HandOutcome.LOSE, h2.outcome(), "11 点负庄家 21 点");
    }

    @Test
    @DisplayName("JACK 需两张牌 21 点：21 点但非两张不触发")
    void jackRequiresExactlyTwoCards() {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌
                card(Suit.HEARTS, Rank.ACE),    // hand-1 明牌
                card(Suit.DIAMONDS, Rank.TWO),  // hand-2 明牌
                card(Suit.CLUBS, Rank.EIGHT),   // 庄家暗牌 → 18
                card(Suit.SPADES, Rank.FIVE),   // hand-1 暗牌 → 16
                card(Suit.HEARTS, Rank.THREE),  // hand-2 暗牌 → 5
                card(Suit.SPADES, Rank.FIVE)    // hand-1 抽1 → 21（三张，非 JACK）
        };
        GameEngine engine = engine(order);
        start(engine, 2);

        engine.playerHit("player-1", "hand-1"); // 16 → 21（3 张）
        assertEquals(21, hand(engine, "hand-1").totalPoints(engine.game().rules()));
        assertEquals(HandStatus.ACTIVE, hand(engine, "hand-1").status(), "三张 21 点不是 JACK");
        assertEquals(0, of(engine.game().events(), JackFormed.class).size());
        assertEquals(2, hand(engine, "hand-1").multiplier());
    }

    @Test
    @DisplayName("牌堆默认含大小王：开局 54 张，发牌事件正常")
    void deckContainsJokers() {
        GameEngine engine = engine(card(Suit.SPADES, Rank.TWO));
        start(engine, 2);
        assertEquals(48, engine.game().deck().remaining(), "54 - 已发 6 张 = 48");
        List<CardDealt> deals = of(engine.game().events(), CardDealt.class);
        assertEquals(6, deals.size());
        List<CardRevealed> reveals = of(engine.game().events(), CardRevealed.class);
        assertEquals(2, reveals.size());
    }
}
