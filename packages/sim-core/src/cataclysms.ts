import { z } from 'zod';
import { SIM_SECONDS_PER_YEAR, cataclysmRecordSchema, capabilityMultiplier, type CatalogStar } from '@stars/contracts';
import { SimError } from './errors.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { observationPowerFraction, type EvolutionState } from './evolution.js';
import { galacticEnvironmentSchema, type GalacticEnvironment } from './galaxy.js';
import { activeMechanics } from './runtime-config.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const KAPPA_LASER = 5e-4;
export const PHI_REF_B4_J_M2 = 1.0e8;

export const b4BurstSchema = z.object({
  event_id: z.string().min(1).max(128),
  xyz: z.tuple([finite, finite, finite]),
  emit_sim_ms: z.number().int().min(-1_000_000 * YEAR_MS).max(Number.MAX_SAFE_INTEGER),
  d_ref_ly: nonnegative.positive(),
  is_beamed: z.boolean(),
  jet_dir: z.tuple([finite, finite, finite]),
  resolved_nodes: z.array(z.string()).default([]),
}).strict();
export type B4Burst = z.infer<typeof b4BurstSchema>;

export const b1bEventSchema = z.object({
  sequence: integer.min(1),
  impact_sim_ms: integer.nullable(),
  detected_sim_ms: integer.nullable(),
  deflected: z.boolean().default(false),
}).strict();

export const cataclysmStateSchema = z.object({
  rng_state: z.number().int().min(0).max(0xffffffff),
  env: galacticEnvironmentSchema,
  next_a_check_sim_ms: integer,
  forced_a_kind: z.enum(['a1', 'a2', 'a3']).optional(),
  b1b: b1bEventSchema,
  next_b2_sim_ms: integer.nullable(),
  next_b3_sim_ms: integer.nullable(),
  b4_bursts: z.array(b4BurstSchema),
  recent_events: z.array(cataclysmRecordSchema).max(12).default([]),
}).strict();
export type CataclysmState = z.infer<typeof cataclysmStateSchema>;

function warningWindowMs(evolution: EvolutionState): number {
  const info = evolution.capability_points?.information ?? 0;
  return Math.round(activeMechanics().hazards.b1_base_warning_years * (1 + info / (15 + info)) * YEAR_MS * observationPowerFraction(evolution));
}

function drawNextMs(rng: { rng_state: number }, fromMs: number, ratePer1000Yr: number, minLeadYears = 0): number | null {
  if (ratePer1000Yr <= 0) return null;
  const ratePerYr = ratePer1000Yr / 1000;
  const waitMs = Math.ceil((minLeadYears + (-Math.log(uniform(rng)) / ratePerYr)) * YEAR_MS);
  const due = fromMs + Math.max(1, waitMs);
  return Number.isSafeInteger(due) ? due : null;
}

function randomUnitVec(rng: { rng_state: number }): [number, number, number] {
  const cosT = uniform(rng) * 2 - 1;
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = uniform(rng) * 2 * Math.PI;
  return [sinT * Math.cos(phi), sinT * Math.sin(phi), cosT];
}

export function createCataclysms(
  seed: string,
  env: GalacticEnvironment,
  catalog: readonly CatalogStar[],
  nowMs = 0,
): CataclysmState {
  const rng = { rng_state: hashSeed(JSON.stringify(['cataclysms-v1', seed])) };
  // Strictly bind local B4 bursts to real unstable progenitors within 60 ly (zero progenitors => zero local B4).
  const progenitors = catalog.filter(s => s.catalog_id !== 'A' && s.progenitor_unstable && Math.hypot(...s.local_pos_vec3) <= 60);
  const b4_bursts: B4Burst[] = [];
  for (let i = 0; i < progenitors.length; i++) {
    const star = progenitors[i]!;
    const due = drawNextMs(rng, nowMs, env.b4_per_progenitor_1000yr, 40);
    if (due !== null && due <= 20_000 * YEAR_MS) {
      const is_beamed = uniform(rng) < 0.25;
      const d_ref_ly = is_beamed ? 22 + 10 * uniform(rng) : 18 + 8 * uniform(rng);
      b4_bursts.push({
        event_id: `b4:${star.catalog_id}:${i + 1}`,
        xyz: [...star.local_pos_vec3],
        emit_sim_ms: due,
        d_ref_ly,
        is_beamed,
        jet_dir: randomUnitVec(rng),
        resolved_nodes: [],
      });
    }
  }
  return {
    rng_state: rng.rng_state,
    env,
    next_a_check_sim_ms: nowMs + 30 * YEAR_MS,
    b1b: {
      sequence: 1,
      impact_sim_ms: drawNextMs(rng, nowMs, env.b1b_per_1000yr, 35),
      detected_sim_ms: null,
      deflected: false,
    },
    next_b2_sim_ms: env.b2_per_1000yr > 0 ? drawNextMs(rng, nowMs, env.b2_per_1000yr, 35) : null,
    next_b3_sim_ms: drawNextMs(rng, nowMs, env.b3_per_1000yr, 35),
    b4_bursts,
    recent_events: [],
  };
}

