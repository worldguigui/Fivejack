import { Howl, Howler } from 'howler'
import { synthSourceFor } from './synth'
import { GLOBAL_MAX_CONCURRENT, HUM_CONFIG, SOUND_CONFIG, type SoundId, type SoundConfig } from './soundConfig'

export type { SoundId } from './soundConfig'

/**
 * 统一音效管理模块。
 * 所有音效必须经由此处播放（音效与游戏事件绑定），组件不得自行播放音频。
 *
 * <p>外部音频素材为主体（soundConfig.ts 配置路径与播放策略），运行时合成器
 * （synth.ts）保留为备用来源：素材缺失/加载失败时按配置回退到合成音并记录日志。
 * 职责：资源加载与预加载、Howl 实例缓存、普通音效播放（节流/优先级/并发）、
 * 循环环境音（压迫低鸣 hum）的会话式管理、全局音量与静音。</p>
 */

/** 单个音效的加载状态（可通过 debugState 查询，方便排查素材问题）。 */
export type SoundLoadStatus =
  | 'loading' // 外部素材尚未加载完成（懒加载条目在首次播放前停留于此）
  | 'ready' // 外部素材加载成功
  | 'synth-fallback' // 素材缺失/加载失败，按配置回退到合成音
  | 'unavailable' // 素材加载失败且未配置合成回退，播放被跳过

interface SoundEntry {
  config: SoundConfig
  howl: Howl | null
  status: SoundLoadStatus
}

/** 一条在播记录（全局并发与优先级抢占的记账单元）。 */
interface ActivePlay {
  soundId: SoundId
  priority: number
  startedAt: number
  howl: Howl
  playId: number
}

/** hum 淡出收尾（防止淡出期间新会话重启导致双实例循环）。 */
interface PendingHumStop {
  howl: Howl
  playId: number
  timer: number
}

export interface SoundStatusView {
  id: SoundId
  status: SoundLoadStatus
  src: string[]
  loop: boolean
  activeInstances: number
  playCount: number
}

export interface PressureStateView {
  /** 当前压迫会话标识（对局 gameId）；null = 无会话（不触发 hum）。 */
  sessionKey: string | null
  started: boolean
  tier: number
  targetVolume: number
  targetRate: number
  playing: boolean
}

class AudioManagerImpl {
  private entries = new Map<SoundId, SoundEntry>()
  /** 在播记录，键为 `${soundId}:${playId}`（Howler 的 playId 只在单个 Howl 内唯一）。 */
  private activePlays = new Map<string, ActivePlay>()
  private activeBySound = new Map<SoundId, number>()
  private playCount = new Map<SoundId, number>()
  private lastPlayed = new Map<SoundId, number>()
  private ready = false
  private muted = false
  private volume = 0.7

  // ---- 压迫低鸣 hum（会话式循环环境音，独立于普通音效并发/节流） ----
  private pressureKey: string | null = null
  private pressureTier = 0
  private humStarted = false
  private humPlayId: number | null = null
  private humHowl: Howl | null = null
  private humTargetVolume = 0
  private humTargetRate = 1
  private pendingHumStop: PendingHumStop | null = null
  private rateRampTimer: number | undefined

  /** 在首次用户交互后调用（浏览器自动播放策略）。幂等。 */
  init() {
    if (this.ready) return
    for (const [id, config] of Object.entries(SOUND_CONFIG)) {
      this.entries.set(id as SoundId, { config, howl: null, status: 'loading' })
    }
    this.ready = true
    Howler.volume(this.muted ? 0 : this.volume)
    for (const [id, entry] of this.entries) this.attachExternal(id, entry)
  }

  /** 按需合成指定 SoundId 的备用音源（单个合成，见 synth.ts 的惰性配方表）。 */
  private synthSource(id: SoundId): string | null {
    return synthSourceFor(id)
  }

