package com.fivedragon.game.card;

/**
 * 扑克牌面。
 *
 * <p>点数规则（2026-11-27 已确认）：
 * A = 1/11（自适应，取不超过爆牌线的最大值）；2~9 为面值；
 * 10/J/Q/K 为 10；大小王 = 0/10（与 A 同样的自适应逻辑）。</p>
 *
 * <p>自适应升值的统一模型：A 基础 1、王基础 0，二者都是“弹性牌”，
 * 每张弹性牌可 +10（A: 1→11，王: 0→10），只要总数不超过爆牌线。
 * 具体见 {@link com.fivedragon.game.rule.HandValueCalculator}。</p>
 */
public enum Rank {
    ACE("A", 1),
    TWO("2", 2),
    THREE("3", 3),
    FOUR("4", 4),
    FIVE("5", 5),
    SIX("6", 6),
    SEVEN("7", 7),
    EIGHT("8", 8),
    NINE("9", 9),
    TEN("10", 10),
    JACK("J", 10),
    QUEEN("Q", 10),
    KING("K", 10),
    /** 小王：基础 0 点，可按 10 计。 */
    JOKER_SMALL("小王", 0),
    /** 大王：基础 0 点，可按 10 计。 */
    JOKER_BIG("大王", 0);

    private final String label;
    private final int basePoint;

    Rank(String label, int basePoint) {
        this.label = label;
        this.basePoint = basePoint;
    }

    public String label() {
        return label;
    }

    /** 弹性升值前的基础点数（A=1，王=0）。 */
    public int basePoint() {
        return basePoint;
    }

    public boolean isAce() {
        return this == ACE;
    }

    /** 是否弹性牌（A 或王，可 +10 升值）。 */
    public boolean isFlexible() {
        return this == ACE || this == JOKER_SMALL || this == JOKER_BIG;
    }
}
