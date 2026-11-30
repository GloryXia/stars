import { createHash } from 'node:crypto';
import { KAPPA_T, SIM_SECONDS_PER_YEAR, starDistanceLy, type PublicCatalog, type SeatContext } from '@stars/contracts';
import {
  advanceSimulation,
  applyRotation,
  externalArray,
  frontierCatalog,
  publicCatalog,
  restoreSimulation,
  sampleRotationSO3,
  unrotate,
  type GalacticEnvironment,
  type SharedField,
  type SharedStarlight,
  type SimulationState,
} from '@stars/sim-core';
import type { SeatTransaction } from './repository.js';

export interface StellarNeighborhood extends SeatContext {
  seed: string;
  environment: GalacticEnvironment;
  catalog: PublicCatalog | null;
}
function position(env: GalacticEnvironment): [number, number, number] {
  return [env.r_gal_ly * Math.cos(env.theta_rad), env.r_gal_ly * Math.sin(env.theta_rad), env.z_ly];
}
export function stellarFields(observer: SimulationState, neighborhoods: StellarNeighborhood[]) {
  const origin = position(observer.sector_env!);
  const rotation = sampleRotationSO3(observer.evolution.growth!.seed);
  const fields: SharedField[] = [];
  for (const region of neighborhoods) {
    const center = position(region.environment);
    const source = { epoch_id: region.epoch_id, seat_id: region.seat_id, civ_gen: region.civ_gen };
    for (const star of region.catalog ?? frontierCatalog(region.environment)) {
      // Unoccupied catalog stars enter the atlas on the same terms as inhabited ones.
      const offset = unrotate(region.seed, star.local_pos_vec3);
      const location = applyRotation(rotation, [
        center[0] + offset[0] - origin[0],
        center[1] + offset[1] - origin[1],
        center[2] + offset[2] - origin[2],
      ]);
      const digest = createHash('sha256')
        .update(JSON.stringify([source.epoch_id, source.seat_id, source.civ_gen, star.catalog_id]))
        .digest('hex')
        .slice(0, 16);
      const id = 'PS-' + digest;
      fields.push({
        source,
        frame_seed: region.seed,
        host: star.catalog_id,
        star: {
          catalog_id: id,
          label: id + ' · ' + star.spectral_type,
          local_pos_vec3: location,
          spectral_type: star.spectral_type,
        },
      });
    }
  }
  return fields.sort((a, b) => a.star.catalog_id.localeCompare(b.star.catalog_id));
}

// A sightline may span multiple observer lifetimes. Resolve only the requested
// emitter, only through the latest necessary emission time, without writing its seat.
export async function prepareStellarSurvey(
  tx: SeatTransaction,
  state: SimulationState,
  anchor: number,
  absoluteRealS: number,
) {
  const log = state.photometry;
  if (!log || !state.sector_env || !tx.stellarNeighborhoods || !state.evolution.tech_levels_5.obs) return;
  const nowMs = Math.floor(absoluteRealS * KAPPA_T * 1000);
  const job = log.campaign;
  if (log.fields_checked_ms === undefined || nowMs - log.fields_checked_ms >= SIM_SECONDS_PER_YEAR * 1000) {
    const selected = log.fields?.find((f) => f.star.catalog_id === job?.target);
    const fields = stellarFields(state, await tx.stellarNeighborhoods(position(state.sector_env)));
    if (selected && !fields.some((f) => f.star.catalog_id === selected.star.catalog_id)) fields.push(selected);
    if (JSON.stringify(log.fields) !== JSON.stringify(fields)) state.view_version++;
    log.fields = fields;
    log.fields_checked_ms = nowMs;
  }
  const field = log.fields?.find((f) => f.star.catalog_id === job?.target);
  if (!job || !field || job.next_ms > nowMs || !tx.stellarSource) return;
  const saved = await tx.stellarSource(field.source);
  if (!saved) return;
  const yearMs = SIM_SECONDS_PER_YEAR * 1000;
  const ageOffset = ((anchor - saved.anchor_real_ms) * KAPPA_T) / yearMs;
  const station = publicCatalog(state).find((s) => s.catalog_id === job.station)!;
  const last = Math.min(nowMs, job.next_ms + (job.remaining - 1) * job.step_ms, job.stop_ms ?? Infinity);
  const emissionAge = last / yearMs - starDistanceLy(station, field.star) + ageOffset;
  const light: SharedStarlight = { target: job.target, source_age_offset: ageOffset, batches: [] };
  if (emissionAge < 0) return light;
  const source = restoreSimulation(saved.simulation);
  const sourceRealS = (emissionAge * SIM_SECONDS_PER_YEAR) / KAPPA_T;
  if (sourceRealS > source.t_real_s) advanceSimulation(source, sourceRealS);
  light.batches = source.evolution.swarm?.batches.filter((b) => b.host === field.host) ?? [];
  if (source.stealth && (source.core_node_id ?? 'A') === field.host) {
    light.stealth = source.stealth;
  }
  const sky = publicCatalog(source);
  const star = sky.find((s) => s.catalog_id === field.host);
  if (star) light.batches.push(...externalArray(field.frame_seed, sky, star));
  return light;
}
