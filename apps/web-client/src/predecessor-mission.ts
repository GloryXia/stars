import {
  stellarLuminosity,
  type CatalogStar,
  type Exposure,
  type PublicCatalog,
} from '@stars/contracts';

function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

function uniform(rng: { rng_state: number }): number {
  let t = (rng.rng_state = (rng.rng_state + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export type PredecessorTruthKind = 'periodic_transit' | 'dust_aperiodic';
export type PredecessorDecision =
  | { kind: 'predict_window'; center_year: number }
  | { kind: 'insufficient_evidence_dust' };

export interface PredecessorScenario {
  seed: string;
  target: CatalogStar;
  distance_ly: number;
  archive_end_year: number;
  horizon_end_year: number;
  window_half_width_yr: number;
  baseline_flux: number;
  sigma: number;
  truth_kind: PredecessorTruthKind;
  dip1_year: number;
  dip2_year: number;
  apparent_interval_yr: number;
  expected_third_year: number;
  archive_samples: Exposure[];
  followup_samples: Exposure[];
}

export interface PredecessorEvaluation {
  outcome: 'transit_confirmed' | 'dust_falsified_correctly' | 'dust_false_positive_caught' | 'window_missed';
  accurate: boolean;
  bonus_info_points: number;
  error_years: number | null;
  window_start_year: number | null;
  window_end_year: number | null;
  revealed_samples: Exposure[];
}

export const PREDECESSOR_ARCHIVE_END_YR = 2.4;
export const PREDECESSOR_HORIZON_END_YR = 3.65;
export const PREDECESSOR_WINDOW_HALF_YR = 0.11;

function gaussian(rng: { rng_state: number }): number {
  const u1 = Math.max(1e-12, uniform(rng));
  const u2 = uniform(rng);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function symmetricTransitProfile(t: number, center: number, halfDuration: number, depth: number): number {
  const dt = Math.abs(t - center);
  if (dt >= halfDuration) return 1;
  const flatHalf = halfDuration * 0.52;
  if (dt <= flatHalf) return 1 - depth;
  const u = (halfDuration - dt) / Math.max(1e-6, halfDuration - flatHalf);
  const smooth = u * u * (3 - 2 * u);
  return 1 - depth * smooth;
}

function cometaryDustProfile(
  t: number,
  peak: number,
  ingressWidth: number,
  egressTailWidth: number,
  depth: number,
): number {
  const dt = t - peak;
  if (dt < 0) {
    const a = -dt;
    if (a >= ingressWidth) return 1;
    const u = 1 - a / ingressWidth;
    return 1 - depth * (u * u);
  }
  if (dt >= egressTailWidth) return 1;
  const u = 1 - dt / egressTailWidth;
  return 1 - depth * (u ** 1.75);
}

export function pickPredecessorTarget(catalog: PublicCatalog, coreId = 'A'): CatalogStar | undefined {
  const core = catalog.find(s => s.catalog_id === coreId) ?? catalog[0];
  const origin = core?.local_pos_vec3 ?? [0, 0, 0];
  const candidates = catalog
    .filter(s => s.catalog_id !== (core?.catalog_id ?? coreId))
    .map(star => ({
      star,
      dist: Math.hypot(
        star.local_pos_vec3[0] - origin[0],
        star.local_pos_vec3[1] - origin[1],
        star.local_pos_vec3[2] - origin[2],
      ),
    }))
    .sort((a, b) => a.dist - b.dist);
  return candidates[0]?.star;
}

export function buildPredecessorScenario(seed: string, catalog: PublicCatalog, coreId = 'A'): PredecessorScenario | undefined {
  const target = pickPredecessorTarget(catalog, coreId);
  if (!target) return undefined;
  const core = catalog.find(s => s.catalog_id === coreId) ?? catalog[0]!;
  const distance_ly = Math.max(
    0.5,
    Math.hypot(
      target.local_pos_vec3[0] - core.local_pos_vec3[0],
      target.local_pos_vec3[1] - core.local_pos_vec3[1],
      target.local_pos_vec3[2] - core.local_pos_vec3[2],
    ),
  );

  const rng = { rng_state: hashSeed(JSON.stringify(['predecessor-archive-v1', seed, target.catalog_id])) };
  const truth_kind: PredecessorTruthKind = uniform(rng) < 0.72 ? 'periodic_transit' : 'dust_aperiodic';

  const lum = stellarLuminosity(target.spectral_type);
  const nominal = lum / (distance_ly * distance_ly);
  const baseline_flux = nominal * (0.92 + 0.16 * uniform(rng));
  const sigma = baseline_flux * 0.0022;

  let dip1_year: number;
  let dip2_year: number;
  let apparent_interval_yr: number;
  let expected_third_year: number;
  let fluxMultiplierAt: (sampleYr: number) => number;

  if (truth_kind === 'periodic_transit') {
    const period = 0.92 + 0.22 * uniform(rng); // [0.92, 1.14] yr
    const minDip1 = Math.max(0.48, 2.60 - 2 * period);
    const maxDip1 = 2.20 - period;
    dip1_year = minDip1 + (maxDip1 - minDip1) * uniform(rng);
    dip2_year = dip1_year + period;
    apparent_interval_yr = period;
    expected_third_year = dip1_year + 2 * period;
    const depth = 0.016 + 0.008 * uniform(rng); // 1.6% - 2.4% symmetric transit dip
    const halfDur = 0.055;
    fluxMultiplierAt = (t: number) => {
      let mult = 1;
      for (let k = 0; k <= 3; k++) {
        mult = Math.min(mult, symmetricTransitProfile(t, dip1_year + k * period, halfDur, depth));
      }
      return mult;
    };
  } else {
    apparent_interval_yr = 0.94 + 0.20 * uniform(rng);
    const minDip1 = Math.max(0.48, 2.60 - 2 * apparent_interval_yr);
    const maxDip1 = 2.16 - apparent_interval_yr;
    dip1_year = minDip1 + (maxDip1 - minDip1) * uniform(rng);
    dip2_year = dip1_year + apparent_interval_yr;
    expected_third_year = dip2_year + apparent_interval_yr;
    const depth1 = 0.027 + 0.006 * uniform(rng);
    const depth2 = 0.013 + 0.004 * uniform(rng); // Unequal depth + asymmetric egress tail!
    const lateDriftClump = Math.min(PREDECESSOR_HORIZON_END_YR - 0.14, expected_third_year + 0.34);
    fluxMultiplierAt = (t: number) =>
      cometaryDustProfile(t, dip1_year, 0.04, 0.15, depth1) *
      cometaryDustProfile(t, dip2_year, 0.045, 0.17, depth2) *
      cometaryDustProfile(t, lateDriftClump, 0.05, 0.16, 0.011);
  }

  // Generate 34 archival exposures in [0.08, 2.40] ensuring dense enough coverage across both archival events
  const archiveTimes = new Set<number>();
  for (let i = 0; i < 26; i++) {
    archiveTimes.add(Number((0.08 + (i * (PREDECESSOR_ARCHIVE_END_YR - 0.08)) / 25).toFixed(4)));
  }
  for (const offset of [-0.04, -0.015, 0.005, 0.035, 0.08]) {
    const t1 = Number((dip1_year + offset).toFixed(4));
    const t2 = Number((dip2_year + offset).toFixed(4));
    if (t1 >= 0.06 && t1 <= PREDECESSOR_ARCHIVE_END_YR) archiveTimes.add(t1);
    if (t2 >= 0.06 && t2 <= PREDECESSOR_ARCHIVE_END_YR) archiveTimes.add(t2);
  }

  const makeExposure = (sampleYr: number): Exposure => {
    const clean = baseline_flux * fluxMultiplierAt(sampleYr);
    const noisy = Math.max(sigma * 0.2, clean + sigma * 0.75 * gaussian(rng));
    return {
      target: target.catalog_id,
      station: core.catalog_id,
      sample_year: sampleYr,
      source_year: Number((sampleYr - distance_ly).toFixed(6)),
      received_year: sampleYr,
      optical: noisy,
      sigma,
    };
  };

  const archive_samples = [...archiveTimes].sort((a, b) => a - b).map(makeExposure);

  // Follow-up exposures covering [2.44, 3.64] including dense points around expected_third_year
  const followupTimes = new Set<number>();
  for (let i = 0; i < 18; i++) {
    followupTimes.add(Number((2.45 + (i * (PREDECESSOR_HORIZON_END_YR - 2.46)) / 17).toFixed(4)));
  }
  for (const offset of [-0.045, -0.018, 0, 0.018, 0.045]) {
    const t3 = Number((expected_third_year + offset).toFixed(4));
    if (t3 > PREDECESSOR_ARCHIVE_END_YR && t3 <= PREDECESSOR_HORIZON_END_YR) followupTimes.add(t3);
  }
  const followup_samples = [...followupTimes].sort((a, b) => a - b).map(makeExposure);

  return {
    seed,
    target,
    distance_ly,
    archive_end_year: PREDECESSOR_ARCHIVE_END_YR,
    horizon_end_year: PREDECESSOR_HORIZON_END_YR,
    window_half_width_yr: PREDECESSOR_WINDOW_HALF_YR,
    baseline_flux,
    sigma,
    truth_kind,
    dip1_year,
    dip2_year,
    apparent_interval_yr,
    expected_third_year,
    archive_samples,
    followup_samples,
  };
}

export function evaluatePredecessorDecision(
  scenario: PredecessorScenario,
  decision: PredecessorDecision,
): PredecessorEvaluation {
  if (decision.kind === 'insufficient_evidence_dust') {
    if (scenario.truth_kind === 'dust_aperiodic') {
      return {
        outcome: 'dust_falsified_correctly',
        accurate: true,
        bonus_info_points: 3.5,
        error_years: null,
        window_start_year: null,
        window_end_year: null,
        revealed_samples: scenario.followup_samples,
      };
    }
    return {
      outcome: 'window_missed',
      accurate: false,
      bonus_info_points: 1.5,
      error_years: null,
      window_start_year: null,
      window_end_year: null,
      revealed_samples: scenario.followup_samples,
    };
  }

  const clampedCenter = Math.max(
    scenario.archive_end_year + scenario.window_half_width_yr,
    Math.min(scenario.horizon_end_year - scenario.window_half_width_yr, decision.center_year),
  );
  const window_start_year = Number((clampedCenter - scenario.window_half_width_yr).toFixed(3));
  const window_end_year = Number((clampedCenter + scenario.window_half_width_yr).toFixed(3));

  if (scenario.truth_kind === 'dust_aperiodic') {
    return {
      outcome: 'dust_false_positive_caught',
      accurate: false,
      bonus_info_points: 2.0,
      error_years: null,
      window_start_year,
      window_end_year,
      revealed_samples: scenario.followup_samples,
    };
  }

  const error_years = Math.abs(clampedCenter - scenario.expected_third_year);
  const hit = error_years <= scenario.window_half_width_yr;
  return {
    outcome: hit ? 'transit_confirmed' : 'window_missed',
    accurate: hit,
    bonus_info_points: hit ? 3.5 : 1.5,
    error_years: Number(error_years.toFixed(3)),
    window_start_year,
    window_end_year,
    revealed_samples: scenario.followup_samples,
  };
}
