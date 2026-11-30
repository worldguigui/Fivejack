package com.fivedragon.online;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;

/**
 * 房间服务联机流程测试：进出房、开局、人类庄决策到结算落库、按人超时、断线宽限。
 */
class RoomServiceTest {

    private SingleConnectionDataSource dataSource;
    private UserDao userDao;
    private RecordDao recordDao;
    private RoomService service;

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        userDao = new UserDao(JdbcClient.create(dataSource));
        recordDao = new RecordDao(JdbcClient.create(dataSource));
        service = new RoomService(userDao, recordDao, new SessionRegistry(), new ObjectMapper());
        long now = System.currentTimeMillis();
        userDao.insert(new UserRecord("u1", "甲", 5000, "t-u1", now, now));
        userDao.insert(new UserRecord("u2", "乙", 5000, "t-u2", now, now));
        userDao.insert(new UserRecord("u3", "丙", 50, "t-u3", now, now));
        userDao.insert(new UserRecord("u4", "丁", 5000, "t-u4", now, now));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private UserRecord user(String uid) {
        return userDao.findByUid(uid).orElseThrow();
    }

    /** 所有玩家把手里的 ACTIVE 手牌全部 STAND（逐张直到全部结束）。 */
    private void standAllHands(String uid) {
        Game game = service.roomOf(uid).engine().game();
        boolean acted = true;
        while (acted) {
            acted = false;
            for (Hand hand : game.allHands()) {
                if (hand.ownerId().equals(uid) && hand.status() == HandStatus.ACTIVE) {
                    service.action(user(uid), hand.id(), "STAND");
                    acted = true;
                }
            }
        }
    }

    @Test
    void createJoinLeaveAndRoomRules() {
        RoomView created = service.createRoom(user("u1"), false, 2);
        assertEquals("WAITING", created.status());
        assertEquals("u1", created.hostUid());
        assertEquals(1, created.seats().size());

        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 3);
        RoomView two = viewOf("u1");
        assertNotNull(two);
        assertEquals(2, two.seats().size());
        assertEquals(3, two.seats().get(1).handCount());

