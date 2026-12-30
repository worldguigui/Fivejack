package com.fivedragon.online;

import java.util.List;

/** 推送给前端的房间快照。 */
public record RoomView(
        String roomId,
        String status,
        String hostUid,
        boolean allowHumanDealer,
        long baseBet,
        int operationSeconds,
        int round,
        /** 人类庄家的 uid；null 表示系统庄 / 庄家位空缺。 */
        String humanDealerUid,
        List<SeatView> seats
) {
}
