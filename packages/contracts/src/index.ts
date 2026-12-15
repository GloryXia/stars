import { z } from 'zod';
import { speciesIdSchema, speciesProfileSchema } from './species.js';
export * from './species.js';
import {
  dysonOrderSchema,
  dysonPlanSchema,
  dysonViewSchema,
  campaignPlanSchema,
  photometryClassificationKindSchema,
} from './dyson.js';
export * from './dyson.js';
import { capabilityMultiplier, capabilityNameSchema, capabilityPointsSchema } from './civilization.js';
export * from './civilization.js';
import { surveyIdSchema, surveyFindingSchema, surveySiteInfoSchema, surveyRevisionSchema, surveyCatalogSchema, type SurveyRelease } from './survey.js';
import launchCatalog from './survey-launch.json' with { type: 'json' };
export * from './survey.js';
export * from './mechanics.js';
export * from './hazards-config.js';
export * from './phenomena-config.js';
export * from './crises-config.js';
import {
  DEFAULT_PROPULSION_CONFIG,
  payloadMassRatioOf,
  propellantPerLyOf,
  resolvePropulsionTier,
  type PropulsionConfig,
  type PropulsionTier,
} from './propulsion.js';
export * from './propulsion.js';
export * from './milky-way-laws.js';
export * from './enums.js';
export * from './admin.js';
export * from './account.js';

export const LAUNCH_SURVEY: SurveyRelease = { revision: 0, catalog: surveyCatalogSchema.parse(launchCatalog) };
export const SCHEMA_VERSION = '0.12.0' as const;
export const KAPPA_T = 525_960;
export const SIM_SECONDS_PER_YEAR = 31_557_600;
export const EXPEDITION_SPEED_C = 0.1;
export const FULL_SKY_DEG2 = 41_253;
export const MIN_TELESCOPE_OMEGA_DEG2 = [FULL_SKY_DEG2, 4_125.3, 41.25, 0.4125, 2.58e-5] as const;
export const HUMAN_REFERENCE_K = 0.56;
export const START_K_SPREAD = 0.012;
export const MIN_START_K = HUMAN_REFERENCE_K - START_K_SPREAD;
export const FACILITY_REFERENCE_T = 20;
export const INSTRUMENT_REFERENCE_T = 15;
export const FREIGHT_CAPACITY_T = 60;
export const FREIGHT_T_PER_YEAR = 2;
export const REFERENCE_PAYLOAD_T = 20;

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const fraction = nonnegative.max(1);
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const vec3 = z.tuple([finite, finite, finite]);
const civilizationGeneration = version.min(1).max(2_147_483_647);

export const seatContextSchema = z.object({
  epoch_id: z.string().uuid(),
  seat_id: z.string().uuid(),
  civ_gen: civilizationGeneration,
}).strict();
export type SeatContext = z.infer<typeof seatContextSchema>;

export const capabilityScopeSchema = z.enum([
  'READ_SEAT_VIEW',
  'CONTROL_SPHERE_STEALTH',
  'CONFIGURE_REFLEX',
  'ALLOW_AGENT_TECH_ALLOC',
  'ALLOW_AGENT_STRIKE',
]);
export const HUMAN_SCOPES = capabilityScopeSchema.options;
export const actorPrincipalSchema = z.object({
  kind: z.enum(['human', 'l1_reflex', 'internal_ai', 'external_agent']),
  subject_id: z.string().min(1).max(200),
  granted_scopes: z.array(capabilityScopeSchema).max(5),
}).strict();
export type ActorPrincipal = z.infer<typeof actorPrincipalSchema>;

export const homeFacilityKeys = [
  'power_plant',
  'workshop',
  'island_power',
  'energy_storage',
  'observatory',
  'planetary_defense',
  'dyson_array',
] as const;

export const evolutionDimensionSchema = z.enum([
  'power_plant',
  'workshop',
  'island_power',
  'energy_storage',
  'observatory',
  'planetary_defense',
  'world_up',
  'dyson_array',
]);
export type EvolutionDimension = z.infer<typeof evolutionDimensionSchema>;

const facilityInventorySchema = z.object({
  count: version,
  installed_t: nonnegative,
  last_commissioned_sim_s: nonnegative.optional(),
}).strict();

export const homeFacilitiesSchema = z.object({
  power_plant: facilityInventorySchema,
  workshop: facilityInventorySchema,
  island_power: facilityInventorySchema,
  energy_storage: facilityInventorySchema,
  observatory: facilityInventorySchema,
  planetary_defense: facilityInventorySchema,
  dyson_array: facilityInventorySchema,
}).strict();
export type HomeFacilities = z.infer<typeof homeFacilitiesSchema>;

export function isHomeFacility(dimension: EvolutionDimension): dimension is keyof HomeFacilities {
  return dimension !== 'world_up';
}

export function defaultFacilityMass(dimension: EvolutionDimension): number {
  return dimension === 'observatory' || dimension === 'planetary_defense'
    ? INSTRUMENT_REFERENCE_T
    : FACILITY_REFERENCE_T;
}

/** Derive effective observatory tier (0..4) from installed observatory mass. */
export function observatoryTier(installedTonnes: number, minReferenceT = INSTRUMENT_REFERENCE_T): 0 | 1 | 2 | 3 | 4 {
  if (installedTonnes < minReferenceT) return 0;
  if (installedTonnes < minReferenceT * 2) return 1;
  if (installedTonnes < minReferenceT * 4) return 2;
  if (installedTonnes < minReferenceT * 8) return 3;
  return 4;
}

