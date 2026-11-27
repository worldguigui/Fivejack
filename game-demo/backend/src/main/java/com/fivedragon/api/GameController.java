package com.fivedragon.api;

import java.util.Map;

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
 * 本地对局 HTTP API。只做参数搬运，不含任何游戏规则。
 */
@RestController
@RequestMapping("/api/game")
public class GameController {

    private final GameSessionService sessionService;

    public GameController(GameSessionService sessionService) {
        this.sessionService = sessionService;
    }

    /** 开局：选择手牌组数后一次性完成两轮发牌，返回开局事件流。 */
    @PostMapping("/start")
    public GameView start(@RequestBody(required = false) StartRequest request) {
        if (request == null) {
            return sessionService.start(null, null, null);
        }
        return sessionService.start(request.handCount(), request.baseBet(), request.operationSeconds());
    }

    /** 查询快照；since 参数用于增量拉取事件。 */
    @GetMapping("/state")
    public GameView state(@RequestParam(required = false) String viewer,
                          @RequestParam(defaultValue = "0") long since) {
        return sessionService.state(viewer, since);
    }

    /** 玩家操作：HIT / STAND。 */
    @PostMapping("/action")
    public GameView action(@RequestBody ActionRequest request) {
        return sessionService.performAction(null, request.handId(), request.type());
    }

    /** 手动驱动庄家走一步（服务端同时会自动步进）。 */
    @PostMapping("/dealer-action")
    public GameView dealerAction(@RequestParam(required = false) String viewer) {
        return sessionService.dealerAction(viewer);
    }

    /** 用上一次配置重开一局（筹码跨局累积）。 */
    @PostMapping("/restart")
    public GameView restart() {
        return sessionService.restart();
    }

    /**
     * 前端页面加载（刷新）时调用：允许下一次重新开始时回到初始筹码。
     * 不改变当前对局，只影响后续 restart 的起始余额。
     */
    @PostMapping("/fresh-load")
    public Map<String, Boolean> freshLoad() {
        sessionService.markFreshLoad();
        return Map.of("ok", true);
    }
}
