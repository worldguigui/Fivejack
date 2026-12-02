import { memo } from 'react'

/**
 * 全局环境层（三层视觉结构 · 第一层）。
 *
 * 随当前对局未结算手牌的风险等级（ambientLevel 0..4）持续压暗整个牌桌环境：
 * 页面暗角渐进收紧、环境光照减弱、视觉注意力向仍在进行的高倍率手牌集中。
 *
 * 性能与持续存在性：等级为离散预设样式（data-level），切换仅触发
 * opacity/background 的 CSS transition（0.9s 平滑过渡，无闪烁）；
 * 状态持续存在，不随动画结束恢复；pointer-events 穿透，不影响交互。
 * 单机与联机共用本组件（§统一改造）。
 */
function AmbientPressureImpl({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(4, level))
  return (
    <div className={`ambient-pressure ambient-${clamped}`} data-level={clamped} aria-hidden="true" />
  )
}

export const AmbientPressure = memo(AmbientPressureImpl)
