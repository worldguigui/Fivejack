package com.fivedragon.game.dealer;

/**
 * 庄家决策时可见的上下文快照。
 */
public record DealerContext(int points, int cardCount) {
}
