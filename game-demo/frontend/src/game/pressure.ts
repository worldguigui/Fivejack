/**
 * 倍率压迫层级：把倍率映射为 0~5 级的视觉/听觉压迫状态。
 *
 * | 层级 | 倍率        | 表现                                       |
 * | 0   | 1x          | 正常牌桌光照                                |
 * | 1   | 2x          | 局部光线降低，轻微暗红色阴影                  |
 * | 2   | 4x          | 卡牌边缘暗红光效，局部背景压暗                |
 * | 3   | 8x          | 烟雾/粒子增强，轻微呼吸效果，低鸣出现          |
 * | 4   | 16x         | 更强暗色氛围、局部光线扭曲，低鸣加重           |
 * | 5   | 32x 及以上  | 高风险状态（保持信息可读性）                  |
 */
export function tierOf(multiplier: number): number {
  if (multiplier >= 32) return 5
  if (multiplier >= 16) return 4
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
    case 4: return 18
    case 5: return 30
    default: return 0
  }
}
