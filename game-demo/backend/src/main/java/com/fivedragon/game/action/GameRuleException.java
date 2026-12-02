package com.fivedragon.game.action;

/**
 * 规则违规 / 非法操作异常。应用层负责把它转换为友好的 HTTP 错误响应。
 */
public class GameRuleException extends RuntimeException {

    public static final String PHASE_NOT_ALLOWED = "PHASE_NOT_ALLOWED";
    public static final String HAND_NOT_ACTIVE = "HAND_NOT_ACTIVE";
    public static final String HAND_NOT_FOUND = "HAND_NOT_FOUND";
    public static final String INVALID_HAND_COUNT = "INVALID_HAND_COUNT";
    public static final String INVALID_ACTION = "INVALID_ACTION";
    public static final String GAME_FINISHED = "GAME_FINISHED";
    /** 账号余额为负：禁止参与任何新 PVP 对局（匹配/建房/入座）；= 0 放行（§16.3）。 */
    public static final String CHIPS_INSUFFICIENT_FOR_PVP = "CHIPS_INSUFFICIENT_FOR_PVP";

    private final String code;

    public GameRuleException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }
}
