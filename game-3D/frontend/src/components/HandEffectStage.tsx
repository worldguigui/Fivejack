import { memo, useCallback, type ReactNode } from 'react'
import { registerAnchor } from '../effects/anchors'
import { handJackSwordVisible } from '../game/jackVisibility'
import { HandOmen } from './pressure/HandOmen'
import { PressureVignette } from './pressure/PressureVignette'
import { SettleVeil } from './pressure/SettleVeil'
import { JackSword } from './jack/JackSword'
import type { HandOutcome } from '../game/types'

/**
 * 手牌特效舞台（单人与联机共用）：
 * 位于庄家手牌展示区之下，占据主内容区除左侧菜单与庄家区之外的全部空间。
 *
 * <p>特效只由“当前查看的那组手牌”的独立状态驱动（倍率层级 / 牌型 / 爆牌 /
 * 结算结果），切换手牌即整体切换为下一组自己的特效，不与其他手牌或庄家区
 * 共用任何特效类名。PixiJS 粒子锚点也注册在该舞台上，使五小龙龙焰等
 * 爆发特效始终以手牌舞台为中心。</p>
 *
 * <p>视觉层包在独立的 .hand-fx-layers 中，pressure-N / is-settled-* 等类
 * 只作用于舞台内的特效层，不会影响舞台内容里的卡牌、对手牌或按钮。</p>
 */
export interface HandEffectStageProps {
  /** 当前展示手牌的 id；为空时不渲染任何手牌特效（仍渲染内容）。 */
  handId: string | null
  /** 倍率压迫层级 0..5（12x 五小龙为 5，走专属金色宗教构图）。 */
  tier: number
  /** 五小龙 / Jack 等特殊牌型。 */
  special?: boolean
  /** Jack 牌型（可见性判定统一走 jackVisibility）。 */
  jack?: boolean
  /** 已爆牌但未正式结算。 */
  busted?: boolean
  /** 服务端是否已正式结算。 */
  settled?: boolean
  /** 服务端确认的结算结果（观察者视角）。 */
  outcome?: HandOutcome | null
  /** 对局 ID：换局时重播圣剑入场。 */
  roundKey: string
  /** 查看者是否为该组手牌的拥有者（Jack 圣剑可见性用）。 */
  viewerIsOwner?: boolean
  children: ReactNode
}

function HandEffectStageImpl({
  handId, tier, special = false, jack = false, busted = false, settled = false,
  outcome = null, roundKey, viewerIsOwner = true, children,
}: HandEffectStageProps) {
  const t = Math.max(0, Math.min(5, tier))
  // 圣剑可见性统一走既有判定，不新增/放宽任何条件
  const showJackSword = handJackSwordVisible({
    status: jack ? 'JACK' : '',
    viewerIsOwner,
    settled,
  })
  const anchorRef = useCallback((el: HTMLElement | null) => {
    if (handId) registerAnchor(handId, el)
  }, [handId])

  return (
    <section
      className="hand-fx-stage"
      ref={handId ? anchorRef : undefined}
      aria-label="手牌特效区域"
    >
      {handId && (
        <div
          className={[
            'hand-fx-layers',
            `pressure-${t}`,
            busted ? 'is-busted' : '',
            special || jack ? 'is-special' : '',
            jack ? 'is-jack' : '',
            outcome ? `is-settled-${outcome.toLowerCase()}` : '',
          ].filter(Boolean).join(' ')}
          aria-hidden="true"
        >
          {/* 倍率压迫暗角：覆盖整个手牌特效舞台 */}
          <PressureVignette />
          {/* 局部危险装饰：血丝/眼睛/荆棘/五小龙金色仪式构图 */}
          <HandOmen tier={t} />
          {/* Jack 亮银圣剑 */}
          {showJackSword && <JackSword roundKey={roundKey} />}
          {/* 结算状态纱层：胜利恢复 / 失败血迹 / 平局法阵 */}
          {outcome && <SettleVeil outcome={outcome} />}
        </div>
      )}
      <div className="hand-fx-stage-content">{children}</div>
    </section>
  )
}

export const HandEffectStage = memo(HandEffectStageImpl)