  /** 创建外部素材 Howl 并登记加载结果（失败按配置回退，绝不阻塞游戏启动）。 */
  private attachExternal(id: SoundId, entry: SoundEntry) {
    const cfg = entry.config
    if (!cfg.src.length) {
      this.fallback(id, entry)
      return
    }
    const howl = new Howl({
      src: cfg.src.map(path => new URL(path, location.origin + import.meta.env.BASE_URL).href),
      format: cfg.formats,
      volume: cfg.volume,
      loop: cfg.loop,
      rate: cfg.rate,
      preload: cfg.preload,
      html5: false,
    })
    entry.howl = howl
    howl.once('load', () => {
      if (entry.howl === howl) entry.status = 'ready'
    })
    howl.once('loaderror', () => {
      if (entry.howl !== howl) return // 已回退过
      this.fallback(id, entry)
    })
  }

  private fallback(id: SoundId, entry: SoundEntry) {
    const cfg = entry.config
    const synth = cfg.fallback === 'synth' && this.synthSource(id)
    entry.howl = synth ? new Howl({ src: [synth], format: ['wav'], volume: cfg.volume, loop: cfg.loop, rate: cfg.rate }) : null
    entry.status = synth ? 'synth-fallback' : 'unavailable'
    if (cfg.src.length) console.warn('[audio]', id, cfg.src, entry.status)
  }

  // ---------------------------------------------------------------------------
  // 全局音量与静音
  // ---------------------------------------------------------------------------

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

  // ---------------------------------------------------------------------------
  // 普通音效播放（节流 / 并发 / 优先级抢占均按 SoundId 配置）
  // ---------------------------------------------------------------------------

  play(id: SoundId, opts?: { volume?: number; throttleMs?: number }) {
    if (!this.ready || this.muted) return
    const entry = this.entries.get(id)
    if (!entry) return
    const cfg = entry.config
    if (cfg.loop) return // 循环环境音走压迫会话接口，不占用普通音效通道
    // 节流：配置优先，调用方可覆盖
    const now = performance.now()
    const throttle = opts?.throttleMs ?? cfg.throttleMs
    const volumeOverride = opts?.volume
    const last = this.lastPlayed.get(id) ?? -Infinity
    if (now - last < throttle) return
    const howl = entry.howl
    if (!howl) return // unavailable
    // 并发：单音效实例上限 → 全局上限（必要时按优先级抢占更低者在播实例）
    if ((this.activeBySound.get(id) ?? 0) >= cfg.maxInstances) return
    if (this.activePlays.size >= GLOBAL_MAX_CONCURRENT && !this.stealLowestSlot(cfg.priority)) return
    this.lastPlayed.set(id, now)
    const playId = howl.play()
    howl.volume(cfg.volume * (volumeOverride ?? 1), playId)
    howl.rate(cfg.rate, playId)
    this.trackActive(id, playId, cfg.priority, howl)
    this.playCount.set(id, (this.playCount.get(id) ?? 0) + 1)
  }

  /** 全局并发占满时，挤掉优先级最低的在播实例（同级不挤，避免互踢）。 */
  private stealLowestSlot(priority: number): boolean {
    let victim: ActivePlay | null = null
    for (const play of this.activePlays.values()) {
      if (
        play.priority < priority &&
        (victim === null || play.priority < victim.priority || play.startedAt < victim.startedAt)
      ) {
        victim = play
      }
    }
    if (victim === null) return false
    victim.howl.stop(victim.playId) // 触发 stop → releasePlay 释放名额
    return true
  }

  /** 登记在播实例，并在其自然结束/被停止时释放（事件按 playId 作用域过滤）。 */
  private trackActive(id: SoundId, playId: number, priority: number, howl: Howl) {
    const key = `${id}:${playId}`
    const record: ActivePlay = { soundId: id, priority, startedAt: performance.now(), howl, playId }
    this.activePlays.set(key, record)
    this.activeBySound.set(id, (this.activeBySound.get(id) ?? 0) + 1)
    const release = () => {
      if (this.activePlays.get(key) !== record) return
      this.activePlays.delete(key)
      const left = (this.activeBySound.get(id) ?? 1) - 1
      if (left <= 0) this.activeBySound.delete(id)
      else this.activeBySound.set(id, left)
      howl.off('end', onEnd)
      howl.off('stop', onEnd)
    }
    // 同一 Howl 可多实例并发：Howler 事件按实例 id 广播，这里只认自己的 playId
    const onEnd = (endedId?: number) => {
      if (endedId === playId) release()
    }
    howl.on('end', onEnd)
    howl.on('stop', onEnd)
  }

