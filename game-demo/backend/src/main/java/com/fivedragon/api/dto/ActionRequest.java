package com.fivedragon.api.dto;

/**
 * 玩家操作请求。
 *
 * @param handId 手牌 id（hand-1 ~ hand-N）
 * @param type   HIT / STAND
 */
public record ActionRequest(String handId, String type) {
}
