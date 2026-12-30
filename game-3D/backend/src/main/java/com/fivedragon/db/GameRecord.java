package com.fivedragon.db;

/** game_records 表行映射（一局 × 一个座位 = 一条战绩）。 */
public record GameRecord(
        long id,
        String uid,
        String gameId,
        String roomId,
        String role,
        int handCount,
        long netProfit,
        long balanceAfter,
        long settledMs
) {
}
