package com.fivedragon.online;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.db.DatabaseInitializer;
import com.fivedragon.db.RecordDao;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.settlement.HandOutcome;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.GamePhase;
import org.springframework.transaction.TransactionDefinition;

/**
 * 房间服务联机流程测试：进出房、负余额/超上限门禁、人类庄真实筹码结算落库、
 * 逐笔落库、按人超时、断线自动停牌与庄家 AI 接管、局间宽限。
 */
class RoomServiceTest {

    private SingleConnectionDataSource dataSource;
    private UserDao userDao;
    private RecordDao recordDao;
    private RoomService service;

    /** 记录型会话注册表：捕获所有推送（uid → json 列表），供余额同步链路断言。 */
    private static final class RecordingRegistry extends SessionRegistry {
        final java.util.Map<String, List<String>> sent = new java.util.HashMap<>();

        @Override
        public void send(String uid, String json) {
            sent.computeIfAbsent(uid, k -> new ArrayList<>()).add(json);
        }

        List<String> balanceSyncs(String uid) {
            return sent.getOrDefault(uid, List.of()).stream()
                    .filter(s -> s.contains("\"balance.sync\""))
                    .toList();
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        userDao = new UserDao(JdbcClient.create(dataSource));
        recordDao = new RecordDao(JdbcClient.create(dataSource));
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        service = new RoomService(userDao, recordDao, new SessionRegistry(), new ObjectMapper(), tx);
        long now = System.currentTimeMillis();
        // 余额设计（§16.2/§16.3）：系统庄桌玩家 ≤ 500；负余额任意身份禁入；0 允许
        userDao.insert(new UserRecord("u1", "甲", 400, "t-u1", now, now));
        userDao.insert(new UserRecord("u2", "乙", 350, "t-u2", now, now));
        userDao.insert(new UserRecord("u3", "丙", 300, "t-u3", now, now));
        userDao.insert(new UserRecord("u4", "丁", 5000, "t-u4", now, now));
        userDao.insert(new UserRecord("u5", "戊", -200, "t-u5", now, now));
        userDao.insert(new UserRecord("u6", "己", 0, "t-u6", now, now));
        userDao.insert(new UserRecord("u7", "庚", 800, "t-u7", now, now));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private UserRecord user(String uid) {
        return userDao.findByUid(uid).orElseThrow();
    }

    /** 玩家把手里所有 PLAYING 手牌全部 STAND。 */
    private void standAllHands(String uid) {
        standAllHands(service, uid);
    }

    /** 同上，但作用于指定服务实例（测试并行构造多个 RoomService 时使用）。 */
    private void standAllHands(RoomService target, String uid) {
        Game game = target.roomOf(uid).engine().game();
        boolean acted = true;
        while (acted) {
            acted = false;
            for (Hand hand : game.allHands()) {
                if (hand.ownerId().equals(uid) && hand.status() == HandStatus.PLAYING) {
                    target.action(user(uid), hand.id(), "STAND");
                    acted = true;
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // PVP 资格门禁（§16.3/§16.2）
    // ------------------------------------------------------------------

    @Test
    void negativeBalanceCannotCreateOrJoinPvp() {
        // 负余额：创建房间拒绝（错误码 CHIPS_INSUFFICIENT_FOR_PVP）
        GameRuleException create = assertThrows(GameRuleException.class,
                () -> service.createRoom(user("u5"), false, 2));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, create.code());
        // 负余额：加入房间拒绝（玩家身份）
        RoomView created = service.createRoom(user("u1"), false, 2); // u1 = 400（系统庄桌）
        assertThrows(GameRuleException.class,
                () -> service.joinRoom(user("u5"), created.roomId(), TableConfig.SeatRole.PLAYER, 2));
        // 负余额：以庄家身份加入同样拒绝
        RoomView withDealerSeat = service.createRoom(user("u4"), true, 2);
        assertThrows(GameRuleException.class,
                () -> service.joinRoom(user("u5"), withDealerSeat.roomId(), TableConfig.SeatRole.DEALER, 0));
        // 零余额：允许参与 PVP
        service.joinRoom(user("u6"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        assertEquals(2, viewOf("u1").seats().size());
    }

    @Test
    void staleWsSnapshotRejectedOnCreateAndJoin() {
        // 生产缺陷复现：WS 会话里存的是连接时刻的 UserRecord；连接后余额转负，
        // 凭旧快照建房/入座必须被拒（准入必须读 DB 权威余额，§16.3）。
        UserRecord staleU1 = user("u1"); // 快照余额 400
        UserRecord staleU2 = user("u2"); // 快照余额 350
        userDao.updateBalance("u1", -3600);
        userDao.updateBalance("u2", -1);

        GameRuleException create = assertThrows(GameRuleException.class,
                () -> service.createRoom(staleU1, false, 2));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, create.code());

        RoomView room = service.createRoom(user("u3"), false, 2); // u3 = 300 合法
        GameRuleException join = assertThrows(GameRuleException.class,
                () -> service.joinRoom(staleU2, room.roomId(), TableConfig.SeatRole.PLAYER, 2));
        assertEquals(GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP, join.code());
        assertEquals(1, viewOf("u3").seats().size(), "拒绝时不得产生座位");

        // 庄家身份同样拒绝
        RoomView dealerRoom = service.createRoom(user("u4"), true, 2);
        assertThrows(GameRuleException.class,
                () -> service.joinRoom(staleU2, dealerRoom.roomId(), TableConfig.SeatRole.DEALER, 0));
        assertEquals(1, viewOf("u4").seats().size());
    }

    @Test
    void zeroAndPositiveBalanceMatrixAllowedAtAllEntries() {
        // §16.3 准入矩阵：0 / 1 / 500 全入口放行（创建、加入、庄家身份）
        RoomView r0 = service.createRoom(user("u6"), true, 2);       // 0 允许建房（开庄家位）
        service.joinRoom(user("u1"), r0.roomId(), TableConfig.SeatRole.PLAYER, 2);
        userDao.updateBalance("u2", 1);
        service.joinRoom(user("u2"), r0.roomId(), TableConfig.SeatRole.DEALER, 0); // 1 允许以庄家入座
        assertEquals(3, viewOf("u6").seats().size());
        assertEquals(0, viewOf("u6").seats().stream().filter(s -> s.uid().equals("u6"))
                .findFirst().orElseThrow().balance());
    }

    @Test
    void systemDealerRoomRejectsPlayersOverCap() {
        // 无庄家位的房间必然由系统庄主持：余额 > 500 的玩家不能加入
        RoomView room = service.createRoom(user("u3"), false, 2); // u3 = 300（≤500 可建房）
        assertThrows(GameRuleException.class,
                () -> service.joinRoom(user("u7"), room.roomId(), TableConfig.SeatRole.PLAYER, 2));
        // 开启庄家位的房间不受系统庄上限限制（庄家可后入座；开局门禁兜底）
        RoomView human = service.createRoom(user("u4"), true, 2);
        service.joinRoom(user("u7"), human.roomId(), TableConfig.SeatRole.PLAYER, 2);
        assertEquals(2, viewOf("u4").seats().size());
        // 开局门禁兜底：入座时合规（≤500）、开局前余额涨破上限 → 开局时被移出
        service.joinRoom(user("u1"), room.roomId(), TableConfig.SeatRole.PLAYER, 2);
        userDao.updateBalance("u1", 600);
        service.startRound(user("u3"));
        assertNull(service.roomOf("u3").seatOf("u1"), "开局时系统庄桌不接纳超上限玩家");
    }

    @Test
    void negativePlayerRemovedAtRoundStart() {
        // 场景：本局正常完成后账号转负 → 下一局开局时被移出（禁止参与新对局，§16.3）
        RoomView created = service.createRoom(user("u1"), false, 2); // u1 = 400（系统庄桌）
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));
        standAllHands("u1");
        standAllHands("u2");
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());

        // 模拟下一局开始前的资格状态：u1 正常（400）、u2 上局落败转负
        userDao.updateBalance("u1", 400);
        userDao.updateBalance("u2", -500);
        service.startRound(user("u1"));
        assertNull(service.roomOf("u1").seatOf("u2"), "负余额玩家不能参与新对局");
        assertEquals(1, service.roomOf("u1").seats().size());
    }

    // ------------------------------------------------------------------
    // 房间基础
    // ------------------------------------------------------------------

    @Test
    void createJoinLeaveAndRoomRules() {
        RoomView created = service.createRoom(user("u1"), false, 2);
        assertEquals("WAITING", created.status());
        assertEquals("u1", created.hostUid());
        assertEquals(1, created.seats().size());

        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 3);
        RoomView two = viewOf("u1");
        assertEquals(2, two.seats().size());
        assertEquals(3, two.seats().get(1).handCount());

        // 已在未结束房间再次加入/建房：恢复原房间（不重复入座、不新建），不再报错
        RoomView rejoined = service.joinRoom(user("u2"), created.roomId(),
                TableConfig.SeatRole.PLAYER, 2);
        assertEquals(created.roomId(), rejoined.roomId());
        RoomView ownRoom = service.createRoom(user("u2"), false, 2);
        assertEquals(created.roomId(), ownRoom.roomId());
        assertEquals(2, viewOf("u1").seats().size());

        service.leave(user("u1"));
        assertEquals("u2", viewOf("u2").hostUid());
        service.leave(user("u2"));
        assertNull(service.roomOf("u2"));
    }

    @Test
    void settledRoomNeverBlocksNextEntry() throws InterruptedException {
        // 人类庄桌（玩家 u4、庄家 u3、另一玩家 u1）打完一局 → SETTLED 进入结算保留期
        RoomView created = service.createRoom(user("u4"), true, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        service.joinRoom(user("u1"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u4"));
        standAllHands("u4");
        standAllHands("u1");
        finishHumanDealer("u3");
        Room settled = service.roomOf("u4");
        assertNotNull(settled);
        assertEquals(Room.Status.SETTLED, settled.status());

        // 结算保留期内：玩家主动建房 → 释放其在已结算房间的座位，直接开新房间
        userDao.updateBalance("u1", 400); // 上局结算可能改变余额；准入门禁与保留期是两回事
        RoomView fresh = service.createRoom(user("u1"), true, 2);
        assertEquals("WAITING", fresh.status());
        assertNotEquals(created.roomId(), fresh.roomId(), "必须新建房间而不是回到已结算房间");
        assertNull(settled.seatOf("u1"), "发起新入口动作时应释放已结算房间的座位");
        assertEquals(fresh.roomId(), service.roomOf("u1").roomId());

        // 人类庄（u3）同样不被保留期阻塞：加入新房间时释放原结算房间座位
        userDao.updateBalance("u3", 300);
        service.joinRoom(user("u3"), fresh.roomId(), TableConfig.SeatRole.DEALER, 0);
        assertNull(settled.seatOf("u3"));
        assertEquals(fresh.roomId(), service.roomOf("u3").roomId());
    }

    @Test
    void joinRejectsPlayingAndBadDealerSeats() {
        RoomView created = service.createRoom(user("u1"), true, 2);
        String roomId = created.roomId();

        RoomView noDealer = service.createRoom(user("u2"), false, 2);
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u3"), noDealer.roomId(), TableConfig.SeatRole.DEALER, 0));
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u4"), noDealer.roomId(), TableConfig.SeatRole.PLAYER, 99));

        // 庄家座位记录其真实账号余额（筹码属于账号，§16.3）
        service.joinRoom(user("u3"), roomId, TableConfig.SeatRole.DEALER, 0);
        assertEquals(300, viewOf("u3").seats().stream()
                .filter(s -> s.uid().equals("u3")).findFirst().orElseThrow().balance());

        service.startRound(user("u1"));
        assertEquals("PLAYING", viewOf("u1").status());
        assertThrows(GameRuleException.class, () ->
                service.joinRoom(user("u4"), roomId, TableConfig.SeatRole.PLAYER, 2));
        assertThrows(GameRuleException.class, () -> service.setHands(user("u1"), 5));
    }

    @Test
    void startRoundRequiresHostAndPlayer() {
        RoomView created = service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        assertThrows(GameRuleException.class, () -> service.startRound(user("u2")));
        service.leave(user("u2"));
        service.leave(user("u1"));
        assertThrows(GameRuleException.class, () -> service.startRound(user("u1")));
    }

    // ------------------------------------------------------------------
    // 对局与结算落库
    // ------------------------------------------------------------------

    @Test
    void fullRoundWithHumanDealerSettlesRealChips() {
        // u4（玩家 5000）+ u3（人类庄 300）开局：不预扣筹码
        RoomView created = service.createRoom(user("u4"), true, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        service.startRound(user("u4"));

        Room room = service.roomOf("u4");
        assertEquals(Room.Status.PLAYING, room.status());
        assertEquals("u3", room.engine().game().humanDealerId());
        // 开局不预扣：余额与账号一致（Jack 结算另计）
        long u4Engine = room.engine().game().players().get(0).balance();
        assertTrue(u4Engine >= 5000); // 不预扣；Jack 会 +400
        assertEquals(u4Engine, userDao.findByUid("u4").orElseThrow().balance());

        standAllHands("u4");
        assertEquals(GamePhase.DEALER_TURN, room.engine().game().phase());

        // 人类庄先揭暗牌再停牌
        service.dealerChoice(user("u3"), "STAND"); // 第一步：揭暗牌（choice 被忽略）
        if (room.status() == Room.Status.PLAYING) {
            service.dealerChoice(user("u3"), "STAND"); // 第二步：停牌 → 终局结算
        }
        assertEquals(Room.Status.SETTLED, room.status());

        // 庄家真实入账：庄家净盈亏 = −玩家净盈亏之和（筹码守恒）
        long net4 = userDao.findByUid("u4").orElseThrow().balance() - 5000;
        long dealerBefore = 300;
        long dealerNet = recordDao.listByUid("u3", 5).stream()
                .filter(r -> "DEALER".equals(r.role())).findFirst().orElseThrow().netProfit();
        assertEquals(-net4, dealerNet);
        assertEquals(dealerBefore + dealerNet, userDao.findByUid("u3").orElseThrow().balance());

        // 战绩各一条：玩家 + 庄家
        assertEquals(1, recordDao.listByUid("u4", 10).size());
        assertEquals("PLAYER", recordDao.listByUid("u4", 10).get(0).role());
    }

    @Test
    void jackSettlementPersistedImmediately() throws InterruptedException {
        // 每笔结算即时落库：Jack 在发牌阶段结算后，不开局完成也能读到最新余额
        RoomView created = service.createRoom(user("u4"), true, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        // 多次开局直至出现玩家 Jack（随机牌序），校验 DB 与引擎余额一致
        boolean sawJack = false;
        for (int round = 0; round < 8 && !sawJack; round++) {
            if (service.roomOf("u4").status() == Room.Status.PLAYING) {
                standAllHands("u4");
                finishHumanDealer("u3");
            }
            // 防御：任一账号接近负值会被下局门禁移出，提前停止
            if (userDao.findByUid("u4").orElseThrow().balance() < 200
                    || userDao.findByUid("u3").orElseThrow().balance() < 200) {
                break;
            }
            service.startRound(user("u4"));
            Game game = service.roomOf("u4").engine().game();
            sawJack = game.events().stream().anyMatch(e -> e instanceof HandSettled s
                    && s.outcome() == HandOutcome.JACK_WIN);
        }
        long engineBalance = service.roomOf("u4").engine().game().players().get(0).balance();
        assertEquals(engineBalance, userDao.findByUid("u4").orElseThrow().balance(),
                "逐笔落库：引擎余额与 DB 余额必须一致");
    }

    @Test
    void humanDealerCompareAction() throws InterruptedException {
        RoomView created = service.createRoom(user("u4"), true, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        // 随机牌序可能把某组发成 Jack（开局即结算退出操作）；重开直到两组均为普通手牌，
        // 保证"第三轮提前比点"发生在庄家暗牌揭示之前（任一组 Jack 会导致提前进入庄家回合）
        service.startRound(user("u4"));
        for (int i = 0; i < 10 && service.roomOf("u4").engine().game().allHands().stream()
                .filter(h -> h.ownerId().equals("u4"))
                .anyMatch(Hand::isDecided); i++) {
            finishHumanDealer("u3");
            service.startRound(user("u4"));
        }

        // 第三轮即可比点：玩家先停牌一组（排除开局即 Jack 的手牌），庄家未揭自己的暗牌就直接比点
        Game game = service.roomOf("u4").engine().game();
        String firstHand = game.allHands().stream()
                .filter(h -> h.ownerId().equals("u4") && !h.isDecided())
                .findFirst().orElseThrow().id();
        service.action(user("u4"), firstHand, "STAND");

        // 非庄家调用比点拒绝
        assertThrows(GameRuleException.class,
                () -> service.dealerCompare(user("u4"), "hand-u4-1"));

        service.dealerCompare(user("u3"), firstHand);
        assertThrows(GameRuleException.class,
                () -> service.dealerCompare(user("u3"), firstHand)); // 重复比点拒绝
        assertFalse(service.roomOf("u4").engine().game().dealer().isHoleRevealed(),
                "庄家比点不揭示自己的暗牌");

        // 其余手牌停牌 → 庄家揭暗牌 + 停牌 → 终局结算
        standAllHands("u4");
        finishHumanDealer("u3");
        assertEquals(Room.Status.SETTLED, service.roomOf("u4").status());
        long hand1Count = service.roomOf("u4").engine().game().events().stream()
                .filter(e -> e instanceof HandSettled s && s.handId().equals(firstHand))
                .count();
        assertEquals(1, hand1Count, "同一手牌只能结算一次");
    }

    // ------------------------------------------------------------------
    // 超时与断线
    // ------------------------------------------------------------------

    @Test
    void playerTimeoutIsScopedByDeadline() {
        service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), viewOf("u1").roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));

        Game game = service.roomOf("u1").engine().game();
        game.setPlayerDeadline("u2", System.currentTimeMillis() - 1000, 68_000); // 只有 u2 超时
        service.sweep();

        Game after = service.roomOf("u1").engine().game();
        assertTrue(after.events().stream().filter(OperationTimedOut.class::isInstance)
                .map(e -> ((OperationTimedOut) e).playerId())
                .allMatch("u2"::equals));
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u2"))
                .allMatch(h -> h.status() != HandStatus.PLAYING));
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u1"))
                .allMatch(h -> h.status() == HandStatus.PLAYING || h.status() == HandStatus.JACK));
        assertEquals(GamePhase.OPERATION, after.phase());
    }

    @Test
    void disconnectForcesStandImmediately() {
        service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), viewOf("u1").roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));

