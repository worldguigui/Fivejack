# 重构交付报告（docs/refactor-report.md）

> 本次重构以现有架构为基础，把游戏规则与联机实现对齐到最新版 `GAME_DESIGN.md`。
> 审查阶段的问题清单见 `docs/refactor-review.md`。以下记录实际修复内容、涉及模块、
> 接口变化、新增测试与遗留问题。

---

## 1. 修复的规则问题（P0）

| # | 修复内容 | 涉及文件 |
|---|---|---|
| P0-1 倍率模型 | 按 §3.1 张数倍率表重写：1/1/2/4、5 张爆 8x、五小龙 12x；删除"每 HIT ×2""五小龙 ×3""JACK ×4"；庄家倍率同表参与结算。`Rules.multiplierFor` 为唯一实现，`Hand.refreshMultiplier` 刷新并发事件 | `state/Rules.java`、`hand/Hand.java`、`action/GameEngine.java` |
| P0-2 结算公式 | `结算金额 = 100×玩家倍率×庄家倍率`，胜者 +、败者 −、平局 0；删除开局预扣与"返还制"（`PayoutPolicy` 的 payout/netProfit 口径整体废弃） | `state/Rules.settlementAmount`、`settlement/PayoutPolicy.java`、`settlement/SettlementCalculator.java` |
| P0-3 爆牌 | `bustHand()` 即时结算删除；爆牌只置 `BUST` 状态 + 发 `HandBusted` 事件（拥有者可见）；5 张爆保留 8x；比点时爆牌最低、双方爆平局 | `action/GameEngine.java`、`settlement/SettlementCalculator.java` |
| P0-4 五小龙 | 删除独立正向收益；12x 自动停牌，走普通比点（胜普通/爆、双五龙平局、可负） | 同上 |
| P0-5 Jack | 玩家 Jack 第二轮发牌后固定 **+400** 立即结算锁定（庄家对称 −400，系统庄不入账）；庄家 Jack 保持 21 点正常比点 + 揭牌特效 | `action/GameEngine.checkPlayerJacks/formJack`、`event/JackFormed` |
| P0-6 发牌可见性 | 两轮全部暗牌（庄家 → 各座位依次），第三张起明牌；玩家自己的暗牌发牌后生成对其可见的 `CardRevealed` | `GameEngine.dealHoleRound` |
| P0-7 暗牌泄露 | 视图工厂按观察者过滤四通道：① 他人未结算手牌 BUST/FIVE_DRAGON 状态脱敏为 STAND；② 他人 5 张未结算手牌倍率置 null（8x/12x 会区分爆牌/五龙）；③ 玩家余额仅本人可见；④ 事件剔除（HandBusted/FiveDragonFormed/他人 BalanceChanged/他人 5 张倍率变化）。已结算手牌全场公开 | `application/GameViewFactory.java`（重写） |
| P0-8 提前比点 | 删除 `EarlyComparePolicy`；新增 `GameEngine.dealerCompare(handId)`（第四轮庄家主动选择已结束操作、未结算的手牌：揭其双暗牌 → 当场结算锁定）与 `dealerAutoCompare()`（系统庄随机约一半，`Math.floorDiv` 向下取整，注入 RandomGenerator 保证测试确定性）；WS 新增 `action.compare` | `GameEngine`、`online/RoomService.dealerCompare`、`online/OnlineWebSocketHandler` |
| P0-9 补足余额 | 删除 `REFILL_BALANCE`/`MIN_BET_BALANCE` 自动补足 | `online/RoomService.java` |
| P0-10 负余额门禁 | `requirePvpEligible`：余额 < 0 拒绝建房/入座（含庄家位）/快速匹配（两身份）；= 0 放行；开局时再次校验并把不合格座位移出房间（上一局结算可能使余额转负） | `RoomService`、`MatchmakingService` |
| P0-11 庄家筹码 | 人类庄座位记录账号真实余额；结算按 `Game.dealerDelta` 对称支付并写入真实战绩（镜像战绩删除）；系统庄为 NPC 不入账 | `Room`、`Seat`、`RoomService.settle/persistBalanceEvents` |
| P0-12 结算可靠性 | ① 引擎 `Hand.settled` 标记（同一手牌唯一结算）；② 每笔 `BalanceChanged` 即时把余额绝对值幂等写库（崩溃最多丢"尚未结算"部分，而未结算本就无资金变化）；③ 局末 `TransactionTemplate` 事务内校正余额 + 写战绩；④ 房间锁串行化 + `settle()` 仅在 PLAYING→SETTLED 边界执行一次 | `RoomService.persistBalanceEvents/settle` |
| P0-13 第三轮时长 | 采用 §16.4 已确认公式 `60 + 4×手牌组数`（按各自组数计时）；修正 GAME_DESIGN.md §9.3/§17 与 16.4 的冲突（以 16.4 为准）；倒计时 DTO 增加 `durationMs` | `Rules.operationSecondsFor`、`Game.setPlayerDeadline(pid, deadline, duration)`、`view/CountdownView`、`GAME_DESIGN.md` |
| P0-14 庄家揭双暗牌 | 第四轮第一步揭开两张暗牌（`CardRevealed×2` + `DealerHoleRevealed(total)`）；`Dealer.markHoleRevealed` 揭开全部暗牌 | `Dealer.java`、`GameEngine.dealerStep` |

## 2. 修复的联机问题（P1）

