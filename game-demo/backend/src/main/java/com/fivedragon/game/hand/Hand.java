package com.fivedragon.game.hand;

import java.util.ArrayList;
import java.util.List;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.rule.HandValueCalculator;
import com.fivedragon.game.settlement.HandSettlement;
import com.fivedragon.game.state.Rules;

/**
 * 一组独立手牌（玩家的一组，或庄家唯一一组）。
 *
 * <p>引擎内部始终保存完整牌面；对外可见性（明牌 / 暗牌）由视图层过滤。</p>
 */
public final class Hand {

    private final String id;
    private final String ownerId;
    private final long bet;
    private final List<DealtCard> cards = new ArrayList<>();

    private int multiplier = 1;
    private HandStatus status = HandStatus.ACTIVE;
    private boolean settled = false;
    private HandSettlement settlement;

    public Hand(String id, String ownerId, long bet) {
        this.id = id;
        this.ownerId = ownerId;
        this.bet = bet;
    }

    public void addCard(Card card, boolean faceUp) {
        cards.add(new DealtCard(card, faceUp));
    }

    /** 替换第 index 张牌的明暗标记（用于揭暗牌，不改变牌面）。 */
    public void revealCard(int index) {
        DealtCard dealt = cards.get(index);
        if (dealt.faceUp()) {
            throw new IllegalStateException("第 " + index + " 张牌已是明牌");
        }
        cards.set(index, new DealtCard(dealt.card(), true));
    }

    public String id() {
        return id;
    }

    public String ownerId() {
        return ownerId;
    }

    public long bet() {
        return bet;
    }

    public List<DealtCard> cards() {
        return List.copyOf(cards);
    }

    public int cardCount() {
        return cards.size();
    }

    /** 全部牌面点数之和（内部权威口径）。 */
    public int totalPoints(Rules rules) {
        return HandValueCalculator.points(cards, rules);
    }

    /** 仅明牌点数之和（未拥有暗牌视角的观察者所见）。 */
    public int faceUpPoints(Rules rules) {
        return HandValueCalculator.points(cards.stream().filter(DealtCard::faceUp).toList(), rules);
    }

    public int multiplier() {
        return multiplier;
    }

    public void multiplyMultiplier(int factor) {
        this.multiplier = this.multiplier * factor;
    }

    public void setMultiplier(int multiplier) {
        this.multiplier = multiplier;
    }

    public HandStatus status() {
        return status;
    }

    public void setStatus(HandStatus status) {
        this.status = status;
    }

    /** 该组是否已经结束操作（不可再 HIT/STAND）。 */
    public boolean isDecided() {
        return status != HandStatus.ACTIVE;
    }

    public boolean isSettled() {
        return settled;
    }

    public void markSettled(HandSettlement settlement) {
        this.settled = true;
        this.settlement = settlement;
    }

    public HandSettlement settlement() {
        return settlement;
    }
}
