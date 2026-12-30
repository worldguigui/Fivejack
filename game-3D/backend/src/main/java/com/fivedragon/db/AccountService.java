package com.fivedragon.db;

import java.util.UUID;

import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

/**
 * 注册账号服务：用户名 + 密码（BCrypt）登录，与游客模式并列的进入方式。
 *
 * <p>注册即登录（直接签发 token）；登录复用注册时签发的 token（单 token 列，
 * 多端共用一个会话，与游客模式的明文 token 口径一致，见 ADR-0001）。</p>
 */
@Service
public class AccountService {

    private final UserDao userDao;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    public AccountService(UserDao userDao) {
        this.userDao = userDao;
    }

    /** 注册：用户名 2~16 字、密码 6~32 字，昵称缺省用用户名。注册即登录。 */
    public GuestAuthService.AuthResult register(String username, String password, String nickname) {
        String name = normalizeUsername(username);
        String pass = password == null ? "" : password;
        if (pass.length() < 6 || pass.length() > 32) {
            throw new IllegalArgumentException("密码需要 6~32 个字符");
        }
        if (userDao.findCredentialsByUsername(name).isPresent()) {
            throw new IllegalArgumentException("用户名已被占用");
        }
        String nick = nickname == null || nickname.isBlank() ? name : nickname.trim();
        if (nick.isEmpty() || nick.length() > 16) {
            throw new IllegalArgumentException("昵称需要为 1~16 个字符");
        }
        long now = System.currentTimeMillis();
        UserRecord user = new UserRecord("u-" + UUID.randomUUID().toString().substring(0, 12),
                nick, GuestAuthService.STARTING_BALANCE, UUID.randomUUID().toString(), now, now);
        userDao.insertRegistered(user, name, encoder.encode(pass));
        return new GuestAuthService.AuthResult(user.uid(), user.nickname(), user.token(), user.balance());
    }

    /** 登录：校验 BCrypt 口令，返回既有 token。 */
    public GuestAuthService.AuthResult login(String username, String password) {
        String name = normalizeUsername(username);
        UserDao.UserCredentials cred = userDao.findCredentialsByUsername(name).orElse(null);
        String pass = password == null ? "" : password;
        if (cred == null || cred.passwordHash() == null || !encoder.matches(pass, cred.passwordHash())) {
            throw new IllegalArgumentException("用户名或密码错误");
        }
        userDao.touchLastSeen(cred.uid(), System.currentTimeMillis());
        return new GuestAuthService.AuthResult(cred.uid(), cred.nickname(), cred.token(), cred.balance());
    }

    private String normalizeUsername(String username) {
        String name = username == null ? "" : username.trim();
        if (name.length() < 2 || name.length() > 16) {
            throw new IllegalArgumentException("用户名需要为 2~16 个字符");
        }
        return name;
    }
}