| # | 修复内容 |
|---|---|
| P1-1 | 玩家断线瞬间：其 PLAYING 手牌立即自动 STAND（§12.2），不再等超时 |
| P1-2 | 人类庄断线：决策截止时刻立即拨到当前，清扫线程随即让系统 AI 接管（§12.3），并记录接管日志 |
| P1-3 | `GameView` 新增 `deckRemaining`（牌堆剩余，公开信息），前端展示 |
| P1-4 | 倒计时按 `durationMs` 比例渲染（不再写死 90s） |
| P1-5 | 系统庄 500 上限（§16.2）：无庄家位房间入座即校验；开局时兜底移除；匹配玩家队列可入队但系统庄桌组桌时只收 ≤500（人类庄桌不限）；超上限玩家 60 秒无庄家自动取消并通知 |
| P1-6 | `action` 增加座位在线校验（半开连接的残留请求被拒） |
| P1-7 | 每笔结算后座位余额即时同步（room.view 广播时携带最新值） |

## 3. 数据结构与接口变化

### DTO（破坏性变更，前后端同步更新）

- `HandView`：删除 `bet`；`multiplier` 变为可空 `Integer`（他人 5 张未结算手牌为 null）。
- `HandSettlementView`：`{outcome, playerMultiplier, dealerMultiplier, amount, playerDelta, earlyComparison, note}`
  （删除 bet/payout/netProfit）。
- `HandOutcome`：收敛为 `JACK_WIN / WIN / LOSE / PUSH`（删除 FIVE_DRAGON_WIN / BUST_LOSS）。
- `HandStatus`：`ACTIVE→PLAYING`、`STOOD→STAND`、`BUSTED→BUST`（对齐 §9.3 术语）。
- `PlayerView.balance`：`Long` 可空（仅观察者本人非空）。
- `DealerView`：新增 `multiplier`、`roundDelta`（庄家本局净变化，公开可推得）；`fullPoints` 改 `Integer`。
- `CountdownView`：新增 `durationMs`。
- `GameView`：新增 `deckRemaining`、`compareCandidates`（仅庄家观察者非空）。
- `RulesView`：新增 `baseBet`、`jackFixedBonus`，删除 `fiveDragonBonusMultiplier`/`jackMultiplier`。

### 事件（破坏性变更）

- `HandSettled`：`{outcome, playerMultiplier, dealerMultiplier, amount, playerDelta, dealerDelta, earlyComparison, note}`。
- `DealerHoleRevealed`：删除 `card` 字段（牌面由两条公开 `CardRevealed` 携带）。
- `JackFormed`：`multiplier → bonus(400)`。
- 其余事件语义更新（`MultiplierChanged` 按张数表；`HandBusted`/`FiveDragonFormed` 仅拥有者可见）。

### WebSocket 协议

- 客户端新增 `action.compare {handId}`（人类庄提前比点）。
- 服务端新增 `room.removed` 通知（开局门禁移出座位时告知本人）。

## 4. 前端修改

| 模块 | 变化 |
|---|---|
| `game/types.ts`、`net/protocol.ts` | 契约与后端新 DTO/事件一一对应 |
| `game/store.ts` | 回放泵：爆牌文案（"停止抽牌，等待比点"）、Jack 固定收益、新结算字段、庄家 `CardRevealed`/`DealerHoleRevealed` 处理、`PLAYING` 状态 |
| `game/pressure.ts` | 压迫层级映射新倍率表（1x/2x/4x/8x/12x，12x 为五小龙专属层级） |
| `components/ActionBar.tsx` | 下一张倍率提示按张数表；文案去除 ×2/×3；结算总盈亏来自 `playerDelta` |
| `components/HandPanel.tsx` | 状态徽章（PLAYING/STAND/FIVE_DRAGON/JACK/BUST）、结算印章（胜/负/平/Jack + 金额）、倍率可显示 `×?`（脱敏） |
| `components/DealerArea.tsx` | 状态与新枚举对齐；庄家爆牌提示"未爆牌组获胜、爆牌组平局" |
| `components/SettlementBanner.tsx` | 胜/负/平统计与新 outcome 枚举 |
| `online/OnlineGameScreen.tsx` | 牌堆剩余、庄家倍率与本局盈亏、他人手牌脱敏展示、**人类庄提前比点按钮**（按 `compareCandidates` 渲染）、结算明细（倍率乘式 + 金额）、倒计时 durationMs |
| `online/RoomScreen.tsx`、`LobbyScreen.tsx` | 文案更新（底注仅结算基数、庄家真实结算） |
| `online/store.ts` | 新增 `dealerCompare`；余额可空处理 |
| `scripts/ui-drive.mjs` | 适配路由（游客登录 → /practice）、`PLAYING` 状态 |

## 5. 新增/重写的测试（第一轮：96 个 JUnit + 3 类脚本；第三轮后共 110 个 + 4 类脚本，见 §10）

| 测试类 | 覆盖 |
|---|---|
| `HandValueTest`（7） | A/王点数各分支、爆牌取最小点数、五小龙资格、倍率表、时长公式 |
| `DealingTest`（6） | 54 张牌、两轮暗牌顺序、暗牌可见性、组数边界、玩家 Jack 立即结算、重洗 |
| `MultiplierTest`（4） | 倍率递进 1→2→4、五小龙 12x 自动停牌且不立即结算、5 张爆 8x 不结算、第 3 张才变倍率 |
| `SettlementTest`（8） | 公式双向转移、玩家倍率放大、双爆平局、爆牌负未爆、五小龙胜/负/平、平点牌少者胜、同点同张平局 |
| `PlayerOperationTest`（6） | HIT 明牌、STAND 幂等、手牌独立、全员结束提前进入第四轮、非法操作拒绝、爆牌不结算 |
| `DealerTurnTest`（9） | 揭双暗牌、提前比点揭牌+锁定+幂等、各类非法比点、系统庄随机比点 floor(n/2)、庄家 Jack 特效+正常比点、玩家 Jack 不二次结算、人类庄决策注入 |
| `TimeoutTest`（4） | 60+4×组数、超时自动停牌+幂等、按人计时隔离、按组数分别计时 |
| `TableEngineTest`（6） | 多座位发牌顺序、开局不预扣、跨玩家隔离、人类庄注入、多玩家对称结算、配置校验 |
| `GameViewFactoryTest`（10） | **暗牌安全专项**：自己的暗牌、庄家/他人视角脱敏、爆牌/五小龙/余额/倍率事件剔除、已结算公开、庄家候选、牌堆剩余、错误消息无牌面 |
| `RoomServiceTest`（14） | 负余额/零余额门禁、500 上限（入座/开局兜底）、房间基础规则、人类庄真实筹码结算（筹码守恒）、Jack 逐笔落库、人类庄比点、按人超时、断线即时停牌、庄家断线 AI 接管、局间宽限、重连不重复结算 |
| `MatchmakingServiceTest`（9） | 凑 5 立即开局、5 玩家系统庄、10 秒阈值、庄落单取消、负余额拒绝、超上限玩家系统桌分流+人类桌接收+60s 取消 |
| `db/*Test`（10，未改动） | DAO/账号/迁移 |

