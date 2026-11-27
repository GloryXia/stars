import { z } from 'zod';
import {
  EXPEDITION_SPEED_C, expeditionTiming, freightRoute, FREIGHT_CAPACITY_T, expeditionSupport, initialCapabilityPoints, KAPPA_T, SIM_SECONDS_PER_YEAR, SCHEMA_VERSION, DEV_CONTEXT, HUMAN_SCOPES,
  seatContextSchema, seatCommandSchema, seatViewSchema, commandResultSchema,
  nodeReportSchema, linkReportSchema, frontierRequestSchema, expeditionSchema, expeditionFailures, permitsFollowup, knownStationProgress, stationAccessSchema, stationFreightStock,
  LAUNCH_SURVEY, timelineSchema, surveyFindingSchema, extinctionReportSchema, starDistanceLy, nearestExpeditionOrigin, type SeatContext, type SeatCommandEnvelope, type CommandResult,
  type SeatViewProjection, type PublicCatalog, type SeatTimeline,
} from '@stars/contracts';
export { KAPPA_T, SIM_SECONDS_PER_YEAR };
import { SimError } from './errors.js';
import { stabilityNetwork,projectStability } from './stability.js';
import { instabilityStateSchema,createInstability,nextInstability,syncInstability,consumeCrisis,instabilityRates,type InstabilityKind } from './instability.js';
import { evolutionStateSchema, createEvolution, allocateEvolution, configureAllocationPlan, nextEvolutionTime, settleEvolution, tickGrowth, projectEvolution, validateEvolution, shockEvolution,haltEvolution,observationPowerFraction,type EvolutionOptions } from './evolution.js';
import { b1aStateSchema, createB1a, deflectB1a, nextB1aTime, projectB1a, settleB1a, validateB1a } from './b1a.js';
import { observationStateSchema, createObservation, orientTelescope, telescopeStatus, projectWavefronts, validateObservation, waveSourceSchema, type WaveSource } from './observation.js';
import { sentinelStateSchema, createSentinel, configureSentinel, noteHumanCommand, isSentinelArmed, nextSentinelTime, projectSentinel, validateSentinel, SENTINEL_COOLDOWN_SIM_MS } from './sentinel.js';
export { SimError } from './errors.js';
export type { WaveSource };
import { BASE_EXTRACTION_SHARE, commitHomeFreight, homeFreight, investCapability, productivity, setConstructionSupply, setExtractionPower, setStorageCharge, transferRepairParts } from './evolution.js';
import { sampleStartingDevelopment } from './growth.js';
import { analyzeSurvey, surveySystems } from './exploration.js';
import { sampleExpedition } from './expedition.js';
export { sampleExpedition };
const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const reportSchema = z.object({request_id:z.string().optional(),event_id:z.string(),t_source_sim_s:nonnegative,status:z.enum(['confirmed','detached_autonomous','destroyed','seceded'])}).strict();
const eventSchema = z.object({
  due_sim_ms: integer, phase_rank: integer, stable_seq: integer,
  kind: z.enum(['authorization', 'expedition_launch', 'expedition_arrival', 'deployment', 'receipt', 'failure_receipt', 'timeout', 'node_detach', 'node_sync','access_request','access_reply','access_timeout']),
  access_node:z.string().optional(),offered_t:nonnegative.optional(),valid_until_sim_s:nonnegative.optional(),
  request_id:z.string().optional(),
  report:reportSchema.extend({node_id:z.string()}).optional(),
}).strict();
const expeditionStateSchema = z.object({route:expeditionSchema,authorized:z.boolean(),arrived:z.boolean(),joined:z.boolean(),
  result_progress:z.number().min(0).max(1).optional(),outcome:z.enum(['success','incomplete','relay_only',...expeditionFailures]).optional()}).strict();
