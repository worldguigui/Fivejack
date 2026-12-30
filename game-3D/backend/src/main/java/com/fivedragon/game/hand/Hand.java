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
 * <p>引擎内部始终保存完整牌面；对外可见性（明牌 / 暗牌）由视图层过滤。
 * 本组无押注概念：底注只是结算计算基数，不预扣、不锁定筹码。</p>
 */
public final class Hand {

    private final String id;
    private final String ownerId;
    private final List<DealtCard> cards = new ArrayList<>();

    private int multiplier = 1;
    private HandStatus status = HandStatus.PLAYING;
    /** 内部真实牌型：所有合法点数组合均超过 21（§5.1）。只在比点/结算口径使用，不进入操作状态、不对外公开。 */
    private boolean busted = false;
    private boolean settled = false;
    private HandSettlement settlement;

    public Hand(String id, String ownerId) {
        this.id = id;
        this.ownerId = ownerId;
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

    public List<DealtCard> cards() {
        return List.copyOf(cards);
    }

    public int cardCount() {
        return cards.size();
    }

    /** 全部牌面点数之和（内部权威口径；爆牌时为最小合法总点数）。 */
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

    /**
     * 按当前张数与是否爆牌刷新倍率（§3.1 倍率表）。
     *
     * @return 倍率是否发生变化
     */
    public boolean refreshMultiplier(Rules rules) {
        int next = rules.multiplierFor(cardCount(), rules.isBust(totalPoints(rules)));
        if (next == multiplier) {
            return false;
        }
        multiplier = next;
        return true;
    }

    public HandStatus status() {
        return status;
    }

    public void setStatus(HandStatus status) {
        this.status = status;
    }

    /**
     * 内部真实牌型：标记该组已爆牌（§5.1）。
     * 爆牌不改变 {@link HandStatus}（操作状态保持 PLAYING，玩家仍可 STAND），
     * 也不对庄家公开——庄家在比点揭暗牌前不得获知本标记。
     */
    public void markBusted() {
        this.busted = true;
    }

    /** 该组是否已爆牌（内部真实牌型状态；仅拥有者本人与结算口径可见）。 */
    public boolean isBusted() {
        return busted;
    }

    /** 该组是否已经结束操作（不可再 HIT/STAND）。 */
    public boolean isDecided() {
        return status != HandStatus.PLAYING;
    }

    /** 是否符合庄家提前比点条件：已结束操作且尚未结算（§9.4）。 */
    public boolean isCompareEligible() {
        return isDecided() && !settled;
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