脚本：`playthrough.mjs`（练习 HTTP 全流程，逐手断言结算公式）、`ws-smoke.mjs`（联机 35 项断言）、
`ui-drive.mjs`（练习模式浏览器端到端）、`ui-online.mjs`（联机三浏览器端到端）。

## 6. 实际运行验证结果（第一轮快照；第三轮见 §10）

| 验证项 | 结果 |
|---|---|
| `mvn test`（后端） | **96/96 通过**（BUILD SUCCESS） |
| `tsc --noEmit` + `vite build`（前端） | 通过（仅 chunk 体积提示，非错误） |
| `playthrough.mjs` 4/9/14 组 | 3/3 通过（含庄家 5 张爆 8x 极端局、双方爆牌平局、余额逐分一致） |
| `ws-smoke.mjs` 联机冒烟 | **35/35 通过**（人类庄完整对局、筹码守恒、断线重连、入队分流、庄+4 玩家匹配开局） |
| `ui-drive.mjs` 浏览器端到端 | 通过（完整对局、无页面错误、截图存 `shots/`） |
| `ui-online.mjs` 联机 UI 端到端 | 通过（三浏览器：开局免刷新进发牌界面、第三轮庄家提前比点） |
| 联机对局桌面验证（多客户端同时在线） | 通过（ws-smoke 以 3~5 个并发 WS 连接驱动建房/加入/匹配/对局） |

运行环境：Windows 10 / JDK 21（`D:\Java\ms-21.0.13.0.2`）/ Maven 3.9.16 / Node 22。

## 7. 解释性决策（详见 refactor-review.md §4 裁决）

1. **第三轮时长以 §16.4 为准**（60+4×组数），并修正 GAME_DESIGN.md §9.3/§17 的"90 秒"残留。
2. **提前比点不限于第四轮**（初版曾限制在庄家回合且须先揭庄家暗牌，验收反馈后修正）：
   第三轮玩家操作阶段即可对已停牌手牌比点，也无需先揭庄家自己的暗牌（§10.1 无时机与顺序限制）。
3. **"每组 4 秒"按该玩家自己的手牌组数计**（操作窗口按人计时）。
4. **系统庄 500 上限适用于一切系统庄主持的桌局**：无庄家位房间入座校验 + 开局兜底移除；
   匹配玩家队列放行入队、系统庄桌组桌时只收 ≤500、超上限玩家 60 秒无庄家自动取消。
   开启庄家位但庄家未入座的房间在入座时不受限（庄家可后入座，开局门禁兜底）。
5. **已结算手牌全场公开**（比点即揭牌；玩家 Jack 属已结算，发牌后即公开并结算 +400）；
   配合"余额仅本人可见"，无额外泄露面。
6. **庄家回合决策窗口保留 90 秒**（文档未规定，沿用现状），超时/断线由系统 AI 接管。
7. **开局门禁再校验**：上一局结算可能使余额转负或越过系统庄上限，开局时移除不合格座位
   （针对"参与新对局的资格"而非进行中对局）。

## 8. 尚未解决 / 遗留

1. **房间为内存态**：进程重启后房间消失（ADR-0001 既定边界）；余额与战绩已持久化且逐笔落库，
   崩溃只丢"进行中未结算"的牌局（无资金影响）。
2. **牌堆耗尽重洗可能重复牌面**（GAME_DESIGN.md §2.1 允许，用户已确认保持）。
3. **音效为合成占位音**；**庄家 AI 固定阈值 17**（按文档保持简单）。
4. **系统庄桌匹配与账户资格门禁**（负余额拒绝、500 上限分流、系统庄组桌）未纳入 ws-smoke——
   冒烟脚本需真实把账号余额磨进区间，成本高且依赖随机输赢，已于验收反馈后移除；
   上述规则由单元测试以真实 SQLite 内存库构造账号充分覆盖
   （`MatchmakingServiceTest` 9 例、`RoomServiceTest` 门禁 4 例）。
5. **前端组件级单元测试**未建立（项目原有测试策略为引擎单测 + 脚本端到端，未引入前端测试框架，
   按 AGENTS.md "不为了测试而引入没有必要的新框架"保留现状）；UI 正确性由 Playwright
   端到端与人工截图核验。
6. GAME_DESIGN.md §16.1（缺号）与"账号注册奖励"等历史小节为文档原有遗留，未在本此范围内改动。

---

## 9. 验收反馈修复（2026-12-01 第二轮）

