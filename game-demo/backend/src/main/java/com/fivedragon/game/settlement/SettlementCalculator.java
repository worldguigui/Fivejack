package com.fivedragon.game.settlement;

import java.util.ArrayList;
import java.util.List;

import com.fivedragon.game.dealer.Dealer;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.Rules;

/**
 * 结算计算器：严格按照 GAME_DESIGN.md §7 比点规则与 §8 结算公式产出每组的结算结果。
 *
 * <p>本类只做纯计算，不做任何状态修改、不发事件；由引擎统一落账并产生事件。
 * 已结算（Jack / 提前比点）的牌组会被跳过，保证不重复结算。</p>
 *
 * <p>规则要点：</p>
 * <ul>
 *   <li>玩家 Jack：固定 +400，不乘庄家倍率，不参与普通比点；</li>
 *   <li>庄家 Jack：以 21 点参与正常比较；</li>
 *   <li>五小龙：12x，走普通比点（胜普通未爆牌与爆牌、五龙对五龙平局）；</li>
 *   <li>爆牌：比点最低；双方爆牌平局；爆牌保留倍率（5 张爆 8x）参与公式；</li>
 *   <li>普通比点：点数大者胜；点数相同牌少者胜；均同平局。</li>
 * </ul>
 */
public final class SettlementCalculator {

    private final Rules rules;
    private final PayoutPolicy payoutPolicy;

    public SettlementCalculator(Rules rules, PayoutPolicy payoutPolicy) {
        this.rules = rules;
        this.payoutPolicy = payoutPolicy;
    }

    /** 对一局中所有未结算的手牌进行终局结算（庄家停牌/爆牌/五小龙后调用）。 */
    public List<HandSettlement> settle(Game game) {
        List<HandSettlement> results = new ArrayList<>();
        for (Hand hand : game.allHands()) {
            if (hand.isSettled()) {
                continue;
            }
            results.add(compare(hand, game.dealer()));
        }
        return results;
    }

    /** 对单组手牌立即比点（第四轮庄家提前比点：揭玩家暗牌并当场锁定）。 */
    public HandSettlement compareEarly(Hand hand, Dealer dealer) {
        return compare(hand, dealer);
    }

    private HandSettlement compare(Hand hand, Dealer dealer) {
        int dealerMultiplier = dealer.hand().multiplier();

        // —— 玩家 Jack：固定 +400，庄家对称 −400（系统庄不入账由应用层处理）。
        if (hand.status() == HandStatus.JACK) {
            long amount = payoutPolicy.jackAmount(rules);
            return new HandSettlement(hand.id(), HandOutcome.JACK_WIN, hand.multiplier(),
                    dealerMultiplier, amount, amount, -amount, false, "Jack：初始两张 21 点，固定收益 " + amount);
        }

        boolean handFiveDragon = hand.status() == HandStatus.FIVE_DRAGON;
        boolean handBust = rules.isBust(hand.totalPoints(rules));
        boolean dealerFiveDragon = dealer.isFiveDragon();
        boolean dealerBust = dealer.isBusted();
        int handPoints = hand.totalPoints(rules);
        int dealerPoints = dealer.hand().totalPoints(rules);

        // —— 五小龙层级（§7.3）：五龙 > 普通未爆牌；五龙 vs 五龙 平局；五龙 > 爆牌。
        if (handFiveDragon && dealerFiveDragon) {
            return push(hand, dealerMultiplier, "双方五小龙，平局");
        }
        if (handFiveDragon) {
            return twoSided(hand, hand.multiplier(), dealerMultiplier, HandOutcome.WIN,
                    "五小龙（" + handPoints + " 点）胜 " + describe(dealerFiveDragon, dealerBust, dealerPoints));
        }
        if (dealerFiveDragon) {
            return twoSided(hand, hand.multiplier(), dealerMultiplier, HandOutcome.LOSE,
                    describe(handFiveDragon, handBust, handPoints) + " 负庄家五小龙（" + dealerPoints + " 点）");
        }

        // —— 爆牌层级（§7.4）：爆牌最低；双方爆牌平局。
        if (handBust && dealerBust) {
            return push(hand, dealerMultiplier, "双方爆牌，平局");
        }
        if (handBust) {
            return twoSided(hand, hand.multiplier(), dealerMultiplier, HandOutcome.LOSE,
                    "爆牌（" + handPoints + " 点）负庄家 " + dealerPoints + " 点");
        }
        if (dealerBust) {
            return twoSided(hand, hand.multiplier(), dealerMultiplier, HandOutcome.WIN,
                    handPoints + " 点胜庄家爆牌（" + dealerPoints + " 点）");
        }

        // —— 普通比点：点数大者胜；点数相同牌少者胜；均同平局（§7.2）。
        if (handPoints != dealerPoints) {
            HandOutcome outcome = handPoints > dealerPoints ? HandOutcome.WIN : HandOutcome.LOSE;
            return twoSided(hand, hand.multiplier(), dealerMultiplier, outcome,
                    handPoints + " 点 vs 庄家 " + dealerPoints + " 点");
        }
        int handCards = hand.cardCount();
        int dealerCards = dealer.hand().cardCount();
        if (handCards != dealerCards) {
            HandOutcome outcome = handCards < dealerCards ? HandOutcome.WIN : HandOutcome.LOSE;
            return twoSided(hand, hand.multiplier(), dealerMultiplier, outcome,
                    "同 " + handPoints + " 点，牌少者胜（" + handCards + " 张 vs " + dealerCards + " 张）");
        }
        return push(hand, dealerMultiplier,
                handPoints + " 点 " + handCards + " 张，点数牌数均同，平局");
    }

    private HandSettlement twoSided(Hand hand, int playerMultiplier, int dealerMultiplier,
                                    HandOutcome outcome, String note) {
        long amount = payoutPolicy.amount(rules, playerMultiplier, dealerMultiplier);
        long playerDelta = outcome == HandOutcome.WIN ? amount : -amount;
        return new HandSettlement(hand.id(), outcome, playerMultiplier, dealerMultiplier,
                amount, playerDelta, -playerDelta, false, note);
    }

    private HandSettlement push(Hand hand, int dealerMultiplier, String note) {
        return new HandSettlement(hand.id(), HandOutcome.PUSH, hand.multiplier(), dealerMultiplier,
                0, 0, 0, false, note);
    }

    private String describe(boolean fiveDragon, boolean bust, int points) {
        if (fiveDragon) {
            return "五小龙（" + points + " 点）";
        }
        return bust ? "爆牌（" + points + " 点）" : points + " 点";
    }
}
