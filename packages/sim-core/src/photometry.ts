import { z } from 'zod';
import {
  anglesFromDirection,
  campaignPlanSchema,
  capabilityMultiplier,
  exposureSchema,
  measuredPeriod,
  photometryVerdictRecordSchema,
  publicCatalogSchema,
  starDistanceLy,
  seatContextSchema,
  stellarLuminosity,
  surveySystemDividends,
  swarmSignature,
  type CatalogStar,
  type DysonBatch,
  type Exposure,
  type PhotometryClassificationKind,
  type PhotometryVerdictRecord,
  type PublicCatalog,
  type TentativeAnomalyStatus,
} from '@stars/contracts';
import { unlockAchievement } from './beacon.js';
import { currentObservatoryTier, investCapability, observationPowerFraction } from './evolution.js';
import { applyRotation, sampleRotationSO3 } from './galaxy.js';
import { activeExtinctionDelta } from './hazards.js';
import {
  galacticStarSignature,
  resolveGalacticStarById,
  screenGalacticStars,
  type ResolvedGalacticStar,
} from './galactic-stars.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { planetForStar, transitDepths } from './transits.js';
import { SimError } from './errors.js';
import { discoveredStarIds, type SimulationState } from './index.js';

const clock = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const sharedFieldSchema = z
  .object({
    star: publicCatalogSchema.element,
    source: seatContextSchema,
    host: z.string(),
    frame_seed: z.string(),
  })
  .strict();
export type SharedField = z.infer<typeof sharedFieldSchema>;

export interface SharedStarlight {
  target: string;
  batches: DysonBatch[];
  source_age_offset: number;
}

export const photometrySchema = z
  .object({
    fields: z.array(sharedFieldSchema).optional(),
    fields_checked_ms: clock.optional(),
    samples: z.array(exposureSchema).max(512),
    pending: z.array(z.object({ to: z.string(), due: clock, sample: exposureSchema }).strict()),
    classifications: z.record(photometryVerdictRecordSchema).optional(),
    campaign: campaignPlanSchema
      .extend({
        core: z.string(),
        level: z.number().int().min(1).max(4),
        relay_ms: clock,
        next_ms: clock,
        step_ms: clock.positive(),
        remaining: z.number().int().positive().max(96),
        stop_ms: clock.optional(),
      })
      .nullable(),
  })
  .strict();
type Plan = z.infer<typeof campaignPlanSchema>;

/** Core star plus all actively synchronized remote stations can serve as photometry stations. */
export function photometryStations(state: SimulationState): string[] {
  const core = state.core_node_id ?? 'A';
  const activeIds = new Set(
    state.nodes
      .filter(n => {
        if (n.node_id === core) return true;
        const mode = state.coordination[n.node_id]?.mode;
        return n.last_confirmed_status === 'confirmed' && mode !== 'detached' && mode !== 'sync_pending';
      })
      .map(n => n.node_id),
  );
  activeIds.add(core);
  return [...activeIds];
}

function direction(from: CatalogStar, to: CatalogStar): [number, number, number] {
  const dist = starDistanceLy(from, to);
  const a = from.local_pos_vec3;
  const b = to.local_pos_vec3;
  return [(b[0] - a[0]) / dist, (b[1] - a[1]) / dist, (b[2] - a[2]) / dist];
}

