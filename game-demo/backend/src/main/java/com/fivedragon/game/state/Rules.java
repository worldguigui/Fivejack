package com.fivedragon.game.state;

/**
 * 游戏规则参数（集中管理，避免魔法数字散落各处）。
 *
 * <p>最新规则（GAME_DESIGN.md）：
 * 54 张牌（含大小王，王=0/10）、爆牌线 21、五小龙=五张且不爆、
 * 倍率按张数 1/1/2/4/8(爆)/12(五小龙)、玩家 Jack 固定 +400、
 * 底注固定 100 仅作结算基数、第三轮时长 = 60 秒 + 4 秒×手牌组数。</p>
 */
public record Rules(
        int minHands,
        int maxHands,
        int bustLimit,
        int fiveDragonCardCount,
        long baseBet,
        long jackFixedBonus,
        int round3BaseSeconds,
        int round3SecondsPerHand,
        int dealerDecisionSeconds,
        boolean withJokers
) {

    /** 默认规则：54 张牌（含大小王），底注 100，Jack 固定收益 400。 */
    public static Rules defaults() {
        return new Rules(2, 14, 21, 5, 100, 400, 60, 4, 90, true);
    }

    /** 不含大小王的 52 张变体（仅测试或规则回退时使用）。 */
    public static Rules withoutJokers() {
        return new Rules(2, 14, 21, 5, 100, 400, 60, 4, 90, false);
    }

    /** 是否爆牌。 */
    public boolean isBust(int points) {
        return points > bustLimit;
    }

    /** 是否构成五小龙资格（张数达标且未爆）。 */
    public boolean isFiveDragonEligible(int cardCount, int points) {
        return cardCount >= fiveDragonCardCount && !isBust(points);
    }

    /**
     * 按张数与是否爆牌给出该组手牌的倍率（§3.1 倍率表）：
     * 1~2 张 1x、3 张 2x、4 张 4x、5 张爆牌 8x、5 张五小龙 12x。
     */
    public int multiplierFor(int cardCount, boolean bust) {
        return switch (cardCount) {
            case 0, 1, 2 -> 1;
            case 3 -> 2;
            case 4 -> 4;
            default -> bust ? 8 : 12;
        };
    }

    /** 第三轮玩家操作时长（秒）＝ 60 + 4×手牌组数（§16.4 已确认公式）。 */
    public int operationSecondsFor(int handCount) {
        return round3BaseSeconds + round3SecondsPerHand * handCount;
    }

    /** 普通结算金额 = 底注 × 玩家倍率 × 庄家倍率（§8.2）。 */
    public long settlementAmount(int playerMultiplier, int dealerMultiplier) {
        return baseBet * playerMultiplier * dealerMultiplier;
    }
}
