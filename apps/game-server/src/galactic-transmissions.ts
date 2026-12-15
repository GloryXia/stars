import { createHash, randomUUID } from 'node:crypto';
import { KAPPA_T, SIM_SECONDS_PER_YEAR } from '@stars/contracts';
import {
  applyRotation,
  currentObservatoryTier,
  sampleRotationSO3,
  unrotate,
  type GalacticEnvironment,
  type SimulationState,
  type WaveSource,
} from '@stars/sim-core';
import type { SeatTransaction } from './repository.js';

export interface GalacticTransmissionRecord {
  transmission_id: string;
  epoch_id: string;
  sender_seat_id: string;
  sender_civ_gen: number;
  kind: 'ping' | 'epitaph';
  sender_tag: string;
  origin_gal_vec3: [number, number, number];
  dir_gal_vec3: [number, number, number] | null;
  emitted_real_ms: number;
  duration_sim_yr: number;
  message: string;
  extinction_cause: string | null;
  lifespan_sim_yr: number | null;
}

const PING_BEAM_COS_HALF_ANGLE = Math.cos((8 * Math.PI) / 180);
const PING_DURATION_SIM_YR = 25;
const EPITAPH_BASE_DURATION_SIM_YR = 400;
const RADIO_EXTINCTION_PER_LY = 0.00004;

function pingDurationYrOf(state: SimulationState): number {
  const obsTier = Math.max(1, currentObservatoryTier(state.evolution));
  const kBoost = Math.min(20, Math.round(Math.max(0, state.evolution.inputs.k_value - 0.56) * 15));
  return PING_DURATION_SIM_YR + (obsTier - 1) * 10 + kBoost;
}

function epitaphProfileOf(state: SimulationState): { strength: number; durationYr: number } | undefined {
  const obsTier = currentObservatoryTier(state.evolution);
  const hasOrbitalSwarm = state.evolution.swarm.batches.some(b => b.end_year === undefined);
  // Extinct civilizations without any pre-built observatory or orbital solar array cannot broadcast posthumous radio signals.
  if (obsTier < 1 && !hasOrbitalSwarm) return undefined;
  const effTier = Math.max(obsTier, hasOrbitalSwarm ? 2 : 0);
  return {
    strength: Number((0.45 * 2.2 ** (effTier - 1)).toFixed(4)),
    durationYr: EPITAPH_BASE_DURATION_SIM_YR * effTier,
  };
}

function galacticPosition(env: GalacticEnvironment): [number, number, number] {
  return [env.r_gal_ly * Math.cos(env.theta_rad), env.r_gal_ly * Math.sin(env.theta_rad), env.z_ly];
}

function sanitizeMessage(raw: string | undefined): string {
  if (!raw) return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 280);
}

export function senderTagOf(state: SimulationState): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([state.context.epoch_id, state.context.seat_id, state.context.civ_gen]))
    .digest('hex')
    .slice(0, 8);
  const spectral = state.sector_env?.spectral_type ?? 'G';
  return `PS-${digest} · ${spectral} · G${state.context.civ_gen}`;
}

export function buildPingTransmission(
  state: SimulationState,
  anchorRealMs: number,
  localDirVec3: readonly [number, number, number],
  message?: string,
): GalacticTransmissionRecord | undefined {
  if (!state.sector_env || !state.evolution.growth?.seed) return undefined;
  const norm = Math.hypot(localDirVec3[0], localDirVec3[1], localDirVec3[2]);
  if (norm <= 0) return undefined;
  const unitLocal: [number, number, number] = [localDirVec3[0] / norm, localDirVec3[1] / norm, localDirVec3[2] / norm];
  const galDirRaw = unrotate(state.evolution.growth.seed, unitLocal);
  const galNorm = Math.hypot(galDirRaw[0], galDirRaw[1], galDirRaw[2]) || 1;
  const dir_gal_vec3: [number, number, number] = [galDirRaw[0] / galNorm, galDirRaw[1] / galNorm, galDirRaw[2] / galNorm];
  const emitted_real_ms = Math.max(0, Math.round(anchorRealMs + state.t_real_s * 1000));
  return {
    transmission_id: randomUUID(),
    epoch_id: state.context.epoch_id,
    sender_seat_id: state.context.seat_id,
    sender_civ_gen: state.context.civ_gen,
    kind: 'ping',
    sender_tag: senderTagOf(state),
    origin_gal_vec3: galacticPosition(state.sector_env),
    dir_gal_vec3,
    emitted_real_ms,
    duration_sim_yr: pingDurationYrOf(state),
    message: sanitizeMessage(message),
    extinction_cause: null,
    lifespan_sim_yr: null,
  };
}

export function buildEpitaphTransmission(
  state: SimulationState,
  anchorRealMs: number,
): GalacticTransmissionRecord | undefined {
  if (!state.sector_env || !state.extinction.extinct) return undefined;
  const profile = epitaphProfileOf(state);
  if (!profile) return undefined;
  const haltedSimS = state.extinction.t_extinct_sim_s;
  const emitted_real_ms = Math.max(0, Math.round(anchorRealMs + (haltedSimS / KAPPA_T) * 1000));
  return {
    transmission_id: randomUUID(),
    epoch_id: state.context.epoch_id,
    sender_seat_id: state.context.seat_id,
    sender_civ_gen: state.context.civ_gen,
    kind: 'epitaph',
    sender_tag: senderTagOf(state),
    origin_gal_vec3: galacticPosition(state.sector_env),
    dir_gal_vec3: null,
    emitted_real_ms,
    duration_sim_yr: profile.durationYr,
    message: '',
    extinction_cause: state.extinction.cause,
    lifespan_sim_yr: Math.max(0, haltedSimS / SIM_SECONDS_PER_YEAR),
  };
}