        // §12.2：断线瞬间，该玩家 PLAYING 手牌立即自动 STAND（无需等超时）
        service.onDisconnected("u2");
        Game after = service.roomOf("u1").engine().game();
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u2"))
                .allMatch(h -> h.status() != HandStatus.PLAYING || h.status() == HandStatus.JACK));
        // u1 未受影响
        assertTrue(after.allHands().stream()
                .filter(h -> h.ownerId().equals("u1"))
                .anyMatch(h -> h.status() == HandStatus.PLAYING));
        // 座位保留至本局结束
        assertNotNull(service.roomOf("u1").seatOf("u2"));
    }

    @Test
    void dealerDisconnectHandsOverToAi() {
        RoomView created = service.createRoom(user("u1"), true, 2);
        service.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        service.startRound(user("u1"));
        standAllHands("u1");
        assertEquals(GamePhase.DEALER_TURN, service.roomOf("u1").engine().game().phase());

        // §12.3：庄家断线立即由系统 AI 接管（截止时刻拨到当前），清扫线程推进
        service.onDisconnected("u3");
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());
    }

    @Test
    void offlineGraceKicksBetweenRoundsOnly() {
        service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), viewOf("u1").roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));

        // 对局中断线：座位保留（断线即停牌，由上一条用例覆盖；此处只看座位）
        service.onDisconnected("u2");
        service.sweep();
        assertNotNull(service.roomOf("u1").seatOf("u2"));

        // 打完这一局（u1 超时 + 庄家 AI 由 sweep 推进）
        Game game = service.roomOf("u1").engine().game();
        game.setPlayerDeadline("u1", System.currentTimeMillis() - 1000, 68_000);
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());

        // 结算后断线超 60s → 踢出
        Seat seat = service.roomOf("u1").seatOf("u2");
        assertNotNull(seat);
        seat.backdateOfflineMs(System.currentTimeMillis() - 61_000);
        service.sweep();
        assertNull(service.roomOf("u1").seatOf("u2"));

        // 重连恢复在线（宽限内）
        service.onDisconnected("u1");
        service.sweep();
        service.onConnected(user("u1"));
        assertTrue(service.roomOf("u1").seatOf("u1").isOnline());
    }

    @Test
    void reconnectSendsFullSnapshotWithoutExtraSettlement() {
        RoomView created = service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));
        standAllHands("u1");
        standAllHands("u2");
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());
        long balanceAfter = userDao.findByUid("u1").orElseThrow().balance();

        // 重连：快照补发，不产生任何新的结算或余额变化
        service.onDisconnected("u1");
        service.onConnected(user("u1"));
        assertEquals(balanceAfter, userDao.findByUid("u1").orElseThrow().balance());
        assertEquals(1, recordDao.listByUid("u1", 10).size(), "重连不得重复结算");
    }

    // ------------------------------------------------------------------
    // 房间生命周期（匹配房：每局独立 Room ID，结算保留窗口后销毁运行时）
    // ------------------------------------------------------------------

    @Test
    void matchedRoomDestroyedAfterRetentionWithHistoryKept() {
        // 快速匹配组桌（每局独立 Room ID，matched 标志）
        List<Seat> seats = List.of(
                new Seat("u1", "甲", TableConfig.SeatRole.PLAYER, 2, 400),
                new Seat("u2", "乙", TableConfig.SeatRole.PLAYER, 2, 350));
        Room room = service.createSystemRoom(new ArrayList<>(seats), false);
        assertTrue(room.isMatched());

        // 打完整局（全员停牌 → 系统庄 sweep 推进 → 结算）
        standAllHands("u1");
        standAllHands("u2");
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, room.status());

        // 结算记录已持久化（销毁运行时不影响历史）
        assertTrue(recordDao.listByUid("u1", 10).size() >= 1);
        long balanceAfter = userDao.findByUid("u1").orElseThrow().balance();

        // 保留窗口内：房间仍在（断线重连可恢复最终结果）
        assertNotNull(service.roomOf("u1"));

        // 窗口过后：运行时资源销毁（房间 + 成员索引），重复清理幂等
        room.backdateSettledMs(System.currentTimeMillis() - Room.SETTLED_RETENTION_MS - 1000);
        service.sweep();
        assertNull(service.roomOf("u1"), "匹配房运行时应被销毁");
        assertNull(service.roomOf("u2"));
        service.sweep();
        service.sweep();

        // 历史与余额不受销毁影响；重复清理不会重复结算
        assertEquals(balanceAfter, userDao.findByUid("u1").orElseThrow().balance());
        assertEquals(1, recordDao.listByUid("u1", 10).size(), "销毁不得重复结算");
    }

    @Test
    void privateRoomNotAutoDestroyed() {
        // 私人房（房主驱动多局）不由生命周期清扫销毁
        RoomView created = service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.startRound(user("u1"));
        standAllHands("u1");
        standAllHands("u2");
        finishDealerBySweep();
        assertEquals(Room.Status.SETTLED, service.roomOf("u1").status());
        assertFalse(service.roomOf("u1").isMatched());
        service.roomOf("u1").backdateSettledMs(System.currentTimeMillis() - Room.SETTLED_RETENTION_MS - 1000);
        service.sweep();
        assertNotNull(service.roomOf("u1"), "私人房不自动销毁");
    }

    @Test
    void balanceSyncPushedOnLeave() {
        // 退出房间即收到最新账号余额（balance.sync 信封；此处验证服务端路径不抛错且余额可读）
        RoomView created = service.createRoom(user("u1"), false, 2);
        service.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        service.leave(user("u2"));
        assertNull(service.roomOf("u2"), "退出后不在房间");
        assertEquals(350, userDao.findByUid("u2").orElseThrow().balance());
    }

    @Test
    void balanceSyncReachesDealerAndPlayersOnSettleAndLeave() throws InterruptedException {
        // 统一筹码同步链路：结算与退出都必须向玩家和庄家推送 DB 权威余额（玩家庄家同一机制）。
        RecordingRegistry recording = new RecordingRegistry();
        RoomService observed = new RoomService(userDao, recordDao, recording, new ObjectMapper(),
                new TransactionTemplate(new DataSourceTransactionManager(dataSource)));

        RoomView created = observed.createRoom(user("u4"), true, 2);
        observed.joinRoom(user("u3"), created.roomId(), TableConfig.SeatRole.DEALER, 0);
        observed.startRound(user("u4"));
        standAllHands(observed, "u4");
        finishHumanDealer(observed, "u4", "u3");
        assertEquals(Room.Status.SETTLED, observed.roomOf("u4").status());

        long u4Db = userDao.findByUid("u4").orElseThrow().balance();
        long u3Db = userDao.findByUid("u3").orElseThrow().balance();

        // 结算推送：庄家与玩家各收到至少一条 balance.sync，最后一条 = DB 权威值
        List<String> dealerSyncs = recording.balanceSyncs("u3");
        List<String> playerSyncs = recording.balanceSyncs("u4");
        assertFalse(dealerSyncs.isEmpty(), "庄家结算后必须收到余额同步");
        assertFalse(playerSyncs.isEmpty(), "玩家结算后必须收到余额同步");
        assertTrue(dealerSyncs.get(dealerSyncs.size() - 1).contains("\"balance\":" + u3Db),
                "庄家最后一条余额同步必须是 DB 权威值: " + dealerSyncs);
        assertTrue(playerSyncs.get(playerSyncs.size() - 1).contains("\"balance\":" + u4Db),
                "玩家最后一条余额同步必须是 DB 权威值: " + playerSyncs);

        // 庄家退出房间：不刷新页面也收到退出时刻的最新余额
        observed.leave(user("u3"));
        List<String> afterLeave = recording.balanceSyncs("u3");
        assertTrue(afterLeave.size() > dealerSyncs.size(), "退出必须再推送一次余额");
        assertTrue(afterLeave.get(afterLeave.size() - 1).contains("\"balance\":" + u3Db),
                "退出推送余额必须与 DB 一致: " + afterLeave);

        // 庄家快照冗余通道：game.view 的 dealer.accountBalance 对所有观察者可见且等于 DB 值
        // （与 room.view 座位余额同一公开口径；balance.sync 仍是统一推送机制）
        List<String> dealerViews = recording.sent.getOrDefault("u3", List.of()).stream()
                .filter(s -> s.contains("\"game.view\"")).toList();
        assertFalse(dealerViews.isEmpty());
        assertTrue(dealerViews.get(dealerViews.size() - 1)
                        .contains("\"accountBalance\":" + u3Db),
                "庄家观察者的 game.view 应携带账号余额: " + dealerViews.get(dealerViews.size() - 1));
        List<String> playerViews = recording.sent.getOrDefault("u4", List.of()).stream()
                .filter(s -> s.contains("\"game.view\"")).toList();
        assertFalse(playerViews.isEmpty());
        assertTrue(playerViews.get(playerViews.size() - 1)
                        .contains("\"accountBalance\":" + u3Db),
                "玩家观察者的 game.view 同样携带庄家账号余额（公开口径）");
    }

    @Test
    void midGameLeavePushesCurrentBalanceImmediately() {
        // 局内退出：立即推送退出时刻余额（此后结算变化仍逐笔推送），无需等本局结束或刷新页面。
        RecordingRegistry recording = new RecordingRegistry();
        RoomService observed = new RoomService(userDao, recordDao, recording, new ObjectMapper(),
                new TransactionTemplate(new DataSourceTransactionManager(dataSource)));
        RoomView created = observed.createRoom(user("u1"), false, 2);
        observed.joinRoom(user("u2"), created.roomId(), TableConfig.SeatRole.PLAYER, 2);
        observed.startRound(user("u1"));
        // 开局用真实洗牌：若随机开出玩家 Jack 会即时结算并推送余额（合法路径，见 persistBalanceEvents），
        // 故断言以“退出前的推送数”为基线，只要求退出时**恰好新增一条**权威值推送。
        int syncsBeforeLeave = recording.balanceSyncs("u2").size();

        userDao.updateBalance("u2", 12345); // 退出前账号余额被外部改变（如单人模式结算）
        observed.leave(user("u2"));
        List<String> syncs = recording.balanceSyncs("u2");
        assertEquals(syncsBeforeLeave + 1, syncs.size(), "局内退出应立即推送一次余额");
        assertTrue(syncs.get(syncs.size() - 1).contains("\"balance\":12345"), "推送的是 DB 权威值: " + syncs);
    }

    // ------------------------------------------------------------------
    // 辅助
    // ------------------------------------------------------------------

    /** 驱动清扫直到本局结束（含超时停牌、庄家 AI 步进，步进间隔 1.1s）。 */
    private void finishDealerBySweep() {
        int guard = 0;
        while (service.roomOf("u1") != null
                && service.roomOf("u1").status() == Room.Status.PLAYING
                && guard++ < 30) {
            service.sweep();
            try {
                Thread.sleep(1200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
    }

    /** 人类庄桌：反复提交 STAND 并等待，直到房间真正到达 SETTLED（第一步为揭暗牌）。 */
    private void finishHumanDealer(String dealerUid) throws InterruptedException {
        finishHumanDealer(service, "u4", dealerUid);
    }

    /** 同上，但作用于指定服务实例与玩家 uid（测试并行构造多个 RoomService 时使用）。 */
    private void finishHumanDealer(RoomService target, String playerUid, String dealerUid)
            throws InterruptedException {
        int guard = 0;
        while (target.roomOf(playerUid) != null
                && target.roomOf(playerUid).status() == Room.Status.PLAYING
                && guard++ < 20) {
            try {
                target.dealerChoice(user(dealerUid), "STAND");
            } catch (GameRuleException e) {
                // 超时接管或阶段变化的场景：交给清扫兜底
                target.sweep();
            }
            int wait = 0;
            while (target.roomOf(playerUid) != null
                    && target.roomOf(playerUid).status() == Room.Status.PLAYING
                    && wait++ < 30) {
                Thread.sleep(100);
                target.sweep();
            }
        }
    }

    private RoomView viewOf(String uid) {
        return service.roomViewOf(uid);
    }
}