type ExpeditionState = z.infer<typeof expeditionStateSchema>;
const stateSchema = z.object({
  snapshot_version: z.literal(9), context: seatContextSchema,
  evolution:evolutionStateSchema,
  instability:instabilityStateSchema.nullable().default(null),
  b1a:b1aStateSchema.nullable(),
  observation:observationStateSchema.optional(),
  sentinel:sentinelStateSchema.optional(),
  extinction:extinctionReportSchema.default({extinct:false,posthumous_callbacks:[]}),
  t_real_s: nonnegative, t_sim_ms:integer, view_version:integer,
  next_seq:integer, branch:z.enum(['success','no-ack','unavailable']),
  authorization_delay_real_s:nonnegative, timeout_real_s:nonnegative,
  mode:z.enum(['reference','frontier']),expeditions:z.array(expeditionStateSchema),
  freight_draws:z.record(nonnegative).optional(),
  station_access:z.record(stationAccessSchema).optional(),
  freight_remainders:z.record(nonnegative.max(FREIGHT_CAPACITY_T)).optional(),
  events:z.array(eventSchema),
  nodes:z.array(nodeReportSchema), links:z.array(linkReportSchema),
  coordination:z.record(z.object({mode:z.enum(['detached','sync_pending','synced']),t_decided_sim_s:nonnegative,request_id:z.string().optional()}).strict()).default({}),
  requests:z.array(frontierRequestSchema),
  survey_journal:z.array(surveyFindingSchema).default([]),
  seen_reports:z.array(z.string()),
  receipts:z.record(z.object({fingerprint:z.string(),result:commandResultSchema}).strict()),
  diagnostics:z.array(z.object({kind:z.string(),t_sim_s:nonnegative}).strict()),
}).strict();
const v8StateSchema = stateSchema.omit({b1a:true}).extend({snapshot_version:z.literal(8)});
const legacyStateSchema = v8StateSchema.omit({mode:true,expeditions:true}).extend({
  snapshot_version:z.union([z.literal(2),z.literal(3),z.literal(4),z.literal(5),z.literal(6),z.literal(7)]),
  expedition:expeditionSchema.nullable(), command_started:z.boolean(),
  authorized:z.boolean(), expedition_arrived:z.boolean(), b_joined:z.boolean(),
  events:z.array(eventSchema.extend({report:reportSchema.optional()})),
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
}
export const PUBLIC_CATALOG: PublicCatalog = [
  {catalog_id:'A',label:'A',local_pos_vec3:[0,0,0],spectral_type:'G'},
  {catalog_id:'B',label:'B',local_pos_vec3:[4,0,0],spectral_type:'K'},
];
const FRONTIER_CATALOG: PublicCatalog = [...PUBLIC_CATALOG,
  {catalog_id:'C',label:'C',local_pos_vec3:[0,4.5,0],spectral_type:'F'},
  {catalog_id:'D',label:'D',local_pos_vec3:[4,0,3],spectral_type:'M'},
];
export function publicCatalog(state:SimulationState):PublicCatalog {
  return state.mode==='frontier'?FRONTIER_CATALOG:PUBLIC_CATALOG;
}

export function realToSimSeconds(realSeconds:number):number {
  if (!Number.isFinite(realSeconds) || realSeconds < 0 || !Number.isSafeInteger(Math.ceil(realSeconds * KAPPA_T * 1000))) throw new SimError('TIME_OUT_OF_RANGE',422);
  return realSeconds * KAPPA_T;
}
export function simToRealSeconds(simSeconds:number):number {
  if (!Number.isFinite(simSeconds) || simSeconds < 0) throw new SimError('TIME_OUT_OF_RANGE',422);
  const result = simSeconds / KAPPA_T;
  realToSimSeconds(result);
  return result;
}
export function lightTravelRealSeconds(distanceLy:number):number {
  if (!Number.isFinite(distanceLy) || distanceLy < 0) throw new SimError('DISTANCE_OUT_OF_RANGE',422);
  return simToRealSeconds(distanceLy * SIM_SECONDS_PER_YEAR);
}
function dueMs(simSeconds:number):number {
  const ms = Math.ceil(simSeconds * 1000);
  if (!Number.isSafeInteger(ms) || ms < 0) throw new SimError('TIME_OUT_OF_RANGE',422);
  return ms;
}
function enqueue(state:SimulationState, event:Omit<z.infer<typeof eventSchema>,'stable_seq'>):void {
  if (event.due_sim_ms < state.t_sim_ms) throw new SimError('EVENT_IN_PAST',422);
  state.events.push({...event,stable_seq:state.next_seq++});
  state.events.sort((a,b)=>a.due_sim_ms-b.due_sim_ms || a.phase_rank-b.phase_rank || a.stable_seq-b.stable_seq);
}
export function createSimulation(options:SimulationOptions = {}):SimulationState {
  const context = seatContextSchema.parse(options.context ?? DEV_CONTEXT);
  const expiry = realToSimSeconds(86400);
  return stateSchema.parse({
    snapshot_version:9,evolution:createEvolution(0,options.evolution),context,t_real_s:0,t_sim_ms:0,view_version:0,next_seq:0,b1a:null,
    branch:options.branch ?? 'success',authorization_delay_real_s:options.authorization_delay_real_s ?? 0,
    timeout_real_s:options.timeout_real_s ?? 2760,mode:'reference',expeditions:[],events:[],
    nodes:[{node_id:'A',last_confirmed_status:'confirmed',t_source_sim_s:0,t_arrive_sim_s:0}],
    links:[
      {from_node_id:'A',to_node_id:'B',available:true,t_source_sim_s:0,t_arrive_sim_s:0,valid_until_sim_s:expiry},
      {from_node_id:'B',to_node_id:'A',available:true,t_source_sim_s:0,t_arrive_sim_s:0,valid_until_sim_s:expiry},
    ],coordination:{},requests:[],seen_reports:[],receipts:{},diagnostics:[],
  });
}

/** Explicit tier inputs reproduce a historical scenario. New seats use local engineering. */
export function createCivilization(options:SimulationOptions & {seed?:string; humanReference?:boolean} = {}):SimulationState {
  const context=options.context??DEV_CONTEXT;
  const evolution = options.evolution;
  const seed = evolution?.growth?.seed ?? options.seed ?? `${context.epoch_id}:${context.seat_id}:${context.civ_gen}`;
  const start = options.humanReference ? undefined : sampleStartingDevelopment(seed);
  const state=createSimulation({...options,context,evolution:{
    ...(evolution?.k_tier===undefined && {progression_model:'local_engineering_v1' as const}),
    dynamic_sdi:evolution?.inputs?.sdi_fraction===undefined, ...evolution,
    inputs:{...(start && {k_value:start.k}),...evolution?.inputs},
    initial_points:evolution?.initial_points ?? start?.points,
    growth:{seed,...evolution?.growth,...(options.humanReference ? {} : {human_birth:true as const})},
  }});
  state.mode='frontier';
  state.freight_draws={};
  state.evolution.capability_points={...initialCapabilityPoints};
  state.evolution.growth!.human_fit_v1={points_at_ms:state.t_sim_ms};
  state.evolution.home_freight={at_ms:0,stock:FREIGHT_CAPACITY_T};
  state.evolution.construction_supply={power:1,industry:1};
  state.evolution.construction_economy='materials_v1';
  if (state.evolution.progression_model) {
    state.station_access={};
    state.observation=createObservation(seed,state.t_sim_ms);
    state.sentinel=createSentinel(state.t_sim_ms);
    state.evolution.home_facilities={power_plant:{count:0,installed_t:0},workshop:{count:0,installed_t:0},island_power:{count:0,installed_t:0},energy_storage:{count:0,installed_t:0},extractor:{count:0,installed_t:0}};
    state.evolution.home_freight.feedstock={stock_t:20,extraction_power_fraction:BASE_EXTRACTION_SHARE};
    state.evolution.storage={at_ms:0,stored:0,charge_fraction:0.1};
    state.evolution.grid_spares_t=0;
  }
  if (start) state.evolution.birth_k = state.evolution.inputs.k_value;
  if(options.instability!==false && state.evolution.stability){
    const seed=state.evolution.growth!.seed;
    state.instability=createInstability(seed,0,state.evolution.inputs.sdi_fraction);
    state.b1a=createB1a(seed);
    settleInstability(state);
  }
  return state;
}

export function acceptCommand(state:SimulationState, raw:SeatCommandEnvelope, surveyRelease = LAUNCH_SURVEY):CommandResult {
  const parsed = seatCommandSchema.safeParse(raw);
  if (!parsed.success) throw new SimError('INVALID_COMMAND',400);
  const command = parsed.data;
  if (command.epoch_id !== state.context.epoch_id || command.seat_id !== state.context.seat_id || command.civ_gen !== state.context.civ_gen) throw new SimError('SEAT_CONTEXT_MISMATCH',403);
  const constructionCommand=command.action.type==='allocate_evolution_point' || command.action.type==='configure_allocation_plan' ||
    command.action.type==='invest_capability' || command.action.type==='set_construction_supply' || command.action.type==='transfer_repair_parts' || command.action.type==='set_storage_charge' || command.action.type==='set_extraction_power';
  const scope=constructionCommand ? 'ALLOW_AGENT_TECH_ALLOC' : command.action.type==='configure_sentinel_reflex' ? 'CONFIGURE_REFLEX' : 'CONTROL_SPHERE_STEALTH';
  if (!command.principal.granted_scopes.includes(scope)) throw new SimError('MISSING_SCOPE',403);
  const key = `${command.principal.kind}:${command.command_id}`;
  const fingerprint = JSON.stringify(command);
  const previous = state.receipts[key];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new SimError('IDEMPOTENCY_CONFLICT',409);
    return structuredClone(previous.result);
  }
  if(state.extinction.extinct)throw new SimError('CIVILIZATION_EXTINCT',409);
  if (command.base_view_version !== state.view_version) throw new SimError('STALE_VIEW_VERSION',409);
  const recordAccepted=(result:CommandResult)=>{
    if (command.principal.kind==='human') noteHumanCommand(state.sentinel,state.t_sim_ms);
    if (settleSentinel(state)) {
      state.view_version++;
      result={...result,view_version:state.view_version};
    }
    state.receipts[key]={fingerprint,result:structuredClone(result)};
    return result;
  };
  if (command.action.type==='request_station_access') {
    requestStationAccess(state,command.action,command.command_id);
    return recordAccepted({command_id:command.command_id,accepted:true as const,view_version:++state.view_version});
  }
  if (command.action.type !== 'dispatch_expedition' && command.action.type !== 'set_node_coordination') {
    if (command.action.type==='analyze_survey') analyzeSurvey(state,command.action.node_id,command.action.site,surveyRelease,command.action.survey_revision);
    else if (command.action.type==='deflect_b1') deflectB1a(state.b1a,state.evolution,state.t_sim_ms,command.action.event_id);
    else if (command.action.type==='orient_telescope') orientTelescope(state.observation,state.evolution,state.t_sim_ms,command.action);
    else if (command.action.type==='configure_sentinel_reflex') configureSentinel(state.sentinel,state.t_sim_ms,command.action);
    else {
      // Rejected commands must never partially mutate the persisted simulation.
      const evolution=structuredClone(state.evolution);
      if(command.action.type==='allocate_evolution_point') allocateEvolution(evolution,command.action,state.t_sim_ms,confirmedStarCount(state));
      else if(command.action.type==='invest_capability') investCapability(evolution,command.action.capability,command.action.points,state.t_sim_ms,confirmedStarCount(state));
      else if(command.action.type==='set_construction_supply') setConstructionSupply(evolution,{power:command.action.power,industry:command.action.industry},state.t_sim_ms,confirmedStarCount(state));
      else if(command.action.type==='transfer_repair_parts') transferRepairParts(evolution,command.action.tonnes,state.t_sim_ms,confirmedStarCount(state));
      else if(command.action.type==='set_storage_charge') setStorageCharge(evolution,command.action.fraction,state.t_sim_ms,confirmedStarCount(state));
      else if(command.action.type==='set_extraction_power') setExtractionPower(evolution,command.action.fraction,state.t_sim_ms,confirmedStarCount(state));
      else {
        const {type:_,...config}=command.action;
        configureAllocationPlan(evolution,config,state.t_sim_ms,confirmedStarCount(state));
      }
      state.evolution=evolution;
      if (command.action.type==='set_storage_charge' || (command.action.type==='invest_capability' && ['information','energy','industry'].includes(command.action.capability))) settleB1a(state.b1a,evolution,state.t_sim_ms,confirmedStarCount(state));
      settleInstability(state);
    }
    state.view_version++;
    return recordAccepted({command_id:command.command_id,accepted:true,view_version:state.view_version});
  }
  if (command.action.type === 'set_node_coordination') return recordAccepted(coordinateNode(state,command));
  if(state.evolution.growth && (state.evolution.n_worlds<2 || state.evolution.tech_levels_5.persist<1))throw new SimError('EXPEDITION_LOCKED',409);
  if (state.mode==='reference' && state.expeditions.length) throw new SimError('SCENARIO_ALREADY_STARTED',409,'The M1 fixture accepts one expedition; start a new isolated fixture to replay.');
  const catalog = publicCatalog(state);
  const targetId = command.action.target_node_id;
  const target = catalog.find(star => star.catalog_id === targetId);
  if (!target || target.catalog_id==='A') throw new SimError('INVALID_TARGET',422);
  if (!state.freight_draws && target.catalog_id!=='B' && state.evolution.k_tier===1) throw new SimError('EXPEDITION_LOCKED',409);
  const targetAttempts = state.expeditions.filter(({route}) => route.target_node_id === targetId);
  if (state.nodes.some(node => node.node_id===targetId) || targetAttempts.some(({route}) => !permitsFollowup(route.status))) throw new SimError('TARGET_ALREADY_VISITED',409);
  const core = catalog[0]!;
  const hubs = state.station_access ? state.nodes : activeNodes(state);
  const requestedPayload = command.action.payload_t;
  if (requestedPayload !== undefined && !state.freight_draws) throw new SimError('FREIGHT_UNAVAILABLE',409);
  const freight = state.freight_draws && freightRoute(catalog,target,hubs,state.freight_draws,state.t_sim_ms/1000,
    homeFreight(state.evolution,state.t_sim_ms)?.stock,{requestedPayload,remainders:state.freight_remainders,stationAccess:state.station_access});
  if (freight && (freight.load.shortage > 0 || freight.load.payload <= 0)) throw new SimError('INSUFFICIENT_FREIGHT',409);
  const origin = freight?.origin ?? nearestExpeditionOrigin(catalog,target,hubs.map(node=>node.node_id))!;
  const timing = freight?.timing ?? expeditionTiming(core, origin, target);
  const returnTime = timing.returnDistanceLy * SIM_SECONDS_PER_YEAR;
  const start = state.t_sim_ms / 1000;
  const launch = start + timing.commandYears * SIM_SECONDS_PER_YEAR;
  const arrivalSim = launch + timing.flightYears * SIM_SECONDS_PER_YEAR;
  const sent = start + realToSimSeconds(state.authorization_delay_real_s);
  const authSim = sent + returnTime;
  const timeoutSim = target.catalog_id==='B' ? start + realToSimSeconds(state.timeout_real_s) : arrivalSim + returnTime + 2 * SIM_SECONDS_PER_YEAR;
  // Validate all event times before changing the state.
  for (const t of [launch,arrivalSim,authSim,timeoutSim,Math.max(arrivalSim,authSim)+returnTime]) dueMs(t);
  const request_id = command.command_id;
  const sample = state.mode === 'frontier'
    ? sampleExpedition(state.evolution.growth!.seed, origin.catalog_id, targetId, targetAttempts.length + 1, timing.distanceLy,
        expeditionSupport(productivity(state.evolution,state.t_sim_ms).total,freight?.load.payload,
          origin.catalog_id==='A' ? state.evolution.capability_points?.industry : 0), knownStationProgress(targetAttempts.map(item => item.route)))
    : {outcome:'success' as const, progress:undefined};
  if (state.freight_draws && freight) {
    state.freight_draws[origin.catalog_id] = start;
    if (origin.catalog_id==='A' && state.evolution.home_freight) {
      commitHomeFreight(state.evolution,state.t_sim_ms);
      state.evolution.home_freight.stock=freight.load.remainder;
    } else {
      (state.freight_remainders ??= {})[origin.catalog_id] = freight.load.remainder;
      const grant=state.station_access?.[origin.catalog_id]?.dispatch;
      if (grant) grant.remaining_t=Math.max(0,grant.remaining_t-(freight.load.consumables+freight.load.payload));
    }
  }
  state.expeditions.push({authorized:false,arrived:false,joined:false,outcome:sample.outcome,result_progress:sample.progress,route:{
    exp_id:request_id,target_node_id:target.catalog_id,...(freight && {payload_t:freight.load.payload}),
    t_launch_sim_s:launch,eta_sim_s:arrivalSim,status:launch>start?'scheduled':'in_flight',
    origin_local_pos_vec3:origin.local_pos_vec3,target_local_pos_vec3:target.local_pos_vec3,speed_c:EXPEDITION_SPEED_C,
  }});
  state.view_version++;
  state.requests.push({request_id,intent:'join',t_created_sim_s:start,t_sent_sim_s:sent,status:'pending',target_node_id:target.catalog_id});
  if(launch>start) enqueue(state,{kind:'expedition_launch',due_sim_ms:dueMs(launch),phase_rank:0,request_id});
  enqueue(state,{kind:'authorization',due_sim_ms:dueMs(authSim),phase_rank:0,request_id});
  enqueue(state,{kind:'expedition_arrival',due_sim_ms:dueMs(arrivalSim),phase_rank:1,request_id});
  enqueue(state,{kind:'timeout',due_sim_ms:dueMs(timeoutSim),phase_rank:3,request_id});
  return recordAccepted({command_id:command.command_id,accepted:true,exp_id:command.command_id,view_version:state.view_version});
}
function requestStationAccess(state:SimulationState,action:Extract<SeatCommandEnvelope['action'],{type:'request_station_access'}>,id:string) {
  const {node_id,dispatch_t,share_survey,share_observations,term_years}=action;
  if (!state.station_access) throw new SimError('STATION_ACCESS_UNAVAILABLE',409);
  if (!dispatch_t && !share_survey && !share_observations) throw new SimError('EMPTY_ACCESS_REQUEST',422);
  const node=state.nodes.find(n=>n.node_id===node_id);
  if (!node || node_id==='A' || !['confirmed','detached_autonomous'].includes(node.last_confirmed_status)) throw new SimError('INVALID_NODE',422);
  const old=state.station_access[node_id];
  if (old?.pending) throw new SimError('ACCESS_REQUEST_PENDING',409);
  const now=state.t_sim_ms/1000,oneWay=cradleDistance(state,node_id)*SIM_SECONDS_PER_YEAR;
  const arrival=dueMs(now+oneWay),timeout=dueMs(now+2*oneWay+2*SIM_SECONDS_PER_YEAR);
  dueMs(now+oneWay+term_years*SIM_SECONDS_PER_YEAR);
  const access=(state.station_access[node_id]??={});
  delete access.timed_out;
  access.pending={id,dispatch_t,share_survey,...(share_observations && {share_observations:true}),term_years};
  enqueue(state,{kind:'access_request',due_sim_ms:arrival,phase_rank:0,request_id:id,access_node:node_id});
  enqueue(state,{kind:'access_timeout',due_sim_ms:timeout,phase_rank:3,request_id:id,access_node:node_id});
}
function settleAccessEvent(state:SimulationState,event:z.infer<typeof eventSchema>) {
  const node=event.access_node;
  const access=node && state.station_access?.[node];
  if (!node || !access || !access.pending || access.pending.id!==event.request_id || state.extinction.extinct) return;
  const pending=access.pending,now=event.due_sim_ms/1000;
  if (event.kind==='access_request') {
    if (state.branch!=='success' || !state.expeditions.some(e=>e.joined && e.route.target_node_id===node)) return;
    const anchor=state.freight_draws?.[node] ?? state.nodes.find(n=>n.node_id===node)?.t_arrive_sim_s;
    if (anchor===undefined) return;
    const stock=stationFreightStock(now,anchor,state.freight_remainders?.[node]);
    enqueue(state,{kind:'access_reply',due_sim_ms:dueMs(now+cradleDistance(state,node)*SIM_SECONDS_PER_YEAR),phase_rank:2,
      request_id:pending.id,access_node:node,offered_t:Math.min(pending.dispatch_t,stock),valid_until_sim_s:now+pending.term_years*SIM_SECONDS_PER_YEAR});
    return;
  }
  if (event.kind==='access_reply') {
    if (pending.share_survey) access.survey_received=true;
    if (pending.share_observations) access.observations={granted_source_sim_s:event.valid_until_sim_s!-pending.term_years*SIM_SECONDS_PER_YEAR,valid_until_sim_s:event.valid_until_sim_s!};
    if (pending.dispatch_t>0) access.dispatch={remaining_t:event.offered_t!,valid_until_sim_s:event.valid_until_sim_s!};
    access.last_reply_sim_s=now;
  } else access.timed_out=true;
  delete access.pending;
  state.view_version++;
}
function coordinateNode(state:SimulationState,command:SeatCommandEnvelope):CommandResult {
  if (command.action.type !== 'set_node_coordination') throw new SimError('INVALID_COMMAND',400);
  const action = command.action;
  const node = state.nodes.find(candidate=>candidate.node_id === action.node_id);
  // Arbitration uses only confirmed knowledge; do not inspect remote physical truth here.
  if (!node || node.node_id === 'A' || node.last_confirmed_status === 'destroyed' || node.last_confirmed_status === 'seceded') throw new SimError('INVALID_NODE',422);
  const now = state.t_sim_ms/1000;
  const oneWay = cradleDistance(state,node.node_id) * SIM_SECONDS_PER_YEAR;
  const localArrival = now + oneWay;
  const timeout = now + 2 * oneWay + 2 * SIM_SECONDS_PER_YEAR;
  dueMs(timeout);
  const locallyDetached = state.coordination[node.node_id]?.mode === 'detached' || state.coordination[node.node_id]?.mode === 'sync_pending';
  const effectiveStatus = node.last_confirmed_status === 'confirmed' && locallyDetached ? 'detached_autonomous' : node.last_confirmed_status;
  if (command.action.mode === 'detach_outer_node') {
    if (effectiveStatus !== 'confirmed') throw new SimError('NODE_NOT_SYNCHRONIZED',409);
    // Keep this coordinator decision separate from remote source-sample ordering.
    state.coordination[node.node_id] = {mode:'detached',t_decided_sim_s:now};
    enqueue(state,{kind:'node_detach',due_sim_ms:dueMs(localArrival),phase_rank:0,request_id:command.command_id});
  } else {
    if (effectiveStatus !== 'detached_autonomous') throw new SimError('NODE_NOT_DETACHED',409);
    if (state.requests.some(request=>request.target_node_id === node.node_id && request.status === 'pending')) throw new SimError('COORDINATION_PENDING',409);
    state.coordination[node.node_id] = {mode:'sync_pending',t_decided_sim_s:now,request_id:command.command_id};
    state.requests.push({request_id:command.command_id,intent:'join',t_created_sim_s:now,t_sent_sim_s:now,status:'pending',target_node_id:node.node_id});
    enqueue(state,{kind:'node_sync',due_sim_ms:dueMs(localArrival),phase_rank:0,request_id:command.command_id});
    enqueue(state,{kind:'timeout',due_sim_ms:dueMs(timeout),phase_rank:3,request_id:command.command_id});
  }
  state.view_version++;
  if (settleNetworkEvolution(state,state.t_sim_ms)) state.view_version++;
  settleInstability(state);
  return {command_id:command.command_id,accepted:true,view_version:state.view_version};
}
function settleExpedition(state:SimulationState,expedition:ExpeditionState,simSeconds:number,eventKind:'authorization'|'expedition_arrival'|'deployment'):void {
  if (!expedition.arrived || expedition.joined || state.branch === 'unavailable') return;
  if (expedition.outcome === 'ship_lost' ? eventKind !== 'expedition_arrival' : !expedition.authorized) return;
  if (expedition.route.cargo === 'redundant' && expedition.outcome !== 'ship_lost' && eventKind !== 'deployment') return;
  const {target_node_id:node_id, exp_id:request_id}=expedition.route;
  const due_sim_ms = dueMs(simSeconds + cradleDistance(state,node_id)*SIM_SECONDS_PER_YEAR);
  if (expedition.outcome && expedition.outcome !== 'success') {
    state.diagnostics.push({kind:expedition.outcome,t_sim_s:simSeconds});
    if (state.branch === 'success') enqueue(state,{kind:'failure_receipt',due_sim_ms,phase_rank:2,request_id});
    return;
  }
  expedition.joined = true;
  state.diagnostics.push({kind:'local_join',t_sim_s:simSeconds});
  if (state.branch === 'success') enqueue(state,{
    kind:'receipt',due_sim_ms,phase_rank:2,
    report:{event_id:`${node_id}:join:1`,node_id,request_id,t_source_sim_s:simSeconds,status:'confirmed'},
  });
}
/** Test/worker adapter for an already causal report; never exposed on a client API. */
export function scheduleNodeReport(state:SimulationState,report:z.infer<typeof reportSchema>&{node_id?:string,t_arrive_sim_s:number}):void {
  const {t_arrive_sim_s,node_id='B',...sample}=report;
  if (node_id==='A' || !publicCatalog(state).some(star=>star.catalog_id===node_id)) throw new SimError('INVALID_NODE',422);
  if (t_arrive_sim_s < sample.t_source_sim_s + cradleDistance(state,node_id)*SIM_SECONDS_PER_YEAR) throw new SimError('NON_CAUSAL_REPORT',422);
  enqueue(state,{kind:'receipt',due_sim_ms:dueMs(t_arrive_sim_s),phase_rank:2,report:{...sample,node_id}});
}
/** Test/worker adapter for deep-sky or inter-seat emission sources; never exposed on a client API. */
export function scheduleWaveSource(state:SimulationState,source:z.input<typeof waveSourceSchema>,replaceAll=false):void {
  const parsed=waveSourceSchema.parse(source);
  state.observation ??= {theta_deg:0,phi_deg:0,omega_deg2:41_253,dwell_anchor_sim_ms:state.t_sim_ms,slew_ready_sim_ms:state.t_sim_ms,sources:[]};
  if (replaceAll) state.observation.sources=[parsed];
  else state.observation.sources=[...state.observation.sources.filter(s=>s.source_id!==parsed.source_id),parsed];
}
function receiveReport(state:SimulationState,event:z.infer<typeof eventSchema>):void {
  if(state.extinction.extinct)return;
  const report = event.report;
  if (!report || state.seen_reports.includes(report.event_id)) return;
  state.seen_reports.push(report.event_id);
  const {node_id} = report;
  const current = state.nodes.find(node=>node.node_id === node_id);
  if (current && (current.last_confirmed_status === 'destroyed' || current.last_confirmed_status === 'seceded' || current.t_source_sim_s >= report.t_source_sim_s)) return;
  const next = {node_id,last_confirmed_status:report.status,t_source_sim_s:report.t_source_sim_s,t_arrive_sim_s:event.due_sim_ms/1000};
  if (current) Object.assign(current,next); else state.nodes.push(next);
  if (state.station_access && !current && report.status==='confirmed') state.coordination[node_id]={mode:'detached',t_decided_sim_s:next.t_arrive_sim_s};
  if (report.status==='destroyed' || report.status==='seceded') closeStationAccess(state,node_id);
  if (report.status === 'confirmed') {
    if (state.freight_draws && node_id !== 'A') state.freight_draws[node_id] ??= next.t_arrive_sim_s;
    const local = state.coordination[node_id];
    const expedition = state.expeditions.find(({route})=>route.target_node_id===node_id && !permitsFollowup(route.status) && (!report.request_id || report.request_id===route.exp_id));
    const request = state.requests.find(request=>request.target_node_id===node_id && request.request_id===(report.request_id??expedition?.route.exp_id));
    if (request && local?.mode === 'sync_pending' && local.request_id===request.request_id) state.coordination[node_id] = {mode:'synced',t_decided_sim_s:local.t_decided_sim_s,request_id:local.request_id};
    if (request) request.status='confirmed';
    if (expedition) {
      expedition.route.status='confirmed';
      if (expedition.result_progress !== undefined) expedition.route.reported_progress = 1;
    }
    if (state.mode==='frontier') {
      const timings={available:true,t_source_sim_s:report.t_source_sim_s,t_arrive_sim_s:next.t_arrive_sim_s,valid_until_sim_s:next.t_arrive_sim_s+realToSimSeconds(86400)};
      for (const [from_node_id,to_node_id] of [['A',node_id],[node_id,'A']] as const) {
        const link=state.links.find(link=>link.from_node_id===from_node_id && link.to_node_id===to_node_id);
        if (link) Object.assign(link,timings);
        else state.links.push({from_node_id,to_node_id,...timings});
      }
    }
  }
  state.view_version++;
}
function activeNodes(state:SimulationState) {
  return state.nodes.filter(node=>node.last_confirmed_status==='confirmed'
    && state.coordination[node.node_id]?.mode!=='detached'
    && state.coordination[node.node_id]?.mode!=='sync_pending');
}
function closeStationAccess(state:SimulationState,nodeId:string) {
  const access=state.station_access?.[nodeId];
  if (access) {delete access.dispatch;delete access.observations;delete access.pending;}
}
function settleSentinel(state:SimulationState):boolean {
  const sentinel=state.sentinel;
  if (!sentinel || state.extinction.extinct || !isSentinelArmed(sentinel,state.t_sim_ms,false)) return false;
  const now=state.t_sim_ms;
  let changed=false;
  for (const rule of sentinel.rules) {
    const slotKey=String(rule.slot) as '1'|'2'|'3';
    if ((sentinel.slot_cooldowns[slotKey]??0)>now) continue;
    if (rule.condition==='b1_warning') {
      const warning=projectB1a(state.b1a,false).warning;
      if (!warning || rule.last_event_id===warning.event_id || warning.t_impact_sim_s<=now/1000) continue;
      if (state.evolution.tech_levels_5.obs<1 || state.evolution.tech_levels_5.strike<1 || observationPowerFraction(state.evolution)===0) continue;
      deflectB1a(state.b1a,state.evolution,now,warning.event_id);
      rule.last_event_id=warning.event_id;
      sentinel.slot_cooldowns[slotKey]=now+SENTINEL_COOLDOWN_SIM_MS;
      state.diagnostics.push({kind:'l1_deflect_b1',t_sim_s:now/1000});
      changed=true;
    } else if (rule.condition==='sdi_gte_80') {
      if (projectStability(state.evolution,confirmedStarCount(state)).sdi_total<80) continue;
      const outer=activeNodes(state).filter(n=>n.node_id!=='A')
        .sort((a,b)=>cradleDistance(state,b.node_id)-cradleDistance(state,a.node_id))[0];
      if (!outer) continue;
      const arrival=dueMs(now/1000+cradleDistance(state,outer.node_id)*SIM_SECONDS_PER_YEAR);
      state.coordination[outer.node_id]={mode:'detached',t_decided_sim_s:now/1000};
      enqueue(state,{kind:'node_detach',due_sim_ms:arrival,phase_rank:0,request_id:`l1:${slotKey}:${now}`});
      settleNetworkEvolution(state,now);
      settleInstability(state);
      sentinel.slot_cooldowns[slotKey]=now+SENTINEL_COOLDOWN_SIM_MS;
      state.diagnostics.push({kind:'l1_detach_outer_node',t_sim_s:now/1000});
      changed=true;
    }
  }
  return changed;
}
function cradleDistance(state:SimulationState,nodeId:string):number {
  const catalog=publicCatalog(state), star=catalog.find(star=>star.catalog_id===nodeId);
  if (!star) throw new SimError('INVALID_NODE',422);
  return starDistanceLy(catalog[0]!,star);
}
function remoteSpan(state:SimulationState,nodes=activeNodes(state)):number {
  return Math.max(0,...nodes.map(node=>cradleDistance(state,node.node_id)));
}
function confirmedStarCount(state:SimulationState):number {
  return activeNodes(state).length;
}
function settleNetworkEvolution(state:SimulationState,now:number):boolean {
  const nodes=activeNodes(state);
  return settleEvolution(state.evolution,now,nodes.length,remoteSpan(state,nodes));
}
function extinguish(state:SimulationState,cause:'ColdWar_SelfDestruct'|'SDI_System_Collapse'):void {
  if(state.extinction.extinct)return;
  haltEvolution(state.evolution,state.t_sim_ms);
  state.extinction={extinct:true,cause,t_extinct_sim_s:state.t_sim_ms/1000,posthumous_callbacks:[]};
  state.view_version++;
}
/** Thresholds are edge-triggered, as in the calibration model. Secession does
 * not erase lag memory or immediately cascade into a second collapse. */
