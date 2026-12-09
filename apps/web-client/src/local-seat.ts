import { uuidv7 } from './transport.js';
import { RequestError, type ClientTransport } from '@stars/client-core';
import {
  DEV_CONTEXT, HUMAN_SCOPES, LAUNCH_SURVEY, archivedExtinctionSchema,
  restartCivilizationSchema, seatCommandSchema,
  type ArchivedExtinction, type CommandResult,
} from '@stars/contracts';
import {
  SimError, acceptCommand, advanceSimulation, createCivilization,
  migrateLegacySnapshotToV12, projectSeat, publicCatalog,
} from '@stars/sim-core';

const STORAGE_KEY = 'stars.local_seat.v2';
const LOCAL_SUBJECT_ID = '00000000-0000-4000-8000-000000000099';
const LOCAL_PRINCIPAL = {
  kind: 'human' as const,
  subject_id: LOCAL_SUBJECT_ID,
  granted_scopes: [...HUMAN_SCOPES],
};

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

function persist(current: LocalRuntime, force = false): void {
  const now = Date.now();
  if (!force && now - lastSavedAt < 5_000) return;
  lastSavedAt = now;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      anchor_real_ms: current.anchor_real_ms,
      simulation: current.state,
      ...(current.previous_extinction ? { previous_extinction: current.previous_extinction } : {}),
    }));
  } catch {
    // Storage quota or privacy mode does not block in-memory play.
  }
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
        const { state, migrated } = migrateLegacySnapshotToV12(parsed.simulation);
        const parsedExtinction = parsed.previous_extinction !== undefined
          ? archivedExtinctionSchema.safeParse(parsed.previous_extinction)
          : undefined;
        const previous_extinction = parsedExtinction?.success ? parsedExtinction.data : undefined;
        runtime = { anchor_real_ms: parsed.anchor_real_ms, state, ...(previous_extinction ? { previous_extinction } : {}) };
        if (migrated) persist(runtime, true);
        return runtime;
      }
    }
  } catch {
    // Fall back to creating a fresh local civilization if stored state is incompatible.
  }
  runtime = {
    anchor_real_ms: Date.now(),
    state: createCivilization({ context: { ...DEV_CONTEXT, seat_id: uuidv7() }, seed: randomSeed() }),
  };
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

export function resetLocalSeat(): void {
  receipts.clear();
  runtime = {
    anchor_real_ms: Date.now(),
    state: createCivilization({ context: { ...DEV_CONTEXT, seat_id: uuidv7() }, seed: randomSeed() }),
  };
  persist(runtime, true);
}

export function exportLocalSeatSnapshot(): {
  anchor_real_ms: number;
  simulation: Record<string, unknown>;
  previous_extinction?: ArchivedExtinction;
} | undefined {
  const current = runtime ?? (() => {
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
    simulation: structuredClone(current.state) as unknown as Record<string, unknown>,
    ...(current.previous_extinction ? { previous_extinction: structuredClone(current.previous_extinction) } : {}),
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
      runtime = {
        anchor_real_ms: Date.now(),
        state: createCivilization({
          context: nextContext,
          seed: randomSeed(),
        }),
        previous_extinction: { civ_gen: source, report },
      };
      persist(runtime, true);
      return bootstrapPayload(runtime);
    }

    throw new RequestError('NOT_FOUND', 404);
  },
};
