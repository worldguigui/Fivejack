import { memo } from 'react'

/**
 * 手牌局部危险装饰（三层视觉结构 · 上层，单人/联机共用）：
 * 直接响应各手牌自身的倍率等级——"倍率负责唤醒恐怖"。
 *
 * 层级递进（§14.2）：
 * - 1x：无危险元素（环境材质属于 TableBackdrop）；
 * - 2x：一条血丝自边缘蔓延（察觉异样）；
 * - 4x：血丝增多 + 一只血红眼睛在角落睁开 + 阴影加深；
 * - 8x：多眼注视、血丝密布、荆棘参与、暗红烟雾入手牌区、局部侵蚀；
 * - 12x：五小龙专属宗教语言——眼睛圣辉为主符号、仪式法阵显现、
 *   荆棘王冠加冕、月相呼应，整体转暗旧金色调，与红系压迫明确区分。
 *
 * 全部为静态 <img> 层，等级切换通过 data-tier 驱动的 CSS opacity 过渡：
 * 状态持续存在、自然过渡；无持续动画（压迫感由构图/密度/瞳孔/明暗承担）。
 * 装饰置于内容层之下（z-index 0），避开点数/花色/倍率/按钮等关键信息。
 */

const A = (file: string) => `${import.meta.env.BASE_URL}assets/${file}`

function HandOmenImpl({ tier }: { tier: number }) {
  const t = Math.max(0, Math.min(5, tier))
  return (
    <div className="hand-omen" data-tier={t} aria-hidden="true">
      {/* —— 血丝：自面板边缘向牌面蔓延（2x 起，8x 最密） —— */}
      <img src={A('血丝-小.webp')} alt="" className="ho ho-vein-1 ho-1" />
      <img src={A('血丝-小.webp')} alt="" className="ho ho-vein-2 ho-2" />
      <img src={A('血丝-小.webp')} alt="" className="ho ho-vein-3 ho-3" />

      {/* —— 血红眼睛：注视感（4x 一只，8x 三只） —— */}
      <img src={A('血红眼睛-小.webp')} alt="" className="ho ho-eye-1 ho-2" />
      <img src={A('血红眼睛-小.webp')} alt="" className="ho ho-eye-2 ho-3" />
      <img src={A('血红眼睛-小.webp')} alt="" className="ho ho-eye-3 ho-3" />

      {/* —— 局部侵蚀与荆棘（8x 起） —— */}
      <img src={A('血迹与侵蚀-小.webp')} alt="" className="ho ho-erosion ho-3" />
      <img src={A('荆棘王冠-小.webp')} alt="" className="ho ho-thorns ho-3" />
      <img src={A('暗红烟雾-小.webp')} alt="" className="ho ho-smoke ho-3" />

      {/* —— 12x 五小龙专属：宗教构图取代红系压迫 —— */}
      <img src={A('仪式法阵-小.webp')} alt="" className="ho ho-circle ho-5" />
      <img src={A('眼睛圣辉-小.webp')} alt="" className="ho ho-emblem ho-5" />
      <img src={A('荆棘王冠-小.webp')} alt="" className="ho ho-crown ho-5" />
      <img src={A('月相符号-小.webp')} alt="" className="ho ho-moon ho-5" />
    </div>
  )
}

export const HandOmen = memo(HandOmenImpl)
