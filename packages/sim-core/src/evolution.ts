import { dysonOrderSchema, dysonBatchSchema, orbitalThermalBounds, swarmOutput } from '@stars/contracts';
import { z } from 'zod';
import {
  KAPPA_T, MIN_START_K, SIM_SECONDS_PER_YEAR, FREIGHT_CAPACITY_T, FREIGHT_T_PER_YEAR, buildQueueItemSchema, evolutionDimensionSchema,
  techLevelsSchema, allocationPlanSchema, type AllocationPlanConfig, type EvolutionDimension, type SeatCommandEnvelope,
  programmeKitTonnes, programmeParticipantsSchema, programmeTermSchema, speciesAimSchema, serviceYearsSchema, type SpeciesAim,
  capabilityPointsSchema, constructionSupplySchema, constructionDimensions, isHomeFacility,
  homeFacilitiesSchema, FACILITY_REFERENCE_T, installedCapacity, islandPowerCapacity, storageRating, capabilityMultiplier, facilityNominalMs, engineeringLoad, engineeringSupply, workingSeconds, type CivilizationCapability,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { stabilityStateSchema,createStability,sampleStability,projectStability,stabilitySignature,stabilityNetwork } from './stability.js';
import { growthStateSchema,createGrowth,kAt,resetSlope,sampleXi,advanceNoise,segmentPoints,humanReferenceRate,humanReferencePoints,GROWTH_STEP_MS,type GrowthOptions } from './growth.js';
import { activeMechanics } from './runtime-config.js';

const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const YEAR_MS = SIM_SECONDS_PER_YEAR * 1000;
export const GRID_PARTS_PER_IMPACT_T=7;
const REBUILD_MS_PER_T=2*YEAR_MS;
export const BASE_EXTRACTION_SHARE=0.25;
const RAW_CAPACITY_T=60;
const TECH_YEARS = [15,45,90,180] as const;
const TECH_MATERIALS_T = [5,15,30,60] as const;

/** Explicit SDI inputs remain available for fixed reference simulations. */
export const evolutionInputsSchema = z.object({
  k_value:z.number().finite(),
  xi:z.number().finite().min(-0.65).max(0.65),
  sdi_fraction:nonnegative.max(1),
  p_pop:z.number().finite().min(0.88).max(1.12),
  i_sci:z.number().finite().min(0.90).max(1.10),
}).strict();
export const evolutionStateSchema = z.object({
  habitat:z.object({residents:integer.positive(),ambient_k:z.number().finite().positive(),required_w:nonnegative}).strict().optional(),
  power_meter:z.object({reference_k:z.number().finite().refine(k=>Number.isFinite(10**(6+10*k)) && 10**(6+10*k)>0),lost_main_units:nonnegative}).strict().optional(),
  home_facilities:homeFacilitiesSchema.optional(),
  swarm:z.object({host:z.string(),power:nonnegative.default(0),batches:z.array(dysonBatchSchema.extend({loss_report_year:nonnegative.optional()}))}).strict().optional(),
  grid_repair:z.object({at_ms:integer,work_left_ms:nonnegative.positive(),rebuild_left_ms:nonnegative.optional()}).strict().optional(),
  grid_spares_t:nonnegative.optional(),
  lockup_until_sim_ms:integer.optional(),
  storage:z.object({at_ms:integer,stored:nonnegative,charge_fraction:nonnegative.max(1)}).strict().optional(),
  grid_last_restored_ms:integer.optional(),
  construction_economy:z.literal('materials_v1').optional(),
  construction_supply:constructionSupplySchema.optional(),
  home_freight:z.object({at_ms:integer,stock:nonnegative,feedstock:z.object({
    stock_t:nonnegative.max(RAW_CAPACITY_T),extraction_power_fraction:nonnegative.max(1),
  }).strict().optional()}).strict().optional(),
  species_programme:z.object({
    service_years:serviceYearsSchema,
    active:z.object({aim:speciesAimSchema,participants:programmeParticipantsSchema,years:programmeTermSchema,started_ms:integer}).strict().nullable(),
  }).strict().optional(),
  capability_points:capabilityPointsSchema.optional(),
  birth_k:z.number().finite().min(MIN_START_K).max(2).optional(),
  inputs:evolutionInputsSchema,
  growth:growthStateSchema.nullable().default(null),
  stability:stabilityStateSchema.nullable().default(null),
  halted_sim_ms:integer.nullable().default(null),
  progression_model:z.literal('local_engineering_v1').optional(),n_worlds:integer.min(1).max(4),tech_levels_5:techLevelsSchema,
  // Anchored integration avoids dependence on HTTP polling or offline step size.
  anchor_sim_ms:integer,initial_points:nonnegative,spent_points:nonnegative,
  allocation_plan:allocationPlanSchema.default({enabled:false,cursor_index:0,items:[]}),
  plan_target_level:integer.positive().nullable().default(null),
  build_queue:z.array(buildQueueItemSchema.omit({material_shortage_t:true}).extend({plan_index:integer.max(19).optional()})).max(5),
  active_construction:z.object({
    dimension:evolutionDimensionSchema,target_level:integer.positive(),unit_mass_t:nonnegative.positive().optional(),
    dyson:dysonOrderSchema.optional(),started_sim_ms:integer,finishes_sim_ms:integer.nullable(),plan_index:integer.max(19).optional(),
    work:z.object({at_ms:integer,completed_ms:nonnegative}).strict().optional(),
  }).strict().nullable(),
}).strict();
export type EvolutionState = z.infer<typeof evolutionStateSchema>;
type Construction = NonNullable<EvolutionState['active_construction']>;
export interface EvolutionOptions {
  progression_model?:'local_engineering_v1';
  inputs?: Partial<z.infer<typeof evolutionInputsSchema>>;
  n_worlds?: number;
  tech_levels_5?: Partial<z.infer<typeof techLevelsSchema>>;
  initial_points?: number;
  growth?: GrowthOptions;
  dynamic_sdi?: boolean;
  s_org?: number;
}
export function createEvolution(anchorSimMs = 0, options:EvolutionOptions = {}):EvolutionState {
  const state=evolutionStateSchema.parse({
    inputs:{k_value:options.growth ? 0.56 : 1.10,xi:0,sdi_fraction:0,p_pop:1,i_sci:1,...options.inputs},
    growth:options.growth ? createGrowth(anchorSimMs,options.growth,options.n_worlds??1) : null,
    ...(options.progression_model && {progression_model:options.progression_model}),n_worlds:options.n_worlds ?? 1,
    tech_levels_5:{obs:0,beacon:0,stealth:0,strike:0,persist:0,...options.tech_levels_5},
    anchor_sim_ms:anchorSimMs,initial_points:options.initial_points ?? 0,spent_points:0,
    build_queue:[],active_construction:null,
  });
  z.number().min(MIN_START_K).max(2).parse(state.inputs.k_value);
  if(state.growth){
    state.inputs.xi=sampleXi(state.growth,anchorSimMs);
    if(options.dynamic_sdi){
      state.stability=createStability(anchorSimMs,options.s_org??1);
      sampleStability(state,anchorSimMs,1);
    }
    refreshSlope(state);
  }
  return state;
}
export function productivity(state:EvolutionState,now=state.growth?.segment_sim_ms??state.anchor_sim_ms) {
  now=state.halted_sim_ms??now;
  const k=state.power_meter ? state.inputs.k_value : kAt(state.inputs,state.growth,now);
  const pi_exp = Math.exp(1.35 * (k - 0.56));
  const xi_stochastic_factor = Math.exp(state.inputs.xi);
  return {pi_exp,xi_stochastic_factor,total:state.halted_sim_ms===null ? pi_exp * xi_stochastic_factor * (1-state.inputs.sdi_fraction) : 0};
}
export function swarmPower(state:EvolutionState) {
  return state.swarm?.power??0;
}
function updateSwarmPower(state:EvolutionState) {
  const swarm=state.swarm!;
  swarm.power=swarmOutput(swarm.batches.filter(b=>b.host===swarm.host && b.end_year===undefined)).power;
}
// Older saves cached separate harvest groups for the longitudes 0 and 360 degrees.
export function restoreSwarmPower(state: EvolutionState, now: number) {
  const swarm = state.swarm;
  if (!swarm || state.halted_sim_ms !== null) return;
  const active = swarm.batches.filter(b => b.host === swarm.host && b.end_year === undefined);
  if (!active.some(b => b.plan.pole_lon === 360) || !active.some(b => b.plan.pole_lon === 0)) return;
  const { power } = swarmOutput(active);
  if (power === swarm.power) return;
  commitGridLoads(state, now);
  commitStorage(state, now);
  swarm.power = power;
  updateCompletion(state);
  settleEvolution(state,now,state.growth!.confirmed_stars);
}
export function generatingCapacity(state:EvolutionState,mainOnline=!state.grid_repair) {
  const installed=state.home_facilities;
  const independent=islandPowerCapacity(installed?.island_power?.installed_t??0,state.capability_points?.energy);
  const main=installedCapacity(installed?.power_plant.installed_t??0,state.capability_points?.energy);
  const survivingMain=Math.max(0,main-(state.power_meter?.lost_main_units??0));
  return {
    power_capacity:independent+(mainOnline ? survivingMain+swarmPower(state) : 0),
    industry_capacity:installedCapacity(installed?.workshop.installed_t??0,state.capability_points?.industry),
  };
}
function wattsPerUnit(state: EvolutionState) {
  return 10 ** (6 + 10 * state.power_meter!.reference_k);
}
function habitatLoad(state: EvolutionState) {
  return state.habitat && state.power_meter ? state.habitat.required_w / wattsPerUnit(state) : 0;
}
// Storage and production consume the same supply left after habitat support.
function storageFlow(state:EvolutionState,generation=generatingCapacity(state)) {
  const bank=state.storage;
  if (!bank) return 0;
  const rating=storageRating(state.home_facilities?.energy_storage?.installed_t??0);
  const supply = generation.power_capacity;
  const habitat = habitatLoad(state);
  const productionSupply = Math.max(0, supply - habitat);
  const shortage = state.grid_repair ? habitat + generation.industry_capacity - supply : habitat - supply;
  if (shortage > 0 && bank.stored > 0) return -Math.min(rating.converter, shortage);
  if (state.grid_repair || bank.stored >= rating.capacity) return 0;
  return Math.min(rating.converter, productionSupply,
    Math.max(productionSupply - generation.industry_capacity, supply * bank.charge_fraction));
}
function homeCapacity(state:EvolutionState) {
  const gen=generatingCapacity(state);
  return {...gen,power_capacity:Math.max(0,gen.power_capacity-storageFlow(state,gen)-habitatLoad(state))};
}
// All rates here use the same cradle reference unit. Only the public reading converts to W and Wh.
function localPower(state:EvolutionState) {
  const gen = generatingCapacity(state);
  const online = state.halted_sim_ms === null;
  const generated = online ? gen.power_capacity : 0;
  const flow = online ? storageFlow(state,gen) : 0;
  const charging = Math.max(0,flow), discharging = Math.max(0,-flow);
  const available = generated + discharging;
  const habitat = Math.min(available, habitatLoad(state));
  const production = Math.min(gen.industry_capacity, Math.max(0, available - habitat - charging));
  const used = Math.min(available, habitat + production + charging);
  return {available,used,generated,charging,discharging,production,habitat,unused:available-used};
}

function energyBalance(state: EvolutionState, now: number) {
  const rates = localPower(state);
  const unit = wattsPerUnit(state);
  const unitWh = unit * (SIM_SECONDS_PER_YEAR / 3600);
  const rating = storageRating(state.home_facilities?.energy_storage?.installed_t ?? 0);
  return {
    generated_w: rates.generated * unit, production_w: rates.production * unit,
    charging_w: rates.charging * unit, discharging_w: rates.discharging * unit, unused_w: rates.unused * unit,
    stored_wh: state.storage ? storedEnergy(state, now) * unitWh : 0, capacity_wh: rating.capacity * unitWh,
    ...(state.habitat && state.halted_sim_ms === null && {habitat: {...state.habitat,
      supplied_w: rates.habitat >= habitatLoad(state) ? state.habitat.required_w : rates.habitat * unit}}),
  };
}

export function powerReading(state:EvolutionState) {
  if (!state.power_meter || !state.home_facilities) return;
  const {available,used}=localPower(state);
  const referenceK=state.power_meter.reference_k;
  const wattsPerUnit=10**(6+10*referenceK);
  return {available_w:available*wattsPerUnit,used_w:used*wattsPerUnit,
    k:used>0 ? referenceK+Math.log10(used)/10 : null};
}

function operatingK(state:EvolutionState,now:number) {
  const reading=powerReading(state);
  return reading ? reading.k : kAt(state.inputs,state.growth,now);
}

// At migration, one unit is calibrated at the last operating point. A dark grid
// uses its normal connected load so the first restoration retains the saved scale.
export function installPowerMeter(state:EvolutionState,now:number) {
  if (state.power_meter || !state.home_facilities || !state.growth) return;
  commitGrowthSegment(state,now);
  const {used}=localPower(state);
  const connected=generatingCapacity(state,true);
  const normal=used || Math.min(connected.power_capacity,connected.industry_capacity);
  state.power_meter={reference_k:state.inputs.k_value-Math.log10(normal)/10,lost_main_units:0};
  state.growth.k_slope_per_yr=0;
  state.inputs.k_value=powerReading(state)?.k ?? state.inputs.k_value;
  sampleStability(state,now,state.growth.confirmed_stars);
}

function refreshSlope(state:EvolutionState) {
  if (state.power_meter && state.home_facilities) state.growth!.k_slope_per_yr=0;
  else resetSlope(state.inputs,state.growth!);
}

function storageBoundary(state:EvolutionState) {
  const flow=storageFlow(state);
  if (!flow) return Infinity;
  const bank=state.storage!;
  const remaining=flow>0 ? storageRating(state.home_facilities!.energy_storage!.installed_t).capacity-bank.stored : -bank.stored;
  const due=bank.at_ms+Math.max(1,Math.ceil(remaining/flow*YEAR_MS));
  return Number.isSafeInteger(due) ? due : Infinity;
}
function storedEnergy(state:EvolutionState,now:number) {
  const bank=state.storage!;
  const capacity=storageRating(state.home_facilities!.energy_storage!.installed_t).capacity;
  const flow=storageFlow(state);
  if (now>=storageBoundary(state)) return flow>0 ? capacity : 0;
  return Math.min(capacity,Math.max(0,bank.stored+flow*((now-bank.at_ms)/YEAR_MS)));
}
function commitStorage(state:EvolutionState,now:number) {
  if (state.storage) {
    state.storage.stored=storedEnergy(state,now);
    state.storage.at_ms=now;
  }
}
export function setStorageCharge(state:EvolutionState,fraction:number,now:number,stars:number) {
  if (!state.storage) throw new SimError('STORAGE_UNAVAILABLE',409);
  if (state.storage.charge_fraction===fraction) return;
  commitGridLoads(state,now);
  commitStorage(state,now);
  state.storage.charge_fraction=fraction;
  updateCompletion(state);
  settleEvolution(state,now,stars);
}
export function observationPowerFraction(state:EvolutionState) {
  return state.grid_repair || state.storage ? Math.min(1,homeCapacity(state).power_capacity) : 1;
}
function gridRepairRate(state:EvolutionState) {
  return homeCapacity(state).industry_capacity*state.inputs.p_pop*capabilityMultiplier(state.capability_points?.survival);
}
function gridRestorationTime(state:EvolutionState) {
  const repair=state.grid_repair;
  if (!repair) return Infinity;
  const due=repair.at_ms+Math.max(1,Math.ceil(repair.work_left_ms/gridRepairRate(state)));
  return Number.isSafeInteger(due) ? due : Infinity;
}
function commitGridRepair(state:EvolutionState,now:number) {
  const repair=state.grid_repair;
  if (repair) {
    const work=(now-repair.at_ms)*gridRepairRate(state);
    repair.work_left_ms=Math.max(0,repair.work_left_ms-work);
    if (repair.rebuild_left_ms!==undefined) repair.rebuild_left_ms=Math.max(0,repair.rebuild_left_ms-work);
    repair.at_ms=now;
  }
}
function rebuildRemainingTonnes(state:EvolutionState,now:number) {
  const repair=state.grid_repair;
  if (!repair?.rebuild_left_ms) return 0;
  const rebuildMsPerT = activeMechanics().construction.rebuild_years_per_t * YEAR_MS;
  return Math.max(0,repair.rebuild_left_ms-(now-repair.at_ms)*gridRepairRate(state))/rebuildMsPerT;
}
function commitLocalProduction(state:EvolutionState,now:number) {
  const growth=state.growth!;
  growth.earned_at_segment=earned(state,now);
  growth.human_fit_v1!.points_at_ms=now;
}
function commitGridLoads(state:EvolutionState,now:number) {
  commitLocalProduction(state,now);
  commitHomeFreight(state,now);
  commitWork(state,now);
}
/** Main-grid assets share a failure. Independent generators continue serving the local production line. */
export function interruptHomeGrid(state:EvolutionState,now:number,stars:number) {
  const plant=state.home_facilities!;
  const independent=islandPowerCapacity(plant.island_power!.installed_t,state.capability_points?.energy);
  const normal=generatingCapacity(state,true);
  const demand=Math.min(normal.power_capacity,normal.industry_capacity + habitatLoad(state));
  commitGridLoads(state,now);
  commitStorage(state,now);
  commitGridRepair(state,now);
  const previous=state.grid_repair;
  const outstanding=previous?.rebuild_left_ms??0;
  let rebuildWork=0;
  if (state.grid_spares_t!==undefined) {
    const cfg = activeMechanics().construction;
    const rebuildMsPerT = cfg.rebuild_years_per_t * YEAR_MS;
    const required=cfg.grid_parts_per_impact_t+outstanding/rebuildMsPerT;
    const reserved=Math.min(required,state.grid_spares_t);
    const depot=state.home_freight!;
    const fromDepot=Math.min(required-reserved,depot.stock);
    state.grid_spares_t-=reserved;
    depot.stock-=fromDepot;
    rebuildWork=(required-reserved-fromDepot)*rebuildMsPerT;
  }
  state.grid_repair={at_ms:now,work_left_ms:(previous?.work_left_ms??0)-outstanding+14*YEAR_MS+rebuildWork,
    ...(state.grid_spares_t!==undefined && {rebuild_left_ms:rebuildWork})};
  updateCompletion(state);
  settleEvolution(state,now,stars);
  const repairYears=(gridRestorationTime(state)-now)/YEAR_MS;
  const storedCover=state.storage ? Math.min(-storageFlow(state),state.storage.stored/repairYears) : 0;
  return demand>0 ? Math.max(0,1-(independent+storedCover)/demand) : 0;
}
function homeOutputMultiplier(state:EvolutionState) {
  const capacity=homeCapacity(state);
  return Math.min(capacity.power_capacity,capacity.industry_capacity);
}
function pointFactors(state:EvolutionState) {
  return {
    local:state.halted_sim_ms===null ? homeOutputMultiplier(state)*state.inputs.p_pop*state.inputs.i_sci : 0,
    stability:1-state.inputs.sdi_fraction,
    fluctuation:Math.exp(state.inputs.xi),
  };
}
function actualPointOutput(state:EvolutionState,reference:number) {
  const {local,stability,fluctuation}=pointFactors(state);
  return reference*local*stability*fluctuation;
}
export function evolutionRate(state:EvolutionState,now=state.growth?.segment_sim_ms??state.anchor_sim_ms):number {
  if (state.growth?.human_fit_v1) return actualPointOutput(state,humanReferenceRate((now-state.growth.origin_sim_ms)/YEAR_MS));
  return 0.0056 * productivity(state,now).total * state.inputs.p_pop * state.inputs.i_sci;
}
function earned(state:EvolutionState,now:number):number {
  now=state.halted_sim_ms??now;
  const growth=state.growth;
  if (growth?.human_fit_v1) {
    const from=growth.human_fit_v1.points_at_ms;
    return growth.earned_at_segment + actualPointOutput(state,humanReferencePoints((from-growth.origin_sim_ms)/YEAR_MS,(now-from)/YEAR_MS));
  }
  if(state.growth)return state.growth.earned_at_segment+segmentPoints(evolutionRate(state),state.growth.k_slope_per_yr,(now-state.growth.segment_sim_ms)/YEAR_MS);
  return evolutionRate(state) * ((now-state.anchor_sim_ms)/YEAR_MS);
}
function commitGrowthSegment(state:EvolutionState,now:number):void {
  const growth=state.growth!;
  growth.earned_at_segment=earned(state,now);
  if (growth.human_fit_v1) growth.human_fit_v1.points_at_ms=now;
  if (!state.power_meter) state.inputs.k_value=kAt(state.inputs,growth,now);
  growth.segment_sim_ms=now;
}
export function tickGrowth(state:EvolutionState,now:number):boolean {
  if(state.halted_sim_ms!==null)return false;
  const growth=state.growth;
  if(!growth || now!==growth.next_tick_sim_ms)return false;
  commitGrowthSegment(state,now);
  advanceNoise(growth);
  growth.next_tick_sim_ms+=GROWTH_STEP_MS;
  state.inputs.xi=sampleXi(growth,now);
  sampleStability(state,now,growth.confirmed_stars);
  refreshSlope(state);
  return true;
}
function syncGrowthCapacity(state:EvolutionState,now:number,confirmedStars:number,fixedDelta:number,remoteSpan:number|undefined):boolean {
  const growth=state.growth;
  const measured=powerReading(state)?.k;
  const powerChanged=measured!=null && measured!==state.inputs.k_value;
  const riskChanged=state.stability && (state.stability.source_signature!==stabilitySignature(state,confirmedStars)
    || remoteSpan!==undefined && state.stability.remote_span_ly!==remoteSpan);
  if(!growth || growth.worlds===state.n_worlds&&growth.confirmed_stars===confirmedStars&&!riskChanged&&!powerChanged)return false;
  // Commit with the OLD slope before a local completion or received report changes capacity.
  commitGrowthSegment(state,now);
  if (measured!=null) state.inputs.k_value=measured;
  growth.worlds=state.n_worlds;growth.confirmed_stars=confirmedStars;
  if (state.stability && remoteSpan!==undefined) state.stability.remote_span_ly=remoteSpan;
  sampleStability(state,now,confirmedStars,fixedDelta);
  refreshSlope(state);
  return true;
}
export function availablePoints(state:EvolutionState,now:number):number {
  return state.initial_points + earned(state,now) - state.spent_points;
}
export function investCapability(state:EvolutionState,capability:CivilizationCapability,points:number,now:number,stars:number):void {
  const ledger = state.capability_points;
  if (!ledger) throw new SimError('CAPABILITIES_UNAVAILABLE',409);
  if (points > availablePoints(state,now)) throw new SimError('INSUFFICIENT_POINTS',409);
  const spent = state.spent_points + points;
  const invested = ledger[capability] + points;
  if (spent === state.spent_points || invested === ledger[capability]) throw new SimError('POINTS_BELOW_PRECISION',422);
  if (state.growth?.human_fit_v1 && (capability === 'energy' || capability === 'industry')) {
    commitLocalProduction(state,now);
  }
  if (capability==='industry' || capability==='survival') commitGridRepair(state,now);
  if (capability === 'energy' || capability === 'industry' || capability === 'space') commitHomeFreight(state,now);
  const reschedule = !!state.active_construction?.work && (capability==='energy' || capability==='industry');
  if (reschedule) commitWork(state,now);
  if (capability==='energy' || capability==='industry') commitStorage(state,now);
  ledger[capability] = invested;
  state.spent_points = spent;
  if (reschedule) updateCompletion(state);
  settleEvolution(state,now,stars);
}
function currentLevel(state:EvolutionState,dimension:EvolutionDimension):number {
  if (isHomeFacility(dimension)) return state.home_facilities?.[dimension]?.count??0;
  return dimension==='world_up' ? state.n_worlds : state.tech_levels_5[dimension];
}
function maxLevel(dimension:EvolutionDimension):number {
  if (isHomeFacility(dimension)) return Number.MAX_SAFE_INTEGER;
  return 4;
}
function nextRequestedLevel(state:EvolutionState,dimension:EvolutionDimension):number {
  return currentLevel(state,dimension)+1+state.build_queue.filter(item=>item.dimension===dimension).length+
    (state.active_construction?.dimension===dimension ? 1 : 0);
}
function projectCost(state:EvolutionState,dimension:EvolutionDimension,level:number,unitMass?:number) {
  const cfg = activeMechanics().construction;
  if (isHomeFacility(dimension)) return {points:0,materials:unitMass??cfg.facility_reference_t};
  if (state.construction_economy==='materials_v1') {
    const materials=dimension==='world_up' ? 20 : cfg.tech_materials_t[level-1]!;
    return {points:0,materials};
  }
  return {points:dimension==='world_up' ? 0 : 2 ** (level-1),materials:0};
}
function durationMs(state:EvolutionState,dimension:EvolutionDimension,level:number,unitMass?:number):number {
  const cfg = activeMechanics().construction;
  if (isHomeFacility(dimension)) return facilityNominalMs(unitMass??cfg.facility_reference_t,state.inputs.p_pop);
  const years = dimension==='world_up' ? 30 : cfg.tech_years[level-1]!;
  const speed = state.inputs.p_pop * (dimension==='world_up' ? 1 : state.inputs.i_sci);
  return Math.ceil(years * YEAR_MS / speed);
}

function constructionSupply(state:EvolutionState,project:Pick<Construction,'dimension'|'target_level'|'unit_mass_t'>|null=state.active_construction) {
  const supply=state.construction_supply;
  if (!supply) return;
  const demand=state.progression_model && project ? engineeringLoad(projectCost(state,project.dimension,project.target_level,project.unit_mass_t).materials) : 1;
  const capacity=homeCapacity(state);
  const computed=engineeringSupply(supply.power*capacity.power_capacity,supply.industry*capacity.industry_capacity,demand);
  return {...supply,...computed,work_rate:state.lockup_until_sim_ms!==undefined ? 0 : computed.work_rate};
}
function completedWork(active:Pick<Construction,'work'|'started_sim_ms'>,now:number,rate:number) {
  return active.work ? active.work.completed_ms + (now-active.work.at_ms)*rate : now-active.started_sim_ms;
}
function commitWork(state:EvolutionState,now:number) {
  const active=state.active_construction;
  if (active?.work) active.work={at_ms:now,completed_ms:completedWork(active,now,constructionSupply(state)!.work_rate)};
}
function completionTime(state:EvolutionState,active:Construction):number|null {
  const nominal=durationMs(state,active.dimension,active.target_level,active.unit_mass_t);
  if (!active.work) return active.started_sim_ms+nominal;
  const rate=constructionSupply(state)!.work_rate;
  if (rate===0) return null;
  const finish=active.work.at_ms+Math.max(1,Math.ceil((nominal-active.work.completed_ms)/rate));
  return Number.isSafeInteger(finish) ? finish : null;
}
function constructionEstimates(state:EvolutionState,now:number) {
  const stock=homeFreight(state,now)?.stock??0;
  const dimensions=constructionDimensions(state.home_facilities);
  return dimensions.flatMap(dimension=>{
    const level=nextRequestedLevel(state,dimension);
    if (level>maxLevel(dimension)) return [];
    const nominal=durationMs(state,dimension,level);
    const {work_rate,power_ratio,industry_ratio}=constructionSupply(state,{dimension,target_level:level})!;
    const {points,materials}=projectCost(state,dimension,level);
    return [{dimension,target_level:level,point_cost:points,nominal_sim_s:nominal/1000,
      ...(state.construction_economy && {material_cost_t:materials,material_shortage_t:Math.max(0,materials-stock)}),
      ...(state.home_facilities && {power_ratio,industry_ratio}),working_sim_s:workingSeconds(nominal,work_rate,now)}];
  });
}
function updateCompletion(state:EvolutionState) {
  const active=state.active_construction;
  if (active) active.finishes_sim_ms=completionTime(state,active);
}
export function setConstructionSupply(state:EvolutionState,supply:z.infer<typeof constructionSupplySchema>,now:number,stars:number) {
  if (!state.construction_supply) throw new SimError('CONSTRUCTION_SUPPLY_UNAVAILABLE',409);
  commitHomeFreight(state,now);
  commitWork(state,now);
  state.construction_supply=supply;
  updateCompletion(state);
  settleEvolution(state,now,stars);
}

/** Keep at most one plan-owned project outstanding. The cursor counts completed
 * goals, never enqueued work. Manual FIFO items retain priority and ownership. */
function replenishPlan(state:EvolutionState,now:number):boolean {
  const plan=state.allocation_plan;
  let changed=false;
  while(plan.cursor_index<plan.items.length) {
    const item=plan.items[plan.cursor_index]!;
    if (!isHomeFacility(item.dimension)) {
      const level=currentLevel(state,item.dimension);
      const pending=state.build_queue.filter(entry=>entry.dimension===item.dimension).length
        +(state.active_construction?.dimension===item.dimension ? 1 : 0);
      if (state.plan_target_level===null) {
        if (!plan.enabled) return changed;
        state.plan_target_level=item.target_level ?? Math.min(maxLevel(item.dimension),level+pending+1);
      }
      if (level>=state.plan_target_level) {
        state.build_queue=state.build_queue.filter(entry=>entry.plan_index!==plan.cursor_index);
        plan.cursor_index++;
        state.plan_target_level=null;
        changed=true;
        continue;
      }
      if (level+pending>=state.plan_target_level) return changed;
    }
    if(!plan.enabled || (item.min_k!==undefined && (operatingK(state,now)??-Infinity)<item.min_k) || state.build_queue.length>=5) return changed;
    if(state.active_construction?.plan_index===plan.cursor_index || state.build_queue.some(entry=>entry.plan_index===plan.cursor_index)) return changed;
    state.build_queue.push({dimension:item.dimension,...(item.unit_mass_t!==undefined && {unit_mass_t:item.unit_mass_t}),queued_at_sim_s:now/1000,status:'queued',plan_index:plan.cursor_index});
    return true;
  }
  return changed;
}

function checkProject(state:EvolutionState,dimension:EvolutionDimension,unitMass:number|undefined,now:number) {
  if (isHomeFacility(dimension)) {
    if (!state.home_facilities?.[dimension]) throw new SimError('PROJECT_UNAVAILABLE',409);
    if (!Number.isSafeInteger(now+facilityNominalMs(unitMass??FACILITY_REFERENCE_T,state.inputs.p_pop))) throw new SimError('TIME_OUT_OF_RANGE',422);
  }
}
export function configureAllocationPlan(state:EvolutionState,config:AllocationPlanConfig,now:number,confirmedStars:number):void {
  for (const item of config.items) checkProject(state,item.dimension,item.unit_mass_t,now);
  const prior=state.allocation_plan;
  const same=JSON.stringify(prior.items)===JSON.stringify(config.items) && prior.template_id===config.template_id;
  // Pausing cancels only plan-owned waiting work; paid construction continues.
  if(!same || !config.enabled) state.build_queue=state.build_queue.filter(item=>item.plan_index===undefined);
  if(!same) {
    if(state.active_construction) delete state.active_construction.plan_index;
    state.plan_target_level=null;
  }
  state.allocation_plan={...structuredClone(config),cursor_index:same ? prior.cursor_index : 0};
  settleEvolution(state,now,confirmedStars);
}

/** Integrate the fraction of the packing line occupied by local construction.
 * During actual work the share decreases linearly from 75% to 25%. */
type WorkSchedule=Pick<Construction,'work'|'started_sim_ms'|'finishes_sim_ms'> & {duration:number};
export function homeFreight(state:EvolutionState,now:number,savedWork?:WorkSchedule) {
  const depot=state.home_freight;
  if (!depot) return;
  now=state.halted_sim_ms ?? now;
  const project=state.active_construction;
  const active=savedWork??project;
  const raw=depot.feedstock;
  const capacity=homeCapacity(state);
  const processingPower=raw ? capacity.power_capacity*(1-raw.extraction_power_fraction)/(1-BASE_EXTRACTION_SHARE) : capacity.power_capacity;
  const lineRate=FREIGHT_T_PER_YEAR*Math.min(processingPower,capacity.industry_capacity);
  let startPacking=lineRate,endPacking=lineRate;
  let constructionTonnes=0, constructionRate=0;
  if (active) {
    const duration=savedWork?.duration??durationMs(state,project!.dimension,project!.target_level,project!.unit_mass_t);
    const rate=constructionSupply(state)?.work_rate??1;
    const start=Math.max(active.work?.at_ms??active.started_sim_ms,depot.at_ms);
    const end=Math.min(active.finishes_sim_ms??Infinity,now);
    const shareAt=(time:number)=>rate*(0.75-0.5*Math.min(1,completedWork(active,time,rate)/duration));
    startPacking=lineRate*(1-shareAt(start));
    endPacking=lineRate*(1-shareAt(end));
    if (end>start) constructionTonnes=lineRate*(end-start)/YEAR_MS*(shareAt(start)+shareAt(end))/2;
    if (now>=active.started_sim_ms && now<(active.finishes_sim_ms??Infinity)) constructionRate=lineRate*shareAt(now);
  }
  const years=(now-depot.at_ms)/YEAR_MS;
  const supply=Math.max(0,lineRate*years-constructionTonnes);
  if (raw) {
    const extraction=FREIGHT_T_PER_YEAR*Math.min(installedCapacity(state.home_facilities!.extractor!.installed_t),
      capacity.power_capacity*raw.extraction_power_fraction/BASE_EXTRACTION_SHARE);
    // Packing demand rises as construction frees up the line. Ore can overflow the
    // bunker early and then become scarce later, even within one offline interval.
    const surplusAtStart=Math.max(0,extraction-startPacking);
    const surplusYears=endPacking>extraction && endPacking>startPacking ? years*surplusAtStart/(endPacking-startPacking) : years;
    const peakSurplus=surplusYears*(surplusAtStart+Math.max(0,extraction-endPacking))/2;
    const overflow=Math.max(0,raw.stock_t+peakSurplus-RAW_CAPACITY_T);
    const available=Math.max(0,raw.stock_t+extraction*years-overflow);
    const capacity_t=freeDepotCapacity(state);
    const made=Math.min(supply,available,capacity_t-depot.stock);
    const stock=Math.min(capacity_t,depot.stock+made);
    const stock_t=Math.max(0,Math.min(RAW_CAPACITY_T,available-made));
    const running=state.halted_sim_ms===null;
    const packing=running ? lineRate-constructionRate : 0;
    const output=stock>=capacity_t ? 0 : Math.min(packing,stock_t>0 ? Infinity : extraction);
    const mining=stock_t>=RAW_CAPACITY_T ? Math.min(extraction,output) : extraction;
    return {stock,capacity_t,construction_rate:running ? constructionRate : 0,packing_rate:packing,
      feedstock:{stock_t,capacity_t:RAW_CAPACITY_T,extraction_power_fraction:raw.extraction_power_fraction,
        mining_t_per_year:running ? mining : 0,components_t_per_year:output}};
  }
  return {stock:Math.min(freeDepotCapacity(state),depot.stock+supply),construction_rate:constructionRate,
    packing_rate:state.halted_sim_ms===null ? lineRate-constructionRate : 0};
}
function freeDepotCapacity(state:EvolutionState) {
  return FREIGHT_CAPACITY_T+(state.capability_points?.space??0)-(state.grid_spares_t??0);
}
// A cohort receives supplies for its entire term. Anchor the integral at
// enrolment so repeated views and offline catch-up yield identical totals.
function programmeEndTime(state:EvolutionState):number {
  const cohort = state.species_programme?.active;
  return cohort ? cohort.started_ms + cohort.years * YEAR_MS : Infinity;
}

function programmeAt(state:EvolutionState, now:number) {
  const programme = state.species_programme;
  const service_years = {...(programme?.service_years ?? {independent_living:0, sensory_access:0})};
  const cohort = programme?.active;
  if (!cohort) return {service_years, active:null};
  const duration = cohort.years * YEAR_MS;
  const elapsed = Math.min(duration, Math.max(0, now - cohort.started_ms));
  service_years[cohort.aim] += cohort.participants * (elapsed / YEAR_MS);
  const active = elapsed < duration
    ? {aim:cohort.aim, participants:cohort.participants, remaining_sim_s:(duration-elapsed)/1000}
    : null;
  return {service_years, active};
}

export function closeSpeciesProgramme(state:EvolutionState, now:number) {
  if (state.species_programme?.active) {
    state.species_programme = {service_years:programmeAt(state, now).service_years, active:null};
  }
}

export function startSpeciesProgramme(state:EvolutionState, aim:SpeciesAim, participants:number, years:number, now:number, stars:number) {
  if (!state.home_facilities || !state.home_freight) throw new SimError('PROGRAMME_UNAVAILABLE',409);
  const current = programmeAt(state,now);
  if (current.active) throw new SimError('PROGRAMME_IN_PROGRESS',409);
  if (!Number.isSafeInteger(now + years * YEAR_MS)) throw new SimError('TIME_OUT_OF_RANGE',422);
  const kits = programmeKitTonnes(participants,years);
  if (homeFreight(state,now)!.stock < kits) throw new SimError('INSUFFICIENT_PROGRAMME_KITS',409);
  commitHomeFreight(state,now);
  state.home_freight.stock -= kits;
  state.species_programme = {service_years:current.service_years, active:{aim,participants,years,started_ms:now}};
  settleEvolution(state,now,stars);
}

export function transferRepairParts(state:EvolutionState,tonnes:number,now:number,stars:number) {
  if (state.grid_spares_t===undefined) throw new SimError('REPAIR_STORES_UNAVAILABLE',409);
  commitHomeFreight(state,now);
  const depot=state.home_freight!;
  if (tonnes>depot.stock || -tonnes>state.grid_spares_t) throw new SimError('INSUFFICIENT_REPAIR_TRANSFER_STOCK',409);
  const repair=state.grid_repair;
  const supplied=Math.min(Math.max(0,tonnes),rebuildRemainingTonnes(state,now));
  if (supplied && repair) {
    commitGridRepair(state,now);
    const outstanding=repair.rebuild_left_ms!;
    const savedWork=Math.min(outstanding,supplied*activeMechanics().construction.rebuild_years_per_t*YEAR_MS);
    repair.rebuild_left_ms=outstanding-savedWork;
    repair.work_left_ms-=savedWork;
  }
  const net=tonnes-supplied;
  const reserve=state.grid_spares_t+net;
  if ((net!==0 && reserve===state.grid_spares_t) || depot.stock-tonnes===depot.stock) throw new SimError('TRANSFER_BELOW_PRECISION',422);
  state.grid_spares_t=reserve;
  depot.stock=Math.min(freeDepotCapacity(state),depot.stock-tonnes);
  settleEvolution(state,now,stars);
}
export function commitHomeFreight(state:EvolutionState,now:number) {
  const freight=homeFreight(state,now);
  if (freight && state.home_freight) {
    state.home_freight.at_ms=now;
    state.home_freight.stock=freight.stock;
    if (state.home_freight.feedstock) state.home_freight.feedstock.stock_t=freight.feedstock!.stock_t;
  }
}
export function setExtractionPower(state:EvolutionState,fraction:number,now:number,stars:number) {
  const raw=state.home_freight?.feedstock;
  if (!raw) throw new SimError('EXTRACTION_UNAVAILABLE',409);
  if (raw.extraction_power_fraction===fraction) return;
  commitHomeFreight(state,now);
  raw.extraction_power_fraction=fraction;
  settleEvolution(state,now,stars);
}

/** Complete once, then reconsider the FIFO head using only coordinator knowledge. */
export function settleEvolution(state:EvolutionState,now:number,confirmedStars:number,remoteSpan?:number):boolean {
  if(state.halted_sim_ms!==null)return false;
  let changed = false;
  if (programmeEndTime(state) <= now) {
    closeSpeciesProgramme(state,now);
    changed = true;
  }
  const statuses=state.build_queue.map(item=>item.status);
  const restored=gridRestorationTime(state)===now;
  const storageChanged=storageBoundary(state)===now;
  const unlocked=state.lockup_until_sim_ms!==undefined && state.lockup_until_sim_ms<=now;
  if (storageChanged || restored || unlocked) {
    commitGridLoads(state,now);
    commitStorage(state,now);
  }
  if (unlocked) delete state.lockup_until_sim_ms;
  const active = state.active_construction;
  if (active && active.finishes_sim_ms!==null && active.finishes_sim_ms<=now) {
    commitHomeFreight(state,now);
    if (active.dimension==='world_up') state.n_worlds=active.target_level;
    else if (isHomeFacility(active.dimension)) {
      // Close production at the previous installed capacity, including completions between growth ticks.
      commitLocalProduction(state,now);
      commitStorage(state,now);
      if (active.dimension==='workshop') commitGridRepair(state,now);
      const facility=state.home_facilities![active.dimension]!;
      if (active.dyson) {
        const batches=state.swarm!.batches;
        if (active.dyson.replace_index!==undefined) batches[active.dyson.replace_index]!.end_year=now/YEAR_MS;
        batches.push({...active.dyson,online_year:now/YEAR_MS});
        updateSwarmPower(state);
      }
      facility.count=active.target_level;
      facility.installed_t+=active.unit_mass_t??FACILITY_REFERENCE_T;
      if (state.home_facilities?.island_power) facility.last_commissioned_sim_s=now/1000;
      if (active.plan_index!==undefined) state.allocation_plan.cursor_index++;
    } else state.tech_levels_5[active.dimension]=active.target_level;
    state.active_construction=null;
    changed=true;
  }
  if (restored) {
    delete state.grid_repair;
    state.grid_last_restored_ms=now;
  }
  if (storageChanged || restored || unlocked) {
    updateCompletion(state);
    changed=true;
  }
  changed=syncGrowthCapacity(state,now,confirmedStars,active?.finishes_sim_ms===now&&active.dimension==='persist'&&active.target_level===3 ? -0.30 : 0,remoteSpan)||changed;
  changed=replenishPlan(state,now)||changed;
  // A queued item's target is the next level at execution, so removing an earlier
  // item cannot strand a later duplicate with a skipped level.
  for (const item of state.build_queue) {
    item.status='queued';
  }
  const head=state.build_queue[0];
  if (state.active_construction || !head) return changed || state.build_queue.some((item,i)=>item.status!==statuses[i]);
  const level=currentLevel(state,head.dimension)+1;
  const price=projectCost(state,head.dimension,level,head.unit_mass_t);
  const minK=head.plan_index===undefined ? undefined : state.allocation_plan.items[head.plan_index]?.min_k;
  if (minK!==undefined && (operatingK(state,now)??-Infinity)<minK) {
    head.status='waiting_prerequisite';
  } else if (constructionSupply(state)?.work_rate===0) {
    head.status='waiting_supply';
  } else if (availablePoints(state,now)<price.points) {
    head.status='waiting_points';
  } else if (price.materials>0 && homeFreight(state,now)!.stock<price.materials) {
    head.status='waiting_materials';
  } else {
    const finish=now+durationMs(state,head.dimension,level,head.unit_mass_t);
    if (!Number.isSafeInteger(finish)) throw new SimError('TIME_OUT_OF_RANGE',422);
    commitHomeFreight(state,now);
    if (price.materials>0) state.home_freight!.stock-=price.materials;
    state.spent_points+=price.points;
    state.build_queue.shift();
    state.active_construction={dimension:head.dimension,target_level:level,started_sim_ms:now,finishes_sim_ms:finish,...(head.dyson && {dyson:head.dyson}),...(head.unit_mass_t!==undefined && {unit_mass_t:head.unit_mass_t}),...(head.plan_index===undefined ? {} : {plan_index:head.plan_index})};
    if (state.construction_supply) {
      state.active_construction.work={at_ms:now,completed_ms:0};
      updateCompletion(state);
    }
    replenishPlan(state,now);
    return true;
  }
  return changed || state.build_queue.some((item,i)=>item.status!==statuses[i]);
}

/** Next exact point threshold or completion, independently of caller step size. */
export function nextEvolutionTime(state:EvolutionState,now:number):number {
  if(state.halted_sim_ms!==null)return Infinity;
  let next=Math.min(programmeEndTime(state),state.growth?.next_tick_sim_ms??Infinity,gridRestorationTime(state),storageBoundary(state),state.lockup_until_sim_ms??Infinity);
  const plan=state.allocation_plan;
  if(plan.enabled && !state.build_queue.some(item=>item.plan_index!==undefined) && state.active_construction?.plan_index===undefined){
    const item=plan.items[plan.cursor_index];
    if(item?.min_k!==undefined)next=Math.min(next,kThresholdTime(state,now,item.min_k));
  }
  if (state.active_construction) return Math.min(next,state.active_construction.finishes_sim_ms??Infinity);
  const head=state.build_queue[0];
  if (!head) return next;
  const level=currentLevel(state,head.dimension)+1;
  const minK=head.plan_index===undefined ? undefined : plan.items[head.plan_index]?.min_k;
  if(minK!==undefined && (operatingK(state,now)??-Infinity)<minK)return Math.min(next,kThresholdTime(state,now,minK));
  if (constructionSupply(state)?.work_rate===0) return next;
  const {points:price,materials}=projectCost(state,head.dimension,level,head.unit_mass_t);
  if (materials>0 && homeFreight(state,now)!.stock<materials) {
    // With an idle construction slot the packing rate is constant until the next event.
    // Check the forward stock projection on integer milliseconds, just as at actual start.
    let lo=now+1,hi=state.growth!.next_tick_sim_ms;
    if (homeFreight(state,hi)!.stock<materials) return next;
    while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(homeFreight(state,mid)!.stock>=materials)hi=mid;else lo=mid+1;}
    return Math.min(next,lo);
  }
  if (availablePoints(state,now)>=price) return now;
  const rate=evolutionRate(state);
  if (rate===0) return next;
  if(state.growth){
    // Binary search integer simulation milliseconds; never spend on a rounded-up balance.
    if(availablePoints(state,state.growth.next_tick_sim_ms)<price)return next;
    let lo=now+1,hi=state.growth.next_tick_sim_ms;
    while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(availablePoints(state,mid)>=price)hi=mid;else lo=mid+1;}
    return Math.min(next,lo);
  }
  let due=state.anchor_sim_ms+Math.ceil((state.spent_points+price-state.initial_points)/rate*YEAR_MS);
  // The inverse and forward floating-point expressions can differ by one ULP.
  // Never spend before the forward integral has actually crossed the threshold.
  if (availablePoints(state,due)<price) due++;
  return Number.isSafeInteger(due) ? Math.max(now+1,due) : Infinity;
}
function kThresholdTime(state:EvolutionState,now:number,threshold:number):number {
  const growth=state.growth;
  if(state.power_meter || !growth || kAt(state.inputs,growth,now)>=threshold || kAt(state.inputs,growth,growth.next_tick_sim_ms)<threshold)return Infinity;
  let lo=now+1,hi=growth.next_tick_sim_ms;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(kAt(state.inputs,growth,mid)>=threshold)hi=mid;else lo=mid+1;}
  return lo;
}

