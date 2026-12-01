package com.fivedragon.application.view;

import java.util.List;

/**
 * 前端可见的玩家状态。余额仅观察者本人可见（他人为 null）：
 * Jack 等即时结算会改余额，公开余额会间接泄露暗牌信息。
 */
public record PlayerView(
        String id,
        String name,
        Long balance,
        List<HandView> hands
) {
}
