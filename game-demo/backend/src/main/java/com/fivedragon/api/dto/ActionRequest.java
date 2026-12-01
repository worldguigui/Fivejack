package com.fivedragon.api.dto;

/**
 * 玩家操作请求。
 *
 * @param token  登录凭据（可选：定位单人模式会话）
 * @param handId 手牌 id（hand-1 ~ hand-N）
 * @param type   HIT / STAND
 */
public record ActionRequest(String token, String handId, String type) {
}
