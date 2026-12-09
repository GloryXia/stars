import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HAZARDS_CATALOG,
  DEFAULT_MECHANICS,
  DEV_CONTEXT,
  HUMAN_SCOPES,
  SIM_SECONDS_PER_YEAR,
  type HazardsRelease,
  type SeatCommandEnvelope,
} from '@stars/contracts';
import {
  acceptCommand,
  activeMechanics,
  advanceSimulation,
  createCivilization,
  projectSeat,
  triggerHazardDrill,
  withMechanicsConfig,
} from './index.js';
import { instabilityRates } from './instability.js';

const principal = { kind: 'human' as const, subject_id: 'admin-test', granted_scopes: [...HUMAN_SCOPES] };

function cmd(viewVersion: number, idSuffix: string, action: SeatCommandEnvelope['action']): SeatCommandEnvelope {
  return {
    ...DEV_CONTEXT,
    command_id: `019a8700-0000-7000-8000-${idSuffix.padStart(12, '0')}`,
    base_view_version: viewVersion,
    principal,
    action,
  };
}

describe('hot-reloadable mechanics runtime config in sim-core', () => {
  it('applies custom beacon, construction, and stability parameters and restores defaults cleanly', () => {
    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.beacon.ping_cooldown_years = 12;
    custom.stability.crisis_multiplier = 4.0;
    custom.construction.world_up_years = 15;

    withMechanicsConfig(custom, () => {
      expect(activeMechanics().beacon.ping_cooldown_years).toBe(12);
      const r = instabilityRates(0.60);
      expect(r.crisis).toBeCloseTo(4.0 * r.fatal, 10);
    });

    expect(activeMechanics()).toBe(DEFAULT_MECHANICS);
    expect(activeMechanics().beacon.ping_cooldown_years).toBe(5);
  });

  it('applies custom beacon cooldown via acceptCommand and projectSeat', () => {
    const state = createCivilization({ seed: 'mechanics-hot-test', humanReference: true });
    state.evolution.home_facilities.observatory = { count: 1, installed_t: 15 };

    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.beacon.ping_cooldown_years = 10;

    acceptCommand(
      state,
      cmd(state.view_version, '1', { type: 'send_beacon_ping', local_dir_vec3: [1, 0, 0] }),
      undefined,
      custom,
    );
    const view = projectSeat(state, undefined, custom);
    // 10 sim years = 600 real seconds
    expect(view['self.telemetry'].beacon.ping_cd_rem_real_s).toBeCloseTo(600, 5);
  });

  it('restores default mechanics even when an exception is thrown', () => {
    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.beacon.ping_cooldown_years = 99;
    expect(() =>
      withMechanicsConfig(custom, () => {
        expect(activeMechanics().beacon.ping_cooldown_years).toBe(99);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(activeMechanics().beacon.ping_cooldown_years).toBe(5);
  });

  it('applies custom hazards & post-disaster recovery config and supports manual hazard drills', () => {
    const state = createCivilization({ seed: 'hazards-config-test', humanReference: true });
    const hazardsRelease: HazardsRelease = {
      revision: 2,
      catalog: structuredClone(DEFAULT_HAZARDS_CATALOG),
    };
    hazardsRelease.catalog.recovery.base_repair_years = 6;
    hazardsRelease.catalog.recovery.repair_speed_multiplier = 2.0;
    const surge = hazardsRelease.catalog.custom_events.find(e => e.id === 'coronal_grid_surge')!;
    surge.enabled = true;
    surge.effects.repair_years = 8;
    surge.effects.parts_required_t = 0;

    // 1. Trigger custom hazard drill and check versioned bilingual edition + halved repair ETA (8 yr / 2x speed = 4 yr).
    const drill = triggerHazardDrill(state, { target: 'custom', custom_id: 'coronal_grid_surge' }, hazardsRelease);
    expect(drill.triggered).toBe('custom:coronal_grid_surge');
    const view = projectSeat(state, undefined, DEFAULT_MECHANICS, hazardsRelease);
    expect(view['self.telemetry'].home_grid.main_grid_online).toBe(false);
    expect((view['self.telemetry'].home_grid.repair_remaining_sim_s ?? 0) / SIM_SECONDS_PER_YEAR).toBeCloseTo(4, 1);
    const lastEv = view['hazards.state'].recent_events.at(-1)!;
    expect(lastEv.kind).toBe('custom_hazard');
    expect(lastEv.custom_id).toBe('coronal_grid_surge');
    expect(lastEv.edition).toMatchObject({ revision: 2, name: surge.name });

    // 2. Advance 5 simulated years -> grid finishes recovery cleanly.
    advanceSimulation(state, 5 * 60, undefined, undefined, DEFAULT_MECHANICS, hazardsRelease);
    const recovered = projectSeat(state, undefined, DEFAULT_MECHANICS, hazardsRelease);
    expect(recovered['self.telemetry'].home_grid.main_grid_online).toBe(true);

    // 3. Impact hit uses configured recovery.base_repair_years = 6 (at 2x speed = 3 yr).
    triggerHazardDrill(state, { target: 'impact_hit' }, hazardsRelease);
    const hitView = projectSeat(state, undefined, DEFAULT_MECHANICS, hazardsRelease);
    expect(hitView['self.telemetry'].home_grid.main_grid_online).toBe(false);
    expect((hitView['self.telemetry'].home_grid.repair_remaining_sim_s ?? 0) / SIM_SECONDS_PER_YEAR).toBeCloseTo(3, 1);
  });
});
