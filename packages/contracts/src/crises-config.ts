import { z } from 'zod';

const finite = z.number().finite();
const positive = finite.positive();
const nonnegative = finite.nonnegative();
const unitFraction = finite.min(0).max(1);
const rev = z.number().int().min(0).max(2_147_483_646);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const bilingual = (max: number) => z.object({ 'zh-CN': shortText(max), en: shortText(max) }).strict();

export const crisisIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const crisisCategorySchema = z.enum(['ecological', 'technological', 'political', 'economic']);
export type CrisisCategory = z.infer<typeof crisisCategorySchema>;
export const crisisSeveritySchema = z.enum(['minor', 'major', 'catastrophic']);
export type CrisisSeverity = z.infer<typeof crisisSeveritySchema>;

export const crisisEditionSchema = z.object({
  revision: rev,
  name: bilingual(100),
  description: bilingual(600),
}).strict();
export type CrisisEdition = z.infer<typeof crisisEditionSchema>;

export const internalCrisisTemplateSchema = z.object({
  id: crisisIdSchema,
  enabled: z.boolean(),
  name: bilingual(100),
  description: bilingual(600),
  category: crisisCategorySchema,
  severity: crisisSeveritySchema,
  rate_per_1000yr: nonnegative.max(200),
  min_interval_years: positive.min(1).max(10_000),
  conditions: z.object({
    min_k: finite.min(0).max(3).default(0),
    max_k: finite.min(0.1).max(3).default(3),
    min_sdi_percent: finite.min(0).max(100).default(0),
    min_worlds: z.number().int().min(1).max(4).default(1),
    min_stars: z.number().int().min(1).max(100).default(1),
    min_info_points: nonnegative.max(10_000).default(0),
  }).strict(),
  effects: z.object({
    sdi_pulse: unitFraction,
    k_drop: finite.min(0).max(0.5),
    interrupt_grid: z.boolean(),
    repair_years: nonnegative.max(500),
    parts_required_t: nonnegative.max(500),
    detach_furthest_node: z.boolean(),
  }).strict(),
}).strict();
export type InternalCrisisTemplate = z.infer<typeof internalCrisisTemplateSchema>;

export const crisesCatalogSchema = z.object({
  /** Civilizational sociology & governance calibration (never alters physical light speed c). */
  sociology: z.object({
    sync_radius_base_ly: positive.min(0.5).max(50),
    sync_comms_log_coeff: nonnegative.max(5),
    sync_org_divisor: positive.min(1).max(100),
    lag_sdi_weight: nonnegative.max(2),
    involution_base_coeff: nonnegative.max(1),
    concentration_k_onset: finite.min(0.4).max(1.5),
    heavy_shield_min_defense_t: positive.min(5).max(500),
    heavy_shield_reset_sdi: finite.min(0.05).max(0.9),
    local_crisis_k_loss: finite.min(0).max(0.25),
    /** Isolation generations before an autonomous interstellar branch speciates & diverges. */
    speciation_generations: positive.min(5).max(500).default(40),
  }).strict(),
  custom_crises: z.array(internalCrisisTemplateSchema).max(32),
}).strict().superRefine(({ custom_crises }, ctx) => {
  const seen = new Set<string>();
  custom_crises.forEach((cr, idx) => {
    if (seen.has(cr.id)) {
      ctx.addIssue({ code: 'custom', path: ['custom_crises', idx, 'id'], message: `内源危机标识重复: ${cr.id}` });
    }
    seen.add(cr.id);
  });
});
export type CrisesCatalog = z.infer<typeof crisesCatalogSchema>;

export const DEFAULT_CRISES_CATALOG: CrisesCatalog = crisesCatalogSchema.parse({
  sociology: {
    sync_radius_base_ly: 3.2,
    sync_comms_log_coeff: 0.6,
    sync_org_divisor: 5,
    lag_sdi_weight: 0.25,
    involution_base_coeff: 0.14,
    concentration_k_onset: 0.65,
    heavy_shield_min_defense_t: 45,
    heavy_shield_reset_sdi: 0.45,
    local_crisis_k_loss: 0.012,
    speciation_generations: 40,
  },
  custom_crises: [
    {
      id: 'planetary_thermal_overshoot',
      enabled: false,
      name: { 'zh-CN': '行星生态与废热过载', en: 'Planetary Thermal & Biosphere Overshoot' },
      description: {
        'zh-CN': '单行星工业高能排放逼近生物圈热平衡极限，被迫实施强制限产并紧急改造散热管网。',
        en: 'Single-planet waste heat nears biosphere thermal limits, forcing emergency power throttling and grid retrofits.',
      },
      category: 'ecological',
      severity: 'major',
      rate_per_1000yr: 0.35,
      min_interval_years: 30,
      conditions: {
        min_k: 0.68,
        max_k: 1.05,
        min_sdi_percent: 25,
        min_worlds: 1,
        min_stars: 1,
        min_info_points: 0,
      },
      effects: {
        sdi_pulse: 0.08,
        k_drop: 0.015,
        interrupt_grid: true,
        repair_years: 6,
        parts_required_t: 4,
        detach_furthest_node: false,
      },
    },
    {
      id: 'autonomous_alignment_drift',
      enabled: false,
      name: { 'zh-CN': '自主智能与奇点治理失衡', en: 'Autonomous Alignment & Governance Drift' },
      description: {
        'zh-CN': '高度自动化工业算力网络出现目标漂移，需切断主干调度网并人工审计核心协议。',
        en: 'Highly automated industrial compute networks exhibit alignment drift, forcing a main-grid reset and governance audit.',
      },
      category: 'technological',
      severity: 'catastrophic',
      rate_per_1000yr: 0.22,
      min_interval_years: 45,
      conditions: {
        min_k: 0.72,
        max_k: 3,
        min_sdi_percent: 35,
        min_worlds: 1,
        min_stars: 1,
        min_info_points: 10,
      },
      effects: {
        sdi_pulse: 0.14,
        k_drop: 0.02,
        interrupt_grid: true,
        repair_years: 10,
        parts_required_t: 6,
        detach_furthest_node: false,
      },
    },
    {
      id: 'interstellar_secession_movement',
      enabled: false,
      name: { 'zh-CN': '跨光年殖民地离心运动', en: 'Light-Lag Colonial Secession Movement' },
      description: {
        'zh-CN': '数年光速往返延迟使最远同步星系形成独立利益共同体，宣布脱离母星协调体系转入自治。',
        en: 'Multi-year light-cone latency drives the furthest synchronized colony to declare autonomous governance.',
      },
      category: 'political',
      severity: 'major',
      rate_per_1000yr: 0.4,
      min_interval_years: 40,
      conditions: {
        min_k: 0.6,
        max_k: 3,
        min_sdi_percent: 20,
        min_worlds: 1,
        min_stars: 2,
        min_info_points: 0,
      },
      effects: {
        sdi_pulse: 0.06,
        k_drop: 0,
        interrupt_grid: false,
        repair_years: 0,
        parts_required_t: 0,
        detach_furthest_node: true,
      },
    },
  ],
});

export const crisesReleaseSchema = z.object({
  revision: rev,
  catalog: crisesCatalogSchema,
}).strict();
export type CrisesRelease = z.infer<typeof crisesReleaseSchema>;

export const LAUNCH_CRISES: CrisesRelease = {
  revision: 0,
  catalog: crisesCatalogSchema.parse(DEFAULT_CRISES_CATALOG),
};

export const adminCrisisDrillSchema = z.object({
  crisis_id: crisisIdSchema,
}).strict();
export type AdminCrisisDrillRequest = z.infer<typeof adminCrisisDrillSchema>;