export function hasPlanetaryDefense(installedTonnes: number, minReferenceT = INSTRUMENT_REFERENCE_T): boolean {
  return installedTonnes >= minReferenceT;
}

export function constructionDimensions(nWorlds = 1): EvolutionDimension[] {
  return evolutionDimensionSchema.options.filter(dim => {
    if (dim === 'dyson_array') return false;
    if (dim === 'world_up' && nWorlds >= 4) return false;
    return true;
  });
}

/** Stored energy in cradle reference power-years, converter power in reference power units. */
export function storageRating(tonnes: number) {
  return { capacity: tonnes / 10, converter: tonnes / FACILITY_REFERENCE_T };
}

export function installedCapacity(tonnes: number, points?: number) {
  return (1 + tonnes / FACILITY_REFERENCE_T) * capabilityMultiplier(points);
}

export function islandPowerCapacity(tonnes: number, energyPoints?: number) {
  return (tonnes / (2 * FACILITY_REFERENCE_T)) * capabilityMultiplier(energyPoints);
}

/** A tonne of installed facility takes one standard year of local labour. */
export function facilityNominalMs(tonnes: number, labor: number) {
  return Math.max(1, Math.ceil((tonnes * SIM_SECONDS_PER_YEAR * 1000) / labor));
}

export function engineeringLoad(tonnes: number) {
  return Math.max(1, tonnes / FACILITY_REFERENCE_T);
}

export function engineeringSupply(power: number, industry: number, load: number) {
  const power_ratio = power / load;
  const industry_ratio = industry / load;
  return { power_ratio, industry_ratio, work_rate: Math.min(1, power_ratio, industry_ratio) };
}

export function workingSeconds(nominalMs: number, workRate: number, nowMs: number) {
  if (workRate <= 0) return null;
  const duration = Math.ceil(nominalMs / workRate);
  return Number.isSafeInteger(nowMs + duration) ? duration / 1000 : null;
}

export const buildQueueItemSchema = z.object({
  dimension: evolutionDimensionSchema,
  unit_mass_t: finite.positive().optional(),
  dyson: dysonOrderSchema.optional(),
  queued_at_sim_s: nonnegative,
  status: z.enum(['queued', 'waiting_supply', 'waiting_materials']),
  material_shortage_t: nonnegative.optional(),
}).strict();

export const activeConstructionSchema = z.object({
  dimension: evolutionDimensionSchema,
  target_level: version.positive(),
  unit_mass_t: finite.positive().optional(),
  dyson: dysonOrderSchema.optional(),
  rem_sim_s: nonnegative.nullable(),
  rem_real_s: nonnegative.nullable(),
  progress: fraction.optional(),
}).strict();

import { crisisEditionSchema, crisisIdSchema } from './crises-config.js';
import { phenomenonEditionSchema } from './phenomena-config.js';

export const instabilityEventSchema = z.object({
  kind: z.enum(['local_crisis', 'secession', 'shield', 'core_handover', 'stellar_storm', 'supernova_blast', 'custom_crisis']),
  t_sim_s: nonnegative,
  k_lost: nonnegative.optional(),
  node_id: z.string().optional(),
  crisis_id: crisisIdSchema.optional(),
  edition: crisisEditionSchema.optional(),
}).strict();

export const extinctionCauseSchema = z.enum([
  'ColdWar_SelfDestruct',
  'SDI_System_Collapse',
  'Asteroid_Impact',
  'Supernova_Blast',
]);
export type ExtinctionCause = z.infer<typeof extinctionCauseSchema>;

const civilizationEndedSchema = z.object({
  extinct: z.literal(true),
  cause: extinctionCauseSchema,
  t_extinct_sim_s: nonnegative,
}).strict();

export const extinctionReportSchema = z.discriminatedUnion('extinct', [
  z.object({ extinct: z.literal(false) }).strict(),
  civilizationEndedSchema,
]);

export const restartCivilizationSchema = z.object({ civ_gen: civilizationGeneration }).strict();
export const archivedExtinctionSchema = restartCivilizationSchema.extend({ report: civilizationEndedSchema });
export type ArchivedExtinction = z.infer<typeof archivedExtinctionSchema>;

const eventId = z.string().min(1).max(128);
export const impactWarningSchema = z.object({
  kind: z.literal('impact_warning'),
  event_id: eventId,
  t_arrive_sim_s: nonnegative,
  t_impact_sim_s: nonnegative,
}).strict();

export const impactOutcomeSchema = z.discriminatedUnion('outcome', [
  z.object({
    event_id: eventId,
    t_sim_s: nonnegative,
    outcome: z.literal('deflected'),
    auto: z.boolean().optional(),
    freight_spent_t: nonnegative.optional(),
    storage_spent_py: nonnegative.optional(),
  }).strict(),
  z.object({ event_id: eventId, t_sim_s: nonnegative, outcome: z.literal('absorbed') }).strict(),
  z.object({ event_id: eventId, t_sim_s: nonnegative, outcome: z.literal('damaged'), sdi_added: nonnegative }).strict(),
]);

import { customHazardIdSchema, hazardRecordEditionSchema, hazardSeveritySchema } from './hazards-config.js';
export const activeHazardRegimeViewSchema = z.object({
  regime_id: z.string().min(1).max(128),
  kind: z.enum(['comet_shower', 'molecular_cloud', 'custom_regime']),
  started_sim_s: nonnegative,
  ends_sim_s: nonnegative,
  impact_rate_mult: finite.positive(),
  extinction_delta_per_ly: nonnegative,
  habitat_load_mult: finite.positive(),
  edition: hazardRecordEditionSchema.optional(),
}).strict();
export type ActiveHazardRegimeView = z.infer<typeof activeHazardRegimeViewSchema>;

