package com.fivedragon.game.card;

import java.util.List;

/**
 * 洗牌器抽象。游戏引擎不依赖任何具体随机源，
 * 测试可注入确定性实现（如恒等洗牌）来构造固定牌局。
 */
public interface Shuffler {

    List<Card> shuffle(List<Card> cards);
}
