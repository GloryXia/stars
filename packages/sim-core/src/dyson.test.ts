import { describe, expect, it } from 'vitest';
import {
  dysonPlanSchema,
  measuredPeriod,
  orbitalPeriod,
  orbitalThermalBounds,
  radiatorAreaRatio,
  swarmOutput,
  swarmSignature,
  type DysonBatch,
  type SeatCommandEnvelope,
} from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  serializeSimulation,
  type SimulationState,
} from './index.js';

const plan = dysonPlanSchema.parse({
  mass_t: 10,
  radius_au: 1,
  pole_lon: 270,
  pole_lat: 90,
  phase_deg: 0,
  layout: 'pair',
  radiator_share: 0.25,
  temperature_k: 300,
  vent_lon: 0,
  vent_lat: 0,
});
const batch: DysonBatch = { plan, host: 'A', spectral_type: 'G', online_year: 0 };
const view = (s: SimulationState) => projectSeat(s)['self.dyson']!;
const at = (s: SimulationState, year: number) => advanceToRealSeconds(s, year * 60)['self.dyson']!;
const create = (obs = 3) =>
  createCivilization({
    seed: 'flight-0',
    instability: false,
    humanReference: true,
    evolution: { n_worlds: 2, inputs: { k_value: 1 }, tech_levels_5: { obs, persist: 2 } },
  });
