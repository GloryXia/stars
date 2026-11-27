import { z } from 'zod';
import { KAPPA_T, SIM_SECONDS_PER_YEAR, stealthModeSchema, type SeatCommandEnvelope, type StealthMode } from '@stars/contracts';
import { SimError } from './errors.js';
import { installedCapacity, islandPowerCapacity } from '@stars/contracts';
import type { EvolutionState } from './evolution.js';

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
}).strict();
export type StealthState = z.infer<typeof stealthStateSchema>;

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
  const main = evolution.grid_repair ? 0 : installedCapacity(installed.power_plant.installed_t, evolution.capability_points?.energy);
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
  return modeChanged;
}

export function suppressStealth(state: StealthState | undefined, evolution: EvolutionState, nowMs: number, durationMs = STEALTH_SUPPRESS_SIM_MS): void {
  if (!state) return;
  commitStealth(state, evolution, nowMs);
  if (state.mode !== 'heat_sink' && state.mode !== 'vent_sink') {
    state.mode = 'none';
    delete state.axis_vec3;
  }
  state.suppressed_until_sim_ms = Math.max(state.suppressed_until_sim_ms, nowMs + durationMs);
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
  commitStealth(state, evolution, nowMs);
  if (mode === 'vent_sink' && state.stored_power_years <= 0) {
    state.mode = 'none';
    delete state.axis_vec3;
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
