# 五小龙 · Five Dragons

一款可本地完整游玩的**五小龙纸牌游戏 Demo**：Java 21 + Spring Boot 3 后端（纯游戏引擎）、
React + TypeScript + PixiJS + Framer Motion + Howler 前端（暗黑哥特赌场风格牌桌）。

> 当前阶段为单机 Demo：HTTP 通信、无数据库/Redis/用户系统/联机。
> 游戏引擎不依赖任何框架，事件模型可直接平移到未来的 WebSocket 联机与 Electron 封装。

---

## 一、快速启动

环境要求：JDK 21（本机位于 `D:\Java\ms-21.0.13.0.2`）、Node.js ≥ 18、Maven ≥ 3.9。
（本机 Maven 若未安装，可解压到任意目录后加入 PATH，Demo 开发时使用的是 `D:\env\maven\apache-maven-3.9.16`。）

```bash
# 1. 启动后端（端口 8080）
cd backend
set JAVA_HOME=D:\Java\ms-21.0.13.0.2
mvn spring-boot:run

# 2. 启动前端（端口 5173，/api 已代理到 8080）
cd frontend
npm install
npm run dev
```

浏览器访问 **http://localhost:5173**，选择手牌组数（2~14）后点击“入局”即可开局。

### 运行测试

```bash
cd backend
mvn test          # 34 个核心规则测试
```

### 自动化验证脚本（可选）

```bash
# 通过 HTTP API 完整游玩一局并校验结算一致性（前端开启时走 5173 代理）
node scripts/playthrough.mjs 4

# Playwright 驱动真实浏览器完整游玩一局并截图到 shots/
cd frontend
node scripts/ui-drive.mjs 6
```

---

## 二、游戏规则说明（含 2026-11-27 规则决议）

### 参与者与牌

- 1 名系统庄家 + 1 名人类玩家（规则允许 1~5 名玩家，Demo 采用单人对抗庄家）。
- **一副 54 张牌**：52 张标准牌 + 大小王（已确认王=0/10，见 `Rules.withoutJokers()` 可切回 52 张）。
- **点数规则**：**A=1/11 自适应、2~9 面值、10/J/Q/K=10、大小王=0/10 自适应**
  （A 与王都是“弹性牌”，在不超过 21 点的前提下尽可能升值，如 A+K=21、A+K+5=16）。
- 玩家开局选择 **2~14 组**独立手牌，每组底注 100 筹码（开局一次性扣除）。
- **筹码跨局累积**：点“再来一局”时沿用上一局结束时的余额；**刷新页面**后重新开始
  则回到初始 5000 筹码（刷新即允许重新开始）。

### 流程

1. **第一轮（发明牌）**：从庄家开始依次发 1 张明牌。
2. **第二轮（发暗牌）**：从庄家开始依次发 1 张暗牌。玩家能看到自己手牌的暗牌，庄家暗牌隐藏；服务端保存完整牌面，前端只收到有权看到的牌面。
3. **第三轮（玩家操作，基础 90 秒）**：对任意未结束的牌组：
   - **HIT 抽牌**：每抽一张，该组倍率 **×2**；
   - **STAND 停牌**：该组进入待比点；庄家**只能**对已 STAND 的牌组提前比点（默认留到第四轮）；
   - **五小龙**：凑满五张且 ≤21 点 → 额外倍率 **×3** 并自动结束该组；
   - **爆牌**：>21 点 → 损失 **底注×倍率**（2026-11-27 追加确认）；
   - **JACK（黑杰克）**：**玩家**初始两张牌 21 点 → 直接获得 **×4** 收益并立即结算，
     不参与后续比点；**庄家**初始两张牌 21 点同样播放黑杰克专属特效，但处理上
     **继续按普通点数比点**（庄家 21 点参与比较，无特殊结算）；
   - 90 秒结束，所有操作中的牌组自动停牌。
4. **第四轮（庄家决策）**：庄家揭暗牌（确定性阈值 AI：≥17 停牌、≥21 停牌、
   第五张牌自动判定五小龙/爆牌），逐次抽牌直到停牌/爆牌/五小龙。

### 结算规则

1. **JACK（玩家）**：初始两张 21 点，直接四倍收益（净利润 = 底注 × 4）并即时结算，
   不参与后续比点；
2. **玩家五小龙**：特殊正向收益（净利润 = 底注 × 倍率 × 3），独立于庄家状态——
   无论庄家爆牌、五小龙还是 21 点，都足额获得，庄家不能从玩家五小龙获取收益；
3. **庄家爆牌**：所有普通牌组按当前倍率获胜；
4. **普通比点**：**点数大者胜；点数相同时牌少者胜；点数与牌数都相同退款**；
   （庄家初始 21 走普通比点，无特殊结算）
5. **已提前比点的牌组**不参与第四轮结算；
6. **爆牌**牌组损失 底注×倍率。

