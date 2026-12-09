import { describe, expect, it } from 'vitest';
import { KAPPA_T, seatViewSchema, type SeatCommandEnvelope } from '@stars/contracts';
import {
  createCivilization,
  createSimulation,
  advanceToRealSeconds,
  acceptCommand,
  projectSeat,
  fixtureCommand,
  serializeSimulation,
  restoreSimulation,
  type SimulationState,
} from './index.js';
import { createInstability, instabilityRates, nextInstability, syncInstability } from './instability.js';
import { YEAR_MS } from './growth.js';

const telemetry = (state: SimulationState) => projectSeat(state)['self.telemetry'];
function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${id.toString().padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}
function advanceMs(state: SimulationState, ms: number) {
  return advanceToRealSeconds(state, (ms + 0.01) / (KAPPA_T * 1000));
}
function forceClock(state: SimulationState, kind: 'fatal' | 'crisis', years: number) {
  const h = state.instability!;
  // Ensure rate is positive before scheduling a forced clock crossing
  if (h[`${kind}_rate`] <= 0) {
    h[`${kind}_rate`] = 0.01;
  }
  h.anchor_sim_ms = state.t_sim_ms;
  h.fatal_remaining = 1000;
  h.crisis_remaining = 1000;
  h[`${kind}_remaining`] = h[`${kind}_rate`] * years;
  return nextInstability(h).time;
}

