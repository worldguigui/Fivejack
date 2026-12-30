import { memo } from 'react'

/**
 * 手牌区域层暗角（三层视觉结构 · 第二层）：单机 HandPanel 与联机 own-hand 共用。
 * 视觉强度由父容器的 pressure-N 等级 class 驱动（--pv 变量），无 JS 逐帧参与。
 */
function PressureVignetteImpl() {
  return <div className="pressure-vignette" aria-hidden="true" />
}

export const PressureVignette = memo(PressureVignetteImpl)
