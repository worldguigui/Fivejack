package com.fivedragon.game.event;

import com.fivedragon.game.settlement.HandOutcome;

/**
 * 一组手牌结算完成（结算即锁定：胜负、双方倍率、金额均不再被庄家后续操作修改）。
 *
 * <p>胜负结果一律由后端产生，前端不得自行推断。结算后的手牌全场公开。</p>
 *
 * @param amount          结算基数金额（平局 0、Jack 400）
 * @param playerDelta     玩家余额变化（负数为支付）
 * @param dealerDelta     庄家余额变化（系统庄不入账）
 */
public record HandSettled(
        String handId,
        HandOutcome outcome,
        int playerMultiplier,
        int dealerMultiplier,
        long amount,
        long playerDelta,
        long dealerDelta,
        boolean earlyComparison,
        String note
) implements GameEvent {
}
