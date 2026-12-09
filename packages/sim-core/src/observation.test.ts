import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization as createLiveCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  scheduleNodeReport,
  scheduleWaveSource,
  serializeSimulation,
  type SimulationState,
} from './index.js';
import { interruptHomeGrid } from './evolution.js';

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

describe('continuous all-sky observation, synchronized parallax, and multi-messenger astrometry', () => {
  it('requires Observatory >= 15t and home power to receive wavefronts, and scales SNR with Information capability', () => {
    const locked = createCivilization({ seed: 'obs-locked', humanReference: true });
    expect(projectSeat(locked)['lightcone.wavefronts']).toEqual([]);

    const tier1 = createCivilization({ seed: 'obs-t1', humanReference: true, evolution: { initial_points: 20, facilities: { observatory: 15 } } });
    const wfs1 = projectSeat(tier1)['lightcone.wavefronts'];
    expect(wfs1.length).toBeGreaterThanOrEqual(1);
    const snrBefore = wfs1[0]!.snr_current;

    acceptCommand(tier1, command(tier1, 1, { type: 'invest_capability', capability: 'information', points: 10 }));
    const snrAfter = projectSeat(tier1)['lightcone.wavefronts'][0]!.snr_current;
    expect(snrAfter).toBeGreaterThan(snrBefore);

    // Total home grid blackout with zero backup disables active wavefront reception
    interruptHomeGrid(tier1.evolution, 0, 1);
    expect(projectSeat(tier1)['lightcone.wavefronts']).toEqual([]);
  });

  it('upgrades bearing locks to 3D parallax automatically when a synchronized colony confirms, and drops back when detached', () => {
    const s = createCivilization({
      seed: 'flight-0',
      humanReference: true,
      evolution: { inputs: { k_value: 1.0 }, n_worlds: 2, facilities: { observatory: 60 }, initial_stock_t: 60 },
    });
    acceptCommand(s, command(s, 1, { type: 'dispatch_expedition', target_node_id: 'B' }));

    // Before receipt arrives at year 44, only single-station bearing lock
    expect(advanceToRealSeconds(s, 2639)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');

    // Receipt arrives at year 44 (B joined at year 40); at year 44 B's sample from year 40 arrives -> 3D parallax!
    const at44 = advanceToRealSeconds(s, 2640);
    const ir = at44['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')!;
    expect(ir).toMatchObject({ kind: 'ranged', ranging_evidence: 'parallax' });

    // Switching B to autonomous immediately stops synchronized baseline sharing -> back to 2D bearing
    acceptCommand(s, command(s, 2, { type: 'set_node_coordination', node_id: 'B', mode: 'detach_outer_node' }));
    expect(projectSeat(s)['lightcone.wavefronts'].find(w => w.event_id === 'deep:ir:1')?.kind).toBe('bearing');
  });

  it('verifies 400 ly EM dissipation, 50 ly hollow EM shell, neutrino detection at Tier 3, and 3-star GW triangulation', () => {
    const state = createCivilization({
      seed: 'multi-messenger-bench',
      humanReference: true,
      evolution: { n_worlds: 2, facilities: { observatory: 120 } },
    });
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
      source_id: 'nu:50ly', band: 'neutrino', messenger: 'neutrino',
      local_pos_vec3: [0, 0, 50], start_sim_s: 0, end_sim_s: null, pre_epoch: true,
      source_strength: 0.008, extinction_per_ly: 0, em_stealth_at_emission: 1,
    });

    expect(advanceToRealSeconds(state, 49.9 * 60)['lightcone.wavefronts'].some(w => w.event_id === 'em:shell:50ly')).toBe(false);
    const at50 = advanceToRealSeconds(state, 50 * 60)['lightcone.wavefronts'];
    expect(at50.some(w => w.event_id === 'em:400ly')).toBe(false);
    expect(at50.find(w => w.event_id === 'em:shell:50ly')?.kind).toBe('bearing');
    expect(at50.find(w => w.event_id === 'nu:50ly')).toMatchObject({ kind: 'weak', messenger_class: 'neutrino' });
    expect(advanceToRealSeconds(state, 80 * 60)['lightcone.wavefronts'].some(w => w.event_id === 'em:shell:50ly')).toBe(false);

    // 3-star non-collinear GW triangulation with synchronized stations A, B, C
    const gwNet = createCivilization({
      seed: 'gw-triangulation-v1',
      humanReference: true,
      evolution: { n_worlds: 2, facilities: { observatory: 60 } },
    });
    expect(projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')?.kind).toBe('weak');

    scheduleNodeReport(gwNet, {
      node_id: 'B', event_id: 'B:join:gw', status: 'confirmed',
      t_source_sim_s: 40 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 44 * SIM_SECONDS_PER_YEAR,
    });
    advanceToRealSeconds(gwNet, 45 * 60);
    // Only 2 stations (A, B) -> cannot triangulate GW yet
    expect(projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')?.kind).toBe('weak');

    scheduleNodeReport(gwNet, {
      node_id: 'C', event_id: 'C:join:gw', status: 'confirmed',
      t_source_sim_s: 45 * SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 49.5 * SIM_SECONDS_PER_YEAR,
    });
    advanceToRealSeconds(gwNet, 50 * 60);
    const triangulated = projectSeat(gwNet)['lightcone.wavefronts'].find(w => w.event_id === 'deep:gw:1')!;
    expect(triangulated).toMatchObject({ kind: 'ranged', messenger_class: 'gw', ranging_evidence: 'gw_triangulation' });

    const roundTrip = restoreSimulation(serializeSimulation(gwNet));
    expect(projectSeat(roundTrip)['lightcone.wavefronts']).toEqual(projectSeat(gwNet)['lightcone.wavefronts']);

    const raw = JSON.parse(serializeSimulation(gwNet));
    raw.observation.sources.push(raw.observation.sources[0]);
    expect(() => restoreSimulation(raw)).toThrow('INVALID_OBSERVATION_SNAPSHOT');
  });
});
