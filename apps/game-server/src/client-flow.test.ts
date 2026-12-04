import {afterEach,describe,expect,it} from 'vitest';
import {GameSession,RequestError,presentationProfile,nextQuality,QUALITY_TIERS,isQualityPreference,progression,coordinationControls,starterPlan,expeditionRoute,HOME_DEFENSE_PLAN_ID,STARTER_PLAN_ID,type ClientTransport} from '@stars/client-core';
import {createCivilization,createSimulation,fixtureCommand} from '@stars/sim-core';
import {DEV_CONTEXT,SIM_SECONDS_PER_YEAR,type SeatViewProjection} from '@stars/contracts';
import {createApp} from './app.js';
import type {Receipt,SeatRepository} from './repository.js';

class MemoryRepository implements SeatRepository {
  snapshot:unknown={simulation:createCivilization({seed:'cold-start-reference-v1',humanReference:true}),anchor_real_ms:0};
  receipts=new Map<string,Receipt>();
  async ready(){}
  async transaction<T>(_context:unknown,_account:string,fn:Parameters<SeatRepository['transaction']>[2]):Promise<T>{
    return await fn({context:DEV_CONTEXT,isCurrent:true,snapshot:structuredClone(this.snapshot),receipt:async(kind,id)=>this.receipts.get(kind+id),
      save:async(state)=>{this.snapshot=structuredClone(state);},record:async(kind,id,result)=>{this.receipts.set(kind+id,result);}}) as T;
  }
}
const apps:ReturnType<typeof createApp>['app'][]=[];
afterEach(async()=>{await Promise.all(apps.splice(0).map(app=>app.close()));});
function setup(){
  const repository=new MemoryRepository();let time=0;
  const app=createApp({repository,devToken:'test-only',now:()=>time}).app;apps.push(app);
  let id=0;
  const sent:string[]=[];
  const transport:ClientTransport={async request(path,request){
    if(request.body)sent.push(request.body);
    const response=await app.inject({url:path,method:request.method,headers:{authorization:`Bearer ${request.token}`,...(request.body?{'content-type':'application/json'}:{})},...(request.body?{payload:request.body}:{})});
    const body=response.json();
    if(response.statusCode>=400)throw new RequestError(body.error.code,response.statusCode);
    return body;
  }};
  const client=(adapter:ClientTransport=transport)=>new GameSession(adapter,()=>`019a8700-0000-7000-8000-${(++id).toString().padStart(12,'0')}`);
  return {repository,transport,client,sent,year:(year:number)=>{time=year*60_000;}};
}
const earlyPlan={type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',target_level:2},{dimension:'persist',target_level:2}]} as const;
const sendPlan=(session:GameSession,persist=2)=>session.send({...earlyPlan,items:[{dimension:'world_up',target_level:2},{dimension:'persist',target_level:persist}]});

describe('renderer-independent playable foundation',()=>{
  it('restores one joint construction plan after command retries and an offline commissioning',async()=>{
    const f=setup(),session=f.client();
    f.repository.snapshot={simulation:createCivilization({seed:'flight-0',instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:2}}}),anchor_real_ms:0};
    await session.connect('test-only');
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    f.year(32); await session.refresh();
    expect(await session.send({type:'dispatch_expedition',target_node_id:'C'})).toBe(true);
    f.year(120); await session.refresh();
    expect(await session.send({type:'propose_joint_project',facility:'workshop',priority:3,term_years:23,
      sites:[{node_id:'B',target_t:10},{node_id:'C',target_t:10}]})).toBe(true);
    const submitted=f.sent.at(-1)!;
    await f.transport.request('/api/commands',{method:'POST',token:'test-only',body:submitted});
    f.year(128.5); await session.refresh();
    const network=()=>session.state.view!['self.network'];
    expect(network().joint_projects).toHaveLength(1);
    expect(network().joint_projects![0]!.sites.map(site=>site.approved_t)).toEqual([10,undefined]);
    session.disconnect(); f.year(148); await session.connect('test-only');
    expect(network().joint_projects).toHaveLength(1);
    expect(network().joint_projects![0]).toMatchObject({status:'reported',sites:[
      {committed_t:10,completed_sim_s:143*SIM_SECONDS_PER_YEAR},{committed_t:10,completed_sim_s:143.5*SIM_SECONDS_PER_YEAR}]});
    for (const id of ['B','C']) expect(network().station_access?.[id]?.facilities?.workshop_t).toBe(10);
  });

  it('equips a species programme once and settles each aim across disconnects',async()=>{
    const f = setup(), session = f.client();
    await session.connect('test-only');
    const programme = () => session.state.view!['self.telemetry'].species_programme!;
    const stock = () => session.state.view!['self.network'].home_freight!.stock;
    const initialStock = stock();
    const start = {type:'start_species_programme',aim:'independent_living',participants:30,years:1} as const;
    expect(programme().active).toBeNull();
    expect(await session.send({...start,participants:601})).toBe(false);
    expect(stock()).toBe(initialStock);
    expect(await session.send(start)).toBe(true);
    const accepted = f.sent.at(-1)!;
    await f.transport.request('/api/commands',{method:'POST',token:'test-only',body:accepted});
    await session.refresh();
    expect(stock()).toBe(initialStock-3);
    expect(programme().service_years.independent_living).toBe(0);
    expect(await session.send(start)).toBe(false);
    expect(stock()).toBe(initialStock-3);
    session.disconnect(); f.year(0.25); await session.connect('test-only');
    expect(programme()).toMatchObject({active:{participants:30,remaining_sim_s:0.75*SIM_SECONDS_PER_YEAR},
      service_years:{independent_living:7.5,sensory_access:0}});
    session.disconnect(); f.year(3); await session.connect('test-only');
    expect(programme()).toEqual({active:null,service_years:{independent_living:30,sensory_access:0}});
    expect(await session.send({...start,aim:'sensory_access',participants:5,years:2})).toBe(true);
    f.year(5); await session.refresh();
    expect(programme()).toEqual({active:null,service_years:{independent_living:30,sensory_access:10}});
  });

  it('waits for mined material to become finished components before starting a queued instrument',async()=>{
    const f=setup(),session=f.client();
    f.repository.snapshot={simulation:createCivilization({humanReference:true,instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1,obs:2}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const stocks=()=>session.state.view!['self.network'].home_freight!;
    const telemetry=()=>session.state.view!['self.telemetry'];
    expect(await session.send({type:'set_extraction_power',fraction:0})).toBe(true);
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    expect(await session.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
    session.disconnect(); f.year(12); await session.connect('test-only');
    expect(stocks()).toMatchObject({stock:20,packing_rate:2,feedstock:{stock_t:0,mining_t_per_year:0,components_t_per_year:0}});
    expect(telemetry().build_queue[0]).toMatchObject({status:'waiting_materials',material_shortage_t:10});
    expect(await session.send({type:'set_extraction_power',fraction:0.125})).toBe(true);
    expect(stocks().feedstock).toMatchObject({mining_t_per_year:1,components_t_per_year:1});
    session.disconnect(); f.year(21.999); await session.connect('test-only');
    expect(telemetry().active_construction).toBeNull();
    f.year(22); await session.refresh();
    expect(telemetry().active_construction).toMatchObject({dimension:'obs',target_level:3,progress:0});
    expect(stocks()).toMatchObject({stock:0,feedstock:{stock_t:0}});
  });
  it('reports diversion of power and a fully charged fractional storage installation after disconnect',async()=>{
    const f=setup(),session=f.client();
    await session.connect('test-only');
    const read=()=>session.state.view!['self.telemetry'];
    expect(await session.send({type:'allocate_evolution_point',dimension:'energy_storage',unit_mass_t:2.5})).toBe(true);
    f.year(2.5); await session.refresh();
    expect(read().home_grid?.storage).toMatchObject({stored_power_years:0,capacity_power_years:0.25});
    expect(await session.send({type:'set_storage_charge',fraction:0.125})).toBe(true);
    f.year(3.5); await session.refresh();
    expect(read().home_grid?.storage).toMatchObject({stored_power_years:0.125,net_charge_power:0.125});
    expect(read().home_facilities?.power_capacity).toBe(0.875);
    session.disconnect(); f.year(10); await session.connect('test-only');
    expect(read().home_grid?.storage).toMatchObject({stored_power_years:0.25,net_charge_power:0});
    expect(read().home_facilities?.power_capacity).toBe(1);
  });
  it('protects maintenance stock from engineering and returns it to the FIFO head on release',async()=>{
    const f=setup(),session=f.client();
    await session.connect('test-only');
    const transfer=(tonnes:number)=>session.send({type:'transfer_repair_parts',tonnes});
    const telemetry=()=>session.state.view!['self.telemetry'];
    const free=()=>session.state.view!['self.network'].home_freight!.stock;
    expect(await transfer(58.5)).toBe(true);
    expect(free()).toBe(1.5);
    expect(session.state.view!['self.network'].home_freight?.capacity_t).toBe(1.5);
    expect(await session.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
    session.disconnect(); f.year(10); await session.connect('test-only');
    expect(telemetry().build_queue[0]).toMatchObject({status:'waiting_materials',material_shortage_t:3.5});
    expect(await transfer(-59)).toBe(false);
    expect(session.state.error).toBe('INSUFFICIENT_REPAIR_TRANSFER_STOCK');
    expect(await transfer(2)).toBe(false);
    expect(free()).toBe(1.5);
    expect(await transfer(-3.5)).toBe(true);
    expect(free()).toBe(0);
    expect(session.state.view!['self.network'].home_freight?.capacity_t).toBe(5);
    expect(telemetry()).toMatchObject({home_grid:{spares:{reserved_t:55}},active_construction:{dimension:'obs',progress:0}});
  });
  it('discloses emergency power and the restoration time through the seat gateway after an offline impact',async()=>{
    const f=setup(),session=f.client();
    const state=createCivilization({seed:'grid-client',humanReference:true});
    state.b1a!.impact_sim_ms=100*SIM_SECONDS_PER_YEAR*1000;
    state.instability!.fatal_remaining=state.instability!.crisis_remaining=1000;
    f.repository.snapshot={simulation:state,anchor_real_ms:0};
    await session.connect('test-only');
    expect(await session.send({type:'allocate_evolution_point',dimension:'island_power',unit_mass_t:10})).toBe(true);
    session.disconnect(); f.year(103); await session.connect('test-only');
    const read=()=>session.state.view!['self.telemetry'];
    expect(read().home_grid).toEqual({main_grid_online:false,independent_capacity:0.25,repair_remaining_sim_s:11*SIM_SECONDS_PER_YEAR,
      storage:{capacity_power_years:0,stored_power_years:0,charge_fraction:0.1,net_charge_power:0},
      spares:{required_per_impact_t:7,reserved_t:0,rebuild_remaining_t:0}});
    expect(session.state.view!['self.network'].home_freight?.packing_rate).toBe(0.5);
    expect(await session.send({type:'allocate_evolution_point',dimension:'workshop',unit_mass_t:2})).toBe(true);
    expect(read().active_construction?.rem_real_s).toBe(8*60);
    f.year(111); await session.refresh();
    expect(read().home_facilities?.industry_capacity).toBe(1.1);
    expect(read().home_grid!.repair_remaining_sim_s!/SIM_SECONDS_PER_YEAR).toBeCloseTo(3/1.1,10);
    f.year(114); await session.refresh();
    expect(read().home_grid?.main_grid_online).toBe(true);
    expect(read().home_facilities?.power_capacity).toBe(1.25);
  });
  it('commissions sized power and processing installations offline, with output limited by the smaller capacity',async()=>{
    const f=setup(),session=f.client();
    f.repository.snapshot={simulation:createCivilization({humanReference:true,instability:false,evolution:{tech_levels_5:{obs:2},inputs:{sdi_fraction:0},growth:{seed:'facilities',stochastic:false}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const read=()=>session.state.view!['self.telemetry'];
    const obsYears=()=>read().construction_estimates!.find(item=>item.dimension==='obs')!.working_sim_s!/SIM_SECONDS_PER_YEAR;
    const packing=()=>session.state.view!['self.network'].home_freight!.packing_rate;
    expect(obsYears()).toBe(135);
    expect(await session.send({type:'allocate_evolution_point',dimension:'power_plant',unit_mass_t:12.5})).toBe(true);
    expect(session.state.view!['self.network'].home_freight!.stock).toBe(47.5);
    expect(read().active_construction).toMatchObject({unit_mass_t:12.5,rem_real_s:12.5*60});
    f.year(12.5);await session.refresh();
    expect(read().home_facilities).toMatchObject({power_capacity:1.625,industry_capacity:1,power_plant:{count:1,installed_t:12.5}});
    expect(obsYears()).toBe(135);
    expect(packing()).toBe(2);
    expect(await session.send({type:'configure_allocation_plan',enabled:true,items:[{dimension:'workshop',unit_mass_t:10}]})).toBe(true);
    session.disconnect(); f.year(22.5); await session.connect('test-only');
    expect(read().home_facilities).toMatchObject({power_capacity:1.625,industry_capacity:1.5,workshop:{count:1,installed_t:10}});
    expect(read().point_production?.local).toBe(1.5);
    expect(packing()).toBe(3);
    expect(obsYears()).toBe(90);
    expect(await session.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
    f.year(112.5); await session.refresh();
    expect(read()).toMatchObject({n_eff_stars:1,tech_levels_5:{obs:3},active_construction:null});
  });
  it('builds large instruments on one star at the quoted local rate and rejects tier orders atomically',async()=>{
    const f=setup(),session=f.client();
    f.repository.snapshot={simulation:createCivilization({humanReference:true,instability:false,evolution:{tech_levels_5:{obs:2}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const telemetry=()=>session.state.view!['self.telemetry'];
    const estimate=()=>telemetry().construction_estimates!.find(item=>item.dimension==='obs');
    expect(estimate()).toMatchObject({material_cost_t:30,working_sim_s:135*SIM_SECONDS_PER_YEAR});
    expect(telemetry().construction_estimates!.some(item=>String(item.dimension)==='k_tier_up')).toBe(false);
    const plan={type:'configure_allocation_plan' as const,enabled:true,items:[{dimension:'obs' as const,target_level:4}]};
    expect(await session.send(plan)).toBe(true);
    expect(telemetry().construction_supply?.work_rate).toBeCloseTo(2/3);
    const before=structuredClone(telemetry());
    for (const action of [{type:'allocate_evolution_point',dimension:'k_tier_up'},
      {...plan,items:[...plan.items,{dimension:'k_tier_up',target_level:2}]}]) {
      await expect(f.transport.request('/api/commands',{method:'POST',token:'test-only',body:JSON.stringify({...fixtureCommand(),action})})).rejects.toMatchObject({httpStatus:400,message:'INVALID_COMMAND'});
    }
    await session.refresh();
    expect(telemetry()).toEqual(before);
    session.disconnect(); f.year(134.999); await session.connect('test-only');
    expect(telemetry().tech_levels_5.obs).toBe(2);
    expect(estimate()).toMatchObject({material_cost_t:60,working_sim_s:540*SIM_SECONDS_PER_YEAR});
    f.year(135); await session.refresh();
    expect(telemetry().active_construction).toMatchObject({dimension:'obs',target_level:4,progress:0});
    f.year(675); await session.refresh();
    expect(telemetry()).toMatchObject({n_eff_stars:1,n_worlds:1,tech_levels_5:{obs:4},active_construction:null,allocation_plan:{cursor_index:1}});
    expect(session.state.view!['self.network'].active_expeditions).toEqual([]);
  });
  it('uses the same stock for dispatch and construction, then starts the FIFO head between simulation ticks',async()=>{
    const f=setup(), session=f.client();
    f.repository.snapshot={simulation:createCivilization({instability:false,evolution:{initial_points:0,n_worlds:2,tech_levels_5:{persist:1}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const telemetry=()=>session.state.view!['self.telemetry'];
    const stock=()=>session.state.view!['self.network'].home_freight!.stock;
    const project=()=>telemetry().construction_estimates!.find(item=>item.dimension==='obs')!;
    expect(project()).toMatchObject({material_cost_t:5,material_shortage_t:0,point_cost:0});
    expect(await session.send({type:'dispatch_expedition',target_node_id:'D'})).toBe(true);
    expect(stock()).toBe(0);
    expect(project().material_shortage_t).toBe(5);
    expect(await session.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
    expect(await session.send({type:'allocate_evolution_point',dimension:'world_up'})).toBe(true);
    f.year(1.25); await session.refresh();
    expect(telemetry().build_queue[0]).toMatchObject({status:'waiting_materials',material_shortage_t:2.5});
    expect(stock()).toBe(2.5);
    session.disconnect(); f.year(2.5); await session.connect('test-only');
    expect(telemetry().active_construction).toMatchObject({dimension:'obs',progress:0});
    expect(stock()).toBe(0);
    expect(telemetry().build_queue[0]?.dimension).toBe('world_up');
    expect(telemetry().evo_points_avail).toBe(telemetry().evo_points_earned_total);
    // 15 tonnes packed during construction, then five more in 2.5 idle years.
    f.year(17.5); await session.refresh();
    expect(stock()).toBe(15);
    expect(telemetry().build_queue[0]).toMatchObject({dimension:'world_up',material_shortage_t:5});
    f.year(20); await session.refresh();
    expect(telemetry().active_construction?.dimension).toBe('world_up');
    expect(stock()).toBe(0);
  });
  it('waits for supply before charging, preserves paid work through an outage and uses the limiting input after reconnect',async()=>{
    const f=setup(), session=f.client();
    f.repository.snapshot={simulation:createCivilization({instability:false,evolution:{initial_points:10}}),anchor_real_ms:0};
    await session.connect('test-only');
    const t=()=>session.state.view!['self.telemetry'];
    const setSupply=(power:number,industry:number)=>session.send({type:'set_construction_supply',power,industry});
    expect(await setSupply(0,0.8)).toBe(true);
    expect(await session.send({type:'allocate_evolution_point',dimension:'obs'})).toBe(true);
    expect(t().build_queue[0]?.status).toBe('waiting_supply');
    expect(t().evo_points_avail).toBe(10);
    await setSupply(0.5,0.8);
    expect(t().evo_points_avail).toBe(10);
    expect(session.state.view!['self.network'].home_freight?.stock).toBe(55);
    f.year(6); await session.refresh();
    expect(t().active_construction?.progress).toBe(0.2);
    await session.send({type:'invest_capability',capability:'energy',points:6});
    expect(t().active_construction).toMatchObject({progress:0.2,rem_real_s:15*60});
    await setSupply(1,0.8);
    expect(t().active_construction?.rem_real_s).toBe(15*60);
    await setSupply(0,0.8);
    session.disconnect(); f.year(50); await session.connect('test-only');
    expect(t().active_construction).toMatchObject({progress:0.2,rem_sim_s:null});
    expect(t().tech_levels_5.obs).toBe(0);
    await setSupply(1,0.8);
    f.year(65); await session.refresh();
    expect(t().tech_levels_5.obs).toBe(1);
    expect(t().evo_points_avail).toBeCloseTo(4+t().evo_points_earned_total,10);
  });
  it('spends one balance on home industry, energy and space and dispatches the resulting freight through HTTP',async()=>{
    const f=setup(), session=f.client();
    f.repository.snapshot={simulation:createCivilization({instability:false,evolution:{initial_points:20,n_worlds:2,tech_levels_5:{persist:1}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const telemetry=()=>session.state.view!['self.telemetry'];
    const depot=()=>session.state.view!['self.network'].home_freight!;
    const invest=(capability:'industry'|'energy'|'space',points:number)=>session.send({type:'invest_capability',capability,points});
    const route=()=>expeditionRoute(session.state.view,session.state.catalog,'C',20)!;
    expect(route().load?.shortage).toBe(5);
    expect(await invest('space',5)).toBe(true);
    expect(route().load?.shortage).toBe(5);
    const originalOdds=expeditionRoute(session.state.view,session.state.catalog,'C',1)!.risk.success;
    expect(await invest('industry',5)).toBe(true);
    expect(expeditionRoute(session.state.view,session.state.catalog,'C',1)!.risk.success).toBeGreaterThan(originalOdds);
    expect(depot().packing_rate).toBe(2);
    f.year(1); await session.refresh();
    expect(depot().stock).toBe(62);
    expect(await invest('energy',2.5)).toBe(true);
    expect(depot()).toMatchObject({stock:62,construction_rate:0,packing_rate:2.5,feedstock:{stock_t:20,components_t_per_year:2.5}});
    expect(await invest('space',8)).toBe(false);
    expect(telemetry().capability_points).toMatchObject({space:5,industry:5,energy:2.5});
    expect(telemetry().evo_points_avail).toBeCloseTo(7.5+telemetry().evo_points_earned_total,10);
    session.disconnect(); f.year(3); await session.connect('test-only');
    expect(route().load).toMatchObject({stock:65,payload:20,shortage:0});
    expect(await session.send({type:'dispatch_expedition',target_node_id:'C',payload_t:20})).toBe(true);
    expect(depot().stock).toBe(0);
  });
  it('previews a fractional cargo request, rejects shortages and retains supplies at the dispatching hub', async () => {
    const f = setup(), session = f.client();
    f.repository.snapshot = {simulation:createCivilization({seed:'flight-0',instability:false,
      evolution:{n_worlds:2,tech_levels_5:{persist:1}}}),anchor_real_ms:0};
    await session.connect('test-only');
    const preview = (id:string, payload?:number) => expeditionRoute(session.state.view,session.state.catalog,id,payload)!;
    const launch = (id:string, payload?:number) => session.send({type:'dispatch_expedition',target_node_id:id,payload_t:payload});
    expect(preview('C',20).load?.shortage).toBe(5);
    expect(await launch('C',20)).toBe(false);
    expect(preview('B').load?.stock).toBe(60);
    expect(preview('B',12.5).risk.success).toBeLessThan(preview('B').risk.success);
    expect(await launch('B',12.5)).toBe(true);
    const network = () => session.state.view!['self.network'];
    expect(network().home_freight?.stock).toBe(7.5);
    expect(network().active_expeditions[0]?.payload_t).toBe(12.5);
    f.year(70); await session.refresh();
    expect(preview('D',4.5)?.origin.catalog_id).toBe('A');
    expect(await session.send({type:'request_station_access',node_id:'B',dispatch_t:35,term_years:20,share_survey:false})).toBe(true);
    session.disconnect();f.year(77.999);await session.connect('test-only');
    expect(preview('D',4.5)?.origin.catalog_id).toBe('A');
    f.year(78);await session.refresh();
    expect(preview('D',4.5)).toMatchObject({origin:{catalog_id:'B'},load:{stock:35,consumables:30,remainder:25.5}});
    expect(await launch('D',4.5)).toBe(true);
    session.disconnect(); await session.connect('test-only');
    expect(network().freight_remainders?.B).toBe(25.5);
    expect(network().station_access?.B?.dispatch?.remaining_t).toBe(0.5);
    expect(session.state.view!['self.telemetry'].controlled_node_count).toBe(1);
    expect(network().home_freight?.stock).toBe(60);
  });
  it('carries reported work into the next shipment regardless of legacy cargo', async () => {
    const f = setup(), session = f.client();
    f.repository.snapshot = { simulation: createCivilization({ seed:'cargo-155', instability:false,
      evolution:{n_worlds:2, tech_levels_5:{persist:1}} }), anchor_real_ms:0 };
    await session.connect('test-only');
    const dispatch = () => session.send({type:'dispatch_expedition',target_node_id:'B',cargo:'repair'});
    expect(await dispatch()).toBe(true);
    f.year(43.99); await session.refresh();
    expect(session.state.view?.['self.network'].active_expeditions[0]?.reported_progress).toBeUndefined();
    f.year(44); await session.refresh();
    const route = expeditionRoute(session.state.view,session.state.catalog,'B');
    expect(route?.progress).toBeGreaterThan(0);
    expect(route?.progress).toBeLessThan(1);
    expect(session.state.view?.['self.telemetry'].controlled_node_count).toBe(1);
    expect(await dispatch()).toBe(true);
    session.disconnect(); f.year(88); await session.connect('test-only');
    expect(session.state.view?.['self.network'].active_expeditions.map(e=>e.status)).toEqual(['incomplete','confirmed']);
  });
  it('delivers survey data after the separate station reply and preserves analyzed sites on reconnect', async () => {
    const f = setup(), session = f.client();
    f.repository.snapshot = { simulation: createCivilization({seed:'cargo-155', instability:false,
      evolution:{n_worlds:2, tech_levels_5:{persist:1}}}), anchor_real_ms:0 };
    await session.connect('test-only');
    const ocean = (node_id: string) => session.send({type:'analyze_survey', node_id, site:'ice_ocean'});
    const log = () => session.state.view?.['self.exploration'];
    expect(await ocean('A')).toBe(true);
    expect(await session.send({type:'dispatch_expedition', target_node_id:'B'})).toBe(true);
    f.year(44); await session.refresh();
    expect(await ocean('B')).toBe(false);
    expect(await session.send({type:'dispatch_expedition', target_node_id:'B'})).toBe(true);
    f.year(87.99); await session.refresh();
    expect(log()?.systems).toEqual(['A']);
    f.year(88); await session.refresh();
    expect(await ocean('B')).toBe(false);
    expect(await session.send({type:'request_station_access',node_id:'B',share_survey:true,dispatch_t:0,term_years:10})).toBe(true);
    f.year(95.999);await session.refresh();
    expect(log()?.systems).toEqual(['A']);
    f.year(96);await session.refresh();
    expect(session.state.view!['self.network'].station_access?.B?.dispatch).toBeUndefined();
    expect(log()?.systems).toEqual(['A','B']);
    expect(await ocean('B')).toBe(true);
    const journal = log()?.journal;
    expect(journal?.map(row => row.node_id)).toEqual(['A','B']);
    session.disconnect(); await session.connect('test-only');
    expect(log()?.journal).toEqual(journal);
  });
  it('previews route odds and offers a fresh expedition only after the failure receipt', async () => {
    const f = setup(), session = f.client();
    const simulation = createCivilization({ seed: 'flight-81', instability: false,
      evolution: { n_worlds: 2, tech_levels_5: { persist: 1 } } });
    f.repository.snapshot = { simulation, anchor_real_ms: 0 };
    await session.connect('test-only');
    const route = () => expeditionRoute(session.state.view, session.state.catalog, 'B');
    const dispatch = () => session.send({ type: 'dispatch_expedition', target_node_id: 'B' });
    expect(route()?.risk.success).toBeGreaterThan(0.9);
    expect(await dispatch()).toBe(true);
    f.year(40); await session.refresh();
    expect(route()).toBeUndefined();
    expect(progression(session.state.view).stage).toBe('awaiting_receipt');
    f.year(44); await session.refresh();
    expect(progression(session.state.view)).toEqual({ stage: 'incomplete', canDispatch: true });
    expect(route()?.distanceLy).toBe(4);
    expect(await dispatch()).toBe(true);
    f.year(88); await session.refresh();
    expect(progression(session.state.view)).toEqual({ stage: 'develop_network', canDispatch: true });
  });
  it('prepares both homeworld facilities offline, then responds to an impact warning without dispatching',async()=>{
    const f=setup(), session=f.client();
    const simulation=createCivilization({seed:'b1-client-flow'});
    simulation.b1a!.impact_sim_ms=100*SIM_SECONDS_PER_YEAR*1000;
    simulation.instability!.fatal_remaining=1000;
    f.repository.snapshot={simulation,anchor_real_ms:0};
    await session.connect('test-only');
    expect(session.state.view?.['hazards.b1'].warning).toBeNull();
    const preparation=starterPlan(session.state.view,HOME_DEFENSE_PLAN_ID);
    expect(preparation?.items).toEqual([{dimension:'obs',target_level:1},{dimension:'strike',target_level:1}]);
    expect(await session.send(preparation)).toBe(true);
    expect(starterPlan(session.state.view)).toBeUndefined();
    session.disconnect(); f.year(70); await session.connect('test-only');
    expect(session.state.view?.['self.telemetry']).toMatchObject({n_worlds:1,n_eff_stars:1,tech_levels_5:{obs:1,strike:1},allocation_plan:{cursor_index:2}});
    const warning=session.state.view?.['hazards.b1'].warning;
    expect(warning?.kind).toBe('b1_warning');
    expect(await session.send({type:'deflect_b1',event_id:warning!.event_id})).toBe(true);
    session.disconnect();f.year(150);await session.connect('test-only');
    expect(session.state.view?.['hazards.b1']).toMatchObject({warning:null,last_outcome:{outcome:'deflected'}});
    expect(session.state.view?.['self.network'].active_expeditions).toEqual([]);
  });
  it('does not offer the starter plan over an existing paused custom plan', async () => {
    const f = setup(), session = f.client();
    await session.connect('test-only');
    expect(await session.send({type:'configure_allocation_plan',enabled:false,items:[{dimension:'obs',target_level:1}]})).toBe(true);
    expect(starterPlan(session.state.view)).toBeUndefined();
  });
  it('restores a pre-engineering seat and coordinates four stars over their actual routes', async () => {
    const f=setup(), session=f.client();
    const original=createSimulation({evolution:{dynamic_sdi:true,growth:{seed:'cold-start-reference-v1'}}});
    original.mode='frontier';
    original.freight_draws={};
    original.evolution.home_freight={at_ms:0,stock:60};
    original.evolution.construction_supply={power:1,industry:1};
    original.evolution.construction_economy='materials_v1';
    original.evolution.growth!.human_fit_v1={points_at_ms:0};
    f.repository.snapshot={anchor_real_ms:0,simulation:{...original,snapshot_version:9,evolution:{...original.evolution,k_tier:1}}};
    const telemetry=()=>session.state.view!['self.telemetry'];
    const route=(target:string)=>expeditionRoute(session.state.view,session.state.catalog,target);
    const dispatch=(target_node_id:string)=>session.send({type:'dispatch_expedition',target_node_id});
    const visit=async (year:number)=>{f.year(year);await session.refresh();};
    await session.connect('test-only');
    expect(session.state.catalog.map(star=>star.catalog_id)).toEqual(['A','B','C','D']);
    await session.send(starterPlan(session.state.view));
    await visit(800);
    expect(route('C')?.load).toEqual({stock:60,consumables:45,payload:15,shortage:0,remainder:0});
    expect(await dispatch('B')).toBe(true);
    await session.refresh();
    expect(route('C')?.load).toEqual({stock:0,consumables:45,payload:0,shortage:45,remainder:0});
    expect(await dispatch('C')).toBe(false);
    expect(session.state.error).toBe('INSUFFICIENT_FREIGHT');
    await visit(1000);
    expect(await session.send({type:'allocate_evolution_point',dimension:'persist'})).toBe(true);
    await visit(1400);
    expect(telemetry()).toMatchObject({tech_levels_5:{persist:3},n_eff_stars:2,active_sync_span_ly:4});
    expect(route('C')).toMatchObject({origin:{catalog_id:'A'},distanceLy:4.5,receiptMinutes:49.5});
    expect(route('D')).toMatchObject({origin:{catalog_id:'B'},distanceLy:3,receiptMinutes:39});
    expect(await dispatch('C')).toBe(true);
    expect(await dispatch('D')).toBe(true);
    expect(await dispatch('D')).toBe(false);
    expect(session.state.error).toBe('TARGET_ALREADY_VISITED');
    expect(progression(session.state.view).stage).toBe('scheduled');
    await visit(1404);
    expect(telemetry().expeditions_in_flight_count).toBe(2);
    await visit(1434);
    expect(progression(session.state.view).stage).toBe('awaiting_receipt');
    expect(telemetry()).toMatchObject({n_eff_stars:2,active_sync_span_ly:4});
    expect(session.disconnect()).toBe(true);
    f.year(1439);
    await session.connect('test-only');
    expect(telemetry()).toMatchObject({n_eff_stars:3,active_sync_span_ly:5});
    await visit(1449.5);
    expect(telemetry().n_eff_stars).toBe(4);
    expect(await session.send({type:'set_node_coordination',node_id:'D',mode:'detach_outer_node'})).toBe(true);
    expect(telemetry()).toMatchObject({n_eff_stars:3,active_sync_span_ly:4.5});
    expect(await session.send({type:'set_node_coordination',node_id:'D',mode:'sync'})).toBe(true);
    await visit(1459.499);
    expect(telemetry().n_eff_stars).toBe(3);
    await visit(1459.5);
    expect(telemetry()).toMatchObject({n_eff_stars:4,active_sync_span_ly:5});
    expect(progression(session.state.view)).toEqual({stage:'develop_network',canDispatch:false});
  });
  it('runs cold start, offline construction, expedition and receipt across two clients',async()=>{
    const f=setup(),web=f.client(),app=f.client();
    expect(await web.connect('test-only')).toBe(true);
    expect(progression(web.state.view).stage).toBe('build_world');
    expect(await sendPlan(web)).toBe(true);
    f.year(30);await web.refresh();
    expect(progression(web.state.view).stage).toBe('research_persistence');
    expect(web.disconnect()).toBe(true);
    f.year(800);expect(await app.connect('test-only')).toBe(true);
    expect(progression(app.state.view)).toEqual({stage:'ready',canDispatch:true});
    expect(await app.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    expect(progression(app.state.view).stage).toBe('in_flight');
    expect(await app.send({type:'configure_allocation_plan',enabled:true,items:[{dimension:'persist',target_level:3},{dimension:'obs',target_level:1}]})).toBe(true);
    f.year(840);await app.refresh();expect(progression(app.state.view).stage).toBe('awaiting_receipt');
    f.year(843.999);await app.refresh();expect(app.state.view?.['self.telemetry'].controlled_node_count).toBe(1);
    f.year(844);await app.refresh();expect(progression(app.state.view).stage).toBe('develop_network');
    f.year(1000);await app.refresh();expect(app.state.view?.['self.telemetry'].tech_levels_5.persist).toBe(3);
    f.year(2000);await app.refresh();await web.connect('test-only');
    expect(web.state.view).toEqual(app.state.view);
    expect(web.state.view?.['extinction.report'].extinct).toBe(false);
    expect(f.sent).toHaveLength(3);
  });
  it('renegotiates freight with a split settlement from the same seat after reconnecting',async()=>{
    const f=setup(),session=f.client();
    const sim=createCivilization({seed:'secede',evolution:{n_worlds:2,tech_levels_5:{persist:1},growth:{seed:'secede',d_self:1.15}}});
    sim.instability!.fatal_remaining=1000;
    sim.instability!.crisis_remaining=1000;
    f.repository.snapshot={simulation:sim,anchor_real_ms:0};
    await session.connect('test-only');
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    f.year(44);await session.refresh();
    expect(await session.send({type:'set_node_coordination',node_id:'B',mode:'sync'})).toBe(true);
    f.year(105);await session.refresh();
    expect(session.state.view!['self.network'].nodes.find(n=>n.node_id==='B')?.local_government?.repair_reserve_t).toBe(7);
    expect(session.state.view!['self.network'].nodes.find(n => n.node_id === 'B')?.founding_species_id).toBe(sim.species!.species_id);
    expect(coordinationControls(session.state.view,'B')).toEqual({canDetach:false,canSync:false});
    expect(await session.send({type:'request_station_access',node_id:'B',dispatch_t:60,share_survey:false,term_years:50})).toBe(true);
    session.disconnect();f.year(112.999);await session.connect('test-only');
    expect(session.state.view!['self.telemetry'].species).toEqual(sim.species);
    expect(session.state.view!['self.network'].station_access?.B?.dispatch).toBeUndefined();
    f.year(113);await session.refresh();
    expect(expeditionRoute(session.state.view,session.state.catalog,'D',23)).toMatchObject({origin:{catalog_id:'B'},load:{consumables:30,payload:23,remainder:7}});
    expect(await session.send({type:'dispatch_expedition',target_node_id:'D',payload_t:23})).toBe(true);
    expect(session.state.view!['self.network'].freight_remainders?.B).toBe(7);
  });
  it('lets the player detach and resynchronize using received evidence',async()=>{
    const f=setup(),session=f.client();await session.connect('test-only');await sendPlan(session);
    f.year(800);await session.refresh();await session.send({type:'dispatch_expedition',target_node_id:'B'});
    expect(coordinationControls(session.state.view,'B').canDetach).toBe(false);
    f.year(844);await session.refresh();expect(coordinationControls(session.state.view,'B').canSync).toBe(true);
    expect(await session.send({type:'set_node_coordination',node_id:'B',mode:'sync'})).toBe(true);
    f.year(852);await session.refresh();expect(coordinationControls(session.state.view,'B').canDetach).toBe(true);
    expect(await session.send({type:'set_node_coordination',node_id:'B',mode:'detach_outer_node'})).toBe(true);
    expect(coordinationControls(session.state.view,'B')).toEqual({canDetach:false,canSync:true});
    expect(await session.send({type:'set_node_coordination',node_id:'B',mode:'sync'})).toBe(true);
    expect(coordinationControls(session.state.view,'B').canSync).toBe(false);
    f.year(860);await session.refresh();expect(coordinationControls(session.state.view,'B').canDetach).toBe(true);
  });
  it('keeps a lost-response order intact, blocks replacement and retries without duplicate work',async()=>{
    const f=setup();let lose=true;
    const session=f.client({async request(path,request){
      const result=await f.transport.request(path,request);
      if(request.method==='POST'&&lose){lose=false;throw new RequestError('RESPONSE_LOST',503);}return result;
    }});
    await session.connect('test-only');
    expect(await sendPlan(session)).toBe(false);
    expect(session.state).toMatchObject({pending:true,busy:false});
    expect(session.disconnect()).toBe(false);expect(await session.connect('different-token')).toBe(false);
    expect(await session.send({type:'allocate_evolution_point',dimension:'world_up'})).toBe(false);
    expect(await session.send()).toBe(true);
    expect(f.sent).toHaveLength(2);expect(f.sent[0]).toBe(f.sent[1]);expect(f.repository.receipts.size).toBe(1);
    expect(session.state.pending).toBe(false);expect(session.state.view?.['self.telemetry'].active_construction?.target_level).toBe(2);
  });
  it('refreshes after a definitive rejection and leaves the client able to issue the next legal order',async()=>{
    const f=setup(),session=f.client();await session.connect('test-only');
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(false);
    expect(session.state).toMatchObject({pending:false,busy:false,error:'EXPEDITION_LOCKED'});
    expect(await sendPlan(session)).toBe(true);
  });
  it('clears a transient polling error after recovery and keeps explicit rejection feedback',async()=>{
    const f=setup();let fail=false;
    const session=f.client({request:(path,request)=>fail&&path.includes('/view')?Promise.reject(new Error('OFFLINE')):f.transport.request(path,request)});
    await session.connect('test-only');fail=true;await session.refresh();expect(session.state.error).toBe('OFFLINE');
    fail=false;await session.refresh();expect(session.state.error).toBe('');
    await session.send({type:'dispatch_expedition',target_node_id:'B'});await session.refresh();
    expect(session.state.error).toBe('EXPEDITION_LOCKED');
  });
  it('retains uncertain orders when the acknowledgement has a wrong ID',async()=>{
    const f=setup(),session=f.client({async request(path,request){
      const result=await f.transport.request(path,request);
      return request.method==='POST'?{...(result as object),command_id:'019a8700-0000-7000-8000-999999999999'}:result;
    }});
    await session.connect('test-only');expect(await sendPlan(session)).toBe(false);
    expect(session.state).toMatchObject({pending:true,error:'COMMAND_RECEIPT_MISMATCH'});
  });
  it('preserves the extinction report and refuses new orders after reconnect',async()=>{
    const f=setup(),session=f.client();await session.connect('test-only');await sendPlan(session,1);
    f.year(400);await session.refresh();await session.send({type:'dispatch_expedition',target_node_id:'B'});
    f.year(444);await session.refresh();await session.send({type:'set_node_coordination',node_id:'B',mode:'sync'});
    f.year(500);await session.refresh();expect(progression(session.state.view).stage).toBe('extinct');
    expect(starterPlan(session.state.view)).toBeUndefined();
    const report=session.state.view?.['extinction.report'];session.disconnect();f.year(2000);await session.connect('test-only');
    expect(session.state.view?.['extinction.report']).toEqual(report);
    const count=f.sent.length;expect(await sendPlan(session)).toBe(false);expect(f.sent).toHaveLength(count);
  });
  it('rejects wrong-generation views and never rolls back to an older projection',async()=>{
    const f=setup();let substitute:SeatViewProjection|undefined;
    const session=f.client({request:(path,request)=>substitute&&path.includes('/view')?Promise.resolve(substitute):f.transport.request(path,request)});
    await session.connect('test-only');const initial=session.state.view!;
    f.year(30);await session.refresh();const current=session.state.view;
    substitute=initial;await session.refresh();expect(session.state.view).toEqual(current);
    substitute={...initial,civ_gen:2};await session.refresh();expect(session.state.view).toEqual(current);
    expect(session.state.error).toBe('SEAT_CONTEXT_MISMATCH');
  });
  it('ignores an old connection and a late poll after switching seats',async()=>{
    const f=setup();let resolve!:(data:unknown)=>void;
    const session=f.client({request:(path,request)=>request.token==='delayed'?new Promise(r=>{resolve=r;}):f.transport.request(path,request)});
    const first=session.connect('delayed');await session.connect('test-only');
    const valid=session.state.view;
    resolve({});expect(await first).toBe(false);expect(session.state.view).toEqual(valid);
    let release!:(data:unknown)=>void;
    const old=f.client({request:(path,request)=>path.includes('/view')?new Promise(r=>{release=r;}):f.transport.request(path,request)});
    await old.connect('test-only');const poll=old.refresh();old.disconnect();release(valid);await poll;
    expect(old.state.status).toBe('disconnected');expect(old.state.view).toBeUndefined();
  });
  it('finishes a pre-command poll and fetches a fresh projection after acceptance',async()=>{
    const f=setup();let release!:(data:unknown)=>void,hold=true;
    const session=f.client({request:(path,request)=>{
      if(path.includes('/view')&&hold){hold=false;return new Promise(r=>{release=r;});}
      return f.transport.request(path,request);
    }});
    await session.connect('test-only');const before=session.state.view;
    const poll=session.refresh(),send=sendPlan(session);
    release(before);await poll;expect(await send).toBe(true);
    expect(session.state.view?.['self.telemetry'].active_construction?.dimension).toBe('world_up');
  });
  it('labels a missing receipt as unconfirmed without guessing the remote outcome',async()=>{
    const f=setup();f.repository.snapshot={simulation:createCivilization({seed:'cold-start-reference-v1',humanReference:true,branch:'no-ack'}),anchor_real_ms:0};
    const session=f.client();await session.connect('test-only');await sendPlan(session);
    f.year(800);await session.refresh();await session.send({type:'dispatch_expedition',target_node_id:'B'});
    f.year(846);await session.refresh();expect(progression(session.state.view).stage).toBe('unconfirmed');
    expect(session.state.view?.['self.telemetry'].controlled_node_count).toBe(1);
  });
  it('focuses the telescope, upgrades to parallax via autonomous observation sharing, and auto-deflects B1a offline',async()=>{
    const f=setup(),session=f.client();
    const sim=createCivilization({seed:'flight-0',humanReference:true,evolution:{inputs:{k_value:0.85},n_worlds:2,tech_levels_5:{persist:2,obs:2,strike:1}}});
    sim.b1a!.impact_sim_ms=100*SIM_SECONDS_PER_YEAR*1000;
    sim.instability!.fatal_remaining=1000;sim.instability!.crisis_remaining=1000;
    f.repository.snapshot={simulation:sim,anchor_real_ms:0};
    await session.connect('test-only');
    const ir=()=>session.state.view!['lightcone.wavefronts'].find(w=>w.event_id==='deep:ir:1')!;
    expect(ir().kind).toBe('weak');
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    expect(await session.send({type:'configure_sentinel_reflex',trigger_mode:'offline_only',rules:[{slot:1,condition:'b1_warning',action:'deflect_b1'}]})).toBe(true);
    const [x,y,z]=ir().coarse_dir_vec3;
    const theta_deg=(Math.atan2(y,x)*180/Math.PI+360)%360,phi_deg=Math.asin(Math.max(-1,Math.min(1,z)))*180/Math.PI;
    expect(await session.send({type:'orient_telescope',theta_deg,phi_deg,omega_deg2:100})).toBe(true);
    session.disconnect();f.year(44);await session.connect('test-only');
    expect(ir().kind).toBe('bearing');
    expect(await session.send({type:'request_station_access',node_id:'B',dispatch_t:0,share_survey:false,share_observations:true,term_years:30})).toBe(true);
    session.disconnect();f.year(52);await session.connect('test-only');
    expect(ir()).toMatchObject({kind:'ranged',ranging_evidence:'parallax'});
    expect(session.state.view!['self.telemetry'].controlled_node_count).toBe(1);
    expect(session.state.view!['self.network'].station_access?.B?.dispatch).toBeUndefined();
    // Disconnect before B1a warning (year 70): offline sentinel arms after 30 real s and deflects automatically.
    session.disconnect();f.year(75);await session.connect('test-only');
    expect(session.state.view!['hazards.b1']).toMatchObject({warning:null,last_outcome:{outcome:'deflected'}});
  });
  it('runs adiabatic heat-sink L1 auto-venting, PING echo lock, and voluntary station abandonment over HTTP',async()=>{
    const f=setup(),session=f.client();
    const sim=createCivilization({seed:'flight-0',humanReference:true,instability:false,evolution:{inputs:{k_value:1.1},n_worlds:2,tech_levels_5:{persist:2,obs:2,stealth:3,beacon:1}}});
    f.repository.snapshot={simulation:sim,anchor_real_ms:0};
    await session.connect('test-only');
    expect(await session.send({type:'dispatch_expedition',target_node_id:'B'})).toBe(true);
    expect(await session.send({type:'configure_sentinel_reflex',trigger_mode:'offline_only',rules:[{slot:1,condition:'heat_sink_gte_98',action:'vent_sink'}]})).toBe(true);
    expect(await session.send({type:'set_stealth_mode',mode:'heat_sink'})).toBe(true);
    const ir=()=>session.state.view!['lightcone.wavefronts'].find(w=>w.event_id==='deep:ir:1')!;
    const [ix,iy,iz]=ir().coarse_dir_vec3;
    const theta_deg=(Math.atan2(iy,ix)*180/Math.PI+360)%360,phi_deg=Math.asin(Math.max(-1,Math.min(1,iz)))*180/Math.PI;
    expect(await session.send({type:'orient_telescope',theta_deg,phi_deg,omega_deg2:400})).toBe(true);
    session.disconnect();f.year(6);await session.connect('test-only');
    const bearingIr=ir();
    expect(bearingIr.kind).toBe('bearing');
    if(bearingIr.kind!=='bearing')throw new Error('Expected bearing');
    expect(await session.send({type:'emit_directed_ray',ray_type:'ping',local_dir_vec3:bearingIr.local_dir_vec3,options:{message:'ECHO-1'}})).toBe(true);
    session.disconnect();f.year(52);await session.connect('test-only');
    expect(ir()).toMatchObject({kind:'ranged',ranging_evidence:'two_way_echo',ping_payload:'ECHO-1'});
    expect(session.state.view!['self.telemetry'].achievements?.some(a=>a.id==='simultaneous_gaze')).toBe(true);
    expect(await session.send({type:'abandon_node',node_id:'B'})).toBe(true);
    session.disconnect();f.year(62);await session.connect('test-only');
    expect(session.state.view!['self.network'].nodes.find(n=>n.node_id==='B')?.last_confirmed_status).toBe('seceded');
    session.disconnect();f.year(178);await session.connect('test-only');
    expect(session.state.view!['self.telemetry'].stealth?.mode).toBe('vent_sink');
  });
});

describe('capability-based 3D presentation budget',()=>{
  it('keeps a running 3D budget at every quality level, including data saving',()=>{
    for(const tier of QUALITY_TIERS){
      const profile=presentationProfile(tier,{graphics:true,reducedMotion:false,saveData:false});
      expect(profile.maxFps).toBeGreaterThan(0);expect(profile.sphereSegments).toBeGreaterThanOrEqual(6);
    }
    expect(presentationProfile('auto',{graphics:true,reducedMotion:false,saveData:true})).toMatchObject({tier:'minimal',maxFps:30});
  });
  it('treats unavailable graphics as incompatibility, never as a 2D tier',()=>{
    expect(()=>presentationProfile('basic',{graphics:false,reducedMotion:false,saveData:false})).toThrow('GRAPHICS_UNAVAILABLE');
  });
  it('adds cosmetic detail and resolution while reduced motion only disables decorative animation',()=>{
    const capabilities={graphics:true,reducedMotion:false,saveData:false};
    const basic=presentationProfile('minimal',capabilities),standard=presentationProfile('standard',capabilities),enhanced=presentationProfile('enhanced',capabilities);
    expect(basic.glowLayers).toBe(0);expect(basic.trailParticles).toBe(0);
    expect(standard.glowLayers).toBeGreaterThan(basic.glowLayers);expect(enhanced.glowLayers).toBeGreaterThan(standard.glowLayers);
    expect(enhanced.trailParticles).toBeGreaterThan(standard.trailParticles);expect(enhanced.maxPixelRatio).toBeGreaterThan(basic.maxPixelRatio);
    expect(presentationProfile('enhanced',{...capabilities,reducedMotion:true})).toEqual({...enhanced,animateEffects:false});
  });
  it('steps down only within 3D and upgrades only with sustained measured headroom',()=>{
    expect(nextQuality('enhanced',35,10,false)).toBe('standard');
    expect(nextQuality('standard',55,20,false)).toBe('basic');
    expect(nextQuality('minimal',150,70,false)).toBe('minimal');
    expect(nextQuality('basic',150,70,false)).toBe('low');
    expect(nextQuality('standard',16.7,4,true)).toBe('enhanced');
    expect(nextQuality('standard',16.7,4,false)).toBe('standard');
    expect(nextQuality('standard',16.7,12,true)).toBe('standard');
    expect(nextQuality('ultra',16,4,true)).toBe('ultra');
    // Steady 30Hz display / low-power rAF throttling with low render CPU cost must not falsely downgrade.
    expect(nextQuality('standard',33.3,2,true)).toBe('standard');
    expect(nextQuality('enhanced',33.3,2,false)).toBe('enhanced');
    expect(nextQuality('ultra',33.3,2,false)).toBe('ultra');
    // Severe GPU stalls (>40ms) still downgrade even when CPU renderMs is low.
    expect(nextQuality('ultra',45,2,false)).toBe('enhanced');
    for(const tier of QUALITY_TIERS)expect(isQualityPreference(tier)).toBe(true);
    expect(isQualityPreference('auto')).toBe(true);expect(isQualityPreference('invalid')).toBe(false);
    expect(nextQuality('standard',NaN,4,true)).toBe('standard');
  });
});
