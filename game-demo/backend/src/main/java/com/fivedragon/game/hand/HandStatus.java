package com.fivedragon.game.hand;

/**
 * 单组手牌的状态（GAME_DESIGN.md §9.3 手牌操作状态表）。
 */
public enum HandStatus {
    /** 正在操作，可以 HIT / STAND。 */
    PLAYING,
    /** 玩家主动（或超时自动）结束操作，进入待比点状态。 */
    STAND,
    /** 五小龙：五张牌且总点数不超过 21，已自动结束操作。 */
    FIVE_DRAGON,
    /** 爆牌：所有合法点数组合均超过 21。不可继续抽牌，但未结算、未公开。 */
    BUST,
    /** 玩家 Jack：初始两张牌 21 点，固定收益 400，已结算并退出后续流程。 */
    JACK
}
