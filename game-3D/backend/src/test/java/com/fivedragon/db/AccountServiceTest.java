package com.fivedragon.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.sql.Connection;
import java.sql.Statement;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** 注册 / 登录与旧库列迁移的 SQLite 内存库测试。 */
class AccountServiceTest {

    private SingleConnectionDataSource dataSource;
    private AccountService service;

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        service = new AccountService(new UserDao(JdbcClient.create(dataSource)));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    @Test
    void registerThenLoginKeepsIdentity() {
        GuestAuthService.AuthResult reg = service.register("dragon1", "secret66", null);
        assertEquals("dragon1", reg.nickname());                 // 昵称缺省 = 用户名
        assertEquals(5000, reg.balance());

        GuestAuthService.AuthResult login = service.login(" dragon1 ", "secret66");
        assertEquals(reg.uid(), login.uid());
        assertEquals(reg.token(), login.token());               // 复用注册签发的 token
        assertEquals(5000, login.balance());
    }

    @Test
    void registerWithNicknameUsesIt() {
        GuestAuthService.AuthResult reg = service.register("dragon2", "secret66", "小龙头");
        assertEquals("小龙头", reg.nickname());
    }

    @Test
    void duplicateUsernameRejected() {
        service.register("dragon3", "secret66", null);
        IllegalArgumentException e = assertThrows(IllegalArgumentException.class,
                () -> service.register("dragon3", "other777", null));
        assertEquals("用户名已被占用", e.getMessage());
    }

    @Test
    void wrongPasswordRejected() {
        service.register("dragon4", "secret66", null);
        IllegalArgumentException e = assertThrows(IllegalArgumentException.class,
                () -> service.login("dragon4", "wrong-pass"));
        assertEquals("用户名或密码错误", e.getMessage());
        // 不存在的用户报同样的错（不泄露用户名是否存在）
        assertThrows(IllegalArgumentException.class, () -> service.login("nobody-here", "wrong-pass"));
    }

    @Test
    void validatesUsernameAndPasswordLength() {
        assertThrows(IllegalArgumentException.class, () -> service.register("a", "secret66", null));
        assertThrows(IllegalArgumentException.class,
                () -> service.register("这个用户名字实在是太长太长超过了上限", "secret66", null));
        assertThrows(IllegalArgumentException.class, () -> service.register("dragon5", "12345", null));
        assertThrows(IllegalArgumentException.class, () -> service.register("dragon5", null, null));
    }

    @Test
    void guestAndAccountShareUsersTable() {
        service.register("dragon6", "secret66", "龙六");
        UserDao dao = new UserDao(JdbcClient.create(dataSource));
        GuestAuthService guests = new GuestAuthService(dao);
        guests.guest("游客甲");
        // 注册账号与游客都在 users 表：排行榜可见，凭 token 均可鉴权
        assertEquals(2, dao.topByBalance(10).size());
        GuestAuthService.AuthResult reg = service.login("dragon6", "secret66");
        assertEquals("龙六", dao.findByToken(reg.token()).orElseThrow().nickname());
    }

    @Test
    void legacySchemaWithoutCredentialColumnsIsMigrated() throws Exception {
        try (SingleConnectionDataSource legacy = new SingleConnectionDataSource("jdbc:sqlite::memory:", true)) {
            try (Connection conn = legacy.getConnection(); Statement st = conn.createStatement()) {
                // v0.1.0 之前的旧表结构：没有 username / password_hash
                st.execute("""
                        CREATE TABLE users (
                            uid TEXT PRIMARY KEY,
                            nickname TEXT NOT NULL,
                            balance INTEGER NOT NULL DEFAULT 5000,
                            token TEXT,
                            created_ms INTEGER NOT NULL,
                            last_seen_ms INTEGER NOT NULL
                        )""");
                st.execute("INSERT INTO users VALUES ('u-old','老玩家',5000,'t-old',1,1)");
            }
            new DatabaseInitializer(legacy, "jdbc:sqlite::memory:").initialize();
            AccountService migrated = new AccountService(new UserDao(JdbcClient.create(legacy)));
            // 老数据不受影响，新注册可用
            migrated.register("newuser7", "secret66", null);
            assertEquals("newuser7", migrated.login("newuser7", "secret66").nickname());
        }
    }
}
