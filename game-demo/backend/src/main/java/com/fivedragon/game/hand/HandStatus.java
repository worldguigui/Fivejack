package com.fivedragon.game.hand;

/**
 * 单组手牌的状态。
 */
public enum HandStatus {
    /** 操作中，可以 HIT / STAND。 */
    ACTIVE,
    /** 玩家主动结束操作，进入待比点状态。 */
    STOOD,
    /** 五小龙：五张牌且总点数不超过 21，已结束操作。 */
    FIVE_DRAGON,
    /** JACK（黑杰克）：玩家初始两张牌 21 点，直接按四倍倍率结算，不参与后续比点。 */
    JACK,
    /** 爆牌：总点数超过 21。 */
    BUSTED
}
