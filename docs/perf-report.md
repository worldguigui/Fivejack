# 性能审计与优化交付报告（docs/perf-report.md）

> 范围：`game-demo/frontend`（React 18 + Zustand + framer-motion + PixiJS 8 + Howler）。
> 目标：在**不改变任何视觉表现、游戏逻辑与联机语义**的前提下，消除无意义重渲染、
> 降低恒定空转开销、改善长时间运行稳定性。
> 方法约束：全部结论以生产构建实测数据为依据；对照实验在同一天、同一机器、
> 同一头less浏览器环境下背靠背进行；视觉等价用确定性场景逐像素对比验证。

---

## 0. 版本基线

| 代号 | 代码版本 | 说明 |
|---|---|---|
| baseline | `ff259a3`（v1.0.1） | 优化前 |
| P0 | `a9f70ff`（v1.0.2） | 第一批：空转消除 |
| P1 | 本工作区（未提交） | 第二批：结构共享 + memo |

**测量环境**：Windows 10、Playwright headless Chromium（SwiftShader 软渲染）、
生产构建（`vite preview`，端口 5173）、真实 Spring Boot 后端（8080）。
**注意**：软渲染下 GPU 合成行为与真机不同，fps 绝对值仅供同环境相对比较；
不同日期机器负载不同，跨日数据（§3 附表）只作参考，不用于结论。

---

## 1. 审计结论：找到的问题

### 影响运行流畅度的真实问题（已修复）

| # | 问题 | 定位依据 |
|---|---|---|
| 1 | **900ms 轮询空转重渲染**：练习模式 `applyPolled` 对每次轮询快照无条件 `set({view})`。服务端是事件溯源，无新事件 ⇒ 状态必然未变，但每次轮询仍触发整棵组件树（~14 面板 × ~5 卡 ≈ 100 个 SVG 卡牌组件）重渲染 + framer `layout` 逐卡测量。实测空闲界面每 900ms 一次全屏 commit | 注入 React DevTools hook 计数：操作空闲 15s 内 91~93 次 commit，其中 ~16 次来自轮询（其余为倒计时本地滴答）；结算空闲 18 次 commit 全部来自轮询 |
| 2 | **PixiJS 空舞台恒定渲染**：`EffectsCanvas` 挂载期间 ticker 以 60fps 持续渲染空舞台（粒子仅在事件后短暂存在，99% 时间画布为空），软渲染下该恒定渲染还拖慢主线程定时器（回放 setTimeout 实测延迟 3 倍） | 基线发牌窗口 fps 35.8 vs P1 54.2；代码路径审查 |
| 3 | **事件级全量克隆 → 全量重渲染**：`copyDisplay`/`cloneView` 对每条游戏事件深拷贝全部手牌与卡牌（新引用），配合未 memo 的 `PlayingCard`，一条 `CardDealt` 会重放所有手牌的全部 SVG reconcile | 同环境对照：P1 使发牌窗口脚本时长 1.84s→1.12s（−39%） |
| 4 | **每张卡牌重复声明 SVG defs + 文档级重复 id**：渐变/滤镜/图案在每张牌的 `<defs>` 里重复一份（~10 节点/卡），且 `url(#id)` 按文档序命中第一份——首张牌卸载/重排时其余牌的引用会瞬时失联（潜在闪烁） | 发牌窗口新建 DOM 节点 3092 → 1854（−40%） |
| 5 | **浏览器返回键退出练习时 hum 循环泄漏**：退出按钮路径有 `endPressureSession()`，但路由直接卸载（返回键）不经过该路径，环境低鸣会话残留继续循环 | 生命周期审查；已在 `reset()`（对局现场销毁的唯一汇聚点）收口 |

### 只是代码层面的潜在风险（审计确认，未改动）

- `silver-breathe`（Jack 面板 box-shadow 逐帧动画）与 `sword-breathe`（圣剑 filter 逐帧动画）：
  触发条件稀有（Jack 出现期间），替换为预渲染伪元素无法证明逐像素等价，按约束保留。
- `paperGrain` 的 feTurbulence 滤镜首帧栅格化成本：确定性输出理论上可烘焙替换，
  但无法证明跨浏览器逐像素等价，按约束保留。
- `Countdown`（200ms）/`CountdownBar`（300ms）本地滴答：小组件局部 setState，实测脚本开销 0.02~0.04s/窗口，不值得改。
- CSS 持续动画清单（烟雾漂移 / 环境呼吸 / 五小龙跳动 / 阴影呼吸）：全部为 transform/opacity
  合成路径或稀有状态，符合设计意图，保留。

---

## 2. 优化变更清单