| # | 反馈 | 修复 | 验证 |
|---|---|---|---|
| 1 | 庄家比点不需要先揭自己的暗牌 | 删除 `dealerCompare`/`dealerAutoCompare` 的"庄家暗牌已揭开"前置；第三轮/第四轮均可比点，庄家暗牌保持隐藏直到庄家回合揭牌 | `DealerTurnTest.dealerTurnRevealsBothHoleCards`（比点后断言 `isHoleRevealed=false`）、`autoCompareSettlesHalfOfEligibleHandsBeforeReveal` |
| 2 | 庄家不必等玩家全部结束操作即可比点，"不在庄家回合"提示不对 | 引擎新增 `requireDealerActionPhase`（OPERATION/DEALER_TURN 均可）；`RoomService.dealerCompare` 放开阶段限制，决策超时校验仅在庄家回合生效；前端对局页提示"玩家操作中：可对已停牌的手牌提前比点" | `DealerTurnTest.dealerCanCompareDuringPlayerOperationPhase`、`earlyCompareValidations`、联机 UI 冒烟 |
| 3 | 匹配完成后必须刷新页面才能进入发牌界面 | 根因：开局时 `room.view`（PLAYING）先于首份 `game.view` 到达，`/game` 路由守卫因 game 为空把导航弹回 `/room`，此后快照不再触发导航。修复：`game.view` 到达且房间处于 PLAYING 时补导航（主动退房例外） | 新增 `frontend/scripts/ui-online.mjs` 三浏览器端到端：开局后玩家页面免刷新自动进入 `/game` 并渲染手牌 |
| 4 | 前端持续报 vite ws proxy socket error（ECONNABORTED/ECONNRESET） | ① 同账号多窗口登录时服务端以 1013 顶替旧连接，前端此前无限重连形成互相顶替风暴——`WsClient` 收到 1013 后停止重连并静默登出回登录页；② vite 的 `/ws` 代理对中断连接压缩为一行日志，不再打印完整堆栈 | 三次页面刷新制造断连，vite 日志零代理错误输出 |

新增测试/脚本：`DealerTurnTest` 两个新场景（第三轮比点、揭暗牌前自动比点）、
`frontend/scripts/ui-online.mjs`（联机 UI 冒烟，10 项断言）。
**冒烟脚本移除"研磨"逻辑**：此前为端到端验证负余额门禁与系统庄 500 上限，脚本会真实
对局把测试账号余额磨到负数/[0,500] 区间——慢（数分钟）、依赖随机输赢（间歇失败）。
该两条门禁已由单元测试以真实 SQLite 内存库充分覆盖（`RoomServiceTest`/
`MatchmakingServiceTest` 直接构造余额 0/负数/超上限账号），冒烟回归正常余额主流程
（35 项断言），速度与稳定性大幅提升。回归：后端 96/96、ws-smoke 35/35、ui-drive 与 ui-online 全绿。

---

## 10. 补充重构交付（2026-12-01 第三轮）

### 1. 快速匹配等待门槛调整（10 秒 → 3 秒）

- `MatchmakingService.START_THRESHOLD_MS = 3_000`：满 3 秒且达到最低人数即提前开局；
  人数不足继续等待；庄家落单/超上限玩家 60 秒取消、主动取消等规则不变。
- 清理：服务端注释、前端大厅匹配文案（"3 秒后 2 人也可开局"）、测试时钟全部对齐，无 10 秒残留。
- 验证：`MatchmakingServiceTest.thresholdOfThreeSecondsStartsTwoPlayers`（不足 3 秒不开局 →
  满 3 秒开局）、`thresholdReachedButInsufficientPlayersDoesNotStart`（满 3 秒人数不足不开局、
  继续等待）、`thresholdStartsDealerWithOnePlayer`（庄+1 玩家 3 秒开局）、庄家落单取消不变；
  真实时钟验证：庄+2 玩家匹配，开局耗时 3314 ms（≥3 秒、<10 秒）✓。

### 2. 单人模式负余额恢复机制

- **进入**：不受账号余额限制（负/零/正均可进入）；独立游戏内筹码（初始 5000，跨局累积，
  刷新重置）；进行过程中不修改账号筹码。
- **退出结算**（`POST /api/game/practice/exit`，服务端执行）：读取**退出时**账号最新余额
  （实时查库，非进入时快照——单人模式期间经其他合法途径变化的余额会被正确计入）；
  `余额 < 0` 时补充 `max(0, min(单人剩余筹码, 5000))` 并累加到账号余额；否则补充 0。
- **幂等与一致性**：每会话唯一 `sessionId`（ps-xxxx）；会话 `settled` 标记 + 服务层互斥锁
  保证同一会话只结算一次（重复/并发退出命中幂等分支）；余额更新与会话标记在同一互斥区内
  完成；会话为内存态，进程重启后不可再结算（无重复领取面）。
- **架构内演进**：`GameSessionService` 由全局单例会话改为**每账号独立会话表**
  （`Map<uid, GameSession>`，匿名演示共用匿名会话以兼容无 token 脚本）；练习 REST 全部
  携带 token 定位会话；前端退出调用结算接口并同步最新账号余额，补充时大厅弹出提示。

### 3. 单人模式奖励计算和幂等测试

`PracticeExitTest`（10 例，全部通过）：
- **公式矩阵**（7 组）：(-3000,2000)→-1000；(-3000,8000)→+5000→2000；(-3000,-1000)→-3000；
  (-10000,5000)→-5000；(0,5000)→0；(3000,8000)→3000；(-1000,0)→-1000。全部断言
  补充金额、服务端返回余额与 SQLite 落库余额三处一致。
- **进入无限制**：负/零/正余额账号均可进入（独立 5000 游戏内筹码）。
- **筹码独立**：真实对局操作过程中账号余额逐分不变；结算读退出时最新余额
  （用例中模拟进入后账号余额经外部途径变化，验证按新余额计算）。
