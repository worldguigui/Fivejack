package com.fivedragon.game.card;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

/**
 * 牌堆：默认一副 54 张（含大小王，2026-11-27 确认王=0/10），
 * 可切换 52 张（不含王）。支持洗牌与抽牌。
 *
 * <p>牌堆耗尽时由调用方（引擎）决定重洗策略，Deck 本身只负责存取。</p>
 */
public final class Deck {

    private final Shuffler shuffler;
    private final boolean withJokers;
    private final Deque<Card> cards = new ArrayDeque<>();

    private Deck(Shuffler shuffler, boolean withJokers) {
        this.shuffler = shuffler;
        this.withJokers = withJokers;
    }

    /** 创建按规则组牌并洗好的牌堆。 */
    public static Deck standard(boolean withJokers, Shuffler shuffler) {
        Deck deck = new Deck(shuffler, withJokers);
        deck.reset();
        return deck;
    }

    /** 空牌堆（测试可用 {@link #push} 精确控制发牌顺序）。 */
    public static Deck empty(Shuffler shuffler) {
        return new Deck(shuffler, false);
    }

    /** 重置为一副新洗的牌（洗牌结果顺序即抽牌顺序）。 */
    public void reset() {
        cards.clear();
        List<Card> fresh = new ArrayList<>();
        for (Suit suit : Suit.values()) {
            if (suit == Suit.JOKER) {
                continue;
            }
            for (Rank rank : Rank.values()) {
                if (rank == Rank.JOKER_SMALL || rank == Rank.JOKER_BIG) {
                    continue;
                }
                fresh.add(new Card(suit, rank));
            }
        }
        if (withJokers) {
            fresh.add(new Card(Suit.JOKER, Rank.JOKER_SMALL));
            fresh.add(new Card(Suit.JOKER, Rank.JOKER_BIG));
        }
        for (Card card : shuffler.shuffle(fresh)) {
            cards.addLast(card);
        }
    }

    public Card draw() {
        if (cards.isEmpty()) {
            throw new IllegalStateException("牌堆为空，调用方需先重洗");
        }
        return cards.pollFirst();
    }

    /** 测试辅助：把牌压到牌堆顶（下一张 draw 抽到的牌）。 */
    public void push(Card card) {
        cards.addFirst(card);
    }

    public int remaining() {
        return cards.size();
    }

    public boolean isEmpty() {
        return cards.isEmpty();
    }
}
