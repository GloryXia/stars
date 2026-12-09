import { describe, expect, it } from 'vitest';
import { advanceToRealSeconds, createCivilization, projectSeat, restoreSimulation, serializeSimulation } from './index.js';
import { interruptHomeGrid } from './evolution.js';

describe('automatic local energy allocation', () => {
  function fixture() {
    const state = createCivilization({ humanReference: true, instability: false });
    const unit = projectSeat(state)['self.telemetry'].energy_balance.generated_w;
    state.evolution.habitat!.required_w = 0.6 * unit;
    state.evolution.home_facilities.energy_storage = { count: 1, installed_t: 20 };
    return { state, unit };
  }

  it('supplies habitat first, trickle-charges storage automatically, and allocates remaining power to industry', () => {
    const { state, unit } = fixture();
    const telemetry = projectSeat(state)['self.telemetry'];
    const balance = telemetry.energy_balance;
    // Habitat takes 0.6 * unit; remaining 0.4 * unit splits 10% trickle charge (0.04) and 90% industry (0.36)
    expect(balance.habitat!.supplied_w / unit).toBeCloseTo(0.6);
    expect(balance.charging_w / unit).toBeCloseTo(0.04);
    expect(balance.production_w / unit).toBeCloseTo(0.36);
    expect(balance.unused_w).toBeCloseTo(0);
  });

  it('automatically discharges storage during main-grid repair and reports habitat deficit once reserves empty', () => {
    const { state, unit } = fixture();
    state.evolution.storage.stored = 1;
    state.evolution.home_facilities.island_power = { count: 1, installed_t: 10 };
    interruptHomeGrid(state.evolution, 0, 1);
    const copy = restoreSimulation(serializeSimulation(state));
    const atHalf = advanceToRealSeconds(state, 30)['self.telemetry'].energy_balance;
    expect(atHalf.generated_w / unit).toBeCloseTo(0.25);
    expect(atHalf.discharging_w).toBeGreaterThan(0);
    expect(atHalf.habitat!.supplied_w / unit).toBeCloseTo(0.6);

    const after = advanceToRealSeconds(state, 90)['self.telemetry'];
    expect(after).toEqual(advanceToRealSeconds(copy, 90)['self.telemetry']);
    expect(after.energy_balance.stored_wh).toBe(0);
    expect(after.energy_balance.production_w).toBe(0);
    expect(after.energy_balance.habitat!.supplied_w / unit).toBeCloseTo(0.25);
    expect(after.home_facilities.power_capacity).toBe(0);
  });
});
