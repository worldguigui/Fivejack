package com.fivedragon.game.state;

/**
 * 游戏阶段。
 *
 * <ul>
 *   <li>{@code OPERATION}：第三轮玩家操作（发牌 1/2 两轮在开局时一次性完成，
 *       由事件顺序保证前端动画按“明牌轮 → 暗牌轮”回放）。</li>
 *   <li>{@code DEALER_TURN}：第四轮庄家决策（先揭暗牌，再逐次抽牌）。</li>
 *   <li>{@code SETTLED}：终局结算完成。</li>
 * </ul>
 */
public enum GamePhase {
    OPERATION,
    DEALER_TURN,
    SETTLED
}