export function enqueueDyson(state:EvolutionState, order:z.infer<typeof dysonOrderSchema>, now:number, stars:number) {
  if (!state.swarm || state.swarm.host!==order.host) throw new SimError('PROJECT_UNAVAILABLE',409);
  if (state.n_worlds<2) throw new SimError('DYSON_REQUIRES_ORBITAL_INDUSTRY',409);
  const thermal=orbitalThermalBounds(order.plan.radius_au,order.spectral_type);
  if (order.plan.radius_au<thermal.min_orbit_au) throw new SimError('DYSON_ORBIT_TOO_HOT',422);
  if (order.plan.temperature_k<thermal.min_radiator_k) throw new SimError('DYSON_RADIATOR_BELOW_EQUILIBRIUM',422);
  if (order.replace_index!==undefined) {
    const previous=state.swarm.batches[order.replace_index];
    const reserved=[...state.build_queue,state.active_construction].some(job=>job?.dyson?.replace_index===order.replace_index);
    if (!previous || previous.host!==order.host || previous.end_year!==undefined || reserved) throw new SimError('INVALID_SWARM_REFIT',409);
  }
  checkProject(state,'dyson_array',order.plan.mass_t,now);
  if (state.build_queue.length>=5) throw new SimError('BUILD_QUEUE_FULL',409);
  state.build_queue.push({dimension:'dyson_array',unit_mass_t:order.plan.mass_t,dyson:order,queued_at_sim_s:now/1000,status:'queued'});
  settleEvolution(state,now,stars);
}
export function decommissionDyson(state:EvolutionState, host:string, batchIndex:number, now:number, stars:number) {
  const swarm=state.swarm;
  if (!swarm || swarm.host!==host) throw new SimError('PROJECT_UNAVAILABLE',409);
  const batch=swarm.batches[batchIndex];
  const reserved=[...state.build_queue,state.active_construction].some(job=>job?.dyson?.replace_index===batchIndex);
  if (!batch || batch.host!==host || batch.end_year!==undefined || reserved) {
    throw new SimError('INVALID_SWARM_DECOMMISSION',409);
  }
  commitGridLoads(state,now);
  commitStorage(state,now);
  batch.end_year=now/YEAR_MS;
  updateSwarmPower(state);
  updateCompletion(state);
  settleEvolution(state,now,stars);
}
export function endSwarmAt(state:EvolutionState,host:string,year:number,reportYear=year) {
  for (const batch of state.swarm?.batches??[]) {
    if (batch.host!==host || batch.end_year!==undefined) continue;
    batch.end_year=year;
    batch.loss_report_year=reportYear;
  }
}
export function relocateCoreFacilities(state:EvolutionState, host:string, now:number, destroyed:boolean, habitat?:EvolutionState['habitat']) {
  const swarm=state.swarm;
  if (!swarm || swarm.host===host) return;
  commitGridLoads(state,now);
  commitStorage(state,now);
  if (destroyed) endSwarmAt(state,swarm.host,now/YEAR_MS);
  state.build_queue=state.build_queue.filter(item=>!item.dyson);
  if (state.active_construction?.dyson) state.active_construction=null;
  if (habitat) state.habitat = habitat;
  swarm.host=host;
  updateSwarmPower(state);
  updateCompletion(state);
}
export function allocateEvolution(state:EvolutionState,action:Extract<SeatCommandEnvelope['action'],{type:'allocate_evolution_point'}>,now:number,confirmedStars:number):void {
  if (action.queue_op==='remove_at') {
    const index=action.queue_index!;
    const item=state.build_queue[index];
    if (!item || item.dimension!==action.dimension) throw new SimError('INVALID_QUEUE_ITEM',422);
    if(item.plan_index!==undefined) state.allocation_plan.enabled=false;
    state.build_queue.splice(index,1);
  } else {
    checkProject(state,action.dimension,action.unit_mass_t,now);
    if (state.build_queue.length>=5) throw new SimError('BUILD_QUEUE_FULL',409);
    if (nextRequestedLevel(state,action.dimension)>maxLevel(action.dimension)) throw new SimError('MAX_LEVEL_REACHED',422);
    state.build_queue.push({dimension:action.dimension,...(action.unit_mass_t!==undefined && {unit_mass_t:action.unit_mass_t}),queued_at_sim_s:now/1000,status:'queued'});
  }
  settleEvolution(state,now,confirmedStars);
}

