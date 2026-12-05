# 五小龙棋牌室部署手册（124.220.172.233 · /fj/）

目标：在服务器 `http://124.220.172.233/fj/` 上线联机棋牌室，遵循服务器统一的
「**nginx-gateway 网关 + 纯静态前端由网关托管 + 后端各自一个容器**」结构
（见服务器《新增服务部署模板》）。各处约定按模板取值：

| 项 | 值 |
|---|---|
| 服务名（目录/容器/镜像/URL 前缀） | `fj` |
| 后端容器内部端口 | `8080` |
| 前端类型 | 纯静态（网关托管，无独立容器） |
| 持久化 | 绑定挂载 `/home/ubuntu/fj/data`（SQLite） |

对外路径：`/fj/`（页面）、`/fj/api/`（REST）、`/fj/ws`（WebSocket 长连接）。

## 0. 架构

```
用户浏览器
   │
   ▼
nginx-gateway (:80)                ← 唯一对外入口
   ├── /fj/        静态页（gateway/html/fj/）
   ├── /fj/api/    反代到 fj:8080/api/
   └── /fj/ws      反代到 fj:8080/ws（WebSocket Upgrade）
        │
        ▼
Docker 外部网络 web（容器不发布宿主端口）
   ├── nginx-gateway
   └── fj          :8080   Spring Boot + SQLite（挂载 /home/ubuntu/fj/data）
```

## 1. 本机构建（Windows 开发机）

```bash
# 后端（正式发布先跑 mvn test，63 个测试）
cd game-demo/backend
set JAVA_HOME=D:\Java\ms-21.0.13.0.2
mvn -q package -DskipTests
# 产物：backend/target/five-dragon-backend-*.jar

# 前端（/fj/ 子路径构建）
cd ../frontend
npx tsc --noEmit && npx vite build --base=/fj/
# 产物：frontend/dist/
```

> **base 必须是 `/fj/`**：前端代码中 HTTP 与 WS 路径均按构建注入的 `BASE_URL`
> 拼接（`frontend/src/api/client.ts`、`frontend/src/net/ws.ts`），dev 下 `BASE_URL="/"`
> （走 vite 代理到 8080），生产 `--base=/fj/` 后自动请求 `/fj/api/...`、`/fj/ws`。
> 不能请求根级 `/api/`——服务器上网关的根级 `/api/` 已被 reverse-world 占用。

## 2. 服务器目录

```
/home/ubuntu/fj/                    ← 服务目录（后端构建上下文）
├── app.jar                         # five-dragon-backend-*.jar 改名而来
├── Dockerfile                      # deploy/Dockerfile
├── docker-compose.yml              # deploy/docker-compose.yml
├── bin/backup.sh                   # SQLite 每日备份
├── data/five-dragon.db             # SQLite（自动创建，WAL）
└── backup/                         # 每日备份产出
/home/ubuntu/gateway/html/fj/       ← 前端静态产物（网关实时挂载）
```

上传（本机执行；`server` 换成 `ubuntu@124.220.172.233`）：

```bash
ssh server "mkdir -p /home/ubuntu/fj/bin /home/ubuntu/fj/data /home/ubuntu/fj/backup"

scp backend/target/five-dragon-backend-*.jar server:/home/ubuntu/fj/app.jar
scp deploy/Dockerfile deploy/docker-compose.yml server:/home/ubuntu/fj/
scp deploy/backup.sh server:/home/ubuntu/fj/bin/

# 前端：先传临时目录，再在服务器上 rsync 进网关托管目录
scp -r frontend/dist/* server:/tmp/fj-front/
ssh server "rsync -a --delete /tmp/fj-front/ /home/ubuntu/gateway/html/fj/ && rm -rf /tmp/fj-front"
```

## 3. 后端容器

```bash
cd /home/ubuntu/fj
sudo docker compose up -d --build
sudo docker logs -f fj              # 看到 Started ... 即启动完成
```

Dockerfile 要点：`eclipse-temurin:21-jre-alpine`；非 root 运行（uid/gid 1000，
与宿主机 ubuntu 对齐，绑定挂载目录可直接写）；`SPRING_DATASOURCE_URL` 让 SQLite
落在挂载卷；JVM `-Xmx768m`；healthcheck 打容器内 `/api/health`。

## 4. Nginx（网关反代）

把 `deploy/nginx-fj.conf` 的内容追加进
`/home/ubuntu/gateway/nginx/conf.d/portal.conf` 的 `server { listen 80; ... }` **内部**，
然后校验并重载：