export function b4FluenceAtNode(burst: Pick<B4Burst, 'xyz' | 'd_ref_ly' | 'is_beamed' | 'jet_dir'>, nodeXyz: readonly [number, number, number]) {
  const dx = nodeXyz[0] - burst.xyz[0], dy = nodeXyz[1] - burst.xyz[1], dz = nodeXyz[2] - burst.xyz[2];
  const dist_ly = Math.max(0.1, Math.hypot(dx, dy, dz));
  let beamMult = 1;
  if (burst.is_beamed) {
    const cosAng = Math.abs((dx * burst.jet_dir[0] + dy * burst.jet_dir[1] + dz * burst.jet_dir[2]) / dist_ly);
    beamMult = cosAng >= Math.cos(24 * Math.PI / 180) ? 3.2 : 0.22;
  }
  const fluxRatio = ((burst.d_ref_ly / dist_ly) ** 2) * beamMult * Math.exp(-KAPPA_LASER * dist_ly);
  const phi_j_m2 = activeMechanics().hazards.b4_fluence_ref_j_m2 * fluxRatio;
  return { dist_ly, phi_j_m2, lambda_b4: Math.sqrt(Math.max(0, fluxRatio)) };
}

export function recordCataclysm(state: CataclysmState, entry: z.infer<typeof cataclysmRecordSchema>): void {
  state.recent_events = [...state.recent_events.slice(-11), entry];
}

export const b1bEventId = (state: CataclysmState) => `b1b:${state.b1b.sequence}`;

export function projectB1bWarning(state: CataclysmState | undefined, extinct: boolean) {
  if (!state || extinct) return null;
  const { impact_sim_ms, detected_sim_ms, deflected } = state.b1b;
  if (impact_sim_ms === null || detected_sim_ms === null || deflected) return null;
  return {
    kind: 'b1_warning' as const,
    subkind: 'b1b' as const,
    event_id: b1bEventId(state),
    t_arrive_sim_s: detected_sim_ms / 1000,
    t_impact_sim_s: impact_sim_ms / 1000,
  };
}

export function deflectB1b(state: CataclysmState | undefined, evolution: EvolutionState, nowMs: number, id: string): boolean {
  const warning = projectB1bWarning(state, false);
  if (!state || warning?.event_id !== id || warning.t_impact_sim_s <= nowMs / 1000) return false;
  if (evolution.tech_levels_5.obs < 1 || evolution.tech_levels_5.strike < 1) throw new SimError('DEFLECTION_LOCKED', 409);
  if (observationPowerFraction(evolution) === 0) throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  state.b1b.deflected = true;
  return true;
}

export function nextCataclysmTime(
  state: CataclysmState | undefined,
  evolution: EvolutionState,
  nowMs: number,
  colonizedNodes: ReadonlyArray<{ id: string; xyz: readonly [number, number, number] }>,
): number {
  if (!state || evolution.halted_sim_ms !== null) return Infinity;
  let next = state.next_a_check_sim_ms;
  const b1bImpact = state.b1b.impact_sim_ms ?? Infinity;
  if (evolution.tech_levels_5.obs >= 1 && state.b1b.detected_sim_ms === null && nowMs < b1bImpact) {
    next = Math.min(next, Math.max(nowMs, b1bImpact - warningWindowMs(evolution)));
  } else {
    next = Math.min(next, b1bImpact);
  }
  if (state.next_b2_sim_ms !== null) next = Math.min(next, state.next_b2_sim_ms);
  if (state.next_b3_sim_ms !== null) next = Math.min(next, state.next_b3_sim_ms);
  for (const burst of state.b4_bursts) {
    for (const node of colonizedNodes) {
      if (burst.resolved_nodes.includes(node.id)) continue;
      const d = Math.hypot(
        node.xyz[0] - burst.xyz[0],
        node.xyz[1] - burst.xyz[1],
        node.xyz[2] - burst.xyz[2],
      );
      const arr = burst.emit_sim_ms + Math.ceil(d * YEAR_MS);
      if (Number.isSafeInteger(arr) && arr >= nowMs) next = Math.min(next, arr);
    }
  }
  return next;
}

export function advanceB2Schedule(state: CataclysmState, nowMs: number): void {
  state.next_b2_sim_ms = drawNextMs(state, nowMs, state.env.b2_per_1000yr, 5);
}

export function advanceB3Schedule(state: CataclysmState, nowMs: number): void {
  state.next_b3_sim_ms = drawNextMs(state, nowMs, state.env.b3_per_1000yr, 5);
}

export function advanceB1bSchedule(state: CataclysmState, nowMs: number): void {
  state.b1b.sequence++;
  state.b1b.impact_sim_ms = drawNextMs(state, nowMs, state.env.b1b_per_1000yr, 35);
  state.b1b.detected_sim_ms = null;
  state.b1b.deflected = false;
}

export function detectB1bIfDue(state: CataclysmState, evolution: EvolutionState, nowMs: number): boolean {
  const impact = state.b1b.impact_sim_ms;
  if (impact !== null && nowMs < impact && nowMs >= impact - warningWindowMs(evolution) && evolution.tech_levels_5.obs >= 1 && state.b1b.detected_sim_ms === null) {
    state.b1b.detected_sim_ms = nowMs;
    return true;
  }
  return false;
}

export function survivalProtection(evolution: EvolutionState): number {
  return capabilityMultiplier(evolution.capability_points?.survival);
}

export function validateCataclysms(state: CataclysmState, nowMs: number, extinct: boolean): void {
  if (!extinct && state.next_a_check_sim_ms <= nowMs) throw new SimError('INVALID_CATACLYSM_SNAPSHOT', 422);
  if (!extinct && state.b1b.impact_sim_ms !== null && state.b1b.impact_sim_ms <= nowMs) {
    throw new SimError('INVALID_CATACLYSM_SNAPSHOT', 422);
  }
  if (state.recent_events.some(e => e.t_sim_s * 1000 > nowMs)) {
    throw new SimError('INVALID_CATACLYSM_SNAPSHOT', 422);
  }
}
