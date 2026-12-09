import {
  expeditionTiming,
  expeditionSupport,
  freightLoad,
  FREIGHT_CAPACITY_T,
  SIM_SECONDS_PER_YEAR,
  type CatalogStar,
  type SeatCommandEnvelope,
} from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  fixtureCommand,
  publicCatalog,
  restoreSimulation,
  sampleExpedition,
  scheduleHazardEvent,
  serializeSimulation,
} from '@stars/sim-core';

const budget = 10;
const impactYear = 100;
const catalog = publicCatalog(createCivilization({ instability: false }));

export type Investment = { information: number; industry: number; space: number };

function checkBudget(points: Investment) {
  const amounts = Object.values(points);
  if (amounts.some(n => !Number.isFinite(n) || n < 0) || amounts.reduce((sum, n) => sum + n, 0) > budget) {
    throw new RangeError('Allocation exceeds the trial budget or contains invalid points');
  }
}

function star(id: string): CatalogStar {
  const result = catalog.find(s => s.catalog_id === id);
  if (!result) throw new RangeError('Unknown catalog star');
  return result;
}

/** Single-star defense route: invest points, detect incoming impact, build independent power before/during repair. */
export function localDefense(points: Investment) {
  checkBudget(points);
  const state = createCivilization({
    seed: 'single-star-defense',
    humanReference: true,
    evolution: { initial_points: budget, facilities: { observatory: 15 } },
  });
  state.instability!.fatal_remaining = 1000;
  state.instability!.crisis_remaining = 1000;
  scheduleHazardEvent(state, { kind: 'impact', impact_sim_s: impactYear * SIM_SECONDS_PER_YEAR });

  let sequence = 0;
  function submit(action: SeatCommandEnvelope['action']) {
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: `019a8700-0000-7000-8000-${String(++sequence).padStart(12, '0')}`,
      base_view_version: state.view_version,
      action,
    });
  }
  for (const capability of ['information', 'industry', 'space'] as const) {
    if (points[capability] > 0) submit({ type: 'invest_capability', capability, points: points[capability] });
  }
  submit({ type: 'enqueue_construction', dimension: 'power_plant', unit_mass_t: 10 });

  const replay = restoreSimulation(serializeSimulation(state));
  const warning = advanceToRealSeconds(replay, (impactYear - 0.001) * 60)['hazards.state'].warning!;
  const warningYear = warning.t_arrive_sim_s / SIM_SECONDS_PER_YEAR;
  const visit = (year: number) => advanceToRealSeconds(state, year * 60)['self.telemetry'];
  visit(warningYear);
  submit({ type: 'enqueue_construction', dimension: 'island_power', unit_mass_t: 25 });
  const independentAtImpact = visit(impactYear).home_grid.independent_capacity;
  const final = visit(150);
  const commissioned = final.home_facilities.island_power.last_commissioned_sim_s;
  const restored = final.home_grid.last_restored_sim_s;
  if (commissioned === undefined || restored === undefined) throw new Error('Local recovery incomplete');
  const backupReadyYear = commissioned / SIM_SECONDS_PER_YEAR;
  const interruptedYears = independentAtImpact > 0 ? 0 : Math.min(commissioned, restored) / SIM_SECONDS_PER_YEAR - impactYear;
  return { warningYear, backupReadyYear, impactYear, interruptedYears, independentAtImpact };
}

export function expeditionTrial(points: Investment, hub = 'A', seed = 'capability-trial') {
  checkBudget(points);
  const origin = star(hub);
  const core = star('A');
  const capacity = FREIGHT_CAPACITY_T + points.space * 2;
  let mission: { targetId: string; receiptYear: number; sample: ReturnType<typeof sampleExpedition> } | undefined;
  let attempt = 0;

  function launch(targetId: string, payload: number, start: number, progress: number) {
    const target = star(targetId);
    if (target === origin || target === core) throw new RangeError('Invalid expedition target');
    if (!Number.isFinite(payload) || payload <= 0) throw new RangeError('Station payload must be positive and finite');
    const timing = expeditionTiming(core, origin, target);
    const load = freightLoad(capacity, timing.flightYears, payload);
    if (load.shortage > 0) return { accepted: false, shortageTonnes: load.shortage } as const;
    const support = expeditionSupport(1, payload, points.industry);
    const sample = sampleExpedition(seed, hub, targetId, ++attempt, timing.distanceLy, support, progress, points.space);
    const receiptYear = start + timing.receiptYears;
    mission = { targetId, receiptYear, sample };
    return { accepted: true, arrivalYear: start + timing.arrivalYears, receiptYear } as const;
  }

  function reportAt(nowYear: number, receiptDelivered = true) {
    if (!mission) throw new Error('No expedition dispatched');
    if (receiptDelivered && nowYear >= mission.receiptYear) {
      return mission.sample.outcome === 'success' ? 'reported' : mission.sample.outcome;
    }
    return stationReport(mission.receiptYear, nowYear, false);
  }

  return {
    dispatch(targetId: string, payload = 20) {
      if (mission) throw new Error('Ship already dispatched');
      return launch(targetId, payload, 0, 0);
    },
    reportAt,
    progressAt(nowYear: number, receiptDelivered = true) {
      const status = reportAt(nowYear, receiptDelivered);
      return status === 'pending' || status === 'unconfirmed' ? undefined : mission!.sample.progress;
    },
    resupply(nowYear: number, receiptDelivered = true, payload = 20) {
      const status = reportAt(nowYear, receiptDelivered);
      if (!mission || (status !== 'incomplete' && status !== 'ship_lost')) throw new Error('Resupply unavailable');
      return launch(mission.targetId, payload, nowYear, mission.sample.progress);
    },
  };
}

export function stationReport(receiptYear: number, nowYear: number, receiptDelivered: boolean) {
  if (receiptDelivered && nowYear >= receiptYear) return 'reported';
  return nowYear >= receiptYear + 2 ? 'unconfirmed' : 'pending';
}
