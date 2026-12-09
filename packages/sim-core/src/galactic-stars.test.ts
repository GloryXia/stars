import { describe, expect, it } from 'vitest';
import { HOURS_PER_SIM_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  SOLAR_ANALOG_ENV,
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  fixtureCommand,
  galacticStarSignature,
  projectSeat,
  resolveGalacticStarById,
  restoreSimulation,
  screenGalacticStars,
  serializeSimulation,
  unrotate,
  type SimulationState,
} from './index.js';
import { transitDepths } from './transits.js';

function send(state: SimulationState, id: number, action: SeatCommandEnvelope['action']) {
  return acceptCommand(state, {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  });
}

function makeWithObs(seed: string, tier: number, initialPoints = 0) {
  const obsT = [0, 15, 30, 60, 120][tier]!;
  return createCivilization({
    seed,
    instability: false,
    humanReference: true,
    evolution: { initial_points: initialPoints, facilities: { observatory: obsT } },
  });
}

describe('hierarchical galactic background star screening', () => {
  it('scales statistical census and bounded Top-K candidates with observatory tier without enumerating billions of stars', () => {
    const lv0 = makeWithObs('gal-census', 0);
    expect(projectSeat(lv0)['self.dyson']?.galactic_survey).toBeUndefined();

    const surveys = [1, 2, 3, 4].map((tier) => projectSeat(makeWithObs('gal-census', tier))['self.dyson']!.galactic_survey!);

    for (let i = 1; i < surveys.length; i++) {
      expect(surveys[i]!.survey_radius_ly).toBeGreaterThan(surveys[i - 1]!.survey_radius_ly);
      expect(surveys[i]!.screened_stars_est).toBeGreaterThan(surveys[i - 1]!.screened_stars_est);
      expect(surveys[i]!.narrow_fov_min_deg2).toBeLessThan(surveys[i - 1]!.narrow_fov_min_deg2);
      expect(surveys[i]!.candidates.length).toBeGreaterThanOrEqual(surveys[i - 1]!.candidates.length);
      expect(surveys[i]!.candidates.length).toBeLessThanOrEqual(24);
    }

    expect(surveys[0]!.candidates.every((c) => c.tier !== 'galactic')).toBe(true);
    expect(surveys[2]!.sectors_in_range).toBeGreaterThan(5);
    expect(surveys[2]!.candidates.some((c) => c.tier === 'galactic' && c.sector_id !== SOLAR_ANALOG_ENV.sector_id)).toBe(
      true,
    );
    expect(surveys[3]!.screened_stars_est).toBeGreaterThan(500_000_000);

    const serializedView = JSON.stringify(surveys[3]);
    for (const forbidden of ['dust_mimic', 'biosphere_candidate', 'dust_clumps', 'oxygen_height_km', 'luminosity_solar']) {
      expect(serializedView).not.toContain(forbidden);
    }
  });

  it('keeps non-civilization stars globally consistent across different seats while isolating SO(3) frames', () => {
    const a = screenGalacticStars(SOLAR_ANALOG_ENV, 3, 0, 'observer-alpha')!;
    const b = screenGalacticStars(SOLAR_ANALOG_ENV, 3, 0, 'observer-beta')!;
    expect(a.survey.candidates.map((c) => c.catalog_id)).toEqual(b.survey.candidates.map((c) => c.catalog_id));

    const firstId = a.survey.candidates[0]!.catalog_id;
    const starA = resolveGalacticStarById(firstId, SOLAR_ANALOG_ENV, 'observer-alpha')!;
    const starB = resolveGalacticStarById(firstId, SOLAR_ANALOG_ENV, 'observer-beta')!;
    expect(starA.galactic_pos_vec3).toEqual(starB.galactic_pos_vec3);
    expect(starA.spectral_type).toBe(starB.spectral_type);
    expect(starA.distance_ly).toBeCloseTo(starB.distance_ly, 10);
    expect(starA.local_pos_vec3).not.toEqual(starB.local_pos_vec3);
    const unrotA = unrotate('observer-alpha', starA.local_pos_vec3);
    const unrotB = unrotate('observer-beta', starB.local_pos_vec3);
    expect(unrotA[0]).toBeCloseTo(unrotB[0], 9);
    expect(unrotA[1]).toBeCloseTo(unrotB[1], 9);
    expect(unrotA[2]).toBeCloseTo(unrotB[2], 9);
    expect(galacticStarSignature(starA, 12.5)).toEqual(galacticStarSignature(starB, 12.5));
  });

  it('gates cross-sector targets by observatory tier and runs stateless photometry on dust mimics and supergiants', () => {
    const lv3 = makeWithObs('gal-photo', 3, 100_000);
    const resolvedLv3 = screenGalacticStars(lv3.sector_env!, 3, 0, 'gal-photo')!.resolved;
    const dustTarget = resolvedLv3.find((s) => s.nature === 'dust_mimic')!;
    const galacticTarget = resolvedLv3.find((s) => s.tier === 'galactic')!;
    expect(dustTarget).toBeTruthy();
    expect(galacticTarget).toBeTruthy();

    const lv1 = makeWithObs('gal-photo', 1);
    const beforeLv1 = serializeSimulation(lv1);
    expect(() =>
      send(lv1, 1, {
        type: 'observe_star',
        station: 'A',
        target: galacticTarget.catalog_id,
        band: 'optical',
        interval_years: 0.2,
        count: 4,
      }),
    ).toThrow('INVALID_PHOTOMETRY_TARGET');
    expect(serializeSimulation(lv1)).toBe(beforeLv1);

    send(lv3, 1, { type: 'invest_capability', capability: 'information', points: 40_000 });
    send(lv3, 2, {
      type: 'observe_star',
      station: 'A',
      target: dustTarget.catalog_id,
      band: 'mid',
      interval_years: 0.1,
      count: 10,
    });
    const snapshotText = serializeSimulation(lv3);
    expect(snapshotText).not.toContain('dust_clumps');
    const resumed = restoreSimulation(snapshotText);
    const log = advanceToRealSeconds(resumed, 1.2 * 60)['self.dyson']!.samples;
    expect(log).toHaveLength(10);
    expect(log.some((e) => e.infrared! > 4 * e.ir_sigma!)).toBe(true);
    expect(log[0]!.source_year).toBeCloseTo(log[0]!.sample_year - dustTarget.distance_ly, 6);

    send(resumed, 3, {
      type: 'observe_star',
      station: 'A',
      target: galacticTarget.catalog_id,
      band: 'optical',
      interval_years: 0.1,
      count: 6,
    });
    const galSamples = advanceToRealSeconds(resumed, 2.0 * 60)['self.dyson']!.samples.filter(
      (s) => s.target === galacticTarget.catalog_id,
    );
    expect(galSamples).toHaveLength(6);
    expect(galSamples.every((s) => s.optical > 20 * s.sigma)).toBe(true);
  });

  it('detects atmospheric oxygen and water absorption during transit on a screened local biosphere candidate', () => {
    const state = makeWithObs('gal-bio', 3, 200_000);
    send(state, 1, { type: 'invest_capability', capability: 'information', points: 150_000 });
    const resolved = screenGalacticStars(state.sector_env!, 3, 150_000, 'gal-bio')!.resolved;
    const bio = resolved.find((s) => s.nature === 'biosphere_candidate' && s.planet)!;
    expect(bio).toBeTruthy();

    const dist = bio.distance_ly;
    const sightGlobal = unrotate('gal-bio', [
      -bio.local_pos_vec3[0] / dist,
      -bio.local_pos_vec3[1] / dist,
      -bio.local_pos_vec3[2] / dist,
    ]);
    const p = bio.planet!;
    const period = Math.sqrt(p.orbit_au ** 3 / ({ O: 25, B: 5, A: 2, F: 1.3, G: 1, K: 0.8, M: 0.4 }[bio.spectral_type]));
    let transitSampleYear: number | undefined;
    let bestOxygen = 0;
    for (let step = 0; step < 20_000; step++) {
      const sampleYear = 0.05 + (step * period) / 20_000;
      const emitYear = sampleYear - dist;
      const depth = transitDepths(p, bio.spectral_type, sightGlobal, emitYear);
      if (depth.oxygen > bestOxygen) {
        bestOxygen = depth.oxygen;
        transitSampleYear = sampleYear;
      }
    }
    expect(transitSampleYear).toBeDefined();

    send(state, 2, {
      type: 'observe_star',
      station: 'A',
      target: bio.catalog_id,
      band: 'spectrum',
      interval_years: 1 / HOURS_PER_SIM_YEAR,
      first_sample_years: transitSampleYear!,
      count: 4,
    });
    const samples = advanceToRealSeconds(state, (transitSampleYear! + 6 / HOURS_PER_SIM_YEAR) * 60)['self.dyson']!.samples;
    expect(samples).toHaveLength(4);
    expect(samples[0]!.spectrum!.oxygen_ppm).toBeGreaterThan(3 * samples[0]!.spectrum!.sigma_ppm);
    expect(samples[0]!.spectrum!.water_ppm).toBeGreaterThan(3 * samples[0]!.spectrum!.sigma_ppm);
  });
});
