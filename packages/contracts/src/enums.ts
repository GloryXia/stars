import { z } from 'zod';

const rev = z.number().int().min(0).max(2_147_483_646);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const bilingual = (max: number) => z.object({ 'zh-CN': shortText(max), en: shortText(max) }).strict();
const codeSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const groupIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const enumEntrySchema = z.object({
  code: codeSchema,
  label: bilingual(120),
  description: bilingual(600),
  enabled: z.boolean(),
  sort_order: z.number().int().min(0).max(9_999),
  system: z.boolean().default(false),
  i18n_key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).optional(),
  badge_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  tags: z.array(shortText(32)).max(12).default([]),
  meta: z.record(z.union([z.string().max(120), z.number().finite(), z.boolean()])).optional(),
}).strict();
export type EnumEntry = z.infer<typeof enumEntrySchema>;

export const enumGroupSchema = z.object({
  id: groupIdSchema,
  label: bilingual(120),
  description: bilingual(400),
  extensible: z.boolean().default(false),
  items: z.array(enumEntrySchema).min(1).max(128),
}).strict().superRefine((group, ctx) => {
  const seen = new Set<string>();
  group.items.forEach((item, index) => {
    if (seen.has(item.code)) {
      ctx.addIssue({ code: 'custom', path: ['items', index, 'code'], message: `枚举标识重复: ${item.code}` });
    }
    seen.add(item.code);
  });
});
export type EnumGroup = z.infer<typeof enumGroupSchema>;

type BuiltinEntrySeed = {
  code: string;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
  i18n_key?: string;
  badge_color?: string;
  tags?: string[];
  meta?: Record<string, string | number | boolean>;
};

function makeGroup(
  id: string,
  zh: string,
  en: string,
  descZh: string,
  descEn: string,
  extensible: boolean,
  seeds: readonly BuiltinEntrySeed[],
): EnumGroup {
  return {
    id,
    label: { 'zh-CN': zh, en },
    description: { 'zh-CN': descZh, en: descEn },
    extensible,
    items: seeds.map((s, idx) => ({
      code: s.code,
      label: { 'zh-CN': s.zh, en: s.en },
      description: { 'zh-CN': s.descZh, en: s.descEn },
      enabled: true,
      sort_order: (idx + 1) * 10,
      system: true,
      ...(s.i18n_key ? { i18n_key: s.i18n_key } : {}),
      ...(s.badge_color ? { badge_color: s.badge_color } : {}),
      tags: s.tags ?? [],
      ...(s.meta ? { meta: s.meta } : {}),
    })),
  };
}

