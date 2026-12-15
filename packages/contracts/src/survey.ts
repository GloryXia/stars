import { z } from 'zod';
import { stellarLuminosity, stellarMass, type DysonBatch } from './dyson.js';

export const surveyIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export type SurveySite = string;
const text = (length: number) => z.string().trim().min(1).max(length);
const bilingual = (length: number) => z.object({'zh-CN': text(length), en: text(length)}).strict();
const title = bilingual(100);
export const surveySiteInfoSchema = z.object({id: surveyIdSchema, name: title}).strict();
export const SURVEY_WEIGHT_TOTAL = 10_000_000;
const weight = z.number().int().min(0).max(SURVEY_WEIGHT_TOTAL);
const outcomeSchema = z.object({
  id: surveyIdSchema, name: title, description: bilingual(600),
  home: weight, away: weight, ancient_ruin: z.boolean().default(false),
}).strict();

export const surveyCatalogSchema = z.object({
  sites: z.array(surveySiteInfoSchema.extend({outcomes: z.array(outcomeSchema).min(1).max(24)})).min(1).max(32),
}).strict().superRefine(({sites}, ctx) => {
  if (new Set(sites.map(site => site.id)).size !== sites.length)
    ctx.addIssue({code:'custom', path:['sites'], message:'地点标识重复'});
  sites.forEach(({outcomes}, i) => {
    if (new Set(outcomes.map(item => item.id)).size !== outcomes.length)
      ctx.addIssue({code:'custom', path:['sites',i,'outcomes'], message:'同一地点内的发现标识必须唯一'});
    for (const region of ['home','away'] as const) {
      if (outcomes.reduce((sum, item) => sum + item[region], 0) !== SURVEY_WEIGHT_TOTAL)
        ctx.addIssue({code:'custom', path:['sites',i,region], message:'同一地点的概率合计须为 100%'});
    }
  });
});
export type SurveyCatalog = z.infer<typeof surveyCatalogSchema>;
export const surveyRevisionSchema = z.number().int().min(0).max(2147483646);
export const surveyReleaseSchema = z.object({revision:surveyRevisionSchema, catalog:surveyCatalogSchema}).strict();
export type SurveyRelease = z.infer<typeof surveyReleaseSchema>;
export const surveyFindingSchema = z.object({
  node_id:z.string(), site:surveyIdSchema, finding:surveyIdSchema, t_analyzed_sim_s:z.number().finite().nonnegative(),
  // Old journals predate publishing and contain only the original IDs.
  edition:z.object({revision:surveyRevisionSchema, site_name:title, name:title, description:bilingual(600), ancient_ruin:z.boolean().optional()}).strict().optional(),
}).strict();
export type SurveyFinding = z.infer<typeof surveyFindingSchema>;

export type StellarPeculiarity =
  | 'single_main_sequence'
  | 'flare_active_dwarf'
  | 'debris_rich_belt'
  | 'white_dwarf_companion'
  | 'millisecond_pulsar_companion'
  | 'supernova_progenitor';

export interface StellarProfileInput {
  catalog_id: string;
  spectral_type: DysonBatch['spectral_type'];
  local_pos_vec3?: readonly [number, number, number];
  progenitor_unstable?: boolean;
}

export interface StellarSystemProfile {
  spectral_type: DysonBatch['spectral_type'];
  teff_k: number;
  mass_solar: number;
  luminosity_solar: number;
  radius_solar: number;
  hz_inner_au: number;
  hz_outer_au: number;
  snow_line_au: number;
  tidal_lock_au: number;
  hz_tidally_locked: boolean;
  peculiarity: StellarPeculiarity;
}

const TEFF_BY_SPECTRAL: Record<DysonBatch['spectral_type'], number> = {
  O: 38_000,
  B: 16_000,
  A: 8_600,
  F: 6_600,
  G: 5_780,
  K: 4_600,
  M: 3_200,
};

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Computes self-consistent astrophysical parameters for a catalog star:
 * - Stefan-Boltzmann stellar radius R/R_sun = sqrt(L/L_sun) * (5780 / T_eff)^2
 * - Kopparapu (2013) conservative habitable zone [0.95, 1.67] * sqrt(L) AU
 * - Protoplanetary water-ice snow line r_snow = 2.70 * sqrt(L) AU
 * - Peale (1977) ~4.5 Gyr tidal-locking radius r_lock = 0.45 * M^(1/3) AU
 * - Deterministic astrophysical peculiarity class (flare M-dwarf, debris disk, WD/MSP binary, SN progenitor).
 */
