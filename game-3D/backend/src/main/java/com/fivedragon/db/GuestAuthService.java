package com.fivedragon.db;

import java.util.UUID;

import org.springframework.stereotype.Service;

/**
 * 游客账号服务（ADR-0001：游客模式，昵称即身份）。
 *
 * <p>首次进入签发 uid 与 token；token 明文入库（游客规模下可接受，
 * 换用哈希存储属于未来的账号系统升级）。</p>
 */
@Service
public class GuestAuthService {

    public static final long STARTING_BALANCE = 5000;

    /** 登录结果：uid + token 即联机凭据。 */
    public record AuthResult(String uid, String nickname, String token, long balance) {
    }

    private final UserDao userDao;

    public GuestAuthService(UserDao userDao) {
        this.userDao = userDao;
    }

    /** 以昵称创建游客账号。 */
    public AuthResult guest(String nickname) {
        String name = nickname == null ? "" : nickname.trim();
        if (name.isEmpty() || name.length() > 16) {
            throw new IllegalArgumentException("昵称需要为 1~16 个字符");
        }
        long now = System.currentTimeMillis();
        UserRecord user = new UserRecord("u-" + UUID.randomUUID().toString().substring(0, 12),
                name, STARTING_BALANCE, UUID.randomUUID().toString(), now, now);
        userDao.insert(user);
        return new AuthResult(user.uid(), user.nickname(), user.token(), user.balance());
    }

    /** 凭 token 鉴权（WS 连接与查询接口共用）。 */
    public UserRecord auth(String token) {
        return userDao.findByToken(token).orElse(null);
    }
}