export async function publishPingTransmission(
  tx: SeatTransaction,
  state: SimulationState,
  anchorRealMs: number,
  localDirVec3: readonly [number, number, number],
  message?: string,
): Promise<void> {
  if (!tx.publishGalacticTransmission) return;
  const record = buildPingTransmission(state, anchorRealMs, localDirVec3, message);
  if (record) await tx.publishGalacticTransmission(record);
}

export async function broadcastEpitaphIfNeeded(
  tx: SeatTransaction,
  state: SimulationState,
  anchorRealMs: number,
): Promise<void> {
  if (!tx.publishGalacticTransmission || !state.beacon || state.beacon.epitaph_broadcasted || !state.extinction.extinct) {
    return;
  }
  const record = buildEpitaphTransmission(state, anchorRealMs);
  if (!record) return;
  await tx.publishGalacticTransmission(record);
  state.beacon.epitaph_broadcasted = true;
}

export function materializePeerWaveSources(
  observer: SimulationState,
  anchorRealMs: number,
  records: readonly GalacticTransmissionRecord[],
): WaveSource[] {
  if (!observer.sector_env || !observer.evolution.growth?.seed) return [];
  const obsOrigin = galacticPosition(observer.sector_env);
  const rotation = sampleRotationSO3(observer.evolution.growth.seed);
  const out: WaveSource[] = [];

  for (const rec of records) {
    if (rec.sender_seat_id === observer.context.seat_id) continue;
    const dx = rec.origin_gal_vec3[0] - obsOrigin[0];
    const dy = rec.origin_gal_vec3[1] - obsOrigin[1];
    const dz = rec.origin_gal_vec3[2] - obsOrigin[2];
    const distLy = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(distLy) || distLy <= 1e-6) continue;

    // Directional beacon pings only illuminate receivers inside the ±8° beam cone.
    if (rec.kind === 'ping' && rec.dir_gal_vec3) {
      const toReceiverX = -dx / distLy;
      const toReceiverY = -dy / distLy;
      const toReceiverZ = -dz / distLy;
      const dirNorm = Math.hypot(rec.dir_gal_vec3[0], rec.dir_gal_vec3[1], rec.dir_gal_vec3[2]) || 1;
      const cosAng =
        (rec.dir_gal_vec3[0] * toReceiverX +
          rec.dir_gal_vec3[1] * toReceiverY +
          rec.dir_gal_vec3[2] * toReceiverZ) /
        dirNorm;
      if (cosAng < PING_BEAM_COS_HALF_ANGLE) continue;
    }

    const emittedSimS = ((rec.emitted_real_ms - anchorRealMs) * KAPPA_T) / 1000;
    const durationSimS = rec.duration_sim_yr * SIM_SECONDS_PER_YEAR;
    const arriveSimS = emittedSimS + distLy * SIM_SECONDS_PER_YEAR;
    const endArriveSimS = arriveSimS + durationSimS;
    if (!Number.isFinite(endArriveSimS) || endArriveSimS <= 0) continue;

    const localPos = applyRotation(rotation, [dx, dy, dz]);
    const cleanMsg = sanitizeMessage(rec.message);
    const useSourceClock = emittedSimS >= 0;
    out.push({
      source_id: `peer:${rec.kind}:${rec.transmission_id.slice(0, 12)}`,
      band: 'radio',
      messenger: 'em',
      local_pos_vec3: localPos,
      start_sim_s: useSourceClock ? emittedSimS : Math.max(0, arriveSimS),
      end_sim_s: useSourceClock ? emittedSimS + durationSimS : endArriveSimS,
      pre_epoch: !useSourceClock,
      source_strength:
        rec.kind === 'ping'
          ? Math.max(1.2, Math.min(60, (rec.duration_sim_yr / 25) * 2.5))
          : Math.max(0.45, Math.min(15, (rec.duration_sim_yr / EPITAPH_BASE_DURATION_SIM_YR) * 0.6)),
      extinction_per_ly: RADIO_EXTINCTION_PER_LY,
      em_stealth_at_emission: 1,
      peer_signal: {
        kind: rec.kind,
        sender_tag: rec.sender_tag,
        ...(cleanMsg ? { message: cleanMsg } : {}),
        ...(rec.extinction_cause ? { extinction_cause: rec.extinction_cause } : {}),
        ...(rec.lifespan_sim_yr !== null ? { lifespan_sim_yr: rec.lifespan_sim_yr } : {}),
      },
    });
  }

  return out.sort((a, b) => a.source_id.localeCompare(b.source_id));
}

export async function prepareGalacticTransmissions(
  tx: SeatTransaction,
  state: SimulationState,
  anchorRealMs: number,
): Promise<void> {
  if (!state.beacon || !state.sector_env || !tx.listGalacticTransmissions || currentObservatoryTier(state.evolution) < 1) {
    return;
  }
  const records = await tx.listGalacticTransmissions(galacticPosition(state.sector_env));
  const sources = materializePeerWaveSources(state, anchorRealMs, records);
  const prev = state.beacon.peer_sources ?? [];
  if (JSON.stringify(prev) !== JSON.stringify(sources)) {
    state.beacon.peer_sources = sources;
    state.view_version++;
  }
}
