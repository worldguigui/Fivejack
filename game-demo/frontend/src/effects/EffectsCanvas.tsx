import { useEffect, useRef } from 'react'
import { Application, Container, Sprite, Texture } from 'pixi.js'
import { fxBus, type FxRequest } from './fxBus'
import { getAnchorRect, type AnchorRect } from './anchors'
import { emberRateForTier, tierOf } from '../game/pressure'
import { useGameStore } from '../game/store'

/**
 * 全屏特效层（PixiJS）：
 * - 各手牌独立的倍率压迫粒子（暗红余烬，随倍率层级增强）；
 * - 胜负爆发（金色光线扩散 / 暗色炸裂）、退款中性反馈；
 * - 五小龙专属五色龙焰 + JACK 光柱 + 庄家揭牌光晕。
 * 画布只读取语义化特效请求与 DOM 锚点，不参与任何游戏规则。
 */

interface Particle {
  sprite: Sprite
  vx: number
  vy: number
  life: number
  maxLife: number
  gravity: number
  spin: number
  shrink: number
  baseAlpha: number
  sway: number
  swayPhase: number
}

const DRAGON_COLORS = [0xffc857, 0xd4352a, 0x3fae6a, 0x8a5cd6, 0x3d7dd8]

function makeGlowTexture(): Texture {
  const size = 96
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return Texture.from(canvas)
}

function makeRingTexture(): Texture {
  const size = 160
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 12
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2 - 14, 0, Math.PI * 2)
  ctx.stroke()
  return Texture.from(canvas)
}

function makeSmokeTexture(): Texture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  for (let i = 0; i < 14; i++) {
    const x = size / 2 + (Math.random() - 0.5) * size * 0.5
    const y = size / 2 + (Math.random() - 0.5) * size * 0.5
    const r = size * (0.12 + Math.random() * 0.16)
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(255,255,255,0.16)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  return Texture.from(canvas)
}

interface EmberSource {
  tier: number
  accumulator: number
}

