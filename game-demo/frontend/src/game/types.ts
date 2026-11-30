/**
 * 与后端 JSON 契约一一对应的类型定义。
 * 后端是唯一权威：胜负结果、点数、倍率都以服务端快照与事件为准。
 */

export interface CardView {
  suit: string | null
  rank: string | null
  faceUp: boolean
}

export type HandOutcome =
  | 'JACK_WIN'
  | 'FIVE_DRAGON_WIN'
  | 'WIN'
  | 'LOSE'
  | 'PUSH'
  | 'BUST_LOSS'

export interface HandSettlementView {
  outcome: HandOutcome
  bet: number
  payout: number
  netProfit: number
  earlyComparison: boolean
  note: string
}

export type HandStatus = 'ACTIVE' | 'STOOD' | 'FIVE_DRAGON' | 'JACK' | 'BUSTED'

export interface HandView {
  id: string
  cards: CardView[]
  visiblePoints: number
  multiplier: number
  status: HandStatus
  bet: number
  settled: boolean
  result: HandSettlementView | null
}

export interface PlayerView {
  id: string
  name: string
  balance: number
  hands: HandView[]
}

export interface DealerView {
  handId: string
  cards: CardView[]
  faceUpPoints: number
  fullPoints: number | null
  cardCount: number
  holeRevealed: boolean
  status: string | null
}

export interface CountdownView {
  deadlineEpochMs: number
  remainingMs: number
  timedOut: boolean
}

export interface RulesView {
  bustLimit: number
  fiveDragonCardCount: number
  fiveDragonBonusMultiplier: number
  jackMultiplier: number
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
  /** 桌上全部玩家（联机模式；他人手牌只含明牌）。练习模式为 undefined。 */
  tablePlayers?: PlayerView[]
  /** 人类庄家的座位标识；null 表示系统庄。 */
  humanDealerId?: string | null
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
  | { type: 'PhaseChanged'; oldPhase: string; newPhase: string }
  | { type: 'CardDealt'; handId: string; ownerId: string; card: Card | null; faceUp: boolean }
  | { type: 'CardRevealed'; handId: string; cardIndex: number; card: Card | null }
  | { type: 'MultiplierChanged'; handId: string; oldValue: number; newValue: number; reason: string }
  | { type: 'HandStood'; handId: string; byTimeout: boolean }
  | { type: 'HandBusted'; handId: string; points: number }
  | { type: 'JackFormed'; handId: string; multiplier: number }
  | { type: 'FiveDragonFormed'; handId: string; multiplier: number; points: number }
  | { type: 'OperationTimedOut'; occurredAtMs: number; playerId?: string }
  | { type: 'DealerHoleRevealed'; card: Card; total: number }
  | { type: 'DealerDrew'; card: Card; total: number }
  | { type: 'DealerStood'; total: number }
  | { type: 'DealerBusted'; total: number }
  | { type: 'DealerFiveDragon'; total: number }
  | { type: 'DealerBlackjack'; total: number }
  | { type: 'HandSettled'; handId: string; outcome: HandOutcome; bet: number; payout: number; netProfit: number; multiplier: number; earlyComparison: boolean; note: string }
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
  bet: number
  cards: DisplayCard[]
  points: number
  multiplier: number
  status: HandStatus
  settled: boolean
  result: HandSettlementView | null
  /** 倍率徽章爆闪 key（动画触发用）。 */
  fxSeq: number
}

export interface DealerDisplay {
  cards: DisplayCard[]
  faceUpPoints: number
  fullPoints: number | null
  holeRevealed: boolean
  status: string | null
}

export interface DisplayState {
  dealer: DealerDisplay
  hands: HandDisplay[]
  balance: number
}

export interface TickerEntry {
  id: number
  text: string
  kind: 'info' | 'good' | 'bad' | 'neutral' | 'epic'
}
