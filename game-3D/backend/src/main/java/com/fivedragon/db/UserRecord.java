package com.fivedragon.db;

/** users 表行映射。 */
public record UserRecord(
        String uid,
        String nickname,
        long balance,
        String token,
        long createdMs,
        long lastSeenMs
) {
}
