package com.fivedragon.game.event;

/**
 * 游戏事件：引擎对外沟通的唯一方式。
 *
 * <p>引擎不控制前端动画，只按顺序产出事件；前端按顺序消费事件，
 * 更新状态、播放动画与音效。事件列表会随快照一起返回，
 * 未来切换 WebSocket 时可直接复用同一事件模型。</p>
 *
 * <p>注意：对观察者不可见的暗牌信息（card 为 null）在视图层过滤，
 * 引擎内部事件流始终保存完整牌面。</p>
 */
public sealed interface GameEvent permits
        GameStarted,
        PhaseChanged,
        CardDealt,
        CardRevealed,
        MultiplierChanged,
        HandStood,
        HandBusted,
        JackFormed,
        FiveDragonFormed,
        OperationTimedOut,
        DealerHoleRevealed,
        DealerDrew,
        DealerStood,
        DealerBusted,
        DealerFiveDragon,
        DealerBlackjack,
        HandSettled,
        BalanceChanged,
        DeckReshuffled {
}
