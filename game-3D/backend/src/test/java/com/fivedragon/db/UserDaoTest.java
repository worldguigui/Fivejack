package com.fivedragon.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** UserDao 的 SQLite 内存库测试。 */
class UserDaoTest {

    private SingleConnectionDataSource dataSource;
    private UserDao dao;

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        dao = new UserDao(JdbcClient.create(dataSource));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private UserRecord user(String uid, String token, long balance) {
        return new UserRecord(uid, "昵称" + uid, balance, token, 1000L, 2000L);
    }

    @Test
    void insertAndFindByUid() {
        dao.insert(user("u-aaa", "t-1", 5000));
        UserRecord found = dao.findByUid("u-aaa").orElseThrow();
        assertEquals("u-aaa", found.uid());
        assertEquals("昵称u-aaa", found.nickname());
        assertEquals(5000, found.balance());
        assertEquals("t-1", found.token());
    }

    @Test
    void findByUidMissingIsEmpty() {
        assertTrue(dao.findByUid("nobody").isEmpty());
    }

    @Test
    void findByToken() {
        dao.insert(user("u-bbb", "t-2", 5000));
        assertEquals("u-bbb", dao.findByToken("t-2").orElseThrow().uid());
        assertTrue(dao.findByToken("wrong").isEmpty());
        assertTrue(dao.findByToken(null).isEmpty());
    }

    @Test
    void updateBalanceAndTopByBalance() {
        dao.insert(user("u-1", "t-a", 1000));
        dao.insert(user("u-2", "t-b", 3000));
        dao.insert(user("u-3", "t-c", 2000));
        dao.updateBalance("u-1", 9000);
        assertEquals(9000, dao.findByUid("u-1").orElseThrow().balance());
        assertEquals("u-1", dao.topByBalance(2).get(0).uid());
        assertEquals(2, dao.topByBalance(2).size());
    }
}
