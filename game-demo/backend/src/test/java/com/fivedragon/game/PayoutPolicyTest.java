package com.fivedragon.game;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fivedragon.game.settlement.PayoutPolicy;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * 收益口径策略（净利润口径，见 docs/OPEN_QUESTIONS.md 待确认事项）。
 */
class PayoutPolicyTest {

    private final PayoutPolicy policy = new PayoutPolicy();

    @Test
    @DisplayName("普通获胜：总返还 = 底注 + 底注×倍率")
    void winPayout() {
        assertEquals(200, policy.winPayout(100, 1), "未抽牌倍率 1 → 1:1");
        assertEquals(300, policy.winPayout(100, 2), "抽 1 次倍率 2");
        assertEquals(900, policy.winPayout(100, 8), "抽 3 次倍率 8");
        assertEquals(0, policy.winPayout(100, 1) - 100 - 100);
    }

    @Test
    @DisplayName("五小龙：总返还 = 底注 + 底注×倍率×3")
    void fiveDragonPayout() {
        assertEquals(700, policy.fiveDragonPayout(100, 2, 3));
        assertEquals(4900, policy.fiveDragonPayout(100, 16, 3));
    }

    @Test
    @DisplayName("平局退注，落败分文不返")
    void pushAndLose() {
        assertEquals(100, policy.pushPayout(100));
        assertEquals(0, policy.losePayout(100));
    }
}
