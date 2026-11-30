import { z } from 'zod';
import { KAPPA_T, SIM_SECONDS_PER_YEAR, stealthModeSchema, type SeatCommandEnvelope, type StealthMode } from '@stars/contracts';
import { SimError } from './errors.js';
import { installedCapacity, islandPowerCapacity } from '@stars/contracts';
import { swarmPower, type EvolutionState } from './evolution.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const YEAR_MS = SIM_SECONDS_PER_YEAR * 1000;

/** GDD §5.3 & §6.1: Q_max = 180 * 0.994 * P_anchor -> 180 sim yr fill, 44.73 sim yr vent at constant power. */
export const HEAT_SINK_FILL_FRAC = 0.994;
export const HEAT_SINK_CAPACITY_YEARS = 180 * HEAT_SINK_FILL_FRAC;
export const HEAT_VENT_NET_FACTOR = 4.0;
export const HEAT_OVERLOAD_PCT_PER_YR = 1.5;
export const STEALTH_SUPPRESS_SIM_MS = 30 * YEAR_MS;

export const stealthHistoryEntrySchema = z.object({
  since_year: nonnegative,
  mode: stealthModeSchema,
  axis_vec3: z.tuple([finite, finite, finite]).optional(),
}).strict();

export const stealthSuppressionWindowSchema = z.object({
  start_year: nonnegative,
  end_year: nonnegative,
}).strict();

export const stealthStateSchema = z.object({
  mode: stealthModeSchema,
  axis_vec3: z.tuple([finite, finite, finite]).optional(),
  anchor_sim_ms: integer,
  anchor_power: nonnegative.positive(),
  stored_power_years: nonnegative,
  overload_pct: nonnegative,
  vent_start_stored: nonnegative,
  vent_start_overload_pct: nonnegative,
  suppressed_until_sim_ms: integer.default(0),
  history: z.array(stealthHistoryEntrySchema).optional(),
  suppression_windows: z.array(stealthSuppressionWindowSchema).optional(),
}).strict();
export type StealthState = z.infer<typeof stealthStateSchema>;

