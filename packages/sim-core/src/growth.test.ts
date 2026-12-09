import { describe, expect, it } from 'vitest';
import type { SeatCommandEnvelope } from '@stars/contracts';
import {
  createCivilization as createLiveCivilization,
  createSimulation,
  acceptCommand,
  advanceToRealSeconds,
  projectSeat,
  fixtureCommand,
  restoreSimulation,
  serializeSimulation,
  scheduleNodeReport,
  type SimulationState,
} from './index.js';
import { YEAR_MS } from './growth.js';

// Numerical reference tests isolate growth/SDI from the competing fatal clock.
const createCivilization = (options: Parameters<typeof createLiveCivilization>[0] = {}) =>
  createLiveCivilization({ ...options, instability: false });
const telemetry = (state: SimulationState) => projectSeat(state)['self.telemetry'];
function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${id.toString().padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}

describe('seeded civilization growth', () => {
  it('samples a continuous starting position on either side of the human reference', () => {
    const base = createCivilization({ humanReference: true });
    const starts: number[] = [];
    for (let generation = 1; generation <= 256; generation++) {
      const context = { ...base.context, civ_gen: generation };
      const state = createCivilization({ context });
      const t = telemetry(state);
      const k = t.k_value!;
      expect(t.birth_k).toBe(k);
      expect(t.birth_traits).toEqual({ p_pop: 1, i_sci: 1, s_org: 1 });
      expect(state.evolution.inputs).toMatchObject({ p_pop: 1, i_sci: 1, xi: 0 });
      expect(state.evolution.stability?.s_org).toBe(1);
      expect(k).toBeGreaterThanOrEqual(0.548);
      expect(k).toBeLessThanOrEqual(0.572);
      expect(t.evo_points_avail).toBeCloseTo(0.15 * (1 + (k - 0.56) / 0.012), 12);
      starts.push(k);
      if (generation === 1) {
        expect(telemetry(createCivilization({ context }))).toEqual(t);
        advanceToRealSeconds(state, 1200);
        expect(telemetry(restoreSimulation(serializeSimulation(state))).birth_k).toBe(k);
      }
    }
    expect(new Set(starts).size).toBe(256);
    expect(Math.min(...starts)).toBeLessThan(0.554);
    expect(Math.max(...starts)).toBeGreaterThan(0.566);
    expect(starts.filter(k => Math.abs(k - 0.56) < 0.006).length).toBeGreaterThan(160);
  });

  it('starts the human reference at K=0.56 and rejects early expeditions without mutation', () => {
    const state = createCivilization({ seed: 'cold', humanReference: true });
    expect(telemetry(state)).toMatchObject({
      k_value: 0.56,
      n_worlds: 1,
      n_eff_stars: 1,
      stage: 'single_planet',
      evo_points_avail: 0,
    });
    const before = serializeSimulation(state);
    expect(() => acceptCommand(state, fixtureCommand(state.context))).toThrow('EXPEDITION_LOCKED');
    expect(serializeSimulation(state)).toBe(before);
    advanceToRealSeconds(state, 1);
    expect(telemetry(state).k_value).toBe(0.56);
    expect(telemetry(state).evo_points_avail).toBeGreaterThan(0);
  });

  it('matches the normalized fit and its integral through the historical endpoint and 1,000 years', () => {
    const state = createCivilization({
      humanReference: true,
      evolution: { growth: { seed: 'reference', stochastic: false }, inputs: { sdi_fraction: 0 } },
    });
    const samples = [
      [0, 0.0056, 0],
      [100, 0.00894562459917966, 0.685160221467146],
      [200, 0.0283114754322213, 2.24986395229878],
      [334, 0.806887631352588, 28.2740127880765],
      [335, 0.835890581499785, 29.0953044976457],
      [1000, 0.835890581499785, 584.962541195003],
    ] as const;
    for (const [year, rate, total] of samples) {
      const t = advanceToRealSeconds(state, year * 60)['self.telemetry'];
      expect(t.v_e_rate_per_sim_yr).toBeCloseTo(rate, 13);
      expect(t.evo_points_earned_total).toBeCloseTo(total, 10);
      expect(t.evo_points_avail).toBe(t.evo_points_earned_total);
    }
  });

  it('credits old output up to a fractional-year investment and carries the new rate across a restart', () => {
    const state = createCivilization({
      evolution: { initial_points: 10, inputs: { sdi_fraction: 0.2 }, growth: { seed: 'plant', stochastic: false } },
    });
    const control = restoreSimulation(serializeSimulation(state));
    const before = advanceToRealSeconds(state, 2.5 * 60)['self.telemetry'];
    for (const [i, capability] of (['energy', 'industry'] as const).entries()) {
      acceptCommand(state, command(state, 100 + i, { type: 'invest_capability', capability, points: 2.5 }));
      expect(telemetry(state).evo_points_earned_total).toBe(before.evo_points_earned_total);
    }
    const saved = restoreSimulation(serializeSimulation(state));
    const actual = advanceToRealSeconds(saved, 6.5 * 60)['self.telemetry'];
    const base = advanceToRealSeconds(control, 6.5 * 60)['self.telemetry'];
    expect(actual.point_production).toMatchObject({ local: 1.25, stability: 0.8, fluctuation: 1 });
    expect(actual.evo_points_earned_total - before.evo_points_earned_total).toBeCloseTo(
      1.25 * (base.evo_points_earned_total - before.evo_points_earned_total),
      13,
    );
    expect(actual.evo_points_avail).toBeCloseTo(5 + actual.evo_points_earned_total, 13);
    expect(actual.k_value).toBeCloseTo(base.k_value! + Math.log10(1.25) / 10, 14);
    expect(actual.energy_balance.production_w / base.energy_balance.production_w).toBeCloseTo(1.25, 12);
  });

  it('raises metered K only when installed loads actually consume extra power', () => {
    const state = createCivilization({ humanReference: true, evolution: { initial_points: 30 } });
    const baseline = telemetry(state).energy_balance.generated_w;
    expect(baseline).toBeCloseTo(10 ** (6 + 10 * 0.56), 3);
    acceptCommand(state, command(state, 1, { type: 'invest_capability', capability: 'energy', points: 10 }));
    const spare = advanceToRealSeconds(state, 10 * 60)['self.telemetry'];
    expect(spare.k_value).toBe(0.56);
    expect(spare.energy_balance.generated_w).toBeCloseTo(2 * baseline, 3);
    expect(spare.energy_balance.unused_w).toBeGreaterThan(0);

    acceptCommand(state, command(state, 2, { type: 'invest_capability', capability: 'industry', points: 10 }));
    expect(telemetry(state).k_value).toBeCloseTo((Math.log10(2 * baseline) - 6) / 10, 14);
  });

  it('preserves identical random state, ledgers and queues under polling and offline catchup', () => {
    const offline = createCivilization({ seed: 'replay-growth' });
    acceptCommand(offline, command(offline, 1, { type: 'enqueue_construction', dimension: 'observatory' }));
    acceptCommand(offline, command(offline, 2, { type: 'enqueue_construction', dimension: 'world_up' }));
    let polled = restoreSimulation(serializeSimulation(offline));
    for (let real = 37; real < 15000; real += 37) {
      advanceToRealSeconds(polled, real);
      if (real % 3700 === 0) polled = restoreSimulation(serializeSimulation(polled));
    }
    expect(advanceToRealSeconds(polled, 15000)).toEqual(advanceToRealSeconds(offline, 15000));
    expect(serializeSimulation(polled)).toBe(serializeSimulation(offline));
    expect(telemetry(polled)).toMatchObject({ n_worlds: 2, observatory_tier: 1 });
  });

  it('uses a seed-dependent, bounded stochastic trajectory whose RNG does not advance on reads', () => {
    const a = createCivilization({ seed: 'alpha' });
    const b = createCivilization({ seed: 'beta' });
    const rng = a.evolution.growth!.rng_state;
    for (const real of [0, 1, 17, 299.999]) advanceToRealSeconds(a, real);
    expect(a.evolution.growth!.rng_state).toBe(rng);
    advanceToRealSeconds(a, 300);
    expect(a.evolution.growth!.rng_state).not.toBe(rng);
    for (let real = 600; real <= 30000; real += 300) {
      const view = advanceToRealSeconds(a, real)['self.telemetry'];
      advanceToRealSeconds(b, real);
      expect(view.pi_productivity.xi_stochastic_factor).toBeGreaterThanOrEqual(Math.exp(-0.65));
      expect(view.pi_productivity.xi_stochastic_factor).toBeLessThanOrEqual(Math.exp(0.65));
      expect(view.k_value).toBeLessThanOrEqual(2);
    }
    expect(telemetry(a).evo_points_earned_total).not.toBe(telemetry(b).evo_points_earned_total);
  });

  it('keeps all hidden frontier outcomes identical until causal receipt arrives and joins synchronized network', () => {
    const states = (['success', 'no-ack', 'unavailable'] as const).map(branch => {
      const state = createCivilization({ seed: 'causal-growth', branch, evolution: { n_worlds: 2 } });
      advanceToRealSeconds(state, 30 * 60);
      acceptCommand(state, { ...fixtureCommand(state.context), base_view_version: state.view_version });
      return state;
    });
    for (const real of [30 * 60 + 240, 30 * 60 + 2400, 30 * 60 + 2639, 30 * 60 + 2639.999999]) {
      const views = states.map(state => advanceToRealSeconds(state, real));
      expect(views[0]).toEqual(views[1]);
      expect(views[0]).toEqual(views[2]);
    }
    advanceToRealSeconds(states[0]!, 30 * 60 + 2640);
    advanceToRealSeconds(states[1]!, 30 * 60 + 2640);
    expect(telemetry(states[0]!).n_eff_stars).toBe(2);
    expect(telemetry(states[1]!).n_eff_stars).toBe(1);
    expect(telemetry(states[0]!).k_value).toBe(telemetry(states[1]!).k_value);
  });

  it('keeps achieved K and earned points after a received damage report', () => {
    const state = createCivilization({ seed: 'damage', evolution: { n_worlds: 2 } });
    advanceToRealSeconds(state, 30 * 60);
    acceptCommand(state, { ...fixtureCommand(state.context), base_view_version: state.view_version });
    advanceToRealSeconds(state, (30 + 44) * 60);
    advanceToRealSeconds(state, 60000);
    const before = telemetry(state).evo_points_earned_total;
    const previousK = telemetry(state).k_value;
    scheduleNodeReport(state, {
      event_id: 'destroy-B',
      t_source_sim_s: state.t_sim_ms / 1000,
      t_arrive_sim_s: (state.t_sim_ms + 4 * YEAR_MS) / 1000,
      status: 'destroyed',
      k_drop: 0.03,
      sdi_pulse: 0.12,
    });
    advanceToRealSeconds(state, 60240);
    expect(telemetry(state).k_value).toBe(previousK);
    expect(telemetry(state).evo_points_earned_total).toBeGreaterThan(before);
    expect(() => restoreSimulation(serializeSimulation(state))).not.toThrow();
  });

  it('rejects impossible random-clock, slope and capacity snapshots', () => {
    const state = createCivilization();
    advanceToRealSeconds(state, 317);
    const raw = JSON.parse(serializeSimulation(state));
    for (const patch of [{ next_tick_sim_ms: 1 }, { worlds: 4 }, { confirmed_stars: 4 }]) {
      expect(() =>
        restoreSimulation({ ...raw, evolution: { ...raw.evolution, growth: { ...raw.evolution.growth, ...patch } } }),
      ).toThrow('INVALID_GROWTH_SNAPSHOT');
    }
    expect(createSimulation().evolution.growth).toBeNull();
  });
});
