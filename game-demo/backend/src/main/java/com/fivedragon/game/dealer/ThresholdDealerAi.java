package com.fivedragon.game.dealer;

/**
 * 阈值型确定性庄家策略（§10.2）：
 *
 * <ul>
 *   <li>点数达到或超过 17：停止抽牌；</li>
 *   <li>点数 ≥ 21：不再抽牌（21 点按普通牌处理，≥22 已爆牌不会进入决策）；</li>
 *   <li>已达五张牌：由引擎直接判定五小龙或爆牌，不再进入决策；</li>
 *   <li>其余情况抽牌。</li>
 * </ul>
 *
 * <p>提前比点（随机约一半符合条件的手牌，向下取整）由引擎/桌层按 §16.5 执行，
 * 不在本策略内。</p>
 */
public final class ThresholdDealerAi implements DealerAi {

    private final int standThreshold;

    public ThresholdDealerAi() {
        this(17);
    }

    public ThresholdDealerAi(int standThreshold) {
        this.standThreshold = standThreshold;
    }

    @Override
    public boolean shouldHit(DealerContext context) {
        if (context.points() >= 21) {
            return false;
        }
        if (context.cardCount() >= 5) {
            return false;
        }
        return context.points() < standThreshold;
    }
}
