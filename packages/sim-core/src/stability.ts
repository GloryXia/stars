import { z } from 'zod';
import { capabilityMultiplier, FACILITY_REFERENCE_T, INSTRUMENT_REFERENCE_T } from '@stars/contracts';
import { YEAR_MS } from './growth.js';
import type { EvolutionState } from './evolution.js';
import { activeCrisesConfig, activeMechanics } from './runtime-config.js';

const finite = z.number().finite();
export const stabilityStateSchema = z.object({
  sampled_sim_ms: finite.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  sampled_k: finite,
  lag_u: finite.nonnegative(),
  lag_target: finite.nonnegative(),
  pulse: finite.nonnegative().default(0),
  remote_span_ly: finite.nonnegative().default(0),
  s_org: finite.min(0.88).max(1.12),
  source_signature: z.string(),
}).strict();
export type StabilityState = z.infer<typeof stabilityStateSchema>;

/** Count and span only include coordinator-confirmed, actively synchronized nodes. */
export function stabilityNetwork(state: EvolutionState, stars: number) {
  const soc = activeCrisesConfig().sociology;
  const cradle = [0.01, 0.05, 0.10, 0.15][state.n_worlds - 1]!;
  const obsT = state.home_facilities.observatory.installed_t;
  const defT = state.home_facilities.planetary_defense.installed_t;
  const commsFactor = 1 + soc.sync_comms_log_coeff * Math.log1p(obsT / INSTRUMENT_REFERENCE_T);
  const orgBoost = 1 + state.capability_points.organization / soc.sync_org_divisor;
  // Subterranean & magnetospheric hardening scales logarithmically on one world — surviving nearby supernovae/GRBs requires spatial multi-world/multi-star dispersion.
  const defenseFactor = 1 + 0.65 * Math.log1p(defT / FACILITY_REFERENCE_T);
  const survivalMult = capabilityMultiplier(state.capability_points.survival);
  return {
    cradle_span_ly: cradle,
    active_sync_span_ly: Math.max(cradle, state.stability?.remote_span_ly ?? 0),
    r_sync_ly: soc.sync_radius_base_ly * (state.stability?.s_org ?? 1) * commsFactor * orgBoost,
    r_persist: defenseFactor * survivalMult * (1 + 0.35 * Math.log(state.n_worlds)) * (1 + 0.65 * Math.log(stars)),
  };
}

export function stabilitySignature(state: EvolutionState, stars: number): string {
  return JSON.stringify([
    state.n_worlds,
    stars,
    state.home_facilities.observatory.installed_t,
    state.home_facilities.planetary_defense.installed_t,
    state.capability_points.organization,
    state.capability_points.survival,
  ]);
}

export function createStability(now: number, sOrg: number): StabilityState {
  return stabilityStateSchema.parse({
    sampled_sim_ms: now,
    sampled_k: 0.56,
    lag_u: 0,
    lag_target: 0,
    pulse: 0,
    s_org: sOrg,
    source_signature: '',
    remote_span_ly: 0,
  });
}

export function projectStability(state: EvolutionState, stars: number) {
  const risk = state.stability;
  const breakdown = { involution: 0, concentration: 0, lag: 0, lag_strain_u: 0, pulse: 0 };
  if (!risk) {
    const fixed = state.inputs.sdi_fraction * 100;
    breakdown.pulse = fixed;
    return { sdi_total: fixed, sdi_raw: fixed, sdi_breakdown: breakdown };
  }
  const soc = activeCrisesConfig().sociology;
  const k = risk.sampled_k;
  const w = state.n_worlds;
  const multiplier = 100 * (state.growth?.d_self ?? 1);
  // Internal civilizational involution is damped by governance organization & survival institutions, not asteroid-defense weapons.
  const orgDamp = 1 / (1 + state.capability_points.organization / 30 + state.capability_points.survival / 25);
  breakdown.involution =
    ((multiplier * soc.involution_base_coeff * state.inputs.p_pop * (1 + 0.9 * Math.max(0, k - 0.56))) /
      (w ** 1.1 * (1 + 0.25 * Math.log(w)) * (1 + 0.25 * Math.log(stars)))) *
    orgDamp;
  // Single-planet closed-biosphere thermal concentration starts at concentration_k_onset (0.65);
  // off-world industrial dispersion shifts the onset upward (+0.28 K per extra world) with diminishing residual floor.
  const worldOnset = soc.concentration_k_onset + 0.28 * (w - 1);
  const residualFloor = w >= 2 ? 0.02 / (w - 1) : 0;
  const overshoot =
    k < worldOnset
      ? residualFloor
      : (w === 1 ? 0.10 : residualFloor) +
        (0.42 / w ** 0.7) * Math.max(0, Math.min(1, (k - worldOnset) / 0.22)) ** 1.3;
  breakdown.concentration = multiplier * (k < soc.concentration_k_onset || stars >= 2 ? 0 : overshoot);
  breakdown.lag_strain_u = risk.lag_u;
  breakdown.lag = multiplier * soc.lag_sdi_weight * risk.lag_u;
  breakdown.pulse = multiplier * risk.pulse;
  const raw = breakdown.involution + breakdown.concentration + breakdown.lag + breakdown.pulse;
  return {
    sdi_total: Math.max(0, Math.min(100, raw)),
    sdi_raw: raw,
    sdi_breakdown: breakdown,
  };
}

export function sampleStability(state: EvolutionState, now: number, stars: number, pulseDelta = 0): void {
  const risk = state.stability;
  if (!risk) return;
  const years = (now - risk.sampled_sim_ms) / YEAR_MS;
  const stabCfg = activeMechanics().stability;
  risk.lag_u = risk.lag_target + (risk.lag_u - risk.lag_target) * Math.exp(-years / stabCfg.lag_decay_years);
  risk.pulse = Math.max(0, risk.pulse * Math.exp(-years / stabCfg.pulse_decay_years) + pulseDelta);
  const network = stabilityNetwork(state, stars);
  const ratio = network.active_sync_span_ly / network.r_sync_ly;
  risk.lag_target = stars <= 1 ? 0 : Math.max(0, ratio - 0.5) ** 2;
  risk.sampled_sim_ms = now;
  risk.sampled_k = state.inputs.k_value;
  risk.source_signature = stabilitySignature(state, stars);
  state.inputs.sdi_fraction = projectStability(state, stars).sdi_total / 100;
}
