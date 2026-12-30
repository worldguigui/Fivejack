package com.fivedragon.game.event;

/**
 * 一组手牌爆牌。爆牌≠判负≠结算：仅停止抽牌并保留倍率（5 张爆 8x），
 * 比点时才揭示并确认结果。该事件只对拥有者可见（爆牌状态不得向庄家泄露）。
 */
public record HandBusted(
        String handId,
        int points
) implements GameEvent {
}
