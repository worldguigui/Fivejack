package com.fivedragon.application;

import java.util.ArrayList;
import java.util.List;

import com.fivedragon.application.view.CardView;
import com.fivedragon.application.view.CountdownView;
import com.fivedragon.application.view.DealerView;
import com.fivedragon.application.view.GameView;
import com.fivedragon.application.view.HandSettlementView;
import com.fivedragon.application.view.HandView;
import com.fivedragon.application.view.PlayerView;
import com.fivedragon.application.view.RulesView;
import com.fivedragon.game.card.Card;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.hand.DealtCard;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;

/**
 * 游戏视图工厂：把引擎内部状态投影为指定观察者可见的快照。
 *
 * <p>核心职责：隐藏信息过滤——
 * 玩家可以看到自己手牌的暗牌；其他牌组（庄家暗牌）在揭开前不可见。
 * 事件流同样按此规则过滤（暗牌事件的 card 置 null，前端渲染牌背）。</p>
 */
public final class GameViewFactory {

    /** 生成观察者视角的完整快照；sinceEventIndex 之后的新事件一并返回。 */
    public GameView toView(Game game, String viewerId, long sinceEventIndex, long nowMs) {
        List<GameEvent> rawEvents = game.eventsSince((int) Math.max(0, sinceEventIndex));
        List<GameEvent> visibleEvents = new ArrayList<>();
        for (GameEvent event : rawEvents) {
            visibleEvents.add(filterEvent(game, event, viewerId));
        }

        // 观察者本人视图：观察者是庄家座位（不是玩家）时为 null，不泄露任何玩家完整手牌。
        PlayerView player = null;
        List<PlayerView> tablePlayers = new ArrayList<>();
        for (var p : game.players()) {
            tablePlayers.add(toTablePlayerView(game, p, viewerId));
            if (p.id().equals(viewerId)) {
                player = toPlayerView(game, p);
            }
        }

        Long deadline = game.playerDeadline(viewerId);
        CountdownView countdown = null;
        if (game.phase() == GamePhase.OPERATION && deadline != null) {
            long remaining = Math.max(0, deadline - nowMs);
            countdown = new CountdownView(deadline, remaining, game.isOperationTimedOut());
        }

        return new GameView(
                game.gameId(),
                game.phase(),
                game.baseBet(),
                new RulesView(game.rules().bustLimit(), game.rules().fiveDragonCardCount(),
                        game.rules().fiveDragonBonusMultiplier(), game.rules().jackMultiplier(),
                        game.rules().minHands(), game.rules().maxHands(), game.rules().withJokers()),
                viewerId,
                toDealerView(game, viewerId),
                player,
                countdown,
                game.events().size(),
                tablePlayers,
                game.humanDealerId(),
                visibleEvents
        );
    }

    /** 事件级信息过滤：观察者无权看到的暗牌，牌面置 null。 */
    private GameEvent filterEvent(Game game, GameEvent event, String viewerId) {
        if (event instanceof CardDealt(String handId, String ownerId, Card card, boolean faceUp)) {
            if (!faceUp && !ownerId.equals(viewerId)) {
                return new CardDealt(handId, ownerId, null, false);
            }
            return event;
        }
        if (event instanceof CardRevealed(String handId, int cardIndex, Card card)) {
            // 庄家揭暗牌是公开事件；玩家自己暗牌的提前可见事件只对自己的观察者开放。
            if (handId.equals("dealer") || ownerIdOf(game, handId).equals(viewerId)) {
                return event;
            }
            return new CardRevealed(handId, cardIndex, null);
        }
        return event;
    }

    private String ownerIdOf(Game game, String handId) {
        return game.allHands().stream()
                .filter(h -> h.id().equals(handId))
                .map(Hand::ownerId)
                .findFirst()
                .orElse("dealer");
    }

    private PlayerView toPlayerView(Game game, com.fivedragon.game.player.Player p) {
        List<HandView> hands = new ArrayList<>();
        for (Hand hand : p.hands()) {
            hands.add(toHandView(game, hand, true));
        }
        return new PlayerView(p.id(), p.name(), p.balance(), hands);
    }

    /** 桌上玩家视图：观察者本人看到完整手牌，其他人只能看到明牌。 */
    private PlayerView toTablePlayerView(Game game, com.fivedragon.game.player.Player p, String viewerId) {
        boolean isSelf = p.id().equals(viewerId);
        List<HandView> hands = new ArrayList<>();
        for (Hand hand : p.hands()) {
            hands.add(toHandView(game, hand, isSelf));
        }
        return new PlayerView(p.id(), p.name(), p.balance(), hands);
    }

    private HandView toHandView(Game game, Hand hand, boolean owner) {
        List<CardView> cards = new ArrayList<>();
        for (DealtCard dealt : hand.cards()) {
            cards.add(toCardView(dealt, owner));
        }
        int visiblePoints = owner
                ? hand.totalPoints(game.rules())
                : hand.faceUpPoints(game.rules());
        HandSettlementView result = hand.settlement() == null ? null : new HandSettlementView(
                hand.settlement().outcome(), hand.settlement().bet(), hand.settlement().payout(),
                hand.settlement().netProfit(), hand.settlement().earlyComparison(),
                hand.settlement().note());
        return new HandView(hand.id(), cards, visiblePoints, hand.multiplier(),
                hand.status(), hand.bet(), hand.isSettled(), result);
    }

    /** 庄家视图：暗牌对所有人隐藏，直到公开揭开；人类庄家例外（随时可看自己的暗牌）。 */
    private DealerView toDealerView(Game game, String viewerId) {
        Hand hand = game.dealer().hand();
        boolean revealed = game.dealer().isHoleRevealed();
        boolean houseViewer = viewerId != null && viewerId.equals(game.humanDealerId());
        boolean canSee = revealed || houseViewer;
        List<CardView> cards = new ArrayList<>();
        for (DealtCard dealt : hand.cards()) {
            cards.add(toCardView(dealt, canSee));
        }
        String status = null;
        if (game.dealer().isBusted()) {
            status = "BUSTED";
        } else if (game.dealer().isFiveDragon()) {
            status = "FIVE_DRAGON";
        } else if (game.dealer().isStoodFinal()) {
            status = "STOOD";
        }
        return new DealerView(hand.id(), cards, hand.faceUpPoints(game.rules()),
                canSee ? hand.totalPoints(game.rules()) : null,
                hand.cardCount(), revealed, status);
    }

    private CardView toCardView(DealtCard dealt, boolean canSee) {
        if (dealt.faceUp() || canSee) {
            return new CardView(dealt.card().suit().name(), dealt.card().rank().name(), true);
        }
        return new CardView(null, null, false);
    }
}
