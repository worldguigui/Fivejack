package com.fivedragon.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.db.DatabaseInitializer;
import com.fivedragon.db.GuestAuthService;
import com.fivedragon.db.RecordDao;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.online.RoomService;
import com.fivedragon.online.SessionRegistry;

/**
 * 单人模式（练习）负余额恢复机制测试：
 * 进入不受余额限制、进行中账号筹码不变、退出按公式补充（幂等）、
 * 并发退出只结算一次、补充后 PVP 资格联动。
 */
class PracticeExitTest {

    private SingleConnectionDataSource dataSource;
    private UserDao userDao;
    private GuestAuthService guestAuthService;
    private GameSessionService service;
    private RoomService roomService;
    private RecordDao recordDao;

    @BeforeEach
    void setUp() throws Exception {
        dataSource = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        new DatabaseInitializer(dataSource, "jdbc:sqlite::memory:").initialize();
        userDao = new UserDao(JdbcClient.create(dataSource));
        recordDao = new RecordDao(JdbcClient.create(dataSource));
        guestAuthService = new GuestAuthService(userDao);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        service = new GameSessionService(userDao, guestAuthService, tx);
        roomService = new RoomService(userDao, recordDao, new SessionRegistry(),
                new ObjectMapper(), tx);
        long now = System.currentTimeMillis();
        userDao.insert(new UserRecord("neg", "欠债人", -3000, "t-neg", now, now));
        userDao.insert(new UserRecord("deep", "深欠人", -10000, "t-deep", now, now));
        userDao.insert(new UserRecord("zero", "零余额", 0, "t-zero", now, now));
        userDao.insert(new UserRecord("pos", "有钱人", 3000, "t-pos", now, now));
    }

    @AfterEach
    void tearDown() {
        dataSource.destroy();
    }

    private String token(String uid) {
        return userDao.findByUid(uid).orElseThrow().token();
    }

    private long account(String uid) {
        return userDao.findByUid(uid).orElseThrow().balance();
    }

    /** 把单人模式游戏内筹码设为 remaining（模拟玩完后的状态）。 */
    private void setRemaining(String token, long remaining) {
        service.sessionOf(token).engine().game().players().get(0).setBalance(remaining);
    }

    // ------------------------------------------------------------------
    // 退出补充公式矩阵
    // ------------------------------------------------------------------

    @Test
    void exitReplenishFormulaMatrix() {
        record Case(String uid, long remaining, long expectedReplenish, long expectedFinal) {
        }
        List<Case> cases = List.of(
                new Case("neg", 2000, 2000, -1000),   // -3000 + 2000
                new Case("neg2", 8000, 5000, 2000),   // -3000 + min(8000,5000)
                new Case("neg3", -1000, 0, -3000),    // 剩余为负 → 补 0
                new Case("deep", 5000, 5000, -5000),  // -10000 + 5000
                new Case("zero", 5000, 0, 0),         // 账号余额 = 0 → 不补充
                new Case("pos", 8000, 0, 3000));      // 账号余额 > 0 → 不补充
        userDao.insert(new UserRecord("neg2", "欠债二", -3000, "t-neg2", System.currentTimeMillis(), System.currentTimeMillis()));
        userDao.insert(new UserRecord("neg3", "欠债三", -3000, "t-neg3", System.currentTimeMillis(), System.currentTimeMillis()));

        for (Case c : cases) {
            String t = token(c.uid());
            service.start(t, 2, 100L, null);
            setRemaining(t, c.remaining());
            var result = service.exitPractice(t);
            assertEquals(c.expectedReplenish(), result.replenished(),
                    () -> c.uid() + " 补充金额不符");
            assertEquals(c.expectedFinal(), result.balance(),
                    () -> c.uid() + " 最终余额不符");
            assertEquals(c.expectedFinal(), account(c.uid()),
                    () -> c.uid() + " DB 余额不符");
            // 会话已销毁（退出结算后不可重复使用）
            assertNull(service.sessionOf(t));
        }
    }

    @Test
    void exitWithZeroRemainingReplenishesNothing() {
        String t = token("neg");
        userDao.updateBalance("neg", -1000);
        service.start(t, 2, 100L, null);
        setRemaining(t, 0);
        var result = service.exitPractice(t);
        assertEquals(0, result.replenished());
        assertEquals(-1000, result.balance());
        assertEquals(-1000, account("neg"));
    }

    // ------------------------------------------------------------------
    // 进入规则与筹码独立性
    // ------------------------------------------------------------------

    @Test
    void anyBalanceCanEnterPractice() {
        for (String uid : List.of("neg", "zero", "pos")) {
            var view = service.start(token(uid), 2, 100L, null);
            assertNotNull(view);
            // 独立游戏内筹码从初始值开始（发牌阶段可能因 Jack 结算 +400），与账号余额无关
            assertTrue(view.player().balance() >= 5000, uid + " 进入单人模式的独立初始筹码");
        }
    }

