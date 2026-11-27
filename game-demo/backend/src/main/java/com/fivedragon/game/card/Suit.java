package com.fivedragon.game.card;

/**
 * 扑克花色（含大小王共用的 JOKER 花色，牌堆默认 54 张）。
 */
public enum Suit {
    SPADES("黑桃", "♠", false),
    HEARTS("红桃", "♥", true),
    DIAMONDS("方块", "♦", true),
    CLUBS("梅花", "♣", false),
    /** 大小王共用花色，具体区分由 Rank 决定。 */
    JOKER("王", "☆", false);

    private final String label;
    private final String symbol;
    private final boolean red;

    Suit(String label, String symbol, boolean red) {
        this.label = label;
        this.symbol = symbol;
        this.red = red;
    }

    public String label() {
        return label;
    }

    public String symbol() {
        return symbol;
    }

    /** 前端直接使用大写枚举名渲染 SVG，这里只提供服务端调试文本。 */
    public boolean isRed() {
        return red;
    }
}
