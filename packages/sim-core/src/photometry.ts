import { z } from 'zod';
import {
  anglesFromDirection,
  campaignPlanSchema,
  capabilityMultiplier,
  exposureSchema,
  MIN_TELESCOPE_OMEGA_DEG2,
  publicCatalogSchema,
  starDistanceLy,
  seatContextSchema,
  stellarLuminosity,
  swarmSignature,
  type CatalogStar,
  type DysonBatch,
  type Exposure,
  type PublicCatalog,
} from '@stars/contracts';
import { observationPowerFraction } from './evolution.js';
import { applyRotation, sampleRotationSO3 } from './galaxy.js';
import {
  galacticStarSignature,
  resolveGalacticStarById,
  screenGalacticStars,
  type ResolvedGalacticStar,
} from './galactic-stars.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { orientTelescope, telescopeStatus } from './observation.js';
import { stealthHeatMultiplierAt, type StealthState } from './stealth.js';
import { planetForStar, transitDepths } from './transits.js';
import { SimError } from './errors.js';
import type { SimulationState } from './index.js';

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
  stealth?: StealthState;
}
export const photometrySchema = z
  .object({
    fields: z.array(sharedFieldSchema).optional(),
    fields_checked_ms: clock.optional(),
    samples: z.array(exposureSchema).max(512),
    pending: z.array(z.object({ to: z.string(), due: clock, sample: exposureSchema }).strict()),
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
export function photometryStations(state: SimulationState) {
  const core = state.core_node_id ?? 'A';
  const now = state.t_sim_ms / 1000;
  return state.nodes
    .filter((n) => {
      if (n.node_id === core) return true;
      if (!['confirmed', 'detached_autonomous'].includes(n.last_confirmed_status)) return false;
      const grant = state.station_access?.[n.node_id]?.observations;
      return !!grant && grant.granted_source_sim_s <= now && now < grant.valid_until_sim_s;
    })
    .map((n) => n.node_id);
}

function direction(from: CatalogStar, to: CatalogStar): [number, number, number] {
  const dist = starDistanceLy(from, to);
  const a = from.local_pos_vec3,
    b = to.local_pos_vec3;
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
const requiredLevel = { optical: 1, mid: 2, far: 3, spectrum: 3 };
export function startPhotometry(state: SimulationState, catalog: PublicCatalog, plan: Plan) {
  const log = state.photometry;
  if (!log) throw new SimError('OBSERVATION_UNAVAILABLE', 409);
  if (log.campaign) throw new SimError('PHOTOMETRY_BUSY', 409);
  const core = catalog.find((s) => s.catalog_id === (state.core_node_id ?? 'A'))!;
  const station = catalog.find((s) => s.catalog_id === plan.station);
  const lv = state.evolution.tech_levels_5.obs;
  const screened =
    state.sector_env && lv >= 1
      ? screenGalacticStars(
          state.sector_env,
          lv,
          state.evolution.capability_points?.information ?? 0,
          state.evolution.growth?.seed ?? 'reference',
        )?.resolved.find((s) => s.catalog_id === plan.target)
      : undefined;
  const target =
    catalog.find((s) => s.catalog_id === plan.target) ??
    log.fields?.find((f) => f.star.catalog_id === plan.target)?.star ??
    (screened ? toCatalogStar(screened) : undefined);
  if (!station || !target || starDistanceLy(station, target) === 0)
    throw new SimError('INVALID_PHOTOMETRY_TARGET', 422);
  if (lv < requiredLevel[plan.band]) throw new SimError('PHOTOMETRY_BAND_LOCKED', 409);
  if (!photometryStations(state).includes(plan.station)) throw new SimError('OBSERVATION_GRANT_REQUIRED', 409);
  const relay = Math.ceil(starDistanceLy(core, station) * YEAR_MS);
  const step = Math.ceil(plan.interval_years * YEAR_MS);
  const first = Math.ceil((plan.first_sample_years ?? plan.interval_years) * YEAR_MS);
  // Check time range before changing the live pointing.
  const worstEnd = state.t_sim_ms + 2 * relay + first + step * (plan.count - 1) + YEAR_MS;
  if (!Number.isSafeInteger(worstEnd)) throw new SimError('TIME_OUT_OF_RANGE', 422);
  if (station === core) {
    orientTelescope(state.observation, state.evolution, state.t_sim_ms, {
      type: 'orient_telescope',
      ...anglesFromDirection(direction(station, target)),
      omega_deg2: MIN_TELESCOPE_OMEGA_DEG2[lv]!,
    });
  }
  const ready = station === core ? state.observation!.slew_ready_sim_ms : state.t_sim_ms + relay;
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
// Its parameters stay inside the simulator. Natural variability also exists on bare stars.
export function externalArray(seed: string, catalog: PublicCatalog, target: CatalogStar): DysonBatch[] {
  const others = catalog.filter((s) => s.catalog_id !== 'A');
  const rng = { rng_state: hashSeed('external-array:' + seed) };
  if (target !== others[Math.floor(uniform(rng) * others.length)]) return [];
  const phase = uniform(rng) * 360;
  const home = catalog.find((s) => s.catalog_id === 'A')!;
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
  const seed = state.evolution.growth!.seed;
  const field = state.photometry?.fields?.find((f) => f.star.catalog_id === job.target);
  const galacticStar = !field ? resolveGalacticStarById(job.target, state.sector_env, seed) : undefined;
  const source = field?.star ?? catalog.find((s) => s.catalog_id === job.target) ?? (galacticStar ? toCatalogStar(galacticStar) : undefined);
  if (!source || (field && shared?.target !== job.target)) return;
  const station = catalog.find((s) => s.catalog_id === job.station)!;
  if (!photometryStations(state).includes(job.station)) return;
  const local = job.station === job.core;
  const power = local ? observationPowerFraction(state.evolution) : 1;
  if (!power) return;
  const distance = starDistanceLy(source, station);
  const sampleYear = now / YEAR_MS,
    sourceYear = sampleYear - distance;
  const directionLocal = direction(source, station);
  const history = field
    ? shared!.batches
    : galacticStar
      ? []
      : [
          ...state.evolution.swarm!.batches.filter((b) => b.host === source.catalog_id),
          ...externalArray(seed, catalog, source),
        ];
  const sight = field
    ? applyRotation(sampleRotationSO3(field.frame_seed), unrotate(seed, directionLocal))
    : galacticStar
      ? unrotate(seed, directionLocal)
      : directionLocal;
  const emissionAge = field ? sourceYear + shared!.source_age_offset : sourceYear;
  const planet = galacticStar
    ? (galacticStar.planet ?? planetForStar('galactic-planet-v1', galacticStar.catalog_id))
    : planetForStar(field?.frame_seed ?? seed, field?.host ?? source.catalog_id);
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
  const opticalFlux = baseline * Math.exp(-0.0005 * distance);
  const natural = 1 + 0.004 * Math.cos(2 * Math.PI * (emissionAge / (0.3 + uniform(sky)) + uniform(sky)));
  const lv = local ? state.evolution.tech_levels_5.obs : job.level;
  const integration = local ? telescopeStatus(state.observation, state.evolution, now)!.eta_int : 1;
  const gain = local ? capabilityMultiplier(state.evolution.capability_points?.information) : 1;
  const sigma = (0.002 * Math.sqrt(nominal)) / (4 ** (lv - 1) * gain * Math.sqrt(power) * (0.5 + integration));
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
    // Differential depth against adjacent continuum, with independent band-pair errors.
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
    const isOwnCore = !field && !galacticStar && source.catalog_id === job.core;
    const irMult = field
      ? stealthHeatMultiplierAt(shared?.stealth, emissionAge, sight)
      : isOwnCore
        ? stealthHeatMultiplierAt(state.stealth, emissionAge, sight)
        : { mid: 1, far: 1 };
    sample.infrared =
      baseline *
        Math.exp(-(job.band === 'mid' ? 0.0002 : 0.00004) * distance) *
        radiation[job.band] *
        irMult[job.band] +
      sample.ir_sigma * noise();
  }
  return sample;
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
  if (log.pending.some((packet) => packet.due <= now)) {
    for (const packet of log.pending) if (packet.due <= now && packet.to === core) log.samples.push(packet.sample);
    log.samples = log.samples.slice(-512);
    log.pending = log.pending.filter((packet) => packet.due > now);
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
