package com.fivedragon.game.event;

/** 玩家余额变化。 */
public record BalanceChanged(
        String playerId,
        long oldBalance,
        long newBalance,
        long delta,
        String reason
) implements GameEvent {
}
