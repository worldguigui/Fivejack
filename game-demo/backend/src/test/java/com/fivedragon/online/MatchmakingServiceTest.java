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
 * 快速匹配测试：凑 5 立即开局、3 秒阈值开局、庄家落单取消。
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
                new SessionRegistry(), new ObjectMapper(),
                new org.springframework.transaction.support.TransactionTemplate(
                        new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource)));
        service = new MatchmakingService(roomService, new SessionRegistry(),
                new ObjectMapper(), clock::get);
        long now = System.currentTimeMillis();
        // 玩家余额 ≤ 500（系统庄桌资格）；庄家身份不受限
        for (int i = 1; i <= 5; i++) {
            userDao.insert(new UserRecord("u" + i, "玩家" + i, 400, "t-u" + i, now, now));
        }
        for (int i = 6; i <= 8; i++) {
            userDao.insert(new UserRecord("u" + i, "玩家" + i, 800, "t-u" + i, now, now));
        }
        userDao.insert(new UserRecord("u9", "玩家9", -100, "t-u9", now, now));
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
    void thresholdOfThreeSecondsStartsTwoPlayers() {
        joinPlayer(1); // t = 1_000_000
        service.sweep(); // 只等了 0 秒 → 不开局
        assertNull(roomService.roomOf("u1"));

        clock.addAndGet(2_000);
        service.sweep(); // 不足 3 秒 → 即使已有 2 人也不开局
        assertNull(roomService.roomOf("u1"));

        joinPlayer(2); // 第 2 人入队即刻触发阈值评估 → 仍不足 3 秒 → 不开局
        assertNull(roomService.roomOf("u1"));

        clock.addAndGet(1_100); // 满 3 秒
        service.sweep(); // 满 3 秒且人数 ≥2 → 开局
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        assertFalse(room.isAllowHumanDealer());
        assertEquals(2, room.seats().size());
    }

    @Test
    void thresholdReachedButInsufficientPlayersDoesNotStart() {
        joinPlayer(1); // 1 名玩家
        clock.addAndGet(3_100); // 满 3 秒但只有 1 名玩家（低于最低人数）→ 不开局
        service.sweep();
        assertNull(roomService.roomOf("u1"));
        assertTrue(service.isQueued("u1")); // 人数不足继续等待

        joinPlayer(2); // 第 2 人入队即刻触发阈值评估 → 已满 3 秒且 ≥2 人 → 开局
        assertNotNull(roomService.roomOf("u1"));
    }

    @Test
    void thresholdStartsDealerWithOnePlayer() {
        service.join(user(1), TableConfig.SeatRole.DEALER, 0);
        clock.addAndGet(3_100);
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

    @Test
    void negativeBalanceCannotJoinMatch() {
        // §16.3：负余额不能快速匹配（任意身份）
        assertThrows(GameRuleException.class, () -> service.join(user(9), TableConfig.SeatRole.PLAYER, 2));
        assertThrows(GameRuleException.class, () -> service.join(user(9), TableConfig.SeatRole.DEALER, 0));
        assertFalse(service.isQueued("u9"));
    }

    @Test
    void overCapPlayerSkippedBySystemTableButMatchedByDealer() {
        // §16.2：超上限玩家可排队，但系统庄桌只收 ≤500 玩家
        userDao.updateBalance("u8", 600);
        joinPlayer(1); // u8（600）与 u1（400）先后入队
        service.join(user(8), TableConfig.SeatRole.PLAYER, 2);
        clock.addAndGet(11_000);
        joinPlayer(2); // 阈值触发：系统庄桌只收 u1（400），u8（600）保留在队列
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(2, room.seats().size());
        assertNull(room.seatOf("u8"));
        assertTrue(service.isQueued("u8"));

        // 庄家入队后，阈值触发 → 人类庄桌接收超上限玩家
        service.join(user(3), TableConfig.SeatRole.DEALER, 0);
        clock.addAndGet(11_000);
        joinPlayer(4); // 阈值再触发：1 庄 + u8
        Room humanRoom = roomService.roomOf("u8");
        assertNotNull(humanRoom);
        assertNotNull(humanRoom.dealerSeat());
        assertEquals("u3", humanRoom.dealerSeat().uid());
        assertFalse(service.isQueued("u8"));
    }

    @Test
    void overCapPlayerCancelsAfterSixtySecondsWithoutDealer() {
        userDao.updateBalance("u8", 600);
        service.join(user(8), TableConfig.SeatRole.PLAYER, 2);
        clock.addAndGet(61_000);
        service.sweep(); // 无庄家排队 → 超上限玩家 60 秒后取消
        assertFalse(service.isQueued("u8"));
    }
}
