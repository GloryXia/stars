import { z } from 'zod';
import {
  capabilityMultiplier,
  hazardRecordEditionSchema,
  hazardRecordSchema,
  impactOutcomeSchema,
  swarmThermalExposure,
  type ActiveHazardRegimeView,
  type CatalogStar,
  type CustomHazardTemplate,
} from '@stars/contracts';
import { SimError } from './errors.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import {
  canDeflectImpacts,
  consumeDeflectionResources,
  currentObservatoryTier,
  deflectionCostStatus,
  hasDeflectionHardware,
  homeFreight,
  interruptHomeGrid,
  observationPowerFraction,
  setHabitatLoadMultiplier,
  shockEvolution,
  type EvolutionState,
} from './evolution.js';
import { galacticEnvironmentSchema, RHO_STAR_LOCAL, type GalacticEnvironment } from './galaxy.js';
import { stabilityNetwork } from './stability.js';
import { activeHazardsConfig, activeHazardsRelease } from './runtime-config.js';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
/** Minimal ISM attenuation for hard gamma/X-rays across tens of ly (high-energy photons are nearly transparent). */
const KAPPA_GAMMA_ISM = 1e-5;
/** Biological-extinction ionizing fluence reference at ~25 ly for a core-collapse supernova (Gehrels et al. 2003). */
export const PHI_REF_B4_J_M2 = 1.0e5;
const SN_BEAM_HALF_ANGLE_RAD = (6 * Math.PI) / 180;
const GRB_JET_HALF_ANGLE_RAD = (5 * Math.PI) / 180;

export const supernovaBurstSchema = z.object({
  event_id: z.string().min(1).max(128),
  burst_kind: z.enum(['supernova', 'grb']).optional(),
  xyz: z.tuple([finite, finite, finite]),
  emit_sim_ms: z.number().int().min(-1_000_000 * YEAR_MS).max(Number.MAX_SAFE_INTEGER),
  d_ref_ly: nonnegative.positive(),
  is_beamed: z.boolean(),
  jet_dir: z.tuple([finite, finite, finite]),
  resolved_nodes: z.array(z.string()).default([]),
}).strict();
export type SupernovaBurst = z.infer<typeof supernovaBurstSchema>;

export const activeHazardRegimeSchema = z.object({
  regime_id: z.string().min(1).max(128),
  kind: z.enum(['comet_shower', 'molecular_cloud', 'custom_regime']),
  started_sim_ms: integer,
  ends_sim_ms: integer,
  impact_rate_mult: finite.positive().default(1),
  extinction_delta_per_ly: nonnegative.default(0),
  habitat_load_mult: finite.positive().default(1),
  edition: hazardRecordEditionSchema.optional(),
}).strict();
export type ActiveHazardRegime = z.infer<typeof activeHazardRegimeSchema>;

export const hazardsStateSchema = z.object({
  rng_state: z.number().int().min(0).max(0xffffffff),
  env: galacticEnvironmentSchema,
  sequence: integer.min(1),
  impact_sim_ms: integer.nullable(),
  detected_sim_ms: integer.nullable(),
  deflected: z.boolean().default(false),
  auto_deflected: z.boolean().default(false),
  last_outcome: impactOutcomeSchema.nullable(),
  next_storm_sim_ms: integer.nullable(),
  next_grb_sim_ms: integer.nullable().optional(),
  next_magnetar_sim_ms: integer.nullable().optional(),
  next_flyby_sim_ms: integer.nullable().optional(),
  next_gmc_sim_ms: integer.nullable().optional(),
  supernovae: z.array(supernovaBurstSchema),
  active_regimes: z.array(activeHazardRegimeSchema).max(8).optional(),
  recent_events: z.array(hazardRecordSchema).max(12).default([]),
  custom_due_ms: z.record(integer).optional(),
}).strict();
export type HazardsState = z.infer<typeof hazardsStateSchema>;

export function activeRegimesAt(state: HazardsState | null, nowMs: number): ActiveHazardRegime[] {
  if (!state?.active_regimes?.length) return [];
  return state.active_regimes.filter(r => r.started_sim_ms <= nowMs && r.ends_sim_ms > nowMs);
}

export function activeImpactRateMultiplier(state: HazardsState | null, nowMs: number): number {
  let mult = 1;
  for (const r of activeRegimesAt(state, nowMs)) mult *= r.impact_rate_mult;
  return Math.min(50, mult);
}

export function activeExtinctionDelta(state: HazardsState | null, nowMs: number): number {
  let delta = 0;
  for (const r of activeRegimesAt(state, nowMs)) delta += r.extinction_delta_per_ly;
  return Math.min(0.25, delta);
}

export function activeHabitatLoadMultiplier(state: HazardsState | null, nowMs: number): number {
  let mult = 1;
  for (const r of activeRegimesAt(state, nowMs)) mult *= r.habitat_load_mult;
  return Math.min(10, mult);
}

export function impactWarningWindowMs(evolution: EvolutionState): number {
  const info = evolution.capability_points.information;
  const baseYears = activeHazardsConfig().impact.base_warning_years;
  return Math.round(baseYears * (1 + info / (15 + info)) * YEAR_MS * observationPowerFraction(evolution));
}

function drawWaitMs(rng: { rng_state: number }, fromMs: number, ratePer1000Yr: number, minLeadYears = 0): number | null {
  if (ratePer1000Yr <= 0) return null;
  const ratePerYr = ratePer1000Yr / 1000;
  const waitMs = Math.ceil((minLeadYears - Math.log(uniform(rng)) / ratePerYr) * YEAR_MS);
  const due = fromMs + Math.max(1, waitMs);
  return Number.isSafeInteger(due) ? due : null;
}

