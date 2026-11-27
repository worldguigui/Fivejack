package com.fivedragon.game.dealer;

/**
 * 阈值型确定性庄家策略：
 *
 * <ul>
 *   <li>点数 ≥ 21：不再抽牌（21 点按普通牌处理，≥22 已爆牌不会进入决策）；</li>
 *   <li>点数 ≥ 阈值（默认 17）：停牌；</li>
 *   <li>已达五张牌：由引擎直接判定五小龙或爆牌，不再进入决策；</li>
 *   <li>其余情况抽牌。</li>
 * </ul>
 */
public final class ThresholdDealerAi implements DealerAi {

    private final int standThreshold;
    private final EarlyComparePolicy earlyComparePolicy;

    public ThresholdDealerAi() {
        this(17, EarlyComparePolicy.NEVER);
    }

    public ThresholdDealerAi(int standThreshold, EarlyComparePolicy earlyComparePolicy) {
        this.standThreshold = standThreshold;
        this.earlyComparePolicy = earlyComparePolicy;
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

    @Override
    public EarlyComparePolicy earlyComparePolicy() {
        return earlyComparePolicy;
    }
}
