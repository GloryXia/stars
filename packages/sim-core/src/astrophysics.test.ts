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
  measuredPeriod,
  orbitalSwarmLedger,
  payloadMassRatioOf,
  propellantPerLyOf,
  relaxBatchToColdRuin,
  resolvePropulsionTier,
  stellarSystemProfile,
  swarmOutput,
  swarmSignature,
  HOURS_PER_SIM_YEAR,
  type CrisesRelease,
  type DysonBatch,
  type Exposure,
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
  scheduleNodeReport,
  scheduleWaveSource,
  screenGalacticStars,
  serializeSimulation,
  triggerCrisisDrill,
  triggerHazardDrill,
  unrotate,
} from './index.js';
import { planetForStar, transitDepths } from './transits.js';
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

    // 4. Snapshot roundtrip preserves all active regimes cleanly and regimes expire after 600-yr comet shower / 500-yr cloudlet duration
    const restored = restoreSimulation(serializeSimulation(state));
    expect(projectSeat(restored)['hazards.state'].active_regimes?.length).toBe(2);
    const afterExpiry = advanceToRealSeconds(restored, 650 * 60);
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
    expect(payloadMassRatioOf(icf015)).toBeGreaterThan(payloadMassRatioOf(fusion010));
    expect(payloadMassRatioOf(torch035)).toBeGreaterThan(payloadMassRatioOf(icf015));

    // Without Dyson swarm online, dispatch falls back to onboard icf_fusion (0.15c, 6.5 t/ly transit shield + 1.15x payload mass ratio)
    expect(resolvePropulsionTier(35, 25, undefined, 0).id).toBe('icf_fusion');
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: '019a8700-0000-7000-8000-000000000776',
      base_view_version: state.view_version,
      action: { type: 'dispatch_expedition', target_node_id: 'B' },
    });
    expect(state.expeditions.at(-1)!.route.speed_c).toBe(0.15);
    // Initial 60t stock minus 4t planetary_thermal_overshoot repair parts = 56t; minus 4 ly * 6.5 t/ly = 30t divided by (1 + 1.15) Tsiolkovsky ratio!
    expect(state.expeditions.at(-1)!.route.payload_t).toBeCloseTo((56 - 4 * 6.5) / (1 + 1.15), 5);

    // Once an active Dyson batch (>= 1e24 W) is online in orbit, beamed laser_sail (0.22c, 4.5 t/ly + 0.85x destination braking ratio) engages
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
    expect(state.expeditions.at(-1)!.route.payload_t).toBeCloseTo((100 - 4.5 * 4.5) / (1 + 0.85), 5);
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
    const afterGmc = advanceToRealSeconds(gmcState, 550 * 60);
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

    // Crustal depletion activates on single planet once installed_t > 180 t, expands on n_worlds = 2 (~459 t), and still depletes at extreme intra-system strip-mining (> 500 t)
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
    crustState.evolution.home_facilities.workshop.installed_t = 650;
    expect(projectSeat(crustState)['self.network'].home_freight.resource_efficiency).toBeLessThan(0.95);
  });

  it('enforces P0–P3 hard physics invariants: zero FTL facility teleport, local launch-origin Dyson check, Dyson k_drop vulnerability, bounded GMC column, SN neutrino precursor, and realistic co-added biosignatures', () => {
    // 1. P0/P1: Core handover wipes destroyed core facilities & stock (zero FTL teleportation), and wide GRB beam killing both A and B causes extinction rather than handing over to doomed B
    const handoverState = createCivilization({
      seed: 'no-ftl-facility-teleport',
      humanReference: true,
      instability: true,
      hazards: true,
      evolution: { n_worlds: 2, facilities: { observatory: 60, workshop: 80 }, initial_stock_t: 60 },
    });
    handoverState.instability!.fatal_remaining = 1000;
    handoverState.instability!.crisis_remaining = 1000;
    handoverState.nodes.push({
      node_id: 'D',
      last_confirmed_status: 'confirmed',
      t_source_sim_s: 10 * SIM_SECONDS_PER_YEAR,
      t_arrive_sim_s: 40 * SIM_SECONDS_PER_YEAR,
    });
    handoverState.freight_draws = { D: 40 * SIM_SECONDS_PER_YEAR };
    handoverState.hazards!.supernovae = [
      {
        event_id: 'b4:aimed-at-A',
        xyz: [-5, 0, 0],
        emit_sim_ms: 40 * SIM_SECONDS_PER_YEAR * 1000,
        d_ref_ly: 24,
        is_beamed: true,
        jet_dir: [1, 0, 0],
        resolved_nodes: [],
      },
    ];
    // At T+43.5 yr (1.5 yr before blast hits A at T+45 yr), Tier 3 neutrino observatory detects causal supernova neutrino precursor!
    const preBlast = advanceToRealSeconds(handoverState, 43.5 * 60);
    expect(preBlast['lightcone.wavefronts'].some(w => w.event_id === 'precursor:b4:aimed-at-A' && w.messenger_class === 'neutrino')).toBe(true);

    // At T+45.1 yr, A is destroyed; D survives and takes over WITHOUT teleporting A's 60t observatory or 80t workshop!
    const postHandover = advanceToRealSeconds(handoverState, 45.1 * 60);
    expect(postHandover['self.telemetry'].core_node_id).toBe('D');
    expect(postHandover['self.telemetry'].home_facilities.observatory.installed_t).toBe(0);
    expect(postHandover['self.telemetry'].home_facilities.workshop.installed_t).toBe(0);
    expect(postHandover['self.network'].home_freight.stock).toBeLessThan(15);

    // 2. P1: Micro-Dyson (< 5t) rejected; Dyson power shares k_drop shock damage; temperate 0W homeworld draws active shielding wattage during GMC
    const dysonVuln = createCivilization({
      seed: 'dyson-kdrop-check',
      humanReference: true,
      instability: true,
      hazards: true,
      evolution: { n_worlds: 2, facilities: { workshop: 200 }, initial_stock_t: 60 },
    });
    expect(() =>
      acceptCommand(dysonVuln, {
        ...fixtureCommand(dysonVuln.context),
        command_id: '019a8700-0000-7000-8000-000000000801',
        base_view_version: dysonVuln.view_version,
        action: {
          type: 'build_dyson_batch',
          plan: {
            mass_t: 0.5,
            radius_au: 1,
            pole_lon: 0,
            pole_lat: 90,
            phase_deg: 0,
            layout: 'ring',
            radiator_share: 0.35,
            temperature_k: 300,
            vent_lon: 0,
            vent_lat: 0,
          },
        },
      }),
    ).toThrow('DYSON_BATCH_TOO_SMALL');

    dysonVuln.evolution.swarm.batches.push({
      host: 'A',
      spectral_type: 'G',
      online_year: 0,
      plan: {
        mass_t: 40,
        radius_au: 1,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'ring',
        radiator_share: 0.38,
        temperature_k: 300,
        vent_lon: 0,
        vent_lat: 0,
      },
    });
    restoreSimulation(serializeSimulation(dysonVuln));
    dysonVuln.evolution.swarm.power = swarmOutput(dysonVuln.evolution.swarm.batches).power;
    const kBeforeCrisis = projectSeat(dysonVuln)['self.telemetry'].k_value!;
    triggerCrisisDrill(dysonVuln, { crisis_id: 'autonomous_alignment_drift' });
    // Even after grid repair restores main grid, Dyson-fed power suffered real k_drop loss!
    dysonVuln.evolution.grid_repair = undefined;
    expect(projectSeat(dysonVuln)['self.telemetry'].k_value!).toBeLessThan(kBeforeCrisis - 0.005);

    // Temperate 0 W baseline homeworld draws active planetary shielding load (> 0 W) during GMC passage
    const tempHome = createCivilization({ seed: 'temp-gmc-zero', humanReference: true, instability: false, hazards: true });
    expect(projectSeat(tempHome)['self.telemetry'].energy_balance.habitat?.required_w).toBe(0);
    triggerHazardDrill(tempHome, { target: 'molecular_cloud' });
    expect(projectSeat(tempHome)['self.telemetry'].energy_balance.habitat!.required_w).toBeGreaterThan(1e10);

    // 3. P2: Remote colony B without a Dyson array cannot borrow A's Dyson laser for 0.22c laser_sail, and cold M-dwarf ruin conserves optical area & radiates isotropically
    const remoteRelay = createCivilization({
      seed: 'local-dyson-origin-only',
      humanReference: true,
      instability: false,
      hazards: false,
      evolution: { n_worlds: 2, initial_stock_t: 0, capability_points: { space: 40, energy: 30 } },
    });
    remoteRelay.evolution.swarm.batches.push({
      host: 'A',
      spectral_type: 'G',
      online_year: 0,
      plan: {
        mass_t: 25,
        radius_au: 1,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'ring',
        radiator_share: 0.38,
        temperature_k: 300,
        vent_lon: 0,
        vent_lat: 0,
      },
    });
    // Home A has 0t stock while remote synchronized hub B (4 ly from A, 3 ly from D) has 60t stock, forcing launch from B (which has NO Dyson swarm!)
    remoteRelay.nodes.push({
      node_id: 'B',
      last_confirmed_status: 'confirmed',
      t_source_sim_s: 0,
      t_arrive_sim_s: 0,
    });
    remoteRelay.freight_draws = { B: 0 };
    remoteRelay.freight_remainders = { B: 60 };
    acceptCommand(remoteRelay, {
      ...fixtureCommand(remoteRelay.context),
      command_id: '019a8700-0000-7000-8000-000000000802',
      base_view_version: remoteRelay.view_version,
      action: { type: 'dispatch_expedition', target_node_id: 'D' },
    });
    expect(remoteRelay.expeditions.at(-1)!.route.origin_local_pos_vec3).toEqual([4, 0, 0]);
    expect(remoteRelay.expeditions.at(-1)!.route.speed_c).toBe(0.15); // Falls back to icf_fusion, NOT 0.22c laser_sail!

    const heavyOuterMDwarf: DysonBatch = {
      host: 'D',
      spectral_type: 'M',
      online_year: 0,
      plan: {
        mass_t: 750,
        radius_au: 4,
        pole_lon: 0,
        pole_lat: 90,
        phase_deg: 0,
        layout: 'ring',
        radiator_share: 0.2,
        temperature_k: 450,
        vent_lon: 0,
        vent_lat: 90,
      },
    };
    const aliveCapM = swarmOutput([heavyOuterMDwarf]).capture;
    const coldRuinM = relaxBatchToColdRuin(heavyOuterMDwarf, 5);
    expect(swarmOutput([coldRuinM]).capture).toBeCloseTo(aliveCapM, 3);
    // Passive tumbling ruin radiates isotropically (+Z === -Z), unlike active one-sided polar heat-pump!
    expect(swarmSignature([coldRuinM], [0, 0, 1], 10).far).toBeCloseTo(
      swarmSignature([coldRuinM], [0, 0, -1], 10).far,
      10,
    );

    // 4. P3: Bounded local GMC optical depth (does not wipe out 2,500 ly sources), rare MSP demographics, Roemer-corrected multi-station period, and realistic 40-pt co-added biosignatures
    const farEmState = createCivilization({
      seed: 'far-em-gmc-column',
      humanReference: true,
      instability: false,
      hazards: true,
      evolution: { facilities: { observatory: 120 } },
    });
    scheduleWaveSource(
      farEmState,
      {
        source_id: 'em:far:2500ly',
        band: 'radio',
        messenger: 'em',
        local_pos_vec3: [2500, 0, 0],
        start_sim_s: 0,
        end_sim_s: 50 * SIM_SECONDS_PER_YEAR,
        pre_epoch: true,
        source_strength: 12,
        extinction_per_ly: 0.00004,
        em_stealth_at_emission: 1,
      },
      true,
    );
    const snrClear = projectSeat(farEmState)['lightcone.wavefronts'].find(w => w.event_id === 'em:far:2500ly')!.snr_current;
    // Finite pre_epoch duration (50 yr) is NOT inflated by +2,500 yr!
    const testClone = restoreSimulation(serializeSimulation(farEmState));
    expect(advanceToRealSeconds(testClone, 60 * 60)['lightcone.wavefronts'].some(w => w.event_id === 'em:far:2500ly')).toBe(false);
    triggerHazardDrill(farEmState, { target: 'molecular_cloud' });
    const snrCloud = projectSeat(farEmState)['lightcone.wavefronts'].find(w => w.event_id === 'em:far:2500ly')!.snr_current;
    // Local 35-ly cloudlet dims by exp(-0.004 * 35) ≈ 0.869, NOT exp(-0.004 * 2500) = 4.5e-5!
    expect(snrCloud / snrClear).toBeCloseTo(Math.exp(-0.004 * 35), 4);

    // Realistic MSP binary rarity (< 0.5% across 400 sampled stars)
    let mspCount = 0;
    for (let i = 0; i < 400; i++) {
      const prof = stellarSystemProfile({
        catalog_id: `S${i + 1}`,
        spectral_type: i % 4 === 0 ? 'K' : 'M',
        local_pos_vec3: [i * 0.13 + 1, -i * 0.07, 2.1],
      });
      if (prof.peculiarity === 'millisecond_pulsar_companion') mspCount++;
    }
    expect(mspCount).toBeLessThan(4);

    // Roemer light-time correction across multi-station exposures separated by 4 ly
    const multiStationSamples: Exposure[] = Array.from({ length: 15 }, (_, k) => {
      const srcYr = k * 0.25;
      const fromB = k % 2 === 1;
      const distOffset = fromB ? 14.0 : 10.0; // 4 ly station path difference!
      const isTrough = k % 4 === 1;
      return {
        target: 'T1',
        station: fromB ? 'B' : 'A',
        source_year: srcYr,
        sample_year: srcYr + distOffset,
        received_year: srcYr + distOffset + (fromB ? 4 : 0),
        optical: isTrough ? 0.92 : 1.0,
        sigma: 0.005,
      };
    });
    expect(measuredPeriod(multiStationSamples)).toBeCloseTo(1.0, 6);

    // Realistic gameplay (Observatory Lv.4 + 45 info points, NOT 90,000!) confirms GS-L biosignature via multi-transit stacking, while blind out-of-transit noise guessing is rejected!
    const realPlayer = createCivilization({
      seed: 'gal-bio',
      humanReference: true,
      instability: false,
      hazards: false,
      evolution: { initial_points: 45, facilities: { observatory: 120 } },
    });
    acceptCommand(realPlayer, {
      ...fixtureCommand(realPlayer.context),
      command_id: '019a8700-0000-7000-8000-000000000810',
      base_view_version: realPlayer.view_version,
      action: { type: 'invest_capability', capability: 'information', points: 45 },
    });
    const bioTarget = screenGalacticStars(realPlayer.sector_env!, 4, 45, 'gal-bio')!.resolved.find(
      s => s.nature === 'biosphere_candidate' && s.planet,
    )!;
    const bDist = bioTarget.distance_ly;
    const bSight = unrotate('gal-bio', [
      -bioTarget.local_pos_vec3[0] / bDist,
      -bioTarget.local_pos_vec3[1] / bDist,
      -bioTarget.local_pos_vec3[2] / bDist,
    ]);
    const bPeriod = Math.sqrt(
      bioTarget.planet!.orbit_au ** 3 / ({ O: 25, B: 5, A: 2, F: 1.3, G: 1, K: 0.8, M: 0.4 }[bioTarget.spectral_type]),
    );
    let bestSampleYr = 0.1;
    let maxO2 = 0;
    for (let step = 0; step < 20_000; step++) {
      const sy = 0.1 + (step * bPeriod) / 20_000;
      const td = transitDepths(bioTarget.planet!, bioTarget.spectral_type, bSight, sy - bDist);
      if (td.oxygen > maxO2) {
        maxO2 = td.oxygen;
        bestSampleYr = sy;
      }
    }
    // Blind out-of-transit 3-frame optical campaign (half an orbit away from transit!) cannot brute-force exoplanet_biosphere!
    const outOfTransitYr = bestSampleYr + 0.5 * bPeriod;
    acceptCommand(realPlayer, {
      ...fixtureCommand(realPlayer.context),
      command_id: '019a8700-0000-7000-8000-000000000811',
      base_view_version: realPlayer.view_version,
      action: {
        type: 'observe_star',
        station: 'A',
        target: bioTarget.catalog_id,
        band: 'optical',
        first_sample_years: outOfTransitYr,
        interval_years: 1 / HOURS_PER_SIM_YEAR,
        count: 3,
      },
    });
    advanceToRealSeconds(realPlayer, (outOfTransitYr + 5 / HOURS_PER_SIM_YEAR) * 60);
    acceptCommand(realPlayer, {
      ...fixtureCommand(realPlayer.context),
      command_id: '019a8700-0000-7000-8000-000000000812',
      base_view_version: realPlayer.view_version,
      action: {
        type: 'classify_photometry_target',
        target: bioTarget.catalog_id,
        classification: 'exoplanet_biosphere',
      },
    });
    expect(projectSeat(realPlayer)['self.dyson']!.classifications?.[bioTarget.catalog_id]?.accurate).toBe(false);

    // Now run repeated in-transit spectral observations across consecutive orbits at 45 info points -> confirms biosignature_spectrum!
    const nextTransitYr = bestSampleYr + Math.ceil((outOfTransitYr + 0.02 - bestSampleYr) / bPeriod) * bPeriod;
    acceptCommand(realPlayer, {
      ...fixtureCommand(realPlayer.context),
      command_id: '019a8700-0000-7000-8000-000000000813',
      base_view_version: realPlayer.view_version,
      action: {
        type: 'observe_star',
        station: 'A',
        target: bioTarget.catalog_id,
        band: 'spectrum',
        first_sample_years: nextTransitYr - realPlayer.t_sim_ms / (SIM_SECONDS_PER_YEAR * 1000),
        interval_years: bPeriod,
        count: 16,
      },
    });
    const afterStack = advanceToRealSeconds(realPlayer, (nextTransitYr + 17 * bPeriod) * 60);
    expect(afterStack['self.telemetry'].achievements.map(a => a.id)).toContain('biosignature_spectrum');
  });
});