export const hazardRecordSchema = z.object({
  kind: z.enum([
    'impact_deflected',
    'impact_hit',
    'stellar_storm',
    'supernova_wave',
    'grb_wave',
    'magnetar_flare',
    'stellar_flyby',
    'molecular_cloud',
    'custom_hazard',
  ]),
  t_sim_s: nonnegative,
  node_id: z.string().optional(),
  custom_id: customHazardIdSchema.optional(),
  severity: hazardSeveritySchema.optional(),
  sdi_added: nonnegative.optional(),
  k_lost: nonnegative.optional(),
  repair_years: nonnegative.optional(),
  duration_years: nonnegative.optional(),
  freight_spent_t: nonnegative.optional(),
  storage_spent_py: nonnegative.optional(),
  edition: hazardRecordEditionSchema.optional(),
}).strict();

export const deflectionCostViewSchema = z.object({
  required_stock_t: nonnegative,
  discharge_py: nonnegative,
  current_stock_t: nonnegative,
  shortage_t: nonnegative,
}).strict();
export type DeflectionCostView = z.infer<typeof deflectionCostViewSchema>;

export const hazardViewSchema = z.object({
  enabled: z.boolean(),
  can_detect: z.boolean(),
  can_deflect: z.boolean(),
  deflection_cost: deflectionCostViewSchema.optional(),
  warning: impactWarningSchema.nullable(),
  last_outcome: impactOutcomeSchema.nullable(),
  recent_events: z.array(hazardRecordSchema).max(12),
  active_regimes: z.array(activeHazardRegimeViewSchema).max(8).optional(),
}).strict();

export const defensePolicySchema = z.object({
  auto_deflect: z.boolean(),
  auto_detach_overload: z.boolean(),
}).strict();
export type DefensePolicy = z.infer<typeof defensePolicySchema>;

export const echoReplyKindSchema = z.enum([
  'civilization_reply',
  'transponder_echo',
  'radar_reflection',
]);
export type EchoReplyKind = z.infer<typeof echoReplyKindSchema>;

export const beaconOutboundLogSchema = z.object({
  target_id: z.string().min(1).max(128),
  sent_sim_s: nonnegative,
  expected_return_sim_s: nonnegative,
  status: z.enum(['in_flight', 'civilization_reply', 'transponder_echo', 'radar_reflection', 'silent']),
}).strict();
export type BeaconOutboundLog = z.infer<typeof beaconOutboundLogSchema>;

export const beaconTelemetrySchema = z.object({
  can_ping: z.boolean(),
  ping_cd_rem_real_s: nonnegative,
  echoes_received: version,
  silences_observed: version.optional(),
  outbound_pings: z.array(beaconOutboundLogSchema).max(12).optional(),
}).strict();

export const stellarEvolutionTelemetrySchema = z.object({
  ms_lifetime_gyr: finite.positive(),
  age_fraction: nonnegative.max(1),
  luminosity_multiplier: finite.positive(),
  hz_shift_ratio: finite.positive(),
  temp_shift_k: finite,
  late_ms_warning: z.boolean(),
}).strict();

export const sectorTelemetrySchema = z.object({
  sector_id: z.string().min(1).max(32),
  instability_index: nonnegative,
  spectral_type: z.enum(['O', 'B', 'A', 'F', 'G', 'K', 'M']),
  age_gyr: nonnegative,
  debris_index: nonnegative,
  flare_index: nonnegative,
  stellar_evolution: stellarEvolutionTelemetrySchema.optional(),
}).strict();

export const autonomousBranchViewSchema = z.object({
  node_id: z.string().min(1).max(128),
  detached_at_sim_s: nonnegative,
  observed_isolated_years: nonnegative,
  generations_elapsed: nonnegative,
  diverged: z.boolean(),
  branch_species_id: z.string().min(1).max(200),
  adapted_temp_k: finite.positive(),
  estimated_k: finite,
}).strict();
export type AutonomousBranchView = z.infer<typeof autonomousBranchViewSchema>;

export const achievementIdSchema = z.enum([
  'simultaneous_gaze',
  'biosignature_spectrum',
  'cross_generation_echo',
  'steady_survivor',
]);
export type AchievementId = z.infer<typeof achievementIdSchema>;
export const achievementRecordSchema = z.object({
  id: achievementIdSchema,
  unlocked_sim_s: nonnegative,
}).strict();

export const constructionEstimateSchema = z.object({
  dimension: evolutionDimensionSchema,
  target_level: version.positive(),
  material_cost_t: nonnegative,
  material_shortage_t: nonnegative,
  power_ratio: nonnegative,
  industry_ratio: nonnegative,
  nominal_sim_s: nonnegative,
  working_sim_s: nonnegative.nullable(),
}).strict();

