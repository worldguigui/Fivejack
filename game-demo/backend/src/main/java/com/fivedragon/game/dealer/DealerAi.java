package com.fivedragon.game.dealer;

/**
 * 庄家 AI 抽象。Demo 只要求确定性简单策略，禁止引入复杂 AI 框架。
 */
public interface DealerAi {

    /** 当前牌面下是否继续抽牌。 */
    boolean shouldHit(DealerContext context);

    /** 玩家 STAND 后是否立即比点。 */
    EarlyComparePolicy earlyComparePolicy();
}
