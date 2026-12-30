package com.fivedragon.game.event;

import com.fivedragon.game.card.Card;

/**
 * 发出一张牌。
 *
 * <p>card 为 null 表示观察者无权看到该牌面（暗牌），前端用牌背渲染。
 * ownerId 是 {@code dealer} 或玩家 id。</p>
 */
public record CardDealt(
        String handId,
        String ownerId,
        Card card,
        boolean faceUp
) implements GameEvent {
}
