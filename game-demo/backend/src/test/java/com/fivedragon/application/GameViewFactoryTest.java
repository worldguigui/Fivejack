package com.fivedragon.application;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.application.view.CardView;
import com.fivedragon.application.view.GameView;
import com.fivedragon.application.view.HandView;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.GameEvent;

import static com.fivedragon.game.TestSupport.card;
import static com.fivedragon.game.TestSupport.engine;
import static com.fivedragon.game.TestSupport.of;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 覆盖：多人视图的隐藏信息过滤——
 * 自己可见完整手牌，他人只见明牌；人类庄家可见自己的暗牌但不泄露玩家暗牌。
 */
class GameViewFactoryTest {

    private static final String P1 = "uid-p1";
    private static final String P2 = "uid-p2";
    private static final String HOUSE = "uid-house";
    private static final GameViewFactory factory = new GameViewFactory();

    /** 与 TableEngineTest 相同的确定性牌序：庄 18 / p1 17,7 / p2 9,10。 */
    private static GameEngine table(boolean withHumanDealer) {
        Card[] order = {
                card(Suit.SPADES, Rank.TEN),    // 庄家明牌 10
                card(Suit.HEARTS, Rank.NINE),   // hand-p1-1 明牌 9
                card(Suit.DIAMONDS, Rank.FIVE), // hand-p1-2 明牌 5
                card(Suit.CLUBS, Rank.SEVEN),   // hand-p2-1 明牌 7
                card(Suit.SPADES, Rank.EIGHT),  // hand-p2-2 明牌 8
                card(Suit.CLUBS, Rank.EIGHT),   // 庄家暗牌 8 → 18
                card(Suit.SPADES, Rank.EIGHT),  // hand-p1-1 暗牌 8 → 17（明牌 9）
                card(Suit.HEARTS, Rank.TWO),    // hand-p1-2 暗牌 2 → 7（明牌 5）
                card(Suit.DIAMONDS, Rank.TWO),  // hand-p2-1 暗牌 2 → 9（明牌 7）
                card(Suit.CLUBS, Rank.TWO),     // hand-p2-2 暗牌 2 → 10（明牌 8）
        };
        GameEngine engine = engine(order);
        var seats = new java.util.ArrayList<TableConfig.SeatConfig>();
        seats.add(new TableConfig.SeatConfig(P1, "玩家一", TableConfig.SeatRole.PLAYER, 2, 5000));
        seats.add(new TableConfig.SeatConfig(P2, "玩家二", TableConfig.SeatRole.PLAYER, 2, 5000));
        if (withHumanDealer) {
            seats.add(new TableConfig.SeatConfig(HOUSE, "庄家君", TableConfig.SeatRole.DEALER, 0, 0));
        }
        engine.startTable(new TableConfig(100, 90, seats));
        return engine;
    }

    @Test
    @DisplayName("玩家视角：自己手牌完整可见，他人手牌只露明牌，暗牌事件牌面为 null")
    void playerViewFiltersHiddenInfo() {
        GameEngine engine = table(true);
        GameView view = factory.toView(engine.game(), P1, 0, 0L);

        assertEquals(P1, view.viewerPlayerId());
        assertNotNull(view.player(), "玩家视角能看到自己的 PlayerView");
        assertEquals(2, view.tablePlayers().size());

        // 自己的 hand-1：暗牌可见，完整 17 点
        HandView own = view.player().hands().get(0);
        assertEquals("hand-" + P1 + "-1", own.id());
        assertTrue(own.cards().get(1).faceUp(), "自己的暗牌可见");
        assertEquals(17, own.visiblePoints());

        // p2 的 hand-1：暗牌不可见，只有明牌 7 点
        HandView other = view.tablePlayers().stream()
                .filter(p -> p.id().equals(P2)).findFirst().orElseThrow().hands().get(0);
        assertFalse(other.cards().get(1).faceUp(), "他人暗牌不可见");
        assertEquals(7, other.visiblePoints());

        // 事件过滤：自己的暗牌翻开事件带牌面，他人的为 null
        List<CardRevealed> reveals = of(view.newEvents(), CardRevealed.class);
        CardRevealed ownReveal = reveals.stream()
                .filter(r -> r.handId().equals("hand-" + P1 + "-1")).findFirst().orElseThrow();
        assertNotNull(ownReveal.card());
        CardRevealed otherReveal = reveals.stream()
                .filter(r -> r.handId().equals("hand-" + P2 + "-1")).findFirst().orElseThrow();
        assertNull(otherReveal.card());

        // 倒计时按观察者自己的截止时刻
        assertNotNull(view.countdown());
        assertEquals(90_000L, view.countdown().deadlineEpochMs());

        // 系统信息：庄家暗牌对玩家隐藏
        assertNull(view.dealer().fullPoints(), "玩家不能看到庄家暗牌点数");
        assertEquals(HOUSE, view.humanDealerId());
    }

    @Test
    @DisplayName("人类庄家视角：player 为 null，可见庄家暗牌，玩家暗牌仍然隐藏")
    void houseViewSeesOwnHoleOnly() {
        GameEngine engine = table(true);
        GameView view = factory.toView(engine.game(), HOUSE, 0, 0L);

        assertEquals(HOUSE, view.viewerPlayerId());
        assertNull(view.player(), "庄家座位不是玩家，无自己的 PlayerView");
        assertEquals(HOUSE, view.humanDealerId());

        // 庄家可以看自己的暗牌
        assertEquals(18, view.dealer().fullPoints());
        assertTrue(view.dealer().cards().get(1).faceUp(), "庄家可见自己的暗牌");

        // 但玩家的暗牌不能看
        HandView p1Hand = view.tablePlayers().stream()
                .filter(p -> p.id().equals(P1)).findFirst().orElseThrow().hands().get(0);
        assertFalse(p1Hand.cards().get(1).faceUp(), "庄家不能看到玩家暗牌");
        assertEquals(9, p1Hand.visiblePoints(), "庄家所见玩家点数只含明牌");
    }

    @Test
    @DisplayName("系统庄视角：humanDealerId 为 null，庄家暗牌对所有人隐藏")
    void systemDealerHidesHole() {
        GameEngine engine = table(false);
        GameView view = factory.toView(engine.game(), P1, 0, 0L);

        assertNull(view.humanDealerId());
        assertNull(view.dealer().fullPoints());
        assertFalse(view.dealer().cards().get(1).faceUp());
    }
}
