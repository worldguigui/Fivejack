package com.fivedragon.game.event;

/**
 * 庄家黑杰克：揭暗牌时发现初始两张牌 21 点。
 *
 * <p>纯表现事件——庄家 21 点<b>不</b>做特殊结算，仍按普通点数继续比点；
 * 该事件仅用于前端播放黑杰克特效与音效。</p>
 */
public record DealerBlackjack(int total) implements GameEvent {
}
