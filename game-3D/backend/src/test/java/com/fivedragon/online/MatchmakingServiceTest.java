package com.fivedragon.online;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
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
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;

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
                new ObjectMapper(), userDao, clock::get);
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
    void joinMatchResumesUnfinishedRoom() {
        // 一人一座：仍在未结束房间的账号再次匹配 → 回到自己的房间，而不是报错/双重排队。
        RoomView room = roomService.createRoom(user(1), false, 2);
        assertEquals("WAITING", room.status());
        service.join(user(1), TableConfig.SeatRole.PLAYER, 2);
        assertFalse(service.isQueued("u1"), "恢复房间不得再进匹配队列");
        assertEquals(room.roomId(), roomService.roomOf("u1").roomId());
        assertEquals(1, roomService.roomOf("u1").seats().size(), "恢复不得重复入座");
        // 退出房间后可以匹配
        roomService.leave(user(1));
        joinPlayer(1);
        assertTrue(service.isQueued("u1"));
        service.cancel("u1");
    }

    @Test
    void settledRoomDoesNotBlockMatchmaking() {
        // 1 庄 + 1 玩家开局，玩家停牌、庄家停牌 → 结算
        service.join(user(1), TableConfig.SeatRole.DEALER, 0);
        clock.addAndGet(3_100);
        joinPlayer(2);
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());

        Game game = room.engine().game();
        for (Hand hand : game.allHands()) {
            if (hand.ownerId().equals("u2") && hand.status() == HandStatus.PLAYING) {
                roomService.action(user(2), hand.id(), "STAND");
            }
        }
        if (room.engine().game().phase() == GamePhase.DEALER_TURN) {
            roomService.dealerChoice(user(1), "STAND");
        }
        assertEquals(Room.Status.SETTLED, room.status());

        // 结算保留期内再次匹配：释放已结算房间的座位并入队，不得被"已在其他房间中"阻塞
        userDao.updateBalance("u2", 400); // 上局结算可能改变余额；准入门禁与保留期是两回事
        service.join(user(2), TableConfig.SeatRole.PLAYER, 2);
        assertFalse(roomService.isInRoom("u2"), "已结算房间的座位应在再次匹配时释放");
        assertTrue(service.isQueued("u2"), "释放座位后应正常进入匹配队列");
        service.cancel("u2");
        // 其他玩家的结算保留期不受影响
        assertTrue(roomService.isInRoom("u1"));
    }

    @Test
    void rejoinMatchResumesUnfinishedGame() {
        // 局内退出 = 断线语义：座位保留到本局结算。再次发起匹配应回到这局未结束的对局，
        // 而不是被"已在其他房间中"拒绝、卡到本局结算之后。
        joinPlayer(1);
        joinPlayer(2);
        clock.addAndGet(3_100);
        service.sweep();
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(Room.Status.PLAYING, room.status());
        String roomId = room.roomId();

        roomService.leave(user(1)); // 局内退出：座位保留、标记离线
        assertTrue(roomService.isInRoom("u1"));
        assertFalse(room.seatOf("u1").isOnline());

        service.join(user(1), TableConfig.SeatRole.PLAYER, 2); // 恢复原局：不抛错、不入队

        assertFalse(service.isQueued("u1"), "恢复对局不得再进匹配队列");
        Room resumed = roomService.roomOf("u1");
        assertNotNull(resumed);
        assertEquals(roomId, resumed.roomId(), "必须回到同一局，不能新建/换房");
        assertEquals(Room.Status.PLAYING, resumed.status());
        assertTrue(resumed.seatOf("u1").isOnline(), "恢复后座位应重新在线");
        assertEquals(2, resumed.seats().size(), "恢复不得重复入座");
    }

    @Test
    void negativeBalanceCannotJoinMatch() {
        // §16.3：负余额不能快速匹配（任意身份），错误码 CHIPS_INSUFFICIENT_FOR_PVP
        GameRuleException p = assertThrows(GameRuleException.class,
                () -> service.join(user(9), TableConfig.SeatRole.PLAYER, 2));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, p.code());
        GameRuleException d = assertThrows(GameRuleException.class,
                () -> service.join(user(9), TableConfig.SeatRole.DEALER, 0));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, d.code());
        assertFalse(service.isQueued("u9"));
    }

    @Test
    void negativeBalanceMatrixRejectedAtAnyAmount() {
        // §16.3 准入矩阵：-3600 / -1 拒绝；0 允许（任意身份）
        userDao.updateBalance("u9", -3600);
        assertThrows(GameRuleException.class, () -> service.join(user(9), TableConfig.SeatRole.PLAYER, 2));
        assertThrows(GameRuleException.class, () -> service.join(user(9), TableConfig.SeatRole.DEALER, 0));
        userDao.updateBalance("u9", -1);
        assertThrows(GameRuleException.class, () -> service.join(user(9), TableConfig.SeatRole.PLAYER, 2));
        assertFalse(service.isQueued("u9"), "拒绝时不得创建任何排队记录");
        userDao.updateBalance("u9", 0);
        service.join(user(9), TableConfig.SeatRole.PLAYER, 2);
        assertTrue(service.isQueued("u9"), "余额为 0 必须放行");
        service.cancel("u9");
        userDao.updateBalance("u9", 400);
        service.join(user(9), TableConfig.SeatRole.DEALER, 0);
        assertTrue(service.isQueued("u9"), "正余额庄家身份放行");
    }

    @Test
    void staleWsSnapshotDoesNotPassGate() {
        // 生产缺陷复现：WS 会话持有连接时刻的 UserRecord 快照；连接后余额转负，
        // 凭旧快照发起匹配必须被拒（门禁必须读 DB 权威值）。
        UserRecord staleSnapshot = user(1); // 连接时余额 400（正数）
        userDao.updateBalance("u1", -3600);
        GameRuleException e = assertThrows(GameRuleException.class,
                () -> service.join(staleSnapshot, TableConfig.SeatRole.PLAYER, 2));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, e.code());
        assertFalse(service.isQueued("u1"));
        // 庄家身份同样拒绝
        assertThrows(GameRuleException.class,
                () -> service.join(staleSnapshot, TableConfig.SeatRole.DEALER, 0));
    }

    @Test
    void queuedUserPrunedWhenBalanceTurnsNegativeBeforeFormation() {
        // 排队期间余额转负：组桌前复查把该候选移出，桌上有任何非法者都不开局
        joinPlayer(1);
        joinPlayer(2);
        joinPlayer(3);
        userDao.updateBalance("u2", -500); // 排队期间转负
        clock.addAndGet(3_100);
        service.sweep(); // 阈值触发 → 先剪枝再组桌：只有 u1/u3 开局

        assertNull(roomService.roomOf("u2"), "转负账号不得进入任何对局");
        assertFalse(service.isQueued("u2"), "转负账号应被移出队列");
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        assertEquals(2, room.seats().size(), "对局只含合法候选");
        assertNull(room.seatOf("u2"));
    }

    @Test
    void negativeDealerAtFormationIsPrunedInsteadOfReplaced() {
        // §16.3/§6：人类庄入队后、组桌前余额转负 → 组桌时被剪枝——
        // 绝不"移除庄座位后由系统庄接管开局"（剩余合法候选按原有规则继续等待，
        // 不足开局人数时不开局）。
        joinPlayer(1); // 仅 1 名玩家
        service.join(user(5), TableConfig.SeatRole.DEALER, 0); // 入队时余额 400（合法）
        userDao.updateBalance("u5", -100);                     // 排队期间转负
        clock.addAndGet(3_100);
        service.sweep(); // 阈值触发组桌：先剪枝，庄家非法；剩余 1 名玩家不足开局

        assertNull(roomService.roomOf("u5"), "转负庄家不得进入任何对局");
        assertNull(roomService.roomOf("u1"), "未形成任何替换性的对局");
        assertFalse(service.isQueued("u5"), "非法庄家已移出队列");
        assertTrue(service.isQueued("u1"), "合法玩家按原规则继续等待/匹配");
    }

    @Test
    void prunedNegativePlayerNeverEntersSystemDealerTable() {
        // 排队期间转负的玩家，组桌时被剪枝：任何座位上都不得出现负筹码账号。
        joinPlayer(1);
        joinPlayer(2);
        joinPlayer(3);
        userDao.updateBalance("u3", -1); // 排队期间转负
        clock.addAndGet(3_100);
        service.sweep(); // 阈值触发：u1/u2 开局，u3 剪枝

        assertNull(roomService.roomOf("u3"));
        assertFalse(service.isQueued("u3"));
        Room room = roomService.roomOf("u1");
        assertNotNull(room);
        for (var seat : room.seats()) {
            assertNotEquals("u3", seat.uid(), "负筹码用户不得出现在任何座位上");
        }
        assertEquals(2, room.seats().size());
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
