package com.fivedragon.api;

import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fivedragon.api.dto.ActionRequest;
import com.fivedragon.api.dto.StartRequest;
import com.fivedragon.application.GameSessionService;
import com.fivedragon.application.view.GameView;

/**
 * 单人模式（练习）HTTP API。只做参数搬运，不含任何游戏规则。
 */
@RestController
@RequestMapping("/api/game")
public class GameController {

    private final GameSessionService sessionService;

    public GameController(GameSessionService sessionService) {
        this.sessionService = sessionService;
    }

    /** 开局：选择手牌组数后一次性完成两轮暗牌发牌，返回开局事件流。 */
    @PostMapping("/start")
    public GameView start(@RequestBody(required = false) StartRequest request) {
        if (request == null) {
            return sessionService.start(null, null, null, null);
        }
        return sessionService.start(request.token(), request.handCount(),
                request.baseBet(), request.operationSeconds());
    }

    /** 查询快照；since 参数用于增量拉取事件。未开局时返回 204（前端冷启动轮询降噪）。 */
    @GetMapping("/state")
    public ResponseEntity<?> state(@RequestParam(required = false) String token,
                                   @RequestParam(required = false) String viewer,
                                   @RequestParam(defaultValue = "0") long since) {
        if (!sessionService.hasSession(token)) {
            return ResponseEntity.noContent().build();
        }
        return ResponseEntity.ok(sessionService.state(token, viewer, since));
    }

    /** 玩家操作：HIT / STAND。 */
    @PostMapping("/action")
    public GameView action(@RequestBody ActionRequest request) {
        return sessionService.performAction(request.token(), null, request.handId(), request.type());
    }

    /** 手动驱动庄家走一步（服务端同时会自动步进）。 */
    @PostMapping("/dealer-action")
    public GameView dealerAction(@RequestParam(required = false) String token,
                                 @RequestParam(required = false) String viewer) {
        return sessionService.dealerAction(token, viewer);
    }

    /** 用上一次配置重开一局（游戏内筹码跨局累积）。 */
    @PostMapping("/restart")
    public GameView restart(@RequestParam(required = false) String token) {
        return sessionService.restart(token);
    }

    /**
     * 前端页面加载（刷新）时调用：允许下一次重新开始时回到初始游戏内筹码。
     */
    @PostMapping("/fresh-load")
    public Map<String, Boolean> freshLoad(@RequestParam(required = false) String token) {
        sessionService.markFreshLoad(token);
        return Map.of("ok", true);
    }

    /**
     * 退出单人模式：执行一次退出结算（幂等）。仅当退出时账号余额 &lt; 0 时，
     * 按 max(0, min(单人剩余筹码, 5000)) 在账号余额上补充。
     */
    @PostMapping("/practice/exit")
    public GameSessionService.ExitResult practiceExit(
            @RequestParam(required = false) String token) {
        return sessionService.exitPractice(token);
    }
}
