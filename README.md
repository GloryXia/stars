# 《光锥之外》

一款围绕**银河系尺度（直径约 100,000 光年）**、**人类文明真实演化跨度**与**光速因果限制**构建的慢节奏星际文明演化与深空巡天模拟游戏。

**当前可玩内容（2026-12-14 · 契约 `0.12.0` / 快照 `v12`）**　主游戏客户端默认打开即可免注册进入**浏览器本地席位**，首局以 **5 分钟前任光变曲线预测任务**切入（标出第三次变暗窗口或证伪星周尘埃假阳性，结果直接继承进正式文明，支持注册／登录后一键转正导入云端），离线自动按全局统一时钟 `1 现实分钟 = 1 模拟年`（$\kappa_t = 525{,}960$）补算推进；离线双星协议回放独立隔离在 `/replay/`（或 `?module=replay`）演示 4 光年远征与光速回执。客户端提供**四维因果视角**：星际网络 3D 星图、恒星系内开普勒轨道视图、全天球仪与**闵可夫斯基 $(r, ct)$ 光锥时空剖面图**。在线模式提供**邮箱 + 密码注册登录**（含 6 位邮箱验证码、密码找回、自定义观星者昵称、文明代号与三类出生星域带）与**可选 Google OIDC 登录及账号绑定**，每个账号拥有独立的文明席位（附带 9,999 编号星域注册表与 `SO(3)` 局部恒星坐标系）。核心玩法聚焦于：**5 分钟光变首测 → 母系设施与全自动电力平衡 → 测光相位折叠与假阳性证伪 → 实体耗材防灾与自动护航 → 0.10c 远征黑障盲区押注与可分享光信卡 → 戴森云原位倍增与极轴红外隐蔽**，并设有四大平行里程碑。文明落幕后可在同一席位开启下一世代。[本地运行与验证](docs/implementation/DEVELOPMENT.md) · [账号与登录配置](docs/implementation/DEVELOPMENT.md#账号体系邮箱注册与-google-登录) · [实施基线](docs/implementation/FOUNDATION.md)

**母系工程、单一构件库存与全自动电力平衡**　在「文明内政」中，玩家只需直接规划物理工程队列（`能源站`、`制造工坊`、`独立能源站`、`储能站`、`深空观测台`、`行星防卫阵列`、`扩建栖居世界` 与 `戴森云批次`）并将积累的演化点投入六项能力（`能源`、`工业`、`信息`、`空间`、`组织`、`存续`）。母系采用**单一标准构件库存**（默认仓容 `60 + 2 × 空间点` 吨，建设、远征与电网抢修共用同一库存）与**全自动电力收支**（指挥栖息地生命保障优先 → 生产施工与富余自动涓流蓄能 → 主电网受损时独立能源站与储能站自动无缝接管供电），彻底省去手工切分电力百分比、原料／备件倒腾与繁琐脚本配置。

**统一深空巡天、戴森云与恒星测光**　建成深空观测台（≥ 15 吨）后，在「深空巡天」同一视图内即可自动监听全天抵达的多信使波前（红外、射电、中微子、引力波），无需手动转向望远镜或与测光抢占焦点；可向探测到的波前方向或星表恒星发射 `1.00c` 和平射电问候信标（`send_beacon_ping`），经 `2d/c` 往返回波达成测距与共鸣里程碑。在「文明内政 → 戴森云建设」可按批次部署轨道采光阵列（受轨道黑体热平衡与第 2 世界轨道工业前置约束），并在「深空巡天」安排恒星测光（光学／红外／双波段，观测台 ≥ 60 吨解锁按小时采样的系外行星透射光谱，甄别 `0.76 μm` 氧气带与 `1.4 μm` 水汽带）及千万至亿级银河背景恒星宏观异常筛查。[设计与四光年测光算例](DESIGN.md#dyson-swarm)

**星际协同网络、星系调查与玩法管理后台**　母系扩建第 2 个栖居世界后解锁 `0.10c` 跨星远征（`dispatch_expedition`）。远端建站成功的光速回执抵达后，新据点**默认直接并入同步协同网（`confirmed`）**，立即自动共享双站视差／三站引力波测距基线、当地星系科学调查（冰下海洋、干涸湖盆与轨道碎片带远古遗迹）以及中转补给库存；若远星距离超出同步半径 $r_{\text{sync}}$ 抬升了 SDI 延迟张力，玩家可随时一键切换为**独立自治（`detached_autonomous`）**减负，或经光速握手恢复并网。配套的独立**玩法管理后台**（`dist-admin/`）在构建产物与随机子域名 `Host` 边界上与玩家端隔离，支持控制台总览、机制数值中心（6 大域热生效于仿真核）、枚举与文案字典（9 类核心枚举并通过 `GET /api/gameplay/dictionary` 动态覆盖双语文案）、星系调查目录、版本 Diff／一键回滚以及席位与指令审计监控。[玩法管理后台](docs/implementation/DEVELOPMENT.md#玩法管理后台独立随机子域名部署)

---

## 核心玩法闭环与可复跑验证

| 模块 | 核心机制（契约 `0.12.0` / 快照 `v12`） | 可复跑验证 |
| --- | --- | --- |
| 六项能力与曲线产点 | 按人类历史复合生产力拟合曲线 $\exp(5.1332\,\tau^{3.6})$、本地有效产能、稳定度 $(1-\mathrm{SDI})$ 与带种子随机起伏连续积累演化点，随时投入 `能源`、`工业`、`信息`、`空间`、`组织`、`存续` 六项能力。 | 千年参考曲线积分、跨采样点投入与离线重连一致性验证见 [`growth.test.ts`](packages/sim-core/src/growth.test.ts)。 |
| 单一构件库与全自动电力 | 能源站、独立能源站与戴森云联合供电；优先保障 1 万名指挥栖息地居民温控（250–330 K），次保工坊与施工，富余电力自动涓流充入储能站；施工与派舰共用单一标准构件库。 | 温控优先、自动充放电切换、施工领料与工坊扩建瓶颈对照见 [`energy-balance.test.ts`](packages/sim-core/src/energy-balance.test.ts) 与 [`evolution.test.ts`](packages/sim-core/src/evolution.test.ts)。 |
| 实体设施阶梯解锁 | 取消抽象科技树等级，所有高阶能力直接由母系建成设施吨数与六维点数共同决定：观测台 `15/30/60/120t` 对应 4 档巡天与光谱能力；行星防卫阵列 `≥15t` 解锁撞击偏转、`≥45t` 提供一次崩解缓冲护盾；扩建第 2 世界解锁远征与戴森云。 | 设施投产、观测档位、防卫护盾与戴森云热平衡校验见 [`dyson.test.ts`](packages/sim-core/src/dyson.test.ts) 与 [`transits.test.ts`](packages/sim-core/src/transits.test.ts)。 |
| 天体灾害与两键自动护航 | 统一结算小天体撞击预警／命中、恒星磁暴与近邻超新星辐射波，以及动态 SDI 内部危机；偏转拦截消耗实体构件（标准 `8 t`，储能放电减半至 `4 t`）；提供两项全天候自动护航开关：**收到撞击预警自动偏转拦截**、**SDI ≥ 80% 自动将最远同步据点转为自治**（在线与离线均确定性生效）。 | 预警提前量、拦截耗材、自动偏转、主电网受损抢修与指挥核自动移交见 [`hazards.test.ts`](packages/sim-core/src/hazards.test.ts) 与 [`instability.test.ts`](packages/sim-core/src/instability.test.ts)。 |
| 0.10c 远征与黑障抉择 | 远征按相对论齐奥尔科夫斯基推进标度消耗航行耗材（`0.10c` 下 `11.5 吨/光年`）并核算距离折损与部分完工率；航途与回执盲区内可做稀缺资源押注（母星防卫备件 vs. 盲发预置补给舱）并生成可分享光信邮戳卡；回执以 `1.00c` 返抵后据点默认同步并网。 | 4 光年因果隔离、多枢纽选路、黑障押注与同步／自治切换见 [`index.test.ts`](packages/sim-core/src/index.test.ts) 与 [`client-flow.test.ts`](apps/game-server/src/client-flow.test.ts)。 |
| 全天巡天、证伪与和平信标 | 深空波前全天自动接收，双站视差与三站引力波自动升级测距；测光支持相位折叠、两阶段复测与假阳性证伪奖励；`1.00c` 和平射电信标严格区分自然天体沉默、雷达反射、先驱自动应答器与真实文明回信；跨玩家灭绝戴森云在光锥抵达后退化为被动黑体平衡遗迹。 | 波前信噪比、测光证伪、信标因果与灭绝遗迹见 [`observation.test.ts`](packages/sim-core/src/observation.test.ts)、[`beacon.test.ts`](packages/sim-core/src/beacon.test.ts) 与 [`stellar-survey.test.ts`](apps/game-server/src/stellar-survey.test.ts)。 |

---

## 文档导航

| 分类 | 内容 | 入口 |
| --- | --- | --- |
| **核心游戏设计** | 世界尺度、离散星网、多信使波壳、生产力曲线、戴森云与测光、SDI 与天体灾害（含 `v0.18` 简化说明） | [GDD](DESIGN.md) |
| **文明能力与工程** | 六项能力配点、物种档案与温控保障、单一构件库存、全自动电力收支与跨星远征规则 | [文明能力与工程规格](docs/specs/CIVILIZATION-CAPABILITIES.md) |
| **物理链路标定** | 多信使观测物理依据、戴森云轨道热力学平衡与透射光谱算例 | [观测与通信链路](docs/specs/MESSENGER-LINKS.md) · [戴森云热力学账本](docs/specs/DYSON-THERMODYNAMICS-AND-BEAM.md) |
| **席位契约** | 契约 `0.12.0` 只读视图投影、局部 $SO(3)$ 坐标系、14 项精简控制指令与自动护航边界 | [席位契约规格](docs/specs/SEAT-CONTRACT.md) |
| **技术架构与客户端** | 万级星域架构、Web-First + OIDC/邮箱登录、Vue 3 遥测 HUD 与 WebGL2 六档画质分层 | [技术架构](docs/specs/ARCHITECTURE.md) · [客户端分层](docs/implementation/CLIENT-FOUNDATION.md) · [美学规范](docs/specs/AESTHETICS.md) |
| **当前实施基线** | 当前仓库代码边界、契约 `0.12.0`／快照 `v12` 实现范围与架构依赖方向 | [框架实施基线](docs/implementation/FOUNDATION.md) |
| **本地运行与部署** | 本地沙盒、全栈联调、邮箱／Google 账号体系、随机子域名玩法管理后台与验证命令 | [本地运行与验证](docs/implementation/DEVELOPMENT.md) |
| **静态官网与数值标定** | 独立静态官网（`website/`）与人类历史生产力经验拟合脚本（`scripts/calibration/`） | [官网目录](website/README.md) · [数值标定说明](scripts/calibration/README.md) |

---

## 代码目录结构

- `packages/contracts`：契约 `0.12.0` 运行时 Zod Schema（8 类席位投影、14 项幂等席位指令、账号体系、6 大域机制参数、9 类枚举注册表与星系调查目录）。
- `packages/sim-core`：无 UI／网络依赖的确定性仿真内核（双时钟、六维成长、母系工程队列、单一构件库存与全自动电力储能平衡、物种温控、戴森云热力学与银河测光普查、全天多信使波前与联合测距、`1.00c` 和平信标、统一天体灾害与两键自动护航、星系调查与热配置生效）。
- `packages/client-core`：与渲染器无关的会话状态机、幂等指令重试、文明阶段指引推导与六档 3D 表现预算。
- `packages/database`：PostgreSQL 17 持久化迁移（`0001`–`0004`，涵盖核心席位、Web 账号与 OIDC、`gameplay_releases` 配置发布及邮箱密码验证码体系）与事务仓储。
- `packages/ui-tokens` / `packages/i18n`：CSS 与 Three.js 共用的视觉令牌、`zh-CN`/`en` 双语字典（支持管理后台动态下发覆盖）。
- `apps/game-server`：Fastify HTTP/API 网关、邮箱密码与 Google OIDC 账号体系（含本地席位转正导入）、席位事务推进、管理端 `Host` 隐匿隔离（`admin-origin.ts`）、玩法热发布（`gameplay-config.ts`）与运行监控审计（`admin-ops.ts`）。
- `apps/web-client`：Web-First 主端（Vue 3 + TypeScript + Three.js + Element Plus），包含精简顺畅的 5 域导航 HUD（星际网络、深空巡天、文明内政、防灾与稳定、系统设置）、内置本地席位（`local-seat.ts`）、账号面板（`AccountPanel.vue`）、隔离的双星协议回放（`replay/`）以及独立构建的玩法管理后台（`admin/` → `dist-admin/`）。
- `apps/sim-cli` / `scenarios/m1`：M1 确定性时间线夹具、成长路线与能力对照实验命令行复跑；`scripts/export-web-fixtures.mjs` 导出离线回放夹具至 `apps/web-client/public/fixtures/`。
- `infra/` / `website/`：本地 Docker Compose（PostgreSQL 17）、Nginx 管理端隔离示例配置，以及零构建依赖的独立静态官网。

---

## 本地启动与验证

要求 Node.js 22.12+、pnpm 10.15.1；连接在线后端与管理后台需要 Docker 或 PostgreSQL 17。

```sh
# 1. 仅本地试玩（浏览器本地席位 + /replay/ 离线双星回放，无需数据库）
pnpm install --frozen-lockfile
pnpm dev:web

# 2. 全栈联调（PostgreSQL 17 + game-server + web-client，支持邮箱密码与本地开发直连）
cp .env.example .env
pnpm db:up && pnpm db:migrate && pnpm db:seed
pnpm dev

# 3. 独立玩法管理后台（需在 .env 配置 32 位以上 GAME_ADMIN_TOKEN 与 ADMIN_ORIGIN）
pnpm dev:admin
pnpm build:admin

# 4. 静态官网本地预览
python3 -m http.server 4173 --bind 127.0.0.1 -d website

# 5. 全量类型检查、测试、构建与确定性仿真验证
pnpm check
pnpm fixtures && pnpm sim:growth && pnpm sim:capabilities
```

更完整的环境变量说明、Google OIDC 配置、独立测试数据库集成验证与管理端安全部署指南见 [本地运行与验证](docs/implementation/DEVELOPMENT.md)。
