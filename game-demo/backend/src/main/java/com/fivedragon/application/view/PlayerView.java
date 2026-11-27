package com.fivedragon.application.view;

import java.util.List;

/**
 * 前端可见的玩家状态。
 */
public record PlayerView(
        String id,
        String name,
        long balance,
        List<HandView> hands
) {
}
