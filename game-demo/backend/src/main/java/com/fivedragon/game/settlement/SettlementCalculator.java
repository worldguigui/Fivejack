package com.fivedragon.game.settlement;

import java.util.ArrayList;
import java.util.List;

import com.fivedragon.game.dealer.Dealer;
import com.fivedragon.game.hand.Hand;
import com.fivedragon.game.hand.HandStatus;
import com.fivedragon.game.state.Game;
import com.fivedragon.game.state.Rules;

/**
 * 结算计算器：严格按照 dev.md 4.5 与 2026-11-27 规则确认产出每组的结算结果。
 *
 * <p>本类只做纯计算，不做任何状态修改、不发事件；由引擎统一落账并产生事件。
 * 已结算（爆牌 / 提前比点）的牌组会被跳过，保证不重复结算。</p>
 *
 * <p>规则要点：</p>
 * <ul>
 *   <li>玩家五小龙：特殊正向收益，独立于庄家状态（庄家初始21/爆牌/五小龙都不能影响）；</li>
 *   <li>初始 21（玩家或庄家）无特殊结算，按普通点数参与比点；</li>
 *   <li>普通比点：点数大者胜；点数相同则<b>牌少者胜</b>；点数与牌数都相同退款。</li>
 * </ul>
 */
public final class SettlementCalculator {

    private final Rules rules;
    private final PayoutPolicy payoutPolicy;

    public SettlementCalculator(Rules rules, PayoutPolicy payoutPolicy) {
        this.rules = rules;
        this.payoutPolicy = payoutPolicy;
    }

    /** 对一局中所有未结算的手牌进行终局结算。 */
    public List<HandSettlement> settle(Game game) {
        List<HandSettlement> results = new ArrayList<>();
        for (Hand hand : game.allHands()) {
            if (hand.isSettled()) {
                continue;
            }
            results.add(settle(hand, game.dealer()));
        }
        return results;
    }

    /** 对单组手牌进行正常比点（终局结算 / 爆牌即时结算）。 */
    public HandSettlement settle(Hand hand, Dealer dealer) {
        return doSettle(hand, dealer, false);
    }

    /** 对单组手牌立即比点（第三轮庄家提前比点场景，暗牌信息仅服务端可见）。 */
    public HandSettlement settleEarly(Hand hand, Dealer dealer) {
        return doSettle(hand, dealer, true);
    }

    private HandSettlement doSettle(Hand hand, Dealer dealer, boolean early) {
        long bet = hand.bet();
        int multiplier = hand.multiplier();

        // —— JACK（黑杰克）：玩家初始两张 21 点，直接四倍收益（通常在发牌后已即时结算，这里兜底）。
        if (hand.status() == HandStatus.JACK) {
            long payout = payoutPolicy.jackPayout(bet, rules.jackMultiplier());
            return new HandSettlement(hand.id(), HandOutcome.JACK_WIN, multiplier, bet,
                    payout, payout - bet, early, "JACK：初始两张 21 点，四倍收益");
        }

        // —— 爆牌：损失 底注×倍率（2026-11-27 确认，通常在爆牌瞬间已结算，这里兜底）。
        if (hand.status() == HandStatus.BUSTED) {
            long payout = payoutPolicy.bustPayout(bet, multiplier);
            return new HandSettlement(hand.id(), HandOutcome.BUST_LOSS, multiplier, bet,
                    payout, payout - bet, early, "爆牌，损失 底注×" + multiplier);
        }

        // —— 玩家五小龙：特殊正向收益，独立于庄家状态，
        //    庄家（爆牌 / 五小龙 / 初始21）都不能从玩家五小龙获取收益。
        if (hand.status() == HandStatus.FIVE_DRAGON) {
            long payout = payoutPolicy.fiveDragonPayout(bet, multiplier, rules.fiveDragonBonusMultiplier());
            return new HandSettlement(hand.id(), HandOutcome.FIVE_DRAGON_WIN, multiplier, bet,
                    payout, payout - bet, early,
                    "五小龙：五张牌 " + hand.totalPoints(rules) + " 点，特殊正向收益");
        }

        // —— 以下为普通牌组（ACTIVE 超时自动停牌 或 STOOD），与庄家普通点数比较。
        int dealerPoints = dealer.hand().totalPoints(rules);
        int handPoints = hand.totalPoints(rules);

        // 庄家后续爆牌：所有普通牌组获得正向收益。
        if (dealer.isBusted()) {
            long payout = payoutPolicy.winPayout(bet, multiplier);
            return new HandSettlement(hand.id(), HandOutcome.WIN, multiplier, bet,
                    payout, payout - bet, early, "庄家爆牌（" + dealerPoints + " 点）");
        }

        // 普通点数比较：点数大者胜；点数相同，牌少者胜；都相同退款。
        if (handPoints != dealerPoints) {
            if (handPoints > dealerPoints) {
                long payout = payoutPolicy.winPayout(bet, multiplier);
                return new HandSettlement(hand.id(), HandOutcome.WIN, multiplier, bet,
                        payout, payout - bet, early, handPoints + " 点胜 " + dealerPoints + " 点");
            }
            return new HandSettlement(hand.id(), HandOutcome.LOSE, multiplier, bet,
                    payoutPolicy.losePayout(bet), -bet, early,
                    handPoints + " 点负 " + dealerPoints + " 点");
        }

        int handCards = hand.cardCount();
        int dealerCards = dealer.hand().cardCount();
        if (handCards != dealerCards) {
            if (handCards < dealerCards) {
                long payout = payoutPolicy.winPayout(bet, multiplier);
                return new HandSettlement(hand.id(), HandOutcome.WIN, multiplier, bet,
                        payout, payout - bet, early,
                        "同 " + handPoints + " 点，牌少者胜（" + handCards + " 张 vs " + dealerCards + " 张）");
            }
            return new HandSettlement(hand.id(), HandOutcome.LOSE, multiplier, bet,
                    payoutPolicy.losePayout(bet), -bet, early,
                    "同 " + handPoints + " 点，牌少者胜（" + dealerCards + " 张 vs " + handCards + " 张）");
        }

        // 点数与牌数都相同：退款。
        return new HandSettlement(hand.id(), HandOutcome.PUSH, multiplier, bet,
                payoutPolicy.pushPayout(bet), 0, early,
                handPoints + " 点 " + handCards + " 张平局退款");
    }
}
