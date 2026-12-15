import { z } from 'zod';

const finite = z.number().finite();
const positive = finite.positive();
const nonnegative = finite.nonnegative();
const unitFraction = finite.min(0).max(1);
const rev = z.number().int().min(0).max(2_147_483_646);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const bilingual = (max: number) => z.object({ 'zh-CN': shortText(max), en: shortText(max) }).strict();

export const customHazardIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const hazardSeveritySchema = z.enum(['minor', 'major', 'catastrophic']);
export type HazardSeverity = z.infer<typeof hazardSeveritySchema>;

const spectralTypeSchema = z.enum(['O', 'B', 'A', 'F', 'G', 'K', 'M']);

export const customHazardTemplateSchema = z.object({
  id: customHazardIdSchema,
  enabled: z.boolean(),
  name: bilingual(100),
  description: bilingual(600),
  severity: hazardSeveritySchema,
  rate_per_1000yr: nonnegative.max(500),
  min_interval_years: positive.min(1).max(10_000),
  conditions: z.object({
    min_k: finite.min(0).max(3).default(0),
    min_worlds: z.number().int().min(1).max(4).default(1),
    min_stars: z.number().int().min(1).max(100).default(1),
    spectral_types: z.array(spectralTypeSchema).min(1).max(7).default(['O', 'B', 'A', 'F', 'G', 'K', 'M']),
    immune_r_persist: nonnegative.max(50).default(0),
  }).strict(),
  effects: z.object({
    interrupt_grid: z.boolean(),
    repair_years: nonnegative.max(500),
    parts_required_t: nonnegative.max(500),
    sdi_pulse: unitFraction,
    k_drop: finite.min(0).max(0.5),
    /** Optional continuous environmental regime triggered by this custom hazard. */
    regime: z.object({
      duration_years: positive.min(1).max(5_000),
      impact_rate_mult: positive.min(0.1).max(50).default(1),
      extinction_delta_per_ly: nonnegative.max(0.1).default(0),
      habitat_load_mult: positive.min(0.5).max(10).default(1),
    }).strict().optional(),
  }).strict(),
}).strict();
export type CustomHazardTemplate = z.infer<typeof customHazardTemplateSchema>;

