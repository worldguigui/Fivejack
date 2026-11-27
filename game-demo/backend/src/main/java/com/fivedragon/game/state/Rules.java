package com.fivedragon.game.state;

/**
 * 游戏规则参数（集中管理，避免魔法数字散落各处）。
 *
 * <p>2026-11-27 已确认：A=1/11 自适应、大小王=0/10 自适应（牌堆默认 54 张）、
 * 初始 21 无特殊结算、五张牌五小龙额外倍率 ×3、第三轮基础时长 90 秒、
 * 手牌组数 2~14、平点时牌少者胜。</p>
 */
public record Rules(
        int minHands,
        int maxHands,
        int bustLimit,
        int fiveDragonCardCount,
        int fiveDragonBonusMultiplier,
        int jackMultiplier,
        int operationBaseSeconds,
        boolean withJokers
) {

    /** 默认规则：54 张牌（含大小王），JACK 四倍收益。 */
    public static Rules defaults() {
        return new Rules(2, 14, 21, 5, 3, 4, 90, true);
    }

    /** 不含大小王的 52 张变体（仅测试或规则回退时使用）。 */
    public static Rules withoutJokers() {
        return new Rules(2, 14, 21, 5, 3, 4, 90, false);
    }

    /** 是否爆牌。 */
    public boolean isBust(int points) {
        return points > bustLimit;
    }

    /** 是否构成五小龙资格（张数达标且未爆）。 */
    public boolean isFiveDragonEligible(int cardCount, int points) {
        return cardCount >= fiveDragonCardCount && !isBust(points);
    }
}
