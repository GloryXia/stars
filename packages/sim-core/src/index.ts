import { z } from 'zod';
import {
  EXPEDITION_SPEED_C, expeditionTiming, freightRoute, FREIGHT_CAPACITY_T, expeditionSupport, initialCapabilityPoints, KAPPA_T, SIM_SECONDS_PER_YEAR, SCHEMA_VERSION, DEV_CONTEXT, HUMAN_SCOPES,
  readLegacyProjects, seatContextSchema, seatCommandSchema, seatViewSchema, commandResultSchema, publicCatalogSchema, installedCapacity, capabilityMultiplier,
  speciesProfileSchema, nodeReportSchema, linkReportSchema, frontierRequestSchema, expeditionSchema, expeditionFailures, permitsFollowup, knownStationProgress, stationAccessSchema, stationFreightStock, stationAllocatableStock,
  jointProjectSchema, type JointProject, LAUNCH_SURVEY, DEFAULT_MECHANICS, type MechanicsConfig, timelineSchema, surveyFindingSchema, extinctionReportSchema, starDistanceLy, nearestExpeditionOrigin,
  SOLAR_LUMINOSITY_W, GRID_UNITS_PER_SOLAR_LUMINOSITY,
  type SeatContext, type SeatCommandEnvelope, type CommandResult, type ExtinctionCause, type SeatViewProjection, type PublicCatalog, type SeatTimeline, type BirthZone,
} from '@stars/contracts';
import { activeMechanics, withMechanicsConfig } from './runtime-config.js';
export { activeMechanics, withMechanicsConfig };
export { KAPPA_T, SIM_SECONDS_PER_YEAR };
export { powerReading } from './evolution.js';
export { unrotate, externalArray } from './photometry.js';
export { applyRotation } from './galaxy.js';
export type { SharedField, SharedStarlight } from './photometry.js';
import { type SharedStarlight, photometrySchema, photometryStations, startPhotometry, stopPhotometry, nextPhotometryTime, settlePhotometry, projectCampaign } from './photometry.js';
import { SimError } from './errors.js';
import { validateJointProjects } from './validate-joint-projects.js';
import { stabilityNetwork, projectStability } from './stability.js';
import { instabilityStateSchema, createInstability, nextInstability, syncInstability, consumeCrisis, instabilityRates, type InstabilityKind } from './instability.js';
import {
  enqueueDyson, decommissionDyson, relocateCoreFacilities, endSwarmAt, swarmPower, restoreSwarmPower, evolutionStateSchema, createEvolution, allocateEvolution, configureAllocationPlan, nextEvolutionTime, settleEvolution, tickGrowth, projectEvolution, validateEvolution,
  installPowerMeter, migrateGrowthLedger, shockEvolution, haltEvolution, observationPowerFraction, applyEngineeringLockup, syncExternalStability, setCradleWorlds,
  closeSpeciesProgramme, startSpeciesProgramme, BASE_EXTRACTION_SHARE, GRID_PARTS_PER_IMPACT_T, commitHomeFreight, homeFreight, investCapability, productivity, setConstructionSupply, setExtractionPower, setStorageCharge, transferRepairParts,
  type EvolutionOptions,
} from './evolution.js';
import { b1aStateSchema, createB1a, deflectB1a, nextB1aTime, projectB1a, settleB1a, validateB1a } from './b1a.js';
import { observationStateSchema, createObservation, orientTelescope, telescopeStatus, projectWavefronts, validateObservation, waveSourceSchema, type WaveSource } from './observation.js';
import { sentinelStateSchema, createSentinel, configureSentinel, noteHumanCommand, isSentinelArmed, nextSentinelTime, projectSentinel, validateSentinel, sentinelCooldownSimMs } from './sentinel.js';
import { stealthStateSchema, createStealth, evaluateStealth, commitStealth, suppressStealth, setStealthMode, nextStealthTime, projectStealth, validateStealth, stealthHeatMultiplierAt, HEAT_SINK_CAPACITY_YEARS, HEAT_VENT_NET_FACTOR } from './stealth.js';
import { galacticEnvironmentSchema, SOLAR_ANALOG_ENV, sectorIdForCoords, galacticFieldAt, computeGalacticEnvironment, sampleGalacticEnvironment, sampleGalacticEnvironmentForZone, sampleRotationSO3, sampleSectorCatalog, type GalacticEnvironment } from './galaxy.js';
import {
  estimateScreenedStars, galacticPositionOf, galacticStarSignature, resolveGalacticStarById, screenGalacticStars, surveyBudget,
  type ResolvedGalacticStar,
} from './galactic-stars.js';
import {
  cataclysmStateSchema, createCataclysms, b4FluenceAtNode, PHI_REF_B4_J_M2, recordCataclysm, b1bEventId, projectB1bWarning, deflectB1b,
  nextCataclysmTime, advanceB1bSchedule, advanceB2Schedule, advanceB3Schedule, detectB1bIfDue, survivalProtection, validateCataclysms, type B4Burst,
} from './cataclysms.js';
import {
  operationsStateSchema, createOperations, nicollDysonDose, sampleAiArchetype, unlockAchievement, localClutterRatio, currentOverlapPct,
  rayPrerequisites, projectOperations, nextOperationsTime, evaluatePosthumousCallback, validateOperations, LY_M,
  ND_BEAM_COHERENT_APERTURE_M, ND_BEAM_INCOHERENT_APERTURE_M,
} from './operations.js';
import { sampleStartingDevelopment, uniform, YEAR_MS } from './growth.js';
import { analyzeSurvey, surveySystems } from './exploration.js';
import { commandHabitat, createSpecies, speciesIdFor } from './species.js';
import { sampleExpedition } from './expedition.js';

export {
  SimError, sampleExpedition, SOLAR_ANALOG_ENV, sectorIdForCoords, galacticFieldAt, computeGalacticEnvironment, sampleGalacticEnvironment, sampleGalacticEnvironmentForZone,
  sampleRotationSO3, sampleSectorCatalog, evaluateStealth, stealthHeatMultiplierAt, HEAT_SINK_CAPACITY_YEARS, HEAT_VENT_NET_FACTOR, b4FluenceAtNode, PHI_REF_B4_J_M2,
  nicollDysonDose, sampleAiArchetype, LY_M, ND_BEAM_COHERENT_APERTURE_M, ND_BEAM_INCOHERENT_APERTURE_M,
  estimateScreenedStars, galacticPositionOf, galacticStarSignature, resolveGalacticStarById, screenGalacticStars, surveyBudget,
};
export type { WaveSource, GalacticEnvironment, ResolvedGalacticStar };

const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const reportSchema = z.object({
  request_id: z.string().optional(), event_id: z.string(), t_source_sim_s: nonnegative,
  status: z.enum(['confirmed', 'detached_autonomous', 'destroyed', 'seceded']),
  k_drop: nonnegative.optional(), sdi_pulse: nonnegative.optional(),
}).strict();
const eventSchema = z.object({
  due_sim_ms: integer, phase_rank: integer, stable_seq: integer,
  kind: z.enum([
    'authorization', 'expedition_launch', 'expedition_arrival', 'deployment', 'receipt', 'failure_receipt',
    'timeout', 'node_detach', 'node_sync', 'node_abandon', 'access_request', 'access_reply', 'access_timeout',
    'remote_facility_order', 'remote_facility_done', 'joint_request', 'joint_reply', 'joint_deadline', 'joint_report_timeout',
  ]),
  joint_id:z.string().uuid().optional(), completed_sim_s:nonnegative.optional(), access_node: z.string().optional(), offered_t: nonnegative.optional(), valid_until_sim_s: nonnegative.optional(),
  facility_kind: z.enum(['power_plant', 'workshop']).optional(),
  request_id: z.string().optional(),
  report: reportSchema.extend({ node_id: z.string() }).optional(),
}).strict();
const expeditionStateSchema = z.object({
  route: expeditionSchema, authorized: z.boolean(), arrived: z.boolean(), joined: z.boolean(),
  result_progress: z.number().min(0).max(1).optional(),
  outcome: z.enum(['success', 'incomplete', 'relay_only', ...expeditionFailures]).optional(),
}).strict();
type ExpeditionState = z.infer<typeof expeditionStateSchema>;

const stateSchema = z.object({
  snapshot_version: z.literal(11), context: seatContextSchema,
  species: speciesProfileSchema.optional(),
  core_node_id: z.string().min(1).max(128).optional(),
  custom_catalog: publicCatalogSchema.optional(),
  sector_env: galacticEnvironmentSchema.optional(),
  evolution: evolutionStateSchema,
  instability: instabilityStateSchema.nullable().default(null),
  b1a: b1aStateSchema.nullable(),
  cataclysms: cataclysmStateSchema.optional(),
  stealth: stealthStateSchema.optional(),
  operations: operationsStateSchema.optional(),
  observation: observationStateSchema.optional(),
  photometry: photometrySchema.optional(),
  sentinel: sentinelStateSchema.optional(),
  extinction: extinctionReportSchema.default({ extinct: false, posthumous_callbacks: [] }),
  t_real_s: nonnegative, t_sim_ms: integer, view_version: integer,
  next_seq: integer, branch: z.enum(['success', 'no-ack', 'unavailable']),
  authorization_delay_real_s: nonnegative, timeout_real_s: nonnegative,
  mode: z.enum(['reference', 'frontier']), expeditions: z.array(expeditionStateSchema),
  freight_draws: z.record(nonnegative).optional(),
  station_access: z.record(stationAccessSchema).optional(),
  joint_projects:z.array(jointProjectSchema).optional(),
  freight_remainders: z.record(nonnegative.max(FREIGHT_CAPACITY_T)).optional(),
  events: z.array(eventSchema),
  nodes: z.array(nodeReportSchema), links: z.array(linkReportSchema),
  coordination: z.record(z.object({ mode: z.enum(['detached', 'sync_pending', 'synced']), t_decided_sim_s: nonnegative, request_id: z.string().optional() }).strict()).default({}),
  requests: z.array(frontierRequestSchema),
  survey_journal: z.array(surveyFindingSchema).default([]),
  seen_reports: z.array(z.string()),
  receipts: z.record(z.object({ fingerprint: z.string(), result: commandResultSchema }).strict()),
  diagnostics: z.array(z.object({ kind: z.string(), t_sim_s: nonnegative }).strict()),
}).strict();
const v8StateSchema = stateSchema.omit({ b1a: true }).extend({ snapshot_version: z.literal(8) });
const legacyStateSchema = v8StateSchema.omit({ mode: true, expeditions: true }).extend({
  snapshot_version: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]),
  expedition: expeditionSchema.nullable(), command_started: z.boolean(),
  authorized: z.boolean(), expedition_arrived: z.boolean(), b_joined: z.boolean(),
  events: z.array(eventSchema.extend({ report: reportSchema.optional() })),
});
export type SimulationState = z.infer<typeof stateSchema>;
export type ScenarioBranch = SimulationState['branch'];
export interface SimulationOptions {
  context?: SeatContext;
  branch?: ScenarioBranch;
  authorization_delay_real_s?: number;
  timeout_real_s?: number;
  evolution?: EvolutionOptions;
  /** Disable only for isolated numerical references; new live civilizations enable it. */
  instability?: boolean;
  /** Enable full A1-A3 & B1b-B4 astrophysical cataclysms (enabled by default on live non-reference seats). */
  cataclysms?: boolean;
  /** Use 'sector' to generate a rotated SO(3) 3D Poisson neighbor catalog in the seat's galactic sector. */
  catalogMode?: 'fixed' | 'sector';
  /** Optional explicit galactic environment override (e.g. young active M-dwarf or OB spiral arm). */
  environment?: GalacticEnvironment;
  /** Optional galactic birth zone preference selected by the player account. */
  birthZone?: BirthZone;
  /** Optional predecessor Beacon Lv.4 GW monument carried over across seat restarts. */
  predecessorMonument?: { pos_vec3: [number, number, number]; source_id?: string };
}
export const PUBLIC_CATALOG: PublicCatalog = [
  { catalog_id: 'A', label: 'A', local_pos_vec3: [0, 0, 0], spectral_type: 'G' },
  { catalog_id: 'B', label: 'B', local_pos_vec3: [4, 0, 0], spectral_type: 'K' },
];
const FRONTIER_CATALOG: PublicCatalog = [
  ...PUBLIC_CATALOG,
  { catalog_id: 'C', label: 'C', local_pos_vec3: [0, 4.5, 0], spectral_type: 'F' },
  { catalog_id: 'D', label: 'D', local_pos_vec3: [4, 0, 3], spectral_type: 'M' },
];
export function frontierCatalog(environment?: GalacticEnvironment): PublicCatalog {
  if (!environment || environment.spectral_type===FRONTIER_CATALOG[0]!.spectral_type) return FRONTIER_CATALOG;
  return FRONTIER_CATALOG.map(star=>star.catalog_id==='A' ? {...star,spectral_type:environment.spectral_type} : star);
}
export function publicCatalog(state: SimulationState): PublicCatalog {
  if (state.custom_catalog) return state.custom_catalog;
  return state.mode === 'frontier' ? frontierCatalog(state.sector_env) : PUBLIC_CATALOG;
}
const coreIdOf = (state: SimulationState): string => state.core_node_id ?? 'A';
function coreStarOf(state: SimulationState) {
  const cat = publicCatalog(state), cid = coreIdOf(state);
  return cat.find(s => s.catalog_id === cid) ?? cat[0]!;
}

export function realToSimSeconds(realSeconds: number): number {
  if (!Number.isFinite(realSeconds) || realSeconds < 0 || !Number.isSafeInteger(Math.ceil(realSeconds * KAPPA_T * 1000))) throw new SimError('TIME_OUT_OF_RANGE', 422);
  return realSeconds * KAPPA_T;
}
export function simToRealSeconds(simSeconds: number): number {
  if (!Number.isFinite(simSeconds) || simSeconds < 0) throw new SimError('TIME_OUT_OF_RANGE', 422);
  const result = simSeconds / KAPPA_T;
  realToSimSeconds(result);
  return result;
}
export function lightTravelRealSeconds(distanceLy: number): number {
  if (!Number.isFinite(distanceLy) || distanceLy < 0) throw new SimError('DISTANCE_OUT_OF_RANGE', 422);
  return simToRealSeconds(distanceLy * SIM_SECONDS_PER_YEAR);
}
function dueMs(simSeconds: number): number {
  const ms = Math.ceil(simSeconds * 1000);
  if (!Number.isSafeInteger(ms) || ms < 0) throw new SimError('TIME_OUT_OF_RANGE', 422);
  return ms;
}
function enqueue(state: SimulationState, event: Omit<z.infer<typeof eventSchema>, 'stable_seq'>): void {
  if (event.due_sim_ms < state.t_sim_ms) throw new SimError('EVENT_IN_PAST', 422);
  state.events.push({ ...event, stable_seq: state.next_seq++ });
  state.events.sort((a, b) => a.due_sim_ms - b.due_sim_ms || a.phase_rank - b.phase_rank || a.stable_seq - b.stable_seq);
}
export function createSimulation(options: SimulationOptions = {}): SimulationState {
  const context = seatContextSchema.parse(options.context ?? DEV_CONTEXT);
  const expiry = realToSimSeconds(86400);
  return stateSchema.parse({
    snapshot_version: 11, evolution: createEvolution(0, options.evolution), context, t_real_s: 0, t_sim_ms: 0, view_version: 0, next_seq: 0, b1a: null,
    branch: options.branch ?? 'success', authorization_delay_real_s: options.authorization_delay_real_s ?? 0,
    timeout_real_s: options.timeout_real_s ?? 2760, mode: 'reference', expeditions: [], events: [],
    nodes: [{ node_id: 'A', last_confirmed_status: 'confirmed', t_source_sim_s: 0, t_arrive_sim_s: 0 }],
    links: [
      { from_node_id: 'A', to_node_id: 'B', available: true, t_source_sim_s: 0, t_arrive_sim_s: 0, valid_until_sim_s: expiry },
      { from_node_id: 'B', to_node_id: 'A', available: true, t_source_sim_s: 0, t_arrive_sim_s: 0, valid_until_sim_s: expiry },
    ], coordination: {}, requests: [], seen_reports: [], receipts: {}, diagnostics: [],
  });
}