export const evolutionTelemetryShape = {
  core_node_id: z.string().min(1).max(128).optional(),
  sector: sectorTelemetrySchema.optional(),
  beacon: beaconTelemetrySchema,
  achievements: z.array(achievementRecordSchema).max(4),
  observatory_tier: z.number().int().min(0).max(4),
  can_deflect: z.boolean(),
  home_grid: z.object({
    independent_capacity: nonnegative,
    main_grid_online: z.boolean(),
    repair_remaining_sim_s: nonnegative.nullable(),
    last_restored_sim_s: nonnegative.optional(),
    storage: z.object({
      stored_power_years: nonnegative,
      capacity_power_years: nonnegative,
      net_charge_power: finite,
    }).strict(),
  }).strict(),
  home_facilities: homeFacilitiesSchema.extend({
    power_capacity: nonnegative,
    industry_capacity: nonnegative,
    labor: finite.positive(),
  }),
  construction_estimates: z.array(constructionEstimateSchema),
  work_rate: fraction,
  species: speciesProfileSchema.optional(),
  capability_points: capabilityPointsSchema,
  point_production: z.object({
    reference_per_year: nonnegative,
    local: nonnegative,
    stability: nonnegative.max(1),
    fluctuation: nonnegative,
  }).strict(),
  birth_k: finite.min(MIN_START_K).max(2).optional(),
  birth_traits: z.object({
    p_pop: finite.positive(),
    i_sci: finite.positive(),
    s_org: finite.positive(),
  }).strict(),
  instability: z.object({
    enabled: z.boolean(),
    crisis_count: version,
    shield_available: z.boolean(),
    last_event: instabilityEventSchema.nullable(),
  }).strict(),
  sdi_total: nonnegative.max(100),
  sdi_raw: finite,
  r_sync_ly: nonnegative.nullable(),
  sdi_breakdown: z.object({
    involution: nonnegative,
    concentration: nonnegative,
    lag: nonnegative,
    lag_strain_u: nonnegative,
    pulse: finite,
  }).strict(),
  energy_balance: z.object({
    generated_w: nonnegative,
    production_w: nonnegative,
    charging_w: nonnegative,
    discharging_w: nonnegative,
    unused_w: nonnegative,
    stored_wh: nonnegative,
    capacity_wh: nonnegative,
    /** Total stellar power intercepted in orbit by Dyson swarm collectors (before planetary rectenna beam-down cap). */
    orbital_intercepted_w: nonnegative.optional(),
    /** Stellar-harness Kardashev index corresponding to orbital_intercepted_w. */
    orbital_k_value: finite.nullable().optional(),
    habitat: z.object({
      residents: version.positive(),
      ambient_k: finite.positive(),
      required_w: nonnegative,
      supplied_w: nonnegative,
    }).strict().optional(),
  }).strict(),
  k_value: finite.nullable(),
  n_eff_stars: finite.min(1),
  stage: z.enum(['single_planet', 'multi_planet', 'multi_star']),
  n_worlds: version.min(1).max(4),
  active_construction: activeConstructionSchema.nullable(),
  build_queue: z.array(buildQueueItemSchema).max(5),
  evo_points_avail: nonnegative,
  evo_points_earned_total: nonnegative,
  v_e_rate_per_real_h: nonnegative,
  v_e_rate_per_sim_yr: nonnegative,
  pi_productivity: z.object({
    total: nonnegative,
    pi_exp: nonnegative,
    xi_stochastic_factor: nonnegative,
  }).strict(),
};

export const seatActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('enqueue_construction'),
    dimension: z.enum([
      'power_plant',
      'workshop',
      'island_power',
      'energy_storage',
      'observatory',
      'planetary_defense',
      'world_up',
    ]),
    unit_mass_t: finite.positive().optional(),
  }).strict(),
  z.object({
    type: z.literal('remove_construction'),
    queue_index: version.max(4),
  }).strict(),
  z.object({
    type: z.literal('build_dyson_batch'),
    plan: dysonPlanSchema,
    replace_index: version.optional(),
  }).strict(),
  z.object({
    type: z.literal('decommission_dyson_batch'),
    batch_index: version,
  }).strict(),
  z.object({
    type: z.literal('invest_capability'),
    capability: capabilityNameSchema,
    points: finite.positive(),
  }).strict(),
  z.object({
    type: z.literal('dispatch_expedition'),
    target_node_id: z.string().min(1).max(128),
    payload_t: finite.positive().optional(),
  }).strict(),
  z.object({
    type: z.literal('set_node_coordination'),
    node_id: z.string().min(1).max(128),
    mode: z.enum(['detach_outer_node', 'sync']),
  }).strict(),
  z.object({
    type: z.literal('abandon_node'),
    node_id: z.string().min(1).max(128),
  }).strict(),
  z.object({
    type: z.literal('analyze_survey'),
    node_id: z.string().min(1).max(128),
    site: surveyIdSchema,
    survey_revision: surveyRevisionSchema.optional(),
  }).strict(),
  campaignPlanSchema.extend({ type: z.literal('observe_star') }),
  z.object({ type: z.literal('stop_photometry') }).strict(),
  z.object({
    type: z.literal('classify_photometry_target'),
    target: z.string().min(1).max(128),
    classification: photometryClassificationKindSchema,
  }).strict(),
  z.object({
    type: z.literal('send_beacon_ping'),
    local_dir_vec3: vec3,
    message: z.string().max(280).optional(),
  }).strict(),
  z.object({
    type: z.literal('deflect_impact'),
    event_id: eventId,
  }).strict(),
  z.object({
    type: z.literal('set_defense_policy'),
    auto_deflect: z.boolean().optional(),
    auto_detach_overload: z.boolean().optional(),
  }).strict(),
  z.object({
    type: z.literal('commit_blackout_wager'),
    exp_id: z.string().min(1).max(128),
    choice: z.enum(['defense_reserve', 'blind_resupply']),
  }).strict(),
]);

