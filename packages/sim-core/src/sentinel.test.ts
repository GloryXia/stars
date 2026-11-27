import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand, advanceToRealSeconds, createCivilization as createLiveCivilization, createSimulation,
  fixtureCommand, projectSeat, restoreSimulation, scheduleNodeReport, serializeSimulation, type SimulationState,
} from './index.js';

function command(
  state: SimulationState,
  id: number,
  action: SeatCommandEnvelope['action'],
  scopes = fixtureCommand(state.context).principal.granted_scopes,
): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    principal: { kind: 'human', subject_id: 'sentinel-test', granted_scopes: [...scopes] },
    action,
  };
}

describe('L1 deterministic sentinel reflex engine', () => {
  it('enforces CONFIGURE_REFLEX scope, rejects duplicate slots, and rejects M1 reference fixtures', () => {
    const reference = createSimulation();
    expect(() => acceptCommand(reference, command(reference, 1, {
      type: 'configure_sentinel_reflex', trigger_mode: 'always_armed',
    }))).toThrow('SENTINEL_UNAVAILABLE');

    const state = createLiveCivilization({ seed: 'sentinel-auth', humanReference: true });
    expect(() => acceptCommand(state, command(state, 2, {
      type: 'configure_sentinel_reflex', trigger_mode: 'always_armed',
    }, ['READ_SEAT_VIEW', 'CONTROL_SPHERE_STEALTH']))).toThrow('MISSING_SCOPE');

    expect(() => acceptCommand(state, command(state, 3, {
      type: 'configure_sentinel_reflex',
    } as SeatCommandEnvelope['action']))).toThrow('INVALID_COMMAND');

    expect(() => acceptCommand(state, command(state, 4, {
      type: 'configure_sentinel_reflex',
      rules: [
        { slot: 1, condition: 'b1_warning', action: 'deflect_b1' },
        { slot: 1, condition: 'sdi_gte_80', action: 'detach_outer_node' },
      ],
    }))).toThrow('INVALID_COMMAND');
  });

  it('arms after the 30 real s offline grace period, auto-deflects B1a once, and preserves cooldown across edits', () => {
    const state = createLiveCivilization({
      seed: 'sentinel-b1-offline', humanReference: true,
      evolution: { tech_levels_5: { obs: 1, strike: 1 } },
    });
    state.b1a!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;

    // Warning arrives at year 70 (4200 real s). Human configures offline_only reflex at year 75 (4500 real s).
    advanceToRealSeconds(state, 75 * 60);
    expect(projectSeat(state)['hazards.b1'].warning?.event_id).toBe('b1a:1');
    acceptCommand(state, command(state, 10, {
      type: 'configure_sentinel_reflex',
      trigger_mode: 'offline_only',
      rules: [{ slot: 1, condition: 'b1_warning', action: 'deflect_b1' }],
    }));

    // Human command just occurred at 4500s -> grace period keeps armed_now false through +29s.
    expect(projectSeat(state)['sentinel.reflex_rules']).toMatchObject({
      trigger_mode: 'offline_only', grace_period_real_s: 30, armed_now: false,
      active_rules: [{ slot: 1, condition: 'b1_warning', action: 'deflect_b1', cooldown_rem_real_s: 0 }],
    });
    expect(advanceToRealSeconds(state, 75 * 60 + 29)['hazards.b1'].warning?.event_id).toBe('b1a:1');

    // Exactly at +30 real s (4530s), sentinel arms and deflects the active warning once.
    const armedView = advanceToRealSeconds(state, 75 * 60 + 30);
    expect(armedView['sentinel.reflex_rules']).toMatchObject({
      armed_now: true,
      active_rules: [{ slot: 1, condition: 'b1_warning', action: 'deflect_b1', cooldown_rem_real_s: 60 }],
    });
    expect(armedView['hazards.b1']).toMatchObject({
      warning: null,
      last_outcome: { event_id: 'b1a:1', outcome: 'deflected' },
    });

    // Re-saving rules at +50s resets offline grace timer (human online) without wiping the remaining 40s slot cooldown.
    advanceToRealSeconds(state, 75 * 60 + 50);
    acceptCommand(state, command(state, 11, {
      type: 'configure_sentinel_reflex',
      rules: [
        { slot: 1, condition: 'b1_warning', action: 'deflect_b1' },
        { slot: 2, condition: 'sdi_gte_80', action: 'detach_outer_node' },
      ],
    }));
    expect(projectSeat(state)['sentinel.reflex_rules']).toMatchObject({
      armed_now: false,
      active_rules: [
        { slot: 1, condition: 'b1_warning', action: 'deflect_b1', cooldown_rem_real_s: 40 },
        { slot: 2, condition: 'sdi_gte_80', action: 'detach_outer_node', cooldown_rem_real_s: 0 },
      ],
    });
  });

  it('detaches the furthest synchronized outer star first when SDI >= 80 and matches across polling and restore', () => {
    const state = createLiveCivilization({
      seed: 'sentinel-sdi-detach', humanReference: true, instability: false,
      evolution: { n_worlds: 4, tech_levels_5: { persist: 1, strike: 4, obs: 3 } },
    });
    // Join and synchronize B (4 ly) and D (5 ly) so SDI exceeds 80%.
    state.expeditions.push(
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-b', target_node_id: 'B', t_launch_sim_s: 0, eta_sim_s: 1, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [4, 0, 0], speed_c: 0.1, status: 'confirmed' } },
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-d', target_node_id: 'D', t_launch_sim_s: 0, eta_sim_s: 1, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [4, 0, 3], speed_c: 0.1, status: 'confirmed' } },
    );
    scheduleNodeReport(state, { node_id: 'B', event_id: 'B:join', status: 'confirmed', t_source_sim_s: 0, t_arrive_sim_s: 4 * SIM_SECONDS_PER_YEAR });
    scheduleNodeReport(state, { node_id: 'D', event_id: 'D:join', status: 'confirmed', t_source_sim_s: 0, t_arrive_sim_s: 5 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(state, 5 * 60);
    acceptCommand(state, command(state, 1, { type: 'set_node_coordination', node_id: 'B', mode: 'sync' }));
    acceptCommand(state, command(state, 2, { type: 'set_node_coordination', node_id: 'D', mode: 'sync' }));
    advanceToRealSeconds(state, 25 * 60);

    expect(projectSeat(state)['self.telemetry'].controlled_node_count).toBe(3);
    expect(projectSeat(state)['self.telemetry'].sdi_total).toBeGreaterThanOrEqual(80);

    // Arm always_armed SDI reflex: should immediately detach furthest node D (5 ly) while B (4 ly) stays confirmed!
    acceptCommand(state, command(state, 3, {
      type: 'configure_sentinel_reflex',
      trigger_mode: 'always_armed',
      rules: [{ slot: 2, condition: 'sdi_gte_80', action: 'detach_outer_node' }],
    }));
    const afterFirst = projectSeat(state);
    expect(afterFirst['self.network'].nodes.find(n => n.node_id === 'D')?.last_confirmed_status).toBe('detached_autonomous');
    expect(afterFirst['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).toBe('confirmed');
    expect(afterFirst['sentinel.reflex_rules'].active_rules[0]?.cooldown_rem_real_s).toBe(60);

    const offline = restoreSimulation(serializeSimulation(state));
    let polled = restoreSimulation(serializeSimulation(state));
    for (let dt = 15; dt <= 90; dt += 15) {
      advanceToRealSeconds(polled, 25 * 60 + dt);
      if (dt === 45) polled = restoreSimulation(serializeSimulation(polled));
    }
    advanceToRealSeconds(offline, 25 * 60 + 90);
    expect(serializeSimulation(polled)).toBe(serializeSimulation(offline));
    // Once the 60s cooldown expired and SDI remained >= 80, B was also detached cleanly.
    expect(projectSeat(offline)['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).toBe('detached_autonomous');

    const tampered = JSON.parse(serializeSimulation(offline));
    tampered.sentinel.last_human_sim_ms = tampered.t_sim_ms + 1_000;
    expect(() => restoreSimulation(tampered)).toThrow('INVALID_SENTINEL_SNAPSHOT');
  });
});
