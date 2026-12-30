package com.fivedragon.application;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import com.fivedragon.application.view.GameView;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;
import com.fivedragon.db.GuestAuthService;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.StartConfig;
import com.fivedragon.game.card.RandomShuffler;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.settlement.PayoutPolicy;
import com.fivedragon.game.state.GamePhase;
import com.fivedragon.game.state.Rules;

/**
 * 应用层：管理单人模式（练习）会话、处理倒计时与超时、生成前端可见状态、退出结算。
 *
 * <p>每个账号一个独立会话（匿名演示共用一个匿名会话）。单人模式使用独立的游戏内筹码：
 * 进行过程中不修改账号筹码，进入也不受账号余额限制（负余额账号以此恢复 PVP 资格）。
 * 退出时执行一次退出结算（幂等）：读取<b>退出时</b>账号最新余额，仅当余额 &lt; 0 时
 * 补充 min(max(剩余筹码,0), 5000)。</p>
 *
 * <p>服务端负责超时自动停牌与庄家自动逐步行动，前端只负责回放事件。</p>
 */
@Service
public class GameSessionService {

    public static final String DEFAULT_VIEWER = GameEngine.HUMAN_PLAYER_ID;
    /** 匿名会话归属（无 token 的演示/脚本访问；不参与退出结算）。 */
    public static final String ANONYMOUS_UID = "anonymous";
    public static final long DEFAULT_BASE_BET = 100;
    public static final int DEALER_STEP_INTERVAL_MS = 1100;
    /** 单人模式退出补充的单次上限（§单人模式退出规则）。 */
    public static final long EXIT_REPLENISH_CAP = 5000;

