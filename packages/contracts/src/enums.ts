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
      { code: 'energy', zh: '能源', en: 'Energy', descZh: '提高母系能源站与独立能源站的发电倍率。', descEn: 'Boosts rated output of home main and independent energy stations.', i18n_key: 'energy', badge_color: '#e5b869', tags: ['growth', 'power'] },
      { code: 'industry', zh: '工业', en: 'Industry', descZh: '提高母系工坊制造速度、抢修效率与远征建站支援度。', descEn: 'Boosts home workshop throughput, grid repair, and expedition construction support.', i18n_key: 'industry', badge_color: '#d98c5f', tags: ['growth', 'logistics'] },
      { code: 'information', zh: '信息', en: 'Information', descZh: '延长撞击预警提前量、提高深空观测与测光信噪比。', descEn: 'Extends impact warning lead times and deepens sky survey SNR.', i18n_key: 'information', badge_color: '#6ec4d8', tags: ['observatory', 'warning'] },
      { code: 'space', zh: '空间', en: 'Spaceflight', descZh: '扩大母系构件仓容上限，并降低远征深空航行损耗风险。', descEn: 'Expands home depot capacity and reduces interstellar transit loss risk.', i18n_key: 'space', badge_color: '#7da2f0', tags: ['expedition', 'orbital'] },
      { code: 'organization', zh: '组织', en: 'Organization', descZh: '扩大跨星同步协调半径 r_sync，缓解光速延迟治理压力。', descEn: 'Expands synchronized coordination radius r_sync and mitigates lag strain.', i18n_key: 'organization', badge_color: '#b08cf2', tags: ['sdi', 'governance'] },
      { code: 'survival', zh: '存续', en: 'Resilience', descZh: '增强文明抗毁冗余、减轻天灾冲击并加快电网恢复。', descEn: 'Strengthens civilization resilience, hazard protection, and grid recovery.', i18n_key: 'survival', badge_color: '#6bd19c', tags: ['defense', 'resilience'] },
    ],
  ),
  makeGroup(
    'construction_dimensions',
    '母系工程建设类别',
    'Construction Project Types',
    '建造队列可安排的母系基础设施、科研防灾阵列、世界扩建与轨道戴森工程。',
    'Local facilities, observatory & defense arrays, world expansion, and Dyson swarm batches.',
    false,
    [
      { code: 'power_plant', zh: '能源站', en: 'Energy Station', descZh: '按吨扩建主电网发电容量。', descEn: 'Expands main grid power generation capacity.', i18n_key: 'power_plant', badge_color: '#e5b869', tags: ['facility', 'power'] },
      { code: 'workshop', zh: '制造工坊', en: 'Workshop', descZh: '按吨扩建标准构件制造与工程施工产能。', descEn: 'Expands component fabrication and construction throughput.', i18n_key: 'workshop', badge_color: '#d98c5f', tags: ['facility', 'industry'] },
      { code: 'island_power', zh: '独立能源站', en: 'Independent Power', descZh: '主电网受损抢修期间仍持续独立供电。', descEn: 'Supplies energy independently while the main grid is under repair.', i18n_key: 'island_power', badge_color: '#a8cf7a', tags: ['facility', 'defense'] },
      { code: 'energy_storage', zh: '储能站', en: 'Energy Storage', descZh: '平时自动蓄能，供电短缺或断网时自动放电续航。', descEn: 'Automatically stores surplus energy and discharges during shortages.', i18n_key: 'energy_storage', badge_color: '#65b8c9', tags: ['facility', 'defense'] },
      { code: 'observatory', zh: '深空观测台', en: 'Deep-Sky Observatory', descZh: '建成后开启撞击预警、光锥巡天、恒星测光与和平射电信标；继续扩建解锁红外与透射光谱。', descEn: 'Unlocks impact warning, sky wavefronts, photometry, and radio PING; further tonnage unlocks IR and spectroscopy.', i18n_key: 'observatory', badge_color: '#6ec4d8', tags: ['facility', 'observatory'] },
      { code: 'planetary_defense', zh: '行星防卫阵列', en: 'Planetary Defense Array', descZh: '建成后可偏转来袭小天体，并持续提升全系抗灾冗余与崩解缓冲。', descEn: 'Enables asteroid impact deflection and raises system-wide hazard resilience.', i18n_key: 'planetary_defense', badge_color: '#6bd19c', tags: ['facility', 'defense'] },
      { code: 'world_up', zh: '扩建栖居世界', en: 'Expand Cradle World', descZh: '在母星系开拓至多 4 个定居世界，化解集中压力并解锁戴森云与跨星远征。', descEn: 'Expands up to 4 cradle worlds, easing concentration and unlocking Dyson swarms & expeditions.', i18n_key: 'world_up', badge_color: '#81c7ca', tags: ['cradle'] },
      { code: 'dyson_array', zh: '戴森云批次', en: 'Dyson Array Batch', descZh: '轨道采光与散热阵列，投产后向母系输送恒星级清洁能源。', descEn: 'Orbital collector and radiator batch supplying stellar energy to the host system.', i18n_key: 'dyson_array', badge_color: '#f2c96b', tags: ['facility', 'dyson'] },
    ],
  ),
  makeGroup(
    'achievements',
    '四大平行里程碑',
    'Parallel Cosmic Milestones',
    '围绕星际联络、光谱寻生、星系考古与跨星存续的四项平行里程碑成就。',
    'Four parallel milestones spanning peaceful contact, biosignature spectroscopy, archaeology, and survival.',
    false,
    [
      { code: 'simultaneous_gaze', zh: '同时空的对视', en: 'Simultaneous Gaze', descZh: '通过 1.00c 射电 PING 与深空邻域文明达成往返回波共鸣。', descEn: 'Achieve peaceful two-way echo resonance with a neighboring civilization.', i18n_key: 'ach_simultaneous_gaze', badge_color: '#6ec4d8', tags: ['contact'] },
      { code: 'biosignature_spectrum', zh: '生机光谱', en: 'Biosignature Spectrum', descZh: '通过凌日透射光谱在系外行星大气中检出显著水汽或氧气特征带。', descEn: 'Detect significant oxygen or water absorption bands via exoplanet transmission spectroscopy.', i18n_key: 'ach_biosignature_spectrum', badge_color: '#6bd19c', tags: ['observatory'] },
      { code: 'cross_generation_echo', zh: '远古回响', en: 'Ancient Echo', descZh: '在恒星系轨道碎片带调查中发掘出极罕见的远古文明遗迹。', descEn: 'Uncover an ultra-rare ancient civilization ruin during orbital debris survey.', i18n_key: 'ach_cross_generation_echo', badge_color: '#b08cf2', tags: ['survey'] },
      { code: 'steady_survivor', zh: '星海扎根', en: 'Stellar Anchor', descZh: '成功建立跨星协同网络，或在重大危机与核移交中延续文明。', descEn: 'Establish an interstellar network or endure major crises through resilience.', i18n_key: 'ach_steady_survivor', badge_color: '#e5b869', tags: ['survival'] },
    ],
  ),
  makeGroup(
    'extinction_causes',
    '文明终局原因',
    'Extinction Causes',
    '决定一代文明落幕并记入世代归档的终局原因代码。',
    'Terminal cause codes archived in generation extinction reports.',
    false,
    [
      { code: 'ColdWar_SelfDestruct', zh: '内源失控自毁', en: 'Internal Self-Destruction', descZh: '长期高危稳定度下触发的文明级内部自毁。', descEn: 'Civilization-scale self-destruction under sustained internal tension.', i18n_key: 'extinctionColdWar', badge_color: '#e07a7a', tags: ['internal'] },
      { code: 'SDI_System_Collapse', zh: 'SDI 系统崩解', en: 'SDI System Collapse', descZh: '自毁指数达到 100% 且无冗余缓冲导致系统全面崩解。', descEn: 'Total systemic collapse triggered when SDI reaches 100% without buffer.', i18n_key: 'extinctionCollapse', badge_color: '#d95b7a', tags: ['internal', 'sdi'] },
      { code: 'Asteroid_Impact', zh: '灭绝级天体撞击', en: 'Extinction Impact', descZh: '单世界零防卫状态下遭受毁灭性行星级撞击。', descEn: 'Undeflected catastrophic impact on an unshielded single world.', i18n_key: 'extinctionImpact', badge_color: '#e5a45c', tags: ['hazard'] },
      { code: 'Supernova_Blast', zh: '近邻超新星辐射', en: 'Nearby Supernova Blast', descZh: '邻近不稳定前身星爆发的致死辐射波前摧毁最后据点。', descEn: 'Lethal radiation wavefront from a nearby supernova destroying the final node.', i18n_key: 'extinctionSupernova', badge_color: '#ff6464', tags: ['hazard'] },
    ],
  ),
  makeGroup(
    'node_statuses',
    '恒星节点状态',
    'Star Node Statuses',
    '星网节点在指挥核视角下的最新已确认状态。',
    'Last confirmed operational status of star nodes in the command-core view.',
    false,
    [
      { code: 'confirmed', zh: '已并网协同', en: 'Synchronized', descZh: '节点处于并网协同状态，共享观测基线、中转运力与抗毁冗余。', descEn: 'Node is synchronized, sharing observation baseline, relay stock, and redundancy.', i18n_key: 'controlled', badge_color: '#6bd19c', tags: ['active'] },
      { code: 'detached_autonomous', zh: '独立自治', en: 'Autonomous', descZh: '同源聚落保持自治运行，不增加中心同步负担，可随时经光速握手恢复并网。', descEn: 'Autonomous settlement imposing zero sync lag; can re-synchronize via light-speed handshake.', i18n_key: 'detached_autonomous', badge_color: '#6ec4d8', tags: ['autonomous'] },
      { code: 'destroyed', zh: '损毁遗迹', en: 'Destroyed', descZh: '已抵达回执确认该据点已损毁或主动拆解撤离。', descEn: 'Confirmed destroyed or dismantled by arrived light-speed report.', i18n_key: 'destroyed', badge_color: '#e07a7a', tags: ['terminal'] },
    ],
  ),
  makeGroup(
    'expedition_statuses',
    '远征任务状态',
    'Expedition Statuses',
    '0.10c 星际远征从排程、航行、等待光速回执到建站结局的状态枚举。',
    'Lifecycle states of 0.10c interstellar expeditions from scheduling to receipt.',
    false,
    [
      { code: 'scheduled', zh: '传令中', en: 'Scheduled', descZh: '出发指令正以光速传往远端中转枢纽。', descEn: 'Launch command traveling at light speed to departure hub.', badge_color: '#7da2f0', tags: ['active'] },
      { code: 'in_flight', zh: '航行中', en: 'In Flight', descZh: '远征舰队正以 0.10c 飞往目标恒星。', descEn: 'Fleet is in interstellar transit at 0.10c.', badge_color: '#6ec4d8', tags: ['active'] },
      { code: 'awaiting_receipt', zh: '等待回执', en: 'Awaiting Receipt', descZh: '预计已抵达目标星，正等待光速确认回执返回。', descEn: 'Arrival elapsed; waiting for light-speed confirmation receipt.', badge_color: '#e5b869', tags: ['active'] },
      { code: 'confirmed', zh: '已确认建站', en: 'Confirmed', descZh: '光速回执已抵达，新据点正式接入星网。', descEn: 'Station confirmed by arrived receipt and connected to the network.', badge_color: '#6bd19c', tags: ['done'] },
      { code: 'timeout', zh: '超时未确认', en: 'Timed Out', descZh: '超过预计窗口尚未收到回执，迟到合法回执仍可受理。', descEn: 'Receipt window elapsed; valid late receipts are still accepted.', badge_color: '#d98c5f', tags: ['uncertain'] },
      { code: 'incomplete', zh: '工程待补运', en: 'Incomplete', descZh: '已完成部分建站工程，后续补运物资即可完建。', descEn: 'Partial station progress delivered; follow-up freight completes the station.', badge_color: '#b08cf2', tags: ['followup'] },
      { code: 'ship_lost', zh: '深空失联', en: 'Ship Lost', descZh: '航行途中遭遇深空损耗，可重新筹备派舰。', descEn: 'Vessel lost during interstellar transit; eligible for re-dispatch.', badge_color: '#e07a7a', tags: ['failure'] },
      { code: 'station_failed', zh: '着陆失败', en: 'Station Failed', descZh: '抵达后未能完成初始部署，可重新派舰。', descEn: 'Initial deployment failed at destination; eligible for re-dispatch.', badge_color: '#c94f6d', tags: ['failure'] },
    ],
  ),
  makeGroup(
    'spectral_types',
    '恒星光谱型',
    'Stellar Spectral Types',
    '决定恒星质量、光度、戴森轨道热力学边界与空间天气特征的主序光谱分级。',
    'Main-sequence spectral classes governing mass, luminosity, thermal bounds, and space weather.',
    false,
    [
      { code: 'O', zh: 'O 型蓝超巨星', en: 'Class O', descZh: '25 M☉ · 80,000 L☉，短命且易演化为超新星前身星。', descEn: '25 M☉ · 80,000 L☉; short-lived supernova progenitor.', badge_color: '#7aa7ff', tags: ['progenitor'], meta: { mass_solar: 25, luminosity_solar: 80000 } },
      { code: 'B', zh: 'B 型蓝白星', en: 'Class B', descZh: '5 M☉ · 600 L☉，高光度年轻恒星。', descEn: '5 M☉ · 600 L☉; luminous young blue-white star.', badge_color: '#9bbcff', tags: ['hot'], meta: { mass_solar: 5, luminosity_solar: 600 } },
      { code: 'A', zh: 'A 型白星', en: 'Class A', descZh: '2 M☉ · 16 L☉，中等高光度主序星。', descEn: '2 M☉ · 16 L☉; luminous white main-sequence star.', badge_color: '#dce8ff', tags: ['warm'], meta: { mass_solar: 2, luminosity_solar: 16 } },
      { code: 'F', zh: 'F 型黄白星', en: 'Class F', descZh: '1.3 M☉ · 3 L☉，较宽宜居带与中等寿命。', descEn: '1.3 M☉ · 3 L☉; yellow-white star with wider habitable zone.', badge_color: '#f2f0cc', tags: ['cradle'], meta: { mass_solar: 1.3, luminosity_solar: 3 } },
      { code: 'G', zh: 'G 型黄矮星', en: 'Class G', descZh: '1.0 M☉ · 1.0 L☉，类太阳基准摇篮恒星。', descEn: '1.0 M☉ · 1.0 L☉; solar-analog reference cradle star.', badge_color: '#f5dc84', tags: ['cradle', 'reference'], meta: { mass_solar: 1, luminosity_solar: 1 } },
      { code: 'K', zh: 'K 型橙矮星', en: 'Class K', descZh: '0.8 M☉ · 0.4 L☉，长寿命稳定主序星。', descEn: '0.8 M☉ · 0.4 L☉; long-lived stable orange dwarf.', badge_color: '#f0b171', tags: ['cradle'], meta: { mass_solar: 0.8, luminosity_solar: 0.4 } },
      { code: 'M', zh: 'M 型红矮星', en: 'Class M', descZh: '0.4 M☉ · 0.04 L☉，寿命极长但年轻期空间天气活跃。', descEn: '0.4 M☉ · 0.04 L☉; ultra-long-lived with active young space weather.', badge_color: '#e57b65', tags: ['cradle', 'flare_prone'], meta: { mass_solar: 0.4, luminosity_solar: 0.04 } },
    ],
  ),
  makeGroup(
    'dyson_layouts',
    '戴森云轨道分布',
    'Dyson Swarm Layouts',
    '决定采光器方位分布与远方测光光变曲线形态的构型枚举。',
    'Azimuthal collector distributions shaping light-curve dip morphology.',
    false,
    [
      { code: 'ring', zh: '均匀环带', en: 'Uniform Ring', descZh: '全周均匀分布，光变平稳无明显周期性尖锐凹谷。', descEn: 'Uniform azimuthal ring producing steady attenuation without sharp periodic troughs.', i18n_key: 'ring', badge_color: '#81c7ca', tags: ['steady'] },
      { code: 'clump', zh: '单簇集群', en: 'One Cluster', descZh: '单团密集分布，每轨道周期产生一次明显凌日凹谷。', descEn: 'Single dense cluster producing one distinct optical dip per orbit.', i18n_key: 'clump', badge_color: '#e5b869', tags: ['periodic'] },
      { code: 'pair', zh: '对称双簇', en: 'Two Opposing Clusters', descZh: '相差 180° 的双团分布，每轨道周期产生两次对称凹谷。', descEn: 'Opposing pair producing two symmetric optical dips per orbital period.', i18n_key: 'pair', badge_color: '#d98c5f', tags: ['periodic'] },
    ],
  ),
  makeGroup(
    'galactic_anomaly_clues',
    '银河背景巡天异常线索',
    'Galactic Screening Anomaly Clues',
    '宏观统计普查筛选出的背景异常候选星（GS-...）分类标签。',
    'Anomaly clue classes assigned to screened galactic candidates (GS-...).',
    true,
    [
      { code: 'optical_dip', zh: '光学遮光异常', en: 'Optical Dimming Anomaly', descZh: '星周尘埃或碎屑盘引起的类戴森遮光候选。', descEn: 'Circumstellar dust or debris dimming candidate.', i18n_key: 'galClue_optical_dip', badge_color: '#7da2f0', tags: ['photometry'] },
      { code: 'ir_excess', zh: '红外热超量', en: 'Infrared Excess', descZh: '中远红外波段呈现显著热辐射超量的候选恒星。', descEn: 'Candidate exhibiting excess mid- or far-infrared thermal flux.', i18n_key: 'galClue_ir_excess', badge_color: '#e5a45c', tags: ['infrared'] },
      { code: 'transit_candidate', zh: '近距凌日生命候选', en: 'Transit Candidate', descZh: '适合开展透射光谱观测（氧气/水汽带）的近距凌日行星系。', descEn: 'Nearby transiting system suitable for oxygen/water transmission spectroscopy.', i18n_key: 'galClue_transit_candidate', badge_color: '#6bd19c', tags: ['spectroscopy'] },
      { code: 'luminous_variable', zh: '跨星区高光度变星', en: 'Luminous Variable', descZh: '跨星区可见的高光度固有变星异常源。', descEn: 'Cross-sector high-luminosity intrinsic variable star.', i18n_key: 'galClue_luminous_variable', badge_color: '#f2c96b', tags: ['cross_sector'] },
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
              path: ['items', itemIdx, 'code'],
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