/** Create a growing civilization with its local engineering economy. */
export function createCivilization(options: SimulationOptions & { seed?: string; humanReference?: boolean } = {}): SimulationState {
  const context = options.context ?? DEV_CONTEXT;
  const evolution = options.evolution;
  const seed = evolution?.growth?.seed ?? options.seed ?? `${context.epoch_id}:${context.seat_id}:${context.civ_gen}`;
  const start = options.humanReference ? undefined : sampleStartingDevelopment(seed);
  const state = createSimulation({
    ...options, context, evolution: {
      dynamic_sdi: evolution?.inputs?.sdi_fraction === undefined, ...evolution,
      progression_model: 'local_engineering_v1',
      inputs: { ...(start && { k_value: start.k }), ...evolution?.inputs },
      initial_points: evolution?.initial_points ?? start?.points,
      growth: { seed, ...evolution?.growth, ...(options.humanReference ? {} : { human_birth: true as const }) },
    },
  });
  state.mode = 'frontier';
  state.species = createSpecies(context, seed, options.humanReference);
  state.nodes[0]!.founding_species_id = state.species.species_id;
  state.freight_draws = {};
  state.evolution.capability_points = { ...initialCapabilityPoints };
  state.evolution.growth!.human_fit_v1 = { points_at_ms: state.t_sim_ms };
  state.evolution.home_freight = { at_ms: 0, stock: FREIGHT_CAPACITY_T };
  state.evolution.construction_supply = { power: 1, industry: 1 };
  state.evolution.construction_economy = 'materials_v1';
  const env = options.environment ?? (options.humanReference ? SOLAR_ANALOG_ENV : sampleGalacticEnvironment(seed, options.birthZone));
  state.sector_env = env;
  if (options.catalogMode === 'sector') {
    state.custom_catalog = sampleSectorCatalog(seed, env);
  }
  state.station_access = {};
  state.stealth = createStealth(state.t_sim_ms);
  state.operations = createOperations(seed);
  state.observation = createObservation(seed, state.t_sim_ms);
  if (options.predecessorMonument) {
    state.observation.sources.push({
      source_id: options.predecessorMonument.source_id ?? 'remnant:gw:monument',
      band: 'gw', messenger: 'gw',
      local_pos_vec3: [...options.predecessorMonument.pos_vec3],
      local_velocity_vec3: [0, 0, 0], progenitor_unstable: false,
      is_decoy: false, is_predecessor_monument: true,
      start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.080, extinction_per_ly: 0, em_stealth_at_emission: 0,
    });
  }
  state.sentinel = createSentinel(state.t_sim_ms);
  state.evolution.home_facilities = {
    power_plant: { count: 0, installed_t: 0 }, workshop: { count: 0, installed_t: 0 },
    island_power: { count: 0, installed_t: 0 }, energy_storage: { count: 0, installed_t: 0 }, extractor: { count: 0, installed_t: 0 },
  };
  enableSwarm(state);
  state.evolution.home_freight.feedstock = { stock_t: 20, extraction_power_fraction: BASE_EXTRACTION_SHARE };
  state.evolution.storage = { at_ms: 0, stored: 0, charge_fraction: 0.1 };
  state.evolution.grid_spares_t = 0;
  const enableCataclysms = options.cataclysms ?? (!options.humanReference && options.instability !== false && options.evolution === undefined);
  if (enableCataclysms && options.instability !== false && state.evolution.stability) {
    state.cataclysms = createCataclysms(seed, env, publicCatalog(state), state.t_sim_ms);
  }
  if (start) state.evolution.birth_k = state.evolution.inputs.k_value;
  installPowerMeter(state.evolution,0);
  state.evolution.habitat = commandHabitat(state.species, coreIdOf(state), seed);
  if (options.instability !== false && state.evolution.stability) {
    const s = state.evolution.growth!.seed;
    state.instability = createInstability(s, 0, state.evolution.inputs.sdi_fraction);
    state.b1a = createB1a(s);
    settleInstability(state);
  }
  syncRuntimeTrackers(state);
  return state;
}

function enableSwarm(state:SimulationState) {
  if (!state.evolution.home_facilities || !state.observation || state.evolution.swarm) return;
  state.evolution.home_facilities.dyson_array={count:0,installed_t:0};
  state.evolution.swarm={host:coreIdOf(state),power:0,batches:[]};
  state.photometry={campaign:null,samples:[],pending:[]};
}

function neighborWaveSources(state: SimulationState): WaveSource[] {
  const ops = state.operations;
  if (!ops) return [];
  return ops.neighbors.filter(n => n.alive).map(n => ({
    source_id: n.ai_id,
    band: n.band,
    messenger: n.messenger,
    local_pos_vec3: n.pos_vec3,
    local_velocity_vec3: [0, 0, 0] as [number, number, number],
    progenitor_unstable: false,
    is_decoy: n.is_decoy,
    is_predecessor_monument: false,
    start_sim_s: Math.max(0, n.emit_start_sim_s),
    end_sim_s: Math.max(0, n.emit_end_sim_s),
    pre_epoch: false,
    source_strength: n.source_strength,
    extinction_per_ly: n.messenger === 'em' ? 0.0002 : 0,
    em_stealth_at_emission: 1,
  }));
}

function currentWavefronts(state: SimulationState) {
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const nodes = projectedNodes(state);
  const syncedIds = new Set(nodes.filter(n => n.last_confirmed_status === 'confirmed').map(n => n.node_id));
  const remotes = state.nodes.filter(n => n.node_id !== cid && n.last_confirmed_status !== 'destroyed' && n.last_confirmed_status !== 'seceded').flatMap(node => {
    const star = catalog.find(entry => entry.catalog_id === node.node_id);
    return star ? [{ star, t_joined_source_sim_s: node.t_source_sim_s, synchronized: syncedIds.has(node.node_id), access: state.station_access?.[node.node_id] }] : [];
  });
  return projectWavefronts(state.observation, state.evolution, state.t_sim_ms, coreStarOf(state), remotes, {
    clutterRatio: localClutterRatio(state.operations, state.evolution.halted_sim_ms ?? state.t_sim_ms),
    echoLocks: state.operations?.echo_locks,
    extraSources: neighborWaveSources(state),
  });
}

function syncRuntimeTrackers(state: SimulationState): boolean {
  const ops = state.operations;
  if (!ops || state.extinction.extinct) return false;
  let changed = false;
  const now = state.t_sim_ms;
  if (state.evolution.tech_levels_5.beacon >= 4 && !ops.monument_active) {
    ops.monument_active = true;
    changed = true;
  }
  ops.peak_obs_level = Math.max(ops.peak_obs_level, state.evolution.tech_levels_5.obs);
  ops.peak_confirmed_stars = Math.max(ops.peak_confirmed_stars, confirmedStarCount(state));
  ops.peak_info_mult = Math.max(ops.peak_info_mult, capabilityMultiplier(state.evolution.capability_points?.information));

  const stealthSnap = evaluateStealth(state.stealth, state.evolution, now);
  const overlapPct = currentOverlapPct(ops, now);
  if (syncExternalStability(state.evolution, now, confirmedStarCount(state), stealthSnap.overload_pct, overlapPct, remoteSpan(state))) {
    changed = true;
  }

  const clutter = localClutterRatio(ops, now);
  const stealthCloaked = stealthSnap.mode !== 'none' && stealthSnap.mode !== 'vent_sink' && stealthSnap.suppressed_rem_sim_s === 0;
  if (clutter > 1.5 && stealthCloaked) {
    ops.lurk_anchor_sim_ms ??= now;
    if (now - ops.lurk_anchor_sim_ms >= 20 * YEAR_MS && unlockAchievement(ops, 'shell_lurker', now / 1000)) changed = true;
  } else {
    ops.lurk_anchor_sim_ms = null;
  }

  if (state.evolution.tech_levels_5.obs >= 1) {
    const wfs = currentWavefronts(state);
    if (ops.first_lock_sim_ms === null && wfs.some(w => w.kind === 'bearing' || w.kind === 'ranged')) {
      ops.first_lock_sim_ms = now;
    }
    if (wfs.some(w => (w.kind === 'bearing' || w.kind === 'ranged') && w.is_decoy_verified)) {
      if (unlockAchievement(ops, 'fog_seeker', now / 1000)) changed = true;
    }
    const monumentIds = new Set(
      (state.observation?.sources ?? []).filter(s => s.is_predecessor_monument).map(s => s.source_id),
    );
    if (wfs.some(w => w.kind === 'ranged' && (monumentIds.has(w.event_id) || w.event_id.startsWith('remnant:gw:')))) {
      if (unlockAchievement(ops, 'cross_generation_echo', now / 1000)) changed = true;
    }
  }
  return changed;
}

export function acceptCommand(state: SimulationState, raw: SeatCommandEnvelope, surveyRelease = LAUNCH_SURVEY, mechanics: MechanicsConfig = DEFAULT_MECHANICS): CommandResult {
  return withMechanicsConfig(mechanics, () => acceptCommandInternal(state, raw, surveyRelease));
}

function acceptCommandInternal(state: SimulationState, raw: SeatCommandEnvelope, surveyRelease = LAUNCH_SURVEY): CommandResult {
  const parsed = seatCommandSchema.safeParse(raw);
  if (!parsed.success) throw new SimError('INVALID_COMMAND', 400);
  const command = parsed.data;
  if (command.epoch_id !== state.context.epoch_id || command.seat_id !== state.context.seat_id || command.civ_gen !== state.context.civ_gen) throw new SimError('SEAT_CONTEXT_MISMATCH', 403);
  const constructionCommand = command.action.type === 'propose_joint_project' || command.action.type === 'build_dyson_batch' || command.action.type === 'decommission_dyson_batch' || command.action.type === 'allocate_evolution_point' || command.action.type === 'configure_allocation_plan' ||
    command.action.type === 'start_species_programme' || command.action.type === 'invest_capability' || command.action.type === 'set_construction_supply' || command.action.type === 'transfer_repair_parts' || command.action.type === 'set_storage_charge' || command.action.type === 'set_extraction_power';
  const strikeRay = command.action.type === 'emit_directed_ray' && rayPrerequisites(command.action.ray_type).kind === 'strike';
  const scope = constructionCommand ? 'ALLOW_AGENT_TECH_ALLOC'
    : command.action.type === 'configure_sentinel_reflex' ? 'CONFIGURE_REFLEX'
    : strikeRay ? 'ALLOW_AGENT_STRIKE'
    : 'CONTROL_SPHERE_STEALTH';
  if (!command.principal.granted_scopes.includes(scope)) throw new SimError('MISSING_SCOPE', 403);
  const key = `${command.principal.kind}:${command.command_id}`;
  const fingerprint = JSON.stringify(command);
  const previous = state.receipts[key];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new SimError('IDEMPOTENCY_CONFLICT', 409);
    return structuredClone(previous.result);
  }
  if (state.extinction.extinct) throw new SimError('CIVILIZATION_EXTINCT', 409);
  if (command.base_view_version !== state.view_version) throw new SimError('STALE_VIEW_VERSION', 409);
  const recordAccepted = (result: CommandResult) => {
    if (command.principal.kind === 'human') noteHumanCommand(state.sentinel, state.t_sim_ms);
    syncRuntimeTrackers(state);
    if (settleSentinel(state)) {
      state.view_version++;
      result = { ...result, view_version: state.view_version };
    }
    state.receipts[key] = { fingerprint, result: structuredClone(result) };
    return result;
  };
  if (command.action.type === 'propose_joint_project') {
    proposeJointProject(state,command.action,command.command_id);
    return recordAccepted({command_id:command.command_id,accepted:true,view_version:++state.view_version});
  }
  if (command.action.type === 'request_station_access') {
    requestStationAccess(state, command.action, command.command_id);
    return recordAccepted({ command_id: command.command_id, accepted: true as const, view_version: ++state.view_version });
  }
  if (command.action.type === 'abandon_node') return recordAccepted(abandonNode(state, command));
  if (command.action.type === 'migrate_seed') {
    startSeedMigration(state, command.action.destination_node_id);
    state.view_version++;
    return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
  }
  if (command.action.type === 'set_stealth_mode') {
    const net = stabilityNetwork(state.evolution, confirmedStarCount(state));
    setStealthMode(state.stealth, state.evolution, state.t_sim_ms, confirmedStarCount(state), net.cradle_span_ly, command.action);
    syncRuntimeTrackers(state);
    settleInstability(state);
    state.view_version++;
    return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
  }
  if (command.action.type === 'emit_directed_ray') {
    emitDirectedRay(state, command.action, command.command_id);
    state.view_version++;
    return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
  }
  if (command.action.type === 'allocate_evolution_point' && command.action.node_id !== undefined && command.action.node_id !== coreIdOf(state)) {
    enqueueRemoteFacility(state, command.action, command.command_id);
    state.view_version++;
    return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
  }
  if (command.action.type !== 'dispatch_expedition' && command.action.type !== 'set_node_coordination') {
    if (command.action.type === 'analyze_survey') {
      analyzeSurvey(state, command.action.node_id, command.action.site, surveyRelease, command.action.survey_revision);
      if (state.survey_journal.at(-1)?.edition?.ancient_ruin) unlockAchievement(state.operations, 'cross_generation_echo', state.t_sim_ms / 1000);
    } else if (command.action.type === 'deflect_b1') {
      if (!deflectB1b(state.cataclysms, state.evolution, state.t_sim_ms, command.action.event_id)) {
        deflectB1a(state.b1a, state.evolution, state.t_sim_ms, command.action.event_id);
      }
    } else if (command.action.type === 'observe_star') {
      const {type:_,...plan}=command.action;
      startPhotometry(state, publicCatalog(state), plan);
    } else if (command.action.type === 'stop_photometry') stopPhotometry(state);
    else if (command.action.type === 'orient_telescope') {
      if (state.photometry?.campaign?.station===coreIdOf(state)) throw new SimError('PHOTOMETRY_BUSY',409);
      orientTelescope(state.observation, state.evolution, state.t_sim_ms, command.action);
    }
    else if (command.action.type === 'configure_sentinel_reflex') configureSentinel(state.sentinel, state.t_sim_ms, command.action);
    else {
      // Rejected commands must never partially mutate the persisted simulation.
      const evolution = structuredClone(state.evolution);
      if (command.action.type === 'build_dyson_batch') {
        const host=coreStarOf(state);
        enqueueDyson(evolution,{host:host.catalog_id,spectral_type:host.spectral_type,plan:command.action.plan,replace_index:command.action.replace_index},state.t_sim_ms,confirmedStarCount(state));
      } else if (command.action.type === 'decommission_dyson_batch') {
        const host=coreStarOf(state);
        decommissionDyson(evolution,host.catalog_id,command.action.batch_index,state.t_sim_ms,confirmedStarCount(state));
      } else if (command.action.type === 'allocate_evolution_point') allocateEvolution(evolution, command.action, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'start_species_programme') startSpeciesProgramme(evolution, command.action.aim, command.action.participants, command.action.years, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'invest_capability') investCapability(evolution, command.action.capability, command.action.points, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'set_construction_supply') setConstructionSupply(evolution, { power: command.action.power, industry: command.action.industry }, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'transfer_repair_parts') transferRepairParts(evolution, command.action.tonnes, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'set_storage_charge') setStorageCharge(evolution, command.action.fraction, state.t_sim_ms, confirmedStarCount(state));
      else if (command.action.type === 'set_extraction_power') setExtractionPower(evolution, command.action.fraction, state.t_sim_ms, confirmedStarCount(state));
      else {
        const { type: _, ...config } = command.action;
        configureAllocationPlan(evolution, config, state.t_sim_ms, confirmedStarCount(state));
      }
      state.evolution = evolution;
      if (command.action.type === 'set_storage_charge' || (command.action.type === 'invest_capability' && ['information', 'energy', 'industry'].includes(command.action.capability))) {
        settleB1a(state.b1a, evolution, state.t_sim_ms, confirmedStarCount(state));
        if (state.cataclysms) detectB1bIfDue(state.cataclysms, evolution, state.t_sim_ms);
      }
      settleInstability(state);
    }
    state.view_version++;
    return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
  }
  if (command.action.type === 'set_node_coordination') return recordAccepted(coordinateNode(state, command));
  if (evaluateStealth(state.stealth, state.evolution, state.t_sim_ms).mode === 'blackbody_mimic') {
    throw new SimError('STEALTH_BLOCKS_EXPEDITION', 409);
  }
  if (state.evolution.growth && (state.evolution.n_worlds < 2 || state.evolution.tech_levels_5.persist < 1)) throw new SimError('EXPEDITION_LOCKED', 409);
  if (state.mode === 'reference' && state.expeditions.length) throw new SimError('SCENARIO_ALREADY_STARTED', 409, 'The M1 fixture accepts one expedition; start a new isolated fixture to replay.');
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const targetId = command.action.target_node_id;
  const target = catalog.find(star => star.catalog_id === targetId);
  if (!target || target.catalog_id === cid) throw new SimError('INVALID_TARGET', 422);
  const targetAttempts = state.expeditions.filter(({ route }) => route.target_node_id === targetId);
  if (state.nodes.some(node => node.node_id === targetId) || targetAttempts.some(({ route }) => !permitsFollowup(route.status))) throw new SimError('TARGET_ALREADY_VISITED', 409);
  const core = coreStarOf(state);
  const hubs = state.station_access ? state.nodes : activeNodes(state);
  const requestedPayload = command.action.payload_t;
  if (requestedPayload !== undefined && !state.freight_draws) throw new SimError('FREIGHT_UNAVAILABLE', 409);
  const freight = state.freight_draws && freightRoute(catalog, target, hubs, state.freight_draws, state.t_sim_ms / 1000,
    homeFreight(state.evolution, state.t_sim_ms)?.stock, { requestedPayload, remainders: state.freight_remainders, stationAccess: state.station_access, coreId: cid });
  if (freight && (freight.load.shortage > 0 || freight.load.payload <= 0)) throw new SimError('INSUFFICIENT_FREIGHT', 409);
  const origin = freight?.origin ?? nearestExpeditionOrigin(catalog, target, hubs.map(node => node.node_id))!;
  const timing = freight?.timing ?? expeditionTiming(core, origin, target);
  const returnTime = timing.returnDistanceLy * SIM_SECONDS_PER_YEAR;
  const start = state.t_sim_ms / 1000;
  const launch = start + timing.commandYears * SIM_SECONDS_PER_YEAR;
  const arrivalSim = launch + timing.flightYears * SIM_SECONDS_PER_YEAR;
  const sent = start + realToSimSeconds(state.authorization_delay_real_s);
  const authSim = sent + returnTime;
  const timeoutSim = target.catalog_id === 'B' && cid === 'A' && !state.custom_catalog ? start + realToSimSeconds(state.timeout_real_s) : arrivalSim + returnTime + 2 * SIM_SECONDS_PER_YEAR;
  for (const t of [launch, arrivalSim, authSim, timeoutSim, Math.max(arrivalSim, authSim) + returnTime]) dueMs(t);
  const request_id = command.command_id;
  const remoteWorkshopT = origin.catalog_id !== cid ? (state.station_access?.[origin.catalog_id]?.facilities?.workshop_t ?? 0) : 0;
  const hubBoost = origin.catalog_id === cid ? 1 : installedCapacity(remoteWorkshopT);
  const sample = state.mode === 'frontier'
    ? sampleExpedition(state.evolution.growth!.seed, origin.catalog_id, targetId, targetAttempts.length + 1, timing.distanceLy,
        expeditionSupport(productivity(state.evolution, state.t_sim_ms).total * hubBoost, freight?.load.payload,
          origin.catalog_id === cid ? state.evolution.capability_points?.industry : 0), knownStationProgress(targetAttempts.map(item => item.route)))
    : { outcome: 'success' as const, progress: undefined };
  if (state.freight_draws && freight) {
    state.freight_draws[origin.catalog_id] = start;
    if (origin.catalog_id === cid && state.evolution.home_freight) {
      commitHomeFreight(state.evolution, state.t_sim_ms);
      state.evolution.home_freight.stock = freight.load.remainder;
    } else {
      (state.freight_remainders ??= {})[origin.catalog_id] = freight.load.remainder;
      const grant = state.station_access?.[origin.catalog_id]?.dispatch;
      if (grant) grant.remaining_t = Math.max(0, grant.remaining_t - (freight.load.consumables + freight.load.payload));
    }
  }
  state.expeditions.push({
    authorized: false, arrived: false, joined: false, outcome: sample.outcome, result_progress: sample.progress, route: {
      exp_id: request_id, target_node_id: target.catalog_id, ...(freight && { payload_t: freight.load.payload }),
      t_launch_sim_s: launch, eta_sim_s: arrivalSim, status: launch > start ? 'scheduled' : 'in_flight',
      origin_local_pos_vec3: origin.local_pos_vec3, target_local_pos_vec3: target.local_pos_vec3, speed_c: EXPEDITION_SPEED_C,
    },
  });
  state.view_version++;
  state.requests.push({ request_id, intent: 'join', t_created_sim_s: start, t_sent_sim_s: sent, status: 'pending', target_node_id: target.catalog_id });
  if (launch > start) enqueue(state, { kind: 'expedition_launch', due_sim_ms: dueMs(launch), phase_rank: 0, request_id });
  enqueue(state, { kind: 'authorization', due_sim_ms: dueMs(authSim), phase_rank: 0, request_id });
  enqueue(state, { kind: 'expedition_arrival', due_sim_ms: dueMs(arrivalSim), phase_rank: 1, request_id });
  enqueue(state, { kind: 'timeout', due_sim_ms: dueMs(timeoutSim), phase_rank: 3, request_id });
  return recordAccepted({ command_id: command.command_id, accepted: true, exp_id: command.command_id, view_version: state.view_version });
}

