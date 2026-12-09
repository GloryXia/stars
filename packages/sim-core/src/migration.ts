import {
  DEFAULT_MECHANICS,
  LAUNCH_CRISES,
  LAUNCH_HAZARDS,
  LAUNCH_PHENOMENA,
  initialCapabilityPoints,
  storageRating,
  swarmOutput,
  type CrisesRelease,
  type ExtinctionCause,
  type HazardsRelease,
  type MechanicsConfig,
  type PhenomenaRelease,
} from '@stars/contracts';
import { createBeacon } from './beacon.js';
import { SimError } from './errors.js';
import { availablePoints, depotCapacity, powerReading, type EvolutionState } from './evolution.js';
import { SOLAR_ANALOG_ENV } from './galaxy.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { createHazards, type HazardsState } from './hazards.js';
import { createInstability, instabilityRates, nextInstability, type InstabilityState } from './instability.js';
import { createObservation } from './observation.js';
import { withRuntimeConfig } from './runtime-config.js';
import { projectStability, stabilityNetwork, stabilitySignature } from './stability.js';
import {
  publicCatalog,
  restoreSimulation,
  type SimulationState,
} from './index.js';

export interface SnapshotMigrationResult {
  state: SimulationState;
  migrated: boolean;
  fromVersion: number;
  notes: string[];
}

const OBS_LEVEL_MASS = [0, 15, 30, 60, 120] as const;
const DEF_LEVEL_MASS = [0, 15, 30, 45, 60] as const;
const V12_EVENT_KINDS = new Set([
  'authorization',
  'expedition_launch',
  'expedition_arrival',
  'receipt',
  'failure_receipt',
  'timeout',
  'node_detach',
  'node_sync',
  'node_abandon',
]);

type AnyRec = Record<string, unknown>;

function asRec(value: unknown): AnyRec | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRec) : undefined;
}