### P0 批次（v1.0.2 已提交）

| 文件 | 变更 | 为什么有效 | 副作用 |
|---|---|---|---|
| `game/store.ts` `applyPolled` | 空转守卫：`display` 已存在且 `eventCursor` 未动且无新事件时跳过 `set` | 事件溯源语义下无增量 ⇒ 无变化；跳过即消除整屏空转 commit | 无（有增量时照常走回放路径） |
| `effects/EffectsCanvas.tsx` | 空转停机：粒子清空后 `app.stop()`，`spawn` 时 `app.start()` | 空画布渲染对视觉零贡献；停机即省掉恒定 60fps 渲染循环 | 无（tick 以 NORMAL 优先级跑在 render 的 LOW 之前，停机当帧即停，末帧为粒子近零透明度帧） |
| `cards/PlayingCard.tsx` + 两个屏幕根部 | 新增 `CardDefsHost` 单例挂载，`CardFace`/`CardBack` 不再重复 `<CardDefs/>` | 渐变/滤镜/图案经 `url(#id)` 全文档解析，一份即可；消除重复 id 失联隐患 | 无（定义逐字符相同，渲染等价——已像素验证） |
| `game/store.ts` `reset()` | 补 `AudioManager.endPressureSession()` | 对局现场销毁 = 会话结束，覆盖返回键退出路径 | 无（与退出按钮的显式调用幂等） |

### P1 批次（本工作区，待提交）

| 文件 | 变更 | 为什么有效 | 副作用 |
|---|---|---|---|
| `game/store.ts` | `updateHand`/`updateDealer`/`BalanceChanged` 改为**只克隆受影响的手牌**（结构共享）；删除 `copyDisplay` | 未受影响的手牌与卡牌保持旧引用，配合 memo 跳过重渲染 | 无（mutator 语义不变，仍在克隆体上变更） |
| `online/store.ts` | `applyEventToGameView` 重写为 `updateHandsById` 克隆-写（player.hands 与 tablePlayers 两份各自动更新）；删除 `cloneView`/`findHands` | 同上；联机回放每步只重画受影响手牌 | 无（同一 handId 两份副本的更新语义与原 findHands 一致） |
| `cards/PlayingCard.tsx` | `memo` 化；`from` 缺省值提升为模块常量 `FROM_DEFAULT`；新增可选 `fan` 属性（渲染为 `data-fan`） | memo 浅比较要求所有 props 引用稳定；`fan` 纳入比较使**同组**卡牌在牌数变化（扇形重排）时照常重渲染续播 layout 动画，**其他组**卡牌跳过 | 无（`data-fan` 不参与样式） |
| `components/HandPanel.tsx` | `HandCards` 传 `fan={fanAngle}`；`from` 改用常量 `FROM_HAND` | 同上 | 无 |
| `components/DealerArea.tsx` | `from` 改用常量 `FROM_DEALER` | 同上 | 无 |
| `online/OnlineGameScreen.tsx` | 三处卡牌列表直传 `c`（`CardView` 与 `DisplayCard` 形状相同），不再逐张构造新对象 | 保持卡牌对象引用稳定，memo 才能生效 | 无 |

**刻意不做的**：不 memo `HandPanel`/`OppCard`——面板重渲染承载 framer `layout`
的邻板位移测量，跳过会使部分布局位移失去过渡动画（未验证等价，按约束保留）；
不将 CSS 特效迁移 Canvas/WebGL；不减少粒子/缩短动画/降分辨率。

---

## 3. 性能对比（同环境背靠背，2026-12-08）

### S1 操作阶段空闲 15s（14 组手牌，900ms 轮询节奏）

| 指标 | baseline | P0 | P1 |
|---|---|---|---|
| React commits | 93 | 75 | 75 |
| 脚本执行 ScriptDuration | 0.20s | 0.06s | **0.04s** |
| 主线程 TaskDuration | 8.46s | 1.60s | **1.01s** |
| 平均 fps | 44.9 | 51.0 | **59.9** |

（剩余 75 commits = 倒计时组件 200ms 本地滴答，属设计内行为。）

### S4 结算后空闲 12s（2.5s 轮询节奏）

| 指标 | baseline | P0 | P1 |
|---|---|---|---|
| React commits | 18 | **0** | **0** |
| ScriptDuration | 0.18s | 0.03s | **0.02s** |
| TaskDuration | 5.95s | 0.49s | **0.43s** |
| LayoutCount | 36 | **0** | **0** |

轮询守卫把结算空闲期的渲染开销降到零。

### S2 发牌突发（14 组手牌，点击开始 → 回放排空，~34.5s，节奏为产品设定不受优化影响）

