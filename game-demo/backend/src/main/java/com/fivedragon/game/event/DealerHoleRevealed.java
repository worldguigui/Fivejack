package com.fivedragon.game.event;

/**
 * 庄家揭开全部暗牌（第四轮开场的戏剧节点；两张暗牌由 CardRevealed 事件携带牌面）。
 */
public record DealerHoleRevealed(
        int total
) implements GameEvent {
}
