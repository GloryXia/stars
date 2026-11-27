import { z } from 'zod';
import {
  FULL_SKY_DEG2, KAPPA_T, MIN_TELESCOPE_OMEGA_DEG2, SIM_SECONDS_PER_YEAR, capabilityMultiplier,
  directionFromAngles, observationSchema, type CatalogStar, type SeatCommandEnvelope, type stationAccessSchema,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { observationPowerFraction, type EvolutionState } from './evolution.js';
import { hashSeed, uniform } from './growth.js';
import { hasTriangulationBaseline, receiveSignal, type Point3 } from './signals.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const vec3 = z.tuple([finite, finite, finite]);

export const waveSourceSchema = z.object({
  source_id: z.string().min(1).max(128),
  band: z.enum(['ir', 'radio', 'nir_laser', 'neutrino', 'gw', 'xray_shock']),
  messenger: z.enum(['em', 'neutrino', 'gw']),
  local_pos_vec3: vec3,
  local_velocity_vec3: vec3.default([0, 0, 0]),
  progenitor_unstable: z.boolean().default(false),
  is_decoy: z.boolean().default(false),
  is_predecessor_monument: z.boolean().default(false),
  start_sim_s: nonnegative,
  end_sim_s: nonnegative.nullable().default(null),
  pre_epoch: z.boolean().default(false),
  source_strength: nonnegative,
  extinction_per_ly: nonnegative,
  em_stealth_at_emission: nonnegative,
}).strict();
export type WaveSource = z.infer<typeof waveSourceSchema>;

export const observationStateSchema = z.object({
  theta_deg: finite.min(0).max(360),
  phi_deg: finite.min(-90).max(90),
  omega_deg2: finite.positive().max(FULL_SKY_DEG2),
  dwell_anchor_sim_ms: integer,
  slew_ready_sim_ms: integer,
  sources: z.array(waveSourceSchema),
}).strict();
export type ObservationState = z.infer<typeof observationStateSchema>;

const SURVEY_GAIN_EM = [0, 1.0, 2.5, 8.0, 25.0] as const;
const GAIN_NU = [0, 0, 0, 1.0, 4.0] as const;
const GAIN_GW = [0, 0, 0, 1.0, 2.5] as const;
const BETA_BASELINE = [0, 0, 0.2, 1.0, 1.5] as const;
const PSF_RAD = [0.25, 0.12, 0.035, 0.008, 0.0015] as const;
const BG_NOISE = 4e-5;
const DISSIPATION = { em: 4e-7, neutrino: BG_NOISE / 6, gw: BG_NOISE / 3.5 } as const;
const LV4_SLEW_MS = Math.ceil(45 * KAPPA_T * 1000);

function pointAt(distance: number, thetaDeg: number, phiDeg: number): [number, number, number] {
  const [ux, uy, uz] = directionFromAngles(thetaDeg, phiDeg);
  return [ux * distance, uy * distance, uz * distance];
}

export function createObservation(seed: string, nowMs = 0): ObservationState {
  const rng = { rng_state: hashSeed(JSON.stringify(['deep-sky-v1', seed])) };
  const irDist = 20 + 2.5 * uniform(rng);
  const irTheta = 28 + 44 * uniform(rng), irPhi = 14 + 24 * uniform(rng);
  const nuDist = 50 + 4 * uniform(rng);
  const nuTheta = 125 + 60 * uniform(rng), nuPhi = -32 + 20 * uniform(rng);
  const gwDist = 2900 + 200 * uniform(rng);
  const gwTheta = 230 + 70 * uniform(rng), gwPhi = 18 + 30 * uniform(rng);
  return {
    theta_deg: 0, phi_deg: 0, omega_deg2: FULL_SKY_DEG2,
    dwell_anchor_sim_ms: nowMs, slew_ready_sim_ms: nowMs,
    sources: [
      {
        source_id: 'deep:ir:1', band: 'ir', messenger: 'em',
        local_pos_vec3: pointAt(irDist, irTheta, irPhi), local_velocity_vec3: [0, 0, 0], progenitor_unstable: false,
        start_sim_s: 0, end_sim_s: null, pre_epoch: true,
        source_strength: 0.001, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
        is_decoy: false, is_predecessor_monument: false,
      },
      {
        source_id: 'deep:nu:1', band: 'neutrino', messenger: 'neutrino',
        local_pos_vec3: pointAt(nuDist, nuTheta, nuPhi), local_velocity_vec3: [0, 0, 0], progenitor_unstable: false,
        start_sim_s: 0, end_sim_s: null, pre_epoch: true,
        source_strength: 0.008, extinction_per_ly: 0, em_stealth_at_emission: 0.0001,
        is_decoy: false, is_predecessor_monument: false,
      },
      {
        source_id: 'deep:gw:1', band: 'gw', messenger: 'gw',
        local_pos_vec3: pointAt(gwDist, gwTheta, gwPhi), local_velocity_vec3: [0, 0, 0], progenitor_unstable: false,
        start_sim_s: 0, end_sim_s: null, pre_epoch: true,
        source_strength: 0.080, extinction_per_ly: 0, em_stealth_at_emission: 0,
        is_decoy: false, is_predecessor_monument: false,
      },
    ],
  };
}

function dot(a: Point3, b: Point3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function unitFrom(origin: Point3, target: Point3): { dir: [number, number, number]; distance: number } {
  const dx = target[0] - origin[0], dy = target[1] - origin[1], dz = target[2] - origin[2];
  const distance = Math.hypot(dx, dy, dz);
  const scale = distance > 0 ? 1 / distance : 1;
  return { dir: [dx * scale, dy * scale, dz * scale], distance };
}

export function orientTelescope(
  state: ObservationState | undefined,
  evolution: EvolutionState,
  nowMs: number,
  action: Extract<SeatCommandEnvelope['action'], { type: 'orient_telescope' }>,
): void {
  if (!state) throw new SimError('OBSERVATION_UNAVAILABLE', 409);
  const level = evolution.tech_levels_5.obs;
  if (level < 1) throw new SimError('TELESCOPE_LOCKED', 409);
  if (observationPowerFraction(evolution) === 0) throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  if (action.omega_deg2 < MIN_TELESCOPE_OMEGA_DEG2[level]!) throw new SimError('SOLID_ANGLE_BELOW_MINIMUM', 422);
  const oldDir = directionFromAngles(state.theta_deg, state.phi_deg);
  const nextDir = directionFromAngles(action.theta_deg, action.phi_deg);
  const angleDeg = Math.acos(Math.max(-1, Math.min(1, dot(oldDir, nextDir)))) * 180 / Math.PI;
  const slewMs = level === 4 && action.omega_deg2 < FULL_SKY_DEG2 && angleDeg > 15 ? LV4_SLEW_MS : 0;
  if (!Number.isSafeInteger(nowMs + slewMs)) throw new SimError('TIME_OUT_OF_RANGE', 422);
  state.theta_deg = action.theta_deg % 360;
  state.phi_deg = action.phi_deg;
  state.omega_deg2 = action.omega_deg2;
  state.slew_ready_sim_ms = nowMs + slewMs;
  state.dwell_anchor_sim_ms = nowMs + slewMs;
}

export function telescopeStatus(state: ObservationState | undefined, evolution: EvolutionState, nowMs: number) {
  if (!state) return undefined;
  const effectiveMs = evolution.halted_sim_ms ?? nowMs;
  if (state.omega_deg2 >= FULL_SKY_DEG2 || evolution.tech_levels_5.obs < 1 || observationPowerFraction(evolution) === 0) {
    return {
      theta_deg: state.theta_deg, phi_deg: state.phi_deg, omega_deg2: state.omega_deg2,
      dwell_real_s: 0, slew_rem_real_s: 0, eta_int: state.omega_deg2 >= FULL_SKY_DEG2 ? 1 : 0,
    };
  }
  if (effectiveMs < state.slew_ready_sim_ms) {
    return {
      theta_deg: state.theta_deg, phi_deg: state.phi_deg, omega_deg2: state.omega_deg2,
      dwell_real_s: 0, slew_rem_real_s: (state.slew_ready_sim_ms - effectiveMs) / 1000 / KAPPA_T, eta_int: 0,
    };
  }
  const dwell_real_s = (effectiveMs - state.dwell_anchor_sim_ms) / 1000 / KAPPA_T;
  const tau = 2.5 * Math.log(FULL_SKY_DEG2 / state.omega_deg2);
  const eta_int = tau <= 0 ? 1 : Math.min(1, Math.max(0, -Math.expm1(-dwell_real_s / tau)));
  return { theta_deg: state.theta_deg, phi_deg: state.phi_deg, omega_deg2: state.omega_deg2, dwell_real_s, slew_rem_real_s: 0, eta_int };
}

function coarseDirection(seed: string, sourceId: string, truth: [number, number, number], sigmaRad: number): [number, number, number] {
  const rng = { rng_state: hashSeed(JSON.stringify(['coarse-dir-v1', seed, sourceId])) };
  // Deterministic fixed-axis offset scaled by current angular uncertainty; shrinks smoothly as SNR improves.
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
  const ca = Math.cos(offsetAngle), sa = Math.sin(offsetAngle);
  const px = ca * truth[0] + sa * (Math.cos(az) * e1[0] + Math.sin(az) * e2[0]);
  const py = ca * truth[1] + sa * (Math.cos(az) * e1[1] + Math.sin(az) * e2[1]);
  const pz = ca * truth[2] + sa * (Math.cos(az) * e1[2] + Math.sin(az) * e2[2]);
  const norm = Math.hypot(px, py, pz) || 1;
  return [px / norm, py / norm, pz / norm];
}

function stationGain(messenger: WaveSource['messenger'], obsLevel: number, infoPoints: number, powerFrac: number): number {
  const base = messenger === 'em' ? SURVEY_GAIN_EM[obsLevel]! : messenger === 'neutrino' ? GAIN_NU[obsLevel]! : GAIN_GW[obsLevel]!;
  return base * capabilityMultiplier(infoPoints) * powerFrac;
}

function evaluateAtStation(source: WaveSource, stationPos: Point3, sampleSimS: number, obsLevel: number, gain: number, emClutterRatio = 1) {
  if (sampleSimS < 0 || gain <= 0) return undefined;
  const { dir, distance } = unitFrom(stationPos, source.local_pos_vec3);
  const shiftS = source.pre_epoch ? distance * SIM_SECONDS_PER_YEAR : 0;
  const segment = {
    messenger: source.messenger,
    start_sim_s: source.start_sim_s,
    end_sim_s: source.end_sim_s === null ? sampleSimS + shiftS + SIM_SECONDS_PER_YEAR : source.end_sim_s + shiftS,
    source_strength: source.source_strength,
    extinction_per_ly: source.extinction_per_ly,
    em_stealth_at_emission: source.em_stealth_at_emission,
  };
  const noise = source.messenger === 'em' ? BG_NOISE * Math.max(1, emClutterRatio) : BG_NOISE;
  const received = receiveSignal(segment, {
    now_sim_s: sampleSimS + shiftS,
    distance_ly: distance,
    observation_level: obsLevel,
    gain,
    noise,
    dissipation_threshold: DISSIPATION[source.messenger],
  });
  return { ...received, dir, distance, arrive_sim_s: source.pre_epoch ? source.start_sim_s : source.start_sim_s + distance * SIM_SECONDS_PER_YEAR };
}

export interface RemoteStationCandidate {
  star: CatalogStar;
  t_joined_source_sim_s: number;
  synchronized: boolean;
  access?: z.infer<typeof stationAccessSchema>;
}

export interface ObservationExtras {
  clutterRatio?: number;
  echoLocks?: Record<string, { arrive_sim_ms: number; message?: string }>;
  extraSources?: readonly WaveSource[];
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
  const obsLevel = evolution.tech_levels_5.obs;
  const powerFrac = observationPowerFraction(evolution);
  if (obsLevel < 1 || powerFrac <= 0) return [];

  const infoPoints = evolution.capability_points?.information ?? 0;
  const infoMult = capabilityMultiplier(infoPoints);
  const clutterRatio = extras.clutterRatio ?? 1;
  const status = telescopeStatus(state, evolution, effectiveMs)!;
  const pointing = directionFromAngles(state.theta_deg, state.phi_deg);
  const cosHalfFov = 1 - 2 * Math.min(FULL_SKY_DEG2, state.omega_deg2) / FULL_SKY_DEG2;
  const seed = evolution.growth?.seed ?? 'reference';
  const results: z.infer<typeof observationSchema>[] = [];
  const allSources = extras.extraSources?.length ? [...state.sources, ...extras.extraSources] : state.sources;

  for (const source of allSources) {
    const baseGain = stationGain(source.messenger, obsLevel, infoPoints, powerFrac);
    if (baseGain <= 0) continue;
    const { dir, distance } = unitFrom(core.local_pos_vec3, source.local_pos_vec3);
    const inBeam = source.messenger === 'em' && state.omega_deg2 < FULL_SKY_DEG2 && status.slew_rem_real_s === 0 && dot(dir, pointing) >= cosHalfFov;
    const focusMult = inBeam ? 1 + status.eta_int * (Math.sqrt(FULL_SKY_DEG2 / state.omega_deg2) - 1) : 1;
    const primary = evaluateAtStation(source, core.local_pos_vec3, nowSimS, obsLevel, baseGain * focusMult, clutterRatio);
    if (!primary || primary.snr < 1 || primary.dissipation_margin_ratio < 1) continue;

    // Collect remote stations whose observation sample has causally arrived at A under active authorization.
    const stations: Point3[] = [core.local_pos_vec3];
    for (const remote of remotes) {
      const dCore = Math.hypot(
        remote.star.local_pos_vec3[0] - core.local_pos_vec3[0],
        remote.star.local_pos_vec3[1] - core.local_pos_vec3[1],
        remote.star.local_pos_vec3[2] - core.local_pos_vec3[2],
      );
      const sampleSimS = nowSimS - dCore * SIM_SECONDS_PER_YEAR;
      if (sampleSimS < remote.t_joined_source_sim_s) continue;
      const grant = remote.access?.observations;
      const authorized = remote.synchronized || (!!grant && sampleSimS >= grant.granted_source_sim_s && sampleSimS < grant.valid_until_sim_s);
      if (!authorized) continue;
      const remoteGain = stationGain(source.messenger, obsLevel, 0, 1);
      const remoteSample = evaluateAtStation(source, remote.star.local_pos_vec3, sampleSimS, obsLevel, remoteGain);
      if (remoteSample && remoteSample.snr >= 1) stations.push(remote.star.local_pos_vec3);
    }

    let maxSpan = 0, maxTransverse = 0;
    for (let i = 0; i < stations.length; i++) {
      for (let j = i + 1; j < stations.length; j++) {
        const a = stations[i]!, b = stations[j]!;
        const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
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
        kind: 'weak', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band, messenger_class: 'neutrino', snr_current: primary.snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarseDirection(seed, source.source_id, dir, sigma), dir_sigma_rad: sigma,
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
        const posSigma = Math.max(0.05, distance * 0.12 / effSnr);
        results.push(observationSchema.parse({
          kind: 'ranged', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
          band: source.band, messenger_class: 'gw', snr_current: effSnr,
          dissipation_margin_ratio: primary.dissipation_margin_ratio,
          coarse_dir_vec3: coarse, dir_sigma_rad: sigma, local_dir_vec3: dir,
          ranging_evidence: 'gw_triangulation', local_pos_vec3: source.local_pos_vec3,
          target_node_id: source.source_id, t_source_sim_s: Math.max(0, nowSimS - distance * SIM_SECONDS_PER_YEAR),
          pos_sigma_ly: posSigma, local_velocity_vec3: source.local_velocity_vec3,
          vel_sigma_mps: 500 / effSnr, progenitor_unstable: source.progenitor_unstable,
        }));
      } else {
        results.push(observationSchema.parse({
          kind: 'weak', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
          band: source.band, messenger_class: 'gw', snr_current: primary.snr,
          dissipation_margin_ratio: primary.dissipation_margin_ratio,
          coarse_dir_vec3: coarse, dir_sigma_rad: sigma,
        }));
      }
      continue;
    }

    // EM channel: weak (1 <= SNR < 5) -> bearing (SNR >= 5, single station) -> ranged (SNR >= 5 + arrived parallax baseline or two-way echo).
    const echo = extras.echoLocks?.[source.source_id];
    const hasEcho = !!echo && echo.arrive_sim_ms <= effectiveMs;
    const bPerp = maxTransverse > 0 ? Math.max(0.01, maxTransverse) : 0.01;
    const baselineBoost = maxTransverse > 0 ? 1 + BETA_BASELINE[obsLevel]! * Math.log(Math.max(1, bPerp / 0.01)) : 1;
    const echoBoost = hasEcho ? Math.max(3.5, 5.2 / Math.max(0.1, primary.snr * baselineBoost)) : 1;
    const snr = primary.snr * baselineBoost * echoBoost;
    const sigma = PSF_RAD[obsLevel]! / snr;
    const coarse = coarseDirection(seed, source.source_id, dir, sigma);
    if (snr < 5) {
      results.push(observationSchema.parse({
        kind: 'weak', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band, messenger_class: 'em', snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse, dir_sigma_rad: sigma,
      }));
      continue;
    }
    const posSigma = maxTransverse >= 0.1 ? distance * (distance / maxTransverse) * sigma : Infinity;
    const decoyFlag = source.is_decoy && snr * infoMult >= 8 ? { is_decoy_verified: true } : {};
    const pingField = hasEcho && echo.message ? { ping_payload: echo.message } : {};
    if (posSigma < distance * 0.5 || hasEcho) {
      const evidence = posSigma < distance * 0.5 ? 'parallax' : 'two_way_echo';
      const finalPosSigma = posSigma < distance * 0.5 ? posSigma : 0.02;
      results.push(observationSchema.parse({
        kind: 'ranged', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band, messenger_class: 'em', snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse, dir_sigma_rad: sigma, local_dir_vec3: dir,
        ...decoyFlag, ...pingField,
        ranging_evidence: evidence, local_pos_vec3: source.local_pos_vec3,
        target_node_id: source.source_id,
        ...(distance <= 25 && !source.is_decoy ? { navigation_node_id: source.source_id } : {}),
        t_source_sim_s: Math.max(0, nowSimS - distance * SIM_SECONDS_PER_YEAR),
        pos_sigma_ly: finalPosSigma, local_velocity_vec3: source.local_velocity_vec3,
        vel_sigma_mps: 200 / snr, progenitor_unstable: source.progenitor_unstable,
      }));
    } else {
      results.push(observationSchema.parse({
        kind: 'bearing', event_id: source.source_id, t_arrive_sim_s: primary.arrive_sim_s,
        band: source.band, messenger_class: 'em', snr_current: snr,
        dissipation_margin_ratio: primary.dissipation_margin_ratio,
        coarse_dir_vec3: coarse, dir_sigma_rad: sigma, local_dir_vec3: dir,
        ...decoyFlag,
      }));
    }
  }
  return results;
}

export function validateObservation(state: ObservationState, evolution: EvolutionState, nowMs: number): void {
  const limit = evolution.halted_sim_ms ?? nowMs;
  if (state.dwell_anchor_sim_ms !== state.slew_ready_sim_ms || state.slew_ready_sim_ms > limit + LV4_SLEW_MS
    || new Set(state.sources.map(s => s.source_id)).size !== state.sources.length
    || state.sources.some(s => s.end_sim_s !== null && s.end_sim_s < s.start_sim_s)) {
    throw new SimError('INVALID_OBSERVATION_SNAPSHOT', 422);
  }
}