- **幂等**：重复退出 replenished=0；并发双线程退出合计只结算一次（互斥锁+settled 标记）。
- **PVP 联动**：补充后余额 ≥0 → `createRoom` 成功（资格恢复）；仍 <0 → 仍被拒。
- **生命周期**：每次开局独立对局 ID；退出后会话销毁，再次进入全新会话。

### 4. 庄家和玩家筹码同步统一

- **根因**：前端余额更新点在 `game.view.player.balance`，庄家观察者的 `player` 为 null，
  其余额从未被推送（必须刷新的根因）；`room.view` 的余额只在"已退出房间"分支生效。
- **修复**：新增统一 `balance.sync {balance}` 推送（服务端权威值），在**相同业务时机**对
  玩家与庄家触发：① 每笔结算（含人类庄 dealerDelta）；② 局末结算后向全部座位广播；
  ③ 主动退出房间时；④ 资格移出（开局门禁）时。前端单一更新点处理，无本地推算、
  无按身份区分的两套机制。
- 验证：`ui-online.mjs` 三浏览器端到端——玩家页面免刷新显示结算后余额（与服务端 DB 一致）、
  庄家页面同步显示本局盈亏、乙返回大厅后余额仍正确；`balanceSyncPushedOnLeave`（服务端路径）。

### 5. 游戏结束页面统一

- 结束页对**庄家与玩家完全一致**：「再来一局（重新匹配）」+「回到大厅」。
- 「再来一局」= 重新快速匹配：前端 `rematch` = 离开当前房间 + 按原身份（庄/玩家）与
  组数偏好重新 `match.join`；不在原房间重开、不复用对局 ID（新房间由匹配服务新建、
  新引擎实例）；负余额账号点击后由服务端 `match.join` 门禁拒绝（error 推送提示），
  无法绕过准入；重复点击在第一次即跳转大厅匹配队列（大厅有取消按钮），不会重复入队
  （服务端 `isQueued` 校验兜底）。
- 「回到大厅」：离开房间回大厅，不自动入队；结算已在 SETTLED 边界完成一次，无重复结算。
- 验证：`ui-online.mjs`——三方看到统一结束页、庄家点击「再来一局」以庄家身份重新进入匹配。

### 6. 每局独立 Match ID / Room ID

- 快速匹配每次组桌 `createSystemRoom` 新建唯一 Room ID；开局创建全新 `GameEngine`
  实例（新牌堆/新手牌/新事件流，gameId 全局唯一，见 `PracticeExitTest` 与引擎实现）；
  对局 ID 贯穿事件流（`GameStarted.gameId`）、战绩落库（`game_records.game_id`）与
  结算日志。新对局不继承上一局任何运行时状态。

### 7. 房间销毁与历史记录保留

- **生命周期**：创建（WAITING）→ 进行中（PLAYING）→ 已结束（SETTLED）→ 销毁
  （匹配房专属；沿用现有状态命名）。
- **销毁策略**：结算时盖 `settledAt` 戳；保留窗口 60 秒（与局间断线宽限一致）供断线客户端
  重连恢复最终结果；窗口过后 sweep 销毁房间对象与成员索引（`destroyRoom`，幂等）。
  私人房（房主驱动多局）不自动销毁。
- **历史保留**：战绩/净盈亏/余额已在结算时落 `game_records` 与 `users`，销毁不影响；
  结束页面在销毁前已随最终推送渲染在客户端本地。
- 验证：`matchedRoomDestroyedAfterRetentionWithHistoryKept`（结算→窗口内房间可访问→
  窗口后销毁→membership 清空→战绩与余额保留→重复 sweep 不重复结算）、
  `privateRoomNotAutoDestroyed`。

### 补充验证汇总（2026-12-01 第三轮）

| 验证项 | 结果 |
|---|---|
| 后端 `mvn test` | **110/110 通过 ×2 轮**（新增 PracticeExitTest 10 例、生命周期 3 例、匹配阈值改造） |
| 前端 `tsc --noEmit` + `vite build` | 通过 |
| `ws-smoke.mjs` | **35/35 通过 ×4 轮** |
| `playthrough.mjs`（匿名兼容路径） | 通过 |
| `ui-online.mjs` 联机 UI 端到端 | **17 项断言全绿**（含统一结束页、免刷新余额、庄家盈亏同步、重新匹配） |
| 单人模式退出 UI 验证 | 通过（进入→对局→退出，正余额账号不补充、大厅余额正确；负余额公式矩阵由 PracticeExitTest 覆盖） |
| 快速匹配 3 秒阈值真实时钟验证 | 通过（开局耗时 3314 ms） |
| 环境限制说明 | 负余额账号的浏览器端到端演示需真实把账号玩到负数（无余额调整接口），由单元测试以确定性地构造账号余额覆盖 |

---

## 11. 需求补充：庄家暗牌自动揭示（2026-12-01 第四轮）

**需求**：庄家抽牌前的第一次步进原本负责揭暗牌；改为**所有人结束操作、进入庄家回合的瞬间
自动亮出**（此时已无操作空间，无需等待庄家行动）。

**实现**：`GameEngine.enterDealerTurn()`（OPERATION → DEALER_TURN 阶段切换点）追加
`revealDealerHoleCards()`：揭全部暗牌 + 公开 `CardRevealed × N` + `DealerHoleRevealed(total)`
+（庄家 Jack 时）`DealerBlackjack` 特效事件。`dealerStep` 保留补揭防御分支（正常流程不再触达）。
**行为变化**：人类庄/系统庄的第一次 `dealerStep(choice)` 不再被揭牌消耗——choice 直接生效。

**连带修正**：`GameEngine` 对局 ID 序列改为全局静态 `AtomicLong`——修复同一毫秒内连续开局
gameId 撞号（每局唯一 Match ID 的真实缺陷，任务五要求的落实）。

