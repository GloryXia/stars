import { z } from 'zod';
import { instabilityEventSchema } from '@stars/contracts';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { activeCrisesConfig, activeMechanics } from './runtime-config.js';

const finite = z.number().finite();
const integer = finite.nonnegative().int().max(Number.MAX_SAFE_INTEGER);
export const instabilityStateSchema = z.object({
  rng_state: finite.int().min(0).max(0xffffffff),
  anchor_sim_ms: finite.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  fatal_remaining: finite.nonnegative(),
  crisis_remaining: finite.nonnegative(),
  fatal_rate: finite.nonnegative(),
  crisis_rate: finite.nonnegative(),
  collapse_armed: z.boolean(),
  shield_used: z.boolean(),
  crisis_count: finite.int().nonnegative(),
  last_event: instabilityEventSchema.nullable(),
  custom_crisis_due_ms: z.record(integer).optional(),
}).strict();
export type InstabilityState = z.infer<typeof instabilityStateSchema>;
export type InstabilityKind = 'fatal' | 'crisis' | 'custom_crisis';

/** Competing Poisson clocks for high-SDI crises; low SDI (< knee) does not randomly kill healthy civilizations. */
export function instabilityRates(sdi: number) {
  const cfg = activeMechanics().stability;
  const knee = cfg.fatal_knee_sdi;
  // Below knee (38%), fatal rate is zero so peaceful early/mid-game players never die to random RNG rolls!
  const fatal = sdi <= knee ? 0 : cfg.fatal_low_rate + cfg.fatal_high_coeff * ((sdi - knee) / (1 - knee)) ** 2.5;
  const crisis = sdi > cfg.crisis_threshold_sdi ? cfg.crisis_multiplier * Math.max(0.002, fatal) : 0;
  return { fatal, crisis };
}

export function createInstability(seed: string, now: number, sdi: number): InstabilityState {
  const rng = { rng_state: hashSeed(`${seed}:instability:v1`) };
  const fatal_remaining = -Math.log(uniform(rng));
  const crisis_remaining = -Math.log(uniform(rng));
  const rates = instabilityRates(sdi);
  return {
    ...rng,
    anchor_sim_ms: now,
    fatal_remaining,
    crisis_remaining,
    fatal_rate: rates.fatal,
    crisis_rate: rates.crisis,
    collapse_armed: true,
    shield_used: false,
    crisis_count: 0,
    last_event: null,
  };
}

function timeFor(state: InstabilityState, kind: 'fatal' | 'crisis'): number {
  const rate = state[`${kind}_rate`];
  if (rate <= 0) return Infinity;
  const time = state.anchor_sim_ms + Math.ceil((state[`${kind}_remaining`] / rate) * YEAR_MS);
  return Number.isSafeInteger(time) ? time : Infinity;
}

function drawCrisisWaitMs(rng: { rng_state: number }, fromMs: number, ratePer1000Yr: number, minYears: number): number | null {
  if (ratePer1000Yr <= 0) return null;
  const ratePerYr = ratePer1000Yr / 1000;
  const waitMs = Math.ceil((minYears - Math.log(uniform(rng)) / ratePerYr) * YEAR_MS);
  const due = fromMs + Math.max(1, waitMs);
  return Number.isSafeInteger(due) ? due : null;
}

export function syncCustomCrisisSchedules(state: InstabilityState | null, nowMs: number): void {
  if (!state) return;
  const templates = activeCrisesConfig().custom_crises.filter(c => c.enabled && c.rate_per_1000yr > 0);
  if (templates.length === 0) return;
  const schedules = (state.custom_crisis_due_ms ??= {});
  for (const tpl of templates) {
    const existing = schedules[tpl.id];
    if (existing === undefined || existing < nowMs) {
      const due = drawCrisisWaitMs(state, nowMs, tpl.rate_per_1000yr, tpl.min_interval_years);
      if (due !== null) schedules[tpl.id] = due;
    }
  }
}

export function rescheduleCustomCrisis(state: InstabilityState, nowMs: number, id: string, ratePer1000Yr: number, minYears: number): void {
  const schedules = (state.custom_crisis_due_ms ??= {});
  const next = drawCrisisWaitMs(state, nowMs, ratePer1000Yr, minYears);
  if (next !== null) schedules[id] = next;
  else delete schedules[id];
}

export function nextInstability(state: InstabilityState | null, nowMs?: number): { time: number; kind: InstabilityKind; crisisId?: string } {
  if (!state) return { time: Infinity, kind: 'fatal' };
  if (nowMs !== undefined) syncCustomCrisisSchedules(state, nowMs);
  const fatal = timeFor(state, 'fatal');
  const crisis = timeFor(state, 'crisis');
  let best: { time: number; kind: InstabilityKind; crisisId?: string } =
    fatal <= crisis ? { time: fatal, kind: 'fatal' } : { time: crisis, kind: 'crisis' };
  if (state.custom_crisis_due_ms) {
    for (const tpl of activeCrisesConfig().custom_crises) {
      if (!tpl.enabled || tpl.rate_per_1000yr <= 0) continue;
      const due = state.custom_crisis_due_ms[tpl.id];
      if (due !== undefined && due < best.time) {
        best = { time: due, kind: 'custom_crisis', crisisId: tpl.id };
      }
    }
  }
  return best;
}

function commitExposure(state: InstabilityState, now: number): void {
  const years = (now - state.anchor_sim_ms) / YEAR_MS;
  state.fatal_remaining = Math.max(0, state.fatal_remaining - state.fatal_rate * years);
  state.crisis_remaining = Math.max(0, state.crisis_remaining - state.crisis_rate * years);
  state.anchor_sim_ms = now;
}

export function syncInstability(state: InstabilityState, now: number, sdi: number): void {
  const rates = instabilityRates(sdi);
  if (rates.fatal === state.fatal_rate && rates.crisis === state.crisis_rate) return;
  commitExposure(state, now);
  state.fatal_rate = rates.fatal;
  state.crisis_rate = rates.crisis;
}

export function consumeCrisis(state: InstabilityState, now: number): void {
  commitExposure(state, now);
  state.crisis_remaining = -Math.log(uniform(state));
}
