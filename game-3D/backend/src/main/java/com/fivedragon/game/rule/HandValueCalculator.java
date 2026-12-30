package com.fivedragon.game.rule;

import java.util.List;

import com.fivedragon.game.card.Rank;
import com.fivedragon.game.hand.DealtCard;
import com.fivedragon.game.state.Rules;

/**
 * 点数计算（2026-11-27 确认的自适应规则）：
 *
 * <ul>
 *   <li>基础点数：A=1、王=0、2~9 面值、10/J/Q/K=10；</li>
 *   <li>弹性升值：每张 A 或王可 +10（A:1→11，王:0→10），
 *       在不超过爆牌线的前提下尽可能多地升值（标准 soft 牌逻辑）。</li>
 * </ul>
 */
public final class HandValueCalculator {

    private HandValueCalculator() {
    }

    public static int points(List<DealtCard> cards, Rules rules) {
        int total = 0;
        int flexibleCount = 0;
        for (DealtCard dealt : cards) {
            Rank rank = dealt.card().rank();
            if (rank.isFlexible()) {
                total += rank.basePoint(); // A=1，王=0
                flexibleCount++;
            } else {
                total += rank.basePoint();
            }
        }
        // 尽可能升值弹性牌（每张 +10），不超过爆牌线
        while (flexibleCount > 0 && total + 10 <= rules.bustLimit()) {
            total += 10;
            flexibleCount--;
        }
        return total;
    }
}
