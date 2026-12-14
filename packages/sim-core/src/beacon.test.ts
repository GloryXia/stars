import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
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

describe('peaceful 1.00c radio beacon, causal reply physics, and simultaneous_gaze milestone', () => {
  it('distinguishes automated orbital transponders from living neighbor civilizations', () => {
    const locked = createCivilization({ seed: 'beacon-echo-v1', humanReference: true, instability: false });
    expect(() => send(locked, 1, { type: 'send_beacon_ping', local_dir_vec3: [1, 0, 0] })).toThrow('OBSERVATORY_REQUIRED');

    const state = createCivilization({
      seed: 'beacon-echo-v1',
      humanReference: true,
      instability: false,
      evolution: { facilities: { observatory: 60 } },
    });

    // 1. Pinging deep:ir:1 (unmanned pre-epoch orbital collector/transponder) gives a 3D transponder_echo lock,
    //    NOT a living civilization reply and NOT simultaneous_gaze.
    const deepIr = state.observation!.sources.find(s => s.source_id === 'deep:ir:1')!;
    const irDistLy = Math.hypot(...deepIr.local_pos_vec3);

    send(state, 2, {
      type: 'send_beacon_ping',
      local_dir_vec3: deepIr.local_pos_vec3,
      message: 'Interrogating IR source',
    });
    expect(projectSeat(state)['self.telemetry'].beacon.ping_cd_rem_real_s).toBeGreaterThan(0);
    expect(() => send(state, 3, { type: 'send_beacon_ping', local_dir_vec3: [0, 1, 0] })).toThrow('BEACON_ON_COOLDOWN');

    const irRoundTripYr = 2 * irDistLy;
    const beforeIr = advanceToRealSeconds(state, (irRoundTripYr - 0.1) * 60);
    expect(beforeIr['self.telemetry'].beacon.echoes_received).toBe(0);

    const afterIr = advanceToRealSeconds(state, (irRoundTripYr + 0.2) * 60);
    expect(afterIr['self.telemetry'].beacon.echoes_received).toBe(1);
    expect(afterIr['self.telemetry'].achievements.some(a => a.id === 'simultaneous_gaze')).toBe(false);
    const irWf = afterIr['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!;
    expect(irWf).toMatchObject({
      kind: 'ranged',
      ranging_evidence: 'transponder_echo',
      echo_kind: 'transponder_echo',
    });

    // 2. Advance until active radio neighbor (neighbor:1) wavefront arrives, then reply at 1.00c -> unlocks simultaneous_gaze!
    const activeNeighbor = state.beacon!.neighbors.find(n => n.signal_id === 'neighbor:1')!;
    const civDistLy = Math.hypot(...activeNeighbor.pos_vec3);
    const firstArrivalYr = activeNeighbor.emit_start_sim_s / SIM_SECONDS_PER_YEAR + civDistLy + 1;
    const skyWithCiv = advanceToRealSeconds(state, firstArrivalYr * 60);
    expect(skyWithCiv['lightcone.wavefronts'].some(w => w.event_id === 'neighbor:1')).toBe(true);

    send(state, 4, {
      type: 'send_beacon_ping',
      local_dir_vec3: activeNeighbor.pos_vec3,
      message: 'Greetings across the light cone',
    });

    const replyArriveYr = firstArrivalYr + 2 * civDistLy;
    expect(
      advanceToRealSeconds(state, (replyArriveYr - 0.2) * 60)['self.telemetry'].achievements.some(
        a => a.id === 'simultaneous_gaze',
      ),
    ).toBe(false);

    const resumed = restoreSimulation(serializeSimulation(state));
    const afterCiv = advanceToRealSeconds(resumed, (replyArriveYr + 0.2) * 60);
    expect(afterCiv['self.telemetry'].beacon.echoes_received).toBe(2);
    expect(afterCiv['self.telemetry'].achievements.map(a => a.id)).toContain('simultaneous_gaze');
    const civWf = afterCiv['lightcone.wavefronts'].find(w => w.event_id === 'neighbor:1')!;
    expect(civWf).toMatchObject({
      kind: 'ranged',
      ranging_evidence: 'two_way_echo',
      echo_kind: 'civilization_reply',
    });
    expect(civWf.kind !== 'weak' ? civWf.ping_payload : '').toContain('Greetings across the light cone');
  });

  it('never bounces fake radio echoes off natural neutrino/gravitational-wave sources or already-extinct remnants', () => {
    const state = createCivilization({
      seed: 'beacon-silence-v1',
      humanReference: true,
      instability: false,
      hazards: false,
      evolution: { facilities: { observatory: 120 } },
    });

    // 1. Pinging natural neutrino source (`deep:nu:1`) yields cosmic silence after 2d/c
    const nuSource = state.observation!.sources.find(s => s.source_id === 'deep:nu:1')!;
    const nuDist = Math.hypot(...nuSource.local_pos_vec3);
    send(state, 1, { type: 'send_beacon_ping', local_dir_vec3: nuSource.local_pos_vec3, message: 'Hello neutrino?' });
    const afterNu = advanceToRealSeconds(state, (2 * nuDist + 1) * 60);
    expect(afterNu['self.telemetry'].beacon.echoes_received).toBe(0);
    expect(afterNu['self.telemetry'].beacon.silences_observed).toBe(1);
    expect(afterNu['self.telemetry'].achievements).toEqual([]);

    // 2. Pinging ancient laser remnant (`neighbor:3`) whose 120-yr broadcast ends before our 1.00c ping arrives also yields silence
    const remnant = state.beacon!.neighbors.find(n => n.signal_id === 'neighbor:3')!;
    const remDist = Math.hypot(...remnant.pos_vec3);
    const remWaveArriveYr = remnant.emit_start_sim_s / SIM_SECONDS_PER_YEAR + remDist + 2;
    advanceToRealSeconds(state, remWaveArriveYr * 60);

    send(state, 2, { type: 'send_beacon_ping', local_dir_vec3: remnant.pos_vec3, message: 'Anyone still there?' });
    const afterRemnant = advanceToRealSeconds(state, (remWaveArriveYr + 2 * remDist + 1) * 60);
    expect(afterRemnant['self.telemetry'].beacon.echoes_received).toBe(0);
    expect(afterRemnant['self.telemetry'].beacon.silences_observed).toBe(2);
    expect(afterRemnant['self.telemetry'].achievements.some(a => a.id === 'simultaneous_gaze')).toBe(false);
  });
});
