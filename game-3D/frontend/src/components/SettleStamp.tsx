import { AnimatePresence, motion } from 'framer-motion'
import type { HandSettlementView } from '../game/types'

/**
 * 结算印章（方框盖印，单人 HandPanel / 联机 own-hand 共用，§14.2 双端共用胜负动画）：
 * 结算落定时以 spring 盖章动画压在手牌面板上并保持可见。
 *
 * 文本规则（§文本简化）：withAmount=true（练习模式默认）保留盈亏数字；
 * withAmount=false（联机）只报结果——JACK 牌型只显示 "JACK"，不带 +400/"固定收益"。
 */

export function resultStampOf(
  result: HandSettlementView,
  withAmount = true,
): { text: string; cls: string } | null {
  switch (result.outcome) {
    case 'WIN':
      return { text: withAmount ? `胜 +${result.playerDelta}` : '胜', cls: 'stamp-win' }
    case 'JACK_WIN':
      return { text: withAmount ? `JACK +${result.playerDelta}` : 'JACK', cls: 'stamp-jack' }
    case 'LOSE':
      return { text: withAmount ? `负 ${result.playerDelta}` : '负', cls: 'stamp-lose' }
    case 'PUSH':
      return { text: '平局', cls: 'stamp-push' }
    default:
      return null
  }
}

export default function SettleStamp({
  result,
  withAmount = true,
  withNote = false,
}: {
  result: HandSettlementView | null
  withAmount?: boolean
  withNote?: boolean
}) {
  const stamp = result ? resultStampOf(result, withAmount) : null
  return (
    <AnimatePresence>
      {stamp && (
        <motion.div
          key={stamp.text}
          className={`result-stamp ${stamp.cls}`}
          initial={{ scale: 2.4, opacity: 0, rotate: -14 }}
          animate={{ scale: 1, opacity: 1, rotate: -8 }}
          exit={{ opacity: 0 }}
          transition={{ type: 'spring', stiffness: 200, damping: 12 }}
        >
          {stamp.text}
          {withNote && result && <span className="stamp-note">{result.note}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
