package com.fivedragon.game.card;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * 基于随机源的洗牌器，供正式对局使用。
 */
public final class RandomShuffler implements Shuffler {

    private final Random random;

    public RandomShuffler() {
        this(new SecureRandom());
    }

    public RandomShuffler(Random random) {
        this.random = random;
    }

    @Override
    public List<Card> shuffle(List<Card> cards) {
        List<Card> copy = new ArrayList<>(cards);
        Collections.shuffle(copy, random);
        return copy;
    }
}
