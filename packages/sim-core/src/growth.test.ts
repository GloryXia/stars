import { describe,expect,it } from 'vitest';
import type { SeatCommandEnvelope } from '@stars/contracts';
import { createCivilization as createLiveCivilization,createSimulation,acceptCommand,advanceToRealSeconds,projectSeat,fixtureCommand,restoreSimulation,serializeSimulation,scheduleNodeReport,type SimulationState } from './index.js';
import { GROWTH_STEP_MS,YEAR_MS } from './growth.js';
import { legacySnapshot } from './legacy-test-snapshot.js';

// Numerical reference tests isolate growth/SDI from the competing fatal clock.
const createCivilization=(options:Parameters<typeof createLiveCivilization>[0]={})=>createLiveCivilization({...options,instability:false});
const telemetry=(state:SimulationState)=>projectSeat(state)['self.telemetry'];
function command(state:SimulationState,id:number,action:SeatCommandEnvelope['action']):SeatCommandEnvelope {
  return {...fixtureCommand(),command_id:`019a8700-0000-7000-8000-${id.toString().padStart(12,'0')}`,base_view_version:state.view_version,action};
}
function plan(state:SimulationState){acceptCommand(state,command(state,10,{type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',target_level:2},{dimension:'persist',target_level:1}]}));}

describe('seeded civilization growth',()=>{
  it('samples a continuous starting position on either side of the human reference',()=>{
    const base=createCivilization({humanReference:true});
    const starts:number[]=[];
    for(let generation=1;generation<=256;generation++){
      const context={...base.context,civ_gen:generation};
      const state=createCivilization({context});
      const t=telemetry(state), k=t.k_value!;
      expect(t.birth_k).toBe(k);
      expect(t.birth_traits).toBeUndefined();
      expect(state.evolution.inputs).toMatchObject({p_pop:1,i_sci:1,xi:0});
      expect(state.evolution.stability?.s_org).toBe(1);
      expect(k).toBeGreaterThanOrEqual(0.548);
      expect(k).toBeLessThanOrEqual(0.572);
      expect(t.evo_points_avail).toBeCloseTo(0.15*(1+(k-0.56)/0.012),12);
      starts.push(k);
      if(generation===1){
        expect(telemetry(createCivilization({context}))).toEqual(t);
        advanceToRealSeconds(state,1200);
        expect(telemetry(restoreSimulation(serializeSimulation(state))).birth_k).toBe(k);
      }
    }
    expect(new Set(starts).size).toBe(256);
    expect(Math.min(...starts)).toBeLessThan(0.554);
    expect(Math.max(...starts)).toBeGreaterThan(0.566);
    expect(starts.filter(k=>Math.abs(k-0.56)<0.006).length).toBeGreaterThan(160);
  });
  it('starts the human reference at K=.56 and rejects early expeditions without mutation',()=>{
    const state=createCivilization({seed:'cold',humanReference:true});
    expect(telemetry(state)).toMatchObject({k_value:0.56,progression_model:'local_engineering_v1',n_worlds:1,n_eff_stars:1,stage:'single_planet',evo_points_avail:0});
    expect(telemetry(state)).not.toHaveProperty('k_tier');
    const before=serializeSimulation(state);
    expect(()=>acceptCommand(state,fixtureCommand())).toThrow('EXPEDITION_LOCKED');
    expect(serializeSimulation(state)).toBe(before);
    advanceToRealSeconds(state,1);
    expect(telemetry(state).k_value).toBe(0.56);
    expect(telemetry(state).evo_points_avail).toBeGreaterThan(0);
  });
  it('integrates the pre-fit point economy beyond the single-planet reference scale',()=>{
    const state=createSimulation({evolution:{growth:{seed:'reference',stochastic:false},inputs:{sdi_fraction:0.27}}});
    let k=0.56, points=0;
    for(let i=0;i<200;i++){
      const ramp=0.18+0.82*Math.max(0,Math.min(1,(k-0.56)/0.17));
      const dk=5*0.00182*ramp*Math.exp(1.35*(k-0.56)*0.35)*(1-(k/2)**4)*0.73;
      points+=5*0.0056*0.73*Math.exp(1.35*(k-0.56))*Math.expm1(1.35*dk)/(1.35*dk);
      k+=dk;
    }
    const view=advanceToRealSeconds(state,1000*60)['self.telemetry'];
    expect(view.k_value).toBeCloseTo(k,12);
    expect(view.k_value).toBeGreaterThan(1.1);
    expect(view.evo_points_earned_total).toBeCloseTo(points,12);
  });
  it('matches the normalized fit and its integral through the historical endpoint and 1,000 years',()=>{
    const state=createCivilization({humanReference:true,evolution:{growth:{seed:'reference',stochastic:false},inputs:{sdi_fraction:0}}});
    // Independent composite Simpson reference (20,000 subdivisions) through year 335, then constant output.
    const samples=[
      [0,0.0056,0],[100,0.00894562459917966,0.685160221467146],[200,0.0283114754322213,2.24986395229878],
      [334,0.806887631352588,28.2740127880765],[335,0.835890581499785,29.0953044976457],[1000,0.835890581499785,584.962541195003],
    ] as const;
    for (const [year,rate,total] of samples) {
      const t=advanceToRealSeconds(state,year*60)['self.telemetry'];
      expect(t.v_e_rate_per_sim_yr).toBeCloseTo(rate,13);
      expect(t.evo_points_earned_total).toBeCloseTo(total,10);
      expect(t.evo_points_avail).toBe(t.evo_points_earned_total);
    }
  });
  it('credits old output up to a fractional-year investment and carries the new rate across a restart',()=>{
    const state=createCivilization({evolution:{initial_points:10,inputs:{sdi_fraction:0.2},growth:{seed:'plant',stochastic:false}}});
    const control=restoreSimulation(serializeSimulation(state));
    const before=advanceToRealSeconds(state,2.5*60)['self.telemetry'];
    for (const [i,capability] of (['energy','industry'] as const).entries()) {
      acceptCommand(state,command(state,100+i,{type:'invest_capability',capability,points:2.5}));
      expect(telemetry(state).evo_points_earned_total).toBe(before.evo_points_earned_total);
    }
    const saved=restoreSimulation(serializeSimulation(state));
    const actual=advanceToRealSeconds(saved,6.5*60)['self.telemetry'];
    const base=advanceToRealSeconds(control,6.5*60)['self.telemetry'];
    expect(actual.point_production).toMatchObject({local:1.25,stability:0.8,fluctuation:1});
    expect(actual.evo_points_earned_total-before.evo_points_earned_total).toBeCloseTo(1.25*(base.evo_points_earned_total-before.evo_points_earned_total),13);
    expect(actual.evo_points_avail).toBeCloseTo(5+actual.evo_points_earned_total,13);
    expect(actual.k_value).toBeCloseTo(base.k_value!+Math.log10(1.25)/10,14);
    expect(actual.local_power!.used_w/base.local_power!.used_w).toBeCloseTo(1.25,14);
  });
  it('preserves queued one-point projects in generations created before material costs',()=>{
    const state=createSimulation({evolution:{inputs:{sdi_fraction:0},growth:{seed:'first-point',stochastic:false}}});
    state.evolution.growth!.human_fit_v1={points_at_ms:0};
    acceptCommand(state,command(state,1,{type:'allocate_evolution_point',dimension:'obs'}));
    // Independent root of the normalized reference integral = 1.
    const crossingYear=130.91311845244;
    const before=advanceToRealSeconds(state,(crossingYear-0.000001)*60)['self.telemetry'];
    expect(before.evo_points_avail).toBeLessThan(1);
    expect(before.build_queue[0]?.status).toBe('waiting_points');
    const resumed=restoreSimulation(serializeSimulation(state));
    const after=advanceToRealSeconds(resumed,(crossingYear+0.000001)*60)['self.telemetry'];
    expect(after.active_construction?.dimension).toBe('obs');
    expect(after.evo_points_avail).toBeCloseTo(after.evo_points_earned_total-1,13);
    expect(resumed.evolution.active_construction!.started_sim_ms/YEAR_MS).toBeCloseTo(crossingYear,8);
  });
  it('preserves identical random state, ledgers and queues under polling and offline catchup',()=>{
    const offline=createCivilization({seed:'replay-growth'});plan(offline);
    let polled=restoreSimulation(serializeSimulation(offline));
    for(let real=37;real<90000;real+=37){
      advanceToRealSeconds(polled,real);
      if(real%3700===0)polled=restoreSimulation(serializeSimulation(polled));
    }
    expect(advanceToRealSeconds(polled,90000)).toEqual(advanceToRealSeconds(offline,90000));
    expect(serializeSimulation(polled)).toBe(serializeSimulation(offline));
    expect(telemetry(polled)).toMatchObject({n_worlds:2,tech_levels_5:{persist:1},allocation_plan:{cursor_index:2}});
  });
  it('uses a seed-dependent, bounded stochastic trajectory whose RNG does not advance on reads',()=>{
    const a=createCivilization({seed:'alpha'}),b=createCivilization({seed:'beta'});
    const rng=a.evolution.growth!.rng_state;
    for(const real of [0,1,17,299.999])advanceToRealSeconds(a,real);
    expect(a.evolution.growth!.rng_state).toBe(rng);
    advanceToRealSeconds(a,300);
    expect(a.evolution.growth!.rng_state).not.toBe(rng);
    for(let real=600;real<=60000;real+=300){
      const view=advanceToRealSeconds(a,real)['self.telemetry'];
      advanceToRealSeconds(b,real);
      expect(view.pi_productivity.xi_stochastic_factor).toBeGreaterThanOrEqual(Math.exp(-0.65));
      expect(view.pi_productivity.xi_stochastic_factor).toBeLessThanOrEqual(Math.exp(0.65));
      expect(view.k_value).toBeLessThanOrEqual(2);
    }
    expect(telemetry(a).evo_points_earned_total).not.toBe(telemetry(b).evo_points_earned_total);
    expect(a.evolution.growth!.jump).not.toBe(0);
  });
  it('honors zero production damping without preventing free physical construction',()=>{
    const state=createCivilization({humanReference:true,evolution:{inputs:{sdi_fraction:1}}});
    acceptCommand(state,command(state,1,{type:'allocate_evolution_point',dimension:'world_up'}));
    advanceToRealSeconds(state,60000);
    expect(telemetry(state)).toMatchObject({k_value:0.56,evo_points_avail:0,n_worlds:2,active_construction:null});
  });
  it('crosses minimum-K gates within a grid cell and never starts before the threshold',()=>{
    const state=createSimulation({evolution:{growth:{seed:'gate',stochastic:false}}});
    acceptCommand(state,command(state,1,{type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',min_k:0.5601}]}));
    const crossing=0.0001/state.evolution.growth!.k_slope_per_yr*60;
    expect(crossing).toBeLessThan(300);
    advanceToRealSeconds(state,crossing-0.0001);
    expect(telemetry(state).active_construction).toBeNull();
    advanceToRealSeconds(state,crossing+0.0001);
    expect(telemetry(state).active_construction?.dimension).toBe('world_up');
    expect(telemetry(state).k_value).toBeGreaterThanOrEqual(0.5601);
    expect(state.evolution.growth!.next_tick_sim_ms).toBe(GROWTH_STEP_MS);
  });
  it('opens a metered plan only when installed loads actually take the extra power',()=>{
    const state=createCivilization({humanReference:true,evolution:{initial_points:30}});
    const baseline=telemetry(state).local_power!.used_w;
    expect(baseline).toBeCloseTo(10**(6+10*0.56),3);
    acceptCommand(state,command(state,1,{type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',min_k:0.58}]}));
    acceptCommand(state,command(state,2,{type:'invest_capability',capability:'energy',points:10}));
    const spare=advanceToRealSeconds(state,300*60)['self.telemetry'];
    expect(spare).toMatchObject({k_value:0.56,local_power:{available_w:2*baseline,used_w:baseline},active_construction:null});
    acceptCommand(state,command(state,3,{type:'invest_capability',capability:'industry',points:10}));
    expect(telemetry(state)).toMatchObject({local_power:{used_w:2*baseline},active_construction:{dimension:'world_up'}});
    expect(telemetry(state).k_value).toBeCloseTo((Math.log10(2*baseline)-6)/10,14);
  });
  it('preserves a measured K above the reference curve limit across ticks and restart',()=>{
    const state=createCivilization({humanReference:true,evolution:{inputs:{k_value:2,sdi_fraction:0},initial_points:20}});
    acceptCommand(state,command(state,1,{type:'configure_allocation_plan',enabled:true,items:[{dimension:'world_up',min_k:2.02}]}));
    for (const [i,capability] of (['energy','industry'] as const).entries()) {
      acceptCommand(state,command(state,i+2,{type:'invest_capability',capability,points:10}));
    }
    const view=advanceToRealSeconds(state,5*60)['self.telemetry'];
    expect(view.k_value).toBeCloseTo(2+Math.log10(2)/10,14);
    expect(view.active_construction?.dimension).toBe('world_up');
    expect(telemetry(restoreSimulation(serializeSimulation(state)))).toEqual(view);
  });
  it('keeps all hidden frontier outcomes identical until a causal receipt unlocks capacity',()=>{
    const states=(['success','no-ack','unavailable'] as const).map(branch=>{
      const state=createCivilization({seed:'causal-growth',branch,evolution:{n_worlds:2,tech_levels_5:{persist:1}}});
      acceptCommand(state,fixtureCommand());return state;
    });
    for(const real of [240,2400,2639,2639.999999]){
      const views=states.map(state=>advanceToRealSeconds(state,real));
      expect(views[0]).toEqual(views[1]);expect(views[0]).toEqual(views[2]);
    }
    advanceToRealSeconds(states[0]!,2640);
    advanceToRealSeconds(states[1]!,2640);
    expect(telemetry(states[0]!).n_eff_stars).toBe(telemetry(states[1]!).n_eff_stars);
    acceptCommand(states[0]!,command(states[0]!,12,{type:'set_node_coordination',node_id:'B',mode:'sync'}));
    advanceToRealSeconds(states[0]!,3120);
    advanceToRealSeconds(states[1]!,3120);
    expect(telemetry(states[0]!).n_eff_stars).toBe(2);
    expect(telemetry(states[1]!).n_eff_stars).toBe(1);
    // Network membership changes at receipt. Local demand and earned points stay continuous.
    expect(telemetry(states[0]!).k_value).toBe(telemetry(states[1]!).k_value);
    expect(telemetry(states[0]!).evo_points_earned_total).toBe(telemetry(states[1]!).evo_points_earned_total);
  });
  it('keeps achieved K and earned points after a received damage report',()=>{
    const state=createCivilization({seed:'damage',evolution:{n_worlds:2,tech_levels_5:{persist:2}}});
    acceptCommand(state,fixtureCommand());advanceToRealSeconds(state,2640);
    acceptCommand(state,command(state,12,{type:'set_node_coordination',node_id:'B',mode:'sync'}));
    advanceToRealSeconds(state,120000);
    const before=telemetry(state).evo_points_earned_total;
    const previousK=telemetry(state).k_value;
    scheduleNodeReport(state,{event_id:'destroy-B',t_source_sim_s:state.t_sim_ms/1000,t_arrive_sim_s:(state.t_sim_ms+4*YEAR_MS)/1000,status:'destroyed',k_drop:0.03,sdi_pulse:0.12});
    advanceToRealSeconds(state,120239);
    expect(telemetry(state).k_value).toBe(previousK);
    advanceToRealSeconds(state,120240);
    expect(telemetry(state).k_value).toBe(previousK);
    expect(telemetry(state).evo_points_earned_total).toBeGreaterThan(before);
    expect(()=>restoreSimulation(serializeSimulation(state))).not.toThrow();
  });
  it('migrates fixed v4 worlds without restarting their economy or enabling random growth',()=>{
    const fixed=createSimulation();advanceToRealSeconds(fixed,1234);
    const old=JSON.parse(JSON.stringify(legacySnapshot(fixed,4)));delete old.evolution.growth;
    const restored=restoreSimulation(old);
    expect(restored.evolution.growth).toBeNull();
    expect(advanceToRealSeconds(restored,6000)).toEqual(advanceToRealSeconds(fixed,6000));
  });
  it('rejects impossible random-clock, slope and capacity snapshots',()=>{
    const state=createCivilization();advanceToRealSeconds(state,317);
    const raw=JSON.parse(serializeSimulation(state));
    for(const patch of [{next_tick_sim_ms:1},{k_slope_per_yr:100},{confirmed_stars:4}]){
      expect(()=>restoreSimulation({...raw,evolution:{...raw.evolution,growth:{...raw.evolution.growth,...patch}}})).toThrow('INVALID_GROWTH_SNAPSHOT');
    }
  });
});
