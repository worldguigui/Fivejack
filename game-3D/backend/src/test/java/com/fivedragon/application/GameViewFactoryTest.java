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
import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.hand.HandStatus;

/**
 * 暗牌安全与信息权限测试（§6/任务 §五）：
 * 玩家只能看到自己的暗牌；庄家看不到玩家暗牌与爆牌状态；
 * 他人未结算 5 张手牌的倍率隐藏；余额仅本人可见；已结算手牌全场公开。
 */
class GameViewFactoryTest {

    private static Card c(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    private final GameViewFactory factory = new GameViewFactory();

    /**
     * 基础局（2 组手牌 + 人类庄 u3）：
     * h1 = A♥K♦（21 → Jack +400 立即结算）、h2 = 2♣3♣（5，随后爆牌）、庄 = 9♠8♦。
     */
    private GameEngine engineWithBust() {
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.ACE),
                c(Suit.CLUBS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.KING),
                c(Suit.CLUBS, Rank.THREE),
                c(Suit.SPADES, Rank.TEN),   // h2 HIT 1 → 15
                c(Suit.DIAMONDS, Rank.TEN)); // h2 HIT 2 → 25 爆
        engine.startTable(new com.fivedragon.game.action.TableConfig(100, 68, java.util.List.of(
                new com.fivedragon.game.action.TableConfig.SeatConfig("u1", "甲",
                        com.fivedragon.game.action.TableConfig.SeatRole.PLAYER, 2, 5000),
                new com.fivedragon.game.action.TableConfig.SeatConfig("u3", "庄",
                        com.fivedragon.game.action.TableConfig.SeatRole.DEALER, 0, 5000))));
        // h2 爆牌：2♣3♣ + 10♠ + 10♦（5 → 15 → 25 爆，4 张 4x）
        engine.playerHit("u1", "hand-u1-2");
        engine.playerHit("u1", "hand-u1-2");
        return engine;
    }

    @Test
    void playerSeesOwnHoleCardsOnly() {
        // 仍处玩家操作阶段（一手 PLAYING）：庄家暗牌尚未揭示
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.KING),
                c(Suit.CLUBS, Rank.THREE));
        engine.startTable(new com.fivedragon.game.action.TableConfig(100, 68, java.util.List.of(
                new com.fivedragon.game.action.TableConfig.SeatConfig("u1", "甲",
                        com.fivedragon.game.action.TableConfig.SeatRole.PLAYER, 2, 5000))));
        engine.playerHit("u1", "hand-u1-1"); // 保持一手 PLAYING
        GameView view = factory.toView(engine.game(), "u1", 0, 0);

        // 自己的手牌含暗牌（faceUp 卡牌齐全）
        for (HandView hand : view.player().hands()) {
            assertTrue(hand.cards().stream().allMatch(CardView::faceUp));
        }
        // 庄家暗牌不可见（仍在玩家操作阶段）
        assertTrue(view.dealer().cards().stream().noneMatch(CardView::faceUp));
        assertNull(view.dealer().fullPoints());
        // 他人视角不存在（单玩家桌）
        for (PlayerView other : view.tablePlayers()) {
            if (!other.id().equals("u1")) {
                assertTrue(other.hands().isEmpty());
            }
        }
    }

    @Test
    void humanDealerCannotSeePlayerHoleCardsOrBust() {
        GameEngine engine = engineWithBust();
        GameView view = factory.toView(engine.game(), "u3", 0, 0);

        // 庄家视角：自己是玩家区无手牌（player 为 null），但可以看到桌上玩家的手牌（仅明牌）
        assertNull(view.player());
        PlayerView u1 = view.tablePlayers().stream()
                .filter(p -> p.id().equals("u1")).findFirst().orElseThrow();

        // 全部牌面均不可见（前两张暗牌 + 爆牌局的补牌也是暗牌？不——补牌是明牌）
        HandView h1 = u1.hands().get(0); // Jack 手牌：已结算 → 全场公开
        assertTrue(h1.cards().stream().allMatch(CardView::faceUp), "已结算手牌全场公开");
        assertEquals(HandStatus.JACK, h1.status());
        assertTrue(h1.settled());

        HandView h2 = u1.hands().get(1); // 爆牌未停牌：操作状态保持 PLAYING（不得因爆牌流转）
        assertFalse(h2.cards().stream().allMatch(CardView::faceUp));
        assertEquals(HandStatus.PLAYING, h2.status(), "爆牌不得通过操作状态泄露");
        assertNull(h2.busted(), "内部爆牌标记对庄家必须缺省");
        assertFalse(h2.settled());

        // 庄家可见自己的暗牌（houseViewer）
        assertTrue(view.dealer().cards().stream().allMatch(CardView::faceUp));
        assertEquals(17, view.dealer().fullPoints());
    }

    @Test
    void bustEventsHiddenFromDealerView() {
        GameEngine engine = engineWithBust();
        GameView dealerView = factory.toView(engine.game(), "u3", 0, 0);
        // 爆牌事件只对拥有者可见
        assertTrue(dealerView.newEvents().stream()
                .noneMatch(e -> e instanceof com.fivedragon.game.event.HandBusted));
        GameView ownerView = factory.toView(engine.game(), "u1", 0, 0);
        assertTrue(ownerView.newEvents().stream()
                .anyMatch(e -> e instanceof com.fivedragon.game.event.HandBusted));
    }

    @Test
    void balanceVisibleOnlyToOwner() {
        GameEngine engine = engineWithBust(); // Jack 已给 u1 +400
        GameView ownerView = factory.toView(engine.game(), "u1", 0, 0);
        assertEquals(5400, ownerView.player().balance());

        GameView dealerView = factory.toView(engine.game(), "u3", 0, 0);
        PlayerView u1 = dealerView.tablePlayers().stream()
                .filter(p -> p.id().equals("u1")).findFirst().orElseThrow();
        assertNull(u1.balance(), "余额不得泄露给他人（Jack 结算会改余额）");

        // 余额变化事件只发给本人
        assertTrue(dealerView.newEvents().stream()
                .noneMatch(e -> e instanceof com.fivedragon.game.event.BalanceChanged));
        assertTrue(ownerView.newEvents().stream()
                .anyMatch(e -> e instanceof com.fivedragon.game.event.BalanceChanged));
    }

    @Test
    void jackSettledHandFullyPublic() {
        GameEngine engine = engineWithBust();
        GameView dealerView = factory.toView(engine.game(), "u3", 0, 0);
        // Jack 结算事件全场可见（已结算手牌公开，无暗牌博弈价值）
        assertTrue(dealerView.newEvents().stream()
                .anyMatch(e -> e instanceof HandSettled s && s.outcome()
                        == com.fivedragon.game.settlement.HandOutcome.JACK_WIN));
    }

    @Test
    void fiveCardUnsettledMultiplierHiddenFromOthers() {
        // h2 五张未爆（五小龙 12x）对庄家必须隐藏倍率（8x/12x 区分爆牌与五小龙）
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),
                c(Suit.HEARTS, Rank.TWO),
                c(Suit.CLUBS, Rank.TWO),
                c(Suit.DIAMONDS, Rank.EIGHT),
                c(Suit.DIAMONDS, Rank.THREE),
                c(Suit.CLUBS, Rank.THREE),
                c(Suit.CLUBS, Rank.FOUR),
                c(Suit.CLUBS, Rank.FIVE),
                c(Suit.CLUBS, Rank.SIX));
        engine.startTable(new com.fivedragon.game.action.TableConfig(100, 68, java.util.List.of(
                new com.fivedragon.game.action.TableConfig.SeatConfig("u1", "甲",
                        com.fivedragon.game.action.TableConfig.SeatRole.PLAYER, 2, 5000),
                new com.fivedragon.game.action.TableConfig.SeatConfig("u3", "庄",
                        com.fivedragon.game.action.TableConfig.SeatRole.DEALER, 0, 5000))));
        // h2：2♣3♣ → 4♣5♣6♣ = 20 五小龙（12x）
        engine.playerHit("u1", "hand-u1-2");
        engine.playerHit("u1", "hand-u1-2");
        engine.playerHit("u1", "hand-u1-2");

        GameView ownerView = factory.toView(engine.game(), "u1", 0, 0);
        HandView own = ownerView.player().hands().get(1);
        assertEquals(12, own.multiplier());
        assertEquals(HandStatus.FIVE_DRAGON, own.status());

        GameView dealerView = factory.toView(engine.game(), "u3", 0, 0);
        HandView other = dealerView.tablePlayers().get(0).hands().get(1);
        assertNull(other.multiplier(), "5 张未结算手牌的倍率必须隐藏（12x 会泄露五小龙）");
        assertEquals(HandStatus.STAND, other.status(), "五小龙状态不得向庄家泄露");
        // 五小龙事件只对拥有者可见
        assertTrue(dealerView.newEvents().stream()
                .noneMatch(e -> e instanceof com.fivedragon.game.event.FiveDragonFormed));
        // 第 5 张的倍率变化事件（12x）对庄家剔除
        assertTrue(dealerView.newEvents().stream()
                .noneMatch(e -> e instanceof com.fivedragon.game.event.MultiplierChanged m
                        && m.newValue() >= 8));
    }

    @Test
    void dealerHoleAutoRevealedWhenEnteringDealerTurn() {
        // 场景：一组手牌仍在操作中 → 庄家暗牌隐藏
        GameEngine engine = TestSupport.engine(
                c(Suit.SPADES, Rank.NINE),   // 庄 暗1
                c(Suit.HEARTS, Rank.TWO),    // h1 暗1
                c(Suit.CLUBS, Rank.THREE),   // h2 暗1
                c(Suit.DIAMONDS, Rank.EIGHT),// 庄 暗2
                c(Suit.DIAMONDS, Rank.FOUR), // h1 暗2
                c(Suit.CLUBS, Rank.FOUR),    // h2 暗2
                c(Suit.SPADES, Rank.FIVE));  // h1 HIT → 11 仍在操作中
        engine.startTable(new com.fivedragon.game.action.TableConfig(100, 68, java.util.List.of(
                new com.fivedragon.game.action.TableConfig.SeatConfig("u1", "甲",
                        com.fivedragon.game.action.TableConfig.SeatRole.PLAYER, 2, 5000))));
        engine.playerHit("u1", "hand-u1-1"); // 仍有一组 PLAYING → 阶段未变

        GameView before = factory.toView(engine.game(), "u1", 0, 0);
        assertEquals(com.fivedragon.game.state.GamePhase.OPERATION, before.phase());
        assertTrue(before.dealer().cards().stream().noneMatch(CardView::faceUp));
        assertNull(before.dealer().fullPoints());

        // 一手停牌、另一手仍在操作 → 未揭示
        engine.playerStand("u1", "hand-u1-2");
        assertFalse(engine.game().dealer().isHoleRevealed(), "未全员结束时暗牌不揭");

        // 全员结束操作 → 进入庄家回合的瞬间，庄家暗牌自动亮出
        engine.playerStand("u1", "hand-u1-1");
        GameView after = factory.toView(engine.game(), "u1", 0, 0);
        assertEquals(com.fivedragon.game.state.GamePhase.DEALER_TURN, after.phase());
        assertTrue(after.dealer().cards().stream().allMatch(CardView::faceUp));
        assertEquals(17, after.dealer().fullPoints());
    }

    @Test
    void compareCandidatesOnlyForDealerViewer() {
        GameEngine engine = engineWithBust(); // hand-u1-1 Jack 已结算；hand-u1-2 爆牌但仍在操作中
        GameView dealerView = factory.toView(engine.game(), "u3", 0, 0);
        // 爆牌但未停牌的手牌不可提前比点：庄家不能借候选列表推断内部爆牌（§6.2）
        assertTrue(dealerView.compareCandidates().isEmpty(),
                "仍在操作中的爆牌手牌不得进入可比点列表");

        // 玩家主动停牌后才进入可比点状态（庄家无从得知停牌的原因是爆牌）
        engine.playerStand("u1", "hand-u1-2");
        GameView after = factory.toView(engine.game(), "u3", 0, 0);
        assertEquals(1, after.compareCandidates().size()); // hand-u1-2（已停牌未结算）
        assertTrue(after.compareCandidates().contains("hand-u1-2"));

        GameView playerView = factory.toView(engine.game(), "u1", 0, 0);
        assertTrue(playerView.compareCandidates().isEmpty());
    }

    @Test
    void deckRemainingExposed() {
        GameEngine engine = engineWithBust();
        GameView view = factory.toView(engine.game(), "u1", 0, 0);
        assertTrue(view.deckRemaining() > 0);
        assertEquals(54 - 8, view.deckRemaining()); // 54 −（庄2 + u1两组4 + h2两次HIT）
    }

    @Test
    void errorMessagesNeverContainHiddenCards() {
        // 操作非法时异常消息不得包含暗牌牌面（此处置人用：断言异常消息来自固定文案表）
        GameEngine engine = engineWithBust();
        try {
            engine.playerHit("u1", "hand-u1-2"); // 已爆牌的手牌不能再抽
        } catch (RuntimeException e) {
            String msg = String.valueOf(e.getMessage());
            assertFalse(msg.contains("SPADES"), "错误消息不得泄露牌面: " + msg);
            assertFalse(msg.contains("TEN"), "错误消息不得泄露牌面: " + msg);
        }
    }
}
