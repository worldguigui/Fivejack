/**
 * 音频资源配置层：SoundId → 外部音频素材的映射与播放策略。
 *
 * <p>SoundId 只表示游戏事件，不代表音频文件的具体格式、路径或时长；更换素材只需
 * 修改本文件对应条目（路径/格式/音量/策略），游戏事件映射与游戏规则不动。
 * 期望的目录结构与素材清单见 public/assets/audio/README.md。缺少文件时按 {@link SoundConfig.fallback} 策略回退到合成音（synth.ts）。</p>
 */

/** 全部游戏音效事件标识（练习模式与联机模式共用同一套）。 */
export type SoundId =
  | 'deal'
  | 'knock' | 'sweep'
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

/** 外部素材缺失/加载失败时的回退策略。 */
export type SoundFallback = 'synth' | 'none'

/** 单个音效的素材与播放策略配置（每个 SoundId 独立，不假设格式/时长一致）。 */
export interface SoundConfig {
  /** 音频文件候选路径（相对 public 目录，按浏览器支持优先序，Howler 自动回退）。 */
  src: string[]
  /** 与 src 一一对应的格式扩展名（显式声明，供 Howler 格式回退与解码提示）。 */
  formats: string[]
  /** 该音效的基准音量（0~1，实际播放 = 基准 × 调用方覆盖 × 全局音量）。 */
  volume: number
  /** 是否循环（循环音效走 AudioManager 的压迫会话接口，不经 play()）。 */
  loop: boolean
  /** 基准播放速率（hum 由压迫会话动态调整，不使用该值）。 */
  rate: number
  /** 节流窗口（毫秒）：同一 SoundId 在窗口内的重复播放被丢弃。 */
  throttleMs: number
  /** 播放优先级（1~10，越大越高）：全局并发占满时可挤掉更低优先级的在播实例。 */
  priority: number
  /** 最大同时播放实例数（同一 SoundId 叠加播放的上限）。 */
  maxInstances: number
  /** 是否在初始化时预加载（关键短音效 true；较长环境音按需加载 false）。 */
  preload: boolean
  /** 素材缺失/加载失败时的回退：synth=合成音兜底；none=静默跳过（仅记录日志）。 */
  fallback: SoundFallback
}

/** 全局同时播放的普通音效上限（不含 hum 循环音，防止同时轰鸣）。 */
export const GLOBAL_MAX_CONCURRENT = 6

/** 优先级取值上限（配置校验用）。 */
export const MAX_PRIORITY = 10

/**
 * 逐条配置。src 为约定的素材路径（占位契约）：素材就位后按实际文件放入
 * public/assets/audio/ 对应目录即可生效；若实际格式/命名不同，只需改 src+formats。
 */
