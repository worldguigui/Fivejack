import { memo, type ReactNode } from 'react'
import { registerAnchor } from '../effects/anchors'
import { handJackSwordVisible } from '../game/jackVisibility'
import { JackSword } from './jack/JackSword'
import { HandOmen } from './pressure/HandOmen'
import { PressureVignette } from './pressure/PressureVignette'
import { SettleVeil } from './pressure/SettleVeil'

/**
 * 内容工作区：当前选中手牌的视觉容器。
 *
 * <p>原本包裹单组手牌的外围特效（暗角 / 危险装饰 / 结算纱层 / 圣剑）在此
 * 挂载到**整个工作区**，成为该组手牌的环境效果；菜单在容器之外，不参与渲染。
 * 卡牌自身特效仍由祖先的 pressure-N 类驱动，作用范围与倍率逻辑不变。</p>
 */
interface HandWorkspaceProps {
  handId: string
  tier: number
  status: string
  settled: boolean
  busted?: boolean
  special?: boolean
  outcome?: string | null
  roundKey: string
  children: ReactNode
}

function HandWorkspaceImpl({
  handId, tier, status, settled, busted = false, special = false,
  outcome, roundKey, children,
}: HandWorkspaceProps) {
  const t = Math.max(0, Math.min(5, tier))
  // 圣剑可见性仍走既有统一判定，不新增/放宽任何条件
  const showJackSword = handJackSwordVisible({ status, viewerIsOwner: true, settled })

  return (
    <section
      className={[
        'hand-workspace',
        `pressure-${t}`,
        busted ? 'is-busted' : '',
        special || (status === 'FIVE_DRAGON' || status === 'JACK') ? 'is-special' : '',
        status === 'JACK' ? 'is-jack' : '',
        outcome ? `is-settled-${outcome.toLowerCase()}` : '',
      ].filter(Boolean).join(' ')}
      ref={(el) => registerAnchor(handId, el)}
      aria-label="手牌内容工作区"
    >
      <PressureVignette />
      <HandOmen tier={t} />
      {showJackSword && <JackSword roundKey={roundKey} />}
      {outcome && <SettleVeil outcome={outcome as 'WIN' | 'LOSE' | 'PUSH' | 'JACK_WIN'} />}
      <div className="hand-workspace-content">{children}</div>
    </section>
  )
}

export const HandWorkspace = memo(HandWorkspaceImpl)