```bash
sudo docker exec nginx-gateway nginx -t \
  && sudo docker exec nginx-gateway nginx -s reload
```

片段含三个 location：`/fj/`（静态 + SPA 回退）、`/fj/api/`（剥离前缀转 `/api/`）、
`/fj/ws`（WebSocket Upgrade + 3600s 读超时）。nginx 按最长前缀匹配，
`/fj/ws` 自然优先于 `/fj/`，无顺序要求。

## 5. 门户入口

编辑 `/home/ubuntu/gateway/html/index.html`，按现有格式追加：

```html
<div>
    <a href="/fj/"> 五杰克棋牌室 </a>
</div>
```

## 6. 验证

```bash
# 1) 前端页面
curl -s -o /dev/null -w '页面: %{http_code}\n' http://localhost/fj/

# 2) 静态资源（文件名换成 dist 里的实际产物）
curl -s -o /dev/null -w '资源: %{http_code}\n' \
  http://localhost/fj/assets/index-xxxx.js

# 3) 后端 API（经网关）
curl -s http://localhost/fj/api/health
curl -s -X POST http://localhost/fj/api/auth/guest \
     -H 'Content-Type: application/json' -d '{"nickname":"验收"}'   # 应返回 uid/token

# 4) WebSocket 握手（应返回 101）
curl -s -o /dev/null -w '%{http_code}\n' \
  -H 'Upgrade: websocket' -H 'Connection: Upgrade' \
  -H 'Sec-WebSocket-Key: x' -H 'Sec-WebSocket-Version: 13' \
  'http://localhost/fj/ws?token=x'

# 5) 容器与健康检查状态
sudo docker ps --filter name=fj
sudo docker inspect --format '{{.State.Health.Status}}' fj
sudo docker network inspect web \
  --format '{{range .Containers}}{{.Name}} {{.IPv4Address}}{{"\n"}}{{end}}'

# 6) Nginx 实际加载的配置
sudo docker exec nginx-gateway nginx -T 2>/dev/null | grep -A5 'location /fj/'
```

最后从公网打开 `http://124.220.172.233/fj/` 走一遍完整流程：
昵称登录 → 创建/加入房间或快速匹配 → 开局 → HIT/STAND → 结算 → 战绩页。
断线重连验证：开局后断网几秒再恢复，牌局应原样恢复。

## 7. 日常更新与回滚

```bash
# ---- 后端 ----
sudo docker tag fj:latest fj:prev              # 留回滚点
scp backend/target/five-dragon-backend-*.jar server:/home/ubuntu/fj/app.jar
ssh server "cd /home/ubuntu/fj && sudo docker compose up -d --build"

# ---- 前端 ----
npx vite build --base=/fj/ && scp -r frontend/dist/* server:/tmp/fj-front/
ssh server "rsync -a --delete /tmp/fj-front/ /home/ubuntu/gateway/html/fj/"

# nginx 只在改了 portal.conf 时才 reload
```

回滚后端：

```bash
cd /home/ubuntu/fj
sudo docker compose down
sudo docker tag fj:prev fj:latest
sudo docker compose up -d --no-build
```

## 8. 数据备份与恢复

备份脚本 `deploy/backup.sh`（每天 04:00，保留 14 份）：

```bash
(sudo crontab -l; echo '0 4 * * * /home/ubuntu/fj/bin/backup.sh >> /home/ubuntu/fj/backup/backup.log 2>&1') | sudo crontab -
```

优先 `sqlite3 .backup`（WAL 安全在线备份）；宿主机没有 sqlite3 时退化拷贝
`db + -wal + -shm` 三件套（绑定挂载，宿主机直接可见）。

恢复：`sudo docker compose stop fj` → 用备份覆盖 `data/five-dragon.db`
（同时删掉现存 `-wal/-shm`）→ `sudo docker compose start fj`。

## 9. 运维备忘

- **内存**：JVM `-Xmx768m` + gateway + SQLite，2G 机器余量充足；勿调大
  Hikari 池（`application.yml` 限 4）。
- **升级免迁移**：建表 `CREATE TABLE IF NOT EXISTS` 幂等，直接换 jar 重启。
- **房间是内存态**：容器重启后进行中的房间消失（玩家余额/战绩在 SQLite 持久化）。
- **数据表**：users / game_records 两表；token 明文（游客模式，ADR-0001）。
- **没有 systemd**：容器由 compose `restart: always` 守护，宿主机重启后
  Docker 自动拉起，无需额外单元文件。