export const hazardsCatalogSchema = z.object({
  impact: z.object({
    enabled: z.boolean(),
    rate_per_1000yr: nonnegative.max(100),
    debris_weight: unitFraction,
    base_warning_years: positive.min(1).max(500),
    first_min_lead_years: nonnegative.max(500),
    repeat_min_lead_years: nonnegative.max(500),
    sdi_pulse_base: unitFraction,
    absorb_uncovered_threshold: unitFraction,
    /** Kinetic interceptor / standoff vehicle mass drawn from home freight stock on deflection. */
    interceptor_cost_t: nonnegative.max(200).default(8),
    /** Stored capacitor energy (in power-years) that halves kinetic interceptor mass when discharged. */
    pulse_storage_discount_py: nonnegative.max(20).default(0.4),
  }).strict(),
  stellar_storm: z.object({
    enabled: z.boolean(),
    rate_multiplier: nonnegative.max(50),
    first_min_lead_years: nonnegative.max(500),
    repeat_min_lead_years: nonnegative.max(500),
    sdi_pulse_base: unitFraction,
    immune_r_persist: positive.min(0.5).max(50),
  }).strict(),
  supernova: z.object({
    enabled: z.boolean(),
    rate_multiplier: nonnegative.max(50),
    scan_radius_ly: positive.min(5).max(500),
    beamed_probability: unitFraction,
    fluence_ref_j_m2: positive.min(1e3).max(1e15),
    lethal_r_persist_factor: positive.min(0.5).max(50),
    remote_loss_sdi_pulse: unitFraction,
  }).strict(),
  /** Far-range narrow-jet Gamma-Ray Burst (distinct from nearby isotropic core-collapse supernovae). */
  grb: z.object({
    enabled: z.boolean(),
    rate_per_1000yr: nonnegative.max(10),
    first_min_lead_years: nonnegative.max(2_000),
    lethal_r_persist_factor: positive.min(0.5).max(50),
    sdi_pulse_base: unitFraction,
    remote_loss_sdi_pulse: unitFraction,
  }).strict().default({
    enabled: true,
    rate_per_1000yr: 0.0004,
    first_min_lead_years: 450,
    lethal_r_persist_factor: 4.5,
    sdi_pulse_base: 0.16,
    remote_loss_sdi_pulse: 0.12,
  }),
  /** Magnetar giant hard X/gamma-ray flare (15–150 ly): unwarned grid & electronics surge. */
  magnetar: z.object({
    enabled: z.boolean(),
    rate_per_1000yr: nonnegative.max(20),
    first_min_lead_years: nonnegative.max(1_000),
    repeat_min_lead_years: nonnegative.max(1_000),
    interrupt_grid: z.boolean(),
    repair_years: nonnegative.max(500),
    parts_required_t: nonnegative.max(500),
    sdi_pulse_base: unitFraction,
    immune_r_persist: positive.min(0.5).max(50),
  }).strict().default({
    enabled: true,
    rate_per_1000yr: 0.012,
    first_min_lead_years: 180,
    repeat_min_lead_years: 120,
    interrupt_grid: true,
    repair_years: 8,
    parts_required_t: 5,
    sdi_pulse_base: 0.08,
    immune_r_persist: 4.5,
  }),
  /** Nearby stellar flyby (<1 ly) perturbing inner Hills/scattered comet reservoirs into a multi-century shower regime. */
  stellar_flyby: z.object({
    enabled: z.boolean(),
    base_rate_per_1000yr: nonnegative.max(20),
    first_min_lead_years: nonnegative.max(1_000),
    repeat_min_lead_years: nonnegative.max(1_000),
    shower_duration_years: positive.min(5).max(5_000),
    impact_rate_multiplier: positive.min(1).max(50),
    sdi_pulse_base: unitFraction,
  }).strict().default({
    enabled: true,
    base_rate_per_1000yr: 0.012,
    first_min_lead_years: 240,
    repeat_min_lead_years: 240,
    shower_duration_years: 600,
    impact_rate_multiplier: 6,
    sdi_pulse_base: 0.03,
  }),
  /** Passage through a compact dense interstellar cloudlet/filament: astrosphere compression & local optical depth. */
  molecular_cloud: z.object({
    enabled: z.boolean(),
    base_rate_per_1000yr: nonnegative.max(20),
    first_min_lead_years: nonnegative.max(1_000),
    repeat_min_lead_years: nonnegative.max(1_000),
    passage_duration_years: positive.min(5).max(5_000),
    extinction_delta_per_ly: nonnegative.max(0.1),
    habitat_load_multiplier: positive.min(1).max(10),
    sdi_pulse_base: unitFraction,
  }).strict().default({
    enabled: true,
    base_rate_per_1000yr: 0.015,
    first_min_lead_years: 260,
    repeat_min_lead_years: 280,
    passage_duration_years: 500,
    extinction_delta_per_ly: 0.004,
    habitat_load_multiplier: 1.25,
    sdi_pulse_base: 0.04,
  }),
  recovery: z.object({
    base_repair_years: positive.min(0.5).max(500),
    grid_parts_per_impact_t: nonnegative.max(500),
    rebuild_years_per_t: positive.min(0.05).max(100),
    repair_speed_multiplier: positive.min(0.05).max(50),
    core_handover_enabled: z.boolean(),
    core_handover_k_drop: finite.min(0).max(0.5),
    core_handover_sdi_cap: unitFraction,
    core_handover_sdi_factor: nonnegative.max(5),
  }).strict(),
  custom_events: z.array(customHazardTemplateSchema).max(32),
}).strict().superRefine(({ custom_events }, ctx) => {
  const seen = new Set<string>();
  custom_events.forEach((ev, idx) => {
    if (seen.has(ev.id)) {
      ctx.addIssue({ code: 'custom', path: ['custom_events', idx, 'id'], message: `自定义天灾标识重复: ${ev.id}` });
    }
    seen.add(ev.id);
  });
});

export type HazardsCatalog = z.infer<typeof hazardsCatalogSchema>;

