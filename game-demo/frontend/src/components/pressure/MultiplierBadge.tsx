import { memo } from 'react'

/**
 * 倍率徽章（三层视觉结构 · 第三层的信息部分）：单机 HandPanel 与联机 own-hand 共用。
 * multiplier 变化时以 key 重挂载触发弹跳强调动画（§14.2 倍率提升需有明显反馈）；
 * 层级样式由 mult-tier-N 承担（tier 5 = 五小龙金色专属）。
 */
function MultiplierBadgeImpl({ multiplier, tier, compact }: {
  multiplier: number | null
  tier: number
  /** 联机行内小号变体（视觉规格与单人一致，尺寸适配紧凑布局） */
  compact?: boolean
}) {
  return (
    <div key={`${multiplier ?? 'x'}-${tier}`} className={`multiplier-badge mult-tier-${tier}${compact ? ' compact' : ''}`}>
      ×{multiplier ?? '?'}
    </div>
  )
}

export const MultiplierBadge = memo(MultiplierBadgeImpl)
