package com.fivedragon.game.settlement;

/**
 * 收益口径策略（2026-11-27 已确认：倍率产生的“收益”为净利润）。
 *
 * <ul>
 *   <li>普通比点获胜：净利润 = 底注 × 当前倍率（未抽牌倍率为 1，即 1:1）；</li>
 *   <li>五小龙获胜：净利润 = 底注 × 当前倍率 × 3（“额外倍率 ×3”）；</li>
 *   <li>平局：退还底注，净利润 0；</li>
 *   <li>落败 / 爆牌：损失底注。</li>
 * </ul>
 *
 * <p>本类是收益口径的唯一实现点；若口径变化，只需调整本类，不改动任何业务代码。
 * payout 恒为总返还金额（payout = bet + 净利润）。</p>
 */
public class PayoutPolicy {

    /** 普通获胜总返还：底注 + 底注×倍率。 */
    public long winPayout(long bet, int multiplier) {
        return bet + bet * multiplier;
    }

    /** JACK（黑杰克）总返还：底注 + 底注×四倍倍率。 */
    public long jackPayout(long bet, int jackMultiplier) {
        return bet + bet * jackMultiplier;
    }

    /** 五小龙总返还：底注 + 底注×倍率×额外倍率。 */
    public long fiveDragonPayout(long bet, int multiplier, int bonusMultiplier) {
        return bet + bet * multiplier * bonusMultiplier;
    }

    /** 平局退款。 */
    public long pushPayout(long bet) {
        return bet;
    }

    /** 落败：分文不返。 */
    public long losePayout(long bet) {
        return 0;
    }

    /**
     * 爆牌总返还：底注 − 底注×倍率（2026-11-27 确认：爆牌损失计入倍率）。
     * 倍率 ≥ 2 时为负值，表示玩家需在已扣底注之外额外赔付差额；
     * netProfit 恒为 −底注×倍率。
     */
    public long bustPayout(long bet, int multiplier) {
        return bet - bet * multiplier;
    }
}
