package com.fivedragon.online;

/** 房间座位快照。 */
public record SeatView(
        String uid,
        String nickname,
        String role,
        int handCount,
        boolean online,
        long balance,
        /** 第三轮剩余毫秒（仅对局中的玩家座位有值）。 */
        Long deadlineRemainingMs
) {
}
