import { Howl, Howler } from 'howler'
import { buildSoundSources } from './synth'

/**
 * 统一音效管理模块。
 * 所有音效必须经由此处播放（音效与游戏事件绑定），组件不得自行播放音频。
 * - 音量统一控制；
 * - 同一音效节流，避免大量音效同时播放造成混乱；
 * - 占位音效为运行时合成的 WAV，正式资源可直接替换。
 */
export type SoundId =
  | 'deal'
  | 'draw'
  | 'flip'
  | 'multiplier1' | 'multiplier2' | 'multiplier3' | 'multiplier4' | 'multiplier5'
  | 'stamp'
  | 'bust'
  | 'win'
  | 'lose'
  | 'push'
  | 'fiveDragon'
  | 'jack'
  | 'dealerReveal'
  | 'dealerHit'
  | 'dealerBust'
  | 'phase'
  | 'timeout'
  | 'hum'
  | 'click'

class AudioManagerImpl {
  private howls = new Map<SoundId, Howl>()
  private lastPlayed = new Map<SoundId, number>()
  private concurrent = 0
  private humHowl: Howl | null = null
  private humId: number | null = null
  private currentHumTier = 0
  private ready = false
  private muted = false
  private volume = 0.7

  /** 在首次用户交互后调用（浏览器自动播放策略）。 */
  init() {
    if (this.ready) return
    const sources = buildSoundSources()
    for (const [id, src] of Object.entries(sources)) {
      this.howls.set(id as SoundId, new Howl({ src: [src], format: ['wav'], volume: 1 }))
    }
    this.humHowl = this.howls.get('hum') ?? null
    if (this.humHowl) {
      this.humHowl.loop(true)
    }
    this.ready = true
    Howler.volume(this.muted ? 0 : this.volume)
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v))
    Howler.volume(this.muted ? 0 : this.volume)
  }

  getVolume() {
    return this.volume
  }

  setMuted(muted: boolean) {
    this.muted = muted
    Howler.volume(muted ? 0 : this.volume)
  }

  isMuted() {
    return this.muted
  }

  play(id: SoundId, opts?: { volume?: number; throttleMs?: number }) {
    if (!this.ready || this.muted) return
    const now = performance.now()
    const throttle = opts?.throttleMs ?? 70
    const last = this.lastPlayed.get(id) ?? -Infinity
    if (now - last < throttle) return
    if (this.concurrent >= 6) return // 防止同时轰鸣
    const howl = this.howls.get(id)
    if (!howl) return
    this.lastPlayed.set(id, now)
    this.concurrent++
    howl.play()
    howl.once('end', () => {
      this.concurrent = Math.max(0, this.concurrent - 1)
    })
    if (opts?.volume !== undefined) {
      const base = howl.volume()
      howl.volume(opts.volume)
      howl.once('end', () => howl.volume(base))
    }
  }

  /** 倍率压迫低鸣循环：tier ≥ 3 时开启，音量随层级增强。 */
  setPressureHum(tier: number) {
    if (!this.humHowl) return
    if (tier >= 3) {
      if (this.currentHumTier !== tier) {
        this.currentHumTier = tier
      }
      if (this.humId === null) {
        this.humId = this.humHowl.play()
        this.humHowl.volume(0.5 + (tier - 3) * 0.25, this.humId ?? undefined)
        this.humHowl.rate(0.85 + (tier - 3) * 0.12, this.humId ?? undefined)
      } else if (!this.muted) {
        this.humHowl.volume(0.5 + (tier - 3) * 0.25, this.humId)
        this.humHowl.rate(0.85 + (tier - 3) * 0.12, this.humId)
      }
    } else {
      this.stopPressureHum()
    }
  }

  stopPressureHum() {
    if (this.humHowl && this.humId !== null) {
      this.humHowl.stop(this.humId)
      this.humId = null
    }
    this.currentHumTier = 0
  }
}

export const AudioManager = new AudioManagerImpl()
