package com.fivedragon.online;

import java.io.IOException;
import java.net.URI;
import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.util.UriComponentsBuilder;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fivedragon.db.GuestAuthService;
import com.fivedragon.db.UserRecord;
import com.fivedragon.game.action.GameRuleException;
import com.fivedragon.game.action.TableConfig;

/**
 * 联机 WebSocket 入口：/ws?token=xxx。
 *
 * <p>协议为 {type, data} 信封。连接建立时以 token 鉴权并发送 welcome；
 * 之后按 type 分发到房间/匹配服务。规则类异常转为 error 推送，不中断连接。</p>
 */
@Component
public class OnlineWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(OnlineWebSocketHandler.class);

    private final GuestAuthService guestAuthService;
    private final RoomService roomService;
    private final MatchmakingService matchmakingService;
    private final SessionRegistry registry;
    private final ObjectMapper mapper;

    public OnlineWebSocketHandler(GuestAuthService guestAuthService, RoomService roomService,
                                  MatchmakingService matchmakingService, SessionRegistry registry,
                                  ObjectMapper mapper) {
        this.guestAuthService = guestAuthService;
        this.roomService = roomService;
        this.matchmakingService = matchmakingService;
        this.registry = registry;
        this.mapper = mapper;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        String token = queryParam(session, "token");
        UserRecord user = token == null ? null : guestAuthService.auth(token);
        if (user == null) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("token 无效，请重新登录"));
            return;
        }
        registry.register(user.uid(), session);
        session.getAttributes().put("user", user);
        session.getAttributes().put("token", token);
        send(session, "welcome", Map.of("uid", user.uid(), "nickname", user.nickname(),
                "balance", user.balance()));
        roomService.onConnected(user); // 在房间内则恢复在线并补发快照（断线重连入口）
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        Object uid = session.getAttributes().get("uid");
        if (uid == null) {
            return; // 鉴权失败就关闭的连接，从未注册
        }
        registry.unregister((String) uid, session);
        roomService.onDisconnected((String) uid);
        matchmakingService.onDisconnected((String) uid);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        Object uidAttr = session.getAttributes().get("uid");
        Object userAttr = session.getAttributes().get("user");
        if (uidAttr == null || !(userAttr instanceof UserRecord user)) {
            return;
        }
        JsonNode root;
        try {
            root = mapper.readTree(message.getPayload());
        } catch (Exception e) {
            send(session, "error", Map.of("code", "INVALID_ACTION", "message", "消息不是合法 JSON"));
            return;
        }
        // 鉴权失败（账号被删等极端情况）只报错不断线，避免前端丢失现场。
        if (user == null) {
            send(session, "error", Map.of("code", "GAME_FINISHED", "message", "token 无效，请重新登录"));
            return;
        }
        String type = root.path("type").asText("");
        JsonNode data = root.path("data");
        try {
            dispatch(user, session, type, data);
        } catch (GameRuleException | IllegalArgumentException e) {
            String code = e instanceof GameRuleException re ? re.code() : "INVALID_ACTION";
            send(session, "error", Map.of("code", code,
                    "message", String.valueOf(e.getMessage())));
            // 负筹码准入拒绝：随错误附送 DB 权威余额，客户端即时刷新筹码显示
            // （页面打开后余额可能已变化，前端展示值不可信）。
            if (GameRuleException.CHIPS_INSUFFICIENT_FOR_PVP.equals(code)) {
                UserRecord fresh = guestAuthService.auth(tokenOf(session));
                if (fresh != null) {
                    send(session, "balance.sync", Map.of("balance", fresh.balance()));
                }
            }
        } catch (Exception e) {
            log.error("处理消息异常 uid={} type={}", user.uid(), type, e);
            send(session, "error", Map.of("code", "INVALID_ACTION", "message", "服务器处理失败"));
        }
    }

    /** 连接建立时记录的登录 token（余额重读用）。 */
    private String tokenOf(WebSocketSession session) {
        Object token = session.getAttributes().get("token");
        return token instanceof String s ? s : null;
    }

    private void dispatch(UserRecord user, WebSocketSession session, String type, JsonNode data) {
        switch (type) {
            case "ping" -> send(session, "pong", Map.of("t", System.currentTimeMillis()));
            case "room.create" -> roomService.createRoom(user,
                    data.path("allowHumanDealer").asBoolean(false),
                    data.path("handCount").asInt(2));
            case "room.join" -> roomService.joinRoom(user, data.path("roomId").asText(""),
                    parseRole(data.path("role").asText("PLAYER")),
                    data.path("handCount").asInt(2));
            case "room.leave" -> roomService.leave(user);
            case "room.setHands" -> roomService.setHands(user, data.path("handCount").asInt(2));
            case "room.start" -> roomService.startRound(user);
            case "match.join" -> matchmakingService.join(user,
                    parseRole(data.path("role").asText("PLAYER")),
                    data.path("handCount").asInt(2));
            case "match.cancel" -> matchmakingService.cancel(user.uid());
            case "action.hit" -> roomService.action(user, data.path("handId").asText(""), "HIT");
            case "action.stand" -> roomService.action(user, data.path("handId").asText(""), "STAND");
            case "action.dealer" -> roomService.dealerChoice(user, data.path("choice").asText(""));
            case "action.compare" -> roomService.dealerCompare(user, data.path("handId").asText(""));
            default -> throw new GameRuleException(GameRuleException.INVALID_ACTION,
                    "未知消息类型: " + type);
        }
    }

    private TableConfig.SeatRole parseRole(String role) {
        return "DEALER".equalsIgnoreCase(role) ? TableConfig.SeatRole.DEALER
                : TableConfig.SeatRole.PLAYER;
    }

    private String queryParam(WebSocketSession session, String name) {
        URI uri = session.getUri();
        if (uri == null) {
            return null;
        }
        return UriComponentsBuilder.fromUri(uri).build().getQueryParams().getFirst(name);
    }

    private void send(WebSocketSession session, String type, Object data) {
        try {
            session.sendMessage(new TextMessage(
                    mapper.writeValueAsString(new RoomService.Envelope(type, data))));
        } catch (Exception e) {
            log.debug("发送失败 type={}", type, e);
        }
    }
}
