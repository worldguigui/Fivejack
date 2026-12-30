# 五杰克 · FIVE JACK 3D

平面版保留在 ../game-demo。此副本使用 React、TypeScript、Vite 和原来的 Spring 协议。账号、规则、匹配和结算由同一个后端管理。参见[双入口部署](deploy/DEPLOY.md)和[游戏规则](../GAME_DESIGN.md)。

## 本地运行

在已有游戏后端监听 8080 时，只需在本目录启动前端。

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

若本地服务使用其他端口，可在启动前设置环境变量 FJ_BACKEND_PORT。访问 http://127.0.0.1:5174/fj-3d/ 。登录页可以预览两至六人桌。进入大厅后选择「单人练习」或加入房间。后端未运行时，用 JDK 21 在仓库的 game-demo/backend 目录执行 `mvn spring-boot:run`。两版均连接这一进程，读写同一个 game-demo/backend/data/five-dragon.db。不要另起 game-3D/backend。

若 ../game-demo/frontend/dist 已有以 /fj/ 为基路径的平面版构建产物，在 frontend 执行 `pnpm dev:both` 可同时访问 http://127.0.0.1:5175/fj/ 和 http://127.0.0.1:5175/fj-3d/ 。只读使用平面版产物，辅助端口为 5176。跨版本共用登录请在同一标签页切换，服务端同账号只能保持一个在线连接。单独运行的 5173 和 5174 端口无法直接共享浏览器存储。

## 对局与调校

- 底部选择手牌组，H 抽牌，S 停牌。点击对手名牌查看公开牌面。真人庄家可选择已停牌的组提前比点。
- 桌型按庄家和玩家总数计算。双人为矩形，三人起每人占正多边形的一条边。原服务最多五名真人，第六个角色为系统庄家。
- [geometry.ts](frontend/src/table/geometry.ts) 控制桌型和相机。[room.ts](frontend/src/table/room.ts) 与 [figures.ts](frontend/src/table/figures.ts) 生成场景、面具与手部网格。静态层只在布局变化时绘制，手势按需刷新。
- [rhythm.ts](frontend/src/table/rhythm.ts) 的 beat 使用毫秒。服务器确认后，抽牌动作在 330 和 595 毫秒落指，1510 毫秒开始出牌。停牌在 295 毫秒开始横扫，920 毫秒收手。开场发牌间隔见 [replayPump.ts](frontend/src/game/replayPump.ts)。
- [soundConfig.ts](frontend/src/audio/soundConfig.ts) 集中设置音效。敲击 knock、横扫 sweep、平局 push 和超时 timeout 默认使用 [synth.ts](frontend/src/audio/synth.ts) 合成。替换时将文件放进 frontend/public/assets/audio/，例如把 knock 的 src 改为 ['assets/audio/cards/knock.wav']，formats 改为 ['wav']。其余事件沿用平面版已有素材。
- [pressure.ts](frontend/src/game/pressure.ts) 决定选中组的压迫等级。环境低鸣取全桌可见的最高等级，五小龙和 JACK 使用金色光效。明暗牌以服务端发给当前身份的视图为准。

## 验证

在 frontend 运行 `pnpm test` 做 Vitest 单测，`pnpm build` 生成 dist 与类型声明。后端可在 backend 运行 `mvn test`。

浏览器测试需要本机 8080 测试服务、5174 开发前端、平面版 dist 和 Playwright Chromium。可通过 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH 指定本机浏览器。运行 `pnpm run test:browser` 时保持 5175 和 5176 空闲。测试会创建测试游客并实际进行牌局，使用独立测试数据库。联机测试覆盖暗牌、抽牌、停牌、庄家比点与结算，跨版测试检查凭证和手势音效顺序。
