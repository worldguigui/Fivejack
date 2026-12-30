import { memo } from 'react'

/**
 * 结算状态纱层（三层视觉结构 · 上层的反馈部分，单人/联机共用）：
 * "胜负负责释放恐怖"——比点正式公开后按结果播放一次性反馈：
 * - WIN：暖光恢复（危险装饰同步淡出，见 CSS .is-settled-win 规则）；
 * - LOSE：血迹扩散 + 区域暗化；
 * - PUSH：法阵一闪后环境静止。
 * 素材 URL 由组件注入（CSS 无法引用 Vite BASE_URL）；动画本身在 global.css。
 */
function SettleVeilImpl({ outcome }: { outcome: 'WIN' | 'LOSE' | 'PUSH' | 'JACK_WIN' }) {
  const base = `${import.meta.env.BASE_URL}assets/`
  const style: React.CSSProperties =
    outcome === 'LOSE'
      ? {
          backgroundImage:
            `url("${base}血迹与侵蚀-小.webp"), radial-gradient(closest-side at 50% 50%, rgba(10,1,2,0.5), transparent 82%)`,
          backgroundSize: '62% auto, 100% 100%',
          backgroundPosition: '50% 58%, 0 0',
          backgroundRepeat: 'no-repeat',
        }
      : outcome === 'PUSH'
        ? { backgroundImage: `url("${base}仪式法阵-小.webp")`, backgroundSize: '66% auto', backgroundPosition: '50% 50%', backgroundRepeat: 'no-repeat' }
        : {}
  return <div className={`settle-veil settle-${outcome.toLowerCase()}`} style={style} aria-hidden="true" />
}

export const SettleVeil = memo(SettleVeilImpl)
