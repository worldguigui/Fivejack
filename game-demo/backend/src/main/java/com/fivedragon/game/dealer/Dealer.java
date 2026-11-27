package com.fivedragon.game.dealer;

import com.fivedragon.game.hand.Hand;

/**
 * 系统庄家。庄家只有一组手牌，且和玩家使用同一套点数规则。
 * 初始 21 无特殊处理（2026-11-27 确认），按普通点数参与比点。
 */
public final class Dealer {

    public static final String DEALER_OWNER_ID = "dealer";

    private final Hand hand;

    private boolean holeRevealed = false;
    /** 庄家初始两张牌即 21 点（黑杰克）：仅用于表现特效，比点仍按普通点数进行。 */
    private boolean initialTwentyOne = false;
    /** 庄家后续爆牌。 */
    private boolean busted = false;
    /** 庄家后续组成五小龙。 */
    private boolean fiveDragon = false;
    /** 庄家停牌（不再抽牌）。 */
    private boolean stoodFinal = false;

    public Dealer(Hand hand) {
        this.hand = hand;
    }

    public Hand hand() {
        return hand;
    }

    public boolean isHoleRevealed() {
        return holeRevealed;
    }

    public void markHoleRevealed() {
        this.holeRevealed = true;
        this.hand.revealCard(1);
    }

    public boolean isInitialTwentyOne() {
        return initialTwentyOne;
    }

    public void setInitialTwentyOne(boolean initialTwentyOne) {
        this.initialTwentyOne = initialTwentyOne;
    }

    public boolean isBusted() {
        return busted;
    }

    public void setBusted(boolean busted) {
        this.busted = busted;
    }

    public boolean isFiveDragon() {
        return fiveDragon;
    }

    public void setFiveDragon(boolean fiveDragon) {
        this.fiveDragon = fiveDragon;
    }

    public boolean isStoodFinal() {
        return stoodFinal;
    }

    public void markStood() {
        this.stoodFinal = true;
    }

    /** 庄家本轮是否已经结束（爆牌 / 五小龙 / 停牌）。 */
    public boolean isFinished() {
        return busted || fiveDragon || stoodFinal;
    }
}
