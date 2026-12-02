import { describe, expect, it } from 'vitest';
import {
  FULL_SKY_DEG2, MIN_TELESCOPE_OMEGA_DEG2, SIM_SECONDS_PER_YEAR, anglesFromDirection, type SeatCommandEnvelope,
} from '@stars/contracts';
import {
  acceptCommand, advanceToRealSeconds, createCivilization as createLiveCivilization, createSimulation,
  fixtureCommand, projectSeat, restoreSimulation, scheduleNodeReport, scheduleWaveSource, serializeSimulation,
  type SimulationState,
} from './index.js';

const createCivilization = (options: Parameters<typeof createLiveCivilization>[0] = {}) =>
  createLiveCivilization({ ...options, instability: false });

function command(state: SimulationState, id: number, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  };
}

describe('multi-messenger observation, telescope dwell, and joint astrometry', () => {
  it('enforces Obs Lv.1+, home power, and solid-angle floors without mutating rejected state', () => {
    const reference = createSimulation();
    expect(() => acceptCommand(reference, command(reference, 1, {
      type: 'orient_telescope', theta_deg: 45, phi_deg: 10, omega_deg2: 5000,
    }))).toThrow('OBSERVATION_UNAVAILABLE');

    const locked = createCivilization({ seed: 'obs-locked', humanReference: true });
    expect(projectSeat(locked)['lightcone.wavefronts']).toEqual([]);
    const beforeLocked = serializeSimulation(locked);
    expect(() => acceptCommand(locked, command(locked, 2, {
      type: 'orient_telescope', theta_deg: 45, phi_deg: 10, omega_deg2: 5000,
    }))).toThrow('TELESCOPE_LOCKED');
    expect(serializeSimulation(locked)).toBe(beforeLocked);

    const lv2 = createCivilization({ seed: 'obs-lv2', humanReference: true, evolution: { tech_levels_5: { obs: 2 } } });
    expect(() => acceptCommand(lv2, command(lv2, 3, {
      type: 'orient_telescope', theta_deg: 40, phi_deg: 20, omega_deg2: MIN_TELESCOPE_OMEGA_DEG2[2] - 0.1,
    }))).toThrow('SOLID_ANGLE_BELOW_MINIMUM');

    // Total home grid blackout disables active wavefront reception and slewing.
    const blackout = createLiveCivilization({
      seed: 'obs-blackout', humanReference: true,
      evolution: { inputs: { k_value: 0.85 }, tech_levels_5: { persist: 2, obs: 2 } },
    });
    blackout.b1a!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    blackout.instability!.fatal_remaining = 1000;
    blackout.instability!.crisis_remaining = 1000;
    advanceToRealSeconds(blackout, 100 * 60);
    expect(projectSeat(blackout)['self.telemetry'].home_grid?.main_grid_online).toBe(false);
    expect(projectSeat(blackout)['lightcone.wavefronts']).toEqual([]);
    expect(() => acceptCommand(blackout, command(blackout, 4, {
      type: 'orient_telescope', theta_deg: 40, phi_deg: 20, omega_deg2: 100,
    }))).toThrow('HOME_POWER_UNAVAILABLE');
  });

  it('upgrades a weak EM anomaly to a 2D bearing lock via dwell integration and enforces Lv.4 slew delay', () => {
    const state = createCivilization({ seed: 'dwell-upgrade', humanReference: true, evolution: { tech_levels_5: { obs: 2 } } });
    const initial = projectSeat(state)['lightcone.wavefronts'];
    expect(initial).toHaveLength(1);
    const weak = initial[0]!;
    expect(weak.kind).toBe('weak');
    expect(weak.event_id).toBe('deep:ir:1');
    expect(weak.snr_current).toBeGreaterThanOrEqual(1);
    expect(weak.snr_current).toBeLessThan(5);
    expect('local_dir_vec3' in weak).toBe(false);

    const { theta_deg, phi_deg } = anglesFromDirection(weak.coarse_dir_vec3);
    acceptCommand(state, command(state, 1, { type: 'orient_telescope', theta_deg, phi_deg, omega_deg2: 100 }));
    expect(projectSeat(state)['self.telemetry'].telescope).toMatchObject({
      omega_deg2: 100, dwell_real_s: 0, slew_rem_real_s: 0, eta_int: 0,
    });
    expect(projectSeat(state)['lightcone.wavefronts'][0]?.kind).toBe('weak');

    const afterDwell = advanceToRealSeconds(state, 30);
    expect(afterDwell['self.telemetry'].telescope!.eta_int).toBeGreaterThan(0.8);
    const locked = afterDwell['lightcone.wavefronts'][0]!;
    expect(locked.kind).toBe('bearing');
    if (locked.kind === 'bearing') {
      expect(locked.snr_current).toBeGreaterThanOrEqual(5);
      expect(locked.dir_sigma_rad).toBeLessThan(weak.dir_sigma_rad);
      expect('local_pos_vec3' in locked).toBe(false);
    }

    // Obs Lv.4 focal-rail slew > 15 deg incurs 45 real s (0.75 sim yr) delay before integration begins.
    const lv4 = createCivilization({ seed: 'lv4-slew', humanReference: true, evolution: { tech_levels_5: { obs: 4 } } });
    scheduleWaveSource(lv4, {
      source_id: 'faint:em:1', band: 'ir', messenger: 'em',
      local_pos_vec3: [0, 120, 0], start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.003, extinction_per_ly: 0, em_stealth_at_emission: 1,
    }, true);
    expect(projectSeat(lv4)['lightcone.wavefronts'][0]?.kind).toBe('weak');
    acceptCommand(lv4, command(lv4, 10, { type: 'orient_telescope', theta_deg: 90, phi_deg: 0, omega_deg2: 1 }));
    expect(projectSeat(lv4)['self.telemetry'].telescope).toMatchObject({ slew_rem_real_s: 45, eta_int: 0 });
    expect(advanceToRealSeconds(lv4, 44)['self.telemetry'].telescope?.slew_rem_real_s).toBeCloseTo(1, 8);
    expect(projectSeat(lv4)['lightcone.wavefronts'][0]?.kind).toBe('weak');
    expect(advanceToRealSeconds(lv4, 45)['self.telemetry'].telescope).toMatchObject({ slew_rem_real_s: 0, dwell_real_s: 0, eta_int: 0 });
    expect(advanceToRealSeconds(lv4, 75)['lightcone.wavefronts'][0]?.kind).toBe('bearing');
  });

  it('compares station-only, observation-sharing, and dispatch-grant branches with strict light-speed causality', () => {
    const makeBranch = () => {
      const s = createCivilization({
        seed: 'flight-0', humanReference: true,
        evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, obs: 3 } },
      });
      acceptCommand(s, command(s, 1, { type: 'dispatch_expedition', target_node_id: 'B' }));
      return s;
    };
    const onlyStation = makeBranch();
    const obsOnly = makeBranch();
    const withDispatch = makeBranch();
    const noAck = createCivilization({
      seed: 'flight-0', humanReference: true, branch: 'no-ack',
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, tech_levels_5: { persist: 2, obs: 3 } },
    });
    acceptCommand(noAck, command(noAck, 1, { type: 'dispatch_expedition', target_node_id: 'B' }));

    // Before receipt (2639 real s), all branches see identical projections and only single-station bearing lock.
    for (const realS of [240, 2400, 2639]) {
      const views = [onlyStation, obsOnly, withDispatch, noAck].map(s => advanceToRealSeconds(s, realS));
      expect(views[0]).toEqual(views[1]);
      expect(views[0]).toEqual(views[2]);
      expect(views[0]).toEqual(views[3]);
      expect(views[0]!['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');
    }

    // At 44 yr (2640 real s), B reports station completion as detached_autonomous; without access grant, still bearing.
    for (const s of [onlyStation, obsOnly, withDispatch]) advanceToRealSeconds(s, 2640);
    expect(projectSeat(onlyStation)['self.telemetry']).toMatchObject({
      controlled_node_count: 1, detached_autonomous_node_count: 1,
    });
    expect(projectSeat(onlyStation)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');

    acceptCommand(obsOnly, command(obsOnly, 2, {
      type: 'request_station_access', node_id: 'B', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 20,
    }));
    acceptCommand(withDispatch, command(withDispatch, 2, {
      type: 'request_station_access', node_id: 'B', dispatch_t: 35, share_survey: false, share_observations: true, term_years: 20,
    }));

    // Request takes 4 yr to B (48 yr) and reply + first authorized sample take 4 yr back to A (52 yr = 3120 real s).
    for (const s of [onlyStation, obsOnly, withDispatch]) advanceToRealSeconds(s, 3119.999);
    expect(projectSeat(obsOnly)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');

    for (const s of [onlyStation, obsOnly, withDispatch]) advanceToRealSeconds(s, 3120);
    expect(projectSeat(onlyStation)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');

    const obsIr = projectSeat(obsOnly)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!;
    const dispIr = projectSeat(withDispatch)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!;
    expect(obsIr).toMatchObject({ kind: 'ranged', ranging_evidence: 'parallax' });
    expect(dispIr).toEqual(obsIr);
    expect(projectSeat(obsOnly)['self.telemetry'].controlled_node_count).toBe(1);
    expect(projectSeat(obsOnly)['self.network'].station_access?.B?.dispatch).toBeUndefined();
    expect(projectSeat(withDispatch)['self.network'].station_access?.B?.dispatch?.remaining_t).toBeGreaterThan(0);

    // Grant covers B source times [48 yr, 68 yr); at A year 72 (sampleSimS = 68 yr), parallax expires back to bearing.
    advanceToRealSeconds(obsOnly, 72 * 60);
    expect(projectSeat(obsOnly)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');

    // Renewing and then receiving a destruction report revokes station observation access.
    acceptCommand(obsOnly, command(obsOnly, 3, {
      type: 'request_station_access', node_id: 'B', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 30,
    }));
    advanceToRealSeconds(obsOnly, 80 * 60);
    expect(projectSeat(obsOnly)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('ranged');
    scheduleNodeReport(obsOnly, {
      node_id: 'B', event_id: 'B:destroyed:1', status: 'destroyed',
      t_source_sim_s: 80 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 84 * SIM_SECONDS_PER_YEAR,
    });
    advanceToRealSeconds(obsOnly, 84 * 60);
    expect(projectSeat(obsOnly)['self.network'].station_access?.B?.observations).toBeUndefined();
    expect(projectSeat(obsOnly)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');
  });

  it('verifies 400 ly EM dissipation, 50 ly hollow EM shell, stealth neutrino penetration, and 3-star GW triangulation', () => {
    const state = createCivilization({
      seed: 'multi-messenger-bench', humanReference: true,
      evolution: { n_worlds: 2, tech_levels_5: { persist: 2, obs: 4 } },
    });
    // 1. 400 ly weak reference EM wave falls below F_diss even at Obs Lv.4; 2. 50 ly finite [0, 30 yr) EM hollow shell.
    scheduleWaveSource(state, {
      source_id: 'em:400ly', band: 'radio', messenger: 'em',
      local_pos_vec3: [400, 0, 0], start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.001, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
    }, true);
    scheduleWaveSource(state, {
      source_id: 'em:shell:50ly', band: 'nir_laser', messenger: 'em',
      local_pos_vec3: [0, 50, 0], start_sim_s: 0, end_sim_s: 30 * SIM_SECONDS_PER_YEAR, pre_epoch: false,
      source_strength: 0.02, extinction_per_ly: 0.0002, em_stealth_at_emission: 1,
    });
    scheduleWaveSource(state, {
      source_id: 'nu:stealth:50ly', band: 'neutrino', messenger: 'neutrino',
      local_pos_vec3: [0, 0, 50], start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.008, extinction_per_ly: 0, em_stealth_at_emission: 1e-4,
    });

    expect(advanceToRealSeconds(state, 49.9 * 60)['lightcone.wavefronts'].map(w => w.event_id)).toEqual(['nu:stealth:50ly']);
    const at50 = advanceToRealSeconds(state, 50 * 60)['lightcone.wavefronts'];
    expect(at50.some(w => w.event_id === 'em:400ly')).toBe(false);
    expect(at50.find(w => w.event_id === 'em:shell:50ly')?.kind).toBe('bearing');
    expect(at50.find(w => w.event_id === 'nu:stealth:50ly')).toMatchObject({ kind: 'weak', messenger_class: 'neutrino' });
    // At 80 yr, source shutoff at 30 yr reaches 50 ly -> inner dark cavity.
    expect(advanceToRealSeconds(state, 80 * 60)['lightcone.wavefronts'].map(w => w.event_id)).toEqual(['nu:stealth:50ly']);

    // 3-star non-collinear GW triangulation on seeded 3,000 ly Beacon Lv.4 monument.
    const gwNet = createCivilization({
      seed: 'gw-triangulation-v1', humanReference: true,
      evolution: { n_worlds: 2, tech_levels_5: { persist: 2, obs: 3 } },
    });
    expect(projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')?.kind).toBe('weak');
    gwNet.expeditions.push(
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-gw-b', target_node_id: 'B', t_launch_sim_s: 0, eta_sim_s: 40 * SIM_SECONDS_PER_YEAR, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [4, 0, 0], speed_c: 0.1, status: 'confirmed' } },
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-gw-c', target_node_id: 'C', t_launch_sim_s: 0, eta_sim_s: 45 * SIM_SECONDS_PER_YEAR, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [0, 4.5, 0], speed_c: 0.1, status: 'confirmed' } },
    );
    scheduleNodeReport(gwNet, { node_id: 'B', event_id: 'B:join:gw', status: 'confirmed', t_source_sim_s: 40 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 44 * SIM_SECONDS_PER_YEAR });
    scheduleNodeReport(gwNet, { node_id: 'C', event_id: 'C:join:gw', status: 'confirmed', t_source_sim_s: 45 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 49.5 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(gwNet, 50 * 60);
    // B and C are detached_autonomous without observation grants -> still single-station weak GW arc.
    expect(projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')?.kind).toBe('weak');

    acceptCommand(gwNet, command(gwNet, 20, { type: 'request_station_access', node_id: 'B', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 50 }));
    advanceToRealSeconds(gwNet, 58 * 60);
    // 2 stations (A, B) cannot triangulate GW -> still weak!
    expect(projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')?.kind).toBe('weak');

    acceptCommand(gwNet, command(gwNet, 21, { type: 'request_station_access', node_id: 'C', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 50 }));
    advanceToRealSeconds(gwNet, 68 * 60);
    const triangulated = projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')!;
    expect(triangulated).toMatchObject({ kind: 'ranged', messenger_class: 'gw', ranging_evidence: 'gw_triangulation' });
    // Default sample deep:gw:1 is NOT a predecessor monument, so cross_generation_echo must stay locked.
    expect(projectSeat(gwNet)['self.telemetry'].achievements?.some(a => a.id === 'cross_generation_echo')).toBe(false);

    // Triangulating a genuine predecessor GW monument DOES unlock cross_generation_echo.
    const heir = createCivilization({
      seed: 'gw-heir-v1', humanReference: true,
      evolution: { n_worlds: 2, tech_levels_5: { persist: 2, obs: 3 } },
      predecessorMonument: { pos_vec3: [1850, -920, 310], source_id: 'remnant:gw:gen-1' },
    });
    heir.expeditions.push(
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-h-b', target_node_id: 'B', t_launch_sim_s: 0, eta_sim_s: 40 * SIM_SECONDS_PER_YEAR, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [4, 0, 0], speed_c: 0.1, status: 'confirmed' } },
      { authorized: true, arrived: true, joined: true, outcome: 'success', route: { exp_id: 'exp-h-c', target_node_id: 'C', t_launch_sim_s: 0, eta_sim_s: 45 * SIM_SECONDS_PER_YEAR, origin_local_pos_vec3: [0, 0, 0], target_local_pos_vec3: [0, 4.5, 0], speed_c: 0.1, status: 'confirmed' } },
    );
    scheduleNodeReport(heir, { node_id: 'B', event_id: 'B:join:h', status: 'confirmed', t_source_sim_s: 40 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 44 * SIM_SECONDS_PER_YEAR });
    scheduleNodeReport(heir, { node_id: 'C', event_id: 'C:join:h', status: 'confirmed', t_source_sim_s: 45 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 49.5 * SIM_SECONDS_PER_YEAR });
    advanceToRealSeconds(heir, 50 * 60);
    acceptCommand(heir, command(heir, 1, { type: 'request_station_access', node_id: 'B', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 50 }));
    acceptCommand(heir, command(heir, 2, { type: 'request_station_access', node_id: 'C', dispatch_t: 0, share_survey: false, share_observations: true, term_years: 50 }));
    advanceToRealSeconds(heir, 68 * 60);
    expect(projectSeat(heir)['self.telemetry'].achievements?.some(a => a.id === 'cross_generation_echo')).toBe(true);

    const roundTrip = restoreSimulation(serializeSimulation(gwNet));
    expect(projectSeat(roundTrip)['lightcone.wavefronts']).toEqual(projectSeat(gwNet)['lightcone.wavefronts']);

    const raw = JSON.parse(serializeSimulation(gwNet));
    raw.observation.dwell_anchor_sim_ms = raw.observation.slew_ready_sim_ms + 1000;
    expect(() => restoreSimulation(raw)).toThrow('INVALID_OBSERVATION_SNAPSHOT');
    const resetSky = command(gwNet, 22, { type: 'orient_telescope', theta_deg: 0, phi_deg: 0, omega_deg2: FULL_SKY_DEG2 });
    expect(acceptCommand(gwNet, resetSky).accepted).toBe(true);
  });
});