export const seatCommandSchema = seatContextSchema.extend({
  command_id: z.string().uuid().refine(v => v[14] === '7', 'UUIDv7 required'),
  base_view_version: version,
  principal: actorPrincipalSchema,
  action: seatActionSchema,
}).strict().superRefine(({ action }, ctx) => {
  if (action.type === 'enqueue_construction' && action.dimension === 'world_up' && action.unit_mass_t !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['action', 'unit_mass_t'], message: 'world_up uses fixed construction mass' });
  }
  if (action.type === 'send_beacon_ping' && Math.hypot(...action.local_dir_vec3) === 0) {
    ctx.addIssue({ code: 'custom', path: ['action', 'local_dir_vec3'], message: 'Non-zero direction required' });
  }
  if (action.type === 'set_defense_policy' && action.auto_deflect === undefined && action.auto_detach_overload === undefined) {
    ctx.addIssue({ code: 'custom', path: ['action'], message: 'Specify at least one defense policy flag' });
  }
});

export type SeatCommandEnvelope = z.infer<typeof seatCommandSchema>;
export const commandResultSchema = z.object({
  command_id: z.string().uuid(),
  accepted: z.literal(true),
  exp_id: z.string().optional(),
  view_version: version,
}).strict();
export type CommandResult = z.infer<typeof commandResultSchema>;

export const nodeReportSchema = z.object({
  node_id: z.string(),
  founding_species_id: speciesIdSchema.optional(),
  last_confirmed_status: z.enum(['confirmed', 'detached_autonomous', 'destroyed']),
  t_source_sim_s: nonnegative,
  t_arrive_sim_s: nonnegative,
}).strict();

export const linkReportSchema = z.object({
  from_node_id: z.string(),
  to_node_id: z.string(),
  available: z.boolean(),
  t_source_sim_s: nonnegative,
  t_arrive_sim_s: nonnegative,
  valid_until_sim_s: nonnegative,
}).strict();

export const expeditionFailures = ['ship_lost', 'station_failed'] as const;
export type ExpeditionFailure = typeof expeditionFailures[number];
export function isExpeditionFailure(status: string): status is ExpeditionFailure {
  return status === 'ship_lost' || status === 'station_failed';
}
export function permitsFollowup(status: string) {
  return status === 'incomplete' || isExpeditionFailure(status);
}

export const frontierRequestSchema = z.object({
  request_id: z.string(),
  intent: z.enum(['join', 'leave']),
  t_created_sim_s: nonnegative,
  t_sent_sim_s: nonnegative.optional(),
  status: z.enum(['pending', 'confirmed', 'timeout', 'incomplete', ...expeditionFailures]),
  target_node_id: z.string().optional(),
}).strict();

export const blackoutWagerChoiceSchema = z.enum(['defense_reserve', 'blind_resupply']);
export type BlackoutWagerChoice = z.infer<typeof blackoutWagerChoiceSchema>;

export const blackoutWagerOutcomeSchema = z.enum([
  'pending',
  'colony_boosted',
  'followup_staged',
  'wasted_on_lost_ship',
  'defense_shielded',
]);
export type BlackoutWagerOutcome = z.infer<typeof blackoutWagerOutcomeSchema>;

export const blackoutWagerSchema = z.object({
  choice: blackoutWagerChoiceSchema,
  committed_t: finite.positive(),
  delivered_t: nonnegative.optional(),
  deliver_due_sim_s: nonnegative.optional(),
  decided_sim_s: nonnegative,
  stock_at_decision_t: nonnegative,
  resolved_outcome: blackoutWagerOutcomeSchema,
  resolved_sim_s: nonnegative.optional(),
}).strict();
export type BlackoutWager = z.infer<typeof blackoutWagerSchema>;

export const expeditionSchema = z.object({
  exp_id: z.string(),
  target_node_id: z.string(),
  t_launch_sim_s: nonnegative,
  eta_sim_s: nonnegative,
  origin_local_pos_vec3: vec3,
  target_local_pos_vec3: vec3,
  speed_c: finite.positive().max(0.95),
  payload_t: finite.positive().optional(),
  reported_progress: z.number().min(0).max(1).optional(),
  blackout_wager: blackoutWagerSchema.optional(),
  status: z.enum(['scheduled', 'in_flight', 'awaiting_receipt', 'confirmed', 'timeout', 'incomplete', ...expeditionFailures]),
}).strict();

export const peerSignalSchema = z.object({
  kind: z.enum(['ping', 'epitaph']),
  sender_tag: z.string().min(1).max(80),
  message: z.string().max(280).optional(),
  extinction_cause: z.string().max(64).optional(),
  lifespan_sim_yr: nonnegative.optional(),
}).strict();
export type PeerSignal = z.infer<typeof peerSignalSchema>;

const observationBase = {
  event_id: z.string(),
  t_arrive_sim_s: nonnegative,
  band: z.enum(['ir', 'radio', 'nir_laser', 'neutrino', 'gw']),
  messenger_class: z.enum(['em', 'neutrino', 'gw']),
  snr_current: finite.min(1),
  dissipation_margin_ratio: finite.min(1),
  coarse_dir_vec3: vec3,
  dir_sigma_rad: nonnegative,
  phenomenon_edition: phenomenonEditionSchema.optional(),
  peer_signal: peerSignalSchema.optional(),
};

