package com.fivedragon.db;

import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 用户表访问（JdbcClient，无 ORM）。 */
@Repository
public class UserDao {

    private final JdbcClient jdbc;

    public UserDao(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 注册账号的凭据行（username 唯一）。 */
    public record UserCredentials(String uid, String nickname, String token, long balance, String passwordHash) {
    }

    public void insert(UserRecord user) {
        jdbc.sql("""
                        INSERT INTO users (uid, nickname, balance, token, created_ms, last_seen_ms)
                        VALUES (?, ?, ?, ?, ?, ?)""")
                .params(user.uid(), user.nickname(), user.balance(), user.token(),
                        user.createdMs(), user.lastSeenMs())
                .update();
    }

    /** 注册账号插入（带 username + BCrypt 哈希）。 */
    public void insertRegistered(UserRecord user, String username, String passwordHash) {
        jdbc.sql("""
                        INSERT INTO users (uid, nickname, balance, token, username, password_hash,
                                           created_ms, last_seen_ms)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""")
                .params(user.uid(), user.nickname(), user.balance(), user.token(),
                        username, passwordHash, user.createdMs(), user.lastSeenMs())
                .update();
    }

    /** 按登录名查凭据（注册查重与登录校验共用）。 */
    public Optional<UserCredentials> findCredentialsByUsername(String username) {
        if (username == null || username.isBlank()) {
            return Optional.empty();
        }
        return jdbc.sql("""
                        SELECT uid, nickname, token, balance, password_hash
                        FROM users WHERE username = ?""")
                .param(username)
                .query((rs, n) -> new UserCredentials(rs.getString("uid"), rs.getString("nickname"),
                        rs.getString("token"), rs.getLong("balance"), rs.getString("password_hash")))
                .optional();
    }

    public Optional<UserRecord> findByUid(String uid) {
        return jdbc.sql("SELECT uid, nickname, balance, token, created_ms, last_seen_ms "
                        + "FROM users WHERE uid = ?")
                .param(uid)
                .query((rs, n) -> new UserRecord(rs.getString("uid"), rs.getString("nickname"),
                        rs.getLong("balance"), rs.getString("token"),
                        rs.getLong("created_ms"), rs.getLong("last_seen_ms")))
                .optional();
    }

    public Optional<UserRecord> findByToken(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        return jdbc.sql("SELECT uid, nickname, balance, token, created_ms, last_seen_ms "
                        + "FROM users WHERE token = ?")
                .param(token)
                .query((rs, n) -> new UserRecord(rs.getString("uid"), rs.getString("nickname"),
                        rs.getLong("balance"), rs.getString("token"),
                        rs.getLong("created_ms"), rs.getLong("last_seen_ms")))
                .optional();
    }

    public void updateBalance(String uid, long balance) {
        jdbc.sql("UPDATE users SET balance = ? WHERE uid = ?").params(balance, uid).update();
    }

    public void touchLastSeen(String uid, long nowMs) {
        jdbc.sql("UPDATE users SET last_seen_ms = ? WHERE uid = ?").params(nowMs, uid).update();
    }

    /** 排行榜：余额最高的若干玩家。 */
    public List<UserRecord> topByBalance(int limit) {
        return jdbc.sql("SELECT uid, nickname, balance, token, created_ms, last_seen_ms "
                        + "FROM users ORDER BY balance DESC, last_seen_ms DESC LIMIT ?")
                .param(limit)
                .query((rs, n) -> new UserRecord(rs.getString("uid"), rs.getString("nickname"),
                        rs.getLong("balance"), rs.getString("token"),
                        rs.getLong("created_ms"), rs.getLong("last_seen_ms")))
                .list();
    }
}