function envelope(s: SimulationState, id: number, action: SeatCommandEnvelope['action']) {
  return {
    ...fixtureCommand(s.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: s.view_version,
    action,
  };
}
const send = (s: SimulationState, id: number, action: SeatCommandEnvelope['action']) =>
  acceptCommand(s, envelope(s, id, action));
const campaign = {
  type: 'observe_star',
  station: 'A',
  target: 'B',
  count: 48,
  interval_years: 0.05,
  band: 'optical',
} as const;

describe('directional orbital collectors and stellar photometry', () => {
  it('separates intercepted energy, changing optical depth and directional thermal emission', () => {
    const flux = (year: number) => swarmSignature([batch], [1, 0, 0], year);
    expect(flux(-0.01).optical).toBe(1);
    expect(flux(0).optical).toBeLessThan(0.9);
    expect(flux(0.5).optical).toBeCloseTo(flux(0).optical, 12);
    expect(flux(0.25).optical).toBe(1);
    expect(swarmSignature([batch], [0, 0, 1], 0).optical).toBe(1);
    expect(flux(0).mid).toBeGreaterThan(swarmSignature([batch], [-1, 0, 0], 0).mid);
    const ring = { ...batch, plan: { ...plan, layout: 'ring' as const } };
    expect(swarmOutput([ring]).power).toBeGreaterThan(swarmOutput([batch]).power);
    expect(swarmSignature([ring], [1, 0, 0], 0)).toEqual(swarmSignature([ring], [1, 0, 0], 0.25));
    expect(orbitalPeriod({ ...plan, radius_au: 4 }, 'G')).toBe(8);
    const cold = { ...batch, plan: { ...plan, temperature_k: 45 } };
    expect(swarmOutput([cold]).power).toBeLessThan(swarmOutput([batch]).power);
    expect(swarmSignature([cold], [1, 0, 0], 0).far).toBeGreaterThan(swarmSignature([cold], [1, 0, 0], 0).mid);

    // Co-orbital clumps at the exact same radius, plane, and phase self-shadow strongly;
    // staggering their phases by 180 deg fills the gap and strictly increases total power.
    const clumpA: DysonBatch = { ...batch, plan: { ...plan, mass_t: 40, layout: 'clump', phase_deg: 0 } };
    const clumpOverlap: DysonBatch = { ...batch, plan: { ...plan, mass_t: 40, layout: 'clump', phase_deg: 0 } };
    const clumpStaggered: DysonBatch = { ...batch, plan: { ...plan, mass_t: 40, layout: 'clump', phase_deg: 180 } };
    const doublePair: DysonBatch = { ...batch, plan: { ...plan, mass_t: 80, layout: 'pair', phase_deg: 0 } };
    const overlapOut = swarmOutput([clumpA, clumpOverlap]);
    const staggeredOut = swarmOutput([clumpA, clumpStaggered]);
    const reversedOut = swarmOutput([clumpStaggered, clumpA]);
    expect(overlapOut.power).toBeLessThan(staggeredOut.power);
    expect(staggeredOut.capture).toBeCloseTo(swarmOutput([doublePair]).capture, 4);
    expect(reversedOut.capture).toBeCloseTo(staggeredOut.capture, 10);
  });
  it('groups 0 and 360 degree pole longitudes together, including cached power from an old save', () => {
    const clump = { ...batch, plan: { ...plan, layout: 'clump' as const, pole_lat: 60, pole_lon: 0 } };
    const wrapped = { ...clump, plan: { ...clump.plan, pole_lon: 360 } };
    const expected = swarmOutput([clump, { ...clump }]);
    expect(swarmOutput([clump, wrapped])).toEqual(expected);
    expect(swarmOutput([wrapped, clump]).capture).toBeCloseTo(expected.capture, 14);

    const state = create();
    state.evolution.swarm!.batches = [clump, wrapped];
    state.evolution.swarm!.power = expected.power * 1.4;
    const restored = restoreSimulation(serializeSimulation(state));
    expect(view(restored).power).toBe(expected.power);
    expect(serializeSimulation(restoreSimulation(serializeSimulation(restored)))).toBe(serializeSimulation(restored));
  });

  it('charges construction once, competes for the active slot, and only changes power upon completion', () => {
    const s = create();
    const initial = projectSeat(s);
    const command = envelope(s, 1, { type: 'build_dyson_batch', plan });
    expect(acceptCommand(s, command)).toEqual(acceptCommand(s, command));
    expect(projectSeat(s)['self.network'].home_freight!.stock).toBe(initial['self.network'].home_freight!.stock - 10);
    send(s, 2, { type: 'allocate_evolution_point', dimension: 'workshop', unit_mass_t: 1 });
    expect(projectSeat(s)['self.telemetry'].build_queue[0]?.dimension).toBe('workshop');
    expect(at(s, 9).power).toBe(0);
    const restored = restoreSimulation(serializeSimulation(s));
    expect(at(s, 10)).toEqual(at(restored, 10));
    expect(view(s).power).toBeGreaterThan(0);
    expect(projectSeat(s)['self.telemetry'].home_facilities!.power_capacity).toBeCloseTo(
      initial['self.telemetry'].home_facilities!.power_capacity + view(s).power,
    );
    send(s, 3, { type: 'build_dyson_batch', plan: { ...plan, layout: 'ring' }, replace_index: 0 });
    expect(() => send(s, 4, { type: 'build_dyson_batch', plan, replace_index: 0 })).toThrow('INVALID_SWARM_REFIT');
    expect(at(s, 20.9).batches[0]!.end_year).toBeUndefined();
    expect(at(s, 21).batches).toMatchObject([{ online_year: 10, end_year: 21 }, { online_year: 21 }]);
    expect(restoreSimulation(serializeSimulation(s))).toEqual(s);
  });
  it('checks bands, respects pointing and separates physical samples from delivered evidence', () => {
    const weak = create(1);
    expect(() => send(weak, 1, { ...campaign, band: 'far' })).toThrow('PHOTOMETRY_BAND_LOCKED');
    send(weak, 2, campaign);
    expect(() => send(weak, 3, { type: 'orient_telescope', theta_deg: 0, phi_deg: 0, omega_deg2: 41253 })).toThrow(
      'PHOTOMETRY_BUSY',
    );
    const strong = create();
    send(strong, 1, { ...campaign, band: 'far' });
    at(weak, 0.5);
    const partial = at(strong, 0.5);
    expect(partial.samples).toHaveLength(10);
    expect(partial.samples[0]!.source_year).toBeCloseTo(-3.95, 8);
    expect(partial.samples[0]!.sigma).toBeLessThan(view(weak).samples[0]!.sigma);
    expect(view(weak).samples[0]).not.toHaveProperty('infrared');
    expect(partial.samples[0]).toHaveProperty('ir_sigma');
    expect(partial.batches).toEqual([]);
    const resumed = restoreSimulation(serializeSimulation(strong));
    expect(at(resumed, 3)).toEqual(at(strong, 3));
    expect(view(resumed).samples).toHaveLength(48);
    send(weak, 4, { type: 'stop_photometry' });
    expect(at(weak, 3).samples).toHaveLength(10);
  });
  it('relays remote observations of the actual player-built cloud, allowing a measured half-year cadence', () => {
    const s = create();
    send(s, 1, { type: 'dispatch_expedition', target_node_id: 'B' });
    at(s, 44);
    expect(() => send(s, 2, { ...campaign, station: 'B', target: 'A' })).toThrow('OBSERVATION_GRANT_REQUIRED');
    send(s, 3, {
      type: 'request_station_access',
      node_id: 'B',
      dispatch_t: 0,
      share_survey: false,
      share_observations: true,
      term_years: 80,
    });
    at(s, 52);
    send(s, 4, { type: 'build_dyson_batch', plan });
    at(s, 62);
    expect(view(s).batches[0]!.online_year).toBe(62);
    send(s, 5, { ...campaign, station: 'B', target: 'A', interval_years: 1 / 32, count: 96, band: 'mid' });
    expect(at(s, 70).samples).toEqual([]);
    const log = at(s, 73).samples;
    expect(log).toHaveLength(96);
    expect(log[0]!).toMatchObject({ source_year: 62 + 1 / 32, sample_year: 66 + 1 / 32, received_year: 70 + 1 / 32 });
    expect(measuredPeriod(log)).toBeCloseTo(0.5, 1);
    expect(measuredPeriod(log.filter((_, i) => i % 16 === 0))).toBeUndefined();
    expect(log.some((e) => e.infrared! > 4 * e.ir_sigma!)).toBe(true);
  });
  it('opens the feature for historical engineering saves without changing past resources', () => {
    const old = create();
    delete old.photometry;
    delete old.evolution.swarm;
    delete old.evolution.home_facilities!.dyson_array;
    const migrated = restoreSimulation(serializeSimulation(old));
    expect(view(migrated)).toMatchObject({ power: 0, batches: [], samples: [] });
    expect(migrated.evolution.home_freight).toEqual(old.evolution.home_freight);
    send(migrated, 1, { type: 'build_dyson_batch', plan });
  });

  it('enforces orbital industry prerequisites, thermodynamic equilibrium floors, decommissioning, and stealth-photometry coupling', () => {
    // Thermodynamic bounds match scripts/calibration/dyson_beam_link.py for 1 L_sun.
    const inner = orbitalThermalBounds(0.25, 'G');
    expect(inner.t_bb_k).toBeCloseTo(556.7, 0);
    expect(inner.min_radiator_k).toBeGreaterThanOrEqual(250);
    expect(radiatorAreaRatio(inner.irradiance_w_m2, 40)).toBeGreaterThan(1.4e5);
    const outer = orbitalThermalBounds(8, 'G');
    expect(outer.min_radiator_k).toBeLessThanOrEqual(45);

    // Year-0 single-world cradle cannot enqueue Dyson arrays.
    const early = createCivilization({
      seed: 'flight-0',
      instability: false,
      humanReference: true,
      evolution: { n_worlds: 1, tech_levels_5: { obs: 3 } },
    });
    const beforeEarly = serializeSimulation(early);
    expect(() => send(early, 1, { type: 'build_dyson_batch', plan })).toThrow('DYSON_REQUIRES_ORBITAL_INDUSTRY');
    expect(serializeSimulation(early)).toBe(beforeEarly);

    // Rejects sub-equilibrium cold radiator at 0.25 AU, accepts cold radiator at 8 AU.
    const s = createCivilization({
      seed: 'flight-0',
      instability: false,
      humanReference: true,
      evolution: { n_worlds: 2, inputs: { k_value: 1 }, tech_levels_5: { obs: 3, persist: 2, stealth: 3 } },
    });
    expect(() =>
      send(s, 1, { type: 'build_dyson_batch', plan: { ...plan, radius_au: 0.25, temperature_k: 45 } }),
    ).toThrow('DYSON_RADIATOR_BELOW_EQUILIBRIUM');
    send(s, 2, { type: 'build_dyson_batch', plan: { ...plan, radius_au: 8, temperature_k: 45 } });
    at(s, 12);
    expect(view(s).batches).toHaveLength(1);
    expect(view(s).power).toBeGreaterThan(0);

    // Decommissioning stops power and records historical end_year cleanly.
    send(s, 3, { type: 'decommission_dyson_batch', batch_index: 0 });
    expect(view(s).power).toBe(0);
    expect(view(s).batches[0]!.end_year).toBeCloseTo(12, 8);
    expect(() => send(s, 4, { type: 'decommission_dyson_batch', batch_index: 0 })).toThrow('INVALID_SWARM_DECOMMISSION');
    expect(restoreSimulation(serializeSimulation(s))).toEqual(s);

    // Stealth heat_sink seals Dyson 12 um mid-IR while preserving geometric optical occultation.
    send(s, 5, { type: 'dispatch_expedition', target_node_id: 'B' });
    at(s, 56);
    send(s, 6, {
      type: 'request_station_access',
      node_id: 'B',
      dispatch_t: 0,
      share_survey: false,
      share_observations: true,
      term_years: 80,
    });
    at(s, 64);
    send(s, 7, { type: 'build_dyson_batch', plan: { ...plan, layout: 'ring' } });
    at(s, 76);
    send(s, 8, { type: 'set_stealth_mode', mode: 'heat_sink' });
    send(s, 9, { type: 'observe_star', station: 'B', target: 'A', interval_years: 0.25, count: 16, band: 'mid' });
    const cloakedLog = at(s, 89).samples;
    expect(cloakedLog).toHaveLength(16);
    // All samples emitted after year 76 under heat_sink have 12 um IR crushed by 0.006x (below 4 sigma),
    // while optical continuum remains dimmed by the physical orbital ring!
    expect(cloakedLog.every((e) => e.infrared! < 4 * e.ir_sigma!)).toBe(true);
    const baselineOptical = 1 / 16 * Math.exp(-0.0005 * 4);
    expect(cloakedLog[0]!.optical).toBeLessThan(baselineOptical * 1.25);
  });
});
