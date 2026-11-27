package com.fivedragon.game.player;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import com.fivedragon.game.hand.Hand;

/**
 * 玩家：余额 + 多组独立手牌。
 */
public final class Player {

    private final String id;
    private final String name;
    private final boolean human;
    private final List<Hand> hands = new ArrayList<>();
    private long balance;

    public Player(String id, String name, long balance, boolean human) {
        this.id = id;
        this.name = name;
        this.balance = balance;
        this.human = human;
    }

    public String id() {
        return id;
    }

    public String name() {
        return name;
    }

    public boolean isHuman() {
        return human;
    }

    public long balance() {
        return balance;
    }

    public void setBalance(long balance) {
        this.balance = balance;
    }

    public void addBalance(long delta) {
        this.balance += delta;
    }

    public List<Hand> hands() {
        return List.copyOf(hands);
    }

    public void addHand(Hand hand) {
        hands.add(hand);
    }

    public Optional<Hand> findHand(String handId) {
        return hands.stream().filter(h -> h.id().equals(handId)).findFirst();
    }
}
