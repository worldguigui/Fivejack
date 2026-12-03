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
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.FiveDragonFormed;
import com.fivedragon.game.event.HandBusted;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.hand.DealtCard;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;

/**
 * 游戏视图工厂：把引擎内部状态投影为指定观察者可见的快照。
 *
 * <p>核心职责：信息权限过滤——
 * <ul>
 *   <li>玩家可看到自己手牌的暗牌；他人未结算手牌只有明牌；</li>
 *   <li>他人未结算手牌的爆牌/五小龙状态一律显示为 STAND（不泄露）；</li>
 *   <li>他人未结算的 5 张手牌倍率隐藏（8x/12x 会区分爆牌与五小龙）；</li>
 *   <li>玩家余额仅本人可见（Jack 等即时结算会改余额，公开余额会间接泄露）；</li>
 *   <li>已结算的手牌全场公开完整牌面与结算结果（比点即揭牌）；</li>
 *   <li>庄家暗牌在揭开前对所有人隐藏（人类庄除外，可随时查看自己的暗牌）。</li>
 * </ul>
 * 事件流按同样的规则过滤：无权信息要么置 null、要么整条剔除，
 * 保证错误码之外的任何字段都不会泄露隐藏牌面。</p>
 */
public final class GameViewFactory {

    /** 生成观察者视角的完整快照；sinceEventIndex 之后的新事件一并返回。 */
    public GameView toView(Game game, String viewerId, long sinceEventIndex, long nowMs) {
        return toView(game, viewerId, sinceEventIndex, nowMs, null);
    }

    /**
     * 带庄家账号余额的快照（联机用）：humanDealer 观察者可额外看到自己的账号余额，
     * 与玩家的 player.balance 形成对称的快照冗余通道（balance.sync 仍是统一推送机制）。
     *
     * @param dealerAccountBalance 人类庄观察者的账号余额（DB 权威值）；非庄家观察者传 null
     */
    public GameView toView(Game game, String viewerId, long sinceEventIndex, long nowMs,
                           Long dealerAccountBalance) {
        List<GameEvent> rawEvents = game.eventsSince((int) Math.max(0, sinceEventIndex));
        List<GameEvent> visibleEvents = new ArrayList<>();
        for (GameEvent event : rawEvents) {
            GameEvent filtered = filterEvent(game, event, viewerId);
            if (filtered != null) {
                visibleEvents.add(filtered);
            }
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
            countdown = new CountdownView(deadline, remaining,
                    game.playerDurationMs(viewerId), game.isOperationTimedOut());
        }

        boolean dealerViewer = viewerId != null && viewerId.equals(game.humanDealerId());
        return new GameView(
                game.gameId(),
                game.phase(),
                game.baseBet(),
                new RulesView(game.rules().bustLimit(), game.rules().fiveDragonCardCount(),
                        game.rules().baseBet(), game.rules().jackFixedBonus(),
                        game.rules().minHands(), game.rules().maxHands(), game.rules().withJokers()),
                viewerId,
                toDealerView(game, viewerId, dealerAccountBalance),
                player,
                countdown,
                game.events().size(),
                game.deck().remaining(),
                tablePlayers,
                game.humanDealerId(),
                dealerViewer ? candidates(game) : List.of(),
                visibleEvents
        );
    }

    /**
     * 庄家可提前比点的候选手牌（仅人类庄观察者可见；id 本身不含隐藏信息）。
     * 判定规则集中在 {@link Hand#isCompareEligible()}，与引擎共用同一实现。
     */
    private List<String> candidates(Game game) {
        List<String> ids = new ArrayList<>();
        for (Hand hand : game.allHands()) {
            if (hand.isCompareEligible()) {
                ids.add(hand.id());
            }
        }
        return ids;
    }

    // ------------------------------------------------------------------
    // 事件级信息过滤：无权信息置 null 或整条剔除
    // ------------------------------------------------------------------

    private GameEvent filterEvent(Game game, GameEvent event, String viewerId) {
        if (event instanceof CardDealt(String handId, String ownerId, Card card, boolean faceUp)) {
            if (!faceUp && !canSeeHand(game, handId, viewerId)) {
                return new CardDealt(handId, ownerId, null, false);
            }
            return event;
        }
        if (event instanceof CardRevealed(String handId, int cardIndex, Card card)) {
            // 揭牌事件：庄家揭牌是公开事件；玩家暗牌的提前可见只对自己（或已结算后全场）开放。
            if (canSeeHand(game, handId, viewerId)) {
                return event;
            }
            return new CardRevealed(handId, cardIndex, null);
        }
        if (event instanceof BalanceChanged(String playerId, long oldBalance, long newBalance,
                                             long delta, String reason)) {
            // 余额仅本人可见：Jack 即时结算等余额变化对他人不可见。
            return playerId.equals(viewerId) ? event : null;
        }
        if (event instanceof HandBusted(String handId, int points)) {
            // 爆牌状态不得向庄家泄露：结算前只有拥有者可见。
            return canSeeHand(game, handId, viewerId) ? event : null;
        }
        if (event instanceof FiveDragonFormed(String handId, int multiplier, int points)) {
            // 五小龙（≤21 点）同样不向庄家提前泄露。
            return canSeeHand(game, handId, viewerId) ? event : null;
        }
        if (event instanceof MultiplierChanged(String handId, int oldValue, int newValue, String reason)) {
            // 5 张未结算手牌的倍率区分爆牌(8x)/五小龙(12x)，非拥有者整条剔除。
            if (!isDealerHand(game, handId) && !canSeeHand(game, handId, viewerId)) {
                Hand hand = handOf(game, handId);
                if (hand != null && hand.cardCount() >= game.rules().fiveDragonCardCount()
                        && !hand.isSettled()) {
                    return null;
                }
            }
            return event;
        }
        return event;
    }

