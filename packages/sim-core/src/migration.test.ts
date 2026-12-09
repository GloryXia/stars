import { describe, expect, it } from 'vitest';
import { DEV_CONTEXT, SIM_SECONDS_PER_YEAR, seatViewSchema } from '@stars/contracts';
import {
  advanceSimulation,
  createCivilization,
  migrateLegacySnapshotToV12,
  projectSeat,
  restoreSimulation,
  SimError,
} from './index.js';

/**
 * Construct an authentic pre-v12 (`snapshot_version: 11`) simulation snapshot matching
 * the production schema from git HEAD before the v12 refactor.
 */
function buildAuthenticV11Snapshot(options: {
  context?: typeof DEV_CONTEXT;
  seed?: string;
  extinct?: boolean;
  overspentPoints?: boolean;
} = {}): Record<string, unknown> {
  const base = createCivilization({
    context: options.context ?? DEV_CONTEXT,
    seed: options.seed ?? 'legacy-v11-player-seed',
  });
  advanceSimulation(base, 40);
  const raw = structuredClone(base) as unknown as Record<string, unknown>;
  const tSimMs = Number(raw.t_sim_ms);
  const tSimS = tSimMs / 1000;
  const yearMs = SIM_SECONDS_PER_YEAR * 1000;

  raw.snapshot_version = 11;

  // Replace unified v12 hazards + defense_policy with v11 b1a + cataclysms + sentinel + stealth + operations
  delete raw.hazards;
  delete raw.defense_policy;
  delete raw.beacon;

  raw.b1a = {
    seed: `${options.seed ?? 'legacy'}:b1a`,
    impact_sim_ms: tSimMs + 12 * yearMs,
    last_checked_sim_ms: tSimMs,
    last_outcome: 'intercepted',
  };
  raw.cataclysms = {
    seed: `${options.seed ?? 'legacy'}:cataclysms`,
    next_b2_sim_ms: tSimMs + 8 * yearMs,
    next_b3_sim_ms: tSimMs + 15 * yearMs,
    b4_bursts: [
      {
        event_id: 'sn-legacy-01',
        xyz: [26.4, -8.2, 1.1],
        emit_sim_ms: tSimMs + 40 * yearMs,
        d_ref_ly: 28,
        is_beamed: false,
        jet_dir: [1, 0, 0],
        resolved_nodes: [],
      },
    ],
    recent_events: [
      {
        kind: 'b2',
        t_sim_s: Math.max(0, tSimS - SIM_SECONDS_PER_YEAR),
        node_id: 'A',
      },
    ],
  };
  raw.sentinel = {
    auto_deflect: true,
    auto_detach_overload: false,
    legacy_flag: 'ignored',
  };
  raw.stealth = { mode: 'quiet', emission_cap: 0.4 };
  raw.operations = { queued: [] };
  raw.station_access = { policy: 'closed' };
  raw.joint_projects = [];

  // Populate authentic v11 evolution fields
  const evo = raw.evolution as Record<string, unknown>;
  const fac = evo.home_facilities as Record<string, Record<string, unknown>>;
  fac.extractor = { count: 2, installed_t: 42 };
  fac.observatory = { count: 0, installed_t: 0 };
  fac.planetary_defense = { count: 0, installed_t: 0 };
  evo.tech_levels_5 = {
    obs: 2,
    strike: 1,
    persist: 3,
    stealth: 2,
    beacon: 1,
  };
  evo.grid_spares_t = 12;
  evo.lockup_until_sim_ms = tSimMs - 1000;
  evo.construction_economy = { mode: 'legacy' };
  evo.construction_supply = { rate: 1 };
  evo.species_programme = { tier: 1 };
  evo.progression_model = 'v11';
  evo.allocation_plan = { power_plant: 1 };
  evo.plan_target_level = 3;
  (evo.storage as Record<string, unknown>).charge_fraction = 0.5;
  (evo.home_freight as Record<string, unknown>).feedstock = 20;
  evo.build_queue = [
    {
      dimension: 'workshop',
      unit_mass_t: 15,
      plan_index: 0,
    },
    {
      // Obsolete extractor item should map cleanly to workshop
      dimension: 'extractor',
      unit_mass_t: 10,
      plan_index: 1,
    },
  ];
  if (options.overspentPoints) {
    evo.capability_points = {
      energy: 6,
      industry: 6,
      space: 6,
      information: 6,
      survival: 6,
    };
    evo.spent_points = 30;
  }

  // Inject v11 observation fields (telescope + decoy + xray_shock)
  const obs = raw.observation as Record<string, unknown>;
  obs.theta_deg = 42.5;
  obs.phi_deg = -11.2;
  obs.omega_deg2 = 300;
  obs.dwell_anchor_sim_ms = tSimMs;
  obs.slew_ready_sim_ms = tSimMs;
  obs.sources = [
    {
      source_id: 'src-valid-ir',
      band: 'ir',
      messenger: 'em',
      start_sim_s: 0,
      end_sim_s: null,
      pre_epoch: false,
      source_strength: 0.05,
      extinction_per_ly: 0.01,
      local_pos_vec3: [4.2, 1.5, -0.3],
      local_velocity_vec3: [0.001, 0, 0],
      progenitor_unstable: false,
      is_decoy: false,
      is_predecessor_monument: false,
    },
    {
      source_id: 'src-legacy-decoy',
      band: 'radio',
      messenger: 'em',
      start_sim_s: 0,
      source_strength: 0.02,
      extinction_per_ly: 0,
      local_pos_vec3: [8, 2, 0],
      is_decoy: true,
    },
    {
      source_id: 'src-legacy-xray',
      band: 'xray_shock',
      messenger: 'em',
      start_sim_s: 0,
      source_strength: 1.0,
      extinction_per_ly: 0,
      local_pos_vec3: [10, 0, 0],
    },
  ];

  // Inject v11 expedition with cargo + relay_only status, and frontier request with relay_only
  raw.expeditions = [
    {
      route: {
        exp_id: 'exp-legacy-1',
        target_node_id: 'B',
        t_launch_sim_s: 0,
        eta_sim_s: Math.max(10, tSimS + 5 * SIM_SECONDS_PER_YEAR),
        origin_local_pos_vec3: [0, 0, 0],
        target_local_pos_vec3: [4.2, 1.5, -0.3],
        speed_c: 0.1,
        status: 'relay_only',
        cargo: { payload_t: 25, kind: 'seed' },
      },
      authorized: true,
      arrived: false,
      joined: false,
      outcome: 'relay_only',
    },
  ];
  raw.requests = [
    {
      request_id: 'req-legacy-1',
      intent: 'join',
      t_created_sim_s: 0,
      status: 'relay_only',
      target_node_id: 'B',
    },
  ];

  // Inject v11 events including obsolete kinds
  raw.events = [
    ...(Array.isArray(raw.events) ? raw.events : []),
    { kind: 'deployment', t_sim_s: tSimS, exp_id: 'exp-legacy-1' },
    { kind: 'joint_request', t_sim_s: tSimS, project_id: 'jp-1' },
  ];

  // Inject v11 extinction report (with posthumous_callbacks & physical_remnants)
  if (options.extinct) {
    raw.extinction = {
      extinct: true,
      cause: 'B4_Supernova',
      t_extinct_sim_s: Math.max(1, tSimS - 10),
      posthumous_callbacks: [{ id: 'cb-1', deliver_at_sim_s: tSimS + 100 }],
      physical_remnants: [{ kind: 'monument', node_id: 'A' }],
    };
  } else {
    raw.extinction = {
      extinct: false,
      posthumous_callbacks: [],
    };
  }

  return raw;
}

