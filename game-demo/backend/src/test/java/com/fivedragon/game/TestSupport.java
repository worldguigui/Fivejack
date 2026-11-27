package com.fivedragon.game;

import java.util.ArrayList;
import java.util.List;

import com.fivedragon.game.card.Card;
import com.fivedragon.game.card.Rank;
import com.fivedragon.game.card.Shuffler;
import com.fivedragon.game.card.Suit;
import com.fivedragon.game.dealer.DealerAi;
import com.fivedragon.game.dealer.ThresholdDealerAi;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.action.GameEngine;
import com.fivedragon.game.action.StartConfig;
import com.fivedragon.game.player.Player;
import com.fivedragon.game.settlement.PayoutPolicy;
import com.fivedragon.game.state.Rules;

/**
 * 确定性测试支撑：通过自定义洗牌器精确控制发牌顺序。
 *
 * <p>开局发牌顺序（handCount=N）：
 * 庄家明牌 → hand-1 明牌 → … → hand-N 明牌 →
 * 庄家暗牌 → hand-1 暗牌 → … → hand-N 暗牌。
 * 之后的抽牌按 prefix 余下顺序、再按标准 52 张顺序补足。</p>
 */
public final class TestSupport {

    private TestSupport() {
    }

    public static Card card(Suit suit, Rank rank) {
        return new Card(suit, rank);
    }

    /** 把一张牌包装为已发的明牌（点数计算测试辅助）。 */
    public static com.fivedragon.game.hand.DealtCard dealt(Card card) {
        return new com.fivedragon.game.hand.DealtCard(card, true);
    }

    /** 以 prefix 为出牌顺序前缀的引擎（prefix 之外的牌按标准顺序补足）。 */
    public static GameEngine engine(Rules rules, DealerAi ai, Card... prefix) {
        List<Card> order = List.of(prefix);
        Shuffler shuffler = cards -> {
            List<Card> result = new ArrayList<>(order);
            for (Card c : cards) {
                if (!order.contains(c)) {
                    result.add(c);
                }
            }
            return result;
        };
        return new GameEngine(rules, shuffler, new PayoutPolicy(), ai, () -> 0L);
    }

    /** 默认规则 + 默认庄家 AI（阈值 17，不提前比点）。 */
    public static GameEngine engine(Card... prefix) {
        return engine(Rules.defaults(), new ThresholdDealerAi(), prefix);
    }

    public static List<GameEvent> start(GameEngine engine, int handCount) {
        return engine.startGame(new StartConfig(handCount, 100, 90, "测试玩家",
                GameEngine.STARTING_BALANCE));
    }

    public static <T extends GameEvent> List<T> of(List<GameEvent> events, Class<T> type) {
        List<T> result = new ArrayList<>();
        for (GameEvent event : events) {
            if (type.isInstance(event)) {
                result.add(type.cast(event));
            }
        }
        return result;
    }

    public static <T extends GameEvent> T first(List<? extends GameEvent> events, Class<T> type) {
        List<T> list = new ArrayList<>();
        for (GameEvent event : events) {
            if (type.isInstance(event)) {
                list.add(type.cast(event));
            }
        }
        if (list.isEmpty()) {
            throw new AssertionError("事件列表中没有 " + type.getSimpleName());
        }
        return list.get(0);
    }

    public static Player player(GameEngine engine) {
        return engine.game().players().get(0);
    }

    public static com.fivedragon.game.hand.Hand hand(GameEngine engine, String handId) {
        return player(engine).findHand(handId).orElseThrow();
    }
}