export const DEFAULT_HAZARDS_CATALOG: HazardsCatalog = hazardsCatalogSchema.parse({
  impact: {
    enabled: true,
    rate_per_1000yr: 0.20,
    debris_weight: 0.35,
    base_warning_years: 30,
    first_min_lead_years: 25,
    repeat_min_lead_years: 20,
    sdi_pulse_base: 0.10,
    absorb_uncovered_threshold: 0.01,
    interceptor_cost_t: 8,
    pulse_storage_discount_py: 0.4,
  },
  stellar_storm: {
    enabled: true,
    rate_multiplier: 1.0,
    first_min_lead_years: 35,
    repeat_min_lead_years: 15,
    sdi_pulse_base: 0.06,
    immune_r_persist: 3.0,
  },
  supernova: {
    enabled: true,
    rate_multiplier: 1.0,
    scan_radius_ly: 60,
    beamed_probability: 0.08,
    fluence_ref_j_m2: 1.0e5,
    lethal_r_persist_factor: 3.8,
    remote_loss_sdi_pulse: 0.10,
  },
  grb: {
    enabled: true,
    rate_per_1000yr: 0.0004,
    first_min_lead_years: 450,
    lethal_r_persist_factor: 4.5,
    sdi_pulse_base: 0.16,
    remote_loss_sdi_pulse: 0.12,
  },
  magnetar: {
    enabled: true,
    rate_per_1000yr: 0.012,
    first_min_lead_years: 180,
    repeat_min_lead_years: 120,
    interrupt_grid: true,
    repair_years: 8,
    parts_required_t: 5,
    sdi_pulse_base: 0.08,
    immune_r_persist: 4.5,
  },
  stellar_flyby: {
    enabled: true,
    base_rate_per_1000yr: 0.012,
    first_min_lead_years: 240,
    repeat_min_lead_years: 240,
    shower_duration_years: 600,
    impact_rate_multiplier: 6,
    sdi_pulse_base: 0.03,
  },
  molecular_cloud: {
    enabled: true,
    base_rate_per_1000yr: 0.015,
    first_min_lead_years: 260,
    repeat_min_lead_years: 280,
    passage_duration_years: 500,
    extinction_delta_per_ly: 0.004,
    habitat_load_multiplier: 1.25,
    sdi_pulse_base: 0.04,
  },
  recovery: {
    base_repair_years: 14,
    grid_parts_per_impact_t: 7,
    rebuild_years_per_t: 2,
    repair_speed_multiplier: 1.0,
    core_handover_enabled: true,
    core_handover_k_drop: 0.12,
    core_handover_sdi_cap: 0.20,
    core_handover_sdi_factor: 0.22,
  },
  custom_events: [
    {
      id: 'coronal_grid_surge',
      enabled: false,
      name: { 'zh-CN': '日冕感应电流浪涌', en: 'Coronal Induced Grid Surge' },
      description: {
        'zh-CN': '强烈日冕物质抛射在母星主干输电网诱发地磁浪涌，主网保护性解列，进入抢修阶段。',
        en: 'An intense coronal mass ejection induces geomagnetic surges across the main grid, triggering protective outage and repair.',
      },
      severity: 'minor',
      rate_per_1000yr: 0.45,
      min_interval_years: 20,
      conditions: {
        min_k: 0,
        min_worlds: 1,
        min_stars: 1,
        spectral_types: ['F', 'G', 'K', 'M'],
        immune_r_persist: 4.5,
      },
      effects: {
        interrupt_grid: true,
        repair_years: 6,
        parts_required_t: 4,
        sdi_pulse: 0.04,
        k_drop: 0,
      },
    },
    {
      id: 'interstellar_dust_cloud',
      enabled: false,
      name: { 'zh-CN': '星际致密尘云掠过', en: 'Dense Interstellar Dust Passage' },
      description: {
        'zh-CN': '一片致密星际分子云前缘扫过母星系，压缩日球层并抬升轨道微陨石通量，社会稳定度暂时承压。',
        en: 'A dense interstellar dust front compresses the astrosphere and elevates micrometeoroid flux, straining local stability.',
      },
      severity: 'major',
      rate_per_1000yr: 0.25,
      min_interval_years: 40,
      conditions: {
        min_k: 0.56,
        min_worlds: 1,
        min_stars: 1,
        spectral_types: ['O', 'B', 'A', 'F', 'G', 'K', 'M'],
        immune_r_persist: 6.0,
      },
      effects: {
        interrupt_grid: false,
        repair_years: 0,
        parts_required_t: 0,
        sdi_pulse: 0.08,
        k_drop: 0.01,
      },
    },
  ],
});

export const hazardsReleaseSchema = z.object({
  revision: rev,
  catalog: hazardsCatalogSchema,
}).strict();
export type HazardsRelease = z.infer<typeof hazardsReleaseSchema>;

export const LAUNCH_HAZARDS: HazardsRelease = {
  revision: 0,
  catalog: hazardsCatalogSchema.parse(DEFAULT_HAZARDS_CATALOG),
};

export const hazardRecordEditionSchema = z.object({
  revision: rev,
  name: bilingual(100),
  description: bilingual(600),
}).strict();

export const adminHazardDrillSchema = z.object({
  target: z.enum([
    'impact_warning',
    'impact_hit',
    'stellar_storm',
    'supernova',
    'grb',
    'magnetar',
    'stellar_flyby',
    'molecular_cloud',
    'custom',
  ]),
  custom_id: customHazardIdSchema.optional(),
}).strict().superRefine((val, ctx) => {
  if (val.target === 'custom' && !val.custom_id) {
    ctx.addIssue({ code: 'custom', path: ['custom_id'], message: '自定义天灾演练必须指定 custom_id' });
  }
});
export type AdminHazardDrillRequest = z.infer<typeof adminHazardDrillSchema>;
