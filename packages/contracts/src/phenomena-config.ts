import { z } from 'zod';

const finite = z.number().finite();
const positive = finite.positive();
const nonnegative = finite.nonnegative();
const rev = z.number().int().min(0).max(2_147_483_646);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const bilingual = (max: number) => z.object({ 'zh-CN': shortText(max), en: shortText(max) }).strict();

export const phenomenonIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const phenomenonCategorySchema = z.enum([
  'bns_merger',
  'frb',
  'pulsar',
  'ir_anomaly',
  'technosignature',
]);
export type PhenomenonCategory = z.infer<typeof phenomenonCategorySchema>;

export const phenomenonEditionSchema = z.object({
  revision: rev,
  name: bilingual(100),
  description: bilingual(600),
}).strict();
export type PhenomenonEdition = z.infer<typeof phenomenonEditionSchema>;

export const cosmicPhenomenonSchema = z.object({
  id: phenomenonIdSchema,
  enabled: z.boolean(),
  name: bilingual(100),
  description: bilingual(600),
  category: phenomenonCategorySchema,
  band: z.enum(['ir', 'radio', 'nir_laser', 'neutrino', 'gw']),
  messenger: z.enum(['em', 'neutrino', 'gw']),
  distance_ly: positive.min(5).max(50_000),
  theta_deg: finite.min(0).max(360),
  phi_deg: finite.min(-90).max(90),
  emit_start_yr: nonnegative.max(100_000),
  emit_duration_yr: positive.max(100_000).nullable(),
  pre_epoch: z.boolean(),
  source_strength: positive.min(1e-5).max(100),
  extinction_per_ly: nonnegative.max(0.05),
}).strict().superRefine((val, ctx) => {
  if (val.band === 'neutrino' && val.messenger !== 'neutrino') {
    ctx.addIssue({ code: 'custom', path: ['messenger'], message: '中微子波段必须使用 neutrino 信使通道' });
  } else if (val.band === 'gw' && val.messenger !== 'gw') {
    ctx.addIssue({ code: 'custom', path: ['messenger'], message: '引力波波段必须使用 gw 信使通道' });
  } else if ((val.band === 'ir' || val.band === 'radio' || val.band === 'nir_laser') && val.messenger !== 'em') {
    ctx.addIssue({ code: 'custom', path: ['messenger'], message: '电磁波段必须使用 em 信使通道' });
  }
});
export type CosmicPhenomenon = z.infer<typeof cosmicPhenomenonSchema>;

export const phenomenaCatalogSchema = z.object({
  events: z.array(cosmicPhenomenonSchema).max(64),
}).strict().superRefine(({ events }, ctx) => {
  const seen = new Set<string>();
  events.forEach((ev, idx) => {
    if (seen.has(ev.id)) {
      ctx.addIssue({ code: 'custom', path: ['events', idx, 'id'], message: `深空现象标识重复: ${ev.id}` });
    }
    seen.add(ev.id);
  });
});
export type PhenomenaCatalog = z.infer<typeof phenomenaCatalogSchema>;

export const DEFAULT_PHENOMENA_CATALOG: PhenomenaCatalog = phenomenaCatalogSchema.parse({
  events: [
    {
      id: 'bns_kilonova_gw',
      enabled: false,
      name: { 'zh-CN': '双中子星并合引力波前锋', en: 'Binary Neutron Star Merger GW Front' },
      description: {
        'zh-CN': '旋臂远端一对致密中子星旋近并合，释放持续高频引力波啁啾信号（严格按 1/d 衰减且不受星际消光影响）。',
        en: 'A distant spiral-arm binary neutron star coalescence radiates a gravitational-wave chirp (1/d strain scaling, unattenuated by dust).',
      },
      category: 'bns_merger',
      band: 'gw',
      messenger: 'gw',
      distance_ly: 1_800,
      theta_deg: 142,
      phi_deg: 8,
      emit_start_yr: 0,
      emit_duration_yr: 1_200,
      pre_epoch: true,
      source_strength: 0.095,
      extinction_per_ly: 0,
    },
    {
      id: 'frb_repeater_arm',
      enabled: false,
      name: { 'zh-CN': '旋臂重复快速射电暴源', en: 'Spiral-Arm Repeating FRB Source' },
      description: {
        'zh-CN': '来自旋臂磁星遗迹区的周期性高能射电脉冲，电磁波通道受星际尘埃消光与分子云穿越直接调制。',
        en: 'Periodic high-brightness radio bursts from a spiral-arm magnetar nebula, modulated by interstellar dust extinction.',
      },
      category: 'frb',
      band: 'radio',
      messenger: 'em',
      distance_ly: 85,
      theta_deg: 64,
      phi_deg: -12,
      emit_start_yr: 0,
      emit_duration_yr: 2_500,
      pre_epoch: true,
      source_strength: 0.032,
      extinction_per_ly: 0.0002,
    },
    {
      id: 'galactic_ir_waste_heat',
      enabled: false,
      name: { 'zh-CN': '中红外恒星废热异常源', en: 'Mid-IR Stellar Waste-Heat Anomaly' },
      description: {
        'zh-CN': '一颗距本星系 42 光年的暗弱红移红外超源，持续释放 ~280 K 黑体辐射特征，需高阶观测台与长基线三角测距研判。',
        en: 'A faint 42 ly mid-infrared excess consistent with ~280 K waste heat, requiring high-tier observatories and parallax baselines.',
      },
      category: 'ir_anomaly',
      band: 'ir',
      messenger: 'em',
      distance_ly: 42,
      theta_deg: 215,
      phi_deg: 19,
      emit_start_yr: 0,
      emit_duration_yr: null,
      pre_epoch: true,
      source_strength: 0.014,
      extinction_per_ly: 0.0002,
    },
  ],
});

export const phenomenaReleaseSchema = z.object({
  revision: rev,
  catalog: phenomenaCatalogSchema,
}).strict();
export type PhenomenaRelease = z.infer<typeof phenomenaReleaseSchema>;

export const LAUNCH_PHENOMENA: PhenomenaRelease = {
  revision: 0,
  catalog: phenomenaCatalogSchema.parse(DEFAULT_PHENOMENA_CATALOG),
};