**收益口径（已确认净利润）**：普通获胜净利润 = 底注 × 当前倍率；
JACK 净利润 = 底注 × 4；五小龙净利润 = 底注 × 倍率 × 3；平局退还底注；
普通落败损失底注；爆牌损失 底注×倍率。实现集中在 `PayoutPolicy` 一个类中。

---

## 三、核心架构说明

```
backend/
├── src/main/java/com/fivedragon/
│   ├── game/                    ← 纯游戏引擎（零框架依赖）
│   │   ├── card/                牌面/花色/牌堆/洗牌器（随机源可注入）
│   │   ├── hand/                手牌、明暗牌、倍率、状态机
│   │   ├── player/              玩家与余额
│   │   ├── dealer/              庄家、确定性 AI、提前比点策略
│   │   ├── state/               对局聚合状态、阶段、规则参数
│   │   ├── action/              GameEngine（唯一入口）+ 规则异常
│   │   ├── event/               sealed GameEvent ×17（引擎对外的唯一表达）
│   │   ├── rule/                点数计算
│   │   └── settlement/          结算优先级 + PayoutPolicy（收益口径唯一落点）
│   ├── application/             会话管理、90s 超时、庄家自动步进、观察者视图工厂
│   ├── api/                     REST 控制器（只做参数搬运）
│   └── config/                  CORS、sealed 事件的 Jackson mixin（引擎保持零注解）
└── src/test/java/               34 个 JUnit 测试（确定性发牌，不依赖随机）

frontend/src/
├── api/client.ts                HTTP 封装（未来可换 WebSocket 传输）
├── game/types.ts                与后端 JSON 契约一一对应的类型
├── game/store.ts                事件回放泵：状态更新→特效→音效→节奏间隔→快照对齐
├── game/pressure.ts             倍率→压迫层级（0~5）映射
├── cards/PlayingCard.tsx        纯 SVG 扑克（点阵/宫廷牌面 + 复古牌背 + 3D 翻转）
├── effects/                     PixiJS 全屏特效层（余烬/爆发/龙焰/光柱）+ DOM 锚点 + 特效总线
├── audio/                       Howler 统一音效管理 + 运行时 WAV 合成（占位音效）
├── components/                  牌桌布局（庄家区/手牌面板/操作栏/倒计时/事件条/结算横幅）
└── styles/global.css            暗黑哥特主题（深黑/暗红/古金）
```

### 关键设计

- **事件驱动、前后端分离**：引擎只产出有序事件（`CardDealt`、`MultiplierChanged`、
  `FiveDragonFormed`、`HandSettled`…），HTTP 响应 = 状态快照 + 新事件列表；
  前端按序回放：更新状态 → 播放动画/音效 → 排空后与服务端快照对齐。
  胜负结果一律由后端产生，前端不得也不需要自行推断。
- **隐藏信息过滤**：暗牌在事件与快照两层按观察者权限过滤（无权者收到 `card: null`），
  服务端始终持有完整牌面。
- **服务端权威时钟**：90 秒超时由应用层定时器 + 惰性检查兜底；庄家回合由服务端
  自动步进（前端轮询回放），`POST /api/game/dealer-action` 亦可手动推进。
- **可测试性**：`Shuffler`、时钟、庄家 AI、提前比点策略全部可注入；
  测试用固定牌序精确构造初始 21/五小龙/平点牌少者胜/庄家爆牌等场景。

### HTTP API

| 接口 | 说明 |
|---|---|
| `POST /api/game/start` | 开局 `{handCount, baseBet?, operationSeconds?}`，一次性完成两轮发牌 |
| `GET /api/game/state?since=` | 快照 + 增量事件（观察者过滤后的） |
| `POST /api/game/action` | `{handId, type: HIT\|STAND}` |
| `POST /api/game/dealer-action` | 手动推进庄家一步（服务端同时自动步进） |
| `POST /api/game/restart` | 以上一次配置重开一局 |

错误统一为 `{code, message}`（如 `HAND_NOT_ACTIVE`、`PHASE_NOT_ALLOWED`）。

---

## 四、前端视觉与音效

- **美术方向**：暗黑哥特赌场 + 复古纸牌 + 神秘学装饰 + 克制的奇幻特效
  （深黑/暗红/古金、金属边框角饰、绒面牌桌、局部光照、纸纹滤镜）。
- **扑克牌**：SVG 绘制完整牌面（角标 + 数字点阵 + J/Q/K 宫廷徽章 + A 放射纹）、
  独立复古牌背（五龙徽记 + 斜织纹），CSS 3D 翻牌 + 飞牌入场动画。
- **倍率压迫系统（核心）**：每组手牌独立计算压迫层级
  （1x 正常 → 2x 轻阴影 → 4x 暗红边缘光 + 局部压暗 → 8x 余烬粒子 + 呼吸 +
  低鸣 → 16x 更强暗色氛围 → 32x+ 高风险状态），压迫只作用于该组区域
  （径向暗角 + 粒子跟随手牌锚点），不会全桌无差别变暗；信息始终可读。