function requestStationAccess(state: SimulationState, action: Extract<SeatCommandEnvelope['action'], { type: 'request_station_access' }>, id: string) {
  const { node_id, dispatch_t, share_survey, share_observations, allow_construction, term_years } = action;
  if (!state.station_access) throw new SimError('STATION_ACCESS_UNAVAILABLE', 409);
  if (!dispatch_t && !share_survey && !share_observations && !allow_construction) throw new SimError('EMPTY_ACCESS_REQUEST', 422);
  const node = state.nodes.find(n => n.node_id === node_id);
  if (!node || node_id === coreIdOf(state) || !['confirmed', 'detached_autonomous'].includes(node.last_confirmed_status)) throw new SimError('INVALID_NODE', 422);
  const old = state.station_access[node_id];
  if (old?.pending) throw new SimError('ACCESS_REQUEST_PENDING', 409);
  const now = state.t_sim_ms / 1000, oneWay = cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR;
  const arrival = dueMs(now + oneWay), timeout = dueMs(now + 2 * oneWay + 2 * SIM_SECONDS_PER_YEAR);
  dueMs(now + oneWay + term_years * SIM_SECONDS_PER_YEAR);
  const access = (state.station_access[node_id] ??= {});
  delete access.timed_out;
  access.pending = {
    id, dispatch_t, share_survey,
    ...(share_observations && { share_observations: true }),
    ...(allow_construction && { allow_construction: true }),
    term_years,
  };
  enqueue(state, { kind: 'access_request', due_sim_ms: arrival, phase_rank: 0, request_id: id, access_node: node_id });
  enqueue(state, { kind: 'access_timeout', due_sim_ms: timeout, phase_rank: 3, request_id: id, access_node: node_id });
}

function settleAccessEvent(state: SimulationState, event: z.infer<typeof eventSchema>) {
  const node = event.access_node;
  const access = node && state.station_access?.[node];
  if (!node || !access || !access.pending || access.pending.id !== event.request_id || state.extinction.extinct) return;
  const pending = access.pending, now = event.due_sim_ms / 1000;
  if (event.kind === 'access_request') {
    if (state.branch !== 'success' || !state.expeditions.some(e => e.joined && e.route.target_node_id === node)) return;
    const report=state.nodes.find(n=>n.node_id===node);
    const anchor = state.freight_draws?.[node] ?? report?.t_arrive_sim_s;
    if (anchor === undefined) return;
    const stock = stationFreightStock(now, anchor, state.freight_remainders?.[node]);
    enqueue(state, {
      kind: 'access_reply', due_sim_ms: dueMs(now + cradleDistance(state, node) * SIM_SECONDS_PER_YEAR), phase_rank: 2,
      request_id: pending.id, access_node: node, offered_t: Math.min(pending.dispatch_t, stationAllocatableStock(stock,report?.local_government)), valid_until_sim_s: now + pending.term_years * SIM_SECONDS_PER_YEAR,
    });
    return;
  }
  if (event.kind === 'access_reply') {
    if (pending.share_survey) access.survey_received = true;
    if (pending.share_observations) access.observations = { granted_source_sim_s: event.valid_until_sim_s! - pending.term_years * SIM_SECONDS_PER_YEAR, valid_until_sim_s: event.valid_until_sim_s! };
    if (pending.allow_construction) access.construction = { valid_until_sim_s: event.valid_until_sim_s! };
    if (pending.dispatch_t > 0) access.dispatch = {
      remaining_t:event.offered_t!,valid_until_sim_s:event.valid_until_sim_s!,
      approval:{requested_t:pending.dispatch_t,offered_t:event.offered_t!,decided_sim_s:event.valid_until_sim_s!-pending.term_years*SIM_SECONDS_PER_YEAR},
    };
    access.last_reply_sim_s = now;
  } else access.timed_out = true;
  delete access.pending;
  state.view_version++;
}

function enqueueRemoteFacility(state: SimulationState, action: Extract<SeatCommandEnvelope['action'], { type: 'allocate_evolution_point' }>, id: string) {
  const nodeId = action.node_id!;
  if (!state.station_access || !state.freight_draws) throw new SimError('REMOTE_CONSTRUCTION_UNAVAILABLE', 409);
  if (action.dimension !== 'power_plant' && action.dimension !== 'workshop') throw new SimError('PROJECT_UNAVAILABLE', 409);
  const node = state.nodes.find(n => n.node_id === nodeId);
  if (!node || !['confirmed', 'detached_autonomous'].includes(node.last_confirmed_status)) throw new SimError('INVALID_NODE', 422);
  const now = state.t_sim_ms / 1000;
  const oneWay = cradleDistance(state, nodeId) * SIM_SECONDS_PER_YEAR;
  const grant = state.station_access[nodeId]?.construction;
  if (!grant || now + oneWay >= grant.valid_until_sim_s) throw new SimError('REMOTE_CONSTRUCTION_UNAUTHORIZED', 409);
  const tonnes = action.unit_mass_t ?? 20;
  const anchor = state.freight_draws[nodeId] ?? node.t_arrive_sim_s;
  const stock = stationFreightStock(now, anchor, state.freight_remainders?.[nodeId]);
  if (stationAllocatableStock(stock,node.local_government) < tonnes) throw new SimError('INSUFFICIENT_FREIGHT', 409);
  bookRemoteFacility(state,nodeId,action.dimension,tonnes,stock,id);
}

function bookRemoteFacility(state:SimulationState,nodeId:string,kind:'power_plant'|'workshop',tonnes:number,stock:number,id:string,jointId?:string) {
  const now=state.t_sim_ms/1000;
  const oneWay=cradleDistance(state,nodeId)*SIM_SECONDS_PER_YEAR;
  const arrivalMs=dueMs(now+oneWay);
  dueMs(arrivalMs/1000+tonnes*SIM_SECONDS_PER_YEAR+oneWay);
  state.freight_draws![nodeId]=now;
  (state.freight_remainders??={})[nodeId]=stock-tonnes;
  enqueue(state,{kind:'remote_facility_order',due_sim_ms:arrivalMs,phase_rank:1,request_id:id,
    access_node:nodeId,offered_t:tonnes,facility_kind:kind,...(jointId && {joint_id:jointId})});
}

function jointStationStock(state:SimulationState,node:SimulationState['nodes'][number]) {
  const anchor=state.freight_draws![node.node_id] ?? node.t_arrive_sim_s;
  return stationFreightStock(state.t_sim_ms/1000,anchor,state.freight_remainders?.[node.node_id]);
}

function proposeJointProject(state:SimulationState,action:Extract<SeatCommandEnvelope['action'],{type:'propose_joint_project'}>,id:string) {
  if (!state.station_access || !state.freight_draws) throw new SimError('REMOTE_CONSTRUCTION_UNAVAILABLE',409);
  if (state.joint_projects?.some(p=>p.project_id===id)) throw new SimError('IDEMPOTENCY_CONFLICT',409);
  const now=state.t_sim_ms/1000,core=coreIdOf(state);
  const deadline=dueMs(now+action.term_years*SIM_SECONDS_PER_YEAR);
  if (deadline<=state.t_sim_ms) throw new SimError('TIME_OUT_OF_RANGE',422);
  // Validate every station and all possible event times before registering the first request.
  const participants=action.sites.map(site=>{
    const node=state.nodes.find(n=>n.node_id===site.node_id);
    if (!node || node.node_id===core || !['confirmed','detached_autonomous'].includes(node.last_confirmed_status)) throw new SimError('INVALID_NODE',422);
    const delay=cradleDistance(state,node.node_id)*SIM_SECONDS_PER_YEAR;
    dueMs(deadline/1000+2*delay+(FREIGHT_CAPACITY_T+2)*SIM_SECONDS_PER_YEAR+1);
    return {site,node,delay,grantEnd:state.station_access![node.node_id]?.construction?.valid_until_sim_s ?? 0};
  });
  const repliesBy=Math.max(now,...participants.filter(p=>p.grantEnd<=now+p.delay).map(p=>now+2*p.delay));
  const project:JointProject={project_id:id,facility:action.facility,priority:action.priority,coordinator:core,
    proposed_sim_s:now,deadline_sim_s:deadline/1000,status:'signing',sites:[]};
  for (const {site,node,delay,grantEnd} of participants) {
    if (grantEnd>repliesBy+delay) {
      project.sites.push({...site,approved_t:site.target_t,reply_sim_s:now,grant_until_sim_s:grantEnd});
    } else {
      project.sites.push({...site});
      enqueue(state,{kind:'joint_request',due_sim_ms:dueMs(now+delay),phase_rank:0,joint_id:id,access_node:node.node_id});
    }
  }
  (state.joint_projects??=[]).push(project);
  enqueue(state,{kind:'joint_deadline',due_sim_ms:deadline,phase_rank:3,joint_id:id});
  orderApprovedProjects(state);
}

function orderApprovedProjects(state:SimulationState) {
  const ready=state.joint_projects?.filter(p=>p.status==='signing' && p.sites.every(s=>s.approved_t!==undefined)) ?? [];
  // Array order is acceptance order, retained by stable sort for equal priorities.
  for (const p of ready.sort((a,b)=>b.priority-a.priority)) {
    const now=state.t_sim_ms/1000;
    const orders=p.sites.map(site=>{
      const node=state.nodes.find(n=>n.node_id===site.node_id)!;
      const stock=jointStationStock(state,node);
      const amount=Math.min(site.approved_t!,stationAllocatableStock(stock,node.local_government));
      return {site,stock,amount};
    });
    const unavailable=orders.find(o=>o.amount<=0 || o.stock-o.amount===o.stock);
    if (unavailable) {
      p.status='shortage';
      p.blocking_node=unavailable.site.node_id;
      continue;
    }
    const expired=orders.filter(({site})=>site.grant_until_sim_s!==undefined &&
      site.grant_until_sim_s<=now+cradleDistance(state,site.node_id)*SIM_SECONDS_PER_YEAR);
    if (expired.length) {
      if (now>=p.deadline_sim_s) { p.status='expired';p.blocking_node=expired[0]!.site.node_id;continue; }
      for (const {site} of expired) {
        delete site.approved_t;
        delete site.reply_sim_s;
        delete site.grant_until_sim_s;
        enqueue(state,{kind:'joint_request',due_sim_ms:dueMs(now+cradleDistance(state,site.node_id)*SIM_SECONDS_PER_YEAR),
          phase_rank:0,joint_id:p.project_id,access_node:site.node_id});
      }
      continue;
    }
    for (const {site,stock,amount} of orders) {
      bookRemoteFacility(state,site.node_id,p.facility,amount,stock,p.project_id,p.project_id);
      site.committed_t=amount;
      const delay=cradleDistance(state,site.node_id)*SIM_SECONDS_PER_YEAR;
      site.scheduled_start_sim_s=dueMs(now+delay)/1000;
      enqueue(state,{kind:'joint_report_timeout',phase_rank:3,joint_id:p.project_id,access_node:site.node_id,
        due_sim_ms:dueMs(site.scheduled_start_sim_s+(amount+2)*SIM_SECONDS_PER_YEAR+delay)});
    }
    p.ordered_sim_s=now;
    p.status='ordered';
  }
}

function settleJointDecision(state:SimulationState,event:z.infer<typeof eventSchema>) {
  const p=state.joint_projects?.find(p=>p.project_id===event.joint_id);
  if (!p || state.extinction.extinct) return false;
  if (event.kind==='joint_report_timeout') {
    const site=p.sites.find(s=>s.node_id===event.access_node);
    if (p.status==='ordered' && site && !site.lost && site.completed_sim_s===undefined) {
      site.unconfirmed=true;
      updateJointOutcome(p);
      state.view_version++;
    }
    return false;
  }
  if (p.status!=='signing') return false;
  if (event.kind==='joint_deadline') {
    if (p.sites.some(s=>s.approved_t===undefined)) { p.status='expired'; state.view_version++; }
    return false;
  }
  const site=p.sites.find(s=>s.node_id===event.access_node)!;
  if (event.kind==='joint_request') {
    if (state.branch!=='success' || !state.expeditions.some(e=>e.joined && e.route.target_node_id===site.node_id)) return false;
    const node=state.nodes.find(n=>n.node_id===site.node_id)!;
    const available=stationAllocatableStock(jointStationStock(state,node),node.local_government);
    enqueue(state,{kind:'joint_reply',due_sim_ms:dueMs(event.due_sim_ms/1000+cradleDistance(state,site.node_id)*SIM_SECONDS_PER_YEAR),
      phase_rank:2,joint_id:p.project_id,access_node:site.node_id,offered_t:Math.min(site.target_t,available)});
    return false;
  }
  site.approved_t=event.offered_t!;
  site.reply_sim_s=event.due_sim_ms/1000;
  state.view_version++;
  return true;
}

function finishJointSite(state:SimulationState,event:z.infer<typeof eventSchema>) {
  const p=state.joint_projects?.find(p=>p.project_id===event.joint_id);
  const site=p?.sites.find(s=>s.node_id===event.access_node);
  if (!p || !site || site.lost || site.completed_sim_s!==undefined || p.status==='interrupted') return;
  site.completed_sim_s=event.completed_sim_s!;
  delete site.unconfirmed;
  updateJointOutcome(p);
}

function updateJointOutcome(p:JointProject) {
  if (p.sites.every(s=>s.completed_sim_s!==undefined || s.lost || s.unconfirmed)) {
    p.status=p.sites.some(s=>s.unconfirmed) ? 'unconfirmed' : 'reported';
  }
}

function abandonNode(state: SimulationState, command: SeatCommandEnvelope): CommandResult {
  if (command.action.type !== 'abandon_node') throw new SimError('INVALID_COMMAND', 400);
  if (state.mode === 'reference') throw new SimError('ABANDON_UNAVAILABLE', 409);
  const nodeId = command.action.node_id;
  const node = state.nodes.find(n => n.node_id === nodeId);
  if (!node || node.local_government || nodeId === coreIdOf(state) || node.last_confirmed_status === 'destroyed' || node.last_confirmed_status === 'seceded') {
    throw new SimError('INVALID_NODE', 422);
  }
  const now = state.t_sim_ms / 1000;
  const oneWay = cradleDistance(state, nodeId) * SIM_SECONDS_PER_YEAR;
  const localArrival = dueMs(now + oneWay);
  dueMs(now + 2 * oneWay);
  state.coordination[nodeId] = { mode: 'detached', t_decided_sim_s: now };
  closeStationAccess(state, nodeId);
  for (const req of state.requests) if (req.target_node_id === nodeId && req.status === 'pending') req.status = 'timeout';
  enqueue(state, { kind: 'node_abandon', due_sim_ms: localArrival, phase_rank: 0, request_id: command.command_id, access_node: nodeId });
  state.view_version++;
  if (settleNetworkEvolution(state, state.t_sim_ms)) state.view_version++;
  settleInstability(state);
  return { command_id: command.command_id, accepted: true, view_version: state.view_version };
}

