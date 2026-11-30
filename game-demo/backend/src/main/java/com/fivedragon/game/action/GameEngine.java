package com.fivedragon.game.action;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.LongSupplier;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Deck;
import com.fivedragon.game.card.Shuffler;
import com.fivedragon.game.dealer.Dealer;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.DealerContext;
import com.fivedragon.game.dealer.EarlyComparePolicy;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DealerBlackjack;
import com.fivedragon.game.event.DealerBusted;
import com.fivedragon.game.event.DealerDrew;
import com.fivedragon.game.event.DealerFiveDragon;
import com.fivedragon.game.event.DealerHoleRevealed;
import com.fivedragon.game.event.DealerStood;
import com.fivedragon.game.event.DeckReshuffled;
import com.fivedragon.game.event.FiveDragonFormed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.GameStarted;
import com.fivedragon.game.event.HandBusted;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.event.JackFormed;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.event.PhaseChanged;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.player.Player;
import com.fivedragon.game.settlement.HandSettlement;
import com.fivedragon.game.settlement.PayoutPolicy;
import com.fivedragon.game.settlement.SettlementCalculator;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

/**
 * 五小龙游戏引擎：只负责状态、规则、阶段流转、庄家行为与事件生成。
 *
 * <p>不依赖 Spring Boot / HTTP / WebSocket / 数据库。一次实例只承载一局游戏；
 * 多局由应用层创建多个引擎实例管理。</p>
 */
public final class GameEngine {

    public static final long STARTING_BALANCE = 5000;
    public static final String HUMAN_PLAYER_ID = "player-1";

    private final Rules rules;
    private final Shuffler shuffler;
    private final PayoutPolicy payoutPolicy;
    private final DealerAi dealerAi;
    private final SettlementCalculator settlementCalculator;
    /** epoch millis 时钟，可注入假时钟测试超时。 */
    private final LongSupplier clockMs;

    private Game game;
    private long gameIdSeq = 0;

    public GameEngine(Rules rules, Shuffler shuffler, PayoutPolicy payoutPolicy, DealerAi dealerAi,
                      LongSupplier clockMs) {
        this.rules = rules;
        this.shuffler = shuffler;
        this.payoutPolicy = payoutPolicy;
        this.dealerAi = dealerAi;
        this.clockMs = clockMs;
        this.settlementCalculator = new SettlementCalculator(rules, payoutPolicy);
    }

    // ------------------------------------------------------------------
    // 开局：一次性完成第一轮（明牌）与第二轮（暗牌）发牌
    // ------------------------------------------------------------------