export function projectEvolution(state:EvolutionState,now:number,confirmedStars=1) {
  now=state.halted_sim_ms??now;
  const active=state.active_construction;
  const remaining=active?.finishes_sim_ms==null ? null : Math.max(0,active.finishes_sim_ms-now)/1000;
  const supply=constructionSupply(state);
  const rate=evolutionRate(state,now);
  const power=powerReading(state);
  const k=power ? power.k : kAt(state.inputs,state.growth,now);
  return {
    ...projectStability(state,confirmedStars),
    ...(state.home_facilities?.island_power && {home_grid:{
      independent_capacity:islandPowerCapacity(state.home_facilities.island_power.installed_t,state.capability_points?.energy),
      ...(state.storage && {storage:{stored_power_years:storedEnergy(state,now),capacity_power_years:storageRating(state.home_facilities.energy_storage!.installed_t).capacity,
        charge_fraction:state.storage.charge_fraction,net_charge_power:state.halted_sim_ms===null ? storageFlow(state) : 0}}),
      ...(state.grid_spares_t!==undefined && {spares:{reserved_t:state.grid_spares_t,rebuild_remaining_t:rebuildRemainingTonnes(state,now),required_per_impact_t:activeMechanics().construction.grid_parts_per_impact_t}}),
      ...(state.grid_last_restored_ms!==undefined && {last_restored_sim_s:state.grid_last_restored_ms/1000}),
      main_grid_online:!state.grid_repair,repair_remaining_sim_s:state.grid_repair && state.halted_sim_ms===null && Number.isFinite(gridRestorationTime(state)) ? (gridRestorationTime(state)-now)/1000 : null,
    }}),
    ...(state.home_facilities && {home_facilities:{...state.home_facilities,...homeCapacity(state),labor:state.inputs.p_pop}}),
    ...(supply && {construction_supply:supply,construction_estimates:constructionEstimates(state,now)}),
    ...(state.home_facilities && {species_programme:programmeAt(state,now)}),
    ...(state.capability_points && {capability_points:state.capability_points}),
    ...(state.growth?.human_fit_v1 && {point_production:{reference_per_year:humanReferenceRate((now-state.growth.origin_sim_ms)/YEAR_MS),...pointFactors(state)}}),
    ...(state.birth_k !== undefined ? {birth_k:state.birth_k} : {}),
    ...(state.birth_k === undefined && state.growth?.human_birth && state.stability ? {birth_traits:{
      p_pop:state.inputs.p_pop, i_sci:state.inputs.i_sci, s_org:state.stability.s_org,
    }} : {}),
    k_value:k,
    ...(power && {energy_balance:energyBalance(state,now),local_power:{available_w:power.available_w,used_w:power.used_w}}),
    n_eff_stars:confirmedStars,stage:confirmedStars>1?'multi_star' as const:state.n_worlds>1?'multi_planet' as const:'single_planet' as const,
    ...(state.progression_model && {progression_model:state.progression_model}),n_worlds:state.n_worlds,tech_levels_5:state.tech_levels_5,
    active_construction:active ? {dimension:active.dimension,...(active.dyson && {dyson:active.dyson}),target_level:active.target_level,...(active.unit_mass_t!==undefined && {unit_mass_t:active.unit_mass_t}),rem_sim_s:remaining,rem_real_s:remaining===null?null:remaining/KAPPA_T,
      ...(supply && {progress:Math.min(1,completedWork(active,now,supply.work_rate)/durationMs(state,active.dimension,active.target_level,active.unit_mass_t))})} : null,
    build_queue:state.build_queue.map(({plan_index:_,...item})=>item.status==='waiting_materials'
      ? {...item,material_shortage_t:Math.max(0,projectCost(state,item.dimension,currentLevel(state,item.dimension)+1,item.unit_mass_t).materials-homeFreight(state,now)!.stock)}
      : item),allocation_plan:state.allocation_plan,
    evo_points_avail:availablePoints(state,now),evo_points_earned_total:earned(state,now),
    v_e_rate_per_real_h:rate*3600*KAPPA_T/SIM_SECONDS_PER_YEAR,v_e_rate_per_sim_yr:rate,
    pi_productivity:productivity(state,now),
  };
}

