import { z } from 'zod';
import {
  SIM_SECONDS_PER_YEAR,
  capabilityMultiplier,
  directionFromAngles,
  observationSchema,
  peerSignalSchema,
  type CatalogStar,
  type EchoReplyKind,
  type PeerSignal,
  type PhenomenonEdition,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { currentObservatoryTier, observationPowerFraction, type EvolutionState } from './evolution.js';
import { hashSeed, uniform } from './growth.js';
import { activePhenomenaRelease } from './runtime-config.js';
import { hasTriangulationBaseline, receiveSignal, type Point3 } from './signals.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const vec3 = z.tuple([finite, finite, finite]);

export const waveSourceSchema = z.object({
  source_id: z.string().min(1).max(128),
  band: z.enum(['ir', 'radio', 'nir_laser', 'neutrino', 'gw']),
  messenger: z.enum(['em', 'neutrino', 'gw']),
  local_pos_vec3: vec3,
  start_sim_s: nonnegative,
  end_sim_s: nonnegative.nullable().default(null),
  pre_epoch: z.boolean().default(false),
  source_strength: nonnegative,
  extinction_per_ly: nonnegative,
  em_stealth_at_emission: nonnegative.default(1),
  peer_signal: peerSignalSchema.optional(),
}).strict();
export type WaveSource = z.infer<typeof waveSourceSchema> & {
  phenomenon_edition?: PhenomenonEdition;
  peer_signal?: PeerSignal;
};

/** Materialize enabled deep-sky phenomena catalog entries as physical wavefront sources governed by fixed light-cone laws. */
export function phenomenaWaveSources(): WaveSource[] {
  const rel = activePhenomenaRelease();
  return rel.catalog.events
    .filter(ev => ev.enabled)
    .map(ev => ({
      source_id: `phenom:${ev.id}`,
      band: ev.band,
      messenger: ev.messenger,
      local_pos_vec3: pointAt(ev.distance_ly, ev.theta_deg, ev.phi_deg),
      start_sim_s: ev.emit_start_yr * SIM_SECONDS_PER_YEAR,
      end_sim_s:
        ev.emit_duration_yr === null
          ? null
          : (ev.emit_start_yr + ev.emit_duration_yr) * SIM_SECONDS_PER_YEAR,
      pre_epoch: ev.pre_epoch,
      source_strength: ev.source_strength,
      extinction_per_ly: ev.messenger === 'em' ? ev.extinction_per_ly : 0,
      em_stealth_at_emission: 1,
      phenomenon_edition: {
        revision: rel.revision,
        name: ev.name,
        description: ev.description,
      },
    }));
}

export const observationStateSchema = z.object({
  sources: z.array(waveSourceSchema),
}).strict();
export type ObservationState = z.infer<typeof observationStateSchema>;

const SURVEY_GAIN_EM = [0, 2.5, 6.0, 15.0, 40.0] as const;
const GAIN_NU = [0, 0, 0, 1.0, 4.0] as const;
const GAIN_GW = [0, 0, 0, 1.0, 2.5] as const;
const BETA_BASELINE = [0, 0.25, 0.6, 1.1, 1.6] as const;
const PSF_RAD = [0.25, 0.08, 0.025, 0.006, 0.0012] as const;
const BG_NOISE = 4e-5;
const DISSIPATION = { em: 4e-7, neutrino: BG_NOISE / 6, gw: BG_NOISE / 3.5 } as const;
/** Physical column diameter (ly) of a local interstellar molecular cloudlet/filament traversed by the home system. */
const LOCAL_CLOUD_COLUMN_CAP_LY = 35;

function pointAt(distance: number, thetaDeg: number, phiDeg: number): [number, number, number] {
  const [ux, uy, uz] = directionFromAngles(thetaDeg, phiDeg);
  return [ux * distance, uy * distance, uz * distance];
}

export function createObservation(seed: string): ObservationState {
  const rng = { rng_state: hashSeed(JSON.stringify(['deep-sky-v1', seed])) };
  const irDist = 18 + 3 * uniform(rng);
  const irTheta = 28 + 44 * uniform(rng);
  const irPhi = 14 + 24 * uniform(rng);
  const nuDist = 50 + 4 * uniform(rng);
  const nuTheta = 125 + 60 * uniform(rng);
  const nuPhi = -32 + 20 * uniform(rng);
  const gwDist = 2900 + 200 * uniform(rng);
  const gwTheta = 230 + 70 * uniform(rng);
  const gwPhi = 18 + 30 * uniform(rng);
  return {
    sources: [
      {
        source_id: 'deep:ir:1',
        band: 'ir',
        messenger: 'em',
        local_pos_vec3: pointAt(irDist, irTheta, irPhi),
        start_sim_s: 0,
        end_sim_s: null,
        pre_epoch: true,
        source_strength: 0.0045,
        extinction_per_ly: 0.0002,
        em_stealth_at_emission: 1,
      },
      {
        source_id: 'deep:nu:1',
        band: 'neutrino',
        messenger: 'neutrino',
        local_pos_vec3: pointAt(nuDist, nuTheta, nuPhi),
        start_sim_s: 0,
        // Late carbon/neon/oxygen core-burning supergiant neutrino phase has a finite astrophysical duration, not eternal energy output.
        end_sim_s: 1_800 * SIM_SECONDS_PER_YEAR,
        pre_epoch: true,
        source_strength: 0.008,
        extinction_per_ly: 0,
        em_stealth_at_emission: 1,
      },
      {
        source_id: 'deep:gw:1',
        band: 'gw',
        messenger: 'gw',
        local_pos_vec3: pointAt(gwDist, gwTheta, gwPhi),
        start_sim_s: 0,
        // Compact binary inspiral sweeps through band for a finite pre-merger lifetime rather than radiating forever.
        end_sim_s: 4_500 * SIM_SECONDS_PER_YEAR,
        pre_epoch: true,
        source_strength: 0.080,
        extinction_per_ly: 0,
        em_stealth_at_emission: 1,
      },
    ],
  };
}

function unitFrom(origin: Point3, target: Point3): { dir: [number, number, number]; distance: number } {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  const distance = Math.hypot(dx, dy, dz);
  const scale = distance > 0 ? 1 / distance : 1;
  return { dir: [dx * scale, dy * scale, dz * scale], distance };
}

function coarseDirection(seed: string, sourceId: string, truth: [number, number, number], sigmaRad: number): [number, number, number] {
  const rng = { rng_state: hashSeed(JSON.stringify(['coarse-dir-v1', seed, sourceId])) };
  const offsetAngle = Math.min(0.35, sigmaRad * 0.6);
  const az = uniform(rng) * 2 * Math.PI;
  const ref: Point3 = Math.abs(truth[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1Raw: Point3 = [
    truth[1] * ref[2] - truth[2] * ref[1],
    truth[2] * ref[0] - truth[0] * ref[2],
    truth[0] * ref[1] - truth[1] * ref[0],
  ];
  const e1Norm = Math.hypot(...e1Raw) || 1;
  const e1: Point3 = [e1Raw[0] / e1Norm, e1Raw[1] / e1Norm, e1Raw[2] / e1Norm];
  const e2: Point3 = [
    truth[1] * e1[2] - truth[2] * e1[1],
    truth[2] * e1[0] - truth[0] * e1[2],
    truth[0] * e1[1] - truth[1] * e1[0],
  ];
  const ca = Math.cos(offsetAngle);
  const sa = Math.sin(offsetAngle);
  const px = ca * truth[0] + sa * (Math.cos(az) * e1[0] + Math.sin(az) * e2[0]);
  const py = ca * truth[1] + sa * (Math.cos(az) * e1[1] + Math.sin(az) * e2[1]);
  const pz = ca * truth[2] + sa * (Math.cos(az) * e1[2] + Math.sin(az) * e2[2]);
  const norm = Math.hypot(px, py, pz) || 1;
  return [px / norm, py / norm, pz / norm];
}

function stationGain(messenger: WaveSource['messenger'], obsLevel: number, infoPoints: number, powerFrac: number): number {
  const base =
    messenger === 'em'
      ? SURVEY_GAIN_EM[obsLevel]!
      : messenger === 'neutrino'
        ? GAIN_NU[obsLevel]!
        : GAIN_GW[obsLevel]!;
  return base * capabilityMultiplier(infoPoints) * powerFrac;
}

function evaluateAtStation(
  source: WaveSource,
  stationPos: Point3,
  sampleSimS: number,
  obsLevel: number,
  gain: number,
  extraExtinctionPerLy = 0,
) {
  if (sampleSimS < 0 || gain <= 0) return undefined;
  const { dir, distance } = unitFrom(stationPos, source.local_pos_vec3);
  const shiftS = source.pre_epoch ? distance * SIM_SECONDS_PER_YEAR : 0;
  // Local cloudlet passage adds bounded local optical depth tau_cloud = extraExt * min(d, L_cloud), never turning thousands of ly of galaxy into solid GMC!
  const boundedExtraExtPerLy =
    source.messenger === 'em' && extraExtinctionPerLy > 0 && distance > 0
      ? (extraExtinctionPerLy * Math.min(distance, LOCAL_CLOUD_COLUMN_CAP_LY)) / distance
      : 0;
  const segment = {
    messenger: source.messenger,
    start_sim_s: source.start_sim_s,
    end_sim_s:
      source.end_sim_s === null
        ? Math.max(source.start_sim_s, sampleSimS + shiftS) + SIM_SECONDS_PER_YEAR
        : source.end_sim_s,
    source_strength: source.source_strength,
    extinction_per_ly: source.extinction_per_ly + boundedExtraExtPerLy,
    em_stealth_at_emission: source.em_stealth_at_emission,
  };
  const received = receiveSignal(segment, {
    now_sim_s: sampleSimS + shiftS,
    distance_ly: distance,
    observation_level: obsLevel,
    gain,
    noise: BG_NOISE,
    dissipation_threshold: DISSIPATION[source.messenger],
  });
  return {
    ...received,
    dir,
    distance,
    arrive_sim_s: source.pre_epoch ? source.start_sim_s : source.start_sim_s + distance * SIM_SECONDS_PER_YEAR,
  };
}

export interface RemoteStationCandidate {
  star: CatalogStar;
  t_joined_source_sim_s: number;
  synchronized: boolean;
}

export interface ObservationEchoLock {
  arrive_sim_ms: number;
  outcome?: EchoReplyKind | 'silent';
  message?: string;
  reply_payload?: string;
}

export interface ObservationExtras {
  echoLocks?: Record<string, ObservationEchoLock>;
  extraSources?: readonly WaveSource[];
  /** Additional ISM EM extinction (e.g. during Giant Molecular Cloud passage). */
  extraExtinctionPerLy?: number;
}

export function projectWavefronts(
  state: ObservationState | undefined,
  evolution: EvolutionState,
  nowMs: number,
  core: CatalogStar,
  remotes: readonly RemoteStationCandidate[],
  extras: ObservationExtras = {},
): z.infer<typeof observationSchema>[] {
  if (!state) return [];
  const effectiveMs = evolution.halted_sim_ms ?? nowMs;
  const nowSimS = effectiveMs / 1000;
  const obsLevel = currentObservatoryTier(evolution);
  const powerFrac = observationPowerFraction(evolution);
  if (obsLevel < 1 || powerFrac <= 0) return [];

  const infoPoints = evolution.capability_points.information;
  const seed = evolution.growth?.seed ?? 'reference';
  const results: z.infer<typeof observationSchema>[] = [];
  const allSources: readonly WaveSource[] = extras.extraSources?.length
    ? [...state.sources, ...extras.extraSources]
    : state.sources;

  for (const source of allSources) {
    const baseGain = stationGain(source.messenger, obsLevel, infoPoints, powerFrac);
    if (baseGain <= 0) continue;
    const { dir, distance } = unitFrom(core.local_pos_vec3, source.local_pos_vec3);
    const extraExt = extras.extraExtinctionPerLy ?? 0;
    const primary = evaluateAtStation(source, core.local_pos_vec3, nowSimS, obsLevel, baseGain, extraExt);
    if (!primary || primary.snr < 1 || primary.dissipation_margin_ratio < 1) continue;

    // Collect synchronized remote stations whose observation sample has causally arrived at core.
    const stations: Point3[] = [core.local_pos_vec3];
    for (const remote of remotes) {
      if (!remote.synchronized) continue;
      const dCore = Math.hypot(
        remote.star.local_pos_vec3[0] - core.local_pos_vec3[0],
        remote.star.local_pos_vec3[1] - core.local_pos_vec3[1],
        remote.star.local_pos_vec3[2] - core.local_pos_vec3[2],
      );
      const sampleSimS = nowSimS - dCore * SIM_SECONDS_PER_YEAR;
      if (sampleSimS < remote.t_joined_source_sim_s) continue;
      const remoteGain = stationGain(source.messenger, obsLevel, 0, 1);
      const remoteSample = evaluateAtStation(source, remote.star.local_pos_vec3, sampleSimS, obsLevel, remoteGain, extraExt);
      if (remoteSample && remoteSample.snr >= 1) stations.push(remote.star.local_pos_vec3);
    }

    let maxSpan = 0;
    let maxTransverse = 0;
    for (let i = 0; i < stations.length; i++) {
      for (let j = i + 1; j < stations.length; j++) {
        const a = stations[i]!;
        const b = stations[j]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const dz = b[2] - a[2];
        const span = Math.hypot(dx, dy, dz);
        const along = dx * dir[0] + dy * dir[1] + dz * dir[2];
        const perp = Math.hypot(dx - along * dir[0], dy - along * dir[1], dz - along * dir[2]);
        if (span > maxSpan) maxSpan = span;
        if (perp > maxTransverse) maxTransverse = perp;
      }
    }

    if (source.messenger === 'neutrino') {
      const sigma = Math.max(0.087, 0.26 / Math.sqrt(primary.snr));
      results.push(observationSchema.parse({
        kind: 'weak',
        event_id: source.source_id,
        t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band,
        messenger_class: 'neutrino',
        snr_current: primary.snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarseDirection(seed, source.source_id, dir, sigma),
        dir_sigma_rad: sigma,
        ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
      }));
      continue;
    }

    if (source.messenger === 'gw') {
      const bPerp = Math.max(0.01, Math.SQRT1_2 * maxSpan);
      const triMult = stations.length >= 3 && hasTriangulationBaseline(stations) ? 1 + 0.85 * Math.log(Math.max(1, bPerp)) : 1;
      const effSnr = primary.snr * triMult;
      const sigma = Math.max(0.002, 0.35 / effSnr);
      const coarse = coarseDirection(seed, source.source_id, dir, sigma);
      if (stations.length >= 3 && hasTriangulationBaseline(stations) && effSnr >= 5) {
        // GW distance precision couples chirp strain SNR with baseline leverage (wider multi-star baselines tighten wavefront-curvature & inclination degeneracy).
        const baselineLeverage = Math.sqrt(Math.max(0.04, Math.min(4, maxSpan / 20)));
        const posSigma = Math.max(0.05, (distance * 0.28) / (effSnr * baselineLeverage));
        results.push(observationSchema.parse({
          kind: 'ranged',
          event_id: source.source_id,
          t_arrive_sim_s: primary.arrive_sim_s,
          band: source.band,
          messenger_class: 'gw',
          snr_current: effSnr,
          dissipation_margin_ratio: primary.dissipation_margin_ratio,
          coarse_dir_vec3: coarse,
          dir_sigma_rad: sigma,
          local_dir_vec3: dir,
          ranging_evidence: 'gw_triangulation',
          local_pos_vec3: source.local_pos_vec3,
          target_node_id: source.source_id,
          t_source_sim_s: Math.max(0, nowSimS - distance * SIM_SECONDS_PER_YEAR),
          pos_sigma_ly: posSigma,
          ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
        }));
      } else {
        results.push(observationSchema.parse({
          kind: 'weak',
          event_id: source.source_id,
          t_arrive_sim_s: primary.arrive_sim_s,
          band: source.band,
          messenger_class: 'gw',
          snr_current: primary.snr,
          dissipation_margin_ratio: primary.dissipation_margin_ratio,
          coarse_dir_vec3: coarse,
          dir_sigma_rad: sigma,
          ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
        }));
      }
      continue;
    }

    const echo = extras.echoLocks?.[source.source_id];
    const echoReplyKind: EchoReplyKind | undefined =
      echo && echo.arrive_sim_ms <= effectiveMs && echo.outcome !== 'silent'
        ? (echo.outcome ?? 'civilization_reply')
        : undefined;
    const hasEcho = echoReplyKind !== undefined;
    const bPerp = maxTransverse > 0 ? Math.max(0.01, maxTransverse) : 0.01;
    const baselineBoost = maxTransverse > 0 ? 1 + BETA_BASELINE[obsLevel]! * Math.log(Math.max(1, bPerp / 0.01)) : 1;
    const echoBoost = hasEcho ? Math.max(3.5, 5.2 / Math.max(0.1, primary.snr * baselineBoost)) : 1;
    const snr = primary.snr * baselineBoost * echoBoost;
    const sigma = PSF_RAD[obsLevel]! / snr;
    const coarse = coarseDirection(seed, source.source_id, dir, sigma);
    if (snr < 5) {
      results.push(observationSchema.parse({
        kind: 'weak',
        event_id: source.source_id,
        t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band,
        messenger_class: 'em',
        snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse,
        dir_sigma_rad: sigma,
        ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
        ...(source.peer_signal ? { peer_signal: source.peer_signal } : {}),
      }));
      continue;
    }
    const posSigma = maxTransverse >= 0.1 ? distance * (distance / maxTransverse) * sigma : Infinity;
    const decodedMsg = hasEcho ? (echo?.reply_payload ?? echo?.message) : source.peer_signal?.message;
    const pingField = decodedMsg ? { ping_payload: decodedMsg } : {};
    const echoField = echoReplyKind ? { echo_kind: echoReplyKind } : {};
    if (posSigma < distance * 0.5 || hasEcho) {
      const evidence =
        posSigma < distance * 0.5
          ? 'parallax'
          : echoReplyKind === 'transponder_echo'
            ? 'transponder_echo'
            : echoReplyKind === 'radar_reflection'
              ? 'radar_reflection'
              : 'two_way_echo';
      const finalPosSigma = posSigma < distance * 0.5 ? posSigma : echoReplyKind === 'radar_reflection' ? 0.01 : 0.02;
      results.push(observationSchema.parse({
        kind: 'ranged',
        event_id: source.source_id,
        t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band,
        messenger_class: 'em',
        snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse,
        dir_sigma_rad: sigma,
        local_dir_vec3: dir,
        ...pingField,
        ...echoField,
        ranging_evidence: evidence,
        local_pos_vec3: source.local_pos_vec3,
        target_node_id: source.source_id,
        t_source_sim_s: Math.max(0, nowSimS - distance * SIM_SECONDS_PER_YEAR),
        pos_sigma_ly: finalPosSigma,
        ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
        ...(source.peer_signal ? { peer_signal: source.peer_signal } : {}),
      }));
    } else {
      results.push(observationSchema.parse({
        kind: 'bearing',
        event_id: source.source_id,
        t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band,
        messenger_class: 'em',
        snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse,
        dir_sigma_rad: sigma,
        local_dir_vec3: dir,
        ...pingField,
        ...echoField,
        ...(source.phenomenon_edition ? { phenomenon_edition: source.phenomenon_edition } : {}),
        ...(source.peer_signal ? { peer_signal: source.peer_signal } : {}),
      }));
    }
  }
  return results;
}

export function validateObservation(state: ObservationState): void {
  if (
    new Set(state.sources.map(s => s.source_id)).size !== state.sources.length ||
    state.sources.some(s => s.end_sim_s !== null && s.end_sim_s < s.start_sim_s)
  ) {
    throw new SimError('INVALID_OBSERVATION_SNAPSHOT', 422);
  }
}