  // ---------------------------------------------------------------------------
  // 压迫低鸣 hum：会话式循环环境音（§音效系统·环境音）
  //
  // 会话 = 一场对局（gameId）。会话内任意手牌（庄家/玩家）的倍率层级首次达到
  // triggerTier 即启动并缓入；启动后持续到会话结束（退出房间/对局销毁），
  // 不随层级回落或选中手牌变化而停止。层级变化只平滑调整音量与播放速率。
  // ---------------------------------------------------------------------------

  /** 开始一个新的压迫会话（新对局开始时调用；同 key 幂等，换 key 自动收尾旧会话）。 */
  beginPressureSession(key: string) {
    if (!this.ready) this.init()
    if (this.pressureKey === key) return
    this.stopHum(true)
    this.pressureKey = key
    this.pressureTier = 0
  }

  /**
   * 上报当前全局最高压迫层级（庄家与所有手牌的最高倍率层级，与选中手牌无关）。
   * 未启动时达到触发层级 → 启动；已启动时按层级平滑重定音量/速率（层级回落不停止）。
   */
  updatePressureTier(tier: number) {
    if (this.pressureKey === null) return
    const t = Math.max(0, Math.min(HUM_CONFIG.maxTier, Math.round(tier)))
    this.pressureTier = t
    if (!this.humStarted) {
      if (t < HUM_CONFIG.triggerTier) return
      this.startHum()
      return
    }
    // 启动后层级跌破触发值不停止：按触发层级的目标值作为音量/速率下限
    const effective = Math.max(t, HUM_CONFIG.triggerTier)
    this.retargetHum(effective)
  }

  /** 结束会话（离开房间/对局销毁）：淡出停止 hum 并清理全部相关状态。 */
  endPressureSession() {
    this.pressureKey = null
    this.pressureTier = 0
    this.stopHum(false)
  }

  /**
   * 层级 → 目标音量/速率：精确层级优先；缺项时回退到最近的更高已配置层级
   * （`triggerTier` 可调，层级表缺档时不能让 hum 启动路径抛错）。
   */
  private humTargetFor(tier: number): { volume: number; rate: number } | null {
    const table = HUM_CONFIG.tierTargets
    if (table[tier]) return table[tier]
    const keys = Object.keys(table)
      .map(Number)
      .sort((a, b) => a - b)
    const nearest = keys.find((k) => k >= tier) ?? keys[keys.length - 1]
    return nearest === undefined ? null : table[nearest]
  }

  private startHum() {
    const entry = this.entries.get('hum')
    const howl = entry?.howl
    if (!howl || entry.status === 'unavailable') return
    // 目标音量/速率必须先解析成功再开播：配置缺档时宁可不启动，也不留下失控实例
    const target = this.humTargetFor(this.pressureTier)
    if (!target) {
      console.warn(`[audio] HUM_CONFIG.tierTargets 未配置层级 ${this.pressureTier} 的目标音量，跳过 hum`)
      return
    }
    // 上一次淡出尚未收尾时立即硬停旧实例，保证循环音恒为单实例
    if (this.pendingHumStop) {
      window.clearTimeout(this.pendingHumStop.timer)
      this.pendingHumStop.howl.stop(this.pendingHumStop.playId)
      this.pendingHumStop = null
    }
    // 按需加载：preload=false 的循环 Howl 必须显式触发加载（play() 只会入队等待）
    if (howl.state() === 'unloaded') howl.load()
    const playId = howl.play()
    this.humHowl = howl
    this.humPlayId = playId
    this.humStarted = true
    this.humTargetVolume = target.volume
    this.humTargetRate = target.rate
    this.stopRateRamp()
    howl.volume(0, playId)
    howl.rate(target.rate, playId)
    howl.fade(0, target.volume, HUM_CONFIG.fadeInMs, playId)
    this.playCount.set('hum', (this.playCount.get('hum') ?? 0) + 1)
  }

