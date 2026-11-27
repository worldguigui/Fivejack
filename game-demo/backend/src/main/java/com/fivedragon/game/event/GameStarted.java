package com.fivedragon.game.event;

/** 对局开始。 */
public record GameStarted(
        String gameId,
        int handCount,
        long baseBet,
        int operationSeconds,
        long operationDeadlineMs
) implements GameEvent {
}
