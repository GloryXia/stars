import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand, advanceToRealSeconds, createCivilization as createLiveCivilization, createSimulation,
  fixtureCommand, projectSeat, restoreSimulation, serializeSimulation, stealthHeatMultiplierAt, type SimulationState,
} from './index.js';
import { suppressStealth } from './stealth.js';

function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}

describe('stealth modes, adiabatic heat sink, and L1 auto-venting', () => {
  it('enforces stealth tech gates, hemisphere axis, and blackbody_mimic compact single-star constraints', () => {
    const ref = createSimulation();
    expect(() => acceptCommand(ref, command(ref, 1, { type: 'set_stealth_mode', mode: 'emcon' }))).toThrow('STEALTH_UNAVAILABLE');

    const locked = createLiveCivilization({ seed: 'stealth-gates', humanReference: true, instability: false });
    expect(() => acceptCommand(locked, command(locked, 2, { type: 'set_stealth_mode', mode: 'emcon' }))).toThrow('STEALTH_LOCKED');

    const overwide = createLiveCivilization({
      seed: 'mimic-wide', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 3, tech_levels_5: { persist: 2, stealth: 4 } },
    });
    expect(() => acceptCommand(overwide, command(overwide, 3, { type: 'set_stealth_mode', mode: 'blackbody_mimic' })))
      .toThrow('BLACKBODY_MIMIC_REQUIRES_COMPACT_SINGLE_STAR');

    const compact = createLiveCivilization({
      seed: 'mimic-ok', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 4, beacon: 2 } },
    });
    acceptCommand(compact, command(compact, 4, { type: 'set_stealth_mode', mode: 'hemisphere', axis_vec3: [0, 3, 4] }));
    expect(projectSeat(compact)['self.telemetry'].stealth).toMatchObject({ mode: 'hemisphere', em_visibility_mult: 0.04, axis_vec3: [0, 0.6, 0.8] });

    acceptCommand(compact, command(compact, 5, { type: 'set_stealth_mode', mode: 'blackbody_mimic' }));
    expect(projectSeat(compact)['self.telemetry'].stealth).toMatchObject({ mode: 'blackbody_mimic', em_visibility_mult: 1e-4 });
    expect(() => acceptCommand(compact, command(compact, 6, { type: 'dispatch_expedition', target_node_id: 'B' }))).toThrow('STEALTH_BLOCKS_EXPEDITION');
    expect(() => acceptCommand(compact, command(compact, 7, { type: 'emit_directed_ray', ray_type: 'ping', local_dir_vec3: [1, 0, 0] }))).toThrow('STEALTH_BLOCKS_BROADCAST');
  });

  it('fills the adiabatic heat sink in 180 sim yr, accrues +1.5 pp/yr overload if unvented, and vents in exact 44.73 sim yr', () => {
    const state = createLiveCivilization({
      seed: 'heat-sink-exact', humanReference: true,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 3 } },
    });
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    state.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;

    acceptCommand(state, command(state, 1, { type: 'set_stealth_mode', mode: 'heat_sink' }));
    expect(projectSeat(state)['self.telemetry'].stealth).toMatchObject({ mode: 'heat_sink', em_visibility_mult: 0.006, heat_sink_pct: 0 });

    // At constant unit power, 90 yr -> 50%, 180 yr -> 100% with 0 overload.
    expect(advanceToRealSeconds(state, 90 * 60)['self.telemetry'].stealth?.heat_sink_pct).toBeCloseTo(50, 8);
    const atFull = advanceToRealSeconds(state, 180 * 60)['self.telemetry'];
    expect(atFull.stealth?.heat_sink_pct).toBeCloseTo(100, 8);
    expect(atFull.sdi_breakdown.heat_overload).toBeCloseTo(0, 8);

    // Unvented branch accrues +1.5 pp/sim yr until SDI >= 100% triggers collapse.
    const unvented = restoreSimulation(serializeSimulation(state));
    const at200 = advanceToRealSeconds(unvented, 200 * 60)['self.telemetry'];
    expect(at200.sdi_breakdown.heat_overload).toBeCloseTo(30, 6);
    advanceToRealSeconds(unvented, 260 * 60);
    expect(projectSeat(unvented)['extinction.report']).toMatchObject({ extinct: true, cause: 'SDI_System_Collapse' });

    // Venting branch from 190 yr (+15 pp overload) drains in exact 44.73 sim yr and clears overload linearly to 0.
    advanceToRealSeconds(state, 190 * 60);
    expect(projectSeat(state)['self.telemetry'].sdi_breakdown.heat_overload).toBeCloseTo(15, 6);
    acceptCommand(state, command(state, 2, { type: 'set_stealth_mode', mode: 'vent_sink' }));
    const venting = projectSeat(state)['self.telemetry'].stealth!;
    expect(venting.mode).toBe('vent_sink');
    expect(venting.em_visibility_mult).toBe(5.0);
    expect(venting.heat_vent_rem_real_s / 60).toBeCloseTo(44.73, 6);

    const midVent = advanceToRealSeconds(state, (190 + 22.365) * 60)['self.telemetry'];
    expect(midVent.stealth?.heat_sink_pct).toBeCloseTo(50, 5);
    expect(advanceToRealSeconds(state, (190 + 44.73) * 60)['self.telemetry']).toMatchObject({
      stealth: { mode: 'none', heat_sink_pct: 0, heat_vent_rem_real_s: 0 },
      sdi_breakdown: { heat_overload: 0 },
    });
  });

  it('auto-switches heat_sink to vent_sink at 98% via offline L1 sentinel reflex', () => {
    const state = createLiveCivilization({
      seed: 'l1-heat-vent', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 3 } },
    });
    acceptCommand(state, command(state, 1, {
      type: 'configure_sentinel_reflex',
      trigger_mode: 'offline_only',
      rules: [{ slot: 1, condition: 'heat_sink_gte_98', action: 'vent_sink' }],
    }));
    acceptCommand(state, command(state, 2, { type: 'set_stealth_mode', mode: 'heat_sink' }));

    // 98% of 180 yr is 176.4 yr; offline sentinel triggers vent_sink automatically before 100% overload.
    expect(advanceToRealSeconds(state, 176.39 * 60)['self.telemetry'].stealth?.mode).toBe('heat_sink');
    const triggered = advanceToRealSeconds(state, 176.41 * 60)['self.telemetry'];
    expect(triggered.stealth?.mode).toBe('vent_sink');
    expect(triggered.sdi_breakdown.heat_overload).toBe(0);
    expect(advanceToRealSeconds(state, 221 * 60)['self.telemetry'].stealth).toMatchObject({ mode: 'none', heat_sink_pct: 0 });
  });

  it('keeps historical retarded-time IR multipliers immutable across >128 transitions, legacy saves, and multiple suppressions', () => {
    const state = createLiveCivilization({
      seed: 'stealth-history-immutable', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 3 } },
    });
    advanceToRealSeconds(state, 10 * 60);
    acceptCommand(state, command(state, 1, { type: 'set_stealth_mode', mode: 'heat_sink' }));
    // Apply two separate suppression windows at t = 50 yr and t = 120 yr.
    advanceToRealSeconds(state, 50 * 60);
    suppressStealth(state.stealth, state.evolution, state.t_sim_ms);
    advanceToRealSeconds(state, 120 * 60);
    suppressStealth(state.stealth, state.evolution, state.t_sim_ms);

    // Perform 140 later mode toggles (past the old 128-entry splice cap).
    for (let i = 0; i < 140; i++) {
      advanceToRealSeconds(state, (160 + i) * 60);
      acceptCommand(state, command(state, 10 + i, { type: 'set_stealth_mode', mode: i % 2 === 0 ? 'emcon' : 'none' }));
    }

    // Historical emission years seen by distant observers must remain intact.
    expect(stealthHeatMultiplierAt(state.stealth, 15, [1, 0, 0])).toEqual({ mid: 0.006, far: 0.006 });
    expect(stealthHeatMultiplierAt(state.stealth, 55, [1, 0, 0])).toEqual({ mid: 1, far: 1 });
    expect(stealthHeatMultiplierAt(state.stealth, 125, [1, 0, 0])).toEqual({ mid: 1, far: 1 });

    // Legacy snapshot with pre-existing mode and suppression (no history/windows arrays) preserves both on later actions.
    const legacy = createLiveCivilization({
      seed: 'stealth-legacy-history', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, stealth: 3 } },
    });
    advanceToRealSeconds(legacy, 10 * 60);
    legacy.stealth!.mode = 'heat_sink';
    legacy.stealth!.anchor_sim_ms = legacy.t_sim_ms;
    legacy.stealth!.suppressed_until_sim_ms = 35 * SIM_SECONDS_PER_YEAR * 1000;
    delete legacy.stealth!.history;
    delete legacy.stealth!.suppression_windows;
    advanceToRealSeconds(legacy, 40 * 60);
    acceptCommand(legacy, command(legacy, 1, { type: 'set_stealth_mode', mode: 'none' }));
    advanceToRealSeconds(legacy, 80 * 60);
    suppressStealth(legacy.stealth, legacy.evolution, legacy.t_sim_ms);
    expect(stealthHeatMultiplierAt(legacy.stealth, 20, [1, 0, 0])).toEqual({ mid: 1, far: 1 });
    expect(stealthHeatMultiplierAt(legacy.stealth, 36, [1, 0, 0])).toEqual({ mid: 0.006, far: 0.006 });
    expect(stealthHeatMultiplierAt(legacy.stealth, 45, [1, 0, 0])).toEqual({ mid: 1, far: 1 });
    expect(stealthHeatMultiplierAt(legacy.stealth, 90, [1, 0, 0])).toEqual({ mid: 1, far: 1 });
  });
});
