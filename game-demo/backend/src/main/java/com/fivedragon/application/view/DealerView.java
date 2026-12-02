package com.fivedragon.application.view;

import java.util.List;

/**
 * 前端可见的庄家状态。暗牌未揭开时 fullPoints 为 null、仅明牌点数可见。
 */
public record DealerView(
        String handId,
        List<CardView> cards,
        /** 明牌点数（始终可见）。 */
        int faceUpPoints,
        /** 全部点数（揭暗牌前为 null）。 */
        Integer fullPoints,
        /** 庄家手牌倍率（公开：庄家张数与倍率是公开信息）。 */
        int multiplier,
        /** 本局庄家余额净变化（玩家赢庄家付、庄家赢玩家付的对称累计）。 */
        long roundDelta,
        int cardCount,
        boolean holeRevealed,
        String status,
        /** 庄家账号余额（公开；与 room.view 座位余额同一公开口径，无隔离必要）。
         *  与 balance.sync 同源同值，作为庄家余额的快照冗余通道；系统庄桌为 null。 */
        Long accountBalance
) {
}