| 指标 | baseline | P0 | P1 |
|---|---|---|---|
| ScriptDuration | 1.76s | 1.84s | **1.12s（−39% vs P0）** |
| TaskDuration | 25.65s | 13.33s | **12.06s** |
| 长任务 | 16 个 / 1147ms | 7 个 / 973ms | **3 个 / 264ms** |
| 新建 DOM 节点 | 3092 | 1859 | **1854（−40% vs baseline）** |
| 堆增量 | +17.1MB | +4.5MB | +6.5MB |
| 平均 fps | 35.8 | 50.6 | **54.2** |

P0 消除了无意义 commit（268→230），P1 在此之上把每次 commit 的实际工作量砍掉约四成
（结构共享 + memo：未受影响手牌的 SVG 子树不再 reconcile）。

### S3 反复进入/退出练习 ×10

三版本一致：DOM 节点（~1480 → ~1120，P0/P1 因 defs 单例更低）、事件监听器（~410）、
音频源创建/启动数相等、退出后 canvas=0（Pixi 正确销毁）。**无资源累积。**

### 长时浸泡（25 分钟连续对局 + 反复进出房间，双方各 14 轮、同法对照）

| 指标 | baseline（14 轮/26.5min） | P1（14 轮/26.7min） |
|---|---|---|
| JS Heap 趋势 | 16~38MB 震荡，斜率 +0.52MB/min（GC 相位噪声量级） | **14~22MB 震荡，斜率 +0.18MB/min（同量级噪声，且整体水位更低）** |
| DOM 节点首→末 | 3103 → 2816（稳定） | 2017 → 2010（稳定，defs 单例使常驻节点更少） |
| 事件监听器首→末 | 560 → 523（稳定） | 519 → 524（稳定） |
| 音频源 created/started | 每轮相等（70±3，无孤儿音源） | 每轮相等（71±3，无孤儿音源） |
| 退出后 canvas | 0（Pixi 正确销毁） | 0（Pixi 正确销毁） |

两版本均**无内存泄漏与资源累积**；堆斜率差异在 GC 噪声量级内，不作为优化收益主张，
仅水位差异（峰值 -40%）与结构共享带来的对象 churn 下降一致。

---

## 4. 视觉回归结果

**方法**：mock 固定牌型/倍率/状态的 10 个确定性场景（开局面板、发牌、倍率 1/2/3 级混合、
五小龙、Jack 圣剑、胜负结算混合、庄家爆牌、联机玩家视角、联机人类庄视角），
动画经 `document.getAnimations()` 定相（有限动画 seek 末帧、无限动画 seek 0% 帧），
跨运行逐像素对比（PowerShell + System.Drawing，阈值=单像素 RGB 差值和 >24）。

| 对照 | 结果 |
|---|---|
| baseline vs baseline（工具确定性验证） | **10 图全零差异** |
| baseline vs P0 | 10 图全零差异（其中 1 图 5 像素噪声，与确定性验证中的噪声逐字节相同） |
| baseline vs P1 | 9 图零差异；V6 5 像素（同上既有噪声）、V10 1 像素（AA 边缘，max 38/765） |

**结论**：P0/P1 全部改动在像素级不可分辨。发牌飞行、扇形重排（`fan` 属性保证同组
layout 动画不丢）、倍率弹跳、印章 spring、圣剑入场/呼吸、粒子特效的触发时机与时长
均未触碰。

---

## 5. 未解决问题与边界

1. **headless 软渲染的局限**：fps 绝对值、GPU 合成层开销、TaskDuration 波动均与真机不同
   （同指标不同日波动可达数倍）。本报告的全部结论建立在**同环境同批次对照**上；
   建议在真机浏览器（带 GPU）做一次主观流畅度确认。
2. **Firefox**：按项目负责人指示跳过（工具 `perf-visual.mjs` 已支持 `firefox` 参数，
   如需补测可直接运行）。
3. **RecalcStyleCount 空闲期 ~55 次/s**：软渲染下 CSS 动画逐帧样式更新的计数表现，
   所有版本一致（属测量环境噪声），不构成回归也未作为优化依据。
4. **保留的已知持续动画**：`silver-breathe`/`sword-breathe`（Jack 稀有状态）按
   "无法证明视觉等价不采用"约束保留；如未来愿意接受近似等价（交叉淡化替代
   box-shadow 插值），可另立视觉验收任务。
5. **feTurbulence 首帧栅格化**：同上保留。
6. **移动端视口**：本次改动未触碰任何移动端专属 CSS/布局，DOM 变更（defs 单例）
   与视口无关；未单独跑移动端视口像素套件。