    /** 观察者是否可以查看该组手牌的完整牌面（含暗牌）。 */
    private boolean canSeeHand(Game game, String handId, String viewerId) {
        if (isDealerHand(game, handId)) {
            // 庄家暗牌：公开揭开，或观察者就是人类庄本人。
            return game.dealer().isHoleRevealed()
                    || (viewerId != null && viewerId.equals(game.humanDealerId()));
        }
        Hand hand = handOf(game, handId);
        if (hand == null) {
            return false;
        }
        return hand.ownerId().equals(viewerId) || hand.isSettled();
    }

    private boolean isDealerHand(Game game, String handId) {
        return game.dealer().hand().id().equals(handId);
    }

    private Hand handOf(Game game, String handId) {
        return game.allHands().stream()
                .filter(h -> h.id().equals(handId))
                .findFirst()
                .orElse(null);
    }

    // ------------------------------------------------------------------
    // 状态快照投影
    // ------------------------------------------------------------------

    private PlayerView toPlayerView(Game game, com.fivedragon.game.player.Player p) {
        List<HandView> hands = new ArrayList<>();
        for (Hand hand : p.hands()) {
            hands.add(toHandView(game, hand, true));
        }
        return new PlayerView(p.id(), p.name(), p.balance(), hands);
    }

    /** 桌上玩家视图：观察者本人看到完整手牌与余额，其他人只能看到明牌。 */
    private PlayerView toTablePlayerView(Game game, com.fivedragon.game.player.Player p, String viewerId) {
        boolean isSelf = p.id().equals(viewerId);
        List<HandView> hands = new ArrayList<>();
        for (Hand hand : p.hands()) {
            hands.add(toHandView(game, hand, isSelf));
        }
        return new PlayerView(p.id(), p.name(), isSelf ? Long.valueOf(p.balance()) : null, hands);
    }

    private HandView toHandView(Game game, Hand hand, boolean isSelf) {
        boolean canSeeAll = isSelf || hand.isSettled();
        List<CardView> cards = new ArrayList<>();
        for (DealtCard dealt : hand.cards()) {
            cards.add(toCardView(dealt, canSeeAll));
        }
        int visiblePoints = canSeeAll
                ? hand.totalPoints(game.rules())
                : hand.faceUpPoints(game.rules());

        // 状态脱敏：他人未结算手牌的 BUST/FIVE_DRAGON 一律显示为 STAND（不泄露 ≤21 与爆牌）。
        // 爆牌但未停牌的手牌保持 PLAYING——操作状态流转本身不得泄露内部爆牌（§6.2）。
        HandStatus status = hand.status();
        if (!canSeeAll && status == HandStatus.BUST) {
            status = HandStatus.STAND;
        } else if (!canSeeAll && status == HandStatus.FIVE_DRAGON) {
            status = HandStatus.STAND;
        }

        // 爆牌脱敏：内部爆牌标记只有拥有者与已结算（公开）视图可见；
        // 他人的未结算手牌必须为 null（true/false 都会泄露爆牌与否）。
        Boolean busted = canSeeAll ? Boolean.valueOf(hand.isBusted()) : null;

        // 倍率脱敏：5 张未结算手牌的 8x/12x 区分爆牌与五小龙，非拥有者隐藏。
        Integer multiplier = hand.multiplier();
        if (!canSeeAll && hand.cardCount() >= game.rules().fiveDragonCardCount() && !hand.isSettled()) {
            multiplier = null;
        }

        HandSettlementView result = hand.settlement() == null ? null : new HandSettlementView(
                hand.settlement().outcome(), hand.settlement().playerMultiplier(),
                hand.settlement().dealerMultiplier(), hand.settlement().amount(),
                hand.settlement().playerDelta(), hand.settlement().earlyComparison(),
                hand.settlement().note());
        return new HandView(hand.id(), cards, visiblePoints, multiplier, status, busted,
                hand.isSettled(), result);
    }

    /** 庄家视图：暗牌对所有人隐藏，直到公开揭开；人类庄家例外（随时可看自己的暗牌）。 */
    private DealerView toDealerView(Game game, String viewerId, Long dealerAccountBalance) {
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
            status = "BUST";
        } else if (game.dealer().isFiveDragon()) {
            status = "FIVE_DRAGON";
        } else if (canSee && game.dealer().isInitialTwentyOne()) {
            // 庄家 Jack（初始 21）：**公开牌型**——只在暗牌已揭开（或观察者是人类庄本人，
            // 可随时查看自己的暗牌）后随 DealerView 下发。暗牌阶段的玩家快照与事件流
            // 均不得出现 JACK 标记（否则可提前推断庄家 Jack，泄露暗牌，§6.2/§14）。
            status = "JACK";
        } else if (game.dealer().isStoodFinal()) {
            status = "STAND";
        }
        // 庄家账号余额公开（与 room.view 座位余额同一口径）；系统庄桌（无人类庄）为 null
        return new DealerView(hand.id(), cards, hand.faceUpPoints(game.rules()),
                canSee ? Integer.valueOf(hand.totalPoints(game.rules())) : null,
                hand.multiplier(), game.dealerDelta(),
                hand.cardCount(), revealed, status, dealerAccountBalance);
    }

    private CardView toCardView(DealtCard dealt, boolean canSee) {
        if (dealt.faceUp() || canSee) {
            return new CardView(dealt.card().suit().name(), dealt.card().rank().name(), true);
        }
        return new CardView(null, null, false);
    }
}
