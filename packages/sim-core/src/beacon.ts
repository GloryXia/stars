import { z } from 'zod';
import {
  KAPPA_T,
  SIM_SECONDS_PER_YEAR,
  achievementIdSchema,
  type AchievementId,
  type BeaconOutboundLog,
  type EchoReplyKind,
  type PublicCatalog,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { currentObservatoryTier, observationPowerFraction, type EvolutionState } from './evolution.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { RHO_STAR_LOCAL, type GalacticEnvironment } from './galaxy.js';
import { waveSourceSchema, type WaveSource } from './observation.js';
import { externalArray } from './photometry.js';
import { activeMechanics, activePhenomenaRelease } from './runtime-config.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const vec3 = z.tuple([finite, finite, finite]);

export const neighborResponderKindSchema = z.enum([
  'active_civilization',
  'automated_transponder',
  'silent_remnant',
]);
export type NeighborResponderKind = z.infer<typeof neighborResponderKindSchema>;

export const neighborSignalSchema = z.object({
  signal_id: z.string().min(1).max(64),
  pos_vec3: vec3,
  emit_start_sim_s: finite,
  emit_end_sim_s: finite,
  band: z.enum(['ir', 'radio', 'nir_laser']),
  source_strength: nonnegative,
  responder_kind: neighborResponderKindSchema.optional(),
}).strict();
export type NeighborSignal = z.infer<typeof neighborSignalSchema>;

export const echoLockOutcomeSchema = z.enum([
  'civilization_reply',
  'transponder_echo',
  'radar_reflection',
  'silent',
]);
export type EchoLockOutcome = z.infer<typeof echoLockOutcomeSchema>;

export const echoLockSchema = z.object({
  arrive_sim_ms: integer,
  sent_sim_ms: integer.optional(),
  counted: z.boolean().default(false),
  outcome: echoLockOutcomeSchema.optional(),
  independent_civ: z.boolean().optional(),
  message: z.string().max(280).optional(),
  reply_payload: z.string().max(280).optional(),
}).strict();
export type EchoLock = z.infer<typeof echoLockSchema>;

export const beaconStateSchema = z.object({
  ping_ready_sim_ms: integer.default(0),
  echoes_received: integer.default(0),
  silences_observed: integer.optional(),
  echo_locks: z.record(echoLockSchema).default({}),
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
  const responderKinds: readonly NeighborResponderKind[] = [
    'active_civilization',
    'automated_transponder',
    'silent_remnant',
  ];
  for (let i = 0; i < 3; i++) {
    const baseDist = i === 0 ? 22 + 18 * uniform(rng) : i === 1 ? 38 + 32 * uniform(rng) : 120 + 60 * uniform(rng);
    const dist = baseDist * densityScale;
    const cosT = uniform(rng) * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = uniform(rng) * 2 * Math.PI;
    const pos: [number, number, number] = [dist * sinT * Math.cos(phi), dist * sinT * Math.sin(phi), dist * cosT];
    const emitStart = i === 0 ? 15 + Math.round(20 * uniform(rng)) : 40 + Math.round(40 * uniform(rng));
    // neighbor:3 is an ancient laser flash whose source civilization falls silent before any 1.00c reply can reach it.
    const durationYr = i === 0 ? 1_600 : i === 1 ? 2_400 : 120;
    neighbors.push({
      signal_id: `neighbor:${i + 1}`,
      pos_vec3: pos,
      emit_start_sim_s: emitStart * SIM_SECONDS_PER_YEAR,
      emit_end_sim_s: (emitStart + durationYr) * SIM_SECONDS_PER_YEAR,
      band: bands[i]!,
      source_strength: i === 2 ? 0.045 : 0.018,
      responder_kind: responderKinds[i]!,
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

function inferNeighborKind(neighbor: NeighborSignal): NeighborResponderKind {
  if (neighbor.responder_kind) return neighbor.responder_kind;
  if (neighbor.signal_id === 'neighbor:2') return 'automated_transponder';
  if (neighbor.signal_id === 'neighbor:3') return 'silent_remnant';
  return 'active_civilization';
}

function classifySourceResponse(
  src: WaveSource,
  state: BeaconState,
  targetArriveSimS: number,
  distLy: number,
  message?: string,
): { outcome: EchoLockOutcome; independent_civ: boolean; reply_payload?: string } {
  // 1. Non-EM astrophysical messengers (gravitational waves & neutrinos) NEVER reflect or answer 1.00c radio pings.
  if (src.messenger !== 'em') {
    return { outcome: 'silent', independent_civ: false };
  }

  // 2. Real online peer signals: extinct epitaphs are dead; active peer pings rely on real remote player replies via galactic_transmissions.
  if (src.source_id.startsWith('peer:')) {
    return { outcome: 'silent', independent_civ: false };
  }

  // 3. Autonomous / speciated sister colony branch of our own species: responds with a causal handshake, not an alien first contact.
  if (src.source_id.startsWith('branch:')) {
    return {
      outcome: 'civilization_reply',
      independent_civ: false,
      reply_payload: message ? `ACK · ${message}` : `ACK · ${src.source_id}`,
    };
  }

  // 4. Built-in neighboring technological sources: check whether target is alive, automated, or already extinct when ping arrives at t_emit + d/c.
  const neighbor = state.neighbors.find(n => n.signal_id === src.source_id);
  if (neighbor) {
    const kind = inferNeighborKind(neighbor);
    const activeAtArrival = targetArriveSimS >= neighbor.emit_start_sim_s && targetArriveSimS <= neighbor.emit_end_sim_s;
    if (kind === 'active_civilization' && activeAtArrival) {
      return {
        outcome: 'civilization_reply',
        independent_civ: true,
        reply_payload: message
          ? `1420.4 MHz · "${message}" [Δt=${(2 * distLy).toFixed(1)} yr]`
          : `1420.4 MHz · 2, 3, 5, 7, 11 [Δt=${(2 * distLy).toFixed(1)} yr]`,
      };
    }
    if (kind === 'automated_transponder' && targetArriveSimS <= neighbor.emit_end_sim_s) {
      return {
        outcome: 'transponder_echo',
        independent_civ: false,
        reply_payload: `AUTO-BEACON CARRIER · d=${distLy.toFixed(2)} ly`,
      };
    }
    return { outcome: 'silent', independent_civ: false };
  }

  // 5. Built-in pre-epoch nearby IR waste-heat collector (`deep:ir:1`) acts as an unmanned orbital transponder array, not a living civilization.
  if (src.source_id === 'deep:ir:1') {
    return {
      outcome: 'transponder_echo',
      independent_civ: false,
      reply_payload: `ORBITAL TRANSPONDER TELEMETRY · d=${distLy.toFixed(2)} ly`,
    };
  }

  // 6. Configured cosmic phenomena catalog: ONLY technosignature anomalies active at causal arrival time carry automated transponders.
  if (src.source_id.startsWith('phenom:')) {
    const phenomId = src.source_id.slice('phenom:'.length);
    const ev = activePhenomenaRelease().catalog.events.find(e => e.id === phenomId);
    const stillActive = src.end_sim_s === null || targetArriveSimS <= src.end_sim_s;
    if (ev?.category === 'technosignature' && stillActive) {
      return {
        outcome: 'transponder_echo',
        independent_civ: false,
        reply_payload: `TECHNOSIGNATURE TRANSPONDER · d=${distLy.toFixed(2)} ly`,
      };
    }
    return { outcome: 'silent', independent_civ: false };
  }

  // 7. Generic custom EM test wavefronts active at target arrival time: close-in targets yield passive radar reflection; active far targets echo only if emitting.
  const activeAtTarget = src.end_sim_s === null || targetArriveSimS <= src.end_sim_s;
  if (distLy <= 12) {
    return {
      outcome: 'radar_reflection',
      independent_civ: false,
      reply_payload: `RADAR BACKSCATTER · d=${distLy.toFixed(2)} ly`,
    };
  }
  if (activeAtTarget && (src.band === 'radio' || src.band === 'nir_laser')) {
    return {
      outcome: 'transponder_echo',
      independent_civ: false,
      reply_payload: `BEACON CARRIER · d=${distLy.toFixed(2)} ly`,
    };
  }
  return { outcome: 'silent', independent_civ: false };
}

export interface SendBeaconPingExtras {
  catalog?: PublicCatalog;
  seed?: string;
}

export function sendBeaconPing(
  state: BeaconState,
  evolution: EvolutionState,
  corePos: readonly [number, number, number],
  sources: readonly WaveSource[],
  nowMs: number,
  rawDir: readonly [number, number, number],
  message?: string,
  extras: SendBeaconPingExtras = {},
): void {
  if (currentObservatoryTier(evolution) < 1) throw new SimError('OBSERVATORY_REQUIRED', 409);
  if (observationPowerFraction(evolution) <= 0) throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  if (state.ping_ready_sim_ms > nowMs) throw new SimError('BEACON_ON_COOLDOWN', 409);

  const norm = Math.hypot(rawDir[0], rawDir[1], rawDir[2]);
  if (norm === 0) throw new SimError('INVALID_COMMAND', 400);
  const dir: [number, number, number] = [rawDir[0] / norm, rawDir[1] / norm, rawDir[2] / norm];

  const seenIds = new Set<string>();
  const allSources: WaveSource[] = [];
  for (const src of [...sources, ...neighborWaveSources(state)]) {
    if (!seenIds.has(src.source_id)) {
      seenIds.add(src.source_id);
      allSources.push(src);
    }
  }

  const beamCos = Math.cos((8 * Math.PI) / 180);
  let matchedAny = false;

  for (const src of allSources) {
    const dx = src.local_pos_vec3[0] - corePos[0];
    const dy = src.local_pos_vec3[1] - corePos[1];
    const dz = src.local_pos_vec3[2] - corePos[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0) continue;
    const cosAng = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / dist;
    if (cosAng >= beamCos) {
      const echoArrive = nowMs + Math.ceil(2 * dist * YEAR_MS);
      if (Number.isSafeInteger(echoArrive)) {
        const targetArriveSimS = nowMs / 1000 + dist * SIM_SECONDS_PER_YEAR;
        const classified = classifySourceResponse(src, state, targetArriveSimS, dist, message);
        // Never overwrite an already-confirmed positive echo lock with silence.
        const prev = state.echo_locks[src.source_id];
        if (prev && prev.counted && prev.outcome && prev.outcome !== 'silent' && classified.outcome === 'silent') {
          matchedAny = true;
          continue;
        }
        state.echo_locks[src.source_id] = {
          arrive_sim_ms: echoArrive,
          sent_sim_ms: nowMs,
          counted: false,
          outcome: classified.outcome,
          ...(classified.independent_civ ? { independent_civ: true } : {}),
          ...(message ? { message } : {}),
          ...(classified.reply_payload ? { reply_payload: classified.reply_payload } : {}),
        };
        matchedAny = true;
      }
    }
  }

  // Check nearby catalog stars (<= 12 ly) for passive megastructure radar reflection or empty-star silence
  if (extras.catalog) {
    const seed = extras.seed ?? evolution.growth?.seed ?? 'reference';
    for (const star of extras.catalog) {
      const dx = star.local_pos_vec3[0] - corePos[0];
      const dy = star.local_pos_vec3[1] - corePos[1];
      const dz = star.local_pos_vec3[2] - corePos[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 0) continue;
      const cosAng = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / dist;
      if (cosAng < beamCos) continue;
      const echoArrive = nowMs + Math.ceil(2 * dist * YEAR_MS);
      if (!Number.isSafeInteger(echoArrive)) continue;
      const hasOrbitalMegastructure = dist <= 12 && externalArray(seed, extras.catalog, star).length > 0;
      const key = `star:${star.catalog_id}`;
      if (hasOrbitalMegastructure) {
        state.echo_locks[key] = {
          arrive_sim_ms: echoArrive,
          sent_sim_ms: nowMs,
          counted: false,
          outcome: 'radar_reflection',
          ...(message ? { message } : {}),
          reply_payload: `RADAR BACKSCATTER · ${star.label} (${dist.toFixed(2)} ly)`,
        };
        matchedAny = true;
      } else if (!matchedAny) {
        state.echo_locks[key] = {
          arrive_sim_ms: echoArrive,
          sent_sim_ms: nowMs,
          counted: false,
          outcome: 'silent',
          ...(message ? { message } : {}),
        };
        matchedAny = true;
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
  if (state.peer_sources?.length && !state.achievements.some(a => a.id === 'simultaneous_gaze')) {
    for (const src of state.peer_sources) {
      if (src.peer_signal?.kind === 'ping') {
        const due = Math.ceil(src.start_sim_s * 1000);
        if (Number.isSafeInteger(due) && due > nowMs) next = Math.min(next, due);
      }
    }
  }
  return next;
}

export function settleBeacon(state: BeaconState | undefined, nowMs: number, evolution?: EvolutionState): boolean {
  if (!state) return false;
  let changed = false;
  for (const [sourceId, echo] of Object.entries(state.echo_locks)) {
    if (!echo.counted && echo.arrive_sim_ms <= nowMs) {
      echo.counted = true;
      const outcome = echo.outcome ?? 'civilization_reply';
      if (outcome === 'silent') {
        state.silences_observed = (state.silences_observed ?? 0) + 1;
      } else {
        state.echoes_received++;
        const isLegacyCiv = echo.outcome === undefined && sourceId.startsWith('neighbor:');
        if (outcome === 'civilization_reply' && (echo.independent_civ || isLegacyCiv)) {
          unlockAchievement(state, 'simultaneous_gaze', nowMs / 1000);
        }
      }
      changed = true;
    }
  }
  if (
    evolution &&
    currentObservatoryTier(evolution) >= 1 &&
    observationPowerFraction(evolution) > 0 &&
    state.peer_sources?.some(
      src =>
        src.peer_signal?.kind === 'ping' &&
        src.start_sim_s * 1000 <= nowMs &&
        (src.end_sim_s === null || src.end_sim_s * 1000 > nowMs),
    )
  ) {
    if (unlockAchievement(state, 'simultaneous_gaze', nowMs / 1000)) changed = true;
  }
  return changed;
}

export function resolvedEchoReplyKind(echo: EchoLock): EchoReplyKind | undefined {
  const outcome = echo.outcome ?? 'civilization_reply';
  if (outcome === 'silent') return undefined;
  return outcome;
}

export function projectBeacon(state: BeaconState | undefined, evolution: EvolutionState, nowMs: number) {
  const eff = evolution.halted_sim_ms ?? nowMs;
  const can_ping =
    currentObservatoryTier(evolution) >= 1 &&
    observationPowerFraction(evolution) > 0 &&
    (state?.ping_ready_sim_ms ?? 0) <= eff;

  const outbound_pings: BeaconOutboundLog[] = state
    ? Object.entries(state.echo_locks)
        .map(([target_id, lock]) => {
          const outcome = lock.outcome ?? 'civilization_reply';
          const status: BeaconOutboundLog['status'] =
            lock.arrive_sim_ms > eff ? 'in_flight' : outcome;
          return {
            target_id,
            sent_sim_s: (lock.sent_sim_ms ?? Math.max(0, lock.arrive_sim_ms)) / 1000,
            expected_return_sim_s: lock.arrive_sim_ms / 1000,
            status,
          };
        })
        .sort((a, b) => b.sent_sim_s - a.sent_sim_s || a.target_id.localeCompare(b.target_id))
        .slice(0, 12)
    : [];

  return {
    can_ping,
    ping_cd_rem_real_s: state ? Math.max(0, state.ping_ready_sim_ms - eff) / 1000 / KAPPA_T : 0,
    echoes_received: state?.echoes_received ?? 0,
    ...(state?.silences_observed ? { silences_observed: state.silences_observed } : {}),
    ...(outbound_pings.length ? { outbound_pings } : {}),
  };
}

export function validateBeacon(state: BeaconState): void {
  if (new Set(state.achievements.map(a => a.id)).size !== state.achievements.length) {
    throw new SimError('INVALID_BEACON_SNAPSHOT', 422);
  }
}
