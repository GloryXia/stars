# 《光锥之外》席位契约与指令总线规格（契约 `0.12.0` · 快照 `v12`）

本文档定义玩家客户端（Web-first 本地沙盒与在线席位）、服务端离线补算与全天候自动护航、内置邻域生态源以及未来可选扩展的外部 Agent 副官共同遵守的**同口径只读视图、局部坐标系、双时钟与 14 项幂等席位指令**。

---

## 1. 文明席位、坐标系与双时钟口径

所有读视图与写指令严格绑定 `(epoch_id, seat_id, civ_gen)` 文明世代上下文，**严禁跨席位、跨世代或超光速泄漏状态**：

- **世代局部惯性系（`SO(3)`）与相机相对浮动原点**：方向向量、恒星与波前相对坐标均采用调用者当前文明世代的局部坐标（以出生摇篮星系球心为原点，对该席位本世代施加独立随机正交旋转 $R \in SO(3)$）；客户端渲染 100,000 ly 银盘时以当前聚焦天体为浮动原点传入 GPU。角度以度（`deg`）计，距离以光年（`ly`）计，SDI 以百分点（`0..100`）计。
- **物理模拟钟（后缀 `*_sim_s`）**：距银盘纪元起点的模拟秒，严格用于 `t_emit_sim_s`、`t_arrive_sim_s`、`t_source_sim_s`、`t_impact_sim_s`、`sdi_pulse_rem_sim_s` 等天体物理传播、波前因果与生态衰减时间轴。
- **现实操作钟（后缀 `*_real_s`）**：现实连续秒，用于 `beacon_cd_rem_real_s`、`rem_real_s` 等人机节奏与施工工期；通过**全服唯一锁定倍速 $\kappa_t = 525{,}960$（`1 real min = 1.00 sim yr`，$1\ \mathrm{ly}$ 光行时间 $\equiv 1\ \mathrm{real\ min} = 60\ \mathrm{real\ s}$）**与模拟钟严格换算。

---

## 2. 同口径席位视图投影（Read Projections · `schema_version = "0.12.0"`）

Web 客户端（在线席位与本地沙盒 `local-seat.ts`）与 M1 离线协议回放均消费完全一致的 `SeatView` 结构：

