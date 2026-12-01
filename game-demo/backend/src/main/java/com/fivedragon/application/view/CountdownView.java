package com.fivedragon.application.view;

/**
 * 第三轮操作倒计时（服务端为权威时钟；durationMs 为本次窗口总时长 60+4×组数）。
 */
public record CountdownView(
        long deadlineEpochMs,
        long remainingMs,
        long durationMs,
        boolean timedOut
) {
}
