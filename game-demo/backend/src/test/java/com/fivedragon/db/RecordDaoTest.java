package com.fivedragon.db;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** RecordDao 的 SQLite 内存库测试。 */
class RecordDaoTest {

    private SingleConnectionDataSource dataSource;
    private RecordDao dao;

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        dao = new RecordDao(JdbcClient.create(dataSource));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private GameRecord record(String uid, long settledMs, long net) {
        return new GameRecord(0, uid, "g-1", "R1", "PLAYER", 2, net, 5000 + net, settledMs);
    }

    @Test
    void insertAndListNewestFirst() {
        dao.insert(record("u-1", 1000, 200));
        dao.insert(record("u-1", 2000, -100));
        dao.insert(record("u-2", 3000, 50));

        List<GameRecord> mine = dao.listByUid("u-1", 10);
        assertEquals(2, mine.size());
        assertEquals(2000, mine.get(0).settledMs()); // 新→旧
        assertEquals(-100, mine.get(0).netProfit());
        assertEquals("u-1", mine.get(0).uid());

        assertEquals(1, dao.listByUid("u-2", 10).size());
        assertEquals(0, dao.listByUid("nobody", 10).size());
    }

    @Test
    void limitApplies() {
        for (int i = 1; i <= 5; i++) {
            dao.insert(record("u-1", i * 100, 0));
        }
        assertEquals(3, dao.listByUid("u-1", 3).size());
    }
}
