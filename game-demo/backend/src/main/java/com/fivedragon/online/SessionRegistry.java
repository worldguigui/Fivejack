package com.fivedragon.online;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;

/**
 * 联机会话注册表：uid → WebSocket 会话（同一 uid 重连时新会话顶替旧会话）。
 */
@Component
public class SessionRegistry {

    private static final Logger log = LoggerFactory.getLogger(SessionRegistry.class);

    private final Map<String, WebSocketSession> sessions = new ConcurrentHashMap<>();

    public void register(String uid, WebSocketSession rawSession) {
        WebSocketSession decorated = new ConcurrentWebSocketSessionDecorator(rawSession, 2000, 512 * 1024);
        rawSession.getAttributes().put("uid", uid);
        WebSocketSession previous = sessions.put(uid, decorated);
        if (previous != null && previous.isOpen()) {
            try {
                previous.close(org.springframework.web.socket.CloseStatus.SERVICE_OVERLOAD
                        .withReason("该账号在其他窗口登录"));
            } catch (Exception e) {
                log.debug("关闭旧会话失败 uid={}", uid, e);
            }
        }
    }

    /** 仅当该会话仍是当前注册会话时移除（重连顶替后旧连接关闭不应误删）。 */
    public void unregister(String uid, WebSocketSession rawSession) {
        sessions.computeIfPresent(uid, (k, decorated) -> {
            WebSocketSession delegate = decorated;
            while (delegate instanceof
                    org.springframework.web.socket.handler.WebSocketSessionDecorator d) {
                delegate = d.getDelegate();
            }
            return delegate == rawSession ? null : decorated;
        });
    }

    public boolean isOnline(String uid) {
        WebSocketSession session = sessions.get(uid);
        return session != null && session.isOpen();
    }

    /**
     * 发送 JSON 文本。推送失败（发送锁超时/缓冲溢出等半开连接）时主动关闭会话：
     * 静默吞掉会让客户端停留在"看似在线却收不到推送"的状态，余额等权威值将一直
     * 陈旧到用户手动刷新；关闭后客户端自动重连，由 welcome 补发最新账号余额自愈。
     */
    public void send(String uid, String json) {
        WebSocketSession session = sessions.get(uid);
        if (session == null || !session.isOpen()) {
            return;
        }
        try {
            session.sendMessage(new TextMessage(json));
        } catch (Exception e) {
            log.debug("推送失败，关闭半开会话等待重连 uid={}", uid, e);
            try {
                session.close(org.springframework.web.socket.CloseStatus.SESSION_NOT_RELIABLE);
            } catch (Exception closeEx) {
                log.debug("关闭半开会话失败 uid={}", uid, closeEx);
            }
        }
    }
}
