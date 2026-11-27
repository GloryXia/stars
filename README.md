# 《光锥之外》

一款围绕**银河系尺度（直径约 100,000 光年）**、**人类文明真实演化跨度**与**光速因果限制**构建的慢节奏星际文明演化与巡天模拟游戏。

**当前可玩内容（2026-11-26）**　离线回放在相距 4 光年的双星间演示远征与回执。在线模式中，每个 Google 账号拥有独立的四星成长席位。玩家可在单星持续建设、投入六项能力、安排离线施工和应对区域撞击，也可向 B、C 或 D 派出远征。文明灭绝后可在同一席位开启下一世代。[本地启动与登录](docs/implementation/DEVELOPMENT.md) · [实施基线](docs/implementation/FOUNDATION.md)

**星系调查**　在线游玩时，在星表选择母星 A 即可分析冰下海洋、干涸湖盆和轨道碎片带。冰下可能藏有单细胞生命，古湖岸可能留有微生物席化石，远古阵列遗迹极其罕见，默认每次碎片带调查的发现率为母星系一千万分之一、外星系五万分之一。每处调查结果都会保存在本代文明的星系调查日志中。新恒星建站确认后，向当地据点申请共享调查数据并收到回信，即可分析当地资料。运营可发布新地点和发现内容。[玩法管理后台](docs/implementation/DEVELOPMENT.md#玩法管理后台)

**文明演化的起点**　玩家接手的是已有近代技术的文明。完成第二个世界和存续 Lv.1 后，玩家可以留在母星系继续建设，也可以下令远征。新世代的建站成功回执仅确认当地聚落（初始处于自治态），并网同步、调查资料共享、深空观测样本共享与远端派遣吨数额度分别经光速往返申请。[设计原则与当前规则](DESIGN.md#civilization-transitions)

**长期设计**　目标是一座长期运行的共享银河。星域标定已涵盖 9,999 个编号星域，游戏服务当前使用固定星表。单席位深空多信使接收（弱异常凝视升锁、双站自治视差与三站非共线 GW 三角定位）及 3 槽 L1 确定性离线哨兵已在新世代接入；全服跨席位实时波壳投递与前代玩家文明的实体遗迹属于后续设计。两种模式都采用 1 现实分钟对应 1 模拟年的物理时钟，舰队以 0.10c 飞行，回执以光速返回。

---

## 文档与工程目录

玩家可以接手一个比近代人类参考起点稍早或稍晚的文明。起步能级和已积累的演化点随同一个连续随机值变化。[文明出生与成长规则](docs/specs/CIVILIZATION-CAPABILITIES.md)

**当前成长规则**　演化点按非线性生产力曲线和带种子的波动积累，玩家直接分配给能源、工业、信息、空间、组织和存续六项能力。工程速度取决于当地供给与工程负载，派舰消耗出发地储备的物资。[产点与六项能力规格](docs/specs/CIVILIZATION-CAPABILITIES.md)

| 规则 | 浏览器在线成长模式 | 可复跑的验证 |
| --- | --- | --- |
| 多信使巡天与联合测距 | 观测站上线后接收深空 EM、中微子与引力波波前；可转向收窄视场驻留积分升二维方位锁，也可向自治据点申请共享观测样本解锁双站视差或三站非共线 GW 三角定位。 | 弱红外异常经驻留积分升为二维方位锁；自治据点 B 批准共享观测并经 8 年光速往返后升为三维视差定位，A／B／C 三站样本齐备后锁定 3,000 光年 GW 源。[权限与证据](docs/specs/CIVILIZATION-CAPABILITIES.md#4-同一条业务链上的权限与证据) |
| L1 确定性离线哨兵 | 新世代提供 3 槽白名单自动机（默认离线 30 现实秒设防，可选常驻值守），支持区域撞击自动偏转与高 SDI 自动挂起最远同步外围星。 | 玩家离线期间撞击预警到达，哨兵在宽限期满后自动执行一次偏转并记入 60 秒槽位冷却；SDI ≥ 80 时优先挂起最远同步外围节点。[席位契约 §4](docs/specs/SEAT-CONTRACT.md#4-l1-离线确定性护航与-m4-外部-agent-扩展边界) |
| 据点自治与协作授权 | 新世代收到建站回执后当地默认保持自治，玩家可在恒星详情申请同步并网、共享当地调查数据、共享深空观测或带期限的远端调拨吨数。 | B 建站确认时尚不开放当地调查、联合测距或中转派舰；发送协作请求并经 8 年光速往返后，按当地实有库存解锁额度与资料。[权限与证据](docs/specs/CIVILIZATION-CAPABILITIES.md#4-同一条业务链上的权限与证据) |
| 原料与构件 | 母系可以按吨扩建采集站，在开采与加工之间分配电力，查看两项实际产量。 | 派舰清空构件后，停采时只能加工已有的 20 吨原料。第 12 年恢复每年开采 1 吨，需要 30 吨构件的工程在第 22 年开工。[母系材料与库存](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 母系断电与抢修 | 区域撞击会中断主网，独立电站按已投产的容量维持生产。玩家可查看可用供电和预计恢复时间。 | 第 100 年遭遇同一场撞击，20 吨主网扩建与 20 吨独立供电分别使在建工程于第 139 年和第 132 年完工。[单星防灾对照](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 母系储能 | 玩家可建设储能站，调节充电比例。停电时自动补充当地供电，建设面板显示现存电量和按当前负载估算的续航时间。 | 20 吨满储能单独支撑基准产线 2 年，配合承担一半负载的独立电站可支撑 4 年。[储能与独立发电算例](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 维修储备与远征载荷 | 玩家从通用库存按吨预留维修构件。主网受损时可动用现货，短缺部分需要额外工时翻修。 | 同一趟远征少带 3.5 吨建站物资并留给维修，可使第 100 年遭撞击的母系从第 124 年提前至第 117 年复电。[载荷、备件与恢复时间](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 母系电站与工坊 | 玩家指定每次扩建的吨数，完工后分别增加供电或加工能力。两者中较小的一项约束母系备货和生产。 | 以初始产能先扩建 12.5 吨电站，再扩建 10 吨工坊，30 吨观测工程的净工期从 135 年降为 90 年。[母系设施与施工](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 远征的传令、航行与回信 | 客户端预览和服务端排程共用航时计算。可发往哪些目标仍按存档规则判定。 | 能力实验也使用同一星表和航时函数；A 直飞 D 最早 55 年得到回报，已备船并授权的 B 发往 D 为 39 年。 |
| 远征工程 | 玩家选择目标，可按吨指定建站物资或自动装载。席位预览航行耗材、留存或缺口，以及本次完工概率。回执抵达后可按实际进度安排补运。 | 在线派舰和能力实验共用载荷、距离风险与工程交付算法。[枢纽补给与工程进度](docs/specs/CIVILIZATION-CAPABILITIES.md#远征距离风险) |
| 母系建设与备货 | 工程和远征共用母系库存，工程在开工时领料，缺料时自动等待。供电和加工能力共同决定工期；暂停后可接续施工。 | 母系空仓时，基础观测工程在第 2.5 年领料开工，随后排队的世界扩建在第 20 年开工。[母系工程](docs/specs/CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| 直接配点与自由首航 | 新世代达到首次派舰条件后可直飞 B／C／D。航程决定耗材和实际工程载荷。玩家也可将母系产能持续投入本地设备。 | 能力实验核算指定载荷的运力缺口，并验证新世代首航 D、枢纽补货及旧存档准入。[枢纽补给](docs/specs/CIVILIZATION-CAPABILITIES.md#远征距离风险) |
| 六项能力的长期成长 | 新世代按人类拟合曲线产生演化点。母系实际产能、稳定性和带种子波动决定流速，玩家可从同一余额向六项能力投入小数点数。 | 千年参考算例、跨采样点投入、固定种子离线补算与旧世代回放均有测试。[产点与配点](docs/specs/CIVILIZATION-CAPABILITIES.md#演化点如何产生) |

| 分类 | 内容 | 入口 |
| --- | --- | --- |
| **核心游戏设计** | 世界尺度、离散星网、多信使波壳、生产力曲线、SDI 与 B1–B4 天灾规则 | [GDD v0.17.0](DESIGN.md) |
| **文明演化设计复审** | 四个推理前提、当前玩法的取舍与建议验收场景 | [从生命到星际治理](docs/reviews/civilization-transitions-2026-11-19.md) |
| **技术架构** | 银河系万级分片架构、浮动原点、海外 Web-First + OIDC 登录与移动辅端 | [技术架构](docs/specs/ARCHITECTURE.md) |
| **席位契约** | 同口径只读投影、局部 $SO(3)$ 坐标系、11 项设计指令与 L1 / Agent 边界 | [席位契约规格（v0.17.0）](docs/specs/SEAT-CONTRACT.md) |
| **首个开发切片** | 4 光年定向远征场景、双视角交互流程与 M1–M2 自动化验收 | [M1–M2 开发规格](docs/specs/M1-M2-FRONTIER.md) |
| **界面与视听规范** | 航天遥测 HUD 布局、配色与面积配比、确定性图形语法与 `zh-CN`/`en` 双语规范 | [美学设计（Art Direction v0.3）](docs/specs/AESTHETICS.md) |
| **跨端客户端基础** | 已实现的玩法切片、Vue 界面与 Web 分级表现 | [客户端分层](docs/implementation/CLIENT-FOUNDATION.md) |
| **当前实施基线** | 当前仓库代码边界、M1/M2 已实现范围与延后项说明 | [框架实施基线](docs/implementation/FOUNDATION.md) |
| **静态官网与游玩说明** | 独立官网目录（含登录、注册、进入游戏、iOS/安卓下载预留路由及 `/guide/` 游玩说明） | [官网目录](website/README.md) |
| **数值标定** | 人类历史生产力经验拟合、全席位统一大过滤器标定与 6 联曲线 | [数值标定说明](scripts/calibration/README.md) |
| **历史归档与复审** | 早期设计稿、延迟规格与设计复审记录 | [v0.9.3-lean](docs/archive/GDD-v0.9.3-lean.md) · [MCP v0.14.0](docs/archive/MCP-v0.14.0-deferred.md) · [v0.17.0 复审](docs/reviews/GDD-v0.17.0-review.md) · [v0.16.0 复审](docs/reviews/GDD-v0.16.0-review.md) · [v0.13.0 复审](docs/reviews/GDD-v0.13.0-civ-growth-math-review.md) · [v0.9.2 复审](docs/reviews/GDD-v0.9.2-review-and-revision-plan.md) · [v0.9.1 复审](docs/reviews/GDD-v0.9.1-review.md) · [v0.9.1](docs/archive/GDD-v0.9.1.md) · [MCP v0.9.3](docs/archive/MCP-v0.9.3-lean.md) |

---

## 代码目录结构

- `packages/sim-core`：无 UI/网络依赖的确定性仿真内核（双时钟、定向远征、波壳衰减、队列与事件队列）。
- `packages/client-core`：与渲染器无关的会话、指令重试、文明进程与表现预算；供 Web 客户端消费。
- `packages/contracts`：席位视图 Schema、幂等指令信封与运行时校验（投影实现位于 `sim-core` 的 `projectSeat`）。
- `packages/database`：PostgreSQL 稀疏增量持久化迁移与事务仓储。
- `packages/ui-tokens` / `packages/i18n`：CSS 与 Three.js 共用的视觉令牌、`zh-CN`/`en` 双语字典。
- `apps/game-server`：Fastify HTTP/API 边界、Google OIDC 登录、独立玩家席位和本地开发鉴权。
- `apps/web-client`：Web-First 主端（Vue 3 + TypeScript + Three.js，支持桌面和移动浏览器）。
- `apps/sim-cli` / `scenarios/m1`：M1 确定性时间线夹具与命令行复跑；`scripts/export-web-fixtures.mjs` 将 `artifacts/m1/*.json` 导出到 `apps/web-client/public/fixtures/` 供离线回放。
- `infra/compose.yaml`：本地 PostgreSQL + Redis（Redis 仅预留）；`.github/workflows/check.yml` 跑 `pnpm check`；`.env.example` 列出 `DEV_AUTH_*` 与 `DATABASE_URL` 约定（生产 fail-closed）。
- `apps/capacitor-shell`：移动壳端方案的预留目录。原生交付待 Web 体验稳定后再评估。
- `website/`：独立静态官网与玩法说明站点（零构建依赖，可直接静态托管）。

## 本地启动

只看回放：`pnpm install --frozen-lockfile` 后执行 `pnpm dev:web`。数据库、后端联调与测试命令见 [本地运行与验证](docs/implementation/DEVELOPMENT.md)。
