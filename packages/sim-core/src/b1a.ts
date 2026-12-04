import { z } from 'zod';
import { b1OutcomeSchema, capabilityMultiplier } from '@stars/contracts';
import { SimError } from './errors.js';
import { hashSeed, uniform, YEAR_MS } from './growth.js';
import { observationPowerFraction, interruptHomeGrid, shockEvolution, type EvolutionState } from './evolution.js';
import { stabilityNetwork } from './stability.js';
import { activeMechanics } from './runtime-config.js';

const simulationMs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
function warningWindow(evolution:EvolutionState) {
  const information = evolution.capability_points?.information ?? 0;
  return Math.round(activeMechanics().hazards.b1_base_warning_years * (1 + information / (15 + information)) * YEAR_MS);
}
function poweredWarningWindow(evolution:EvolutionState) {
  return Math.round(warningWindow(evolution)*observationPowerFraction(evolution));
}
function currentImpactRate() {
  return activeMechanics().hazards.b1a_rate_per_1000yr / 1000;
}
export const b1aStateSchema = z.object({
  rng_state: z.number().int().min(0).max(0xffffffff), sequence: simulationMs.min(1),
  impact_sim_ms: simulationMs.nullable(), detected_sim_ms: simulationMs.nullable(), last_outcome: b1OutcomeSchema.nullable(),
}).strict();
type B1aState = z.infer<typeof b1aStateSchema>;

function drawImpact(rng: {rng_state:number}, from: number): number | null {
  const rate = currentImpactRate();
  if (rate <= 0) return null;
  const due = from + Math.ceil(-Math.log(uniform(rng)) / rate * YEAR_MS);
  return Number.isSafeInteger(due) ? due : null;
}

export function createB1a(seed: string): B1aState {
  const rng = { rng_state: hashSeed(`${seed}:b1a:v1`) };
  const impact = drawImpact(rng, 0);
  return { ...rng, sequence: 1, impact_sim_ms: impact, detected_sim_ms: null, last_outcome: null };
}

const eventId = (state: B1aState) => `b1a:${state.sequence}`;
const wasDeflected = (state: B1aState) => state.last_outcome?.outcome === 'deflected' && state.last_outcome.event_id === eventId(state);

export function nextB1aTime(state: B1aState | null, evolution: EvolutionState, now: number): number {
  const impact = state?.impact_sim_ms ?? Infinity;
  if (state && evolution.tech_levels_5.obs >= 1 && state.detected_sim_ms === null && now < impact) {
    return Math.max(now, impact - poweredWarningWindow(evolution));
  }
  return impact;
}

export function projectB1a(state: B1aState | null, extinct: boolean) {
  const impact = state?.impact_sim_ms, detected = state?.detected_sim_ms;
  const warning = state && impact != null && detected != null && !extinct && !wasDeflected(state)
    ? { kind: 'b1_warning' as const, event_id: eventId(state), t_arrive_sim_s: detected / 1000, t_impact_sim_s: impact / 1000 }
    : null;
  return { enabled: !!state, warning, last_outcome: state?.last_outcome ?? null };
}

export function deflectB1a(state: B1aState | null, evolution: EvolutionState, now: number, id: string): void {
  const warning = projectB1a(state, false).warning;
  if (!state || warning?.event_id !== id || warning.t_impact_sim_s <= now / 1000) throw new SimError('B1_WARNING_NOT_ACTIVE', 409);
  if (evolution.tech_levels_5.obs < 1 || evolution.tech_levels_5.strike < 1) throw new SimError('DEFLECTION_LOCKED', 409);
  if (observationPowerFraction(evolution)===0) throw new SimError('HOME_POWER_UNAVAILABLE',409);
  state.last_outcome = { event_id: id, outcome: 'deflected', t_sim_s: now / 1000 };
}

/** Returns whether the commander's knowledge changed. Preventing an impact keeps its original scheduling anchor. */
export function settleB1a(state: B1aState | null, evolution: EvolutionState, now: number, stars: number): boolean {
  const impact = state?.impact_sim_ms;
  if (!state || impact == null) return false;
  if (now === impact) {
    const deflected = wasDeflected(state);
    if (!deflected) {
      const result = { event_id: eventId(state), t_sim_s: now / 1000 };
      const uncovered=evolution.home_facilities?.island_power ? interruptHomeGrid(evolution,now,stars)
        : (stabilityNetwork(evolution, stars).r_persist >= 1.5 ? 0 : 1);
      const protection=capabilityMultiplier(evolution.capability_points?.survival);
      const hazardCfg = activeMechanics().hazards;
      // The metered grid already reflects the interrupted service until repair.
      const residualLoss=evolution.power_meter && evolution.grid_repair ? 0 : hazardCfg.b1a_damage_k_base*uncovered/protection;
      state.last_outcome = uncovered===0
        ? { ...result, outcome: 'absorbed' }
        : { ...result, outcome: 'damaged', k_lost: shockEvolution(evolution, now, residualLoss, { pulse: hazardCfg.b1a_sdi_pulse_base*uncovered/protection }) };
    }
    state.sequence++;
    state.impact_sim_ms = drawImpact(state, now);
    state.detected_sim_ms = null;
    return !deflected;
  }
  if (now < impact && now >= impact - poweredWarningWindow(evolution) && evolution.tech_levels_5.obs >= 1 && state.detected_sim_ms === null) {
    state.detected_sim_ms = now;
    return true;
  }
  return false;
}

export function validateB1a(state: B1aState, evolution:EvolutionState, now: number, extinct: boolean): void {
  const { impact_sim_ms: impact, detected_sim_ms: detected } = state;
  if (impact !== null && !extinct && impact <= now
    || detected !== null && (impact === null || detected >= impact || detected < impact - warningWindow(evolution) || detected > now)
    || (state.last_outcome?.t_sim_s ?? 0) > now / 1000) {
    throw new SimError('INVALID_B1A_SNAPSHOT', 422);
  }
}
