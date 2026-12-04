import { z } from 'zod';

export const speciesIdSchema = z.string().min(1).max(128);
const temperature = z.number().finite().positive();

export const speciesProfileSchema = z.object({
  species_id: speciesIdSchema,
  origin_node_id: z.string().min(1),
  native_medium: z.enum(['air', 'water']),
  habitat_temperature_k: temperature,
  comfort_min_k: temperature,
  comfort_max_k: temperature,
  metabolic_power_w: z.number().finite().positive(),
  generation_years: z.number().finite().positive(),
}).strict().refine(profile =>
  profile.comfort_min_k <= profile.habitat_temperature_k && profile.habitat_temperature_k <= profile.comfort_max_k,
  'The founding habitat must lie within the species comfort range',
);
export type SpeciesProfile = z.infer<typeof speciesProfileSchema>;
