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

/** 压迫层的粒子发射速率（每秒粒子数）；12x 五小龙用金色龙炬（dragon 特效承担）。 */
export function emberRateForTier(tier: number): number {
  switch (tier) {
    case 1: return 0
    case 2: return 4
    case 3: return 10
    case 4: return 16
    default: return 0
  }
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
 * 结算反馈强度：按结算倍率调整表现强度（§14.3——胜利/失败的特效强度随倍率递增）。
 * 1x → 0.55；4x → 1.0；8x 及以上封顶 1。单人与联机共用同一公式，保证风格一致。
 */
export function settleIntensity(playerMultiplier: number): number {
  return Math.min(1, 0.4 + 0.15 * Math.max(1, playerMultiplier))
}

// ---------------------------------------------------------------------------
// 全局环境层聚合（三层视觉结构 · 第一层，§三层视觉结构）
// ---------------------------------------------------------------------------

/** 参与全局风险聚合的最小手牌状态（单机与联机各自适配成此形状）。 */
export interface RiskHand {
  /** 该组当前倍率；他人隐藏倍率为 null 时由调用方换算成公开卡数层级传入 tier */
  multiplier: number | null
  /** 是否已结算：已结算手牌不参与风险累积 */
  settled: boolean
  /** 公开可见张数（他人倍率隐藏时用于推导公开层级） */
  cardCount: number
  /** 预推导的层级；缺省时由 multiplier / cardCount 推导 */
  tier?: number
}

/** 单组手牌的风险层级（不含 12x 金色专属档——五小龙有独立视觉语言）。 */
function riskTierOf(hand: RiskHand): number {
  if (hand.tier !== undefined) return hand.tier
  if (hand.multiplier === null) return tierForKnownCards(hand.cardCount)
  return tierOf(hand.multiplier)
}

/**
 * 全局环境聚合（离散等级 0..4，驱动 AmbientPressure 组件）：
 *
 * - 只统计**未结算**的手牌——已结算的手牌不再是风险来源
 *   （例：一组 8x 已结算 + 一组 1x 进行中 → 全局环境不被 8x 影响）；
 * - 基准取未结算手牌中的最高风险层级（不是全体手牌的 max）；
 * - 在基准之上，若另有未结算的高险组（tier≥2），环境再压暗一档（封顶 4）——
 *   体现多组同时处于险境的累积感，但不做倍率相加这类不可控聚合；
 * - 全部结算 → 0（环境恢复）。
 */
export function ambientLevel(hands: RiskHand[]): number {
  let base = 0
  let riskyGroups = 0
  for (const hand of hands) {
    if (hand.settled) continue
    const tier = riskTierOf(hand)
    if (tier > base) base = tier
    if (tier >= 2) riskyGroups++
  }
  if (base === 0) return 0
  const boost = riskyGroups >= 2 ? 1 : 0
  // 12x（tier5）在环境层按 3 计：金色专属表现在局部层，不推高全局红系压暗
  return Math.min(4, Math.min(base, 3) + boost)
}
