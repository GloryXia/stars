import { describe, expect, it } from 'vitest';
import type { SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization as createLiveCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  serializeSimulation,
  type SimulationState,
} from './index.js';
import { YEAR_MS } from './growth.js';

// Numerical reference tests isolate growth/SDI from the competing fatal clock.
const createCivilization = (options: Parameters<typeof createLiveCivilization>[0] = {}) =>
  createLiveCivilization({ ...options, instability: false, humanReference: true });
const view = (state: SimulationState) => projectSeat(state)['self.telemetry'];
function submit(state: SimulationState, id: number, action: SeatCommandEnvelope['action']) {
  return acceptCommand(state, {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${id.toString().padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  });
}

describe('causal, sampled civilization stability', () => {
  it('starts with 14% population pressure and damps production while metered power stays constant', () => {
    const dynamic = createCivilization({ evolution: { growth: { seed: 'neutral', stochastic: false } } });
    const fixed = createCivilization({ evolution: { growth: { seed: 'neutral', stochastic: false }, inputs: { sdi_fraction: 0 } } });
    expect(view(dynamic).r_sync_ly).toBeCloseTo(3.2, 12);
    expect(view(dynamic).sdi_total).toBeCloseTo(14, 12);
    expect(view(dynamic).sdi_raw).toBeCloseTo(14, 12);
    expect(view(dynamic).sdi_breakdown.involution).toBeCloseTo(14, 12);
    expect(view(dynamic).sdi_breakdown.concentration).toBe(0);
    expect(view(dynamic).sdi_breakdown.lag).toBe(0);
    expect(view(dynamic).pi_productivity.total).toBeCloseTo(0.86, 12);
    expect(view(dynamic).v_e_rate_per_sim_yr / view(fixed).v_e_rate_per_sim_yr).toBeCloseTo(0.86, 12);
    advanceToRealSeconds(dynamic, 60);
    advanceToRealSeconds(fixed, 60);
    expect(view(dynamic).k_value).toBe(0.56);
    expect(view(dynamic).evo_points_avail).toBeLessThan(view(fixed).evo_points_avail);
  });

  it('relieves single-planet concentration when the second world finishes', () => {
    const state = createCivilization({ evolution: { inputs: { k_value: 0.80 }, growth: { seed: 'world', stochastic: false } } });
    // Advance 10 yr so single stock reaches 20t for world_up
    advanceToRealSeconds(state, 10 * 60);
    expect(view(state).sdi_breakdown.concentration).toBeGreaterThan(30);
    submit(state, 1, { type: 'enqueue_construction', dimension: 'world_up' });
    advanceToRealSeconds(state, 40 * 60 - 0.001);
    expect(view(state).sdi_breakdown.concentration).toBeGreaterThan(30);
    advanceToRealSeconds(state, 40 * 60 + 0.01);
    expect(view(state)).toMatchObject({ n_worlds: 2, cradle_span_ly: 0.05, sdi_breakdown: { concentration: 2 } });
    expect(view(state).sdi_total).toBeLessThan(15);
  });

  it('expands synchronization radius with Organization investment and Observatory installations', () => {
    const state = createCivilization({ evolution: { initial_points: 10 } });
    expect(view(state).r_sync_ly).toBeCloseTo(3.2, 12);
    submit(state, 1, { type: 'invest_capability', capability: 'organization', points: 5 });
    expect(view(state).r_sync_ly).toBeCloseTo(6.4, 12);
  });

  it('uses analytic lag memory after receipt and decays it after switching to autonomous', () => {
    const state = createCivilization({ evolution: { n_worlds: 2 } });
    advanceToRealSeconds(state, 30 * 60);
    acceptCommand(state, { ...fixtureCommand(state.context), base_view_version: state.view_version });
    advanceToRealSeconds(state, (30 + 44) * 60); // Receipt arrives at year 74; B joins synchronized by default
    expect(view(state).active_sync_span_ly).toBe(4);

    // Advance 16 years to year 90 (an exact 5-yr SDI sample tick)
    advanceToRealSeconds(state, 90 * 60);
    const before = view(state);
    expect(before.sdi_breakdown.lag_strain_u).toBeGreaterThan(0);

    submit(state, 2, { type: 'set_node_coordination', node_id: 'B', mode: 'detach_outer_node' });
    expect(view(state).active_sync_span_ly).toBe(0.05);
    advanceToRealSeconds(state, 105 * 60); // 15 years = 1 e-folding decay
    expect(view(state).sdi_breakdown.lag_strain_u).toBeCloseTo(before.sdi_breakdown.lag_strain_u / Math.E, 10);
  });

  it('does not resample on reads or commands that leave stability inputs unchanged', () => {
    const state = createCivilization({ evolution: { n_worlds: 2 } });
    advanceToRealSeconds(state, 30 * 60);
    const risk = structuredClone(state.evolution.stability);
    const rng = state.evolution.growth!.rng_state;
    submit(state, 1, { type: 'dispatch_expedition', target_node_id: 'B' });
    for (let i = 0; i < 10; i++) projectSeat(state);
    expect(state.evolution.stability).toEqual(risk);
    expect(state.evolution.growth!.rng_state).toBe(rng);
  });

  it('rejects corrupt sampled clocks and topology targets', () => {
    const state = createCivilization();
    advanceToRealSeconds(state, 317);
    const raw = JSON.parse(serializeSimulation(state));
    for (const patch of [{ sampled_sim_ms: 6 * YEAR_MS }, { sampled_k: 0.8 }, { lag_target: 4 }, { source_signature: 'wrong' }]) {
      expect(() =>
        restoreSimulation({ ...raw, evolution: { ...raw.evolution, stability: { ...raw.evolution.stability, ...patch } } }),
      ).toThrow('INVALID_STABILITY_SNAPSHOT');
    }
  });
});
