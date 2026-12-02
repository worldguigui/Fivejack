import { memo, useMemo } from 'react'

/**
 * 牌桌整体背景（三层视觉结构 · 背基座，单人/联机共用）：
 *
 * 底层 环境材质 —— 旧纸张/石材基础底色（CSS 渐变+噪点）、血迹与侵蚀斑块、暗红烟雾漂移；
 * 中层 宗教装饰 —— 天使雕像（远处压迫主体）、月相、不完整法阵、枯萎玫瑰、隐约圣辉，
 *   随全局压迫等级（ambient 0..4）渐显，构成世界观但不与牌面争夺注意力；
 * 上层 危险特效不在本组件（由 HandOmen 按各手牌倍率渲染）。
 *
 * 设计原则（§14 背景视觉系统）：
 * - "背景负责营造恐怖"：环境材质常驻且克制，宗教装饰随对局风险被唤醒；
 * - 受控随机：以 gameId 为种子确定性地布置污渍/烟雾/装饰位置，每局不同、重渲染不跳动；
 * - 性能：除 2~3 条慢速烟雾漂移（transform/opacity 合成层动画）外全部静态；
 *   素材各一张、浏览器缓存复用；prefers-reduced-motion 下停用漂移。
 */

const A = (file: string) => `${import.meta.env.BASE_URL}assets/${file}`

/** 简单字符串 hash → 32bit 种子（受控随机的确定性来源）。 */
function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 确定性伪随机数流（mulberry32）。 */
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Stain {
  x: number
  y: number
  w: number
  rotate: number
  opacity: number
  blur: number
}

interface Smoke {
  x: string
  y: string
  w: number
  drift: number
  duration: number
  delay: number
  opacity: number
  flip: boolean
}

function TableBackdropImpl({ ambient, seed }: { ambient: number; seed: string }) {
  const level = Math.max(0, Math.min(4, ambient))

  const layout = useMemo(() => {
    const rand = rng(hashSeed(seed || 'five-dragon'))
    const stains: Stain[] = Array.from({ length: 3 }, () => ({
      x: 6 + rand() * 88,
      y: 8 + rand() * 84,
      w: 16 + rand() * 22,
      rotate: rand() * 360,
      opacity: 0.05 + rand() * 0.05,
      blur: 1 + rand() * 2,
    }))
    const smokes: Smoke[] = Array.from({ length: 3 }, (_, i) => ({
      x: `${8 + rand() * 84}%`,
      y: `${12 + rand() * 66}%`,
      w: 26 + rand() * 16,
      drift: (rand() - 0.5) * 14,
      duration: 70 + rand() * 50,
      delay: -rand() * 90,
      opacity: 0.1 + rand() * 0.06,
      flip: rand() < 0.5 || i === 1,
    }))
    return {
      stains,
      smokes,
      angelX: 30 + rand() * 40,
      angelW: 30 + rand() * 8,
      moonX: rand() < 0.5 ? 8 + rand() * 10 : 82 + rand() * 10,
      moonY: 6 + rand() * 8,
      roseX: rand() < 0.5 ? 2 + rand() * 6 : 90 + rand() * 6,
      roseFlip: rand() < 0.5,
      circleSide: rand() < 0.5 ? -1 : 1,
      circleY: 30 + rand() * 40,
    }
  }, [seed])

  return (
    <div className="table-backdrop" data-level={level} aria-hidden="true">
      {/* —— 底层 1：基础环境材质（旧纸张/石材 + 胶片暗部） —— */}
      <div className="tb-base" />

      {/* —— 底层 2：血迹与侵蚀斑块（常驻、极低透明度，受控随机布点） —— */}
      {layout.stains.map((s, i) => (
        <img
          key={i}
          src={A('血迹与侵蚀-小.webp')}
          alt=""
          className="tb-stain"
          style={{
            left: `${s.x}%`,
            top: `${s.y}%`,
            width: `${s.w}vw`,
            transform: `rotate(${s.rotate}deg)`,
            opacity: s.opacity,
            filter: `blur(${s.blur}px)`,
          }}
        />
      ))}

      {/* —— 中层：宗教装饰（随全局压迫等级渐显，融入背景） —— */}
      {/* 远处天使雕像：压迫性视觉主体，模糊置于上方空间 */}
      <img
        src={A('天使雕像-小.webp')}
        alt=""
        className="tb-religious tb-angel"
        style={{ left: `${layout.angelX}%`, width: `${layout.angelW}vw` }}
      />
      {/* 月相符号：神秘学环境装饰 */}
      <img
        src={A('月相符号-小.webp')}
        alt=""
        className="tb-religious tb-moon"
        style={{ left: `${layout.moonX}%`, top: `${layout.moonY}%` }}
      />
      {/* 不完整仪式法阵：一半探出画面边缘 */}
      <img
        src={A('仪式法阵-小.webp')}
        alt=""
        className="tb-religious tb-circle"
        style={{
          [layout.circleSide < 0 ? 'left' : 'right']: '-14vw',
          top: `${layout.circleY}%`,
        }}
      />
      {/* 枯萎玫瑰：角落腐朽细节 */}
      <img
        src={A('枯萎玫瑰-小.webp')}
        alt=""
        className="tb-religious tb-rose"
        style={{
          [layout.roseFlip ? 'left' : 'right']: `${layout.roseX}%`,
          transform: layout.roseFlip ? 'scaleX(-1)' : undefined,
        }}
      />
      {/* 隐约圣辉：最高压迫等级下才在天顶浮现 */}
      <img src={A('眼睛圣辉-小.webp')} alt="" className="tb-religious tb-emblem" />

      {/* —— 底层 3：暗红烟雾（唯一的持续动画，极慢漂移） —— */}
      {layout.smokes.map((s, i) => (
        <img
          key={i}
          src={A('暗红烟雾-小.webp')}
          alt=""
          className="tb-smoke"
          style={{
            left: s.x,
            top: s.y,
            width: `${s.w}vw`,
            opacity: s.opacity,
            animationDuration: `${s.duration}s`,
            animationDelay: `${s.delay}s`,
            ['--drift' as string]: s.drift,
            ['--flip' as string]: s.flip ? -1 : 1,
          }}
        />
      ))}
    </div>
  )
}

export const TableBackdrop = memo(TableBackdropImpl)
