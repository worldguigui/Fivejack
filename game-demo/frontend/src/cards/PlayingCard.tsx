import { memo } from 'react'
import { motion } from 'framer-motion'
import type { DisplayCard } from '../game/types'

/**
 * 扑克牌：纯 SVG 绘制牌面（角标 + 点阵/宫廷图案）与复古牌背，
 * CSS 3D 翻转 + framer-motion 飞入动画。
 */

const RED = '#a32638'
const BLACK = '#211d18'
const GOLD = '#c9a45c'
const GOLD_DARK = '#8a6d3b'

const SUIT_PATHS: Record<string, string> = {
  SPADES:
    'M50 6 C46 24 20 40 20 60 C20 73 31 80 41 75 C38 85 32 91 26 95 L74 95 C68 91 62 85 59 75 C69 80 80 73 80 60 C80 40 54 24 50 6 Z',
  HEARTS:
    'M50 93 C21 68 9 50 9 35 C9 20 20 10 33 10 C41 10 47 15 50 22 C53 15 59 10 67 10 C80 10 91 20 91 35 C91 50 79 68 50 93 Z',
  DIAMONDS:
    'M50 5 Q64 28 84 50 Q64 72 50 95 Q36 72 16 50 Q36 28 50 5 Z',
  CLUBS: 'M50 14 A16 16 0 1 1 49.9 14 Z M31 38 A16 16 0 1 1 30.9 38 Z M69 38 A16 16 0 1 1 68.9 38 Z M44 58 C46 74 40 87 35 94 L65 94 C60 87 54 74 56 58 Z',
}

/** 数字牌点阵布局（中央区域坐标，inverted 表示倒置花色）。 */
const PIP_LAYOUTS: Record<string, Array<{ x: number; y: number; inv?: boolean }>> = {
  TWO: [
    { x: 125, y: 92 },
    { x: 125, y: 258, inv: true },
  ],
  THREE: [
    { x: 125, y: 88 },
    { x: 125, y: 175 },
    { x: 125, y: 262, inv: true },
  ],
  FOUR: [
    { x: 86, y: 92 },
    { x: 164, y: 92 },
    { x: 86, y: 258, inv: true },
    { x: 164, y: 258, inv: true },
  ],
  FIVE: [
    { x: 86, y: 92 },
    { x: 164, y: 92 },
    { x: 125, y: 175 },
    { x: 86, y: 258, inv: true },
    { x: 164, y: 258, inv: true },
  ],
  SIX: [
    { x: 86, y: 92 },
    { x: 164, y: 92 },
    { x: 86, y: 175 },
    { x: 164, y: 175 },
    { x: 86, y: 258, inv: true },
    { x: 164, y: 258, inv: true },
  ],
  SEVEN: [
    { x: 86, y: 92 },
    { x: 164, y: 92 },
    { x: 125, y: 133 },
    { x: 86, y: 175 },
    { x: 164, y: 175 },
    { x: 86, y: 258, inv: true },
    { x: 164, y: 258, inv: true },
  ],
  EIGHT: [
    { x: 86, y: 92 },
    { x: 164, y: 92 },
    { x: 125, y: 133 },
    { x: 86, y: 175 },
    { x: 164, y: 175 },
    { x: 125, y: 217, inv: true },
    { x: 86, y: 258, inv: true },
    { x: 164, y: 258, inv: true },
  ],
  NINE: [
    { x: 86, y: 88 },
    { x: 164, y: 88 },
    { x: 86, y: 145 },
    { x: 164, y: 145 },
    { x: 125, y: 175 },
    { x: 86, y: 205, inv: true },
    { x: 164, y: 205, inv: true },
    { x: 86, y: 262, inv: true },
    { x: 164, y: 262, inv: true },
  ],
  TEN: [
    { x: 86, y: 88 },
    { x: 164, y: 88 },
    { x: 125, y: 120 },
    { x: 86, y: 152 },
    { x: 164, y: 152 },
    { x: 86, y: 198, inv: true },
    { x: 164, y: 198, inv: true },
    { x: 125, y: 230, inv: true },
    { x: 86, y: 262, inv: true },
    { x: 164, y: 262, inv: true },
  ],
}

