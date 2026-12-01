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
