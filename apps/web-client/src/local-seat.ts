import { uuidv7 } from './transport.js';
import {
  PREDECESSOR_ARCHIVE_END_YR,
  buildPredecessorScenario,
  evaluatePredecessorDecision,
  type PredecessorDecision,
  type PredecessorEvaluation,
  type PredecessorScenario,
} from './predecessor-mission.js';
import { RequestError, type ClientTransport } from '@stars/client-core';
import {
  DEV_CONTEXT,
  HUMAN_SCOPES,
  KAPPA_T,
  LAUNCH_SURVEY,
  SIM_SECONDS_PER_YEAR,
  archivedExtinctionSchema,
  restartCivilizationSchema,
  seatCommandSchema,
  type ArchivedExtinction,
  type CommandResult,
  type LocalSeatImport,
} from '@stars/contracts';
import {
  SimError,
  acceptCommand,
  advanceSimulation,
  createCivilization,
  migrateLegacySnapshotToV12,
  projectSeat,
  publicCatalog,
  restoreSimulation,
} from '@stars/sim-core';

const STORAGE_KEY = 'stars.local_seat.v1';
const MISSION_STORAGE_KEY = 'stars.predecessor_mission.v1';
const LOCAL_SUBJECT_ID = '00000000-0000-4000-8000-000000000099';
const LOCAL_PRINCIPAL = {
  kind: 'human' as const,
  subject_id: LOCAL_SUBJECT_ID,
  granted_scopes: [...HUMAN_SCOPES],
};

export interface PredecessorMissionRecord {
  seat_id: string;
  civ_gen: number;
  completed: boolean;
  decision?: PredecessorDecision;
  evaluation?: Omit<PredecessorEvaluation, 'revealed_samples'>;
}

interface LocalRuntime {
  anchor_real_ms: number;
  state: ReturnType<typeof createCivilization>;
  previous_extinction?: ArchivedExtinction;
}

let runtime: LocalRuntime | undefined;
let lastSavedAt = 0;
const receipts = new Map<string, CommandResult>();

function randomSeed(): string {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return `local-cradle-${words[0]!.toString(16)}-${words[1]!.toString(16)}`;
}

function realSecondsForYears(simYears: number): number {
  return (simYears * SIM_SECONDS_PER_YEAR) / KAPPA_T;
}

function persist(current: LocalRuntime, force = false): void {
  const now = Date.now();
  if (!force && now - lastSavedAt < 5_000) return;
  lastSavedAt = now;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        anchor_real_ms: current.anchor_real_ms,
        simulation: current.state,
        ...(current.previous_extinction ? { previous_extinction: current.previous_extinction } : {}),
      }),
    );
  } catch {
    // Storage quota or privacy mode does not block in-memory play.
  }
}

function createFreshLocalRuntime(
  context = { ...DEV_CONTEXT, seat_id: uuidv7() },
  previous_extinction?: ArchivedExtinction,
): LocalRuntime {
  const seed = randomSeed();
  const initialRealS = realSecondsForYears(PREDECESSOR_ARCHIVE_END_YR);
  const anchor_real_ms = Date.now() - Math.round(initialRealS * 1000);
  const state = createCivilization({
    context,
    seed,
    catalogMode: 'sector',
  });
  advanceSimulation(state, initialRealS);
  const scenario = buildPredecessorScenario(seed, publicCatalog(state), state.core_node_id ?? 'A');
  if (scenario && state.photometry) {
    state.photometry.samples = [...scenario.archive_samples];
    state.view_version++;
  }
  return {
    anchor_real_ms,
    state,
    ...(previous_extinction ? { previous_extinction } : {}),
  };
}

function ensureRuntime(): LocalRuntime {
  if (runtime) return runtime;
  try {
    const rawText = localStorage.getItem(STORAGE_KEY);
    if (rawText) {
      const parsed = JSON.parse(rawText) as {
        anchor_real_ms?: unknown;
        simulation?: unknown;
        previous_extinction?: unknown;
      };
      if (typeof parsed.anchor_real_ms === 'number' && Number.isFinite(parsed.anchor_real_ms) && parsed.simulation) {
        const migrated = migrateLegacySnapshotToV12(parsed.simulation).state;
        const state = restoreSimulation(migrated);
        const previous_extinction = archivedExtinctionSchema.optional().parse(parsed.previous_extinction);
        runtime = {
          anchor_real_ms: parsed.anchor_real_ms,
          state,
          ...(previous_extinction ? { previous_extinction } : {}),
        };
        return runtime;
      }
    }
  } catch {
    // Fall back to creating a fresh local civilization if stored state is incompatible.
  }
  runtime = createFreshLocalRuntime();
  persist(runtime, true);
  return runtime;
}

