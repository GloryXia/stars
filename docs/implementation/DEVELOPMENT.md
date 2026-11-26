# 本地运行与验证

要求 Node.js 22.12+、pnpm 10.15.1；联调后端需要 Docker 或 PostgreSQL 17。本地可运行双星协议回放或连接后端的四星文明成长场景。

## 只看前端回放

```sh
pnpm install --frozen-lockfile
pnpm dev:web
```

打开终端显示的 Vite 地址。该命令先从仿真核生成合法席位投影，再复制到 Web 静态目录；不需要数据库。派出远征后可暂停、拖动时间线、切换双语与视角。2639 秒仍只有 1 个确认节点，2640 秒变为 2；选择回执缺失分支后，2760 秒显示超时未确认。播放倍率不改变物理时钟。

## 数据库 → 后端 → 前端联调

```sh
cp .env.example .env
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

已有 `.env` 时保留原文件，按示例补齐配置。数据库就绪后再迁移。Web 页面下方展开“开发服务连接”，输入 `.env` 中的 `DEV_AUTH_TOKEN`。令牌仅在浏览器内存中使用。后端默认监听 `127.0.0.1:3000`，Vite 将 `/api` 和 `/health` 代理给后端。若修改后端端口，也需同步 Vite 代理。

`GET /health/live` 为进程存活检查，`GET /health/ready` 为数据库检查。真实服务固定倍率演进，支持关闭浏览器后继续推进及重启恢复。新建成长席位满足首次派舰条件并备足物资后可选择 B／C／D，固定 M1 夹具只受理向 B 的远征。重复使用同一幂等键会返回原结果，seed 保留已有世界。旧半径模型快照会被明确拒绝。

数据库卷保留数据；停止用 `docker compose -f infra/compose.yaml stop`。Redis 当前只是基础设施预留。

## 玩法管理后台

运行 `pnpm db:migrate`，在服务端环境中设置独立的 `GAME_ADMIN_TOKEN`（至少 32 个字符），启动服务后打开 Web 端的 `/admin/`。管理员输入令牌后可编辑星系调查地点、发现结果、中英文日志，以及母星系和外星系的概率。令牌只在当前页面内存中使用。生产部署使用同源 HTTPS。

概率输入使用百分数，最小步长为 0.00001%。每处地点的母星系和外星系概率分别合计为 100%。勾选“远古文明遗迹”的发现共享恒星系级判定。在同一版本内，调查全部地点后能发现遗迹的概率，等于各地点遗迹总概率中的最大值。标识使用小写字母、数字和下划线，以字母开头；给已有地点改标识会开放一个新的调查机会。点击“发布调查配置”后，服务端将版本写入 PostgreSQL 的 `gameplay_releases`，玩家刷新席位即可看到新地点。多人同时发布同一版本，只有第一次写入生效。已揭晓的记录在地点下架、文案修改和服务重启后仍可读取。

后续玩法可复用按模块保留的发布版本。接入新模块时定义其配置校验、玩家可见信息、存档兼容规则及生效时机。当前后台开放星系调查模块。

## Google 登录与独立开局

1. 在 Google Cloud Console 创建 Web 应用类型的 OAuth 客户端。将 `http://localhost:5173/api/auth/google/callback` 加入本地授权重定向 URI。浏览器地址、`WEB_ORIGIN`、注册的回调地址必须使用相同的主机名和端口。若同意屏幕处于测试模式，加入参与联调的 Google 账号。 [Google OIDC 文档](https://developers.google.com/identity/openid-connect/openid-connect)
2. 将 `.env` 的 `WEB_ORIGIN` 设为 `http://localhost:5173`，并填写 `GOOGLE_OIDC_CLIENT_ID` 与 `GOOGLE_OIDC_CLIENT_SECRET`。凭据由后端读取。运行 `pnpm db:migrate` 后启动 `pnpm dev`。仅验证 Google 登录时可以关闭 `DEV_AUTH_ENABLED`，此时无需 `db:seed`。
3. 点击网页顶部“使用 Google 登录”。首次进入会创建一个独立文明，起点在人类参考值附近随机取样。再次打开网页会尝试恢复 Cookie 会话，退出后重新登录同一 Google 账号会回到原文明，并按服务端时钟补算离线进度。

部署时将 `apps/web-client/dist` 与 `/api` 放在同一个 HTTPS 源下，向 Google 注册对应的回调，设置 `WEB_ORIGIN` 为该源、`NODE_ENV=production`、`DEV_AUTH_ENABLED=false`，并执行数据库迁移。会话 Cookie 有效期为 7 天，退出会在服务端撤销当前会话。每个账号独立运行自己的四星场景。

## 验证

新建席位可在“文明建设”面板安排单星工程。首次远征需要第二个世界、首项存续设备和足够的航行物资。已有席位保留所属世代的成长规则。运行 `pnpm sim:growth` 可复跑两条成长路线，结果位于 `artifacts/growth/cold-start.json`（第二项存续设备、第 800 年出发）和 `cold-start-risky.json`（首项存续设备、第 400 年出发）。当前固定种子下两条路线均存活至第 2000 年。静态双星回放可通过 `pnpm sim:m1` 复现。

```sh
pnpm check
# 可选：使用独立、可写的测试数据库，不能指向生产库
TEST_DATABASE_URL=postgres://user:password@127.0.0.1:5432/test_stars pnpm test
```

`check` 执行 Vue 模板及 TypeScript 检查、默认业务和 SQL 测试、夹具生成及 Web 构建。提供测试数据库后，会额外验证 PostgreSQL 事务与双账号开局、并发首次登录、席位隔离和离线恢复。账号集成测试使用替身身份服务，无需真实 Google 凭据。服务端和共享包当前直接通过 tsx 运行 TypeScript，其 build 脚本负责类型验证；Web 输出到 `apps/web-client/dist`。

K 成长与生产力随机过程已接入新建席位。动态 SDI 文明支持危机、自毁、解列、护盾和崩解。灭绝后可在简报中开启下一世代。新世代可遭遇 B1a 区域撞击，首项观测与打击设备分别支持预警和手动偏转。v2–v8 旧存档保持原来的灾害配置。[实施基线](FOUNDATION.md)

## 本轮验证记录（2026-11-16）

- 全工作区 TypeScript 检查、31 项默认测试、CLI 时间线生成与 Web 构建通过。
- 在独立 PostgreSQL 17 测试实例补跑 3 项集成测试通过：迁移/seed 重跑、并发席位行锁、HTTP 并发幂等与重启恢复。
- 独立 Chromium 会话验证 2639/2640 秒节点确认边界、2760 秒缺回执超时、语言和视角切换不改变投影；375 px 窄屏和 1440 px 桌面无横向溢出。截图在本地 `output/playwright/`（不纳入 Git）。
- 修正天球仪初始朝向，使公开 B 星位于初始视野；时间线末端标签与 3000 秒/50 模拟年一致。
- 尚未完成 iOS Safari/Android 真机、Firefox、60 FPS/内存性能或完整 M2 三层观测验收。当前 Web 构建仍提示单个 JS chunk 超过 500 kB；压缩约 148 kB gzip，后续按渲染模块拆包。

## 工作区验证（2026-11-19）

`pnpm check` 完成类型检查、默认测试、双星夹具生成和 Web 构建。111 项测试通过，5 项 PostgreSQL 集成测试因未配置独立测试库跳过。星图 JS 分块约 517 kB（gzip 约 130 kB），Vite 给出体积提示。
