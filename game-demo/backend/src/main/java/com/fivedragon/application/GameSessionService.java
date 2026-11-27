package com.fivedragon.application;

import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.springframework.stereotype.Service;

import com.fivedragon.application.view.GameView;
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
 * 应用层：管理当前 Demo 游戏实例、处理倒计时与超时、生成前端可见状态。
 *
 * <p>单机 Demo 只维护一个活动会话；重新开局即替换会话。
 * 服务端负责超时自动停牌与庄家自动逐步行动，前端只负责回放事件。</p>
 */
@Service
public class GameSessionService {

    public static final String DEFAULT_VIEWER = GameEngine.HUMAN_PLAYER_ID;
    public static final long DEFAULT_BASE_BET = 100;
    public static final int DEALER_STEP_INTERVAL_MS = 1100;

    private final ScheduledExecutorService scheduler =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "game-timer");
                t.setDaemon(true);
                return t;
            });

    private final GameViewFactory viewFactory = new GameViewFactory();

    private volatile GameSession session;
    private volatile StartConfig lastConfig;
    /**
     * 页面刷新标记：前端冷启动时置位。置位后下一次“再来一局”从初始筹码开始
     * （刷新界面允许重新开始），否则延续上一局结束时的余额（筹码跨局累积）。
     */
    private volatile boolean freshLoad = false;

    public synchronized GameView start(Integer handCount, Long baseBet, Integer operationSeconds) {
        Rules rules = Rules.defaults();
        int hands = handCount == null ? 4 : handCount;
        long bet = baseBet == null ? DEFAULT_BASE_BET : baseBet;
        int seconds = operationSeconds == null ? rules.operationBaseSeconds() : operationSeconds;
        StartConfig config = new StartConfig(hands, bet, seconds, "玩家", GameEngine.STARTING_BALANCE);
        freshLoad = false;
        return startWith(config, GameEngine.STARTING_BALANCE);
    }

    /**
     * 用上一次的配置重开一局（“再来一局”）。
     * 默认延续上一局结束时的余额；若期间刷新过页面，则从初始筹码重新开始。
     */
    public synchronized GameView restart() {
        StartConfig config = lastConfig != null ? lastConfig
                : new StartConfig(4, DEFAULT_BASE_BET, Rules.defaults().operationBaseSeconds(), "玩家",
                        GameEngine.STARTING_BALANCE);
        long startingBalance = GameEngine.STARTING_BALANCE;
        if (!freshLoad) {
            GameSession current = session;
            if (current != null && current.engine().game() != null
                    && !current.engine().game().players().isEmpty()) {
                startingBalance = current.engine().game().players().get(0).balance();
            }
        }
        freshLoad = false;
        return startWith(config, startingBalance);
    }

    /** 前端页面加载（刷新）时调用：允许下一次重新开始时回到初始筹码。 */
    public synchronized void markFreshLoad() {
        freshLoad = true;
    }

    public synchronized GameView state(String viewerId, long sinceEventIndex) {
        GameSession current = requireSession();
        lazyTimeout(current);
        return viewFactory.toView(current.engine().game(),
                viewerOrDefault(viewerId), sinceEventIndex, System.currentTimeMillis());
    }

    public synchronized GameView performAction(String viewerId, String handId, String actionType) {
        GameSession current = requireSession();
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
    public synchronized GameView dealerAction(String viewerId) {
        GameSession current = requireSession();
        GameEngine engine = current.engine();
        GameEngine.DealerStepResult result = engine.dealerStep();
        if (!result.dealerDone()) {
            scheduleNextDealerStep(current);
        } else {
            current.cancelTimers();
        }
        return buildView(current, viewerId, result.events());
    }

    // ------------------------------------------------------------------

    private GameView startWith(StartConfig config, long startingBalance) {
        if (session != null) {
            session.cancelTimers();
        }
        StartConfig effective = new StartConfig(config.handCount(), config.baseBet(),
                config.operationSeconds(), config.playerName(), startingBalance);
        DealerAi dealerAi = new ThresholdDealerAi();
        GameEngine engine = new GameEngine(Rules.defaults(), new RandomShuffler(),
                new PayoutPolicy(), dealerAi, System::currentTimeMillis);
        engine.startGame(effective);
        this.lastConfig = effective;

        GameSession newSession = new GameSession(engine);
        scheduleTimeout(newSession);
        this.session = newSession;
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
            if (this.session != current) {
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
                if (this.session != current) {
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
        GameView view = viewFactory.toView(current.engine().game(), viewerOrDefault(viewerId),
                current.engine().game().events().size() - produced.size(), System.currentTimeMillis());
        return view;
    }

    private String viewerOrDefault(String viewerId) {
        return viewerId == null || viewerId.isBlank() ? DEFAULT_VIEWER : viewerId;
    }

    private GameSession requireSession() {
        GameSession current = session;
        if (current == null || current.engine().game() == null) {
            throw new GameRuleException(GameRuleException.GAME_FINISHED, "尚未开始对局，请先调用 /api/game/start");
        }
        return current;
    }
}
