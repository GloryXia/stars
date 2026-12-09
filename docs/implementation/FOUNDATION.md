# 框架实施基线（契约 `0.12.0` / 快照 `v12`）

当前仓库提供两个同源的确定性模拟入口：
1. **双星因果协议场景（`createSimulation`）**：用于严格检验 4 光年远征、光速回执前零泄漏与超时边界，驱动 `/replay/` 独立回放剧场。
2. **完整文明演化场景（`createCivilization`）**：用于浏览器本地游客沙盒（`local-seat.ts`）与在线账号席位，完整支持母系实体设施建设、单一构件库存、全自动电力与储能收支、六项能力配点、动态 SDI、统一天体灾害与两键自动护航、全天多信使巡天与恒星测光、`1.00c` 和平射电信标、`0.10c` 跨星远征及世代重开。

当前运行时统一采用 **`SCHEMA_VERSION = "0.12.0"`** 与 **`snapshot_version = 12`**，已清理旧版（`v2–v11`、`0.9.0/0.10.0`）历史兼容分支与冗余支线机制，保证核心代码与业务逻辑高度自洽。

---

## 依赖方向

```mermaid
flowchart BT
  Contracts[contracts / 0.12.0 runtime schema] --> Core[sim-core / deterministic v12 kernel]
  Contracts --> Server[game-server / auth + seat + admin API]
  Core --> Server
  Database[database / PostgreSQL 17 transactions] --> Server
  Contracts --> Client[client-core / session + progression]
  Client --> Web[web-client / Vue 3 + Three.js + Vite]
  Tokens[ui-tokens + i18n] --> Web
  Core --> Web
  Core --> CLI[sim-cli / M1 & growth calibration]
```

- `packages/sim-core` 不依赖数据库、网络、系统时钟或 DOM；所有状态推进均基于确定性整数模拟毫秒（`1 现实分钟 = 1 模拟年`，$\kappa_t = 525{,}960$）与版本化种子随机流（FNV-1a / Mulberry32），保证高频轮询、长时离线补算与序列化恢复结果严格一致。
- 客户端只消费公开星表与经 `projectSeat` 裁剪后的合法席位投影 `SeatView`，未进入预警窗口的未来灾害时刻与随机种子状态从不离开权威快照。
- PostgreSQL 17 负责席位快照、幂等指令回执、邮箱／Google 账号会话及 `gameplay_releases` 热配置发布的原子事务持久化。

---

## 当前实施范围（2026-12-06）

- **工程与经济闭环（`evolution.ts` / `growth.ts`）**：
  - 单施工位 + 5 槽 FIFO 建造队列，支持 `power_plant`、`workshop`、`island_power`、`energy_storage`、`observatory`、`planetary_defense`、`world_up` 与 `dyson_array`；
  - 单一标准构件库存（`home_freight.stock`，默认仓容 `60 + 2 × 空间点` 吨），统一服务施工领料、远征装船与主电网受损抢修；
  - 全自动电力收支（指挥栖息地温控 → 生产施工与富余自动涓流蓄能 → 主电网停机时独立电源与储能自动放电）；
  - 演化点按人类历史经验曲线与本地产能连续积分，随时通过 `invest_capability` 投入六项基础能力。
- **星际网络与星系调查（`expedition.ts` / `exploration.ts`）**：
  - 第 2 个栖居世界完工后解锁 `0.10c` 远征（`dispatch_expedition`），支持多枢纽选路、航行折损与分批补运完建；
  - 建站回执以 `1.00c` 返抵后据点默认同步并网（`confirmed`），自动开放当地星系调查（`analyze_survey_site`）、跨星视差／引力波测距基线与中转库存；支持一键切换独立自治（`set_node_coordination`）与主动弃守（`abandon_node`）。
- **深空巡天、测光与和平信标（`observation.ts` / `photometry.ts` / `beacon.ts` / `dyson.ts`）**：
  - 观测台建成（≥ 15t）后全天自动监听多信使波前，支持双站同步视差测距与三站非共线引力波三角定位；
  - 支持发射 `1.00c` 和平射电问候脉冲（`send_beacon_ping`），经 `2d/c` 往返回波达成测距与里程碑；
  - 支持戴森云轨道热力学校验与分批投产、多波段恒星测光、观测台 ≥ 60t 按小时透射光谱（氧气／水汽吸收带检测）及三层银河背景恒星异常筛查。
- **防灾稳定与自动护航（`stability.ts` / `instability.ts` / `hazards.ts`）**：
  - 动态 SDI（`SDI <= 38%` 零自毁率健康区，超载支持外围自治卸压与防卫阵列 ≥ 45t 一次性崩解缓冲护盾）；
  - 统一结算小天体撞击预警／偏转／命中、恒星磁暴、近邻超新星辐射波与母星失守时的指挥核自动移交；
  - 内置 `auto_deflect` 与 `auto_detach_overload` 两项全天候自动护航策略，在线与离线同等确定性生效。
- **客户端与玩法管理后台（`apps/web-client` & `apps/game-server`）**：
  - 精简清晰的 5 域遥测导航界面（星际网络、深空巡天、文明内政、防灾与稳定、系统设置），默认即玩本地沙盒并支持无缝迁移至邮箱／Google 云端账号；
  - 独立构建与随机子域名隔离的玩法管理后台（`dist-admin/`），覆盖 6 大机制参数域、9 类核心枚举与双语文案热更新、星系调查目录、版本 Diff 回滚及席位审计监控。

---

## 延后基础设施项

跨节点分布式八叉树分片调度、WAL 租约接管、WebSocket 增量推送与 Capacitor 移动端原生打包属于后续规模化运维扩展，当前单库事务与 HTTP 幂等同步已完整承载全部核心玩法闭环。
