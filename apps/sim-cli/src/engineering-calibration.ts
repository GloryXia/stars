import { SIM_SECONDS_PER_YEAR, type AllocationPlanConfig, type SeatCommandEnvelope } from '@stars/contracts';
import { acceptCommand, advanceSimulation, createCivilization, fixtureCommand, powerReading, projectSeat } from '@stars/sim-core';

const routes = ['home', 'near_sync', 'far_autonomous'] as const;
type Route = typeof routes[number];
const horizonYears = 5000;
const seedCount = Number(process.argv[2] ?? 1000);
if (!Number.isSafeInteger(seedCount) || seedCount < 1) throw new Error('Expected a positive seed count');

function run(route: Route, seed: string) {
  const state = createCivilization({seed});
  let blackoutMs=0, firstWarningMs: number | null=null;
  const msPerYear=1000*SIM_SECONDS_PER_YEAR;
  function visit(year:number) {
    advanceSimulation(state,year*60,undefined,elapsed=>{
      if (state.extinction.extinct) return;
      if (state.evolution.grid_repair && powerReading(state.evolution)?.used_w===0) blackoutMs+=elapsed;
      const warning=Math.min(state.b1a?.detected_sim_ms ?? Infinity,state.cataclysms?.b1b.detected_sim_ms ?? Infinity);
      if (Number.isFinite(warning) && firstWarningMs===null) firstWarningMs=warning;
    });
    return projectSeat(state);
  }
  let sequence = 0;
  function submit(action: SeatCommandEnvelope['action']) {
    acceptCommand(state, {...fixtureCommand(state.context), action, base_view_version:state.view_version,
      command_id:'019a8700-0000-7000-8000-'+String(++sequence).padStart(12,'0')});
  }
  const industry: AllocationPlanConfig['items'] = [{dimension:'power_plant',unit_mass_t:10},{dimension:'workshop',unit_mass_t:10}];
  const settlement: AllocationPlanConfig['items'] = [{dimension:'world_up',target_level:2},{dimension:'persist',target_level:2}];
  const plan = route==='home' ? [...industry,{dimension:'island_power' as const,unit_mass_t:20},...settlement] : [...settlement,...industry];
  submit({type:'configure_allocation_plan',enabled:true,items:[...plan,{dimension:'obs',target_level:1}]});

  let firstStationYear: number | null = null;
  let confirmedYear: number | null = null;
  let cooperationYear: number | null = null;
  const target = route==='near_sync' ? 'B' : 'D';
  for (const year of [800,860,875]) {
    const view = visit(year);
    if (view['extinction.report'].extinct || route==='home') break;
    const t = view['self.telemetry'], net = view['self.network'];
    if (year===800 && t.n_worlds>=2 && t.tech_levels_5.persist>=1 && (net.home_freight?.stock ?? 0)>(route==='near_sync' ? 40 : 50)) {
      submit({type:'dispatch_expedition',target_node_id:target});
    }
    const node = net.nodes.find(n=>n.node_id===target);
    if (year===860 && node?.last_confirmed_status==='detached_autonomous') {
      firstStationYear=node.t_source_sim_s/SIM_SECONDS_PER_YEAR;
      confirmedYear=node.t_arrive_sim_s/SIM_SECONDS_PER_YEAR;
      if (route==='near_sync') submit({type:'set_node_coordination',node_id:target,mode:'sync'});
      else submit({type:'request_station_access',node_id:target,dispatch_t:0,share_survey:false,share_observations:true,term_years:horizonYears});
    }
    if (year===875 && confirmedYear!==null) {
      if (route==='near_sync' && node?.last_confirmed_status==='confirmed') cooperationYear=node.t_arrive_sim_s/SIM_SECONDS_PER_YEAR;
      const access=net.station_access?.[target];
      if (route==='far_autonomous' && access?.observations) cooperationYear=access.last_reply_sim_s!/SIM_SECONDS_PER_YEAR;
    }
  }
  const end=visit(horizonYears);
  return {survived:!end['extinction.report'].extinct,firstStationYear,confirmedYear,cooperationYear,blackoutYears:blackoutMs/msPerYear,
    firstWarningYear:firstWarningMs===null ? null : firstWarningMs/msPerYear,
    firstLockYear:state.operations?.first_lock_sim_ms==null ? null : state.operations.first_lock_sim_ms/msPerYear,
    usedWatts:end['self.telemetry'].local_power!.used_w};
}

function measure(values: (number|null)[]) {
  const sorted=values.filter((n):n is number=>n!==null).sort((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  return {count:sorted.length, median:sorted.length ? (sorted[mid]!+sorted[Math.floor((sorted.length-1)/2)]!)/2 : null};
}
const result=routes.map(route=>{
  const runs=Array.from({length:seedCount},(_,i)=>run(route,'engineering-calibration-v1-'+i));
  return {route,survivors:runs.filter(r=>r.survived).length,first_reported_station_year:measure(runs.map(r=>r.firstStationYear)),
    first_confirmation_year:measure(runs.map(r=>r.confirmedYear)),
    first_cooperation_year:measure(runs.map(r=>r.cooperationYear)),first_observation_lock_year:measure(runs.map(r=>r.firstLockYear)),
    first_warning_year:measure(runs.map(r=>r.firstWarningYear)),
    mean_blackout_years:runs.reduce((sum,r)=>sum+r.blackoutYears,0)/seedCount,
    final_used_w:measure(runs.map(r=>r.usedWatts))};
});
console.log(JSON.stringify({horizon_years:horizonYears,seeds_per_route:seedCount,results:result},null,2));