function settleInstability(state:SimulationState,due?:InstabilityKind):void {
  const hazard=state.instability;
  if(!hazard || state.extinction.extinct)return;
  const now=state.t_sim_ms,evolution=state.evolution;
  const raw=projectStability(evolution,confirmedStarCount(state)).sdi_raw/100;
  if(raw<1)hazard.collapse_armed=true;
  else if(hazard.collapse_armed){
    hazard.collapse_armed=false;
    const network=stabilityNetwork(evolution,confirmedStarCount(state));
    const outer=activeNodes(state).filter(node=>cradleDistance(state,node.node_id)>network.r_sync_ly);
    if(outer.length){
      for (const node of outer) {
        node.last_confirmed_status='seceded';node.t_source_sim_s=now/1000;node.t_arrive_sim_s=now/1000;
        delete state.coordination[node.node_id];
        closeStationAccess(state,node.node_id);
        for(const request of state.requests)if(request.target_node_id===node.node_id&&request.status==='pending')request.status='timeout';
      }
      settleNetworkEvolution(state,now);
      hazard.crisis_count++;hazard.last_event={kind:'secession',t_sim_s:now/1000};
      state.view_version++;
    }else if(evolution.tech_levels_5.persist>=3 && !hazard.shield_used){
      hazard.shield_used=true;
      shockEvolution(evolution,now,0,{sdiTarget:0.5});
      hazard.last_event={kind:'shield',t_sim_s:now/1000};
      state.view_version++;
    }else extinguish(state,'SDI_System_Collapse');
  }
  if(state.extinction.extinct)return;
  // A sampled fatal clock is not cancelled by a construction/receipt at the
  // same instant. The two clocks have already accumulated their OLD exposure.
  if(due==='fatal'){extinguish(state,'ColdWar_SelfDestruct');return;}
  if(due==='crisis'){
    consumeCrisis(hazard,now);
    const k_lost=shockEvolution(evolution,now,0.015);
    hazard.crisis_count++;hazard.last_event={kind:'local_crisis',t_sim_s:now/1000,k_lost};
    state.view_version++;
    // Lower K can immediately overload advanced observation technology.
    settleInstability(state);
    return;
  }
  if(projectStability(evolution,confirmedStarCount(state)).sdi_raw<100)hazard.collapse_armed=true;
  syncInstability(hazard,now,evolution.inputs.sdi_fraction);
}
export function advanceSimulation(state:SimulationState,absoluteRealS:number):void {
  const target = Math.floor(realToSimSeconds(absoluteRealS)*1000);
  if (target < state.t_sim_ms) throw new SimError('TIME_REVERSAL',422);
  while (true) {
    const instability=nextInstability(state.extinction.extinct?null:state.instability);
    const impact=nextB1aTime(state.extinction.extinct?null:state.b1a,state.evolution,state.t_sim_ms);
    const sentinelNext=nextSentinelTime(state.sentinel,state.t_sim_ms,state.extinction.extinct);
    const slewNext=!state.extinction.extinct && state.observation && state.observation.slew_ready_sim_ms>state.t_sim_ms ? state.observation.slew_ready_sim_ms : Infinity;
    const next=Math.min(state.events[0]?.due_sim_ms ?? Infinity,nextEvolutionTime(state.evolution,state.t_sim_ms,confirmedStarCount(state)),instability.time,impact,sentinelNext,slewNext);
    if (next>target) break;
    state.t_sim_ms=next;
    if(next===slewNext)state.view_version++;
    if(tickGrowth(state.evolution,next))state.view_version++;
    // Apply every causal event at this instant before evaluating prerequisites.
    while (state.events[0] && state.events[0].due_sim_ms===next) {
      const event = state.events.shift()!;
      const simSeconds = event.due_sim_ms/1000;
      state.diagnostics.push({kind:event.kind,t_sim_s:simSeconds});
      switch (event.kind) {
        case 'access_request':
        case 'access_reply':
        case 'access_timeout': settleAccessEvent(state,event);break;
        case 'authorization':
        case 'deployment':
        case 'expedition_launch':
        case 'expedition_arrival': {
          const expedition=state.expeditions.find(({route})=>route.exp_id===event.request_id);
          if (!expedition) throw new SimError('INVALID_SNAPSHOT_QUEUE',422);
          if (event.kind==='authorization') expedition.authorized=true;
          if (event.kind==='expedition_arrival') expedition.arrived=true;
          const nextStatus = event.kind==='expedition_launch' && expedition.route.status==='scheduled' ? 'in_flight'
            : event.kind==='expedition_arrival' && expedition.route.status==='in_flight' ? 'awaiting_receipt' : undefined;
          if (nextStatus && !state.extinction.extinct) { expedition.route.status=nextStatus; state.view_version++; }
          if (event.kind !== 'expedition_launch') settleExpedition(state,expedition,simSeconds,event.kind);
          break;
        }
        case 'receipt': receiveReport(state,event); break;
        case 'failure_receipt': {
          if (state.extinction.extinct) break;
          const expedition = state.expeditions.find(({route}) => route.exp_id === event.request_id);
          const request = state.requests.find(item => item.request_id === event.request_id);
          if (!request || !expedition?.outcome || expedition.outcome === 'success') throw new SimError('INVALID_SNAPSHOT_QUEUE',422);
          if (request.status === 'pending' || request.status === 'timeout') {
            request.status = expedition.route.status = expedition.outcome;
            if (expedition.result_progress !== undefined) expedition.route.reported_progress = expedition.result_progress;
            state.view_version++;
          }
          break;
        }
        case 'node_detach': break; // The local installation survives and keeps running autonomously.
        case 'node_sync': {
          const node_id=state.requests.find(request=>request.request_id===event.request_id)?.target_node_id;
          if (node_id && state.branch !== 'no-ack' && state.expeditions.some(expedition=>expedition.route.target_node_id===node_id && expedition.joined)) {
            enqueue(state,{kind:'receipt',due_sim_ms:dueMs(simSeconds+cradleDistance(state,node_id)*SIM_SECONDS_PER_YEAR),phase_rank:2,
              report:{node_id,event_id:`${node_id}:sync:${event.request_id}`,request_id:event.request_id,t_source_sim_s:simSeconds,status:'confirmed'}});
          }
          break;
        }
        case 'timeout': {
          if(state.extinction.extinct)break;
          const request=state.requests.find(request=>request.request_id===event.request_id && request.status==='pending');
          if (request) {
            request.status='timeout';
            const expedition=state.expeditions.find(({route})=>route.exp_id===event.request_id);
            if (expedition) expedition.route.status='timeout';
            state.view_version++;
          }
          break;
        }
      }
    }
    if (settleNetworkEvolution(state,next)) state.view_version++;
    if (!state.extinction.extinct && settleB1a(state.b1a,state.evolution,next,confirmedStarCount(state))) state.view_version++;
    settleInstability(state,next===instability.time?instability.kind:undefined);
    if (!state.extinction.extinct && settleSentinel(state)) state.view_version++;
  }
  state.t_sim_ms = target;
  state.t_real_s = absoluteRealS;
}
export function advanceToRealSeconds(state:SimulationState,absoluteRealS:number,surveyRelease = LAUNCH_SURVEY):SeatViewProjection {
  advanceSimulation(state,absoluteRealS);
  return projectSeat(state,surveyRelease);
}
/** This is the only world-to-client conversion. Hidden local fields never escape. */
export function projectSeat(state:SimulationState, surveyRelease = LAUNCH_SURVEY):SeatViewProjection {
  const simSeconds = state.t_sim_ms/1000;
  const nodes = state.nodes.map(node=>{
    const mode = state.coordination[node.node_id]?.mode;
    return node.last_confirmed_status === 'confirmed' && (mode === 'detached' || mode === 'sync_pending')
      ? {...node,last_confirmed_status:'detached_autonomous' as const} : node;
  });
  const controlled = nodes.filter(node=>node.last_confirmed_status === 'confirmed');
  const detached = nodes.filter(node=>node.last_confirmed_status === 'detached_autonomous');
  const knownAt=state.extinction.extinct ? state.extinction.t_extinct_sim_s : simSeconds;
  const contactable=state.station_access ? [...controlled,...detached] : controlled;
  const reachable = contactable.filter(node=>node.node_id !== 'A' && state.links.some(link=>link.from_node_id === 'A' && link.to_node_id === node.node_id && link.available && link.valid_until_sim_s >= knownAt)).length;
  const routes=state.expeditions.map(expedition=>expedition.route);
  const catalog=publicCatalog(state);
  const syncedIds=new Set(controlled.map(node=>node.node_id));
  const remotes=state.nodes.filter(node=>node.node_id!=='A' && node.last_confirmed_status!=='destroyed' && node.last_confirmed_status!=='seceded').flatMap(node=>{
    const star=catalog.find(entry=>entry.catalog_id===node.node_id);
    return star ? [{star,t_joined_source_sim_s:node.t_source_sim_s,synchronized:syncedIds.has(node.node_id),access:state.station_access?.[node.node_id]}] : [];
  });
  const telescope=telescopeStatus(state.observation,state.evolution,state.t_sim_ms);
  return seatViewSchema.parse({
    ...state.context,schema_version:SCHEMA_VERSION,view_version:state.view_version,t_sim_s:simSeconds,
    'self.telemetry':{...projectEvolution(state.evolution,state.t_sim_ms,controlled.length),
      ...(telescope && {telescope}),
      instability:{enabled:state.instability!==null,crisis_count:state.instability?.crisis_count??0,shield_available:!!state.instability&&!state.extinction.extinct&&state.evolution.tech_levels_5.persist>=3&&!state.instability.shield_used,last_event:state.instability?.last_event??null},
      ...(state.evolution.stability ? stabilityNetwork(state.evolution,controlled.length) : {cradle_span_ly:0.01,active_sync_span_ly:Math.max(0.01,remoteSpan(state)),r_sync_ly:null,r_persist:controlled.length>1?1.45:1}),
      expeditions_in_flight_count:routes.filter(route=>route.status==='in_flight').length,controlled_node_count:controlled.length,detached_autonomous_node_count:detached.length,known_reachable_node_count:reachable},
    'self.network':{nodes,links:state.links,pending_frontier_requests:state.requests,active_expeditions:routes,...(state.station_access && {station_access:state.station_access}),
      ...(state.freight_draws && {freight_draws:state.freight_draws,freight_remainders:state.freight_remainders,home_freight:homeFreight(state.evolution,state.t_sim_ms)})},
    ...(state.mode === 'frontier' ? {'self.exploration':{systems:surveySystems(state),journal:state.survey_journal,
      revision:surveyRelease.revision, sites:surveyRelease.catalog.sites.map(({id,name}) => ({id,name}))}} : {}),
    'lightcone.wavefronts':projectWavefronts(state.observation,state.evolution,state.t_sim_ms,catalog[0]!,remotes),
    'hazards.b1':projectB1a(state.b1a,state.extinction.extinct),
    'sentinel.reflex_rules':projectSentinel(state.sentinel,state.evolution,state.t_sim_ms,state.extinction.extinct),
    'extinction.report':state.extinction,
  });
}
export function serializeSimulation(state:SimulationState):string { return JSON.stringify(stateSchema.parse(state)); }
function migrateLegacy(snapshot: unknown, version: number): SimulationState {
  if(version===8)return {...v8StateSchema.parse(snapshot),snapshot_version:9,b1a:null};
  // Version 2 had no economy. Keep its clock without awarding retroactive points.
  const v2=version===2 ? legacyStateSchema.omit({evolution:true}).parse(snapshot) : undefined;
  const legacy=v2 ? {...v2,evolution:createEvolution(v2.t_sim_ms)} : legacyStateSchema.parse(snapshot);
  const {expedition,command_started:_,authorized,expedition_arrived,b_joined,events,...saved}=legacy;
  const state=stateSchema.parse({
    ...saved,snapshot_version:9,b1a:null,mode:saved.evolution.growth?'frontier':'reference',
    expeditions:expedition ? [{route:expedition,authorized,arrived:expedition_arrived,joined:b_joined}] : [],
    events:events.map(event=>({...event,
      request_id:event.request_id??((event.kind==='expedition_arrival'||event.kind==='authorization') ? expedition?.exp_id : undefined),
      report:event.report?{...event.report,node_id:'B'}:undefined,
    })),
  });
  if (state.evolution.stability) state.evolution.stability.remote_span_ly=remoteSpan(state);
  return state;
}
export function restoreSimulation(snapshot:unknown):SimulationState {
  const raw:unknown=typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
  const version=raw && typeof raw==='object' && 'snapshot_version' in raw ? raw.snapshot_version : undefined;
  const state = typeof version==='number' && Number.isInteger(version) && version>=2 && version<=8 ? migrateLegacy(raw,version) : stateSchema.parse(raw);
  if (Math.floor(realToSimSeconds(state.t_real_s)*1000) !== state.t_sim_ms) throw new SimError('INVALID_SNAPSHOT_CLOCK',422);
  validateEvolution(state.evolution,state.t_sim_ms);
  const hazard=state.instability,death=state.extinction;
  if(death.extinct ? !hazard || state.evolution.halted_sim_ms===null || state.evolution.halted_sim_ms/1000!==death.t_extinct_sim_s : state.evolution.halted_sim_ms!==null)throw new SimError('INVALID_EXTINCTION_SNAPSHOT',422);
  if(hazard){
    const rates=instabilityRates(state.evolution.inputs.sdi_fraction);
    if(!state.evolution.stability || hazard.anchor_sim_ms>state.t_sim_ms || (hazard.last_event?.t_sim_s??0)>state.t_sim_ms/1000
      || (!death.extinct&&(hazard.fatal_rate!==rates.fatal || hazard.crisis_rate!==rates.crisis || nextInstability(hazard).time<=state.t_sim_ms)))throw new SimError('INVALID_INSTABILITY_SNAPSHOT',422);
  }
  if(state.b1a){
    if(!hazard)throw new SimError('INVALID_B1A_SNAPSHOT',422);
    validateB1a(state.b1a,state.evolution,state.t_sim_ms,death.extinct);
  }
  if(state.observation)validateObservation(state.observation,state.evolution,state.t_sim_ms);
  if(state.sentinel)validateSentinel(state.sentinel,state.evolution,state.t_sim_ms);
  if(state.evolution.growth?.confirmed_stars!==undefined && state.evolution.growth.confirmed_stars!==confirmedStarCount(state))throw new SimError('INVALID_GROWTH_SNAPSHOT',422);
  if(state.evolution.stability && state.evolution.stability.remote_span_ly!==remoteSpan(state))throw new SimError('INVALID_STABILITY_SNAPSHOT',422);
  const catalog=publicCatalog(state);
  const catalogIds=new Set(catalog.map(star=>star.catalog_id));
  const nodeIds=new Set(state.nodes.map(node=>node.node_id));
  for (const [node,access] of Object.entries(state.station_access??{})) {
    if (node==='A' || !nodeIds.has(node) || (access.last_reply_sim_s??0)>state.t_sim_ms/1000 ||
      (access.dispatch && (access.last_reply_sim_s===undefined || access.dispatch.remaining_t>FREIGHT_CAPACITY_T)) ||
      (access.observations && (access.last_reply_sim_s===undefined || access.observations.valid_until_sim_s<=access.observations.granted_source_sim_s)) ||
      (access.survey_received && access.last_reply_sim_s===undefined)) throw new SimError('INVALID_STATION_ACCESS',422);
    if (access.pending) {
      const events=state.events.filter(event=>event.access_node===node && event.request_id===access.pending!.id);
      if (events.filter(event=>event.kind==='access_timeout').length!==1 || events.filter(event=>event.kind==='access_request' || event.kind==='access_reply').length>1) throw new SimError('INVALID_STATION_ACCESS',422);
    }
  }
  for (const event of state.events) {
    if (event.kind==='access_request' || event.kind==='access_reply' || event.kind==='access_timeout') {
      if (!state.station_access || !event.access_node || !nodeIds.has(event.access_node) || event.access_node==='A' || !event.request_id ||
        (event.kind==='access_reply' && (event.offered_t===undefined || event.offered_t>FREIGHT_CAPACITY_T || event.valid_until_sim_s===undefined))) throw new SimError('INVALID_STATION_ACCESS',422);
    }
  }
  if (state.freight_draws && (state.mode !== 'frontier' || Object.entries(state.freight_draws)
    .some(([id,time]) => !nodeIds.has(id) || time > state.t_sim_ms / 1000))) throw new SimError('INVALID_SNAPSHOT_NETWORK',422);
  if (state.freight_remainders && Object.keys(state.freight_remainders).some(id => state.freight_draws?.[id] === undefined)) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK',422);
  }
  const reservedTargets=state.expeditions.filter(({route})=>!permitsFollowup(route.status)).map(({route})=>route.target_node_id);
  if(!state.nodes.some(node=>node.node_id==='A' && node.last_confirmed_status==='confirmed')
    || nodeIds.size!==state.nodes.length || [...nodeIds].some(id=>!catalogIds.has(id))
    || new Set(reservedTargets).size!==reservedTargets.length
    || new Set(state.expeditions.map(({route})=>route.exp_id)).size!==state.expeditions.length
    || state.expeditions.some(({route})=>route.target_node_id==='A'||!catalogIds.has(route.target_node_id))) {
    throw new SimError('INVALID_SNAPSHOT_NETWORK',422);
  }
  if (state.events.some(event=>event.due_sim_ms < state.t_sim_ms || event.stable_seq >= state.next_seq)) throw new SimError('INVALID_SNAPSHOT_QUEUE',422);
  if (new Set(state.events.map(event=>event.stable_seq)).size !== state.events.length) throw new SimError('INVALID_SNAPSHOT_QUEUE',422);
  state.events.sort((a,b)=>a.due_sim_ms-b.due_sim_ms || a.phase_rank-b.phase_rank || a.stable_seq-b.stable_seq);
  return state;
}
export function fixtureCommand(context:SeatContext = DEV_CONTEXT):SeatCommandEnvelope {
  return {...context,command_id:'019a8700-0000-7000-8000-000000000001',base_view_version:0,
    principal:{kind:'human',subject_id:'m1-fixture',granted_scopes:[...HUMAN_SCOPES]},action:{type:'dispatch_expedition',target_node_id:'B',drive_mode:'standard_010c'}};
}
export function buildM1Timeline(branch:ScenarioBranch = 'success'):SeatTimeline {
  const state = createSimulation({branch});
  const initial_snapshot = projectSeat(state);
  acceptCommand(state,fixtureCommand(state.context));
  const frames = [0,240,2400,2639,2640,2760,3000].map(realS=>{
    const snapshot = advanceToRealSeconds(state,realS);
    return {t_sim_s:snapshot.t_sim_s,view_version:snapshot.view_version,snapshot};
  });
  return timelineSchema.parse({schema_version:SCHEMA_VERSION,...state.context,kappa_t:KAPPA_T,initial_snapshot,frames});
}
