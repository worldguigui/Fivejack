/**
 * Jack 圣剑可见性规则（单人 / 联机共用，§任务-三/四）。
 *
 * 可见性矩阵（唯一权威表，两侧特效组件一律经由本模块判断）：
 * | Jack 来源 | 当前阶段     | 玩家视角 | 庄家视角 |
 * | 庄家 Jack  | 暗牌阶段     | 不可见   | 可见     |
 * | 庄家 Jack  | 正式明牌后   | 可见     | 可见     |
 * | 玩家 Jack  | 判定成立后   | 可见     | 可见     |
 *
 * 判断依据三要素，缺一不可：
 * ① Jack 归属者（玩家手牌 / 庄家手牌）；② 当前查看者身份（拥有者 / 人类庄 / 其他玩家）；
 * ③ 牌面是否已正式公开（玩家 Jack 发牌即结算 → 全场公开；庄家 Jack 以 holeRevealed 为准）。
 *
 * 数据源只认服务端快照（已按观察者权限脱敏）：`status === 'JACK'` 是服务端
 * 在合法时机才会下发的公开标记——暗牌阶段玩家收到的 DealerView.status 恒为 null，
 * 事件流不含 DealerBlackjack，因此客户端不存在可提前推断庄家 Jack 的信息。
 * 本模块在其之上再做一层客户端纵深防御：即使快照字段异常，玩家端也不会
 * 在暗牌阶段提前渲染圣剑（宁可少显示，不可提前泄露）。
 */

/** 查看者对某组手牌的圣剑视角输入（单人 HandDisplay 与联机 HandView 均可取到）。 */
export interface HandJackInput {
  /** 服务端脱敏后的手牌状态（JACK 仅对有权观察者在合法时机出现）。 */
  status: string
  /** 该组手牌是否属于当前查看者本人。 */
  viewerIsOwner: boolean
  /** 服务端是否已正式结算该组（玩家 Jack 发牌后立即结算 → 全场公开）。 */
  settled: boolean
}

/**
 * 玩家手牌组的圣剑可见性（含他人手牌）：
 * 玩家 Jack 是发牌后立即公开结算的结果，判定成立即双方可见、无需等待比点。
 * 纵深防御：非拥有者的手牌必须已结算（settled）才渲染——与服务端
 * “未结算手牌对他人隐藏”的口径一致，杜绝任何中间态提前显示。
 */
export function handJackSwordVisible(input: HandJackInput): boolean {
  if (input.status !== 'JACK') return false
  return input.viewerIsOwner || input.settled
}

/**
 * 庄家手牌的圣剑可见性：
 * - 暗牌阶段：仅人类庄查看者本人可见（自己的暗牌自己可见）；
 * - 正式明牌（holeRevealed）后：所有观察者可见，并触发一次完整入场动画。
 * 纵深防御：非庄家观察者在 holeRevealed 为 false 时一律不渲染——
 * 即使快照 status 异常携带 JACK，玩家端也不会提前显示。
 */
export function dealerJackSwordVisible(dealerStatus: string | null, viewerIsDealer: boolean, holeRevealed: boolean): boolean {
  if (dealerStatus !== 'JACK') return false
  return viewerIsDealer || holeRevealed
}