const rawDefaultGroups: EnumGroup[] = [
  makeGroup(
    'civilization_capabilities',
    '文明六项能力',
    'Civilization Capabilities',
    '玩家用演化点持续投入的六项基础能力维度，乘数按 1 + 点数/10 作用到各自子系统。',
    'Six foundational capability investments scaled by 1 + points/10 across subsystems.',
    false,
    [
      { code: 'energy', zh: '能源', en: 'Energy', descZh: '提高母系能源站与独立能源站的额定能源产出。', descEn: 'Boosts rated output of home main and independent energy stations.', i18n_key: 'cap_energy', badge_color: '#e5b869', tags: ['growth', 'power'] },
      { code: 'industry', zh: '工业', en: 'Industry', descZh: '提高母系工坊加工能力与远征工程后勤支援系数。', descEn: 'Boosts home workshop throughput and expedition engineering support.', i18n_key: 'cap_industry', badge_color: '#d98c5f', tags: ['growth', 'logistics'] },
      { code: 'information', zh: '信息', en: 'Information', descZh: '延长撞击预警窗口、提高望远镜驻留与深空普查效率。', descEn: 'Extends impact warning lead times and deepens sky survey screening.', i18n_key: 'cap_information', badge_color: '#6ec4d8', tags: ['observatory', 'warning'] },
      { code: 'space', zh: '空间', en: 'Space', descZh: '支撑空间基础设施、深空航行与多星域拓展能力。', descEn: 'Supports orbital operations, interstellar transit, and expansion.', i18n_key: 'cap_space', badge_color: '#7da2f0', tags: ['expedition', 'orbital'] },
      { code: 'organization', zh: '组织', en: 'Organization', descZh: '扩大文明同步协调半径 r_sync，缓解跨星光速延迟压力。', descEn: 'Expands synchronized coordination radius r_sync and mitigates lag strain.', i18n_key: 'cap_organization', badge_color: '#b08cf2', tags: ['sdi', 'governance'] },
      { code: 'survival', zh: '存续', en: 'Survival', descZh: '增强灾难减损保护与主网受损后的应急抢修效率。', descEn: 'Strengthens cataclysm damage protection and emergency grid repair.', i18n_key: 'cap_survival', badge_color: '#6bd19c', tags: ['defense', 'resilience'] },
    ],
  ),
  makeGroup(
    'evolution_dimensions',
    '演化与工程建设维度',
    'Evolution & Construction Dimensions',
    '建造队列与托管计划可安排的科技等级、世界扩建与母系设施类别。',
    'Technology tracks, world expansion, and facility types queued in local engineering.',
    false,
    [
      { code: 'obs', zh: '观测', en: 'Observation', descZh: '解锁深空多信使巡天、测光、透射光谱与 B1 预警。', descEn: 'Unlocks deep-sky surveys, photometry, spectroscopy, and B1 warning.', i18n_key: 'obs', badge_color: '#6ec4d8', tags: ['tech'] },
      { code: 'beacon', zh: '信标', en: 'Beacon', descZh: '解锁射电 PING、激光、诱饵与 Lv.4 引力波星碑。', descEn: 'Unlocks radio PING, NIR laser, decoy probes, and Lv.4 GW monument.', i18n_key: 'beacon', badge_color: '#7cc7f0', tags: ['tech'] },
      { code: 'stealth', zh: '隐匿', en: 'Stealth', descZh: '解锁电磁管制、半球遮光、绝热热沉与冷尘黑体拟态。', descEn: 'Unlocks EMCON, hemisphere shade, heat sink, and cold dust mimicry.', i18n_key: 'stealth', badge_color: '#8f9fb3', tags: ['tech'] },
      { code: 'strike', zh: '打击', en: 'Strike', descZh: '解锁天体偏转、动能脉冲、RKV、狂战与尼科尔–戴森光束。', descEn: 'Unlocks impact deflection, kinetic pulse, RKV, berserker, and ND beam.', i18n_key: 'strike', badge_color: '#e07a7a', tags: ['tech'] },
      { code: 'persist', zh: '存续科技', en: 'Persistence', descZh: '提升文明冗余与护盾，Lv.1 准入首次远征，Lv.4 解锁火种迁徙。', descEn: 'Raises redundancy and shield; Lv.1 gates first expedition, Lv.4 unlocks ark.', i18n_key: 'persistTech', badge_color: '#6bd19c', tags: ['tech'] },
      { code: 'world_up', zh: '扩建世界', en: 'Expand World', descZh: '在母星系拓展至多 4 个定居世界，降低内卷并解锁轨道工业。', descEn: 'Expands up to 4 cradle worlds, reducing involution and unlocking orbital industry.', i18n_key: 'world_up', badge_color: '#81c7ca', tags: ['cradle'] },
      { code: 'power_plant', zh: '能源站', en: 'Energy Station', descZh: '按吨扩建母系能源生产设施。', descEn: 'Expands energy generation capacity by installed tonnage.', i18n_key: 'power_plant', badge_color: '#e5b869', tags: ['facility'] },
      { code: 'workshop', zh: '工坊', en: 'Workshop', descZh: '按吨扩建母系加工制造设施。', descEn: 'Expands manufacturing and engineering processing capacity.', i18n_key: 'workshop', badge_color: '#d98c5f', tags: ['facility'] },
      { code: 'island_power', zh: '独立能源站', en: 'Independent Energy Station', descZh: '主供能设施受损时仍能独立供应能源。', descEn: 'Supplies energy independently when the main system is offline.', i18n_key: 'island_power', badge_color: '#a8cf7a', tags: ['facility', 'defense'] },
      { code: 'energy_storage', zh: '储能站', en: 'Energy Storage', descZh: '储存富余能源，供应中断时释放储备。', descEn: 'Charges in normal operation and discharges automatically during blackouts.', badge_color: '#65b8c9', tags: ['facility', 'defense'] },
      { code: 'extractor', zh: '采集站', en: 'Extractor', descZh: '按吨扩建原料采集能力，为构件加工提供上游供给。', descEn: 'Expands raw feedstock mining throughput for component fabrication.', badge_color: '#b89a7a', tags: ['facility', 'logistics'] },
      { code: 'dyson_array', zh: '戴森云批次', en: 'Dyson Array Batch', descZh: '轨道采光与定向散热阵列，投产后向母系供应能源。', descEn: 'Orbital collector and radiator batch supplying energy to the host system.', i18n_key: 'dyson_array', badge_color: '#f2c96b', tags: ['facility', 'dyson'] },
    ],
  ),
  makeGroup(
    'stealth_modes',
    '隐匿姿态',
    'Stealth Postures',
    '文明电磁与红外辐射管制模式，影响被远方探测的倍率与热沉负荷。',
    'Electromagnetic and IR emission postures governing detectability and thermal load.',
    false,
    [
      { code: 'none', zh: '常规辐射', en: 'Standard Emission', descZh: '不做额外电磁或热辐射压制（1.00× EM）。', descEn: 'Unrestricted standard emission profile (1.00× EM).', i18n_key: 'stealth_none', badge_color: '#8aa0b0', tags: ['lv0'] },
      { code: 'emcon', zh: '球面电磁管制', en: 'Spherical EMCON', descZh: '隐匿 Lv.1：降低全向电磁泄漏至 0.50×。', descEn: 'Stealth Lv.1: reduces isotropic EM visibility to 0.50×.', i18n_key: 'stealth_emcon', badge_color: '#6ec4d8', tags: ['lv1'] },
      { code: 'hemisphere', zh: '半球遮光', en: 'Hemisphere Shade', descZh: '隐匿 Lv.2：定向遮蔽前向半球至 0.04×，背向废热升至 2.25×。', descEn: 'Stealth Lv.2: shades forward hemisphere to 0.04×, back-hemisphere rises to 2.25×.', i18n_key: 'stealth_hemisphere', badge_color: '#7da2f0', tags: ['lv2', 'directional'] },
      { code: 'heat_sink', zh: '绝热热沉', en: 'Adiabatic Heat Sink', descZh: '隐匿 Lv.3：将废热暂存 180 模拟年（0.006× EM），满容后累积过载。', descEn: 'Stealth Lv.3: buffers waste heat for 180 sim yr (0.006× EM); overloads if unvented.', i18n_key: 'stealth_heat_sink', badge_color: '#9c84e8', tags: ['lv3', 'thermal'] },
      { code: 'vent_sink', zh: '主动排热', en: 'Active Heat Vent', descZh: '隐匿 Lv.3：高亮度快速排空热沉（5.0× EM，约 44.73 年净排）。', descEn: 'Stealth Lv.3: rapidly drains heat sink (5.0× EM, ~44.73 yr full drain).', i18n_key: 'stealth_vent_sink', badge_color: '#e69b5c', tags: ['lv3', 'thermal'] },
      { code: 'blackbody_mimic', zh: '冷尘黑体拟态', en: 'Cold Dust Mimic', descZh: '隐匿 Lv.4：单星紧凑文明可将中红外辐射伪装至 10⁻⁴×。', descEn: 'Stealth Lv.4: compact single-star civilization masks mid-IR down to 10⁻⁴×.', i18n_key: 'stealth_blackbody_mimic', badge_color: '#5ec9a8', tags: ['lv4'] },
    ],
  ),
  makeGroup(
    'ray_types',
    '定向信标与打击类型',
    'Directed Beacons & Strikes',
    '文明可向指定方位或目标发射的通信信标、诱饵与相对论打击载荷。',
    'Directed signaling payloads, decoys, and relativistic strike classes.',
    false,
    [
      { code: 'ping', zh: '射电 PING', en: 'Radio PING', descZh: '信标 Lv.1 · 1.00c 主动射电脉冲，可触发往返回波测距与共鸣成就。', descEn: 'Beacon Lv.1 · 1.00c radio pulse enabling two-way echo ranging.', i18n_key: 'ray_ping', badge_color: '#6ec4d8', tags: ['beacon', 'lv1'] },
      { code: 'laser', zh: '近红外激光', en: 'NIR Laser Pulse', descZh: '信标 Lv.2 · 1.00c 定向窄束近红外通信脉冲。', descEn: 'Beacon Lv.2 · 1.00c narrow-beam near-infrared laser pulse.', i18n_key: 'ray_laser', badge_color: '#7da2f0', tags: ['beacon', 'lv2'] },
      { code: 'decoy_probe', zh: '亚光速诱饵', en: 'Sub-light Decoy Probe', descZh: '信标 Lv.3 · 0.25c 诱饵信标，用于伪装坐标与反侦察博弈。', descEn: 'Beacon Lv.3 · 0.25c decoy probe for deception and counter-reconnaissance.', i18n_key: 'ray_decoy_probe', badge_color: '#9c84e8', tags: ['beacon', 'lv3'] },
      { code: 'kinetic_pulse', zh: '动能脉冲', en: 'Kinetic Pulse', descZh: '打击 Lv.1 · 0.50c 基础星际动能打击。', descEn: 'Strike Lv.1 · 0.50c baseline kinetic interstellar strike.', i18n_key: 'ray_kinetic_pulse', badge_color: '#e5a45c', tags: ['strike', 'lv1'] },
      { code: 'rkv', zh: '制导 RKV', en: 'Guided RKV', descZh: '打击 Lv.2 · 0.85c 相对论动能杀伤载具。', descEn: 'Strike Lv.2 · 0.85c relativistic kinetic kill vehicle.', i18n_key: 'ray_rkv', badge_color: '#e07a7a', tags: ['strike', 'lv2'] },
      { code: 'berserker', zh: '狂战机群', en: 'Berserker Swarm', descZh: '打击 Lv.3 · 0.25c 自复制感染打击，可通过外围割席遏制。', descEn: 'Strike Lv.3 · 0.25c self-replicating threat containable via severance.', i18n_key: 'ray_berserker', badge_color: '#d95b7a', tags: ['strike', 'lv3'] },
      { code: 'dyson_beam', zh: '尼科尔–戴森光束', en: 'Nicoll–Dyson Beam', descZh: '打击 Lv.4A · 1.00c 依托母星戴森云供能的高能相干光束。', descEn: 'Strike Lv.4A · 1.00c coherent high-energy beam powered by core Dyson swarm.', i18n_key: 'ray_dyson_beam', badge_color: '#f2c96b', tags: ['strike', 'lv4', 'dyson'] },
      { code: 'induce_grb', zh: '诱导超新星', en: 'Induced Supernova', descZh: '打击 Lv.4B · 1.00c 引爆不稳定前身星的灾难级定向打击。', descEn: 'Strike Lv.4B · 1.00c destabilization strike against unstable progenitors.', i18n_key: 'ray_induce_grb', badge_color: '#ff6464', tags: ['strike', 'lv4'] },
    ],
  ),
  makeGroup(
    'achievements',
    '五大平行成就',
    'Parallel Cosmic Achievements',
    '跨越不同玩法路线与世代的五个平行里程碑成就。',
    'Five non-exclusive milestone achievements spanning peaceful, stealth, and survival paths.',
    false,
    [
      { code: 'simultaneous_gaze', zh: '同时凝望', en: 'Simultaneous Gaze', descZh: '通过射电 PING 与邻域文明达成和平往返回波共鸣。', descEn: 'Achieve peaceful two-way echo resonance with a neighboring civilization.', i18n_key: 'ach_simultaneous_gaze', badge_color: '#6ec4d8', tags: ['diplomacy'] },
      { code: 'cross_generation_echo', zh: '跨代回响', en: 'Cross-Generation Echo', descZh: '发现远古遗迹或锁定前代文明留下的引力波星碑。', descEn: 'Uncover an ancient ruin or lock a predecessor GW Star Monument.', i18n_key: 'ach_cross_generation_echo', badge_color: '#b08cf2', tags: ['legacy'] },
      { code: 'shell_lurker', zh: '波壳潜伏者', en: 'Shell Lurker', descZh: '在局部电磁杂波掩护下持续保持隐匿满 20 模拟年。', descEn: 'Remain cloaked under local EM clutter cover for 20 simulated years.', i18n_key: 'ach_shell_lurker', badge_color: '#7da2f0', tags: ['stealth'] },
      { code: 'fog_seeker', zh: '迷雾寻踪者', en: 'Fog Seeker', descZh: '部署亚光速诱饵或成功识破远方信号的诱饵特征。', descEn: 'Deploy a decoy probe or unmask an incoming decoy signature.', i18n_key: 'ach_fog_seeker', badge_color: '#e5b869', tags: ['recon'] },
      { code: 'steady_survivor', zh: '稳态幸存者', en: 'Steady Survivor', descZh: '在重度危机中通过割席、核心移交或火种方舟延续文明。', descEn: 'Survive severe crisis via severance, core handover, or seed ark migration.', i18n_key: 'ach_steady_survivor', badge_color: '#6bd19c', tags: ['survival'] },
    ],
  ),
  makeGroup(
    'extinction_causes',
    '文明灭绝原因',
    'Extinction Causes',
    '决定一代文明落幕并记入世代归档的终局原因代码。',
    'Terminal cause codes archived in generation extinction reports.',
    false,
    [
      { code: 'ColdWar_SelfDestruct', zh: '冷战式自毁', en: 'Cold-War Self-Destruct', descZh: '在较低稳定度或危机升级下触发的文明级自我毁灭。', descEn: 'Civilization-scale self-destruction under escalating internal tension.', badge_color: '#e07a7a', tags: ['internal'] },
      { code: 'SDI_System_Collapse', zh: 'SDI 系统崩解', en: 'SDI System Collapse', descZh: '自毁指数达到 100% 导致社会与工程系统全面崩溃。', descEn: 'Total systemic collapse triggered when SDI reaches 100%.', badge_color: '#d95b7a', tags: ['internal', 'sdi'] },
      { code: 'B1a_AsteroidSwarm', zh: 'B1a 区域撞击级联', en: 'B1a Regional Swarm Cascade', descZh: '高密度碎片带的区域小天体撞击引发不可逆崩溃。', descEn: 'Irreversible cascade triggered by regional asteroid impacts.', i18n_key: 'extinctionB1a', badge_color: '#e5a45c', tags: ['cataclysm'] },
      { code: 'B1b_Extinction_Impact', zh: 'B1b 灭绝级撞击', en: 'B1b Extinction Impact', descZh: '未能偏转的行星级灭绝小天体撞击摧毁母星。', descEn: 'Undeflected planet-killer impact destroying the cradle world.', i18n_key: 'extinctionB1b', badge_color: '#e07a7a', tags: ['cataclysm'] },
      { code: 'B2_CoreUpheaval', zh: 'B2 恒星核心剧变', en: 'B2 Stellar Core Upheaval', descZh: '极端超耀斑或恒星剧变剥离母星生态与基础设施。', descEn: 'Catastrophic stellar upheaval stripping planetary biosphere and grid.', i18n_key: 'extinctionB2', badge_color: '#f29f58', tags: ['cataclysm'] },
      { code: 'B4_Supernova', zh: 'B4 近邻超新星 / GRB', en: 'B4 Supernova / GRB Blast', descZh: '邻近不稳定前身星爆发的致死高能辐射波前抵达。', descEn: 'Lethal radiation wavefront from a nearby supernova or GRB.', i18n_key: 'extinctionB4', badge_color: '#ff6464', tags: ['cataclysm'] },
      { code: 'strike', zh: '外部打击 / 狂战清除', en: 'External Strike / Berserker', descZh: '承受来自外部文明的相对论打击或狂战机群清除。', descEn: 'Terminated by hostile relativistic strike or berserker swarm.', i18n_key: 'extinctionStrike', badge_color: '#c94f6d', tags: ['hostile'] },
    ],
  ),
  makeGroup(
    'instability_events',
    '稳定度与星际危机事件',
    'Instability & Crisis Events',
    '记录在文明失稳时间线中的内源危机、外围分裂、护盾抵御与天灾事件。',
    'Timeline event types for internal crises, secessions, shields, and cataclysms.',
    false,
    [
      { code: 'local_crisis', zh: '局部内源危机', en: 'Local Crisis', descZh: '高 SDI 触发的内部社会/技术动荡，造成 K 值回落。', descEn: 'High-SDI internal turmoil causing K-value setback.', badge_color: '#e5a45c', tags: ['sdi'] },
      { code: 'secession', zh: '外围星域脱离', en: 'Outer Secession', descZh: '远端同步节点因光速延迟与高 SDI 宣布脱离。', descEn: 'Remote synchronized node secedes under lag strain and high SDI.', badge_color: '#d98c5f', tags: ['sdi', 'network'] },
      { code: 'shield', zh: '存续护盾生效', en: 'Persistence Shield Triggered', descZh: '存续 Lv.3+ 一次性护盾抵消致命崩溃。', descEn: 'Persist Lv.3+ one-time shield absorbs a fatal collapse.', badge_color: '#6bd19c', tags: ['defense'] },
      { code: 'a1_autonomy', zh: 'A1 外围自治化', en: 'A1 Outer Autonomy', descZh: '内源危机 A1：远端聚落转为自治政体。', descEn: 'Internal crisis A1: remote settlement shifts to autonomous polity.', i18n_key: 'instabilityA1', badge_color: '#e5b869', tags: ['a1'] },
      { code: 'a2_leak', zh: 'A2 信号泄漏', en: 'A2 Signal Leak', descZh: '内源危机 A2：外围动荡导致长达 60 模拟年的电磁泄漏。', descEn: 'Internal crisis A2: unrest causes a 60-year EM signal leak.', i18n_key: 'instabilityA2', badge_color: '#e07a7a', tags: ['a2'] },
      { code: 'a3_lockup', zh: 'A3 工程锁死', en: 'A3 Engineering Lockup', descZh: '内源危机 A3：组织僵化导致母系工程停摆 15 模拟年。', descEn: 'Internal crisis A3: institutional lockup halts works for 15 years.', i18n_key: 'instabilityA3', badge_color: '#d95b7a', tags: ['a3'] },
      { code: 'core_handover', zh: '指挥核移交', en: 'Core Handover', descZh: '母星失守后自动将指挥核重锚至幸存远端据点。', descEn: 'Command core automatically transfers to a surviving remote station.', i18n_key: 'instabilityHandover', badge_color: '#6ec4d8', tags: ['survival'] },
      { code: 'b2_flare', zh: 'B2 恒星耀斑冲击', en: 'B2 Stellar Flare Shock', descZh: '宿主恒星巨型耀斑造成的能级与设施冲击。', descEn: 'Host-star superflare shock impacting infrastructure.', i18n_key: 'instabilityB2', badge_color: '#f29f58', tags: ['b2'] },
      { code: 'b3_storm', zh: 'B3 超级卡灵顿磁暴', en: 'B3 Super-Carrington Storm', descZh: '强磁暴短时破坏电磁隐匿并压低母系产出。', descEn: 'Geomagnetic superstorm disrupting EM stealth and output.', i18n_key: 'instabilityB3', badge_color: '#e5a45c', tags: ['b3'] },
      { code: 'b4_blast', zh: 'B4 超新星辐射波', en: 'B4 Supernova Radiation Wave', descZh: '近邻超新星高能波前掠过据点节点。', descEn: 'Nearby supernova radiation wave sweeping through a node.', i18n_key: 'instabilityB4', badge_color: '#ff6464', tags: ['b4'] },
      { code: 'boundary_contact', zh: '边界设施接触', en: 'Boundary Facility Contact', descZh: '与邻域文明的设施边界发生重叠接触。', descEn: 'Territorial overlap contact with neighboring infrastructure.', i18n_key: 'instabilityOverlap', badge_color: '#b08cf2', tags: ['diplomacy'] },
      { code: 'berserker_contained', zh: '狂战割席遏制', en: 'Berserker Contained', descZh: '通过主动弃守感染外围节点成功阻断狂战扩散。', descEn: 'Berserker spread halted by severing the infected outer node.', i18n_key: 'instabilityBerserker', badge_color: '#6bd19c', tags: ['defense'] },
    ],
  ),
  makeGroup(
    'cataclysm_kinds',
    '天灾与重大冲击记录类型',
    'Cataclysm Record Kinds',
    '防灾面板最近事件流记录的灾害类型代码。',
    'Hazard record classifications shown in recent cataclysm logs.',
    false,
    [
      { code: 'b1b', zh: 'B1b 灭绝级撞击', en: 'B1b Extinction Impact', descZh: '行星级小天体撞击事件。', descEn: 'Planet-scale extinction asteroid impact.', badge_color: '#e07a7a', tags: ['natural'] },
      { code: 'b2', zh: 'B2 恒星剧变', en: 'B2 Stellar Upheaval', descZh: '年轻或活跃恒星引起的巨型耀斑剧变。', descEn: 'Extreme stellar flare upheaval from active host star.', badge_color: '#f29f58', tags: ['natural'] },
      { code: 'b3', zh: 'B3 超级磁暴', en: 'B3 Super-Carrington Storm', descZh: '强空间天气磁暴，压制电磁隐匿。', descEn: 'Severe geomagnetic storm suppressing EM stealth.', badge_color: '#e5b869', tags: ['natural'] },
      { code: 'b4', zh: 'B4 超新星波前', en: 'B4 Supernova Wavefront', descZh: '60 光年内不稳定前身星引爆后的光速辐射波前。', descEn: 'Light-speed radiation front from an unstable progenitor within 60 ly.', badge_color: '#ff6464', tags: ['natural'] },
      { code: 'a1', zh: 'A1 自治裂变', en: 'A1 Autonomy Crisis', descZh: '内源治理危机 A1。', descEn: 'Endogenous governance crisis A1.', badge_color: '#b08cf2', tags: ['endogenous'] },
      { code: 'a2', zh: 'A2 电磁失密', en: 'A2 Signal Leak', descZh: '内源保密失效危机 A2。', descEn: 'Endogenous security leak crisis A2.', badge_color: '#d98c5f', tags: ['endogenous'] },
      { code: 'a3', zh: 'A3 工程停摆', en: 'A3 Engineering Lockup', descZh: '内源工程僵化危机 A3。', descEn: 'Endogenous engineering lockup crisis A3.', badge_color: '#c94f6d', tags: ['endogenous'] },
      { code: 'strike_hit', zh: '外部打击命中', en: 'Hostile Strike Hit', descZh: '相对论打击抵达并命中己方节点。', descEn: 'Relativistic hostile strike impact on a friendly node.', badge_color: '#ff6464', tags: ['hostile'] },
    ],
  ),
  makeGroup(
    'node_statuses',
    '恒星节点状态',
    'Star Node Statuses',
    '星网节点在指挥核视角下的最新已确认归属与运行状态。',
    'Last confirmed governance and operational status of nodes in the seat view.',
    false,
    [
      { code: 'confirmed', zh: '已确认同步', en: 'Confirmed', descZh: '节点处于指挥核同步控制下。', descEn: 'Node is confirmed and actively synchronized with the core.', i18n_key: 'controlled', badge_color: '#6bd19c', tags: ['active'] },
      { code: 'detached_autonomous', zh: '自治 · 未同步', en: 'Detached Autonomous', descZh: '同种聚落保持自治，需通过光速协商申请资源与共享资料。', descEn: 'Autonomous settlement requiring light-speed cooperation requests.', i18n_key: 'detached_autonomous', badge_color: '#6ec4d8', tags: ['autonomous'] },
      { code: 'lost', zh: '失联', en: 'Lost Contact', descZh: '链路中断或超时，不能仅凭失联推断节点损毁。', descEn: 'Link lost without direct confirmation of physical destruction.', i18n_key: 'lost', badge_color: '#e5b869', tags: ['degraded'] },
      { code: 'destroyed', zh: '损毁遗迹', en: 'Destroyed', descZh: '已抵达回执确认该节点已被摧毁或主动弃守拆除。', descEn: 'Confirmed destroyed or dismantled by arrived report.', i18n_key: 'destroyed', badge_color: '#e07a7a', tags: ['terminal'] },
      { code: 'seceded', zh: '已脱离', en: 'Seceded', descZh: '节点因高 SDI 分裂脱离控制。', descEn: 'Node seceded from core governance under severe SDI.', i18n_key: 'seceded', badge_color: '#d98c5f', tags: ['split'] },
    ],
  ),
  makeGroup(
    'expedition_statuses',
    '远征任务状态',
    'Expedition Statuses',
    '星际远征从排程、飞行、等待光速回执到各类结局的完整状态机枚举。',
    'Lifecycle states of interstellar expeditions from scheduling to receipt confirmation.',
    false,
    [
      { code: 'scheduled', zh: '已排程', en: 'Scheduled', descZh: '命令已发出，正在等待当地授权或发船。', descEn: 'Dispatched and waiting for local authorization or launch.', badge_color: '#7da2f0', tags: ['active'] },
      { code: 'in_flight', zh: '航行中', en: 'In Flight', descZh: '远征舰队正以 0.10c 飞往目标恒星。', descEn: 'Fleet is in interstellar transit at 0.10c.', badge_color: '#6ec4d8', tags: ['active'] },
      { code: 'awaiting_receipt', zh: '等待回执', en: 'Awaiting Receipt', descZh: '舰队预计已抵达，正等待光速确认回执返回。', descEn: 'Arrival elapsed; waiting for light-speed receipt.', badge_color: '#e5b869', tags: ['active'] },
      { code: 'confirmed', zh: '已确认建站', en: 'Confirmed', descZh: '收到合法回执，目标星已确认建站。', descEn: 'Station construction confirmed by arrived receipt.', badge_color: '#6bd19c', tags: ['done'] },
      { code: 'timeout', zh: '超时未确认', en: 'Timed Out', descZh: '超过等待窗口尚未收到回执，迟到合法回执仍可受理。', descEn: 'Receipt window exceeded; valid late receipts are still accepted.', badge_color: '#d98c5f', tags: ['uncertain'] },
      { code: 'incomplete', zh: '工程未完工', en: 'Incomplete', descZh: '舰队抵达但载荷不足以一次建成，可后续补运。', descEn: 'Arrived with partial construction progress; open to follow-up freight.', badge_color: '#b08cf2', tags: ['followup'] },
      { code: 'relay_only', zh: '仅建中继站', en: 'Relay Only', descZh: '仅建立基础中继设施，需追加补给完成定居站。', descEn: 'Established relay only; requires additional deliveries.', badge_color: '#81c7ca', tags: ['followup'] },
      { code: 'ship_lost', zh: '舰船损毁', en: 'Ship Lost', descZh: '航程中遭遇深空故障损失舰队。', descEn: 'Expedition vessel lost during interstellar transit.', badge_color: '#e07a7a', tags: ['failure'] },
      { code: 'station_failed', zh: '建站失败', en: 'Station Failed', descZh: '抵达目标星后未能成功部署永久据点。', descEn: 'Deployment failed after arriving at the destination system.', badge_color: '#c94f6d', tags: ['failure'] },
    ],
  ),
  makeGroup(
    'spectral_types',
    '恒星光谱型',
    'Stellar Spectral Types',
    '决定恒星质量、光度、戴森轨道热力学边界与耀斑活动的主序光谱分级。',
    'Main-sequence spectral classes governing mass, luminosity, thermal bounds, and flare risk.',
    false,
    [
      { code: 'O', zh: 'O 型蓝超巨星', en: 'Class O', descZh: '25 M☉ · 80,000 L☉，短命且极易成为超新星前身星。', descEn: '25 M☉ · 80,000 L☉; short-lived supernova progenitor.', badge_color: '#7aa7ff', tags: ['progenitor'], meta: { mass_solar: 25, luminosity_solar: 80000 } },
      { code: 'B', zh: 'B 型蓝白星', en: 'Class B', descZh: '5 M☉ · 600 L☉，高光度年轻恒星。', descEn: '5 M☉ · 600 L☉; luminous young blue-white star.', badge_color: '#9bbcff', tags: ['hot'], meta: { mass_solar: 5, luminosity_solar: 600 } },
      { code: 'A', zh: 'A 型白星', en: 'Class A', descZh: '2 M☉ · 16 L☉，中等高光度主序星。', descEn: '2 M☉ · 16 L☉; luminous white main-sequence star.', badge_color: '#dce8ff', tags: ['warm'], meta: { mass_solar: 2, luminosity_solar: 16 } },
      { code: 'F', zh: 'F 型黄白星', en: 'Class F', descZh: '1.3 M☉ · 3 L☉，较宽宜居带与中等寿命。', descEn: '1.3 M☉ · 3 L☉; yellow-white star with wider habitable zone.', badge_color: '#f2f0cc', tags: ['cradle'], meta: { mass_solar: 1.3, luminosity_solar: 3 } },
      { code: 'G', zh: 'G 型黄矮星', en: 'Class G', descZh: '1.0 M☉ · 1.0 L☉，类太阳基准摇篮恒星。', descEn: '1.0 M☉ · 1.0 L☉; solar-analog reference cradle star.', badge_color: '#f5dc84', tags: ['cradle', 'reference'], meta: { mass_solar: 1, luminosity_solar: 1 } },
      { code: 'K', zh: 'K 型橙矮星', en: 'Class K', descZh: '0.8 M☉ · 0.4 L☉，长寿命稳定主序星。', descEn: '0.8 M☉ · 0.4 L☉; long-lived stable orange dwarf.', badge_color: '#f0b171', tags: ['cradle'], meta: { mass_solar: 0.8, luminosity_solar: 0.4 } },
      { code: 'M', zh: 'M 型红矮星', en: 'Class M', descZh: '0.4 M☉ · 0.04 L☉，寿命极长但年轻期耀斑风险显著更高。', descEn: '0.4 M☉ · 0.04 L☉; ultra-long-lived with elevated young flare risk.', badge_color: '#e57b65', tags: ['cradle', 'flare_prone'], meta: { mass_solar: 0.4, luminosity_solar: 0.04 } },
    ],
  ),
  makeGroup(
    'dyson_layouts',
    '戴森云轨道分布',
    'Dyson Swarm Layouts',
    '决定采光器方位分布与远方测光光变曲线特征的构型枚举。',
    'Azimuthal collector distributions shaping light-curve dip morphology.',
    false,
    [
      { code: 'ring', zh: '均匀环带', en: 'Uniform Ring', descZh: '全周均匀分布，光变平稳无明显周期性尖锐凹谷。', descEn: 'Uniform azimuthal ring producing steady attenuation without sharp periodic troughs.', i18n_key: 'ring', badge_color: '#81c7ca', tags: ['stealthy'] },
      { code: 'clump', zh: '单簇集群', en: 'One Cluster', descZh: '单团密集分布，每轨道周期产生一次明显凌日凹谷。', descEn: 'Single dense cluster producing one distinct optical dip per orbit.', i18n_key: 'clump', badge_color: '#e5b869', tags: ['periodic'] },
      { code: 'pair', zh: '对称双簇', en: 'Two Opposing Clusters', descZh: '相差 180° 的双团分布，每轨道周期产生两次对称凹谷。', descEn: 'Opposing pair producing two symmetric optical dips per orbital period.', i18n_key: 'pair', badge_color: '#d98c5f', tags: ['periodic'] },
    ],
  ),
  makeGroup(
    'galactic_anomaly_clues',
    '银河背景巡天异常线索',
    'Galactic Screening Anomaly Clues',
    '宏观无状态普查筛选出的非文明异常候选星（GS-...）分类标签。',
    'Anomaly clue classes assigned to screened non-seat galactic candidates (GS-...).',
    true,
    [
      { code: 'optical_dip', zh: '光学遮光异常', en: 'Optical Dimming Anomaly', descZh: '星周尘埃或碎屑盘引起的类戴森遮光假警报候选。', descEn: 'Circumstellar dust or debris dimming false-positive candidate.', i18n_key: 'galClue_optical_dip', badge_color: '#7da2f0', tags: ['photometry'] },
      { code: 'ir_excess', zh: '红外超量', en: 'Infrared Excess', descZh: '中远红外波段呈现显著热辐射超量的候选恒星。', descEn: 'Candidate exhibiting excess mid- or far-infrared thermal flux.', i18n_key: 'galClue_ir_excess', badge_color: '#e5a45c', tags: ['infrared'] },
      { code: 'transit_candidate', zh: '近距凌日生命候选', en: 'Transit Candidate', descZh: '适合开展透射光谱观测（氧气/水汽带）的近距凌日行星系。', descEn: 'Nearby transiting system suitable for oxygen/water transmission spectroscopy.', i18n_key: 'galClue_transit_candidate', badge_color: '#6bd19c', tags: ['spectroscopy'] },
      { code: 'luminous_variable', zh: '跨星区高光度变星', en: 'Luminous Variable', descZh: '跨星区可见的高光度固有变星异常源。', descEn: 'Cross-sector high-luminosity intrinsic variable star.', i18n_key: 'galClue_luminous_variable', badge_color: '#f2c96b', tags: ['cross_sector'] },
    ],
  ),
  makeGroup(
    'ai_archetypes',
    '内置 AI 邻域文明原型',
    'Neighbor AI Archetypes',
    '外光锥生态中自动生成的邻域文明行为原型与物理信源特征。',
    'Behavioral archetypes for ecological AI civilizations seeded in the outer light cone.',
    true,
    [
      { code: 'collapse_watcher', zh: '崩塌守望者', en: 'Collapse Watcher', descZh: '30% 权重 · 中距离红外辐射，具备较高韧性（r_persist=3.5）。', descEn: '30% weight · Mid-range IR emitter with elevated resilience (r_persist=3.5).', badge_color: '#6ec4d8', tags: ['ecological'], meta: { weight: 0.30, r_persist: 3.5 } },
      { code: 'gentle_voyager', zh: '温和远航者', en: 'Gentle Voyager', descZh: '30% 权重 · 温和扩张的近邻文明（r_persist=2.2）。', descEn: '30% weight · Peaceful voyaging neighbor (r_persist=2.2).', badge_color: '#6bd19c', tags: ['ecological'], meta: { weight: 0.30, r_persist: 2.2 } },
      { code: 'long_surveyor', zh: '深空长程巡天者', en: 'Long Surveyor', descZh: '15% 权重 · 180–260 光年远距近红外激光巡天者。', descEn: '15% weight · Distant 180–260 ly NIR laser surveyor.', badge_color: '#7da2f0', tags: ['distant'], meta: { weight: 0.15, r_persist: 2.2 } },
      { code: 'phantom_shellmaker', zh: '幻影波壳制造者', en: 'Phantom Shellmaker', descZh: '10% 权重 · 发射强射电诱饵信号的隐匿博弈原型。', descEn: '10% weight · Emits strong radio decoy signatures for counter-intel play.', badge_color: '#b08cf2', tags: ['decoy'], meta: { weight: 0.10, r_persist: 2.2 } },
      { code: 'singularity_deterrent', zh: '奇点威慑者', en: 'Singularity Deterrent', descZh: '15% 权重 · 高冗余强源威慑文明（r_persist=6.0）。', descEn: '15% weight · High-persistence high-output deterrent (r_persist=6.0).', badge_color: '#e07a7a', tags: ['deterrent'], meta: { weight: 0.15, r_persist: 6.0 } },
    ],
  ),
  makeGroup(
    'species_aims',
    '物种长期福祉计划',
    'Species Welfare Programmes',
    '消耗母系物资按人年投入的长期物种改善计划枚举。',
    'Long-term species welfare programmes funded by local kit tonnage.',
    false,
    [
      { code: 'independent_living', zh: '独立生活支持', en: 'Independent Living', descZh: '投入物资与服务年，提升物种个体自主生活能力。', descEn: 'Allocates kit tonnage and service-years toward independent living.', badge_color: '#6bd19c', tags: ['welfare'] },
      { code: 'sensory_access', zh: '感官通达计划', en: 'Sensory Access', descZh: '投入物资与服务年，拓展物种感官无障碍与信息通达。', descEn: 'Allocates kit tonnage and service-years toward sensory access.', badge_color: '#6ec4d8', tags: ['welfare'] },
    ],
  ),
  makeGroup(
    'sentinel_rules',
    'L1 确定性哨兵动作',
    'L1 Sentinel Reflex Actions',
    '玩家离线或常驻设防时，3 槽白名单自动机可执行的安全护航动作。',
    'Deterministic whitelisted actions executed by the 3-slot L1 sentinel automaton.',
    false,
    [
      { code: 'deflect_b1', zh: '自动偏转 B1 撞击预警', en: 'Auto-Deflect B1 Warning', descZh: '条件：收到 B1 撞击预警（需观测 Lv.1 + 打击 Lv.1）。', descEn: 'Condition: active B1 impact warning (requires Obs Lv.1 + Strike Lv.1).', i18n_key: 'reflexB1', badge_color: '#6ec4d8', tags: ['hazard'] },
      { code: 'vent_sink', zh: '热沉高负荷自动排热', en: 'Auto-Vent Heat Sink', descZh: '条件：绝热热沉蓄热率达到阈值（默认 ≥ 98%）。', descEn: 'Condition: adiabatic heat sink load reaches threshold (default ≥ 98%).', i18n_key: 'reflexHeatSink', badge_color: '#e5b869', tags: ['stealth'] },
      { code: 'detach_outer_node', zh: '高 SDI 自动挂起最远外围星', en: 'Auto-Detach Furthest Outer Star', descZh: '条件：SDI 达到阈值（默认 ≥ 80%）时解除最远同步节点。', descEn: 'Condition: detaches furthest synced star when SDI reaches threshold (default ≥ 80%).', i18n_key: 'reflexSdi', badge_color: '#d98c5f', tags: ['sdi'] },
      { code: 'migrate_seed', zh: '高 SDI 自动启动火种迁徙', en: 'Auto-Migrate Seed Ark', descZh: '条件：SDI 达到阈值且具备存续 Lv.4 时向预设目标星发射 0.25c 方舟。', descEn: 'Condition: launches 0.25c seed ark at high SDI with Persist Lv.4.', i18n_key: 'reflexMigrate', badge_color: '#6bd19c', tags: ['survival'] },
    ],
  ),
];