describe('pre-v12 to v12 civilization snapshot migration', () => {
  it('migrates an authentic active v11 snapshot losslessly to v12 and stays idempotent', () => {
    const legacy = buildAuthenticV11Snapshot();

    // restoreSimulation itself stays strictly v12
    expect(() => restoreSimulation(legacy)).toThrow();

    const result = migrateLegacySnapshotToV12(legacy);
    expect(result.migrated).toBe(true);
    expect(result.fromVersion).toBe(11);
    expect(result.state.snapshot_version).toBe(12);
    expect(result.notes.length).toBeGreaterThan(0);

    // Facilities & tech upgrades preserved
    const fac = result.state.evolution.home_facilities;
    expect(fac.observatory.installed_t).toBeGreaterThanOrEqual(30); // obs lv2 -> 30t
    expect(fac.planetary_defense.installed_t).toBeGreaterThanOrEqual(45); // max(strike 1, persist 3) -> 45t
    expect(fac.workshop.installed_t).toBeGreaterThanOrEqual(42); // extractor merged into workshop
    expect(result.state.evolution.capability_points.survival).toBeGreaterThanOrEqual(4); // stealth lv2 -> +4
    expect(result.state.evolution.capability_points.information).toBeGreaterThanOrEqual(2); // beacon lv1 -> +2

    // Build queue mapped extractor -> workshop and stripped plan_index
    expect(result.state.evolution.build_queue.map(q => q.dimension)).toEqual(['workshop', 'workshop']);

    // Hazards & defense_policy preserved from b1a + cataclysms + sentinel
    expect(result.state.hazards?.supernovae.some(sn => sn.event_id === 'sn-legacy-01')).toBe(true);
    expect(result.state.hazards?.recent_events.some(ev => ev.kind === 'stellar_storm' && ev.node_id === 'A')).toBe(true);
    expect(result.state.defense_policy.auto_deflect).toBe(true);
    expect(result.state.defense_policy.auto_detach_overload).toBe(false);

    // Observation sanitized: xray_shock & is_decoy dropped, valid ir kept without decoy/velocity fields
    expect(result.state.observation?.sources.some(s => s.source_id === 'src-valid-ir')).toBe(true);
    expect(result.state.observation?.sources.some(s => s.source_id === 'src-legacy-decoy')).toBe(false);
    expect(result.state.observation?.sources.some(s => s.source_id === 'src-legacy-xray')).toBe(false);

    // Expeditions & requests converted relay_only -> incomplete
    expect(result.state.expeditions[0]?.route.status).toBe('incomplete');
    expect(result.state.expeditions[0]?.outcome).toBe('incomplete');
    expect(result.state.requests[0]?.status).toBe('incomplete');

    // Projection matches strict v12 contract schema and advances cleanly
    const view = projectSeat(result.state);
    expect(() => seatViewSchema.parse(view)).not.toThrow();

    const prevSimMs = result.state.t_sim_ms;
    advanceSimulation(result.state, result.state.t_real_s + 20);
    expect(result.state.t_sim_ms).toBeGreaterThan(prevSimMs);

    // Idempotent on already-v12 snapshot
    const second = migrateLegacySnapshotToV12(result.state);
    expect(second.migrated).toBe(false);
    expect(second.fromVersion).toBe(12);
    expect(second.notes).toEqual([]);
  });

  it('migrates an extinct v11 snapshot (B4_Supernova) with posthumous callbacks and remnants', () => {
    const legacy = buildAuthenticV11Snapshot({ extinct: true, seed: 'legacy-extinct-v11' });
    const result = migrateLegacySnapshotToV12(legacy);

    expect(result.migrated).toBe(true);
    expect(result.state.extinction.extinct).toBe(true);
    if (result.state.extinction.extinct) {
      expect(result.state.extinction.cause).toBe('Supernova_Blast');
    }

    const view = projectSeat(result.state);
    expect(() => seatViewSchema.parse(view)).not.toThrow();
    expect(view['extinction.report'].extinct).toBe(true);
  });

  it('preserves capability point solvency when legacy spent_points exceed v12 earned baseline', () => {
    const legacy = buildAuthenticV11Snapshot({ overspentPoints: true, seed: 'legacy-overspent-v11' });
    const result = migrateLegacySnapshotToV12(legacy);

    expect(result.migrated).toBe(true);
    const view = projectSeat(result.state);
    expect(result.state.evolution.initial_points + view['self.telemetry'].evo_points_earned_total)
      .toBeGreaterThanOrEqual(result.state.evolution.spent_points);
    expect(view['self.telemetry'].evo_points_avail).toBeGreaterThanOrEqual(0);
  });

  it('rejects unsupported ancient snapshot versions cleanly', () => {
    const legacy = buildAuthenticV11Snapshot();
    legacy.snapshot_version = 5;
    expect(() => migrateLegacySnapshotToV12(legacy)).toThrow(SimError);
  });
});
