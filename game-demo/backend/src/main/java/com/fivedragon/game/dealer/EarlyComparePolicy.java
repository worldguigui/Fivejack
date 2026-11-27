package com.fivedragon.game.dealer;

/**
 * 第三轮庄家提前比点策略。
 *
 * <ul>
 *   <li>{@code NEVER}（默认）：庄家把所有已 STAND 的牌组留到第四轮统一比点，
 *       保证最大的戏剧张力。</li>
 *   <li>{@code IMMEDIATE}：玩家每 STAND 一组，庄家立即对该组进行比点结算。</li>
 * </ul>
 *
 * <p>规则允许庄家“可以立即比点，也可以留到第四轮”，因此做成可注入策略；
 * 已提前比点的牌组不再参与第四轮结算（规则 4.5-7）。</p>
 */
public enum EarlyComparePolicy {
    NEVER,
    IMMEDIATE
}
