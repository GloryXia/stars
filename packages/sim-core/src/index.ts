import { z } from 'zod';
import {
  EXPEDITION_SPEED_C,
  expeditionTiming,
  freightRoute,
  FREIGHT_CAPACITY_T,
  expeditionSupport,
  stationFreightStock,
  KAPPA_T,
  SIM_SECONDS_PER_YEAR,
  SCHEMA_VERSION,
  DEV_CONTEXT,
  HUMAN_SCOPES,
  seatContextSchema,
  seatCommandSchema,
  seatViewSchema,
  commandResultSchema,
  publicCatalogSchema,
  speciesProfileSchema,
  nodeReportSchema,
  linkReportSchema,
  frontierRequestSchema,
  expeditionSchema,
  expeditionFailures,
  permitsFollowup,
  knownStationProgress,
  defensePolicySchema,
  LAUNCH_SURVEY,
  LAUNCH_HAZARDS,
  LAUNCH_PHENOMENA,
  LAUNCH_CRISES,
  DEFAULT_MECHANICS,
  swarmOutput,
  mainSequenceEvolution,
  capabilityMultiplier,
  payloadMassRatioOf,
  propellantPerLyOf,
  resolvePropulsionTier,
  resolveDiscoveredCatalogIds,
  gmcErosionMultiplier,
  type AdminCrisisDrillRequest,
  type AdminHazardDrillRequest,
  type AutonomousBranchView,
  type CrisesRelease,
  type HazardsRelease,
  type InternalCrisisTemplate,
  type MechanicsConfig,
  type PhenomenaRelease,
  timelineSchema,
  surveyFindingSchema,
  extinctionReportSchema,
  starDistanceLy,
  nearestExpeditionOrigin,
  type SeatContext,
  type SeatCommandEnvelope,
  type CommandResult,
  type ExtinctionCause,
  type SeatViewProjection,
  type PublicCatalog,
  type SeatTimeline,
  type BirthZone,
} from '@stars/contracts';
import {
  activeCrisesConfig,
  activeCrisesRelease,
  activeHazardsConfig,
  activeHazardsRelease,
  activeMechanics,
  activePhenomenaConfig,
  activePhenomenaRelease,
  withCrisesConfig,
  withHazardsConfig,
  withMechanicsConfig,
  withPhenomenaConfig,
  withRuntimeConfig,
} from './runtime-config.js';
export {
  activeCrisesConfig,
  activeCrisesRelease,
  activeHazardsConfig,
  activeHazardsRelease,
  activeMechanics,
  activePhenomenaConfig,
  activePhenomenaRelease,
  withCrisesConfig,
  withHazardsConfig,
  withMechanicsConfig,
  withPhenomenaConfig,
  withRuntimeConfig,
};
export { KAPPA_T, SIM_SECONDS_PER_YEAR };
export { powerReading, currentObservatoryTier, canDeflectImpacts } from './evolution.js';
export { migrateLegacySnapshotToV12, type SnapshotMigrationResult } from './migration.js';
export { unrotate, externalArray, evaluateTargetBiosignature, classifyPhotometryTarget } from './photometry.js';
export { applyRotation } from './galaxy.js';
export type { SharedField, SharedStarlight } from './photometry.js';

import {
  type SharedStarlight,
  photometrySchema,
  photometryStations,
  startPhotometry,
  stopPhotometry,
  nextPhotometryTime,
  settlePhotometry,
  projectCampaign,
  projectTentativePhotometryTargets,
  classifyPhotometryTarget,
} from './photometry.js';
import { SimError } from './errors.js';
import { stabilityNetwork, projectStability } from './stability.js';
import {
  instabilityStateSchema,
  createInstability,
  nextInstability,
  syncInstability,
  consumeCrisis,
  instabilityRates,
  rescheduleCustomCrisis,
  type InstabilityKind,
} from './instability.js';
import {
  enqueueConstruction,
  removeConstruction,
  enqueueDyson,
  decommissionDyson,
  relocateCoreFacilities,
  endSwarmAt,
  swarmPower,
  activeSwarmPowerW,
  swarmPowerWAtHost,
  interruptHomeGrid,
  evolutionStateSchema,
  createEvolution,
  nextEvolutionTime,
  settleEvolution,
  tickGrowth,
  projectEvolution,
  validateEvolution,
  shockEvolution,
  haltEvolution,
  setCradleWorlds,
  commitHomeFreight,
  depotCapacity,
  homeFreight,
  investCapability,
  productivity,
  currentObservatoryTier,
  type EvolutionOptions,
} from './evolution.js';
import {
  hazardsStateSchema,
  createHazards,
  b4FluenceAtNode,
  PHI_REF_B4_J_M2,
  recordHazardEvent,
  currentImpactEventId,
  projectHazards,
  deflectImpact,
  detectImpactIfDue,
  nextHazardTime,
  settleImpactAndStorms,
  validateHazards,
  applyCustomHazardTemplate,
  applyImpactHit,
  applyStellarStorm,
  applyMagnetarFlare,
  applyStellarFlyby,
  applyMolecularCloud,
  applyDysonThermalPerturbation,
  spawnGrbBurst,
  activeExtinctionDelta,
  type SupernovaBurst,
} from './hazards.js';
import {
  beaconStateSchema,
  createBeacon,
  neighborWaveSources,
  unlockAchievement,
  sendBeaconPing,
  nextBeaconTime,
  settleBeacon,
  projectBeacon,
  validateBeacon,
} from './beacon.js';
import {
  observationStateSchema,
  createObservation,
  phenomenaWaveSources,
  projectWavefronts,
  validateObservation,
  waveSourceSchema,
  type WaveSource,
} from './observation.js';
import {
  galacticEnvironmentSchema,
  SOLAR_ANALOG_ENV,
  sectorIdForCoords,
  galacticFieldAt,
  computeGalacticEnvironment,
  sampleGalacticEnvironment,
  sampleGalacticEnvironmentForZone,
  sampleRotationSO3,
  sampleSectorCatalog,
  type GalacticEnvironment,
} from './galaxy.js';
import {
  estimateScreenedStars,
  galacticPositionOf,
  galacticStarSignature,
  resolveGalacticStarById,
  screenGalacticStars,
  surveyBudget,
  type ResolvedGalacticStar,
} from './galactic-stars.js';
import { sampleStartingDevelopment, YEAR_MS } from './growth.js';
import { analyzeSurvey, surveySystems } from './exploration.js';
import { commandHabitat, createSpecies, evaluateAutonomousBranch, speciesIdFor } from './species.js';
import { sampleExpedition } from './expedition.js';

export {
  SimError,
  sampleExpedition,
  SOLAR_ANALOG_ENV,
  sectorIdForCoords,
  galacticFieldAt,
  computeGalacticEnvironment,
  sampleGalacticEnvironment,
  sampleGalacticEnvironmentForZone,
  sampleRotationSO3,
  sampleSectorCatalog,
  b4FluenceAtNode,
  PHI_REF_B4_J_M2,
  estimateScreenedStars,
  galacticPositionOf,
  galacticStarSignature,
  resolveGalacticStarById,
  screenGalacticStars,
  surveyBudget,
};
export type { WaveSource, GalacticEnvironment, ResolvedGalacticStar };

const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);

const reportSchema = z.object({
  request_id: z.string().optional(),
  event_id: z.string(),
  t_source_sim_s: nonnegative,
  status: z.enum(['confirmed', 'detached_autonomous', 'destroyed']),
  k_drop: nonnegative.optional(),
  sdi_pulse: nonnegative.optional(),
}).strict();

const eventSchema = z.object({
  due_sim_ms: integer,
  phase_rank: integer,
  stable_seq: integer,
  kind: z.enum([
    'authorization',
    'expedition_launch',
    'expedition_arrival',
    'receipt',
    'failure_receipt',
    'timeout',
    'node_detach',
    'node_sync',
    'node_abandon',
    'resupply_delivery',
  ]),
  access_node: z.string().optional(),
  request_id: z.string().optional(),
  report: reportSchema.extend({ node_id: z.string() }).optional(),
}).strict();

const expeditionStateSchema = z.object({
  route: expeditionSchema,
  authorized: z.boolean(),
  arrived: z.boolean(),
  joined: z.boolean(),
  result_progress: z.number().min(0).max(1).optional(),
  outcome: z.enum(['success', 'incomplete', ...expeditionFailures]).optional(),
}).strict();
type ExpeditionState = z.infer<typeof expeditionStateSchema>;

const stateSchema = z.object({
  snapshot_version: z.literal(12),
  context: seatContextSchema,
  species: speciesProfileSchema.optional(),
  core_node_id: z.string().min(1).max(128).optional(),
  custom_catalog: publicCatalogSchema.optional(),
  sector_env: galacticEnvironmentSchema.optional(),
  evolution: evolutionStateSchema,
  instability: instabilityStateSchema.nullable().default(null),
  hazards: hazardsStateSchema.nullable().default(null),
  defense_policy: defensePolicySchema.default({ auto_deflect: true, auto_detach_overload: true }),
  beacon: beaconStateSchema.optional(),
  observation: observationStateSchema.optional(),
  photometry: photometrySchema.optional(),
  extinction: extinctionReportSchema.default({ extinct: false }),
  t_real_s: nonnegative,
  t_sim_ms: integer,
  view_version: integer,
  next_seq: integer,
  branch: z.enum(['success', 'no-ack', 'unavailable']),
  authorization_delay_real_s: nonnegative,
  timeout_real_s: nonnegative,
  mode: z.enum(['reference', 'frontier']),
  expeditions: z.array(expeditionStateSchema),
  freight_draws: z.record(nonnegative).optional(),
  freight_remainders: z.record(nonnegative).optional(),
  events: z.array(eventSchema),
  nodes: z.array(nodeReportSchema),
  links: z.array(linkReportSchema),
  coordination: z.record(
    z.object({
      mode: z.enum(['detached', 'sync_pending', 'synced']),
      t_decided_sim_s: nonnegative,
      request_id: z.string().optional(),
    }).strict(),
  ).default({}),
  requests: z.array(frontierRequestSchema),
  survey_journal: z.array(surveyFindingSchema).default([]),
  seen_reports: z.array(z.string()),
  receipts: z.record(z.object({ fingerprint: z.string(), result: commandResultSchema }).strict()),
  diagnostics: z.array(z.object({ kind: z.string(), t_sim_s: nonnegative }).strict()),
}).strict();

export type SimulationState = z.infer<typeof stateSchema>;
export type ScenarioBranch = SimulationState['branch'];

export interface SimulationOptions {
  context?: SeatContext;
  branch?: ScenarioBranch;
  authorization_delay_real_s?: number;
  timeout_real_s?: number;
  evolution?: EvolutionOptions;
  instability?: boolean;
  hazards?: boolean;
  catalogMode?: 'fixed' | 'sector';
  environment?: GalacticEnvironment;
  birthZone?: BirthZone;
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
  if (!environment || environment.spectral_type === FRONTIER_CATALOG[0]!.spectral_type) return FRONTIER_CATALOG;
  return FRONTIER_CATALOG.map(star =>
    star.catalog_id === 'A' ? { ...star, spectral_type: environment.spectral_type } : star,
  );
}

export function publicCatalog(state: SimulationState): PublicCatalog {
  if (state.custom_catalog) return state.custom_catalog;
  return state.mode === 'frontier' ? frontierCatalog(state.sector_env) : PUBLIC_CATALOG;
}