  private retargetHum(effectiveTier: number) {
    const target = this.humTargetFor(effectiveTier)
    if (!target) return
    if (target.volume === this.humTargetVolume && target.rate === this.humTargetRate) return
    this.humTargetVolume = target.volume
    this.humTargetRate = target.rate
    const howl = this.humHowl
    const playId = this.humPlayId
    if (!howl || playId === null) return
    const current = howl.volume(playId)
    howl.fade(typeof current === 'number' ? current : target.volume, target.volume, HUM_CONFIG.transitionMs, playId)
    this.rampRateTo(target.rate)
  }

  /** Howler 无速率渐变 API：用小步进定时器线性逼近目标速率（会话收尾时清理）。 */
  private rampRateTo(target: number) {
    this.stopRateRamp()
    const howl = this.humHowl
    const playId = this.humPlayId
    if (!howl || playId === null) return
    const current = howl.rate(playId)
    const from = typeof current === 'number' ? current : target
    const steps = Math.max(1, Math.round(HUM_CONFIG.transitionMs / HUM_CONFIG.rateRampStepMs))
    let step = 0
    this.rateRampTimer = window.setInterval(() => {
      if (playId !== this.humPlayId) {
        this.stopRateRamp()
        return
      }
      step++
      const value = from + (target - from) * (step / steps)
      howl.rate(step >= steps ? target : value, playId)
      if (step >= steps) this.stopRateRamp()
    }, HUM_CONFIG.rateRampStepMs)
  }

  private stopRateRamp() {
    if (this.rateRampTimer !== undefined) {
      window.clearInterval(this.rateRampTimer)
      this.rateRampTimer = undefined
    }
  }

  /** 停止 hum 实例：fast=true 会话切换（快速收音），false=会话结束（自然淡出）。 */
  private stopHum(fast: boolean) {
    this.stopRateRamp()
    this.humStarted = false
    this.humTargetVolume = 0
    this.humTargetRate = 1
    if (this.pendingHumStop) {
      window.clearTimeout(this.pendingHumStop.timer)
      this.pendingHumStop.howl.stop(this.pendingHumStop.playId)
      this.pendingHumStop = null
    }
    const howl = this.humHowl
    const playId = this.humPlayId
    this.humHowl = null
    this.humPlayId = null
    if (!howl || playId === null) return
    const fadeMs = fast ? 150 : HUM_CONFIG.fadeOutMs
    const current = howl.volume(playId)
    howl.fade(typeof current === 'number' ? current : 0, 0, fadeMs, playId)
    this.pendingHumStop = {
      howl,
      playId,
      timer: window.setTimeout(() => {
        howl.stop(playId)
        if (this.pendingHumStop?.playId === playId) this.pendingHumStop = null
      }, fadeMs + 50),
    }
  }

  // ---------------------------------------------------------------------------
  // 状态查询（调试/自动化探针用；开发构建下经 window.__fdAudio 暴露）
  // ---------------------------------------------------------------------------

  getSoundStatuses(): SoundStatusView[] {
    return [...this.entries.entries()].map(([id, entry]) => ({
      id,
      status: entry.status,
      src: entry.config.src,
      loop: entry.config.loop,
      activeInstances: this.activeBySound.get(id) ?? 0,
      playCount: this.playCount.get(id) ?? 0,
    }))
  }

  getPressureState(): PressureStateView {
    return {
      sessionKey: this.pressureKey,
      started: this.humStarted,
      tier: this.pressureTier,
      targetVolume: this.humTargetVolume,
      targetRate: this.humTargetRate,
      playing: this.humPlayId !== null,
    }
  }
}

export const AudioManager = new AudioManagerImpl()

// 开发构建暴露调试句柄：控制台 / 自动化探针可查询加载与播放状态
if (import.meta.env.DEV) {
  ;(window as unknown as { __fdAudio?: AudioManagerImpl }).__fdAudio = AudioManager
}