        // 已在房间不能再加入 / 创建
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2));
        assertThrows(GameRuleException.class, () -> service.createRoom(user("u2"), false, 2));

        // 房主退出 → 房主转移；最后一人退出 → 房间销毁
        service.leave(user("u1"));
        assertEquals("u2", viewOf("u2").hostUid());
        service.leave(user("u2"));
        assertNull(service.roomOf("u2"));
    }

    @Test
    void joinRejectsPlayingAndBadDealerSeats() {
        RoomView created = service.createRoom(user("u1"), true, 2);
        String roomId = created.roomId();

        // 未开庄家位的房间拒绝庄家；手牌组数越界拒绝
        RoomView noDealer = service.createRoom(user("u2"), false, 2);
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u3"), noDealer.roomId(), TableConfig.SeatRole.DEALER, 0));
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u4"), noDealer.roomId(), TableConfig.SeatRole.PLAYER, 99));

        // 庄家座位余额为 0
        service.joinRoom(user("u3"), roomId, TableConfig.SeatRole.DEALER, 0);
        assertEquals(0, viewOf("u3").seats().stream()
                .filter(s -> s.uid().equals("u3")).findFirst().orElseThrow().balance());

        service.startRound(user("u1"));
        assertEquals("PLAYING", viewOf("u1").status());
        // 对局进行中不可加入
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u4"), roomId, TableConfig.SeatRole.PLAYER, 2));
        // 对局中不能改手牌组数
        assertThrows(GameRuleException.class, () -> service.setHands(user("u1"), 5));
    }

    @Test
    void startRoundRequiresHostAndPlayer() {
        RoomView created = service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        assertThrows(GameRuleException.class, () -> service.startRound(user("u2"))); // 非房主
        service.leave(user("u2"));
        service.leave(user("u1")); // 只剩空房间已销毁
        assertThrows(GameRuleException.class, () -> service.startRound(user("u1")));
    }

    @Test
    void fullRoundWithHumanDealerSettlesAndPersists() {
        RoomView created = service.createRoom(user("u1"), true, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        service.startRound(user("u1"));

        Room room = service.roomOf("u1");
        assertEquals(Room.Status.PLAYING, room.status());
        assertNotNull(room.engine().game().humanDealerId());
        assertEquals("u3", room.engine().game().humanDealerId());

        // 开局扣除底注：座位余额与引擎一致（随机牌序下初始黑杰克会立即派彩，下界为 5000 − 两注）
        long u1EngineBalance = room.engine().game().players().stream()
                .filter(p -> p.id().equals("u1")).findFirst().orElseThrow().balance();
        assertEquals(u1EngineBalance, viewOf("u1").seats().stream()
                .filter(s -> s.uid().equals("u1")).findFirst().orElseThrow().balance());
        assertTrue(u1EngineBalance >= 5000 - 2 * 100L);

        standAllHands("u1");
        standAllHands("u2");
        assertEquals(GamePhase.DEALER_TURN, room.engine().game().phase());

        // 庄家先揭暗牌，再 STAND 结束
        service.dealerChoice(user("u3"), "STAND");
        if (room.status() == Room.Status.PLAYING) {
            service.dealerChoice(user("u3"), "STAND");
        }
        assertEquals(Room.Status.SETTLED, room.status());

        // 余额与战绩落库：庄家镜像战绩 = -(玩家净盈亏之和)
        long net1 = userDao.findByUid("u1").orElseThrow().balance() - 5000;
        long net2 = userDao.findByUid("u2").orElseThrow().balance() - 5000;
        long dealerNet = recordDao.listByUid("u3", 5).stream()
                .filter(r -> "DEALER".equals(r.role())).findFirst().orElseThrow().netProfit();
        assertEquals(-(net1 + net2), dealerNet);
        assertTrue(recordDao.listByUid("u1", 5).stream()
                .allMatch(r -> "PLAYER".equals(r.role())));

        // 再来一局
        service.startRound(user("u1"));
        assertEquals(Room.Status.PLAYING, room.status());
        assertEquals(2, room.round());
    }

    @Test
    void lowBalanceRefillsBeforeDeal() {
        service.createRoom(user("u3"), false, 14); // 50 余额不足一注
        service.startRound(user("u3"));
        // 余额先补到 5000 并立即落库；座位余额与引擎一致且已扣 14 注 ×100
        assertEquals(5000, userDao.findByUid("u3").orElseThrow().balance());
        long engineBalance = service.roomOf("u3").engine().game().players().get(0).balance();
        assertEquals(engineBalance, viewOf("u3").seats().stream()
                .filter(s -> s.uid().equals("u3")).findFirst().orElseThrow().balance());
        assertTrue(engineBalance >= 5000 - 14 * 100L); // 至少扣掉了全部底注（初始黑杰克会派彩加回）
    }

    @Test
    void playerTimeoutIsScopedByDeadline() {
        service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), viewOf("u1").roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));

        Game game = service.roomOf("u1").engine().game();
        game.setPlayerDeadline("u2", System.currentTimeMillis() - 1000); // 只有 u2 超时
        service.sweep();

        Game after = service.roomOf("u1").engine().game();
        assertTrue(after.events().stream().filter(OperationTimedOut.class::isInstance)
                .map(e -> ((OperationTimedOut) e).playerId())
                .allMatch("u2"::equals));
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u2"))
                .allMatch(h -> h.status() != HandStatus.ACTIVE));
        // u1 未超时，手牌保持可操作；随机牌堆下初始两张 21（JACK）发牌即结算，与超时无关
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u1"))
                .allMatch(h -> h.status() == HandStatus.ACTIVE || h.status() == HandStatus.JACK));
        assertEquals(GamePhase.OPERATION, after.phase());
    }

    @Test
    void offlineGraceKicksBetweenRoundsOnly() throws InterruptedException {
        service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), viewOf("u1").roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));

        // 对局中断线：座位保留
        service.onDisconnected("u2");
        service.sweep();
        assertNotNull(service.roomOf("u1").seatOf("u2"));

        // 直接打完这一局（全员超时 → 系统庄由 sweep 以 1.1s 节奏自动推进）
        Game game = service.roomOf("u1").engine().game();
        game.setPlayerDeadline("u1", System.currentTimeMillis() - 1000);
        game.setPlayerDeadline("u2", System.currentTimeMillis() - 1000);
        int guard = 0;
        while (service.roomOf("u1").status() == Room.Status.PLAYING && guard++ < 20) {
            service.sweep();
            Thread.sleep(1200); // 庄家步进间隔 1.1s，等待真实时间推进
        }
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());

        // 结算后断线超 60s → 踢出
        Seat seat = service.roomOf("u1").seatOf("u2");
        assertNotNull(seat);
        seat.backdateOfflineMs(System.currentTimeMillis() - 61_000);
        service.sweep();
        assertNull(service.roomOf("u1").seatOf("u2"));

        // 重连恢复在线（宽限内）：断线 → sweep 不踢 → onConnected 恢复
        service.onDisconnected("u1");
        service.sweep();
        service.onConnected(user("u1"));
        assertTrue(service.roomOf("u1").seatOf("u1").isOnline());
        assertNotEquals(0, service.roomOf("u1").seatOf("u1").balance());
    }

    private RoomView viewOf(String uid) {
        return service.roomViewOf(uid);
    }
}