const RANK_LABELS: Record<string, string> = {
  ACE: 'A',
  TWO: '2',
  THREE: '3',
  FOUR: '4',
  FIVE: '5',
  SIX: '6',
  SEVEN: '7',
  EIGHT: '8',
  NINE: '9',
  TEN: '10',
  JACK: 'J',
  QUEEN: 'Q',
  KING: 'K',
  JOKER_SMALL: '王',
  JOKER_BIG: '王',
}

function rankLabel(rank: string): string {
  return RANK_LABELS[rank] ?? rank
}

/** 王为红/黑双色：大王红、小王黑。 */
function cardColor(card: DisplayCard): string {
  if (card.rank === 'JOKER_BIG') return RED
  if (card.rank === 'JOKER_SMALL') return BLACK
  return card.suit === 'HEARTS' || card.suit === 'DIAMONDS' ? RED : BLACK
}

function CardDefs() {
  return (
    <defs>
      {/* 复古纸纹 */}
      <linearGradient id="cardPaper" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#f3ecd9" />
        <stop offset="55%" stopColor="#eae0c6" />
        <stop offset="100%" stopColor="#ddcfae" />
      </linearGradient>
      <linearGradient id="cardBackField" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#5c1118" />
        <stop offset="50%" stopColor="#46090f" />
        <stop offset="100%" stopColor="#330608" />
      </linearGradient>
      <linearGradient id="goldStroke" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#e6c78a" />
        <stop offset="50%" stopColor={GOLD} />
        <stop offset="100%" stopColor={GOLD_DARK} />
      </linearGradient>
      <filter id="paperGrain">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" result="noise" />
        <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.05 0" />
        <feComposite operator="over" in2="SourceGraphic" />
      </filter>
      {/* 牌背斜织纹 */}
      <pattern id="lattice" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="18" height="18" fill="none" />
        <line x1="0" y1="0" x2="0" y2="18" stroke={GOLD} strokeWidth="1.1" opacity="0.28" />
        <line x1="9" y1="0" x2="9" y2="18" stroke={GOLD} strokeWidth="0.5" opacity="0.16" />
      </pattern>
    </defs>
  )
}

/**
 * 共享牌面资源定义：渐变/滤镜/图案经 url(#id) 全文档解析，整个应用挂载一份即可。
 * 每张牌各自重复声明既膨胀 DOM（每张 ~10 个无效节点），又造成文档级重复 id——
 * 引用按文档序命中第一份，首张牌卸载/重排时其余牌的渐变与滤镜会瞬时失联。
 */
export function CardDefsHost() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" data-fd-card-defs="">
      <CardDefs />
    </svg>
  )
}

function SuitGlyph({ suit, x, y, size, color, inv }: { suit: string; x: number; y: number; size: number; color: string; inv?: boolean }) {
  const path = SUIT_PATHS[suit] ?? SUIT_PATHS.SPADES
  const scale = size / 100
  return (
    <path
      d={path}
      fill={color}
      transform={`translate(${x},${y}) scale(${scale}) ${inv ? 'rotate(180,50,50)' : ''} translate(-50,-50)`}
    />
  )
}

function CornerIndex({ rank, suit, color, rotate }: { rank: string; suit: string; color: string; rotate?: boolean }) {
  const label = rankLabel(rank)
  return (
    <g transform={rotate ? 'rotate(180 125 175)' : undefined}>
      <text x={22} y={44} fontSize={36} fontWeight={700} fontFamily="Georgia, 'Times New Roman', serif" fill={color} textAnchor="middle">
        {label}
      </text>
      <SuitGlyph suit={suit} x={9} y={52} size={27} color={color} />
    </g>
  )
}