function startSeedMigration(state: SimulationState, destinationId: string): void {
  const ops = state.operations;
  if (!ops) throw new SimError('MIGRATION_UNAVAILABLE', 409);
  if (state.evolution.tech_levels_5.persist < 4) throw new SimError('MIGRATION_LOCKED', 409);
  if (ops.migration || ops.migrate_ready_sim_ms > state.t_sim_ms) throw new SimError('MIGRATION_ON_COOLDOWN', 409);
  const cid = coreIdOf(state);
  const catalog = publicCatalog(state);
  let targetPos: [number, number, number] | undefined;
  const star = catalog.find(s => s.catalog_id === destinationId);
  if (star) {
    const existing = state.nodes.find(n => n.node_id === destinationId);
    if (destinationId === cid || existing?.local_government || existing?.last_confirmed_status === 'destroyed' || existing?.last_confirmed_status === 'seceded') {
      throw new SimError('INVALID_DESTINATION', 422);
    }
    targetPos = [...star.local_pos_vec3];
  } else {
    const wf = currentWavefronts(state).find(w => w.kind === 'ranged' && w.navigation_node_id === destinationId);
    if (!wf || wf.kind !== 'ranged') throw new SimError('INVALID_DESTINATION', 422);
    targetPos = [...wf.local_pos_vec3];
    (state.custom_catalog ??= structuredClone(catalog)).push({
      catalog_id: destinationId, label: destinationId, local_pos_vec3: targetPos, spectral_type: 'K',
    });
  }
  const corePos = coreStarOf(state).local_pos_vec3;
  const distLy = Math.max(0.1, Math.hypot(targetPos[0] - corePos[0], targetPos[1] - corePos[1], targetPos[2] - corePos[2]));
  const now = state.t_sim_ms;
  const arriveMs = now + Math.ceil((distLy / 0.25) * YEAR_MS);
  if (!Number.isSafeInteger(arriveMs)) throw new SimError('TIME_OUT_OF_RANGE', 422);

  // Suspend all non-core synced nodes into detached autonomy and converge core to 1 world ark.
  for (const n of activeNodes(state)) {
    if (n.node_id !== cid) state.coordination[n.node_id] = { mode: 'detached', t_decided_sim_s: now / 1000 };
  }
  setCradleWorlds(state.evolution, 1, now, confirmedStarCount(state), remoteSpan(state));
  settleNetworkEvolution(state, now);
  settleInstability(state);
  ops.migration = { destination_node_id: destinationId, launch_sim_ms: now, arrive_sim_ms: arriveMs };
  ops.migrate_ready_sim_ms = now + 240 * YEAR_MS;
}

const DYSON_WINDUP_YEARS = 10;

function availableDysonPowerW(state: SimulationState, host: string): number {
  if (host !== coreIdOf(state) || state.evolution.grid_repair) return 0;
  const node = state.nodes.find(n => n.node_id === host);
  if (!node || node.last_confirmed_status === 'destroyed' || node.last_confirmed_status === 'seceded') return 0;
  return swarmPower(state.evolution) / GRID_UNITS_PER_SOLAR_LUMINOSITY * SOLAR_LUMINOSITY_W;
}

// Close a constant-input interval only when its rate changes. Extra polling or
// serializing mid-interval therefore does not change the floating-point sum.
function syncDysonCharging(state: SimulationState) {
  for (const strike of state.operations?.strikes ?? []) {
    const charge = strike.charge;
    if (!charge) continue;
    const input = availableDysonPowerW(state, strike.origin_host!);
    if (input === charge.input_w) continue;
    charge.stored_j += charge.input_w * ((state.t_sim_ms - charge.since_ms) / 1000);
    charge.since_ms = state.t_sim_ms;
    charge.input_w = input;
  }
}

function emitDirectedRay(state: SimulationState, action: Extract<SeatCommandEnvelope['action'], { type: 'emit_directed_ray' }>, id: string): void {
  const ops = state.operations;
  if (!ops) throw new SimError('OPERATIONS_UNAVAILABLE', 409);
  const now = state.t_sim_ms;
  const spec = rayPrerequisites(action.ray_type);
  if (!spec.enabled) throw new SimError('RAY_DISABLED_BY_CONFIG', 409);
  const stealthMode = evaluateStealth(state.stealth, state.evolution, now).mode;
  const norm = Math.hypot(...action.local_dir_vec3);
  const dir: [number, number, number] = [action.local_dir_vec3[0] / norm, action.local_dir_vec3[1] / norm, action.local_dir_vec3[2] / norm];

  if (spec.kind === 'beacon') {
    if (state.evolution.tech_levels_5.beacon < spec.minLevel) throw new SimError('BEACON_LOCKED', 409);
    if (stealthMode === 'emcon' || stealthMode === 'blackbody_mimic') throw new SimError('STEALTH_BLOCKS_BROADCAST', 409);
    if (ops.beacon_ready_sim_ms > now) throw new SimError('BEACON_ON_COOLDOWN', 409);
    if (action.ray_type === 'decoy_probe') {
      const activeDecoys = ops.decoys.filter(d => d.expires_sim_ms > now).length;
      if (activeDecoys >= 2) throw new SimError('DECOY_LIMIT_REACHED', 409);
      ops.decoys.push({ probe_id: id, dir_vec3: dir, launched_sim_ms: now, expires_sim_ms: now + 240 * YEAR_MS });
      unlockAchievement(ops, 'fog_seeker', now / 1000);
    } else if (action.ray_type === 'ping') {
      // Check if ping aligns within 5 deg of any ranged/bearing source or neighbor AI seat -> schedule 2d/c echo.
      const corePos = coreStarOf(state).local_pos_vec3;
      const allSources = [...(state.observation?.sources ?? []), ...neighborWaveSources(state)];
      for (const src of allSources) {
        const dx = src.local_pos_vec3[0] - corePos[0], dy = src.local_pos_vec3[1] - corePos[1], dz = src.local_pos_vec3[2] - corePos[2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist <= 0) continue;
        const cosAng = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / dist;
        if (cosAng >= Math.cos(5 * Math.PI / 180)) {
          const echoArrive = now + Math.ceil(2 * dist * YEAR_MS);
          if (Number.isSafeInteger(echoArrive)) {
            ops.echo_locks[src.source_id] = { arrive_sim_ms: echoArrive, ...(action.options?.message ? { message: action.options.message } : {}) };
          }
        }
      }
    }
    ops.beacon_ready_sim_ms = now + spec.cdYears * YEAR_MS;
    if (spec.recoilYears > 0) ops.recoil_until_sim_ms = Math.max(ops.recoil_until_sim_ms, now + spec.recoilYears * YEAR_MS);
    return;
  }

  // Directed Strike validation (GDD §5.3 & §7.3).
  if (state.evolution.tech_levels_5.strike < spec.minLevel) throw new SimError('STRIKE_LOCKED', 409);
  if (ops.strike_ready_sim_ms > now) throw new SimError('STRIKE_ON_COOLDOWN', 409);
  const targetId = action.options?.target_node_id;
  if (!targetId) throw new SimError('STRIKE_REQUIRES_RANGED_TARGET', 422);
  const activeOfType = ops.strikes.filter(s => s.arrive_sim_ms > now && s.ray_type === action.ray_type).length;
  const cap = action.ray_type === 'kinetic_pulse' ? 3 : action.ray_type === 'rkv' ? 2 : action.ray_type === 'berserker' ? 1 : 4;
  if (activeOfType >= cap) throw new SimError('STRIKE_IN_FLIGHT_LIMIT', 409);

  const wfs = currentWavefronts(state);
  const rangedWf = wfs.find(w => w.kind === 'ranged' && w.target_node_id === targetId);
  const catStar = publicCatalog(state).find(s => s.catalog_id === targetId && s.catalog_id !== coreIdOf(state));
  if (!rangedWf && !catStar) throw new SimError('TARGET_NOT_RANGED', 409);

  const targetPos: [number, number, number] = rangedWf && rangedWf.kind === 'ranged' ? [...rangedWf.local_pos_vec3] : [...catStar!.local_pos_vec3];
  const progenitorUnstable = rangedWf && rangedWf.kind === 'ranged' ? rangedWf.progenitor_unstable : Boolean(catStar?.progenitor_unstable);
  if (action.ray_type === 'induce_grb' && !progenitorUnstable) throw new SimError('TARGET_NOT_UNSTABLE_PROGENITOR', 422);

  const coreStar = coreStarOf(state);
  const corePos = coreStar.local_pos_vec3;
  const distLy = Math.max(0.05, Math.hypot(targetPos[0] - corePos[0], targetPos[1] - corePos[1], targetPos[2] - corePos[2]));
  const speedC = action.ray_type === 'kinetic_pulse' ? 0.50 : action.ray_type === 'rkv' ? 0.85 : action.ray_type === 'berserker' ? 0.25 : 1.00;
  const windupYr = action.ray_type === 'rkv' ? 2 : action.ray_type === 'berserker' || action.ray_type === 'induce_grb' ? 5 : action.ray_type === 'dyson_beam' ? DYSON_WINDUP_YEARS : 0;
  const flightYr = distLy / speedC;
  const arriveMs = now + Math.ceil((windupYr + flightYr) * YEAR_MS);
  if (!Number.isSafeInteger(arriveMs)) throw new SimError('TIME_OUT_OF_RANGE', 422);

  let fireSimMs: number | undefined;
  if (action.ray_type === 'dyson_beam') {
    if (swarmPower(state.evolution) <= 0) throw new SimError('DYSON_SWARM_REQUIRED', 409);
    fireSimMs = now + Math.ceil(windupYr * YEAR_MS);
    if (!Number.isSafeInteger(fireSimMs)) throw new SimError('TIME_OUT_OF_RANGE', 422);
  }

  const posSigmaLy = rangedWf && rangedWf.kind === 'ranged' ? rangedWf.pos_sigma_ly : 1e-10;
  const velSigmaMps = rangedWf && rangedWf.kind === 'ranged' ? rangedWf.vel_sigma_mps : 0;
  const sigmaPerpM = action.ray_type === 'dyson_beam'
    ? Math.max(1e6, posSigmaLy * LY_M)
    : Math.max(1e6, Math.min(1e9, posSigmaLy * 1e7 + velSigmaMps * flightYr * 1e5));

  ops.fired_any_strike = true;
  ops.strikes.push({
    strike_id: id, ray_type: action.ray_type as z.infer<typeof operationsStateSchema>['strikes'][number]['ray_type'],
    target_node_id: targetId, target_pos_vec3: targetPos,
    origin_host: coreStar.catalog_id, origin_pos_vec3: [...corePos],
    progenitor_unstable: progenitorUnstable,
    sigma_perp_m: sigmaPerpM,
    ...(fireSimMs !== undefined ? {
      vel_sigma_mps: velSigmaMps, fire_sim_ms: fireSimMs, beam_fired: false,
      charge: { since_ms: now, input_w: availableDysonPowerW(state, coreStar.catalog_id), stored_j: 0 },
    } : {}),
    launch_sim_ms: now, arrive_sim_ms: arriveMs,
  });
  ops.strike_ready_sim_ms = now + spec.cdYears * YEAR_MS;
  ops.recoil_until_sim_ms = Math.max(ops.recoil_until_sim_ms, now + spec.recoilYears * YEAR_MS);
}

function coordinateNode(state: SimulationState, command: SeatCommandEnvelope): CommandResult {
  if (command.action.type !== 'set_node_coordination') throw new SimError('INVALID_COMMAND', 400);
  const action = command.action;
  const cid = coreIdOf(state);
  const node = state.nodes.find(candidate => candidate.node_id === action.node_id);
  if (!node || node.local_government || node.node_id === cid || node.last_confirmed_status === 'destroyed' || node.last_confirmed_status === 'seceded') throw new SimError('INVALID_NODE', 422);
  const now = state.t_sim_ms / 1000;
  const oneWay = cradleDistance(state, node.node_id) * SIM_SECONDS_PER_YEAR;
  const localArrival = now + oneWay;
  const timeout = now + 2 * oneWay + 2 * SIM_SECONDS_PER_YEAR;
  dueMs(timeout);
  const locallyDetached = state.coordination[node.node_id]?.mode === 'detached' || state.coordination[node.node_id]?.mode === 'sync_pending';
  const effectiveStatus = node.last_confirmed_status === 'confirmed' && locallyDetached ? 'detached_autonomous' : node.last_confirmed_status;
  if (command.action.mode === 'detach_outer_node') {
    if (effectiveStatus !== 'confirmed') throw new SimError('NODE_NOT_SYNCHRONIZED', 409);
    state.coordination[node.node_id] = { mode: 'detached', t_decided_sim_s: now };
    enqueue(state, { kind: 'node_detach', due_sim_ms: dueMs(localArrival), phase_rank: 0, request_id: command.command_id });
    if (state.operations?.berserker_threats.some(b => b.infected_node_id === node.node_id)) {
      unlockAchievement(state.operations, 'steady_survivor', now);
    }
  } else {
    if (effectiveStatus !== 'detached_autonomous') throw new SimError('NODE_NOT_DETACHED', 409);
    if (state.requests.some(request => request.target_node_id === node.node_id && request.status === 'pending')) throw new SimError('COORDINATION_PENDING', 409);
    state.coordination[node.node_id] = { mode: 'sync_pending', t_decided_sim_s: now, request_id: command.command_id };
    state.requests.push({ request_id: command.command_id, intent: 'join', t_created_sim_s: now, t_sent_sim_s: now, status: 'pending', target_node_id: node.node_id });
    enqueue(state, { kind: 'node_sync', due_sim_ms: dueMs(localArrival), phase_rank: 0, request_id: command.command_id });
    enqueue(state, { kind: 'timeout', due_sim_ms: dueMs(timeout), phase_rank: 3, request_id: command.command_id });
  }
  state.view_version++;
  if (settleNetworkEvolution(state, state.t_sim_ms)) state.view_version++;
  settleInstability(state);
  return { command_id: command.command_id, accepted: true, view_version: state.view_version };
}

function settleExpedition(state: SimulationState, expedition: ExpeditionState, simSeconds: number, eventKind: 'authorization' | 'expedition_arrival' | 'deployment'): void {
  if (!expedition.arrived || expedition.joined || state.branch === 'unavailable') return;
  if (expedition.outcome === 'ship_lost' ? eventKind !== 'expedition_arrival' : !expedition.authorized) return;
  if (expedition.route.cargo === 'redundant' && expedition.outcome !== 'ship_lost' && eventKind !== 'deployment') return;
  const { target_node_id: node_id, exp_id: request_id } = expedition.route;
  const due_sim_ms = dueMs(simSeconds + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR);
  if (expedition.outcome && expedition.outcome !== 'success') {
    state.diagnostics.push({ kind: expedition.outcome, t_sim_s: simSeconds });
    if (state.branch === 'success') enqueue(state, { kind: 'failure_receipt', due_sim_ms, phase_rank: 2, request_id });
    return;
  }
  expedition.joined = true;
  state.diagnostics.push({ kind: 'local_join', t_sim_s: simSeconds });
  if (state.branch === 'success') enqueue(state, {
    kind: 'receipt', due_sim_ms, phase_rank: 2,
    report: { event_id: `${node_id}:join:1`, node_id, request_id, t_source_sim_s: simSeconds, status: 'confirmed' },
  });
}

/** Test/worker adapter for an already causal report; never exposed on a client API. */
export function scheduleNodeReport(state: SimulationState, report: z.infer<typeof reportSchema> & { node_id?: string; t_arrive_sim_s: number }): void {
  const { t_arrive_sim_s, node_id = 'B', ...sample } = report;
  if (node_id === coreIdOf(state) || !publicCatalog(state).some(star => star.catalog_id === node_id)) throw new SimError('INVALID_NODE', 422);
  if (t_arrive_sim_s < sample.t_source_sim_s + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR) throw new SimError('NON_CAUSAL_REPORT', 422);
  enqueue(state, { kind: 'receipt', due_sim_ms: dueMs(t_arrive_sim_s), phase_rank: 2, report: { ...sample, node_id } });
}

/** Test/worker adapter for deep-sky or inter-seat emission sources; never exposed on a client API. */
export function scheduleWaveSource(state: SimulationState, source: z.input<typeof waveSourceSchema>, replaceAll = false): void {
  const parsed = waveSourceSchema.parse(source);
  state.observation ??= { theta_deg: 0, phi_deg: 0, omega_deg2: 41_253, dwell_anchor_sim_ms: state.t_sim_ms, slew_ready_sim_ms: state.t_sim_ms, sources: [] };
  if (replaceAll) state.observation.sources = [parsed];
  else state.observation.sources = [...state.observation.sources.filter(s => s.source_id !== parsed.source_id), parsed];
}

