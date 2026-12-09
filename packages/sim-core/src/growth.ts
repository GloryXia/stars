import { z } from 'zod';
import { HUMAN_REFERENCE_K, START_K_SPREAD, SIM_SECONDS_PER_YEAR } from '@stars/contracts';

export const YEAR_MS = SIM_SECONDS_PER_YEAR * 1000;
export const GROWTH_STEP_YEARS = 5;
export const GROWTH_STEP_MS = GROWTH_STEP_YEARS * YEAR_MS;

const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const finite = z.number().finite();

export const growthStateSchema = z.object({
  seed: z.string().min(1).max(256),
  rng_state: z.number().int().min(0).max(0xffffffff),
  phases: z.tuple([finite, finite, finite]),
  ou: finite,
  jump: finite,
  stochastic: z.boolean(),
  l0: finite.min(0.88).max(1.12),
  d_self: finite.min(0.85).max(1.15),
  origin_sim_ms: time,
  points_at_ms: time,
  next_tick_sim_ms: time,
  earned_at_segment: finite.nonnegative(),
  confirmed_stars: z.number().int().min(1),
  worlds: z.number().int().min(1).max(4),
}).strict();

export type GrowthState = z.infer<typeof growthStateSchema>;
export interface GrowthOptions {
  seed: string;
  stochastic?: boolean;
  l0?: number;
  d_self?: number;
}

/** FNV-1a seed hashing and Mulberry32: no ambient RNG or system clock. */
export function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619) >>> 0;
  return hash;
}

export function uniform(state: { rng_state: number }): number {
  state.rng_state = (state.rng_state + 0x6d2b79f5) >>> 0;
  let value = state.rng_state;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return (((value ^ (value >>> 14)) >>> 0) + 0.5) / 4294967296;
}

/** Difference of independent uniforms has a symmetric triangular distribution. */
export function sampleStartingDevelopment(seed: string) {
  const rng = { rng_state: hashSeed(JSON.stringify(['starting-development-v1', seed])) };
  const position = uniform(rng) - uniform(rng);
  return { k: HUMAN_REFERENCE_K + START_K_SPREAD * position, points: 0.15 * (1 + position) };
}

export function createGrowth(now: number, options: GrowthOptions, worlds: number): GrowthState {
  const rng = { rng_state: hashSeed(options.seed) };
  const phases: [number, number, number] = [
    uniform(rng) * 2 * Math.PI,
    uniform(rng) * 2 * Math.PI,
    uniform(rng) * 2 * Math.PI,
  ];
  return growthStateSchema.parse({
    seed: options.seed,
    rng_state: rng.rng_state,
    phases,
    ou: 0,
    jump: 0,
    stochastic: options.stochastic ?? true,
    l0: options.l0 ?? 1,
    d_self: options.d_self ?? 1,
    origin_sim_ms: now,
    points_at_ms: now,
    next_tick_sim_ms: now + GROWTH_STEP_MS,
    earned_at_segment: 0,
    confirmed_stars: 1,
    worlds,
  });
}

export function sampleXi(growth: GrowthState, now: number): number {
  if (!growth.stochastic) return 0;
  const years = (now - growth.origin_sim_ms) / YEAR_MS;
  const periods = [780, 290, 115];
  const amplitudes = [0.10, 0.07, 0.04];
  const harmonics = growth.phases.reduce(
    (sum, phase, i) => sum + amplitudes[i]! * Math.sin((2 * Math.PI * years) / (periods[i]! * growth.l0) + phase),
    0,
  );
  const amplitude = -Math.expm1(-years / 50);
  return Math.max(-0.65, Math.min(0.65, amplitude * harmonics + growth.ou + growth.jump));
}

export function advanceNoise(growth: GrowthState): void {
  if (!growth.stochastic) return;
  const normal = Math.sqrt(-2 * Math.log(uniform(growth))) * Math.cos(2 * Math.PI * uniform(growth));
  growth.ou = growth.ou * Math.exp(-GROWTH_STEP_YEARS / 250) + 0.10 * Math.sqrt(1 - Math.exp((-2 * GROWTH_STEP_YEARS) / 250)) * normal;
  growth.jump *= Math.exp(-GROWTH_STEP_YEARS / 120);
  const jump = uniform(growth) < 0.008 * GROWTH_STEP_YEARS;
  const negative = uniform(growth) < 0.45;
  if (jump) growth.jump += negative ? -0.18 : 0.22;
}

// The reference cradle is 187 years into the 522-year historical calibration interval.
const startOffset = 187;
const fitYears = 522;
const endAge = fitYears - startOffset;
const logAtBirth = 5.1332 * (startOffset / fitYears) ** 3.6;

export function humanReferenceRate(ageYears: number): number {
  const phase = (startOffset + Math.min(ageYears, endAge)) / fitYears;
  return 0.0056 * Math.exp(5.1332 * phase ** 3.6 - logAtBirth);
}

/** Integrate one event segment (at most five years). Beyond the fit, reference rate stays constant. */
export function humanReferencePoints(startAge: number, years: number): number {
  if (years <= 0) return 0;
  const fitted = Math.min(years, Math.max(0, endAge - startAge));
  const tail = (years - fitted) * humanReferenceRate(endAge);
  if (fitted === 0) return tail;
  const half = fitted / 2;
  const middle = startAge + half;
  const pair = (node: number) => humanReferenceRate(middle - node * half) + humanReferenceRate(middle + node * half);
  return tail + half * (0.3478548451374539 * pair(0.8611363115940526) + 0.6521451548625461 * pair(0.3399810435848563));
}
