import { describe, expect, it } from 'vitest';
import type { SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  serializeSimulation,
  type SimulationState,
} from './index.js';

function send(state: SimulationState, id: number, action: SeatCommandEnvelope['action']) {
  return acceptCommand(state, {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  });
}

describe('peaceful 1.00c radio beacon and simultaneous_gaze milestone', () => {
  it('requires Observatory >= 15t, enforces cooldown, and resolves a 2d/c round-trip echo into a 3D ranged lock', () => {
    const locked = createCivilization({ seed: 'beacon-echo-v1', humanReference: true, instability: false });
    expect(() => send(locked, 1, { type: 'send_beacon_ping', local_dir_vec3: [1, 0, 0] })).toThrow('OBSERVATORY_REQUIRED');

    const state = createCivilization({
      seed: 'beacon-echo-v1',
      humanReference: true,
      instability: false,
      evolution: { facilities: { observatory: 30 } },
    });
    const deepIr = state.observation!.sources.find(s => s.source_id === 'deep:ir:1')!;
    const distLy = Math.hypot(...deepIr.local_pos_vec3);

    send(state, 2, {
      type: 'send_beacon_ping',
      local_dir_vec3: deepIr.local_pos_vec3,
      message: 'Greetings across the light cone',
    });

    expect(projectSeat(state)['self.telemetry'].beacon.ping_cd_rem_real_s).toBeGreaterThan(0);
    expect(() => send(state, 3, { type: 'send_beacon_ping', local_dir_vec3: [0, 1, 0] })).toThrow('BEACON_ON_COOLDOWN');

    // Before 2d/c round trip finishes, echo is still in flight
    const roundTripYears = 2 * distLy;
    const before = advanceToRealSeconds(state, (roundTripYears - 0.1) * 60);
    expect(before['self.telemetry'].beacon.echoes_received).toBe(0);
    expect(before['self.telemetry'].achievements.some(a => a.id === 'simultaneous_gaze')).toBe(false);

    // At 2d/c, echo arrives -> upgrades wavefront to ranged (two_way_echo) and unlocks simultaneous_gaze!
    const resumed = restoreSimulation(serializeSimulation(state));
    const after = advanceToRealSeconds(resumed, (roundTripYears + 0.1) * 60);
    expect(after['self.telemetry'].beacon.echoes_received).toBe(1);
    expect(after['self.telemetry'].achievements.map(a => a.id)).toContain('simultaneous_gaze');
    const echoedWf = after['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!;
    expect(echoedWf).toMatchObject({
      kind: 'ranged',
      ranging_evidence: 'two_way_echo',
      ping_payload: 'Greetings across the light cone',
    });
  });
});