/** Test/worker adapter for deterministic astrophysical cataclysm scheduling. */
export function scheduleCataclysmEvent(
  state: SimulationState,
  event:
    | { kind: 'b1b'; impact_sim_s: number }
    | { kind: 'b2'; due_sim_s: number }
    | { kind: 'b3'; due_sim_s: number }
    | { kind: 'a1'; due_sim_s: number }
    | { kind: 'a2'; due_sim_s: number }
    | { kind: 'a3'; due_sim_s: number }
    | { kind: 'b4'; event_id: string; xyz: [number, number, number]; emit_sim_s: number; d_ref_ly?: number; is_beamed?: boolean; jet_dir?: [number, number, number] },
): void {
  const env = state.sector_env ?? SOLAR_ANALOG_ENV;
  state.cataclysms ??= createCataclysms(state.evolution.growth?.seed ?? 'cataclysm-test', env, publicCatalog(state), state.t_sim_ms);
  if (event.kind === 'b1b') {
    state.cataclysms.b1b = { sequence: state.cataclysms.b1b.sequence + 1, impact_sim_ms: dueMs(event.impact_sim_s), detected_sim_ms: null, deflected: false };
    detectB1bIfDue(state.cataclysms, state.evolution, state.t_sim_ms);
  } else if (event.kind === 'b2') {
    state.cataclysms.next_b2_sim_ms = dueMs(event.due_sim_s);
  } else if (event.kind === 'b3') {
    state.cataclysms.next_b3_sim_ms = dueMs(event.due_sim_s);
  } else if (event.kind === 'a1' || event.kind === 'a2' || event.kind === 'a3') {
    state.cataclysms.next_a_check_sim_ms = dueMs(event.due_sim_s);
    state.cataclysms.forced_a_kind = event.kind;
  } else {
    state.cataclysms.b4_bursts.push({
      event_id: event.event_id,
      xyz: event.xyz,
      emit_sim_ms: Math.round(event.emit_sim_s * 1000),
      d_ref_ly: event.d_ref_ly ?? 22,
      is_beamed: event.is_beamed ?? false,
      jet_dir: event.jet_dir ?? [1, 0, 0],
      resolved_nodes: [],
    });
  }
}

/** Test/worker adapter for cross-seat EM clutter shells, contested node overlap, and berserker threats. */
export function scheduleSectorInteraction(
  state: SimulationState,
  interaction:
    | { kind: 'clutter'; shell_id: string; arrive_sim_s: number; end_sim_s: number; clutter_ratio_delta: number }
    | { kind: 'overlap'; node_id: string; arrive_sim_s: number; contested_fraction: number }
    | { kind: 'berserker_threat'; threat_id: string; infected_node_id: string; spread_due_sim_s: number },
): void {
  state.operations ??= createOperations(state.evolution.growth?.seed ?? 'ops-test');
  if (interaction.kind === 'clutter') {
    state.operations.clutter_shells.push({
      shell_id: interaction.shell_id,
      arrive_sim_ms: dueMs(interaction.arrive_sim_s),
      end_sim_ms: dueMs(interaction.end_sim_s),
      clutter_ratio_delta: interaction.clutter_ratio_delta,
    });
  } else if (interaction.kind === 'overlap') {
    state.operations.overlaps.push({
      node_id: interaction.node_id,
      arrive_sim_ms: dueMs(interaction.arrive_sim_s),
      contested_fraction: interaction.contested_fraction,
      cleared: false,
    });
  } else {
    state.operations.berserker_threats.push({
      threat_id: interaction.threat_id,
      infected_node_id: interaction.infected_node_id,
      spread_due_sim_ms: dueMs(interaction.spread_due_sim_s),
    });
  }
}

function receiveReport(state: SimulationState, event: z.infer<typeof eventSchema>): void {
  if (state.extinction.extinct) return;
  const report = event.report;
  if (!report || state.seen_reports.includes(report.event_id)) return;
  state.seen_reports.push(report.event_id);
  const { node_id } = report;
  const current = state.nodes.find(node => node.node_id === node_id);
  if (current?.local_government && report.status!=='destroyed') return;
  if (current && (current.last_confirmed_status === 'destroyed' || current.last_confirmed_status === 'seceded' || current.t_source_sim_s >= report.t_source_sim_s)) return;
  const next = { node_id,
    ...(state.species && report.status === 'confirmed' && { founding_species_id: state.species.species_id }),
    last_confirmed_status: report.status, t_source_sim_s: report.t_source_sim_s, t_arrive_sim_s: event.due_sim_ms / 1000 };
  if (current) {
    Object.assign(current,next);
    if (report.status==='destroyed') delete current.local_government;
  } else state.nodes.push(next);
  if (state.station_access && !current && report.status === 'confirmed') state.coordination[node_id] = { mode: 'detached', t_decided_sim_s: next.t_arrive_sim_s };
  if (report.status === 'destroyed' || report.status === 'seceded') {
    closeStationAccess(state, node_id);
    if (report.k_drop || report.sdi_pulse) {
      settleNetworkEvolution(state, event.due_sim_ms);
      const localLoss=state.evolution.power_meter && node_id!==coreIdOf(state) ? 0 : report.k_drop ?? 0;
      shockEvolution(state.evolution, event.due_sim_ms, localLoss, { pulse: report.sdi_pulse });
    }
  }
  if (report.status === 'confirmed') {
    const cid = coreIdOf(state);
    if (state.freight_draws && node_id !== cid) state.freight_draws[node_id] ??= next.t_arrive_sim_s;
    const local = state.coordination[node_id];
    const expedition = state.expeditions.find(({ route }) => route.target_node_id === node_id && !permitsFollowup(route.status) && (!report.request_id || report.request_id === route.exp_id));
    const request = state.requests.find(request => request.target_node_id === node_id && request.request_id === (report.request_id ?? expedition?.route.exp_id));
    if (request && local?.mode === 'sync_pending' && local.request_id === request.request_id) state.coordination[node_id] = { mode: 'synced', t_decided_sim_s: local.t_decided_sim_s, request_id: local.request_id };
    if (request) request.status = 'confirmed';
    if (expedition) {
      expedition.route.status = 'confirmed';
      if (expedition.result_progress !== undefined) expedition.route.reported_progress = 1;
    }
    if (state.mode === 'frontier') {
      const timings = { available: true, t_source_sim_s: report.t_source_sim_s, t_arrive_sim_s: next.t_arrive_sim_s, valid_until_sim_s: next.t_arrive_sim_s + realToSimSeconds(86400) };
      for (const [from_node_id, to_node_id] of [[cid, node_id], [node_id, cid]] as const) {
        const link = state.links.find(link => link.from_node_id === from_node_id && link.to_node_id === to_node_id);
        if (link) Object.assign(link, timings);
        else state.links.push({ from_node_id, to_node_id, ...timings });
      }
    }
  }
  state.view_version++;
}

function activeNodes(state: SimulationState) {
  return state.nodes.filter(node => node.last_confirmed_status === 'confirmed'
    && state.coordination[node.node_id]?.mode !== 'detached'
    && state.coordination[node.node_id]?.mode !== 'sync_pending');
}
function colonizedNodes(state: SimulationState) {
  return state.nodes.filter(node => node.last_confirmed_status === 'confirmed' || node.last_confirmed_status === 'detached_autonomous');
}
function closeStationAccess(state: SimulationState, nodeId: string) {
  for (const p of state.joint_projects ?? []) {
    const site=p.sites.find(s=>s.node_id===nodeId);
    if ((p.status==='signing' && site) || (['signing','ordered','unconfirmed'].includes(p.status) && p.coordinator!==coreIdOf(state))) {
      p.status='interrupted';
      p.blocking_node=nodeId;
    }
    if ((p.status==='ordered' || p.status==='unconfirmed') && site && site.completed_sim_s===undefined &&
        state.nodes.some(n=>n.node_id===nodeId && ['destroyed','seceded'].includes(n.last_confirmed_status))) {
      site.lost=true;
      delete site.unconfirmed;
      updateJointOutcome(p);
    }
  }
  const access = state.station_access?.[nodeId];
  if (access) { delete access.dispatch; delete access.observations; delete access.construction; delete access.pending; }
  if (state.operations) {
    for (const ov of state.operations.overlaps) if (ov.node_id === nodeId) ov.cleared = true;
  }
}

function habitatAt(node: string, state: SimulationState) {
  if (state.evolution.habitat && state.species && state.evolution.growth)
    return commandHabitat(state.species, node, state.evolution.growth.seed);
}

function retireCoreStationGrants(state:SimulationState,nodeId:string) {
  closeStationAccess(state,nodeId);
  state.events=state.events.filter(event=>event.access_node!==nodeId ||
    (event.kind!=='access_request' && event.kind!=='access_reply' && event.kind!=='access_timeout'));
}

/** GDD §3.2 & §6.2: If current core is destroyed while intact remote colonies survive, re-anchor to nearest survivor. */
function attemptCoreHandover(state: SimulationState, nowMs: number, sdiPulse = 0.20): boolean {
  const cid = coreIdOf(state);
  const syncedSet = new Set(activeNodes(state).map(n => n.node_id));
  const survivors = colonizedNodes(state).filter(n => n.node_id !== cid);
  if (!survivors.length) return false;
  survivors.sort((a, b) => (syncedSet.has(a.node_id) ? 0 : 1) - (syncedSet.has(b.node_id) ? 0 : 1) || cradleDistance(state, a.node_id) - cradleDistance(state, b.node_id));
  const newCore = survivors[0]!;
  const oldCoreNode = state.nodes.find(n => n.node_id === cid);
  if (oldCoreNode) {
    oldCoreNode.last_confirmed_status = 'destroyed';
    oldCoreNode.t_source_sim_s = nowMs / 1000;
    oldCoreNode.t_arrive_sim_s = nowMs / 1000;
  }
  closeSpeciesProgramme(state.evolution,nowMs);
  relocateCoreFacilities(state.evolution,newCore.node_id,nowMs,true, habitatAt(newCore.node_id, state));
  state.core_node_id = newCore.node_id;
  newCore.last_confirmed_status = 'confirmed';
  delete newCore.local_government;
  delete state.coordination[newCore.node_id];
  closeStationAccess(state, cid);
  retireCoreStationGrants(state,newCore.node_id);

  // Refresh direct links from newCore to surviving nodes and suspend nodes exceeding 0.90 * R_sync.
  const rSync = stabilityNetwork(state.evolution, Math.max(1, activeNodes(state).length)).r_sync_ly;
  const expiry = (nowMs / 1000) + realToSimSeconds(86400);
  for (const node of survivors) {
    if (node.node_id === newCore.node_id) continue;
    const timings = { available: true, t_source_sim_s: nowMs / 1000, t_arrive_sim_s: nowMs / 1000, valid_until_sim_s: expiry };
    for (const [from_node_id, to_node_id] of [[newCore.node_id, node.node_id], [node.node_id, newCore.node_id]] as const) {
      const link = state.links.find(l => l.from_node_id === from_node_id && l.to_node_id === to_node_id);
      if (link) Object.assign(link, timings);
      else state.links.push({ from_node_id, to_node_id, ...timings });
    }
    if (cradleDistance(state, node.node_id) > Math.max(0.20, rSync * 0.90)) {
      state.coordination[node.node_id] = { mode: 'detached', t_decided_sim_s: nowMs / 1000 };
    }
  }
  setCradleWorlds(state.evolution, 1, nowMs, confirmedStarCount(state), remoteSpan(state));
  settleNetworkEvolution(state, nowMs);
  shockEvolution(state.evolution, nowMs, 0.18, { pulse: Math.min(0.20, sdiPulse) });
  if (state.instability) {
    state.instability.crisis_count++;
    state.instability.last_event = { kind: 'core_handover', t_sim_s: nowMs / 1000, node_id: newCore.node_id };
  }
  unlockAchievement(state.operations, 'steady_survivor', nowMs / 1000);
  state.view_version++;
  return true;
}

function settleSentinel(state: SimulationState): boolean {
  const sentinel = state.sentinel;
  if (!sentinel || state.extinction.extinct || !isSentinelArmed(sentinel, state.t_sim_ms, false)) return false;
  const now = state.t_sim_ms;
  const cid = coreIdOf(state);
  const sentinelCfg = activeMechanics().sentinel;
  const cooldownMs = sentinelCooldownSimMs();
  let changed = false;
  for (const rule of sentinel.rules) {
    const slotKey = String(rule.slot) as '1' | '2' | '3';
    if ((sentinel.slot_cooldowns[slotKey] ?? 0) > now) continue;
    if (rule.condition === 'b1_warning') {
      const b1bWarn = projectB1bWarning(state.cataclysms, false);
      const warning = b1bWarn ?? projectB1a(state.b1a, false).warning;
      if (!warning || rule.last_event_id === warning.event_id || warning.t_impact_sim_s <= now / 1000) continue;
      if (state.evolution.tech_levels_5.obs < 1 || state.evolution.tech_levels_5.strike < 1 || observationPowerFraction(state.evolution) === 0) continue;
      if (b1bWarn) deflectB1b(state.cataclysms, state.evolution, now, warning.event_id);
      else deflectB1a(state.b1a, state.evolution, now, warning.event_id);
      rule.last_event_id = warning.event_id;
      sentinel.slot_cooldowns[slotKey] = now + cooldownMs;
      state.diagnostics.push({ kind: 'l1_deflect_b1', t_sim_s: now / 1000 });
      changed = true;
    } else if (rule.condition === 'heat_sink_gte_98') {
      const st = evaluateStealth(state.stealth, state.evolution, now);
      if (st.mode !== 'heat_sink' || st.heat_sink_pct < sentinelCfg.heat_sink_trigger_pct) continue;
      const net = stabilityNetwork(state.evolution, confirmedStarCount(state));
      setStealthMode(state.stealth, state.evolution, now, confirmedStarCount(state), net.cradle_span_ly, { type: 'set_stealth_mode', mode: 'vent_sink' });
      sentinel.slot_cooldowns[slotKey] = now + cooldownMs;
      state.diagnostics.push({ kind: 'l1_vent_sink', t_sim_s: now / 1000 });
      changed = true;
    } else if (rule.condition === 'sdi_gte_80' && rule.action === 'detach_outer_node') {
      if (projectStability(state.evolution, confirmedStarCount(state)).sdi_total < sentinelCfg.sdi_trigger_threshold) continue;
      const outer = activeNodes(state).filter(n => n.node_id !== cid)
        .sort((a, b) => cradleDistance(state, b.node_id) - cradleDistance(state, a.node_id))[0];
      if (!outer) continue;
      const arrival = dueMs(now / 1000 + cradleDistance(state, outer.node_id) * SIM_SECONDS_PER_YEAR);
      state.coordination[outer.node_id] = { mode: 'detached', t_decided_sim_s: now / 1000 };
      enqueue(state, { kind: 'node_detach', due_sim_ms: arrival, phase_rank: 0, request_id: `l1:${slotKey}:${now}` });
      settleNetworkEvolution(state, now);
      settleInstability(state);
      unlockAchievement(state.operations, 'steady_survivor', now / 1000);
      sentinel.slot_cooldowns[slotKey] = now + cooldownMs;
      state.diagnostics.push({ kind: 'l1_detach_outer_node', t_sim_s: now / 1000 });
      changed = true;
    } else if (rule.condition === 'sdi_gte_80' && rule.action === 'migrate_seed') {
      if (projectStability(state.evolution, confirmedStarCount(state)).sdi_total < sentinelCfg.sdi_trigger_threshold) continue;
      if (!state.operations || state.evolution.tech_levels_5.persist < 4 || state.operations.migration || state.operations.migrate_ready_sim_ms > now) continue;
      try {
        startSeedMigration(state, rule.destination_node_id);
        sentinel.slot_cooldowns[slotKey] = now + cooldownMs;
        state.diagnostics.push({ kind: 'l1_migrate_seed', t_sim_s: now / 1000 });
        changed = true;
      } catch {
        // Destination invalid or unavailable; leave rule in place without crashing scheduler.
      }
    }
  }
  return changed;
}

function resolveB4BurstAt(state: SimulationState, burst: B4Burst, nowMs: number): boolean {
  if (state.extinction.extinct) return false;
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  let changed = false;
  for (const node of [...colonizedNodes(state)]) {
    if (burst.resolved_nodes.includes(node.node_id)) continue;
    const star = catalog.find(s => s.catalog_id === node.node_id);
    if (!star) continue;
    const { dist_ly, lambda_b4 } = b4FluenceAtNode(burst, star.local_pos_vec3);
    const arrMs = burst.emit_sim_ms + Math.ceil(dist_ly * YEAR_MS);
    if (arrMs > nowMs) continue;
    burst.resolved_nodes.push(node.node_id);
    if (state.evolution.tech_levels_5.persist >= 3) continue;
    const syncedIds = new Set(activeNodes(state).map(n => n.node_id));
    const netStars = syncedIds.has(node.node_id) ? Math.max(1, syncedIds.size) : 1;
    const nodeWorlds = node.node_id === cid ? state.evolution.n_worlds : 1;
    const persistMult = [1, 2.2, 3.5, 6, 15][state.evolution.tech_levels_5.persist]!;
    const rPersistNode = persistMult * (1 + 0.35 * Math.log(nodeWorlds)) * (1 + 0.65 * Math.log(netStars)) * survivalProtection(state.evolution);
    if (rPersistNode >= 4.5 * lambda_b4) continue;
    if (state.cataclysms) recordCataclysm(state.cataclysms, { kind: 'b4', t_sim_s: nowMs / 1000, node_id: node.node_id });
    if (node.node_id === cid) {
      if (!attemptCoreHandover(state, nowMs, 0.25 * lambda_b4)) {
        extinguish(state, 'B4_Supernova');
        endSwarmAt(state.evolution,cid,nowMs/YEAR_MS);
        if (state.evolution.swarm) state.evolution.swarm.power=0;
        return true;
      }
      changed = true;
    } else {
      // Remote physical destruction travels at 1.00c back to core (strict causal isolation).
      const dCore = cradleDistance(state, node.node_id);
      const reportDue = dueMs((nowMs / 1000) + dCore * SIM_SECONDS_PER_YEAR);
      endSwarmAt(state.evolution,node.node_id,nowMs/YEAR_MS,reportDue/YEAR_MS);
      enqueue(state, {
        kind: 'receipt', due_sim_ms: reportDue, phase_rank: 2,
        report: { event_id: `b4loss:${burst.event_id}:${node.node_id}`, node_id: node.node_id, t_source_sim_s: nowMs / 1000, status: 'destroyed', k_drop: 0.03, sdi_pulse: 0.12 },
      });
    }
  }
  return changed;
}