// Close the previous integration segment at the save clock before changing its rates.
export function migrateGrowthLedger(state:EvolutionState,now:number,canceled:unknown) {
  if (canceled && state.home_freight) {
    const job=evolutionStateSchema.shape.active_construction.unwrap().omit({dimension:true})
      .extend({dimension:z.literal('k_tier_up'),target_level:z.union([z.literal(2),z.literal(3)])}).parse(canceled);
    const duration=Math.ceil((job.target_level===2 ? 60 : 150)*YEAR_MS/state.inputs.p_pop);
    const freight=homeFreight(state,now,{...job,duration})!;
    state.home_freight.stock=freight.stock;
    state.home_freight.at_ms=now;
  }
  if (!state.growth) return;
  commitGrowthSegment(state,now);
  sampleStability(state,now,state.growth.confirmed_stars);
  refreshSlope(state);
}

export function validateEvolution(state:EvolutionState,now:number):void {
  const reading=powerReading(state);
  if (state.power_meter && (!reading || !Number.isFinite(reading.used_w) || !Number.isFinite(reading.available_w) ||
    (reading.k!==null && reading.k!==state.inputs.k_value))) throw new SimError('INVALID_POWER_METER_SNAPSHOT',422);
  if (!state.power_meter && (state.inputs.k_value<MIN_START_K || state.inputs.k_value>2)) throw new SimError('INVALID_GROWTH_SNAPSHOT',422);
  const cohort = state.species_programme?.active;
  if (state.species_programme && (!state.home_facilities || (cohort &&
    (cohort.started_ms < state.anchor_sim_ms || cohort.started_ms > now || !Number.isSafeInteger(programmeEndTime(state)) || programmeEndTime(state) <= now || state.halted_sim_ms !== null)))) {
    throw new SimError('INVALID_PROGRAMME_SNAPSHOT',422);
  }
  if (state.construction_economy && (!state.home_freight || !state.growth)) throw new SimError('INVALID_MATERIALS_SNAPSHOT',422);
  if (!!state.home_freight?.feedstock!==!!state.home_facilities?.extractor) throw new SimError('INVALID_FEEDSTOCK_SNAPSHOT',422);
  if (state.home_facilities && (!state.progression_model || !state.construction_economy || !state.construction_supply || !state.growth?.human_fit_v1 ||
    Object.values(state.home_facilities).some(site=>site && ((site.count===0)!==(site.installed_t===0) ||
      (site.last_commissioned_sim_s!==undefined && (!site.count || site.last_commissioned_sim_s>(state.halted_sim_ms??now)/1000)))))) throw new SimError('INVALID_FACILITIES_SNAPSHOT',422);
  if (state.grid_last_restored_ms!==undefined && (!state.home_facilities?.island_power || state.grid_last_restored_ms>(state.grid_repair?.at_ms??state.halted_sim_ms??now))) throw new SimError('INVALID_GRID_REPAIR_SNAPSHOT',422);
  if (state.grid_repair && (!state.home_facilities?.island_power || state.grid_repair.at_ms>(state.halted_sim_ms??now) ||
    gridRestorationTime(state)<=(state.halted_sim_ms??now))) throw new SimError('INVALID_GRID_REPAIR_SNAPSHOT',422);
  if (state.grid_spares_t!==undefined && (!state.home_facilities?.island_power || freeDepotCapacity(state)<0)) throw new SimError('INVALID_GRID_STORES_SNAPSHOT',422);
  if (!!state.storage!==!!state.home_facilities?.energy_storage || (state.storage && (!state.home_facilities?.island_power ||
    state.storage.stored>storageRating(state.home_facilities.energy_storage!.installed_t).capacity || state.storage.at_ms>(state.halted_sim_ms??now) ||
    storageBoundary(state)<=(state.halted_sim_ms??now)))) throw new SimError('INVALID_STORAGE_SNAPSHOT',422);
  if (state.grid_repair && ((state.grid_spares_t===undefined)!==(state.grid_repair.rebuild_left_ms===undefined) ||
    (state.grid_repair.rebuild_left_ms??0)>state.grid_repair.work_left_ms)) throw new SimError('INVALID_GRID_STORES_SNAPSHOT',422);
  for (const item of [...state.build_queue,...state.allocation_plan.items,...(state.active_construction ? [state.active_construction] : [])]) {
    if (isHomeFacility(item.dimension) ? !state.home_facilities?.[item.dimension] : item.unit_mass_t!==undefined) throw new SimError('INVALID_FACILITIES_SNAPSHOT',422);
  }
  const swarmOrders=[...state.build_queue,...(state.active_construction ? [state.active_construction] : [])];
  for (const item of swarmOrders) {
    if ((item.dimension==='dyson_array')!==!!item.dyson) throw new SimError('INVALID_SWARM_ORDER',422);
    const order=item.dyson;
    if (!order) continue;
    const old=order.replace_index===undefined ? undefined : state.swarm?.batches[order.replace_index];
    if (order.host!==state.swarm?.host || item.unit_mass_t!==order.plan.mass_t ||
        (order.replace_index!==undefined && (!old || old.host!==order.host || old.end_year!==undefined))) throw new SimError('INVALID_SWARM_ORDER',422);
  }
  if (state.build_queue.some(item=>item.status==='waiting_materials') && !state.construction_economy) throw new SimError('INVALID_MATERIALS_SNAPSHOT',422);
  if (state.home_freight && (state.home_freight.at_ms>(state.halted_sim_ms??now) ||
    state.home_freight.stock>freeDepotCapacity(state))) throw new SimError('INVALID_FREIGHT_SNAPSHOT',422);
  if (state.capability_points && (!state.growth || !state.home_freight || Object.values(state.capability_points)
    .reduce((sum,p)=>sum+p,0)>state.spent_points + 1e-10*Math.max(1,state.spent_points))) throw new SimError('INVALID_CAPABILITY_SNAPSHOT',422);
  if(state.halted_sim_ms!==null){
    if(state.halted_sim_ms>now || !state.growth || state.growth.segment_sim_ms!==state.halted_sim_ms || state.active_construction || state.build_queue.length || state.allocation_plan.enabled)throw new SimError('INVALID_HALTED_SNAPSHOT',422);
    now=state.halted_sim_ms;
  }
  const growth=state.growth;
  if (growth?.human_fit_v1 && (growth.human_fit_v1.points_at_ms<growth.segment_sim_ms || growth.human_fit_v1.points_at_ms>now)) {
    throw new SimError('INVALID_POINT_PRODUCTION_SNAPSHOT',422);
  }
  if(growth && (growth.origin_sim_ms!==state.anchor_sim_ms || growth.segment_sim_ms<growth.origin_sim_ms || growth.segment_sim_ms>now || growth.next_tick_sim_ms<=now
    || (growth.next_tick_sim_ms-growth.origin_sim_ms)%GROWTH_STEP_MS!==0 || growth.next_tick_sim_ms-growth.segment_sim_ms>GROWTH_STEP_MS
    || growth.worlds!==state.n_worlds
    || state.inputs.xi!==sampleXi(growth,growth.next_tick_sim_ms-GROWTH_STEP_MS)))throw new SimError('INVALID_GROWTH_SNAPSHOT',422);
  if(growth){
    const expected={...growth};
    if (state.power_meter && state.home_facilities) expected.k_slope_per_yr=0;
    else resetSlope(state.inputs,expected);
    if(growth.k_slope_per_yr!==expected.k_slope_per_yr || !Number.isFinite(earned(state,now)))throw new SimError('INVALID_GROWTH_SNAPSHOT',422);
  }
  const risk=state.stability;
  if(risk){
    const stars=growth?.confirmed_stars??1,network=stabilityNetwork(state,stars);
    if(!growth || risk.sampled_sim_ms!==growth.segment_sim_ms || risk.sampled_k!==state.inputs.k_value
      || risk.source_signature!==stabilitySignature(state,stars) || risk.lag_target!==(network.active_sync_span_ly/network.r_sync_ly)**2
      || state.inputs.sdi_fraction!==projectStability(state,stars).sdi_total/100)throw new SimError('INVALID_STABILITY_SNAPSHOT',422);
  }
  const active=state.active_construction;
  const plan=state.allocation_plan;
  const owned=[...state.build_queue,...(active ? [active] : [])].filter(item=>item.plan_index!==undefined);
  const planItem=plan.items[plan.cursor_index];
  if(owned.length>1 || owned.some(item=>item.plan_index!==plan.cursor_index || item.dimension!==planItem?.dimension || item.unit_mass_t!==planItem.unit_mass_t)
    || (owned.length>0 && !isHomeFacility(owned[0]!.dimension) && state.plan_target_level===null)
    || (state.plan_target_level!==null && (!planItem || isHomeFacility(planItem.dimension) || state.plan_target_level>maxLevel(planItem.dimension)))) throw new SimError('INVALID_ALLOCATION_PLAN_SNAPSHOT',422);
  if (state.anchor_sim_ms>now || availablePoints(state,now)<0 || state.build_queue.some(item=>item.queued_at_sim_s*1000>now)) throw new SimError('INVALID_EVOLUTION_SNAPSHOT',422);
  if (active && (active.started_sim_ms<state.anchor_sim_ms || active.started_sim_ms>now || (active.finishes_sim_ms!==null && active.finishes_sim_ms<=now)
    || active.target_level!==currentLevel(state,active.dimension)+1
    || !!active.work!==!!state.construction_supply
    || (active.work && (active.work.at_ms<active.started_sim_ms || active.work.at_ms>now || active.work.completed_ms>active.work.at_ms-active.started_sim_ms
      || active.work.completed_ms>=durationMs(state,active.dimension,active.target_level,active.unit_mass_t) || (state.home_freight?.at_ms??0)<active.work.at_ms))
    || active.finishes_sim_ms!==completionTime(state,active))) throw new SimError('INVALID_EVOLUTION_SNAPSHOT',422);
  for (const dimension of evolutionDimensionSchema.options) {
    const pending=state.build_queue.filter(item=>item.dimension===dimension).length+(active?.dimension===dimension ? 1 : 0);
    if (currentLevel(state,dimension)+pending>maxLevel(dimension)) throw new SimError('INVALID_EVOLUTION_SNAPSHOT',422);
  }
}