/** Authoritative set of local catalog star IDs discovered by this civilization via observatory & surveys. */
export function discoveredStarIds(state: SimulationState): Set<string> {
  const catalog = publicCatalog(state);
  if (state.mode !== 'frontier') return new Set(catalog.map(s => s.catalog_id));
  const cid = coreIdOf(state);
  const alwaysKnown = new Set<string>([cid]);
  for (const node of state.nodes) alwaysKnown.add(node.node_id);
  for (const req of state.requests) {
    if (req.target_node_id) alwaysKnown.add(req.target_node_id);
  }
  for (const exp of state.expeditions) alwaysKnown.add(exp.route.target_node_id);
  const sampledTargets = new Set<string>();
  if (state.photometry) {
    for (const s of state.photometry.samples) {
      sampledTargets.add(s.target);
      alwaysKnown.add(s.target);
    }
    if (state.photometry.campaign?.target) alwaysKnown.add(state.photometry.campaign.target);
  }
  return resolveDiscoveredCatalogIds(catalog, {
    coreId: cid,
    observatoryTier: currentObservatoryTier(state.evolution),
    surveySteps: state.survey_journal.length + sampledTargets.size,
    alwaysKnownIds: alwaysKnown,
  });
}

const coreIdOf = (state: SimulationState): string => state.core_node_id ?? 'A';
function coreStarOf(state: SimulationState) {
  const cat = publicCatalog(state);
  const cid = coreIdOf(state);
  return cat.find(s => s.catalog_id === cid) ?? cat[0]!;
}

export function realToSimSeconds(realSeconds: number): number {
  if (!Number.isFinite(realSeconds) || realSeconds < 0 || !Number.isSafeInteger(Math.ceil(realSeconds * KAPPA_T * 1000))) {
    throw new SimError('TIME_OUT_OF_RANGE', 422);
  }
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

/** Isolated 4-ly M1 protocol demonstration fixture. */
export function createSimulation(options: SimulationOptions = {}): SimulationState {
  const context = seatContextSchema.parse(options.context ?? DEV_CONTEXT);
  const expiry = realToSimSeconds(86400);
  return stateSchema.parse({
    snapshot_version: 12,
    evolution: createEvolution(0, options.evolution),
    context,
    t_real_s: 0,
    t_sim_ms: 0,
    view_version: 0,
    next_seq: 0,
    hazards: null,
    defense_policy: { auto_deflect: false, auto_detach_overload: false },
    branch: options.branch ?? 'success',
    authorization_delay_real_s: options.authorization_delay_real_s ?? 0,
    timeout_real_s: options.timeout_real_s ?? 2760,
    mode: 'reference',
    expeditions: [],
    events: [],
    nodes: [{ node_id: 'A', last_confirmed_status: 'confirmed', t_source_sim_s: 0, t_arrive_sim_s: 0 }],
    links: [
      { from_node_id: 'A', to_node_id: 'B', available: true, t_source_sim_s: 0, t_arrive_sim_s: 0, valid_until_sim_s: expiry },
      { from_node_id: 'B', to_node_id: 'A', available: true, t_source_sim_s: 0, t_arrive_sim_s: 0, valid_until_sim_s: expiry },
    ],
    coordination: {},
    requests: [],
    seen_reports: [],
    receipts: {},
    diagnostics: [],
  });
}

/** Create a growing civilization with unified local engineering, auto power balance, and cosmic hazards. */
export function createCivilization(options: SimulationOptions & { seed?: string; humanReference?: boolean } = {}): SimulationState {
  const context = options.context ?? DEV_CONTEXT;
  const evolution = options.evolution;
  const seed = evolution?.growth?.seed ?? options.seed ?? `${context.epoch_id}:${context.seat_id}:${context.civ_gen}`;
  const start = options.humanReference ? undefined : sampleStartingDevelopment(seed);

  const state = createSimulation({
    ...options,
    context,
    evolution: {
      dynamic_sdi: evolution?.inputs?.sdi_fraction === undefined,
      ...evolution,
      inputs: { ...(start && { k_value: start.k }), ...evolution?.inputs },
      initial_points: evolution?.initial_points ?? start?.points,
      growth: { seed, ...evolution?.growth },
    },
  });

  state.mode = 'frontier';
  state.defense_policy = { auto_deflect: true, auto_detach_overload: true };
  state.species = createSpecies(context, seed, options.humanReference);
  state.nodes[0]!.founding_species_id = state.species.species_id;
  state.freight_draws = {};
  if (start) state.evolution.birth_k = state.evolution.inputs.k_value;

  const env = options.environment ?? (options.humanReference ? SOLAR_ANALOG_ENV : sampleGalacticEnvironment(seed, options.birthZone));
  state.sector_env = env;
  if (options.catalogMode === 'sector') {
    state.custom_catalog = sampleSectorCatalog(seed, env);
  }

  state.beacon = createBeacon(seed, env);
  state.observation = createObservation(seed);
  state.photometry = { campaign: null, samples: [], pending: [] };
  state.evolution.habitat = commandHabitat(state.species, coreIdOf(state), seed, env.spectral_type, env.age_gyr);

  const enableHazards = options.hazards ?? options.instability !== false;
  if (enableHazards) {
    state.hazards = createHazards(seed, env, publicCatalog(state), state.t_sim_ms);
  }
  if (options.instability !== false && state.evolution.stability) {
    state.instability = createInstability(seed, 0, state.evolution.inputs.sdi_fraction);
    settleInstability(state);
  }
  return state;
}

function projectAutonomousBranches(state: SimulationState, nowMs: number): AutonomousBranchView[] {
  if (!state.species) return [];
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const seed = state.evolution.growth?.seed ?? 'reference';
  const speciationGens = activeCrisesConfig().sociology.speciation_generations;
  const nowSimS = nowMs / 1000;
  const out: AutonomousBranchView[] = [];
  for (const node of projectedNodes(state)) {
    if (node.node_id === cid || node.last_confirmed_status !== 'detached_autonomous') continue;
    const star = catalog.find(s => s.catalog_id === node.node_id);
    if (!star) continue;
    const dCore = cradleDistance(state, node.node_id);
    const coordDetach = state.coordination[node.node_id]?.t_decided_sim_s;
    // A detach order issued at core takes d_core / c to reach the remote colony before local isolation begins.
    const remoteDetachedAt =
      coordDetach !== undefined ? coordDetach + dCore * SIM_SECONDS_PER_YEAR : node.t_source_sim_s;
    // Causal light-cone observation time: no FTL telemetry from detached colonies (round-trip 2*d_core/c horizon).
    const observedSimS = Math.max(remoteDetachedAt, nowSimS - dCore * SIM_SECONDS_PER_YEAR);
    out.push(
      evaluateAutonomousBranch(
        state.species,
        node.node_id,
        remoteDetachedAt,
        observedSimS,
        star.spectral_type,
        seed,
        state.evolution.inputs.k_value,
        speciationGens,
      ),
    );
  }
  return out;
}

function autonomousBranchWaveSources(state: SimulationState): WaveSource[] {
  if (!state.species) return [];
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const branches = projectAutonomousBranches(state, state.evolution.halted_sim_ms ?? state.t_sim_ms);
  const sources: WaveSource[] = [];
  for (const br of branches) {
    if (br.node_id === cid) continue;
    const star = catalog.find(s => s.catalog_id === br.node_id);
    if (!star) continue;
    sources.push({
      source_id: `branch:${br.node_id}`,
      band: 'radio',
      messenger: 'em',
      local_pos_vec3: star.local_pos_vec3,
      start_sim_s: br.detached_at_sim_s + 20 * SIM_SECONDS_PER_YEAR,
      end_sim_s: null,
      pre_epoch: false,
      source_strength: 0.025,
      extinction_per_ly: 0.0002,
      em_stealth_at_emission: 1,
      phenomenon_edition: {
        revision: 0,
        name: br.diverged
          ? { 'zh-CN': `分化自治文明 · ${star.label}`, en: `Speciated Autonomous Branch · ${star.label}` }
          : { 'zh-CN': `独立自治殖民地 · ${star.label}`, en: `Autonomous Colony · ${star.label}` },
        description: br.diverged
          ? {
              'zh-CN': `已隔绝演化 ${br.generations_elapsed.toFixed(0)} 代并完成环境分化（适应温区 ${br.adapted_temp_k} K，估测能级 K ${br.estimated_k.toFixed(2)}）。`,
              en: `Isolated for ${br.generations_elapsed.toFixed(0)} generations and speciated (adapted ${br.adapted_temp_k} K, est. K ${br.estimated_k.toFixed(2)}).`,
            }
          : {
              'zh-CN': `距母星光锥隔绝 ${br.observed_isolated_years.toFixed(0)} 年，正在独立演化中（${br.generations_elapsed.toFixed(1)} 代）。`,
              en: `Light-cone isolated for ${br.observed_isolated_years.toFixed(0)} yr (${br.generations_elapsed.toFixed(1)} generations).`,
            },
      },
    });
  }
  return sources;
}

function supernovaPrecursorWaveSources(state: SimulationState): WaveSource[] {
  if (!state.hazards || !activeHazardsConfig().supernova.enabled) return [];
  const sources: WaveSource[] = [];
  for (const burst of state.hazards.supernovae) {
    if (burst.burst_kind === 'grb') continue;
    const shockBreakoutSimS = burst.emit_sim_ms / 1000;
    // Pre-supernova late silicon-burning & core-collapse thermal neutrino burst precedes envelope shock breakout,
    // giving Tier 3+ neutrino observatories causal SNEWS early warning before the ionizing blast wave arrives.
    const precursorStartS = Math.max(0, shockBreakoutSimS - 2.0 * SIM_SECONDS_PER_YEAR);
    const precursorEndS = Math.max(precursorStartS + 0.1 * SIM_SECONDS_PER_YEAR, shockBreakoutSimS + 0.5 * SIM_SECONDS_PER_YEAR);
    sources.push({
      source_id: `precursor:${burst.event_id}`,
      band: 'neutrino',
      messenger: 'neutrino',
      local_pos_vec3: burst.xyz,
      start_sim_s: precursorStartS,
      end_sim_s: precursorEndS,
      pre_epoch: false,
      source_strength: 0.045,
      extinction_per_ly: 0,
      em_stealth_at_emission: 1,
      phenomenon_edition: {
        revision: 0,
        name: { 'zh-CN': '核心坍缩超新星中微子前锋', en: 'Core-Collapse Supernova Neutrino Precursor' },
        description: {
          'zh-CN': '近邻大质量前身星硅燃烧终末与核心坍缩释放的强中微子暴，预示高能电离冲击波即将沿光锥抵达。',
          en: 'Intense core-collapse neutrino burst escaping ahead of stellar envelope shock breakout, warning of an imminent ionizing blast.',
        },
      },
    });
  }
  return sources;
}

function currentWavefronts(state: SimulationState) {
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const nodes = projectedNodes(state);
  const syncedIds = new Set(nodes.filter(n => n.last_confirmed_status === 'confirmed').map(n => n.node_id));
  const remotes = state.nodes
    .filter(n => n.node_id !== cid && n.last_confirmed_status !== 'destroyed')
    .flatMap(node => {
      const star = catalog.find(entry => entry.catalog_id === node.node_id);
      return star
        ? [{ star, t_joined_source_sim_s: node.t_source_sim_s, synchronized: syncedIds.has(node.node_id) }]
        : [];
    });
  return projectWavefronts(state.observation, state.evolution, state.t_sim_ms, coreStarOf(state), remotes, {
    echoLocks: state.beacon?.echo_locks,
    extraSources: [
      ...neighborWaveSources(state.beacon),
      ...(state.beacon?.peer_sources ?? []),
      ...phenomenaWaveSources(),
      ...autonomousBranchWaveSources(state),
      ...supernovaPrecursorWaveSources(state),
    ],
    extraExtinctionPerLy: activeExtinctionDelta(state.hazards, state.t_sim_ms),
  });
}

function applyDefenseAutopilot(state: SimulationState): boolean {
  if (state.extinction.extinct) return false;
  let changed = false;

  if (state.defense_policy.auto_deflect && state.hazards) {
    if (detectImpactIfDue(state.hazards, state.evolution, state.t_sim_ms, true)) {
      changed = true;
    }
  }

  if (state.defense_policy.auto_detach_overload) {
    const threshold = activeMechanics().stability.auto_detach_sdi_threshold;
    const sdi = projectStability(state.evolution, confirmedStarCount(state)).sdi_total;
    if (sdi >= threshold) {
      const cid = coreIdOf(state);
      const outer = activeNodes(state)
        .filter(n => n.node_id !== cid)
        .sort((a, b) => cradleDistance(state, b.node_id) - cradleDistance(state, a.node_id))[0];
      if (outer) {
        const now = state.t_sim_ms / 1000;
        const arrival = dueMs(now + cradleDistance(state, outer.node_id) * SIM_SECONDS_PER_YEAR);
        state.coordination[outer.node_id] = { mode: 'detached', t_decided_sim_s: now };
        enqueue(state, { kind: 'node_detach', due_sim_ms: arrival, phase_rank: 0, request_id: `auto:detach:${state.t_sim_ms}` });
        settleNetworkEvolution(state, state.t_sim_ms);
        settleInstability(state);
        unlockAchievement(state.beacon, 'steady_survivor', now);
        state.diagnostics.push({ kind: 'auto_detach_outer_node', t_sim_s: now });
        changed = true;
      }
    }
  }

  return changed;
}

export function acceptCommand(
  state: SimulationState,
  raw: SeatCommandEnvelope,
  surveyRelease = LAUNCH_SURVEY,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
  phenomenaRelease: PhenomenaRelease = LAUNCH_PHENOMENA,
  crisesRelease: CrisesRelease = LAUNCH_CRISES,
): CommandResult {
  return withRuntimeConfig(
    { mechanics, hazards: hazardsRelease, phenomena: phenomenaRelease, crises: crisesRelease },
    () => acceptCommandInternal(state, raw, surveyRelease),
  );
}

function acceptCommandInternal(
  state: SimulationState,
  raw: SeatCommandEnvelope,
  surveyRelease = LAUNCH_SURVEY,
): CommandResult {
  const parsed = seatCommandSchema.safeParse(raw);
  if (!parsed.success) throw new SimError('INVALID_COMMAND', 400);
  const command = parsed.data;
  if (
    command.epoch_id !== state.context.epoch_id ||
    command.seat_id !== state.context.seat_id ||
    command.civ_gen !== state.context.civ_gen
  ) {
    throw new SimError('SEAT_CONTEXT_MISMATCH', 403);
  }

  const isBuildOrCapability =
    command.action.type === 'enqueue_construction' ||
    command.action.type === 'remove_construction' ||
    command.action.type === 'build_dyson_batch' ||
    command.action.type === 'decommission_dyson_batch' ||
    command.action.type === 'invest_capability';
  const scope = isBuildOrCapability
    ? 'ALLOW_AGENT_TECH_ALLOC'
    : command.action.type === 'set_defense_policy'
      ? 'CONFIGURE_REFLEX'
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
    if (applyDefenseAutopilot(state)) {
      state.view_version++;
      result = { ...result, view_version: state.view_version };
    }
    state.receipts[key] = { fingerprint, result: structuredClone(result) };
    return result;
  };

  if (command.action.type === 'abandon_node') return recordAccepted(abandonNode(state, command));
  if (command.action.type === 'set_node_coordination') return recordAccepted(coordinateNode(state, command));
  if (command.action.type === 'dispatch_expedition') return recordAccepted(dispatchExpedition(state, command));

  if (command.action.type === 'analyze_survey') {
    analyzeSurvey(state, command.action.node_id, command.action.site, surveyRelease, command.action.survey_revision);
    if (state.survey_journal.at(-1)?.edition?.ancient_ruin) {
      unlockAchievement(state.beacon, 'cross_generation_echo', state.t_sim_ms / 1000);
    }
  } else if (command.action.type === 'deflect_impact') {
    deflectImpact(state.hazards, state.evolution, state.t_sim_ms, command.action.event_id, false);
  } else if (command.action.type === 'set_defense_policy') {
    if (command.action.auto_deflect !== undefined) state.defense_policy.auto_deflect = command.action.auto_deflect;
    if (command.action.auto_detach_overload !== undefined) state.defense_policy.auto_detach_overload = command.action.auto_detach_overload;
  } else if (command.action.type === 'commit_blackout_wager') {
    commitBlackoutWager(state, command.action.exp_id, command.action.choice);
    detectImpactIfDue(state.hazards, state.evolution, state.t_sim_ms, state.defense_policy.auto_deflect);
    settleInstability(state);
  } else if (command.action.type === 'observe_star') {
    const { type: _, ...plan } = command.action;
    startPhotometry(state, publicCatalog(state), plan);
  } else if (command.action.type === 'stop_photometry') {
    stopPhotometry(state);
  } else if (command.action.type === 'classify_photometry_target') {
    classifyPhotometryTarget(
      state,
      publicCatalog(state),
      command.action.target,
      command.action.classification,
      confirmedStarCount(state),
    );
    detectImpactIfDue(state.hazards, state.evolution, state.t_sim_ms, state.defense_policy.auto_deflect);
    settleInstability(state);
  } else if (command.action.type === 'send_beacon_ping') {
    if (!state.beacon) throw new SimError('BEACON_UNAVAILABLE', 409);
    sendBeaconPing(
      state.beacon,
      state.evolution,
      coreStarOf(state).local_pos_vec3,
      [
        ...(state.observation?.sources ?? []),
        ...(state.beacon.peer_sources ?? []),
        ...phenomenaWaveSources(),
        ...autonomousBranchWaveSources(state),
      ],
      state.t_sim_ms,
      command.action.local_dir_vec3,
      command.action.message,
      { catalog: publicCatalog(state), seed: state.evolution.growth?.seed },
    );
  } else {
    // Atomic evolution mutation
    const evolution = structuredClone(state.evolution);
    const stars = confirmedStarCount(state);
    if (command.action.type === 'build_dyson_batch') {
      const host = coreStarOf(state);
      enqueueDyson(
        evolution,
        { host: host.catalog_id, spectral_type: host.spectral_type, plan: command.action.plan, replace_index: command.action.replace_index },
        state.t_sim_ms,
        stars,
      );
    } else if (command.action.type === 'decommission_dyson_batch') {
      decommissionDyson(evolution, coreStarOf(state).catalog_id, command.action.batch_index, state.t_sim_ms, stars);
    } else if (command.action.type === 'enqueue_construction') {
      enqueueConstruction(evolution, command.action.dimension, command.action.unit_mass_t, state.t_sim_ms, stars);
    } else if (command.action.type === 'remove_construction') {
      removeConstruction(evolution, command.action.queue_index, state.t_sim_ms, stars);
    } else if (command.action.type === 'invest_capability') {
      investCapability(evolution, command.action.capability, command.action.points, state.t_sim_ms, stars);
    }
    state.evolution = evolution;
    detectImpactIfDue(state.hazards, state.evolution, state.t_sim_ms, state.defense_policy.auto_deflect);
    settleInstability(state);
  }

  state.view_version++;
  return recordAccepted({ command_id: command.command_id, accepted: true, view_version: state.view_version });
}

