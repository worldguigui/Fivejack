import { create } from 'zustand'
import { api, ApiError, type StartParams } from '../api/client'
import { AudioManager, type SoundId } from '../audio/AudioManager'
import { settleIntensity, tierOf } from './pressure'
import { fxBus } from '../effects/fxBus'
import type {
  DisplayCard,
  DisplayState,
  GameEvent,
  GameView,
  HandDisplay,
  TickerEntry,
} from './types'

/** 与后端 GameEngine.STARTING_BALANCE 对应（仅用于回放开场余额动画）。 */
const STARTING_BALANCE = 5000

/** 事件回放节奏（毫秒）。 */
const DELAYS: Record<string, number> = {
  GameStarted: 200,
  PhaseChanged: 420,
  CardDealt: 430,
  CardRevealed: 680,
  MultiplierChanged: 640,
  HandStood: 480,
  HandBusted: 780,
  JackFormed: 1500,
  FiveDragonFormed: 1650,
  OperationTimedOut: 620,
  DealerHoleRevealed: 980,
  DealerDrew: 500,
  DealerStood: 420,
  DealerBusted: 980,
  DealerFiveDragon: 1450,
  DealerBlackjack: 1500,
  DealerInitialTwentyOne: 980,
  HandSettled: 980,
  BalanceChanged: 130,
  DeckReshuffled: 320,
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/** 展示用点数估算（动画期间使用，回放结束后以服务端快照为准）。
 *  与后端 HandValueCalculator 同一套自适应规则：A=1/11、王=0/10，弹性 +10 直到不超过爆牌线。 */
const TEN_VALUE = new Set(['TEN', 'JACK', 'QUEEN', 'KING'])
const FACE_VALUE: Record<string, number> = {
  TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9,
}

function basePoints(cards: DisplayCard[]): { total: number; flexible: number } {
  let total = 0
  let flexible = 0
  for (const c of cards) {
    if (!c.faceUp || !c.rank) continue
    if (c.rank === 'ACE') {
      total += 1
      flexible++
    } else if (c.rank === 'JOKER_SMALL' || c.rank === 'JOKER_BIG') {
      total += 0
      flexible++
    } else if (TEN_VALUE.has(c.rank)) {
      total += 10
    } else {
      total += FACE_VALUE[c.rank] ?? 0
    }
  }
  return { total, flexible }
}

function handPoints(cards: DisplayCard[], bustLimit: number): number {
  const { total, flexible } = basePoints(cards)
  let value = total
  let remaining = flexible
  while (remaining > 0 && value + 10 <= bustLimit) {
    value += 10
    remaining--
  }
  return value
}

function displayFromView(view: GameView): DisplayState {
  return {
    dealer: {
      cards: view.dealer.cards.map((c) => ({ suit: c.suit, rank: c.rank, faceUp: c.faceUp })),
      faceUpPoints: view.dealer.faceUpPoints,
      fullPoints: view.dealer.fullPoints,
      multiplier: view.dealer.multiplier,
      holeRevealed: view.dealer.holeRevealed,
      status: view.dealer.status,
    },
    hands: view.player.hands.map((h) => ({
      id: h.id,
      cards: h.cards.map((c) => ({ suit: c.suit, rank: c.rank, faceUp: c.faceUp })),
      points: h.visiblePoints,
      multiplier: h.multiplier ?? 0,
      status: h.status,
      busted: h.busted ?? false,
      settled: h.settled,
      result: h.result,
      fxSeq: 0,
    })),
    balance: view.player.balance ?? 0,
  }
}

function blankDisplay(view: GameView, balance: number = STARTING_BALANCE): DisplayState {
  return {
    dealer: {
      cards: [],
      faceUpPoints: 0,
      fullPoints: null,
      multiplier: 1,
      holeRevealed: false,
      status: null,
    },
    hands: view.player.hands.map((h) => ({
      id: h.id,
      cards: [],
      points: 0,
      multiplier: 1,
      status: 'PLAYING',
      busted: false,
      settled: false,
      result: null,
      fxSeq: 0,
    })),
    balance,
  }
}

function copyDisplay(d: DisplayState): DisplayState {
  return {
    dealer: { ...d.dealer, cards: d.dealer.cards.map((c) => ({ ...c })) },
    hands: d.hands.map((h) => ({ ...h, cards: h.cards.map((c) => ({ ...c })), fxSeq: h.fxSeq })),
    balance: d.balance,
  }
}

function displayEquals(a: DisplayState, b: DisplayState): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

let pumping = false
let tickerSeq = 0
/** 已消费的事件游标（对应服务端事件流下标，用于增量拉取）。 */
let cursor = 0
/** 轮询在途标记（防止并发轮询造成事件重复入队）。 */
let pollInFlight = false
/** 本次页面加载是否已上报过后端（模块级，保证一次）。 */
let freshLoadNotified = false
/** 刷新后尚未重开：下一次“再来一局”由服务端从初始筹码开始。 */
let freshRestartPending = false

interface StoreState {
  view: GameView | null
  display: DisplayState | null
  busy: boolean
  ticker: TickerEntry[]
  selectedId: string | null
  muted: boolean
  volume: number

  startGame(params: StartParams): Promise<void>
  restartGame(): Promise<void>
  notifyFreshLoad(): Promise<void>
  poll(): Promise<void>
  applyPolled(view: GameView): void
  hit(): Promise<void>
  stand(): Promise<void>
  dealerStepOnce(): Promise<void>
  select(id: string): void
  pushTicker(text: string, kind?: TickerEntry['kind']): void
  pushError(e: unknown): void
  toggleMute(): void
  setVolume(v: number): void
}

export const useGameStore = create<StoreState>((set, get) => {
  // ------------------------------------------------------------------
  // 内部辅助
  // ------------------------------------------------------------------

  function currentQueue(): GameEvent[] {
    // queue 不放入 zustand state：避免高频 set 触发渲染，仅供泵消费。
    return queue
  }

  const queue: GameEvent[] = []

  function enqueue(events: GameEvent[]) {
    if (events.length === 0) return
    queue.push(...events)
    void pump()
  }

  function updateHand(handId: string, mutate: (h: HandDisplay) => void) {
    const display = get().display
    if (!display) return
    const next = copyDisplay(display)
    const hand = next.hands.find((h) => h.id === handId)
    if (!hand) return
    mutate(hand)
    set({ display: next })
  }

  function updateDealer(mutate: (d: DisplayState['dealer']) => void) {
    const display = get().display
    if (!display) return
    const next = copyDisplay(display)
    mutate(next.dealer)
    set({ display: next })
  }

  function bustLimit(): number {
    return get().view?.rules.bustLimit ?? 21
  }

  function refreshPoints(hand: HandDisplay) {
    hand.points = handPoints(hand.cards, bustLimit())
  }

  /** 把单个事件应用到展示状态，并触发对应音效与特效请求。 */
  function applyEvent(ev: GameEvent) {
    switch (ev.type) {
      case 'GameStarted':
        get().pushTicker(`对局开始：${ev.handCount} 组手牌（底注 ${ev.baseBet} 仅作结算基数，不预扣）`, 'info')
        break

      case 'PhaseChanged':
        AudioManager.play('phase')
        get().pushTicker(
          ev.newPhase === 'DEALER_TURN'
            ? '所有手牌已结束操作，进入庄家回合'
            : ev.newPhase === 'SETTLED'
              ? '本局结算完成'
              : '进入操作阶段',
          'info',
        )
        break

      case 'CardDealt': {
        const card: DisplayCard =
          ev.faceUp && ev.card
            ? { suit: ev.card.suit, rank: ev.card.rank, faceUp: true }
            : { suit: null, rank: null, faceUp: false }
        if (ev.handId === 'dealer') {
          updateDealer((d) => {
            d.cards.push(card)
            d.faceUpPoints = handPoints(d.cards.filter((c) => c.faceUp), bustLimit())
          })
          AudioManager.play('deal', { volume: 0.8 })
          fxBus.emit({ effect: 'dealerglow', anchorId: 'dealer', intensity: 0.4 })
        } else {
          updateHand(ev.handId, (h) => {
            h.cards.push(card)
            refreshPoints(h)
          })
          // 发牌（暗牌轮）与抽牌（明牌 HIT）区分音色（§14.4）
          AudioManager.play(ev.faceUp ? 'draw' : 'deal')
        }
        break
      }

      case 'CardRevealed': {
        if (!ev.card) break
        const revealed = ev.card
        if (ev.handId === 'dealer') {
          // 庄家揭暗牌（第四轮开场/提前比点揭牌）
          updateDealer((d) => {
            if (d.cards[ev.cardIndex]) {
              d.cards[ev.cardIndex] = { suit: revealed.suit, rank: revealed.rank, faceUp: true }
            } else {
              d.cards.push({ suit: revealed.suit, rank: revealed.rank, faceUp: true })
            }
            if (d.cards.every((c) => c.faceUp)) {
              d.faceUpPoints = handPoints(d.cards, bustLimit())
            }
          })
          AudioManager.play('flip')
          break
        }
        updateHand(ev.handId, (h) => {
          if (h.cards[ev.cardIndex]) {
            h.cards[ev.cardIndex] = { suit: revealed.suit, rank: revealed.rank, faceUp: true }
            refreshPoints(h)
          }
        })
        AudioManager.play('flip')
        break
      }

      case 'MultiplierChanged': {
        updateHand(ev.handId, (h) => {
          h.multiplier = ev.newValue
          h.fxSeq++
        })
        if (ev.reason === 'HIT') {
          const tier = Math.min(5, tierOf(ev.newValue) || 1)
          AudioManager.play(`multiplier${tier}` as SoundId, { throttleMs: 120 })
          fxBus.emit({ effect: 'multiplier', anchorId: ev.handId, intensity: tierOf(ev.newValue) / 5 })
        }
        // FIVE_DRAGON / JACK 的声音由对应专属事件触发
        break
      }

      case 'HandStood':
        updateHand(ev.handId, (h) => {
          h.status = 'STAND'
        })
        AudioManager.play('stamp')
        get().pushTicker(ev.byTimeout ? `${ev.handId} 超时自动停牌` : `${ev.handId} 停牌，待比点`, 'neutral')
        break

      case 'HandBusted': {
        // 爆牌只标记内部牌型：操作状态保持 PLAYING（§5.2），仅五张爆牌抽满自动结束为 BUST。
        updateHand(ev.handId, (h) => {
          h.busted = true
          if (h.cards.length >= (get().view?.rules.fiveDragonCardCount ?? 5)) {
            h.status = 'BUST'
          }
        })
        AudioManager.play('bust')
        fxBus.emit({ effect: 'bust', anchorId: ev.handId, intensity: 0.7 })
        // 爆牌≠结算：停止抽牌、可停牌，胜负待庄家比点确认（§5.2）
        get().pushTicker(`${ev.handId} 爆牌（${ev.points} 点）！停止抽牌，可停牌等待比点`, 'bad')
        break
      }

      case 'JackFormed':
        updateHand(ev.handId, (h) => {
          h.status = 'JACK'
        })
        AudioManager.play('jack')
        fxBus.emit({ effect: 'jack', anchorId: ev.handId, intensity: 1 })
        get().pushTicker(`★ JACK！${ev.handId} 初始两张 21 点，固定收益 ${ev.bonus}！`, 'epic')
        break

      case 'FiveDragonFormed':
        updateHand(ev.handId, (h) => {
          h.status = 'FIVE_DRAGON'
        })
        AudioManager.play('fiveDragon')
        fxBus.emit({ effect: 'dragon', anchorId: ev.handId, intensity: 1 })
        get().pushTicker(`五小龙！${ev.handId} 五张 ${ev.points} 点，倍率 ×${ev.multiplier}`, 'epic')
        break

      case 'OperationTimedOut':
        AudioManager.play('timeout')
        get().pushTicker('操作时间到，所有手牌自动停牌', 'bad')
        break

      case 'DealerHoleRevealed':
        updateDealer((d) => {
          d.holeRevealed = true
          d.fullPoints = ev.total
          d.faceUpPoints = ev.total
        })
        AudioManager.play('dealerReveal')
        fxBus.emit({ effect: 'reveal', anchorId: 'dealer', intensity: 1 })
        get().pushTicker(`庄家揭开暗牌：${ev.total} 点`, 'info')
        break

      case 'DealerDrew':
        updateDealer((d) => {
          d.cards.push({ suit: ev.card.suit, rank: ev.card.rank, faceUp: true })
          d.fullPoints = ev.total
          d.faceUpPoints = ev.total
        })
        AudioManager.play('dealerHit', { throttleMs: 100 })
        break

      case 'DealerStood':
        updateDealer((d) => {
          d.status = 'STAND'
        })
        AudioManager.play('stamp', { volume: 0.7 })
        get().pushTicker(`庄家停牌（${ev.total} 点）`, 'info')
        break

      case 'DealerBusted':
        updateDealer((d) => {
          d.status = 'BUST'
        })
        AudioManager.play('dealerBust')
        fxBus.emit({ effect: 'dealerbust', anchorId: 'dealer', intensity: 1 })
        get().pushTicker(`庄家爆牌（${ev.total} 点）！所有未比点手牌获胜`, 'good')
        break

      case 'DealerFiveDragon':
        updateDealer((d) => {
          d.status = 'FIVE_DRAGON'
        })
        AudioManager.play('fiveDragon')
        fxBus.emit({ effect: 'dragon', anchorId: 'dealer', intensity: 0.9 })
        get().pushTicker(`庄家组成五小龙（${ev.total} 点）！`, 'info')
        break

      case 'DealerBlackjack':
        updateDealer((d) => {
          d.status = 'JACK'
        })
        AudioManager.play('jack')
        fxBus.emit({ effect: 'jack', anchorId: 'dealer', intensity: 0.6 })
        get().pushTicker(`庄家 Jack（${ev.total} 点）！按 21 点正常比点`, 'info')
        break

      case 'HandSettled': {
        updateHand(ev.handId, (h) => {
          h.settled = true
          h.result = {
            outcome: ev.outcome,
            playerMultiplier: ev.playerMultiplier,
            dealerMultiplier: ev.dealerMultiplier,
            amount: ev.amount,
            playerDelta: ev.playerDelta,
            earlyComparison: ev.earlyComparison,
            note: ev.note,
          }
        })
        switch (ev.outcome) {
          case 'WIN':
            AudioManager.play('win')
            fxBus.emit({ effect: 'win', anchorId: ev.handId, intensity: settleIntensity(ev.playerMultiplier) })
            get().pushTicker(
              `${ev.handId} 胜利！${ev.amount > 0 ? `收益 +${ev.playerDelta}（100×${ev.playerMultiplier}×${ev.dealerMultiplier}）` : ''}`,
              'good')
            break
          case 'JACK_WIN':
            get().pushTicker(`${ev.handId} JACK 收益 +${ev.playerDelta}（固定）`, 'epic')
            break
          case 'LOSE':
            AudioManager.play('lose')
            fxBus.emit({ effect: 'lose', anchorId: ev.handId, intensity: settleIntensity(ev.playerMultiplier) })
            get().pushTicker(`${ev.handId} 落败，支付 ${-ev.playerDelta}（100×${ev.playerMultiplier}×${ev.dealerMultiplier}）`, 'bad')
            break
          case 'PUSH':
            AudioManager.play('push')
            fxBus.emit({ effect: 'push', anchorId: ev.handId, intensity: 0.6 })
            get().pushTicker(`${ev.handId} 平局，不发生筹码转移（${ev.note}）`, 'neutral')
            break
        }
        break
      }

      case 'BalanceChanged':
        set((s) => {
          if (!s.display) return s
          const next = copyDisplay(s.display)
          next.balance = ev.newBalance
          return { display: next }
        })
        break

      case 'DeckReshuffled':
        get().pushTicker('牌堆耗尽，重新洗牌', 'neutral')
        break

      default:
        break
    }
  }

  /**
   * 事件泵：按序回放事件（更新状态 → 特效 → 音效 → 节奏间隔），
   * 排空后与权威快照对齐，保证动画不会造成前后端状态不一致。
   */
  async function pump() {
    if (pumping) return
    pumping = true
    set({ busy: true })
    try {
      while (queue.length > 0) {
        const ev = queue.shift() as GameEvent
        applyEvent(ev)
        await sleep(DELAYS[ev.type] ?? 150)
      }
      // 回放完成：与最新权威快照对齐（消除任何漂移）
      const view = get().view
      const display = get().display
      if (view && display && !displayEquals(display, displayFromView(view))) {
        set({ display: displayFromView(view) })
      }
      // 默认选中：仅当选中为空或指向已不存在的手牌（新局）时补选第一组可操作手牌。
      // 用户显式选中的停牌/爆牌/已结算手牌不会被抢占——环境视觉与结果反馈跟随其选中。
      const sel = get().selectedId
      const hands = get().display?.hands ?? []
      if (!sel || !hands.some((h) => h.id === sel)) {
        const activeHands = hands.filter((h) => h.status === 'PLAYING')
        set({ selectedId: activeHands[0]?.id ?? null })
      }
    } finally {
      pumping = false
      set({ busy: false })
    }
  }

  // ------------------------------------------------------------------
  // 对外 action
  // ------------------------------------------------------------------

  return {
    view: null,
    display: null,
    busy: false,
    ticker: [],
    selectedId: null,
    muted: localStorage.getItem('fd-muted') === '1',
    volume: Number(localStorage.getItem('fd-volume') ?? '0.7'),

    async startGame(params) {
      AudioManager.init()
      AudioManager.setMuted(get().muted)
      AudioManager.setVolume(get().volume)
      try {
        const view = await api.start(params)
        queue.length = 0
        cursor = 0
        set({
          view,
          display: blankDisplay(view),
          selectedId: null,
          ticker: [],
          busy: true,
        })
        enqueue(view.newEvents)
        cursor = view.eventCursor
      } catch (e) {
        get().pushError(e)
      }
    },

    async restartGame() {
      AudioManager.init()
      // 筹码跨局累积：开局动画从上一局结束余额开始，避免闪烁回初始值；
      // 若页面刚刷新过，本次重开由服务端从初始筹码开始。
      const prevBalance = freshRestartPending
        ? STARTING_BALANCE
        : (get().display?.balance ?? STARTING_BALANCE)
      freshRestartPending = false
      try {
        const view = await api.restart()
        queue.length = 0
        cursor = 0
        set({
          view,
          display: blankDisplay(view, prevBalance),
          selectedId: null,
          ticker: [],
          busy: true,
        })
        enqueue(view.newEvents)
        cursor = view.eventCursor
      } catch (e) {
        get().pushError(e)
      }
    },

    /** 页面冷启动（刷新）上报：允许下一次重新开始时回到初始筹码。 */
    async notifyFreshLoad() {
      if (freshLoadNotified) return
      freshLoadNotified = true
      try {
        await api.freshLoad()
        freshRestartPending = true
      } catch {
        /* 后端可能尚未启动，忽略 */
      }
    },

    /** 增量拉取服务端事件（游标封装在 store 内；并发轮询只保留一个在途请求）。 */
    async poll() {
      if (pollInFlight) return
      pollInFlight = true
      try {
        const view = await api.state(cursor)
        if (view) {
          get().applyPolled(view)
        }
      } catch {
        /* 后端可能尚未开局或重启中，忽略 */
      } finally {
        pollInFlight = false
      }
    },

    /** 轮询快照：首次直接同步；之后把新事件加入回放队列。 */
    applyPolled(view) {
      set({ view })
      if (!get().display) {
        // 首次接入（例如刷新页面）：直接按权威快照构建，不回放历史。
        set({ display: displayFromView(view) })
        cursor = view.eventCursor
        return
      }
      const baseIndex = view.eventCursor - view.newEvents.length
      // 防御：若响应与本地游标重叠（竞态下重复请求），裁掉已消费部分
      const fresh = view.newEvents.slice(Math.max(0, cursor - baseIndex))
      if (fresh.length > 0) {
        enqueue(fresh)
      }
      cursor = Math.max(cursor, view.eventCursor)
    },

    async hit() {
      const { display, selectedId, busy, view } = get()
      if (!display || !selectedId || busy) return
      const hand = display.hands.find((h) => h.id === selectedId)
      // 已爆牌的手牌不能再抽（§5.2-4），只能停牌
      if (!hand || hand.status !== 'PLAYING' || hand.busted || view?.phase !== 'OPERATION') return
      try {
        const view2 = await api.action(selectedId, 'HIT')
        set({ view: view2 })
        enqueue(view2.newEvents)
        cursor = Math.max(cursor, view2.eventCursor)
      } catch (e) {
        get().pushError(e)
      }
    },

    async stand() {
      const { display, selectedId, busy, view } = get()
      if (!display || !selectedId || busy) return
      const hand = display.hands.find((h) => h.id === selectedId)
      if (!hand || hand.status !== 'PLAYING' || view?.phase !== 'OPERATION') return
      try {
        const view2 = await api.action(selectedId, 'STAND')
        set({ view: view2 })
        enqueue(view2.newEvents)
        cursor = Math.max(cursor, view2.eventCursor)
      } catch (e) {
        get().pushError(e)
      }
    },

    async dealerStepOnce() {
      const { view } = get()
      if (!view || view.phase !== 'DEALER_TURN') return
      try {
        const view2 = await api.dealerAction()
        set({ view: view2 })
        enqueue(view2.newEvents)
        cursor = Math.max(cursor, view2.eventCursor)
      } catch {
        /* 庄家回合可能已被服务端自动步进 */
      }
    },

    select(id) {
      AudioManager.play('click')
      set({ selectedId: id })
    },

    pushTicker(text, kind = 'info') {
      tickerSeq++
      set((s) => ({
        ticker: [...s.ticker.slice(-40), { id: tickerSeq, text, kind }],
      }))
    },

    pushError(e) {
      const msg = e instanceof ApiError ? e.message : String(e)
      get().pushTicker(msg, 'bad')
    },

    toggleMute() {
      const muted = !get().muted
      set({ muted })
      localStorage.setItem('fd-muted', muted ? '1' : '0')
      AudioManager.setMuted(muted)
    },

    setVolume(v) {
      set({ volume: v })
      localStorage.setItem('fd-volume', String(v))
      AudioManager.setVolume(v)
    },
  }
})