export function stellarSystemProfile(star: StellarProfileInput): StellarSystemProfile {
  const type = star.spectral_type;
  const teff_k = TEFF_BY_SPECTRAL[type];
  const mass_solar = stellarMass(type);
  const luminosity_solar = stellarLuminosity(type);
  const sqrtL = Math.sqrt(luminosity_solar);
  const radius_solar = Number((sqrtL * (5_780 / teff_k) ** 2).toFixed(2));
  const hz_inner_au = Number((0.95 * sqrtL).toFixed(3));
  const hz_outer_au = Number((1.67 * sqrtL).toFixed(3));
  const snow_line_au = Number((2.7 * sqrtL).toFixed(2));
  const tidal_lock_au = Number((0.45 * Math.cbrt(mass_solar)).toFixed(3));
  const hz_tidally_locked = tidal_lock_au >= 0.5 * (hz_inner_au + hz_outer_au);

  let peculiarity: StellarPeculiarity = 'single_main_sequence';
  if (star.progenitor_unstable || type === 'O') {
    peculiarity = 'supernova_progenitor';
  } else if (star.catalog_id !== 'A') {
    const posKey = star.local_pos_vec3
      ? `${star.local_pos_vec3[0].toFixed(2)},${star.local_pos_vec3[1].toFixed(2)},${star.local_pos_vec3[2].toFixed(2)}`
      : '';
    // Realistic Milky Way stellar demographics: MSP companions are extreme rarities (~5e-4 of field systems),
    // evolved white-dwarf companions ~6%, flare-active M/K dwarfs common, and dusty debris belts ~12%.
    const roll = (fnv1a(`stellar-peculiarity:${star.catalog_id}:${type}:${posKey}`) % 100_000) / 100_000;
    if (roll < 0.0005) {
      peculiarity = 'millisecond_pulsar_companion';
    } else if (roll < 0.065) {
      peculiarity = 'white_dwarf_companion';
    } else if (type === 'M' && roll < 0.56) {
      peculiarity = 'flare_active_dwarf';
    } else if (type === 'K' && roll < 0.28) {
      peculiarity = 'flare_active_dwarf';
    } else if (roll < 0.19) {
      peculiarity = 'debris_rich_belt';
    }
  } else if (type === 'M') {
    peculiarity = 'flare_active_dwarf';
  }

  return {
    spectral_type: type,
    teff_k,
    mass_solar,
    luminosity_solar,
    radius_solar,
    hz_inner_au,
    hz_outer_au,
    snow_line_au,
    tidal_lock_au,
    hz_tidally_locked,
    peculiarity,
  };
}

export interface SurveySystemDividends {
  analyzed_count: number;
  /** Multiplicative photometry station SNR gain (1.00 when no survey sites analyzed). */
  observatory_snr_mult: number;
  has_biosignature_baseline: boolean;
  has_ancient_ruin: boolean;
  has_astrometric_companion: boolean;
}

/**
 * Derives passive scientific calibration dividends at `nodeId` from completed
 * `survey_journal` entries and the host star's astrophysical peculiarity, without
 * mutating simulation RNG or evolution growth streams.
 */
export function surveySystemDividends(
  journal: readonly SurveyFinding[],
  nodeId: string,
  star?: StellarProfileInput,
): SurveySystemDividends {
  const entries = journal.filter((item) => item.node_id === nodeId);
  if (entries.length === 0) {
    return {
      analyzed_count: 0,
      observatory_snr_mult: 1,
      has_biosignature_baseline: false,
      has_ancient_ruin: false,
      has_astrometric_companion: false,
    };
  }
  let bonus = 0;
  let has_biosignature_baseline = false;
  let has_ancient_ruin = false;

  for (const rec of entries) {
    const isRuin = rec.edition?.ancient_ruin === true || rec.finding === 'ancient_array';
    if (isRuin) {
      has_ancient_ruin = true;
      bonus += 0.2;
      continue;
    }
    if (rec.site === 'dry_basin') {
      bonus += 0.08;
    } else if (rec.site === 'ice_ocean') {
      has_biosignature_baseline = true;
      bonus += 0.07;
    } else if (rec.site === 'debris_belt') {
      bonus += 0.05;
    } else {
      bonus += 0.05;
    }
  }

  const profile = star ? stellarSystemProfile(star) : undefined;
  const has_astrometric_companion =
    profile?.peculiarity === 'millisecond_pulsar_companion' ||
    profile?.peculiarity === 'white_dwarf_companion';
  if (has_astrometric_companion) {
    bonus += 0.12;
  }

  return {
    analyzed_count: entries.length,
    observatory_snr_mult: Number((1 + Math.min(0.6, bonus)).toFixed(3)),
    has_biosignature_baseline,
    has_ancient_ruin,
    has_astrometric_companion,
  };
}
