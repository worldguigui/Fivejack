package com.fivedragon.application.view;

import java.util.List;

import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.state.GamePhase;

/**
 * 前端可见的游戏快照。
 *
 * <p>hiddenCardCount：隐藏暗牌数量提示（庄家暗牌等），仅供前端排版。</p>
 *
 * @param newEvents 自 eventCursor 之后新产生的事件（已按观察者权限过滤牌面）
 */
public record GameView(
        String gameId,
        GamePhase phase,
        long baseBet,
        RulesView rules,
        String viewerPlayerId,
        DealerView dealer,
        PlayerView player,
        CountdownView countdown,
        long eventCursor,
        List<GameEvent> newEvents
) {
}