    /** 开局并完成两轮发牌，返回按顺序回放的事件列表。 */
    public List<GameEvent> startGame(StartConfig config) {
        if (config.handCount() < rules.minHands() || config.handCount() > rules.maxHands()) {
            throw new GameRuleException(GameRuleException.INVALID_HAND_COUNT,
                    "手牌组数必须在 " + rules.minHands() + "~" + rules.maxHands() + " 之间");
        }
        if (config.baseBet() <= 0 || config.operationSeconds() <= 0) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "底注与操作时长必须为正数");
        }

        String gameId = "g-" + clockMs.getAsLong() + "-" + (++gameIdSeq);
        Deck deck = Deck.standard(rules.withJokers(), shuffler);
        Dealer dealer = new Dealer(new Hand("dealer", Dealer.DEALER_OWNER_ID, 0));
        this.game = new Game(gameId, rules, config.baseBet(), deck, dealer);

        Player player = new Player(HUMAN_PLAYER_ID,
                config.playerName() == null || config.playerName().isBlank() ? "玩家" : config.playerName(),
                config.startingBalance(), true);
        game.addPlayer(player);

        for (int i = 1; i <= config.handCount(); i++) {
            player.addHand(new Hand("hand-" + i, player.id(), config.baseBet()));
        }

        // 底注在开局时一次性扣除（结算时按结果返还）。
        long totalBet = config.baseBet() * config.handCount();
        long before = player.balance();
        game.adjustBalance(player, -totalBet);
        long deadlineMs = clockMs.getAsLong() + config.operationSeconds() * 1000L;
        game.appendEvent(new GameStarted(gameId, config.handCount(), config.baseBet(),
                config.operationSeconds(), deadlineMs));
        game.appendEvent(new BalanceChanged(player.id(), before, player.balance(), -totalBet, "下注"));

        // 第一轮：从庄家开始，依次发放明牌。
        dealFaceUpRound();
        // 第二轮：从庄家开始，依次发放暗牌（玩家可以看到自己手牌的暗牌）。
        dealFaceDownRound();

        // 玩家初始 21（黑杰克）：直接四倍收益并结束该组，不参与后续比点。
        for (Hand hand : player.hands()) {
            if (isInitialBlackjack(hand)) {
                formJack(hand);
            }
        }
        // 庄家初始 21：仅记录用于揭牌时的特效（比点仍按普通点数进行，不提前泄露）。
        if (dealer.hand().cardCount() == 2
                && dealer.hand().totalPoints(rules) == rules.bustLimit()) {
            dealer.setInitialTwentyOne(true);
        }

        game.setOperationDeadlineMs(deadlineMs);

        // 极端情况：所有手牌都是 JACK，直接进入庄家回合。
        if (!player.hands().isEmpty() && player.hands().stream().allMatch(Hand::isDecided)) {
            enterDealerTurn();
        }
        return game.events();
    }

    // ------------------------------------------------------------------
    // 开局（联机多人模式）：多座位一次开局，庄家座位可为人类
    // ------------------------------------------------------------------

    /**
     * 多人同桌开局。庄家座位（至多一个）只记录标识，不创建玩家、无手牌与余额；
     * 其在第四轮的决策通过 {@link #dealerStep(DealerChoice)} 注入，超时回落到庄家 AI。
     *
     * @return 按顺序回放的事件列表（含全部座位发牌过程）
     */
    public List<GameEvent> startTable(TableConfig config) {
        if (config.baseBet() <= 0 || config.operationSeconds() <= 0) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "底注与操作时长必须为正数");
        }
        if (config.seats() == null || config.seats().isEmpty()) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "座位不能为空");
        }
        long dealerSeats = config.seats().stream()
                .filter(s -> s.role() == TableConfig.SeatRole.DEALER).count();
        if (dealerSeats > 1) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "庄家座位至多一个");
        }
        if (config.seats().size() - dealerSeats < 1) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "至少需要一名玩家");
        }
        Set<String> seatIds = new HashSet<>();
        for (TableConfig.SeatConfig seat : config.seats()) {
            if (!seatIds.add(seat.playerId())) {
                throw new GameRuleException(GameRuleException.INVALID_ACTION,
                        "座位标识重复: " + seat.playerId());
            }
        }

        String gameId = "g-" + clockMs.getAsLong() + "-" + (++gameIdSeq);
        Deck deck = Deck.standard(rules.withJokers(), shuffler);
        Dealer dealer = new Dealer(new Hand("dealer", Dealer.DEALER_OWNER_ID, 0));
        this.game = new Game(gameId, rules, config.baseBet(), deck, dealer);

        int totalHands = 0;
        for (TableConfig.SeatConfig seat : config.seats()) {
            if (seat.role() == TableConfig.SeatRole.DEALER) {
                game.setHumanDealerId(seat.playerId());
                continue;
            }
            if (seat.handCount() < rules.minHands() || seat.handCount() > rules.maxHands()) {
                throw new GameRuleException(GameRuleException.INVALID_HAND_COUNT,
                        "玩家 " + seat.playerName() + " 手牌组数必须在 "
                                + rules.minHands() + "~" + rules.maxHands() + " 之间");
            }
            Player player = new Player(seat.playerId(),
                    seat.playerName() == null || seat.playerName().isBlank() ? "玩家" : seat.playerName(),
                    seat.startingBalance(), true);
            game.addPlayer(player);
            for (int i = 1; i <= seat.handCount(); i++) {
                player.addHand(new Hand("hand-" + seat.playerId() + "-" + i, player.id(),
                        config.baseBet()));
            }
            totalHands += seat.handCount();
        }

        // 各玩家底注在开局时一次性扣除（结算时按结果返还）。
        for (Player player : game.players()) {
            long totalBet = config.baseBet() * player.hands().size();
            long before = player.balance();
            game.adjustBalance(player, -totalBet);
            game.appendEvent(new BalanceChanged(player.id(), before, player.balance(), -totalBet, "下注"));
        }

        long deadlineMs = clockMs.getAsLong() + config.operationSeconds() * 1000L;
        game.appendEvent(new GameStarted(gameId, totalHands, config.baseBet(),
                config.operationSeconds(), deadlineMs));

        // 第一轮：从庄家开始，按座位依次发放明牌。
        dealFaceUpRound();
        // 第二轮：从庄家开始，按座位依次发放暗牌（各自可见自己的暗牌）。
        dealFaceDownRound();

        // 玩家初始 21：即时结算（与练习模式一致）。
        for (Hand hand : game.allHands()) {
            if (isInitialBlackjack(hand)) {
                formJack(hand);
            }
        }
        if (dealer.hand().cardCount() == 2
                && dealer.hand().totalPoints(rules) == rules.bustLimit()) {
            dealer.setInitialTwentyOne(true);
        }

        for (Player player : game.players()) {
            game.setPlayerDeadline(player.id(), deadlineMs);
        }
        game.setOperationDeadlineMs(deadlineMs);

        // 极端情况：所有手牌都是 JACK，直接进入庄家回合。
        if (game.allHands().stream().allMatch(Hand::isDecided)) {
            enterDealerTurn();
        }
        return game.events();
    }

    /** 初始两张牌即 21 点（A+10/J/Q/K 或 A+王）。 */
    private boolean isInitialBlackjack(Hand hand) {
        return hand.cardCount() == 2 && hand.totalPoints(rules) == rules.bustLimit();
    }

    /** 玩家黑杰克：倍率设为四倍并发事件、即时结算。 */
    private void formJack(Hand hand) {
        hand.setStatus(HandStatus.JACK);
        int oldMultiplier = hand.multiplier();
        hand.setMultiplier(rules.jackMultiplier());
        game.appendEvent(new MultiplierChanged(hand.id(), oldMultiplier, hand.multiplier(), "JACK"));
        game.appendEvent(new JackFormed(hand.id(), rules.jackMultiplier()));
        HandSettlement settlement = settlementCalculator.settle(hand, game.dealer());
        applySettlement(hand, settlement, false);
    }

    // ------------------------------------------------------------------
    // 第三轮：玩家操作
    // ------------------------------------------------------------------

    public List<GameEvent> playerHit(String playerId, String handId) {
        Player player = findPlayer(playerId);
        Hand hand = requireActiveHand(player, handId);
        clearSinceMark();

        Card card = drawCard();
        hand.addCard(card, true);
        game.appendEvent(new CardDealt(hand.id(), player.id(), card, true));

        int oldMultiplier = hand.multiplier();
        hand.multiplyMultiplier(2); // 每抽一张牌，该组当前倍率 ×2
        game.appendEvent(new MultiplierChanged(hand.id(), oldMultiplier, hand.multiplier(), "HIT"));

        int points = hand.totalPoints(rules);
        if (rules.isBust(points)) {
            bustHand(hand, points);
        } else if (hand.cardCount() >= rules.fiveDragonCardCount()) {
            formFiveDragon(hand, points);
        }

        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    public List<GameEvent> playerStand(String playerId, String handId) {
        Player player = findPlayer(playerId);
        Hand hand = requireActiveHand(player, handId);
        clearSinceMark();

        hand.setStatus(HandStatus.STOOD);
        game.appendEvent(new HandStood(hand.id(), false));

        // 庄家提前比点策略：IMMEDIATE 时对该组立即比点（该组不再参与第四轮结算）。
        if (dealerAi.earlyComparePolicy() == EarlyComparePolicy.IMMEDIATE && !hand.isSettled()) {
            settleEarly(hand);
        }

        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    /** 第三轮超时：所有仍在操作中的牌组自动进入待比点状态（练习模式单玩家）。 */
    public List<GameEvent> forceOperationTimeout() {
        if (game == null || game.phase() != GamePhase.OPERATION) {
            return List.of();
        }
        clearSinceMark();
        game.markOperationTimedOut();
        game.appendEvent(new OperationTimedOut(clockMs.getAsLong(), HUMAN_PLAYER_ID));
        for (Hand hand : game.allHands()) {
            if (hand.status() == HandStatus.ACTIVE) {
                hand.setStatus(HandStatus.STOOD);
                game.appendEvent(new HandStood(hand.id(), true));
            }
        }
        enterDealerTurn();
        return eventsSinceMark();
    }

    /**
     * 联机模式按人超时：仅把该玩家名下仍在操作中的牌组自动停牌（其余玩家不受影响）。
     * 该玩家没有 ACTIVE 手牌时为空操作；全员结束后自动进入庄家回合。
     */
    public List<GameEvent> forcePlayerTimeout(String playerId) {
        if (game == null || game.phase() != GamePhase.OPERATION) {
            return List.of();
        }
        Player player = findPlayer(playerId);
        boolean anyActive = player.hands().stream().anyMatch(h -> h.status() == HandStatus.ACTIVE);
        if (!anyActive) {
            return List.of();
        }
        clearSinceMark();
        game.appendEvent(new OperationTimedOut(clockMs.getAsLong(), playerId));
        for (Hand hand : player.hands()) {
            if (hand.status() == HandStatus.ACTIVE) {
                hand.setStatus(HandStatus.STOOD);
                game.appendEvent(new HandStood(hand.id(), true));
            }
        }
        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    // ------------------------------------------------------------------
    // 第四轮：庄家决策（每次 dealerStep 只执行一步，便于前端逐帧演出）
    // ------------------------------------------------------------------

    public record DealerStepResult(List<GameEvent> events, boolean dealerDone) {
    }

    /** 系统庄逐步行动（练习模式与人类庄超时兜底共用）。 */
    public DealerStepResult dealerStep() {
        return dealerStep(null);
    }

    /**
     * 庄家回合推进一步。choice 非空时以该决策替代庄家 AI（人类庄家注入），
     * 为空时由庄家 AI 决策。暗牌未揭开的第一次调用只负责揭牌，忽略 choice。
     */
    public DealerStepResult dealerStep(DealerChoice choice) {
        requirePhase(GamePhase.DEALER_TURN);
        Dealer dealer = game.dealer();
        Hand dealerHand = dealer.hand();
        clearSinceMark();

        // 第一步：揭开暗牌。
        if (!dealer.isHoleRevealed()) {
            dealer.markHoleRevealed();
            int total = dealerHand.totalPoints(rules);
            game.appendEvent(new DealerHoleRevealed(dealerHand.cards().get(1).card(), total));
            // 庄家黑杰克：仅播放特效，比点仍按普通点数继续（不移交特殊结算）。
            if (dealer.isInitialTwentyOne()) {
                game.appendEvent(new DealerBlackjack(total));
            }
            return new DealerStepResult(eventsSinceMark(), false);
        }

        // 防御：已结束却再次调用。
        if (dealer.isFinished()) {
            return new DealerStepResult(List.of(), true);
        }

        int points = dealerHand.totalPoints(rules);
        int cardCount = dealerHand.cardCount();
        boolean hit = choice != null
                ? choice == DealerChoice.HIT
                : dealerAi.shouldHit(new DealerContext(points, cardCount));

        if (!hit) {
            dealer.markStood();
            game.appendEvent(new DealerStood(points));
            finishRound();
            return new DealerStepResult(eventsSinceMark(), true);
        }

        Card card = drawCard();
        dealerHand.addCard(card, true);
        int newTotal = dealerHand.totalPoints(rules);
        game.appendEvent(new DealerDrew(card, newTotal));

        if (rules.isBust(newTotal)) {
            dealer.setBusted(true);
            game.appendEvent(new DealerBusted(newTotal));
            finishRound();
            return new DealerStepResult(eventsSinceMark(), true);
        }
        if (dealerHand.cardCount() >= rules.fiveDragonCardCount()) {
            dealer.setFiveDragon(true);
            game.appendEvent(new DealerFiveDragon(newTotal));
            finishRound();
            return new DealerStepResult(eventsSinceMark(), true);
        }
        return new DealerStepResult(eventsSinceMark(), false);
    }

    // ------------------------------------------------------------------
    // 内部流转
    // ------------------------------------------------------------------

    private void dealFaceUpRound() {
        dealTo(dealerHand(), true);
        for (Player player : game.players()) {
            for (Hand hand : player.hands()) {
                dealTo(hand, true);
            }
        }
    }

    private void dealFaceDownRound() {
        dealTo(dealerHand(), false);
        for (Player player : game.players()) {
            for (Hand hand : player.hands()) {
                dealTo(hand, false);
                // 玩家可以看到自己手牌的暗牌：发出暗牌后立即生成对其可见的翻开事件。
                game.appendEvent(new CardRevealed(hand.id(), 1, hand.cards().get(1).card()));
            }
        }
    }

    private void dealTo(Hand hand, boolean faceUp) {
        Card card = drawCard();
        hand.addCard(card, faceUp);
        game.appendEvent(new CardDealt(hand.id(), hand.ownerId(), card, faceUp));
    }

    private void bustHand(Hand hand, int points) {
        hand.setStatus(HandStatus.BUSTED);
        game.appendEvent(new HandBusted(hand.id(), points));
        HandSettlement settlement = settlementCalculator.settle(hand, game.dealer());
        applySettlement(hand, settlement, false);
    }

    private void formFiveDragon(Hand hand, int points) {
        int oldMultiplier = hand.multiplier();
        hand.multiplyMultiplier(rules.fiveDragonBonusMultiplier()); // 额外倍率 ×3
        hand.setStatus(HandStatus.FIVE_DRAGON); // 五小龙自动结束该组操作
        game.appendEvent(new MultiplierChanged(hand.id(), oldMultiplier, hand.multiplier(), "FIVE_DRAGON"));
        game.appendEvent(new FiveDragonFormed(hand.id(), hand.multiplier(), points));
    }

    private void settleEarly(Hand hand) {
        HandSettlement settlement = settlementCalculator.settleEarly(hand, game.dealer());
        applySettlement(hand, settlement, true);
    }

    private void applySettlement(Hand hand, HandSettlement settlement, boolean silentEvent) {
        hand.markSettled(settlement);
        game.appendEvent(new HandSettled(hand.id(), settlement.outcome(), settlement.bet(),
                settlement.payout(), settlement.netProfit(), settlement.multiplier(),
                settlement.earlyComparison(), settlement.note()));
        long payout = settlement.payout();
        // payout 为负（爆牌且倍率 ≥2）表示在已扣底注之外需额外赔付差额
        if (payout != 0) {
            Player owner = findPlayer(hand.ownerId());
            long before = owner.balance();
            game.adjustBalance(owner, payout);
            game.appendEvent(new BalanceChanged(owner.id(), before, owner.balance(), payout,
                    settlement.outcome().name()));
        }
    }

    /** 所有手牌都结束操作后自动进入庄家回合。 */
    private void advanceIfRoundComplete() {
        boolean allDecided = game.allHands().stream().allMatch(Hand::isDecided);
        if (allDecided) {
            enterDealerTurn();
        }
    }

    private void enterDealerTurn() {
        if (game.phase() == GamePhase.OPERATION) {
            GamePhase old = game.phase();
            game.setPhase(GamePhase.DEALER_TURN);
            game.appendEvent(new PhaseChanged(old.name(), GamePhase.DEALER_TURN.name()));
        }
    }

    /** 第四轮结束：结算所有未结算牌组并进入 SETTLED。 */
    private void finishRound() {
        List<HandSettlement> settlements = settlementCalculator.settle(game);
        for (HandSettlement settlement : settlements) {
            Hand hand = findHandById(settlement.handId());
            applySettlement(hand, settlement, false);
        }
        GamePhase old = game.phase();
        game.setPhase(GamePhase.SETTLED);
        game.appendEvent(new PhaseChanged(old.name(), GamePhase.SETTLED.name()));
    }

    private Card drawCard() {
        if (game.deck().isEmpty()) {
            game.deck().reset();
            game.appendEvent(new DeckReshuffled());
        }
        return game.deck().draw();
    }

    // ------------------------------------------------------------------
    // 查找与校验
    // ------------------------------------------------------------------

    private Player findPlayer(String playerId) {
        return game.players().stream()
                .filter(p -> p.id().equals(playerId))
                .findFirst()
                .orElseThrow(() -> new GameRuleException(GameRuleException.HAND_NOT_FOUND, "玩家不存在: " + playerId));
    }

    private Hand findHandById(String handId) {
        Hand dealerHand = game.dealer().hand();
        if (dealerHand.id().equals(handId)) {
            return dealerHand;
        }
        return game.allHands().stream()
                .filter(h -> h.id().equals(handId))
                .findFirst()
                .orElseThrow(() -> new GameRuleException(GameRuleException.HAND_NOT_FOUND, "手牌不存在: " + handId));
    }

    private Hand requireActiveHand(Player player, String handId) {
        requirePhase(GamePhase.OPERATION);
        Hand hand = player.findHand(handId)
                .orElseThrow(() -> new GameRuleException(GameRuleException.HAND_NOT_FOUND, "手牌不存在: " + handId));
        if (hand.status() != HandStatus.ACTIVE) {
            throw new GameRuleException(GameRuleException.HAND_NOT_ACTIVE,
                    "手牌 " + handId + " 已结束操作（" + hand.status() + "），不能再操作");
        }
        return hand;
    }

    private void requirePhase(GamePhase phase) {
        if (game == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "尚未开始对局");
        }
        if (game.phase() != phase) {
            throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED,
                    "当前阶段为 " + game.phase() + "，需要 " + phase);
        }
    }

    private Hand dealerHand() {
        return game.dealer().hand();
    }

    // ------------------------------------------------------------------
    // 事件增量返回辅助（每次操作只返回本次产生的事件）
    // ------------------------------------------------------------------

    private int sinceMark = -1;

    private void clearSinceMark() {
        sinceMark = game.events().size();
    }

    private List<GameEvent> eventsSinceMark() {
        if (sinceMark < 0) {
            return List.copyOf(game.events());
        }
        return new ArrayList<>(game.events().subList(sinceMark, game.events().size()));
    }

    public Game game() {
        return game;
    }

    public Rules rules() {
        return rules;
    }
}