export const SOUND_CONFIG: Record<SoundId, SoundConfig> = {
  // ---- cards/：发牌、抽牌、翻牌、庄家牌动作 ----
  // 手势音：默认使用 synth.ts，替换时填入 src 和 formats，例如 ['assets/audio/cards/knock.wav'] 与 ['wav']。
  knock: {
    src: [], formats: [], volume: 0.94, loop: false, rate: 1,
    throttleMs: 60, priority: 7, maxInstances: 2, preload: true, fallback: 'synth',
  },
  sweep: {
    src: [], formats: [], volume: 0.72, loop: false, rate: 1,
    throttleMs: 100, priority: 5, maxInstances: 1, preload: true, fallback: 'synth',
  },
  deal: {
    src: ['assets/audio/cards/deal.ogg'], formats: ['ogg'],
    volume: 0.9, loop: false, rate: 1, throttleMs: 70, priority: 2, maxInstances: 4, preload: true,
    fallback: 'synth',
  },
  draw: {
    src: ['assets/audio/cards/draw.ogg'], formats: ['ogg'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 2, maxInstances: 4, preload: true,
    fallback: 'synth',
  },
  flip: {
    src: ['assets/audio/cards/flip.ogg'], formats: ['ogg'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 2, maxInstances: 3, preload: true,
    fallback: 'synth',
  },
  dealerReveal: {
    src: ['assets/audio/cards/dealer-reveal.ogg'], formats: ['ogg'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 6, maxInstances: 1, preload: true,
    fallback: 'synth',
  },
  dealerHit: {
    src: ['assets/audio/cards/dealer-hit.ogg'], formats: ['ogg'],
    volume: 0.9, loop: false, rate: 1, throttleMs: 100, priority: 3, maxInstances: 3, preload: true,
    fallback: 'synth',
  },

  // ---- multiplier/：倍率增长（1~5 级音高递进） ----
  multiplier1: {
    src: ['assets/audio/multiplier/multiplier-1.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 120, priority: 4, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  multiplier2: {
    src: ['assets/audio/multiplier/multiplier-2.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 120, priority: 4, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  multiplier3: {
    src: ['assets/audio/multiplier/multiplier-3.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 120, priority: 4, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  multiplier4: {
    src: ['assets/audio/multiplier/multiplier-4.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 120, priority: 4, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  multiplier5: {
    src: ['assets/audio/multiplier/multiplier-5.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 120, priority: 4, maxInstances: 2, preload: true,
    fallback: 'synth',
  },

  // ---- special/：Jack、五小龙（结算级专属事件，优先级最高、不可被挤掉） ----
  fiveDragon: {
    src: ['assets/audio/special/five-dragon.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 9, maxInstances: 1, preload: true,
    fallback: 'synth',
  },
  jack: {
    src: ['assets/audio/special/jack.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 9, maxInstances: 1, preload: true,
    fallback: 'synth',
  },

  // ---- result/：爆牌与胜负结算 ----
  bust: {
    src: ['assets/audio/result/bust.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 6, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  dealerBust: {
    src: ['assets/audio/result/dealer-bust.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 7, maxInstances: 1, preload: true,
    fallback: 'synth',
  },
  win: {
    src: ['assets/audio/result/win.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 8, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  lose: {
    src: ['assets/audio/result/lose.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 8, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  push: {
    src: [], formats: [],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 7, maxInstances: 2, preload: true,
    fallback: 'synth',
  },

  // ---- atmosphere/：贯穿对局的环境低鸣（循环、按需加载、独立于普通并发） ----
  hum: {
    src: ['assets/audio/atmosphere/hum.mp3'], formats: ['mp3'],
    volume: 0.1, loop: true, rate: 1, throttleMs: 0, priority: 0, maxInstances: 1, preload: false,
    fallback: 'synth',
  },

  // ---- ui/：按钮、印章、阶段切换、超时 ----
  stamp: {
    src: ['assets/audio/ui/stamp.mp3'], formats: ['mp3'],
    volume: 1, loop: false, rate: 1, throttleMs: 70, priority: 3, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  phase: {
    src: ['assets/audio/ui/phase.ogg'], formats: ['ogg'],
    volume: 0.8, loop: false, rate: 1, throttleMs: 70, priority: 3, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
  timeout: {
    src: [], formats: [],
    volume: 1, loop: false, rate: 1, throttleMs: 400, priority: 5, maxInstances: 1, preload: true,
    fallback: 'synth',
  },
  click: {
    src: ['assets/audio/ui/click.mp3'], formats: ['mp3'],
    volume: 0.7, loop: false, rate: 1, throttleMs: 60, priority: 1, maxInstances: 2, preload: true,
    fallback: 'synth',
  },
}

/** hum 压迫低鸣的触发与渐变参数（§音效系统·环境音）。 */
export const HUM_CONFIG = {
  /** 触发层级：全局最高倍率层级首次达到该值时启动。 */
  triggerTier: 2,
  /** 支持的最高层级（用于钳制外部输入）。 */
  maxTier: 5,
  /** 启动静音缓入时长（毫秒）。 */
  fadeInMs: 2500,
  /** 层级变化时音量/速率过渡时长（毫秒）。 */
  transitionMs: 800,
  /** 会话结束淡出时长（毫秒）。 */
  fadeOutMs: 900,
  /** 速率平滑逼近的步进间隔（毫秒）。 */
  rateRampStepMs: 50,
  /** 全局最高层级 → 目标音量/播放速率（低于 triggerTier 不播放；启动后层级跌破 triggerTier 按下限处理）。 */
  tierTargets: {
    2: { volume: 0.05, rate: 1.0 },
    3: { volume: 0.1, rate: 1.0 },
    4: { volume: 0.15, rate: 1.08 },
    5: { volume: 0.2, rate: 1.16 },
  } as Readonly<Record<number, { volume: number; rate: number }>>,
}