| 视图键 | 核心字段与物理口径 |
| --- | --- |
| `self.telemetry` | 文明内政、能力、电力与稳定性核心遥测：`k_value`（停电或灭绝时为 `null`）、`stage`（`"single_planet" \| "multi_planet" \| "multi_star"`）、`core_node_id`、`n_worlds`（`1..4`）、`n_eff_stars`、`cradle_span_ly`、`active_sync_span_ly`、`expeditions_in_flight_count`、`controlled_node_count`、`detached_autonomous_node_count`、`known_reachable_node_count`、`r_persist`；动态稳定性 `sdi_mode`（`"dynamic" \| "fixed"`）、`sdi_total`、`sdi_raw`、`sdi_sampled_sim_s`、`r_sync_ly`、`sdi_breakdown`（`density`、`concentration`、`lag`、`lag_strain_u`、`pulse`）、`sdi_pulse_rem_sim_s`、`instability`（`enabled`、`crisis_count`、`shield_available`、`last_event`）；演化点账本 `evo_points_avail`、`evo_points_earned_total`、`v_e_rate_per_real_h`、`v_e_rate_per_sim_yr`、`point_production`（`reference_per_year`、`local`、`stability`、`fluctuation`）与 `capability_points`（`energy`、`industry`、`information`、`space`、`organization`、`survival`）；母系实体设施 `home_facilities`（`power_plant`、`workshop`、`island_power`、`energy_storage`、`observatory`、`planetary_defense` 的累计投产次数与吨数，及 `power_capacity`、`industry_capacity`、`observatory_tier: 0..4`）、`home_grid`（`main_grid_online`、`independent_capacity`、`repair_remaining_sim_s`、`storage: {stored_power_years, capacity_power_years, net_charge_power}`）、`energy_balance`（`generated_w`、`production_w`、`charging_w`、`discharging_w`、`unused_w`、`stored_wh`、`capacity_wh` 及指挥栖息地 `habitat` 温控需求与实供）；工程队列 `active_construction`、`build_queue`（最多 5 项 FIFO）、`construction_estimates`；物种档案 `species`、编号星域 `sector`、`beacon`（`cooldown_rem_real_s`、`echo_count`）以及平行里程碑数组 `achievements`。 |
| `self.network` | 离散星际网络与单一构件库存：`nodes`（指挥核已确认的节点报告，`last_confirmed_status` 为 `"confirmed" \| "detached_autonomous" \| "destroyed"`，含 `t_source_sim_s`、`t_arrive_sim_s`、`estimated_stock_t?` 与 `founding_species_id?`）、有向链路 `links`、在途 $0.10c$ 远征 `active_expeditions`（含 `"scheduled" \| "in_flight" \| "awaiting_receipt" \| "confirmed" \| "incomplete" \| "ship_lost" \| "station_failed" \| "timeout"`）、待回执请求 `pending_frontier_requests` 以及母系单一构件仓 `home_freight: {stock, capacity_t, construction_rate, packing_rate}`。 |
| `self.exploration` | 星系科学调查视图（成长模式提供）：各已确认恒星系的可勘探地点（冰下海洋、干涸湖盆、轨道碎片带等）状态与已揭晓的调查日志记录。 |
| `self.dyson` | 戴森云建设、恒星测光与银河背景星异常筛查视图：母星在役／历史批次 `batches`、供能产出 `power_units`、可用测站、活跃测光采样计划 `campaigns`、最近 512 份已抵达测光与透射光谱读数 `readings`，以及按三层距离网格无状态筛查出的背景异常候选星 `galactic_survey`。 |
| `lightcone.wavefronts` | 全天自动接收且满足物理消散门限与 $\mathrm{SNR}\ge 1$ 的多信使波前数组：弱异常（$1\le\mathrm{SNR}<5$、中微子或单站引力波）披露 `coarse_dir_vec3` 与 `dir_sigma_rad`；二维方位锁（EM $\mathrm{SNR}\ge 5$）披露精密 `local_dir_vec3`、`spectrum_k_est` 与 `ping_payload`；满足三维定位证据（`catalog_match` / 双站同步 `parallax` / `two_way_echo` / 三站非共线 `gw_triangulation`）后追加 `ranging_evidence`、`local_pos_vec3` 与 `pos_sigma_ly`。 |
| `hazards.state` | 统一天体灾害状态：`enabled`、当前已发现的撞击预警 `warning: {event_id, t_detect_sim_s, t_impact_sim_s} \| null`、`can_deflect: boolean`，以及近期已结算灾害历史 `recent_events`（`"impact_deflected" \| "impact_hit" \| "stellar_storm" \| "supernova_wave"`）。未进入观测预警窗口的未来灾害时刻严格保留在服务端私有快照中。 |
| `defense.policy` | 全天候自动护航开关：`{auto_deflect: boolean, auto_detach_overload: boolean}`。在线与离线补算期间均确定性生效。 |
| `extinction.report` | 本代终局简报：`{extinct: boolean, cause?: "ColdWar_SelfDestruct" \| "SDI_System_Collapse" \| "Catastrophic_Impact" \| "Supernova_Wave", t_extinct_sim_s?: number}`。灭绝后停止生产、施工与操控指令，支持在同一席位调用重启接口开启 `civ_gen + 1` 新世代。 |

### 关键因果与业务自洽约束
1. **严格光速因果**：远端建站成功、部分完工或航行折损在返程光信（`t_arrive_sim_s`）抵达指挥核之前，绝不提前改变 `self.telemetry`、`self.network` 或 SDI 读数；超过等待窗口仅在本地标为 `timeout`，迟到的合法回执仍可正常确认。
2. **新据点默认并网协同**：远端建站完建回执抵达后，据点默认记为 `confirmed`（同步并网），立即自动参与双站视差／三站引力波联合测距、开放当地星系调查（`analyze_survey_site`）并提供当地中转补给库存，无需繁琐二次授权申请；若跨度超出同步半径 $r_{\text{sync}}$ 导致延迟张力偏高，玩家可随时执行 `set_node_coordination(..., "detach_outer_node")` 转为独立自治减负。
3. **单一构件库存与全自动电力**：母系施工、远征装船与电网受损抢修统一领用 `home_freight.stock`；当地供电按「指挥栖息地温控 → 工业生产与工程施工 → 富余电力自动涓流充入储能站」全自动分配，主电网中断时独立能源站与储能站自动接管放电，无需手工切分比例。

---

## 3. 统一指令信封与 14 项精简席位指令

所有局内操作封装为统一 `SeatCommand` 信封提交权威仲裁入口，保证**单次幂等、版本校验与离线补算一致**：

```ts
export interface SeatCommand {
  schema_version: '0.12.0';
  command_id: string;        // 全局唯一幂等键
  epoch_id: string;
  seat_id: string;
  civ_gen: number;           // 防止跨世代指令误中旧世代
  base_view_version: number; // 客户端观测版本号
  principal: ActorPrincipal;
  action: SeatAction;
}
```

