import { describe, expect, it } from 'vitest';
import { HOURS_PER_SIM_YEAR, swarmSignature, type DysonBatch, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  advanceSimulation,
  advanceToRealSeconds,
  applyRotation,
  createCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  sampleRotationSO3,
  serializeSimulation,
  unrotate,
} from './index.js';
import { planetForStar, transitDepths, type TransitPlanet } from './transits.js';

const earth: TransitPlanet = {
  orbit_au: 1,
  radius_km: 6371,
  pole_lon: -Math.PI / 2,
  pole_lat: Math.PI / 2,
  phase_turns: 0,
  oxygen_height_km: 25,
  water_height_km: 40,
};

describe('transits and atmospheric transmission', () => {
  it('reproduces the solar reference depth, duration, front/back distinction and thin absorbing annulus', () => {
    const center = transitDepths(earth, 'G', [1, 0, 0], 0);
    expect(center.optical * 1e6).toBeCloseTo(83.86, 1);
    expect(center.oxygen).toBeCloseTo(((6371 + 25) ** 2 - 6371 ** 2) / 695700 ** 2, 13);
    expect(center.water).toBeGreaterThan(center.oxygen);
    const depthAtHours = (h: number) => transitDepths(earth, 'G', [1, 0, 0], h / HOURS_PER_SIM_YEAR).optical;
    expect(depthAtHours(6.5)).toBeGreaterThan(0);
    expect(depthAtHours(6.5)).toBeLessThan(center.optical);
    expect(depthAtHours(6.6)).toBe(0);
    expect(depthAtHours(-6.5)).toBeCloseTo(depthAtHours(6.5), 12);
    expect(transitDepths(earth, 'G', [1, 0, 0], 0.5).optical).toBe(0);
    expect(transitDepths(earth, 'G', [0, 0, 1], 0).optical).toBe(0);
    expect(transitDepths(earth, 'G', [1, 0, 0], -5)).toEqual(center);
    expect(transitDepths({ ...earth, oxygen_height_km: 0, water_height_km: 0 }, 'G', [1, 0, 0], 0)).toEqual({
      ...center,
      oxygen: 0,
      water: 0,
    });
  });

  it('schedules hourly spectral samples of old light, gates the instrument and keeps the measured log across reloads', () => {
    const seed = 'flight-0';
    const make = (obs: number) =>
      createCivilization({
        seed,
        instability: false,
        humanReference: true,
        evolution: { tech_levels_5: { obs }, initial_points: 100000 },
      });
    const send = (s: ReturnType<typeof make>, id: number, action: SeatCommandEnvelope['action']) =>
      acceptCommand(s, {
        ...fixtureCommand(s.context),
        command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
        base_view_version: s.view_version,
        action,
      });
    const p = planetForStar(seed, 'B');
    const period = Math.sqrt(p.orbit_au ** 3 / 0.8);
    // From A, the fixed catalog's B star is viewed along B's negative X direction.
    const phaseAtTransit = 0.25 - p.pole_lon / (2 * Math.PI);
    const epoch = 4 + (phaseAtTransit - p.phase_turns) * period;
    const first = epoch - Math.floor(epoch / period) * period + period;
    const request = {
      type: 'observe_star',
      station: 'A',
      target: 'B',
      band: 'spectrum',
      interval_years: 1 / HOURS_PER_SIM_YEAR,
      count: 12,
      first_sample_years: first,
    } as const;
    const weak = make(2);
    const before = serializeSimulation(weak);
    expect(() => send(weak, 1, request)).toThrow('PHOTOMETRY_BAND_LOCKED');
    expect(serializeSimulation(weak)).toBe(before);

    const state = make(3);
    send(state, 1, { type: 'invest_capability', capability: 'information', points: 90000 });
    send(state, 2, request);
    expect(advanceToRealSeconds(state, (first - 0.000001) * 60)['self.dyson']!.samples).toEqual([]);
    const resumed = restoreSimulation(serializeSimulation(state));
    const log = advanceToRealSeconds(resumed, (first + 12 / HOURS_PER_SIM_YEAR) * 60)['self.dyson']!.samples;
    expect(log).toHaveLength(12);
    expect(log[0]!.source_year).toBeCloseTo(first - 4, 9);
    const entry = log[0]!.spectrum!;
    expect(entry.oxygen_ppm).toBeGreaterThan(5 * entry.sigma_ppm);
    expect(entry.water_ppm).toBeGreaterThan(5 * entry.sigma_ppm);
    expect(Math.abs(log.at(-1)!.spectrum!.oxygen_ppm)).toBeLessThan(5 * entry.sigma_ppm);
    expect(log).toEqual(advanceToRealSeconds(state, (first + 12 / HOURS_PER_SIM_YEAR) * 60)['self.dyson']!.samples);
    expect(JSON.stringify(projectSeat(state))).not.toContain('oxygen_height_km');
    expect(log[0]).not.toHaveProperty('infrared');
  });
  it('composes a peer’s swarm and natural transit in the emitter’s frame and clock', () => {
    const sourceSeed = 'flight-0',
      observerSeed = 'survey-peer';
    const state = createCivilization({
      seed: observerSeed,
      instability: false,
      humanReference: true,
      evolution: { tech_levels_5: { obs: 3 } },
    });
    const sourcePos = applyRotation(sampleRotationSO3(observerSeed), unrotate(sourceSeed, [4, 0, 0]));
    state.photometry!.fields = [
      {
        star: { catalog_id: 'field', label: 'field', local_pos_vec3: sourcePos, spectral_type: 'K' },
        host: 'B',
        source: { ...state.context, seat_id: '00000000-0000-4000-8000-000000000011' },
        frame_seed: sourceSeed,
      },
    ];
    const planet = planetForStar(sourceSeed, 'B');
    const period = Math.sqrt(planet.orbit_au ** 3 / 0.8);
    const phase = 0.25 - planet.pole_lon / (2 * Math.PI) - planet.phase_turns;
    const age = (phase - Math.floor(phase) + 1) * period;
    const ageOffset = 5;
    // At observer year 1, B is seen at source age 1-4+5=2. Pick a subsequent conjunction.
    const conjunction = age + Math.ceil((2 - age) / period) * period;
    const first = conjunction + 4 - ageOffset;
    const batch: DysonBatch = {
      host: 'B',
      spectral_type: 'K',
      online_year: 0,
      plan: {
        mass_t: 20,
        radius_au: 1,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'ring',
        radiator_share: 0.3,
        temperature_k: 300,
        vent_lon: 180,
        vent_lat: 0,
      },
    };
    const observe = (batches: DysonBatch[]) => {
      const s = structuredClone(state);
      acceptCommand(s, {
        ...fixtureCommand(s.context),
        base_view_version: s.view_version,
        action: {
          type: 'observe_star',
          station: 'A',
          target: 'field',
          band: 'spectrum',
          interval_years: 1,
          first_sample_years: first,
          count: 1,
        },
      });
      advanceSimulation(s, (first + 0.000001) * 60, { target: 'field', source_age_offset: ageOffset, batches });
      return projectSeat(s)['self.dyson']!.samples[0]!;
    };
    const bare = observe([]),
      cloud = observe([batch]);
    const transparency = swarmSignature([batch], [-1, 0, 0], conjunction).optical;
    expect(bare.spectrum).toBeTruthy();
    expect(cloud.optical).toBeLessThan(bare.optical);
    // The same grey veil blocks both continuum and line photons. Their ratio
    // is unchanged, but its uncertainty increases as the continuum grows fainter.
    expect(cloud.spectrum!.sigma_ppm / bare.spectrum!.sigma_ppm).toBeCloseTo(1 / transparency, 9);
    const noiselessLine = (cloud.spectrum!.oxygen_ppm * transparency - bare.spectrum!.oxygen_ppm) / (transparency - 1);
    const depths = transitDepths(planet, 'K', [-1, 0, 0], conjunction);
    expect(noiselessLine).toBeCloseTo((1e6 * depths.oxygen) / (1 - depths.optical), 7);
    expect(noiselessLine).toBeGreaterThan(0);
  });
});
