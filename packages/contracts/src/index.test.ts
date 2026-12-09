import { describe, expect, it } from 'vitest';
import { observationSchema, seatCommandSchema, galacticSurveySchema, DEV_CONTEXT, HUMAN_SCOPES } from './index.js';

describe('public contract boundary', () => {
  it('rejects hidden coordinates and target identifiers on 2D signals', () => {
    const bearing = {
      kind: 'bearing',
      event_id: 'signal',
      t_arrive_sim_s: 0,
      band: 'radio',
      messenger_class: 'em',
      dissipation_margin_ratio: 2,
      snr_current: 5,
      coarse_dir_vec3: [1, 0, 0],
      dir_sigma_rad: 0.1,
      local_dir_vec3: [1, 0, 0],
    };
    expect(observationSchema.safeParse(bearing).success).toBe(true);
    expect(observationSchema.safeParse({ ...bearing, local_pos_vec3: [4, 0, 0] }).success).toBe(false);
    expect(observationSchema.safeParse({ ...bearing, target_node_id: 'secret' }).success).toBe(false);
  });

  it('rejects empty targets, retired dark-forest actions and non-v7 idempotency keys', () => {
    const command = {
      ...DEV_CONTEXT,
      command_id: '019a8700-0000-7000-8000-000000000001',
      base_view_version: 0,
      principal: { kind: 'human', subject_id: 'dev', granted_scopes: HUMAN_SCOPES },
      action: { type: 'dispatch_expedition', target_node_id: 'B' },
    };
    expect(seatCommandSchema.safeParse(command).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'dispatch_expedition', target_node_id: '' } }).success).toBe(false);
    expect(seatCommandSchema.safeParse({ ...command, command_id: DEV_CONTEXT.seat_id }).success).toBe(false);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'abandon_node', node_id: 'B' } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'send_beacon_ping', local_dir_vec3: [0, 0, 0] } }).success).toBe(false);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'send_beacon_ping', local_dir_vec3: [1, 0, 0], message: 'Hello' } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'set_defense_policy', auto_deflect: true } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'set_defense_policy' } }).success).toBe(false);

    // Retired legacy actions must be rejected cleanly at schema boundary.
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'migrate_seed', destination_node_id: 'B' } }).success).toBe(false);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'set_stealth_mode', mode: 'emcon' } }).success).toBe(false);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'emit_directed_ray', ray_type: 'rkv', local_dir_vec3: [1, 0, 0] } }).success).toBe(false);
  });

  it('validates facility construction and capability investment without accepting client prices or completion times', () => {
    const command = {
      ...DEV_CONTEXT,
      command_id: '019a8700-0000-7000-8000-000000000001',
      base_view_version: 0,
      principal: { kind: 'human', subject_id: 'dev', granted_scopes: HUMAN_SCOPES },
    };
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'enqueue_construction', dimension: 'world_up' } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'enqueue_construction', dimension: 'workshop', unit_mass_t: 10 } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'enqueue_construction', dimension: 'observatory', unit_mass_t: 15 } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'remove_construction', queue_index: 0 } }).success).toBe(true);
    expect(seatCommandSchema.safeParse({ ...command, action: { type: 'invest_capability', capability: 'energy', points: 2 } }).success).toBe(true);

    for (const invalid of [
      { type: 'enqueue_construction', dimension: 'world_up', unit_mass_t: 20 },
      { type: 'enqueue_construction', dimension: 'workshop', unit_mass_t: 0 },
      { type: 'enqueue_construction', dimension: 'persist' },
      { type: 'enqueue_construction', dimension: 'workshop', finishes_sim_ms: 0 },
      { type: 'remove_construction', queue_index: 5 },
      { type: 'remove_construction', queue_index: 0.5 },
      { type: 'invest_capability', capability: 'energy', points: 0 },
      { type: 'configure_allocation_plan', enabled: true, items: [] },
    ]) {
      expect(seatCommandSchema.safeParse({ ...command, action: invalid }).success).toBe(false);
    }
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
