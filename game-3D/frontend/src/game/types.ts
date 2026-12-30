/**
 * 与后端 JSON 契约一一对应的类型定义。
 * 后端是唯一权威：胜负结果、点数、倍率、结算金额都以服务端快照与事件为准。
 */

export interface CardView {
  suit: string | null
  rank: string | null
  faceUp: boolean
}

export type HandOutcome = 'JACK_WIN' | 'WIN' | 'LOSE' | 'PUSH'

export interface HandSettlementView {
  outcome: HandOutcome
  playerMultiplier: number
  dealerMultiplier: number
  /** 结算基数金额 = 100×玩家倍率×庄家倍率（Jack 固定 400，平局 0）。 */
  amount: number
  /** 本人余额变化（负数为支付）。 */
  playerDelta: number
  earlyComparison: boolean
  note: string
}

export type HandStatus = 'PLAYING' | 'STAND' | 'FIVE_DRAGON' | 'JACK' | 'BUST'

export interface HandView {
  id: string
  cards: CardView[]
  visiblePoints: number
  /** 倍率；他人 5 张未结算手牌为 null（避免泄露爆牌/五小龙）。 */
  multiplier: number | null
  /** 已按观察者权限脱敏的操作状态（爆牌但未停牌时保持 PLAYING，凭 busted 标记禁用抽牌）。 */
  status: HandStatus
  /** 内部爆牌标记：仅自己与已结算手牌可见；他人未结算手牌为 null（缺省即不可推断）。 */
  busted: boolean | null
  settled: boolean
  result: HandSettlementView | null
}

export interface PlayerView {
  id: string
  name: string
  /** 余额仅本人可见（他人为 null）。 */
  balance: number | null
  hands: HandView[]
}

export interface DealerView {
  handId: string
  cards: CardView[]
  faceUpPoints: number
  fullPoints: number | null
  /** 庄家手牌倍率（公开）。 */
  multiplier: number
  /** 本局庄家余额净变化（公开，可由结算事件推得）。 */
  roundDelta: number
  cardCount: number
  holeRevealed: boolean
  status: string | null
  /** 庄家账号余额（公开，与 room.view 座位余额同口径；系统庄桌为 null）。 */
  accountBalance: number | null
}

export interface CountdownView {
  deadlineEpochMs: number
  remainingMs: number
  /** 本次窗口总时长（60 秒 + 4 秒×组数）。 */
  durationMs: number
  timedOut: boolean
}

export interface RulesView {
  bustLimit: number
  fiveDragonCardCount: number
  baseBet: number
  jackFixedBonus: number
  minHands: number
  maxHands: number
  withJokers: boolean
}

export interface GameView {
  gameId: string
  phase: 'OPERATION' | 'DEALER_TURN' | 'SETTLED'
  baseBet: number
  rules: RulesView
  viewerPlayerId: string
  dealer: DealerView
  player: PlayerView
  countdown: CountdownView | null
  eventCursor: number
  /** 牌堆剩余数量（公开信息）。 */
  deckRemaining: number
  /** 桌上全部玩家（联机模式；他人手牌只含明牌）。练习模式为 undefined。 */
  tablePlayers?: PlayerView[]
  /** 人类庄家的座位标识；null 表示系统庄。 */
  humanDealerId?: string | null
  /** 庄家可提前比点的手牌 id（仅人类庄观察者非空）。 */
  compareCandidates?: string[]
  newEvents: GameEvent[]
}

// ---------------------------------------------------------------------------
// 事件模型（与后端 sealed GameEvent 对应，序列化带 "type" 判别字段）
// ---------------------------------------------------------------------------

export interface Card {
  suit: string
  rank: string
}

export type GameEvent =
  | { type: 'GameStarted'; gameId: string; handCount: number; baseBet: number; operationSeconds: number; operationDeadlineMs: number }
  | { type: 'PhaseChanged'; oldPhase: string; newPhase: GameView['phase'] }
  | { type: 'CardDealt'; handId: string; ownerId: string; card: Card | null; faceUp: boolean }
  | { type: 'CardRevealed'; handId: string; cardIndex: number; card: Card | null }
  | { type: 'MultiplierChanged'; handId: string; oldValue: number; newValue: number; reason: string }
  | { type: 'HandStood'; handId: string; byTimeout: boolean }
  | { type: 'HandBusted'; handId: string; points: number }
  | { type: 'JackFormed'; handId: string; bonus: number }
  | { type: 'FiveDragonFormed'; handId: string; multiplier: number; points: number }
  | { type: 'OperationTimedOut'; occurredAtMs: number; playerId?: string }
  | { type: 'DealerHoleRevealed'; total: number }
  | { type: 'DealerDrew'; card: Card; total: number }
  | { type: 'DealerStood'; total: number }
  | { type: 'DealerBusted'; total: number }
  | { type: 'DealerFiveDragon'; total: number }
  | { type: 'DealerBlackjack'; total: number }
  | { type: 'HandSettled'; handId: string; outcome: HandOutcome; playerMultiplier: number; dealerMultiplier: number; amount: number; playerDelta: number; dealerDelta: number; earlyComparison: boolean; note: string }
  | { type: 'BalanceChanged'; playerId: string; oldBalance: number; newBalance: number; delta: number; reason: string }
  | { type: 'DeckReshuffled' }

/** 前端展示用的一张牌（暗牌 suit/rank 为 null）。 */
export interface DisplayCard {
  suit: string | null
  rank: string | null
  faceUp: boolean
}

export interface HandDisplay {
  id: string
  cards: DisplayCard[]
  points: number
  multiplier: number
  status: HandStatus
  /** 本人已爆牌（操作状态仍可为 PLAYING：只能停牌，不能继续抽牌）。 */
  busted: boolean
  settled: boolean
  result: HandSettlementView | null
  /** 倍率徽章爆闪 key（动画触发用）。 */
  fxSeq: number
}

export interface DealerDisplay {
  cards: DisplayCard[]
  faceUpPoints: number
  fullPoints: number | null
  multiplier: number
  holeRevealed: boolean
  status: string | null
}

export interface DisplayState {
  phase: GameView['phase']
  dealer: DealerDisplay
  hands: HandDisplay[]
  balance: number
}

export interface TickerEntry {
  id: number
  text: string
  kind: 'info' | 'good' | 'bad' | 'neutral' | 'epic'
}