function randomUnitVec(rng: { rng_state: number }): [number, number, number] {
  const cosT = uniform(rng) * 2 - 1;
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = uniform(rng) * 2 * Math.PI;
  return [sinT * Math.cos(phi), sinT * Math.sin(phi), cosT];
}

function effectiveImpactRatePer1000Yr(env: GalacticEnvironment, regimeMult = 1): number {
  const cfg = activeHazardsConfig().impact;
  if (!cfg.enabled || cfg.rate_per_1000yr <= 0) return 0;
  // Couple both circumstellar debris belt age and Galactic Oort-cloud stellar tide (derived in env.b1a/b1b & rho_star).
  const oortTide = (env.rho_star / RHO_STAR_LOCAL) ** 0.95;
  const envMod = env.debris_index + 0.25 * (oortTide - 1);
  return cfg.rate_per_1000yr * Math.max(0.1, (1 - cfg.debris_weight) + cfg.debris_weight * Math.max(0.1, envMod)) * regimeMult;
}

function effectiveGrbRatePer1000Yr(env: GalacticEnvironment): number {
  const cfg = activeHazardsConfig().grb;
  if (!cfg.enabled || cfg.rate_per_1000yr <= 0) return 0;
  // Relativistic GRBs track massive-star/compact-binary populations across galactic environments.
  return cfg.rate_per_1000yr * Math.max(0.25, Math.min(3.0, 0.45 + 1.4 * env.instability_index));
}

function effectiveMagnetarRatePer1000Yr(env: GalacticEnvironment): number {
  const cfg = activeHazardsConfig().magnetar;
  if (!cfg.enabled || cfg.rate_per_1000yr <= 0) return 0;
  // Magnetars are short-lived (~10 kyr) core-collapse remnants concentrated in star-forming spiral arms & inner disk, rare in old outer halo.
  const progScale = Math.max(0.12, Math.min(4.0, (Math.max(1e-5, env.progenitor_prob) / 0.0004) ** 0.6));
  return cfg.rate_per_1000yr * progScale;
}

function effectiveStormRatePer1000Yr(env: GalacticEnvironment): number {
  const cfg = activeHazardsConfig().stellar_storm;
  if (!cfg.enabled || cfg.rate_multiplier <= 0) return 0;
  return (env.b2_per_1000yr + env.b3_per_1000yr) * cfg.rate_multiplier;
}

function effectiveFlybyRatePer1000Yr(env: GalacticEnvironment): number {
  const cfg = activeHazardsConfig().stellar_flyby;
  if (!cfg.enabled || cfg.base_rate_per_1000yr <= 0) return 0;
  // Close stellar flyby frequency scales directly with local stellar number density rho_star.
  const densityRatio = Math.max(0.1, Math.min(25, env.rho_star / RHO_STAR_LOCAL));
  return cfg.base_rate_per_1000yr * densityRatio;
}

function effectiveGmcRatePer1000Yr(env: GalacticEnvironment): number {
  const cfg = activeHazardsConfig().molecular_cloud;
  if (!cfg.enabled || cfg.base_rate_per_1000yr <= 0) return 0;
  // Giant molecular clouds concentrate near the galactic midplane and spiral arms.
  const midplaneFactor = Math.exp(-Math.abs(env.z_ly) / 350);
  const densityFactor = Math.max(0.15, Math.min(5, (0.35 + env.instability_index) * midplaneFactor));
  return cfg.base_rate_per_1000yr * densityFactor;
}

function pushActiveRegime(state: HazardsState, regime: ActiveHazardRegime): void {
  const existing = (state.active_regimes ?? []).filter(r => r.ends_sim_ms > regime.started_sim_ms);
  const idx = existing.findIndex(r => r.regime_id === regime.regime_id);
  if (idx >= 0) existing[idx] = regime;
  else existing.push(regime);
  state.active_regimes = existing.slice(-8);
}

export function syncCustomHazardSchedules(state: HazardsState | null, nowMs: number): void {
  if (!state) return;
  const cfg = activeHazardsConfig();
  const grbRate = effectiveGrbRatePer1000Yr(state.env);
  if (grbRate > 0 && state.next_grb_sim_ms === undefined) {
    state.next_grb_sim_ms = drawWaitMs(state, nowMs, grbRate, cfg.grb.first_min_lead_years);
  }
  const magRate = effectiveMagnetarRatePer1000Yr(state.env);
  if (magRate > 0 && state.next_magnetar_sim_ms === undefined) {
    state.next_magnetar_sim_ms = drawWaitMs(state, nowMs, magRate, cfg.magnetar.first_min_lead_years);
  }
  if (cfg.stellar_flyby.enabled && state.next_flyby_sim_ms === undefined) {
    const flybyRate = effectiveFlybyRatePer1000Yr(state.env);
    state.next_flyby_sim_ms = flybyRate > 0 ? drawWaitMs(state, nowMs, flybyRate, cfg.stellar_flyby.first_min_lead_years) : null;
  }
  if (cfg.molecular_cloud.enabled && state.next_gmc_sim_ms === undefined) {
    const gmcRate = effectiveGmcRatePer1000Yr(state.env);
    state.next_gmc_sim_ms = gmcRate > 0 ? drawWaitMs(state, nowMs, gmcRate, cfg.molecular_cloud.first_min_lead_years) : null;
  }

  const templates = cfg.custom_events.filter(t => t.enabled && t.rate_per_1000yr > 0);
  if (templates.length === 0) return;
  const schedules = (state.custom_due_ms ??= {});
  for (const tpl of templates) {
    const existing = schedules[tpl.id];
    if (existing === undefined || existing < nowMs) {
      const due = drawWaitMs(state, nowMs, tpl.rate_per_1000yr, tpl.min_interval_years);
      if (due !== null) schedules[tpl.id] = due;
    }
  }
}

