import { describe, expect, it } from 'vitest';
import { parseRecordedTimeline, type SeatViewProjection } from '@stars/contracts';
import { createCivilization, createSimulation, restoreSimulation, serializeSimulation, projectSeat, advanceToRealSeconds, buildM1Timeline } from './index.js';
import { resetSlope, kAt, YEAR_MS } from './growth.js';

const upgrade={dimension:'k_tier_up',target_level:2};

describe('progression format migration',()=>{
  it('closes a retired job at the save clock, then resumes the remaining plan once',()=>{
    const base=createSimulation({evolution:{initial_points:10,growth:{seed:'save',stochastic:false}}});
    advanceToRealSeconds(base,2*60);
    const raw={...base,snapshot_version:9,evolution:{...base.evolution,k_tier:1,
      growth:{...base.evolution.growth,k_max:0.86},
      home_freight:{stock:0,at_ms:0},
      active_construction:{...upgrade,started_sim_ms:0,finishes_sim_ms:60*YEAR_MS,plan_index:1},
      allocation_plan:{enabled:true,cursor_index:1,items:[{dimension:'persist'},upgrade,{dimension:'obs'}]},
      plan_target_level:2,build_queue:[{dimension:'k_tier_up',status:'queued',queued_at_sim_s:0}],
    }};
    const saved=restoreSimulation(raw);
    const t=projectSeat(saved)['self.telemetry'];
    expect(t.k_value).toBe(projectSeat(base)['self.telemetry'].k_value);
    expect(t.evo_points_earned_total).toBe(projectSeat(base)['self.telemetry'].evo_points_earned_total);
    expect(saved.evolution.home_freight?.stock).toBeCloseTo(1+1/30,13);
    expect(saved.evolution.spent_points).toBe(1);
    expect(saved.evolution.allocation_plan).toMatchObject({cursor_index:1,items:[{dimension:'persist'},{dimension:'obs'}]});
    expect(saved.evolution.active_construction).toMatchObject({dimension:'obs',plan_index:1,started_sim_ms:2*YEAR_MS});
    expect(raw.evolution.active_construction).toMatchObject({dimension:'k_tier_up'});
    const encoded=serializeSimulation(saved);
    expect(encoded).not.toMatch(/k_tier|k_max/);
    const resumed=restoreSimulation(encoded);
    expect(serializeSimulation(resumed)).toBe(encoded);
    expect(advanceToRealSeconds(resumed,18*60)).toEqual(advanceToRealSeconds(saved,18*60));
    expect(resumed.evolution.tech_levels_5.obs).toBe(1);
  });

  it('retains paid work and remaps its plan ownership after an earlier step disappears',()=>{
    const base=createSimulation({evolution:{initial_points:4}});
    const active={dimension:'obs',target_level:1,started_sim_ms:0,finishes_sim_ms:15*YEAR_MS,plan_index:1};
    const state=restoreSimulation({...base,snapshot_version:9,evolution:{...base.evolution,k_tier:2,spent_points:1,
      active_construction:active,allocation_plan:{enabled:false,cursor_index:1,items:[upgrade,{dimension:'obs'}]},plan_target_level:1}});
    expect(state.evolution.active_construction).toEqual({...active,plan_index:0});
    expect(state.evolution.allocation_plan.cursor_index).toBe(0);
    expect(state.evolution.spent_points).toBe(1);
    expect(advanceToRealSeconds(state,900)['self.telemetry'].tech_levels_5.obs).toBe(1);
  });

  it('anchors an engineering v10 save at its fractional-year operating point exactly once',()=>{
    const state=createCivilization({humanReference:true,instability:false});
    const oldView=advanceToRealSeconds(state,2.5*60)['self.telemetry'];
    const legacy=structuredClone(state.evolution);
    delete legacy.power_meter;
    resetSlope(legacy.inputs,legacy.growth!);
    const oldK=kAt(legacy.inputs,legacy.growth,state.t_sim_ms);
    const migrated=restoreSimulation({...state,snapshot_version:10,evolution:legacy});
    const t=projectSeat(migrated)['self.telemetry'];
    expect(t.k_value).toBe(oldK);
    expect(t.evo_points_earned_total).toBe(oldView.evo_points_earned_total);
    expect(t.local_power!.used_w).toBeCloseTo(10**(6+10*oldK),3);
    const saved=serializeSimulation(migrated);
    expect(serializeSimulation(restoreSimulation(saved))).toBe(saved);
    expect(advanceToRealSeconds(migrated,6*60)['self.telemetry'].k_value).toBe(oldK);
    expect(()=>restoreSimulation({...state,evolution:legacy})).toThrow('INVALID_POWER_METER_SNAPSHOT');
    expect(()=>restoreSimulation({...state,evolution:{...state.evolution,power_meter:{reference_k:1,lost_main_units:0}}})).toThrow('INVALID_POWER_METER_SNAPSHOT');
  });

  it('reads 0.10.0 recordings without assigning watts to archived frames',()=>{
    const current=buildM1Timeline();
    const older=(f:SeatViewProjection)=>({...f,schema_version:'0.10.0'});
    expect(parseRecordedTimeline({...current,schema_version:'0.10.0',initial_snapshot:older(current.initial_snapshot),
      frames:current.frames.map(f=>({...f,snapshot:older(f.snapshot)}))})).toEqual(current);
  });

  it('loads recorded 0.9.0 frames while preserving their measured risk and event times',()=>{
    const current=buildM1Timeline();
    function older(frame:SeatViewProjection) {
      const t=frame['self.telemetry'];
      const {technology,...other}=t.sdi_breakdown;
      return {...frame,schema_version:'0.9.0','self.telemetry':{...t,k_tier:2,k_max_confirmed:1.1,
        sdi_breakdown:{...other,tier_tech:technology},allocation_plan:{enabled:false,cursor_index:1,items:[upgrade]}}};
    }
    const old={...current,schema_version:'0.9.0',initial_snapshot:older(current.initial_snapshot),
      frames:current.frames.map(frame=>({...frame,snapshot:older(frame.snapshot)}))};
    expect(parseRecordedTimeline(old)).toEqual(current);
  });
});
