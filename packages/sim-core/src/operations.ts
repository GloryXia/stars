import { z } from 'zod';
import {
  KAPPA_T, SIM_SECONDS_PER_YEAR, achievementIdSchema, posthumousCallbackSchema, rayTypeSchema,
  type AchievementId, type RayType,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const vec3 = z.tuple([finite, finite, finite]);

export const LY_M = 9.4607304725808e15;
export const ND_BEAM_PROTOTYPE_POWER_W = 2.0e26;
export const ND_BEAM_COHERENT_APERTURE_M = 3.0e10;
export const ND_BEAM_INCOHERENT_APERTURE_M = 1.0e4;
const ND_BEAM_EFF = 0.50;
const ND_BEAM_LAMBDA_M = 1.0e-6;
const ND_BEAM_DWELL_S = SIM_SECONDS_PER_YEAR;
const ND_BEAM_PHI_KILL_0_J_M2 = 2.0e16;
const KAPPA_LASER = 5e-4;

export interface NicollDysonBeamOptions {
  beam_power_w?: number;
  aperture_m?: number;
  vel_sigma_mps?: number;
  dwell_s?: number;
}

export const aiArchetypeSchema = z.enum([
  'collapse_watcher',
  'gentle_voyager',
  'long_surveyor',
  'phantom_shellmaker',
  'singularity_deterrent',
]);
export type AiArchetype = z.infer<typeof aiArchetypeSchema>;

export const decoyProbeSchema = z.object({
  probe_id: z.string().min(1).max(128),
  dir_vec3: vec3,
  launched_sim_ms: integer,
  expires_sim_ms: integer,
}).strict();

export const inFlightStrikeSchema = z.object({
  strike_id: z.string().min(1).max(128),
  ray_type: z.enum(['kinetic_pulse', 'rkv', 'berserker', 'dyson_beam', 'induce_grb']),
  target_node_id: z.string().min(1).max(128),
  target_pos_vec3: vec3,
  origin_host: z.string().min(1).max(128).optional(),
  origin_pos_vec3: vec3.optional(),
  progenitor_unstable: z.boolean(),
  sigma_perp_m: nonnegative,
  beam_power_w: nonnegative.optional(),
  aperture_m: nonnegative.positive().optional(),
  vel_sigma_mps: nonnegative.optional(),
  fire_sim_ms: integer.optional(),
  beam_fired: z.boolean().optional(),
  charge: z.object({ since_ms: integer, input_w: nonnegative, stored_j: nonnegative }).strict().optional(),
  launch_sim_ms: integer,
  arrive_sim_ms: integer,
}).strict();

export const berserkerHazardSchema = z.object({
  threat_id: z.string().min(1).max(128),
  infected_node_id: z.string().min(1).max(128),
  spread_due_sim_ms: integer,
}).strict();

export const clutterShellSchema = z.object({
  shell_id: z.string().min(1).max(128),
  arrive_sim_ms: integer,
  end_sim_ms: integer,
  clutter_ratio_delta: nonnegative,
}).strict();

export const overlapContestSchema = z.object({
  node_id: z.string().min(1).max(128),
  arrive_sim_ms: integer,
  contested_fraction: nonnegative.max(1),
  cleared: z.boolean().default(false),
}).strict();

export const neighborAiSeatSchema = z.object({
  ai_id: z.string().min(1).max(64),
  archetype: aiArchetypeSchema,
  pos_vec3: vec3,
  r_persist: nonnegative.positive(),
  is_decoy: z.boolean().default(false),
  alive: z.boolean().default(true),
  emit_start_sim_s: finite,
  emit_end_sim_s: finite,
  band: z.enum(['ir', 'radio', 'nir_laser', 'neutrino', 'gw']),
  messenger: z.enum(['em', 'neutrino', 'gw']),
  source_strength: nonnegative,
}).strict();
export type NeighborAiSeat = z.infer<typeof neighborAiSeatSchema>;

export const migrationStateSchema = z.object({
  destination_node_id: z.string().min(1).max(128),
  launch_sim_ms: integer,
  arrive_sim_ms: integer,
}).strict();

export const operationsStateSchema = z.object({
  beacon_ready_sim_ms: integer.default(0),
  strike_ready_sim_ms: integer.default(0),
  migrate_ready_sim_ms: integer.default(0),
  recoil_until_sim_ms: integer.default(0),
  monument_active: z.boolean().default(false),
  fired_any_strike: z.boolean().default(false),
  decoys: z.array(decoyProbeSchema).default([]),
  strikes: z.array(inFlightStrikeSchema).default([]),
  berserker_threats: z.array(berserkerHazardSchema).default([]),
  migration: migrationStateSchema.nullable().default(null),
  echo_locks: z.record(z.object({ arrive_sim_ms: integer, message: z.string().max(280).optional() }).strict()).default({}),
  clutter_shells: z.array(clutterShellSchema).default([]),
  lurk_anchor_sim_ms: integer.nullable().default(null),
  overlaps: z.array(overlapContestSchema).default([]),
  neighbors: z.array(neighborAiSeatSchema).default([]),
  achievements: z.array(z.object({ id: achievementIdSchema, unlocked_sim_s: nonnegative }).strict()).default([]),
  peak_obs_level: z.number().int().min(0).max(4).default(0),
  peak_confirmed_stars: integer.min(1).default(1),
  peak_info_mult: nonnegative.default(1),
  first_lock_sim_ms: integer.nullable().default(null),
}).strict();
export type OperationsState = z.infer<typeof operationsStateSchema>;

/**
 * Nicoll-Dyson beam dose closure (GDD §7.3 & docs/specs/DYSON-THERMODYNAMICS-AND-BEAM.md).
 * Defaults match the legacy §7.3 prototype benchmark; live local-engineering seats pass
 * actual installed Dyson capture power, coherent/incoherent aperture, and transverse velocity error.
 */
export function nicollDysonDose(
  distLy: number,
  sigmaImpactPerpM: number,
  rPersistNode = 1,
  options: NicollDysonBeamOptions = {},
) {
  const safeDist = Math.max(0, distLy);
  const dM = safeDist * LY_M;
  const beamPowerW = options.beam_power_w ?? ND_BEAM_PROTOTYPE_POWER_W;
  const apertureM = options.aperture_m ?? ND_BEAM_COHERENT_APERTURE_M;
  const dwellS = options.dwell_s ?? ND_BEAM_DWELL_S;
  const velSigmaMps = Math.max(0, options.vel_sigma_mps ?? 0);
  const r_diff_m = (1.22 * ND_BEAM_LAMBDA_M * dM) / apertureM;
  const r_lead_m = velSigmaMps * safeDist * SIM_SECONDS_PER_YEAR;
  const r_spot_m = Math.max(r_diff_m, r_lead_m, Math.max(1, sigmaImpactPerpM));
  const tauLaser = KAPPA_LASER * safeDist;
  const i_target_w_m2 = (beamPowerW * ND_BEAM_EFF * Math.exp(-tauLaser)) / (Math.PI * r_spot_m * r_spot_m);
  const phi_recv_j_m2 = i_target_w_m2 * dwellS;
  const phi_kill_j_m2 = ND_BEAM_PHI_KILL_0_J_M2 * Math.max(1, rPersistNode);
  return { r_diff_m, r_lead_m, r_spot_m, i_target_w_m2, phi_recv_j_m2, phi_kill_j_m2, kill: phi_recv_j_m2 >= phi_kill_j_m2 };
}

export function sampleAiArchetype(u: number): AiArchetype {
  if (u < 0.30) return 'collapse_watcher';
  if (u < 0.60) return 'gentle_voyager';
  if (u < 0.75) return 'long_surveyor';
  if (u < 0.85) return 'phantom_shellmaker';
  return 'singularity_deterrent';
}

export function createOperations(seed: string): OperationsState {
  const rng = { rng_state: hashSeed(JSON.stringify(['operations-ai-v1', seed])) };
  // Seed 3 ecological AI seats in the outer causal cone (t_arrive >= 140 sim yr) obeying identical physics.
  const neighbors: NeighborAiSeat[] = [];
  for (let i = 0; i < 3; i++) {
    const archetype = sampleAiArchetype(uniform(rng));
    const dist = archetype === 'long_surveyor' ? 180 + 80 * uniform(rng) : 45 + 35 * uniform(rng);
    const cosT = uniform(rng) * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = uniform(rng) * 2 * Math.PI;
    const pos: [number, number, number] = [dist * sinT * Math.cos(phi), dist * sinT * Math.sin(phi), dist * cosT];
    const is_decoy = archetype === 'phantom_shellmaker';
    const emitStart = 120 + Math.round(40 * uniform(rng));
    neighbors.push({
      ai_id: `ai:${archetype}:${i + 1}`,
      archetype,
      pos_vec3: pos,
      r_persist: archetype === 'singularity_deterrent' ? 6.0 : archetype === 'collapse_watcher' ? 3.5 : 2.2,
      is_decoy,
      alive: true,
      emit_start_sim_s: emitStart * SIM_SECONDS_PER_YEAR,
      emit_end_sim_s: (emitStart + 600) * SIM_SECONDS_PER_YEAR,
      band: is_decoy ? 'radio' : archetype === 'long_surveyor' ? 'nir_laser' : 'ir',
      messenger: 'em',
      source_strength: is_decoy ? 0.05 : archetype === 'singularity_deterrent' ? 0.080 : 0.012,
    });
  }
  return operationsStateSchema.parse({ neighbors });
}

export function unlockAchievement(state: OperationsState | undefined, id: AchievementId, nowSimS: number): boolean {
  if (!state || state.achievements.some(a => a.id === id)) return false;
  state.achievements.push({ id, unlocked_sim_s: nowSimS });
  return true;
}

export function localClutterRatio(state: OperationsState | undefined, nowMs: number): number {
  if (!state) return 1;
  let ratio = 1;
  for (const shell of state.clutter_shells) {
    if (nowMs >= shell.arrive_sim_ms && nowMs < shell.end_sim_ms) ratio += shell.clutter_ratio_delta;
  }
  return ratio;
}

export function currentOverlapPct(state: OperationsState | undefined, nowMs: number): number {
  if (!state) return 0;
  let pct = 0;
  for (const ov of state.overlaps) {
    if (ov.cleared || nowMs < ov.arrive_sim_ms) continue;
    const decades = Math.floor((nowMs - ov.arrive_sim_ms) / (10 * YEAR_MS));
    if (decades > 0) pct += decades * 2 * ov.contested_fraction;
  }
  return pct;
}

export function rayPrerequisites(rayType: RayType): { kind: 'beacon' | 'strike'; minLevel: number; cdYears: number; recoilYears: number } {
  switch (rayType) {
    case 'ping': return { kind: 'beacon', minLevel: 1, cdYears: 5, recoilYears: 0 };
    case 'laser': return { kind: 'beacon', minLevel: 2, cdYears: 15, recoilYears: 5 };
    case 'decoy_probe': return { kind: 'beacon', minLevel: 3, cdYears: 45, recoilYears: 5 };
    case 'kinetic_pulse': return { kind: 'strike', minLevel: 1, cdYears: 15, recoilYears: 10 };
    case 'rkv': return { kind: 'strike', minLevel: 2, cdYears: 45, recoilYears: 15 };
    case 'berserker': return { kind: 'strike', minLevel: 3, cdYears: 90, recoilYears: 15 };
    case 'dyson_beam': return { kind: 'strike', minLevel: 4, cdYears: 120, recoilYears: 20 };
    case 'induce_grb': return { kind: 'strike', minLevel: 4, cdYears: 180, recoilYears: 15 };
  }
}

export function isMigrationPlumeActive(migration: OperationsState['migration'], nowMs: number): boolean {
  if (!migration) return false;
  return nowMs < migration.launch_sim_ms + 10 * YEAR_MS || nowMs >= migration.arrive_sim_ms - 10 * YEAR_MS;
}

export function projectOperations(state: OperationsState | undefined, haltedSimMs: number | null, nowMs: number) {
  if (!state) return undefined;
  const eff = haltedSimMs ?? nowMs;
  const activeDecoys = state.decoys.filter(d => d.expires_sim_ms > eff).length;
  const activeStrikes = state.strikes.filter(s => s.arrive_sim_ms > eff).length;
  return {
    beacon_cd_rem_real_s: Math.max(0, state.beacon_ready_sim_ms - eff) / 1000 / KAPPA_T,
    strike_cd_rem_real_s: Math.max(0, state.strike_ready_sim_ms - eff) / 1000 / KAPPA_T,
    decoy_active_count: activeDecoys,
    strikes_in_flight_count: activeStrikes,
    m_recoil_active: haltedSimMs === null && (state.recoil_until_sim_ms > eff || isMigrationPlumeActive(state.migration, eff)),
    monument_active: state.monument_active,
  };
}

export function nextOperationsTime(state: OperationsState | undefined, haltedSimMs: number | null, nowMs: number, stealthActive: boolean): number {
  if (!state || haltedSimMs !== null) return Infinity;
  let next = Infinity;
  if (state.recoil_until_sim_ms > nowMs) next = Math.min(next, state.recoil_until_sim_ms);
  if (state.migration) {
    const accelEnd = state.migration.launch_sim_ms + 10 * YEAR_MS;
    const decelStart = state.migration.arrive_sim_ms - 10 * YEAR_MS;
    if (accelEnd > nowMs) next = Math.min(next, accelEnd);
    if (decelStart > nowMs) next = Math.min(next, decelStart);
    if (state.migration.arrive_sim_ms > nowMs) next = Math.min(next, state.migration.arrive_sim_ms);
  }
  for (const d of state.decoys) if (d.expires_sim_ms > nowMs) next = Math.min(next, d.expires_sim_ms);
  for (const s of state.strikes) {
    if (s.fire_sim_ms !== undefined && !s.beam_fired && s.fire_sim_ms > nowMs) next = Math.min(next, s.fire_sim_ms);
    if (s.arrive_sim_ms > nowMs) next = Math.min(next, s.arrive_sim_ms);
  }
  for (const b of state.berserker_threats) if (b.spread_due_sim_ms > nowMs) next = Math.min(next, b.spread_due_sim_ms);
  for (const echo of Object.values(state.echo_locks)) if (echo.arrive_sim_ms > nowMs) next = Math.min(next, echo.arrive_sim_ms);
  for (const shell of state.clutter_shells) {
    if (shell.arrive_sim_ms > nowMs) next = Math.min(next, shell.arrive_sim_ms);
    if (shell.end_sim_ms > nowMs) next = Math.min(next, shell.end_sim_ms);
  }
  if (stealthActive && state.lurk_anchor_sim_ms !== null) {
    const lurkGoal = state.lurk_anchor_sim_ms + 20 * YEAR_MS;
    if (lurkGoal > nowMs) next = Math.min(next, lurkGoal);
  }
  for (const ov of state.overlaps) {
    if (ov.cleared) continue;
    if (ov.arrive_sim_ms > nowMs) next = Math.min(next, ov.arrive_sim_ms);
    else {
      const nextDecade = ov.arrive_sim_ms + (Math.floor((nowMs - ov.arrive_sim_ms) / (10 * YEAR_MS)) + 1) * 10 * YEAR_MS;
      if (Number.isSafeInteger(nextDecade)) next = Math.min(next, nextDecade);
    }
  }
  return next;
}

/** Evaluate posthumous light-cone callbacks (GDD §7.4) without leaking coordinates or directions. */
export function evaluatePosthumousCallback(
  ops: OperationsState | undefined,
  extinctSimS: number,
  nowSimS: number,
  existingIds: ReadonlySet<string>,
  candidates: ReadonlyArray<{
    id: string;
    dist_ly: number;
    emit_start_sim_s: number;
    emit_end_sim_s: number | null;
    band: 'ir' | 'radio' | 'nir_laser' | 'neutrino' | 'gw' | 'xray_shock';
    messenger: 'em' | 'neutrino' | 'gw';
    source_strength: number;
  }>,
): z.infer<typeof posthumousCallbackSchema>[] {
  if (!ops || ops.first_lock_sim_ms !== null || ops.peak_obs_level < 1 || nowSimS <= extinctSimS) return [];
  const surveyGain = [0, 1.0, 2.5, 8.0, 25.0][ops.peak_obs_level]!;
  const focusGain = [0, 3.16, 79.1, 2_530, 1.0e6][ops.peak_obs_level]!;
  const gwGain = ops.peak_obs_level >= 3 ? (ops.peak_obs_level === 4 ? 2.5 : 1.0) : 0;
  const triMult = ops.peak_confirmed_stars >= 3 ? 2.2 : 1;
  const out: z.infer<typeof posthumousCallbackSchema>[] = [];
  for (const c of candidates) {
    if (existingIds.has(c.id)) continue;
    const arriveStart = c.emit_start_sim_s + c.dist_ly * SIM_SECONDS_PER_YEAR;
    const arriveEnd = c.emit_end_sim_s === null ? Infinity : c.emit_end_sim_s + c.dist_ly * SIM_SECONDS_PER_YEAR;
    // Must arrive strictly after extinction and before/at nowSimS.
    if (arriveStart <= extinctSimS || arriveStart > nowSimS || nowSimS >= arriveEnd) continue;
    const dRatio = Math.max(0.01, c.dist_ly) / 4.22;
    let lockable = false;
    if (c.messenger === 'em') {
      const irrad = c.source_strength * Math.exp(-0.0002 * c.dist_ly) / (dRatio * dRatio);
      if (irrad >= 4e-7 && (irrad * focusGain * ops.peak_info_mult) / 4e-5 >= 5) lockable = true;
    } else if (c.messenger === 'gw' && gwGain > 0 && ops.peak_confirmed_stars >= 3) {
      const strain = c.source_strength / dRatio;
      if (strain >= 4e-5 / 3.5 && (strain * gwGain * ops.peak_info_mult * triMult) / 4e-5 >= 5) lockable = true;
    }
    if (lockable) {
      const strength_tier = c.messenger === 'gw' ? 'monument' : (c.source_strength * surveyGain) / (dRatio * dRatio * 4e-5) >= 5 ? 'strong' : 'weak';
      out.push({
        event_id: c.id,
        arrive_offset_sim_yr: (arriveStart - extinctSimS) / SIM_SECONDS_PER_YEAR,
        band: c.band,
        messenger_class: c.messenger,
        strength_tier,
        coeval: c.emit_start_sim_s <= extinctSimS,
      });
    }
  }
  return out;
}

export function validateOperations(state: OperationsState, nowMs: number): void {
  for (const s of state.strikes) {
    if (s.charge && (s.ray_type !== 'dyson_beam' || !s.origin_host || s.beam_fired ||
        s.fire_sim_ms === undefined || s.fire_sim_ms <= s.launch_sim_ms ||
        s.charge.since_ms < s.launch_sim_ms || s.charge.since_ms > nowMs ||
        s.charge.since_ms >= s.fire_sim_ms)) throw new SimError('INVALID_OPERATIONS_SNAPSHOT', 422);
  }
  if (state.first_lock_sim_ms !== null && state.first_lock_sim_ms > nowMs) {
    throw new SimError('INVALID_OPERATIONS_SNAPSHOT', 422);
  }
  if (new Set(state.achievements.map(a => a.id)).size !== state.achievements.length) {
    throw new SimError('INVALID_OPERATIONS_SNAPSHOT', 422);
  }
}