export const BUILTIN_ENUM_CODES: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  rawDefaultGroups.map(g => [g.id, new Set(g.items.map(i => i.code))]),
);

export const enumRegistryCatalogSchema = z.object({
  groups: z.array(enumGroupSchema).min(1).max(64),
}).strict().superRefine(({ groups }, ctx) => {
  const seenGroups = new Set<string>();
  groups.forEach((group, idx) => {
    if (seenGroups.has(group.id)) {
      ctx.addIssue({ code: 'custom', path: ['groups', idx, 'id'], message: `枚举分组标识重复: ${group.id}` });
    }
    seenGroups.add(group.id);
    const requiredCodes = BUILTIN_ENUM_CODES[group.id];
    if (requiredCodes) {
      const present = new Set(group.items.map(i => i.code));
      for (const code of requiredCodes) {
        if (!present.has(code)) {
          ctx.addIssue({
            code: 'custom',
            path: ['groups', idx, 'items'],
            message: `内置枚举项不可删除: ${group.id}.${code}`,
          });
        }
      }
      if (!group.extensible) {
        group.items.forEach((item, itemIdx) => {
          if (!requiredCodes.has(item.code)) {
            ctx.addIssue({
              code: 'custom',
              path: ['groups', idx, 'items', itemIdx, 'code'],
              message: `该分组不可添加自定义枚举项: ${item.code}`,
            });
          }
        });
      }
    }
  });
  for (const requiredGroupId of Object.keys(BUILTIN_ENUM_CODES)) {
    if (!seenGroups.has(requiredGroupId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['groups'],
        message: `缺少系统内置枚举分组: ${requiredGroupId}`,
      });
    }
  }
});