/** Apply a local crisis or a shield only after committing already earned points. */
export function shockEvolution(state:EvolutionState,now:number,kLoss=0,adjustment:{sdiTarget?:number;pulse?:number}={}):number {
  if(!state.growth || !state.stability || state.halted_sim_ms!==null)return 0;
  commitGrowthSegment(state,now);
  const prior=state.inputs.k_value;
  const meter=state.power_meter;
  if (meter && state.home_facilities) {
    if (kLoss>0) {
      commitGridLoads(state,now);
      commitStorage(state,now);
      const main=Math.max(0,installedCapacity(state.home_facilities.power_plant.installed_t,state.capability_points?.energy)-meter.lost_main_units);
      meter.lost_main_units+=main*(-Math.expm1(-10*Math.LN10*kLoss));
      updateCompletion(state);
    }
    state.inputs.k_value=powerReading(state)!.k ?? prior;
  } else {
    const floor=Math.min(prior,state.birth_k===undefined ? 0.56 : Math.min(0.556,state.birth_k));
    state.inputs.k_value=Math.max(floor,prior-kLoss);
  }
  sampleStability(state,now,state.growth.confirmed_stars,0,adjustment.pulse);
  if(adjustment.sdiTarget!==undefined){
    const raw=projectStability(state,state.growth.confirmed_stars).sdi_raw/100;
    sampleStability(state,now,state.growth.confirmed_stars,adjustment.sdiTarget-raw);
  }
  refreshSlope(state);
  return Math.max(0,prior-state.inputs.k_value);
}
export function haltEvolution(state:EvolutionState,now:number):void {
  shockEvolution(state,now);
  commitHomeFreight(state,now);
  delete state.lockup_until_sim_ms;
  closeSpeciesProgramme(state,now);
  state.halted_sim_ms=now;
  state.active_construction=null;state.build_queue=[];
  state.allocation_plan.enabled=false;state.plan_target_level=null;
}
export function applyEngineeringLockup(state:EvolutionState,now:number,durationMs:number,confirmedStars:number):void {
  if(state.halted_sim_ms!==null)return;
  commitHomeFreight(state,now);
  commitWork(state,now);
  state.lockup_until_sim_ms=Math.max(state.lockup_until_sim_ms??0,now+durationMs);
  updateCompletion(state);
  settleEvolution(state,now,confirmedStars);
}
export function syncExternalStability(state:EvolutionState,now:number,confirmedStars:number,heatOverloadPct:number,overlapPct:number,remoteSpan?:number):boolean {
  const risk=state.stability;
  if(!risk || !state.growth || state.halted_sim_ms!==null)return false;
  if(risk.heat_overload_pct===heatOverloadPct && risk.overlap_pct===overlapPct)return false;
  commitGrowthSegment(state,now);
  risk.heat_overload_pct=heatOverloadPct;
  risk.overlap_pct=overlapPct;
  if(remoteSpan!==undefined)risk.remote_span_ly=remoteSpan;
  sampleStability(state,now,confirmedStars);
  refreshSlope(state);
  return true;
}
export function setCradleWorlds(state:EvolutionState,nextWorlds:number,now:number,confirmedStars:number,remoteSpan?:number):void {
  const clamped=Math.max(1,Math.min(4,Math.floor(nextWorlds)));
  if(clamped===state.n_worlds)return;
  commitHomeFreight(state,now);
  if(state.active_construction?.dimension==='world_up')state.active_construction=null;
  state.n_worlds=clamped;
  settleEvolution(state,now,confirmedStars,remoteSpan);
}
