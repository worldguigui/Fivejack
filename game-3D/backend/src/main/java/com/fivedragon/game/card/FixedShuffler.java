package com.fivedragon.game.card;

import java.util.List;

/**
 * 恒等洗牌器：保持传入牌序不变，专供确定性测试使用。
 */
public final class FixedShuffler implements Shuffler {

    @Override
    public List<Card> shuffle(List<Card> cards) {
        return List.copyOf(cards);
    }
}