export default function EffectsCanvas() {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hostRef.current) return
    let destroyed = false
    let cleanup = () => {}

    const app = new Application()
    void app
      .init({
        resizeTo: window,
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(2, window.devicePixelRatio || 1),
      })
      .then(() => {
        if (destroyed) {
          void app.destroy()
          return
        }
        hostRef.current!.appendChild(app.canvas)

        const world = new Container()
        app.stage.addChild(world)

        const glowTex = makeGlowTexture()
        const ringTex = makeRingTexture()
        const smokeTex = makeSmokeTexture()
        const particles: Particle[] = []
        const MAX_PARTICLES = 700

        const emberSources = new Map<string, EmberSource>()

        function spawn(opts: {
          x: number
          y: number
          vx: number
          vy: number
          life: number
          gravity?: number
          tint?: number
          blend?: 'normal' | 'add'
          scale?: number
          endScale?: number
          alpha?: number
          tex?: 'glow' | 'ring' | 'smoke'
          spin?: number
          shrink?: number
          sway?: number
        }): void {
          if (particles.length >= MAX_PARTICLES) return
          const sprite = new Sprite(opts.tex === 'ring' ? ringTex : opts.tex === 'smoke' ? smokeTex : glowTex)
          sprite.anchor.set(0.5)
          sprite.x = opts.x
          sprite.y = opts.y
          sprite.tint = opts.tint ?? 0xffffff
          sprite.blendMode = opts.blend === 'add' ? 'add' : 'normal'
          const s = opts.scale ?? 0.5
          sprite.scale.set(s)
          sprite.alpha = opts.alpha ?? 0.9
          world.addChild(sprite)
          particles.push({
            sprite,
            vx: opts.vx,
            vy: opts.vy,
            life: opts.life,
            maxLife: opts.life,
            gravity: opts.gravity ?? 0,
            spin: opts.spin ?? 0,
            shrink: opts.shrink ?? 0,
            baseAlpha: opts.alpha ?? 0.9,
            sway: opts.sway ?? 0,
            swayPhase: Math.random() * Math.PI * 2,
          })
          if (opts.endScale !== undefined) {
            // 通过 shrink 抵达目标缩放（近似线性）
            particles[particles.length - 1].shrink = (s - opts.endScale) / opts.life / s
          }
        }

        function centerOf(anchorId?: string): { x: number; y: number; rect: AnchorRect | null } {
          const rect = anchorId ? getAnchorRect(anchorId) : null
          if (rect) {
            return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, rect }
          }
          return { x: window.innerWidth / 2, y: window.innerHeight / 2, rect: null }
        }

        // ---------------- 爆发特效 ----------------

        function playFx(req: FxRequest) {
          const { x, y, rect } = centerOf(req.anchorId)
          const intensity = req.intensity ?? 0.6
          switch (req.effect) {
            case 'multiplier': {
              // 暗影侵蚀：暗色烟尘自手牌四周向内飘聚（非圆环扩散），暗示风险向该组收拢。
              // 粒子用普通混合（非 add 发光）、低透明度、向外慢速漂移后回落，克制不喧哗。
              const w = (rect?.w ?? 120) * 0.75
              const h = (rect?.h ?? 140) * 0.6
              const count = 8 + Math.round(intensity * 8)
              for (let i = 0; i < count; i++) {
                const side = Math.random()
                const edgeX = x + (side < 0.5 ? -1 : 1) * (w * (0.5 + Math.random() * 0.3))
                const edgeY = y + (Math.random() - 0.5) * h
                spawn({
                  x: edgeX, y: edgeY,
                  // 向手牌中心缓慢侵入
                  vx: (x - edgeX) * (0.6 + Math.random() * 0.5),
                  vy: (Math.random() - 0.3) * 26,
                  life: 0.9 + Math.random() * 0.6,
                  tint: 0x1c0508, blend: 'normal', tex: 'smoke',
                  scale: 0.9 + Math.random() * 0.7,
                  endScale: 1.3 + intensity * 0.6,
                  alpha: 0.4 + intensity * 0.2,
                  sway: 14,
                })
              }
              break
            }
            case 'win': {
              // 金色光线扩散
              spawn({ x, y, vx: 0, vy: 0, life: 0.9, tint: 0xffd873, blend: 'add', tex: 'ring', scale: 0.2, endScale: 3.2, alpha: 0.9 })
              spawn({ x, y, vx: 0, vy: 0, life: 1.2, tint: 0xffefc0, blend: 'add', tex: 'ring', scale: 0.1, endScale: 4.4, alpha: 0.5 })
              const n = 70
              for (let i = 0; i < n; i++) {
                const angle = Math.random() * Math.PI * 2
                const speed = 90 + Math.random() * 260
                const gold = Math.random() < 0.7
                spawn({
                  x, y,
                  vx: Math.cos(angle) * speed,
                  vy: Math.sin(angle) * speed - 60,
                  life: 0.8 + Math.random() * 0.8,
                  gravity: 120,
                  tint: gold ? 0xffc857 : 0xff8a3d,
                  blend: 'add',
                  scale: 0.14 + Math.random() * 0.22,
                  shrink: 0.45, alpha: 0.95, sway: 14,
                })
              }
              // 上升光尘
              for (let i = 0; i < 16; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 120),
                  y: y + Math.random() * (rect?.h ?? 100) * 0.5,
                  vx: (Math.random() - 0.5) * 20,
                  vy: -30 - Math.random() * 60,
                  life: 1.2 + Math.random() * 0.8,
                  tint: 0xffe9a8, blend: 'add', scale: 0.2, shrink: 0.25, alpha: 0.6,
                })
              }
              window.dispatchEvent(new CustomEvent('fd-shake', { detail: { power: 3 } }))
              break
            }
            case 'lose': {
              const dark = Math.min(1, intensity + 0.35)
              spawn({ x, y, vx: 0, vy: 0, life: 0.8, tint: 0x5a0d0d, blend: 'normal', tex: 'ring', scale: 0.2, endScale: 2.6, alpha: 0.7 * dark })
              const n = 46
              for (let i = 0; i < n; i++) {
                const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2
                const speed = 60 + Math.random() * 220
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 120) * 0.8,
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 100) * 0.6,
                  vx: Math.cos(angle) * speed,
                  vy: Math.sin(angle) * speed,
                  life: 0.7 + Math.random() * 0.7,
                  gravity: 320,
                  tint: Math.random() < 0.6 ? 0x9b1b1b : 0x4a0808,
                  blend: 'normal',
                  scale: 0.12 + Math.random() * 0.16,
                  shrink: 0.4, alpha: 0.9, spin: (Math.random() - 0.5) * 6,
                })
              }
              for (let i = 0; i < 12; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 120),
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 80) * 0.5,
                  vx: (Math.random() - 0.5) * 24,
                  vy: -18 - Math.random() * 40,
                  life: 1.4 + Math.random() * 0.9,
                  tint: 0x1a0505, blend: 'normal', tex: 'smoke',
                  scale: 0.8 + Math.random() * 1.1, shrink: -0.2, alpha: 0.5,
                })
              }
              window.dispatchEvent(new CustomEvent('fd-shake', { detail: { power: 5 } }))
              break
            }
            case 'bust': {
              spawn({ x, y, vx: 0, vy: 0, life: 0.6, tint: 0x7a1010, blend: 'normal', tex: 'ring', scale: 0.15, endScale: 1.8, alpha: 0.6 })
              for (let i = 0; i < 18; i++) {
                spawn({
                  x, y,
                  vx: (Math.random() - 0.5) * 160,
                  vy: -30 - Math.random() * 120,
                  life: 0.5 + Math.random() * 0.5,
                  gravity: 260,
                  tint: 0x8a1a1a, blend: 'normal', scale: 0.1 + Math.random() * 0.12,
                  shrink: 0.5, alpha: 0.8,
                })
              }
              break
            }
            case 'push': {
              spawn({ x, y, vx: 0, vy: 0, life: 0.8, tint: 0x9fb4c7, blend: 'add', tex: 'ring', scale: 0.18, endScale: 1.8, alpha: 0.4 })
              for (let i = 0; i < 10; i++) {
                spawn({
                  x, y,
                  vx: (Math.random() - 0.5) * 60,
                  vy: -20 - Math.random() * 40,
                  life: 0.8, tint: 0xaebccb, blend: 'add', scale: 0.12, shrink: 0.4, alpha: 0.5,
                })
              }
              break
            }
            case 'dragon': {
              // 五色龙焰螺旋 + 金环，体现稀有事件的仪式感
              spawn({ x, y, vx: 0, vy: 0, life: 1.1, tint: 0xffd873, blend: 'add', tex: 'ring', scale: 0.15, endScale: 3.6, alpha: 0.9 })
              spawn({ x, y, vx: 0, vy: 0, life: 1.5, tint: 0xd4352a, blend: 'add', tex: 'ring', scale: 0.1, endScale: 4.8, alpha: 0.4 })
              for (let d = 0; d < 5; d++) {
                const color = DRAGON_COLORS[d % DRAGON_COLORS.length]
                const baseAngle = (d / 5) * Math.PI * 2
                const n = 26
                for (let i = 0; i < n; i++) {
                  const t = i / n
                  const angle = baseAngle + t * Math.PI * 1.6
                  const radius = (rect ? Math.max(rect.w, 130) * 0.6 : 130) * (1 - t * 0.55)
                  spawn({
                    x: x + Math.cos(angle) * radius,
                    y: y + Math.sin(angle) * radius * 0.8,
                    vx: -Math.sin(angle) * 130 + (x - (x + Math.cos(angle) * radius)) * 0.8,
                    vy: -Math.cos(angle) * 130 - 70,
                    life: 0.9 + t * 0.5,
                    gravity: -30,
                    tint: color, blend: 'add',
                    scale: 0.16 + Math.random() * 0.2,
                    shrink: 0.35, alpha: 0.95, sway: 30,
                  })
                }
              }
              for (let i = 0; i < 20; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 120),
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 100) * 0.6,
                  vx: (Math.random() - 0.5) * 30,
                  vy: -60 - Math.random() * 100,
                  life: 1.2 + Math.random() * 0.6,
                  tint: 0xffe9a8, blend: 'add', scale: 0.18, shrink: 0.2, alpha: 0.7,
                })
              }
              window.dispatchEvent(new CustomEvent('fd-shake', { detail: { power: 4 } }))
              break
            }
            case 'jack': {
              // 黑杰克：白金色光柱 + 金环 + 上升光雨（强度按场景收敛）
              spawn({
                x, y: y - (rect?.h ?? 100) * 0.15,
                vx: 0, vy: -30, life: 1.0,
                tint: 0xfff3cf, blend: 'add',
                scale: 1.0 + intensity * 0.4, endScale: 1.4 + intensity * 0.8, alpha: 0.85,
              })
              spawn({
                x, y, vx: 0, vy: 0, life: 1.0, tint: 0xffe9a8, blend: 'add', tex: 'ring',
                scale: 0.2, endScale: 0.9 + intensity * 2.2, alpha: 0.85,
              })
              const jackParticles = Math.round(14 + intensity * 22)
              for (let i = 0; i < jackParticles; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 110) * 0.9,
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 100) * 0.5,
                  vx: (Math.random() - 0.5) * 40,
                  vy: -140 - Math.random() * 200,
                  life: 0.8 + Math.random() * 0.7,
                  gravity: 60,
                  tint: Math.random() < 0.5 ? 0xfff6dd : 0xffd873,
                  blend: 'add', scale: 0.12 + Math.random() * 0.2,
                  shrink: 0.3, alpha: 0.95,
                })
              }
              window.dispatchEvent(new CustomEvent('fd-shake', { detail: { power: 3 } }))
              break
            }
            case 'reveal': {
              spawn({ x, y, vx: 0, vy: 0, life: 1.1, tint: 0xc9a45c, blend: 'add', tex: 'ring', scale: 0.3, endScale: 3.0, alpha: 0.55 })
              for (let i = 0; i < 22; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 160),
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 110),
                  vx: (Math.random() - 0.5) * 30,
                  vy: -20 - Math.random() * 50,
                  life: 1.0 + Math.random() * 0.6,
                  tint: 0xd9b96c, blend: 'add', scale: 0.14, shrink: 0.3, alpha: 0.6,
                })
              }
              break
            }
            case 'dealerbust': {
              spawn({ x, y, vx: 0, vy: 0, life: 1.0, tint: 0xb31212, blend: 'add', tex: 'ring', scale: 0.3, endScale: 4.2, alpha: 0.8 })
              for (let i = 0; i < 40; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 180) * 0.8,
                  y: y + (Math.random() - 0.5) * (rect?.h ?? 110) * 0.5,
                  vx: (Math.random() - 0.5) * 220,
                  vy: -40 - Math.random() * 180,
                  life: 0.7 + Math.random() * 0.6,
                  gravity: 280,
                  tint: Math.random() < 0.5 ? 0xd4352a : 0x3a0a0a,
                  blend: Math.random() < 0.5 ? 'add' : 'normal',
                  scale: 0.14 + Math.random() * 0.2,
                  shrink: 0.4, alpha: 0.9, spin: (Math.random() - 0.5) * 8,
                })
              }
              for (let i = 0; i < 10; i++) {
                spawn({
                  x: x + (Math.random() - 0.5) * (rect?.w ?? 180),
                  y, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 40,
                  life: 1.5, tint: 0x140404, blend: 'normal', tex: 'smoke',
                  scale: 1.0 + Math.random(), shrink: -0.15, alpha: 0.45,
                })
              }
              window.dispatchEvent(new CustomEvent('fd-shake', { detail: { power: 7 } }))
              break
            }
            case 'dealerglow': {
              spawn({
                x: x + (Math.random() - 0.5) * (rect?.w ?? 160),
                y: y + (Math.random() - 0.5) * (rect?.h ?? 110) * 0.7,
                vx: (Math.random() - 0.5) * 20, vy: -14 - Math.random() * 30,
                life: 0.8, tint: 0xd9b96c, blend: 'add', scale: 0.12, shrink: 0.4, alpha: 0.4,
              })
              break
            }
          }
        }

        const unsubscribeFx = fxBus.subscribe(playFx)

        // ---------------- 倍率压迫：持续余烬 ----------------

        function syncEmberSources() {
          const display = useGameStore.getState().display
          if (!display) {
            emberSources.clear()
            return
          }
          const seen = new Set<string>()
          for (const hand of display.hands) {
            const tier = tierOf(hand.multiplier)
            seen.add(hand.id)
            const prev = emberSources.get(hand.id)
            if (!prev) {
              emberSources.set(hand.id, { tier, accumulator: 0 })
            } else {
              prev.tier = tier
            }
          }
          for (const key of [...emberSources.keys()]) {
            if (!seen.has(key)) emberSources.delete(key)
          }
        }

        const unsubscribeStore = useGameStore.subscribe(syncEmberSources)
        syncEmberSources()

        // ---------------- 主循环 ----------------

        let last = performance.now()
        const tick = () => {
          const now = performance.now()
          const dt = Math.min(0.05, (now - last) / 1000)
          last = now

          // 持续余烬生成
          for (const [id, src] of emberSources) {
            if (src.tier < 2) continue
            const rect = getAnchorRect(id)
            if (!rect) continue
            src.accumulator += emberRateForTier(src.tier) * dt
            while (src.accumulator >= 1) {
              src.accumulator -= 1
              const hot = src.tier >= 4
              spawn({
                x: rect.x + Math.random() * rect.w,
                y: rect.y + rect.h * (0.45 + Math.random() * 0.5),
                vx: (Math.random() - 0.5) * 16,
                vy: -26 - Math.random() * 55,
                life: 1.0 + Math.random() * 0.9,
                gravity: -14,
                tint: hot ? (Math.random() < 0.5 ? 0xd4352a : 0x8a1010) : 0x9b2a1a,
                blend: 'add',
                scale: 0.1 + Math.random() * 0.14,
                shrink: 0.35,
                alpha: 0.4 + Math.random() * 0.35,
                sway: 16 + src.tier * 5,
              })
              // 高层级伴随黑烟
              if (src.tier >= 3 && Math.random() < 0.25) {
                spawn({
                  x: rect.x + Math.random() * rect.w,
                  y: rect.y + rect.h * 0.6,
                  vx: (Math.random() - 0.5) * 12,
                  vy: -14 - Math.random() * 20,
                  life: 1.6 + Math.random(),
                  tint: 0x0d0202, blend: 'normal', tex: 'smoke',
                  scale: 0.7 + Math.random() * 0.7, shrink: -0.18,
                  alpha: 0.28,
                })
              }
            }
          }

          // 粒子更新
          for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i]
            p.life -= dt
            if (p.life <= 0) {
              world.removeChild(p.sprite)
              p.sprite.destroy()
              particles.splice(i, 1)
              continue
            }
            p.vy += p.gravity * dt
            p.swayPhase += dt * 3
            const swayX = p.sway !== 0 ? Math.sin(p.swayPhase) * p.sway * dt : 0
            p.sprite.x += (p.vx + swayX) * dt
            p.sprite.y += p.vy * dt
            p.sprite.rotation += p.spin * dt
            const lifeRatio = p.life / p.maxLife
            p.sprite.alpha = p.baseAlpha * Math.min(1, lifeRatio * 2.2)
            if (p.shrink !== 0) {
              const s = p.sprite.scale.x * (1 - p.shrink * dt * (p.shrink < 0 ? 1 : 1))
              p.sprite.scale.set(s)
            }
          }
        }
        app.ticker.add(tick)

        cleanup = () => {
          app.ticker.remove(tick)
          unsubscribeFx()
          unsubscribeStore()
          for (const p of particles) p.sprite.destroy()
          particles.length = 0
          void app.destroy(true, { children: true })
        }
      })
      .catch(() => {
        // WebGL 不可用时静默降级：仅 CSS 特效仍可用
      })

    return () => {
      destroyed = true
      cleanup()
    }
  }, [])

  return <div ref={hostRef} className="fx-canvas-host" aria-hidden="true" />
}
