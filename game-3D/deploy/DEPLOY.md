# 在原五杰克服务器增加 3D 入口

保留平面版、现有 Spring 进程、WebSocket 代理以及 SQLite 数据卷。只发布 3D 静态文件。此目录中随项目复制的 Dockerfile、Compose 和 nginx-fj.conf 属于原服务，增加入口无需执行它们。

| 同一域名下的路径 | 用途 |
| --- | --- |
| /fj/ | 现有平面版 |
| /fj-3d/ | 新版页面与资源 |
| /fj/api/ | 共用登录、战绩与练习接口 |
| /fj/ws | 共用房间、匹配和牌局 |

1. 在 game-3D/frontend 执行 `pnpm install --frozen-lockfile` 和 `pnpm build`。Vite 已设置 /fj-3d/ 前缀。
2. 按平面版网关的目录映射，将 dist/index.html 和 dist/assets/ 放进宿主机 /home/ubuntu/gateway/html/fj-3d/，对应容器 /usr/share/nginx/html/fj-3d/。dist/types/ 供开发使用，可以不发布。确认平面版目录 fj/ 保持原样。
3. 将 [nginx-fj-3d.conf](nginx-fj-3d.conf) 里的 location 加到现有 server 块。检查 `sudo docker exec nginx-gateway nginx -t`，通过后执行 `sudo docker exec nginx-gateway nginx -s reload`。
4. 从 /fj/ 登录，在同一标签页访问 /fj-3d/。核对昵称与余额，刷新 /fj-3d/lobby 验证路由回退。浏览器网络面板中，音频应走 /fj-3d/assets/audio/，登录走 /fj/api/，对局走 /fj/ws。再用另一账号从另一版本加入真人庄家房间。

两版的协议、主机名和端口必须相同，才能直接读到同一个 localStorage 的 fd-token。服务端每个账号只保留一个在线连接。在同一标签页内切换最稳妥。另开窗口会顶替原连接，平面版被顶替时会清除共享凭证。此时已接管的 3D 窗口仍使用本页登录身份，刷新后可能需要重新登录。主动退出登录也会清除共享凭证。

如需下线 3D 入口，只需撤下新增的 location 并重新检查和加载网关配置，现有游戏服务和数据不受影响。
