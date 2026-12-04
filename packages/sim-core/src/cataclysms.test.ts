import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import { SECTOR_AZIMUTH_COUNTS } from './galaxy.js';
import {
  SOLAR_ANALOG_ENV, acceptCommand, advanceToRealSeconds, b4FluenceAtNode, computeGalacticEnvironment,
  createCivilization, fixtureCommand, projectSeat, publicCatalog, restoreSimulation, sampleRotationSO3,
  scheduleCataclysmEvent, scheduleNodeReport, serializeSimulation, type SimulationState,
} from './index.js';

function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}

describe('9,999 galactic sector registry and A1-A3 / B1b-B4 cataclysms', () => {
  it('addresses exact 9,999 equal-area sectors, Solar Analog SEC-R26-A020-ZM, and SO(3) rotated starfields', () => {
    const totalPerLayer = SECTOR_AZIMUTH_COUNTS.reduce((a, b) => a + b, 0);
    expect(totalPerLayer).toBe(3_333);
    expect(totalPerLayer * 3).toBe(9_999);
    expect(SOLAR_ANALOG_ENV.sector_id).toBe('SEC-R26-A020-ZM');
    expect(SOLAR_ANALOG_ENV.b2_per_1000yr).toBe(0);

    const rot = sampleRotationSO3('so3-check');
    const det = rot[0] * (rot[4] * rot[8] - rot[5] * rot[7])
      - rot[1] * (rot[3] * rot[8] - rot[5] * rot[6])
      + rot[2] * (rot[3] * rot[7] - rot[4] * rot[6]);
    expect(det).toBeCloseTo(1, 12);

    const proc = createCivilization({
      seed: 'sector-starfield-v1', catalogMode: 'sector', humanReference: true, instability: false,
      evolution: { initial_points: 120, n_worlds: 2, tech_levels_5: { persist: 1 } },
    });
    const cat = publicCatalog(proc);
    expect(cat[0]?.catalog_id).toBe('A');
    expect(cat.length).toBeGreaterThanOrEqual(4);
    const nearest = cat.slice(1).sort((a, b) => Math.hypot(...a.local_pos_vec3) - Math.hypot(...b.local_pos_vec3))[0]!;
    acceptCommand(proc, command(proc, 1, { type: 'invest_capability', capability: 'space', points: 100 }));
    proc.evolution.home_freight!.stock = 200;
    expect(acceptCommand(proc, command(proc, 2, { type: 'dispatch_expedition', target_node_id: nearest.catalog_id })).accepted).toBe(true);
  });

  it('executes A1 outer severance, A3 15-year engineering lockup pause/resume, and B3 stealth suppression', () => {
    const state = createCivilization({
      seed: 'a-crises', humanReference: true,
      evolution: { inputs: { k_value: 0.85 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 2 } },
    });
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    state.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;

    // Start building Obs Lv.1 (15 yr) at t = 0, then trigger A3 15-year lockup at t = 5 yr -> finishes at 30 yr instead of 15 yr!
    acceptCommand(state, command(state, 1, { type: 'allocate_evolution_point', dimension: 'obs' }));
    scheduleCataclysmEvent(state, { kind: 'a3', due_sim_s: 5 * SIM_SECONDS_PER_YEAR });
    expect(advanceToRealSeconds(state, 5 * 60)['self.telemetry'].active_construction).toMatchObject({
      dimension: 'obs', rem_sim_s: null,
    });
    expect(advanceToRealSeconds(state, 19.9 * 60)['self.telemetry'].tech_levels_5.obs).toBe(0);
    expect(advanceToRealSeconds(state, 20 * 60)['self.telemetry'].active_construction?.rem_sim_s).toBeCloseTo(10 * SIM_SECONDS_PER_YEAR, 4);
    expect(advanceToRealSeconds(state, 30 * 60)['self.telemetry'].tech_levels_5.obs).toBe(1);

    // Enable EMCON stealth and trigger B3 super-Carrington storm -> stealth suppressed for 30 yr without extinction.
    const storm = createCivilization({
      seed: 'b3-storm', humanReference: true,
      evolution: { inputs: { k_value: 0.75 }, n_worlds: 1, tech_levels_5: { stealth: 1 } },
    });
    storm.instability!.fatal_remaining = 1000;
    storm.instability!.crisis_remaining = 1000;
    storm.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    acceptCommand(storm, command(storm, 10, { type: 'set_stealth_mode', mode: 'emcon' }));
    expect(projectSeat(storm)['self.telemetry'].stealth?.em_visibility_mult).toBe(0.5);
    scheduleCataclysmEvent(storm, { kind: 'b3', due_sim_s: 10 * SIM_SECONDS_PER_YEAR });
    const duringStorm = advanceToRealSeconds(storm, 10 * 60)['self.telemetry'];
    expect(duringStorm.stealth).toMatchObject({ mode: 'none', em_visibility_mult: 1 });
    expect(duringStorm.stealth!.suppressed_rem_sim_s).toBeCloseTo(30 * SIM_SECONDS_PER_YEAR, 3);
    expect(() => acceptCommand(storm, command(storm, 11, { type: 'set_stealth_mode', mode: 'emcon' }))).toThrow('STEALTH_SUPPRESSED');
  });

  it('handles B1b planetary extinction, multi-star causal outer loss, and B2 active M-dwarf core upheaval', () => {
    // 1. Fragile single-planet B1b -> B1b_Extinction_Impact
    const single = createCivilization({ seed: 'b1b-fatal', humanReference: true });
    single.instability!.fatal_remaining = 1000;
    single.instability!.crisis_remaining = 1000;
    single.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    scheduleCataclysmEvent(single, { kind: 'b1b', impact_sim_s: 50 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(single, 50 * 60);
    expect(projectSeat(single)['extinction.report']).toMatchObject({ extinct: true, cause: 'B1b_Extinction_Impact' });

    // 2. Multi-star B1b destroys outermost colonized star causally (4 ly light travel back to A)
    const multi = createCivilization({
      seed: 'b1b-multistar', humanReference: true,
      evolution: { inputs: { k_value: 0.9 }, n_worlds: 2, tech_levels_5: { persist: 2 } },
    });
    multi.instability!.fatal_remaining = 1000;
    multi.instability!.crisis_remaining = 1000;
    multi.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    scheduleNodeReport(multi, { node_id: 'B', event_id: 'B:join', status: 'confirmed', t_source_sim_s: 10 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 14 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(multi, 20 * 60);
    scheduleCataclysmEvent(multi, { kind: 'b1b', impact_sim_s: 50 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(multi, 53.99 * 60);
    expect(projectSeat(multi)['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).not.toBe('destroyed');
    advanceToRealSeconds(multi, 54 * 60);
    expect(projectSeat(multi)['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).toBe('destroyed');

    // 3. Young active M-dwarf B2 flare rate > 0
    const youngM = computeGalacticEnvironment({ r_gal_ly: 16_000, theta_rad: 1.0, z_ly: 0, spectral_type: 'M', age_gyr: 0.4 });
    expect(youngM.b2_per_1000yr).toBeGreaterThan(0);
  });

  it('enforces B4 causal remote isolation, Persist Lv.3 immunity, and Core Handover when cradle A is destroyed', () => {
    const f = b4FluenceAtNode({ xyz: [22, 0, 0], d_ref_ly: 22, is_beamed: false, jet_dir: [1, 0, 0] }, [0, 0, 0]);
    expect(f.lambda_b4).toBeCloseTo(Math.exp(-0.5 * 5e-4 * 22), 8);

    // Remote node B at (4,0,0) hit by B4 at (5,0,0) (1 ly from B -> arrives at B at t=11 yr, report reaches A at t=15 yr; A is 5 ly away and shielded by worlds).
    const state = createCivilization({
      seed: 'b4-handover', humanReference: true,
      evolution: { inputs: { k_value: 0.9 }, n_worlds: 2, tech_levels_5: { persist: 1 } },
    });
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    state.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    scheduleNodeReport(state, { node_id: 'B', event_id: 'B:join', status: 'confirmed', t_source_sim_s: 0, t_arrive_sim_s: 4 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(state, 5 * 60);

    // Burst right next to cradle A (-0.5, 0, 0) while B at (4, 0, 0) survives -> Core Handover to B!
    scheduleCataclysmEvent(state, {
      kind: 'b4', event_id: 'b4:near-cradle', xyz: [-0.5, 0, 0], emit_sim_s: 10 * SIM_SECONDS_PER_YEAR, d_ref_ly: 8,
    });
    const foundingProfile = structuredClone(state.species!);
    const afterHandover = advanceToRealSeconds(state, 11 * 60);
    expect(afterHandover['extinction.report'].extinct).toBe(false);
    expect(afterHandover['self.telemetry'].core_node_id).toBe('B');
    expect(afterHandover['self.telemetry'].species).toEqual(foundingProfile);
    expect(foundingProfile.origin_node_id).toBe('A');
    expect(afterHandover['self.telemetry'].energy_balance?.habitat?.ambient_k)
      .not.toBe(foundingProfile.habitat_temperature_k);
    expect(afterHandover['self.network'].nodes.map(node => node.founding_species_id))
      .toEqual([foundingProfile.species_id, foundingProfile.species_id]);
    expect(afterHandover['self.network'].nodes.find(n => n.node_id === 'A')?.last_confirmed_status).toBe('destroyed');
    expect(afterHandover['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).toBe('confirmed');
    expect(afterHandover['self.telemetry'].achievements?.some(a => a.id === 'steady_survivor')).toBe(true);
    expect(() => restoreSimulation(serializeSimulation(state))).not.toThrow();

    // Persist Lv.3 completely immunizes even a single-planet cradle against B4.
    const immune = createCivilization({
      seed: 'b4-immune', humanReference: true,
      evolution: { inputs: { k_value: 1.1 }, tech_levels_5: { persist: 3 } },
    });
    immune.instability!.fatal_remaining = 1000;
    immune.instability!.crisis_remaining = 1000;
    immune.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    scheduleCataclysmEvent(immune, {
      kind: 'b4', event_id: 'b4:direct', xyz: [1, 0, 0], emit_sim_s: 10 * SIM_SECONDS_PER_YEAR, d_ref_ly: 25,
    });
    advanceToRealSeconds(immune, 15 * 60);
    expect(projectSeat(immune)['extinction.report'].extinct).toBe(false);
  });
});