function commitBlackoutWager(
  state: SimulationState,
  expId: string,
  choice: 'defense_reserve' | 'blind_resupply',
): void {
  if (state.mode !== 'frontier') throw new SimError('BLACKOUT_WAGER_UNAVAILABLE', 409);
  const expedition = state.expeditions.find(({ route }) => route.exp_id === expId);
  if (
    !expedition ||
    (expedition.route.status !== 'in_flight' && expedition.route.status !== 'awaiting_receipt')
  ) {
    throw new SimError('EXPEDITION_NOT_IN_BLACKOUT', 409);
  }
  if (expedition.route.blackout_wager) {
    throw new SimError('BLACKOUT_WAGER_ALREADY_COMMITTED', 409);
  }
  const committed_t = choice === 'defense_reserve' ? 8 : 12;
  const stockBefore = homeFreight(state.evolution, state.t_sim_ms).stock;
  if (stockBefore + 1e-9 < committed_t) {
    throw new SimError('INSUFFICIENT_FREIGHT', 409);
  }
  const nowSimS = state.t_sim_ms / 1000;
  let delivered_t: number | undefined;
  let deliver_due_sim_s: number | undefined;
  if (choice === 'blind_resupply') {
    // Mass conservation & sublight kinematics: 12 t gross launch mass = 6 t sublight propellant/braking + 6 t dry cargo.
    delivered_t = 6;
    const flightS = Math.max(
      SIM_SECONDS_PER_YEAR,
      expedition.route.eta_sim_s - expedition.route.t_launch_sim_s,
    );
    const returnOneWayS = cradleDistance(state, expedition.route.target_node_id) * SIM_SECONDS_PER_YEAR;
    deliver_due_sim_s = nowSimS + flightS + returnOneWayS;
    dueMs(deliver_due_sim_s);
  }
  commitHomeFreight(state.evolution, state.t_sim_ms);
  state.evolution.home_freight.stock = Math.max(0, state.evolution.home_freight.stock - committed_t);
  if (choice === 'defense_reserve') {
    state.evolution.defense_magazine_t = (state.evolution.defense_magazine_t ?? 0) + committed_t;
  }
  settleEvolution(state.evolution, state.t_sim_ms, confirmedStarCount(state));
  expedition.route.blackout_wager = {
    choice,
    committed_t,
    ...(delivered_t !== undefined && { delivered_t }),
    ...(deliver_due_sim_s !== undefined && { deliver_due_sim_s }),
    decided_sim_s: nowSimS,
    stock_at_decision_t: Number(stockBefore.toFixed(2)),
    resolved_outcome: 'pending',
  };
  if (choice === 'blind_resupply' && deliver_due_sim_s !== undefined) {
    enqueue(state, {
      kind: 'resupply_delivery',
      due_sim_ms: dueMs(deliver_due_sim_s),
      phase_rank: 2,
      request_id: expId,
    });
  }
}

function resolveExpeditionBlackoutWager(
  state: SimulationState,
  expedition: ExpeditionState,
  arrivedMs: number,
): void {
  const wager = expedition.route.blackout_wager;
  if (!wager || wager.resolved_outcome !== 'pending') return;
  wager.resolved_sim_s = arrivedMs / 1000;

  if (wager.choice === 'defense_reserve') {
    // 100% mass-conserving: unused interceptor warheads remain stored in defense_magazine_t (no conjured points or vanished mass).
    wager.resolved_outcome = 'defense_shielded';
    return;
  }

  if (expedition.outcome === 'success') {
    // Cargo pod is still in sublight flight until `deliver_due_sim_s`; no FTL teleportation or conjured points at receipt time.
    wager.resolved_outcome = 'colony_boosted';
  } else if (expedition.outcome === 'incomplete' || expedition.outcome === 'station_failed') {
    // Never retroactively alter past remote construction progress; in-flight cargo pod stages at destination on sublight arrival.
    wager.resolved_outcome = 'followup_staged';
  } else {
    wager.resolved_outcome = 'wasted_on_lost_ship';
  }
}

