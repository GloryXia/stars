import { describe, expect, it } from 'vitest';
import { advanceToRealSeconds, createCivilization, projectSeat, restoreSimulation, serializeSimulation } from './index.js';
import { interruptHomeGrid } from './evolution.js';

describe('local energy allocation', () => {
  function fixture() {
    const state = createCivilization({humanReference:true, instability:false});
    const unit = projectSeat(state)['self.telemetry'].local_power!.available_w;
    state.evolution.habitat!.required_w = 0.6 * unit;
    state.evolution.home_facilities!.energy_storage = {count:1, installed_t:20};
    return {state, unit};
  }

  it('reserves habitat demand before storage and production use', () => {
    const {state, unit} = fixture();
    state.evolution.storage!.charge_fraction = 1;
    const telemetry = projectSeat(state)['self.telemetry'];
    const balance = telemetry.energy_balance!;
    expect(balance.habitat!.supplied_w / unit).toBeCloseTo(0.6);
    expect(balance.charging_w / unit).toBeCloseTo(0.4);
    expect(balance.production_w).toBeCloseTo(0);
    expect(telemetry.home_facilities!.power_capacity).toBeCloseTo(0);
    expect(balance.habitat!.supplied_w + balance.charging_w).toBeCloseTo(telemetry.local_power!.used_w, 2);
  });

  it('uses reserves once and reports the habitat deficit when they run out, including after offline catch-up', () => {
    const {state, unit} = fixture();
    state.evolution.storage!.stored = 1;
    state.evolution.home_facilities!.island_power = {count:1, installed_t:10};
    interruptHomeGrid(state.evolution, 0, 1);
    const copy = restoreSimulation(serializeSimulation(state));
    const atHalf = advanceToRealSeconds(state,30)['self.telemetry'].energy_balance!;
    expect(atHalf.generated_w / unit).toBeCloseTo(0.25);
    expect(atHalf.discharging_w / unit).toBeCloseTo(1);
    expect(atHalf.production_w / unit).toBeCloseTo(0.65);
    expect(atHalf.stored_wh / atHalf.discharging_w).toBeCloseTo(0.5 * 8766);
    const after = advanceToRealSeconds(state,60)['self.telemetry'];
    expect(after).toEqual(advanceToRealSeconds(copy,60)['self.telemetry']);
    expect(after.energy_balance!.stored_wh).toBe(0);
    expect(after.energy_balance!.production_w).toBe(0);
    expect(after.energy_balance!.habitat!.supplied_w / unit).toBeCloseTo(0.25);
    expect(after.home_facilities!.power_capacity).toBe(0);
  });
});
