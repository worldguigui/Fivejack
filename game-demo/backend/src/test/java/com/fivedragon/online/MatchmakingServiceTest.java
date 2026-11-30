package com.fivedragon.online;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.db.DatabaseInitializer;
import com.fivedragon.db.RecordDao;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;

/**
 * 快速匹配测试：凑 5 立即开局、10 秒阈值开局、庄家落单取消。
 */
class MatchmakingServiceTest {

    private SingleConnectionDataSource dataSource;
    private UserDao userDao;
    private RoomService roomService;
    private MatchmakingService service;
    private final AtomicLong clock = new AtomicLong(1_000_000L);

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        userDao = new UserDao(JdbcClient.create(dataSource));
        roomService = new RoomService(userDao, new RecordDao(JdbcClient.create(dataSource)),
                new SessionRegistry(), new ObjectMapper());
        service = new MatchmakingService(roomService, new SessionRegistry(),
                new ObjectMapper(), clock::get);
        long now = System.currentTimeMillis();
        for (int i = 1; i <= 9; i++) {
            userDao.insert(new UserRecord("u" + i, "玩家" + i, 5000, "t-u" + i, now, now));
        }
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private UserRecord user(int i) {
        return userDao.findByUid("u" + i).orElseThrow();
    }

    private void joinPlayer(int i) {
        service.join(user(i), TableConfig.SeatRole.PLAYER, 2);
    }

    @Test
    void fourPlayersAndDealerStartImmediately() {
        joinPlayer(1);
        joinPlayer(2);
        joinPlayer(3);
        joinPlayer(4);
        assertNull(roomService.roomOf("u1")); // 未满不开局
        service.join(user(5), TableConfig.SeatRole.DEALER, 0);

        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        assertTrue(room.isAllowHumanDealer());
        assertEquals(5, room.seats().size());
        assertNotNull(room.dealerSeat());
        assertEquals("u5", room.dealerSeat().uid());
        // 全员在局中，庄家是本桌人类庄
        assertEquals("u5", room.engine().game().humanDealerId());
    }

    @Test
    void fivePlayersStartWithSystemDealer() {
        for (int i = 1; i <= 5; i++) {
            joinPlayer(i);
        }
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        assertFalse(room.isAllowHumanDealer());
        assertNull(room.dealerSeat());
        assertNull(room.engine().game().humanDealerId());
        assertEquals(5, room.seats().size());
    }

    @Test
    void thresholdOfTenSecondsStartsTwoPlayers() {
        joinPlayer(1); // t = 1_000_000
        service.sweep(); // 只等了 0 秒 → 不开局
        assertNull(roomService.roomOf("u1"));

        clock.addAndGet(11_000);
        service.sweep(); // 等待满 10s 但只有 1 名玩家 → 仍不开局
        assertNull(roomService.roomOf("u1"));

        joinPlayer(2); // 第 2 人入队即刻触发阈值评估 → 两名玩家 + 系统庄开局
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        assertFalse(room.isAllowHumanDealer());
        assertEquals(2, room.seats().size());
    }

    @Test
    void thresholdStartsDealerWithOnePlayer() {
        service.join(user(1), TableConfig.SeatRole.DEALER, 0);
        clock.addAndGet(11_000);
        joinPlayer(2); // 阈值满足：1 庄 + 1 玩家立即开局
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        assertEquals("u1", room.engine().game().humanDealerId());
    }

    @Test
    void soloDealerCancelsAfterSixtySeconds() {
        service.join(user(1), TableConfig.SeatRole.DEALER, 0);
        clock.addAndGet(61_000);
        service.sweep();
        assertFalse(service.isQueued("u1"));
        assertNull(roomService.roomOf("u1"));

        // 取消后可重新匹配
        joinPlayer(1);
        assertTrue(service.isQueued("u1"));
        service.cancel("u1");
        assertFalse(service.isQueued("u1"));
    }

    @Test
    void joinValidationAndDisconnectRemoves() {
        assertThrows(GameRuleException.class, () -> service.join(user(1), TableConfig.SeatRole.PLAYER, 99));
        joinPlayer(1);
        assertThrows(GameRuleException.class, () -> joinPlayer(1)); // 重复排队
        service.onDisconnected("u1");
        assertFalse(service.isQueued("u1"));
    }
}
