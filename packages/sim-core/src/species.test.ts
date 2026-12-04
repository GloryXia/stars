import { describe, expect, it } from 'vitest';
import { DEV_CONTEXT, SIM_SECONDS_PER_YEAR } from '@stars/contracts';
import { advanceToRealSeconds, createCivilization, createSimulation, projectSeat, restoreSimulation,
  scheduleNodeReport, serializeSimulation } from './index.js';

describe('species origins', () => {
  it('reproduces a viable founding habitat independently of civilization traits and the growth RNG', () => {
    const start = (seed: string) => createCivilization({ seed, instability: false });
    const a = start('habitat-a');
    const b = start('habitat-b');
    expect(a.species).toEqual(start('habitat-a').species);
    expect(a.species).not.toEqual(b.species);
    for (const state of [a, b]) {
      const profile = projectSeat(state)['self.telemetry'].species!;
      expect(profile.comfort_min_k).toBeLessThanOrEqual(profile.habitat_temperature_k);
      expect(profile.comfort_max_k).toBeGreaterThanOrEqual(profile.habitat_temperature_k);
      expect(restoreSimulation(serializeSimulation(state)).species).toEqual(profile);
    }
    const next = createCivilization({ context: { ...DEV_CONTEXT, civ_gen: 2 }, seed: 'habitat-a' });
    expect(next.species!.species_id).not.toBe(a.species!.species_id);
  });

  it('publishes settlement ancestry only when the station report arrives', () => {
    const state = createCivilization({ humanReference: true, instability: false });
    const speciesId = state.species!.species_id;
    scheduleNodeReport(state, { node_id: 'B', event_id: 'B:founding', status: 'confirmed',
      t_source_sim_s: SIM_SECONDS_PER_YEAR, t_arrive_sim_s: 5 * SIM_SECONDS_PER_YEAR });
    const before = advanceToRealSeconds(state, 5 * 60 - 1);
    expect(before['self.network'].nodes.map(n => n.node_id)).toEqual(['A']);
    const after = advanceToRealSeconds(state, 5 * 60);
    expect(after['self.network'].nodes.find(n => n.node_id === 'B')?.founding_species_id).toBe(speciesId);
  });

  it('preserves the absence of a profile in historical seats and fixed replays', () => {
    const old = createCivilization();
    delete old.species;
    delete old.evolution.habitat;
    delete old.nodes[0]!.founding_species_id;
    for (const state of [restoreSimulation(old), createSimulation()]) {
      const view = projectSeat(state);
      expect(view['self.telemetry']).not.toHaveProperty('species');
      expect(view['self.network'].nodes[0]).not.toHaveProperty('founding_species_id');
    }
  });
});
