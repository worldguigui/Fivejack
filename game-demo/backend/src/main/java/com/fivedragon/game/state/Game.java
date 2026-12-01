package com.fivedragon.game.state;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Deck;
import com.fivedragon.game.dealer.Dealer;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.player.Player;

/**
 * 一局游戏的完整内部状态。只有引擎可以修改，视图层只读。
 */
public final class Game {

    private final String gameId;
    private final Rules rules;
    private final long baseBet;
    private final Deck deck;
    private final Dealer dealer;
    private final List<Player> players = new ArrayList<>();
    private final List<GameEvent> events = new ArrayList<>();

    private GamePhase phase = GamePhase.OPERATION;
    /** 第三轮操作截止时刻（epoch millis），null 表示不限时。练习模式（单玩家）使用。 */
    private Long operationDeadlineMs;
    /** 第三轮窗口总时长（毫秒），前端倒计时比例渲染用。 */
    private long operationDurationMs = 0;
    /** 每名玩家各自的第三轮操作截止时刻（联机模式按人计时）。 */
    private final Map<String, Long> playerDeadlines = new LinkedHashMap<>();
    /** 每名玩家各自的第三轮窗口总时长（毫秒）。 */
    private final Map<String, Long> playerDurations = new LinkedHashMap<>();
    /** 人类庄家的座位标识（联机模式）；null 表示系统庄。庄家不是玩家，无手牌与余额。 */
    private String humanDealerId;
    /** 本次对局是否已经产生过超时自动停牌。 */
    private boolean operationTimedOut = false;
    /** 本局庄家余额净变化（人类庄据此入账；系统庄筹码无限，不入账）。 */
    private long dealerDelta = 0;

    public Game(String gameId, Rules rules, long baseBet, Deck deck, Dealer dealer) {
        this.gameId = gameId;
        this.rules = rules;
        this.baseBet = baseBet;
        this.deck = deck;
        this.dealer = dealer;
    }

    public String gameId() {
        return gameId;
    }

    public Rules rules() {
        return rules;
    }

    public long baseBet() {
        return baseBet;
    }

    public Deck deck() {
        return deck;
    }

    public Dealer dealer() {
        return dealer;
    }

    public List<Player> players() {
        return players;
    }

    public void addPlayer(Player player) {
        players.add(player);
    }

    public GamePhase phase() {
        return phase;
    }

    public void setPhase(GamePhase phase) {
        this.phase = phase;
    }

    public Long operationDeadlineMs() {
        return operationDeadlineMs;
    }

    public void setOperationDeadlineMs(Long deadlineMs) {
        this.operationDeadlineMs = deadlineMs;
    }

    public long operationDurationMs() {
        return operationDurationMs;
    }

    public void setOperationDurationMs(long operationDurationMs) {
        this.operationDurationMs = operationDurationMs;
    }

    /** 设置某玩家的操作截止时刻与窗口总时长（联机模式按人计时）。 */
    public void setPlayerDeadline(String playerId, long deadlineMs, long durationMs) {
        playerDeadlines.put(playerId, deadlineMs);
        playerDurations.put(playerId, durationMs);
    }

    /** 某玩家的窗口总时长；未单独设置时回退到全局时长（练习模式）。 */
    public long playerDurationMs(String playerId) {
        Long duration = playerDurations.get(playerId);
        return duration != null ? duration : operationDurationMs;
    }

    /** 某玩家的操作截止时刻；未单独设置时回退到全局截止时刻（练习模式）。 */
    public Long playerDeadline(String playerId) {
        Long deadline = playerDeadlines.get(playerId);
        return deadline != null ? deadline : operationDeadlineMs;
    }

    public boolean isOperationTimedOut() {
        return operationTimedOut;
    }

    public void markOperationTimedOut() {
        this.operationTimedOut = true;
    }

    /** 全部玩家的全部手牌。 */
    public List<com.fivedragon.game.hand.Hand> allHands() {
        List<com.fivedragon.game.hand.Hand> all = new ArrayList<>();
        for (Player player : players) {
            all.addAll(player.hands());
        }
        return all;
    }

    /** 追加事件并返回其下标（事件顺序即前端回放顺序）。 */
    public int appendEvent(GameEvent event) {
        events.add(event);
        return events.size() - 1;
    }

    public List<GameEvent> events() {
        return events;
    }

    /** 从 fromIndex（含）之后的事件。 */
    public List<GameEvent> eventsSince(int fromIndex) {
        if (fromIndex >= events.size()) {
            return List.of();
        }
        return new ArrayList<>(events.subList(fromIndex, events.size()));
    }

    /** 记账辅助：玩家余额变动（负数为扣款）。 */
    public void adjustBalance(Player player, long delta) {
        player.addBalance(delta);
    }

    /** 记账辅助：庄家余额净变化累计（结算时由引擎调用）。 */
    public void adjustDealerDelta(long delta) {
        this.dealerDelta += delta;
    }

    /** 本局庄家余额净变化（人类庄入账依据）。 */
    public long dealerDelta() {
        return dealerDelta;
    }

    /** 人类庄家的座位标识；null 表示系统庄。 */
    public String humanDealerId() {
        return humanDealerId;
    }

    public void setHumanDealerId(String humanDealerId) {
        this.humanDealerId = humanDealerId;
    }
}