export const observationSchema = z.discriminatedUnion('kind', [
  z.object({ ...observationBase, kind: z.literal('weak') }).strict(),
  z.object({
    ...observationBase,
    kind: z.literal('bearing'),
    messenger_class: z.literal('em'),
    snr_current: finite.min(5),
    local_dir_vec3: vec3,
    ping_payload: z.string().max(280).optional(),
    echo_kind: echoReplyKindSchema.optional(),
  }).strict(),
  z.object({
    ...observationBase,
    kind: z.literal('ranged'),
    messenger_class: z.enum(['em', 'gw']),
    snr_current: finite.min(5),
    local_dir_vec3: vec3,
    ping_payload: z.string().max(280).optional(),
    echo_kind: echoReplyKindSchema.optional(),
    ranging_evidence: z.enum([
      'catalog_match',
      'parallax',
      'two_way_echo',
      'transponder_echo',
      'radar_reflection',
      'gw_triangulation',
    ]),
    local_pos_vec3: vec3,
    target_node_id: z.string(),
    t_source_sim_s: nonnegative,
    pos_sigma_ly: nonnegative,
  }).strict(),
]).superRefine((v, ctx) => {
  const channel = v.band === 'neutrino' ? 'neutrino' : v.band === 'gw' ? 'gw' : 'em';
  if (v.messenger_class !== channel) ctx.addIssue({ code: 'custom', message: 'Band and messenger class must match' });
  if (v.kind === 'weak' && v.messenger_class === 'em' && v.snr_current >= 5) {
    ctx.addIssue({ code: 'custom', message: 'EM at SNR >= 5 uses bearing or ranged schema' });
  }
  if (v.kind === 'ranged' && ((v.messenger_class === 'gw') !== (v.ranging_evidence === 'gw_triangulation'))) {
    ctx.addIssue({ code: 'custom', message: 'GW requires triangulation evidence' });
  }
});

export const seatViewSchema = seatContextSchema.extend({
  schema_version: z.literal(SCHEMA_VERSION),
  view_version: version,
  t_sim_s: nonnegative,
  'self.telemetry': z.object({
    ...evolutionTelemetryShape,
    cradle_span_ly: nonnegative,
    active_sync_span_ly: nonnegative,
    expeditions_in_flight_count: version,
    controlled_node_count: version,
    detached_autonomous_node_count: version,
    known_reachable_node_count: version,
    r_persist: nonnegative,
  }).strict(),
  'self.network': z.object({
    nodes: z.array(nodeReportSchema),
    links: z.array(linkReportSchema),
    active_expeditions: z.array(expeditionSchema),
    pending_frontier_requests: z.array(frontierRequestSchema),
    freight_draws: z.record(nonnegative).optional(),
    freight_remainders: z.record(nonnegative).optional(),
    home_freight: z.object({
      stock: nonnegative,
      capacity_t: nonnegative,
      construction_rate: nonnegative,
      packing_rate: nonnegative,
      /** Single-planet crustal extraction efficiency (1.0 when n_worlds >= 2 or below crustal reserve). */
      resource_efficiency: finite.positive().max(1).optional(),
    }).strict(),
    autonomous_branches: z.array(autonomousBranchViewSchema).optional(),
  }).strict(),
  'self.exploration': z.object({
    systems: z.array(z.string()),
    journal: z.array(surveyFindingSchema),
    sites: z.array(surveySiteInfoSchema).optional(),
    revision: surveyRevisionSchema.optional(),
  }).strict().optional(),
  'self.dyson': dysonViewSchema.optional(),
  'lightcone.wavefronts': z.array(observationSchema),
  'hazards.state': hazardViewSchema,
  'defense.policy': defensePolicySchema,
  'extinction.report': extinctionReportSchema,
}).strict();
export type SeatViewProjection = z.infer<typeof seatViewSchema>;

export const publicCatalogSchema = z.array(z.object({
  catalog_id: z.string(),
  label: z.string(),
  local_pos_vec3: vec3,
  spectral_type: z.enum(['O', 'B', 'A', 'F', 'G', 'K', 'M']),
  progenitor_unstable: z.boolean().optional(),
}).strict());
export type PublicCatalog = z.infer<typeof publicCatalogSchema>;
export type CatalogStar = PublicCatalog[number];

export function knownStationProgress(routes: readonly z.infer<typeof expeditionSchema>[]) {
  return routes.reduce((best, route) => Math.max(best, route.reported_progress ?? 0), 0);
}

export function expeditionRisk(
  distanceLy: number,
  support = 1,
  progress = 0,
  spacePoints = 0,
  shipLossRatePerLy = 0.01,
  workHazardRatePerLy = 0.005,
) {
  if (
    !Number.isFinite(distanceLy) || distanceLy < 0 ||
    !Number.isFinite(support) || support < 0 ||
    !Number.isFinite(progress) || progress < 0 || progress > 1
  ) {
    throw new RangeError('Invalid expedition conditions');
  }
  const spaceShield = capabilityMultiplier(spacePoints);
  const effShipLossRate = shipLossRatePerLy / spaceShield;
  const shipLoss = -Math.expm1(-effShipLossRate * distanceLy);
  const workHazard = support === 0 ? Infinity : (workHazardRatePerLy * distanceLy) / support;
  const remainingHazard = progress === 1 ? 0 : workHazard * (1 - progress);
  const survival = Math.exp(-effShipLossRate * distanceLy);
  return {
    shipLoss,
    workHazard,
    stationFailure: survival * -Math.expm1(-remainingHazard),
    success: survival * Math.exp(-remainingHazard),
  };
}

export function starDistanceLy(a: CatalogStar, b: CatalogStar): number {
  const [x, y, z] = a.local_pos_vec3;
  const [otherX, otherY, otherZ] = b.local_pos_vec3;
  return Math.hypot(x - otherX, y - otherY, z - otherZ);
}

export function directionFromAngles(thetaDeg: number, phiDeg: number): [number, number, number] {
  const theta = (thetaDeg * Math.PI) / 180;
  const phi = (phiDeg * Math.PI) / 180;
  return [Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi)];
}