| 分类 | 指令 `action.type` | 参数载荷 | 权威仲裁规则与业务效果 |
| --- | --- | --- | --- |
| **星际网络** | `dispatch_expedition` | `{target_node_id, drive_mode?: "standard_010c", payload_t?}` | 成长席位在扩建第 2 个栖居世界（`n_worlds >= 2`）后解锁。自动或按指定 `payload_t` 从最优已并网枢纽扣除航行耗材（`10 t/ly`）与建站载荷；远端枢纽发船先经 $1.00c$ 传令再以 $0.10c$ 启航，回执按 $1.00c$ 返回。 |
| **星际网络** | `set_node_coordination` | `{node_id, mode: "detach_outer_node" \| "sync"}` | 一键切换非母星据点的协同模式：`detach_outer_node` 将同步据点转为独立自治（保留物理据点，立即退出同步跨度以降低 SDI）；`sync` 经 $1.00c$ 光速握手重新恢复并网协同。 |
| **星际网络** | `abandon_node` | `{node_id}` | 主动弃守非母星据点，指令按 $1.00c$ 抵达当地后拆解据点并记为 `destroyed`。 |
| **星系调查** | `analyze_survey_site` | `{node_id, site_id}` | 对母星或已确认据点（`confirmed`）的指定调查点执行勘探分析；若在轨道碎片带发掘出远古遗迹，自动解锁 `cross_generation_echo` 里程碑。 |
| **文明内政** | `enqueue_construction` | `{dimension, unit_mass_t?}` | 向最多 5 槽的 FIFO 队列排入工程：`power_plant`、`workshop`、`island_power`、`energy_storage`（默认 20t）、`observatory`、`planetary_defense`（默认 15t）或 `world_up`（固定 20t / 30 模拟年，上限 4 个世界）。队首备足构件后自动扣料施工。 |
| **文明内政** | `remove_queued_work` | `{queue_index: 0..4}` | 移除等待队列中尚未领料开工的指定槽位工程。 |
| **文明内政** | `invest_capability` | `{capability, points}` | 从可用演化点余额向 `energy`、`industry`、`information`、`space`、`organization`、`survival` 之一投入正数点数，实时提升对应能力倍率或仓容上限。 |
| **戴森云** | `build_dyson_batch` | `{plan, replace_index?}` | 需 `n_worlds >= 2`。校验轨道最小安全半径与被动黑体散热温度下限后排入建造队列，完工后提供恒星级供能（可选替换既有批次）。 |
| **戴森云** | `decommission_dyson_batch` | `{batch_index}` | 停机拆解指定在役戴森云批次。 |
| **深空巡天** | `send_beacon_ping` | `{local_dir_vec3, target_node_id?, message?}` | 需建成观测台（≥ 15t）且冷却就绪。沿指定方向发射 $1.00c$ 和平射电问候脉冲；命中活跃文明或邻域源后经 $2d/c$ 返回共鸣回波，升级 `two_way_echo` 测距并解锁 `simultaneous_gaze` 里程碑。 |
| **深空巡天** | `observe_star` | `{station, target, band, interval_years, count, first_sample_years?}` | 需观测台 ≥ 15t（`band = "spectrum"` 透射光谱需观测台 ≥ 60t）。使用母星或已并网据点对星表恒星、在线玩家匿名星（`PS-...`）或银河普查异常星（`GS-...`）排程测光；检出系外行星氧气／水汽吸收带自动解锁 `biosignature_spectrum`。 |
| **深空巡天** | `stop_photometry` | `{station}` | 停止指定测站当前的恒星测光采样计划。 |
| **防灾护航** | `deflect_impact` | `{event_id}` | 需观测台 ≥ 15t、行星防卫阵列 ≥ 15t 且当前有供电。对已发现且尚未命中的来袭小天体执行无损轨道偏转拦截。 |
| **防灾护航** | `set_defense_policy` | `{auto_deflect, auto_detach_overload}` | 更新全天候自动护航策略：`auto_deflect` 在发现小天体预警且具备防卫能力时自动偏转；`auto_detach_overload` 在 `sdi_total >= 80` 时自动将最远同步外围据点转为独立自治。 |

---

## 4. 身份主体与外部 Agent 预留边界

契约保留 `ActorPrincipal` 结构，将当前轻量化确定性运行与未来外部智能体接入清晰解耦：

```ts
export type ActorKind = 'human' | 'l1_reflex' | 'internal_ai' | 'external_agent';
export type CapabilityScope =
  | 'READ_SEAT_VIEW'
  | 'CONTROL_SPHERE_STEALTH'
  | 'CONFIGURE_REFLEX'
  | 'ALLOW_AGENT_TECH_ALLOC'
  | 'ALLOW_AGENT_STRIKE';
```

- 真人玩家拥有全部局内操作权限；自动偏转与过载自动解列直接在 `sim-core` 仿真推进循环中按模拟时刻确定性结算（零大模型开销、在线与离线完全一致）。
- `principal.kind === 'external_agent'` 默认在服务端网关返回 `501 AGENT_EXTENSION_DISABLED`（可通过配置开放受限 Scope 接入，无需改动 `sim-core` 状态机或 `SeatView` 口径）。