function stepToNow(current: LocalRuntime): void {
  const elapsedRealS = Math.max(current.state.t_real_s, (Date.now() - current.anchor_real_ms) / 1000);
  advanceSimulation(current.state, elapsedRealS);
}

function bootstrapPayload(current: LocalRuntime) {
  return {
    context: current.state.context,
    principal: LOCAL_PRINCIPAL,
    view: projectSeat(current.state, LAUNCH_SURVEY),
    catalog: publicCatalog(current.state),
    can_restart: true,
    ...(current.previous_extinction ? { previous_extinction: current.previous_extinction } : {}),
    mode: 'local-seat',
  };
}

export function getPredecessorMissionState(): {
  scenario: PredecessorScenario | undefined;
  record: PredecessorMissionRecord;
} {
  const current = ensureRuntime();
  const seed = current.state.evolution.growth?.seed ?? 'reference';
  const scenario = buildPredecessorScenario(seed, publicCatalog(current.state), current.state.core_node_id ?? 'A');
  const defaultRecord: PredecessorMissionRecord = {
    seat_id: current.state.context.seat_id,
    civ_gen: current.state.context.civ_gen,
    completed: false,
  };
  try {
    const raw = localStorage.getItem(MISSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PredecessorMissionRecord;
      if (
        parsed &&
        parsed.seat_id === current.state.context.seat_id &&
        parsed.civ_gen === current.state.context.civ_gen
      ) {
        return { scenario, record: parsed };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { scenario, record: defaultRecord };
}

export function submitPredecessorMissionDecision(decision: PredecessorDecision): PredecessorEvaluation | undefined {
  const current = ensureRuntime();
  stepToNow(current);
  const { scenario, record } = getPredecessorMissionState();
  if (!scenario) return undefined;
  const evaluation = evaluatePredecessorDecision(scenario, decision);

  if (!record.completed) {
    // Advance clock to horizon end if still earlier so follow-up received_year timestamps are strictly causal (<= t_sim_s)
    const minHorizonRealS = realSecondsForYears(scenario.horizon_end_year);
    if (current.state.t_real_s < minHorizonRealS) {
      const shiftMs = Math.ceil((minHorizonRealS - current.state.t_real_s) * 1000);
      current.anchor_real_ms -= shiftMs;
      advanceSimulation(current.state, minHorizonRealS);
    }

    if (current.state.photometry) {
      const existingKeys = new Set(
        current.state.photometry.samples.map(s => `${s.target}:${s.sample_year.toFixed(4)}`),
      );
      for (const sample of evaluation.revealed_samples) {
        const key = `${sample.target}:${sample.sample_year.toFixed(4)}`;
        if (!existingKeys.has(key)) {
          current.state.photometry.samples.push(sample);
          existingKeys.add(key);
        }
      }
      current.state.photometry.samples.sort((a, b) => a.received_year - b.received_year);
      current.state.photometry.samples = current.state.photometry.samples.slice(-512);
    }

    // Grant research archive points via validated command execution so snapshot invariants remain 100% intact
    if (!current.state.extinction.extinct && evaluation.bonus_info_points > 0) {
      current.state.evolution.initial_points += evaluation.bonus_info_points;
      acceptCommand(
        current.state,
        {
          ...current.state.context,
          command_id: uuidv7(),
          base_view_version: current.state.view_version,
          principal: LOCAL_PRINCIPAL,
          action: {
            type: 'invest_capability',
            capability: 'information',
            points: evaluation.bonus_info_points,
          },
        },
        LAUNCH_SURVEY,
      );
    }

    // Verify full snapshot roundtrip integrity
    current.state = restoreSimulation(current.state);
    persist(current, true);

    const savedRecord: PredecessorMissionRecord = {
      seat_id: current.state.context.seat_id,
      civ_gen: current.state.context.civ_gen,
      completed: true,
      decision,
      evaluation: {
        outcome: evaluation.outcome,
        accurate: evaluation.accurate,
        bonus_info_points: evaluation.bonus_info_points,
        error_years: evaluation.error_years,
        window_start_year: evaluation.window_start_year,
        window_end_year: evaluation.window_end_year,
      },
    };
    try {
      localStorage.setItem(MISSION_STORAGE_KEY, JSON.stringify(savedRecord));
    } catch {
      // optional
    }
  }

  return evaluation;
}

export function resetLocalSeat(): void {
  receipts.clear();
  try {
    localStorage.removeItem(MISSION_STORAGE_KEY);
  } catch {
    // optional
  }
  runtime = createFreshLocalRuntime();
  persist(runtime, true);
}

export function exportLocalSeatSnapshot(): LocalSeatImport | undefined {
  const current =
    runtime ??
    (() => {
      try {
        return localStorage.getItem(STORAGE_KEY) ? ensureRuntime() : undefined;
      } catch {
        return undefined;
      }
    })();
  if (!current) return undefined;
  stepToNow(current);
  persist(current, true);
  return {
    anchor_real_ms: current.anchor_real_ms,
    simulation: JSON.parse(JSON.stringify(current.state)) as Record<string, unknown>,
    ...(current.previous_extinction
      ? { previous_extinction: JSON.parse(JSON.stringify(current.previous_extinction)) }
      : {}),
  };
}

export function hasStoredLocalSeat(): boolean {
  if (runtime) return true;
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

export function clearLocalSeat(): void {
  receipts.clear();
  runtime = undefined;
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(MISSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const localSeatTransport: ClientTransport = {
  async request(path, req) {
    const current = ensureRuntime();
    stepToNow(current);

    if (req.method === 'GET' && path === '/api/dev/bootstrap') {
      persist(current, true);
      return bootstrapPayload(current);
    }

    const viewPrefix = '/api/seats/';
    if (req.method === 'GET' && path.startsWith(viewPrefix) && path.endsWith('/view')) {
      const seatId = path.slice(viewPrefix.length, -'/view'.length);
      if (seatId !== current.state.context.seat_id) throw new RequestError('SEAT_NOT_FOUND', 404);
      persist(current, false);
      return projectSeat(current.state, LAUNCH_SURVEY);
    }

    if (req.method === 'POST' && path === '/api/commands') {
      const parsed = seatCommandSchema.safeParse(req.body ? JSON.parse(req.body) : null);
      if (!parsed.success) throw new RequestError('INVALID_COMMAND', 400);
      const command = parsed.data;
      if (command.seat_id !== current.state.context.seat_id || command.civ_gen !== current.state.context.civ_gen) {
        throw new RequestError('SEAT_NOT_FOUND', 404);
      }
      const key = `${command.principal.kind}:${command.command_id}`;
      const existing = receipts.get(key);
      if (existing) return existing;
      try {
        const result = acceptCommand(current.state, command, LAUNCH_SURVEY);
        receipts.set(key, result);
        persist(current, true);
        return { ...result };
      } catch (error) {
        if (error instanceof SimError) throw new RequestError(error.code, error.statusCode);
        throw error;
      }
    }

    if (req.method === 'POST' && path.startsWith(viewPrefix) && path.endsWith('/restart')) {
      const seatId = path.slice(viewPrefix.length, -'/restart'.length);
      if (seatId !== current.state.context.seat_id) throw new RequestError('SEAT_NOT_FOUND', 404);
      const parsed = restartCivilizationSchema.safeParse(req.body ? JSON.parse(req.body) : null);
      if (!parsed.success) throw new RequestError('INVALID_REQUEST', 400);
      const source = parsed.data.civ_gen;
      if (source < current.state.context.civ_gen) return bootstrapPayload(current);
      if (source > current.state.context.civ_gen) throw new RequestError('CIVILIZATION_CHANGED', 409);

      const endedView = projectSeat(current.state, LAUNCH_SURVEY);
      const report = endedView['extinction.report'];
      if (!report.extinct) throw new RequestError('CIVILIZATION_NOT_EXTINCT', 409);

      const nextContext = { ...current.state.context, civ_gen: source + 1 };
      receipts.clear();
      try {
        localStorage.removeItem(MISSION_STORAGE_KEY);
      } catch {
        // optional
      }
      runtime = createFreshLocalRuntime(nextContext, { civ_gen: source, report });
      persist(runtime, true);
      return bootstrapPayload(runtime);
    }

    throw new RequestError('NOT_FOUND', 404);
  },
};
