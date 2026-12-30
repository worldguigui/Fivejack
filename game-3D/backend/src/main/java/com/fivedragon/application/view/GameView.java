package com.fivedragon.application.view;

import java.util.List;

import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.state.GamePhase;

/**
 * 前端可见的游戏快照。
 *
 * @param viewerPlayerId 观察者标识；观察者是庄家座位时为庄家 uid（此时 player 为 null）
 * @param player         观察者本人的玩家视图；观察者不是玩家（如人类庄家）时为 null
 * @param tablePlayers   桌上全部玩家的视图（他人手牌按权限过滤为明牌）
 * @param humanDealerId  人类庄家的座位标识；null 表示系统庄
 * @param deckRemaining  牌堆剩余数量（公开信息）
 * @param compareCandidates 庄家可提前比点的手牌 id（仅庄家回合有意义；不含任何隐藏信息）
 * @param newEvents      自 eventCursor 之后新产生的事件（已按观察者权限过滤牌面）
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
        int deckRemaining,
        List<PlayerView> tablePlayers,
        String humanDealerId,
        List<String> compareCandidates,
        List<GameEvent> newEvents
) {
}
