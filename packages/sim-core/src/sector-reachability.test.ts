import { describe, expect, it } from 'vitest';
import { INSTRUMENT_REFERENCE_T } from '@stars/contracts';
import {
  acceptCommand,
  computeGalacticEnvironment,
  createCivilization,
  discoveredStarIds,
  fixtureCommand,
  publicCatalog,
  SOLAR_ANALOG_ENV,
} from './index.js';

describe('Sector catalog extreme-distance & sparse-zone reachability', () => {
  const sparseOuterDisk = computeGalacticEnvironment({
    r_gal_ly: 46_000,
    theta_rad: 2.4,
    z_ly: 720,
    spectral_type: 'K',
    age_gyr: 5.5,
  });

  const denseInnerDisk = computeGalacticEnvironment({
    r_gal_ly: 4_500,
    theta_rad: 0.7,
    z_ly: 15,
    spectral_type: 'G',
    age_gyr: 4.2,
  });

  it('guarantees at least one Lv.1-discoverable and 0.10c-reachable first-hop star across 150 seeds including ultra-sparse outer disk', () => {
    const envs = [
      { label: 'sparse-outer', env: sparseOuterDisk },
      { label: 'solar-analog', env: SOLAR_ANALOG_ENV },
      { label: 'dense-inner', env: denseInnerDisk },
    ] as const;

    expect(sparseOuterDisk.rho_star).toBeLessThanOrEqual(0.0005);

    for (const { label, env } of envs) {
      for (let i = 0; i < 50; i++) {
        const state = createCivilization({
          seed: `reach-${label}-${i}`,
          environment: env,
          catalogMode: 'sector',
          hazards: false,
          instability: false,
        });
        // Cold start after completing Lv.1 Observatory and 2nd world, baseline 0.10c & 60t stock
        state.evolution.home_facilities.observatory.installed_t = INSTRUMENT_REFERENCE_T;
        state.evolution.n_worlds = 2;

        const catalog = publicCatalog(state);
        const discovered = discoveredStarIds(state);
        const discoveredNeighbors = catalog.filter(s => s.catalog_id !== 'A' && discovered.has(s.catalog_id));
        expect(discoveredNeighbors.length, `${label}#${i} should discover at least 1 neighbor at obs Lv.1`).toBeGreaterThanOrEqual(1);

        // Pick nearest discovered neighbor and verify baseline 0.10c expedition succeeds legally
        const nearest = [...discoveredNeighbors].sort(
          (a, b) => Math.hypot(...a.local_pos_vec3) - Math.hypot(...b.local_pos_vec3),
        )[0]!;
        const dist = Math.hypot(...nearest.local_pos_vec3);
        expect(dist, `${label}#${i} nearest discovered star must be <= 5.2 ly`).toBeLessThanOrEqual(5.21);

        const res = acceptCommand(state, {
          ...fixtureCommand(state.context),
          action: { type: 'dispatch_expedition', target_node_id: nearest.catalog_id },
        });
        expect(res.accepted).toBe(true);
        expect(state.expeditions.length).toBe(1);
        expect(state.expeditions[0]!.route.payload_t).toBeGreaterThan(0);
      }
    }
  });
});
