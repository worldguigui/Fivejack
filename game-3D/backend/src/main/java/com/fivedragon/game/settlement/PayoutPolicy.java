package com.fivedragon.game.settlement;

import com.fivedragon.game.state.Rules;

/**
 * 收益口径策略（结算金额的唯一实现点）。
 *
 * <p>最新规则：底注固定 100，仅作结算基数，不预扣、不锁定；
 * 普通结算金额 = 底注 × 玩家倍率 × 庄家倍率（§8.2）；
 * 玩家 Jack 固定 +400，不乘庄家倍率（§8.4）；
 * 平局不发生筹码转移（§8.3）。</p>
 */
public class PayoutPolicy {

    /** 普通比点结算金额（胜者收取、败者支付）。 */
    public long amount(Rules rules, int playerMultiplier, int dealerMultiplier) {
        return rules.settlementAmount(playerMultiplier, dealerMultiplier);
    }

    /** 玩家 Jack 固定收益。 */
    public long jackAmount(Rules rules) {
        return rules.jackFixedBonus();
    }
}
