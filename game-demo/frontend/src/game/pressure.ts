/**
 * 倍率压迫层级：把倍率映射为 0~5 级的视觉/听觉压迫状态。
 *
 * | 层级 | 倍率        | 表现                                       |
 * | 0   | 1x          | 正常牌桌光照                                |
 * | 1   | 2x          | 局部光线降低，轻微暗红色阴影                  |
 * | 2   | 4x          | 阴影加深，卡牌边缘暗红光效                   |
 * | 3   | 8x          | 明显压抑：烟雾/粒子增强、轻微呼吸、低鸣        |
 * | 4   | 12x         | 五小龙专属强调（金色龙纹 + 仪式感光效）        |
 */
export function tierOf(multiplier: number): number {
  if (multiplier >= 12) return 4
  if (multiplier >= 8) return 3
  if (multiplier >= 4) return 2
  if (multiplier >= 2) return 1
  return 0
}

/** 压迫层的粒子发射速率（每秒粒子数）。 */
export function emberRateForTier(tier: number): number {
  switch (tier) {
    case 1: return 0
    case 2: return 4
    case 3: return 10
    case 4: return 16
    default: return 0
  }
}