function sameAxis(
  a: readonly [number, number, number] | undefined,
  b: readonly [number, number, number] | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function seedLegacyStealthHistory(
  state: StealthState,
  prior?: { anchor_sim_ms: number; mode: StealthMode; axis_vec3?: [number, number, number] },
): void {
  if ((state.history && state.history.length > 0) || !prior || prior.mode === 'none') return;
  state.history = [{
    since_year: prior.anchor_sim_ms / YEAR_MS,
    mode: prior.mode,
    ...(prior.axis_vec3 ? { axis_vec3: [...prior.axis_vec3] } : {}),
  }];
}

function recordStealthHistory(
  state: StealthState,
  nowMs: number,
  prior?: { anchor_sim_ms: number; mode: StealthMode; axis_vec3?: [number, number, number] },
): void {
  const since_year = nowMs / YEAR_MS;
  // Preserve any pre-history active posture from legacy saves so past emission years are never rewritten.
  if (prior && prior.anchor_sim_ms < nowMs) {
    seedLegacyStealthHistory(state, prior);
  }
  const history = (state.history ??= []);
  const entry: z.infer<typeof stealthHistoryEntrySchema> = {
    since_year,
    mode: state.mode,
    ...(state.axis_vec3 ? { axis_vec3: [...state.axis_vec3] } : {}),
  };
  const last = history.at(-1);
  if (last && last.mode === entry.mode && sameAxis(last.axis_vec3, entry.axis_vec3)) return;
  if (last && last.since_year === since_year) {
    const prev = history.length >= 2 ? history[history.length - 2] : undefined;
    if (prev && prev.mode === entry.mode && sameAxis(prev.axis_vec3, entry.axis_vec3)) {
      history.pop();
    } else {
      history[history.length - 1] = entry;
    }
  } else {
    history.push(entry);
  }
}

function recordSuppressionWindow(state: StealthState, startMs: number, endMs: number): void {
  const start_year = startMs / YEAR_MS;
  const end_year = endMs / YEAR_MS;
  if (end_year <= start_year) return;
  const windows = (state.suppression_windows ??= []);
  if (windows.length === 0 && state.suppressed_until_sim_ms > 0) {
    const legacyEnd = state.suppressed_until_sim_ms / YEAR_MS;
    const legacyStart = Math.max(0, legacyEnd - STEALTH_SUPPRESS_SIM_MS / YEAR_MS);
    if (legacyEnd > legacyStart) windows.push({ start_year: legacyStart, end_year: legacyEnd });
  }
  const last = windows.at(-1);
  if (last && start_year <= last.end_year) {
    last.end_year = Math.max(last.end_year, end_year);
  } else {
    windows.push({ start_year, end_year });
  }
}

/** Causal retarded-time IR emission multiplier for Dyson waste heat under stealth postures. */
export function stealthHeatMultiplierAt(
  state: StealthState | undefined,
  emissionYear: number,
  sight: readonly [number, number, number],
): { mid: number; far: number } {
  if (!state) return { mid: 1, far: 1 };
  if (state.suppression_windows && state.suppression_windows.length > 0) {
    for (const w of state.suppression_windows) {
      if (emissionYear >= w.start_year && emissionYear < w.end_year) {
        return { mid: 1, far: 1 };
      }
    }
  } else if (state.suppressed_until_sim_ms > 0) {
    const suppressedEndYr = state.suppressed_until_sim_ms / YEAR_MS;
    if (emissionYear >= suppressedEndYr - 30 && emissionYear < suppressedEndYr) {
      return { mid: 1, far: 1 };
    }
  }
  let mode: StealthMode = 'none';
  let axis: readonly [number, number, number] | undefined;
  if (state.history && state.history.length > 0) {
    for (const entry of state.history) {
      if (entry.since_year <= emissionYear) {
        mode = entry.mode;
        axis = entry.axis_vec3;
      } else {
        break;
      }
    }
  } else if (emissionYear >= state.anchor_sim_ms / YEAR_MS) {
    mode = state.mode;
    axis = state.axis_vec3;
  }
  if (mode === 'none') return { mid: 1, far: 1 };
  if (mode === 'emcon') return { mid: 0.50, far: 0.50 };
  if (mode === 'hemisphere') {
    const align = axis ? sight[0] * axis[0] + sight[1] * axis[1] + sight[2] * axis[2] : 1;
    const mult = align >= 0 ? 0.04 : 2.25;
    return { mid: mult, far: mult };
  }
  if (mode === 'heat_sink') return { mid: 0.006, far: 0.006 };
  if (mode === 'vent_sink') return { mid: 5.0, far: 5.0 };
  // Lv.4 blackbody mimic shifts mid-IR waste heat down to 5-11 K cold far-IR radiation.
  return { mid: 1e-4, far: 1.0 };
}

export function createStealth(nowMs = 0): StealthState {
  return {
    mode: 'none', anchor_sim_ms: nowMs, anchor_power: 1,
    stored_power_years: 0, overload_pct: 0, vent_start_stored: 0, vent_start_overload_pct: 0,
    suppressed_until_sim_ms: 0,
  };
}

export function currentThermalPower(evolution: EvolutionState): number {
  const installed = evolution.home_facilities;
  if (!installed) return 1;
  const indep = islandPowerCapacity(installed.island_power?.installed_t ?? 0, evolution.capability_points?.energy);
  const main = evolution.grid_repair ? 0 : swarmPower(evolution) + installedCapacity(installed.power_plant.installed_t, evolution.capability_points?.energy);
  return Math.max(0.05, indep + main);
}

export function heatSinkCapacity(state: StealthState): number {
  return HEAT_SINK_CAPACITY_YEARS * state.anchor_power;
}

export function evaluateStealth(state: StealthState | undefined, evolution: EvolutionState, nowMs: number) {
  const effectiveMs = evolution.halted_sim_ms ?? nowMs;
  if (!state) {
    return {
      mode: 'none' as StealthMode, stored: 0, capacity: HEAT_SINK_CAPACITY_YEARS,
      heat_sink_pct: 0, overload_pct: 0, heat_vent_rem_real_s: 0, suppressed_rem_sim_s: 0,
      em_visibility_mult: 1,
    };
  }
  const dtYears = Math.max(0, effectiveMs - state.anchor_sim_ms) / YEAR_MS;
  const power = currentThermalPower(evolution);
  const capacity = heatSinkCapacity(state);
  let mode = state.mode;
  let stored = state.stored_power_years;
  let overload_pct = state.overload_pct;

  if (mode === 'heat_sink') {
    const added = HEAT_SINK_FILL_FRAC * power * dtYears;
    if (stored + added <= capacity) {
      stored += added;
    } else {
      const yearsToFull = Math.max(0, (capacity - stored) / (HEAT_SINK_FILL_FRAC * power));
      stored = capacity;
      overload_pct += HEAT_OVERLOAD_PCT_PER_YR * Math.max(0, dtYears - yearsToFull);
    }
  } else if (mode === 'vent_sink') {
    const drained = HEAT_VENT_NET_FACTOR * power * dtYears;
    stored = Math.max(0, stored - drained);
    overload_pct = state.vent_start_stored > 0 ? state.vent_start_overload_pct * (stored / state.vent_start_stored) : 0;
    if (stored <= 0) {
      stored = 0;
      overload_pct = 0;
      mode = 'none';
    }
  }

  const suppressed_rem_sim_s = Math.max(0, state.suppressed_until_sim_ms - effectiveMs) / 1000;
  const suppressed = suppressed_rem_sim_s > 0;
  const em_visibility_mult = suppressed ? 1
    : mode === 'none' ? 1
    : mode === 'emcon' ? 0.50
    : mode === 'hemisphere' ? 0.04
    : mode === 'heat_sink' ? 0.006
    : mode === 'vent_sink' ? 5.0
    : 1e-4;
  const heat_sink_pct = capacity > 0 ? Math.min(100, Math.max(0, (stored / capacity) * 100)) : 0;
  const heat_vent_rem_real_s = mode === 'vent_sink' && stored > 0
    ? (stored / (HEAT_VENT_NET_FACTOR * power)) * SIM_SECONDS_PER_YEAR / KAPPA_T
    : 0;
  return { mode, axis_vec3: state.axis_vec3, stored, capacity, heat_sink_pct, overload_pct, heat_vent_rem_real_s, suppressed_rem_sim_s, em_visibility_mult };
}

export function commitStealth(state: StealthState | undefined, evolution: EvolutionState, nowMs: number): boolean {
  if (!state) return false;
  const prior = { anchor_sim_ms: state.anchor_sim_ms, mode: state.mode, axis_vec3: state.axis_vec3 };
  seedLegacyStealthHistory(state, prior);
  const snap = evaluateStealth(state, evolution, nowMs);
  const modeChanged = snap.mode !== state.mode || snap.overload_pct !== state.overload_pct;
  state.mode = snap.mode;
  if (state.mode !== 'hemisphere') delete state.axis_vec3;
  state.stored_power_years = snap.stored;
  state.overload_pct = snap.overload_pct;
  state.anchor_sim_ms = nowMs;
  if (state.mode === 'vent_sink') {
    state.vent_start_stored = snap.stored;
    state.vent_start_overload_pct = snap.overload_pct;
  }
  if (snap.mode !== prior.mode) recordStealthHistory(state, nowMs, prior);
  return modeChanged;
}

export function suppressStealth(state: StealthState | undefined, evolution: EvolutionState, nowMs: number, durationMs = STEALTH_SUPPRESS_SIM_MS): void {
  if (!state) return;
  const prior = { anchor_sim_ms: state.anchor_sim_ms, mode: state.mode, axis_vec3: state.axis_vec3 };
  commitStealth(state, evolution, nowMs);
  if (state.mode !== 'heat_sink' && state.mode !== 'vent_sink') {
    state.mode = 'none';
    delete state.axis_vec3;
    recordStealthHistory(state, nowMs, prior);
  }
  const endMs = nowMs + durationMs;
  recordSuppressionWindow(state, nowMs, endMs);
  state.suppressed_until_sim_ms = Math.max(state.suppressed_until_sim_ms, endMs);
}

export function setStealthMode(
  state: StealthState | undefined,
  evolution: EvolutionState,
  nowMs: number,
  confirmedStars: number,
  cradleSpanLy: number,
  action: Extract<SeatCommandEnvelope['action'], { type: 'set_stealth_mode' }>,
): void {
  if (!state) throw new SimError('STEALTH_UNAVAILABLE', 409);
  const lv = evolution.tech_levels_5.stealth;
  const mode = action.mode;
  if (mode === 'emcon' && lv < 1) throw new SimError('STEALTH_LOCKED', 409);
  if (mode === 'hemisphere' && lv < 2) throw new SimError('STEALTH_LOCKED', 409);
  if ((mode === 'heat_sink' || mode === 'vent_sink') && lv < 3) throw new SimError('STEALTH_LOCKED', 409);
  if (mode === 'blackbody_mimic') {
    if (lv < 4) throw new SimError('STEALTH_LOCKED', 409);
    if (confirmedStars > 1 || cradleSpanLy > 0.05) throw new SimError('BLACKBODY_MIMIC_REQUIRES_COMPACT_SINGLE_STAR', 409);
  }
  if (mode !== 'none' && mode !== 'vent_sink' && state.suppressed_until_sim_ms > nowMs) {
    throw new SimError('STEALTH_SUPPRESSED', 409);
  }
  const prior = { anchor_sim_ms: state.anchor_sim_ms, mode: state.mode, axis_vec3: state.axis_vec3 };
  commitStealth(state, evolution, nowMs);
  if (mode === 'vent_sink' && state.stored_power_years <= 0) {
    state.mode = 'none';
    delete state.axis_vec3;
    recordStealthHistory(state, nowMs, prior);
    return;
  }
  if (mode === 'heat_sink' && state.stored_power_years === 0) {
    state.anchor_power = currentThermalPower(evolution);
  }
  if (mode === 'vent_sink') {
    state.vent_start_stored = state.stored_power_years;
    state.vent_start_overload_pct = state.overload_pct;
  }
  state.mode = mode;
  if (mode === 'hemisphere' && action.axis_vec3) {
    const n = Math.hypot(...action.axis_vec3);
    state.axis_vec3 = [action.axis_vec3[0] / n, action.axis_vec3[1] / n, action.axis_vec3[2] / n];
  } else {
    delete state.axis_vec3;
  }
  recordStealthHistory(state, nowMs, prior);
}

export function nextStealthTime(state: StealthState | undefined, evolution: EvolutionState, nowMs: number, currentBaseSdiRawPct: number): number {
  if (!state || evolution.halted_sim_ms !== null) return Infinity;
  let next = Infinity;
  if (state.suppressed_until_sim_ms > nowMs) next = Math.min(next, state.suppressed_until_sim_ms);
  const power = currentThermalPower(evolution);
  const capacity = heatSinkCapacity(state);
  const snap = evaluateStealth(state, evolution, nowMs);
  if (snap.mode === 'heat_sink') {
    const rate = HEAT_SINK_FILL_FRAC * power;
    const target98 = 0.98 * capacity;
    if (snap.stored < target98) {
      const due98 = nowMs + Math.max(1, Math.ceil(((target98 - snap.stored) / rate) * YEAR_MS));
      if (Number.isSafeInteger(due98)) next = Math.min(next, due98);
    } else if (snap.stored < capacity) {
      const due100 = nowMs + Math.max(1, Math.ceil(((capacity - snap.stored) / rate) * YEAR_MS));
      if (Number.isSafeInteger(due100)) next = Math.min(next, due100);
    } else {
      // Already at 100%: overload grows at +1.5 pct/yr; wake at 5-yr grid or exact SDI >= 100% crossing.
      const margin = 100 - currentBaseSdiRawPct;
      if (margin > 0) {
        const dueCollapse = nowMs + Math.max(1, Math.ceil((margin / HEAT_OVERLOAD_PCT_PER_YR) * YEAR_MS));
        if (Number.isSafeInteger(dueCollapse)) next = Math.min(next, dueCollapse);
      }
    }
  } else if (snap.mode === 'vent_sink' && snap.stored > 0) {
    const dueEmpty = nowMs + Math.max(1, Math.ceil((snap.stored / (HEAT_VENT_NET_FACTOR * power)) * YEAR_MS));
    if (Number.isSafeInteger(dueEmpty)) next = Math.min(next, dueEmpty);
  }
  return next;
}

export function projectStealth(state: StealthState | undefined, evolution: EvolutionState, nowMs: number) {
  if (!state) return undefined;
  const s = evaluateStealth(state, evolution, nowMs);
  return {
    mode: s.mode,
    ...(s.axis_vec3 ? { axis_vec3: s.axis_vec3 } : {}),
    em_visibility_mult: s.em_visibility_mult,
    heat_sink_pct: s.heat_sink_pct,
    heat_vent_rem_real_s: s.heat_vent_rem_real_s,
    suppressed_rem_sim_s: s.suppressed_rem_sim_s,
  };
}

export function validateStealth(state: StealthState, evolution: EvolutionState, nowMs: number): void {
  const limit = evolution.halted_sim_ms ?? nowMs;
  if (state.anchor_sim_ms > limit || (state.mode === 'hemisphere') !== (state.axis_vec3 !== undefined)) {
    throw new SimError('INVALID_STEALTH_SNAPSHOT', 422);
  }
}