export function anglesFromDirection([x, y, z]: readonly [number, number, number]): { theta_deg: number; phi_deg: number } {
  const norm = Math.hypot(x, y, z) || 1;
  const theta = ((Math.atan2(y / norm, x / norm) * 180) / Math.PI + 360) % 360;
  const phi = (Math.asin(Math.max(-1, Math.min(1, z / norm))) * 180) / Math.PI;
  return { theta_deg: theta, phi_deg: phi };
}

export function nearestExpeditionOrigin(catalog: PublicCatalog, target: CatalogStar, activeIds: readonly string[]): CatalogStar | undefined {
  return catalog
    .filter(star => activeIds.includes(star.catalog_id))
    .sort((a, b) => starDistanceLy(a, target) - starDistanceLy(b, target))[0];
}

/** Earliest timings from the command at the core, assuming immediate local deployment. */
export function expeditionTiming(
  core: CatalogStar,
  origin: CatalogStar,
  target: CatalogStar,
  speedC: number = EXPEDITION_SPEED_C,
) {
  const distanceLy = starDistanceLy(origin, target);
  const commandYears = starDistanceLy(core, origin);
  const flightYears = distanceLy * (1 / speedC);
  const returnDistanceLy = starDistanceLy(target, core);
  const arrivalYears = commandYears + flightYears;
  return {
    distanceLy,
    commandYears,
    flightYears,
    returnDistanceLy,
    arrivalYears,
    receiptYears: arrivalYears + returnDistanceLy,
  };
}

export function stationFreightStock(now: number, anchor: number, remainder = 0, capacity = FREIGHT_CAPACITY_T, ratePerYear = FREIGHT_T_PER_YEAR) {
  return Math.min(capacity, remainder + ratePerYear * (Math.max(0, now - anchor) / SIM_SECONDS_PER_YEAR));
}

export function expeditionSupport(productivity: number, payload: number = REFERENCE_PAYLOAD_T, industry = 0, referencePayload = REFERENCE_PAYLOAD_T) {
  return productivity * (payload / referencePayload) * capabilityMultiplier(industry);
}

/**
 * Interstellar freight & rocket mass ledger:
 * - `transitBusT` (`consumablesOverrideT ?? flightYears`) covers distance-proportional Whipple ISM dust
 *   shielding & transit life-support/bus stores.
 * - `payloadMassRatio` (`exp(dv / v_e) - 1`) enforces Tsiolkovsky payload-proportional reaction mass
 *   for relativistic acceleration and destination deceleration at an uncolonized target star.
 */
export function freightLoad(
  stock: number,
  flightYears: number,
  requestedPayload?: number,
  consumablesOverrideT?: number,
  payloadMassRatio = 0,
) {
  const transitBusT = consumablesOverrideT ?? flightYears;
  const ratio = Math.max(0, payloadMassRatio);
  const netAfterBus = stock - transitBusT;
  const maxDeliverablePayload = netAfterBus > 0 ? netAfterBus / (1 + ratio) : 0;
  const payload = requestedPayload ?? maxDeliverablePayload;
  const reactionMassT = payload * ratio;
  const consumables = transitBusT + reactionMassT;
  const totalRequired = transitBusT + payload * (1 + ratio);
  return {
    stock,
    consumables,
    payload,
    shortage: Math.max(0, totalRequired - stock),
    remainder: Math.max(0, stock - totalRequired),
  };
}

/** Prefer a synchronized hub that can supply the request. Break ties on delivered mass, then time to receipt. */
export function freightRoute(
  catalog: PublicCatalog,
  target: CatalogStar,
  nodes: readonly z.infer<typeof nodeReportSchema>[],
  draws: Record<string, number>,
  now: number,
  homeStock?: number,
  options: {
    requestedPayload?: number;
    remainders?: Record<string, number>;
    coreId?: string;
    stationCapacityT?: number;
    freightPerYear?: number;
    speedC?: number;
    propellantPerLyT?: number;
    payloadMassRatio?: number;
    resolveOriginTier?: (originId: string) => Pick<PropulsionTier, 'id' | 'speed_c' | 'propellant_per_ly_t' | 'payload_mass_ratio' | 'ism_erosion_mult'>;
  } = {},
) {
  const coreNodeId = options.coreId ?? 'A';
  const core = catalog.find(star => star.catalog_id === coreNodeId);
  if (!core) return;
  const offers = nodes
    .filter(node => node.last_confirmed_status === 'confirmed')
    .flatMap(node => {
      const origin = catalog.find(star => star.catalog_id === node.node_id);
      if (!origin) return [];
      const anchor = draws[node.node_id] ?? (node.node_id === coreNodeId ? -Infinity : node.t_arrive_sim_s);
      const stock = node.node_id === coreNodeId && homeStock !== undefined
        ? homeStock
        : stationFreightStock(now, anchor, options.remainders?.[node.node_id], options.stationCapacityT, options.freightPerYear);
      const originTier = options.resolveOriginTier?.(node.node_id);
      const speedC = originTier?.speed_c ?? options.speedC;
      const propPerLyT = originTier ? propellantPerLyOf(originTier) : options.propellantPerLyT;
      const massRatio = originTier ? payloadMassRatioOf(originTier) : (options.payloadMassRatio ?? 0);
      const timing = expeditionTiming(core, origin, target, speedC);
      const consumablesT = propPerLyT !== undefined ? timing.distanceLy * propPerLyT : undefined;
      const load = freightLoad(stock, timing.flightYears, options.requestedPayload, consumablesT, massRatio);
      return [{ origin, timing, load, ...(originTier && { tier: originTier }) }];
    });
  return offers.sort(
    (a, b) => a.load.shortage - b.load.shortage || b.load.payload - a.load.payload || a.timing.receiptYears - b.timing.receiptYears,
  )[0];
}

