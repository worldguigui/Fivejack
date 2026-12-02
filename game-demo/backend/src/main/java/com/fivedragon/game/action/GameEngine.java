package com.fivedragon.game.action;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.LongSupplier;
import java.security.SecureRandom;
import java.util.random.RandomGenerator;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Deck;
import com.fivedragon.game.card.Shuffler;
import com.fivedragon.game.dealer.Dealer;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.DealerContext;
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
 *
 * <p>规则要点（GAME_DESIGN.md）：前两张全暗牌；玩家 Jack 固定 +400 且发牌后立即结算；
 * 爆牌只标记内部牌型、不结束操作、不结算不公开（五张爆牌抽满自动结束）；
 * 五小龙 12x 抽满自动结束等待庄家倍率；
 * 结算金额 = 底注×玩家倍率×庄家倍率，双向转移；庄家爆牌时未比点手牌统一玩家获胜；
 * 第四轮庄家揭双暗牌、可对已结束操作的手牌主动提前比点（当场揭暗牌并锁定）。</p>
 */
public final class GameEngine {

    public static final long STARTING_BALANCE = 5000;
    public static final String HUMAN_PLAYER_ID = "player-1";
    public static final String DEALER_HAND_ID = "dealer";

    private final Rules rules;
    private final Shuffler shuffler;
    private final PayoutPolicy payoutPolicy;
    private final DealerAi dealerAi;
    private final SettlementCalculator settlementCalculator;
    /** epoch millis 时钟，可注入假时钟测试超时。 */
    private final LongSupplier clockMs;
    /** 系统庄自动提前比点的随机源（可注入固定种子保证测试确定性）。 */
    private final RandomGenerator random;

    private Game game;
    /** 全局对局 ID 序列：保证同一毫秒内连续开局也不撞号（每局唯一 Match ID）。 */
    private static final java.util.concurrent.atomic.AtomicLong GLOBAL_GAME_ID_SEQ =
            new java.util.concurrent.atomic.AtomicLong(0);

    public GameEngine(Rules rules, Shuffler shuffler, PayoutPolicy payoutPolicy, DealerAi dealerAi,
                      LongSupplier clockMs) {
        this(rules, shuffler, payoutPolicy, dealerAi, clockMs, new SecureRandom());
    }

    public GameEngine(Rules rules, Shuffler shuffler, PayoutPolicy payoutPolicy, DealerAi dealerAi,
                      LongSupplier clockMs, RandomGenerator random) {
        this.rules = rules;
        this.shuffler = shuffler;
        this.payoutPolicy = payoutPolicy;
        this.dealerAi = dealerAi;
        this.clockMs = clockMs;
        this.random = random;
        this.settlementCalculator = new SettlementCalculator(rules, payoutPolicy);
    }

    // ------------------------------------------------------------------
    // 开局：第一轮、第二轮各发一张暗牌，随后检查玩家 Jack
    // ------------------------------------------------------------------

