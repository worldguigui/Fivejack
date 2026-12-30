package com.fivedragon.game.card;

/**
 * 一张扑克牌（花色 + 牌面），不可变。
 * 点数计算统一走 {@link com.fivedragon.game.rule.HandValueCalculator}（A/王自适应）。
 */
public record Card(Suit suit, Rank rank) {

    @Override
    public String toString() {
        return suit.symbol() + rank.label();
    }
}
