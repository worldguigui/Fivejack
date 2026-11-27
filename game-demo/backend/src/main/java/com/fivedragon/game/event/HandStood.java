package com.fivedragon.game.event;

/** 一组手牌结束操作，进入待比点状态。 */
public record HandStood(
        String handId,
        boolean byTimeout
) implements GameEvent {
}
