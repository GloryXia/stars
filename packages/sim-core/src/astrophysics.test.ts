import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CRISES_CATALOG,
  DEFAULT_HAZARDS_CATALOG,
  DEFAULT_MECHANICS,
  DEFAULT_PHENOMENA_CATALOG,
  MILKY_WAY_LAWS,
  SOLAR_LUMINOSITY_W,
  SIM_SECONDS_PER_YEAR,
  gmcErosionMultiplier,
  kardashevFromWatts,
  lorentzGamma,
  mainSequenceEvolution,
  orbitalSwarmLedger,
  propellantPerLyOf,
  resolvePropulsionTier,
  swarmOutput,
  type CrisesRelease,
  type DysonBatch,
  type PhenomenaRelease,
} from '@stars/contracts';
import {
  SOLAR_ANALOG_ENV,
  acceptCommand,
  advanceToRealSeconds,
  b4FluenceAtNode,
  createCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  sampleSectorCatalog,
  serializeSimulation,
  triggerCrisisDrill,
  triggerHazardDrill,
} from './index.js';
import { planetForStar } from './transits.js';
import { commandHabitat, createSpecies } from './species.js';
import { PHI_REF_B4_J_M2 } from './hazards.js';

describe('Milky Way scientific ground-truth calibration & extended astrophysical hazards', () => {
  it('calibrates local neighbor starfield to RECONS main-sequence IMF and keeps massive progenitors away from <12 ly', () => {
    const counts: Record<string, number> = { O: 0, B: 0, A: 0, F: 0, G: 0, K: 0, M: 0 };
    let total = 0;
    for (let i = 0; i < 120; i++) {
      const cat = sampleSectorCatalog(`imf-check-${i}`, SOLAR_ANALOG_ENV, 12);
      for (const star of cat) {
        if (star.catalog_id === 'A') continue;
        counts[star.spectral_type]! += 1;
        total++;
        if (star.progenitor_unstable) {
          expect(Math.hypot(...star.local_pos_vec3)).toBeGreaterThanOrEqual(12);
        }
      }
    }
    const mFraction = counts.M! / total;
    const kFraction = counts.K! / total;
    expect(mFraction).toBeGreaterThan(0.68);
    expect(mFraction).toBeLessThan(0.84);
    expect(kFraction).toBeGreaterThan(0.07);
    expect(kFraction).toBeLessThan(0.18);
    expect(counts.A! + counts.B!).toBeGreaterThan(0);
    expect(MILKY_WAY_LAWS.galaxy.solar_neighborhood_rho_stars_per_ly3).toBeCloseTo(0.00385, 5);
  });

  it('reports physical intercepted stellar wattage in Dyson swarm output and matches Kardashev scale', () => {
    const batch: DysonBatch = {
      host: 'A',
      spectral_type: 'G',
      online_year: 0,
      plan: {
        mass_t: 20,
        radius_au: 1,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'ring',
        radiator_share: 0.25,
        temperature_k: 300,
        vent_lon: 0,
        vent_lat: 0,
      },
    };
    const out = swarmOutput([batch]);
    const ledger = orbitalSwarmLedger([batch]);
    expect(out.power_w).toBeCloseTo(out.capture * SOLAR_LUMINOSITY_W, -10);
    expect(out.power_w).toBeGreaterThan(1e24);
    expect(ledger.seed_kits_t).toBe(20);
    expect(ledger.collector_area_km2).toBeGreaterThan(1e14);
    expect(ledger.insitu_mass_mt).toBeGreaterThan(1e9);
    expect(ledger.orbital_k).toBeCloseTo(kardashevFromWatts(out.power_w)!, 6);
    expect(kardashevFromWatts(SOLAR_LUMINOSITY_W)!).toBeCloseTo(2.058, 2);
  });

  it('couples transiting planet orbits/biosignatures and remote colony climates to host star spectral physics', () => {
    // O-type stars have extreme luminosity (80,000 L_sun); planets must orbit far outside the stellar radius
    // and cannot trivially all carry free molecular O2.
    let oTypeO2 = 0;
    for (let i = 0; i < 40; i++) {
      const p = planetForStar(`o-host-${i}`, `S${i + 1}`, 'O');
      expect(p.orbit_au).toBeGreaterThan(10);
      if (p.oxygen_height_km > 0) oTypeO2++;
    }
    expect(oTypeO2).toBeLessThan(10);

    const species = createSpecies(
      { epoch_id: '00000000-0000-4000-8000-000000000004', seat_id: '00000000-0000-4000-8000-000000000099', civ_gen: 1 },
      'climate-check',
      true,
    );
    const oClimate = commandHabitat(species, 'S1', 'climate-check', 'O');
    const aClimate = commandHabitat(species, 'S1', 'climate-check', 'A');
    expect(oClimate.ambient_k).toBeLessThan(230);
    expect(aClimate.ambient_k).toBeGreaterThan(260);
    expect(oClimate.required_w).toBeGreaterThan(0);
  });

  it('separates narrow 5-deg relativistic GRB jets from isotropic supernovae and calibrates ionizing fluence', () => {
    expect(PHI_REF_B4_J_M2).toBe(1.0e5);
    expect(DEFAULT_HAZARDS_CATALOG.supernova.fluence_ref_j_m2).toBe(1.0e5);

    const grb = {
      burst_kind: 'grb' as const,
      xyz: [1000, 0, 0] as [number, number, number],
      d_ref_ly: 160,
      is_beamed: true,
      jet_dir: [-1, 0, 0] as [number, number, number],
    };
    const onAxis = b4FluenceAtNode(grb, [0, 0, 0]);
    const offAxis = b4FluenceAtNode(grb, [0, 200, 0]); // ~11.3 deg off-axis (> 5 deg jet cone)
    expect(onAxis.phi_j_m2).toBeGreaterThan(1000 * offAxis.phi_j_m2);
  });

  it('supports magnetar flare, stellar flyby comet shower regime, and GMC passage dimming EM observations', () => {
    const state = createCivilization({
      seed: 'extended-hazards-test',
      humanReference: true,
      instability: false,
      hazards: true,
      evolution: { facilities: { observatory: 60 }, initial_points: 10 },
    });

    // Baseline EM observation SNR before Molecular Cloud passage
    const baselineWavefronts = projectSeat(state)['lightcone.wavefronts'];
    const baseEm = baselineWavefronts.find(w => w.messenger_class === 'em');
    const baseNu = baselineWavefronts.find(w => w.messenger_class === 'neutrino');
    expect(baseEm).toBeDefined();

    // 1. Trigger Giant Molecular Cloud passage -> creates active regime & increases EM extinction without affecting neutrino
    const gmcRes = triggerHazardDrill(state, { target: 'molecular_cloud' });
    expect(gmcRes.triggered).toBe('molecular_cloud');
    const gmcView = projectSeat(state);
    expect(gmcView['hazards.state'].active_regimes?.some(r => r.kind === 'molecular_cloud')).toBe(true);
    const gmcEm = gmcView['lightcone.wavefronts'].find(w => w.event_id === baseEm!.event_id);
    const gmcNu = baseNu ? gmcView['lightcone.wavefronts'].find(w => w.event_id === baseNu.event_id) : undefined;
    if (gmcEm) expect(gmcEm.snr_current).toBeLessThan(baseEm!.snr_current);
    if (baseNu && gmcNu) expect(gmcNu.snr_current).toBeCloseTo(baseNu.snr_current, 10);

    // 2. Trigger Stellar Flyby -> activates Oort comet shower regime
    const flybyRes = triggerHazardDrill(state, { target: 'stellar_flyby' });
    expect(flybyRes.triggered).toBe('stellar_flyby');
    const flybyView = projectSeat(state);
    expect(flybyView['hazards.state'].active_regimes?.some(r => r.kind === 'comet_shower' && r.impact_rate_mult > 1)).toBe(true);

    // 3. Trigger Magnetar Giant Flare -> interrupts main grid & schedules repair
    const magRes = triggerHazardDrill(state, { target: 'magnetar' });
    expect(magRes.triggered).toBe('magnetar');
    const magView = projectSeat(state);
    expect(magView['self.telemetry'].home_grid.main_grid_online).toBe(false);
    expect(magView['hazards.state'].recent_events.some(e => e.kind === 'magnetar_flare')).toBe(true);

    // 4. Snapshot roundtrip preserves all active regimes cleanly and regimes expire after duration
    const restored = restoreSimulation(serializeSimulation(state));
    expect(projectSeat(restored)['hazards.state'].active_regimes?.length).toBe(2);
    const afterExpiry = advanceToRealSeconds(restored, 350 * 60);
    expect(afterExpiry['hazards.state'].active_regimes).toBeUndefined();
  });

  it('evaluates extensible deep-sky phenomena strictly through fixed light-cone & observatory tier physics', () => {
    const phenRel: PhenomenaRelease = {
      revision: 3,
      catalog: structuredClone(DEFAULT_PHENOMENA_CATALOG),
    };
    const gwEv = phenRel.catalog.events.find(e => e.id === 'bns_kilonova_gw')!;
    gwEv.enabled = true;

    // Tier 1 observatory cannot detect GW messenger channel (requires T3+)
    const t1 = createCivilization({
      seed: 'phenom-t1',
      humanReference: true,
      instability: false,
      evolution: { facilities: { observatory: 15 } },
    });
    const t1Wf = projectSeat(t1, undefined, DEFAULT_MECHANICS, undefined, phenRel)['lightcone.wavefronts'];
    expect(t1Wf.some(w => w.event_id === 'phenom:bns_kilonova_gw')).toBe(false);

    // Tier 3 observatory detects the enabled GW phenomenon with versioned bilingual edition
    const t3 = createCivilization({
      seed: 'phenom-t3',
      humanReference: true,
      instability: false,
      evolution: { facilities: { observatory: 60 } },
    });
    const t3Wf = projectSeat(t3, undefined, DEFAULT_MECHANICS, undefined, phenRel)['lightcone.wavefronts'];
    const detected = t3Wf.find(w => w.event_id === 'phenom:bns_kilonova_gw');
    expect(detected).toBeDefined();
    expect(detected!.phenomenon_edition).toMatchObject({ revision: 3, name: gwEv.name });
  });

  it('applies civilizational internal crises, sociology r_sync calibration, and sublight propulsion ladder', () => {
    const crisesRel: CrisesRelease = {
      revision: 1,
      catalog: structuredClone(DEFAULT_CRISES_CATALOG),
    };
    crisesRel.catalog.sociology.sync_radius_base_ly = 5.0;

    const state = createCivilization({
      seed: 'crises-propulsion-test',
      humanReference: true,
      instability: true,
      evolution: {
        n_worlds: 2,
        initial_points: 120,
        initial_stock_t: 60,
        capability_points: { space: 35, energy: 25 },
      },
    });

    // Sociology calibration updates r_sync_ly cleanly
    const view = projectSeat(state, undefined, DEFAULT_MECHANICS, undefined, undefined, crisesRel);
    expect(view['self.telemetry'].r_sync_ly).toBeGreaterThanOrEqual(4.9);

    // Internal crisis drill triggers planetary_thermal_overshoot and records bilingual edition
    const res = triggerCrisisDrill(state, { crisis_id: 'planetary_thermal_overshoot' }, crisesRel);
    expect(res.triggered).toBe('crisis:planetary_thermal_overshoot');
    const afterCrisis = projectSeat(state, undefined, DEFAULT_MECHANICS, undefined, undefined, crisesRel);
    expect(afterCrisis['self.telemetry'].instability.last_event).toMatchObject({
      kind: 'custom_crisis',
      crisis_id: 'planetary_thermal_overshoot',
      edition: { revision: 1 },
    });

    // Sublight propulsion ladder: capability lookup yields laser_sail (0.22c) at space=35, energy=25,
    // while actual dispatch without an active Dyson swarm falls back to icf_fusion (0.15c, 11.5 t/ly > 10 t/ly).
    const tier = resolvePropulsionTier(35, 25);
    expect(tier.id).toBe('laser_sail');
    expect(tier.speed_c).toBe(0.22);
    expect(lorentzGamma(tier.speed_c)).toBeGreaterThan(1.02);
    expect(gmcErosionMultiplier(0.004, 150)).toBeCloseTo(1.6, 5);

    const fusion010 = resolvePropulsionTier(0, 0);
    const icf015 = resolvePropulsionTier(20, 15);
    const torch035 = resolvePropulsionTier(80, 60);
    expect(propellantPerLyOf(icf015)).toBeGreaterThan(propellantPerLyOf(fusion010));
    expect(propellantPerLyOf(torch035)).toBeGreaterThan(propellantPerLyOf(icf015));

    // Without Dyson swarm online, dispatch falls back to onboard icf_fusion (0.15c, 46t consumables for 4 ly)
    expect(resolvePropulsionTier(35, 25, undefined, 0).id).toBe('icf_fusion');
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: '019a8700-0000-7000-8000-000000000776',
      base_view_version: state.view_version,
      action: { type: 'dispatch_expedition', target_node_id: 'B' },
    });
    expect(state.expeditions.at(-1)!.route.speed_c).toBe(0.15);
    // Initial 60t stock minus 4t planetary_thermal_overshoot repair parts = 56t; minus 4 ly * 11.5 t/ly = 10t payload!
    expect(state.expeditions.at(-1)!.route.payload_t).toBeCloseTo(56 - 4 * 11.5, 5);

    // Once an active Dyson batch is online in orbit, beamed laser_sail (0.22c, 7.5 t/ly) engages
    // and energy_balance exposes orbital_intercepted_w alongside planetary grid generated_w!
    state.evolution.home_freight.stock = 100;
    state.evolution.swarm.batches.push({
      host: 'A',
      spectral_type: 'G',
      online_year: 0,
      plan: {
        mass_t: 15,
        radius_au: 1,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'pair',
        radiator_share: 0.25,
        temperature_k: 300,
        vent_lon: 0,
        vent_lat: 0,
      },
    });
    const withSwarmView = projectSeat(state);
    expect(withSwarmView['self.telemetry'].energy_balance.orbital_intercepted_w).toBeCloseTo(
      withSwarmView['self.dyson']!.intercepted_w!,
      -10,
    );
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: '019a8700-0000-7000-8000-000000000777',
      base_view_version: state.view_version,
      action: { type: 'dispatch_expedition', target_node_id: 'C' },
    });
    expect(state.expeditions.at(-1)!.route.speed_c).toBe(0.22);
    expect(state.expeditions.at(-1)!.route.payload_t).toBeCloseTo(100 - 4.5 * 7.5, 5);
  });

  it('couples GMC habitat_load_mult into live habitat wattage, simulates autonomous branch speciation & radio wavefronts, and enforces Gough MS evolution & crustal reserve limits', () => {
    // 1. GMC habitat load multiplier truly raises habitat required_w and clears after expiry
    const gmcState = createCivilization({ seed: 'gmc-habitat-load', humanReference: true, instability: false, hazards: true });
    gmcState.evolution.habitat!.required_w = 1_000_000;
    const baseReq = projectSeat(gmcState)['self.telemetry'].energy_balance.habitat!.required_w;
    expect(baseReq).toBeCloseTo(1_000_000, 1);
    triggerHazardDrill(gmcState, { target: 'molecular_cloud' });
    const gmcReq = projectSeat(gmcState)['self.telemetry'].energy_balance.habitat!.required_w;
    expect(gmcReq).toBeCloseTo(1_250_000, 1);
    const afterGmc = advanceToRealSeconds(gmcState, 350 * 60);
    expect(afterGmc['self.telemetry'].energy_balance.habitat!.required_w).toBeCloseTo(1_000_000, 1);

    // 2. Autonomous detached colony evolves causally, speciates after 40 generations (1,000 yr @ 25 yr/gen), and emits a 1.00c radio wavefront
    const branchState = createCivilization({
      seed: 'branch-speciation',
      humanReference: true,
      instability: false,
      hazards: false,
      evolution: { facilities: { observatory: 30 } },
    });
    branchState.nodes.push({
      node_id: 'B',
      last_confirmed_status: 'confirmed',
      t_source_sim_s: 0,
      t_arrive_sim_s: 4 * SIM_SECONDS_PER_YEAR,
    });
    branchState.coordination.B = { mode: 'detached', t_decided_sim_s: 0 };

    // At 10 yr: light-cone observed isolation is 6 yr (< 20 yr emission onset) -> no branch radio wavefront yet
    const early = advanceToRealSeconds(branchState, 10 * 60);
    expect(early['self.network'].autonomous_branches?.[0]).toMatchObject({
      node_id: 'B',
      diverged: false,
    });
    expect(early['lightcone.wavefronts'].some(w => w.event_id === 'branch:B')).toBe(false);

    // At 1,050 yr: observed isolation = 1,046 yr (~41.8 generations >= 40) -> speciated + branch radio wavefront arrives!
    const late = advanceToRealSeconds(branchState, 1_050 * 60);
    const branch = late['self.network'].autonomous_branches?.find(b => b.node_id === 'B')!;
    expect(branch.diverged).toBe(true);
    expect(branch.branch_species_id).toContain('#B');
    const branchWf = late['lightcone.wavefronts'].find(w => w.event_id === 'branch:B');
    expect(branchWf).toBeDefined();
    expect(branchWf!.phenomenon_edition?.name['zh-CN']).toContain('分化自治文明');

    // 3. Gough (1981) main-sequence brightening & single-planet crustal depletion boundary
    const sunNow = mainSequenceEvolution('G', 4.6);
    expect(sunNow.luminosity_multiplier).toBeCloseTo(1.0, 2);
    expect(sunNow.late_ms_warning).toBe(false);
    const oldF = mainSequenceEvolution('F', 4.5);
    expect(oldF.late_ms_warning).toBe(true);
    expect(oldF.luminosity_multiplier).toBeGreaterThan(1.3);
    expect(oldF.temp_shift_k).toBeGreaterThan(15);
    expect(late['self.telemetry'].sector?.stellar_evolution?.ms_lifetime_gyr).toBeCloseTo(10, 1);

    // Crustal depletion activates on single planet once installed_t > 180 t, then clears when n_worlds >= 2
    const crustState = createCivilization({
      seed: 'crustal-limit',
      humanReference: true,
      instability: false,
      evolution: { n_worlds: 1, facilities: { workshop: 240 } },
    });
    const depletedView = projectSeat(crustState);
    expect(depletedView['self.network'].home_freight.resource_efficiency).toBeLessThan(0.95);
    crustState.evolution.n_worlds = 2;
    const orbitalView = projectSeat(crustState);
    expect(orbitalView['self.network'].home_freight.resource_efficiency).toBeUndefined();
  });
});