    @Test
    void accountChipsUntouchedDuringPractice() {
        String t = token("neg");
        service.start(t, 2, 100L, null);
        // 真实玩几手（随机牌序，无论输赢）
        for (var hand : service.sessionOf(t).engine().game().allHands()) {
            if (hand.status() == HandStatus.PLAYING) {
                try {
                    service.performAction(t, null, hand.id(), "STAND");
                } catch (GameRuleException ignored) {
                    // 已自动结束（Jack）的手牌
                }
            }
        }
        assertEquals(-3000, account("neg"), "进行过程中账号筹码不得变化");
        // 结算后账号余额仍基于退出时最新余额（-3000）
        setRemaining(t, 5000);
        var result = service.exitPractice(t);
        assertEquals(5000, result.replenished());
        assertEquals(2000, result.balance());
    }

    @Test
    void replenishReadsLatestAccountBalanceNotSnapshot() {
        // 进入单人模式后账号余额被其他合法途径改变 → 退出按最新余额计算
        String t = token("neg");
        service.start(t, 2, 100L, null);
        userDao.updateBalance("neg", -200); // 进入后账号余额变化（如另一处结算）
        setRemaining(t, 500);
        var result = service.exitPractice(t);
        assertEquals(500, result.replenished());
        assertEquals(300, result.balance()); // -200 + 500
    }

    // ------------------------------------------------------------------
    // 幂等与并发
    // ------------------------------------------------------------------

    @Test
    void repeatedExitDoesNotReplenishTwice() {
        String t = token("neg");
        service.start(t, 2, 100L, null);
        setRemaining(t, 2000);
        var first = service.exitPractice(t);
        assertEquals(2000, first.replenished());
        assertEquals(-1000, first.balance());

        var second = service.exitPractice(t);
        assertEquals(0, second.replenished(), "重复退出不得重复补充");
        assertEquals(-1000, second.balance());
        assertEquals(-1000, account("neg"));
    }

    @Test
    void concurrentExitSettlesExactlyOnce() throws Exception {
        String t = token("neg");
        service.start(t, 2, 100L, null);
        setRemaining(t, 3000);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicReference<Long> r1 = new AtomicReference<>(-1L);
        AtomicReference<Long> r2 = new AtomicReference<>(-1L);
        Runnable call = () -> {
            try {
                start.await();
                var result = service.exitPractice(t);
                if (!r1.compareAndSet(-1L, result.replenished())) {
                    r2.set(result.replenished());
                }
            } catch (Exception ignored) {
                // ignored
            } finally {
                done.countDown();
            }
        };
        Thread t1 = new Thread(call);
        Thread t2 = new Thread(call);
        t1.start();
        t2.start();
        start.countDown();
        done.await();
        // 两个并发请求合计只结算一次：一个得到补充金额，另一个因幂等得到 0
        assertEquals(3000, r1.get() + r2.get(), "并发退出只允许结算一次");
        assertTrue(r1.get() == 0 || r2.get() == 0, "第二个请求必须命中幂等分支");
        assertEquals(-3000 + 3000, account("neg"));
    }

    // ------------------------------------------------------------------
    // PVP 资格联动
    // ------------------------------------------------------------------

    @Test
    void replenishedToNonNegativeCanJoinPvpAgain() {
        String t = token("neg"); // -3000
        service.start(t, 2, 100L, null);
        setRemaining(t, 5000);
        service.exitPractice(t);
        assertEquals(2000, account("neg"));
        // 负余额门禁解除：可以创建房间
        var room = roomService.createRoom(userDao.findByUid("neg").orElseThrow(), false, 2);
        assertNotNull(room);
    }

    @Test
    void stillNegativeAfterReplenishCannotJoinPvp() {
        String t = token("deep"); // -10000
        service.start(t, 2, 100L, null);
        setRemaining(t, 5000); // 补 5000 → 仍 -5000
        service.exitPractice(t);
        assertEquals(-5000, account("deep"));
        assertThrows(GameRuleException.class,
                () -> roomService.createRoom(userDao.findByUid("deep").orElseThrow(), false, 2));
    }

    @Test
    void sessionLifecycleUniquePerExit() {
        String t = token("neg");
        var view1 = service.start(t, 2, 100L, null);
        var view2 = service.start(t, 2, 100L, null);
        assertNotEquals(view1.gameId(), view2.gameId(), "每次开局独立对局 ID");
        service.exitPractice(t);
        assertNull(service.sessionOf(t), "退出后会话已销毁");
        // 退出后再次进入：全新会话（不复用上一局游戏内筹码）
        var view3 = service.start(t, 2, 100L, null);
        assertNotEquals(view2.gameId(), view3.gameId());
        // 新会话从初始筹码开始（发牌阶段可能因 Jack 结算 +400，不会复用上一局筹码）
        assertTrue(view3.player().balance() >= 5000, "新会话从初始筹码开始");
        var result = service.exitPractice(t);
        // 此时账号余额已被上一次退出恢复为 2000（≥0）→ 按规则不再补充
        assertEquals(0, result.replenished());
        assertEquals(2000, result.balance());
        assertEquals(2000, account("neg"));
    }
}
