# 《光锥之外》席位契约与指令总线规格（v0.17.0 · 银河系尺度、多信使星泡、定向远征与 Agent 预留版）

本文档定义人类玩家客户端（Web-first + Capacitor iOS/Android）、服务端全速离线队列与 L1 确定性离线护航、内置 AI 席位，以及 M4+ 后可选扩展的外部 Agent 副官共同遵守的**同口径席位视图、局部坐标系、双时钟、幂等指令总线与身份扩展接口**。原 v0.14.0 的在线大模型 / MCP 运行时文档已归档至 [`MCP-v0.14.0-deferred.md`](../archive/MCP-v0.14.0-deferred.md)。

---

## 1. 文明席位、坐标系与双时钟口径

所有读视图与写指令严格绑定 `(epoch_id, seat_id, civ_gen)` 文明世代上下文，**严禁跨席位、跨世代或超光速泄漏状态** [GDD §3](../../DESIGN.md#space-and-geometry) · [GDD §7](../../DESIGN.md#observation-and-combat)：

- **世代局部惯性系（`SO(3)`）与相机相对浮动原点**：方向向量、恒星与波前相对坐标以及瞄准控制参数均采用调用者当前文明世代的局部坐标（以出生摇篮星系球心为原点，对该席位本世代施加独立随机正交旋转 $R \in SO(3)$）；客户端在渲染 100,000 ly 银盘时以当前聚焦天体为浮动原点（Camera-Relative Floating Origin）传入 GPU。角度以度（`deg`）计，距离以光年（`ly`）计，SDI 以百分点（`0..100`）计；观测方向已计入端站相对论光行差。
- **物理模拟钟（后缀 `*_sim_s`）**：距银盘纪元起点的模拟儒略秒，严格用于 `t_emit_sim_s`、`t_arrive_sim_s`、`t_source_sim_s`、`t_impact_sim_s`、`valid_until_sim_s`、`sdi_pulse_rem_sim_s` 等天体物理传播、波前因果与生态衰减时间轴 [GDD §3.4](../../DESIGN.md#space-and-geometry)。
- **现实操作钟（后缀 `*_real_s`）**：现实连续秒，用于 `strike_cd_rem_real_s`、`beacon_cd_rem_real_s`、`heat_vent_rem_real_s`、`dwell_real_s`、`slew_rem_real_s`、`cooldown_rem_real_s` 等人机节奏与施工工期；通过**全服唯一锁定倍速 $\kappa_t = 525{,}960$（`1 real min = 1.00 sim yr`，$1\ \mathrm{ly}$ 光行时间 $\equiv 1\ \mathrm{real\ min} = 60\ \mathrm{real\ s}$）**与模拟钟严格换算。

---

## 2. 同口径席位视图投影（Read Projections）

**目标契约修订（2026-11-20）**　新规则世代按据点投影六项能力的数值、单位、可用量和采样时间，并分别披露建站报告、数据共享、预算和派遣授权。席位显示当前产点流速、未分配余额和六项已投入点数，分配命令幂等记账。工程预览显示先备设备、材料缺口及预计工期。远端预算只供已获授权的当地操作使用。读写双方按世代和规则版本解释数据。[业务与迁移规格](CIVILIZATION-CAPABILITIES.md)

下表列出设计中的五类基础视图。运行时契约 0.11.0 另含区域撞击视图与星系调查视图。Web 经 HTTP 获取快照；M1 回放从各分支的时间线读取相同结构。新世代已启用多信使波前观测、望远镜聚焦与 L1 白名单规则求值；WSS 增量属于后续交付。

| 视图键 | 核心字段与物理口径 |
| --- | --- |
| `self.telemetry` | `k_value`、`stage`（`"single_planet" \| "multi_planet" \| "multi_star"`）、`n_worlds`、`n_eff_stars`（以上均为指挥核已确认口径）、`cradle_span_ly`、`active_sync_span_ly`、`expeditions_in_flight_count`、`controlled_node_count`、`detached_autonomous_node_count`、`known_reachable_node_count`、`r_persist`（最近确认网络摘要）、`sdi_total`（自毁指数，全席位统一适用连续冷战自毁率与 $s_{\mathrm{raw}}\ge 100\%$ 崩解判据）、`sdi_breakdown`（`involution` 内卷、`concentration` 单行星生物圈与凝聚威慑应力、`colony` 行星后勤、`lag_strain_u` 延迟记忆、`technology` 科技与治理净负荷、`pulse` 脉冲、`fixed` 衰减事件脉冲、`heat_overload` 不衰减热沉过载应力、`overlap_arrived` 已抵达设施冲突摩擦）、`sdi_pulse_rem_sim_s`（绑定 `40 sim yr` 生态衰减轴）、`strike_cd_rem_real_s`、`beacon_cd_rem_real_s`、`decoy_active_count`、`heat_sink_pct`、`heat_vent_rem_real_s`、`migrate_cd_rem_real_s`、`m_recoil_active`、`traits_13`、`tech_levels_5`、`active_construction`（`{dimension, target_level?, rem_sim_s, rem_real_s} \| null`）、`build_queue`（最多 5 项近期建造队列 `Array<{dimension, target_level?, queued_at_sim_s, status: "queued" \| "waiting_points" \| "waiting_prerequisite"}>`）、`allocation_plan`（长线加点与基建托管计划 `{enabled: boolean, template_id?: string, cursor_index: number, items: Array<{dimension, target_level?, min_k?}>}`，最多 20 步；离线期间按 $m_{\text{offline}}=1.00$ 全速自动补入队列流转）、`evo_points_avail`（连续浮点演化点）、`evo_points_earned_total`、`v_e_rate_per_real_h`、`v_e_rate_per_sim_yr`、`pi_productivity`（`{total, pi_exp, xi_stochastic_factor}` 文明生产力拟合与随机叠加因子）、`local_clutter_noise_ratio`、`telescope: {theta, phi, omega_a, dwell_real_s, slew_rem_real_s, eta_int}`。 |
| `self.network` | 指挥核当前已知的节点状态报告 `nodes`（含 `confirmed` / `detached_autonomous` / `destroyed` / `seceded`）、已知有向链路 `links`、在途 $0.10c$ 定向远征 `active_expeditions` 与本地待回执请求 `pending_frontier_requests`；所有记录保留源采样时刻或本地排程时刻，不隐式超光速同步。 |
| `lightcone.wavefronts` | 已抵达且超过各信使物理消散门限（$I_{\text{recv}}\ge F_{\text{diss}}$ 或 $h_{\text{recv}}\ge H_{\text{diss}}$）并满足 $\mathrm{SNR}\ge 1$ 的多信使波壳观测数组（源端开启 `EMCON`/热沉后，先前发出的 EM 波段继续以 $1.00c$ 外传成**空心波壳**，中心形成向内扩展的沉默暗腔直至外圈消散）。**弱异常检出（$1\le\mathrm{SNR}<5$、中微子或非三角 GW）**即含 `event_id`、`t_arrive_sim_s`、`band`（`ir` / `radio` / `nir_laser` / `neutrino` / `gw` / `xray_shock`）、`messenger_class`（`"em" \| "neutrino" \| "gw"`）、`snr_current`、`dissipation_margin_ratio`、**`coarse_dir_vec3`（含粗噪声误差的世代局部单位方向向量或 GW 天区环带参数）与 `dir_sigma_rad`（$\sigma_\theta\approx\theta_{\text{PSF}}/\mathrm{SNR}$）**（其中 **`neutrino` 在 `Obs Lv.3+` 无视 `heat_sink` / `blackbody_mimic` 与宿主光雾，但物理受限仅停留在宽角弱异常；`gw` 在 $N_{\text{stars,confirmed}}<3$ 时亦仅停留在宽弧弱异常**）。**二维方位／光谱锁（EM $\mathrm{SNR}\ge 5$，单站）**返回精密 `local_dir_vec3`、收窄后的 `dir_sigma_rad`、`apparent_angle_deg`、`doppler_shift_est`、`spectrum_k_est`、`is_decoy_verified`、`ping_payload`，**仍不返回三维坐标或 `target_node_id`**。**仅当满足 GDD §7.2 三维星历定位证据**（`ranging_evidence`: `"catalog_match" \| "parallax" \| "two_way_echo" \| "gw_triangulation"`，其中 `"gw_triangulation"` 要求 `Obs Lv.3+` 且 **$N_{\text{stars,confirmed}}\ge 3$ 非共线协同节点**）后，才追加 `ranging_evidence`、`t_source_sim_s`、`local_pos_vec3`、`pos_sigma_ly`、`local_velocity_vec3`、`vel_sigma_mps`、`progenitor_unstable` 及席位作用域内 `target_node_id`。符合迁徙条件的公开导航节点附 `navigation_node_id`。 |
| `sentinel.reflex_rules` | `{max_slots: 3, trigger_mode: "offline_only" \| "always_armed", grace_period_real_s: number, armed_now: boolean, active_rules: [{slot, condition_expr, action_cmd, cooldown_rem_real_s}]}`。3 个 L1 哨兵槽位的条件与动作严格限定为白名单结构化枚举（支持 `b1_warning -> deflect_b1`、`heat_sink_pct >= 98 -> set_stealth_mode("vent_sink")`、`sdi >= 80 -> detach_outer_node / migrate_seed`），服务端确定性求值，不依赖大模型推理（无服务端免死保底，亦无独立休眠效果）。 |
| `extinction.report` | 灭亡简报与死后告知视图：`{extinct: boolean, cause?: "ColdWar_SelfDestruct" \| "SDI_System_Collapse" \| "B1a_AsteroidSwarm" \| "B1b_Extinction_Impact" \| "B2_CoreUpheaval" \| "B4_Supernova" \| "strike", t_extinct_sim_s?, physical_remnants?: string, posthumous_callbacks: [...]}`。文明存活时 `extinct` 为 `false`；灭亡后停止可控活动，已发在途多信使波壳继续以 $1.00c$ 扩散衰减直至消散，仅向玩家呈递一份简洁的灭亡简报（满足 GDD §7.4 条件时附带作为灭亡后告知机制的死后光锥回响）以便直接重开，严禁泄露仍在玩席位坐标。 |

工程席位通过 `self.telemetry.energy_balance` 报告能源产出、生产、储备存入与释放、闲置（W），以及储量与容量（Wh）。具备指挥栖息地的世代另报温控需求与实际供给。各分项共用同一份当地能源，旧回放可以省略该字段。兼容读数沿用 `self.telemetry.local_power`，其中 `available_w` 为可供功率，`used_w` 为已用功率。已用功率为正时，`k_value` 为对应能级；能源供给完全中断或灭绝时为 `null`。0.9.0 与 0.10.0 的历史回放保留录制时的 K，未记录能源数据的帧省略功率字段。

运行时自 0.8.0 沿用 SDI 子集 `sdi_mode: "dynamic" | "fixed"`、`sdi_raw`、`sdi_sampled_sim_s: number | null`、`r_sync_ly: number | null`；`sdi_breakdown.lag` 表示同步张力的百分点贡献，`lag_strain_u` 为无量纲记忆量。其余分项与 `sdi_raw/sdi_total` 均为百分点/百分制。动态模式每 5 模拟年及已确认输入变化时采样，固定旧存档与 M1 夹具标明 `fixed`。`self.telemetry.instability={enabled, crisis_count, shield_available, last_event}` 中，`last_event` 为 `null` 或 `{kind:"local_crisis"|"secession"|"shield", t_sim_s, k_lost?}`；局部危机提供实际 K 损失。`extinction.report` 提供冷战自毁与系统崩解的原因和时刻。`active_expeditions` 新增 `scheduled`，表示出发指令已受理、尚未抵达远端枢纽。随机数与未来失稳事件时刻保持私有。见 [实施基线](../implementation/FOUNDATION.md)。

运行时 0.9.0 新增 `hazards.b1`，包含 `enabled`、已发现的 `warning` 或 `null`，以及最近的 `last_outcome` 或 `null`。未发现的撞击时刻仅保存在仿真快照。

### 当前回执与协同权限（运行时 0.11.0）

固定 M1 双星协议场景中，首次远征的成功回执 `confirmed` 同时记录目标已建站并接受本次接入授权。采用 `local_engineering_v1` 的新世代包含 `self.network.station_access`，首次建站成功回执仅登记已知聚落并将本地协同记为 `detached_autonomous`，不自动抬升 `controlled_node_count` 或移交当地资料与运力。回执抵达前，`active_expeditions` 可按预计航时进入 `awaiting_receipt`。需要纳入同步网络时须显式提交 `set_node_coordination(..., "sync")` 并等待往返握手回执；`seceded` 表示永久解列，不能用同步握手恢复。[投影与回执处理](../../packages/sim-core/src/index.ts)

远征损毁回执将对应的航线及接入请求标记为 `ship_lost`。超过等待期限仅记 `timeout`，晚到的有效回执仍可更新状态。

新派舰指令指定目标。服务端按当前生产力、实际航段和已有工程量结算。航线 `reported_progress` 为 0 至 1 的累计完成比例，仅在报告抵达后公开。工程未完工的航线与对应请求记为 `incomplete`，收到报告后可向该目标再发运输；完成后记为 `confirmed`。旧 `cargo` 字段仍可解析和幂等重试，新派舰忽略该字段。旧 `relay_only` 报告按半座据点折算后续工程量。[距离风险与工程进度](CIVILIZATION-CAPABILITIES.md#远征距离风险)

有 `self.network.station_access` 的世代可通过 `request_station_access {node_id, dispatch_t, share_survey, share_observations?, allow_construction?, term_years}` 向已确认或自治的远端据点发起协作请求（要求 `CONTROL_SPHERE_STEALTH` 权限，`dispatch_t > 0`、`share_survey`、`share_observations` 与 `allow_construction` 至少启用一项）。无未决请求时可随时发起新请求更新或续签授权：请求按单程光时抵达当地，按当地当时可用库存对 `dispatch_t` 封顶批准，并在返程光时后替换更新 `dispatch: {remaining_t, valid_until_sim_s}`、`observations: {granted_source_sim_s, valid_until_sim_s}`、`construction: {valid_until_sim_s}` 及写入 `survey_received`；获授 `construction` 后可通过带 `node_id` 的 `allocate_evolution_point` 领用当地库存扩建远端能源站／工坊。已同步节点或处于有效 `observations` 授权期内的自治节点，其当地 `t - d/c` 采样按光速抵达母星后可参与双站视差（`parallax`）与三站非共线引力波三角定位（`gw_triangulation`）。节点损毁、自愿弃守或永久解列会关闭未决请求与全部协作授权。`self.network.home_freight.capacity_t` 另披露扣除维修预留后的母系通用构件仓容上限。[自治分支提案](../reviews/civilization-transitions-2026-11-19.md)

工程席位发生政治分裂后，节点报告带有 `local_government: {since_sim_s, repair_reserve_t}`，状态为 `detached_autonomous`。时间表示指挥核确认退出直接调度的时刻。最近物理报告的源时刻仍保留，用于核对在途损毁回信。该聚落可继续受理协作协议。货运回执中的 `dispatch.approval` 保存本次申请吨数、获批吨数和当地决定时刻；已批准、尚可使用的额度见 `remaining_t`。历史存档与回放可以缺少这些字段。

`self.network.joint_projects[]` 以指令 ID 标识项目，记录协调核心、设施、优先级、提出与截止时刻。各站的 `target_t` 是原始目标。`approved_t` 与 `reply_sim_s` 在中心收到批准或复用有效协议时可见。各方都能领料后登记 `ordered_sim_s`、各站 `committed_t` 和预计当地开工时刻 `scheduled_start_sim_s`。收到完工回报才登记当地投产时间 `completed_sim_s`，按其与截止时间的先后核算兑现率。回报超时记作 `unconfirmed`，已确认站点损毁另记 `lost`。历史记录可缺少整个项目数组。

### 关键因果与网络摘要约束
1. **严禁超光速信息泄露与真空伪摩擦**：交叠边界告警 `kind: "boundary_contact"` 与交叠摩擦 `overlap_arrived` 均仅在共享恒星节点／中继／物理设施产生争夺且报告以光速抵达己方指挥核后方才生成与累加（`t_arrive_sim_s` 后可见；纯真空波壳交叉零摩擦）；若处于宿主 EM 波壳覆盖下，仅电磁通道杂波噪底 `N_local` 随实际抵达波前升高，中微子与引力波保持透明穿透。
2. **灾变预警与哨兵条件偏转**：B1 预警以 `kind: "b1_warning"` 返回（含 `t_arrive_sim_s` 与 `t_impact_sim_s`），仅对已完成观测 Lv.1 的本席位开放；须由玩家上线手动提交 `deflect_b1` 或通过已配置的 3 槽 L1 哨兵规则（`b1_warning -> deflect_b1`，要求已解锁 `观测 Lv.1 + 打击 Lv.1`）在撞击前执行无损偏转。
3. **节点报告、能力摘要与口径（`nodes`）**：每项含席位作用域内可见的 `node_id`、`last_confirmed_status`、`t_source_sim_s` 与 `t_arrive_sim_s`。节点状态按最新源采样更新，迟到的旧报告不覆盖新状态；`controlled_node_count`、`n_eff_stars` 与 `r_persist` **仅依据指挥核最新确认完好且处于活跃协同网内的节点更新**——远端节点损毁在物理报告或路径超时失效抵达前不得改变指挥核 `k_value` 或资源可用状态；通信失联或因 `detach_outer_node`（手动或 L1 规则）挂起进入断联自治待机的完好节点保留当地实体与产线运行，不按损毁处理（退出中心同步跨度 `active_sync_span_ly` 与多星加成，待重新发起 `set_node_coordination(..., "sync")` 时按 $1.00c$ 握手再并网）；远端损毁对指挥核 SDI 的影响仅在对应报告抵达后按事件 ID 去重记入 `E_fixed`。
4. **有向链路（`links`）**：每项含 `from_node_id`、`to_node_id`、最近确认可用状态、`t_source_sim_s`、`t_arrive_sim_s` 与 `valid_until_sim_s`。`known_reachable_node_count` 统计沿仍在有效期内的已知可用有向路径可从指挥核抵达的已确认受控远端节点；出站与回传路径分别确认。
5. **在途远征与回执请求（`active_expeditions` & `pending_frontier_requests`）**：反映指挥核已排程的 $0.10c$ 定向远征与 $1.00c$ 并网/退网请求，含 `request_id` / `exp_id`、动作意图、`t_created_sim_s`、`t_launch_sim_s?`、`eta_sim_s?` 及本地等待状态；仅当目标已合法披露时附目标节点标识，无回执前不假设远端已成功接入。

---

## 3. 统一指令信封与领域控制原语

所有局内操作与局外交涉一律封装为统一 `SeatCommand` 信封提交权威仲裁队列，保证 **单次触发幂等、同口径校验、可离线回放**：

```ts
export interface SeatCommandEnvelope {
  command_id: string;        // 全局唯一幂等键 (UUIDv7)
  epoch_id: string;
  seat_id: string;
  civ_gen: number;           // 防止跨世代复活幽灵指令命中旧席位
  base_view_version: number; // 客户端观测版本号
  principal: ActorPrincipal; // 身份来源：人类主权 / L1 护航 / 内置AI / 预留外部Agent
  action: SeatActionPayload;
}
```

### 戴森云建设与恒星测光

本地工程世代接受 `build_dyson_batch`，使用建设分配权限；`plan` 保存本批次的用料、轨道、分布与散热参数。可选的 `replace_index` 引用自己的已投产批次，改建完工时结束旧批次。服务端保留历史投产、退役时刻，按通常的工程队列、库存、供给与幂等规则结算。

`observe_star` 以 `station`、`target`、`band`、`interval_years`、`count` 安排测光；`stop_photometry` 向执行站发送停止指令。采样间隔最短一个模拟小时。`first_sample_years` 可选，表示测站就绪至首次采样的延迟，省略时等于一个间隔。`band=spectrum` 要求观测 Lv.3；读数中的 `spectrum` 包含两个谱带相对各自连续谱的额外吸收和误差（ppm），连续谱不足时为 null，其他模式和历史读数省略该字段。两项使用观测指向已有的控制权限。投影 `self.dyson` 返回自己的工程记录、供能、可用测站、采样计划、最近 512 份已收读数，以及在线巡天的匿名恒星目录。测站授权截止后，已收报告仍可查阅。每份报告包括三个时间戳、通量和误差，红外数据仅在对应波段成功采样时提供。在线服务在服务器内部将源端年代与观测站坐标换算到同一参考系。[建设和测光规则](../../DESIGN.md#dyson-swarm)

### 3.1 局内 11 项核心控制指令

新世代另受理 `invest_capability {capability, points}`。能力名为 `energy`、`industry`、`information`、`space`、`organization` 或 `survival`，点数须为有限正数。该命令使用建设分配权限，服务端按席位版本、余额及幂等键一次扣账。新席位通过 `self.telemetry.capability_points` 展示六项累计投入。该字段缺失的旧席位继续运行其已有规则。

具备母系设施的席位受理 `start_species_programme {aim, participants, years}`，使用建设分配权限。生活目标为 `independent_living` 或 `sensory_access`，人数和模拟年数均为正整数。在无进行中试点且库存足够时，一次领用 `participants × years / 10` 吨通用构件。`self.telemetry.species_programme` 披露各目标累计服务人年、当前目标、参与人数与剩余模拟秒数。相同命令重试沿用原回执。[生活目标与统计口径](CIVILIZATION-CAPABILITIES.md#species-self-development)

采用人类拟合曲线的世代另返回 `self.telemetry.point_production`。其中 `reference_per_year` 单位为点／模拟年，`local`、`stability`、`fluctuation` 分别为本地产出、稳定性和带种子波动的无量纲倍率。四项相乘得到当前 `v_e_rate_per_sim_yr`。历史余额和累计产出分别读取 `evo_points_avail`、`evo_points_earned_total`。

新建世代的 `self.telemetry.progression_model` 为 `local_engineering_v1`，工程目录包括五类设备和世界扩建。具有 `self.telemetry.home_facilities` 的世代另提供 `power_plant` 和 `workshop`。投影报告各类设施投产的扩建次数、已安装构件吨数、当前供能和加工能力相对摇篮的倍率，以及本地劳动力系数。旧快照在读取时结清已有产出，取消已废弃的工程，并按剩余计划恢复队列和游标。

能源站和工坊入队命令及托管步骤接受 `unit_mass_t`，取有限正数，省略时按 20 吨扩建。目录报价采用这一默认规模。每个设施托管步骤安排一次扩建，以吨数指定工程规模。同一计划可按顺序建造多座不同规模的设施。设施在建投影的 `target_level` 表示本次完工后的累计建造次数。未开放设施的世代拒绝设施命令。撤单仍按维度与队列位置定位。

投影中有 `home_facilities.island_power` 的世代可按同一方式建设独立能源站。设施的 `last_commissioned_sim_s` 是该类最近一次实际投产时刻。`home_grid.independent_capacity` 表示独立能源站的持续供能倍率，`main_grid_online` 表示主供能系统是否运行，`repair_remaining_sim_s` 是按当前维修能力估算的剩余模拟秒数。抢修完成后记录 `last_restored_sim_s`。

有 `home_facilities.energy_storage` 的世代可建设储能站，吨数及托管规则与能源站相同。`home_grid.storage` 中的 `stored_power_years` 和 `capacity_power_years` 以摇篮基准功率年为单位。`net_charge_power` 以摇篮基准功率为单位，正数表示存入，负数表示释放。生产可用供给读取 `home_facilities.power_capacity`，已计入储能流量并扣除温控实际消耗。`set_storage_charge {fraction}` 使用建设分配权限，接受 0 到 1 的有限比例，保存后读取 `charge_fraction`。历史世代无储能字段，对该命令返回 `409 STORAGE_UNAVAILABLE`。

有 `home_facilities.extractor` 的世代可按吨扩建采集站。`self.network.home_freight.stock` 是可用构件吨数，`packing_rate` 是扣除施工占用后的备货能力上限。`home_freight.feedstock` 另报告原料库存 `stock_t`、仓容 `capacity_t`、实际开采和构件入库速度 `mining_t_per_year`、`components_t_per_year`。客户端通过 `set_extraction_power {fraction}` 调配物资产线能源，范围 0 至 1，使用建设分配权限。读取 `extraction_power_fraction` 可确认已生效的开采份额。缺少原料字段的旧世代继续按原产线备货，调配命令返回 `409 EXTRACTION_UNAVAILABLE`。

有 `home_grid.spares` 的世代支持 `transfer_repair_parts {tonnes}`，使用建设分配权限。吨数取有限非零数，可含小数。正数从 `self.network.home_freight.stock` 拨给抢修，优先抵扣尚待翻修的吨数，再存入维修储备。负数将未使用的储备退回通用仓库。超出来源库存返回 `409 INSUFFICIENT_REPAIR_TRANSFER_STOCK`。相同幂等键重试只执行一次。`reserved_t` 是当前维修储备，`rebuild_remaining_t` 是尚待翻修的吨数，`required_per_impact_t` 是一次撞击的备件需求。缺少该投影的历史世代沿用原工时，调拨返回 `409 REPAIR_STORES_UNAVAILABLE`。

有 `self.telemetry.construction_supply` 的世代可发送 `set_construction_supply {power, industry}`，两项各取 0 至 1，使用建设分配权限。投影同时披露调配比例、两项实际满足率和施工速度。若已开工，`active_construction.progress` 是实际完成比例；暂停或完工时间超出模拟时钟范围时，`rem_sim_s` 和 `rem_real_s` 均为 null。未开工且缺供给的队首可显示 `waiting_supply`。

同一投影的 `construction_estimates` 按类别列出下一项可安排的工程。`material_cost_t` 和 `material_shortage_t` 表示一次领料吨数和当前库存缺口；采用这套规则的世代 `point_cost` 为零。旧世代省略材料字段，沿用 `point_cost`。`nominal_sim_s` 和 `working_sim_s` 分别表示额定用时与净施工用时。备料、排队及等待前置的时间另计。队首等待材料时报告 `waiting_materials` 和随库存更新的 `material_shortage_t`。开工时从 `self.network.home_freight.stock` 扣除本次用料。

| 指令名 | 参数载荷 | 权威仲裁规则与约束 |
| --- | --- | --- |
| `dispatch_expedition` | `{target_node_id: string, drive_mode?: "standard_010c", payload_t?: number}` | 成长模式在第二个世界与存续 Lv.1 就绪后开放远征。采用枢纽库存的世代可指定正数吨建站物资，省略则自动装载。旧世代按已确认同步枢纽库存核算；有 `station_access` 的新世代对远端枢纽另校验仍在有效期内（出发指令抵达前未过期）的 `dispatch.remaining_t` 授权余额。航速为 $0.10c$，远端派遣命令与回执按 $1.00c$ 传播。固定 M1 回放沿用原指令。[航线、库存与风险](CIVILIZATION-CAPABILITIES.md#远征距离风险) |
| `propose_joint_project` | `{facility, priority, term_years, sites:[{node_id, target_t}]}` | 工程席位选择至少两个不同的远端已确认或自治站。设施为 `workshop` 或 `power_plant`，优先级为 1 至 5（5 最高），期限为自提交起的正数模拟年，各站目标为正数吨。项目授权限用于本次建设，重复发送原指令返回同一回执。 |
| `request_station_access` | `{node_id: string, dispatch_t: number, share_survey: boolean, share_observations?: boolean, term_years: number}` | 仅对含 `self.network.station_access` 的新世代开放，使用 `CONTROL_SPHERE_STEALTH` 权限。目标须为非摇篮的 `confirmed` 或 `detached_autonomous` 节点，且无在途协作请求。请求按 $1.00c$ 抵达当地后按实有库存封顶批复调拨吨数并计有效期 `term_years`，回信按 $1.00c$ 返回后解锁当地调查分析、有效期内观测样本共享或远端发船额度。 |
| `set_node_coordination` | `{node_id: string, mode: "detach_outer_node" \| "sync"}` | 控制已入网远端节点的协同状态：`detach_outer_node` 可由玩家或 L1 规则（`sdi >= 80`）触发，将外围恒星节点挂起为断联自治待机（**保留物理实体与本地产线不作物理抹除**，退出 `active_sync_span_ly` 与多星加成以迅速压低集中与延迟摩擦）；`"sync"` 对完好待机节点重新发起 $1.00c$ 并网请求，须待对方确认回执按光速抵达指挥核后才恢复多星同步计数（彻底舍弃节点须显式提交 `abandon_node` 指令）。 |
| `abandon_node` | `{node_id: string}` | 显式自愿弃守一个非摇篮的己方节点：当地基地按物理规律拆解为废墟，节点转 `seceded`/废墟态并退出 $N_{\text{stars,confirmed}}$ 与全部加成；与 `detach_outer_node`（临时断联自治、保留实体）严格区分。须指挥端已确认该节点且非锚定摇篮；弃守指令本身按 $1.00c$ 抵达该节点后才当地生效。M1 子集暂不受理（返回明确拒绝）。 |
| `orient_telescope` | `{theta_deg: number, phi_deg: number, omega_deg2: number}` | 校验视场与观测等级允许范围；改指向或收窄视场按 GDD §7.2 重置驻留积分；观测 Lv.4 转向 $>15^\circ$ 结算 **45 real s**（`0.75 sim yr`）焦点轨重构延迟。 |
| `allocate_evolution_point` | `{dimension, queue_op?: "enqueue" \| "remove_at", queue_index?: number, unit_mass_t?: number}` | 向单施工位、五项 FIFO 队列提交或撤下工程。队首在前置、当地供给和开工资源齐备时自动开始。新世代领用母系材料，仓库与派舰共用。旧世代按该工程原定点数费用扣账。队列接受重复命令时沿用原回执。[费用和工期](CIVILIZATION-CAPABILITIES.md#3-能力怎样通过工程互相影响) |
| `configure_allocation_plan` | `{enabled: boolean, template_id?: string, items: Array<{dimension, target_level?, unit_mass_t?, min_k?}>}` | 按顺序保存最多 20 步建设计划。设备和世界可设目标级数，设施可指定本次扩建吨数，各步均可设 `min_k`。服务端按游标将下一步排入同一施工队列。暂停可撤下待工步骤，已领料工程继续施工。 |
| `set_stealth_mode` | `{mode: "none" \| "emcon" \| "hemisphere" \| "heat_sink" \| "vent_sink" \| "blackbody_mimic", axis_vec3?}` | 切换隐匿或热沉：以基准功率定容 $Q_{\max}=180\times 0.994\,P_{\text{anchor}}$（恒定功率下满蓄 `180 sim yr`，`vent_sink` $5.0\times$ 稳态净排空精确耗时 `44.73 sim yr`，功率变化按热量积分结算）；**满蓄后若仍未手动或经 L1 哨兵（`heat_sink_pct >= 98 -> vent_sink`）切换至 `vent_sink` 排热，不衰减的绝热过载应力 `E_heat_overload` 按 `+1.5 百分点/sim yr` 持续累加直至触发过载自毁（切入 `vent_sink` 后随排空比例线性清零）**；`blackbody_mimic` 校验处于单星紧凑尘埃包层尺度（`cradle_span_ly <= 0.05 ly` 且无活跃跨星同步）并禁止广播与远征扩张；**`heat_sink` 与 `blackbody_mimic` 仅屏蔽或伪装 EM 通道，无法遮蔽自身反应堆 $\nu$ 本底与高能级四极 GW 波壳**。 |
| `emit_directed_ray` | `{ray_type, local_dir_vec3: [x,y,z], options?: {decoy_radius?: number, target_node_id?: string, message?: string}}` | `ray_type` 取 `ping`、`laser`、`decoy_probe`、`kinetic_pulse`、`rkv`、`berserker`、`dyson_beam` 或 `induce_grb`。指向打击须引用已获得三维星历定位（含视差／回波／星表匹配或 `N_stars,confirmed >= 3` 非共线 `gw_triangulation` 锁定）的 `target_node_id` 并计入定位误差 $(\boldsymbol\sigma_x,\boldsymbol\sigma_v)$；`dyson_beam` 按光束发散与受照注量结算毁伤；`induce_grb` 额外校验 `progenitor_unstable == true`。 |
| `deflect_b1` | `{event_id: string}` | 偏转已预警且未结算的 B1 事件，须已完成观测 Lv.1 与打击 Lv.1，不占用常规打击冷却；可由玩家手动提交或由 L1 哨兵规则（`b1_warning -> deflect_b1`）在撞击前确定性触发（未配置规则且未手动执行则按 GDD §6.2 撞击毁灭律结算）。 |
| `migrate_seed` | `{destination_node_id: string}` | 校验存续 Lv.4、冷却与合法 `navigation_node_id`；剥离或挂起外围非锚定协同节点、将指挥核收敛为单星火种后按 $0.25c$ 航行，起步与入轨各 `10 sim yr`（`10 real min`）带 $4.0\times$ 尾焰（原址既往波壳继续以 $1.00c$ 外扩至消散）。 |
| `configure_sentinel_reflex` | `{slot?: 1 \| 2 \| 3, condition?: ReflexCondition, action?: ReflexAction, trigger_mode?: "offline_only" \| "always_armed"}` | 每文明最多 **3 个确定性哨兵槽位**，支持切换触发模式（默认 `"offline_only"` 离线宽限期后接管，可选 `"always_armed"` 在线同时值守）；仅允许白名单遥测／已抵达告警条件（`b1_warning`、`heat_sink_pct >= 98`、`sdi >= 80`、`boundary_contact` 等）与 `deflect_b1`、`set_stealth_mode("vent_sink")`、`set_node_coordination(..., "detach_outer_node")`、火种迁徙动作；拒绝任意脚本。 |

### 3.2 文明灭亡后的停摆与重开

新建成长世代通过 `self.telemetry.species` 公布物种标识、原生介质、起源恒星系、栖息地与适温读数（K）、个体代谢功率（W）和平均世代时长（模拟年）。`self.network.nodes[].founding_species_id` 随已确认的建站记录披露；毁损后仍可查其来源。缺少物种档案的历史记录省略这两个字段。每个新席位世代对应一个物种，政治分裂沿用原席位和世代，单个政体的终结记为内部事件。全物种终局条件见 [GDD §8.3](../../DESIGN.md#systems-and-constitution)，跨站工坊与能源站共用一份计划，执行投影见 `self.network.joint_projects`。

- 全服长期运行（不强制删档），取消全服公投、`sector_pact`、`monument_ascension` 及任何“主动封碑飞升”指令，不再设 `cast_governance_ballot`。
- 摇篮受损且有已授权的完好备用节点时，按 [GDD §3.2](../../DESIGN.md#space-and-geometry) 移交指挥。只有玩家自身操作导致本代文明灭亡时，席位才停止接受该代操控指令，并给出含死因、灭绝时刻及符合条件的死后回响的 `extinction.report`。离线时长、文明年龄和单独的随机灾害均不能触发本代终局。
- 玩家选择重生时保留 `seat_id`、递增 `civ_gen`，在同一银河当前时刻随机分配未占用的恒星作为新摇篮。其他席位、物理遗迹与在途波前继续演进。当前实现已支持世代归档和重开；灭亡的操作因果校验与共享星图选址仍待接入。[GDD §8.3](../../DESIGN.md#systems-and-constitution)

---

## 4. L1 离线确定性护航与 M4+ 外部 Agent 扩展边界

本架构将“当前移除大模型与 MCP 运维负担”与“未来零破坏接入智能体生态”通过 `ActorPrincipal` 清晰解耦：

```ts
export type ActorKind =
  | "human"          // Google OIDC 登录的真人玩家（全权局内控制与重开）
  | "l1_reflex"      // 服务端确定性 L1 自动机（M1–M4 启用：3 槽位白名单）
  | "internal_ai"    // 服务端生态 AI 席位（M3–M4 启用：填补空席与新手期生态）
  | "external_agent"; // [M4+ 预留] 外部 AI / MCP / SDK 副官（M1–M4 运行时默认关闭）

export type CapabilityScope =
  | "READ_SEAT_VIEW"         // 只读订阅本席位 5 类同口径视图
  | "CONTROL_SPHERE_STEALTH" // 定向远征、节点协/断联、隐匿、观测与 B1 偏转（v0.16「控制半径」遗留枚举名，仅保持线兼容，语义已按 v0.17 离散星网理解）
  | "CONFIGURE_REFLEX"       // 调整 3 个 L1 白名单槽位
  | "ALLOW_AGENT_TECH_ALLOC" // [高危显式授权] 分配非线性演化点
  | "ALLOW_AGENT_STRIKE";    // [高危显式授权] 发射定向波前或打击

export interface ActorPrincipal {
  kind: ActorKind;
  subject_id: string;        // Google sub / service worker id / agent delegation id
  granted_scopes: CapabilityScope[]; // human 具备全部局内控制能力
}
```

### 扩展演进约束（M1–M4 -> M4+）
1. **M1–M4 现阶段实现**：网关仅签发 `"human"`、`"l1_reflex"` 与 `"internal_ai"` 凭据，凡 `kind === "external_agent"` 的建连或指令均在网关鉴权层返回 `501 AGENT_EXTENSION_DISABLED`（可配置开关，不触及 `sim-core` 仿真内核）。
2. **L1 确定性哨兵护航（零 LLM 零外部进程）**：依据 `sentinel.reflex_rules.trigger_mode` 运行：
   - `"offline_only"`（默认）：当真人玩家离线、切换应用或网络中断超过宽限期 `grace_period_real_s` 后进入 `armed_now = true`；
   - `"always_armed"`：在线观星与离线期间全时处于 `armed_now = true` 自动值守。
   在 `armed_now == true` 期间，扇区计算节点在服务端本地直接根据已抵达当地的波前告警与 `self.telemetry` 评估最多 3 条 `sentinel.reflex_rules` 白名单规则，生成 `principal.kind = "l1_reflex"` 的标准 `SeatCommandEnvelope` 进入同一裁定入口。**重连与既有告警衔接**：规则冷却 `cooldown_rem_real_s` 在线与离线连续计时、不在重连时清零；进入设防态时若存在尚未结算且未过期的 `b1_warning` 或持续越线状态（如 `heat_sink_pct >= 98`、`sdi_total >= 80`），按 `event_id` 去重/冷却门控立即补发一次并保持状态延续；玩家重连上线时，既已发出或完成的哨兵指令不回滚、不重复触发。
3. **M4+ 平滑开放**：未来重开外部 Agent 副官时，仅需在边界新增 `agent-gateway`（例如 REST / Streamable HTTP / MCP Adapter），负责 OAuth 委托校验、读取 `SeatViewProjection` 并投递携带 `principal.kind = "external_agent"` 与受限 `granted_scopes` 的 `SeatCommandEnvelope`，**无需改动空间分片内核、物理仲裁状态机或任何前端视图口径**。
