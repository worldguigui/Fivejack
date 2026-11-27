package com.fivedragon.game.state;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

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
    /** 第三轮操作截止时刻（epoch millis），null 表示不限时。 */
    private Long operationDeadlineMs;
    /** 本次对局是否已经产生过超时自动停牌。 */
    private boolean operationTimedOut = false;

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
}
