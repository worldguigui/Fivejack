package com.fivedragon.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fivedragon.application.view.CardView;
import com.fivedragon.application.view.GameView;
import com.fivedragon.application.view.HandView;
import com.fivedragon.application.view.PlayerView;
import com.fivedragon.game.TestSupport;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DealerBlackjack;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.JackFormed;
import com.fivedragon.game.hand.HandStatus;

/**
 * Jack 圣剑可见性与暗牌信息安全测试（§任务-三/四/六.2）：
 *
 * <pre>
 * | Jack 来源 | 当前阶段   | 玩家视角 | 庄家视角 |
 * | 庄家 Jack  | 暗牌阶段   | 不可见   | 可见     |
 * | 庄家 Jack  | 正式明牌后 | 可见     | 可见     |
 * | 玩家 Jack  | 判定成立后 | 可见     | 可见     |
 * </pre>
 *
 * 服务端不得在庄家暗牌阶段向玩家下发任何可推断庄家 Jack 的信息：
 * DealerView.status 不携带 JACK、事件流无 DealerBlackjack、暗牌牌面为 null。
 * 玩家 Jack 是发牌后立即公开结算的结果，判定成立即对双方可见。
 */
class JackVisibilityTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    private final GameViewFactory factory = new GameViewFactory();

    /**
     * 庄家 Jack 局（暗牌阶段，玩家两组均普通牌）：
     * 发牌顺序 庄暗1 → h1暗1 → h2暗1 → 庄暗2 → h1暗2 → h2暗2，
     * 庄 = A♠K♥（21 → 庄家 Jack）、h1 = 2♣3♣（5）、h2 = 4♦6♠（10）。
     */
    private GameEngine engineWithDealerJack() {
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.ACE),      // 庄 暗1
                c(Suit.CLUBS, Rank.TWO),       // h1 暗1
                c(Suit.DIAMONDS, Rank.FOUR),   // h2 暗1
                c(Suit.HEARTS, Rank.KING),     // 庄 暗2 → 庄家 Jack
                c(Suit.CLUBS, Rank.THREE),     // h1 暗2
                c(Suit.SPADES, Rank.SIX));     // h2 暗2
        engine.startTable(new TableConfig(100, 68, java.util.List.of(
                new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig("u3", "庄", TableConfig.SeatRole.DEALER, 0, 5000))));
        return engine;
    }

    /** 双玩家 Jack 局：h1 = A♠K♥、h2 = A♦K♠（各自 21 → 各自 Jack +400），庄 = 5♣6♦。 */
    private GameEngine engineWithPlayerJacks() {
        GameEngine engine = TestSupport.engine(
                c(Suit.CLUBS, Rank.FIVE),      // 庄 暗1
                c(Suit.SPADES, Rank.ACE),      // h1 暗1
                c(Suit.DIAMONDS, Rank.ACE),    // h2 暗1
                c(Suit.DIAMONDS, Rank.SIX),    // 庄 暗2
                c(Suit.HEARTS, Rank.KING),     // h1 暗2 → h1 Jack
                c(Suit.SPADES, Rank.KING));    // h2 暗2 → h2 Jack
        engine.startTable(new TableConfig(100, 68, java.util.List.of(
                new TableConfig.SeatConfig("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 5000),
                new TableConfig.SeatConfig("u3", "庄", TableConfig.SeatRole.DEALER, 0, 5000))));
        return engine;
    }

    // ------------------------------------------------------------------
    // 庄家 Jack · 暗牌阶段
    // ------------------------------------------------------------------

    @Test
    void dealerJackHiddenFromPlayerDuringHolePhase() {
        GameEngine engine = engineWithDealerJack();
        GameView view = factory.toView(engine.game(), "u1", 0, 0);

        // 快照：玩家视角的庄家视图不携带 JACK 标记（不可提前推断庄家 Jack）
        assertNull(view.dealer().status(), "暗牌阶段玩家的庄家视图不得携带 JACK 标记");
        assertNull(view.dealer().fullPoints(), "暗牌阶段全部点数不可见");
        assertFalse(view.dealer().holeRevealed());
        assertTrue(view.dealer().cards().stream().noneMatch(CardView::faceUp), "暗牌阶段庄家暗牌不可见");

        // 事件流：无 DealerBlackjack；庄家暗牌牌面一律 null
        assertFalse(view.newEvents().stream().anyMatch(e -> e instanceof DealerBlackjack),
                "暗牌阶段玩家事件流不得出现庄家 Jack 事件");
        for (GameEvent e : view.newEvents()) {
            if (e instanceof CardDealt(String handId, String ownerId, Card card, boolean faceUp)
                    && "dealer".equals(handId)) {
                assertNull(card, "庄家暗牌发牌事件对玩家必须无牌面");
                assertFalse(faceUp);
            }
            if (e instanceof CardRevealed(String handId, int cardIndex, Card card)
                    && "dealer".equals(handId)) {
                assertNull(card, "庄家暗牌不得以任何揭露事件泄露给玩家");
            }
        }
    }

    @Test
    void dealerJackVisibleToHumanDealerDuringHolePhase() {
        GameEngine engine = engineWithDealerJack();
        GameView view = factory.toView(engine.game(), "u3", 0, 0);

        // 人类庄自己的暗牌自己可见：暗牌阶段即可看到自己的 Jack（圣剑与自己暗牌区域关联）
        assertEquals("JACK", view.dealer().status(), "庄家本人暗牌阶段可见自己的 Jack 标记");
        assertTrue(view.dealer().cards().stream().allMatch(CardView::faceUp));
        assertEquals(21, view.dealer().fullPoints());
    }

    // ------------------------------------------------------------------
    // 庄家 Jack · 正式明牌后
    // ------------------------------------------------------------------

    @Test
    void dealerJackPublicToPlayerAfterHoleRevealed() {
        GameEngine engine = engineWithDealerJack();
        engine.playerStand("u1", "hand-u1-1");
        engine.playerStand("u1", "hand-u1-2"); // 全员停牌 → 庄家回合 → 自动揭暗牌

        GameView view = factory.toView(engine.game(), "u1", 0, 0);
        assertEquals("JACK", view.dealer().status(), "正式明牌后玩家可见庄家 Jack");
        assertTrue(view.dealer().holeRevealed());
        assertTrue(view.dealer().cards().stream().allMatch(CardView::faceUp), "明牌后暗牌公开");
        assertEquals(21, view.dealer().fullPoints());
        assertTrue(view.newEvents().stream().anyMatch(e -> e instanceof DealerBlackjack),
                "揭牌后玩家收到公开的庄家 Jack 事件（完整显现动画的合法触发点）");
    }

    @Test
    void dealerJackStillVisibleToDealerAfterReveal() {
        GameEngine engine = engineWithDealerJack();
        engine.playerStand("u1", "hand-u1-1");
        engine.playerStand("u1", "hand-u1-2");

        GameView view = factory.toView(engine.game(), "u3", 0, 0);
        assertEquals("JACK", view.dealer().status(), "揭牌后庄家视角仍保持 Jack 标记（特效不中断）");
        assertTrue(view.newEvents().stream().anyMatch(e -> e instanceof DealerBlackjack));
    }

    // ------------------------------------------------------------------
    // 玩家 Jack · 判定成立即公开
    // ------------------------------------------------------------------

    @Test
    void playerJackImmediatelyPublicToDealer() {
        GameEngine engine = engineWithPlayerJacks();
        GameView view = factory.toView(engine.game(), "u3", 0, 0);

        // 庄家视角：两组玩家 Jack 立即公开（不用等待第四轮比点 / 庄家揭牌 / 其他玩家操作）
        PlayerView u1 = view.tablePlayers().stream()
                .filter(p -> p.id().equals("u1")).findFirst().orElseThrow();
        assertEquals(2, u1.hands().size());
        for (HandView hand : u1.hands()) {
            assertEquals(HandStatus.JACK, hand.status(), "玩家 Jack 状态对庄家立即可见");
            assertTrue(hand.settled(), "玩家 Jack 发牌后立即结算 → 全场公开");
            assertTrue(hand.cards().stream().allMatch(CardView::faceUp), "已结算手牌全场公开完整牌面");
        }
        // 每组手牌独立一条 JackFormed（多条 Jack 特效互不覆盖、各自关联）
        assertEquals(2, view.newEvents().stream().filter(e -> e instanceof JackFormed).count(),
                "双组玩家 Jack 应各有独立的 JackFormed 事件");
        // 庄家暗牌阶段不受影响：两组 Jack 结算不泄露庄家自己的暗牌
        assertNull(view.dealer().status());
    }

    @Test
    void playerJackImmediatelyVisibleToOwner() {
        GameEngine engine = engineWithPlayerJacks();
        GameView view = factory.toView(engine.game(), "u1", 0, 0);

        assertEquals(2, view.player().hands().size());
        for (HandView hand : view.player().hands()) {
            assertEquals(HandStatus.JACK, hand.status());
            assertTrue(hand.settled());
            assertEquals("JACK_WIN", hand.result().outcome().name());
            assertEquals(400, hand.result().amount(), "每组 Jack 固定 +400");
        }
        assertEquals(5800, view.player().balance(), "两组 Jack 各 +400（5000 → 5800）");
    }

    // ------------------------------------------------------------------
    // 增量推送（fanout 游标）路径：暗牌阶段玩家增量窗口同样无泄露
    // ------------------------------------------------------------------

    @Test
    void incrementalWindowDuringHolePhaseCarriesNoDealerJackHint() {
        GameEngine engine = engineWithDealerJack();
        // 模拟玩家已有游标（开局事件已消费）后的增量拉取：暗牌阶段无任何新增可泄露内容
        long consumed = engine.game().events().size();
        GameView view = factory.toView(engine.game(), "u1", consumed, 0);
        assertTrue(view.newEvents().isEmpty());
        assertNull(view.dealer().status());
    }
}