function dispatchExpedition(state: SimulationState, command: SeatCommandEnvelope): CommandResult {
  if (command.action.type !== 'dispatch_expedition') throw new SimError('INVALID_COMMAND', 400);
  if (state.mode === 'frontier' && state.evolution.n_worlds < 2) {
    throw new SimError('EXPEDITION_LOCKED', 409);
  }
  if (state.mode === 'reference' && state.expeditions.length) {
    throw new SimError('SCENARIO_ALREADY_STARTED', 409, 'The M1 fixture accepts one expedition; start a new isolated fixture to replay.');
  }

  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const targetId = command.action.target_node_id;
  const target = catalog.find(star => star.catalog_id === targetId);
  if (!target || target.catalog_id === cid) throw new SimError('INVALID_TARGET', 422);
  if (state.mode === 'frontier' && state.custom_catalog && !discoveredStarIds(state).has(targetId)) {
    throw new SimError('TARGET_UNDISCOVERED', 409);
  }

  const targetAttempts = state.expeditions.filter(({ route }) => route.target_node_id === targetId);
  if (state.nodes.some(node => node.node_id === targetId) || targetAttempts.some(({ route }) => !permitsFollowup(route.status))) {
    throw new SimError('TARGET_ALREADY_VISITED', 409);
  }

  const core = coreStarOf(state);
  const syncedNodes = activeNodes(state);
  const requestedPayload = command.action.payload_t;
  if (requestedPayload !== undefined && !state.freight_draws) throw new SimError('FREIGHT_UNAVAILABLE', 409);

  const expCfg = activeMechanics().expedition;
  const resolveOriginTier = (originId: string) =>
    resolvePropulsionTier(
      state.evolution.capability_points.space,
      state.evolution.capability_points.energy,
      activeMechanics().propulsion,
      swarmPowerWAtHost(state.evolution, originId),
    );
  const freight =
    state.freight_draws &&
    freightRoute(
      catalog,
      target,
      syncedNodes,
      state.freight_draws,
      state.t_sim_ms / 1000,
      homeFreight(state.evolution, state.t_sim_ms).stock,
      {
        requestedPayload,
        remainders: state.freight_remainders,
        coreId: cid,
        stationCapacityT: expCfg.freight_capacity_t,
        freightPerYear: expCfg.freight_t_per_year,
        resolveOriginTier,
      },
    );

  if (freight && (freight.load.shortage > 0 || freight.load.payload <= 0)) {
    throw new SimError('INSUFFICIENT_FREIGHT', 409);
  }

  const origin = freight?.origin ?? nearestExpeditionOrigin(catalog, target, syncedNodes.map(node => node.node_id))!;
  const propulsionTier = freight?.tier ?? resolveOriginTier(origin.catalog_id);
  const timing = freight?.timing ?? expeditionTiming(core, origin, target, propulsionTier.speed_c);
  const returnTime = timing.returnDistanceLy * SIM_SECONDS_PER_YEAR;
  const start = state.t_sim_ms / 1000;
  const launch = start + timing.commandYears * SIM_SECONDS_PER_YEAR;
  const arrivalSim = launch + timing.flightYears * SIM_SECONDS_PER_YEAR;
  const sent = start + realToSimSeconds(state.authorization_delay_real_s);
  const authSim = sent + returnTime;
  const timeoutSim =
    target.catalog_id === 'B' && cid === 'A' && !state.custom_catalog
      ? start + realToSimSeconds(state.timeout_real_s)
      : arrivalSim + returnTime + 2 * SIM_SECONDS_PER_YEAR;
  for (const t of [launch, arrivalSim, authSim, timeoutSim, Math.max(arrivalSim, authSim) + returnTime]) dueMs(t);

  const request_id = command.command_id;
  const gmcMult = gmcErosionMultiplier(
    activeExtinctionDelta(state.hazards, state.t_sim_ms),
    activeMechanics().propulsion.gmc_erosion_sensitivity,
  );
  const shipLossMult = propulsionTier.ism_erosion_mult * gmcMult;
  const sample =
    state.mode === 'frontier'
      ? sampleExpedition(
          state.evolution.growth!.seed,
          origin.catalog_id,
          targetId,
          targetAttempts.length + 1,
          timing.distanceLy,
          expeditionSupport(
            origin.catalog_id === cid ? productivity(state.evolution).total : 1,
            freight?.load.payload,
            origin.catalog_id === cid ? state.evolution.capability_points.industry : 0,
            expCfg.reference_payload_t,
          ),
          knownStationProgress(targetAttempts.map(item => item.route)),
          state.evolution.capability_points.space,
          shipLossMult,
        )
      : { outcome: 'success' as const, progress: undefined };

  if (state.freight_draws && freight) {
    state.freight_draws[origin.catalog_id] = start;
    if (origin.catalog_id === cid) {
      commitHomeFreight(state.evolution, state.t_sim_ms);
      state.evolution.home_freight.stock = freight.load.remainder;
    } else {
      (state.freight_remainders ??= {})[origin.catalog_id] = freight.load.remainder;
    }
  }

  state.expeditions.push({
    authorized: false,
    arrived: false,
    joined: false,
    outcome: sample.outcome,
    result_progress: sample.progress,
    route: {
      exp_id: request_id,
      target_node_id: target.catalog_id,
      ...(freight && { payload_t: freight.load.payload }),
      t_launch_sim_s: launch,
      eta_sim_s: arrivalSim,
      status: launch > start ? 'scheduled' : 'in_flight',
      origin_local_pos_vec3: origin.local_pos_vec3,
      target_local_pos_vec3: target.local_pos_vec3,
      speed_c: propulsionTier.speed_c,
    },
  });

  state.view_version++;
  state.requests.push({
    request_id,
    intent: 'join',
    t_created_sim_s: start,
    t_sent_sim_s: sent,
    status: 'pending',
    target_node_id: target.catalog_id,
  });

  if (launch > start) enqueue(state, { kind: 'expedition_launch', due_sim_ms: dueMs(launch), phase_rank: 0, request_id });
  enqueue(state, { kind: 'authorization', due_sim_ms: dueMs(authSim), phase_rank: 0, request_id });
  enqueue(state, { kind: 'expedition_arrival', due_sim_ms: dueMs(arrivalSim), phase_rank: 1, request_id });
  enqueue(state, { kind: 'timeout', due_sim_ms: dueMs(timeoutSim), phase_rank: 3, request_id });

  return { command_id: command.command_id, accepted: true, exp_id: command.command_id, view_version: state.view_version };
}

function abandonNode(state: SimulationState, command: SeatCommandEnvelope): CommandResult {
  if (command.action.type !== 'abandon_node') throw new SimError('INVALID_COMMAND', 400);
  if (state.mode === 'reference') throw new SimError('ABANDON_UNAVAILABLE', 409);
  const nodeId = command.action.node_id;
  const node = state.nodes.find(n => n.node_id === nodeId);
  if (!node || nodeId === coreIdOf(state) || node.last_confirmed_status === 'destroyed') {
    throw new SimError('INVALID_NODE', 422);
  }
  const now = state.t_sim_ms / 1000;
  const oneWay = cradleDistance(state, nodeId) * SIM_SECONDS_PER_YEAR;
  const localArrival = dueMs(now + oneWay);
  dueMs(now + 2 * oneWay);
  state.coordination[nodeId] = { mode: 'detached', t_decided_sim_s: now };
  for (const req of state.requests) {
    if (req.target_node_id === nodeId && req.status === 'pending') req.status = 'timeout';
  }
  enqueue(state, { kind: 'node_abandon', due_sim_ms: localArrival, phase_rank: 0, request_id: command.command_id, access_node: nodeId });
  state.view_version++;
  if (settleNetworkEvolution(state, state.t_sim_ms)) state.view_version++;
  settleInstability(state);
  return { command_id: command.command_id, accepted: true, view_version: state.view_version };
}

function coordinateNode(state: SimulationState, command: SeatCommandEnvelope): CommandResult {
  if (command.action.type !== 'set_node_coordination') throw new SimError('INVALID_COMMAND', 400);
  const action = command.action;
  const cid = coreIdOf(state);
  const node = state.nodes.find(candidate => candidate.node_id === action.node_id);
  if (!node || node.node_id === cid || node.last_confirmed_status === 'destroyed') {
    throw new SimError('INVALID_NODE', 422);
  }
  const now = state.t_sim_ms / 1000;
  const oneWay = cradleDistance(state, node.node_id) * SIM_SECONDS_PER_YEAR;
  const localArrival = now + oneWay;
  const timeout = now + 2 * oneWay + 2 * SIM_SECONDS_PER_YEAR;
  dueMs(timeout);

  const locallyDetached =
    state.coordination[node.node_id]?.mode === 'detached' ||
    state.coordination[node.node_id]?.mode === 'sync_pending';
  const effectiveStatus =
    node.last_confirmed_status === 'confirmed' && locallyDetached
      ? 'detached_autonomous'
      : node.last_confirmed_status;

  if (action.mode === 'detach_outer_node') {
    if (effectiveStatus !== 'confirmed') throw new SimError('NODE_NOT_SYNCHRONIZED', 409);
    state.coordination[node.node_id] = { mode: 'detached', t_decided_sim_s: now };
    enqueue(state, { kind: 'node_detach', due_sim_ms: dueMs(localArrival), phase_rank: 0, request_id: command.command_id });
  } else {
    if (effectiveStatus !== 'detached_autonomous') throw new SimError('NODE_NOT_DETACHED', 409);
    if (state.requests.some(request => request.target_node_id === node.node_id && request.status === 'pending')) {
      throw new SimError('COORDINATION_PENDING', 409);
    }
    state.coordination[node.node_id] = { mode: 'sync_pending', t_decided_sim_s: now, request_id: command.command_id };
    state.requests.push({
      request_id: command.command_id,
      intent: 'join',
      t_created_sim_s: now,
      t_sent_sim_s: now,
      status: 'pending',
      target_node_id: node.node_id,
    });
    enqueue(state, { kind: 'node_sync', due_sim_ms: dueMs(localArrival), phase_rank: 0, request_id: command.command_id });
    enqueue(state, { kind: 'timeout', due_sim_ms: dueMs(timeout), phase_rank: 3, request_id: command.command_id });
  }
  state.view_version++;
  if (settleNetworkEvolution(state, state.t_sim_ms)) state.view_version++;
  settleInstability(state);
  return { command_id: command.command_id, accepted: true, view_version: state.view_version };
}

function settleExpedition(
  state: SimulationState,
  expedition: ExpeditionState,
  simSeconds: number,
  eventKind: 'authorization' | 'expedition_arrival',
): void {
  if (!expedition.arrived || expedition.joined || state.branch === 'unavailable') return;
  if (expedition.outcome === 'ship_lost' ? eventKind !== 'expedition_arrival' : !expedition.authorized) return;
  const { target_node_id: node_id, exp_id: request_id } = expedition.route;
  const due_sim_ms = dueMs(simSeconds + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR);
  if (expedition.outcome && expedition.outcome !== 'success') {
    state.diagnostics.push({ kind: expedition.outcome, t_sim_s: simSeconds });
    if (state.branch === 'success') enqueue(state, { kind: 'failure_receipt', due_sim_ms, phase_rank: 2, request_id });
    return;
  }
  expedition.joined = true;
  state.diagnostics.push({ kind: 'local_join', t_sim_s: simSeconds });
  if (state.branch === 'success') {
    enqueue(state, {
      kind: 'receipt',
      due_sim_ms,
      phase_rank: 2,
      report: { event_id: `${node_id}:join:1`, node_id, request_id, t_source_sim_s: simSeconds, status: 'confirmed' },
    });
  }
}

/** Test/worker adapter for an already causal report; never exposed on a client API. */
export function scheduleNodeReport(
  state: SimulationState,
  report: z.infer<typeof reportSchema> & { node_id?: string; t_arrive_sim_s: number },
): void {
  const { t_arrive_sim_s, node_id = 'B', ...sample } = report;
  if (node_id === coreIdOf(state) || !publicCatalog(state).some(star => star.catalog_id === node_id)) {
    throw new SimError('INVALID_NODE', 422);
  }
  if (t_arrive_sim_s < sample.t_source_sim_s + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR) {
    throw new SimError('NON_CAUSAL_REPORT', 422);
  }
  enqueue(state, { kind: 'receipt', due_sim_ms: dueMs(t_arrive_sim_s), phase_rank: 2, report: { ...sample, node_id } });
}