export function createHazards(
  seed: string,
  env: GalacticEnvironment,
  catalog: readonly CatalogStar[],
  nowMs = 0,
): HazardsState {
  const cfg = activeHazardsConfig();
  const rng = { rng_state: hashSeed(JSON.stringify(['hazards-v1', seed])) };
  const progenitors = catalog.filter(
    s => s.catalog_id !== 'A' && s.progenitor_unstable && Math.hypot(...s.local_pos_vec3) <= cfg.supernova.scan_radius_ly,
  );
  const supernovae: SupernovaBurst[] = [];
  const snRate = cfg.supernova.enabled ? env.b4_per_progenitor_1000yr * cfg.supernova.rate_multiplier : 0;
  if (snRate > 0) {
    for (let i = 0; i < progenitors.length; i++) {
      const star = progenitors[i]!;
      const due = drawWaitMs(rng, nowMs, snRate, 40);
      if (due !== null && due <= 20_000 * YEAR_MS) {
        const is_beamed = uniform(rng) < cfg.supernova.beamed_probability;
        const d_ref_ly = is_beamed ? 26 + 10 * uniform(rng) : 22 + 8 * uniform(rng);
        supernovae.push({
          event_id: `b4:${star.catalog_id}:${i + 1}`,
          burst_kind: 'supernova',
          xyz: [...star.local_pos_vec3],
          emit_sim_ms: due,
          d_ref_ly,
          is_beamed,
          jet_dir: randomUnitVec(rng),
          resolved_nodes: [],
        });
      }
    }
  }
  const stormRate = effectiveStormRatePer1000Yr(env);
  const state: HazardsState = {
    rng_state: rng.rng_state,
    env,
    sequence: 1,
    impact_sim_ms: drawWaitMs(rng, nowMs, effectiveImpactRatePer1000Yr(env), cfg.impact.first_min_lead_years),
    detected_sim_ms: null,
    deflected: false,
    auto_deflected: false,
    last_outcome: null,
    next_storm_sim_ms: stormRate > 0 ? drawWaitMs(rng, nowMs, stormRate, cfg.stellar_storm.first_min_lead_years) : null,
    supernovae,
    recent_events: [],
  };
  syncCustomHazardSchedules(state, nowMs);
  return state;
}

export function b4FluenceAtNode(
  burst: Pick<SupernovaBurst, 'xyz' | 'd_ref_ly' | 'is_beamed' | 'jet_dir' | 'burst_kind'>,
  nodeXyz: readonly [number, number, number],
) {
  const dx = nodeXyz[0] - burst.xyz[0];
  const dy = nodeXyz[1] - burst.xyz[1];
  const dz = nodeXyz[2] - burst.xyz[2];
  const dist_ly = Math.max(0.1, Math.hypot(dx, dy, dz));
  let beamMult = 1;
  if (burst.is_beamed || burst.burst_kind === 'grb') {
    const cosAng = Math.abs((dx * burst.jet_dir[0] + dy * burst.jet_dir[1] + dz * burst.jet_dir[2]) / dist_ly);
    if (burst.burst_kind === 'grb') {
      // Relativistic Gamma-Ray Burst: narrow 5 deg jet cone, strong on-axis beaming.
      beamMult = cosAng >= Math.cos(GRB_JET_HALF_ANGLE_RAD) ? 120 : 0.01;
    } else {
      // Asymmetric beamed core-collapse supernova jet (6 deg half-angle).
      beamMult = cosAng >= Math.cos(SN_BEAM_HALF_ANGLE_RAD) ? 12 : 0.05;
    }
  }
  const fluxRatio = (burst.d_ref_ly / dist_ly) ** 2 * beamMult * Math.exp(-KAPPA_GAMMA_ISM * dist_ly);
  const phi_j_m2 = activeHazardsConfig().supernova.fluence_ref_j_m2 * fluxRatio;
  return { dist_ly, phi_j_m2, lambda_b4: Math.sqrt(Math.max(0, fluxRatio)) };
}

/** Immediately compress an overly distant unwarned asteroid impact schedule when a hot ecliptic Dyson swarm comes online. */
export function applyDysonThermalPerturbation(
  state: HazardsState | null,
  evolution: EvolutionState,
  nowMs: number,
): boolean {
  if (!state || !activeHazardsConfig().impact.enabled || state.detected_sim_ms !== null) return false;
  const activeBatches = evolution.swarm.batches.filter(
    b => b.host === evolution.swarm.host && b.end_year === undefined,
  );
  if (!activeBatches.length) return false;
  const thermalMult = swarmThermalExposure(activeBatches).impact_perturbation_mult;
  if (thermalMult <= 1.05) return false;
  const regimeMult = activeImpactRateMultiplier(state, nowMs) * thermalMult;
  const elevatedRate = effectiveImpactRatePer1000Yr(state.env, regimeMult);
  if (elevatedRate <= 0) return false;
  // Separate deterministic RNG fork so non-perturbing builds never shift main hazard stream
  const fork = { rng_state: hashSeed(JSON.stringify(['dyson-thermal-perturb-v1', state.rng_state, nowMs, activeBatches.length])) };
  const accelerated = drawWaitMs(
    fork,
    nowMs,
    elevatedRate,
    activeHazardsConfig().impact.repeat_min_lead_years / Math.sqrt(regimeMult),
  );
  if (accelerated !== null && (state.impact_sim_ms === null || accelerated < state.impact_sim_ms)) {
    state.impact_sim_ms = accelerated;
    return true;
  }
  return false;
}
export function recordHazardEvent(state: HazardsState, entry: z.infer<typeof hazardRecordSchema>): void {
  state.recent_events = [...state.recent_events.slice(-11), entry];
}