export const timelineSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  epoch_id: z.string().uuid(),
  seat_id: z.string().uuid(),
  civ_gen: z.number().int().positive(),
  kappa_t: z.literal(KAPPA_T),
  initial_snapshot: seatViewSchema,
  frames: z.array(z.object({ t_sim_s: nonnegative, view_version: version, snapshot: seatViewSchema }).strict()),
}).strict();

export function parseRecordedTimeline(raw: unknown) {
  return timelineSchema.parse(raw);
}
export type SeatTimeline = z.infer<typeof timelineSchema>;
export const DEV_CONTEXT: SeatContext = {
  epoch_id: '00000000-0000-4000-8000-000000000001',
  seat_id: '00000000-0000-4000-8000-000000000002',
  civ_gen: 1,
};

/** Representative main-sequence visual absolute magnitudes (M_V, including optical bolometric correction). */
const VISUAL_ABS_MAG: Record<CatalogStar['spectral_type'], number> = {
  O: -5.0,
  B: -1.5,
  A: 1.4,
  F: 3.4,
  G: 4.83,
  K: 6.4,
  M: 11.5,
};

const PARSEC_10_LY = 32.6156;

/** Apparent visual magnitude m_V from spectral type and distance in light-years. */
export function starApparentMagnitude(
  spectralType: CatalogStar['spectral_type'],
  distanceLy: number,
): number {
  const d = Math.max(0.01, distanceLy);
  return VISUAL_ABS_MAG[spectralType] + 5 * Math.log10(d / PARSEC_10_LY);
}

export interface StarDiscoveryInput {
  coreId: string;
  observatoryTier: number;
  surveySteps: number;
  alwaysKnownIds?: Iterable<string>;
}

/**
 * Pure physical neighbor star discovery based on each star's spectral visual luminosity (m_V)
 * and distance (parallax limit) versus the civilization's observatory tier & completed surveys.
 */
export function resolveDiscoveredCatalogIds(
  catalog: PublicCatalog,
  input: StarDiscoveryInput,
): Set<string> {
  const discovered = new Set<string>([input.coreId]);
  if (input.alwaysKnownIds) {
    for (const id of input.alwaysKnownIds) discovered.add(id);
  }
  const obsTier = Math.max(0, Math.min(4, Math.floor(input.observatoryTier)));
  const surveySteps = Math.max(0, Math.floor(input.surveySteps));
  if (obsTier === 0 && surveySteps === 0) return discovered;

  const baseLimMag = [2.0, 6.5, 10.5, 15.0, 20.0] as const;
  const baseParallaxLy = [4.0, 10.0, 18.0, 30.0, 100.0] as const;
  const maxApparentMag = baseLimMag[obsTier]! + surveySteps * 1.5;
  const maxParallaxLy = baseParallaxLy[obsTier]! + surveySteps * 3.5;

  const coreStar = catalog.find(s => s.catalog_id === input.coreId) ?? catalog[0];
  const origin = coreStar?.local_pos_vec3 ?? [0, 0, 0];

  for (const star of catalog) {
    if (discovered.has(star.catalog_id)) continue;
    const distLy = Math.hypot(
      star.local_pos_vec3[0] - origin[0],
      star.local_pos_vec3[1] - origin[1],
      star.local_pos_vec3[2] - origin[2],
    );
    if (distLy <= maxParallaxLy && starApparentMagnitude(star.spectral_type, distLy) <= maxApparentMag) {
      discovered.add(star.catalog_id);
    }
  }
  return discovered;
}

/**
 * Physical neighbor star discovery derived from a SeatViewProjection.
 * M1 reference / replay fixtures (no `self.exploration`) keep the full catalog visible.
 */
export function discoveredCatalogIds(
  view: SeatViewProjection | undefined,
  catalog: PublicCatalog,
): Set<string> {
  if (!view || !view['self.exploration']) {
    return new Set(catalog.map(s => s.catalog_id));
  }

  const telemetry = view['self.telemetry'];
  const network = view['self.network'];
  const coreId = telemetry.core_node_id ?? 'A';
  const alwaysKnown = new Set<string>([coreId]);

  for (const node of network.nodes) alwaysKnown.add(node.node_id);
  for (const req of network.pending_frontier_requests) {
    if (req.target_node_id) alwaysKnown.add(req.target_node_id);
  }
  for (const exp of network.active_expeditions) alwaysKnown.add(exp.target_node_id);

  const dyson = view['self.dyson'];
  const sampledTargets = new Set<string>();
  if (dyson) {
    for (const s of dyson.samples) {
      sampledTargets.add(s.target);
      alwaysKnown.add(s.target);
    }
    if (dyson.campaign?.target) alwaysKnown.add(dyson.campaign.target);
  }

  return resolveDiscoveredCatalogIds(catalog, {
    coreId,
    observatoryTier: telemetry.observatory_tier ?? 0,
    surveySteps: view['self.exploration'].journal.length + sampledTargets.size,
    alwaysKnownIds: alwaysKnown,
  });
}

export function discoveredCatalog(
  view: SeatViewProjection | undefined,
  catalog: PublicCatalog,
): PublicCatalog {
  const ids = discoveredCatalogIds(view, catalog);
  return catalog.filter(s => ids.has(s.catalog_id));
}