/** Test/worker adapter for deep-sky emission sources. */
export function scheduleWaveSource(state: SimulationState, source: z.input<typeof waveSourceSchema>, replaceAll = false): void {
  const parsed = waveSourceSchema.parse(source);
  state.observation ??= { sources: [] };
  if (replaceAll) state.observation.sources = [parsed];
  else state.observation.sources = [...state.observation.sources.filter(s => s.source_id !== parsed.source_id), parsed];
}

/** Test/worker adapter for deterministic cosmic hazard scheduling. */
export function scheduleHazardEvent(
  state: SimulationState,
  event:
    | { kind: 'impact'; impact_sim_s: number }
    | { kind: 'storm'; due_sim_s: number }
    | {
        kind: 'supernova';
        event_id: string;
        xyz: [number, number, number];
        emit_sim_s: number;
        d_ref_ly?: number;
        is_beamed?: boolean;
        jet_dir?: [number, number, number];
      },
): void {
  const env = state.sector_env ?? SOLAR_ANALOG_ENV;
  state.hazards ??= createHazards(state.evolution.growth?.seed ?? 'hazard-test', env, publicCatalog(state), state.t_sim_ms);
  if (event.kind === 'impact') {
    state.hazards.sequence++;
    state.hazards.impact_sim_ms = dueMs(event.impact_sim_s);
    state.hazards.detected_sim_ms = null;
    state.hazards.deflected = false;
    state.hazards.auto_deflected = false;
    detectImpactIfDue(state.hazards, state.evolution, state.t_sim_ms, state.defense_policy.auto_deflect);
  } else if (event.kind === 'storm') {
    state.hazards.next_storm_sim_ms = dueMs(event.due_sim_s);
  } else {
    state.hazards.supernovae.push({
      event_id: event.event_id,
      xyz: event.xyz,
      emit_sim_ms: dueMs(event.emit_sim_s),
      d_ref_ly: event.d_ref_ly ?? 22,
      is_beamed: event.is_beamed ?? false,
      jet_dir: event.jet_dir ?? [1, 0, 0],
      resolved_nodes: [],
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
  if (current && (current.last_confirmed_status === 'destroyed' || current.t_source_sim_s >= report.t_source_sim_s)) return;

  const next = {
    node_id,
    ...(state.species && report.status === 'confirmed' && { founding_species_id: state.species.species_id }),
    last_confirmed_status: report.status,
    t_source_sim_s: report.t_source_sim_s,
    t_arrive_sim_s: event.due_sim_ms / 1000,
  };
  if (current) Object.assign(current, next);
  else state.nodes.push(next);

  if (report.status === 'destroyed') {
    delete state.coordination[node_id];
    if (report.k_drop || report.sdi_pulse) {
      settleNetworkEvolution(state, event.due_sim_ms);
      const localLoss = node_id !== coreIdOf(state) ? 0 : (report.k_drop ?? 0);
      shockEvolution(state.evolution, event.due_sim_ms, localLoss, { pulse: report.sdi_pulse });
    }
  }

  if (report.status === 'confirmed') {
    const cid = coreIdOf(state);
    if (state.freight_draws && node_id !== cid) state.freight_draws[node_id] ??= next.t_arrive_sim_s;
    const local = state.coordination[node_id];
    const expedition = state.expeditions.find(
      ({ route }) => route.target_node_id === node_id && !permitsFollowup(route.status) && (!report.request_id || report.request_id === route.exp_id),
    );
    const request = state.requests.find(
      req => req.target_node_id === node_id && req.request_id === (report.request_id ?? expedition?.route.exp_id),
    );
    if (request && local?.mode === 'sync_pending' && local.request_id === request.request_id) {
      state.coordination[node_id] = { mode: 'synced', t_decided_sim_s: local.t_decided_sim_s, request_id: local.request_id };
    }
    if (request) request.status = 'confirmed';
    if (expedition) {
      expedition.route.status = 'confirmed';
      if (expedition.result_progress !== undefined) expedition.route.reported_progress = 1;
    }
    if (state.mode === 'frontier') {
      const timings = {
        available: true,
        t_source_sim_s: report.t_source_sim_s,
        t_arrive_sim_s: next.t_arrive_sim_s,
        valid_until_sim_s: next.t_arrive_sim_s + realToSimSeconds(86400),
      };
      for (const [from_node_id, to_node_id] of [[cid, node_id], [node_id, cid]] as const) {
        const link = state.links.find(l => l.from_node_id === from_node_id && l.to_node_id === to_node_id);
        if (link) Object.assign(link, timings);
        else state.links.push({ from_node_id, to_node_id, ...timings });
      }
      unlockAchievement(state.beacon, 'steady_survivor', next.t_arrive_sim_s);
      if (expedition?.route.blackout_wager?.resolved_outcome === 'pending') {
        settleNetworkEvolution(state, event.due_sim_ms);
        resolveExpeditionBlackoutWager(state, expedition, event.due_sim_ms);
      }
    }
  }
  state.view_version++;
}

function activeNodes(state: SimulationState) {
  return state.nodes.filter(
    node =>
      node.last_confirmed_status === 'confirmed' &&
      state.coordination[node.node_id]?.mode !== 'detached' &&
      state.coordination[node.node_id]?.mode !== 'sync_pending',
  );
}

function colonizedNodes(state: SimulationState) {
  return state.nodes.filter(
    node => node.last_confirmed_status === 'confirmed' || node.last_confirmed_status === 'detached_autonomous',
  );
}

function habitatAt(node: string, state: SimulationState) {
  if (state.evolution.habitat && state.species && state.evolution.growth) {
    const star = publicCatalog(state).find(s => s.catalog_id === node);
    return commandHabitat(state.species, node, state.evolution.growth.seed, star?.spectral_type ?? 'G');
  }
  return undefined;
}

/** If current core is destroyed while intact remote colonies survive, re-anchor to nearest survivor. */
function attemptCoreHandover(
  state: SimulationState,
  nowMs: number,
  sdiPulse = 0.18,
  doomedNodeIds?: ReadonlySet<string>,
): boolean {
  const recovery = activeHazardsConfig().recovery;
  if (!recovery.core_handover_enabled) return false;
  const cid = coreIdOf(state);
  const syncedSet = new Set(activeNodes(state).map(n => n.node_id));
  const survivors = colonizedNodes(state).filter(n => n.node_id !== cid && !doomedNodeIds?.has(n.node_id));
  if (!survivors.length) return false;
  survivors.sort(
    (a, b) => (syncedSet.has(a.node_id) ? 0 : 1) - (syncedSet.has(b.node_id) ? 0 : 1) || cradleDistance(state, a.node_id) - cradleDistance(state, b.node_id),
  );
  const newCore = survivors[0]!;
  const catalog = publicCatalog(state);
  const oldCoreStar = catalog.find(s => s.catalog_id === cid);
  const newCoreStar = catalog.find(s => s.catalog_id === newCore.node_id);
  const dOldToNew = oldCoreStar && newCoreStar ? starDistanceLy(oldCoreStar, newCoreStar) : 0;
  const nowSimS = nowMs / 1000;
  const oldCoreNode = state.nodes.find(n => n.node_id === cid);
  if (oldCoreNode) {
    oldCoreNode.last_confirmed_status = 'destroyed';
    oldCoreNode.t_source_sim_s = nowSimS;
    oldCoreNode.t_arrive_sim_s = nowSimS + dOldToNew * SIM_SECONDS_PER_YEAR;
  }
  const expCfg = activeMechanics().expedition;
  const newCoreAnchor = state.freight_draws?.[newCore.node_id] ?? newCore.t_arrive_sim_s;
  const localNewCoreStock = state.freight_draws
    ? stationFreightStock(
        nowSimS,
        newCoreAnchor,
        state.freight_remainders?.[newCore.node_id],
        expCfg.freight_capacity_t,
        expCfg.freight_t_per_year,
      )
    : 0;
  if (state.freight_draws) delete state.freight_draws[newCore.node_id];
  if (state.freight_remainders) delete state.freight_remainders[newCore.node_id];

  relocateCoreFacilities(
    state.evolution,
    newCore.node_id,
    nowMs,
    true,
    habitatAt(newCore.node_id, state),
    localNewCoreStock,
  );
  state.core_node_id = newCore.node_id;
  newCore.last_confirmed_status = 'confirmed';
  delete state.coordination[newCore.node_id];

  const rSync = stabilityNetwork(state.evolution, Math.max(1, activeNodes(state).length)).r_sync_ly;
  const expiry = nowSimS + realToSimSeconds(86400);
  for (const node of survivors) {
    if (node.node_id === newCore.node_id) continue;
    const peerStar = catalog.find(s => s.catalog_id === node.node_id);
    const dPeer = newCoreStar && peerStar ? starDistanceLy(newCoreStar, peerStar) : 0;
    const arrivePeerS = nowSimS + dPeer * SIM_SECONDS_PER_YEAR;
    const timings = { available: true, t_source_sim_s: nowSimS, t_arrive_sim_s: arrivePeerS, valid_until_sim_s: expiry + dPeer * SIM_SECONDS_PER_YEAR };
    for (const [from_node_id, to_node_id] of [[newCore.node_id, node.node_id], [node.node_id, newCore.node_id]] as const) {
      const link = state.links.find(l => l.from_node_id === from_node_id && l.to_node_id === to_node_id);
      if (link) Object.assign(link, timings);
      else state.links.push({ from_node_id, to_node_id, ...timings });
    }
    if (cradleDistance(state, node.node_id) > Math.max(0.20, rSync * 0.90)) {
      state.coordination[node.node_id] = { mode: 'detached', t_decided_sim_s: nowSimS };
    }
  }
  setCradleWorlds(state.evolution, 1, nowMs, confirmedStarCount(state), remoteSpan(state));
  settleNetworkEvolution(state, nowMs);
  shockEvolution(state.evolution, nowMs, recovery.core_handover_k_drop, { pulse: Math.min(recovery.core_handover_sdi_cap, sdiPulse) });
  if (state.instability) {
    state.instability.crisis_count++;
    state.instability.last_event = { kind: 'core_handover', t_sim_s: nowSimS, node_id: newCore.node_id };
  }
  unlockAchievement(state.beacon, 'steady_survivor', nowSimS);
  state.view_version++;
  return true;
}

function resolveSupernovaBurstAt(state: SimulationState, burst: SupernovaBurst, nowMs: number): boolean {
  const isGrb = burst.burst_kind === 'grb';
  const snCfg = activeHazardsConfig().supernova;
  const grbCfg = activeHazardsConfig().grb;
  const recovery = activeHazardsConfig().recovery;
  if (state.extinction.extinct) return false;
  if (isGrb ? !grbCfg.enabled : !snCfg.enabled) return false;
  const lethalFactor = isGrb ? grbCfg.lethal_r_persist_factor : snCfg.lethal_r_persist_factor;
  const remoteSdiPulse = isGrb ? grbCfg.remote_loss_sdi_pulse : snCfg.remote_loss_sdi_pulse;
  const eventKind = isGrb ? ('grb_wave' as const) : ('supernova_wave' as const);
  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const doomedAtNow = new Set<string>();
  const preSyncedIds = new Set(activeNodes(state).map(n => n.node_id));
  for (const cand of colonizedNodes(state)) {
    const cStar = catalog.find(s => s.catalog_id === cand.node_id);
    if (!cStar) continue;
    const { dist_ly: cDist, lambda_b4: cLambda } = b4FluenceAtNode(burst, cStar.local_pos_vec3);
    if (burst.emit_sim_ms + Math.ceil(cDist * YEAR_MS) > nowMs) continue;
    const cNetStars = preSyncedIds.has(cand.node_id) ? Math.max(1, preSyncedIds.size) : 1;
    if (stabilityNetwork(state.evolution, cNetStars).r_persist < lethalFactor * cLambda) {
      doomedAtNow.add(cand.node_id);
    }
  }
  let changed = false;
  for (const node of [...colonizedNodes(state)]) {
    if (burst.resolved_nodes.includes(node.node_id)) continue;
    const star = catalog.find(s => s.catalog_id === node.node_id);
    if (!star) continue;
    const { dist_ly, lambda_b4 } = b4FluenceAtNode(burst, star.local_pos_vec3);
    const arrMs = burst.emit_sim_ms + Math.ceil(dist_ly * YEAR_MS);
    if (arrMs > nowMs) continue;
    burst.resolved_nodes.push(node.node_id);
    const currentCoreId = coreIdOf(state);
    const syncedIds = new Set(activeNodes(state).map(n => n.node_id));
    const netStars = syncedIds.has(node.node_id) ? Math.max(1, syncedIds.size) : 1;
    const rPersistNode = stabilityNetwork(state.evolution, netStars).r_persist;
    if (rPersistNode >= lethalFactor * lambda_b4) {
      if (isGrb && node.node_id === currentCoreId && grbCfg.sdi_pulse_base > 0) {
        const pulse = grbCfg.sdi_pulse_base / capabilityMultiplier(state.evolution.capability_points.survival);
        shockEvolution(state.evolution, nowMs, 0, { pulse });
        if (state.hazards) {
          recordHazardEvent(state.hazards, {
            kind: 'grb_wave',
            t_sim_s: nowMs / 1000,
            node_id: node.node_id,
            sdi_added: Number((pulse * 100).toFixed(2)),
          });
        }
        changed = true;
      }
      continue;
    }
    if (state.hazards) recordHazardEvent(state.hazards, { kind: eventKind, t_sim_s: nowMs / 1000, node_id: node.node_id });
    if (node.node_id === currentCoreId) {
      if (!attemptCoreHandover(state, nowMs, recovery.core_handover_sdi_factor * lambda_b4, doomedAtNow)) {
        extinguish(state, 'Supernova_Blast');
        endSwarmAt(state.evolution, currentCoreId, nowMs / YEAR_MS);
        state.evolution.swarm.power = 0;
        return true;
      }
      changed = true;
    } else {
      const dCore = cradleDistance(state, node.node_id);
      const reportDue = dueMs(nowMs / 1000 + dCore * SIM_SECONDS_PER_YEAR);
      endSwarmAt(state.evolution, node.node_id, nowMs / YEAR_MS, reportDue / YEAR_MS);
      enqueue(state, {
        kind: 'receipt',
        due_sim_ms: reportDue,
        phase_rank: 2,
        report: {
          event_id: `b4loss:${burst.event_id}:${node.node_id}`,
          node_id: node.node_id,
          t_source_sim_s: nowMs / 1000,
          status: 'destroyed',
          sdi_pulse: remoteSdiPulse,
        },
      });
    }
  }
  return changed;
}

function cradleDistance(state: SimulationState, nodeId: string): number {
  const catalog = publicCatalog(state);
  const star = catalog.find(s => s.catalog_id === nodeId);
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
  haltEvolution(state.evolution, state.t_sim_ms);
  if (state.photometry) {
    state.photometry.campaign = null;
    state.photometry.pending = [];
  }
  state.extinction = { extinct: true, cause, t_extinct_sim_s: state.t_sim_ms / 1000 };
  state.view_version++;
}

function triggerDeepBunkerContinuity(state: SimulationState, now: number): void {
  const soc = activeCrisesConfig().sociology;
  const stars = confirmedStarCount(state);
  // Deep-bunker continuity prevents biological extinction once, but surface civilization suffers severe grid outage, depot loss, and k_drop.
  interruptHomeGrid(state.evolution, now, stars);
  commitHomeFreight(state.evolution, now);
  state.evolution.home_freight.stock = Number((state.evolution.home_freight.stock * 0.5).toFixed(4));
  const k_lost = shockEvolution(state.evolution, now, Math.max(0.08, soc.local_crisis_k_loss * 6), {
    sdiTarget: soc.heavy_shield_reset_sdi,
  });
  state.instability!.shield_used = true;
  state.instability!.crisis_count++;
  state.instability!.last_event = {
    kind: 'shield',
    t_sim_s: now / 1000,
    ...(k_lost > 0 ? { k_lost: Number(k_lost.toFixed(4)) } : {}),
  };
}

function hasHeavyDefenseShield(state: SimulationState): boolean {
  return state.evolution.home_facilities.planetary_defense.installed_t >= activeCrisesConfig().sociology.heavy_shield_min_defense_t;
}

function applyInternalCrisisTemplate(
  state: SimulationState,
  tpl: InternalCrisisTemplate,
  now: number,
  bypassConditions = false,
): boolean {
  const evolution = state.evolution;
  const stars = confirmedStarCount(state);
  const cid = coreIdOf(state);
  const sdiPct = projectStability(evolution, stars).sdi_total;
  if (!bypassConditions) {
    const c = tpl.conditions;
    const k = evolution.inputs.k_value;
    if (k < c.min_k || k > c.max_k) return false;
    if (sdiPct < c.min_sdi_percent) return false;
    if (evolution.n_worlds < c.min_worlds) return false;
    if (stars < c.min_stars) return false;
    if (evolution.capability_points.information < c.min_info_points) return false;
  }

  const orgProtect = capabilityMultiplier(evolution.capability_points.organization);
  if (tpl.effects.interrupt_grid) {
    interruptHomeGrid(evolution, now, stars, {
      baseRepairYears: tpl.effects.repair_years,
      requiredPartsT: tpl.effects.parts_required_t,
    });
  }
  const sdiPulse = tpl.effects.sdi_pulse / orgProtect;
  const kDrop = tpl.effects.k_drop / orgProtect;
  const k_lost =
    sdiPulse > 0 || kDrop > 0
      ? shockEvolution(evolution, now, kDrop, sdiPulse > 0 ? { pulse: sdiPulse } : undefined)
      : 0;

  let detachedNodeId: string | undefined;
  if (tpl.effects.detach_furthest_node) {
    const outer = activeNodes(state).filter(n => n.node_id !== cid);
    if (outer.length > 0) {
      outer.sort((a, b) => cradleDistance(state, b.node_id) - cradleDistance(state, a.node_id));
      const furthest = outer[0]!;
      detachedNodeId = furthest.node_id;
      state.coordination[furthest.node_id] = { mode: 'detached', t_decided_sim_s: now / 1000 };
      for (const req of state.requests) {
        if (req.target_node_id === furthest.node_id && req.status === 'pending') req.status = 'timeout';
      }
      settleNetworkEvolution(state, now);
    }
  }

  const rel = activeCrisesRelease();
  if (state.instability) {
    state.instability.crisis_count++;
    state.instability.last_event = {
      kind: 'custom_crisis',
      t_sim_s: now / 1000,
      ...(k_lost > 0 ? { k_lost: Number(k_lost.toFixed(4)) } : {}),
      ...(detachedNodeId ? { node_id: detachedNodeId } : { node_id: cid }),
      crisis_id: tpl.id,
      edition: {
        revision: rel.revision,
        name: tpl.name,
        description: tpl.description,
      },
    };
  }
  state.view_version++;
  return true;
}

function settleInstability(state: SimulationState, due?: InstabilityKind, dueCrisisId?: string): void {
  const hazard = state.instability;
  if (!hazard || state.extinction.extinct) return;
  const soc = activeCrisesConfig().sociology;
  const now = state.t_sim_ms;
  const evolution = state.evolution;
  const cid = coreIdOf(state);
  const raw = projectStability(evolution, confirmedStarCount(state)).sdi_raw / 100;

  if (raw < 1) hazard.collapse_armed = true;
  else if (hazard.collapse_armed) {
    hazard.collapse_armed = false;
    const outer = activeNodes(state).filter(node => node.node_id !== cid);
    if (outer.length) {
      for (const node of outer) {
        state.coordination[node.node_id] = { mode: 'detached', t_decided_sim_s: now / 1000 };
        for (const req of state.requests) {
          if (req.target_node_id === node.node_id && req.status === 'pending') req.status = 'timeout';
        }
      }
      settleNetworkEvolution(state, now);
      hazard.crisis_count++;
      hazard.last_event = { kind: 'secession', t_sim_s: now / 1000 };
      unlockAchievement(state.beacon, 'steady_survivor', now / 1000);
      state.view_version++;
    } else if (hasHeavyDefenseShield(state) && !hazard.shield_used) {
      triggerDeepBunkerContinuity(state, now);
      unlockAchievement(state.beacon, 'steady_survivor', now / 1000);
      state.view_version++;
    } else {
      extinguish(state, 'SDI_System_Collapse');
    }
  }

  if (state.extinction.extinct) return;
  if (due === 'fatal') {
    if (hasHeavyDefenseShield(state) && !hazard.shield_used) {
      triggerDeepBunkerContinuity(state, now);
      state.view_version++;
    } else {
      extinguish(state, 'ColdWar_SelfDestruct');
      return;
    }
  } else if (due === 'crisis') {
    consumeCrisis(hazard, now);
    const k_lost = shockEvolution(evolution, now, soc.local_crisis_k_loss);
    hazard.crisis_count++;
    hazard.last_event = { kind: 'local_crisis', t_sim_s: now / 1000, k_lost };
    state.view_version++;
    settleInstability(state);
    return;
  } else if (due === 'custom_crisis' && dueCrisisId) {
    const tpl = activeCrisesConfig().custom_crises.find(c => c.id === dueCrisisId);
    if (tpl) {
      rescheduleCustomCrisis(hazard, now, tpl.id, tpl.rate_per_1000yr, tpl.min_interval_years);
      if (applyInternalCrisisTemplate(state, tpl, now)) {
        settleInstability(state);
        return;
      }
    }
  }

  if (projectStability(evolution, confirmedStarCount(state)).sdi_raw < 100) hazard.collapse_armed = true;
  syncInstability(hazard, now, evolution.inputs.sdi_fraction);
}

export function advanceSimulation(
  state: SimulationState,
  absoluteRealS: number,
  shared?: SharedStarlight,
  onInterval?: (elapsedMs: number) => void,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
  phenomenaRelease: PhenomenaRelease = LAUNCH_PHENOMENA,
  crisesRelease: CrisesRelease = LAUNCH_CRISES,
): void {
  return withRuntimeConfig(
    { mechanics, hazards: hazardsRelease, phenomena: phenomenaRelease, crises: crisesRelease },
    () => advanceSimulationInternal(state, absoluteRealS, shared, onInterval),
  );
}

function advanceSimulationInternal(
  state: SimulationState,
  absoluteRealS: number,
  shared?: SharedStarlight,
  onInterval?: (elapsedMs: number) => void,
): void {
  const target = Math.floor(realToSimSeconds(absoluteRealS) * 1000);
  if (target < state.t_sim_ms) throw new SimError('TIME_REVERSAL', 422);

  while (true) {
    const extinct = state.extinction.extinct;
    const instability = nextInstability(extinct ? null : state.instability, state.t_sim_ms);
    const catalog = publicCatalog(state);
    const colCoords =
      !extinct && state.hazards
        ? colonizedNodes(state).flatMap(n => {
            const s = catalog.find(c => c.catalog_id === n.node_id);
            return s ? [{ id: n.node_id, xyz: s.local_pos_vec3 }] : [];
          })
        : [];
    const hazNext = !extinct ? nextHazardTime(state.hazards, state.evolution, state.t_sim_ms, colCoords) : Infinity;
    const beaconNext = !extinct ? nextBeaconTime(state.beacon, state.evolution.halted_sim_ms, state.t_sim_ms) : Infinity;

    const next = Math.min(
      state.events[0]?.due_sim_ms ?? Infinity,
      nextEvolutionTime(state.evolution, state.t_sim_ms),
      extinct ? Infinity : nextPhotometryTime(state),
      instability.time,
      hazNext,
      beaconNext,
    );

    if (onInterval && state.t_sim_ms < Math.min(next, target)) {
      onInterval(Math.min(next, target) - state.t_sim_ms);
    }
    if (next > target) break;

    state.t_sim_ms = next;
    if (tickGrowth(state.evolution, next)) state.view_version++;

    while (state.events[0] && state.events[0].due_sim_ms === next) {
      const event = state.events.shift()!;
      const simSeconds = event.due_sim_ms / 1000;
      state.diagnostics.push({ kind: event.kind, t_sim_s: simSeconds });
      switch (event.kind) {
        case 'authorization':
        case 'expedition_launch':
        case 'expedition_arrival': {
          const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
          if (!expedition) throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
          if (event.kind === 'authorization') expedition.authorized = true;
          if (event.kind === 'expedition_arrival') expedition.arrived = true;
          const nextStatus =
            event.kind === 'expedition_launch' && expedition.route.status === 'scheduled'
              ? 'in_flight'
              : event.kind === 'expedition_arrival' && expedition.route.status === 'in_flight'
                ? 'awaiting_receipt'
                : undefined;
          if (nextStatus && !state.extinction.extinct) {
            expedition.route.status = nextStatus;
            state.view_version++;
          }
          if (event.kind !== 'expedition_launch') settleExpedition(state, expedition, simSeconds, event.kind);
          break;
        }
        case 'receipt':
          receiveReport(state, event);
          break;
        case 'failure_receipt': {
          if (state.extinction.extinct) break;
          const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
          const request = state.requests.find(item => item.request_id === event.request_id);
          if (!request || !expedition?.outcome || expedition.outcome === 'success') {
            throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
          }
          if (request.status === 'pending' || request.status === 'timeout') {
            request.status = expedition.route.status = expedition.outcome;
            if (expedition.result_progress !== undefined) expedition.route.reported_progress = expedition.result_progress;
            if (expedition.route.blackout_wager?.resolved_outcome === 'pending') {
              settleNetworkEvolution(state, event.due_sim_ms);
              resolveExpeditionBlackoutWager(state, expedition, event.due_sim_ms);
            }
            state.view_version++;
          }
          break;
        }
        case 'node_detach':
          break;
        case 'resupply_delivery': {
          if (state.extinction.extinct) break;
          const expedition = state.expeditions.find(({ route }) => route.exp_id === event.request_id);
          const wager = expedition?.route.blackout_wager;
          if (!expedition || !wager || wager.choice !== 'blind_resupply') break;
          if (expedition.outcome === 'ship_lost') break;
          const deliveredT = wager.delivered_t ?? 6;
          const targetId = expedition.route.target_node_id;
          const targetAlive = state.nodes.some(
            n => n.node_id === targetId && n.last_confirmed_status !== 'destroyed',
          );
          if (targetAlive || expedition.outcome === 'incomplete' || expedition.outcome === 'station_failed') {
            const capT = activeMechanics().expedition.freight_capacity_t;
            const curRem = state.freight_remainders?.[targetId] ?? 0;
            (state.freight_remainders ??= {})[targetId] = Math.min(capT, curRem + deliveredT);
            state.view_version++;
          }
          break;
        }
        case 'node_abandon': {
          if (state.extinction.extinct || !event.access_node) break;
          const dCore = cradleDistance(state, event.access_node);
          enqueue(state, {
            kind: 'receipt',
            due_sim_ms: dueMs(simSeconds + dCore * SIM_SECONDS_PER_YEAR),
            phase_rank: 2,
            report: {
              node_id: event.access_node,
              event_id: `${event.access_node}:abandon:${event.request_id}`,
              request_id: event.request_id,
              t_source_sim_s: simSeconds,
              status: 'destroyed',
            },
          });
          break;
        }
        case 'node_sync': {
          const node_id = state.requests.find(request => request.request_id === event.request_id)?.target_node_id;
          const stationPresent =
            state.expeditions.some(expedition => expedition.route.target_node_id === node_id && expedition.joined) ||
            state.nodes.some(
              n => n.node_id === node_id && (n.last_confirmed_status === 'confirmed' || n.last_confirmed_status === 'detached_autonomous'),
            );
          if (node_id && state.branch !== 'no-ack' && stationPresent) {
            enqueue(state, {
              kind: 'receipt',
              due_sim_ms: dueMs(simSeconds + cradleDistance(state, node_id) * SIM_SECONDS_PER_YEAR),
              phase_rank: 2,
              report: {
                node_id,
                event_id: `${node_id}:sync:${event.request_id}`,
                request_id: event.request_id,
                t_source_sim_s: simSeconds,
                status: 'confirmed',
              },
            });
          }
          break;
        }
        case 'timeout': {
          if (state.extinction.extinct) break;
          const request = state.requests.find(req => req.request_id === event.request_id && req.status === 'pending');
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

    const prevBatchCount = state.evolution.swarm.batches.length;
    if (settleNetworkEvolution(state, next)) {
      if (state.evolution.grid_last_restored_ms === next) {
        unlockAchievement(state.beacon, 'steady_survivor', next / 1000);
      }
      if (state.evolution.swarm.batches.length > prevBatchCount) {
        applyDysonThermalPerturbation(state.hazards, state.evolution, next);
      }
      state.view_version++;
    }
    if (!state.extinction.extinct && settleBeacon(state.beacon, next, state.evolution)) state.view_version++;
    if (!state.extinction.extinct && state.hazards) {
      const { changed, stormTriggered } = settleImpactAndStorms(
        state.hazards,
        state.evolution,
        next,
        confirmedStarCount(state),
        coreIdOf(state),
        state.defense_policy.auto_deflect,
        coreStarOf(state).local_pos_vec3,
      );
      if (stormTriggered && state.instability) {
        state.instability.last_event = { kind: 'stellar_storm', t_sim_s: next / 1000, node_id: coreIdOf(state) };
      }
      if (changed) state.view_version++;
      for (const burst of state.hazards.supernovae) {
        if (resolveSupernovaBurstAt(state, burst, next)) state.view_version++;
        if (state.extinction.extinct) break;
      }
    }
    if (!state.extinction.extinct && settlePhotometry(state, catalog, shared)) state.view_version++;
    settleInstability(state, next === instability.time ? instability.kind : undefined, next === instability.time ? instability.crisisId : undefined);
    if (!state.extinction.extinct && applyDefenseAutopilot(state)) state.view_version++;
  }

  state.t_sim_ms = target;
  state.t_real_s = absoluteRealS;
  if (!state.extinction.extinct && settleBeacon(state.beacon, target, state.evolution)) state.view_version++;
}

export function advanceToRealSeconds(
  state: SimulationState,
  absoluteRealS: number,
  surveyRelease = LAUNCH_SURVEY,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
  phenomenaRelease: PhenomenaRelease = LAUNCH_PHENOMENA,
  crisesRelease: CrisesRelease = LAUNCH_CRISES,
): SeatViewProjection {
  advanceSimulation(state, absoluteRealS, undefined, undefined, mechanics, hazardsRelease, phenomenaRelease, crisesRelease);
  return projectSeat(state, surveyRelease, mechanics, hazardsRelease, phenomenaRelease, crisesRelease);
}

function projectedNodes(state: SimulationState) {
  return state.nodes.map(node => {
    const mode = state.coordination[node.node_id]?.mode;
    return node.last_confirmed_status === 'confirmed' && (mode === 'detached' || mode === 'sync_pending')
      ? { ...node, last_confirmed_status: 'detached_autonomous' as const }
      : node;
  });
}

/** Trigger an immediate operational hazard drill on an active seat (used by admin ops). */
export function triggerHazardDrill(
  state: SimulationState,
  request: AdminHazardDrillRequest,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
): { triggered: string; detail: string } {
  return withRuntimeConfig({ mechanics, hazards: hazardsRelease }, () => {
    if (state.extinction.extinct) throw new SimError('CIVILIZATION_EXTINCT', 409);
    const now = state.t_sim_ms;
    const cid = coreIdOf(state);
    const stars = confirmedStarCount(state);
    if (!state.hazards) {
      state.hazards = createHazards(
        `${state.context.epoch_id}:${state.context.seat_id}:${state.context.civ_gen}`,
        state.sector_env ?? SOLAR_ANALOG_ENV,
        publicCatalog(state),
        now,
      );
    }
    const hazards = state.hazards;
    let detail = '';

    if (request.target === 'impact_warning') {
      hazards.sequence++;
      hazards.impact_sim_ms = now + 10 * YEAR_MS;
      hazards.detected_sim_ms = now;
      hazards.deflected = false;
      hazards.auto_deflected = false;
      detail = `已生成 10 模拟年后的撞击预警（${currentImpactEventId(hazards)}）`;
    } else if (request.target === 'impact_hit') {
      hazards.sequence++;
      applyImpactHit(hazards, state.evolution, now, stars, cid);
      hazards.detected_sim_ms = null;
      hazards.deflected = false;
      detail = '已结算一次小天体撞击并触发母系主网抢修与灾后恢复';
    } else if (request.target === 'stellar_storm') {
      applyStellarStorm(hazards, state.evolution, now, stars, cid, true);
      if (state.instability) {
        state.instability.last_event = { kind: 'stellar_storm', t_sim_s: now / 1000, node_id: cid };
      }
      detail = '已触发一次恒星风暴空间天气冲击';
    } else if (request.target === 'supernova') {
      const corePos = coreStarOf(state).local_pos_vec3;
      const burst: SupernovaBurst = {
        event_id: `drill:b4:${now}`,
        burst_kind: 'supernova',
        xyz: [corePos[0] + 10, corePos[1], corePos[2]],
        emit_sim_ms: now - 10 * YEAR_MS,
        d_ref_ly: 28,
        is_beamed: false,
        jet_dir: [1, 0, 0],
        resolved_nodes: [],
      };
      hazards.supernovae.push(burst);
      resolveSupernovaBurstAt(state, burst, now);
      detail = state.extinction.extinct
        ? '近邻超新星演练抵达并导致本代文明灭绝'
        : '近邻超新星辐射波演练已结算';
    } else if (request.target === 'grb') {
      const burst = spawnGrbBurst(hazards, coreStarOf(state).local_pos_vec3, now, true);
      resolveSupernovaBurstAt(state, burst, now);
      detail = state.extinction.extinct
        ? '远距伽马射线暴喷流抵达并导致本代文明灭绝'
        : '远距伽马射线暴定向喷流演练已结算';
    } else if (request.target === 'magnetar') {
      applyMagnetarFlare(hazards, state.evolution, now, stars, cid, true);
      detail = '已触发磁星巨耀斑高能闪暴（含主网解列与抢修）';
    } else if (request.target === 'stellar_flyby') {
      applyStellarFlyby(hazards, state.evolution, now, stars, cid);
      detail = `已触发恒星近距飞掠并激活 ${activeHazardsConfig().stellar_flyby.shower_duration_years} 模拟年奥尔特云彗星雨期`;
    } else if (request.target === 'molecular_cloud') {
      applyMolecularCloud(hazards, state.evolution, now, stars, cid);
      detail = `已触发致密分子云穿越（持续 ${activeHazardsConfig().molecular_cloud.passage_duration_years} 模拟年，星际消光上升）`;
    } else {
      const tpl = activeHazardsConfig().custom_events.find(e => e.id === request.custom_id);
      if (!tpl) throw new SimError('CUSTOM_HAZARD_NOT_FOUND', 404);
      applyCustomHazardTemplate(hazards, state.evolution, now, stars, cid, tpl, true);
      detail = `已触发自定义天灾「${tpl.name['zh-CN']}」`;
    }

    settleInstability(state);
    state.view_version++;
    return { triggered: request.target === 'custom' ? `custom:${request.custom_id}` : request.target, detail };
  });
}

/** Trigger an immediate internal Great Filter crisis drill on an active seat (used by admin ops). */
export function triggerCrisisDrill(
  state: SimulationState,
  request: AdminCrisisDrillRequest,
  crisesRelease: CrisesRelease = LAUNCH_CRISES,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
): { triggered: string; detail: string } {
  return withRuntimeConfig({ mechanics, hazards: hazardsRelease, crises: crisesRelease }, () => {
    if (state.extinction.extinct) throw new SimError('CIVILIZATION_EXTINCT', 409);
    const tpl = activeCrisesConfig().custom_crises.find(c => c.id === request.crisis_id);
    if (!tpl) throw new SimError('CUSTOM_CRISIS_NOT_FOUND', 404);
    if (!state.instability && state.evolution.stability) {
      state.instability = createInstability(
        `${state.context.epoch_id}:${state.context.seat_id}:${state.context.civ_gen}`,
        state.t_sim_ms,
        state.evolution.inputs.sdi_fraction,
      );
    }
    applyInternalCrisisTemplate(state, tpl, state.t_sim_ms, true);
    settleInstability(state);
    return { triggered: `crisis:${tpl.id}`, detail: `已触发文明内源危机「${tpl.name['zh-CN']}」` };
  });
}

/** This is the only world-to-client conversion. Hidden local fields never escape. */
export function projectSeat(
  state: SimulationState,
  surveyRelease = LAUNCH_SURVEY,
  mechanics: MechanicsConfig = DEFAULT_MECHANICS,
  hazardsRelease: HazardsRelease = LAUNCH_HAZARDS,
  phenomenaRelease: PhenomenaRelease = LAUNCH_PHENOMENA,
  crisesRelease: CrisesRelease = LAUNCH_CRISES,
): SeatViewProjection {
  return withRuntimeConfig(
    { mechanics, hazards: hazardsRelease, phenomena: phenomenaRelease, crises: crisesRelease },
    () => projectSeatInternal(state, surveyRelease),
  );
}

function projectSeatInternal(state: SimulationState, surveyRelease = LAUNCH_SURVEY): SeatViewProjection {
  const simSeconds = state.t_sim_ms / 1000;
  const cid = coreIdOf(state);
  const nodes = projectedNodes(state);
  const controlled = nodes.filter(node => node.last_confirmed_status === 'confirmed');
  const detached = nodes.filter(node => node.last_confirmed_status === 'detached_autonomous');
  const knownAt = state.extinction.extinct ? state.extinction.t_extinct_sim_s : simSeconds;
  const contactable = [...controlled, ...detached];
  const reachable = contactable.filter(
    node =>
      node.node_id !== cid &&
      state.links.some(link => link.from_node_id === cid && link.to_node_id === node.node_id && link.available && link.valid_until_sim_s >= knownAt),
  ).length;
  const routes = state.expeditions.map(expedition => expedition.route);
  const effMs = state.evolution.halted_sim_ms ?? state.t_sim_ms;
  const wavefronts = currentWavefronts(state);
  const obsTier = currentObservatoryTier(state.evolution);

  return seatViewSchema.parse({
    ...state.context,
    schema_version: SCHEMA_VERSION,
    view_version: state.view_version,
    t_sim_s: simSeconds,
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
          stellar_evolution: mainSequenceEvolution(state.sector_env.spectral_type, state.sector_env.age_gyr),
        },
      }),
      beacon: projectBeacon(state.beacon, state.evolution, state.t_sim_ms),
      achievements: state.beacon?.achievements ?? [],
      instability: {
        enabled: state.instability !== null,
        crisis_count: state.instability?.crisis_count ?? 0,
        shield_available: !!state.instability && !state.extinction.extinct && hasHeavyDefenseShield(state) && !state.instability.shield_used,
        last_event: state.instability?.last_event ?? null,
      },
      ...(state.evolution.stability
        ? stabilityNetwork(state.evolution, Math.max(1, controlled.length))
        : {
            cradle_span_ly: 0.01,
            active_sync_span_ly: Math.max(0.01, remoteSpan(state)),
            r_sync_ly: null,
            r_persist: controlled.length > 1 ? 1.45 : 1,
          }),
      expeditions_in_flight_count: routes.filter(route => route.status === 'in_flight').length,
      controlled_node_count: controlled.length,
      detached_autonomous_node_count: detached.length,
      known_reachable_node_count: reachable,
    },
    'self.network': {
      nodes,
      links: state.links,
      pending_frontier_requests: state.requests,
      active_expeditions: routes,
      ...(state.freight_draws && {
        freight_draws: state.freight_draws,
        freight_remainders: state.freight_remainders,
      }),
      home_freight: homeFreight(state.evolution, state.t_sim_ms),
      ...(() => {
        const branches = projectAutonomousBranches(state, effMs);
        return branches.length ? { autonomous_branches: branches } : {};
      })(),
    },
    ...(state.mode === 'frontier'
      ? {
          'self.exploration': {
            systems: surveySystems(state),
            journal: state.survey_journal,
            revision: surveyRelease.revision,
            sites: surveyRelease.catalog.sites.map(({ id, name }) => ({ id, name })),
          },
        }
      : {}),
    ...(state.photometry && (() => {
      const galactic =
        state.sector_env && obsTier >= 1
          ? screenGalacticStars(
              state.sector_env,
              obsTier,
              state.evolution.capability_points.information,
              state.evolution.growth?.seed ?? 'reference',
            )?.survey
          : undefined;
      const tentativeTargets = projectTentativePhotometryTargets(state);
      const classifications = state.photometry.classifications;
      return {
        'self.dyson': {
          ...(state.photometry.fields && {
            fields: state.photometry.fields.map(({ star: { catalog_id, label, local_pos_vec3 } }) => ({ catalog_id, label, local_pos_vec3 })),
          }),
          ...(galactic && { galactic_survey: galactic }),
          batches: state.evolution.swarm.batches.map(({ loss_report_year, end_year, ...batch }) =>
            end_year !== undefined && (loss_report_year ?? 0) <= effMs / YEAR_MS ? { ...batch, end_year } : batch,
          ),
          power: swarmPower(state.evolution),
          intercepted_w: swarmOutput(
            state.evolution.swarm.batches.filter(
              b => b.host === state.evolution.swarm.host && b.end_year === undefined,
            ),
          ).power_w,
          stations: photometryStations(state),
          samples: state.photometry.samples,
          campaign: projectCampaign(state),
          ...(tentativeTargets && { tentative_targets: tentativeTargets }),
          ...(classifications && Object.keys(classifications).length > 0 && { classifications }),
        },
      };
    })()),
    'lightcone.wavefronts': wavefronts,
    'hazards.state': projectHazards(state.hazards, state.evolution, state.extinction.extinct, effMs),
    'defense.policy': state.defense_policy,
    'extinction.report': state.extinction,
  });
}

export function serializeSimulation(state: SimulationState): string {
  return JSON.stringify(stateSchema.parse(state));
}

export function restoreSimulation(snapshot: unknown): SimulationState {
  const raw: unknown = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
  const state = stateSchema.parse(raw);

  if (
    (state.species && (state.species.species_id !== speciesIdFor(state.context) || state.species.origin_node_id !== 'A')) ||
    state.nodes.some(node => node.founding_species_id && node.founding_species_id !== state.species?.species_id)
  ) {
    throw new SimError('INVALID_SPECIES_SNAPSHOT', 422);
  }
  if (Math.floor(realToSimSeconds(state.t_real_s) * 1000) !== state.t_sim_ms) {
    throw new SimError('INVALID_SNAPSHOT_CLOCK', 422);
  }
  if (state.evolution.growth && state.evolution.growth.confirmed_stars !== confirmedStarCount(state)) {
    throw new SimError('INVALID_GROWTH_SNAPSHOT', 422);
  }
  validateEvolution(state.evolution, state.t_sim_ms, confirmedStarCount(state));

  const swarm = state.evolution.swarm;
  if (
    swarm.host !== coreIdOf(state) ||
    swarm.batches.some(
      b => b.online_year > state.t_sim_ms / YEAR_MS || (b.end_year !== undefined && (b.end_year < b.online_year || b.end_year > state.t_sim_ms / YEAR_MS)),
    ) ||
    (state.photometry && !state.extinction.extinct && nextPhotometryTime(state) <= state.t_sim_ms)
  ) {
    throw new SimError('INVALID_SWARM_SNAPSHOT', 422);
  }

  const hazard = state.instability;
  const death = state.extinction;
  if (
    death.extinct
      ? (!hazard && !state.hazards) || state.evolution.halted_sim_ms === null || state.evolution.halted_sim_ms / 1000 !== death.t_extinct_sim_s
      : state.evolution.halted_sim_ms !== null
  ) {
    throw new SimError('INVALID_EXTINCTION_SNAPSHOT', 422);
  }
  if (hazard) {
    const rates = instabilityRates(state.evolution.inputs.sdi_fraction);
    if (
      !state.evolution.stability ||
      hazard.anchor_sim_ms > state.t_sim_ms ||
      (hazard.last_event?.t_sim_s ?? 0) > state.t_sim_ms / 1000 ||
      (!death.extinct && (hazard.fatal_rate !== rates.fatal || hazard.crisis_rate !== rates.crisis || nextInstability(hazard).time <= state.t_sim_ms))
    ) {
      throw new SimError('INVALID_INSTABILITY_SNAPSHOT', 422);
    }
  }
  if (state.hazards) validateHazards(state.hazards, state.t_sim_ms, death.extinct);
  if (state.beacon) validateBeacon(state.beacon);
  if (state.observation) validateObservation(state.observation);
  if (state.evolution.stability && state.evolution.stability.remote_span_ly !== remoteSpan(state)) {
    throw new SimError('INVALID_STABILITY_SNAPSHOT', 422);
  }

  const catalog = publicCatalog(state);
  const cid = coreIdOf(state);
  const catalogIds = new Set(catalog.map(star => star.catalog_id));
  const nodeIds = new Set(state.nodes.map(node => node.node_id));
  const reservedTargets = state.expeditions.filter(({ route }) => !permitsFollowup(route.status)).map(({ route }) => route.target_node_id);
  if (
    !state.nodes.some(node => node.node_id === cid && node.last_confirmed_status === 'confirmed') ||
    nodeIds.size !== state.nodes.length ||
    [...nodeIds].some(id => !catalogIds.has(id)) ||
    new Set(reservedTargets).size !== reservedTargets.length ||
    new Set(state.expeditions.map(({ route }) => route.exp_id)).size !== state.expeditions.length ||
    state.expeditions.some(({ route }) => !catalogIds.has(route.target_node_id))
  ) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK', 422);
  }
  if (state.events.some(event => event.due_sim_ms < state.t_sim_ms || event.stable_seq >= state.next_seq)) {
    throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
  }
  if (new Set(state.events.map(event => event.stable_seq)).size !== state.events.length) {
    throw new SimError('INVALID_SNAPSHOT_QUEUE', 422);
  }
  state.events.sort((a, b) => a.due_sim_ms - b.due_sim_ms || a.phase_rank - b.phase_rank || a.stable_seq - b.stable_seq);
  return state;
}

export function fixtureCommand(context: SeatContext = DEV_CONTEXT): SeatCommandEnvelope {
  return {
    ...context,
    command_id: '019a8700-0000-7000-8000-000000000001',
    base_view_version: 0,
    principal: { kind: 'human', subject_id: 'm1-fixture', granted_scopes: [...HUMAN_SCOPES] },
    action: { type: 'dispatch_expedition', target_node_id: 'B' },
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
  return timelineSchema.parse({
    schema_version: SCHEMA_VERSION,
    ...state.context,
    kappa_t: KAPPA_T,
    initial_snapshot,
    frames,
  });
}
