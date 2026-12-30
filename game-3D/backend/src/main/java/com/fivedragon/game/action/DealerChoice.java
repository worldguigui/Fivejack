package com.fivedragon.game.action;

/**
 * 庄家回合的一次决策。null（或未提供）时由系统庄家 AI 决策。
 *
 * <p>用于人类庄家模式：桌层把庄家的要牌/停牌意图转成本枚举注入引擎；
 * 超时后桌层停止注入，引擎回落到注入的 DealerAi。</p>
 */
public enum DealerChoice {
    HIT,
    STAND
}
