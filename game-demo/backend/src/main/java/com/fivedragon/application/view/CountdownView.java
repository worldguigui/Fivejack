package com.fivedragon.application.view;

/**
 * 第三轮操作倒计时（服务端为权威时钟）。
 */
public record CountdownView(
        long deadlineEpochMs,
        long remainingMs,
        boolean timedOut
) {
}