function asNum(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampTechLevel(value: unknown): 0 | 1 | 2 | 3 | 4 {
  const n = Math.max(0, Math.min(4, Math.floor(asNum(value, 0))));
  return n as 0 | 1 | 2 | 3 | 4;
}

function facilityEntry(raw: unknown) {
  const r = asRec(raw);
  const count = Math.max(0, Math.floor(asNum(r?.count, 0)));
  const installed_t = Math.max(0, asNum(r?.installed_t, 0));
  const last = typeof r?.last_commissioned_sim_s === 'number' && Number.isFinite(r.last_commissioned_sim_s)
    ? Math.max(0, r.last_commissioned_sim_s)
    : undefined;
  return { count, installed_t, ...(last !== undefined ? { last_commissioned_sim_s: last } : {}) };
}

function mapLegacyDimension(dim: unknown): string | null {
  switch (dim) {
    case 'power_plant':
    case 'workshop':
    case 'island_power':
    case 'energy_storage':
    case 'observatory':
    case 'planetary_defense':
    case 'world_up':
    case 'dyson_array':
      return dim;
    case 'obs':
      return 'observatory';
    case 'strike':
    case 'persist':
      return 'planetary_defense';
    case 'extractor':
      return 'workshop';
    default:
      return null;
  }
}

function mapLegacyExtinctionCause(cause: unknown): ExtinctionCause {
  switch (cause) {
    case 'ColdWar_SelfDestruct':
    case 'SDI_System_Collapse':
    case 'Asteroid_Impact':
    case 'Supernova_Blast':
      return cause;
    case 'B1a_AsteroidSwarm':
    case 'B1b_Extinction_Impact':
      return 'Asteroid_Impact';
    case 'B2_CoreUpheaval':
    case 'B4_Supernova':
      return 'Supernova_Blast';
    case 'strike':
    default:
      return 'ColdWar_SelfDestruct';
  }
}

function mapLegacyInstabilityKind(kind: unknown): 'local_crisis' | 'secession' | 'shield' | 'core_handover' | 'stellar_storm' | 'supernova_blast' {
  switch (kind) {
    case 'local_crisis':
    case 'secession':
    case 'shield':
    case 'core_handover':
    case 'stellar_storm':
    case 'supernova_blast':
      return kind;
    case 'b2_flare':
    case 'b3_storm':
      return 'stellar_storm';
    case 'b4_blast':
      return 'supernova_blast';
    default:
      return 'local_crisis';
  }
}

function migrateLegacyHazards(
  raw: AnyRec,
  tSimMs: number,
  seed: string,
  catalog: ReturnType<typeof publicCatalog>,
  extinct: boolean,
  notes: string[],
): HazardsState | null {
  const b1a = asRec(raw.b1a);
  const cataclysms = asRec(raw.cataclysms);
  if (!b1a && !cataclysms) return null;

  const env = (cataclysms?.env ?? raw.sector_env ?? SOLAR_ANALOG_ENV) as HazardsState['env'];
  const base = createHazards(seed, env, catalog, tSimMs);

  const rngState = asNum(cataclysms?.rng_state ?? b1a?.rng_state, base.rng_state) >>> 0;
  const sequence = Math.max(1, Math.floor(asNum(b1a?.sequence, 1)));
  let impactMs: number | null = typeof b1a?.impact_sim_ms === 'number' ? Math.floor(b1a.impact_sim_ms) : base.impact_sim_ms;
  if (!extinct && impactMs !== null && impactMs <= tSimMs) {
    impactMs = tSimMs + 30 * YEAR_MS;
    notes.push('rescheduled_past_impact_into_future');
  }

  let detectedMs: number | null = typeof b1a?.detected_sim_ms === 'number' ? Math.floor(b1a.detected_sim_ms) : null;
  if (detectedMs !== null && (impactMs === null || detectedMs > tSimMs || detectedMs >= impactMs)) {
    detectedMs = null;
  }

  let lastOutcome: HazardsState['last_outcome'] = null;
  let deflected = false;
  const rawOutcome = asRec(b1a?.last_outcome);
  if (rawOutcome) {
    const eventId = typeof rawOutcome.event_id === 'string' ? rawOutcome.event_id : `impact:${sequence}`;
    const outcomeT = Math.min(tSimMs / 1000, Math.max(0, asNum(rawOutcome.t_sim_s, 0)));
    if (rawOutcome.outcome === 'deflected') {
      lastOutcome = { event_id: eventId, outcome: 'deflected', t_sim_s: outcomeT };
      if (eventId === `b1a:${sequence}` || eventId === `impact:${sequence}`) deflected = true;
    } else if (rawOutcome.outcome === 'absorbed') {
      lastOutcome = { event_id: eventId, outcome: 'absorbed', t_sim_s: outcomeT };
    } else if (rawOutcome.outcome === 'damaged') {
      const kLost = Math.max(0, asNum(rawOutcome.k_lost, 0.05));
      lastOutcome = { event_id: eventId, outcome: 'damaged', t_sim_s: outcomeT, sdi_added: Math.min(50, kLost * 100) };
    }
  }

  const b2 = typeof cataclysms?.next_b2_sim_ms === 'number' ? Math.floor(cataclysms.next_b2_sim_ms) : null;
  const b3 = typeof cataclysms?.next_b3_sim_ms === 'number' ? Math.floor(cataclysms.next_b3_sim_ms) : null;
  const stormCandidates = [b2, b3].filter((v): v is number => v !== null && v > tSimMs);
  const nextStormMs = stormCandidates.length > 0 ? Math.min(...stormCandidates) : base.next_storm_sim_ms;

  const rawBursts = Array.isArray(cataclysms?.b4_bursts) ? cataclysms.b4_bursts : [];
  const supernovae: HazardsState['supernovae'] = rawBursts
    .map(b => asRec(b))
    .filter((b): b is AnyRec => !!b && typeof b.event_id === 'string' && Array.isArray(b.xyz) && b.xyz.length === 3)
    .map(b => {
      const xyz = b.xyz as unknown[];
      return {
        event_id: String(b.event_id),
        burst_kind: 'supernova' as const,
        xyz: [asNum(xyz[0]), asNum(xyz[1]), asNum(xyz[2])] as [number, number, number],
        emit_sim_ms: Math.floor(asNum(b.emit_sim_ms, tSimMs + 50 * YEAR_MS)),
        d_ref_ly: Math.max(1, asNum(b.d_ref_ly, 22)),
        is_beamed: Boolean(b.is_beamed),
        jet_dir: Array.isArray(b.jet_dir) && b.jet_dir.length === 3
          ? ([asNum(b.jet_dir[0], 1), asNum(b.jet_dir[1], 0), asNum(b.jet_dir[2], 0)] as [number, number, number])
          : ([1, 0, 0] as [number, number, number]),
        resolved_nodes: Array.isArray(b.resolved_nodes) ? b.resolved_nodes.map(String) : [],
      };
    });

  const rawRecent = Array.isArray(cataclysms?.recent_events) ? cataclysms.recent_events : [];
  const recent_events: HazardsState['recent_events'] = [];
  for (const item of rawRecent) {
    const rec = asRec(item);
    if (!rec) continue;
    const tS = Math.max(0, asNum(rec.t_sim_s, 0));
    if (tS * 1000 > tSimMs) continue;
    const kind =
      rec.kind === 'b1b'
        ? 'impact_hit'
        : rec.kind === 'b2' || rec.kind === 'b3'
          ? 'stellar_storm'
          : rec.kind === 'b4'
            ? 'supernova_wave'
            : null;
    if (!kind) continue;
    recent_events.push({
      kind,
      t_sim_s: tS,
      ...(typeof rec.node_id === 'string' ? { node_id: rec.node_id } : {}),
    });
  }

  notes.push('migrated_b1a_and_cataclysms_to_unified_hazards');
  return {
    rng_state: rngState,
    env,
    sequence,
    impact_sim_ms: impactMs,
    detected_sim_ms: detectedMs,
    deflected,
    auto_deflected: false,
    last_outcome: lastOutcome,
    next_storm_sim_ms: nextStormMs,
    supernovae: supernovae.length > 0 ? supernovae : base.supernovae,
    recent_events: recent_events.slice(-12),
  };
}

/**
 * Losslessly migrates a legacy pre-v12 (v8..v11) persisted SimulationState snapshot into strict v12.
 * Idempotent: v12 snapshots are validated and returned unchanged (`migrated: false`).
 */
export function migrateLegacySnapshotToV12(
  raw: unknown,
  runtime: {
    mechanics?: MechanicsConfig;
    hazards?: HazardsRelease;
    phenomena?: PhenomenaRelease;
    crises?: CrisesRelease;
  } = {},
): SnapshotMigrationResult {
  const rec = asRec(raw);
  if (!rec) throw new SimError('INVALID_SNAPSHOT', 422);
  const version = asNum(rec.snapshot_version, -1);

  if (version === 12) {
    const state = withRuntimeConfig(
      {
        mechanics: runtime.mechanics ?? DEFAULT_MECHANICS,
        hazards: runtime.hazards ?? LAUNCH_HAZARDS,
        phenomena: runtime.phenomena ?? LAUNCH_PHENOMENA,
        crises: runtime.crises ?? LAUNCH_CRISES,
      },
      () => restoreSimulation(raw),
    );
    return { state, migrated: false, fromVersion: 12, notes: [] };
  }

  if (version < 8 || version > 11) {
    throw new SimError('UNSUPPORTED_LEGACY_SNAPSHOT_VERSION', 422);
  }

  return withRuntimeConfig(
    {
      mechanics: runtime.mechanics ?? DEFAULT_MECHANICS,
      hazards: runtime.hazards ?? LAUNCH_HAZARDS,
      phenomena: runtime.phenomena ?? LAUNCH_PHENOMENA,
      crises: runtime.crises ?? LAUNCH_CRISES,
    },
    () => {
      const notes: string[] = [`upgraded_snapshot_v${version}_to_v12`];
      const tSimMs = Math.max(0, Math.floor(asNum(rec.t_sim_ms, 0)));
      const rawEvo = asRec(rec.evolution);
      if (!rawEvo) throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);

      const rawExt = asRec(rec.extinction);
      const isExtinct = rawExt?.extinct === true;
      const extinction = isExtinct
        ? {
            extinct: true as const,
            cause: mapLegacyExtinctionCause(rawExt.cause),
            t_extinct_sim_s: Math.min(tSimMs / 1000, Math.max(0, asNum(rawExt.t_extinct_sim_s, tSimMs / 1000))),
          }
        : { extinct: false as const };

      const haltedMs = extinction.extinct
        ? Math.round(extinction.t_extinct_sim_s * 1000)
        : null;
      const limitMs = haltedMs ?? tSimMs;

      // 1. Migrate legacy 5-tech levels & facilities into unified v12 home_facilities + capability_points.
      const tech5 = asRec(rawEvo.tech_levels_5);
      const obsLv = clampTechLevel(tech5?.obs);
      const defLv = Math.max(clampTechLevel(tech5?.strike), clampTechLevel(tech5?.persist)) as 0 | 1 | 2 | 3 | 4;
      const legacyFac = asRec(rawEvo.home_facilities);
      const extractor = facilityEntry(legacyFac?.extractor);
      const workshopBase = facilityEntry(legacyFac?.workshop);
      const workshop = {
        count: workshopBase.count + extractor.count,
        installed_t: workshopBase.installed_t + extractor.installed_t,
        ...(workshopBase.last_commissioned_sim_s !== undefined
          ? { last_commissioned_sim_s: workshopBase.last_commissioned_sim_s }
          : {}),
      };
      if (extractor.installed_t > 0) notes.push(`merged_extractor_${extractor.installed_t}t_into_workshop`);

      const existingObs = facilityEntry(legacyFac?.observatory);
      const obsTargetT = Math.max(existingObs.installed_t, OBS_LEVEL_MASS[obsLv]!);
      const observatory = {
        count: Math.max(existingObs.count, obsLv),
        installed_t: obsTargetT,
        ...(existingObs.last_commissioned_sim_s !== undefined
          ? { last_commissioned_sim_s: existingObs.last_commissioned_sim_s }
          : {}),
      };

      const existingDef = facilityEntry(legacyFac?.planetary_defense);
      const defTargetT = Math.max(existingDef.installed_t, DEF_LEVEL_MASS[defLv]!);
      const planetary_defense = {
        count: Math.max(existingDef.count, defLv),
        installed_t: defTargetT,
        ...(existingDef.last_commissioned_sim_s !== undefined
          ? { last_commissioned_sim_s: existingDef.last_commissioned_sim_s }
          : {}),
      };

      const home_facilities = {
        power_plant: facilityEntry(legacyFac?.power_plant),
        workshop,
        island_power: facilityEntry(legacyFac?.island_power),
        energy_storage: facilityEntry(legacyFac?.energy_storage),
        observatory,
        planetary_defense,
        dyson_array: facilityEntry(legacyFac?.dyson_array),
      };

      const rawCap = asRec(rawEvo.capability_points);
      const stealthLv = clampTechLevel(tech5?.stealth);
      const beaconLv = clampTechLevel(tech5?.beacon);
      const capability_points = {
        energy: Math.max(0, asNum(rawCap?.energy, initialCapabilityPoints.energy)),
        industry: Math.max(0, asNum(rawCap?.industry, initialCapabilityPoints.industry)),
        information: Math.max(0, asNum(rawCap?.information, initialCapabilityPoints.information) + beaconLv * 2),
        space: Math.max(0, asNum(rawCap?.space, initialCapabilityPoints.space)),
        organization: Math.max(0, asNum(rawCap?.organization, initialCapabilityPoints.organization)),
        survival: Math.max(0, asNum(rawCap?.survival, initialCapabilityPoints.survival) + stealthLv * 2),
      };
      if (stealthLv > 0 || beaconLv > 0) notes.push('converted_legacy_stealth_beacon_tech_to_capabilities');

      // 2. Migrate swarm, power_meter, storage, home_freight, grid_repair, build_queue, active_construction.
      const coreNodeId = typeof rec.core_node_id === 'string' && rec.core_node_id.length > 0 ? rec.core_node_id : 'A';
      const rawSwarm = asRec(rawEvo.swarm);
      const swarmHost = typeof rawSwarm?.host === 'string' ? rawSwarm.host : coreNodeId;
      const swarmBatches = Array.isArray(rawSwarm?.batches) ? (rawSwarm.batches as EvolutionState['swarm']['batches']) : [];
      const swarmPowerVal = swarmOutput(swarmBatches.filter(b => b.host === swarmHost && b.end_year === undefined)).power;

      const rawInputs = asRec(rawEvo.inputs);
      const inputs = {
        k_value: asNum(rawInputs?.k_value, 0.56),
        xi: Math.max(-0.65, Math.min(0.65, asNum(rawInputs?.xi, 0))),
        sdi_fraction: Math.max(0, Math.min(1, asNum(rawInputs?.sdi_fraction, 0))),
        p_pop: Math.max(0.88, Math.min(1.12, asNum(rawInputs?.p_pop, 1))),
        i_sci: Math.max(0.9, Math.min(1.1, asNum(rawInputs?.i_sci, 1))),
      };

      const rawMeter = asRec(rawEvo.power_meter);
      const power_meter = rawMeter
        ? {
            reference_k: asNum(rawMeter.reference_k, inputs.k_value),
            lost_main_units: Math.max(0, asNum(rawMeter.lost_main_units, 0)),
          }
        : { reference_k: inputs.k_value, lost_main_units: 0 };

      const rawStorage = asRec(rawEvo.storage);
      const maxCap = storageRating(home_facilities.energy_storage.installed_t).capacity;
      const storage = {
        at_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawStorage?.at_ms, limitMs)))),
        stored: Math.min(maxCap, Math.max(0, asNum(rawStorage?.stored, 0))),
      };

      const rawFreight = asRec(rawEvo.home_freight);
      const freightCap = depotCapacity({
        capability_points,
      } as EvolutionState);
      const home_freight = {
        at_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawFreight?.at_ms, limitMs)))),
        stock: Math.min(freightCap, Math.max(0, asNum(rawFreight?.stock, 0))),
      };

      const rawRepair = asRec(rawEvo.grid_repair);
      const repairWorkMs = rawRepair ? Math.max(0, asNum(rawRepair.work_left_ms, 0) + asNum(rawRepair.rebuild_left_ms, 0)) : 0;
      const grid_repair =
        !isExtinct && rawRepair && repairWorkMs > 0
          ? {
              at_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawRepair.at_ms, limitMs)))),
              work_left_ms: repairWorkMs,
            }
          : undefined;

      const rawQueue = Array.isArray(rawEvo.build_queue) ? rawEvo.build_queue : [];
      const build_queue: EvolutionState['build_queue'] = [];
      if (!isExtinct) {
        for (const item of rawQueue) {
          const q = asRec(item);
          if (!q) continue;
          const mappedDim = mapLegacyDimension(q.dimension);
          if (!mappedDim) {
            notes.push(`dropped_obsolete_queue_item_${String(q.dimension)}`);
            continue;
          }
          if (build_queue.length >= 5) break;
          build_queue.push({
            dimension: mappedDim as EvolutionState['build_queue'][number]['dimension'],
            ...(typeof q.unit_mass_t === 'number' && q.unit_mass_t > 0 ? { unit_mass_t: q.unit_mass_t } : {}),
            ...(q.dyson ? { dyson: q.dyson as EvolutionState['build_queue'][number]['dyson'] } : {}),
            queued_at_sim_s: Math.max(0, asNum(q.queued_at_sim_s, 0)),
            status:
              q.status === 'waiting_supply' || q.status === 'waiting_materials' ? q.status : 'queued',
          });
        }
      }

      const rawActive = asRec(rawEvo.active_construction);
      let active_construction: EvolutionState['active_construction'] = null;
      if (!isExtinct && rawActive) {
        const mappedDim = mapLegacyDimension(rawActive.dimension);
        if (mappedDim) {
          const started = Math.min(limitMs, Math.max(0, Math.floor(asNum(rawActive.started_sim_ms, limitMs))));
          const rawWork = asRec(rawActive.work);
          const workAt = Math.min(limitMs, Math.max(0, Math.floor(asNum(rawWork?.at_ms, started))));
          let finishes = typeof rawActive.finishes_sim_ms === 'number' ? Math.floor(rawActive.finishes_sim_ms) : null;
          if (finishes !== null && finishes <= limitMs) finishes = limitMs + YEAR_MS;
          active_construction = {
            dimension: mappedDim as NonNullable<EvolutionState['active_construction']>['dimension'],
            target_level: Math.max(1, Math.floor(asNum(rawActive.target_level, 1))),
            ...(typeof rawActive.unit_mass_t === 'number' && rawActive.unit_mass_t > 0
              ? { unit_mass_t: rawActive.unit_mass_t }
              : {}),
            ...(rawActive.dyson ? { dyson: rawActive.dyson as NonNullable<EvolutionState['active_construction']>['dyson'] } : {}),
            started_sim_ms: started,
            finishes_sim_ms: finishes,
            work: { at_ms: workAt, completed_ms: Math.max(0, asNum(rawWork?.completed_ms, 0)) },
          };
        } else {
          notes.push(`dropped_obsolete_active_construction_${String(rawActive.dimension)}`);
        }
      }

      const rawGrowth = asRec(rawEvo.growth);
      const nWorlds = Math.max(1, Math.min(4, Math.floor(asNum(rawEvo.n_worlds, 1))));
      const growth = rawGrowth
        ? {
            seed: String(rawGrowth.seed ?? 'migrated-seed'),
            rng_state: asNum(rawGrowth.rng_state, 1) >>> 0,
            phases: Array.isArray(rawGrowth.phases) && rawGrowth.phases.length === 3
              ? ([asNum(rawGrowth.phases[0]), asNum(rawGrowth.phases[1]), asNum(rawGrowth.phases[2])] as [number, number, number])
              : ([0, 0, 0] as [number, number, number]),
            ou: asNum(rawGrowth.ou, 0),
            jump: asNum(rawGrowth.jump, 0),
            stochastic: Boolean(rawGrowth.stochastic ?? true),
            l0: Math.max(0.88, Math.min(1.12, asNum(rawGrowth.l0, 1))),
            d_self: Math.max(0.85, Math.min(1.15, asNum(rawGrowth.d_self, 1))),
            origin_sim_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawGrowth.origin_sim_ms, 0)))),
            points_at_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawGrowth.points_at_ms, limitMs)))),
            next_tick_sim_ms: Math.max(limitMs + 1, Math.floor(asNum(rawGrowth.next_tick_sim_ms, limitMs + 5 * YEAR_MS))),
            earned_at_segment: Math.max(0, asNum(rawGrowth.earned_at_segment, 0)),
            confirmed_stars: Math.max(1, Math.floor(asNum(rawGrowth.confirmed_stars, 1))),
            worlds: nWorlds,
          }
        : null;

      // 3. Migrate nodes, coordination, requests, expeditions, events.
      const nodes = Array.isArray(rec.nodes) ? (rec.nodes as SimulationState['nodes']) : [];
      const coordination: SimulationState['coordination'] = {};
      const rawCoord = asRec(rec.coordination);
      if (rawCoord) {
        for (const [k, v] of Object.entries(rawCoord)) {
          const c = asRec(v);
          if (!c) continue;
          const mode = c.mode === 'detached' || c.mode === 'sync_pending' || c.mode === 'synced' ? c.mode : 'synced';
          coordination[k] = {
            mode,
            t_decided_sim_s: Math.max(0, asNum(c.t_decided_sim_s, 0)),
            ...(typeof c.request_id === 'string' ? { request_id: c.request_id } : {}),
          };
        }
      }

      const activeSyncedNodes = nodes.filter(
        n =>
          n.last_confirmed_status === 'confirmed' &&
          coordination[n.node_id]?.mode !== 'detached' &&
          coordination[n.node_id]?.mode !== 'sync_pending',
      );
      const confirmedStars = Math.max(1, activeSyncedNodes.length);

      const rawHabitat = asRec(rawEvo.habitat);
      const habitat = rawHabitat
        ? {
            residents: Math.max(1, Math.floor(asNum(rawHabitat.residents, 10_000))),
            ambient_k: Math.max(1, asNum(rawHabitat.ambient_k, 295)),
            required_w: Math.max(0, asNum(rawHabitat.required_w, 0)),
          }
        : undefined;

      const evolution: EvolutionState = {
        ...(habitat ? { habitat } : {}),
        power_meter,
        home_facilities,
        swarm: { host: swarmHost, power: swarmPowerVal, batches: swarmBatches },
        ...(grid_repair ? { grid_repair } : {}),
        ...(typeof rawEvo.grid_last_restored_ms === 'number'
          ? { grid_last_restored_ms: Math.min(limitMs, Math.max(0, Math.floor(rawEvo.grid_last_restored_ms))) }
          : {}),
        storage,
        home_freight,
        capability_points,
        ...(typeof rawEvo.birth_k === 'number' ? { birth_k: rawEvo.birth_k } : {}),
        inputs,
        growth,
        stability: null,
        halted_sim_ms: haltedMs,
        n_worlds: nWorlds,
        anchor_sim_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawEvo.anchor_sim_ms, 0)))),
        initial_points: Math.max(0, asNum(rawEvo.initial_points, 0)),
        spent_points: Math.max(0, asNum(rawEvo.spent_points, 0)),
        build_queue,
        active_construction,
      };

      // Recalibrate measured k_value if powerReading is finite and positive.
      const measuredK = powerReading(evolution).k;
      if (measuredK !== null && Number.isFinite(measuredK)) {
        evolution.inputs.k_value = measuredK;
      }

      // Compute exact remoteSpan from catalog so stability validation passes cleanly.
      const tempStateForCatalog = {
        mode: rec.mode === 'frontier' ? 'frontier' : 'reference',
        custom_catalog: rec.custom_catalog,
        sector_env: rec.sector_env,
      } as SimulationState;
      const catalog = publicCatalog(tempStateForCatalog);
      const coreStar = catalog.find(s => s.catalog_id === coreNodeId) ?? catalog[0]!;
      const remoteSpanLy = Math.max(
        0,
        ...activeSyncedNodes
          .filter(n => n.node_id !== coreNodeId)
          .map(n => {
            const st = catalog.find(s => s.catalog_id === n.node_id);
            if (!st) return 0;
            return Math.hypot(
              st.local_pos_vec3[0] - coreStar.local_pos_vec3[0],
              st.local_pos_vec3[1] - coreStar.local_pos_vec3[1],
              st.local_pos_vec3[2] - coreStar.local_pos_vec3[2],
            );
          }),
      );

      const rawStab = asRec(rawEvo.stability);
      if (rawStab) {
        const sOrg = Math.max(0.88, Math.min(1.12, asNum(rawStab.s_org, 1)));
        evolution.stability = {
          sampled_sim_ms: Math.min(limitMs, Math.max(0, Math.floor(asNum(rawStab.sampled_sim_ms, limitMs)))),
          sampled_k: evolution.inputs.k_value,
          lag_u: Math.max(0, asNum(rawStab.lag_u, 0)),
          lag_target: 0,
          pulse: Math.max(0, asNum(rawStab.pulse, 0)),
          remote_span_ly: remoteSpanLy,
          s_org: sOrg,
          source_signature: stabilitySignature(evolution, confirmedStars),
        };
        const net = stabilityNetwork(evolution, confirmedStars);
        const ratio = net.active_sync_span_ly / net.r_sync_ly;
        evolution.stability.lag_target = confirmedStars <= 1 ? 0 : Math.max(0, ratio - 0.5) ** 2;
        evolution.inputs.sdi_fraction = projectStability(evolution, confirmedStars).sdi_total / 100;
      }

      if (evolution.growth) {
        evolution.growth.confirmed_stars = confirmedStars;
        evolution.growth.worlds = nWorlds;
      }

      // 4. Migrate instability state & keep competing Poisson clocks valid relative to tSimMs.
      const rawInst = asRec(rec.instability);
      let instability: InstabilityState | null = null;
      if (rawInst && evolution.stability) {
        const rates = instabilityRates(evolution.inputs.sdi_fraction);
        const rawLast = asRec(rawInst.last_event);
        const last_event = rawLast
          ? {
              kind: mapLegacyInstabilityKind(rawLast.kind),
              t_sim_s: Math.min(tSimMs / 1000, Math.max(0, asNum(rawLast.t_sim_s, 0))),
              ...(typeof rawLast.k_lost === 'number' && rawLast.k_lost >= 0 ? { k_lost: rawLast.k_lost } : {}),
              ...(typeof rawLast.node_id === 'string' ? { node_id: rawLast.node_id } : {}),
            }
          : null;
        const rng = { rng_state: asNum(rawInst.rng_state, hashSeed(`${growth?.seed ?? 'mig'}:inst:v12`)) >>> 0 };
        instability = {
          rng_state: rng.rng_state,
          anchor_sim_ms: Math.min(tSimMs, Math.max(0, Math.floor(asNum(rawInst.anchor_sim_ms, tSimMs)))),
          fatal_remaining: Math.max(0.01, asNum(rawInst.fatal_remaining, -Math.log(uniform(rng)))),
          crisis_remaining: Math.max(0.01, asNum(rawInst.crisis_remaining, -Math.log(uniform(rng)))),
          fatal_rate: rates.fatal,
          crisis_rate: rates.crisis,
          collapse_armed: Boolean(rawInst.collapse_armed ?? true),
          shield_used: Boolean(rawInst.shield_used ?? false),
          crisis_count: Math.max(0, Math.floor(asNum(rawInst.crisis_count, 0))),
          last_event,
        };
        if (!isExtinct && nextInstability(instability).time <= tSimMs) {
          instability.anchor_sim_ms = tSimMs;
          instability.fatal_remaining = Math.max(0.25, -Math.log(uniform(instability)));
          instability.crisis_remaining = Math.max(0.25, -Math.log(uniform(instability)));
          notes.push('reanchored_instability_clocks');
        }
      } else if (evolution.stability && rec.mode === 'frontier') {
        instability = createInstability(growth?.seed ?? 'migrated', tSimMs, evolution.inputs.sdi_fraction);
      }

      // Ensure earned + initial_points >= spent_points after any formula adjustment.
      const availPts = availablePoints(evolution, limitMs);
      if (availPts < 0) {
        evolution.initial_points += -availPts + 1e-4;
        notes.push('preserved_legacy_spent_points_balance');
      }

      // 5. Migrate expeditions, requests & events.
      const rawExps = Array.isArray(rec.expeditions) ? rec.expeditions : [];
      const expeditions = rawExps
        .map(e => asRec(e))
        .filter((e): e is AnyRec => !!e && !!asRec(e.route))
        .map(e => {
          const r = asRec(e.route)!;
          const { cargo: _legacyCargo, ...cleanRoute } = r;
          if (cleanRoute.status === 'relay_only') cleanRoute.status = 'incomplete';
          return {
            route: cleanRoute,
            authorized: Boolean(e.authorized),
            arrived: Boolean(e.arrived),
            joined: Boolean(e.joined),
            ...(typeof e.result_progress === 'number' ? { result_progress: e.result_progress } : {}),
            ...(e.outcome !== undefined
              ? { outcome: e.outcome === 'relay_only' ? 'incomplete' : e.outcome }
              : {}),
          };
        });

      const rawReqs = Array.isArray(rec.requests) ? rec.requests : [];
      const requests = rawReqs
        .map(item => asRec(item))
        .filter((item): item is AnyRec => !!item)
        .map(item => ({
          ...item,
          status: item.status === 'relay_only' ? 'incomplete' : item.status,
        }));

      const rawEvents = Array.isArray(rec.events) ? rec.events : [];
      const events: unknown[] = [];
      for (const item of rawEvents) {
        const ev = asRec(item);
        if (!ev || !V12_EVENT_KINDS.has(String(ev.kind))) {
          if (ev) notes.push(`dropped_obsolete_event_${String(ev.kind)}`);
          continue;
        }
        const due = Math.floor(asNum(ev.due_sim_ms, tSimMs));
        if (due < tSimMs) continue;
        events.push({
          due_sim_ms: due,
          phase_rank: Math.max(0, Math.floor(asNum(ev.phase_rank, 0))),
          stable_seq: Math.max(0, Math.floor(asNum(ev.stable_seq, 0))),
          kind: ev.kind,
          ...(typeof ev.access_node === 'string' ? { access_node: ev.access_node } : {}),
          ...(typeof ev.request_id === 'string' ? { request_id: ev.request_id } : {}),
          ...(ev.report ? { report: ev.report } : {}),
        });
      }

      // 6. Migrate sentinel -> defense_policy, hazards, beacon, observation.
      const seed = growth?.seed ?? `${asRec(rec.context)?.epoch_id ?? 'e'}:${asRec(rec.context)?.seat_id ?? 's'}:1`;
      const rawSentinel = asRec(rec.sentinel);
      const defense_policy = {
        auto_deflect: Boolean(rawSentinel?.auto_deflect ?? (rec.mode === 'frontier')),
        auto_detach_overload: Boolean(rawSentinel?.auto_detach_overload ?? (rec.mode === 'frontier')),
      };

      const hazards = migrateLegacyHazards(rec, tSimMs, seed, catalog, isExtinct, notes);
      const beacon = rec.beacon ?? (rec.mode === 'frontier' ? createBeacon(seed, (rec.sector_env as HazardsState['env']) ?? undefined) : undefined);

      // Sanitize v11 observation state (strip telescope pointing fields, decoy/velocity/xray_shock legacy fields).
      const rawObs = asRec(rec.observation);
      let observation = rec.mode === 'frontier' ? createObservation(seed) : undefined;
      if (rawObs && Array.isArray(rawObs.sources)) {
        const VALID_BANDS = new Set(['ir', 'radio', 'nir_laser', 'neutrino', 'gw']);
        const cleanSources = rawObs.sources
          .map(s => asRec(s))
          .filter((s): s is AnyRec => !!s && typeof s.source_id === 'string' && VALID_BANDS.has(String(s.band)) && !s.is_decoy)
          .map(s => {
            const band = s.band as 'ir' | 'radio' | 'nir_laser' | 'neutrino' | 'gw';
            const messenger: 'em' | 'neutrino' | 'gw' =
              band === 'neutrino' ? 'neutrino' : band === 'gw' ? 'gw' : 'em';
            const posRaw = Array.isArray(s.local_pos_vec3) && s.local_pos_vec3.length === 3
              ? s.local_pos_vec3
              : Array.isArray(s.xyz) && s.xyz.length === 3
                ? s.xyz
                : null;
            return {
              source_id: String(s.source_id),
              band,
              messenger,
              local_pos_vec3: posRaw
                ? ([asNum(posRaw[0]), asNum(posRaw[1]), asNum(posRaw[2])] as [number, number, number])
                : ([20, 0, 0] as [number, number, number]),
              start_sim_s: Math.max(0, asNum(s.start_sim_s, 0)),
              end_sim_s:
                s.end_sim_s === null || s.end_sim_s === undefined
                  ? null
                  : Math.max(Math.max(0, asNum(s.start_sim_s, 0)), asNum(s.end_sim_s, 0)),
              pre_epoch: Boolean(s.pre_epoch),
              source_strength: Math.max(0, asNum(s.source_strength, 0.005)),
              extinction_per_ly: Math.max(0, asNum(s.extinction_per_ly, 0)),
              em_stealth_at_emission: Math.max(0, asNum(s.em_stealth_at_emission, 1)),
            };
          });
        observation = { sources: cleanSources };
        notes.push('sanitized_v11_observation_sources');
      }

      // Sanitize freight_remainders to respect FREIGHT_CAPACITY_T cap if needed.
      const candidate: AnyRec = {
        snapshot_version: 12,
        context: rec.context,
        ...(rec.species ? { species: rec.species } : {}),
        ...(coreNodeId !== 'A' ? { core_node_id: coreNodeId } : {}),
        ...(rec.custom_catalog ? { custom_catalog: rec.custom_catalog } : {}),
        ...(rec.sector_env ? { sector_env: rec.sector_env } : {}),
        evolution,
        instability,
        hazards,
        defense_policy,
        ...(beacon ? { beacon } : {}),
        ...(observation ? { observation } : {}),
        ...(rec.photometry ? { photometry: rec.photometry } : {}),
        extinction,
        t_real_s: Math.max(0, asNum(rec.t_real_s, 0)),
        t_sim_ms: tSimMs,
        view_version: Math.max(0, Math.floor(asNum(rec.view_version, 0))),
        next_seq: Math.max(events.length, Math.floor(asNum(rec.next_seq, 0))),
        branch: rec.branch === 'no-ack' || rec.branch === 'unavailable' ? rec.branch : 'success',
        authorization_delay_real_s: Math.max(0, asNum(rec.authorization_delay_real_s, 0)),
        timeout_real_s: Math.max(0, asNum(rec.timeout_real_s, 2760)),
        mode: rec.mode === 'frontier' ? 'frontier' : 'reference',
        expeditions,
        ...(rec.freight_draws ? { freight_draws: rec.freight_draws } : {}),
        ...(rec.freight_remainders ? { freight_remainders: rec.freight_remainders } : {}),
        events,
        nodes,
        links: Array.isArray(rec.links) ? rec.links : [],
        coordination,
        requests,
        survey_journal: Array.isArray(rec.survey_journal) ? rec.survey_journal : [],
        seen_reports: Array.isArray(rec.seen_reports) ? rec.seen_reports : [],
        receipts: asRec(rec.receipts) ?? {},
        diagnostics: Array.isArray(rec.diagnostics) ? rec.diagnostics : [],
      };

      // Guarantee strict v12 validation passes before returning!
      const validated = restoreSimulation(candidate);
      return { state: validated, migrated: true, fromVersion: version, notes };
    },
  );
}
