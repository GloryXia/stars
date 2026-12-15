import {
  SIM_SECONDS_PER_YEAR,
  mainSequenceEvolution,
  type AutonomousBranchView,
  type CatalogStar,
  type SeatContext,
  type SpeciesProfile,
} from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';

export function speciesIdFor(context: SeatContext): string {
  return [context.epoch_id, context.seat_id, context.civ_gen].join('/');
}

export function createSpecies(context: SeatContext, seed: string, humanReference = false): SpeciesProfile {
  const identity = { species_id: speciesIdFor(context), origin_node_id: 'A' };
  if (humanReference) {
    return {
      ...identity,
      native_medium: 'air',
      habitat_temperature_k: 295,
      comfort_min_k: 291,
      comfort_max_k: 299,
      metabolic_power_w: 100,
      generation_years: 25,
    };
  }

  // Game calibration uses a separate stream so the habitat never changes existing event schedules.
  const rng = { rng_state: hashSeed(JSON.stringify(['species-origin-v1', seed])) };
  const draw = (min: number, max: number) => min + Math.floor(uniform(rng) * (max - min + 1));
  const native_medium = uniform(rng) < 0.5 ? 'water' : 'air';
  const habitat_temperature_k = native_medium === 'water' ? draw(278, 303) : draw(282, 308);
  return {
    ...identity,
    native_medium,
    habitat_temperature_k,
    comfort_min_k: habitat_temperature_k - draw(2, 8),
    comfort_max_k: habitat_temperature_k + draw(2, 8),
    metabolic_power_w: draw(40, 180),
    generation_years: draw(10, 45),
  };
}

const SPECTRAL_HABITAT_RANGE_K: Record<CatalogStar['spectral_type'], readonly [number, number]> = {
  O: [140, 220], // Extreme UV/radiative star: settlements occupy distant shielded outer orbits
  B: [160, 245],
  A: [265, 365],
  F: [260, 345],
  G: [250, 325],
  K: [240, 315],
  M: [210, 295], // Cooler M-dwarf worlds & terminator zones
};

/**
 * Command settlement climate and thermal envelope load.
 * Remote climates reflect the host star's spectral radiation environment and late main-sequence brightening.
 */
export function commandHabitat(
  profile: SpeciesProfile,
  node: string,
  seed: string,
  spectralType: CatalogStar['spectral_type'] = 'G',
  hostAgeGyr?: number,
) {
  const rng = { rng_state: hashSeed(JSON.stringify(['command-habitat-v1', seed, node])) };
  const [minK, maxK] = SPECTRAL_HABITAT_RANGE_K[spectralType];
  let ambient =
    node === profile.origin_node_id
      ? profile.habitat_temperature_k
      : minK + Math.floor(uniform(rng) * (maxK - minK + 1));
  // Gough (1981) main-sequence luminosity evolution: remote settlements reflect their host star's current MS age,
  // while the founding homeworld reflects warming once its aging host enters the late main-sequence turnoff regime.
  if (hostAgeGyr !== undefined) {
    const evo = mainSequenceEvolution(spectralType, hostAgeGyr);
    if (node !== profile.origin_node_id || (evo.late_ms_warning && evo.temp_shift_k > 0)) {
      ambient = Math.max(40, ambient + Math.round(evo.temp_shift_k));
    }
  }
  const residents = node === profile.origin_node_id ? 250_000 : 50_000;
  const conductance = 12; // envelope heat loss per resident, W/K
  const heating = Math.max(0, conductance * (profile.comfort_min_k - ambient) - profile.metabolic_power_w);
  const cooling = Math.max(0, conductance * (ambient - profile.comfort_max_k) + profile.metabolic_power_w - 180);
  return { residents, ambient_k: ambient, required_w: residents * (heating + cooling / 3) };
}

/**
 * Deterministic light-cone-observed autonomous branch evolution & speciation model.
 * Observed strictly at causal time `observedSimS = nowSimS - d_core / c` (no FTL telemetry).
 */
export function evaluateAutonomousBranch(
  profile: SpeciesProfile,
  nodeId: string,
  detachedAtSimS: number,
  observedSimS: number,
  spectralType: CatalogStar['spectral_type'],
  seed: string,
  baseK: number,
  speciationGenerations = 40,
): AutonomousBranchView {
  const remoteAmbient = commandHabitat(profile, nodeId, seed, spectralType).ambient_k;
  const observed_isolated_years = Math.max(0, (observedSimS - detachedAtSimS) / SIM_SECONDS_PER_YEAR);
  const generations_elapsed = observed_isolated_years / Math.max(1, profile.generation_years);
  const diverged = generations_elapsed >= speciationGenerations;
  const adaptFrac = 1 - Math.exp(-generations_elapsed / Math.max(1, speciationGenerations));
  const adapted_temp_k = Number((profile.habitat_temperature_k + adaptFrac * (remoteAmbient - profile.habitat_temperature_k)).toFixed(1));
  const estimated_k = Number(Math.min(1.85, baseK + 0.045 * Math.log1p(observed_isolated_years / 80)).toFixed(3));
  return {
    node_id: nodeId,
    detached_at_sim_s: detachedAtSimS,
    observed_isolated_years: Number(observed_isolated_years.toFixed(1)),
    generations_elapsed: Number(generations_elapsed.toFixed(1)),
    diverged,
    branch_species_id: diverged ? `${profile.species_id}#${nodeId}` : profile.species_id,
    adapted_temp_k,
    estimated_k,
  };
}
