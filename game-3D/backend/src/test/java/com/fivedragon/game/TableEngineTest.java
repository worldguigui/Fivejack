package com.fivedragon.game;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.DealerChoice;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DealerHoleRevealed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.GamePhase;

/**
 * 联机引擎入口（startTable）：多座位发牌顺序、跨玩家手牌隔离、
 * 人类庄决策注入、结算对称入账、参数校验。
 */
class TableEngineTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** 两玩家（各 2 组）+ 人类庄。发牌顺序：庄,甲1,甲2,乙1,庄,甲1,甲2,乙1… 每轮两组。 */
    private static TableConfig twoPlayersPlusDealer() {
        return new TableConfig(100, 68, List.of(
                new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig("u2", "乙", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig("u3", "庄", TableConfig.SeatRole.DEALER, 0, 5000)));
    }

    private static GameEngine tableEngine(Card... prefix) {
        GameEngine engine = TestSupport.engine(prefix);
        engine.startTable(twoPlayersPlusDealer());
        return engine;
    }

    @Test
    void multiSeatDealingOrderAndOwnership() {
        // 发牌顺序：庄暗1 → 甲h1 → 甲h2 → 乙h1 → 乙h2 → 庄暗2 → 甲h1 → 甲h2 → 乙h1 → 乙h2
        GameEngine engine = tableEngine(
                c(Suit.SPADES, Rank.NINE),     // 庄 暗1
                c(Suit.HEARTS, Rank.TWO),      // 甲 h1 暗1
                c(Suit.HEARTS, Rank.THREE),    // 甲 h2 暗1
                c(Suit.CLUBS, Rank.TEN),       // 乙 h1 暗1
                c(Suit.CLUBS, Rank.NINE),      // 乙 h2 暗1
                c(Suit.SPADES, Rank.EIGHT),    // 庄 暗2
                c(Suit.DIAMONDS, Rank.FOUR),   // 甲 h1 暗2
                c(Suit.DIAMONDS, Rank.FIVE),   // 甲 h2 暗2
                c(Suit.DIAMONDS, Rank.TEN),    // 乙 h1 暗2
                c(Suit.DIAMONDS, Rank.NINE));  // 乙 h2 暗2
        var game = engine.game();

        assertNotNull(game.humanDealerId());
        assertEquals("u3", game.humanDealerId());
        assertEquals(2, game.players().size());
        assertEquals(4, game.allHands().size());

        assertEquals(6, TestSupport.hand(engine, "hand-u1-1").totalPoints(engine.rules()));   // 2+4
        assertEquals(8, TestSupport.hand(engine, "hand-u1-2").totalPoints(engine.rules()));   // 3+5
        assertEquals(20, TestSupport.findHand(engine, "hand-u2-1").totalPoints(engine.rules()));  // 10+10
        assertEquals(18, TestSupport.findHand(engine, "hand-u2-2").totalPoints(engine.rules()));  // 9+9
        assertEquals(17, game.dealer().hand().totalPoints(engine.rules()));

        // 各玩家只能看到自己暗牌的翻开事件（内部事件流含全部；视图层过滤）
        List<CardRevealed> reveals = TestSupport.of(game.events(), CardRevealed.class);
        assertEquals(8, reveals.size());
        assertTrue(reveals.stream().noneMatch(r -> r.handId().equals("dealer")));
    }

    @Test
    void noBetDeductionAtStart() {
        // 新规则：开局不预扣筹码（§8.1）
        GameEngine engine = tableEngine();
        assertEquals(5000, engine.game().players().get(0).balance());
        assertEquals(5000, engine.game().players().get(1).balance());
        // 开局事件流中没有“下注”扣款
        assertTrue(TestSupport.of(engine.game().events(), BalanceChanged.class).isEmpty());
    }

    @Test
    void crossPlayerHandIsolation() {
        GameEngine engine = tableEngine();
        engine.playerHit("u1", "hand-u1-1");
        // 乙的手牌不受影响
        assertEquals(2, TestSupport.findHand(engine, "hand-u2-1").cardCount());
        assertEquals(1, TestSupport.findHand(engine, "hand-u2-1").multiplier());
        assertEquals(HandStatus.PLAYING, TestSupport.findHand(engine, "hand-u2-1").status());
        // 乙不能操作甲的手牌
        assertThrows(GameRuleException.class, () -> engine.playerHit("u2", "hand-u1-1"));
    }

    @Test
    void humanDealerDecisionInjection() {
        GameEngine engine = tableEngine();
        // 全员停牌进入庄家回合的瞬间，庄家暗牌自动亮出（事件随停牌批次下发）
        var standEvents = standAll(engine);
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());
        assertTrue(engine.game().dealer().isHoleRevealed());
        assertNotNull(TestSupport.first(standEvents, DealerHoleRevealed.class));

        // 人类庄第一次决策即直接生效：注入 HIT
        var hit = engine.dealerStep(DealerChoice.HIT);
        assertFalse(hit.dealerDone());
        assertEquals(3, engine.game().dealer().hand().cardCount());

        // 注入 STAND → 终局结算
        var result = engine.dealerStep(DealerChoice.STAND);
        assertTrue(result.dealerDone());
        assertEquals(GamePhase.SETTLED, engine.game().phase());
    }

    @Test
    void settlementBalancesBothPlayersAndDealerDelta() {
        // 甲 h1 = 2♥4♦（6，停牌）、甲 h2 = 3♥5♦（8）、乙 h1 = 10♣10♦（20 停牌）、乙 h2 = 9♣9♦（18）
        // 庄 = 9♠8♦（17 阈值停牌 1x）
        GameEngine engine = tableEngine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.HEARTS, Rank.THREE),
                c(Suit.CLUBS, Rank.TEN),
                c(Suit.CLUBS, Rank.NINE),
                c(Suit.SPADES, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.FOUR),
                c(Suit.DIAMONDS, Rank.FIVE),
                c(Suit.DIAMONDS, Rank.TEN),
                c(Suit.DIAMONDS, Rank.NINE));
        standAll(engine);
        engine.dealerStep(); // 暗牌已自动揭开：首次步进即决策（17 → 停牌 + 终局结算）

        // 甲：6、8 均负 17 → −100×2；乙：20、18 均胜 → +200
        long u1 = balance(engine, "u1");
        long u2 = balance(engine, "u2");
        assertEquals(4800, u1);
        assertEquals(5200, u2);
        // 庄家对称增量：+200 −200 = 0
        assertEquals(0, engine.game().dealerDelta());

        // 每组结算一次
        assertEquals(4, TestSupport.of(engine.game().events(), HandSettled.class).size());
    }

    @Test
    void configValidation() {
        GameEngine engine = TestSupport.engine();
        assertThrows(GameRuleException.class, () -> engine.startTable(new TableConfig(0, 60,
                List.of(new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000)))));
        assertThrows(GameRuleException.class, () -> engine.startTable(new TableConfig(100, 60, List.of())));
        // 双庄家拒绝
        assertThrows(GameRuleException.class, () -> engine.startTable(new TableConfig(100, 60, List.of(
                new TableConfig.SeatConfig("d1", "庄1", TableConfig.SeatRole.DEALER, 0, 0),
                new TableConfig.SeatConfig("d2", "庄2", TableConfig.SeatRole.DEALER, 0, 0)))));
        // 组数越界拒绝
        assertThrows(GameRuleException.class, () -> engine.startTable(new TableConfig(100, 60, List.of(
                new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 15, 5000)))));
        // 座位重复拒绝
        assertThrows(GameRuleException.class, () -> engine.startTable(new TableConfig(100, 60, List.of(
                new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig("u1", "甲2", TableConfig.SeatRole.PLAYER, 2, 5000)))));
    }

    private static List<GameEvent> standAll(GameEngine engine) {
        List<GameEvent> events = new java.util.ArrayList<>();
        for (var hand : engine.game().allHands()) {
            if (hand.status() == HandStatus.PLAYING) {
                events.addAll(engine.playerStand(hand.ownerId(), hand.id()));
            }
        }
        return events;
    }

    private static long balance(GameEngine engine, String uid) {
        return engine.game().players().stream()
                .filter(p -> p.id().equals(uid))
                .findFirst().orElseThrow().balance();
    }
}
