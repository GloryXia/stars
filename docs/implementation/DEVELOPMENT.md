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

## 玩法管理后台（独立随机子域名部署）

管理端与主游戏客户端在构建产物与域名边界上彻底隔离：

- **产物隔离**：`pnpm --filter @stars/web-client build:game` 只产出玩家端 `apps/web-client/dist/`（不包含任何管理端页面与脚本）；`pnpm build:admin` 单独产出管理端静态站点 `apps/web-client/dist-admin/`，部署在其独立子域名的根路径 `/` 下。
- **服务端按 Host 隐匿隔离**：当配置 `ADMIN_ORIGIN` 后，`game-server` 仅接受 `Host` 严格匹配 `ADMIN_ORIGIN` 的 `/api/admin/*` 请求；从主游戏域名或其他 Host 探测 `/api/admin/*` 会直接返回 `404`（不暴露管理接口存在性），并强制附加 `X-Robots-Tag: noindex, nofollow, noarchive` 与 `Referrer-Policy: no-referrer`。
- **生产环境强校验（fail-closed）**：`NODE_ENV=production` 且启用 `GAME_ADMIN_TOKEN` 时，必须提供 `ADMIN_ORIGIN`：须为独立 `https://` 子域名（不可与 `WEB_ORIGIN` 同主机名），且禁止 `admin` / `manage` / `ops` 等易猜测前缀，要求不少于 12 位含字母与数字的随机子域名。
- **防止证书透明度日志（CT Log）泄露**：生产环境建议为根域名签发通配符证书（`*.yourdomain.com`）或使用私有源站证书（如 Cloudflare Origin Cert + Cloudflare Access），避免为随机子域名单独申请公共 ACME 叶子证书导致子域名出现在公开 CT 日志中。

**快速生成随机子域名与管理令牌**：

```sh
pnpm admin:gen-origin -- --domain=yourdomain.com
```

**本地启动管理端**：运行 `pnpm db:migrate`，在 `.env` 配置 32 位以上 `GAME_ADMIN_TOKEN` 与 `ADMIN_ORIGIN=http://127.0.0.1:5178`（或使用 `http://ops-dev.localhost:5178`），启动 `game-server` 与 `pnpm dev:admin`，浏览器访问对应独立地址的根路径 `/` 即可进入后台（无需 `/admin` 路径）。生产 Nginx 反向代理参考见 [infra/nginx.admin.example.conf](../../infra/nginx.admin.example.conf)。后台统一复用 PostgreSQL 的 `gameplay_releases` 按模块原子发布版本，当前包含以下五大板块：

- **控制台总览**：展示全服账号/纪元/活跃与灭绝席位统计、占用星域数、近期指令量及各配置模块的当前线上版本。
- **机制数值中心（`module = 'mechanics'`）**：覆盖建设与基础设施、远征与货运、稳定度 SDI、天灾 B1–B4、隐匿热沉、定向信标与打击（含单载荷启用开关）、L1 离线哨兵、戴森云热力学 8 大域；发布后实时热生效于服务端仿真核（未发布时自动回退内置默认基线，不破坏旧存档）。
- **枚举与文案字典（`module = 'enums'`）**：集中管理全游戏 16 类核心枚举及双语名称、说明、标签、徽章色标与启用状态；核心系统枚举受协议保护不可删除，带 `i18n_key` 的条目发布后通过只读公开接口 `GET /api/gameplay/dictionary` 动态覆盖游戏客户端文案。
- **星系调查目录（`module = 'exploration'`）**：编辑调查地点、发现结果、中英文日志与母星系/外星系概率（最小步长 0.00001%，各地点两项概率须分别合计 100%，支持一键配平）。勾选“远古文明遗迹”的发现共享恒星系级判定；已揭晓日志在地点下架、文案修改和服务重启后仍保留原文。
- **版本治理与运行监控**：三个配置模块均支持版本历史列表、逐字段 Diff 对比、一键回滚（包含回滚至 `v0` 内置基线，原子递增版本号保留审计链）与 JSON 导入导出；「运行态与监控」面板提供玩家席位筛选与详情检视、星域分布聚合以及指令回执审计流。

## 账号体系、邮箱注册与 Google 登录

完成 `pnpm db:migrate`（应用 `0001`–`0004` 迁移）并启动 `pnpm dev` 后，账号体系默认开启，支持以下能力：

- **邮箱 + 密码注册与登录**：在游戏客户端顶部账号胶囊或「系统 → 账号」面板，以及官网 `/login/`、`/register/` 页面均可注册与登录。密码在服务端使用 `crypto.scrypt` 加盐存储，登录态采用 `HttpOnly; SameSite=Lax` Cookie（默认 7 天，勾选“保持登录状态”为 30 天）。
- **开局自定义与账号资料**：注册时可设置观星者昵称、文明代号与初始出生星域带（旋臂宜居带 `spiral_arm` / 内盘高密区 `inner_frontier` / 外盘边缘带 `outer_halo`），登录后可随时在「系统 → 账号」修改资料、修改/设置密码或注销账号。
- **本地游客沙盒转正**：未登录时默认在浏览器本地沙盒游玩；创建新账号时可勾选将当前本地文明直接转正为云端席位，已登录账号也可在「系统 → 账号」手动导入本地沙盒进度。
- **Google OIDC 登录与账号绑定（可选）**：
  1. 在 Google Cloud Console 创建 Web 应用类型的 OAuth 客户端，将 `http://localhost:5173/api/auth/google/callback` 加入本地授权重定向 URI。浏览器地址、`WEB_ORIGIN`、注册的回调地址须使用相同的主机名和端口。若同意屏幕处于测试模式，加入参与联调的 Google 账号。[Google OIDC 文档](https://developers.google.com/identity/openid-connect/openid-connect)
  2. 将 `.env` 的 `WEB_ORIGIN` 设为 `http://localhost:5173`，并填写 `GOOGLE_OIDC_CLIENT_ID` 与 `GOOGLE_OIDC_CLIENT_SECRET`。重启 `game-server` 后，前端和官网会自动显示 Google 登录与绑定入口；已用邮箱注册的账号也可在安全设置中绑定/解绑 Google 账号。

部署时将 `apps/web-client/dist` 与 `/api` 放在同一个 HTTPS 源下，设置 `WEB_ORIGIN` 为该源、`NODE_ENV=production`、`DEV_AUTH_ENABLED=false`，并执行数据库迁移。每个账号独立运行自己的星际文明席位。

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