    /** 开局并完成两轮暗牌发牌，返回按顺序回放的事件列表。 */
    public List<GameEvent> startGame(StartConfig config) {
        if (config.handCount() < rules.minHands() || config.handCount() > rules.maxHands()) {
            throw new GameRuleException(GameRuleException.INVALID_HAND_COUNT,
                    "手牌组数必须在 " + rules.minHands() + "~" + rules.maxHands() + " 之间");
        }
        if (config.baseBet() <= 0 || config.operationSeconds() <= 0) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION, "底注与操作时长必须为正数");
        }

        String gameId = "g-" + clockMs.getAsLong() + "-" + GLOBAL_GAME_ID_SEQ.incrementAndGet();
        Deck deck = Deck.standard(rules.withJokers(), shuffler);
        Dealer dealer = new Dealer(new Hand(DEALER_HAND_ID, Dealer.DEALER_OWNER_ID));
        this.game = new Game(gameId, rules, config.baseBet(), deck, dealer);

        Player player = new Player(HUMAN_PLAYER_ID,
                config.playerName() == null || config.playerName().isBlank() ? "玩家" : config.playerName(),
                config.startingBalance(), true);
        game.addPlayer(player);

        for (int i = 1; i <= config.handCount(); i++) {
            player.addHand(new Hand("hand-" + i, player.id()));
        }

        long deadlineMs = clockMs.getAsLong() + config.operationSeconds() * 1000L;
        game.appendEvent(new GameStarted(gameId, config.handCount(), config.baseBet(),
                config.operationSeconds(), deadlineMs));

        // 第一轮：庄家与每组手牌各发第一张暗牌。
        dealHoleRound();
        // 第二轮：各发第二张暗牌；发完后检查玩家 Jack（固定 +400，立即结算锁定）。
        dealHoleRound();
        checkPlayerJacks();

        if (dealer.hand().cardCount() == 2
                && dealer.hand().totalPoints(rules) == rules.bustLimit()) {
            dealer.setInitialTwentyOne(true);
        }

        game.setOperationDeadlineMs(deadlineMs);
        game.setOperationDurationMs(config.operationSeconds() * 1000L);

        // 极端情况：所有手牌都是 Jack，直接进入庄家回合。
        if (!player.hands().isEmpty() && player.hands().stream().allMatch(Hand::isDecided)) {
            enterDealerTurn();
        }
        return game.events();
    }

    // ------------------------------------------------------------------
    // 开局（联机多人模式）：多座位一次开局，庄家座位可为人类
    // ------------------------------------------------------------------

    /**
     * 多人同桌开局。庄家座位（至多一个）只记录标识，不创建玩家、无手牌；
     * 其在第四轮的决策通过 {@link #dealerStep(DealerChoice)} 注入，超时回落到庄家 AI。
     * 庄家入局不消耗手牌与筹码：人类庄用自身账号按结算对称支付。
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

        String gameId = "g-" + clockMs.getAsLong() + "-" + GLOBAL_GAME_ID_SEQ.incrementAndGet();
        Deck deck = Deck.standard(rules.withJokers(), shuffler);
        Dealer dealer = new Dealer(new Hand(DEALER_HAND_ID, Dealer.DEALER_OWNER_ID));
        this.game = new Game(gameId, rules, config.baseBet(), deck, dealer);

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
                player.addHand(new Hand("hand-" + seat.playerId() + "-" + i, player.id()));
            }
        }

        long deadlineMs = clockMs.getAsLong() + config.operationSeconds() * 1000L;
        game.appendEvent(new GameStarted(gameId, totalHandCount(), config.baseBet(),
                config.operationSeconds(), deadlineMs));

        // 第一轮、第二轮：庄家开始按座位各发一张暗牌（各自可见自己的暗牌）。
        dealHoleRound();
        dealHoleRound();

        // 第二轮发牌后：检查玩家 Jack（固定 +400，立即结算），庄家 Jack 仅记录待揭牌特效。
        checkPlayerJacks();
        if (dealer.hand().cardCount() == 2
                && dealer.hand().totalPoints(rules) == rules.bustLimit()) {
            dealer.setInitialTwentyOne(true);
        }

        // 第三轮按人计时：60 秒 + 4 秒×该玩家手牌组数（§16.4）。
        for (Player player : game.players()) {
            int seconds = rules.operationSecondsFor(player.hands().size());
            game.setPlayerDeadline(player.id(), clockMs.getAsLong() + seconds * 1000L,
                    seconds * 1000L);
        }
        game.setOperationDeadlineMs(deadlineMs);
        game.setOperationDurationMs(config.operationSeconds() * 1000L);

        // 极端情况：所有手牌都是 Jack，直接进入庄家回合。
        if (game.allHands().stream().allMatch(Hand::isDecided)) {
            enterDealerTurn();
        }
        return game.events();
    }

    private int totalHandCount() {
        return game.allHands().size();
    }

    /** 第二轮发牌后逐组检查玩家 Jack：固定 +400、立即结算锁定、退出后续流程。 */
    private void checkPlayerJacks() {
        for (Hand hand : game.allHands()) {
            if (isInitialJack(hand)) {
                formJack(hand);
            }
        }
    }

    /** 初始两张牌即 21 点（A+10/J/Q/K 或 A+王）。 */
    private boolean isInitialJack(Hand hand) {
        return hand.cardCount() == 2 && hand.totalPoints(rules) == rules.bustLimit();
    }

    /** 玩家 Jack：立即结算固定收益并锁定（不乘庄家倍率，不受庄家后续操作影响）。 */
    private void formJack(Hand hand) {
        hand.setStatus(HandStatus.JACK);
        game.appendEvent(new JackFormed(hand.id(), rules.jackFixedBonus()));
        HandSettlement settlement = settlementCalculator.compareEarly(hand, game.dealer());
        applySettlement(hand, settlement);
    }

    // ------------------------------------------------------------------
    // 第三轮：玩家操作
    // ------------------------------------------------------------------

    public List<GameEvent> playerHit(String playerId, String handId) {
        Player player = findPlayer(playerId);
        Hand hand = requirePlayingHand(player, handId);
        if (hand.isBusted()) {
            // 已爆牌的手牌不能再抽（§5.2-4）；错误只回给请求者本人（拥有者自知爆牌，不构成泄露）。
            throw new GameRuleException(GameRuleException.HAND_NOT_ACTIVE,
                    "手牌 " + handId + " 已爆牌，不能再抽牌，只能停牌");
        }
        clearSinceMark();

        Card card = drawCard();
        hand.addCard(card, true);
        game.appendEvent(new CardDealt(hand.id(), player.id(), card, true));

        if (hand.refreshMultiplier(rules)) {
            game.appendEvent(new MultiplierChanged(hand.id(), previousMultiplier(hand.cardCount()),
                    hand.multiplier(), "HIT"));
        }

        int points = hand.totalPoints(rules);
        if (rules.isBust(points)) {
            // 爆牌：只标记内部真实牌型、不结算、不公开、不改变操作状态（§5.2）——
            // 手牌保持 PLAYING，庄家不能从状态流转推断爆牌；玩家仍可主动 STAND 结束。
            hand.markBusted();
            game.appendEvent(new HandBusted(hand.id(), points));
            if (hand.cardCount() >= rules.fiveDragonCardCount()) {
                // 五张爆牌：抽满自动结束操作，记录为爆牌结束状态（可比点）。
                hand.setStatus(HandStatus.BUST);
            }
        } else if (hand.cardCount() >= rules.fiveDragonCardCount()) {
            // 五小龙：12x、抽满自动结束操作；不立即结算，等待庄家倍率确定。
            hand.setStatus(HandStatus.FIVE_DRAGON);
            game.appendEvent(new FiveDragonFormed(hand.id(), hand.multiplier(), points));
        }

        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    public List<GameEvent> playerStand(String playerId, String handId) {
        Player player = findPlayer(playerId);
        Hand hand = requirePlayingHand(player, handId);
        clearSinceMark();

        hand.setStatus(HandStatus.STAND);
        game.appendEvent(new HandStood(hand.id(), false));

        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    /** 第三轮超时：所有仍在操作中的牌组自动停牌（练习模式单玩家）。 */
    public List<GameEvent> forceOperationTimeout() {
        if (game == null || game.phase() != GamePhase.OPERATION) {
            return List.of();
        }
        clearSinceMark();
        game.markOperationTimedOut();
        game.appendEvent(new OperationTimedOut(clockMs.getAsLong(), HUMAN_PLAYER_ID));
        standAllPlaying();
        enterDealerTurn();
        return eventsSinceMark();
    }

    /**
     * 联机模式按人超时（或断线）：仅把该玩家仍在操作中的牌组自动停牌（其余玩家不受影响）。
     * 该玩家没有 PLAYING 手牌时为空操作；全员结束后自动进入庄家回合。
     */
    public List<GameEvent> forcePlayerTimeout(String playerId) {
        if (game == null || game.phase() != GamePhase.OPERATION) {
            return List.of();
        }
        Player player = findPlayer(playerId);
        boolean anyPlaying = player.hands().stream().anyMatch(h -> h.status() == HandStatus.PLAYING);
        if (!anyPlaying) {
            return List.of();
        }
        clearSinceMark();
        game.appendEvent(new OperationTimedOut(clockMs.getAsLong(), playerId));
        for (Hand hand : player.hands()) {
            if (hand.status() == HandStatus.PLAYING) {
                hand.setStatus(HandStatus.STAND);
                game.appendEvent(new HandStood(hand.id(), true));
            }
        }
        advanceIfRoundComplete();
        return eventsSinceMark();
    }

    private void standAllPlaying() {
        for (Hand hand : game.allHands()) {
            if (hand.status() == HandStatus.PLAYING) {
                hand.setStatus(HandStatus.STAND);
                game.appendEvent(new HandStood(hand.id(), true));
            }
        }
    }

    // ------------------------------------------------------------------
    // 第四轮：庄家决策（揭双暗牌 → 提前比点 / 抽牌 / 停牌）
    // ------------------------------------------------------------------

    public record DealerStepResult(List<GameEvent> events, boolean dealerDone) {
    }

    /** 系统庄逐步行动（练习模式与人类庄超时兜底共用）。 */
    public DealerStepResult dealerStep() {
        return dealerStep(null);
    }

    /**
     * 庄家回合推进一步。choice 非空时以该决策替代庄家 AI（人类庄家注入），
     * 为空时由庄家 AI 决策。庄家暗牌已在进入庄家回合时自动揭开（§enterDealerTurn）。
     */
    public DealerStepResult dealerStep(DealerChoice choice) {
        requirePhase(GamePhase.DEALER_TURN);
        Dealer dealer = game.dealer();
        Hand dealerHand = dealer.hand();
        clearSinceMark();

        // 防御：暗牌未揭（正常流程已在阶段切换时自动揭开）则先补揭。
        if (!dealer.isHoleRevealed()) {
            revealDealerHoleCards();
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
        if (dealerHand.refreshMultiplier(rules)) {
            game.appendEvent(new MultiplierChanged(DEALER_HAND_ID,
                    rules.multiplierFor(cardCount, false), dealerHand.multiplier(), "DEALER_HIT"));
        }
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

    /**
     * 庄家提前比点：指定一组已结束玩家操作、尚未结算的手牌，
     * 揭开其两张暗牌并按当前倍率当场结算锁定（§10.1）。
     *
     * <p>第三轮（玩家操作阶段）即可对已停牌的手牌比点，无需等到全员结束操作，
     * 也无需先揭开庄家自己的暗牌。</p>
     */
    public List<GameEvent> dealerCompare(String handId) {
        requireDealerActionPhase();
        clearSinceMark();

        Hand hand = game.allHands().stream()
                .filter(h -> h.id().equals(handId))
                .findFirst()
                .orElseThrow(() -> new GameRuleException(GameRuleException.HAND_NOT_FOUND,
                        "手牌不存在: " + handId));
        if (!hand.isDecided()) {
            throw new GameRuleException(GameRuleException.HAND_NOT_ACTIVE,
                    "只能与已结束操作的手牌比点（该组仍在操作中）");
        }
        if (hand.isSettled()) {
            throw new GameRuleException(GameRuleException.INVALID_ACTION,
                    "该组手牌已经结算，不能重复比点");
        }

        // 比点才揭示玩家暗牌；结算当场锁定，之后庄家倍率变化不再影响该组。
        for (int i = 0; i < hand.cardCount(); i++) {
            if (!hand.cards().get(i).faceUp()) {
                hand.revealCard(i);
                game.appendEvent(new CardRevealed(hand.id(), i, hand.cards().get(i).card()));
            }
        }
        HandSettlement settlement = settlementCalculator.compareEarly(hand, game.dealer());
        applySettlement(hand, settlement);
        return eventsSinceMark();
    }

    /**
     * 可提前比点的手牌 id 列表（已结束操作且尚未结算；不向庄家透露爆牌等内部状态）。
     */
    public List<String> earlyCompareCandidates() {
        if (game == null || game.phase() != GamePhase.DEALER_TURN) {
            return List.of();
        }
        return game.allHands().stream()
                .filter(Hand::isCompareEligible)
                .map(Hand::id)
                .toList();
    }

    /**
     * 系统庄自动提前比点：随机选择约一半符合条件的手牌（向下取整，§16.5），
     * 逐一比点结算。每局调用一次（由桌层控制时机）。
     */
    public List<GameEvent> dealerAutoCompare() {
        requirePhase(GamePhase.DEALER_TURN);
        List<String> candidates = new ArrayList<>(earlyCompareCandidates());
        if (candidates.isEmpty()) {
            return List.of();
        }
        int count = Math.floorDiv(candidates.size(), 2);
        if (count <= 0) {
            return List.of();
        }
        java.util.Collections.shuffle(candidates, random);
        clearSinceMark();
        for (int i = 0; i < count; i++) {
            compareAndSettle(candidates.get(i));
        }
        return eventsSinceMark();
    }

    private void compareAndSettle(String handId) {
        Hand hand = game.allHands().stream()
                .filter(h -> h.id().equals(handId))
                .findFirst()
                .orElseThrow();
        for (int i = 0; i < hand.cardCount(); i++) {
            if (!hand.cards().get(i).faceUp()) {
                hand.revealCard(i);
                game.appendEvent(new CardRevealed(hand.id(), i, hand.cards().get(i).card()));
            }
        }
        HandSettlement settlement = settlementCalculator.compareEarly(hand, game.dealer());
        applySettlement(hand, settlement);
    }

    // ------------------------------------------------------------------
    // 内部流转
    // ------------------------------------------------------------------

    /** 发一整轮暗牌：庄家开始，按座位依次给每组手牌发一张暗牌。 */
    private void dealHoleRound() {
        dealTo(dealerHand(), false);
        for (Player player : game.players()) {
            for (Hand hand : player.hands()) {
                dealTo(hand, false);
                // 玩家可以看到自己手牌的暗牌：发出暗牌后生成对其可见的翻开事件。
                int index = hand.cardCount() - 1;
                game.appendEvent(new CardRevealed(hand.id(), index, hand.cards().get(index).card()));
            }
        }
    }

    private void dealTo(Hand hand, boolean faceUp) {
        Card card = drawCard();
        hand.addCard(card, faceUp);
        game.appendEvent(new CardDealt(hand.id(), hand.ownerId(), card, faceUp));
    }

    /**
     * 第四轮结束：按庄家的最终状态选择结算路径，结算所有未结算牌组并进入 SETTLED。
     *
     * <p>两条路径严格区分（§9.4）：庄家停牌/五小龙 → 正式比点；
     * 庄家爆牌 → 未比点手牌统一按玩家获胜结算（不用内部爆牌状态判平局）。
     * 已结算（Jack / 提前比点）的手牌由 {@code isSettled} 跳过，天然幂等、不会重复支付。</p>
     */
    private void finishRound() {
        List<HandSettlement> settlements = game.dealer().isBusted()
                ? settlementCalculator.settleDealerBust(game)
                : settlementCalculator.settle(game);
        for (HandSettlement settlement : settlements) {
            Hand hand = findHandById(settlement.handId());
            applySettlement(hand, settlement);
        }
        GamePhase old = game.phase();
        game.setPhase(GamePhase.SETTLED);
        game.appendEvent(new PhaseChanged(old.name(), GamePhase.SETTLED.name()));
    }

    /**
     * 应用一笔结算：锁定到手牌、广播 HandSettled、按对称金额双向入账。
     * 幂等来源：hand.settled 标记（同一手牌只可能到达这里一次）。
     */
    private void applySettlement(Hand hand, HandSettlement settlement) {
        hand.markSettled(settlement);
        game.appendEvent(new HandSettled(hand.id(), settlement.outcome(),
                settlement.playerMultiplier(), settlement.dealerMultiplier(), settlement.amount(),
                settlement.playerDelta(), settlement.dealerDelta(),
                settlement.earlyComparison(), settlement.note()));
        if (settlement.playerDelta() != 0) {
            Player owner = findPlayer(hand.ownerId());
            long before = owner.balance();
            game.adjustBalance(owner, settlement.playerDelta());
            game.appendEvent(new BalanceChanged(owner.id(), before, owner.balance(),
                    settlement.playerDelta(), settlement.outcome().name()));
        }
        if (settlement.dealerDelta() != 0) {
            game.adjustDealerDelta(settlement.dealerDelta());
        }
    }

    /** 所有手牌都结束操作后自动进入庄家回合。 */
    private void advanceIfRoundComplete() {
        boolean allDecided = game.allHands().stream().allMatch(Hand::isDecided);
        if (allDecided) {
            enterDealerTurn();
        }
    }

    /** 所有手牌都结束操作后自动进入庄家回合；此时无任何操作空间，庄家暗牌立即自动亮出。 */
    private void enterDealerTurn() {
        if (game.phase() == GamePhase.OPERATION) {
            GamePhase old = game.phase();
            game.setPhase(GamePhase.DEALER_TURN);
            game.appendEvent(new PhaseChanged(old.name(), GamePhase.DEALER_TURN.name()));
            revealDealerHoleCards();
        }
    }

    /** 揭开庄家全部暗牌（公开事件；庄家 Jack 在此对外表现）。 */
    private void revealDealerHoleCards() {
        Dealer dealer = game.dealer();
        if (dealer.isHoleRevealed()) {
            return;
        }
        dealer.markHoleRevealed();
        Hand dealerHand = dealer.hand();
        for (int i = 0; i < dealerHand.cardCount(); i++) {
            game.appendEvent(new CardRevealed(DEALER_HAND_ID, i, dealerHand.cards().get(i).card()));
        }
        int total = dealerHand.totalPoints(rules);
        game.appendEvent(new DealerHoleRevealed(total));
        if (dealer.isInitialTwentyOne()) {
            game.appendEvent(new DealerBlackjack(total));
        }
    }

    private Card drawCard() {
        if (game.deck().isEmpty()) {
            game.deck().reset();
            game.appendEvent(new DeckReshuffled());
        }
        return game.deck().draw();
    }

    /** 该组上一档张数对应的倍率（MultiplierChanged 事件的 oldValue）。 */
    private int previousMultiplier(int cardCount) {
        return rules.multiplierFor(cardCount - 1, false);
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

    private Hand requirePlayingHand(Player player, String handId) {
        requirePhase(GamePhase.OPERATION);
        Hand hand = player.findHand(handId)
                .orElseThrow(() -> new GameRuleException(GameRuleException.HAND_NOT_FOUND, "手牌不存在: " + handId));
        if (hand.status() != HandStatus.PLAYING) {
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

    /** 庄家主动操作（提前比点）允许的阶段：第三轮玩家操作阶段（对已停牌手牌）与第四轮庄家回合。 */
    private void requireDealerActionPhase() {
        if (game == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "尚未开始对局");
        }
        GamePhase phase = game.phase();
        if (phase != GamePhase.OPERATION && phase != GamePhase.DEALER_TURN) {
            throw new GameRuleException(GameRuleException.PHASE_NOT_ALLOWED,
                    "当前阶段为 " + phase + "，不能进行提前比点");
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
