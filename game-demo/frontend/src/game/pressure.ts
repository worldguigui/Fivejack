import type { CardView, GameView } from './types'

/**
 * 倍率压迫层级：把倍率映射为 0~5 级的视觉/听觉压迫状态（§14.2）。
 *
 * | 层级 | 倍率 | 表现                                            |
 * | 0   | 1x  | 正常牌桌光照                                       |
 * | 1   | 2x  | 轻微压暗                                        |
 * | 2   | 4x  | 阴影加深                                        |
 * | 3   | 8x  | 明显压抑（烟雾/粒子、呼吸、低鸣）              |
 * | 4   | —   |（保留档，当前倍率表不产生）                        |
 * | 5   | 12x | 五小龙专属强调（金色气氛 + 仪式感，与红系压抑区分） |
 */
export function tierOf(multiplier: number): number {
  if (multiplier >= 12) return 5
  if (multiplier >= 8) return 3
  if (multiplier >= 4) return 2
  if (multiplier >= 2) return 1
  return 0
}

/**
 * 他人手牌的公开危险层级：只按公开张数推导（§dev.md 6.4——其他玩家可以看到危险状态，
 * 但不能看到隐藏信息）。5 张对他人一律为"高风险"（tier 3），不区分爆牌(8x)与五小龙(12x)。
 */
export function tierForKnownCards(cardCount: number): number {
  if (cardCount >= 5) return 3
  if (cardCount >= 4) return 2
  if (cardCount >= 3) return 1
  return 0
}

/**
 * 全局最高压迫层级（§音效系统·环境低鸣 hum 的唯一触发数据源）：
 * 取庄家与所有玩家手牌的最高倍率层级——**与当前选中的手牌无关**，
 * 全局环境视觉（跟随选中）与本层级（驱动 hum 音量/速率）两套状态各自独立。
 *
 * 他人倍率未公开的手牌按公开张数推导层级（与 {@link selectedStateOf} 同一降级规则，
 * 不泄露爆牌/五小龙等隐藏信息），保证练习/联机各客户端只依据合法可见状态得到触发结果。
 */
export function maxPressureTierOf(view: GameView): number {
  let max = tierOf(view.dealer.multiplier)
  const scan = (h: { multiplier: number | null; cards: CardView[] }) => {
    const t = h.multiplier !== null ? tierOf(h.multiplier) : tierForKnownCards(h.cards.length)
    if (t > max) max = t
  }
  for (const h of view.player?.hands ?? []) scan(h)
  for (const p of view.tablePlayers ?? []) {
    for (const h of p.hands) scan(h)
  }
  return max
}

/**
 * 结算反馈强度：按结算倍率调整表现强度（§14.3——胜利/失败的特效强度随倍率递增）。
 * 1x → 0.55；4x → 1.0；8x 及以上封顶 1。单人与联机共用同一公式，保证风格一致。
 */
export function settleIntensity(playerMultiplier: number): number {
  return Math.min(1, 0.4 + 0.15 * Math.max(1, playerMultiplier))
}

// ---------------------------------------------------------------------------
// 选中手牌视觉状态（三层视觉结构 · 第一层的唯一数据源）
// ---------------------------------------------------------------------------

/** 构成选中手牌视觉状态的最小字段（单机 HandDisplay 与联机 HandView 均具备）。 */
export interface HandVisualSource {
  id: string
  /** 倍率；他人未结算的 5 张手牌为 null（改用公开张数推导层级） */
  multiplier: number | null
  /** 服务端脱敏后的操作状态 */
  status: string
  /** 内部爆牌标记（仅本人/已结算可见） */
  busted: boolean | null
  settled: boolean
  result: { outcome: string } | null
  /** 公开可见张数（他人倍率隐藏时推导层级用；单机为全部张数） */
  cardCount?: number
}

/**
 * 选中手牌的完整视觉状态（§视觉状态系统）：
 * ① 选中手牌 ID ② 倍率等级 ③ 牌型状态 ④ 是否已结算 ⑤ 最终结算结果 。
 * 全部字段取自服务端快照/事件，禁止由 CSS 类名或动画进度反推游戏状态。
 * 当前环境视觉（第 ⑥ 项）由 {@link ambientOfSelected} 从该状态推导。
 */