describe('civilization instability lifecycle & automatic overload safeguard', () => {
  it('keeps fatal rate strictly zero below the 38% SDI knee and preserves exposure when rates change', () => {
    expect(instabilityRates(0)).toEqual({ fatal: 0, crisis: 0 });
    expect(instabilityRates(0.25)).toEqual({ fatal: 0, crisis: 0 });
    expect(instabilityRates(0.38)).toEqual({ fatal: 0, crisis: 0 });
    expect(instabilityRates(0.60).fatal).toBeGreaterThan(0.0012);
    expect(instabilityRates(0.60).crisis).toBeGreaterThan(0);

    const h = createInstability('clock', 0, 0.60);
    h.fatal_remaining = h.fatal_rate * 4;
    h.crisis_remaining = 100;
    expect(nextInstability(h).time).toBe(4 * YEAR_MS);
    syncInstability(h, 2 * YEAR_MS, 0.20); // Drops below 38% -> fatal clock pauses cleanly at Infinity
    expect(nextInstability(h).time).toBe(Infinity);
  });

  it('applies a local crisis at high SDI without deleting earned points or active construction', () => {
    const options = { seed: 'crisis', evolution: { inputs: { k_value: 0.85 }, initial_points: 10 } };
    const state = createCivilization(options);
    const reference = createCivilization({ ...options, instability: false });
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    if (state.hazards) {
      state.hazards.impact_sim_ms = null;
      state.hazards.next_storm_sim_ms = null;
    }
    advanceToRealSeconds(state, 10 * 60);
    advanceToRealSeconds(reference, 10 * 60);

    const build = command(state, 1, { type: 'enqueue_construction', dimension: 'world_up' });
    acceptCommand(state, build);
    acceptCommand(reference, { ...build, base_view_version: reference.view_version });

    const due = forceClock(state, 'crisis', 1);
    advanceMs(state, due - 1);
    expect(telemetry(state).instability.crisis_count).toBe(0);
    advanceMs(reference, due);
    advanceMs(state, due);
    expect(telemetry(state).k_value).toBeCloseTo(telemetry(reference).k_value! - 0.012, 12);
    expect(telemetry(state).active_construction?.dimension).toBe('world_up');
    expect(telemetry(state).instability).toMatchObject({ crisis_count: 1, last_event: { kind: 'local_crisis', t_sim_s: due / 1000 } });
    expect(state.extinction.extinct).toBe(false);
    expect(() => restoreSimulation(serializeSimulation(state))).not.toThrow();
  });

  it('freezes the ledger on extinction; new commands fail while accepted retries remain idempotent', () => {
    const state = createCivilization({ seed: 'terminal', evolution: { inputs: { k_value: 0.85 }, initial_points: 10 } });
    const build = command(state, 1, { type: 'enqueue_construction', dimension: 'observatory' });
    const result = acceptCommand(state, build);
    const due = forceClock(state, 'fatal', 1);
    advanceMs(state, due);

    expect(state.extinction).toEqual({ extinct: true, cause: 'ColdWar_SelfDestruct', t_extinct_sim_s: due / 1000 });
    expect(telemetry(state)).toMatchObject({
      active_construction: null,
      build_queue: [],
      v_e_rate_per_sim_yr: 0,
      pi_productivity: { total: 0 },
    });
    expect(acceptCommand(state, build)).toEqual(result);

    const saved = serializeSimulation(state);
    for (const action of [
      { type: 'enqueue_construction', dimension: 'world_up' },
      { type: 'dispatch_expedition', target_node_id: 'B' },
      { type: 'set_node_coordination', node_id: 'B', mode: 'sync' },
    ] satisfies SeatCommandEnvelope['action'][]) {
      expect(() => acceptCommand(state, command(state, 2, action))).toThrow('CIVILIZATION_EXTINCT');
      expect(serializeSimulation(state)).toBe(saved);
    }

    const restored = restoreSimulation(saved);
    const final = telemetry(state);
    advanceToRealSeconds(restored, 120000);
    advanceToRealSeconds(state, 120000);
    expect(telemetry(state)).toEqual(final);
    expect(serializeSimulation(restored)).toBe(serializeSimulation(state));
    expect(seatViewSchema.safeParse(projectSeat(state)).success).toBe(true);
  });

  it('uses heavy planetary defense (>=45t) shield once at SDI >= 100, and auto-detaches outer nodes when auto_detach_overload is enabled', () => {
    const shielded = createCivilization({
      seed: 'shield-test',
      humanReference: true,
      hazards: false,
      evolution: { facilities: { planetary_defense: 45 } },
    });
    shielded.instability!.fatal_remaining = 1000;
    shielded.instability!.crisis_remaining = 1000;
    shielded.evolution.stability!.pulse = 1.2; // Pushes raw SDI > 100 even after 5-yr decay
    advanceToRealSeconds(shielded, 300); // Triggers 5-yr stability sample & settleInstability
    expect(shielded.extinction.extinct).toBe(false);
    expect(shielded.instability?.shield_used).toBe(true);
    expect(telemetry(shielded).instability.last_event?.kind).toBe('shield');

    // Auto-detach overload safeguard at SDI >= 80%
    const net = createCivilization({ seed: 'auto-detach', humanReference: true, hazards: false, evolution: { n_worlds: 2 } });
    net.instability!.fatal_remaining = 1000;
    net.instability!.crisis_remaining = 1000;
    advanceToRealSeconds(net, 30 * 60);
    acceptCommand(net, { ...fixtureCommand(net.context), base_view_version: net.view_version });
    advanceToRealSeconds(net, 74 * 60);
    expect(telemetry(net).controlled_node_count).toBe(2);
    net.evolution.stability!.pulse = 0.85;
    advanceToRealSeconds(net, 75 * 60);
    expect(telemetry(net).controlled_node_count).toBe(1);
    expect(telemetry(net).detached_autonomous_node_count).toBe(1);
  });

  it('rejects inconsistent rates, past-due clocks, future events and partial extinction snapshots', () => {
    const state = createCivilization({ evolution: { inputs: { k_value: 0.80 } } });
    advanceToRealSeconds(state, 317);
    const raw = JSON.parse(serializeSimulation(state));
    for (const patch of [
      { fatal_rate: 100 },
      { anchor_sim_ms: 100 * YEAR_MS },
      { last_event: { kind: 'shield', t_sim_s: 100 * YEAR_MS / 1000 } },
    ]) {
      expect(() => restoreSimulation({ ...raw, instability: { ...raw.instability, ...patch } })).toThrow('INVALID_INSTABILITY_SNAPSHOT');
    }
    expect(() =>
      restoreSimulation({ ...raw, extinction: { extinct: true, cause: 'SDI_System_Collapse', t_extinct_sim_s: 0 } }),
    ).toThrow('INVALID_EXTINCTION_SNAPSHOT');
    expect(createSimulation().instability).toBeNull();
  });
});