export const currentImpactEventId = (state: HazardsState) => `impact:${state.sequence}`;

export function projectHazards(
  state: HazardsState | null,
  evolution: EvolutionState,
  extinct: boolean,
  nowMs = 0,
) {
  const can_detect = currentObservatoryTier(evolution) >= 1 && observationPowerFraction(evolution) > 0;
  const can_deflect = canDeflectImpacts(evolution, nowMs);
  const cost = deflectionCostStatus(evolution, nowMs);
  const deflection_cost = {
    required_stock_t: Number(cost.required_stock_t.toFixed(2)),
    discharge_py: Number(cost.discharge_py.toFixed(2)),
    current_stock_t: Number(cost.current_stock_t.toFixed(2)),
    shortage_t: Number(cost.shortage_t.toFixed(2)),
  };
  if (!state) {
    return {
      enabled: false,
      can_detect,
      can_deflect,
      deflection_cost,
      warning: null,
      last_outcome: null,
      recent_events: [],
    };
  }
  const warning =
    !extinct && state.impact_sim_ms !== null && state.detected_sim_ms !== null && !state.deflected
      ? {
          kind: 'impact_warning' as const,
          event_id: currentImpactEventId(state),
          t_arrive_sim_s: state.detected_sim_ms / 1000,
          t_impact_sim_s: state.impact_sim_ms / 1000,
        }
      : null;
  const active = activeRegimesAt(state, nowMs);
  const active_regimes: ActiveHazardRegimeView[] | undefined = active.length
    ? active.map(r => ({
        regime_id: r.regime_id,
        kind: r.kind,
        started_sim_s: r.started_sim_ms / 1000,
        ends_sim_s: r.ends_sim_ms / 1000,
        impact_rate_mult: r.impact_rate_mult,
        extinction_delta_per_ly: r.extinction_delta_per_ly,
        habitat_load_mult: r.habitat_load_mult,
        ...(r.edition ? { edition: r.edition } : {}),
      }))
    : undefined;
  return {
    enabled: true,
    can_detect,
    can_deflect,
    deflection_cost,
    warning,
    last_outcome: state.last_outcome,
    recent_events: state.recent_events,
    ...(active_regimes ? { active_regimes } : {}),
  };
}

export function deflectImpact(
  state: HazardsState | null,
  evolution: EvolutionState,
  nowMs: number,
  eventId: string,
  auto = false,
): { freight_spent_t: number; storage_spent_py: number; used_magazine: boolean } {
  const view = projectHazards(state, evolution, false, nowMs);
  if (!state || view.warning?.event_id !== eventId || view.warning.t_impact_sim_s <= nowMs / 1000) {
    throw new SimError('IMPACT_WARNING_NOT_ACTIVE', 409);
  }
  if (!hasDeflectionHardware(evolution)) {
    throw new SimError(observationPowerFraction(evolution) === 0 ? 'HOME_POWER_UNAVAILABLE' : 'DEFLECTION_LOCKED', 409);
  }
  const spent = consumeDeflectionResources(evolution, nowMs);
  state.deflected = true;
  state.auto_deflected = auto;
  state.last_outcome = {
    event_id: eventId,
    outcome: 'deflected',
    t_sim_s: nowMs / 1000,
    ...(auto && { auto: true }),
    freight_spent_t: spent.freight_spent_t,
    ...(spent.storage_spent_py > 0 && { storage_spent_py: spent.storage_spent_py }),
  };
  recordHazardEvent(state, {
    kind: 'impact_deflected',
    t_sim_s: nowMs / 1000,
    freight_spent_t: spent.freight_spent_t,
    ...(spent.storage_spent_py > 0 && { storage_spent_py: spent.storage_spent_py }),
  });
  return spent;
}

export function detectImpactIfDue(
  state: HazardsState | null,
  evolution: EvolutionState,
  nowMs: number,
  autoDeflect: boolean,
): boolean {
  if (!state || state.impact_sim_ms === null || !activeHazardsConfig().impact.enabled) return false;
  let changed = false;
  if (
    state.detected_sim_ms === null &&
    nowMs < state.impact_sim_ms &&
    currentObservatoryTier(evolution) >= 1 &&
    observationPowerFraction(evolution) > 0 &&
    nowMs >= state.impact_sim_ms - impactWarningWindowMs(evolution)
  ) {
    state.detected_sim_ms = nowMs;
    changed = true;
  }
  if (
    state.detected_sim_ms !== null &&
    !state.deflected &&
    autoDeflect &&
    nowMs < state.impact_sim_ms &&
    canDeflectImpacts(evolution, nowMs)
  ) {
    deflectImpact(state, evolution, nowMs, currentImpactEventId(state), true);
    changed = true;
  }
  return changed;
}