function settleCataclysms(state: SimulationState, nowMs: number): boolean {
  const cat = state.cataclysms;
  if (!cat || state.extinction.extinct) return false;
  let changed = false;
  const cid = coreIdOf(state);

  if (detectB1bIfDue(cat, state.evolution, nowMs)) changed = true;

  // A1-A3 30-year internal crisis check when raw SDI > 70%.
  while (!state.extinction.extinct && nowMs >= cat.next_a_check_sim_ms) {
    const checkMs = cat.next_a_check_sim_ms;
    cat.next_a_check_sim_ms += 30 * YEAR_MS;
    const forced = cat.forced_a_kind;
    delete cat.forced_a_kind;
    const stab = projectStability(state.evolution, confirmedStarCount(state));
    const net = stabilityNetwork(state.evolution, confirmedStarCount(state));
    const roll = uniform(cat);
    const kindRoll = uniform(cat);
    if (!forced && (stab.sdi_raw <= 70 || roll >= 0.10)) continue;
    const aKind = forced ?? (stab.sdi_raw > 75 && net.active_sync_span_ly > net.r_sync_ly && kindRoll < 0.34 ? 'a2' : kindRoll < 0.68 ? 'a1' : 'a3');
    if (aKind === 'a1') {
      if (confirmedStarCount(state) === 1 && state.evolution.n_worlds === 1 && net.r_persist < 1.5) {
        recordCataclysm(cat, { kind: 'a1', t_sim_s: checkMs / 1000 });
        extinguish(state, 'SDI_System_Collapse');
        return true;
      }
      if (net.active_sync_span_ly > 0.25) {
        const limit = Math.max(0.20, net.active_sync_span_ly * 0.70);
        for (const n of activeNodes(state)) {
          if (n.node_id !== cid && cradleDistance(state, n.node_id) > limit) {
            state.coordination[n.node_id] = { mode: 'detached', t_decided_sim_s: checkMs / 1000 };
          }
        }
        settleNetworkEvolution(state, checkMs);
        unlockAchievement(state.operations, 'steady_survivor', checkMs / 1000);
      } else {
        shockEvolution(state.evolution, checkMs, 0, { pulse: 0.05 });
      }
      if (state.instability) {
        state.instability.crisis_count++;
        state.instability.last_event = { kind: 'a1_autonomy', t_sim_s: checkMs / 1000 };
      }
      recordCataclysm(cat, { kind: 'a1', t_sim_s: checkMs / 1000 });
      changed = true;
    } else if (aKind === 'a2') {
      shockEvolution(state.evolution, checkMs, 0, { pulse: 0.04 });
      if (state.instability) {
        state.instability.crisis_count++;
        state.instability.last_event = { kind: 'a2_leak', t_sim_s: checkMs / 1000 };
      }
      recordCataclysm(cat, { kind: 'a2', t_sim_s: checkMs / 1000 });
      changed = true;
    } else {
      applyEngineeringLockup(state.evolution, checkMs, 15 * YEAR_MS, confirmedStarCount(state));
      if (state.instability) {
        state.instability.crisis_count++;
        state.instability.last_event = { kind: 'a3_lockup', t_sim_s: checkMs / 1000 };
      }
      recordCataclysm(cat, { kind: 'a3', t_sim_s: checkMs / 1000 });
      changed = true;
    }
  }
  if (state.extinction.extinct) return true;

  // B1b planetary/extinction impact.
  if (cat.b1b.impact_sim_ms !== null && nowMs === cat.b1b.impact_sim_ms) {
    const id = b1bEventId(cat);
    const deflected = cat.b1b.deflected;
    advanceB1bSchedule(cat, nowMs);
    if (deflected) {
      if (state.b1a) state.b1a.last_outcome = { event_id: id, subkind: 'b1b', outcome: 'deflected', t_sim_s: nowMs / 1000 };
    } else {
      const col = colonizedNodes(state);
      const net = stabilityNetwork(state.evolution, confirmedStarCount(state));
      const rpLocal = net.r_persist * survivalProtection(state.evolution);
      if (col.length === 1 && state.evolution.n_worlds === 1 && rpLocal < 5.0) {
        recordCataclysm(cat, { kind: 'b1b', t_sim_s: nowMs / 1000, node_id: cid });
        extinguish(state, 'B1b_Extinction_Impact');
        return true;
      } else if (col.length === 1 && state.evolution.n_worlds >= 2) {
        setCradleWorlds(state.evolution, state.evolution.n_worlds - 1, nowMs, confirmedStarCount(state), remoteSpan(state));
        const kLost = shockEvolution(state.evolution, nowMs, 0.08 / survivalProtection(state.evolution), { pulse: 0.20 });
        if (state.b1a) state.b1a.last_outcome = { event_id: id, subkind: 'b1b', outcome: 'damaged', t_sim_s: nowMs / 1000, k_lost: kLost };
        recordCataclysm(cat, { kind: 'b1b', t_sim_s: nowMs / 1000, node_id: cid, k_lost: kLost });
        changed = true;
      } else if (col.length >= 2) {
        const victim = col.filter(n => n.node_id !== cid).sort((a, b) => cradleDistance(state, b.node_id) - cradleDistance(state, a.node_id))[0];
        if (victim) {
          const dCore = cradleDistance(state, victim.node_id);
          enqueue(state, {
            kind: 'receipt', due_sim_ms: dueMs((nowMs / 1000) + dCore * SIM_SECONDS_PER_YEAR), phase_rank: 2,
            report: { event_id: `b1bloss:${id}:${victim.node_id}`, node_id: victim.node_id, t_source_sim_s: nowMs / 1000, status: 'destroyed', k_drop: 0.03, sdi_pulse: 0.12 },
          });
          recordCataclysm(cat, { kind: 'b1b', t_sim_s: nowMs / 1000, node_id: victim.node_id });
          changed = true;
        }
      } else if (state.b1a) {
        state.b1a.last_outcome = { event_id: id, subkind: 'b1b', outcome: 'absorbed', t_sim_s: nowMs / 1000 };
        changed = true;
      }
    }
  }

  // B2 active flare / core upheaval (strictly null for mature G/K/F cradles).
  if (cat.next_b2_sim_ms !== null && nowMs === cat.next_b2_sim_ms) {
    const rollFatal = uniform(cat) < 0.40;
    const rollWorld = uniform(cat) < 0.40;
    advanceB2Schedule(cat, nowMs);
    const rp = stabilityNetwork(state.evolution, confirmedStarCount(state)).r_persist * survivalProtection(state.evolution);
    if (rp < 2.0 && rollFatal) {
      if (colonizedNodes(state).length === 1 && state.evolution.n_worlds === 1) {
        recordCataclysm(cat, { kind: 'b2', t_sim_s: nowMs / 1000, node_id: cid });
        extinguish(state, 'B2_CoreUpheaval');
        return true;
      }
      if (colonizedNodes(state).length === 1 && state.evolution.n_worlds >= 2 && rollWorld) {
        setCradleWorlds(state.evolution, state.evolution.n_worlds - 1, nowMs, confirmedStarCount(state), remoteSpan(state));
      }
      const kLost = shockEvolution(state.evolution, nowMs, 0.04 / survivalProtection(state.evolution), { pulse: 0.15 });
      if (state.instability) {
        state.instability.crisis_count++;
        state.instability.last_event = { kind: 'b2_flare', t_sim_s: nowMs / 1000, k_lost: kLost };
      }
      recordCataclysm(cat, { kind: 'b2', t_sim_s: nowMs / 1000, node_id: cid, k_lost: kLost });
      changed = true;
    }
  }

  // B3 super-Carrington particle storm (non-lethal, suppresses EM stealth for 30 sim yr).
  if (cat.next_b3_sim_ms !== null && nowMs === cat.next_b3_sim_ms) {
    advanceB3Schedule(cat, nowMs);
    const rp = stabilityNetwork(state.evolution, confirmedStarCount(state)).r_persist * survivalProtection(state.evolution);
    if (rp < 3.2) {
      suppressStealth(state.stealth, state.evolution, nowMs);
      const pulse = 0.08 + 0.03 * Math.min(1, Math.max(0, cat.env.flare_index - 0.35) / 1.5);
      const kLost = shockEvolution(state.evolution, nowMs, cat.env.b3_k_drop / survivalProtection(state.evolution), { pulse });
      if (state.instability) {
        state.instability.crisis_count++;
        state.instability.last_event = { kind: 'b3_storm', t_sim_s: nowMs / 1000, k_lost: kLost };
      }
      recordCataclysm(cat, { kind: 'b3', t_sim_s: nowMs / 1000, node_id: cid, k_lost: kLost });
      changed = true;
    }
  }

  // B4 supernova / GRB wavefront arrivals per colonized node.
  for (const burst of cat.b4_bursts) {
    if (resolveB4BurstAt(state, burst, nowMs)) changed = true;
    if (state.extinction.extinct) return true;
  }
  return changed;
}

function settleOperations(state: SimulationState, nowMs: number): boolean {
  const ops = state.operations;
  if (!ops || state.extinction.extinct) return false;
  let changed = false;

  // Seed migration arrival -> re-anchor command core to destination star.
  if (ops.migration && nowMs >= ops.migration.arrive_sim_ms) {
    const destId = ops.migration.destination_node_id;
    ops.migration = null;
    closeSpeciesProgramme(state.evolution,nowMs);
    relocateCoreFacilities(state.evolution,destId,nowMs,false, habitatAt(destId, state));
    state.core_node_id = destId;
    retireCoreStationGrants(state,destId);
    const existing = state.nodes.find(n => n.node_id === destId);
    const report = { node_id: destId,
      ...(state.species && { founding_species_id: state.species.species_id }),
      last_confirmed_status: 'confirmed' as const, t_source_sim_s: nowMs / 1000, t_arrive_sim_s: nowMs / 1000 };
    if (existing) Object.assign(existing, report); else state.nodes.push(report);
    delete state.coordination[destId];
    if (state.freight_draws) state.freight_draws[destId] = nowMs / 1000;
    settleNetworkEvolution(state, nowMs);
    unlockAchievement(ops, 'steady_survivor', nowMs / 1000);
    changed = true;
  }

  // Two-way PING echo arrivals -> clear overlap & check simultaneous_gaze achievement.
  for (const [sourceId, echo] of Object.entries(ops.echo_locks)) {
    if (echo.arrive_sim_ms === nowMs) {
      for (const ov of ops.overlaps) ov.cleared = true;
      if (!ops.fired_any_strike && (sourceId.startsWith('ai:') || sourceId.startsWith('deep:'))) {
        unlockAchievement(ops, 'simultaneous_gaze', nowMs / 1000);
      }
      changed = true;
    }
  }

  // Contested node overlap arrival -> record boundary_contact event.
  for (const ov of ops.overlaps) {
    if (!ov.cleared && ov.arrive_sim_ms === nowMs) {
      if (state.instability) state.instability.last_event = { kind: 'boundary_contact', t_sim_s: nowMs / 1000, node_id: ov.node_id };
      changed = true;
    }
  }

  // Lock Dyson beam emission power and aperture only when the 10-yr windup completes and photons actually leave.
  for (const strike of ops.strikes) {
    if (strike.ray_type !== 'dyson_beam' || strike.fire_sim_ms === undefined || strike.beam_fired || strike.fire_sim_ms !== nowMs) continue;
    const charge = strike.charge!;
    const storedJ = charge.stored_j + charge.input_w * ((nowMs - charge.since_ms) / 1000);
    const seconds = (nowMs - strike.launch_sim_ms) / 1000;
    const availableW = availableDysonPowerW(state, strike.origin_host!);
    strike.beam_power_w = Math.min(availableW, storedJ / seconds);
    delete strike.charge;
    const infoPoints = state.evolution.capability_points?.information ?? 0;
    strike.aperture_m =
      state.evolution.tech_levels_5.obs >= 4 && infoPoints >= 500
        ? ND_BEAM_COHERENT_APERTURE_M
        : ND_BEAM_INCOHERENT_APERTURE_M;
    strike.beam_fired = true;
    changed = true;
  }

  // Resolve outbound relativistic strikes arriving at target.
  for (const strike of ops.strikes) {
    if (strike.arrive_sim_ms !== nowMs) continue;
    const ai = ops.neighbors.find(n => n.ai_id === strike.target_node_id && n.alive);
    const dSelf = state.evolution.growth?.d_self ?? 1;
    const targetPersist = ai?.r_persist ?? 1.5;
    let killed = false;
    if (strike.ray_type === 'induce_grb') {
      killed = true;
      // Trigger induced B4 supernova shell (d_ref = 22 ly, Phi_ref = 1e8 J/m^2).
      const env = state.sector_env ?? SOLAR_ANALOG_ENV;
      state.cataclysms ??= createCataclysms(state.evolution.growth?.seed ?? 'grb', env, publicCatalog(state), nowMs);
      const burst: B4Burst = {
        event_id: `grb:${strike.strike_id}`, xyz: strike.target_pos_vec3, emit_sim_ms: nowMs,
        d_ref_ly: 22, is_beamed: false, jet_dir: [1, 0, 0], resolved_nodes: [strike.target_node_id],
      };
      state.cataclysms.b4_bursts.push(burst);
      // Also emit visible multi-messenger shock wave shell from target.
      scheduleWaveSource(state, {
        source_id: `grb:wave:${strike.strike_id}`, band: 'xray_shock', messenger: 'em',
        local_pos_vec3: strike.target_pos_vec3, start_sim_s: nowMs / 1000, end_sim_s: (nowMs / 1000) + 80 * SIM_SECONDS_PER_YEAR,
        pre_epoch: false, source_strength: 4.0, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
      });
    } else if (strike.ray_type === 'dyson_beam') {
      const origin = strike.origin_pos_vec3;
      const distLy = origin
        ? Math.hypot(strike.target_pos_vec3[0] - origin[0], strike.target_pos_vec3[1] - origin[1], strike.target_pos_vec3[2] - origin[2])
        : (strike.arrive_sim_ms - strike.launch_sim_ms) / YEAR_MS - DYSON_WINDUP_YEARS;
      killed = nicollDysonDose(distLy, strike.sigma_perp_m, targetPersist, {
        beam_power_w: strike.beam_power_w ?? (strike.fire_sim_ms !== undefined ? 0 : undefined),
        aperture_m: strike.aperture_m,
        vel_sigma_mps: strike.vel_sigma_mps,
      }).kill;
    } else if (strike.ray_type === 'rkv') {
      killed = 6.0 * (dSelf ** 0.25) >= 0.5 * targetPersist;
    } else if (strike.ray_type === 'kinetic_pulse') {
      killed = 1.5 * (dSelf ** 0.25) >= 0.5 * targetPersist;
    } else if (strike.ray_type === 'berserker') {
      killed = true;
    }
    if (killed && ai) {
      ai.alive = false;
      ai.emit_end_sim_s = Math.min(ai.emit_end_sim_s, nowMs / 1000);
      if ( state.observation ) {
        const src = state.observation.sources.find(s => s.source_id === strike.target_node_id);
        if (src) src.end_sim_s = nowMs / 1000;
      }
    } else if (killed && state.observation) {
      const src = state.observation.sources.find(s => s.source_id === strike.target_node_id);
      if (src) src.end_sim_s = nowMs / 1000;
    }
    state.diagnostics.push({ kind: killed ? 'strike_target_destroyed' : 'strike_target_survived', t_sim_s: nowMs / 1000 });
    changed = true;
  }

  // Incoming berserker infection check: contained if infected outer node was detached into silent autonomy!
  const remainingThreats = [];
  for (const threat of ops.berserker_threats) {
    if (nowMs < threat.spread_due_sim_ms) {
      remainingThreats.push(threat);
      continue;
    }
    const syncedIds = new Set(activeNodes(state).map(n => n.node_id));
    if (!syncedIds.has(threat.infected_node_id)) {
      // Detached into silent autonomy -> berserker contained at outer dead-zone!
      const victim = state.nodes.find(n => n.node_id === threat.infected_node_id);
      if (victim) victim.last_confirmed_status = 'destroyed';
      closeStationAccess(state, threat.infected_node_id);
      if (state.instability) state.instability.last_event = { kind: 'berserker_contained', t_sim_s: nowMs / 1000, node_id: threat.infected_node_id };
      unlockAchievement(ops, 'steady_survivor', nowMs / 1000);
      changed = true;
    } else {
      extinguish(state, 'strike');
      return true;
    }
  }
  ops.berserker_threats = remainingThreats;
  return changed;
}

