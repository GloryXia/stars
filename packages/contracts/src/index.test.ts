import { describe, expect, it } from 'vitest';
import { observationSchema, seatCommandSchema, galacticSurveySchema, DEV_CONTEXT, HUMAN_SCOPES } from './index.js';
describe('public contract boundary', () => {
  it('rejects hidden coordinates and target identifiers on 2D signals', () => {
    const bearing = {kind:'bearing',event_id:'signal',t_arrive_sim_s:0,band:'radio',messenger_class:'em',dissipation_margin_ratio:2,snr_current:5,coarse_dir_vec3:[1,0,0],dir_sigma_rad:0.1,local_dir_vec3:[1,0,0]};
    expect(observationSchema.safeParse(bearing).success).toBe(true);
    expect(observationSchema.safeParse({...bearing,local_pos_vec3:[4,0,0]}).success).toBe(false);
    expect(observationSchema.safeParse({...bearing,target_node_id:'secret'}).success).toBe(false);
  });
  it('rejects empty targets, unsupported actions and non-v7 idempotency keys', () => {
    const command = {...DEV_CONTEXT,command_id:'019a8700-0000-7000-8000-000000000001',base_view_version:0,principal:{kind:'human',subject_id:'dev',granted_scopes:HUMAN_SCOPES},action:{type:'dispatch_expedition',target_node_id:'B'}};
    expect(seatCommandSchema.safeParse(command).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{type:'dispatch_expedition',target_node_id:''}}).success).toBe(false);
    expect(seatCommandSchema.safeParse({...command,command_id:DEV_CONTEXT.seat_id}).success).toBe(false);
    expect(seatCommandSchema.safeParse({...command,action:{type:'migrate_seed'}}).success).toBe(false);
    expect(seatCommandSchema.safeParse({...command,action:{type:'migrate_seed',destination_node_id:'B'}}).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{type:'abandon_node',node_id:'B'}}).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{type:'set_stealth_mode',mode:'hemisphere'}}).success).toBe(false);
    expect(seatCommandSchema.safeParse({...command,action:{type:'set_stealth_mode',mode:'hemisphere',axis_vec3:[1,0,0]}}).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{type:'emit_directed_ray',ray_type:'ping',local_dir_vec3:[0,0,0]}}).success).toBe(false);
    expect(seatCommandSchema.safeParse({...command,action:{type:'emit_directed_ray',ray_type:'ping',local_dir_vec3:[1,0,0]}}).success).toBe(true);
  });
  it('validates construction operations without accepting client prices or completion times',()=>{
    const command={...DEV_CONTEXT,command_id:'019a8700-0000-7000-8000-000000000001',base_view_version:0,principal:{kind:'human',subject_id:'dev',granted_scopes:HUMAN_SCOPES}};
    const action={type:'allocate_evolution_point',dimension:'persist'};
    expect(seatCommandSchema.safeParse({...command,action}).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{...action,dimension:'workshop',unit_mass_t:3.5}}).success).toBe(true);
    expect(seatCommandSchema.safeParse({...command,action:{...action,queue_op:'remove_at',queue_index:0}}).success).toBe(true);
    for (const invalid of [
      {...action,queue_op:'remove_at'}, {...action,queue_index:0},
      {...action,unit_mass_t:1}, {...action,dimension:'workshop',unit_mass_t:0},
      {...action,dimension:'power_plant',unit_mass_t:1,queue_op:'remove_at',queue_index:0},
      {type:'configure_allocation_plan',enabled:true,items:[{dimension:'workshop',unit_mass_t:1,target_level:4}]},
      {...action,queue_op:'remove_at',queue_index:5}, {...action,queue_op:'remove_at',queue_index:0.5},
      {...action,dimension:'unknown'}, {...action,price:0}, {...action,target_level:4}, {...action,finishes_sim_ms:0},
    ]) expect(seatCommandSchema.safeParse({...command,action:invalid}).success).toBe(false);
  });
  it('enforces public-only fields on galactic background screening candidates', () => {
    const valid = {
      obs_level: 3,
      survey_radius_ly: 2400,
      sectors_in_range: 23,
      screened_stars_est: 59_600_000,
      narrow_fov_min_deg2: 0.4125,
      candidates: [
        {
          catalog_id: 'GS-L-121_519_1-0',
          label: 'GS-L-121_519_1-0 · K',
          spectral_type: 'K',
          distance_ly: 18.4,
          sector_id: 'SEC-R26-A020-ZM',
          tier: 'local',
          clue: 'transit_candidate',
        },
      ],
    };
    expect(galacticSurveySchema.safeParse(valid).success).toBe(true);
    expect(
      galacticSurveySchema.safeParse({
        ...valid,
        candidates: [{ ...valid.candidates[0]!, nature: 'biosphere_candidate' }],
      }).success,
    ).toBe(false);
    expect(
      galacticSurveySchema.safeParse({
        ...valid,
        candidates: [{ ...valid.candidates[0]!, oxygen_height_km: 30 }],
      }).success,
    ).toBe(false);
  });
});