**验证**：
- `DealerTurnTest`：阶段切换即自动揭示（事件随停牌批次下发）、比点在揭示前仍可锁定（第三轮）、
  庄家 Jack 特效随自动揭示下发、人类庄首次决策直接生效；
- `GameViewFactoryTest`：OPERATION 阶段暗牌隐藏 → 全员结束后自动公开；
- `TimeoutTest`/`TableEngineTest`：首次步进即决策；
- 回归：后端 110/110、ws-smoke 35/35、playthrough、ui-drive、ui-online 17 项全绿，页面无错误。

---

## 12. 需求补充：前端渲染特效按 §14 合规化（2026-12-01 第五轮）

**审查结论**：练习模式特效基本合规（压迫层级/全套 PixiJS 特效/15 类音效/胜负平局独立反馈）；
**联机对局完全未接入特效与音效**（README 已知问题 #6 的欠账），另有 12x 金色专属层缺失、
对手危险状态不可见两处设计偏差。

**实施**（本轮只改前端渲染特效层，不触碰单人模式流程/计算逻辑）：
1. 联机按 §14 改造：`playEventFeedback` 把服务端过滤后的 `newEvents` 全量映射到
   AudioManager（§14.4 的 15 类事件音效）与 fxBus/PixiJS（§14.3 胜/负/平/龙/Jack/爆牌/
   揭牌/庄家爆牌等粒子光效）；`OnlineGameScreen` 挂载 EffectsCanvas 与手牌/庄家锚点。
2. 联机倍率压迫（§14.2）：自己手牌按倍率 `pressure-N`（渐进暗角/呼吸/阴影，仅本组区域）；
   对手手牌按**公开张数**给危险光晕（5 张一律高风险 tier3，不区分 8x/12x——既呈现危险
   状态又不泄露，调和 dev.md §6.4 与信息隐藏要求）。
3. 12x 五小龙金色专属（§14.2）：`tierOf(12x)` 落 tier5，全局 `pressure-5`/`mult-tier-5`
   改为金色气氛（与红系压迫区分）；**该样式单人/联机共用，一处修改双端同步**。
4. 同步回单人模式（§14.3/§14.4）：`settleIntensity`（结算特效强度按结算倍率调整）、
   `draw`/`deal` 音效区分（暗牌轮=发牌、明牌 HIT=抽牌）——两个模式引用同一公式/样式。
5. 联机页新增静音/音量控制（§14.5，与练习共用同一持久化开关）。
6. 附带降噪：练习模式冷启动 `state` 轮询未开局时返回 204（消除 console 400 噪音）。

**验证**：后端 110/110；前端 tsc/build 通过；ws-smoke 35/35；ui-online 17 项全绿；
ui-drive 全绿（页面无错误）；DOM/截图核验压迫 class 随 HIT 从 pressure-0→1 正确迁移、
每组独立暗角、对手光晕、PixiJS canvas 挂载（shots/09-online-pressure.png）。
环境限制：负余额账号与 12x 五小龙场景的浏览器端演示需特定牌序/真实输到负数，
由单元测试（确定性牌序）覆盖，端到端层未构造。

**Git**：本轮改动提交于临时分支 `feature/tmp-agent`（提交 fda90d4 及后续文档提交），
已推送至 origin；main 分支未做任何自主操作。

---

## 13. 需求补充：倍率压迫视觉系统重构（2026-12-02）

### 原有视觉实现的问题
1. 倍率反馈主体是金红色圆环向外扩散（EffectsCanvas 'multiplier'：`tex:'ring'` 扩散 + 红火星上飘）——
   是"升级/奖励"语言，与风险累积压迫感相悖。
2. 只有手牌局部暗角，**没有全局环境层**：一组手牌 8x 时整桌依旧明亮。
3. 单机（HandPanel）与联机（own-hand）是两套 DOM/样式，联机仅有简版 vignette+box-shadow。
4. `panel-pulse` 是 box-shadow 持续动画（逐帧重绘）；`mult-tier-4` 旧档位语义残留。

### 新视觉系统结构（三层）
1. **全局环境层**（`components/pressure/AmbientPressure.tsx` + `.ambient-N` 样式）：
   fixed 全屏层，四个构成层（椭圆暗角/上渐晕/下渐晕/色温垫色）独立取值，离散等级
   0..4 切换 + opacity transition 0.9s——平滑、**持续存在**、GPU 合成无重绘；
   tier≥3 追加低频呼吸（opacity 0.88~1）。
2. **手牌区域层**（`PressureVignette.tsx` + `.pressure-N`）：`--pv`（暗部浓度）与
   `--spot`（中心亮区半径）两个独立变量——8x 起"局部光照收缩"（亮区从 54% 缩到 24%），
   不只是加深；面板底色/边框随等级变化。
3. **牌面层**：`.pressure-N .card-svg` 静态 filter 收紧边缘；8x 起牌面表面
   `radial-gradient` 光照收缩（::after opacity）；12x 金色 card glow。

### 全局环境与局部手牌联动（聚合算法）
`pressure.ts#ambientLevel(hands)`：
- **只统计未结算手牌**（settled 排除——已结算不再是风险来源；例：8x 已结算 + 1x 进行中
  → 环境不被 8x 影响，用户强调点）；
- 基准 = 未结算手牌最高风险层级；另有 ≥2 组未结算 tier≥2 时环境再压一档（封顶 4）；
  不做倍率相加；
- 12x（tier5）在环境层按 3 计——金色专属表现在局部层，不推高全局红系压暗；
- 全部结算 → 0，环境恢复。

