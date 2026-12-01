package com.fivedragon.api.dto;

/**
 * 开局请求。
 *
 * @param token            登录凭据（可选：匿名演示兼容；有效 token 时会话归属该账号，退出可结算）
 * @param handCount        手牌组数（2～14，默认 4）
 * @param baseBet          底注（仅结算计算基数，默认 100）
 * @param operationSeconds 第三轮时长（默认 60+4×组数）
 */
public record StartRequest(String token, Integer handCount, Long baseBet, Integer operationSeconds) {
}
