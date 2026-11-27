package com.fivedragon.application.view;

import java.util.List;

/**
 * 前端可见的庄家状态。暗牌未揭开时 fullPoints 为 null。
 */
public record DealerView(
        String handId,
        List<CardView> cards,
        /** 明牌点数（始终可见）。 */
        int faceUpPoints,
        /** 全部点数（揭暗牌前为 null）。 */
        Integer fullPoints,
        int cardCount,
        boolean holeRevealed,
        String status
) {
}