export interface SelectedHandState {
  handId: string | null
  /** 倍率层级 tierOf(multiplier)，0..5；他人隐藏倍率时为公开张数层级 */
  tier: number
  /** 牌型状态：五小龙（12x 专属金色视觉语言，非普通 12x 红系压迫） */
  fiveDragon: boolean
  /** 牌型状态：Jack（发牌阶段即时结算的成功态） */
  jack: boolean
  /** 已爆牌但尚未正式比点（仅本人可见；局部异化，不等于失败结算） */
  busted: boolean
  /** 是否已经服务端正式结算 */
  settled: boolean
  /** 服务端确认的最终结果（未结算为 null） */
  outcome: 'WIN' | 'LOSE' | 'PUSH' | 'JACK_WIN' | null
}

/** 从任一端的快照手牌构建选中视觉状态；他人隐藏倍率时用公开张数层级替代。 */
export function selectedStateOf(
  hand: HandVisualSource | null | undefined,
): SelectedHandState {
  if (!hand) {
    return { handId: null, tier: 0, fiveDragon: false, jack: false, busted: false, settled: false, outcome: null }
  }
  const tier = hand.multiplier !== null
    ? tierOf(hand.multiplier)
    : tierForKnownCards(hand.cardCount ?? 0)
  return {
    handId: hand.id,
    tier,
    fiveDragon: hand.status === 'FIVE_DRAGON',
    jack: hand.status === 'JACK',
    busted: hand.busted === true,
    settled: hand.settled,
    outcome: (hand.result?.outcome as SelectedHandState['outcome']) ?? null,
  }
}

/**
 * 环境压迫等级（0..4，驱动 AmbientPressure 与 TableBackdrop）——
 * **跟随当前选中的那组手牌**，与其它手牌无关：
 *
 * - 无选中 → 0（正常环境）；
 * - 未结算：按该组倍率 1x/2x/4x/8x → 0/1/2/3；12x 五小龙进入专属压迫氛围（3），
 *   金色仪式语言由局部层（HandOmen tier 5）表达，不与红系压暗混淆；
 * - 爆牌未比点：环境保持压迫（按 8x 计 3），但不得提前进入失败结算表现；
 * - 已结算（服务端确认结果，不由客户端动画猜测）：
 *   胜/Jack → 0（由暗转亮的成功反馈）；平局 → 0（局部法阵中性反馈）；
 *   败 → 保留深色压迫（max(2, tier)，封顶 3），体现失败。
 *
 * 注意：outcome 一律是**观察者视角**的结果——服务端 HandView.result 是手牌
 * 拥有者（玩家）的结果，庄家观察者须经 {@link dealerOutcomeOf} 翻转后再传入。
 */
export function ambientOfSelected(sel: SelectedHandState): number {
  if (sel.handId === null) return 0
  if (sel.settled) {
    switch (sel.outcome) {
      case 'WIN':
      case 'JACK_WIN':
      case 'PUSH':
        return 0
      case 'LOSE':
        return Math.max(2, Math.min(sel.tier, 3))
      default:
        return 0
    }
  }
  if (sel.fiveDragon || sel.jack) return 3
  // 爆牌未结算 = 8x（tier 3）压迫；普通倍率 1/2/4/8 → 0/1/2/3
  return Math.min(sel.tier, 3)
}

/**
 * 手牌拥有者（玩家）的结算结果 → 庄家视角的结果。
 * 庄家与玩家对称支付：玩家胜 = 庄家负、玩家负 = 庄家胜、平局对双方都是平局、
 * Jack（固定 +400 由庄家支付）对庄家是失败。
 * 非庄家观察者查看他人手牌时保持拥有者视角（那是该手牌的公开事实）。
 */
export function dealerOutcomeOf(
  outcome: SelectedHandState['outcome'],
): SelectedHandState['outcome'] {
  switch (outcome) {
    case 'WIN':
    case 'JACK_WIN':
      return 'LOSE'
    case 'LOSE':
      return 'WIN'
    default:
      return outcome
  }
}
