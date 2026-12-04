import { readLegacyTimeline } from './legacy-progression.js';
export { readLegacyProjects } from './legacy-progression.js';
import { z } from 'zod';
import { speciesIdSchema, speciesProfileSchema } from './species.js';
export * from './species.js';
import { jointProjectCommandSchema,jointProjectSchema } from './joint-project.js';
export * from './joint-project.js';
import { dysonOrderSchema, dysonPlanSchema, dysonViewSchema, campaignPlanSchema } from './dyson.js';
export * from './dyson.js';
import { capabilityMultiplier, capabilityNameSchema, capabilityPointsSchema } from './civilization.js';
export * from './civilization.js';
import { surveyIdSchema, surveyFindingSchema, surveySiteInfoSchema, surveyRevisionSchema, surveyCatalogSchema, type SurveyRelease } from './survey.js';
import launchCatalog from './survey-launch.json' with {type:'json'};
export * from './survey.js';
export * from './mechanics.js';
export * from './enums.js';
export * from './admin.js';
export * from './account.js';
// Revision zero also supplies labels for journals written before content publishing.
export const LAUNCH_SURVEY: SurveyRelease = {revision:0, catalog:surveyCatalogSchema.parse(launchCatalog)};
export const SCHEMA_VERSION = '0.11.0' as const;
export const KAPPA_T = 525_960;
export const SIM_SECONDS_PER_YEAR = 31_557_600;
export const EXPEDITION_SPEED_C = 0.1;
export const FULL_SKY_DEG2 = 41_253;
export const MIN_TELESCOPE_OMEGA_DEG2 = [FULL_SKY_DEG2, 4_125.3, 41.25, 0.4125, 2.58e-5] as const;
export const HUMAN_REFERENCE_K = 0.56;
export const START_K_SPREAD = 0.012;
export const MIN_START_K = HUMAN_REFERENCE_K - START_K_SPREAD;
const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const speciesAims = ['independent_living', 'sensory_access'] as const;
export const speciesAimSchema = z.enum(speciesAims);
export type SpeciesAim = z.infer<typeof speciesAimSchema>;
// Each tonne outfits ten participants for one simulation year.
export const MAX_PROGRAMME_YEARS = Math.floor(Number.MAX_SAFE_INTEGER / (SIM_SECONDS_PER_YEAR * 1000));
export const programmeTermSchema = version.min(1).max(MAX_PROGRAMME_YEARS);
export function programmeKitTonnes(participants:number, years:number):number {
  return participants * years / 10;
}
export const programmeParticipantsSchema = version.positive();
export const serviceYearsSchema = z.object({
  independent_living: nonnegative,
  sensory_access: nonnegative,
}).strict();
const speciesProgrammeViewSchema = z.object({
  service_years: serviceYearsSchema,
  active: z.object({
    aim: speciesAimSchema, participants: programmeParticipantsSchema, remaining_sim_s: nonnegative,
  }).strict().nullable(),
}).strict();
const civilizationGeneration=version.min(1).max(2_147_483_647);
export const seatContextSchema = z.object({ epoch_id: z.string().uuid(), seat_id: z.string().uuid(), civ_gen: civilizationGeneration }).strict();
export type SeatContext = z.infer<typeof seatContextSchema>;
export const capabilityScopeSchema = z.enum(['READ_SEAT_VIEW','CONTROL_SPHERE_STEALTH','CONFIGURE_REFLEX','ALLOW_AGENT_TECH_ALLOC','ALLOW_AGENT_STRIKE']);
export const HUMAN_SCOPES = capabilityScopeSchema.options;
export const actorPrincipalSchema = z.object({kind:z.enum(['human','l1_reflex','internal_ai','external_agent']),subject_id:z.string().min(1).max(200),granted_scopes:z.array(capabilityScopeSchema).max(5)}).strict();
export type ActorPrincipal = z.infer<typeof actorPrincipalSchema>;
export const evolutionDimensionSchema = z.enum(['obs','beacon','stealth','strike','persist','world_up','power_plant','workshop','island_power','energy_storage','extractor','dyson_array']);
export type EvolutionDimension = z.infer<typeof evolutionDimensionSchema>;
export function isHomeFacility(dimension:EvolutionDimension):dimension is keyof z.infer<typeof homeFacilitiesSchema> {
  return Object.hasOwn(homeFacilitiesSchema.shape,dimension);
}
export const FACILITY_REFERENCE_T=20;
/** Stored energy in cradle reference power-years, converter power in reference power units. */
export function storageRating(tonnes:number) {
  return {capacity:tonnes/10,converter:tonnes/FACILITY_REFERENCE_T};
}
export function installedCapacity(tonnes:number,points?:number) {
  return (1+tonnes/FACILITY_REFERENCE_T)*capabilityMultiplier(points);
}
export function islandPowerCapacity(tonnes:number,energyPoints?:number) {
  return tonnes/(2*FACILITY_REFERENCE_T)*capabilityMultiplier(energyPoints);
}
const facilityInventorySchema=z.object({count:version,installed_t:nonnegative,last_commissioned_sim_s:nonnegative.optional()}).strict();
export const homeFacilitiesSchema=z.object({
  power_plant:facilityInventorySchema,
  workshop:facilityInventorySchema,
  island_power:facilityInventorySchema.optional(),
  energy_storage:facilityInventorySchema.optional(),
  extractor:facilityInventorySchema.optional(),
  dyson_array:facilityInventorySchema.optional(),
}).strict();
export function constructionDimensions(facilities:z.infer<typeof homeFacilitiesSchema>|undefined) {
  return evolutionDimensionSchema.options.filter(dimension=>!isHomeFacility(dimension) ||
    (dimension!=='dyson_array' && !!facilities?.[dimension]));
}
/** A tonne of installed plant or workshop takes one standard year of local labour. */
export function facilityNominalMs(tonnes:number,labor:number) {
  return Math.max(1,Math.ceil(tonnes*SIM_SECONDS_PER_YEAR*1000/labor));
}
export function engineeringLoad(tonnes:number) { return Math.max(1,tonnes/FACILITY_REFERENCE_T); }
export function engineeringSupply(power:number,industry:number,load:number) {
  const power_ratio=power/load, industry_ratio=industry/load;
  return {power_ratio,industry_ratio,work_rate:Math.min(1,power_ratio,industry_ratio)};
}
export function workingSeconds(nominalMs:number,workRate:number,nowMs:number) {
  const duration=Math.ceil(nominalMs/workRate);
  return Number.isSafeInteger(nowMs+duration) ? duration/1000 : null;
}
const techLevel = version.max(4);
export const techLevelsSchema = z.object({obs:techLevel,beacon:techLevel,stealth:techLevel,strike:techLevel,persist:techLevel}).strict();
const fraction = nonnegative.max(1);
export const constructionSupplySchema = z.object({power:fraction,industry:fraction}).strict();
export const buildQueueItemSchema = z.object({dimension:evolutionDimensionSchema,unit_mass_t:finite.positive().optional(),dyson:dysonOrderSchema.optional(),queued_at_sim_s:nonnegative,
  status:z.enum(['queued','waiting_points','waiting_prerequisite','waiting_supply','waiting_materials']),material_shortage_t:nonnegative.optional()}).strict();
