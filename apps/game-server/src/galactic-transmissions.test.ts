import { describe, expect, it } from 'vitest';
import { INSTRUMENT_REFERENCE_T, KAPPA_T, SIM_SECONDS_PER_YEAR } from '@stars/contracts';
import {
  advanceSimulation,
  applyRotation,
  computeGalacticEnvironment,
  createCivilization,
  projectSeat,
  sampleRotationSO3,
} from '@stars/sim-core';
import {
  buildEpitaphTransmission,
  buildPingTransmission,
  materializePeerWaveSources,
  type GalacticTransmissionRecord,
} from './galactic-transmissions.js';

const EPOCH_ID = '00000000-0000-4000-8000-000000000001';
const SEAT_A = '00000000-0000-4000-8000-0000000000a1';
const SEAT_B = '00000000-0000-4000-8000-0000000000b2';

function makeTwoSeats(distLy = 20) {
  const envA = computeGalacticEnvironment({
    r_gal_ly: 26_000,
    theta_rad: 0,
    z_ly: 0,
    spectral_type: 'G',
    age_gyr: 4.5,
  });
  const envB = computeGalacticEnvironment({
    r_gal_ly: 26_000 + distLy,
    theta_rad: 0,
    z_ly: 0,
    spectral_type: 'K',
    age_gyr: 5.0,
  });
  const seatA = createCivilization({
    context: { epoch_id: EPOCH_ID, seat_id: SEAT_A, civ_gen: 1 },
    seed: 'peer-seat-a-v1',
    environment: envA,
    catalogMode: 'sector',
    hazards: false,
    instability: false,
  });
  const seatB = createCivilization({
    context: { epoch_id: EPOCH_ID, seat_id: SEAT_B, civ_gen: 1 },
    seed: 'peer-seat-b-v1',
    environment: envB,
    catalogMode: 'sector',
    hazards: false,
    instability: false,
  });
  // Equip both civilizations with Lv.1 Observatory so they can transmit and receive.
  seatA.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T;
  seatB.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T;
  return { seatA, seatB };
}

describe('Cross-player galactic transmissions (light-speed pings & extinct epitaphs)', () => {
  it('delivers directional light-speed pings and two-way replies across distinct SO(3) frames with causal delay', () => {
    const { seatA, seatB } = makeTwoSeats(20);
    const anchorMs = 1_700_000_000_000;

    // Seat A aims directly at Seat B (+X in galactic frame -> rotated into A's local frame)
    const dirAToBLocal = applyRotation(sampleRotationSO3(seatA.evolution.growth!.seed), [1, 0, 0]);
    const pingA = buildPingTransmission(seatA, anchorMs, dirAToBLocal, 'HELLO FROM SEAT A')!;
    expect(pingA).toBeDefined();
    expect(pingA.sender_tag).not.toContain(SEAT_A);

    // Seat B ingests the transmission record
    seatB.beacon!.peer_sources = materializePeerWaveSources(seatB, anchorMs, [pingA]);

    // Before 20 sim yr (19 sim yr = 19 real minutes): light has NOT arrived yet
    advanceSimulation(seatB, (19 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    expect(projectSeat(seatB)['lightcone.wavefronts'].some(w => w.peer_signal?.kind === 'ping')).toBe(false);

    // After 21 sim yr: light has arrived at Seat B
    advanceSimulation(seatB, (21 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    const receivedAtB = projectSeat(seatB)['lightcone.wavefronts'].find(w => w.peer_signal?.kind === 'ping');
    expect(receivedAtB).toBeDefined();
    expect(receivedAtB!.kind).not.toBe('weak');
    expect(receivedAtB!.peer_signal).toMatchObject({
      kind: 'ping',
      sender_tag: pingA.sender_tag,
      message: 'HELLO FROM SEAT A',
    });

    // Seat B replies directly along the received bearing vector!
    const replyDirB = receivedAtB!.kind === 'weak' ? receivedAtB!.coarse_dir_vec3 : receivedAtB!.local_dir_vec3;
    const pingB = buildPingTransmission(seatB, anchorMs, replyDirB, 'REPLY FROM SEAT B')!;
    seatA.beacon!.peer_sources = materializePeerWaveSources(seatA, anchorMs, [pingB]);

    // At t = 40 sim yr (only 19 yr after B replied at t = 21 yr): reply has not reached A yet
    advanceSimulation(seatA, (40 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    expect(projectSeat(seatA)['lightcone.wavefronts'].some(w => w.peer_signal?.message === 'REPLY FROM SEAT B')).toBe(false);

    // At t = 42 sim yr (21 yr after B replied): A receives B's reply!
    advanceSimulation(seatA, (42 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    const receivedAtA = projectSeat(seatA)['lightcone.wavefronts'].find(w => w.peer_signal?.kind === 'ping');
    expect(receivedAtA).toBeDefined();
    expect(receivedAtA!.peer_signal?.message).toBe('REPLY FROM SEAT B');
  });

  it('does not illuminate a receiver outside the ±8° directional ping beam cone', () => {
    const { seatA, seatB } = makeTwoSeats(20);
    const anchorMs = 1_700_000_000_000;

    // Aim 30° off-axis from Seat B in galactic frame
    const offAxisGal: [number, number, number] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0];
    const dirLocal = applyRotation(sampleRotationSO3(seatA.evolution.growth!.seed), offAxisGal);
    const pingOffAxis = buildPingTransmission(seatA, anchorMs, dirLocal, 'OFF-AXIS PING')!;

    const sources = materializePeerWaveSources(seatB, anchorMs, [pingOffAxis]);
    expect(sources).toEqual([]);
  });

  it('broadcasts omnidirectional extinct civilization epitaphs receivable after light travel time', () => {
    const { seatA, seatB } = makeTwoSeats(15);
    const anchorMs = 1_700_000_000_000;

    // Simulate Seat A going extinct at t = 10 sim yr
    advanceSimulation(seatA, (10 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    seatA.extinction = {
      extinct: true,
      cause: 'Asteroid_Impact',
      t_extinct_sim_s: 10 * SIM_SECONDS_PER_YEAR,
    };

    const epitaph: GalacticTransmissionRecord = buildEpitaphTransmission(seatA, anchorMs)!;
    expect(epitaph.kind).toBe('epitaph');
    expect(epitaph.dir_gal_vec3).toBeNull();
    expect(epitaph.extinction_cause).toBe('Asteroid_Impact');
    expect(epitaph.lifespan_sim_yr).toBeCloseTo(10, 5);

    seatB.beacon!.peer_sources = materializePeerWaveSources(seatB, anchorMs, [epitaph]);

    // Emitted at t=10 yr, distance 15 ly -> arrives at t=25 yr
    advanceSimulation(seatB, (24 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    expect(projectSeat(seatB)['lightcone.wavefronts'].some(w => w.peer_signal?.kind === 'epitaph')).toBe(false);

    advanceSimulation(seatB, (26 * SIM_SECONDS_PER_YEAR) / KAPPA_T);
    const remnant = projectSeat(seatB)['lightcone.wavefronts'].find(w => w.peer_signal?.kind === 'epitaph');
    expect(remnant).toBeDefined();
    expect(remnant!.peer_signal).toMatchObject({
      kind: 'epitaph',
      sender_tag: epitaph.sender_tag,
      extinction_cause: 'Asteroid_Impact',
    });
    expect(remnant!.peer_signal?.lifespan_sim_yr).toBeCloseTo(10, 5);
  });
});
