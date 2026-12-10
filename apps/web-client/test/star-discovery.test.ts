import { describe, expect, it } from 'vitest';
import { discoveredCatalog, discoveredCatalogIds, starApparentMagnitude } from '@stars/client-core';
import { acceptCommand, createCivilization, createSimulation, fixtureCommand, projectSeat, publicCatalog } from '@stars/sim-core';
import { INSTRUMENT_REFERENCE_T, LAUNCH_SURVEY } from '@stars/contracts';

describe('Physical neighbor star discovery', () => {
  it('shows only the home star A at frontier game start (obs tier 0, no surveys)', () => {
    const state = createCivilization({ seed: 'discovery-start-v1', catalogMode: 'sector' });
    const catalog = publicCatalog(state);
    const view = projectSeat(state);

    expect(catalog.length).toBeGreaterThan(1);
    const ids = discoveredCatalogIds(view, catalog);
    expect([...ids]).toEqual(['A']);
    expect(discoveredCatalog(view, catalog).map(s => s.catalog_id)).toEqual(['A']);
  });

  it('discovers bright K/F neighbors before dim M-dwarf neighbors based on apparent visual magnitude', () => {
    const state = createCivilization({ seed: 'discovery-fixed-v1' });
    const catalog = publicCatalog(state);

    // Verify physical magnitudes: F (4.5 ly) and K (4.0 ly) are much brighter than M (5.0 ly)
    expect(starApparentMagnitude('F', 4.5)).toBeLessThan(0);
    expect(starApparentMagnitude('K', 4.0)).toBeLessThan(3);
    expect(starApparentMagnitude('M', 5.0)).toBeGreaterThan(7);

    // At tier 0 with no surveys: only A
    expect([...discoveredCatalogIds(projectSeat(state), catalog)]).toEqual(['A']);

    // Upgrade to Observatory Lv.1: bright F (C) & K (B) discovered, dim M-dwarf (D) still hidden
    state.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T;
    const tier1Ids = discoveredCatalogIds(projectSeat(state), catalog);
    expect(tier1Ids.has('A')).toBe(true);
    expect(tier1Ids.has('B')).toBe(true);
    expect(tier1Ids.has('C')).toBe(true);
    expect(tier1Ids.has('D')).toBe(false);

    // Upgrade to Observatory Lv.2: dim M-dwarf (D) is now discovered
    state.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T * 2;
    const tier2Ids = discoveredCatalogIds(projectSeat(state), catalog);
    expect(tier2Ids.has('D')).toBe(true);
  });

  it('allows surveys to unlock faint/nearby stars even before higher observatory tiers', () => {
    const state = createCivilization({ seed: 'discovery-survey-v1' });
    const catalog = publicCatalog(state);

    // At tier 1, D (M-dwarf at 5 ly) is undiscovered; completing one home survey boosts limiting magnitude to reveal D
    state.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T;
    expect(discoveredCatalogIds(projectSeat(state), catalog).has('D')).toBe(false);

    acceptCommand(
      state,
      {
        ...fixtureCommand(state.context),
        action: {
          type: 'analyze_survey',
          node_id: 'A',
          site: LAUNCH_SURVEY.catalog.sites[0]!.id,
          survey_revision: LAUNCH_SURVEY.revision,
        },
      },
      LAUNCH_SURVEY,
    );

    expect(discoveredCatalogIds(projectSeat(state), catalog).has('D')).toBe(true);
  });

  it('enforces server-authoritative discovery on sector dispatch_expedition commands', () => {
    const state = createCivilization({ seed: 'discovery-server-guard-v1', catalogMode: 'sector' });
    state.evolution.n_worlds = 2;
    const catalog = publicCatalog(state);
    const neighbor = catalog.find(s => s.catalog_id !== 'A')!;

    // At obs tier 0 with no surveys, dispatching directly to an undiscovered neighbor is rejected by sim-core
    expect(() =>
      acceptCommand(state, {
        ...fixtureCommand(state.context),
        action: { type: 'dispatch_expedition', target_node_id: neighbor.catalog_id },
      }),
    ).toThrow('TARGET_UNDISCOVERED');

    // Upgrading observatory to Lv.4 discovers all local sector stars, so TARGET_UNDISCOVERED no longer blocks
    state.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T * 8;
    expect(discoveredCatalogIds(projectSeat(state), catalog).has(neighbor.catalog_id)).toBe(true);
  });

  it('keeps the full catalog visible in M1 reference / replay fixtures', () => {
    const state = createSimulation();
    const catalog = publicCatalog(state);
    const view = projectSeat(state);

    expect([...discoveredCatalogIds(view, catalog)]).toEqual(catalog.map(s => s.catalog_id));
  });
});