export function nextHazardTime(
  state: HazardsState | null,
  evolution: EvolutionState,
  nowMs: number,
  colonizedNodes: ReadonlyArray<{ id: string; xyz: readonly [number, number, number] }>,
): number {
  if (!state || evolution.halted_sim_ms !== null) return Infinity;
  const cfg = activeHazardsConfig();
  syncCustomHazardSchedules(state, nowMs);
  let next = Infinity;
  if (cfg.impact.enabled && state.impact_sim_ms !== null) {
    if (
      state.detected_sim_ms === null &&
      currentObservatoryTier(evolution) >= 1 &&
      observationPowerFraction(evolution) > 0 &&
      nowMs < state.impact_sim_ms
    ) {
      next = Math.min(next, Math.max(nowMs, state.impact_sim_ms - impactWarningWindowMs(evolution)));
    } else {
      next = Math.min(next, state.impact_sim_ms);
      if (
        state.detected_sim_ms !== null &&
        !state.deflected &&
        nowMs < state.impact_sim_ms &&
        hasDeflectionHardware(evolution)
      ) {
        const cost = deflectionCostStatus(evolution, nowMs);
        if (cost.shortage_t > 1e-9) {
          const freight = homeFreight(evolution, nowMs);
          if (freight.packing_rate > 0) {
            const waitMs = Math.max(1, Math.ceil((cost.shortage_t / freight.packing_rate) * YEAR_MS));
            if (Number.isSafeInteger(nowMs + waitMs) && nowMs + waitMs < state.impact_sim_ms) {
              next = Math.min(next, nowMs + waitMs);
            }
          }
        }
      }
    }
  }
  if (cfg.stellar_storm.enabled && state.next_storm_sim_ms !== null) {
    next = Math.min(next, state.next_storm_sim_ms);
  }
  if (cfg.grb.enabled && state.next_grb_sim_ms != null && state.next_grb_sim_ms >= nowMs) {
    next = Math.min(next, state.next_grb_sim_ms);
  }
  if (cfg.magnetar.enabled && state.next_magnetar_sim_ms != null && state.next_magnetar_sim_ms >= nowMs) {
    next = Math.min(next, state.next_magnetar_sim_ms);
  }
  if (cfg.stellar_flyby.enabled && state.next_flyby_sim_ms != null && state.next_flyby_sim_ms >= nowMs) {
    next = Math.min(next, state.next_flyby_sim_ms);
  }
  if (cfg.molecular_cloud.enabled && state.next_gmc_sim_ms != null && state.next_gmc_sim_ms >= nowMs) {
    next = Math.min(next, state.next_gmc_sim_ms);
  }
  if (state.active_regimes) {
    for (const r of state.active_regimes) {
      if (r.ends_sim_ms >= nowMs) next = Math.min(next, r.ends_sim_ms);
    }
  }
  if (cfg.supernova.enabled || cfg.grb.enabled) {
    for (const burst of state.supernovae) {
      if (burst.burst_kind === 'grb' && !cfg.grb.enabled) continue;
      if (burst.burst_kind !== 'grb' && !cfg.supernova.enabled) continue;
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
  }
  if (state.custom_due_ms) {
    for (const tpl of cfg.custom_events) {
      if (!tpl.enabled || tpl.rate_per_1000yr <= 0) continue;
      const due = state.custom_due_ms[tpl.id];
      if (due !== undefined && due >= nowMs) next = Math.min(next, due);
    }
  }
  return next;
}

export function applyCustomHazardTemplate(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
  tpl: CustomHazardTemplate,
  bypassConditions = false,
): boolean {
  if (!bypassConditions) {
    const cond = tpl.conditions;
    const kVal = evolution.inputs.k_value;
    if (kVal < cond.min_k) return false;
    if (evolution.n_worlds < cond.min_worlds) return false;
    if (stars < cond.min_stars) return false;
    if (!cond.spectral_types.includes(state.env.spectral_type)) return false;
    const rp = stabilityNetwork(evolution, stars).r_persist;
    if (cond.immune_r_persist > 0 && rp >= cond.immune_r_persist) return false;
  }

  const protection = capabilityMultiplier(evolution.capability_points.survival);
  let uncovered = 1;
  if (tpl.effects.interrupt_grid) {
    uncovered = interruptHomeGrid(evolution, nowMs, stars, {
      baseRepairYears: tpl.effects.repair_years,
      requiredPartsT: tpl.effects.parts_required_t,
    });
  }
  const sdiPulse = tpl.effects.interrupt_grid
    ? (tpl.effects.sdi_pulse * Math.max(0.25, uncovered)) / protection
    : tpl.effects.sdi_pulse / protection;
  const kDrop = tpl.effects.k_drop / protection;

  let actualKLost = 0;
  if (sdiPulse > 0 || kDrop > 0) {
    actualKLost = shockEvolution(evolution, nowMs, kDrop, sdiPulse > 0 ? { pulse: sdiPulse } : undefined);
  }

  const release = activeHazardsRelease();
  const edition = {
    revision: release.revision,
    name: tpl.name,
    description: tpl.description,
  };
  if (tpl.effects.regime) {
    const ends = nowMs + Math.round(tpl.effects.regime.duration_years * YEAR_MS);
    if (Number.isSafeInteger(ends)) {
      pushActiveRegime(state, {
        regime_id: `custom:${tpl.id}`,
        kind: 'custom_regime',
        started_sim_ms: nowMs,
        ends_sim_ms: ends,
        impact_rate_mult: tpl.effects.regime.impact_rate_mult,
        extinction_delta_per_ly: tpl.effects.regime.extinction_delta_per_ly,
        habitat_load_mult: tpl.effects.regime.habitat_load_mult,
        edition,
      });
      setHabitatLoadMultiplier(evolution, nowMs, activeHabitatLoadMultiplier(state, nowMs), stars);
    }
  }

  recordHazardEvent(state, {
    kind: 'custom_hazard',
    t_sim_s: nowMs / 1000,
    node_id: coreNodeId,
    custom_id: tpl.id,
    severity: tpl.severity,
    ...(sdiPulse > 0 ? { sdi_added: Number((sdiPulse * 100).toFixed(2)) } : {}),
    ...(actualKLost > 0 ? { k_lost: Number(actualKLost.toFixed(4)) } : {}),
    ...(tpl.effects.interrupt_grid ? { repair_years: tpl.effects.repair_years } : {}),
    ...(tpl.effects.regime ? { duration_years: tpl.effects.regime.duration_years } : {}),
    edition,
  });
  return true;
}

export function applyImpactHit(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
): void {
  const cfg = activeHazardsConfig().impact;
  const id = currentImpactEventId(state);
  const uncovered = interruptHomeGrid(evolution, nowMs, stars);
  const protection = capabilityMultiplier(evolution.capability_points.survival);
  const sdiPulse = (cfg.sdi_pulse_base * uncovered) / protection;
  if (uncovered <= cfg.absorb_uncovered_threshold) {
    state.last_outcome = { event_id: id, outcome: 'absorbed', t_sim_s: nowMs / 1000 };
  } else {
    shockEvolution(evolution, nowMs, 0, { pulse: sdiPulse });
    state.last_outcome = { event_id: id, outcome: 'damaged', t_sim_s: nowMs / 1000, sdi_added: sdiPulse * 100 };
  }
  recordHazardEvent(state, { kind: 'impact_hit', t_sim_s: nowMs / 1000, node_id: coreNodeId });
}

export function applyStellarStorm(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
  bypassImmunity = false,
): boolean {
  const cfg = activeHazardsConfig().stellar_storm;
  const rp = stabilityNetwork(evolution, stars).r_persist;
  if (!bypassImmunity && rp >= cfg.immune_r_persist) return false;
  const denom = Math.max(cfg.immune_r_persist + 0.5, 3.5);
  const factor = bypassImmunity ? Math.max(0.25, 1 - rp / denom) : Math.max(0, 1 - rp / denom);
  const pulse = (cfg.sdi_pulse_base * factor) / capabilityMultiplier(evolution.capability_points.survival);
  if (pulse <= 0.005 && !bypassImmunity) return false;
  if (pulse > 0) shockEvolution(evolution, nowMs, 0, { pulse });
  recordHazardEvent(state, {
    kind: 'stellar_storm',
    t_sim_s: nowMs / 1000,
    node_id: coreNodeId,
    ...(pulse > 0 ? { sdi_added: Number((pulse * 100).toFixed(2)) } : {}),
  });
  return true;
}

/** Magnetar giant hard X/gamma flare: unwarned surge that trips exposed grids & stresses electronics. */
export function applyMagnetarFlare(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
  bypassImmunity = false,
): boolean {
  const cfg = activeHazardsConfig().magnetar;
  const rp = stabilityNetwork(evolution, stars).r_persist;
  if (!bypassImmunity && rp >= cfg.immune_r_persist) return false;
  const protection = capabilityMultiplier(evolution.capability_points.survival);
  let uncovered = 1;
  if (cfg.interrupt_grid) {
    uncovered = interruptHomeGrid(evolution, nowMs, stars, {
      baseRepairYears: cfg.repair_years,
      requiredPartsT: cfg.parts_required_t,
    });
  }
  const sdiPulse = (cfg.sdi_pulse_base * Math.max(0.25, uncovered)) / protection;
  if (sdiPulse > 0) shockEvolution(evolution, nowMs, 0, { pulse: sdiPulse });
  recordHazardEvent(state, {
    kind: 'magnetar_flare',
    t_sim_s: nowMs / 1000,
    node_id: coreNodeId,
    ...(sdiPulse > 0 ? { sdi_added: Number((sdiPulse * 100).toFixed(2)) } : {}),
    ...(cfg.interrupt_grid ? { repair_years: cfg.repair_years } : {}),
  });
  return true;
}

/** Nearby stellar flyby perturbing the Oort cloud into a multi-century comet shower regime. */
export function applyStellarFlyby(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  _stars: number,
  coreNodeId: string,
): boolean {
  const cfg = activeHazardsConfig().stellar_flyby;
  const ends = nowMs + Math.round(cfg.shower_duration_years * YEAR_MS);
  if (Number.isSafeInteger(ends)) {
    pushActiveRegime(state, {
      regime_id: 'comet_shower:oort',
      kind: 'comet_shower',
      started_sim_ms: nowMs,
      ends_sim_ms: ends,
      impact_rate_mult: cfg.impact_rate_multiplier,
      extinction_delta_per_ly: 0,
      habitat_load_mult: 1,
    });
  }
  // Compress an overly distant impact schedule into the newly elevated comet-shower flux.
  const showerRate = effectiveImpactRatePer1000Yr(state.env, activeImpactRateMultiplier(state, nowMs));
  if (activeHazardsConfig().impact.enabled && showerRate > 0 && state.detected_sim_ms === null) {
    const accelerated = drawWaitMs(state, nowMs, showerRate, Math.min(10, activeHazardsConfig().impact.repeat_min_lead_years));
    if (accelerated !== null && (state.impact_sim_ms === null || accelerated < state.impact_sim_ms)) {
      state.impact_sim_ms = accelerated;
    }
  }
  const sdiPulse = cfg.sdi_pulse_base / capabilityMultiplier(evolution.capability_points.survival);
  if (sdiPulse > 0) shockEvolution(evolution, nowMs, 0, { pulse: sdiPulse });
  recordHazardEvent(state, {
    kind: 'stellar_flyby',
    t_sim_s: nowMs / 1000,
    node_id: coreNodeId,
    ...(sdiPulse > 0 ? { sdi_added: Number((sdiPulse * 100).toFixed(2)) } : {}),
    duration_years: cfg.shower_duration_years,
  });
  return true;
}

/** Dense Giant Molecular Cloud passage: increases ISM optical extinction & astrosphere shielding load. */
export function applyMolecularCloud(
  state: HazardsState,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
): boolean {
  const cfg = activeHazardsConfig().molecular_cloud;
  const ends = nowMs + Math.round(cfg.passage_duration_years * YEAR_MS);
  if (Number.isSafeInteger(ends)) {
    pushActiveRegime(state, {
      regime_id: 'molecular_cloud:gmc',
      kind: 'molecular_cloud',
      started_sim_ms: nowMs,
      ends_sim_ms: ends,
      impact_rate_mult: 1,
      extinction_delta_per_ly: cfg.extinction_delta_per_ly,
      habitat_load_mult: cfg.habitat_load_multiplier,
    });
    setHabitatLoadMultiplier(evolution, nowMs, activeHabitatLoadMultiplier(state, nowMs), stars);
  }
  const sdiPulse = cfg.sdi_pulse_base / capabilityMultiplier(evolution.capability_points.survival);
  if (sdiPulse > 0) shockEvolution(evolution, nowMs, 0, { pulse: sdiPulse });
  recordHazardEvent(state, {
    kind: 'molecular_cloud',
    t_sim_s: nowMs / 1000,
    node_id: coreNodeId,
    ...(sdiPulse > 0 ? { sdi_added: Number((sdiPulse * 100).toFixed(2)) } : {}),
    duration_years: cfg.passage_duration_years,
  });
  return true;
}

/** Spawn a far-range relativistic Gamma-Ray Burst wavefront aimed across the local sector. */
export function spawnGrbBurst(
  state: HazardsState,
  corePos: readonly [number, number, number],
  nowMs: number,
  immediateArrival = false,
): SupernovaBurst {
  const dir = randomUnitVec(state);
  // Immediate admin drills test lethal close-range (600 ly) impact right now; natural GRBs originate at
  // realistic galactic distances (1,500–4,200 ly) and propagate causally at 1.00c with slight jet-angle scatter.
  const distLy = immediateArrival ? 600 : 1_500 + 2_700 * uniform(state);
  const xyz: [number, number, number] = [
    corePos[0] + dir[0] * distLy,
    corePos[1] + dir[1] * distLy,
    corePos[2] + dir[2] * distLy,
  ];
  let jet_dir: [number, number, number] = [-dir[0], -dir[1], -dir[2]];
  if (!immediateArrival) {
    // Sample small angular offset (0..3.8 deg inside the 5 deg cone) so nearby colonies >15 ly away aren't identically centered
    const scatterRad = (3.8 * Math.PI * uniform(state)) / 180;
    const perpRaw = randomUnitVec(state);
    const dotP = perpRaw[0] * jet_dir[0] + perpRaw[1] * jet_dir[1] + perpRaw[2] * jet_dir[2];
    const px = perpRaw[0] - dotP * jet_dir[0];
    const py = perpRaw[1] - dotP * jet_dir[1];
    const pz = perpRaw[2] - dotP * jet_dir[2];
    const pNorm = Math.hypot(px, py, pz) || 1;
    const ca = Math.cos(scatterRad);
    const sa = Math.sin(scatterRad);
    jet_dir = [
      ca * jet_dir[0] + (sa * px) / pNorm,
      ca * jet_dir[1] + (sa * py) / pNorm,
      ca * jet_dir[2] + (sa * pz) / pNorm,
    ];
  }
  const burst: SupernovaBurst = {
    event_id: `grb:${nowMs}:${state.supernovae.length + 1}`,
    burst_kind: 'grb',
    xyz,
    // Immediate drills emit distLy years ago to arrive now; natural GRBs emit in the past so arrival is at nowMs (the scheduled arrival clock).
    emit_sim_ms: nowMs - Math.ceil(distLy * YEAR_MS),
    d_ref_ly: 160,
    is_beamed: true,
    jet_dir,
    resolved_nodes: [],
  };
  state.supernovae.push(burst);
  return burst;
}

export function settleImpactAndStorms(
  state: HazardsState | null,
  evolution: EvolutionState,
  nowMs: number,
  stars: number,
  coreNodeId: string,
  autoDeflect: boolean,
  corePos: readonly [number, number, number] = [0, 0, 0],
): { changed: boolean; stormTriggered: boolean } {
  if (!state) return { changed: false, stormTriggered: false };
  const cfg = activeHazardsConfig();
  syncCustomHazardSchedules(state, nowMs);
  let changed = detectImpactIfDue(state, evolution, nowMs, autoDeflect);
  let stormTriggered = false;

  // Prune expired environmental regimes cleanly at their exact end timestamp.
  if (state.active_regimes?.length) {
    const beforeLen = state.active_regimes.length;
    state.active_regimes = state.active_regimes.filter(r => r.ends_sim_ms > nowMs);
    if (state.active_regimes.length !== beforeLen) {
      changed = true;
      if (state.active_regimes.length === 0) delete state.active_regimes;
      setHabitatLoadMultiplier(evolution, nowMs, activeHabitatLoadMultiplier(state, nowMs), stars);
    }
  }

  if (cfg.impact.enabled && state.impact_sim_ms !== null && nowMs === state.impact_sim_ms) {
    const wasDeflected = state.deflected;
    if (!wasDeflected) {
      applyImpactHit(state, evolution, nowMs, stars, coreNodeId);
      changed = true;
    }
    state.sequence++;
    const activeBatches = evolution.swarm.batches.filter(
      b => b.host === evolution.swarm.host && b.end_year === undefined,
    );
    const thermalMult = activeBatches.length ? swarmThermalExposure(activeBatches).impact_perturbation_mult : 1;
    const regimeMult = activeImpactRateMultiplier(state, nowMs) * thermalMult;
    state.impact_sim_ms = drawWaitMs(
      state,
      nowMs,
      effectiveImpactRatePer1000Yr(state.env, regimeMult),
      cfg.impact.repeat_min_lead_years / Math.sqrt(regimeMult),
    );
    state.detected_sim_ms = null;
    state.deflected = false;
    state.auto_deflected = false;
  }

  if (cfg.stellar_storm.enabled && state.next_storm_sim_ms !== null && nowMs === state.next_storm_sim_ms) {
    const stormRate = effectiveStormRatePer1000Yr(state.env);
    state.next_storm_sim_ms = stormRate > 0 ? drawWaitMs(state, nowMs, stormRate, cfg.stellar_storm.repeat_min_lead_years) : null;
    if (applyStellarStorm(state, evolution, nowMs, stars, coreNodeId)) {
      stormTriggered = true;
      changed = true;
    }
  }

  if (cfg.grb.enabled && state.next_grb_sim_ms != null && nowMs === state.next_grb_sim_ms) {
    const grbRate = effectiveGrbRatePer1000Yr(state.env);
    state.next_grb_sim_ms = grbRate > 0 ? drawWaitMs(state, nowMs, grbRate, cfg.grb.first_min_lead_years) : null;
    spawnGrbBurst(state, corePos, nowMs, false);
    changed = true;
  }

  if (cfg.magnetar.enabled && state.next_magnetar_sim_ms != null && nowMs === state.next_magnetar_sim_ms) {
    const magRate = effectiveMagnetarRatePer1000Yr(state.env);
    state.next_magnetar_sim_ms = magRate > 0 ? drawWaitMs(state, nowMs, magRate, cfg.magnetar.repeat_min_lead_years) : null;
    if (applyMagnetarFlare(state, evolution, nowMs, stars, coreNodeId)) changed = true;
  }

  if (cfg.stellar_flyby.enabled && state.next_flyby_sim_ms != null && nowMs === state.next_flyby_sim_ms) {
    const flybyRate = effectiveFlybyRatePer1000Yr(state.env);
    state.next_flyby_sim_ms = flybyRate > 0 ? drawWaitMs(state, nowMs, flybyRate, cfg.stellar_flyby.repeat_min_lead_years) : null;
    if (applyStellarFlyby(state, evolution, nowMs, stars, coreNodeId)) changed = true;
  }

  if (cfg.molecular_cloud.enabled && state.next_gmc_sim_ms != null && nowMs === state.next_gmc_sim_ms) {
    const gmcRate = effectiveGmcRatePer1000Yr(state.env);
    state.next_gmc_sim_ms = gmcRate > 0 ? drawWaitMs(state, nowMs, gmcRate, cfg.molecular_cloud.repeat_min_lead_years) : null;
    if (applyMolecularCloud(state, evolution, nowMs, stars, coreNodeId)) changed = true;
  }

  if (state.custom_due_ms) {
    for (const tpl of cfg.custom_events) {
      if (!tpl.enabled || tpl.rate_per_1000yr <= 0) continue;
      if (state.custom_due_ms[tpl.id] === nowMs) {
        if (applyCustomHazardTemplate(state, evolution, nowMs, stars, coreNodeId, tpl)) {
          changed = true;
        }
        const nextDue = drawWaitMs(state, nowMs, tpl.rate_per_1000yr, tpl.min_interval_years);
        if (nextDue !== null) state.custom_due_ms[tpl.id] = nextDue;
        else delete state.custom_due_ms[tpl.id];
      }
    }
  }

  return { changed, stormTriggered };
}

export function validateHazards(state: HazardsState, nowMs: number, extinct: boolean): void {
  if (!extinct && state.impact_sim_ms !== null && state.impact_sim_ms <= nowMs) {
    throw new SimError('INVALID_HAZARDS_SNAPSHOT', 422);
  }
  if (!extinct && state.next_storm_sim_ms !== null && state.next_storm_sim_ms <= nowMs) {
    throw new SimError('INVALID_HAZARDS_SNAPSHOT', 422);
  }
  if (state.recent_events.some(e => e.t_sim_s * 1000 > nowMs)) {
    throw new SimError('INVALID_HAZARDS_SNAPSHOT', 422);
  }
}
