package com.fivedragon.api.dto;

/**
 * 开局请求。
 *
 * @param handCount        手牌组数（2～14，默认 4）
 * @param baseBet          底注（默认 100）
 * @param operationSeconds 第三轮时长（默认 90 秒）
 */
public record StartRequest(Integer handCount, Long baseBet, Integer operationSeconds) {
}
