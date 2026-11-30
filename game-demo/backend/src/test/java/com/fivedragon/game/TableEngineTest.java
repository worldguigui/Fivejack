package com.fivedragon.game;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.action.DealerChoice;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.DealerDrew;
import com.fivedragon.game.event.DealerStood;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.GameStarted;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.player.Player;
import com.fivedragon.game.state.GamePhase;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.first;
import static com.fivedragon.game.TestSupport.of;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 覆盖：联机多人开局、按人超时、人类庄家决策注入（GAME_DESIGN 第 9 章）。 */
class TableEngineTest {

    private static final String P1 = "uid-p1";
    private static final String P2 = "uid-p2";
    private static final String HOUSE = "uid-house";

    /** 两名玩家各 2 组手牌 + 1 名人类庄家的开局辅助。 */
    private static GameEngine table(Card... prefix) {
        GameEngine engine = engine(prefix);
        engine.startTable(new TableConfig(100, 90, List.of(
                new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig(P2, "玩家二", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig(HOUSE, "庄家君", TableConfig.SeatRole.DEALER, 0, 0))));
        return engine;
    }

    /**
     * 发牌顺序（两名玩家各 2 组）：
     * 庄家明牌 → p1 两组明牌 → p2 两组明牌 →
     * 庄家暗牌 → p1 两组暗牌 → p2 两组暗牌。
     */
    private static final Card[] FOUR_HANDS_ORDER = {
            card(Suit.SPADES, Rank.TEN),    // 庄家明牌 10
            card(Suit.HEARTS, Rank.NINE),   // hand-p1-1 明牌 9
            card(Suit.DIAMONDS, Rank.FIVE), // hand-p1-2 明牌 5
            card(Suit.CLUBS, Rank.SEVEN),   // hand-p2-1 明牌 7
            card(Suit.SPADES, Rank.EIGHT),  // hand-p2-2 明牌 8
            card(Suit.CLUBS, Rank.EIGHT),   // 庄家暗牌 8 → 18
            card(Suit.SPADES, Rank.EIGHT),  // hand-p1-1 暗牌 8 → 17
            card(Suit.HEARTS, Rank.TWO),    // hand-p1-2 暗牌 2 → 7
            card(Suit.DIAMONDS, Rank.TWO),  // hand-p2-1 暗牌 2 → 9
            card(Suit.CLUBS, Rank.TWO),     // hand-p2-2 暗牌 2 → 10
    };

    @Test
    @DisplayName("多座位开局：按座位发牌、手牌 ID 带玩家前缀、庄家座位不创建玩家")
    void startTableDealsBySeat() {
        GameEngine engine = table(FOUR_HANDS_ORDER);

        assertEquals(HOUSE, engine.game().humanDealerId());
        assertEquals(2, engine.game().players().size(), "庄家座位不创建 Player");

        List<CardDealt> dealt = of(engine.game().events(), CardDealt.class);
        // 明牌轮 + 暗牌轮 = 2 ×（1 庄 + 4 手牌）
        assertEquals(10, dealt.size());
        assertEquals("dealer", dealt.get(0).handId());
        assertEquals("hand-" + P1 + "-1", dealt.get(1).handId());
        assertEquals("hand-" + P1 + "-2", dealt.get(2).handId());
        assertEquals("hand-" + P2 + "-1", dealt.get(3).handId());
        assertEquals("hand-" + P2 + "-2", dealt.get(4).handId());
        assertEquals("dealer", dealt.get(5).handId());
        assertFalse(dealt.get(5).faceUp(), "第二轮庄家是暗牌");

        GameStarted started = first(of(engine.game().events(), GameStarted.class), GameStarted.class);
        assertEquals(4, started.handCount(), "总手牌组数为各玩家之和");
        assertEquals(GamePhase.OPERATION, engine.game().phase());
    }

    @Test
    @DisplayName("开局扣除各玩家底注，庄家无余额变动")
    void startTableDeductsBetsPerPlayer() {
        GameEngine engine = table(FOUR_HANDS_ORDER);

        List<BalanceChanged> balances = of(engine.game().events(), BalanceChanged.class);
        assertEquals(2, balances.size(), "只有两名玩家有下注事件");
        assertEquals(P1, balances.get(0).playerId());
        assertEquals(-200, balances.get(0).delta());
        assertEquals(P2, balances.get(1).playerId());
        assertEquals(-200, balances.get(1).delta());
        assertEquals(4800, player(engine, P1).balance());
        assertEquals(4800, player(engine, P2).balance());
    }

    @Test
    @DisplayName("玩家只能操作自己的手牌，操作互不干扰")
    void playerCanOnlyActOnOwnHands() {
        GameEngine engine = table(FOUR_HANDS_ORDER);

        // p1 对 p2 的手牌操作 → 在自己名下查找，手牌不存在
        GameRuleException ex = assertThrows(GameRuleException.class,
                () -> engine.playerHit(P1, "hand-" + P2 + "-1"));
        assertEquals(GameRuleException.HAND_NOT_FOUND, ex.code());

        // p1 HIT 自己的 hand-1：9 + 8 = 17，未爆、未五张
        List<GameEvent> events = engine.playerHit(P1, "hand-" + P1 + "-1");
        assertEquals(1, of(events, CardDealt.class).size());
        assertEquals("hand-" + P1 + "-1", first(of(events, CardDealt.class), CardDealt.class).handId());
        assertEquals(HandStatus.ACTIVE, handOf(engine, P1, "hand-" + P1 + "-1").status());
        assertEquals(2, handOf(engine, P1, "hand-" + P1 + "-1").multiplier(), "HIT 后倍率 ×2");

        // 其他手牌倍率不受影响
        assertEquals(1, handOf(engine, P1, "hand-" + P1 + "-2").multiplier());
    }

    @Test
    @DisplayName("按人超时：只自动停牌超时玩家的手牌，全员结束后进入庄家回合")
    void playerTimeoutIsScoped() {
        GameEngine engine = table(FOUR_HANDS_ORDER);

        // p1 STAND hand-1，p2 全部 STAND；p1 hand-2 留在操作中
        engine.playerStand(P1, "hand-" + P1 + "-1");
        engine.playerStand(P2, "hand-" + P2 + "-1");
        engine.playerStand(P2, "hand-" + P2 + "-2");
        assertEquals(GamePhase.OPERATION, engine.game().phase(), "p1 hand-2 还没决定");

        List<GameEvent> events = engine.forcePlayerTimeout(P1);

        OperationTimedOut timedOut = first(of(events, OperationTimedOut.class), OperationTimedOut.class);
        assertEquals(P1, timedOut.playerId());
        List<HandStood> stood = of(events, HandStood.class);
        assertEquals(1, stood.size(), "只有 p1 的 hand-2 被自动停牌");
        assertEquals("hand-" + P1 + "-2", stood.get(0).handId());
        assertTrue(stood.get(0).byTimeout());
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        // p2 的手牌保持 STOOD，且无 ACTIVE 手牌的玩家超时是空操作
        assertEquals(HandStatus.STOOD, handOf(engine, P2, "hand-" + P2 + "-1").status());
        assertTrue(engine.forcePlayerTimeout(P2).isEmpty());
    }

    @Test
    @DisplayName("人类庄家决策注入：HIT/STAND 替代庄家 AI，可撑完整回合并结算")
    void humanDealerChoiceDrivesRound() {
        // 庄家 18 点：阈值 AI（17）会停牌，人类庄选择先 HIT 再 STAND
        Card[] order = concat(FOUR_HANDS_ORDER, new Card[]{
                card(Suit.SPADES, Rank.TWO),  // 庄家 HIT 后 → 20
        });
        GameEngine engine = table(order);

        engine.playerStand(P1, "hand-" + P1 + "-1");
        engine.playerStand(P1, "hand-" + P1 + "-2");
        engine.playerStand(P2, "hand-" + P2 + "-1");
        engine.playerStand(P2, "hand-" + P2 + "-2");
        assertEquals(GamePhase.DEALER_TURN, engine.game().phase());

        GameEngine.DealerStepResult reveal = engine.dealerStep(DealerChoice.STAND);
        assertFalse(reveal.dealerDone(), "第一步只揭暗牌");

        // 人类庄在 18 点强行要牌（AI 本会停牌）
        GameEngine.DealerStepResult hit = engine.dealerStep(DealerChoice.HIT);
        assertFalse(hit.dealerDone());
        assertEquals(1, of(hit.events(), DealerDrew.class).size(), "庄家按人类决策要牌");

        GameEngine.DealerStepResult stand = engine.dealerStep(DealerChoice.STAND);
        assertTrue(stand.dealerDone());
        assertEquals(20, first(of(stand.events(), DealerStood.class), DealerStood.class).total());
        assertEquals(GamePhase.SETTLED, engine.game().phase());

        // 结算：庄 20，全部玩家手牌（17/7/9/10）皆负；负局赔付为 0（底注开局已扣）
        List<HandSettled> settled = of(engine.game().events(), HandSettled.class);
        assertEquals(4, settled.size());
        assertEquals(4800, player(engine, P1).balance(), "5000 - 两注底注，负局无返还");
        assertEquals(4800, player(engine, P2).balance());
    }

    @Test
    @DisplayName("庄家决策为 null 时回落到系统庄 AI（人类庄超时兜底）")
    void dealerStepFallsBackToAi() {
        GameEngine engine = table(FOUR_HANDS_ORDER);

        engine.playerStand(P1, "hand-" + P1 + "-1");
        engine.playerStand(P1, "hand-" + P1 + "-2");
        engine.playerStand(P2, "hand-" + P2 + "-1");
        engine.playerStand(P2, "hand-" + P2 + "-2");

        GameEngine.DealerStepResult reveal = engine.dealerStep();
        assertFalse(reveal.dealerDone());
        // 庄家 18 点 ≥ 17：AI 决策停牌
        GameEngine.DealerStepResult stand = engine.dealerStep(null);
        assertTrue(stand.dealerDone());
        assertEquals(18, first(of(stand.events(), DealerStood.class), DealerStood.class).total());
        assertTrue(of(stand.events(), DealerDrew.class).isEmpty());
    }

    @Test
    @DisplayName("开局校验：重复座位、无玩家、双庄家、非法手牌数均拒绝")
    void startTableValidation() {
        assertThrows(GameRuleException.class, () -> engine().startTable(new TableConfig(100, 90, List.of(
                new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 2, 5000)))),
                "座位标识重复");

        assertThrows(GameRuleException.class, () -> engine().startTable(new TableConfig(100, 90, List.of(
                new TableConfig.SeatConfig(HOUSE, "庄家君", TableConfig.SeatRole.DEALER, 0, 0)))),
                "只有庄家没有玩家");

        assertThrows(GameRuleException.class, () -> engine().startTable(new TableConfig(100, 90, List.of(
                new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig(HOUSE, "庄家君", TableConfig.SeatRole.DEALER, 0, 0),
                new TableConfig.SeatConfig(HOUSE + "2", "庄家二", TableConfig.SeatRole.DEALER, 0, 0)))),
                "庄家座位至多一个");

        assertThrows(GameRuleException.class, () -> engine().startTable(new TableConfig(100, 90, List.of(
                new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 1, 5000)))),
                "手牌组数低于下限");
    }

    // ------------------------------------------------------------------

    private static Player player(GameEngine engine, String playerId) {
        return engine.game().players().stream()
                .filter(p -> p.id().equals(playerId))
                .findFirst().orElseThrow();
    }

    private static com.fivedragon.game.hand.Hand handOf(GameEngine engine, String playerId, String handId) {
        return player(engine, playerId).findHand(handId).orElseThrow();
    }

    private static Card[] concat(Card[] a, Card[] b) {
        Card[] all = new Card[a.length + b.length];
        System.arraycopy(a, 0, all, 0, a.length);
        System.arraycopy(b, 0, all, a.length, b.length);
        return all;
    }
}