### 单机联机统一
- 共用：`tierOf`/`tierForKnownCards`/`settleIntensity`/`ambientLevel`（状态映射）、
  `AmbientPressure`/`PressureVignette`/`MultiplierBadge`（视觉组件）、
  `.pressure-N`/`.ambient-N`（等级样式）、PlayingCard 牌面层、AudioManager（音效）。
- 各模式只提供状态：练习从 `display.hands` 聚合；联机从 `tablePlayers + player` 聚合
  （他人隐藏倍率按公开卡数推导层级，无泄露）。
- `EffectsCanvas` 'multiplier' 特效重写为**暗影侵蚀**：暗色烟尘（normal 混合、smoke 贴图）
  自手牌四周向内飘聚，去金红圆环；低粒子量（8~16）。

### 音效
现有 AudioManager 已具备节流/静音/音量/事件绑定，未重复实现；本轮仅保持事件映射并同步
两模式一致。

### 性能检查
- `panel-pulse` 由 box-shadow 逐帧动画改为**伪元素 opacity**（预渲染阴影 + 合成层过渡）；
- 全局层/暗角/光照收缩均为 `background`/`opacity` 预设切换 + transition；
- 呼吸动画用 transform；粒子量封顶（MAX_PARTICLES 已有）；
- AmbientPressure memo + 离散 level，避免快照更新引发无意义重渲染。

### 验证（真实浏览器 + 截图）
- 练习模式逐级 HIT：1x→ambient-0/pressure-0；2x→ambient-1/pressure-1；
  4x→ambient-2/pressure-2；5 张爆牌→ambient-3/pressure-3（×8）；5 张五龙→
  ambient-3/pressure-5（×12 金色）；其余手牌保持 pressure-0 不被波及；
  结算后 ambient 恢复 0。截图：practice-tier-1x/2x/4x/8x/12x/settled.png。
- 联机模式同序列断言：2x→pressure-1+ambient-1、4x→pressure-2+ambient-2、
  另一手 pressure-0 不受影响、结算后 ambient-0。截图 online-tier-1x/2x/4x/settled.png。
  （验证中发现联机漏挂 AmbientPressure，已补齐并复验。）
- 回归：后端 110/110、ws-smoke 35/35、playthrough、ui-online、ui-drive 全绿无页面错误。

### 遗留
- 音频为合成占位资源（既有已知项）；BGM 分离架构上已预留（AudioManager 仅管事件音效），
  正式 BGM 资源接入不在本次范围。

## 14. 需求补充：Jack 亮银圣剑特效（2026-12-02 第六轮）

### 结论
为 Jack 特殊牌接入独立亮银圣剑特效（素材 `杰克圣剑.webp`，83×140 透明底，
竖直剑尖朝上），单人/联机共用同一组件与同一可见性规则；严格区分庄家 Jack
与玩家 Jack、按牌面公开性控制双方可见性。不改动 Jack 判定、倍率、结算与流程。

### 服务端安全修复（泄露点消除）
`GameViewFactory.toDealerView` 原先只要 `dealer.isInitialTwentyOne()` 就对**所有**
观察者下发 `status="JACK"`——玩家在庄家暗牌阶段即可从快照推断庄家 Jack。
修复为 `canSee`（暗牌已公开 或 观察者是人类庄本人）门控：
- 暗牌阶段玩家快照 `dealer.status` 恒为 null、`fullPoints` 为 null、事件流无
  `DealerBlackjack`、暗牌牌面为 null（`DealerBlackjack` 事件本身只在
  `revealDealerHoleCards()` 生成，生成前 `holeRevealed` 已置位，结构上不可能提前）；
- 人类庄暗牌阶段即可见自己的 JACK 标记（自己的暗牌自己可见）；
- 揭牌后所有观察者可见。事件流/快照双通道均无泄露。

### 新增/修改组件
- 新增 `game/jackVisibility.ts`：可见性规则**单一权威实现**（归属者 + 查看者身份 +
  牌面公开性三要素），附带客户端纵深防御（快照异常携带 JACK 但未公开 → 玩家端
  仍不渲染），杜绝各组件重复写不一致判断；
- 新增 `components/jack/JackSword.tsx`：圣剑常驻层（img key 绑定对局 ID：同局
  重渲染不重播入场、新对局才重建；入场 1.1s 浮起 + 受光脉冲一次后常驻缓慢银辉呼吸；
  pointer-events:none、裁剪在面板框内）；
- 接入四处：`HandPanel`（练习玩家手牌）、`DealerArea`（练习庄家区）、
  `OnlineGameScreen`（own-hand / opp-hand / dealer-zone），全部经 jackVisibility 判断；
- CSS：`.jack-sword` 整面板高度构图（刃尖探入徽章行空隙、柄部露出牌下方、
  刃身从扇形牌缝透出，不遮挡点数/花色/按钮）；`fxBus 'jack'` 粒子由金改亮银
  （去金色光环）；联机 `HandSettled(JACK_WIN)` 不再重复触发粒子（同一 Jack 事实只在
  `JackFormed`/`DealerBlackjack` 爆发一次）。

### 可见性矩阵实现位置
| 来源 | 阶段 | 玩家 | 庄家 | 实现点 |
|---|---|---|---|---|
| 庄家 Jack | 暗牌阶段 | 不可见 | 可见 | 后端 status 门控 + `dealerJackSwordVisible` 纵深防御 |
| 庄家 Jack | 明牌后 | 可见 | 可见 | 同上（holeRevealed 分支） |
| 玩家 Jack | 判定后 | 可见 | 可见 | `handJackSwordVisible`（own: owner；opp/dealer: settled 即公开） |

