import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS, DEV_CONTEXT, HUMAN_SCOPES, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  activeMechanics,
  createCivilization,
  evaluateStealth,
  projectSeat,
  withMechanicsConfig,
} from './index.js';
import { instabilityRates } from './instability.js';
import { rayPrerequisites } from './operations.js';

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
  it('applies custom stealth, ray, and instability parameters and restores defaults cleanly', () => {
    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.stealth.em_visibility.emcon = 0.25;
    custom.operations.rays.ping.cd_years = 12;
    custom.operations.rays.laser.enabled = false;
    custom.stability.crisis_multiplier = 4.0;

    withMechanicsConfig(custom, () => {
      expect(rayPrerequisites('ping').cdYears).toBe(12);
      expect(rayPrerequisites('laser').enabled).toBe(false);
      const r = instabilityRates(0.60);
      expect(r.crisis).toBeCloseTo(4.0 * r.fatal, 10);
    });

    // Always restored after scoped execution.
    expect(activeMechanics()).toBe(DEFAULT_MECHANICS);
    expect(rayPrerequisites('ping').cdYears).toBe(5);
    expect(rayPrerequisites('laser').enabled).toBe(true);
  });

  it('enforces disabled rays and custom stealth visibility via acceptCommand and projectSeat', () => {
    const state = createCivilization({ seed: 'mechanics-hot-test', humanReference: true });
    state.evolution.tech_levels_5.stealth = 1;
    state.evolution.tech_levels_5.beacon = 2;

    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.stealth.em_visibility.emcon = 0.22;
    custom.operations.rays.laser.enabled = false;

    // Disabled laser ray is rejected with RAY_DISABLED_BY_CONFIG.
    expect(() =>
      acceptCommand(
        state,
        cmd(state.view_version, '1', { type: 'emit_directed_ray', ray_type: 'laser', local_dir_vec3: [1, 0, 0] }),
        undefined,
        custom,
      ),
    ).toThrow('RAY_DISABLED_BY_CONFIG');

    // Enabling EMCON under custom mechanics reflects custom EM visibility in projection.
    acceptCommand(
      state,
      cmd(state.view_version, '2', { type: 'set_stealth_mode', mode: 'emcon' }),
      undefined,
      custom,
    );
    const view = projectSeat(state, undefined, custom);
    expect(view['self.telemetry'].stealth?.em_visibility_mult).toBe(0.22);

    // Without custom config, default visibility still evaluates cleanly.
    expect(evaluateStealth(state.stealth, state.evolution, state.t_sim_ms).em_visibility_mult).toBe(0.5);
  });

  it('restores default mechanics even when an exception is thrown', () => {
    const custom = structuredClone(DEFAULT_MECHANICS);
    custom.sentinel.slot_cooldown_real_s = 120;
    expect(() =>
      withMechanicsConfig(custom, () => {
        expect(activeMechanics().sentinel.slot_cooldown_real_s).toBe(120);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(activeMechanics().sentinel.slot_cooldown_real_s).toBe(30 * 2);
  });
});
