import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand, advanceToRealSeconds, createCivilization, createSimulation, fixtureCommand,
  nicollDysonDose, projectSeat, publicCatalog, restoreSimulation, scheduleCataclysmEvent, scheduleNodeReport, scheduleSectorInteraction,
  scheduleWaveSource, serializeSimulation, ND_BEAM_INCOHERENT_APERTURE_M, type SimulationState,
} from './index.js';
import { SOLAR_LUMINOSITY_W } from '@stars/contracts';

function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}

describe('abandon, seed migration, remote build, beacons/strikes, clutter/overlap, callbacks, and achievements', () => {
  it('supports voluntary abandon_node, remote station facility construction, and Persist Lv.4 0.25c seed migration', () => {
    const ref = createSimulation();
    expect(() => acceptCommand(ref, command(ref, 1, { type: 'abandon_node', node_id: 'B' }))).toThrow('ABANDON_UNAVAILABLE');

    const state = createCivilization({
      seed: 'flight-0', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.2 }, n_worlds: 2, tech_levels_5: { persist: 4 } },
    });
    acceptCommand(state, command(state, 1, { type: 'dispatch_expedition', target_node_id: 'B' }));
    advanceToRealSeconds(state, 44 * 60);

    // Authorize remote construction on B (8 yr round-trip -> 52 yr), wait for B to stock 20t, then build 20t remote workshop.
    acceptCommand(state, command(state, 2, {
      type: 'request_station_access', node_id: 'B', dispatch_t: 0, share_survey: false, allow_construction: true, term_years: 60,
    }));
    advanceToRealSeconds(state, 60 * 60);
    acceptCommand(state, command(state, 3, {
      type: 'allocate_evolution_point', dimension: 'workshop', node_id: 'B', unit_mass_t: 20, queue_op: 'enqueue',
    }));
    // 4 yr order + 20 yr build + 4 yr reply = 28 yr -> commissioned at year 88.
    advanceToRealSeconds(state, 88 * 60);
    expect(projectSeat(state)['self.network'].station_access?.B?.facilities).toEqual({ power_plant_t: 0, workshop_t: 20 });

    // Voluntary abandon_node on B: 4 yr outbound + 4 yr return -> B becomes seceded at year 96.
    acceptCommand(state, command(state, 4, { type: 'abandon_node', node_id: 'B' }));
    expect(advanceToRealSeconds(state, 95.9 * 60)['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).not.toBe('seceded');
    expect(advanceToRealSeconds(state, 96 * 60)['self.network'].nodes.find(n => n.node_id === 'B')?.last_confirmed_status).toBe('seceded');

    // Ghost seed migration (0.25c) to C at (0, 4.5, 0) -> 4.5 / 0.25 = 18 sim yr flight!
    acceptCommand(state, command(state, 5, { type: 'migrate_seed', destination_node_id: 'C' }));
    const inFlight = projectSeat(state)['self.telemetry'];
    expect(inFlight.n_worlds).toBe(1);
    expect(inFlight.migration?.destination_node_id).toBe('C');
    expect(inFlight.operations?.m_recoil_active).toBe(true);

    const arrived = advanceToRealSeconds(state, 114 * 60)['self.telemetry'];
    expect(arrived.core_node_id).toBe('C');
    expect(arrived.migration).toBeNull();
    expect(arrived.achievements?.some(a => a.id === 'steady_survivor')).toBe(true);
  });

  it('meters only powered intervals during windup across interruption, restart and offline catch-up', () => {
    const state = createCivilization({
      seed: 'dyson-beam-live', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.5 }, n_worlds: 2, tech_levels_5: { persist: 4, obs: 3, strike: 4 } },
    });
    const plan = {
      mass_t: 0.1, radius_au: 1, pole_lon: 0, pole_lat: 60, phase_deg: 0, layout: 'ring' as const,
      radiator_share: 0.25, temperature_k: 300, vent_lon: 0, vent_lat: 0,
    };
    acceptCommand(state, command(state, 1, { type: 'build_dyson_batch', plan }));
    advanceToRealSeconds(state, 25 * 60);
    acceptCommand(state, command(state, 2, {
      type: 'emit_directed_ray', ray_type: 'dyson_beam', local_dir_vec3: [1, 0, 0], options: { target_node_id: 'B' },
    }));
    const continuous = restoreSimulation(serializeSimulation(state));
    advanceToRealSeconds(continuous, 35 * 60);
    const fullPower = continuous.operations!.strikes[0]!.beam_power_w!;
    expect(fullPower).toBeGreaterThan(0);

    advanceToRealSeconds(state, 26 * 60);
    const preMeterSave = JSON.parse(serializeSimulation(state));
    delete preMeterSave.operations.strikes[0].charge;
    const preMeter = restoreSimulation(preMeterSave);
    advanceToRealSeconds(preMeter, 35 * 60);
    expect(preMeter.operations!.strikes[0]!.beam_power_w).toBe(fullPower);

    acceptCommand(state, command(state, 3, { type: 'decommission_dyson_batch', batch_index: 0 }));
    advanceToRealSeconds(state, 33 * 60);
    acceptCommand(state, command(state, 4, { type: 'build_dyson_batch', plan }));
    advanceToRealSeconds(state, 34 * 60);
    const online = state.evolution.swarm!.batches[1]!.online_year;
    expect(online).toBeCloseTo(33.1, 6);
    const resumed = restoreSimulation(serializeSimulation(state));
    advanceToRealSeconds(state, 35 * 60);
    for (const year of [34.1, 34.2, 34.9, 35]) advanceToRealSeconds(resumed, year * 60);
    const output = state.operations!.strikes[0]!.beam_power_w!;
    expect(output / fullPower).toBeCloseTo((1 + 35 - online) / 10, 10);
    expect(resumed.operations!.strikes[0]!.beam_power_w).toBe(output);
  });

  it('verifies Nicoll-Dyson dose closure, PING two-way echo, decoy unmasking, and induced GRB strike', () => {
    // GDD §7.3 exact Nicoll-Dyson dose benchmarks at 3,000 ly: 1e8 m spot (~2.24e16 J/m^2) vs 1e7 m spot (~2.24e18 J/m^2).
    const coarseDose = nicollDysonDose(3_000, 1e8, 5);
    expect(coarseDose.phi_recv_j_m2).toBeGreaterThan(2.2e16);
    expect(coarseDose.phi_recv_j_m2).toBeLessThan(2.3e16);
    expect(coarseDose.kill).toBe(false);
    const fineDose = nicollDysonDose(3_000, 1e7, 25);
    expect(fineDose.phi_recv_j_m2).toBeGreaterThan(2.2e18);
    expect(fineDose.kill).toBe(true);

    // Physical beam budget checks (docs/specs/DYSON-THERMODYNAMICS-AND-BEAM.md):
    // 1) Coherent 0.20 AU array at 3,000 ly with realistic 1 m/s velocity uncertainty cannot kill.
    const unguidedLead = nicollDysonDose(3_000, 1e6, 1, { vel_sigma_mps: 1.0 });
    expect(unguidedLead.r_lead_m).toBeGreaterThan(9e10);
    expect(unguidedLead.i_target_w_m2).toBeLessThan(1_000);
    expect(unguidedLead.kill).toBe(false);
    // 2) Incoherent 10 km element mirrors at 3,000 ly fail to kill even with zero velocity error.
    const incoherentFar = nicollDysonDose(3_000, 1e6, 1, { aperture_m: ND_BEAM_INCOHERENT_APERTURE_M });
    expect(incoherentFar.kill).toBe(false);
    // 3) 1% solar Dyson capture + 10 km mirrors is lethal at 4.22 ly but harmless as a weapon at 300 ly.
    const onePctPower = 0.01 * SOLAR_LUMINOSITY_W;
    expect(nicollDysonDose(4.22, 1e6, 1, { beam_power_w: onePctPower, aperture_m: ND_BEAM_INCOHERENT_APERTURE_M, vel_sigma_mps: 0.01 }).kill).toBe(true);
    expect(nicollDysonDose(300, 1e6, 1, { beam_power_w: onePctPower, aperture_m: ND_BEAM_INCOHERENT_APERTURE_M, vel_sigma_mps: 0.01 }).kill).toBe(false);

    const state = createCivilization({
      seed: 'rays-and-strikes', humanReference: true, instability: false,
      evolution: { initial_points: 30, inputs: { k_value: 1.5 }, n_worlds: 2, tech_levels_5: { persist: 3, obs: 3, beacon: 4, strike: 4 } },
    });
    expect(projectSeat(state)['self.telemetry'].operations?.monument_active).toBe(true);

    // Firing dyson_beam without an installed Dyson swarm on the core star is rejected.
    expect(() => acceptCommand(state, command(state, 99, {
      type: 'emit_directed_ray', ray_type: 'dyson_beam', local_dir_vec3: [1, 0, 0], options: { target_node_id: 'B' },
    }))).toThrow('DYSON_SWARM_REQUIRED');

    // Building a real Dyson batch enables dyson_beam; power and aperture lock only at the end of the 10-yr windup,
    // and migrating the core while the beam is in flight does not alter its emission origin distance.
    const beamSeat = createCivilization({
      seed: 'dyson-beam-live', humanReference: true, instability: false,
      evolution: { inputs: { k_value: 1.5 }, n_worlds: 2, tech_levels_5: { persist: 4, obs: 3, strike: 4 } },
    });
    beamSeat.custom_catalog = [
      ...publicCatalog(beamSeat),
      { catalog_id: 'Z', label: 'Z', local_pos_vec3: [0, -21, 0], spectral_type: 'G' },
    ];
    acceptCommand(beamSeat, command(beamSeat, 1, {
      type: 'build_dyson_batch',
      plan: {
        mass_t: 20, radius_au: 1, pole_lon: 0, pole_lat: 90, phase_deg: 0,
        layout: 'ring', radiator_share: 0.25, temperature_k: 300, vent_lon: 0, vent_lat: 0,
      },
    }));
    advanceToRealSeconds(beamSeat, 25 * 60);

    // Branch A: decommissioning the Dyson swarm during the 10-yr windup zeroes emitted beam power and prevents the kill.
    const aborted = restoreSimulation(serializeSimulation(beamSeat));
    acceptCommand(aborted, command(aborted, 2, {
      type: 'emit_directed_ray', ray_type: 'dyson_beam', local_dir_vec3: [1, 0, 0], options: { target_node_id: 'B' },
    }));
    expect(aborted.operations!.strikes[0]!.beam_fired).toBe(false);
    expect(aborted.operations!.strikes[0]!.beam_power_w).toBeUndefined();
    advanceToRealSeconds(aborted, 26 * 60);
    acceptCommand(aborted, command(aborted, 3, { type: 'decommission_dyson_batch', batch_index: 0 }));
    advanceToRealSeconds(aborted, 35 * 60);
    expect(aborted.operations!.strikes[0]!.beam_fired).toBe(true);
    expect(aborted.operations!.strikes[0]!.beam_power_w).toBe(0);
    advanceToRealSeconds(aborted, 40 * 60);
    expect(aborted.diagnostics.some(d => d.kind === 'strike_target_survived')).toBe(true);
    expect(aborted.diagnostics.some(d => d.kind === 'strike_target_destroyed')).toBe(false);

    // Branch B: keeping the swarm online locks real capture power at fire_sim_ms (t = 35 yr);
    // migrating the core to C (0, 4.5, 0) completes at t = 53 yr BEFORE arrival at Z (0, -21, 0) at t = 56 yr.
    // Settlement uses origin_pos_vec3 (21 ly -> lethal) rather than migrated core C (25.5 ly -> non-lethal).
    acceptCommand(beamSeat, command(beamSeat, 2, {
      type: 'emit_directed_ray', ray_type: 'dyson_beam', local_dir_vec3: [0, -1, 0], options: { target_node_id: 'Z' },
    }));
    advanceToRealSeconds(beamSeat, 35 * 60);
    const fired = beamSeat.operations!.strikes[0]!;
    expect(fired.beam_fired).toBe(true);
    expect(fired.beam_power_w).toBeGreaterThan(0);
    expect(fired.beam_power_w).toBeLessThan(SOLAR_LUMINOSITY_W * 0.05);
    expect(fired.aperture_m).toBe(ND_BEAM_INCOHERENT_APERTURE_M);
    expect(fired.origin_pos_vec3).toEqual([0, 0, 0]);
    expect(nicollDysonDose(21, fired.sigma_perp_m, 1.5, { beam_power_w: fired.beam_power_w, aperture_m: fired.aperture_m }).kill).toBe(true);
    expect(nicollDysonDose(25.5, fired.sigma_perp_m, 1.5, { beam_power_w: fired.beam_power_w, aperture_m: fired.aperture_m }).kill).toBe(false);
    acceptCommand(beamSeat, command(beamSeat, 3, { type: 'migrate_seed', destination_node_id: 'C' }));
    advanceToRealSeconds(beamSeat, 54 * 60);
    expect(projectSeat(beamSeat)['self.telemetry'].core_node_id).toBe('C');
    expect(beamSeat.diagnostics.some(d => d.kind === 'strike_target_destroyed')).toBe(false);
    // Legacy in-flight records had no origin. The original trip duration survives migration and restore.
    const oldSave = JSON.parse(serializeSimulation(beamSeat));
    const oldStrike = oldSave.operations.strikes[0];
    delete oldStrike.origin_host;
    delete oldStrike.origin_pos_vec3;
    delete oldStrike.fire_sim_ms;
    delete oldStrike.beam_fired;
    const legacyInFlight = restoreSimulation(oldSave);
    advanceToRealSeconds(legacyInFlight, 57 * 60);
    advanceToRealSeconds(beamSeat, 57 * 60);
    expect(beamSeat.diagnostics.some(d => d.kind === 'strike_target_destroyed')).toBe(true);
    expect(legacyInFlight.diagnostics).toEqual(beamSeat.diagnostics);
    expect(beamSeat.operations!.strikes[0]!.origin_pos_vec3).toEqual([0, 0, 0]);
    expect(restoreSimulation(serializeSimulation(beamSeat))).toEqual(beamSeat);

    // Inject a sub-light decoy source at 15 ly and boost Information so SNR * C_info >= 8 -> is_decoy_verified + fog_seeker!
    scheduleWaveSource(state, {
      source_id: 'decoy:1', band: 'radio', messenger: 'em', local_pos_vec3: [15, 0, 0],
      is_decoy: true, start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.005, extinction_per_ly: 0, em_stealth_at_emission: 1,
    });
    acceptCommand(state, command(state, 1, { type: 'invest_capability', capability: 'information', points: 10 }));
    expect(projectSeat(state)['lightcone.wavefronts'].find(w => w.event_id === 'decoy:1')).toMatchObject({
      kind: 'bearing', is_decoy_verified: true,
    });
    expect(projectSeat(state)['self.telemetry'].achievements?.some(a => a.id === 'fog_seeker')).toBe(true);

    // Send a peaceful PING along +X (hits decoy:1 at 15 ly -> echo arrives at 30 yr -> upgrades to ranged two_way_echo + simultaneous_gaze!).
    scheduleWaveSource(state, {
      source_id: 'ai:peaceful:1', band: 'ir', messenger: 'em', local_pos_vec3: [10, 0, 0],
      start_sim_s: 0, end_sim_s: null, pre_epoch: true, source_strength: 0.004, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
    });
    acceptCommand(state, command(state, 2, {
      type: 'emit_directed_ray', ray_type: 'ping', local_dir_vec3: [1, 0, 0], options: { message: 'HELLO' },
    }));
    const atEcho = advanceToRealSeconds(state, 20 * 60);
    expect(atEcho['lightcone.wavefronts'].find(w => w.event_id === 'ai:peaceful:1')).toMatchObject({
      kind: 'ranged', ranging_evidence: 'two_way_echo', ping_payload: 'HELLO',
    });
    expect(atEcho['self.telemetry'].achievements?.some(a => a.id === 'simultaneous_gaze')).toBe(true);

    // Strike Lv.4B induce_grb rejects stable stars and detonates ranged unstable progenitors!
    expect(() => acceptCommand(state, command(state, 3, {
      type: 'emit_directed_ray', ray_type: 'induce_grb', local_dir_vec3: [1, 0, 0], options: { target_node_id: 'ai:peaceful:1' },
    }))).toThrow('TARGET_NOT_UNSTABLE_PROGENITOR');

    scheduleWaveSource(state, {
      source_id: 'prog:1', band: 'ir', messenger: 'em', local_pos_vec3: [0, 12, 0],
      progenitor_unstable: true, start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.006, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
    });
    acceptCommand(state, command(state, 4, { type: 'emit_directed_ray', ray_type: 'ping', local_dir_vec3: [0, 1, 0] }));
    advanceToRealSeconds(state, 44 * 60);
    expect(projectSeat(state)['lightcone.wavefronts'].find(w => w.event_id === 'prog:1')?.kind).toBe('ranged');
    acceptCommand(state, command(state, 5, {
      type: 'emit_directed_ray', ray_type: 'induce_grb', local_dir_vec3: [0, 1, 0], options: { target_node_id: 'prog:1' },
    }));
    // 5 yr windup + 12 yr light travel -> arrives at target at 61 yr, shock wave returns 12 yr later at 73 yr!
    advanceToRealSeconds(state, 74 * 60);
    expect(projectSeat(state)['lightcone.wavefronts'].some(w => w.band === 'xray_shock')).toBe(true);
  });

  it('models causal host EM clutter, shell_lurker, node overlap, berserker containment, and posthumous callbacks', () => {
    const state = createCivilization({
      seed: 'clutter-overlap-berserker', humanReference: true,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, obs: 3, stealth: 2 } },
    });
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    state.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;

    // Clutter shell arrives at t = 10 yr (clutter x10): degrades EM SNR while leaving neutrino SNR untouched!
    const emBefore = projectSeat(state)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!.snr_current;
    const nuBefore = projectSeat(state)['lightcone.wavefronts'].find(w => w.event_id === 'deep:nu:1')!.snr_current;
    scheduleSectorInteraction(state, { kind: 'clutter', shell_id: 'host:1', arrive_sim_s: 10 * SIM_SECONDS_PER_YEAR, end_sim_s: 60 * SIM_SECONDS_PER_YEAR, clutter_ratio_delta: 9 });
    acceptCommand(state, command(state, 1, { type: 'set_stealth_mode', mode: 'hemisphere', axis_vec3: [1, 0, 0] }));
    const at10 = advanceToRealSeconds(state, 10 * 60);
    expect(at10['self.telemetry'].local_clutter_noise_ratio).toBe(10);
    expect(at10['lightcone.wavefronts'].find(w => w.event_id === 'deep:nu:1')?.snr_current).toBeCloseTo(nuBefore, 10);
    expect(at10['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')).toBeUndefined();
    expect(emBefore).toBeGreaterThan(5);
    // Lurking cloaked inside clutter for 20 sim yr unlocks shell_lurker!
    expect(advanceToRealSeconds(state, 31 * 60)['self.telemetry'].achievements?.some(a => a.id === 'shell_lurker')).toBe(true);

    // Contested node overlap accrues +2% * fraction per 10 yr only after causal arrival; berserker threat contained by detaching outer node!
    scheduleNodeReport(state, { node_id: 'B', event_id: 'B:join', status: 'confirmed', t_source_sim_s: 31 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 35 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(state, 36 * 60);
    acceptCommand(state, command(state, 2, { type: 'set_node_coordination', node_id: 'B', mode: 'sync' }));
    advanceToRealSeconds(state, 45 * 60);
    scheduleSectorInteraction(state, { kind: 'overlap', node_id: 'B', arrive_sim_s: 50 * SIM_SECONDS_PER_YEAR, contested_fraction: 1 });
    expect(advanceToRealSeconds(state, 61 * 60)['self.telemetry'].sdi_breakdown.overlap_arrived).toBe(2);

    scheduleSectorInteraction(state, { kind: 'berserker_threat', threat_id: 'ber:1', infected_node_id: 'B', spread_due_sim_s: 70 * SIM_SECONDS_PER_YEAR });
    acceptCommand(state, command(state, 3, { type: 'set_node_coordination', node_id: 'B', mode: 'detach_outer_node' }));
    const contained = advanceToRealSeconds(state, 71 * 60);
    expect(contained['extinction.report'].extinct).toBe(false);
    expect(contained['self.telemetry'].instability.last_event?.kind).toBe('berserker_contained');

    // Posthumous light-cone callback: civilization with Obs Lv.2 that dies before any lock receives sanitized callback when coeval wave arrives!
    const doomed = createCivilization({
      seed: 'posthumous-cb', humanReference: true,
      evolution: { inputs: { k_value: 0.8 }, n_worlds: 1, tech_levels_5: { persist: 1, obs: 2 } },
    });
    doomed.instability!.fatal_remaining = 1000;
    doomed.instability!.crisis_remaining = 1000;
    doomed.b1a!.impact_sim_ms = 5000 * SIM_SECONDS_PER_YEAR * 1000;
    // Replace pre-epoch sources so first_lock_sim_ms stays null while alive, and schedule a coeval emitter at 40 ly (emitted at t = 5 yr -> arrives at 45 yr).
    scheduleWaveSource(doomed, {
      source_id: 'coeval:laser:1', band: 'nir_laser', messenger: 'em', local_pos_vec3: [40, 0, 0],
      start_sim_s: 5 * SIM_SECONDS_PER_YEAR, end_sim_s: 100 * SIM_SECONDS_PER_YEAR, pre_epoch: false,
      source_strength: 0.5, extinction_per_ly: 0.0005, em_stealth_at_emission: 1,
    }, true);
    doomed.operations!.first_lock_sim_ms = null;
    scheduleCataclysmEvent(doomed, { kind: 'b4', event_id: 'b4:doom', xyz: [0.5, 0, 0], emit_sim_s: 10 * SIM_SECONDS_PER_YEAR, d_ref_ly: 25 });
    advanceToRealSeconds(doomed, 11 * 60);
    expect(projectSeat(doomed)['extinction.report'].extinct).toBe(true);
    expect(projectSeat(doomed)['extinction.report'].posthumous_callbacks).toEqual([]);

    const afterWave = advanceToRealSeconds(doomed, 46 * 60)['extinction.report'];
    expect(afterWave.posthumous_callbacks).toHaveLength(1);
    expect(afterWave.posthumous_callbacks[0]).toMatchObject({
      event_id: 'coeval:laser:1', band: 'nir_laser', messenger_class: 'em', coeval: true,
    });
    expect('local_pos_vec3' in afterWave.posthumous_callbacks[0]!).toBe(false);
    expect(() => restoreSimulation(serializeSimulation(doomed))).not.toThrow();
  });
});