export type EnumRegistryCatalog = z.infer<typeof enumRegistryCatalogSchema>;

export const DEFAULT_ENUM_REGISTRY: EnumRegistryCatalog = enumRegistryCatalogSchema.parse({
  groups: rawDefaultGroups,
});

export const enumRegistryReleaseSchema = z.object({
  revision: rev,
  catalog: enumRegistryCatalogSchema,
}).strict();
export type EnumRegistryRelease = z.infer<typeof enumRegistryReleaseSchema>;

export const LAUNCH_ENUM_REGISTRY: EnumRegistryRelease = {
  revision: 0,
  catalog: enumRegistryCatalogSchema.parse(DEFAULT_ENUM_REGISTRY),
};

/** Extract i18n translation overrides from an enum registry catalog. */
export function extractEnumI18nOverrides(
  catalog: EnumRegistryCatalog,
): Record<'zh-CN' | 'en', Record<string, string>> {
  const out: Record<'zh-CN' | 'en', Record<string, string>> = { 'zh-CN': {}, en: {} };
  for (const group of catalog.groups) {
    for (const item of group.items) {
      if (item.i18n_key) {
        out['zh-CN'][item.i18n_key] = item.label['zh-CN'];
        out.en[item.i18n_key] = item.label.en;
      }
    }
  }
  return out;
}
