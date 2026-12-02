import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import { acceptCommand, advanceToRealSeconds, createCivilization, fixtureCommand, projectSeat, restoreSimulation, serializeSimulation, type SimulationState } from './index.js';

const impactYear = 100;
function cradle(tech: {obs?:number;strike?:number;persist?:number} = {}) {
  const state = createCivilization({ seed: 'regional-impact-reference', humanReference:true, evolution: { initial_points: 4, tech_levels_5: tech } });
  state.b1a!.impact_sim_ms = impactYear * SIM_SECONDS_PER_YEAR * 1000;
  state.instability!.fatal_remaining = 1000;
  state.instability!.crisis_remaining = 1000;
  return state;
}
const year = (state: SimulationState, time: number) => advanceToRealSeconds(state, time * 60);
const view = (state: SimulationState) => projectSeat(state)['hazards.b1'];
const telemetry = (state: SimulationState) => projectSeat(state)['self.telemetry'];
function command(state: SimulationState, action: SeatCommandEnvelope['action'], id: number): SeatCommandEnvelope {
  return { ...fixtureCommand(state.context), command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`, base_view_version: state.view_version, action };
}
const deflect = { type: 'deflect_b1', event_id: 'b1a:1' } as const;

describe('B1a regional impacts', () => {
  it('commissions an empty bank, diverts actual power to charge it, and resumes construction after a blackout',()=>{
    const state=cradle();
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'energy_storage',unit_mass_t:20},1));
    const storageAt=(time:number)=>year(state,time)['self.telemetry'].home_grid!.storage!;
    expect(storageAt(20)).toMatchObject({stored_power_years:0,capacity_power_years:2,net_charge_power:0.1});
    expect(storageAt(30).stored_power_years).toBe(1);
    expect(telemetry(state).k_value).toBe(0.56);
    expect(telemetry(state).point_production?.local).toBe(0.9);
    const order=command(state,{type:'set_storage_charge',fraction:0.25},2);
    const receipt=acceptCommand(state,order);
    expect(acceptCommand(state,order)).toEqual(receipt);
    expect(storageAt(34)).toMatchObject({stored_power_years:2,net_charge_power:0});
    expect(telemetry(state).point_production?.local).toBe(1);
    year(state,95);
    acceptCommand(state,command(state,{type:'set_storage_charge',fraction:0},3));
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'world_up'},4));
    const offline=restoreSimulation(serializeSimulation(state));
    expect(storageAt(100)).toMatchObject({stored_power_years:2,net_charge_power:-1});
    expect(telemetry(state).sdi_breakdown.pulse).toBeCloseTo(10*(1-2/14));
    expect(storageAt(101).stored_power_years).toBe(1);
    const mid=restoreSimulation(serializeSimulation(state));
    expect(storageAt(102)).toMatchObject({stored_power_years:0,net_charge_power:0});
    expect(telemetry(state).active_construction).toMatchObject({progress:7/30,rem_sim_s:null});
    expect(telemetry(state)).toMatchObject({k_value:null,local_power:{used_w:0}});
    expect(storageAt(114).net_charge_power).toBe(0);
    expect(telemetry(state).k_value).toBe(0.56);
    expect(telemetry(state).active_construction?.rem_sim_s).toBe(23*SIM_SECONDS_PER_YEAR);
    expect(year(state,137)['self.telemetry'].n_worlds).toBe(2);
    for (const copy of [offline,mid]) {
      year(copy,137);
      expect(serializeSimulation(copy)).toBe(serializeSimulation(state));
    }
  });

  it('charges only from surplus at zero allocation and covers just the shortfall of an independent station',()=>{
    const state=cradle();
    acceptCommand(state,command(state,{type:'set_storage_charge',fraction:0},1));
    acceptCommand(state,command(state,{type:'configure_allocation_plan',enabled:true,items:[
      {dimension:'island_power',unit_mass_t:20},{dimension:'energy_storage',unit_mass_t:20},
    ]},2));
    expect(year(state,42)['self.telemetry'].home_grid?.storage).toMatchObject({stored_power_years:1,net_charge_power:0.5});
    expect(telemetry(state).k_value).toBeCloseTo(0.56+Math.log10(1.5)/10,14);
    expect(year(state,100)['self.telemetry'].home_grid?.storage).toMatchObject({stored_power_years:2,net_charge_power:-0.5});
    expect(telemetry(state).home_facilities?.power_capacity).toBe(1);
    expect(year(state,104)['self.telemetry'].home_facilities?.power_capacity).toBe(0.5);
    expect(telemetry(state).k_value).toBeCloseTo(0.56+Math.log10(0.5)/10,14);
    expect(year(state,114)['self.telemetry'].home_grid?.storage).toMatchObject({stored_power_years:0,net_charge_power:0.5});
    expect(year(state,118)['self.telemetry'].home_grid?.storage).toMatchObject({stored_power_years:2,net_charge_power:0});
  });

  it('releases power to a waiting project exactly at full charge, and preserves existing energy when expanding the bank',()=>{
    const state=cradle();
    acceptCommand(state,command(state,{type:'set_storage_charge',fraction:1},1));
    acceptCommand(state,command(state,{type:'configure_allocation_plan',enabled:true,items:[
      {dimension:'energy_storage',unit_mass_t:20},{dimension:'energy_storage',unit_mass_t:2.5},
    ]},2));
    const stalled=year(state,20)['self.telemetry'];
    expect(stalled.build_queue[0]?.status).toBe('waiting_supply');
    expect(stalled.point_production?.local).toBe(0);
    expect(year(state,22)['self.telemetry'].active_construction).toMatchObject({dimension:'energy_storage',unit_mass_t:2.5});
    const expanded=year(state,24.5)['self.telemetry'];
    expect(expanded.home_grid?.storage).toMatchObject({stored_power_years:2,capacity_power_years:2.25,net_charge_power:1});
    expect(year(state,24.75)['self.telemetry'].home_grid?.storage).toMatchObject({stored_power_years:2.25,net_charge_power:0});
  });

  it('restores generations saved before storage without exposing storage projects or charging controls',()=>{
    const original=cradle();
    delete original.evolution.storage;
    delete original.evolution.home_facilities!.energy_storage;
    const state=restoreSimulation(serializeSimulation(original));
    expect(telemetry(state).home_grid).not.toHaveProperty('storage');
    expect(telemetry(state).construction_estimates?.some(item=>item.dimension==='energy_storage')).toBe(false);
    expect(()=>acceptCommand(state,command(state,{type:'set_storage_charge',fraction:0.3},1))).toThrow('STORAGE_UNAVAILABLE');
    expect(()=>acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'energy_storage'},2))).toThrow('PROJECT_UNAVAILABLE');
  });
  it('applies information at the current instant and mitigates damage continuously with survival investments',()=>{
    const state=cradle({obs:1});
    year(state,68);
    expect(view(state).warning).toBeNull();
    const control=restoreSimulation(serializeSimulation(state));
    const order=command(state,{type:'invest_capability',capability:'information',points:2},1);
    const receipt=acceptCommand(state,order);
    expect(view(state).warning?.t_arrive_sim_s).toBe(68*SIM_SECONDS_PER_YEAR);
    const restored=restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(restored,order)).toEqual(receipt);
    expect(telemetry(restored).capability_points?.information).toBe(2);
    acceptCommand(restored,command(restored,{type:'invest_capability',capability:'survival',points:2},2));
    year(restored,100);year(control,100);
    expect(telemetry(restored).sdi_breakdown.pulse).toBeCloseTo(telemetry(control).sdi_breakdown.pulse/1.2,10);
    expect(restored.b1a?.impact_sim_ms).toBe(control.b1a?.impact_sim_ms);
  });
  it('reveals no scheduled impact until the 30-year window and checks tech, event ID and command replay', () => {
    const state = cradle({ obs: 1, strike: 1 });
    const control = restoreSimulation(serializeSimulation(state));
    control.b1a!.impact_sim_ms = 500 * SIM_SECONDS_PER_YEAR * 1000;
    expect(year(state, 69.999)).toEqual(year(control, 69.999));
    expect(() => acceptCommand(state, command(state, deflect, 1))).toThrow('B1_WARNING_NOT_ACTIVE');
    year(state, 70);
    expect(view(state).warning).toEqual({ kind: 'b1_warning', event_id: 'b1a:1', t_arrive_sim_s: 70 * SIM_SECONDS_PER_YEAR, t_impact_sim_s: 100 * SIM_SECONDS_PER_YEAR });
    expect(() => acceptCommand(state, command(state, { ...deflect, event_id: 'b1a:2' }, 2))).toThrow('B1_WARNING_NOT_ACTIVE');
    const order = command(state, deflect, 3);
    const accepted = acceptCommand(state, order);
    const afterSave = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(afterSave, order)).toEqual(accepted);
    expect(() => acceptCommand(afterSave, command(afterSave, deflect, 4))).toThrow('B1_WARNING_NOT_ACTIVE');
    year(afterSave, 100);
    expect(view(afterSave)).toMatchObject({ warning: null, last_outcome: { outcome: 'deflected' } });
    expect(telemetry(afterSave).sdi_breakdown.pulse).toBe(0);
  });

  it('reveals a threat when observation completes in the warning window and rejects deflection after impact', () => {
    const state = cradle();
    year(state, 72);
    acceptCommand(state, command(state, { type: 'allocate_evolution_point', dimension: 'obs' }, 1));
    year(state, 86.999);
    expect(view(state).warning).toBeNull();
    year(state, 87);
    expect(view(state).warning?.t_arrive_sim_s).toBe(87 * SIM_SECONDS_PER_YEAR);
    expect(() => acceptCommand(state, command(state, deflect, 2))).toThrow('DEFLECTION_LOCKED');
    year(state, 100);
    expect(() => acceptCommand(state, command(state, deflect, 3))).toThrow('B1_WARNING_NOT_ACTIVE');
    expect(view(state).last_outcome).toMatchObject({ outcome: 'damaged' });
  });

  it('damages an unprotected cradle, decays its SDI pulse and keeps the next impact clock independent of deflection', () => {
    const state = cradle({ obs: 1, strike: 1 });
    year(state, 70);
    const protectedState = restoreSimulation(serializeSimulation(state));
    acceptCommand(protectedState, command(protectedState, deflect, 1));
    year(state, 100);
    year(protectedState, 100);
    expect(view(state).last_outcome).toMatchObject({outcome:'damaged',k_lost:0});
    expect(telemetry(state)).toMatchObject({k_value:null,local_power:{available_w:0,used_w:0}});
    expect(telemetry(protectedState).k_value).toBe(0.56);
    expect(telemetry(state).evo_points_earned_total).toBe(telemetry(protectedState).evo_points_earned_total);
    expect(telemetry(state).sdi_breakdown.pulse).toBe(10);
    expect(state.b1a?.impact_sim_ms).toBe(protectedState.b1a?.impact_sim_ms);
    year(state, 140);
    expect(telemetry(state).sdi_breakdown.pulse).toBeCloseTo(10 / Math.E, 10);
    expect(state.extinction.extinct).toBe(false);
  });

  it('preserves passive defense for archived seats when persistence finishes at the instant of impact', () => {
    const state = cradle();
    delete state.evolution.home_facilities!.island_power;
    delete state.evolution.home_facilities!.energy_storage;
    delete state.evolution.storage;
    delete state.evolution.grid_spares_t;
    year(state, 85);
    acceptCommand(state, command(state, { type: 'allocate_evolution_point', dimension: 'persist' }, 1));
    year(state, 100);
    expect(telemetry(state).tech_levels_5.persist).toBe(1);
    expect(view(state)).toMatchObject({ warning: null, last_outcome: { outcome: 'absorbed' } });
    expect(telemetry(state).sdi_breakdown.pulse).toBe(0);
  });

  it.each([['power_plant',0,139],['island_power',0.5,132]] as const)('accounts for shared failure, backup output and construction recovery with two %s installations', (dimension,power,finishYear)=>{
    const state=cradle({persist:1});
    acceptCommand(state,command(state,{type:'configure_allocation_plan',enabled:true,items:[
      {dimension,unit_mass_t:10},{dimension,unit_mass_t:10},
    ]},1));
    year(state,95);
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'world_up'},2));
    const before=restoreSimulation(serializeSimulation(state));
    const impact=year(state,100)['self.telemetry'];
    expect(impact.home_grid).toMatchObject({main_grid_online:false,independent_capacity:power,repair_remaining_sim_s:14*SIM_SECONDS_PER_YEAR});
    expect(impact.point_production?.local).toBe(power);
    expect(impact.sdi_breakdown.pulse).toBeCloseTo(10*(1-power));
    expect(impact.active_construction?.progress).toBeCloseTo(5/30);
    const mid=year(state,107);
    expect(mid['self.telemetry'].active_construction?.progress).toBeCloseTo((5+7*power)/30);
    if (!power) {
      expect(mid['self.network'].home_freight?.packing_rate).toBe(0);
      expect(mid['self.network'].home_freight?.feedstock).toMatchObject({stock_t:60,mining_t_per_year:0,components_t_per_year:0});
      expect(mid['self.telemetry'].evo_points_earned_total).toBe(impact.evo_points_earned_total);
    }
    const resumed=restoreSimulation(serializeSimulation(state));
    expect(year(resumed,113.999)['self.telemetry'].home_grid?.main_grid_online).toBe(false);
    expect(year(resumed,114)['self.telemetry'].home_grid?.main_grid_online).toBe(true);
    expect(year(resumed,finishYear-0.001)['self.telemetry'].n_worlds).toBe(1);
    expect(year(resumed,finishYear)['self.telemetry'].n_worlds).toBe(2);
    year(before,finishYear);
    expect(serializeSimulation(resumed)).toBe(serializeSimulation(before));
  });

  it('counts independent generation commissioned at impact and reschedules only outstanding repairs after investment',()=>{
    const state=cradle();
    year(state,20);
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'island_power',unit_mass_t:40},1));
    year(state,100);
    expect(view(state).last_outcome?.outcome).toBe('absorbed');
    expect(telemetry(state).point_production?.local).toBe(1);
    expect(telemetry(state).home_grid?.main_grid_online).toBe(false);
    year(state,102);
    const order=command(state,{type:'invest_capability',capability:'survival',points:2},2);
    const receipt=acceptCommand(state,order);
    expect(telemetry(state).home_grid?.repair_remaining_sim_s).toBe(10*SIM_SECONDS_PER_YEAR);
    const resumed=restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(resumed,order)).toEqual(receipt);
    expect(year(resumed,112)['self.telemetry'].home_grid?.main_grid_online).toBe(true);
  });

  it.each([[0,5,124],[3.5,1.5,117],[7,0,114]])('rebuilds only the missing components with %s tonnes protected before dispatch',(reserve,missing,restoredYear)=>{
    const state=cradle({persist:1});
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'world_up'},1));
    if (reserve) acceptCommand(state,command(state,{type:'transfer_repair_parts',tonnes:reserve},2));
    const before=year(state,99);
    expect(before['self.network'].home_freight?.stock).toBe(60-reserve);
    acceptCommand(state,command(state,{type:'dispatch_expedition',target_node_id:'B'},3));
    expect(state.expeditions[0]?.route.payload_t).toBe(20-reserve);
    const offline=restoreSimulation(serializeSimulation(state));
    const impact=year(state,100);
    expect(impact['self.telemetry'].home_grid?.spares).toMatchObject({reserved_t:0,rebuild_remaining_t:missing});
    expect(impact['self.network'].home_freight?.stock).toBe(Math.max(0,2+reserve-7));
    expect(year(state,restoredYear-0.001)['self.telemetry'].home_grid?.main_grid_online).toBe(false);
    expect(year(state,restoredYear)['self.telemetry'].home_grid?.last_restored_sim_s).toBe(restoredYear*SIM_SECONDS_PER_YEAR);
    year(offline,restoredYear);
    expect(serializeSimulation(offline)).toBe(serializeSimulation(state));
  });

  it('credits a mid-repair delivery only against unfinished refurbishment and restores the original receipt',()=>{
    const state=cradle({persist:1});
    acceptCommand(state,command(state,{type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',target_level:2},{dimension:'island_power',unit_mass_t:20}]},1));
    year(state,99);
    acceptCommand(state,command(state,{type:'dispatch_expedition',target_node_id:'B'},2));
    const before=year(state,102);
    // Independent generation adds half a unit of normal power, but industry caps pre-impact packing at 2 t/yr.
    expect(before['self.telemetry'].home_grid?.spares?.rebuild_remaining_t).toBe(4);
    expect(before['self.network'].home_freight?.stock).toBe(2);
    const order=command(state,{type:'transfer_repair_parts',tonnes:1.5},3);
    const receipt=acceptCommand(state,order);
    const resumed=restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(resumed,order)).toEqual(receipt);
    const after=projectSeat(resumed);
    expect(after['self.network'].home_freight?.stock).toBe(0.5);
    expect(after['self.telemetry'].home_grid).toMatchObject({spares:{reserved_t:0,rebuild_remaining_t:2.5},repair_remaining_sim_s:19*SIM_SECONDS_PER_YEAR});
    expect(year(resumed,121)['self.telemetry'].home_grid?.main_grid_online).toBe(true);
  });

  it('adds fresh damage to an unfinished repair after a second impact during a full blackout',()=>{
    const state=cradle({persist:1});
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'world_up'},1));
    year(state,99);
    acceptCommand(state,command(state,{type:'dispatch_expedition',target_node_id:'B'},2));
    year(state,100);
    state.b1a!.impact_sim_ms=104*SIM_SECONDS_PER_YEAR*1000;
    const offline=restoreSimulation(serializeSimulation(state));
    const second=year(state,104);
    // Two of the original five missing tonnes have been refurbished by the second impact.
    expect(second['self.telemetry'].home_grid).toMatchObject({spares:{rebuild_remaining_t:10},repair_remaining_sim_s:48*SIM_SECONDS_PER_YEAR});
    expect(second['self.network'].home_freight?.stock).toBe(0);
    expect(year(offline,152)).toEqual(year(state,152));
    expect(telemetry(state).home_grid?.last_restored_sim_s).toBe(152*SIM_SECONDS_PER_YEAR);
  });

  it('continues an archived repair with its original labour and inventory accounting',()=>{
    const state=cradle();
    delete state.evolution.grid_spares_t;
    const atImpact=year(state,100);
    expect(atImpact['self.telemetry'].home_grid).not.toHaveProperty('spares');
    expect(atImpact['self.network'].home_freight?.stock).toBe(60);
    year(state,105);
    const resumed=restoreSimulation(serializeSimulation(state));
    expect(()=>acceptCommand(resumed,command(resumed,{type:'transfer_repair_parts',tonnes:1},1))).toThrow('REPAIR_STORES_UNAVAILABLE');
    expect(year(resumed,114)['self.telemetry'].home_grid?.main_grid_online).toBe(true);
  });

  it('shortens the observation window on partial power and adds only outstanding work when a second impact hits',()=>{
    const state=cradle({obs:1,strike:1});
    acceptCommand(state,command(state,{type:'allocate_evolution_point',dimension:'island_power',unit_mass_t:10},1));
    year(state,100);
    state.b1a!.impact_sim_ms=110*SIM_SECONDS_PER_YEAR*1000;
    expect(year(state,102.499)['hazards.b1'].warning).toBeNull();
    expect(year(state,102.5)['hazards.b1'].warning?.t_arrive_sim_s).toBe(102.5*SIM_SECONDS_PER_YEAR);
    const missed=restoreSimulation(serializeSimulation(state));
    acceptCommand(state,command(state,{type:'deflect_b1',event_id:'b1a:2'},2));
    expect(year(state,114)['self.telemetry'].home_grid?.main_grid_online).toBe(true);
    expect(year(missed,110)['self.telemetry'].home_grid?.repair_remaining_sim_s).toBe(18*SIM_SECONDS_PER_YEAR);
    expect(year(missed,128)['self.telemetry'].home_grid?.last_restored_sim_s).toBe(128*SIM_SECONDS_PER_YEAR);
  });

  it('matches elapsed-time catchup to polling, restores active warnings, and migrates v8 without scheduling past hazards', () => {
    const state = cradle({ obs: 1 });
    let polled = restoreSimulation(serializeSimulation(state));
    for (const time of [7, 70, 99, 100, 134, 170]) {
      year(polled, time);
      if (time===70) polled=restoreSimulation(serializeSimulation(polled));
    }
    year(state, 170);
    expect(serializeSimulation(polled)).toBe(serializeSimulation(state));
    const old = cradle({ obs: 1 });
    const { b1a: _, ...v8 } = JSON.parse(serializeSimulation(old));
    delete v8.evolution.stability.pulse;
    const restored = restoreSimulation({ ...v8, snapshot_version: 8 });
    year(restored, 170);
    expect(view(restored)).toEqual({ enabled: false, warning: null, last_outcome: null });
    expect(telemetry(restored).sdi_breakdown.pulse).toBe(0);
  });
});
