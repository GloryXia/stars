import type { SeatContext, SpeciesProfile } from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';

export function speciesIdFor(context: SeatContext): string {
  return [context.epoch_id, context.seat_id, context.civ_gen].join('/');
}

export function createSpecies(context: SeatContext, seed: string, humanReference = false): SpeciesProfile {
  const identity = { species_id: speciesIdFor(context), origin_node_id: 'A' };
  if (humanReference) {
    return { ...identity, native_medium: 'air', habitat_temperature_k: 295, comfort_min_k: 291,
      comfort_max_k: 299, metabolic_power_w: 100, generation_years: 25 };
  }

  // Game calibration uses a separate stream so the habitat never changes existing event schedules.
  const rng = { rng_state: hashSeed(JSON.stringify(['species-origin-v1', seed])) };
  const draw = (min: number, max: number) => min + Math.floor(uniform(rng) * (max - min + 1));
  const native_medium = uniform(rng) < 0.5 ? 'water' : 'air';
  const habitat_temperature_k = native_medium === 'water' ? draw(278, 303) : draw(282, 308);
  return {
    ...identity, native_medium, habitat_temperature_k,
    comfort_min_k: habitat_temperature_k - draw(2, 8),
    comfort_max_k: habitat_temperature_k + draw(2, 8),
    metabolic_power_w: draw(40, 180),
    generation_years: draw(10, 45),
  };
}

// The command settlement is a fixed reference cohort. Local climates are sampled
// per system, independently of the simulation RNG and stellar spectral class.
export function commandHabitat(profile: SpeciesProfile, node: string, seed: string) {
  const rng = {rng_state: hashSeed(JSON.stringify(['command-habitat-v1', seed, node]))};
  const ambient = node === profile.origin_node_id ? profile.habitat_temperature_k : 250 + Math.floor(uniform(rng) * 81);
  const residents = 10_000;
  const conductance = 12; // envelope heat loss per resident, W/K
  const heating = Math.max(0, conductance * (profile.comfort_min_k - ambient) - profile.metabolic_power_w);
  const cooling = Math.max(0, conductance * (ambient - profile.comfort_max_k) + profile.metabolic_power_w - 180);
  return {residents, ambient_k: ambient, required_w: residents * (heating + cooling / 3)};
}