### 验证
- 后端新增 `JackVisibilityTest`（7 用例）：暗牌阶段玩家快照/事件流/增量窗口零泄露、
  人类庄暗牌阶段可见、揭牌后玩家可见且收到 DealerBlackjack、揭牌后庄家保持可见、
  玩家 Jack 即时公开（owner/dealer 两视角）、双组玩家 Jack 各自独立结算 +400。
  **后端 133/133 全绿**（126 基线 + 7 新增）。
- 前端 `npm run build`（tsc + vite）通过。
- 新增练习模式探针 `scripts/probe-jack-sword.mjs`（14 断言，route mock 快照驱动
  真实渲染管线）：暗牌阶段无剑/无银框、玩家 Jack 即时显现且不串组、素材加载、
  揭牌后圣剑显现 + 入场动画完整播放后常驻、重复快照不重建不重播、刷新恢复
  双组玩家 + 庄家三把圣剑互不覆盖、纵深防御（篡改快照仍不提前渲染）。全过。
- 新增联机探针 `scripts/probe-jack-sword-online.mjs`（10 断言，routeWebSocket 模拟
  服务端推送）：对手双 Jack 各有独立圣剑、自己普通手牌无剑、暗牌阶段庄家区无剑、
  明牌推送后圣剑 + is-jack、重复 game.view 不重播、人类庄暗牌阶段即可见自己圣剑、
  同时看到对手 Jack 圣剑（结算文案按庄家视角翻转）。全过。
- 截图：shots/v025-practice-{dealer-hole-phase,player-jack,dealer-jack-revealed,
  restore-both-jack}.png、v025-online-{opp-jack-hole-phase,dealer-jack-revealed,
  human-dealer-hole-jack}.png。

### 附带修复
- `RoomServiceTest.midGameLeavePushesCurrentBalanceImmediately` 随机牌序 flaky 修死：
  真实洗牌下开局随机玩家 Jack 会即时结算并推送余额（合法路径），前置 `isEmpty`
  断言改为以退出前推送数为基线、只要求退出时恰好新增一条权威值推送。

## 15. 需求补充：联机补齐逐张发牌与结算印章（2026-12-02 第七轮）

### 背景
练习模式有逐张发牌节奏与结算印章（result-stamp），联机均缺失。对照文档：
GAME_DESIGN §14.2 明确"单人模式与联机模式共用同一套……胜负动画"——缺失属于实现
历史缺口（联机 UI 独立实现时未接），无任何文档规则支持省略。

### 同步模型（回答"客户端要不要发渲染完成信号"）
不发。服务器权威 + 渲染纯客户端表现：
- 权威快照（game）到达立即入库；新局（gameId 变化）时渲染层（display，新增）从
  空局起点按事件队列滞后回放，排空后与权威快照对齐；
- 回放期间 `replaying=true` 仅在本地禁用操作输入（HIT/STAND/庄家决策/比点），
  操作窗口 60s ≫ 回放约 4-6s；回放中到达的新快照照常替换权威层，泵排空自然对齐；
- 各客户端本地节奏独立，发牌顺序由事件序列决定（对所有人一致），不存在跨客户端
  渲染同步需求；断线重连/刷新首接不回放（既定规则）。
- 服务端零改动、零新增协议消息。

### 实现
- 抽出共享回放泵 `game/replayPump.ts`（队列 + 节奏表 + busy 通知 + 排空对齐钩子），
  练习模式与联机共用；联机用提速节奏表（CardDealt 200ms 等，多人桌整体 ≈ 4-6s）；
- 抽出共享点数估算 `game/viewPoints.ts`（回放期间逐张更新点数显示）；
- 联机事件应用器 `applyEventToGameView`（CardDealt/CardRevealed/Jack/五小龙/结算等
  → GameView 形状，与练习 applyEvent 同一套表现语义）；音效/特效随回放节奏逐条触发；
- 抽出共享结算印章 `components/SettleStamp.tsx`（练习 HandPanel 与联机 own-hand 同款；
  withAmount=false 时联机文本只报结果：胜/Jack/负/平局）；
- OnlineGameScreen 渲染源切到 display、回放期间操作禁用、提示"发牌中……"；
  own-hand 印章为绝对居中盖印（own-hand 面板较矮，沿用相对偏移会溢出面板外）。

### 验证
- `npm run build`（tsc + vite）通过；
- 联机探针 `probe-jack-sword-online.mjs` 扩至 12 断言（新增场景 E：回放中 HIT 禁用 +
  提示发牌中 + 手牌未发满；排空后手牌发满 + 印章只报 "Jack" 无金额 + 圣剑新局重播 +
  回放结束提示恢复），全过；
- 练习探针（14）与滚动探针（5）回归全过（泵抽取与印章重构无行为变化）；
- 截图：shots/v025-online-round2-{replaying,settled}.png（发牌中间态/印章落定）。

### 第七轮补遗（同日）：庄家页印章 + 真实开局流回放触发修复
- 庄家视角页面（无 own-hand）此前没有印章：OppCard 在 dealerView 下为对手手牌
  盖紧凑印章（result-stamp-mini），文案按庄家视角翻转（玩家 Jack 胜 = 庄家"负"）；
  玩家观察者的对手小面板保持轻量标签不重复盖章。
- 修复真实开局流不回放的 bug：开局判定原先依赖 `cur.game !== null && gameId 变化`，
  而真实开局前 room.view(WAITING) 已把 game 清空——发牌快照永远走直显路径。
  改为按快照自身判定 `isRoundStartSnapshot`（含 GameStarted、OPERATION 阶段、
  庄家暗牌未揭、所有人 ≤2 张）：刚开局的发牌批回放，中途回合/重连全量快照直显
  （首接不回放规则保留）。此前探针 E 未发现该 bug，因其 mock 先推了一局；
  新增场景 F（首接开局流）覆盖。
- 联机探针扩至 13 断言全过；练习 14、滚动 5 断言回归全过；tsc + vite build 通过。
