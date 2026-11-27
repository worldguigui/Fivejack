package com.fivedragon.application.view;

/**
 * 前端可见的一张牌。暗牌对无权观察者隐藏时 card 为 null（前端渲染牌背）。
 */
public record CardView(String suit, String rank, boolean faceUp) {
}
