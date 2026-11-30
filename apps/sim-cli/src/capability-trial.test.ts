import { describe, expect, it } from 'vitest';
import { expeditionRisk, SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import { acceptCommand, advanceToRealSeconds, createCivilization, fixtureCommand, restoreSimulation, serializeSimulation } from '@stars/sim-core';
import { expeditionTrial, localDefense } from './capability-trial.js';

const baseline = { information: 0, industry: 0, space: 0 };
const local = { information: 5, industry: 5, space: 0 };
const ship = { information: 0, industry: 0, space: 10 };

describe('母系施工的实际供给',()=>{
  it('原料机制启用前的世代读档后仍按原产线备货',()=>{
    const old=createCivilization({humanReference:true,instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    delete old.evolution.home_facilities!.extractor;
    delete old.evolution.home_freight!.feedstock;
    const state=restoreSimulation(serializeSimulation(old));
    const base=fixtureCommand(state.context);
    expect(()=>acceptCommand(state,{...base,action:{type:'set_extraction_power',fraction:0}})).toThrow('EXTRACTION_UNAVAILABLE');
    expect(()=>acceptCommand(state,{...base,action:{type:'allocate_evolution_point',dimension:'extractor'}})).toThrow('PROJECT_UNAVAILABLE');
    acceptCommand(state,{...base,action:{type:'dispatch_expedition',target_node_id:'B'}});
    expect(advanceToRealSeconds(state,12*60)['self.network'].home_freight).toEqual({stock:24,packing_rate:2,construction_rate:0});
  });
  it('原料仓先满后降时仍逐吨扣料，分段结算与整段离线相同',()=>{
    const state=createCivilization({humanReference:true,instability:false});
    const depot=state.evolution.home_freight!;
    depot.stock=20;
    depot.feedstock!.stock_t=60;
    const base=fixtureCommand(state.context);
    acceptCommand(state,{...base,action:{type:'set_extraction_power',fraction:0.125}});
    acceptCommand(state,{...base,command_id:'019a8700-0000-7000-8000-000000000002',base_view_version:state.view_version,
      action:{type:'allocate_evolution_point',dimension:'world_up'}});
    const offline=restoreSimulation(serializeSimulation(state));
    const at=(s:typeof state,year:number)=>advanceToRealSeconds(s,year*60)['self.network'].home_freight!;
    expect(at(state,0)).toMatchObject({stock:0,feedstock:{stock_t:60,mining_t_per_year:0.5,components_t_per_year:0.5}});
    expect(at(state,15)).toMatchObject({stock:11.25,feedstock:{stock_t:60,mining_t_per_year:1}});
    // Commit both inventories while the construction line is releasing processing capacity.
    acceptCommand(state,{...base,command_id:'019a8700-0000-7000-8000-000000000003',base_view_version:state.view_version,
      action:{type:'set_construction_supply',power:1,industry:1}});
    const end=at(restoreSimulation(serializeSimulation(state)),30);
    expect(end).toMatchObject({stock:30,feedstock:{stock_t:56.25}});
    expect(at(offline,30)).toEqual(end);
  });
  it('采集站按投产吨数扩产，满仓停止开采，派遣只扣构件',()=>{
    const state=createCivilization({humanReference:true,instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    const base=fixtureCommand(state.context);
    let id=0;
    const submit=(action:SeatCommandEnvelope['action'])=>acceptCommand(state,{...base,command_id:`019a8700-0000-7000-8000-${String(++id).padStart(12,'0')}`,base_view_version:state.view_version,action});
    const at=(year:number)=>advanceToRealSeconds(state,year*60)['self.network'].home_freight!;
    submit({type:'allocate_evolution_point',dimension:'extractor',unit_mass_t:10});
    expect(at(10)).toMatchObject({stock:60,feedstock:{stock_t:30}});
    submit({type:'set_extraction_power',fraction:1});
    expect(at(10).feedstock?.mining_t_per_year).toBe(3);
    expect(at(20)).toMatchObject({stock:60,feedstock:{stock_t:60,mining_t_per_year:0,components_t_per_year:0}});
    submit({type:'dispatch_expedition',target_node_id:'B'});
    expect(at(22)).toMatchObject({stock:0,feedstock:{stock_t:60}});
    submit({type:'set_extraction_power',fraction:0});
    expect(at(42)).toMatchObject({stock:40,feedstock:{stock_t:20,mining_t_per_year:0,components_t_per_year:2}});
  });
  it('另一项手工扩建不能替代暂停中的托管工程',()=>{
    const state=createCivilization({instability:false});
    const base=fixtureCommand(state.context);
    let id=0;
    const submit=(action:SeatCommandEnvelope['action'])=>acceptCommand(state,{...base,command_id:`019a8700-0000-7000-8000-${String(++id).padStart(12,'0')}`,base_view_version:state.view_version,action});
    const items=[{dimension:'workshop' as const,unit_mass_t:6}];
    submit({type:'set_construction_supply',power:0,industry:1});
    submit({type:'configure_allocation_plan',enabled:true,items});
    submit({type:'configure_allocation_plan',enabled:false,items});
    submit({type:'allocate_evolution_point',dimension:'workshop',unit_mass_t:2});
    submit({type:'set_construction_supply',power:1,industry:1});
    const first=advanceToRealSeconds(state,2*60)['self.telemetry'];
    expect(first.allocation_plan.cursor_index).toBe(0);
    expect(first.home_facilities?.workshop.installed_t).toBe(2);
    submit({type:'configure_allocation_plan',enabled:true,items});
    const final=advanceToRealSeconds(state,8*60)['self.telemetry'];
    expect(final.allocation_plan.cursor_index).toBe(1);
    expect(final.home_facilities?.workshop).toEqual({count:2,installed_t:8,last_commissioned_sim_s:8*SIM_SECONDS_PER_YEAR});
  });
  it('分批建设按实际吨数增产，中途恢复与离线结果一致，已赚点数在设施投产时连续',()=>{
    const state=createCivilization({humanReference:true,instability:false,evolution:{inputs:{sdi_fraction:0},growth:{seed:'facility-replay',stochastic:false}}});
    const base=fixtureCommand(state.context);
    const control=restoreSimulation(serializeSimulation(state));
    acceptCommand(state,{...base,action:{type:'configure_allocation_plan',enabled:true,items:[
      ...Array.from({length:5},()=>({dimension:'power_plant' as const,unit_mass_t:2.5})),{dimension:'workshop',unit_mass_t:10}]}});
    const continuous=restoreSimulation(serializeSimulation(state));
    for(const year of [2.5,5,7.5,10,12.5,16]) advanceToRealSeconds(continuous,year*60);
    const checkpoint=restoreSimulation(serializeSimulation(continuous));
    const completed=advanceToRealSeconds(checkpoint,22.5*60)['self.telemetry'];
    expect(completed.home_facilities).toMatchObject({power_plant:{count:5,installed_t:12.5},workshop:{count:1,installed_t:10}});
    const earnedAtSwitch=advanceToRealSeconds(control,22.5*60)['self.telemetry'].evo_points_earned_total;
    expect(completed.evo_points_earned_total).toBeCloseTo(earnedAtSwitch,13);
    const actual=advanceToRealSeconds(checkpoint,27.5*60);
    expect(advanceToRealSeconds(state,27.5*60)).toEqual(actual);
    const baseEarned=advanceToRealSeconds(control,27.5*60)['self.telemetry'].evo_points_earned_total;
    expect(actual['self.telemetry'].evo_points_earned_total-earnedAtSwitch).toBeCloseTo(1.5*(baseEarned-earnedAtSwitch),13);
    const archived=createCivilization({humanReference:true,instability:false});
    delete archived.evolution.home_facilities;
    delete archived.evolution.swarm;
    delete archived.photometry;
    delete archived.evolution.home_freight!.feedstock;
    delete archived.evolution.storage;
    delete archived.evolution.grid_spares_t;
    const old=restoreSimulation(serializeSimulation(archived));
    expect(()=>acceptCommand(old,{...base,action:{type:'allocate_evolution_point',dimension:'workshop'}})).toThrow('PROJECT_UNAVAILABLE');
    expect(advanceToRealSeconds(old,0)['self.telemetry'].construction_estimates?.some(item=>item.dimension==='power_plant')).toBe(false);
  });
  it('开工与重试只领料一次，移除待工项目不占库存，旧世代继续按点数开工',()=>{
    const state=createCivilization({instability:false,evolution:{initial_points:2}});
    const base=fixtureCommand(state.context);
    const build={...base,action:{type:'allocate_evolution_point' as const,dimension:'obs' as const}};
    const old=createCivilization({instability:false,evolution:{initial_points:2,k_tier:1}});
    delete old.evolution.construction_economy;
    acceptCommand(old,build);
    expect(old.evolution.spent_points).toBe(1);
    expect(old.evolution.home_freight?.stock).toBe(60);
    const receipt=acceptCommand(state,build);
    const saved=restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(saved,build)).toEqual(receipt);
    expect(saved.evolution.home_freight?.stock).toBe(55);
    expect(saved.evolution.spent_points).toBe(0);
    acceptCommand(saved,{...base,command_id:'019a8700-0000-7000-8000-000000000002',base_view_version:saved.view_version,
      action:{type:'allocate_evolution_point',dimension:'world_up'}});
    acceptCommand(saved,{...base,command_id:'019a8700-0000-7000-8000-000000000003',base_view_version:saved.view_version,
      action:{type:'allocate_evolution_point',dimension:'world_up',queue_op:'remove_at',queue_index:0}});
    expect(saved.evolution.home_freight?.stock).toBe(55);
  });
  it.each([[0.5,60],[0.8,37.5]])('额定 30 年、供电比例 %s 时按 %s 年实际工期完工',(power,years)=>{
    const state=createCivilization({instability:false});
    const base=fixtureCommand(state.context);
    acceptCommand(state,{...base,action:{type:'set_construction_supply',power,industry:0.8}});
    const estimate=advanceToRealSeconds(state,0)['self.telemetry'].construction_estimates!.find(item=>item.dimension==='world_up');
    expect(estimate).toMatchObject({target_level:2,point_cost:0,nominal_sim_s:30*SIM_SECONDS_PER_YEAR,working_sim_s:years*SIM_SECONDS_PER_YEAR});
    acceptCommand(state,{...base,command_id:'019a8700-0000-7000-8000-000000000002',base_view_version:state.view_version,
      action:{type:'allocate_evolution_point',dimension:'world_up'}});
    const offline=restoreSimulation(serializeSimulation(state));
    const start=advanceToRealSeconds(state,0)['self.telemetry'];
    expect(start.active_construction?.rem_real_s).toBe(years*60);
    expect(advanceToRealSeconds(state,years*30)['self.telemetry'].active_construction?.progress).toBeCloseTo(0.5,12);
    expect(advanceToRealSeconds(state,years*60-0.001)['self.telemetry'].n_worlds).toBe(1);
    const end=advanceToRealSeconds(state,years*60);
    expect(end['self.telemetry'].n_worlds).toBe(2);
    expect(advanceToRealSeconds(offline,years*60)).toEqual(end);
  });
  it('半速工程与船坞分享产线，断供释放产能，旧世代保留已开工的固定工期',()=>{
    const state=createCivilization({instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    const base=fixtureCommand(state.context);
    const submit=(id:number,action:SeatCommandEnvelope['action'])=>acceptCommand(state,{...base,command_id:`019a8700-0000-7000-8000-${String(id).padStart(12,'0')}`,base_view_version:state.view_version,action});
    submit(1,{type:'dispatch_expedition',target_node_id:'B'});
    submit(2,{type:'set_construction_supply',power:0.5,industry:0.8});
    submit(3,{type:'allocate_evolution_point',dimension:'world_up'});
    expect(advanceToRealSeconds(state,22*60)['self.network'].home_freight?.stock).toBeCloseTo(15.6,12);
    submit(4,{type:'set_construction_supply',power:0,industry:0.8});
    const resumed=restoreSimulation(serializeSimulation(state));
    const after=advanceToRealSeconds(resumed,27*60);
    expect(after['self.network'].home_freight?.stock).toBeCloseTo(25.6,12);
    expect(after['self.telemetry'].active_construction).toMatchObject({rem_real_s:null,progress:0.2});
    const old=createCivilization({instability:false,evolution:{k_tier:1}});
    delete old.evolution.construction_supply;
    delete old.evolution.construction_economy;
    acceptCommand(old,{...base,base_view_version:old.view_version,action:{type:'allocate_evolution_point',dimension:'world_up'}});
    const archived=restoreSimulation(serializeSimulation(old));
    expect(()=>acceptCommand(archived,{...base,command_id:'019a8700-0000-7000-8000-000000000009',base_view_version:archived.view_version,
      action:{type:'set_construction_supply',power:0,industry:0}})).toThrow('CONSTRUCTION_SUPPLY_UNAVAILABLE');
    expect(advanceToRealSeconds(archived,30*60)['self.telemetry'].n_worlds).toBe(2);
  });
});

describe('按实际航段结算远征风险', () => {
  it('组织投入连续改变同步负担，离线与恢复一致；旧世代保持既有账本',()=>{
    const state=createCivilization({instability:false,evolution:{initial_points:10}});
    const command={...fixtureCommand(state.context),action:{type:'invest_capability' as const,capability:'organization' as const,points:2.5}};
    const old=restoreSimulation(serializeSimulation(state));
    delete old.evolution.capability_points;
    expect(()=>acceptCommand(restoreSimulation(serializeSimulation(old)),command)).toThrow('CAPABILITIES_UNAVAILABLE');
    const initial=advanceToRealSeconds(state,0)['self.telemetry'].r_sync_ly!;
    acceptCommand(state,command);
    const online=restoreSimulation(serializeSimulation(state));
    expect(advanceToRealSeconds(online,60)['self.telemetry'].r_sync_ly).toBeCloseTo(initial*1.25,10);
    const offline=advanceToRealSeconds(state,20*60);
    expect(advanceToRealSeconds(online,20*60)).toEqual(offline);
    expect(offline['self.telemetry'].capability_points?.organization).toBe(2.5);
  });
  it('指定小数吨建站物资时实验与在线派舰按同一载荷交付，重试只扣一次', () => {
    const seed = 'cargo-155', payload = 2.5;
    const trial = expeditionTrial(baseline,'A',seed);
    trial.dispatch('B',payload);
    const state = createCivilization({seed,humanReference:true,instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    const initialProductivity = advanceToRealSeconds(state,0)['self.telemetry'].pi_productivity.total;
    const command = {...fixtureCommand(state.context),action:{type:'dispatch_expedition' as const,target_node_id:'B',payload_t:payload}};
    const receipt = acceptCommand(state,command);
    const restored = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(restored,command)).toEqual(receipt);
    expect(restored.evolution.home_freight?.stock).toBe(17.5);
    const report = advanceToRealSeconds(restored,44*60)['self.network'].active_expeditions[0]!;
    expect(report.status).toBe('incomplete');
    // The trial uses unit productivity; the live settlement scales the same delivered work.
    expect(report.reported_progress).toBeCloseTo(trial.progressAt(44)! * initialProductivity,10);
  });
  it('母系施工连续占用备货产能，离线、读档及派舰使用同一库存', () => {
    const state = createCivilization({instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    const toD = {...fixtureCommand(state.context),action:{type:'dispatch_expedition' as const,target_node_id:'D'}};
    acceptCommand(state,toD);
    const idle = restoreSimulation(serializeSimulation(state));
    acceptCommand(state,{...toD,command_id:'019a8700-0000-7000-8000-000000000002',base_view_version:state.view_version,
      action:{type:'allocate_evolution_point',dimension:'world_up'}});
    const offline = restoreSimulation(serializeSimulation(state));
    const at = (s: typeof state,year:number) => advanceToRealSeconds(s,year*60)['self.network'].home_freight!;
    expect(at(state,0)).toMatchObject({stock:0,construction_rate:0,packing_rate:2,feedstock:{stock_t:20}});
    expect(advanceToRealSeconds(state,10*60-0.001)['self.telemetry'].build_queue[0]).toMatchObject({status:'waiting_materials'});
    expect(at(state,10)).toMatchObject({stock:0,construction_rate:1.5,packing_rate:0.5,feedstock:{stock_t:20}});
    expect(at(state,25)).toMatchObject({stock:11.25,construction_rate:1,packing_rate:1,feedstock:{stock_t:38.75}});
    expect(at(idle,15).stock).toBe(30);
    const restarted = restoreSimulation(serializeSimulation(state));
    expect(at(restarted,40)).toMatchObject({stock:30,construction_rate:0,packing_rate:2,feedstock:{stock_t:50}});
    expect(at(offline,40)).toEqual(at(restarted,40));
    const toC = () => acceptCommand(restarted,{...toD,command_id:'019a8700-0000-7000-8000-000000000003',
      base_view_version:restarted.view_version,action:{type:'dispatch_expedition',target_node_id:'C'}});
    expect(at(restarted,47.5).stock).toBe(45);
    expect(toC).toThrow('INSUFFICIENT_FREIGHT');
    expect(at(restarted,48).stock).toBe(46);
    expect(toC().accepted).toBe(true);
    expect(at(restarted,48).stock).toBe(0);
  });
  it('已完成的工程量可累积，且相同航程与种子下保障增加能连续提高交付量', () => {
    function partial(industry: number) {
      const trial = expeditionTrial({ ...baseline, industry }, 'A', 'cargo-155');
      trial.dispatch('B');
      expect(trial.progressAt(43)).toBeUndefined();
      expect(() => trial.resupply(44,false)).toThrow('Resupply unavailable');
      expect(trial.reportAt(44)).toBe('incomplete');
      const fraction = trial.progressAt(44)!;
      trial.resupply(44);
      expect(trial.progressAt(88)).toBe(1);
      return fraction;
    }
    const fraction = partial(0);
    expect(fraction).toBeGreaterThan(0);
    expect(partial(0.1)).toBeCloseTo(fraction * 1.01, 10);
  });
  const evolution = { n_worlds: 2, tech_levels_5: { persist: 1 } };
  it('三种结局总和为一，较短航段提高成功率', () => {
    expect(expeditionRisk(4,0,0.8).success).toBe(0);
    expect(expeditionRisk(4,1,0.6).success).toBeCloseTo(0.953134,5);
    expect(expeditionRisk(0).success).toBe(1);
    for (const distance of [3, 4, 5, 100]) {
      const risk = expeditionRisk(distance);
      expect(risk.shipLoss + risk.stationFailure + risk.success).toBeCloseTo(1, 12);
      expect(risk.success).toBeLessThan(expeditionRisk(distance - 1).success);
    }
    expect(expeditionRisk(4).success).toBeCloseTo(0.941765, 6);
  });

  it.each([['flight-0','confirmed'], ['flight-10','ship_lost'], ['flight-81','incomplete']] as const)(
    '在线与能力实验用同一种子 %s，在第 44 年收到 %s', (seed, outcome) => {
      const trial = expeditionTrial(ship, 'A', seed);
      trial.dispatch('B');
      const state = createCivilization({ seed, evolution, instability: false });
      const command = fixtureCommand(state.context);
      const receipt = acceptCommand(state, command);
      expect(acceptCommand(state, command)).toEqual(receipt);
      const before = advanceToRealSeconds(state, 44 * 60 - 1)['self.network'];
      expect(before.active_expeditions[0]?.status).toBe('awaiting_receipt');
      expect(before.nodes).toHaveLength(1);
      expect(trial.reportAt(43.99)).toBe('pending');
      const restored = restoreSimulation(serializeSimulation(state));
      const after = advanceToRealSeconds(restored, 44 * 60)['self.network'];
      expect(after.active_expeditions[0]?.status).toBe(outcome);
      expect(after.pending_frontier_requests[0]?.status).toBe(outcome);
      expect(trial.reportAt(44)).toBe(outcome === 'confirmed' ? 'reported' : outcome);
      expect(after.nodes).toHaveLength(outcome === 'confirmed' ? 2 : 1);
      if (outcome !== 'confirmed') {
        const retry = { ...command, base_view_version: restored.view_version,
          command_id: '019a8700-0000-7000-8000-000000000002' };
        acceptCommand(restored, retry);
        const network = advanceToRealSeconds(restoreSimulation(serializeSimulation(restored)), 88 * 60)['self.network'];
        expect(network.active_expeditions.map(route => route.status)).toEqual([outcome,'confirmed']);
        expect(network.nodes).toHaveLength(2);
      }
    });

  it('未收到损毁回执时只显示超时，旧存档的在途任务保留原定结果', () => {
    const state = createCivilization({ seed: 'flight-10', evolution, instability: false, branch: 'no-ack' });
    acceptCommand(state, fixtureCommand(state.context));
    const legacy = restoreSimulation(serializeSimulation(state));
    delete legacy.expeditions[0]!.outcome;
    legacy.branch = 'success';
    expect(advanceToRealSeconds(restoreSimulation(serializeSimulation(legacy)), 46 * 60)['self.network'].nodes).toHaveLength(2);
    const trial = expeditionTrial(ship, 'A', 'flight-10');
    trial.dispatch('B');
    expect(trial.reportAt(46, false)).toBe('unconfirmed');
    const network = advanceToRealSeconds(state, 46 * 60)['self.network'];
    expect(network.active_expeditions[0]?.status).toBe('timeout');
    expect(network.nodes).toHaveLength(1);
  });
});

describe('单星防灾与首次自由远征 · 同一份 10 点预算', () => {
  it('同一场真实内核撞击下，信息与工业各投 5 点可在断网前投产 25 吨独立电站', () => {
    expect(localDefense(baseline)).toMatchObject({ warningYear: 70, backupReadyYear: 115.25, interruptedYears: 14, independentAtImpact:0 });
    expect(localDefense(local)).toMatchObject({ warningYear: 62.5, backupReadyYear: 87.5, interruptedYears: 0, independentAtImpact:0.625 });
    expect(localDefense(ship).interruptedYears).toBe(14);
    expect(() => localDefense({ ...local, space: 1 })).toThrow(RangeError);
  });

  it('相同载荷，从 A 首次直飞 C／D 分别在第 49.5／55 年收到回报', () => {
    for (const [id, arrivalYear, receiptYear, report] of [['C', 45, 49.5, 'ship_lost'], ['D', 50, 55, 'reported']] as const) {
      const trial = expeditionTrial(ship);
      expect(trial.dispatch(id)).toEqual({ accepted: true, arrivalYear, receiptYear });
      expect(() => trial.dispatch('B')).toThrow('Ship already dispatched');
      expect(trial.reportAt(arrivalYear)).toBe('pending');
      expect(trial.reportAt(receiptYear - 1 / 60)).toBe('pending');
      expect(trial.reportAt(receiptYear, false)).toBe('pending');
      expect(trial.reportAt(receiptYear)).toBe(report);
      expect(trial.reportAt(receiptYear + 2, false)).toBe('unconfirmed');
    }
  });

  it('失败不占船：首次去 D 差 5 吨，同一艘船随即能去 C；增加载荷也会缩短续航', () => {
    const trial = expeditionTrial({ ...baseline, space: 5 });
    expect(trial.dispatch('D')).toEqual({ accepted: false, shortageTonnes: 5 });
    expect(trial.dispatch('C', 21)).toEqual({ accepted: false, shortageTonnes: 1 });
    expect(trial.dispatch('C').accepted).toBe(true);
    expect(expeditionTrial(local).dispatch('C')).toEqual({ accepted: false, shortageTonnes: 5 });
  });

  it('已备船并授权的 B 枢纽：指令飞行 4 年，B→D 航行 30 年，回报再用 5 年', () => {
    expect(expeditionTrial(baseline, 'B').dispatch('D')).toEqual({ accepted: true, arrivalYear: 34, receiptYear: 39 });
  });

  it('首航可直达 D；离线补算与读档恢复同一枢纽的剩余运力', () => {
    const state = createCivilization({instability:false,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
    const command = {...fixtureCommand(state.context), action:{type:'dispatch_expedition' as const,target_node_id:'D'}};
    const old = createCivilization({instability:false,evolution:{k_tier:1,n_worlds:2,tech_levels_5:{persist:1}}});
    delete old.freight_draws;
    expect(() => acceptCommand(restoreSimulation(serializeSimulation(old)),command)).toThrow('EXPEDITION_LOCKED');
    const receipt = acceptCommand(state,command);
    const restored = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(restored,command)).toEqual(receipt);
    const toC = () => acceptCommand(restored,{...command,command_id:'019a8700-0000-7000-8000-000000000002',
      base_view_version:restored.view_version,action:{type:'dispatch_expedition',target_node_id:'C'}});
    advanceToRealSeconds(restored,22.5*60);
    const before = serializeSimulation(restored);
    expect(toC).toThrow('INSUFFICIENT_FREIGHT');
    expect(serializeSimulation(restored)).toBe(before);
    advanceToRealSeconds(restored,23*60);
    expect(toC().accepted).toBe(true);
  });

  it('对照现行 B1a：只做本地建设，收到预警后成功偏转，全程零远征', () => {
    const state = createCivilization({ seed: 'local-defense-comparison', evolution: { initial_points: 10 } });
    state.b1a!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    // Isolate the fixed impact from unrelated extinction events.
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    function submit(sequence: number, action: SeatCommandEnvelope['action']) {
      return acceptCommand(state, { ...fixtureCommand(state.context),
        command_id: `019a8700-0000-7000-8000-${String(sequence).padStart(12, '0')}`,
        base_view_version: state.view_version, action });
    }
    submit(1, { type: 'allocate_evolution_point', dimension: 'obs' });
    submit(2, { type: 'allocate_evolution_point', dimension: 'strike' });
    const warning = advanceToRealSeconds(state, 70 * 60)['hazards.b1'].warning;
    expect(warning?.t_arrive_sim_s).toBe(70 * SIM_SECONDS_PER_YEAR);
    submit(3, { type: 'deflect_b1', event_id: warning!.event_id });
    const final = advanceToRealSeconds(state, 100 * 60);
    expect(final['hazards.b1'].last_outcome?.outcome).toBe('deflected');
    expect(final['self.network'].active_expeditions).toHaveLength(0);
    expect(final['self.telemetry'].controlled_node_count).toBe(1);
  });
});