function validProjectSpecification(item:{dimension:EvolutionDimension;target_level?:number;unit_mass_t?:number}) {
  return isHomeFacility(item.dimension) || (item.unit_mass_t===undefined && (item.target_level??0)<=4);
}
export const activeConstructionSchema = z.object({dimension:evolutionDimensionSchema,target_level:version.positive(),unit_mass_t:finite.positive().optional(),
  dyson:dysonOrderSchema.optional(),rem_sim_s:nonnegative.nullable(),rem_real_s:nonnegative.nullable(),progress:fraction.optional()}).strict().refine(validProjectSpecification);
export const allocationPlanItemSchema = z.object({dimension:evolutionDimensionSchema,target_level:version.positive().optional(),unit_mass_t:finite.positive().optional(),min_k:finite.optional()}).strict().superRefine((item,ctx)=>{
  if (item.dimension==='dyson_array') ctx.addIssue({code:'custom',message:'An orbital layout is required'});
  if (!validProjectSpecification(item) || (isHomeFacility(item.dimension) && item.target_level!==undefined)) ctx.addIssue({code:'custom',message:'Facilities take a construction mass and equipment takes a target level'});
  if(item.target_level!==undefined && item.dimension==='world_up' && item.target_level<2)ctx.addIssue({code:'custom',message:'Invalid construction target level'});
});
export const allocationPlanConfigSchema = z.object({enabled:z.boolean(),template_id:z.string().min(1).max(100).optional(),items:z.array(allocationPlanItemSchema).max(20)}).strict();
export const allocationPlanSchema = allocationPlanConfigSchema.extend({cursor_index:version.max(20)}).superRefine((plan,ctx)=>{
  if(plan.cursor_index>plan.items.length)ctx.addIssue({code:'custom',message:'Cursor exceeds plan length'});
});
export type AllocationPlanConfig = z.infer<typeof allocationPlanConfigSchema>;
export const instabilityEventSchema=z.object({
  kind:z.enum(['local_crisis','secession','shield','a1_autonomy','a2_leak','a3_lockup','core_handover','b2_flare','b3_storm','b4_blast','boundary_contact','berserker_contained']),
  t_sim_s:nonnegative,k_lost:nonnegative.optional(),node_id:z.string().optional(),
}).strict();
export const extinctionCauseSchema=z.enum(['ColdWar_SelfDestruct','SDI_System_Collapse','B1a_AsteroidSwarm','B1b_Extinction_Impact','B2_CoreUpheaval','B4_Supernova','strike']);
export type ExtinctionCause=z.infer<typeof extinctionCauseSchema>;
export const posthumousCallbackSchema=z.object({
  event_id:z.string().min(1).max(128),arrive_offset_sim_yr:nonnegative,
  band:z.enum(['ir','radio','nir_laser','neutrino','gw','xray_shock']),
  messenger_class:z.enum(['em','neutrino','gw']),
  strength_tier:z.enum(['weak','strong','monument']),
  coeval:z.boolean(),
}).strict();
const civilizationEndedSchema=z.object({
  extinct:z.literal(true),cause:extinctionCauseSchema,t_extinct_sim_s:nonnegative,
  physical_remnants:z.string().min(1).max(200).optional(),
  posthumous_callbacks:z.array(posthumousCallbackSchema),
}).strict();
export const extinctionReportSchema=z.discriminatedUnion('extinct',[
  z.object({extinct:z.literal(false),posthumous_callbacks:z.array(z.never())}).strict(),
  civilizationEndedSchema,
]);
export const restartCivilizationSchema=z.object({civ_gen:civilizationGeneration}).strict();
export const archivedExtinctionSchema=restartCivilizationSchema.extend({report:civilizationEndedSchema});
export type ArchivedExtinction=z.infer<typeof archivedExtinctionSchema>;
const eventId=z.string().min(1).max(128);
export const b1WarningSchema=z.object({kind:z.literal('b1_warning'),subkind:z.enum(['b1a','b1b']).optional(),event_id:eventId,t_arrive_sim_s:nonnegative,t_impact_sim_s:nonnegative}).strict();
export const b1OutcomeSchema=z.discriminatedUnion('outcome',[
  z.object({event_id:eventId,subkind:z.enum(['b1a','b1b']).optional(),t_sim_s:nonnegative,outcome:z.literal('deflected')}).strict(),
  z.object({event_id:eventId,subkind:z.enum(['b1a','b1b']).optional(),t_sim_s:nonnegative,outcome:z.literal('absorbed')}).strict(),
  z.object({event_id:eventId,subkind:z.enum(['b1a','b1b']).optional(),t_sim_s:nonnegative,outcome:z.literal('damaged'),k_lost:nonnegative,node_destroyed:z.string().optional()}).strict(),
]);
export const cataclysmRecordSchema=z.object({
  kind:z.enum(['b1b','b2','b3','b4','a1','a2','a3','strike_hit']),
  t_sim_s:nonnegative,node_id:z.string().optional(),k_lost:nonnegative.optional(),
}).strict();
export const b1HazardSchema=z.object({
  enabled:z.boolean(),warning:b1WarningSchema.nullable(),last_outcome:b1OutcomeSchema.nullable(),
  recent_events:z.array(cataclysmRecordSchema).max(12).optional(),
}).strict();
export const telescopeTelemetrySchema=z.object({
  theta_deg:finite.min(0).max(360),phi_deg:finite.min(-90).max(90),omega_deg2:finite.positive().max(FULL_SKY_DEG2),
  dwell_real_s:nonnegative,slew_rem_real_s:nonnegative,eta_int:fraction,
}).strict();
export const stealthModeSchema=z.enum(['none','emcon','hemisphere','heat_sink','vent_sink','blackbody_mimic']);
export type StealthMode=z.infer<typeof stealthModeSchema>;
export const stealthTelemetrySchema=z.object({
  mode:stealthModeSchema,axis_vec3:z.tuple([finite,finite,finite]).optional(),
  em_visibility_mult:nonnegative,heat_sink_pct:finite.min(0).max(100),
  heat_vent_rem_real_s:nonnegative,suppressed_rem_sim_s:nonnegative,
}).strict();
export const rayTypeSchema=z.enum(['ping','laser','decoy_probe','kinetic_pulse','rkv','berserker','dyson_beam','induce_grb']);
export type RayType=z.infer<typeof rayTypeSchema>;
export const operationsTelemetrySchema=z.object({
  beacon_cd_rem_real_s:nonnegative,strike_cd_rem_real_s:nonnegative,
  decoy_active_count:version,strikes_in_flight_count:version,
  m_recoil_active:z.boolean(),monument_active:z.boolean(),
}).strict();
export const sectorTelemetrySchema=z.object({
  sector_id:z.string().min(1).max(32),instability_index:nonnegative,
  spectral_type:z.enum(['O','B','A','F','G','K','M']),age_gyr:nonnegative,
  debris_index:nonnegative,flare_index:nonnegative,
}).strict();
export const achievementIdSchema=z.enum(['simultaneous_gaze','cross_generation_echo','shell_lurker','fog_seeker','steady_survivor']);
export type AchievementId=z.infer<typeof achievementIdSchema>;
export const achievementRecordSchema=z.object({id:achievementIdSchema,unlocked_sim_s:nonnegative}).strict();
export const reflexSlotSchema=z.union([z.literal(1),z.literal(2),z.literal(3)]);
export const reflexRuleConfigSchema=z.union([
  z.object({slot:reflexSlotSchema,condition:z.literal('b1_warning'),action:z.literal('deflect_b1')}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('heat_sink_gte_98'),action:z.literal('vent_sink')}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('sdi_gte_80'),action:z.literal('detach_outer_node')}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('sdi_gte_80'),action:z.literal('migrate_seed'),destination_node_id:z.string().min(1).max(128)}).strict(),
]);
export type ReflexRuleConfig=z.infer<typeof reflexRuleConfigSchema>;
export const reflexRuleSchema=z.union([
  z.object({slot:reflexSlotSchema,condition:z.literal('b1_warning'),action:z.literal('deflect_b1'),cooldown_rem_real_s:nonnegative}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('heat_sink_gte_98'),action:z.literal('vent_sink'),cooldown_rem_real_s:nonnegative}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('sdi_gte_80'),action:z.literal('detach_outer_node'),cooldown_rem_real_s:nonnegative}).strict(),
  z.object({slot:reflexSlotSchema,condition:z.literal('sdi_gte_80'),action:z.literal('migrate_seed'),destination_node_id:z.string().min(1).max(128),cooldown_rem_real_s:nonnegative}).strict(),
]);
export const evolutionTelemetryShape = {
  core_node_id:z.string().min(1).max(128).optional(),
  sector:sectorTelemetrySchema.optional(),
  stealth:stealthTelemetrySchema.optional(),
  operations:operationsTelemetrySchema.optional(),
  migration:z.object({destination_node_id:z.string(),t_launch_sim_s:nonnegative,eta_sim_s:nonnegative}).strict().nullable().optional(),
  migrate_cd_rem_real_s:nonnegative.optional(),
  local_clutter_noise_ratio:finite.min(1).optional(),
  achievements:z.array(achievementRecordSchema).max(5).optional(),
  telescope:telescopeTelemetrySchema.optional(),
  home_grid:z.object({independent_capacity:nonnegative,main_grid_online:z.boolean(),repair_remaining_sim_s:nonnegative.nullable(),last_restored_sim_s:nonnegative.optional(),
    storage:z.object({stored_power_years:nonnegative,capacity_power_years:nonnegative,charge_fraction:fraction,net_charge_power:finite}).strict().optional(),
    spares:z.object({reserved_t:nonnegative,rebuild_remaining_t:nonnegative,required_per_impact_t:nonnegative.positive()}).strict().optional()}).strict().optional(),
  home_facilities:homeFacilitiesSchema.extend({power_capacity:nonnegative,industry_capacity:nonnegative,labor:finite.positive()}).optional(),
  construction_estimates:z.array(z.object({dimension:evolutionDimensionSchema,target_level:version.positive(),
    point_cost:nonnegative,material_cost_t:nonnegative.optional(),material_shortage_t:nonnegative.optional(),
    power_ratio:nonnegative.optional(),industry_ratio:nonnegative.optional(),
    nominal_sim_s:nonnegative,working_sim_s:nonnegative.nullable()}).strict().refine(validProjectSpecification)).optional(),
  construction_supply:constructionSupplySchema.extend({power_ratio:nonnegative,industry_ratio:nonnegative,work_rate:fraction}).optional(),
  species: speciesProfileSchema.optional(),
  species_programme:speciesProgrammeViewSchema.optional(),
  capability_points:capabilityPointsSchema.optional(),
  point_production:z.object({reference_per_year:nonnegative,local:nonnegative,stability:nonnegative.max(1),fluctuation:nonnegative}).strict().optional(),
  birth_k:finite.min(MIN_START_K).max(2).optional(),
  birth_traits:z.object({p_pop:finite.positive(),i_sci:finite.positive(),s_org:finite.positive()}).strict().optional(),
  instability:z.object({enabled:z.boolean(),crisis_count:version,shield_available:z.boolean(),last_event:instabilityEventSchema.nullable()}).strict(),
  sdi_mode:z.enum(['fixed','dynamic']),sdi_sampled_sim_s:nonnegative.nullable(),
  sdi_total:nonnegative.max(100),sdi_raw:finite,r_sync_ly:nonnegative.nullable(),
  sdi_breakdown:z.object({involution:nonnegative,concentration:nonnegative,colony:nonnegative,lag:nonnegative,lag_strain_u:nonnegative,technology:finite,pulse:finite,fixed:finite,heat_overload:nonnegative,overlap_arrived:nonnegative}).strict(),
  energy_balance:z.object({
    generated_w:nonnegative, production_w:nonnegative, charging_w:nonnegative, discharging_w:nonnegative,
    unused_w:nonnegative, stored_wh:nonnegative, capacity_wh:nonnegative,
    habitat:z.object({residents:version.positive(),ambient_k:finite.positive(),required_w:nonnegative,supplied_w:nonnegative}).strict().optional(),
  }).strict().optional(),
  local_power:z.object({available_w:nonnegative,used_w:nonnegative}).strict().optional(),
  k_value:finite.nullable(),n_eff_stars:finite.min(1),stage:z.enum(['single_planet','multi_planet','multi_star']),
  progression_model:z.literal('local_engineering_v1').optional(),n_worlds:version.min(1).max(4),tech_levels_5:techLevelsSchema,
  active_construction:activeConstructionSchema.nullable(),build_queue:z.array(buildQueueItemSchema).max(5),
  allocation_plan:allocationPlanSchema,
  evo_points_avail:nonnegative,evo_points_earned_total:nonnegative,
  v_e_rate_per_real_h:nonnegative,v_e_rate_per_sim_yr:nonnegative,
  pi_productivity:z.object({total:nonnegative,pi_exp:nonnegative,xi_stochastic_factor:nonnegative}).strict(),
};
// M1 currently resolves a disclosed catalog target; direction-only navigation is deferred.
export const expeditionCargoSchema = z.enum(['station', 'redundant', 'repair']);
// Legacy cargo is accepted for replay and idempotent command retries.
export const seatActionSchema = z.discriminatedUnion('type',[
  jointProjectCommandSchema,
  z.object({type:z.literal('build_dyson_batch'),plan:dysonPlanSchema,replace_index:version.optional()}).strict(),
  z.object({type:z.literal('decommission_dyson_batch'),batch_index:version}).strict(),
  campaignPlanSchema.extend({type:z.literal('observe_star')}),
  z.object({type:z.literal('stop_photometry')}).strict(),
  constructionSupplySchema.extend({type:z.literal('set_construction_supply')}),
  z.object({type:z.literal('set_storage_charge'),fraction}).strict(),
  z.object({type:z.literal('set_extraction_power'),fraction}).strict(),
  z.object({type:z.literal('transfer_repair_parts'),tonnes:finite.refine(n=>n!==0)}).strict(),
  z.object({type:z.literal('start_species_programme'),aim:speciesAimSchema,participants:programmeParticipantsSchema,years:programmeTermSchema}).strict(),
  z.object({type:z.literal('invest_capability'),capability:capabilityNameSchema,points:finite.positive()}).strict(),
  z.object({type:z.literal('analyze_survey'),node_id:z.string().min(1).max(128),site:surveyIdSchema, survey_revision:surveyRevisionSchema.optional()}).strict(),
  z.object({type:z.literal('dispatch_expedition'),target_node_id:z.string().min(1).max(128),drive_mode:z.literal('standard_010c').optional(),cargo:expeditionCargoSchema.optional(),payload_t:finite.positive().optional()}).strict(),
  z.object({type:z.literal('request_station_access'),node_id:z.string().min(1).max(128),dispatch_t:nonnegative,share_survey:z.boolean(),share_observations:z.boolean().optional(),allow_construction:z.boolean().optional(),term_years:finite.positive()}).strict(),
  z.object({type:z.literal('orient_telescope'),theta_deg:finite.min(0).max(360),phi_deg:finite.min(-90).max(90),omega_deg2:finite.positive().max(FULL_SKY_DEG2)}).strict(),
  z.object({type:z.literal('set_stealth_mode'),mode:stealthModeSchema,axis_vec3:z.tuple([finite,finite,finite]).optional()}).strict(),
  z.object({
    type:z.literal('emit_directed_ray'),ray_type:rayTypeSchema,local_dir_vec3:z.tuple([finite,finite,finite]),
    options:z.object({decoy_radius:nonnegative.positive().optional(),target_node_id:z.string().min(1).max(128).optional(),message:z.string().max(280).optional()}).strict().optional(),
  }).strict(),
  z.object({type:z.literal('abandon_node'),node_id:z.string().min(1).max(128)}).strict(),
  z.object({type:z.literal('migrate_seed'),destination_node_id:z.string().min(1).max(128)}).strict(),
  z.object({type:z.literal('configure_sentinel_reflex'),trigger_mode:z.enum(['offline_only','always_armed']).optional(),rules:z.array(reflexRuleConfigSchema).max(3).optional()}).strict(),
  z.object({type:z.literal('set_node_coordination'),node_id:z.string().min(1).max(128),mode:z.enum(['detach_outer_node','sync'])}).strict(),
  z.object({type:z.literal('deflect_b1'),event_id:eventId}).strict(),
  z.object({type:z.literal('allocate_evolution_point'),dimension:evolutionDimensionSchema,node_id:z.string().min(1).max(128).optional(),unit_mass_t:finite.positive().optional(),queue_op:z.enum(['enqueue','remove_at']).optional(),queue_index:version.max(4).optional()}).strict(),
  allocationPlanConfigSchema.extend({type:z.literal('configure_allocation_plan')})
]);
export const seatCommandSchema = seatContextSchema.extend({command_id:z.string().uuid().refine(v=>v[14]==='7','UUIDv7 required'),base_view_version:version,principal:actorPrincipalSchema,action:seatActionSchema}).strict().superRefine(({action},ctx)=>{
  if(action.type==='allocate_evolution_point' && action.dimension==='dyson_array' && action.queue_op!=='remove_at')ctx.addIssue({code:'custom',message:'Use build_dyson_batch with an orbital layout'});
  if(action.type==='allocate_evolution_point' && ((action.queue_op==='remove_at') !== (action.queue_index!==undefined)))ctx.addIssue({code:'custom',path:['action','queue_index'],message:'queue_index is required only for remove_at'});
  if(action.type==='allocate_evolution_point' && action.unit_mass_t!==undefined && (!isHomeFacility(action.dimension) || action.queue_op==='remove_at'))ctx.addIssue({code:'custom',path:['action','unit_mass_t'],message:'Only new facility projects take a construction mass'});
  if(action.type==='allocate_evolution_point' && action.node_id!==undefined && (!isHomeFacility(action.dimension) || action.queue_op==='remove_at'))ctx.addIssue({code:'custom',path:['action','node_id'],message:'Remote construction targets facility projects only'});
  if(action.type==='set_stealth_mode'){
    if((action.mode==='hemisphere') !== (action.axis_vec3!==undefined))ctx.addIssue({code:'custom',path:['action','axis_vec3'],message:'axis_vec3 is required only for hemisphere stealth'});
    if(action.axis_vec3 && Math.hypot(...action.axis_vec3)===0)ctx.addIssue({code:'custom',path:['action','axis_vec3'],message:'Non-zero axis required'});
  }
  if(action.type==='emit_directed_ray' && Math.hypot(...action.local_dir_vec3)===0){
    ctx.addIssue({code:'custom',path:['action','local_dir_vec3'],message:'Non-zero direction required'});
  }
  if(action.type==='configure_sentinel_reflex'){
    if(action.trigger_mode===undefined && action.rules===undefined)ctx.addIssue({code:'custom',path:['action'],message:'Specify trigger_mode or rules'});
    if(action.rules && new Set(action.rules.map(r=>r.slot)).size!==action.rules.length)ctx.addIssue({code:'custom',path:['action','rules'],message:'Duplicate reflex slot'});
  }
});
export type SeatCommandEnvelope = z.infer<typeof seatCommandSchema>;
export const commandResultSchema = z.object({command_id:z.string().uuid(),accepted:z.literal(true),exp_id:z.string().optional(),view_version:version}).strict();
export type CommandResult = z.infer<typeof commandResultSchema>;
const localGovernmentSchema=z.object({since_sim_s:nonnegative,repair_reserve_t:nonnegative}).strict();
export function stationAllocatableStock(stock:number, government?:z.infer<typeof localGovernmentSchema>) {
  return Math.max(0,stock-(government?.repair_reserve_t ?? 0));
}
export const nodeReportSchema = z.object({node_id:z.string(),founding_species_id:speciesIdSchema.optional(),local_government:localGovernmentSchema.optional(),last_confirmed_status:z.enum(['confirmed','detached_autonomous','lost','destroyed','seceded']),t_source_sim_s:nonnegative,t_arrive_sim_s:nonnegative}).strict();
export const stationAccessSchema=z.object({
  pending:z.object({id:z.string().uuid(),dispatch_t:nonnegative,share_survey:z.boolean(),share_observations:z.boolean().optional(),allow_construction:z.boolean().optional(),term_years:finite.positive()}).strict().optional(),
  survey_received:z.literal(true).optional(),
  observations:z.object({granted_source_sim_s:nonnegative,valid_until_sim_s:nonnegative}).strict().optional(),
  construction:z.object({valid_until_sim_s:nonnegative}).strict().optional(),
  facilities:z.object({power_plant_t:nonnegative,workshop_t:nonnegative}).strict().optional(),
  dispatch:z.object({remaining_t:nonnegative,valid_until_sim_s:nonnegative,
    approval:z.object({requested_t:finite.positive(),offered_t:nonnegative,decided_sim_s:nonnegative}).strict().optional(),
  }).strict().refine(grant=>!grant.approval || (grant.remaining_t<=grant.approval.offered_t &&
    grant.approval.offered_t<=grant.approval.requested_t && grant.approval.decided_sim_s<=grant.valid_until_sim_s)).optional(),
  last_reply_sim_s:nonnegative.optional(),timed_out:z.literal(true).optional(),
}).strict();
export const linkReportSchema = z.object({from_node_id:z.string(),to_node_id:z.string(),available:z.boolean(),t_source_sim_s:nonnegative,t_arrive_sim_s:nonnegative,valid_until_sim_s:nonnegative}).strict();
export const expeditionFailures = ['ship_lost', 'station_failed'] as const;
export type ExpeditionFailure = typeof expeditionFailures[number];
export function isExpeditionFailure(status: string): status is ExpeditionFailure {
  return status === 'ship_lost' || status === 'station_failed';
}
export function permitsFollowup(status: string) { return status === 'incomplete' || status === 'relay_only' || isExpeditionFailure(status); }
export const frontierRequestSchema = z.object({request_id:z.string(),intent:z.enum(['join','leave']),t_created_sim_s:nonnegative,t_sent_sim_s:nonnegative.optional(),status:z.enum(['pending','confirmed','timeout','incomplete','relay_only',...expeditionFailures]),target_node_id:z.string().optional()}).strict();
const vec3 = z.tuple([finite,finite,finite]);
export const expeditionSchema = z.object({exp_id:z.string(),target_node_id:z.string(),t_launch_sim_s:nonnegative,eta_sim_s:nonnegative,origin_local_pos_vec3:vec3,target_local_pos_vec3:vec3,speed_c:z.literal(EXPEDITION_SPEED_C),cargo:expeditionCargoSchema.optional(),payload_t:finite.positive().optional(),reported_progress:z.number().min(0).max(1).optional(),status:z.enum(['scheduled','in_flight','awaiting_receipt','confirmed','timeout','incomplete','relay_only',...expeditionFailures])}).strict();
const observationBase = {event_id:z.string(),t_arrive_sim_s:nonnegative,band:z.enum(['ir','radio','nir_laser','neutrino','gw','xray_shock']),messenger_class:z.enum(['em','neutrino','gw']),snr_current:finite.min(1),dissipation_margin_ratio:finite.min(1),coarse_dir_vec3:vec3,dir_sigma_rad:nonnegative};
// Strict variants keep neutrino and non-triangulated GW in the weak category even at high SNR.
export const observationSchema = z.discriminatedUnion('kind',[
  z.object({...observationBase,kind:z.literal('weak')}).strict(),
  z.object({...observationBase,kind:z.literal('bearing'),messenger_class:z.literal('em'),snr_current:finite.min(5),local_dir_vec3:vec3,is_decoy_verified:z.boolean().optional(),ping_payload:z.string().max(280).optional()}).strict(),
  z.object({...observationBase,kind:z.literal('ranged'),messenger_class:z.enum(['em','gw']),snr_current:finite.min(5),local_dir_vec3:vec3,is_decoy_verified:z.boolean().optional(),ping_payload:z.string().max(280).optional(),ranging_evidence:z.enum(['catalog_match','parallax','two_way_echo','gw_triangulation']),local_pos_vec3:vec3,target_node_id:z.string(),navigation_node_id:z.string().optional(),t_source_sim_s:nonnegative,pos_sigma_ly:nonnegative,local_velocity_vec3:vec3,vel_sigma_mps:nonnegative,progenitor_unstable:z.boolean()}).strict()
]).superRefine((v,ctx)=>{
  const channel = v.band==='neutrino'?'neutrino':v.band==='gw'?'gw':'em';
  if(v.messenger_class!==channel)ctx.addIssue({code:'custom',message:'Band and messenger class must match'});
  if(v.kind==='weak' && v.messenger_class==='em' && v.snr_current>=5)ctx.addIssue({code:'custom',message:'EM at SNR >=5 uses bearing or ranged schema'});
  if(v.kind==='ranged' && ((v.messenger_class==='gw')!==(v.ranging_evidence==='gw_triangulation')))ctx.addIssue({code:'custom',message:'GW requires triangulation evidence'});
});
// A versioned M1 subset, not a claim that the complete M3 telemetry is implemented.
export const seatViewSchema = seatContextSchema.extend({
  schema_version:z.literal(SCHEMA_VERSION),view_version:version,t_sim_s:nonnegative,
  'self.telemetry':z.object({...evolutionTelemetryShape,cradle_span_ly:nonnegative,active_sync_span_ly:nonnegative,expeditions_in_flight_count:version,controlled_node_count:version,detached_autonomous_node_count:version,known_reachable_node_count:version,r_persist:nonnegative}).strict(),
  'self.network':z.object({nodes:z.array(nodeReportSchema),links:z.array(linkReportSchema),active_expeditions:z.array(expeditionSchema),pending_frontier_requests:z.array(frontierRequestSchema),freight_draws:z.record(nonnegative).optional(),
    joint_projects:z.array(jointProjectSchema).optional(),station_access:z.record(stationAccessSchema).optional(),freight_remainders:z.record(nonnegative).optional(),home_freight:z.object({stock:nonnegative,capacity_t:nonnegative.optional(),construction_rate:nonnegative,packing_rate:nonnegative,
      feedstock:z.object({stock_t:nonnegative,capacity_t:nonnegative,extraction_power_fraction:fraction,mining_t_per_year:nonnegative,components_t_per_year:nonnegative}).strict().optional()}).strict().optional()}).strict(),
  'self.exploration':z.object({systems:z.array(z.string()),journal:z.array(surveyFindingSchema),sites:z.array(surveySiteInfoSchema).optional(),revision:surveyRevisionSchema.optional()}).strict().optional(),
  'self.dyson':dysonViewSchema.optional(),
  'lightcone.wavefronts':z.array(observationSchema),
  'hazards.b1':b1HazardSchema,
  'sentinel.reflex_rules':z.object({max_slots:z.literal(3),trigger_mode:z.enum(['offline_only','always_armed']),grace_period_real_s:nonnegative,armed_now:z.boolean(),active_rules:z.array(reflexRuleSchema).max(3)}).strict(),
  'extinction.report':extinctionReportSchema
}).strict();
export type SeatViewProjection = z.infer<typeof seatViewSchema>;
export const publicCatalogSchema = z.array(z.object({catalog_id:z.string(),label:z.string(),local_pos_vec3:vec3,spectral_type:z.enum(['O','B','A','F','G','K','M']),progenitor_unstable:z.boolean().optional()}).strict());
export type PublicCatalog = z.infer<typeof publicCatalogSchema>;
export type CatalogStar = PublicCatalog[number];
/** Per-light-year balance parameters on the actual flight leg. */
export function knownStationProgress(routes: readonly z.infer<typeof expeditionSchema>[]) {
  // Historical relays had no measured fraction. Credit half a station on migration.
  return routes.reduce((best, route) => Math.max(best, route.reported_progress ?? (route.status === 'relay_only' ? 0.5 : 0)), 0);
}
export function expeditionRisk(distanceLy: number, support = 1, progress = 0) {
  if (!Number.isFinite(distanceLy) || distanceLy < 0 || !Number.isFinite(support) || support < 0 ||
      !Number.isFinite(progress) || progress < 0 || progress > 1) throw new RangeError('Invalid expedition conditions');
  const shipLoss = -Math.expm1(-0.01 * distanceLy);
  const workHazard = support === 0 ? Infinity : 0.005 * distanceLy / support;
  const remainingHazard = progress === 1 ? 0 : workHazard * (1 - progress);
  const survival = Math.exp(-0.01 * distanceLy);
  return { shipLoss, workHazard, stationFailure: survival * -Math.expm1(-remainingHazard),
    success: survival * Math.exp(-remainingHazard) };
}
export function starDistanceLy(a: CatalogStar, b: CatalogStar): number {
  const [x, y, z] = a.local_pos_vec3, [otherX, otherY, otherZ] = b.local_pos_vec3;
  return Math.hypot(x - otherX, y - otherY, z - otherZ);
}
export function directionFromAngles(thetaDeg: number, phiDeg: number): [number, number, number] {
  const theta = thetaDeg * Math.PI / 180, phi = phiDeg * Math.PI / 180;
  return [Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi)];
}
export function anglesFromDirection([x, y, z]: readonly [number, number, number]): { theta_deg: number; phi_deg: number } {
  const norm = Math.hypot(x, y, z) || 1;
  const theta = (Math.atan2(y / norm, x / norm) * 180 / Math.PI + 360) % 360;
  const phi = Math.asin(Math.max(-1, Math.min(1, z / norm))) * 180 / Math.PI;
  return { theta_deg: theta, phi_deg: phi };
}
export function nearestExpeditionOrigin(catalog: PublicCatalog, target: CatalogStar, activeIds: readonly string[]): CatalogStar | undefined {
  return catalog.filter(star => activeIds.includes(star.catalog_id))
    .sort((a, b) => starDistanceLy(a, target) - starDistanceLy(b, target))[0];
}
/** Earliest timings from the command at the core, assuming immediate local deployment. */
export function expeditionTiming(core: CatalogStar, origin: CatalogStar, target: CatalogStar) {
  const distanceLy = starDistanceLy(origin, target);
  const commandYears = starDistanceLy(core, origin);
  const flightYears = distanceLy * (1 / EXPEDITION_SPEED_C);
  const returnDistanceLy = starDistanceLy(target, core);
  const arrivalYears = commandYears + flightYears;
  return { distanceLy, commandYears, flightYears, returnDistanceLy, arrivalYears,
    receiptYears: arrivalYears + returnDistanceLy };
}
export const FREIGHT_CAPACITY_T = 60;
export const FREIGHT_T_PER_YEAR = 2;
export const REFERENCE_PAYLOAD_T = 20;
export function stationFreightStock(now:number,anchor:number,remainder=0) {
  return Math.min(FREIGHT_CAPACITY_T,remainder+FREIGHT_T_PER_YEAR*Math.max(0,now-anchor)/SIM_SECONDS_PER_YEAR);
}
export function expeditionSupport(productivity:number, payload:number = REFERENCE_PAYLOAD_T, industry = 0) {
  return productivity * (payload / REFERENCE_PAYLOAD_T) * capabilityMultiplier(industry);
}
/** One tonne of consumables per flight year. Command and receipt propagation use no ship stores. */
export function freightLoad(stock: number, flightYears: number, requestedPayload?: number) {
  const consumables = flightYears;
  const available = stock - consumables;
  const payload = requestedPayload ?? Math.max(0, available);
  return { stock, consumables, payload, shortage: Math.max(0, payload - available),
    remainder: Math.max(0, available - payload) };
}
/** Prefer a hub that can supply the request. Break ties on delivered mass, then time to receipt. */
export function freightRoute(catalog: PublicCatalog, target: CatalogStar, nodes: readonly z.infer<typeof nodeReportSchema>[],
  draws: Record<string,number>, now: number, homeStock?:number,
  options: {requestedPayload?:number; remainders?:Record<string,number>;stationAccess?:Record<string,z.infer<typeof stationAccessSchema>>; coreId?:string} = {}) {
  const coreNodeId = options.coreId ?? 'A';
  const core = catalog.find(star => star.catalog_id === coreNodeId);
  if (!core) return;
  const offers = nodes.filter(node => node.last_confirmed_status === 'confirmed' || (options.stationAccess && node.last_confirmed_status==='detached_autonomous')).flatMap(node => {
    const origin = catalog.find(star => star.catalog_id === node.node_id);
    if (!origin) return [];
    const anchor = draws[node.node_id] ?? (node.node_id === coreNodeId ? -Infinity : node.t_arrive_sim_s);
    const stock = node.node_id === coreNodeId && homeStock !== undefined ? homeStock
      : stationFreightStock(now,anchor,options.remainders?.[node.node_id]);
    const timing = expeditionTiming(core, origin, target);
    let available=stock;
    if (options.stationAccess && node.node_id!==coreNodeId) {
      const grant=options.stationAccess[node.node_id]?.dispatch;
      if (!grant || !grant.remaining_t || now+timing.commandYears*SIM_SECONDS_PER_YEAR>=grant.valid_until_sim_s) return [];
      available=Math.min(stationAllocatableStock(stock,node.local_government),grant.remaining_t);
    }
    const load=freightLoad(available,timing.flightYears,options.requestedPayload);
    return [{origin,timing,load:{...load,remainder:Math.max(0,stock-load.consumables-load.payload)}}];
  });
  return offers.sort((a,b) => a.load.shortage-b.load.shortage || b.load.payload-a.load.payload
    || a.timing.receiptYears-b.timing.receiptYears)[0];
}
export const timelineSchema = z.object({schema_version:z.literal(SCHEMA_VERSION),epoch_id:z.string().uuid(),seat_id:z.string().uuid(),civ_gen:z.number().int().positive(),kappa_t:z.literal(KAPPA_T),initial_snapshot:seatViewSchema,frames:z.array(z.object({t_sim_s:nonnegative,view_version:version,snapshot:seatViewSchema}).strict())}).strict();
export function parseRecordedTimeline(raw:unknown) {
  const old=typeof raw==='object' && raw!==null && 'schema_version' in raw && (raw.schema_version==='0.9.0' || raw.schema_version==='0.10.0');
  return timelineSchema.parse(old ? readLegacyTimeline(raw,SCHEMA_VERSION) : raw);
}
export type SeatTimeline = z.infer<typeof timelineSchema>;
export const DEV_CONTEXT: SeatContext = {epoch_id:'00000000-0000-4000-8000-000000000001',seat_id:'00000000-0000-4000-8000-000000000002',civ_gen:1};
