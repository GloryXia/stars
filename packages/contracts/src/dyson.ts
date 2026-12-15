import { z } from 'zod';

const positive = z.number().finite().positive();
const angle = z.number().finite().min(0).max(360);
const latitude = z.number().finite().min(-90).max(90);
const epoch = z.number().finite().nonnegative();
export const dysonPlanSchema = z
  .object({
    mass_t: positive.min(0.1).max(1000),
    radius_au: positive.min(0.25).max(8),
    pole_lon: angle,
    pole_lat: latitude,
    phase_deg: angle,
    layout: z.enum(['ring', 'clump', 'pair']),
    radiator_share: positive.min(0.01).max(0.99),
    temperature_k: positive.min(40).max(600),
    vent_lon: angle,
    vent_lat: latitude,
  })
  .strict();
export type DysonPlan = z.infer<typeof dysonPlanSchema>;
const spectral = z.enum(['O', 'B', 'A', 'F', 'G', 'K', 'M']);
export const dysonOrderSchema = z
  .object({
    plan: dysonPlanSchema,
    host: z.string(),
    spectral_type: spectral,
    replace_index: z.number().int().nonnegative().optional(),
  })
  .strict();
export const dysonBatchSchema = dysonOrderSchema.extend({
  online_year: epoch,
  end_year: epoch.optional(),
  passive_ruin: z.boolean().optional(),
});
export type DysonBatch = z.infer<typeof dysonBatchSchema>;
export const HOURS_PER_SIM_YEAR = 365.25 * 24;
export const exposureSchema = z
  .object({
    target: z.string(),
    station: z.string(),
    sample_year: epoch,
    source_year: z.number().finite(),
    received_year: epoch,
    optical: z.number().finite(),
    sigma: positive,
    infrared: z.number().finite().optional(),
    ir_sigma: positive.optional(),
    ir_band: z.enum(['mid', 'far']).optional(),
    spectrum: z
      .object({ oxygen_ppm: z.number().finite(), water_ppm: z.number().finite(), sigma_ppm: positive })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type Exposure = z.infer<typeof exposureSchema>;
export const campaignPlanSchema = z
  .object({
    station: z.string().min(1).max(128),
    target: z.string().min(1).max(128),
    interval_years: positive.min(1 / HOURS_PER_SIM_YEAR).max(100),
    first_sample_years: positive
      .min(1 / HOURS_PER_SIM_YEAR)
      .max(100)
      .optional(),
    count: z.number().int().min(1).max(96),
    band: z.enum(['optical', 'mid', 'far', 'spectrum']),
  })
  .strict();
export const galacticStarTierSchema = z.enum(['local', 'mid', 'galactic']);
export type GalacticStarTier = z.infer<typeof galacticStarTierSchema>;
export const galacticAnomalyClueSchema = z.enum([
  'optical_dip',
  'ir_excess',
  'transit_candidate',
  'luminous_variable',
]);
export type GalacticAnomalyClue = z.infer<typeof galacticAnomalyClueSchema>;
export const galacticStarCandidateSchema = z
  .object({
    catalog_id: z.string().min(1).max(64),
    label: z.string().min(1).max(96),
    spectral_type: spectral,
    distance_ly: positive,
    sector_id: z.string().min(1).max(32),
    tier: galacticStarTierSchema,
    clue: galacticAnomalyClueSchema,
  })
  .strict();
export type GalacticStarCandidate = z.infer<typeof galacticStarCandidateSchema>;
export const galacticSurveySchema = z
  .object({
    obs_level: z.number().int().min(1).max(4),
    survey_radius_ly: positive,
    sectors_in_range: z.number().int().positive(),
    screened_stars_est: z.number().int().nonnegative(),
    narrow_fov_min_deg2: positive,
    candidates: z.array(galacticStarCandidateSchema).max(24),
  })
  .strict();
export type GalacticSurvey = z.infer<typeof galacticSurveySchema>;
export const photometryClassificationKindSchema = z.enum([
  'exoplanet_biosphere',
  'circumstellar_dust',
  'stellar_variable',
  'artificial_swarm',
]);
export type PhotometryClassificationKind = z.infer<typeof photometryClassificationKindSchema>;

export const photometryVerdictRecordSchema = z
  .object({
    classification: photometryClassificationKindSchema,
    accurate: z.boolean(),
    resolved_year: epoch,
    sample_count_at_submit: z.number().int().nonnegative(),
    reward_points: epoch,
  })
  .strict();
export type PhotometryVerdictRecord = z.infer<typeof photometryVerdictRecordSchema>;

export const tentativeAnomalyStatusSchema = z.enum([
  'tentative_biosignature',
  'tentative_periodic_dip',
  'tentative_ir_excess',
]);
export type TentativeAnomalyStatus = z.infer<typeof tentativeAnomalyStatusSchema>;

export const dysonViewSchema = z
  .object({
    fields: z.array(z.object({
      catalog_id: z.string(),
      label: z.string(),
      local_pos_vec3: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
    }).strict()).optional(),
    galactic_survey: galacticSurveySchema.optional(),
    batches: z.array(dysonBatchSchema),
    power: epoch,
    /** Physical intercepted stellar luminosity in watts (capture * L_star * L_sun). */
    intercepted_w: epoch.optional(),
    stations: z.array(z.string()),
    samples: z.array(exposureSchema),
    campaign: campaignPlanSchema.extend({ remaining: z.number().int(), finishes_year: epoch }).nullable(),
    tentative_targets: z.record(tentativeAnomalyStatusSchema).optional(),
    classifications: z.record(photometryVerdictRecordSchema).optional(),
  })
  .strict();

type Vec = readonly [number, number, number];
const rad = Math.PI / 180;
function axis(lon: number, lat: number): Vec {
  const longitude = (lon % 360) * rad;
  return [Math.cos(lat * rad) * Math.cos(longitude), Math.cos(lat * rad) * Math.sin(longitude), Math.sin(lat * rad)];
}
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Representative main-sequence mass and luminosity, in solar units.
const stars = {
  O: [25, 80000],
  B: [5, 600],
  A: [2, 16],
  F: [1.3, 3],
  G: [1, 1],
  K: [0.8, 0.4],
  M: [0.4, 0.04],
} as const;
export const GRID_UNITS_PER_SOLAR_LUMINOSITY = 100;
export const SOLAR_LUMINOSITY_W = 3.828e26;
export const AU_M = 149_597_870_700;
export const STEFAN_BOLTZMANN = 5.670374419e-8;
export const stellarMass = (type: DysonBatch['spectral_type']) => stars[type][0];
export const stellarLuminosity = (type: DysonBatch['spectral_type']) => stars[type][1];
export const orbitalPeriod = (plan: DysonPlan, type: DysonBatch['spectral_type']) =>
  Math.sqrt(plan.radius_au ** 3 / stellarMass(type));

/** Passive radiative equilibrium and radiator floor at circular orbit (radiusAu, spectralType). */
export function orbitalThermalBounds(radiusAu: number, type: DysonBatch['spectral_type']) {
  const lum = stellarLuminosity(type);
  const rM = radiusAu * AU_M;
  const irradiance_w_m2 = (lum * SOLAR_LUMINOSITY_W) / (4 * Math.PI * rM * rM);
  const t_bb_k = (irradiance_w_m2 / (4 * STEFAN_BOLTZMANN)) ** 0.25;
  const t_flat_1side_k = (irradiance_w_m2 / STEFAN_BOLTZMANN) ** 0.25;
  // Minimum orbit keeping spherical blackbody below ~1,200 K structural limit, clamped to UI floor 0.25 AU.
  const min_orbit_au = Math.max(0.25, Number((Math.sqrt(lum) * (278.3 / 1200) ** 2).toFixed(3)));
  // Multi-layer sunshield passive radiator floor: ~45% of local spherical blackbody equilibrium, floor 40 K.
  const min_radiator_k = Math.max(40, Math.round(0.45 * t_bb_k));
  return { irradiance_w_m2, t_bb_k, t_flat_1side_k, min_orbit_au, min_radiator_k };
}

export function radiatorAreaRatio(irradianceWPerM2: number, temperatureK: number) {
  return irradianceWPerM2 / (STEFAN_BOLTZMANN * temperatureK ** 4);
}

// Each tonne represents an orbital fabrication/receiver kit. Active power collection is
// limited by either collector solid-angle or Stefan–Boltzmann radiator rejection (~1361 W/m^2 vs 459 W/m^2 at 1 AU, 300 K);
// unpowered passive ruins retain their physical optical collector cross-section without active heat-pump throttling.
function batchArea({ plan: p, spectral_type, passive_ruin }: DysonBatch) {
  const panels = (p.mass_t * (1 - p.radiator_share)) / (20 * p.radius_au ** 2);
  if (passive_ruin) return panels;
  const cooling =
    (((p.mass_t * p.radiator_share) / 12) * (p.temperature_k / 300) ** 4) / stellarLuminosity(spectral_type);
  return Math.min(panels, cooling);
}
const beltHeight = 0.2;
const arcWidth = 0.12; // Half width in turns of a triangular clump.
const azimuthMean = (p: DysonPlan) => (p.layout === 'ring' ? 1 : p.layout === 'pair' ? 2 * arcWidth : arcWidth);
function strength(b: DysonBatch) {
  // Normalize the angular shape so relocating the same panels within a belt
  // conserves captured power in the dilute limit.
  return (batchArea(b) * 0.015) / ((beltHeight / 2) * azimuthMean(b.plan));
}
// Equal-solid-angle quadrature. The power grid takes orbital mean output, while
// the telescope samples instantaneous transits. Inner orbits intercept light first.
const skyDirections: Vec[] = Array.from({ length: 256 }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / 256,
    az = i * Math.PI * (3 - Math.sqrt(5)),
    r = Math.sqrt(1 - z * z);
  return [r * Math.cos(az), r * Math.sin(az), z];
});
const COORBITAL_PHASE_SAMPLES = 128;

function batchArc(p: DysonPlan, turn: number) {
  return p.layout === 'ring' ? 1 : triangularArc(turn) + (p.layout === 'pair' ? triangularArc(turn - 0.5) : 0);
}

function harvest(batches: readonly DysonBatch[]) {
  const shares = new Map<DysonBatch, number>();
  const transmission = new Float64Array(skyDirections.length).fill(1);
  // Group co-rotating batches sharing the exact same orbital radius and orbital plane
  // so phase-locked overlapping clumps properly self-shadow instead of multiplying independently.
  const groups = new Map<string, DysonBatch[]>();
  for (const b of batches) {
    const key = `${b.plan.radius_au}:${b.plan.pole_lon % 360}:${b.plan.pole_lat}`;
    const list = groups.get(key);
    if (list) list.push(b);
    else groups.set(key, [b]);
  }
  const orderedGroups = [...groups.values()].sort((a, b) => a[0]!.plan.radius_au - b[0]!.plan.radius_au);

  for (const group of orderedGroups) {
    if (group.length === 1) {
      const b = group[0]!;
      const p = b.plan,
        normal = axis(p.pole_lon, p.pole_lat),
        depth = strength(b);
      let absorbed = 0;
      for (const [i, sight] of skyDirections.entries()) {
        const tau = depth * Math.max(0, 1 - Math.abs(dot(normal, sight)) / beltHeight);
        if (tau === 0) continue;
        // Average 1-exp(-tau*shape) over a triangular arc, including empty phase.
        const arcMean = tau < 1e-5 ? tau / 2 - (tau * tau) / 6 : 1 + Math.expm1(-tau) / tau;
        const fraction = p.layout === 'ring' ? -Math.expm1(-tau) : 2 * azimuthMean(p) * arcMean;
        const intercepted = transmission[i]! * fraction;
        transmission[i] = transmission[i]! - intercepted;
        absorbed += intercepted;
      }
      shares.set(b, absorbed / transmission.length);
      continue;
    }

    const p0 = group[0]!.plan;
    const normal = axis(p0.pole_lon, p0.pole_lat);
    const meta = group.map((b) => ({
      batch: b,
      depth: strength(b),
      phaseOffset: b.plan.phase_deg / 360 - b.online_year / orbitalPeriod(b.plan, b.spectral_type),
      absorbed: 0,
    }));
    const localTaus = new Float64Array(meta.length);

    for (const [i, sight] of skyDirections.entries()) {
      const belt = Math.max(0, 1 - Math.abs(dot(normal, sight)) / beltHeight);
      if (belt === 0) continue;
      const incoming = transmission[i]!;
      let groupAbsSum = 0;
      for (let k = 0; k < COORBITAL_PHASE_SAMPLES; k++) {
        const u = (k + 0.5) / COORBITAL_PHASE_SAMPLES;
        let tauTotal = 0;
        for (let m = 0; m < meta.length; m++) {
          const item = meta[m]!;
          const t = item.depth * belt * batchArc(item.batch.plan, u - item.phaseOffset);
          localTaus[m] = t;
          tauTotal += t;
        }
        if (tauTotal <= 0) continue;
        const absK = -Math.expm1(-tauTotal);
        groupAbsSum += absK;
        const weight = (incoming * absK) / (tauTotal * COORBITAL_PHASE_SAMPLES);
        for (let m = 0; m < meta.length; m++) {
          meta[m]!.absorbed += localTaus[m]! * weight;
        }
      }
      transmission[i] = incoming * (1 - groupAbsSum / COORBITAL_PHASE_SAMPLES);
    }

    for (const item of meta) {
      shares.set(item.batch, item.absorbed / transmission.length);
    }
  }
  return shares;
}
export function swarmOutput(batches: readonly DysonBatch[]) {
  const capture = [...harvest(batches).values()].reduce((sum, v) => sum + v, 0);
  const lumSolar = batches[0] ? stellarLuminosity(batches[0].spectral_type) : 0;
  return {
    capture,
    power: capture * GRID_UNITS_PER_SOLAR_LUMINOSITY * lumSolar,
    /** True physical stellar power intercepted by the swarm, in watts (L_sun = 3.828e26 W). */
    power_w: capture * lumSolar * SOLAR_LUMINOSITY_W,
  };
}

/** Representative ultra-thin statite collector + structural frame areal density: 50 g/m^2 = 50 t/km^2. */
export const STATITE_AREAL_DENSITY_T_PER_KM2 = 50;

/**
 * Physical bridge from launched seed-fabrication kits (`mass_t`) to in-situ asteroid-mined
 * orbital collector area (`km^2`), total orbital structure mass (`Mt`), and intercepted stellar power (`W`).
 */
export function orbitalSwarmLedger(batches: readonly DysonBatch[]) {
  const shares = harvest(batches);
  let seed_kits_t = 0;
  let collector_area_km2 = 0;
  let insitu_mass_mt = 0;
  let capture = 0;
  for (const b of batches) {
    const share = shares.get(b) ?? 0;
    capture += share;
    seed_kits_t += b.plan.mass_t;
    if (share <= 0) continue;
    const rKm = (b.plan.radius_au * AU_M) / 1_000;
    const batchAreaKm2 = 4 * Math.PI * rKm * rKm * share;
    collector_area_km2 += batchAreaKm2;
    const structuralMult = 1 / Math.max(0.05, 1 - b.plan.radiator_share);
    insitu_mass_mt += (batchAreaKm2 * STATITE_AREAL_DENSITY_T_PER_KM2 * structuralMult) / 1e6;
  }
  const lumSolar = batches[0] ? stellarLuminosity(batches[0].spectral_type) : 0;
  const intercepted_w = capture * lumSolar * SOLAR_LUMINOSITY_W;
  return {
    seed_kits_t,
    capture,
    collector_area_km2,
    insitu_mass_mt,
    grid_power_units: capture * GRID_UNITS_PER_SOLAR_LUMINOSITY * lumSolar,
    intercepted_w,
    orbital_k: kardashevFromWatts(intercepted_w),
  };
}

/** Gough (1981) main-sequence luminosity evolution & habitable-zone drift for a host star at ageGyr. */
export function mainSequenceEvolution(type: DysonBatch['spectral_type'], ageGyr: number) {
  const mass = stellarMass(type);
  // Fully convective low-mass M dwarfs (< 0.5 M_sun) mix hydrogen throughout the star, extending MS lifetime well beyond M^-2.5.
  const ms_lifetime_gyr =
    mass < 0.5 ? Number((22 * mass ** -2.3).toFixed(4)) : Number((10 * mass ** -2.5).toFixed(4));
  const rawFraction = Math.max(0, ageGyr) / Math.max(1e-4, ms_lifetime_gyr);
  const clampedU = Math.min(0.96, rawFraction);
  // Calibrated to Gough (1981): f_L = 0.714 at ZAMS (u=0), 1.000 at Solar reference (u=0.46), ~1.74 near MS turnoff.
  const luminosity_multiplier = 1 / (1 + 0.4 * (1 - clampedU / 0.46));
  const hz_shift_ratio = Math.sqrt(luminosity_multiplier);
  const temp_shift_k = 288 * (luminosity_multiplier ** 0.25 - 1);
  return {
    ms_lifetime_gyr,
    age_fraction: Math.min(1, rawFraction),
    luminosity_multiplier,
    hz_shift_ratio,
    temp_shift_k,
    late_ms_warning: rawFraction >= 0.78,
  };
}

/** Kardashev scale index K = (log10(P_W) - 6) / 10 for a given physical power in watts. */
export function kardashevFromWatts(powerW: number): number | null {
  return powerW > 0 ? (Math.log10(powerW) - 6) / 10 : null;
}
function triangularArc(turns: number) {
  return Math.max(0, 1 - Math.abs(turns - Math.round(turns)) / arcWidth);
}
export function directionalSignature(active: readonly DysonBatch[], direction: Vec) {
  const captured = harvest(active);
  return (year: number) => {
    let optical = 1,
      mid = 0,
      far = 0;
    for (const b of active) {
      const p = b.plan;
      const pole = axis(p.pole_lon, p.pole_lat);
      const belt = Math.max(0, 1 - Math.abs(dot(pole, direction)) / beltHeight);
      const along = axis(p.pole_lon + 90, 0);
      const across = axis(p.pole_lon + 180, 90 - p.pole_lat);
      const az = Math.atan2(dot(direction, across), dot(direction, along)) / (2 * Math.PI);
      const turn = az - p.phase_deg / 360 - (year - b.online_year) / orbitalPeriod(p, b.spectral_type);
      const arcs =
        p.layout === 'ring' ? 1 : triangularArc(turn) + (p.layout === 'pair' ? triangularArc(turn - 0.5) : 0);
      optical *= Math.exp(-strength(b) * belt * arcs);
      // Active radiators emit via one aimed Lambertian face + diffuse background (sky average = 1);
      // unpowered passive tumbling ruins radiate isotropically across 4*pi steradians.
      const heat = b.passive_ruin
        ? captured.get(b)!
        : captured.get(b)! * (0.2 + 3.2 * Math.max(0, dot(direction, axis(p.vent_lon, p.vent_lat))));
      const peak = 2898 / p.temperature_k;
      const response = (microns: number) => Math.exp(-0.5 * (Math.log(peak / microns) / 0.65) ** 2);
      mid += heat * response(12);
      far += heat * response(70);
    }
    return { optical, mid, far };
  };
}
export function swarmSignature(batches: readonly DysonBatch[], direction: Vec, year: number) {
  const active = batches.filter((b) => year >= b.online_year && (b.end_year === undefined || year < b.end_year));
  return directionalSignature(active, direction)(year);
}

export interface SwarmThermalExposure {
  dominant_peak_um: number | null;
  ecliptic_mid_ir: number;
  mean_far_ir: number;
  exposure_index: number;
  impact_perturbation_mult: number;
}

const ECLIPTIC_WATCH_DIRS: readonly Vec[] = Array.from({ length: 16 }, (_, i) => {
  const lon = (i / 16) * Math.PI * 2;
  return [Math.cos(lon), Math.sin(lon), 0] as const;
});

/**
 * Evaluates directional 12-micron mid-IR vs. 70-micron far-IR waste-heat exposure.
 * Hot inner-orbit radiators vented along the ecliptic plane (|vent_lat| ~ 0) produce strong
 * 12-um thermal contrast and radiation-pressure / sentinel perturbation; outer-orbit cold
 * radiators (T <= 150 K, shifting Wien peak toward 70 um) and polar venting (|vent_lat| >= 65 deg)
 * suppress mid-IR exposure by > 85%.
 */
export function swarmThermalExposure(
  batches: readonly DysonBatch[],
  watchDirections: readonly Vec[] = ECLIPTIC_WATCH_DIRS,
): SwarmThermalExposure {
  if (!batches.length) {
    return {
      dominant_peak_um: null,
      ecliptic_mid_ir: 0,
      mean_far_ir: 0,
      exposure_index: 0,
      impact_perturbation_mult: 1,
    };
  }
  const captured = harvest(batches);
  let totalCap = 0;
  let weightedPeak = 0;
  for (const b of batches) {
    const share = captured.get(b) ?? 0;
    totalCap += share;
    weightedPeak += share * (2898 / b.plan.temperature_k);
  }
  const dirs = watchDirections.length ? watchDirections : ECLIPTIC_WATCH_DIRS;
  let sumMid = 0;
  let peakMid = 0;
  let sumFar = 0;
  for (const dir of dirs) {
    let mid = 0;
    let far = 0;
    for (const b of batches) {
      const share = captured.get(b) ?? 0;
      if (share <= 0) continue;
      const p = b.plan;
      const heat = b.passive_ruin
        ? share
        : share * (0.2 + 3.2 * Math.max(0, dot(dir, axis(p.vent_lon, p.vent_lat))));
      const peak = 2898 / p.temperature_k;
      const resp12 = Math.exp(-0.5 * (Math.log(peak / 12) / 0.65) ** 2);
      const resp70 = Math.exp(-0.5 * (Math.log(peak / 70) / 0.65) ** 2);
      mid += heat * resp12;
      far += heat * resp70;
    }
    sumMid += mid;
    peakMid = Math.max(peakMid, mid);
    sumFar += far;
  }
  const meanMid = sumMid / dirs.length;
  // Blend mean ecliptic waste heat and worst-case beamed vent lobe
  const effMid = 0.65 * meanMid + 0.35 * peakMid;
  const meanFar = sumFar / dirs.length;
  const exposure_index = Number((1 - Math.exp(-effMid / 0.014)).toFixed(4));
  const impact_perturbation_mult = Number((1 + 1.2 * exposure_index).toFixed(3));
  return {
    dominant_peak_um: totalCap > 0 ? Number((weightedPeak / totalCap).toFixed(2)) : Number((2898 / batches[0]!.plan.temperature_k).toFixed(2)),
    ecliptic_mid_ir: Number(effMid.toFixed(6)),
    mean_far_ir: Number(meanFar.toFixed(6)),
    exposure_index,
    impact_perturbation_mult,
  };
}

/**
 * Relaxes an unpowered Dyson swarm batch belonging to an extinct civilization
 * (observed after its extinction light-cone `emissionAge >= t_extinct_yr`) into a
 * passive orbital blackbody ruin:
 * - Active heat-pump cooling ceases, so radiator temperature relaxes to passive local
 *   spherical blackbody equilibrium `T_bb(r, spectral_type)` (clamped to [40, 600] K),
 *   strictly conserving physical collector cross-section (`passive_ruin: true`, with slow
 *   25,000-yr micrometeorite erosion) and radiating isotropically as tumbling foil.
 * - After >= 150 unmaintained Keplerian orbits (realistic ~0.4% stationkeeping dispersion),
 *   differential orbital shear disperses coherent `clump` / `pair` clusters into a uniform `ring` belt.
 */
export function relaxBatchToColdRuin(batch: DysonBatch, deadYears: number): DysonBatch {
  const safeDeadYr = Math.max(0, deadYears);
  const aliveArea = batchArea(batch);
  const erosion = Math.exp(-safeDeadYr / 25_000);
  const targetArea = aliveArea * erosion;
  const bounds = orbitalThermalBounds(batch.plan.radius_au, batch.spectral_type);
  const eqTempK = Math.max(40, Math.min(600, Math.round(bounds.t_bb_k)));
  const radShare = batch.plan.radiator_share;
  const mPanels = targetArea * 20 * batch.plan.radius_au ** 2;
  const totalMass = Math.max(0.1, Math.min(1000, mPanels / Math.max(0.01, 1 - radShare)));
  const effRadShare = Math.max(0.01, Math.min(0.99, 1 - mPanels / totalMass));
  const periodYr = orbitalPeriod(batch.plan, batch.spectral_type);
  const shearedToRing = safeDeadYr >= 150 * periodYr;

  return {
    ...batch,
    passive_ruin: true,
    plan: {
      ...batch.plan,
      mass_t: Number(totalMass.toFixed(3)),
      radiator_share: Number(effRadShare.toFixed(4)),
      temperature_k: eqTempK,
      layout: shearedToRing ? 'ring' : batch.plan.layout,
      vent_lon: batch.plan.pole_lon,
      vent_lat: batch.plan.pole_lat,
    },
  };
}

// Require three resolved, separated troughs and samples of recovery in between.
// Uses barycentric retarded `source_year` (Roemer light-time corrected) so multi-station photometry combines coherently.
export function measuredPeriod(samples: readonly Exposure[]) {
  if (samples.length < 7) return;
  const sorted = [...samples].sort((a, b) => a.source_year - b.source_year);
  const flux = sorted.map((s) => s.optical).sort((a, b) => a - b);
  const baseline = flux[Math.floor(flux.length * 0.75)]!;
  const troughs: Exposure[] = [];
  let low: Exposure | undefined;
  let recovered = false;
  for (const s of sorted) {
    if (baseline - s.optical > 4 * s.sigma) {
      if (recovered && (!low || s.optical < low.optical)) low = s;
    } else {
      if (low) troughs.push(low);
      low = undefined;
      recovered = true;
    }
  }
  if (troughs.length < 3) return;
  const [a, b, c] = troughs.slice(-3) as [Exposure, Exposure, Exposure];
  const first = b.source_year - a.source_year,
    second = c.source_year - b.source_year;
  if (first > 0 && Math.abs(first - second) <= 0.15 * Math.min(first, second)) return (first + second) / 2;
}

export interface FoldedExposurePoint {
  sample: Exposure;
  /** Phase in [0, 1), anchored so the deepest optical minimum sits near phase 0.50. */
  phase: number;
  relative_flux: number;
  relative_sigma: number;
}

/**
 * Fold photometry exposures by a trial period `periodYr` (in simulation years),
 * centering the deepest optical minimum at phase 0.50 and computing trough-vs-continuum SNR.
 */
export function foldExposuresByPeriod(samples: readonly Exposure[], periodYr: number): {
  baseline: number;
  anchor_source_year: number;
  trough_snr: number;
  points: FoldedExposurePoint[];
} {
  if (!samples.length || !Number.isFinite(periodYr) || periodYr <= 0) {
    return { baseline: 1, anchor_source_year: 0, trough_snr: 0, points: [] };
  }
  const sortedFlux = samples.map((s) => s.optical).sort((a, b) => a - b);
  const baseline = sortedFlux[Math.floor(sortedFlux.length * 0.75)] || 1;
  let deepest = samples[0]!;
  for (const s of samples) {
    if (s.optical < deepest.optical) deepest = s;
  }
  const anchor_source_year = deepest.source_year;
  const points: FoldedExposurePoint[] = samples.map((sample) => {
    const raw = (sample.source_year - anchor_source_year) / periodYr + 0.5;
    const phase = ((raw % 1) + 1) % 1;
    return {
      sample,
      phase,
      relative_flux: baseline > 0 ? sample.optical / baseline : 1,
      relative_sigma: baseline > 0 ? sample.sigma / baseline : 0,
    };
  });
  points.sort((a, b) => a.phase - b.phase);

  const inTrough = points.filter((p) => Math.abs(p.phase - 0.5) <= 0.08);
  const outTrough = points.filter((p) => Math.abs(p.phase - 0.5) > 0.14);
  let trough_snr = 0;
  if (inTrough.length >= 1 && outTrough.length >= 2) {
    const meanIn = inTrough.reduce((acc, p) => acc + p.relative_flux, 0) / inTrough.length;
    const meanOut = outTrough.reduce((acc, p) => acc + p.relative_flux, 0) / outTrough.length;
    const scatterOut = Math.sqrt(
      outTrough.reduce((acc, p) => acc + (p.relative_flux - meanOut) ** 2, 0) / outTrough.length +
        (inTrough.reduce((acc, p) => acc + p.relative_sigma, 0) / inTrough.length) ** 2,
    );
    trough_snr = scatterOut > 0 ? Math.max(0, (meanOut - meanIn) / scatterOut) : 0;
  }
  return { baseline, anchor_source_year, trough_snr, points };
}