export function unrotate(seed: string, [x, y, z]: [number, number, number]): [number, number, number] {
  const m = sampleRotationSO3(seed);
  return [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
}

function toCatalogStar(s: ResolvedGalacticStar): CatalogStar {
  return {
    catalog_id: s.catalog_id,
    label: s.label,
    local_pos_vec3: s.local_pos_vec3,
    spectral_type: s.spectral_type,
    ...(s.progenitor_unstable ? { progenitor_unstable: true } : {}),
  };
}

const requiredLevel = { optical: 1, mid: 2, far: 3, spectrum: 3 } as const;

export function startPhotometry(state: SimulationState, catalog: PublicCatalog, plan: Plan) {
  const log = state.photometry;
  if (!log) throw new SimError('OBSERVATION_UNAVAILABLE', 409);
  if (log.campaign) throw new SimError('PHOTOMETRY_BUSY', 409);
  const core = catalog.find(s => s.catalog_id === (state.core_node_id ?? 'A'))!;
  const station = catalog.find(s => s.catalog_id === plan.station);
  const lv = currentObservatoryTier(state.evolution);
  if (lv < 1) throw new SimError('OBSERVATORY_REQUIRED', 409);
  const screened =
    state.sector_env && lv >= 1
      ? screenGalacticStars(
          state.sector_env,
          lv,
          state.evolution.capability_points.information,
          state.evolution.growth?.seed ?? 'reference',
        )?.resolved.find(s => s.catalog_id === plan.target)
      : undefined;
  const localTarget = catalog.find(s => s.catalog_id === plan.target);
  if (localTarget && state.custom_catalog && !discoveredStarIds(state).has(localTarget.catalog_id)) {
    throw new SimError('TARGET_UNDISCOVERED', 409);
  }
  const target =
    localTarget ??
    log.fields?.find(f => f.star.catalog_id === plan.target)?.star ??
    (screened ? toCatalogStar(screened) : undefined);
  if (!station || !target || starDistanceLy(station, target) === 0) {
    throw new SimError('INVALID_PHOTOMETRY_TARGET', 422);
  }
  if (lv < requiredLevel[plan.band]) throw new SimError('PHOTOMETRY_BAND_LOCKED', 409);
  if (!photometryStations(state).includes(plan.station)) throw new SimError('STATION_NOT_SYNCHRONIZED', 409);
  if (station === core && observationPowerFraction(state.evolution) <= 0) {
    throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  }

  const relay = Math.ceil(starDistanceLy(core, station) * YEAR_MS);
  const step = Math.ceil(plan.interval_years * YEAR_MS);
  const first = Math.ceil((plan.first_sample_years ?? plan.interval_years) * YEAR_MS);
  const worstEnd = state.t_sim_ms + 2 * relay + first + step * (plan.count - 1) + YEAR_MS;
  if (!Number.isSafeInteger(worstEnd)) throw new SimError('TIME_OUT_OF_RANGE', 422);

  const ready = state.t_sim_ms + relay;
  log.campaign = {
    ...plan,
    core: core.catalog_id,
    relay_ms: relay,
    level: lv,
    step_ms: step,
    next_ms: ready + first,
    remaining: plan.count,
  };
}

export function stopPhotometry(state: SimulationState) {
  const log = state.photometry;
  if (!log?.campaign) throw new SimError('NO_PHOTOMETRY_CAMPAIGN', 409);
  if (!log.campaign.relay_ms) log.campaign = null;
  else log.campaign.stop_ms ??= state.t_sim_ms + log.campaign.relay_ms;
}

export function nextPhotometryTime(state: SimulationState) {
  const log = state.photometry;
  if (!log) return Infinity;
  let next = Math.min(log.campaign?.next_ms ?? Infinity, log.campaign?.stop_ms ?? Infinity);
  for (const packet of log.pending) next = Math.min(next, packet.due);
  return next;
}

// A seeded external array provides a survey target even in a single isolated seat.
export function externalArray(seed: string, catalog: PublicCatalog, target: CatalogStar): DysonBatch[] {
  const others = catalog.filter(s => s.catalog_id !== 'A');
  const rng = { rng_state: hashSeed('external-array:' + seed) };
  if (target !== others[Math.floor(uniform(rng) * others.length)]) return [];
  const phase = uniform(rng) * 360;
  const home = catalog.find(s => s.catalog_id === 'A')!;
  const sight = anglesFromDirection(direction(target, home));
  const common = { host: target.catalog_id, spectral_type: target.spectral_type, online_year: 0 };
  const plan = {
    mass_t: 18,
    radius_au: 1,
    pole_lon: (sight.theta_deg + 90) % 360,
    pole_lat: 0,
    phase_deg: phase,
    layout: 'clump' as const,
    radiator_share: 0.25,
    temperature_k: 300,
    vent_lon: sight.theta_deg,
    vent_lat: sight.phi_deg,
  };
  return [
    { ...common, plan },
    { ...common, plan: { ...plan, mass_t: 7, phase_deg: (phase + 180) % 360 } },
  ];
}

function takeSample(
  state: SimulationState,
  catalog: PublicCatalog,
  job: NonNullable<NonNullable<SimulationState['photometry']>['campaign']>,
  shared?: SharedStarlight,
): Exposure | undefined {
  const now = state.t_sim_ms;
  const seed = state.evolution.growth?.seed ?? 'reference';
  const field = state.photometry?.fields?.find(f => f.star.catalog_id === job.target);
  const galacticStar = !field ? resolveGalacticStarById(job.target, state.sector_env, seed) : undefined;
  const source =
    field?.star ??
    catalog.find(s => s.catalog_id === job.target) ??
    (galacticStar ? toCatalogStar(galacticStar) : undefined);
  if (!source || (field && shared?.target !== job.target)) return;
  const station = catalog.find(s => s.catalog_id === job.station)!;
  if (!photometryStations(state).includes(job.station)) return;
  const local = job.station === job.core;
  const power = local ? observationPowerFraction(state.evolution) : 1;
  if (!power) return;

  const distance = starDistanceLy(source, station);
  const sampleYear = now / YEAR_MS;
  const sourceYear = sampleYear - distance;
  const directionLocal = direction(source, station);
  const history = field
    ? shared!.batches
    : galacticStar
      ? []
      : [
          ...state.evolution.swarm.batches.filter(b => b.host === source.catalog_id),
          ...externalArray(seed, catalog, source),
        ];
  const sight = field
    ? applyRotation(sampleRotationSO3(field.frame_seed), unrotate(seed, directionLocal))
    : galacticStar
      ? unrotate(seed, directionLocal)
      : directionLocal;
  const emissionAge = field ? sourceYear + shared!.source_age_offset : sourceYear;
  const planet = galacticStar
    ? (galacticStar.planet ?? planetForStar('galactic-planet-v1', galacticStar.catalog_id, galacticStar.spectral_type))
    : planetForStar(field?.frame_seed ?? seed, field?.host ?? source.catalog_id, source.spectral_type);
  const transit = transitDepths(planet, source.spectral_type, sight, emissionAge);
  const radiation = galacticStar
    ? galacticStarSignature(galacticStar, emissionAge)
    : swarmSignature(history, sight, emissionAge);
  const sky = {
    rng_state: hashSeed(
      'star-photometry:' +
        (field ? field.frame_seed + ':' + field.host : galacticStar ? galacticStar.catalog_id : seed + ':' + source.catalog_id),
    ),
  };
  const luminosity = galacticStar ? galacticStar.luminosity_solar : stellarLuminosity(source.spectral_type);
  const nominal = luminosity / distance ** 2;
  const baseline = nominal * (0.8 + 0.4 * uniform(sky));
  // Sightline dust extinction: midplane sightlines suffer higher dust column than high-latitude halo sightlines,
  // and active Giant Molecular Cloud passage adds real wavelength-dependent reddening (optical > mid-IR > far-IR).
  const gmcExtraExt = activeExtinctionDelta(state.hazards, now);
  let diskPathFactor = 1;
  if (galacticStar && distance > 20 && state.sector_env) {
    const zMid = Math.abs(0.5 * (state.sector_env.z_ly + galacticStar.galactic_pos_vec3[2]));
    diskPathFactor = 0.25 + 0.75 / (1 + zMid / 750);
  }
  const opticalExt = 0.0005 * diskPathFactor + gmcExtraExt;
  const opticalFlux = baseline * Math.exp(-opticalExt * distance);
  const natural = 1 + 0.004 * Math.cos(2 * Math.PI * (emissionAge / (0.3 + uniform(sky)) + uniform(sky)));
  const lv = local ? Math.max(1, currentObservatoryTier(state.evolution)) : job.level;
  const gain = local ? capabilityMultiplier(state.evolution.capability_points.information) : 1;
  const surveyGain = surveySystemDividends(state.survey_journal, job.station, station).observatory_snr_mult;
  const apertureGain = 4 ** (lv - 1) * gain * Math.sqrt(power) * surveyGain;
  const shotSigma = (0.002 * Math.sqrt(nominal)) / apertureGain;
  // Physical galactic sky background noise floor in quadrature so ultra-faint targets drown naturally.
  const bgFloorSigma = 1e-11 / apertureGain;
  const sigma = Math.hypot(shotSigma, bgFloorSigma);
  const rng = { rng_state: hashSeed(JSON.stringify([seed, job.target, job.station, now])) };
  const noise = () => Math.sqrt(-2 * Math.log(uniform(rng))) * Math.cos(2 * Math.PI * uniform(rng));
  const continuum = opticalFlux * natural * radiation.optical * (1 - transit.optical);
  const sample: Exposure = {
    target: job.target,
    station: job.station,
    sample_year: sampleYear,
    source_year: sourceYear,
    received_year: (now + job.relay_ms) / YEAR_MS,
    optical: continuum + sigma * noise(),
    sigma,
  };
  if (job.band === 'spectrum') sample.spectrum = null;
  if (job.band === 'spectrum' && continuum > 5 * sigma) {
    const sigmaPpm = ((2 * sigma) / continuum) * 1e6;
    const scale = 1e6 / (1 - transit.optical);
    sample.spectrum = {
      oxygen_ppm: transit.oxygen * scale + sigmaPpm * noise(),
      water_ppm: transit.water * scale + sigmaPpm * noise(),
      sigma_ppm: sigmaPpm,
    };
  }
  if (job.band === 'mid' || job.band === 'far') {
    sample.ir_band = job.band;
    sample.ir_sigma = sigma * 1.5;
    const irExt =
      job.band === 'mid'
        ? 0.0002 * diskPathFactor + 0.35 * gmcExtraExt
        : 0.00004 * diskPathFactor + 0.08 * gmcExtraExt;
    sample.infrared = baseline * Math.exp(-irExt * distance) * radiation[job.band] + sample.ir_sigma * noise();
  }
  return sample;
}

/**
 * Two-stage biosignature verification:
 * - A single >3σ spectral point (or an uncalibrated in-transit burst with zero out-of-transit baseline
 *   and zero repeat epoch) is flagged as `'tentative'` ("待复测") rather than awarding the milestone immediately.
 * - Confirmed status requires >= 2 >3σ spectral detections backed by EITHER an out-of-transit continuum
 *   baseline (< 2.5σ) OR a repeat detection separated by >= 0.02 sim yr (~7.3 days).
 */
export function evaluateTargetBiosignature(targetSamples: readonly Exposure[]): 'none' | 'tentative' | 'confirmed' {
  const withSpec = targetSamples.filter((s) => s.spectrum != null);
  if (!withSpec.length) return 'none';
  const strong = withSpec.filter((s) => {
    const sp = s.spectrum!;
    return sp.oxygen_ppm > 3 * sp.sigma_ppm || sp.water_ppm > 3 * sp.sigma_ppm;
  });
  if (!strong.length) return 'none';
  if (strong.length < 2) return 'tentative';

  const hasBaseline = withSpec.some((s) => {
    const sp = s.spectrum!;
    return Math.abs(sp.oxygen_ppm) < 2.5 * sp.sigma_ppm && Math.abs(sp.water_ppm) < 2.5 * sp.sigma_ppm;
  });
  const sortedEpochs = strong.map((s) => s.source_year).sort((a, b) => a - b);
  const hasRepeatEpoch = sortedEpochs[sortedEpochs.length - 1]! - sortedEpochs[0]! >= 0.02;

  return hasBaseline || hasRepeatEpoch ? 'confirmed' : 'tentative';
}

export function projectTentativePhotometryTargets(
  state: SimulationState,
): Record<string, TentativeAnomalyStatus> | undefined {
  const log = state.photometry;
  if (!log || !log.samples.length) return undefined;
  const byTarget = new Map<string, Exposure[]>();
  for (const s of log.samples) {
    const arr = byTarget.get(s.target);
    if (arr) arr.push(s);
    else byTarget.set(s.target, [s]);
  }
  const out: Record<string, TentativeAnomalyStatus> = {};
  for (const [targetId, arr] of byTarget.entries()) {
    if (log.classifications?.[targetId]?.accurate) continue;
    const bioState = evaluateTargetBiosignature(arr);
    if (bioState === 'tentative') {
      out[targetId] = 'tentative_biosignature';
      continue;
    }
    if (arr.some((s) => s.infrared !== undefined && s.ir_sigma !== undefined && s.infrared > 3.5 * s.ir_sigma)) {
      out[targetId] = 'tentative_ir_excess';
      continue;
    }
    if (arr.length >= 4) {
      const flux = arr.map((s) => s.optical).sort((a, b) => a - b);
      const base = flux[Math.floor(flux.length * 0.75)] ?? 0;
      if (arr.some((s) => base - s.optical > 3.5 * s.sigma)) {
        out[targetId] = 'tentative_periodic_dip';
      }
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function classifyPhotometryTarget(
  state: SimulationState,
  catalog: PublicCatalog,
  targetId: string,
  classification: PhotometryClassificationKind,
  confirmedStars: number,
): PhotometryVerdictRecord {
  const log = state.photometry;
  if (!log) throw new SimError('OBSERVATION_UNAVAILABLE', 409);
  const targetSamples = log.samples.filter((s) => s.target === targetId);
  if (targetSamples.length < 3) {
    throw new SimError('INSUFFICIENT_PHOTOMETRY_SAMPLES', 409);
  }
  const existing = log.classifications?.[targetId];
  if (existing) {
    if (existing.accurate) throw new SimError('TARGET_ALREADY_CLASSIFIED', 409);
    if (targetSamples.length < existing.sample_count_at_submit + 4) {
      throw new SimError('FOLLOWUP_SAMPLES_REQUIRED', 409);
    }
  }

  const seed = state.evolution.growth?.seed ?? 'reference';
  const galacticStar = resolveGalacticStarById(targetId, state.sector_env, seed);
  const field = log.fields?.find((f) => f.star.catalog_id === targetId);
  const localStar = catalog.find((s) => s.catalog_id === targetId);
  if (!galacticStar && !field && !localStar) {
    throw new SimError('INVALID_PHOTOMETRY_TARGET', 422);
  }

  let accurate = false;
  if (galacticStar) {
    const expected: PhotometryClassificationKind =
      galacticStar.nature === 'biosphere_candidate'
        ? 'exoplanet_biosphere'
        : galacticStar.nature === 'dust_mimic'
          ? 'circumstellar_dust'
          : 'stellar_variable';
    accurate = classification === expected;
  } else if (field) {
    const hasIrAnomaly = targetSamples.some(
      (s) => s.infrared !== undefined && s.ir_sigma !== undefined && s.infrared > 3 * s.ir_sigma,
    );
    accurate = hasIrAnomaly ? classification === 'artificial_swarm' : classification === 'exoplanet_biosphere';
  } else if (localStar) {
    const hasSwarm =
      externalArray(seed, catalog, localStar).length > 0 ||
      state.evolution.swarm.batches.some((b) => b.host === localStar.catalog_id && b.end_year === undefined);
    if (classification === 'artificial_swarm') {
      accurate = hasSwarm;
    } else if (classification === 'exoplanet_biosphere') {
      accurate = evaluateTargetBiosignature(targetSamples) !== 'none' || measuredPeriod(targetSamples) !== undefined;
    }
  }

  const hasIr = targetSamples.some((s) => s.infrared !== undefined);
  const hasSpec = targetSamples.some((s) => s.spectrum !== undefined);
  const multiBand = (hasIr && hasSpec) || ((hasIr || hasSpec) && targetSamples.some((s) => s.infrared === undefined && s.spectrum === undefined));
  const rewardPoints = accurate ? (multiBand ? 3.0 : 2.0) : 0;

  const verdict: PhotometryVerdictRecord = {
    classification,
    accurate,
    resolved_year: Number((state.t_sim_ms / YEAR_MS).toFixed(4)),
    sample_count_at_submit: targetSamples.length,
    reward_points: rewardPoints,
  };
  log.classifications = { ...(log.classifications ?? {}), [targetId]: verdict };

  if (accurate) {
    if (rewardPoints > 0) {
      const evolution = structuredClone(state.evolution);
      evolution.initial_points += rewardPoints;
      investCapability(evolution, 'information', rewardPoints, state.t_sim_ms, confirmedStars);
      state.evolution = evolution;
    }
    if (classification === 'exoplanet_biosphere' && evaluateTargetBiosignature(targetSamples) !== 'none') {
      unlockAchievement(state.beacon, 'biosignature_spectrum', state.t_sim_ms / 1000);
    }
  }
  return verdict;
}

export function settlePhotometry(state: SimulationState, catalog: PublicCatalog, shared?: SharedStarlight) {
  const log = state.photometry;
  if (!log) return false;
  const now = state.t_sim_ms;
  const core = state.core_node_id ?? 'A';
  const job = log.campaign;
  let changed = false;
  if (job && (job.core !== core || (job.stop_ms ?? Infinity) <= now)) {
    log.campaign = null;
    changed = true;
  } else if (job && job.next_ms === now) {
    const sample = takeSample(state, catalog, job, shared);
    if (sample) log.pending.push({ to: job.core, due: now + job.relay_ms, sample });
    if (--job.remaining === 0) log.campaign = null;
    else job.next_ms += job.step_ms;
    changed = true;
  }
  if (log.pending.some(packet => packet.due <= now)) {
    const updatedTargets = new Set<string>();
    for (const packet of log.pending) {
      if (packet.due <= now && packet.to === core) {
        log.samples.push(packet.sample);
        if (packet.sample.spectrum) updatedTargets.add(packet.sample.target);
      }
    }
    log.samples = log.samples.slice(-512);
    for (const targetId of updatedTargets) {
      const targetSamples = log.samples.filter(s => s.target === targetId);
      if (evaluateTargetBiosignature(targetSamples) === 'confirmed') {
        unlockAchievement(state.beacon, 'biosignature_spectrum', now / 1000);
      }
    }
    log.pending = log.pending.filter(packet => packet.due > now);
    changed = true;
  }
  return changed;
}

export function projectCampaign(state: SimulationState) {
  const job = state.photometry?.campaign;
  if (!job) return null;
  const { station, target, count, interval_years, band, remaining } = job;
  return {
    station,
    target,
    count,
    interval_years,
    band,
    remaining,
    ...(job.first_sample_years !== undefined && { first_sample_years: job.first_sample_years }),
    finishes_year: (job.next_ms + (remaining - 1) * job.step_ms + job.relay_ms) / YEAR_MS,
  };
}
