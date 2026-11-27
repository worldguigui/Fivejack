package com.fivedragon.game.action;

/**
 * 开局配置。
 *
 * @param handCount         玩家手牌组数（2～14）
 * @param baseBet           每组手牌底注（Demo 默认 100）
 * @param operationSeconds  第三轮操作时长（默认 90 秒）
 * @param playerName        玩家昵称（Demo 单人）
 * @param startingBalance   本局起始筹码（“再来一局”时延续上一局余额；刷新后重新开始时回到初始值）
 */
public record StartConfig(int handCount, long baseBet, int operationSeconds, String playerName,
                          long startingBalance) {
}
