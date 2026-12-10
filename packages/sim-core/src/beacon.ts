import { z } from 'zod';
import {
  KAPPA_T,
  SIM_SECONDS_PER_YEAR,
  achievementIdSchema,
  type AchievementId,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { currentObservatoryTier, observationPowerFraction, type EvolutionState } from './evolution.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { RHO_STAR_LOCAL, type GalacticEnvironment } from './galaxy.js';
import { waveSourceSchema, type WaveSource } from './observation.js';
import { activeMechanics } from './runtime-config.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const vec3 = z.tuple([finite, finite, finite]);

export const neighborSignalSchema = z.object({
  signal_id: z.string().min(1).max(64),
  pos_vec3: vec3,
  emit_start_sim_s: finite,
  emit_end_sim_s: finite,
  band: z.enum(['ir', 'radio', 'nir_laser']),
  source_strength: nonnegative,
}).strict();
export type NeighborSignal = z.infer<typeof neighborSignalSchema>;

export const beaconStateSchema = z.object({
  ping_ready_sim_ms: integer.default(0),
  echoes_received: integer.default(0),
  echo_locks: z.record(
    z.object({
      arrive_sim_ms: integer,
      counted: z.boolean().default(false),
      message: z.string().max(280).optional(),
    }).strict(),
  ).default({}),
  neighbors: z.array(neighborSignalSchema).default([]),
  achievements: z.array(z.object({ id: achievementIdSchema, unlocked_sim_s: nonnegative }).strict()).default([]),
  peer_sources: z.array(waveSourceSchema).optional(),
  peer_checked_ms: integer.optional(),
  epitaph_broadcasted: z.boolean().optional(),
}).strict();
export type BeaconState = z.infer<typeof beaconStateSchema>;

export function createBeacon(seed: string, env?: Pick<GalacticEnvironment, 'rho_star'>): BeaconState {
  const rng = { rng_state: hashSeed(JSON.stringify(['peaceful-neighbors-v1', seed])) };
  // Neighbor spacing scales inversely with local stellar density cube-root (rho_solar / rho_star)^(1/3).
  const densityScale = env
    ? Math.max(0.55, Math.min(1.8, (RHO_STAR_LOCAL / Math.max(0.00025, env.rho_star)) ** (1 / 3)))
    : 1;
  const neighbors: NeighborSignal[] = [];
  const bands = ['radio', 'ir', 'nir_laser'] as const;
  for (let i = 0; i < 3; i++) {
    const baseDist = i === 2 ? 120 + 60 * uniform(rng) : 35 + 35 * uniform(rng);
    const dist = baseDist * densityScale;
    const cosT = uniform(rng) * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = uniform(rng) * 2 * Math.PI;
    const pos: [number, number, number] = [dist * sinT * Math.cos(phi), dist * sinT * Math.sin(phi), dist * cosT];
    const emitStart = 40 + Math.round(40 * uniform(rng));
    neighbors.push({
      signal_id: `neighbor:${i + 1}`,
      pos_vec3: pos,
      emit_start_sim_s: emitStart * SIM_SECONDS_PER_YEAR,
      emit_end_sim_s: (emitStart + 1_200) * SIM_SECONDS_PER_YEAR,
      band: bands[i]!,
      source_strength: i === 2 ? 0.045 : 0.018,
    });
  }
  return beaconStateSchema.parse({ neighbors });
}

export function neighborWaveSources(state: BeaconState | undefined): WaveSource[] {
  if (!state) return [];
  return state.neighbors.map(n => ({
    source_id: n.signal_id,
    band: n.band,
    messenger: 'em' as const,
    local_pos_vec3: n.pos_vec3,
    start_sim_s: Math.max(0, n.emit_start_sim_s),
    end_sim_s: Math.max(0, n.emit_end_sim_s),
    pre_epoch: false,
    source_strength: n.source_strength,
    extinction_per_ly: 0.0002,
    em_stealth_at_emission: 1,
  }));
}

export function unlockAchievement(state: BeaconState | undefined, id: AchievementId, nowSimS: number): boolean {
  if (!state || state.achievements.some(a => a.id === id)) return false;
  state.achievements.push({ id, unlocked_sim_s: nowSimS });
  return true;
}

export function sendBeaconPing(
  state: BeaconState,
  evolution: EvolutionState,
  corePos: readonly [number, number, number],
  sources: readonly WaveSource[],
  nowMs: number,
  rawDir: readonly [number, number, number],
  message?: string,
): void {
  if (currentObservatoryTier(evolution) < 1) throw new SimError('OBSERVATORY_REQUIRED', 409);
  if (observationPowerFraction(evolution) <= 0) throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  if (state.ping_ready_sim_ms > nowMs) throw new SimError('BEACON_ON_COOLDOWN', 409);

  const norm = Math.hypot(rawDir[0], rawDir[1], rawDir[2]);
  if (norm === 0) throw new SimError('INVALID_COMMAND', 400);
  const dir: [number, number, number] = [rawDir[0] / norm, rawDir[1] / norm, rawDir[2] / norm];

  const allSources = [...sources, ...neighborWaveSources(state)];
  for (const src of allSources) {
    const dx = src.local_pos_vec3[0] - corePos[0];
    const dy = src.local_pos_vec3[1] - corePos[1];
    const dz = src.local_pos_vec3[2] - corePos[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0) continue;
    const cosAng = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / dist;
    if (cosAng >= Math.cos((8 * Math.PI) / 180)) {
      const echoArrive = nowMs + Math.ceil(2 * dist * YEAR_MS);
      if (Number.isSafeInteger(echoArrive)) {
        state.echo_locks[src.source_id] = {
          arrive_sim_ms: echoArrive,
          counted: false,
          ...(message ? { message } : {}),
        };
      }
    }
  }
  state.ping_ready_sim_ms = nowMs + Math.round(activeMechanics().beacon.ping_cooldown_years * YEAR_MS);
}

export function nextBeaconTime(state: BeaconState | undefined, haltedSimMs: number | null, nowMs: number): number {
  if (!state || haltedSimMs !== null) return Infinity;
  let next = Infinity;
  for (const echo of Object.values(state.echo_locks)) {
    if (!echo.counted && echo.arrive_sim_ms > nowMs) next = Math.min(next, echo.arrive_sim_ms);
  }
  return next;
}

export function settleBeacon(state: BeaconState | undefined, nowMs: number): boolean {
  if (!state) return false;
  let changed = false;
  for (const [sourceId, echo] of Object.entries(state.echo_locks)) {
    if (!echo.counted && echo.arrive_sim_ms <= nowMs) {
      echo.counted = true;
      state.echoes_received++;
      if (sourceId.startsWith('neighbor:') || sourceId.startsWith('deep:')) {
        unlockAchievement(state, 'simultaneous_gaze', nowMs / 1000);
      }
      changed = true;
    }
  }
  return changed;
}

export function projectBeacon(state: BeaconState | undefined, evolution: EvolutionState, nowMs: number) {
  const eff = evolution.halted_sim_ms ?? nowMs;
  const can_ping =
    currentObservatoryTier(evolution) >= 1 &&
    observationPowerFraction(evolution) > 0 &&
    (state?.ping_ready_sim_ms ?? 0) <= eff;
  return {
    can_ping,
    ping_cd_rem_real_s: state ? Math.max(0, state.ping_ready_sim_ms - eff) / 1000 / KAPPA_T : 0,
    echoes_received: state?.echoes_received ?? 0,
  };
}

export function validateBeacon(state: BeaconState): void {
  if (new Set(state.achievements.map(a => a.id)).size !== state.achievements.length) {
    throw new SimError('INVALID_BEACON_SNAPSHOT', 422);
  }
}