    private final ScheduledExecutorService scheduler =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "game-timer");
                t.setDaemon(true);
                return t;
            });

    private final GameViewFactory viewFactory = new GameViewFactory();
    private final UserDao userDao;
    private final GuestAuthService guestAuthService;
    private final TransactionTemplate tx;
    /** 每个账号一个独立会话（含匿名会话）。 */
    private final Map<String, GameSession> sessions = new ConcurrentHashMap<>();

    public GameSessionService(UserDao userDao, GuestAuthService guestAuthService,
                              TransactionTemplate tx) {
        this.userDao = userDao;
        this.guestAuthService = guestAuthService;
        this.tx = tx;
    }

    /** 解析会话归属：token 有效时为账号 uid，否则匿名（演示脚本兼容）。 */
    private String resolveUid(String token) {
        if (token == null || token.isBlank()) {
            return ANONYMOUS_UID;
        }
        UserRecord user = guestAuthService.auth(token);
        return user != null ? user.uid() : ANONYMOUS_UID;
    }

    public synchronized GameView start(String token, Integer handCount, Long baseBet,
                                       Integer operationSeconds) {
        Rules rules = Rules.defaults();
        int hands = handCount == null ? 4 : handCount;
        long bet = baseBet == null ? DEFAULT_BASE_BET : baseBet;
        // 第三轮时长按 §16.4 公式：60 秒 + 4 秒×手牌组数（显式传参仅供测试覆盖）。
        int seconds = operationSeconds == null ? rules.operationSecondsFor(hands) : operationSeconds;
        StartConfig config = new StartConfig(hands, bet, seconds, "玩家", GameEngine.STARTING_BALANCE);
        String uid = resolveUid(token);
        return startWith(uid, config, GameEngine.STARTING_BALANCE);
    }

    /**
     * 用上一次的配置重开一局（"再来一局"）。
     * 默认延续上一局结束时<b>游戏内</b>余额；若期间刷新过页面，则从初始筹码重新开始。
     */
    public synchronized GameView restart(String token) {
        String uid = resolveUid(token);
        GameSession current = sessions.get(uid);
        StartConfig config = current != null && current.lastConfig() != null
                ? current.lastConfig()
                : new StartConfig(4, DEFAULT_BASE_BET,
                        Rules.defaults().operationSecondsFor(4), "玩家", GameEngine.STARTING_BALANCE);
        long startingBalance = GameEngine.STARTING_BALANCE;
        if (current != null && !current.isFreshRestartPending()
                && current.engine().game() != null
                && !current.engine().game().players().isEmpty()) {
            startingBalance = current.engine().game().players().get(0).balance();
        }
        return startWith(uid, config, startingBalance);
    }

    /** 前端页面加载（刷新）时调用：允许下一次重新开始时回到初始游戏内筹码。 */
    public synchronized void markFreshLoad(String token) {
        GameSession current = sessions.get(resolveUid(token));
        if (current != null) {
            current.markFreshRestartPending();
        }
    }

    public synchronized GameView state(String token, String viewerId, long sinceEventIndex) {
        GameSession current = requireSession(token);
        lazyTimeout(current);
        return viewFactory.toView(current.engine().game(),
                viewerOrDefault(viewerId), sinceEventIndex, System.currentTimeMillis());
    }

    public synchronized GameView performAction(String token, String viewerId, String handId,
                                               String actionType) {
        GameSession current = requireSession(token);
        lazyTimeout(current);
        List<GameEvent> produced = switch (actionType.toUpperCase()) {
            case "HIT" -> current.engine().playerHit(DEFAULT_VIEWER, handId);
            case "STAND" -> current.engine().playerStand(DEFAULT_VIEWER, handId);
            default -> throw new GameRuleException(GameRuleException.INVALID_ACTION,
                    "未知操作类型: " + actionType);
        };
        afterOperation(current);
        return buildView(current, viewerId, produced);
    }

    /** 手动驱动庄家走一步（也供前端在自动步进间隙补偿调用）。 */
    public synchronized GameView dealerAction(String token, String viewerId) {
        GameSession current = requireSession(token);
        GameEngine engine = current.engine();
        GameEngine.DealerStepResult result = engine.dealerStep();
        if (!result.dealerDone()) {
            scheduleNextDealerStep(current);
        } else {
            current.cancelTimers();
        }
        return buildView(current, viewerId, result.events());
    }

    /**
     * 退出单人模式：执行一次退出结算（同一会话幂等）。
     *
     * <p>读取<b>退出时</b>账号最新余额（非进入时快照）；仅当余额 &lt; 0 时补充
     * {@code max(0, min(剩余筹码, 5000))}，并在账号余额上累加。重复/并发退出不会重复补充。</p>
     *
     * @return 会话标识、补充金额与结算后的账号余额
     */
    public synchronized ExitResult exitPractice(String token) {
        UserRecord user = guestAuthService.auth(token);
        if (user == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "token 无效，请重新登录");
        }
        String uid = user.uid();
        GameSession session = sessions.get(uid);
        if (session == null) {
            // 没有进行中的单人会话：不补充，只返回账号当前余额
            long balance = currentAccountBalance(uid);
            return new ExitResult(null, 0, balance);
        }
        long replenished = 0;
        long balanceAfter;
        if (session.isSettled()) {
            // 幂等：同一会话只结算一次（断线重连/重复点击/并发请求）
            balanceAfter = currentAccountBalance(uid);
        } else {
            long remaining = session.engine().game().players().get(0).balance();
            long before = currentAccountBalance(uid); // 退出时账号最新余额（非进入时快照）
            replenished = before < 0
                    ? Math.max(0, Math.min(remaining, EXIT_REPLENISH_CAP))
                    : 0;
            balanceAfter = before + replenished;
            tx.executeWithoutResult(status -> userDao.updateBalance(uid, balanceAfter));
            session.markSettled();
        }
        // 会话结束：销毁运行时会话（历史已随 game_records 之外的账号余额持久化）
        sessions.remove(uid);
        session.cancelTimers();
        return new ExitResult(session.sessionId(), replenished, balanceAfter);
    }

    private long currentAccountBalance(String uid) {
        return userDao.findByUid(uid).map(UserRecord::balance).orElse(0L);
    }

    /** 退出结算结果。 */
    public record ExitResult(String sessionId, long replenished, long balance) {
    }

    // ------------------------------------------------------------------

    private GameView startWith(String uid, StartConfig config, long startingBalance) {
        GameSession old = sessions.remove(uid);
        if (old != null) {
            old.cancelTimers();
        }
        StartConfig effective = new StartConfig(config.handCount(), config.baseBet(),
                config.operationSeconds(), config.playerName(), startingBalance);
        DealerAi dealerAi = new ThresholdDealerAi();
        GameEngine engine = new GameEngine(Rules.defaults(), new RandomShuffler(),
                new PayoutPolicy(), dealerAi, System::currentTimeMillis);
        engine.startGame(effective);

        GameSession newSession = new GameSession(engine, uid);
        newSession.setLastConfig(effective);
        scheduleTimeout(newSession);
        sessions.put(uid, newSession);
        return viewFactory.toView(engine.game(), DEFAULT_VIEWER, 0, System.currentTimeMillis());
    }

    private void scheduleTimeout(GameSession current) {
        Long deadline = current.engine().game().operationDeadlineMs();
        if (deadline == null) {
            return;
        }
        long delay = Math.max(0, deadline - System.currentTimeMillis());
        current.setTimeoutFuture(scheduler.schedule(() -> onOperationTimeout(current), delay,
                TimeUnit.MILLISECONDS));
    }

    private void onOperationTimeout(GameSession current) {
        synchronized (this) {
            if (sessions.get(current.uid()) != current) {
                return;
            }
            List<GameEvent> produced = current.engine().forceOperationTimeout();
            if (!produced.isEmpty()) {
                scheduleNextDealerStep(current);
            }
        }
    }

    /** 庄家回合自动步进，保证前端只靠轮询也能看到完整庄家演出。 */
    private void afterOperation(GameSession current) {
        if (current.engine().game().phase() == GamePhase.DEALER_TURN) {
            scheduleNextDealerStep(current);
        }
    }

    private void scheduleNextDealerStep(GameSession current) {
        current.cancelTimers();
        current.setDealerStepFuture(scheduler.schedule(() -> {
            synchronized (this) {
                if (sessions.get(current.uid()) != current) {
                    return;
                }
                try {
                    GameEngine.DealerStepResult result = current.engine().dealerStep();
                    if (!result.dealerDone()) {
                        scheduleNextDealerStep(current);
                    }
                } catch (GameRuleException ignored) {
                    // 阶段已变化（例如手动 dealer-action 抢先执行），忽略。
                }
            }
        }, DEALER_STEP_INTERVAL_MS, TimeUnit.MILLISECONDS));
    }

    /** 惰性超时兜底：定时器之外，任何读/写状态调用都先检查是否已超时。 */
    private void lazyTimeout(GameSession current) {
        Long deadline = current.engine().game().operationDeadlineMs();
        if (current.engine().game().phase() == GamePhase.OPERATION
                && deadline != null && System.currentTimeMillis() >= deadline) {
            current.engine().forceOperationTimeout();
            scheduleNextDealerStep(current);
        }
    }

    private GameView buildView(GameSession current, String viewerId, List<GameEvent> produced) {
        // 事件已包含在完整事件流里；这里返回自游标之后的事件即可。
        return viewFactory.toView(current.engine().game(), viewerOrDefault(viewerId),
                current.engine().game().events().size() - produced.size(), System.currentTimeMillis());
    }

    private String viewerOrDefault(String viewerId) {
        return viewerId == null || viewerId.isBlank() ? DEFAULT_VIEWER : viewerId;
    }

    private GameSession requireSession(String token) {
        GameSession current = sessions.get(resolveUid(token));
        if (current == null || current.engine().game() == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "尚未开始对局，请先调用 /api/game/start");
        }
        return current;
    }

    /** 该账号是否存在进行中的单人会话（冷启动轮询降噪用：未开局时轮询返回 204 而非 400）。 */
    public synchronized boolean hasSession(String token) {
        GameSession current = sessions.get(resolveUid(token));
        return current != null && current.engine().game() != null;
    }

    /** 包内可见：测试取会话内部状态（游戏内筹码等）用。 */
    GameSession sessionOf(String token) {
        return sessions.get(resolveUid(token));
    }
}