function FaceArt({ rank, suit, color }: { rank: string; suit: string; color: string }) {
  if (rank === 'JOKER_BIG' || rank === 'JOKER_SMALL') {
    // 王：星冠 + 大字 + 放射线（0/10 点弹性牌）
    return (
      <g>
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2
          return (
            <line
              key={i}
              x1={125 + Math.cos(a) * 56}
              y1={175 + Math.sin(a) * 56}
              x2={125 + Math.cos(a) * 84}
              y2={175 + Math.sin(a) * 84}
              stroke={GOLD}
              strokeWidth={1.2}
              opacity={0.6}
            />
          )
        })}
        <circle cx={125} cy={175} r={50} fill="none" stroke="url(#goldStroke)" strokeWidth={2} />
        <path
          d="M125 132 L133 154 L156 154 L138 168 L145 190 L125 176 L105 190 L112 168 L94 154 L117 154 Z"
          fill={color}
          opacity={0.9}
        />
        <text
          x={125}
          y={228}
          fontSize={54}
          fontWeight={700}
          fontFamily="'Songti SC', Georgia, serif"
          fill={color}
          textAnchor="middle"
        >
          王
        </text>
        <text x={125} y={252} fontSize={14} fill={GOLD_DARK} textAnchor="middle" letterSpacing={4}>
          {rank === 'JOKER_BIG' ? '大 · JOKER' : '小 · JOKER'}
        </text>
      </g>
    )
  }
  if (rank === 'ACE') {
    return (
      <g>
        {/* 放射细线 */}
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2
          const r1 = 58
          const r2 = 86
          return (
            <line
              key={i}
              x1={125 + Math.cos(a) * r1}
              y1={175 + Math.sin(a) * r1}
              x2={125 + Math.cos(a) * r2}
              y2={175 + Math.sin(a) * r2}
              stroke={GOLD}
              strokeWidth={1.2}
              opacity={0.6}
            />
          )
        })}
        <circle cx={125} cy={175} r={44} fill="none" stroke={GOLD} strokeWidth={1.4} opacity={0.7} />
        <SuitGlyph suit={suit} x={82} y={132} size={86} color={color} />
      </g>
    )
  }
  if (rank === 'JACK' || rank === 'QUEEN' || rank === 'KING') {
    const label = rankLabel(rank)
    return (
      <g>
        <circle cx={125} cy={175} r={62} fill="none" stroke={GOLD} strokeWidth={2.2} />
        <circle cx={125} cy={175} r={55} fill="none" stroke={GOLD_DARK} strokeWidth={1} opacity={0.8} />
        <text
          x={125}
          y={213}
          fontSize={96}
          fontWeight={700}
          fontFamily="Georgia, 'Times New Roman', serif"
          fill={color}
          textAnchor="middle"
        >
          {label}
        </text>
        <SuitGlyph suit={suit} x={110} y={118} size={30} color={color} />
        <SuitGlyph suit={suit} x={110} y={202} size={30} color={color} inv />
        {/* 冠饰 */}
        <path
          d="M95 118 L104 104 L113 114 L125 98 L137 114 L146 104 L155 118 Z"
          fill="none"
          stroke={GOLD}
          strokeWidth={1.6}
          opacity={rank === 'KING' ? 0.95 : rank === 'QUEEN' ? 0.6 : 0.35}
        />
      </g>
    )
  }
  const pips = PIP_LAYOUTS[rank] ?? []
  return (
    <g>
      {pips.map((p, i) => (
        <SuitGlyph key={i} suit={suit} x={p.x - 15} y={p.y - 15} size={30} color={color} inv={p.inv} />
      ))}
    </g>
  )
}

function CardFace({ card }: { card: DisplayCard }) {
  const color = cardColor(card)
  return (
    <svg viewBox="0 0 250 350" className="card-svg">
      <rect x={1} y={1} width={248} height={348} rx={14} fill="url(#cardPaper)" stroke="#8a6d3b" strokeWidth={1.5} filter="url(#paperGrain)" />
      <rect x={8} y={8} width={234} height={334} rx={10} fill="none" stroke="url(#goldStroke)" strokeWidth={2.6} />
      <rect x={14} y={14} width={222} height={322} rx={8} fill="none" stroke={color} strokeWidth={0.8} opacity={0.5} />
      {/* 角饰 */}
      <path d="M20 32 Q20 20 32 20" fill="none" stroke={GOLD} strokeWidth={1.6} />
      <path d="M230 318 Q230 330 218 330" fill="none" stroke={GOLD} strokeWidth={1.6} />
      <path d="M230 32 Q230 20 218 20" fill="none" stroke={GOLD} strokeWidth={1.2} opacity={0.6} />
      <path d="M20 318 Q20 330 32 330" fill="none" stroke={GOLD} strokeWidth={1.2} opacity={0.6} />
      <CornerIndex rank={card.rank ?? ''} suit={card.suit ?? ''} color={color} />
      <CornerIndex rank={card.rank ?? ''} suit={card.suit ?? ''} color={color} rotate />
      <FaceArt rank={card.rank ?? ''} suit={card.suit ?? ''} color={color} />
    </svg>
  )
}