- **胜负反馈**：胜利由暗转亮 + 金色粒子扩散 + 光环；失败暗红炸裂 + 烟雾碎屑 +
  震屏；退款中性光环；五小龙五色龙焰螺旋 + 专属音效；**JACK/黑杰克白金光柱 + 金环 +
  上升光雨**（玩家在牌组区域、庄家在庄家区域触发，专属钟鸣音效）。
- **音效**：统一 `AudioManager`（Howler），事件绑定播放、节流、并发上限、
  音量/静音控制；占位音效由运行时合成 WAV 生成，正式资源可直接替换同名条目。

---

## 五、测试

`mvn test`，34 个用例，全部确定性发牌（不依赖随机），覆盖 dev.md 第九节全部 16 项
（其中 7/8/12 已按 2026-11-27 规则决议更新语义）：

| # | 要求 | 测试 |
|---|---|---|
| 1 | 正常发牌 | `DealingTest.dealRoundsInOrder` |
| 2 | 多组手牌初始化 | `DealingTest.handCountBounds`（2~14 合法、1/15 拒绝） |
| 3 | HIT 后倍率翻倍 | `PlayerOperationTest.hitDoublesMultiplier` |
| 4 | STAND 后禁止操作 | `PlayerOperationTest.standBlocksFurtherAction` |
| 5 | 爆牌 | `PlayerOperationTest.bustLosesImmediately` |
| 6 | 五小龙 | `SpecialHandsTest.fiveDragonFormed`（3 HIT ×8 ×3 = ×24） |
| 7 | JACK（黑杰克）：玩家直接 ×4 结算 | `SpecialHandsTest.playerJackSettlesImmediately`（含庄家黑杰克特效事件）；`jackRequiresExactlyTwoCards` |
| 8 | 庄家初始 21：播放特效后继续普通比点 | `DealerScenariosTest.dealerInitialTwentyOneComparesNormally` |
| 9 | 庄家后续爆牌 | `DealerScenariosTest.dealerBusts` |
| 10 | 庄家后续五小龙 | `DealerScenariosTest.dealerFiveDragonNormalHandsStillCompare` |
| 11 | 双方同时五小龙 | `DealerScenariosTest.bothFiveDragon` |
| 12 | 平局退款 | `DealerScenariosTest.pushOnEqualPoints`（同点同张）；平点牌少者胜另见 `tieBreakFewerCardsWins` / `tieBreakMoreCardsLoses` |
| 13 | 庄家提前比点权限 | `EarlyCompareTest.immediateEarlyCompare` |
| 14 | 玩家未放弃时庄家不能提前比点 | `EarlyCompareTest.dealerCannotCompareActiveHands` |
| 15 | 第三轮超时 | `TimeoutTest`（自动停牌、幂等、超时后庄家完成回合） |
| 16 | 已提前比点的牌组不参与最终结算 | `EarlyCompareTest.earlyComparedHandExcludedFromFinalSettlement` |

另有：弹性点数单元测试 `SpecialHandsTest.flexiblePointValues`（A=1/11、王=0/10 各分支）、
54 张牌堆校验 `deckContainsJokers`、收益口径数学测试 `PayoutPolicyTest`、
视图信息过滤等用例。

---

## 六、实际运行验证

- `mvn test`：34/34 通过。
- `scripts/playthrough.mjs`：通过 HTTP API 完整游玩 4 组与 14 组对局各一局，
  校验了发牌顺序、倍率、五小龙 ×24、爆牌结算、庄家回合、余额与结算一致性、
  暗牌信息不泄露（无权事件 `card=null`）。
- `frontend/scripts/ui-drive.mjs`：Playwright 驱动真实浏览器完整游玩多局，
  截图存于 `shots/`（开局面板、发牌、倍率压迫、五小龙 ×24 特效、结算横幅、
  14 组极限布局、刷新恢复）。全程无页面错误。

---

## 七、已知问题与未实现事项

1. **极端对局可能出现重复牌面**：牌堆耗尽时重洗一副新牌（用户已确认保持此实现）。
2. **音效为运行时合成占位音**，非正式音频资源；接入机制完整（替换即可）。
3. **Demo 仅单人玩家**：引擎支持多玩家结构，HTTP 视图按单观察者实现（已确认暂不引入多人）。
4. **庄家 AI 为固定阈值（17）**，未做风格化难度（按用户确认保持简单）。
5. 未实现：下注/加注系统、牌局历史回放、多局并存、WebSocket 实时推送、Electron 封装
   （架构边界已预留：引擎零依赖、事件模型可复用、传输层可替换）。
6. Playwright 为开发依赖，仅用于自动化验证，不影响运行。

规则决议的完整记录见 `docs/OPEN_QUESTIONS.md`。
