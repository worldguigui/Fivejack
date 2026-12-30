import { memo } from 'react'

/**
 * Jack 专属亮银圣剑特效（三层视觉结构 · 手牌局部层，单人/联机共用）：
 * Jack 判定成立时圣剑自牌组附近显现——竖直姿态、剑尖朝上、亮银辉光，
 * 与牌桌的暗黑宗教基调形成反差（§任务-二/五）。
 *
 * 生命周期约定（§任务-六.4）：
 * - 入场动画（显现：自下浮起 + 银白亮度脉冲）只在组件挂载时播放一次；
 *   之后保持常驻（缓慢银辉呼吸），直到所在牌组/对局卸载；
 * - React 重渲染不重播入场：入场动画挂在 img 元素上，元素 key 绑定
 *   roundKey（对局 ID）——同局重渲染不换 key，新对局换 key 才重建重播；
 * - 可见性由 {@link ../game/jackVisibility} 决定，组件本身不做任何规则判断；
 * - 纯展示层：pointer-events:none、不承接事件、不参与游戏状态。
 *
 * 尺寸/位置由宿主容器的 CSS 变量（--sword-h / --sword-pos）控制，
 * 素材为透明背景 WebP（杰克圣剑.webp，83×140 竖构图，银白高光）。
 */

const SWORD_SRC = `${import.meta.env.BASE_URL}assets/${'杰克圣剑.webp'}`

function JackSwordImpl({ roundKey }: { roundKey: string }) {
  return (
    <div className="jack-sword" data-round={roundKey} aria-hidden="true">
      {/* key 绑定对局 ID：同一局内重渲染不重建（入场动画不重播），新对局重播 */}
      <img key={roundKey} src={SWORD_SRC} alt="" className="jack-sword-img" />
      {/* 银白光晕：克制的径向辉光，跟随圣剑一起入场，强化"亮银"辨识度 */}
      <span key={`${roundKey}-glow`} className="jack-sword-glow" />
    </div>
  )
}

export const JackSword = memo(JackSwordImpl)
