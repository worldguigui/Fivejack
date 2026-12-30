package com.fivedragon.game.event;

/** 第三轮操作超时：该玩家仍在操作中的牌组自动进入待比点状态。 */
public record OperationTimedOut(long occurredAtMs, String playerId) implements GameEvent {
}
