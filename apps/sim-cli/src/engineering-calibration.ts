import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import { acceptCommand, advanceSimulation, createCivilization, fixtureCommand, powerReading, projectSeat } from '@stars/sim-core';

const routes = ['home', 'near_sync', 'far_autonomous'] as const;
type Route = (typeof routes)[number];
const horizonYears = 5000;
const seedCount = Number(process.argv[2] ?? 100);
if (!Number.isSafeInteger(seedCount) || seedCount < 1) throw new Error('Expected a positive seed count');

function run(route: Route, seed: string) {
  const state = createCivilization({ seed });
  let blackoutMs = 0;
  let firstWarningMs: number | null = null;
  const msPerYear = 1000 * SIM_SECONDS_PER_YEAR;

  function visit(year: number) {
    advanceSimulation(state, year * 60, undefined, elapsed => {
      if (state.extinction.extinct) return;
      if (state.evolution.grid_repair && powerReading(state.evolution).used_w === 0) blackoutMs += elapsed;
      const warning = state.hazards?.detected_sim_ms ?? Infinity;
      if (Number.isFinite(warning) && firstWarningMs === null) firstWarningMs = warning;
    });
    return projectSeat(state);
  }

  let sequence = 0;
  function submit(action: SeatCommandEnvelope['action']) {
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      action,
      base_view_version: state.view_version,
      command_id: '019a8700-0000-7000-8000-' + String(++sequence).padStart(12, '0'),
    });
  }

  submit({ type: 'enqueue_construction', dimension: 'observatory' });
  submit({ type: 'enqueue_construction', dimension: 'planetary_defense' });
  submit({ type: 'enqueue_construction', dimension: 'power_plant', unit_mass_t: 15 });
  submit({ type: 'enqueue_construction', dimension: 'workshop', unit_mass_t: 15 });
  submit({ type: 'enqueue_construction', dimension: 'world_up' });

  let firstStationYear: number | null = null;
  let confirmedYear: number | null = null;
  const target = route === 'near_sync' ? 'B' : 'D';

  for (const year of [400, 465]) {
    const view = visit(year);
    if (view['extinction.report'].extinct || route === 'home') break;
    const t = view['self.telemetry'];
    const net = view['self.network'];
    if (year === 400 && t.n_worlds >= 2 && net.home_freight.stock > (route === 'near_sync' ? 40 : 52)) {
      submit({ type: 'dispatch_expedition', target_node_id: target });
    }
    const node = net.nodes.find(n => n.node_id === target);
    if (year === 465 && node?.last_confirmed_status === 'confirmed') {
      firstStationYear = node.t_source_sim_s / SIM_SECONDS_PER_YEAR;
      confirmedYear = node.t_arrive_sim_s / SIM_SECONDS_PER_YEAR;
      if (route === 'far_autonomous') {
        submit({ type: 'set_node_coordination', node_id: target, mode: 'detach_outer_node' });
      }
    }
  }

  const end = visit(horizonYears);
  return {
    survived: !end['extinction.report'].extinct,
    firstStationYear,
    confirmedYear,
    blackoutYears: blackoutMs / msPerYear,
    firstWarningYear: firstWarningMs === null ? null : firstWarningMs / msPerYear,
    usedWatts: end['self.telemetry'].energy_balance.production_w,
  };
}

function measure(values: (number | null)[]) {
  const sorted = values.filter((n): n is number => n !== null).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    count: sorted.length,
    median: sorted.length ? (sorted[mid]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2 : null,
  };
}

const result = routes.map(route => {
  const runs = Array.from({ length: seedCount }, (_, i) => run(route, 'engineering-calibration-v2-' + i));
  return {
    route,
    survivors: runs.filter(r => r.survived).length,
    first_reported_station_year: measure(runs.map(r => r.firstStationYear)),
    first_confirmation_year: measure(runs.map(r => r.confirmedYear)),
    first_warning_year: measure(runs.map(r => r.firstWarningYear)),
    mean_blackout_years: runs.reduce((sum, r) => sum + r.blackoutYears, 0) / seedCount,
    final_production_w: measure(runs.map(r => r.usedWatts)),
  };
});
console.log(JSON.stringify({ horizon_years: horizonYears, seeds_per_route: seedCount, results: result }, null, 2));