function CardBack() {
  return (
    <svg viewBox="0 0 250 350" className="card-svg">
      <rect x={1} y={1} width={248} height={348} rx={14} fill="url(#cardBackField)" stroke="#2a0406" strokeWidth={2} />
      <rect x={8} y={8} width={234} height={334} rx={10} fill="none" stroke="url(#goldStroke)" strokeWidth={2.6} />
      <rect x={16} y={16} width={218} height={318} rx={7} fill="url(#lattice)" stroke={GOLD_DARK} strokeWidth={1} />
      {/* 中央五龙徽记：五道龙焰环绕 */}
      <g transform="translate(125,175)">
        <circle r={54} fill="#330608" stroke="url(#goldStroke)" strokeWidth={2.4} />
        <circle r={47} fill="none" stroke={GOLD} strokeWidth={0.8} opacity={0.55} />
        {Array.from({ length: 5 }, (_, i) => (
          <path
            key={i}
            d="M0 -44 C10 -36 12 -26 6 -16 C14 -22 20 -30 18 -42 C26 -32 26 -18 16 -8 C24 -12 32 -20 32 -32"
            fill="none"
            stroke={GOLD}
            strokeWidth={2.2}
            strokeLinecap="round"
            transform={`rotate(${i * 72})`}
          />
        ))}
        <circle r={7} fill={GOLD} />
        <circle r={12} fill="none" stroke={GOLD} strokeWidth={1} opacity={0.7} />
      </g>
      {/* 四角小花饰 */}
      <g fill={GOLD} opacity={0.5}>
        <circle cx={30} cy={30} r={2.4} />
        <circle cx={220} cy={30} r={2.4} />
        <circle cx={30} cy={320} r={2.4} />
        <circle cx={220} cy={320} r={2.4} />
      </g>
    </svg>
  )
}

/** 默认飞入起点（从右上方牌堆方向）：模块级常量，引用稳定才能配合 memo 跳过重渲染。 */
const FROM_DEFAULT = { x: 150, y: -230, rotate: -14 }

export interface PlayingCardProps {
  card: DisplayCard
  /** 飞入动画的起点偏移（默认从右上方牌堆方向）。 */
  from?: { x: number; y: number; rotate?: number }
  /** 飞入延迟（秒）。 */
  delay?: number
  /**
   * 本组手牌的扇形张角（度）：牌数变化时同组每张牌的张角都会重排，把它纳入
   * memo 比较，保证同组卡牌重渲染并续播 layout 重排动画；其他组的卡牌不受影响。
   */
  fan?: number
}

function PlayingCardImpl({ card, from, delay = 0, fan }: PlayingCardProps) {
  const f = from ?? FROM_DEFAULT
  return (
    <motion.div
      className="card-wrap"
      layout
      data-fan={fan}
      initial={{ x: f.x, y: f.y, rotate: f.rotate ?? -14, opacity: 0.5, scale: 0.86 }}
      animate={{ x: 0, y: 0, rotate: 0, opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 210, damping: 24, delay }}
    >
      <div className={`card-inner${card.faceUp ? ' is-face' : ' is-back'}`}>
        <div className="card-half card-front-half">
          {card.faceUp && card.suit ? <CardFace card={card} /> : null}
        </div>
        <div className="card-half card-back-half">
          <CardBack />
        </div>
      </div>
    </motion.div>
  )
}

export default memo(PlayingCardImpl)