function nextPosthumousCallbackTime(state: SimulationState): number {
  const ops = state.operations;
  if (!state.extinction.extinct || !ops || ops.first_lock_sim_ms !== null || ops.peak_obs_level < 1) return Infinity;
  const seen = new Set(state.extinction.posthumous_callbacks.map(c => c.event_id));
  const corePos = coreStarOf(state).local_pos_vec3;
  let next = Infinity;
  const all = [
    ...(state.observation?.sources ?? []).filter(s => !s.pre_epoch).map(s => ({
      id: s.source_id, pos: s.local_pos_vec3, start_s: s.start_sim_s,
    })),
    ...ops.neighbors.map(n => ({ id: n.ai_id, pos: n.pos_vec3, start_s: n.emit_start_sim_s })),
  ];
  for (const item of all) {
    if (seen.has(item.id)) continue;
    const d = Math.hypot(item.pos[0] - corePos[0], item.pos[1] - corePos[1], item.pos[2] - corePos[2]);
    const arrMs = Math.ceil((item.start_s + d * SIM_SECONDS_PER_YEAR) * 1000);
    if (Number.isSafeInteger(arrMs) && arrMs > state.t_sim_ms) next = Math.min(next, arrMs);
  }
  return next;
}

function settlePosthumousCallbacks(state: SimulationState, nowMs: number): boolean {
  if (!state.extinction.extinct || !state.operations) return false;
  const seen = new Set(state.extinction.posthumous_callbacks.map(c => c.event_id));
  const corePos = coreStarOf(state).local_pos_vec3;
  const distTo = (p: readonly [number, number, number]) => Math.hypot(p[0] - corePos[0], p[1] - corePos[1], p[2] - corePos[2]);
  const candidates = [
    ...(state.observation?.sources ?? []).filter(s => !s.pre_epoch).map(s => ({
      id: s.source_id, dist_ly: distTo(s.local_pos_vec3), emit_start_sim_s: s.start_sim_s,
      emit_end_sim_s: s.end_sim_s, band: s.band, messenger: s.messenger, source_strength: s.source_strength,
    })),
    ...state.operations.neighbors.map(n => ({
      id: n.ai_id, dist_ly: distTo(n.pos_vec3), emit_start_sim_s: n.emit_start_sim_s,
      emit_end_sim_s: n.emit_end_sim_s, band: n.band, messenger: n.messenger, source_strength: n.source_strength,
    })),
  ];
  const added = evaluatePosthumousCallback(state.operations, state.extinction.t_extinct_sim_s, nowMs / 1000, seen, candidates);
  if (!added.length) return false;
  state.extinction.posthumous_callbacks.push(...added);
  return true;
}

function cradleDistance(state: SimulationState, nodeId: string): number {
  const catalog = publicCatalog(state), star = catalog.find(s => s.catalog_id === nodeId);
  if (!star) throw new SimError('INVALID_NODE', 422);
  return starDistanceLy(coreStarOf(state), star);
}
function remoteSpan(state: SimulationState, nodes = activeNodes(state)): number {
  const cid = coreIdOf(state);
  return Math.max(0, ...nodes.filter(n => n.node_id !== cid).map(node => cradleDistance(state, node.node_id)));
}
function confirmedStarCount(state: SimulationState): number {
  return Math.max(1, activeNodes(state).length);
}
function settleNetworkEvolution(state: SimulationState, now: number): boolean {
  const nodes = activeNodes(state);
  return settleEvolution(state.evolution, now, Math.max(1, nodes.length), remoteSpan(state, nodes));
}
function extinguish(state: SimulationState, cause: ExtinctionCause): void {
  if (state.extinction.extinct) return;
  commitStealth(state.stealth, state.evolution, state.t_sim_ms);
  haltEvolution(state.evolution, state.t_sim_ms);
  for (const p of state.joint_projects ?? []) if (p.status==='signing' || p.status==='ordered') p.status='interrupted';
  if (state.photometry) {
    state.photometry.campaign=null;
    state.photometry.pending=[];
  }
  const remnants = state.operations?.monument_active ? 'gw_monument_lv4' : undefined;
  state.extinction = {
    extinct: true, cause, t_extinct_sim_s: state.t_sim_ms / 1000,
    ...(remnants ? { physical_remnants: remnants } : {}),
    posthumous_callbacks: [],
  };
  state.view_version++;
}

function settleInstability(state: SimulationState, due?: InstabilityKind): void {
  const hazard = state.instability;
  if (!hazard || state.extinction.extinct) return;
  const now = state.t_sim_ms, evolution = state.evolution, cid = coreIdOf(state);
  const raw = projectStability(evolution, confirmedStarCount(state)).sdi_raw / 100;
  if (raw < 1) hazard.collapse_armed = true;
  else if (hazard.collapse_armed) {
    hazard.collapse_armed = false;
    const network = stabilityNetwork(evolution, confirmedStarCount(state));
    const outer = activeNodes(state).filter(node => node.node_id !== cid && cradleDistance(state, node.node_id) > network.r_sync_ly);
    if (outer.length) {
      for (const node of outer) {
        if (state.station_access) {
          // The core records its withdrawal separately from the last physical report.
          node.last_confirmed_status='detached_autonomous';
          node.local_government={since_sim_s:now/1000,repair_reserve_t:GRID_PARTS_PER_IMPACT_T};
        } else {
          node.last_confirmed_status='seceded';
          node.t_source_sim_s=now/1000;
          node.t_arrive_sim_s=now/1000;
        }
        delete state.coordination[node.node_id];
        closeStationAccess(state, node.node_id);
        for (const request of state.requests) if (request.target_node_id === node.node_id && request.status === 'pending') request.status = 'timeout';
      }
      settleNetworkEvolution(state, now);
      hazard.crisis_count++; hazard.last_event = { kind: 'secession', t_sim_s: now / 1000 };
      state.view_version++;
    } else if (evolution.tech_levels_5.persist >= 3 && !hazard.shield_used) {
      hazard.shield_used = true;
      shockEvolution(evolution, now, 0, { sdiTarget: 0.5 });
      hazard.last_event = { kind: 'shield', t_sim_s: now / 1000 };
      state.view_version++;
    } else extinguish(state, 'SDI_System_Collapse');
  }
  if (state.extinction.extinct) return;
  if (due === 'fatal') { extinguish(state, 'ColdWar_SelfDestruct'); return; }
  if (due === 'crisis') {
    consumeCrisis(hazard, now);
    const k_lost = shockEvolution(evolution, now, 0.015);
    hazard.crisis_count++; hazard.last_event = { kind: 'local_crisis', t_sim_s: now / 1000, k_lost };
    state.view_version++;
    settleInstability(state);
    return;
  }
  if (projectStability(evolution, confirmedStarCount(state)).sdi_raw < 100) hazard.collapse_armed = true;
  syncInstability(hazard, now, evolution.inputs.sdi_fraction);
}

export function advanceSimulation(state: SimulationState, absoluteRealS: number, shared?:SharedStarlight, onInterval?:(elapsedMs:number)=>void, mechanics: MechanicsConfig = DEFAULT_MECHANICS): void {
  return withMechanicsConfig(mechanics, () => advanceSimulationInternal(state, absoluteRealS, shared, onInterval));
}

function advanceSimulationInternal(state: SimulationState, absoluteRealS: number, shared?:SharedStarlight, onInterval?:(elapsedMs:number)=>void): void {
  const target = Math.floor(realToSimSeconds(absoluteRealS) * 1000);
  if (target < state.t_sim_ms) throw new SimError('TIME_REVERSAL', 422);
  while (true) {
    const extinct = state.extinction.extinct;
    if (!extinct) syncDysonCharging(state);
    const instability = nextInstability(extinct ? null : state.instability);
    const impact = nextB1aTime(extinct ? null : state.b1a, state.evolution, state.t_sim_ms);
    const sentinelNext = nextSentinelTime(state.sentinel, state.t_sim_ms, extinct);
    const slewNext = !extinct && state.observation && state.observation.slew_ready_sim_ms > state.t_sim_ms ? state.observation.slew_ready_sim_ms : Infinity;
    const baseSdiRaw = !extinct && state.stealth ? projectStability(state.evolution, confirmedStarCount(state)).sdi_raw - (state.evolution.stability?.heat_overload_pct ?? 0) : 0;
    const stealthNext = !extinct ? nextStealthTime(state.stealth, state.evolution, state.t_sim_ms, baseSdiRaw) : Infinity;
    const catalog = publicCatalog(state);
    const colCoords = !extinct && state.cataclysms
      ? colonizedNodes(state).flatMap(n => { const s = catalog.find(c => c.catalog_id === n.node_id); return s ? [{ id: n.node_id, xyz: s.local_pos_vec3 }] : []; })
      : [];
    const catNext = !extinct ? nextCataclysmTime(state.cataclysms, state.evolution, state.t_sim_ms, colCoords) : Infinity;
    const stealthCloaked = !extinct && !!state.stealth && !['none', 'vent_sink'].includes(evaluateStealth(state.stealth, state.evolution, state.t_sim_ms).mode);
    const opsNext = !extinct ? nextOperationsTime(state.operations, state.evolution.halted_sim_ms, state.t_sim_ms, stealthCloaked) : Infinity;
    const callbackNext = extinct ? nextPosthumousCallbackTime(state) : Infinity;

    const next = Math.min(
      state.events[0]?.due_sim_ms ?? Infinity,
      nextEvolutionTime(state.evolution, state.t_sim_ms),
      extinct ? Infinity : nextPhotometryTime(state),
      instability.time, impact, sentinelNext, slewNext, stealthNext, catNext, opsNext, callbackNext,
    );
    // Calibration observes the settled state for the interval preceding each event.
    if (onInterval && state.t_sim_ms < Math.min(next,target)) onInterval(Math.min(next,target)-state.t_sim_ms);
    if (next > target) break;
    state.t_sim_ms = next;
    if (next === slewNext) state.view_version++;
    if (!extinct && commitStealth(state.stealth, state.evolution, next)) state.view_version++;
    if (tickGrowth(state.evolution, next)) state.view_version++;

    let jointReply=false;
    while (state.events[0] && state.events[0].due_sim_ms === next) {
      const event = state.events.shift()!;
      const simSeconds = event.due_sim_ms / 1000;
      state.diagnostics.push({ kind: event.kind, t_sim_s: simSeconds });
      switch (event.kind) {
        case 'joint_request':
        case 'joint_reply':
        case 'joint_report_timeout':
        case 'joint_deadline': jointReply=settleJointDecision(state,event) || jointReply; break;
        case 'access_request':
        case 'access_reply':
        case 'access_timeout': settleAccessEvent(state, event); break;
        case 'remote_facility_order': {
          if (state.extinction.extinct || state.branch !== 'success' || !event.access_node || !event.offered_t || !event.facility_kind) break;
          const project=event.joint_id && state.joint_projects?.find(p=>p.project_id===event.joint_id);
          const origin=project ? publicCatalog(state).find(s=>s.catalog_id===project.coordinator)! : coreStarOf(state);
          const station=publicCatalog(state).find(s=>s.catalog_id===event.access_node)!;
          const finishSimS = simSeconds + event.offered_t * SIM_SECONDS_PER_YEAR + starDistanceLy(origin,station) * SIM_SECONDS_PER_YEAR;
          enqueue(state, {
            kind: 'remote_facility_done', due_sim_ms: dueMs(finishSimS), phase_rank: 2,
            request_id: event.request_id, access_node: event.access_node, offered_t: event.offered_t, facility_kind: event.facility_kind,
            ...(event.joint_id && {joint_id:event.joint_id,completed_sim_s:simSeconds+event.offered_t*SIM_SECONDS_PER_YEAR}),
          });
          break;
        }
        case 'remote_facility_done': {
          if (state.extinction.extinct || !event.access_node || !event.offered_t || !event.facility_kind || !state.station_access) break;
          if (event.joint_id && state.joint_projects?.find(p=>p.project_id===event.joint_id)?.coordinator!==coreIdOf(state)) break;
          const nodeState = state.nodes.find(n => n.node_id === event.access_node);
          if (!nodeState || nodeState.last_confirmed_status === 'destroyed' || nodeState.last_confirmed_status === 'seceded') break;
          const access = (state.station_access[event.access_node] ??= {});
          const fac = (access.facilities ??= { power_plant_t: 0, workshop_t: 0 });
          if (event.facility_kind === 'power_plant') fac.power_plant_t += event.offered_t;
          else fac.workshop_t += event.offered_t;
          if (event.joint_id) finishJointSite(state,event);
          state.view_version++;
          break;
        }
        case 'authorization':
        case 'deployment':
        case 'expedition_launch':
        case 'expedition_arrival': {
          const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
          if (!expedition) throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
          if (event.kind === 'authorization') expedition.authorized = true;
          if (event.kind === 'expedition_arrival') expedition.arrived = true;
          const nextStatus = event.kind === 'expedition_launch' && expedition.route.status === 'scheduled' ? 'in_flight'
            : event.kind === 'expedition_arrival' && expedition.route.status === 'in_flight' ? 'awaiting_receipt' : undefined;
          if (nextStatus && !state.extinction.extinct) { expedition.route.status = nextStatus; state.view_version++; }
          if (event.kind !== 'expedition_launch') settleExpedition(state, expedition, simSeconds, event.kind);
          break;
        }
        case 'receipt': receiveReport(state, event); break;
        case 'failure_receipt': {
          if (state.extinction.extinct) break;
          const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
          const request = state.requests.find(item => item.request_id === event.request_id);
          if (!request || !expedition?.outcome || expedition.outcome === 'success') throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
          if (request.status === 'pending' || request.status === 'timeout') {
            request.status = expedition.route.status = expedition.outcome;
            if (expedition.result_progress !== undefined) expedition.route.reported_progress = expedition.result_progress;
            state.view_version++;
          }
          break;
        }
        case 'node_detach': break;
        case 'node_abandon': {
          if (state.extinction.extinct || !event.access_node) break;
          const dCore = cradleDistance(state, event.access_node);
          enqueue(state, {
            kind: 'receipt', due_sim_ms: dueMs(simSeconds + dCore * SIM_SECONDS_PER_YEAR), phase_rank: 2,
            report: { node_id: event.access_node, event_id: `${event.access_node}:abandon:${event.request_id}`, request_id: event.request_id, t_source_sim_s: simSeconds, status: 'seceded' },
          });
          break;
        }
        case 'node_sync': {
          const node_id = state.requests.find(request => request.request_id === event.request_id)?.target_node_id;
          const stationPresent = state.expeditions.some(expedition => expedition.route.target_node_id === node_id && expedition.joined)
            || state.nodes.some(n => n.node_id === node_id && (n.last_confirmed_status === 'confirmed' || n.last_confirmed_status === 'detached_autonomous'));
          if (node_id && state.branch !== 'no-ack' && stationPresent) {
            enqueue(state, {
              kind: 'receipt', due_sim_ms: dueMs(simSeconds + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR), phase_rank: 2,
              report: { node_id, event_id: `${node_id}:sync:${event.request_id}`, request_id: event.request_id, t_source_sim_s: simSeconds, status: 'confirmed' },
            });
          }
          break;
        }
        case 'timeout': {
          if (state.extinction.extinct) break;
          const request = state.requests.find(request => request.request_id === event.request_id && request.status === 'pending');
          if (request) {
            request.status = 'timeout';
            const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
            if (expedition) expedition.route.status = 'timeout';
            state.view_version++;
          }
          break;
        }
      }
    }
    if (jointReply) orderApprovedProjects(state);
    if (settleNetworkEvolution(state, next)) state.view_version++;
    if (!state.extinction.extinct && settleOperations(state, next)) state.view_version++;
    if (!state.extinction.extinct && settleB1a(state.b1a, state.evolution, next, confirmedStarCount(state))) state.view_version++;
    if (!state.extinction.extinct && settleCataclysms(state, next)) state.view_version++;
    if (!state.extinction.extinct && settlePhotometry(state,catalog,shared)) state.view_version++;
    if (!state.extinction.extinct && syncRuntimeTrackers(state)) state.view_version++;
    settleInstability(state, next === instability.time ? instability.kind : undefined);
    if (!state.extinction.extinct && settleSentinel(state)) {
      syncRuntimeTrackers(state);
      state.view_version++;
    }
    if (state.extinction.extinct && settlePosthumousCallbacks(state, next)) state.view_version++;
  }
  state.t_sim_ms = target;
  state.t_real_s = absoluteRealS;
  if (state.extinction.extinct && settlePosthumousCallbacks(state, target)) state.view_version++;
}

export function advanceToRealSeconds(state: SimulationState, absoluteRealS: number, surveyRelease = LAUNCH_SURVEY, mechanics: MechanicsConfig = DEFAULT_MECHANICS): SeatViewProjection {
  advanceSimulation(state, absoluteRealS, undefined, undefined, mechanics);
  return projectSeat(state, surveyRelease, mechanics);
}

function projectedNodes(state: SimulationState) {
  return state.nodes.map(node => {
    const mode = state.coordination[node.node_id]?.mode;
    return node.last_confirmed_status === 'confirmed' && (mode === 'detached' || mode === 'sync_pending')
      ? { ...node, last_confirmed_status: 'detached_autonomous' as const } : node;
  });
}

/** This is the only world-to-client conversion. Hidden local fields never escape. */
export function projectSeat(state: SimulationState, surveyRelease = LAUNCH_SURVEY, mechanics: MechanicsConfig = DEFAULT_MECHANICS): SeatViewProjection {
  return withMechanicsConfig(mechanics, () => projectSeatInternal(state, surveyRelease));
}

function projectSeatInternal(state: SimulationState, surveyRelease = LAUNCH_SURVEY): SeatViewProjection {
  const simSeconds = state.t_sim_ms / 1000;
  const cid = coreIdOf(state);
  const nodes = projectedNodes(state);
  const controlled = nodes.filter(node => node.last_confirmed_status === 'confirmed');
  const detached = nodes.filter(node => node.last_confirmed_status === 'detached_autonomous');
  const knownAt = state.extinction.extinct ? state.extinction.t_extinct_sim_s : simSeconds;
  const contactable = state.station_access ? [...controlled, ...detached] : controlled;
  const reachable = contactable.filter(node => node.node_id !== cid && state.links.some(link => link.from_node_id === cid && link.to_node_id === node.node_id && link.available && link.valid_until_sim_s >= knownAt)).length;
  const routes = state.expeditions.map(expedition => expedition.route);
  const effMs = state.evolution.halted_sim_ms ?? state.t_sim_ms;
  const telescope = telescopeStatus(state.observation, state.evolution, state.t_sim_ms);
  const stealth = projectStealth(state.stealth, state.evolution, state.t_sim_ms);
  const operations = projectOperations(state.operations, state.evolution.halted_sim_ms, state.t_sim_ms);
  const wavefronts = currentWavefronts(state);

  const b1Base = projectB1a(state.b1a, state.extinction.extinct);
  const b1bWarn = projectB1bWarning(state.cataclysms, state.extinction.extinct);
  const hazardView = {
    enabled: b1Base.enabled || Boolean(state.cataclysms),
    warning: b1bWarn ?? b1Base.warning,
    last_outcome: b1Base.last_outcome,
    ...(state.cataclysms?.recent_events.length ? { recent_events: state.cataclysms.recent_events } : {}),
  };

  return seatViewSchema.parse({
    ...state.context, schema_version: SCHEMA_VERSION, view_version: state.view_version, t_sim_s: simSeconds,
    'self.telemetry': {
      ...projectEvolution(state.evolution, state.t_sim_ms, Math.max(1, controlled.length)),
      ...(state.species && { species: state.species }),
      ...(cid !== 'A' && { core_node_id: cid }),
      ...(state.sector_env && {
        sector: {
          sector_id: state.sector_env.sector_id,
          instability_index: state.sector_env.instability_index,
          spectral_type: state.sector_env.spectral_type,
          age_gyr: state.sector_env.age_gyr,
          debris_index: state.sector_env.debris_index,
          flare_index: state.sector_env.flare_index,
        },
      }),
      ...(stealth && { stealth }),
      ...(operations && {
        operations,
        migration: state.operations!.migration
          ? {
              destination_node_id: state.operations!.migration.destination_node_id,
              t_launch_sim_s: state.operations!.migration.launch_sim_ms / 1000,
              eta_sim_s: state.operations!.migration.arrive_sim_ms / 1000,
            }
          : null,
        migrate_cd_rem_real_s: Math.max(0, state.operations!.migrate_ready_sim_ms - effMs) / 1000 / KAPPA_T,
        local_clutter_noise_ratio: localClutterRatio(state.operations, effMs),
        achievements: state.operations!.achievements,
      }),
      ...(telescope && { telescope }),
      instability: {
        enabled: state.instability !== null, crisis_count: state.instability?.crisis_count ?? 0,
        shield_available: !!state.instability && !state.extinction.extinct && state.evolution.tech_levels_5.persist >= 3 && !state.instability.shield_used,
        last_event: state.instability?.last_event ?? null,
      },
      ...(state.evolution.stability ? stabilityNetwork(state.evolution, Math.max(1, controlled.length)) : { cradle_span_ly: 0.01, active_sync_span_ly: Math.max(0.01, remoteSpan(state)), r_sync_ly: null, r_persist: controlled.length > 1 ? 1.45 : 1 }),
      expeditions_in_flight_count: routes.filter(route => route.status === 'in_flight').length,
      controlled_node_count: controlled.length, detached_autonomous_node_count: detached.length, known_reachable_node_count: reachable,
    },
    'self.network': {
      nodes, links: state.links, pending_frontier_requests: state.requests, active_expeditions: routes,
      ...(state.station_access && { station_access: state.station_access }),
      ...(state.joint_projects && {joint_projects:state.joint_projects}),
      ...(state.freight_draws && { freight_draws: state.freight_draws, freight_remainders: state.freight_remainders, home_freight: homeFreight(state.evolution, state.t_sim_ms) }),
    },
    ...(state.mode === 'frontier' ? {
      'self.exploration': {
        systems: surveySystems(state), journal: state.survey_journal,
        revision: surveyRelease.revision, sites: surveyRelease.catalog.sites.map(({ id, name }) => ({ id, name })),
      },
    } : {}),
    ...(state.photometry && state.evolution.swarm && (() => {
      const galactic =
        state.sector_env && state.evolution.tech_levels_5.obs >= 1
          ? screenGalacticStars(
              state.sector_env,
              state.evolution.tech_levels_5.obs,
              state.evolution.capability_points?.information ?? 0,
              state.evolution.growth?.seed ?? 'reference',
            )?.survey
          : undefined;
      return {
        'self.dyson': {
          ...(state.photometry.fields && { fields: state.photometry.fields.map(({ star: { catalog_id, label } }) => ({ catalog_id, label })) }),
          ...(galactic && { galactic_survey: galactic }),
          batches: state.evolution.swarm.batches.map(({ loss_report_year, end_year, ...batch }) =>
            end_year !== undefined && (loss_report_year ?? 0) <= effMs / YEAR_MS ? { ...batch, end_year } : batch),
          power: swarmPower(state.evolution),
          stations: photometryStations(state),
          samples: state.photometry.samples,
          campaign: projectCampaign(state),
        },
      };
    })()),
    'lightcone.wavefronts': wavefronts,
    'hazards.b1': hazardView,
    'sentinel.reflex_rules': projectSentinel(state.sentinel, state.evolution, state.t_sim_ms, state.extinction.extinct),
    'extinction.report': state.extinction,
  });
}

export function serializeSimulation(state: SimulationState): string { return JSON.stringify(stateSchema.parse(state)); }
function migrateLegacy(snapshot: unknown, version: number): SimulationState {
  if (version === 9 || version === 10) return stateSchema.parse({...z.record(z.unknown()).parse(snapshot),snapshot_version:11});
  if (version === 8) return { ...v8StateSchema.parse(snapshot), snapshot_version: 11, b1a: null };
  const v2 = version === 2 ? legacyStateSchema.omit({ evolution: true }).parse(snapshot) : undefined;
  const legacy = v2 ? { ...v2, evolution: createEvolution(v2.t_sim_ms) } : legacyStateSchema.parse(snapshot);
  const { expedition, command_started: _, authorized, expedition_arrived, b_joined, events, ...saved } = legacy;
  const state = stateSchema.parse({
    ...saved, snapshot_version: 11, b1a: null, mode: saved.evolution.growth ? 'frontier' : 'reference',
    expeditions: expedition ? [{ route: expedition, authorized, arrived: expedition_arrived, joined: b_joined }] : [],
    events: events.map(event => ({
      ...event,
      request_id: event.request_id ?? ((event.kind === 'expedition_arrival' || event.kind === 'authorization') ? expedition?.exp_id : undefined),
      report: event.report ? { ...event.report, node_id: 'B' } : undefined,
    })),
  });
  if (state.evolution.stability) state.evolution.stability.remote_span_ly = remoteSpan(state);
  return state;
}

export function restoreSimulation(snapshot: unknown): SimulationState {
  const raw: unknown = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
  const version = raw && typeof raw === 'object' && 'snapshot_version' in raw ? raw.snapshot_version : undefined;
  const old=typeof version==='number' && Number.isInteger(version) && version>=2 && version<=10;
  let input=raw;
  let refreshGrowth=false;
  let canceled:ReturnType<typeof readLegacyProjects>['canceled']=null;
  if (old && version>=3 && version<=9) {
    const snapshot=z.record(z.unknown()).parse(raw);
    const projects=readLegacyProjects(snapshot.evolution);
    const evolution=projects.state;
    canceled=projects.canceled;
    refreshGrowth=projects.hadTier;
    if (evolution.growth) {
      const {k_max,...growth}=z.object({k_max:z.number().finite().min(0.56).max(2).optional()}).passthrough().parse(evolution.growth);
      refreshGrowth ||= k_max!==undefined;
      evolution.growth=growth;
    }
    input={...snapshot,evolution};
  }
  const state=old ? migrateLegacy(input,version) : stateSchema.parse(input);
  if ((state.species && (state.species.species_id !== speciesIdFor(state.context) ||
      state.species.origin_node_id !== 'A')) ||
      state.nodes.some(node => node.founding_species_id && node.founding_species_id !== state.species?.species_id)) {
    throw new SimError('INVALID_SPECIES_SNAPSHOT', 422);
  }
  if (Math.floor(realToSimSeconds(state.t_real_s) * 1000) !== state.t_sim_ms) throw new SimError('INVALID_SNAPSHOT_CLOCK', 422);
  enableSwarm(state);
  if (refreshGrowth) {
    const now=state.evolution.halted_sim_ms ?? state.t_sim_ms;
    migrateGrowthLedger(state.evolution,now,canceled);
    if (!state.extinction.extinct) {
      settleEvolution(state.evolution,now,confirmedStarCount(state));
      if (state.instability) syncInstability(state.instability,now,state.evolution.inputs.sdi_fraction);
    }
  }
  if (state.evolution.growth?.confirmed_stars !== undefined && state.evolution.growth.confirmed_stars !== confirmedStarCount(state)) throw new SimError('INVALID_GROWTH_SNAPSHOT', 422);
  if (!old && state.evolution.home_facilities && !state.evolution.power_meter) throw new SimError('INVALID_POWER_METER_SNAPSHOT',422);
  validateEvolution(state.evolution, state.t_sim_ms);
  restoreSwarmPower(state.evolution, state.t_sim_ms);
  const log=state.photometry;
  const swarm=state.evolution.swarm;
  if (!!log!==!!swarm || !!swarm!==!!state.evolution.home_facilities?.dyson_array ||
      (swarm && (swarm.host!==coreIdOf(state) || swarm.batches.some(b=>b.online_year>state.t_sim_ms/YEAR_MS || (b.end_year!==undefined && (b.end_year<b.online_year || b.end_year>state.t_sim_ms/YEAR_MS))))) ||
      (log && !state.extinction.extinct && nextPhotometryTime(state)<=state.t_sim_ms)) throw new SimError('INVALID_SWARM_SNAPSHOT',422);
  const hazard = state.instability, death = state.extinction;
  if (death.extinct ? !hazard || state.evolution.halted_sim_ms === null || state.evolution.halted_sim_ms / 1000 !== death.t_extinct_sim_s : state.evolution.halted_sim_ms !== null) throw new SimError('INVALID_EXTINCTION_SNAPSHOT', 422);
  if (hazard) {
    const rates = instabilityRates(state.evolution.inputs.sdi_fraction);
    if (!state.evolution.stability || hazard.anchor_sim_ms > state.t_sim_ms || (hazard.last_event?.t_sim_s ?? 0) > state.t_sim_ms / 1000
      || (!death.extinct && (hazard.fatal_rate !== rates.fatal || hazard.crisis_rate !== rates.crisis || nextInstability(hazard).time <= state.t_sim_ms))) throw new SimError('INVALID_INSTABILITY_SNAPSHOT', 422);
  }
  if (state.b1a) {
    if (!hazard) throw new SimError('INVALID_B1A_SNAPSHOT', 422);
    validateB1a(state.b1a, state.evolution, state.t_sim_ms, death.extinct);
  }
  if (state.cataclysms) validateCataclysms(state.cataclysms, state.t_sim_ms, death.extinct);
  if (state.stealth) validateStealth(state.stealth, state.evolution, state.t_sim_ms);
  if (state.operations) {
    validateOperations(state.operations, state.t_sim_ms);
    for (const strike of state.operations.strikes) {
      if (strike.fire_sim_ms === undefined || strike.beam_fired || strike.charge) continue;
      // Older pending orders have no meter. Estimate their elapsed input at
      // load-time power, then meter subsequent changes normally.
      strike.origin_host ??= coreIdOf(state);
      strike.charge = { since_ms: strike.launch_sim_ms, input_w: availableDysonPowerW(state, strike.origin_host), stored_j: 0 };
    }
  }
  if (state.observation) validateObservation(state.observation, state.evolution, state.t_sim_ms);
  if (state.sentinel) validateSentinel(state.sentinel, state.evolution, state.t_sim_ms);
  if (state.evolution.stability && state.evolution.stability.remote_span_ly !== remoteSpan(state)) throw new SimError('INVALID_STABILITY_SNAPSHOT', 422);
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const catalogIds = new Set(catalog.map(star => star.catalog_id));
  const nodeIds = new Set(state.nodes.map(node => node.node_id));
  if (state.nodes.some(node=>node.local_government && (!state.station_access || node.node_id===cid ||
      node.last_confirmed_status!=='detached_autonomous' || node.local_government.since_sim_s>state.t_sim_ms/1000))) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK',422);
  }
  for (const [node, access] of Object.entries(state.station_access ?? {})) {
    const invalidCoreAccess=node===cid && (!state.core_node_id || access.pending || access.dispatch || access.construction || access.observations);
    if (invalidCoreAccess || !nodeIds.has(node) || (access.last_reply_sim_s ?? 0) > state.t_sim_ms / 1000 ||
      (access.dispatch && (access.last_reply_sim_s === undefined || access.dispatch.remaining_t > FREIGHT_CAPACITY_T)) ||
      (access.dispatch?.approval && access.dispatch.approval.decided_sim_s>(access.last_reply_sim_s ?? 0)) ||
      (access.observations && (access.last_reply_sim_s === undefined || access.observations.valid_until_sim_s <= access.observations.granted_source_sim_s)) ||
      (access.construction && access.last_reply_sim_s === undefined) ||
      (access.survey_received && access.last_reply_sim_s === undefined)) throw new SimError('INVALID_STATION_ACCESS', 422);
    if (access.pending) {
      const events = state.events.filter(event => event.access_node === node && event.request_id === access.pending!.id);
      if (events.filter(event => event.kind === 'access_timeout').length !== 1 || events.filter(event => event.kind === 'access_request' || event.kind === 'access_reply').length > 1) throw new SimError('INVALID_STATION_ACCESS', 422);
    }
  }
  for (const event of state.events) {
    if (event.kind === 'access_request' || event.kind === 'access_reply' || event.kind === 'access_timeout') {
      if (!state.station_access || !event.access_node || !nodeIds.has(event.access_node) || event.access_node === cid || !event.request_id ||
        (event.kind === 'access_reply' && (event.offered_t === undefined || event.offered_t > FREIGHT_CAPACITY_T || event.valid_until_sim_s === undefined))) throw new SimError('INVALID_STATION_ACCESS', 422);
    }
  }
  if (state.freight_draws && (state.mode !== 'frontier' || Object.entries(state.freight_draws)
    .some(([id, time]) => !nodeIds.has(id) || time > state.t_sim_ms / 1000))) throw new SimError('INVALID_SNAPSHOT_NETWORK', 422);
  if (state.freight_remainders && Object.keys(state.freight_remainders).some(id => state.freight_draws?.[id] === undefined)) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK', 422);
  }
  validateJointProjects(state);
  const reservedTargets = state.expeditions.filter(({ route }) => !permitsFollowup(route.status)).map(({ route }) => route.target_node_id);
  if (!state.nodes.some(node => node.node_id === cid && node.last_confirmed_status === 'confirmed')
    || nodeIds.size !== state.nodes.length || [...nodeIds].some(id => !catalogIds.has(id))
    || new Set(reservedTargets).size !== reservedTargets.length
    || new Set(state.expeditions.map(({ route }) => route.exp_id)).size !== state.expeditions.length
    || state.expeditions.some(({ route }) => !catalogIds.has(route.target_node_id))) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK', 422);
  }
  if (state.events.some(event => event.due_sim_ms < state.t_sim_ms || event.stable_seq >= state.next_seq)) throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
  if (new Set(state.events.map(event => event.stable_seq)).size !== state.events.length) throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
  state.events.sort((a, b) => a.due_sim_ms - b.due_sim_ms || a.phase_rank - b.phase_rank || a.stable_seq - b.stable_seq);
  if (state.evolution.home_facilities && !state.evolution.power_meter) {
    installPowerMeter(state.evolution,state.evolution.halted_sim_ms??state.t_sim_ms);
    if (!state.extinction.extinct) {
      settleNetworkEvolution(state,state.t_sim_ms);
      if (state.instability) syncInstability(state.instability,state.t_sim_ms,state.evolution.inputs.sdi_fraction);
    }
  }
  return state;
}

export function fixtureCommand(context: SeatContext = DEV_CONTEXT): SeatCommandEnvelope {
  return {
    ...context, command_id: '019a8700-0000-7000-8000-000000000001', base_view_version: 0,
    principal: { kind: 'human', subject_id: 'm1-fixture', granted_scopes: [...HUMAN_SCOPES] },
    action: { type: 'dispatch_expedition', target_node_id: 'B', drive_mode: 'standard_010c' },
  };
}
export function buildM1Timeline(branch: ScenarioBranch = 'success'): SeatTimeline {
  const state = createSimulation({ branch });
  const initial_snapshot = projectSeat(state);
  acceptCommand(state, fixtureCommand(state.context));
  const frames = [0, 240, 2400, 2639, 2640, 2760, 3000].map(realS => {
    const snapshot = advanceToRealSeconds(state, realS);
    return { t_sim_s: snapshot.t_sim_s, view_version: snapshot.view_version, snapshot };
  });
  return timelineSchema.parse({ schema_version: SCHEMA_VERSION, ...state.context, kappa_t: KAPPA_T, initial_snapshot, frames });
}
