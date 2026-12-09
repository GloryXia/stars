import { z } from 'zod';
import { DEFAULT_PROPULSION_CONFIG, propulsionConfigSchema } from './propulsion.js';

const finite = z.number().finite();
const positive = finite.positive();
const nonnegative = finite.nonnegative();
const rev = z.number().int().min(0).max(2_147_483_646);

export const mechanicsConfigSchema = z.object({
  construction: z.object({
    facility_reference_t: positive.min(1).max(1_000),
    instrument_reference_t: positive.min(1).max(1_000),
    world_up_materials_t: positive.min(1).max(1_000),
    world_up_years: positive.min(1).max(1_000),
    grid_parts_per_impact_t: nonnegative.max(500),
    rebuild_years_per_t: positive.min(0.05).max(100),
    /** Single-planet crustal resource depletion boundary (unlocked to 1.0x once n_worlds >= 2 orbital industry). */
    planetary_depletion_enabled: z.boolean().default(true),
    crustal_reserve_t: positive.min(20).max(10_000).default(180),
    depletion_floor_ratio: finite.min(0.1).max(1).default(0.55),
  }).strict(),
  expedition: z.object({
    freight_capacity_t: positive.min(1).max(10_000),
    freight_t_per_year: positive.min(0.01).max(1_000),
    space_capacity_per_point_t: nonnegative.max(500),
    reference_payload_t: positive.min(1).max(1_000),
    ship_loss_rate_per_ly: nonnegative.max(1),
    work_hazard_rate_per_ly: nonnegative.max(1),
  }).strict(),
  stability: z.object({
    fatal_low_rate: nonnegative.max(1),
    fatal_knee_sdi: finite.min(0.05).max(0.95),
    fatal_high_coeff: nonnegative.max(10),
    crisis_threshold_sdi: finite.min(0.05).max(0.99),
    crisis_multiplier: nonnegative.max(20),
    lag_decay_years: positive.min(1).max(1_000),
    pulse_decay_years: positive.min(1).max(1_000),
    auto_detach_sdi_threshold: finite.min(10).max(100),
  }).strict(),
  hazards: z.object({
    impact_rate_per_1000yr: nonnegative.max(100),
    impact_base_warning_years: positive.min(1).max(500),
    impact_sdi_pulse_base: nonnegative.max(1),
    storm_sdi_pulse_base: nonnegative.max(1),
    supernova_fluence_ref_j_m2: positive.min(1e3).max(1e15),
  }).strict(),
  beacon: z.object({
    ping_cooldown_years: nonnegative.max(1_000),
  }).strict(),
  dyson: z.object({
    grid_units_per_solar_luminosity: positive.min(1).max(10_000),
    belt_height: finite.min(0.02).max(1),
    arc_width: finite.min(0.01).max(0.5),
    min_orbit_au_floor: positive.min(0.05).max(4),
    min_radiator_k_floor: positive.min(10).max(300),
  }).strict(),
  propulsion: propulsionConfigSchema.default(DEFAULT_PROPULSION_CONFIG),
}).strict();

export type MechanicsConfig = z.infer<typeof mechanicsConfigSchema>;

export const DEFAULT_MECHANICS: MechanicsConfig = mechanicsConfigSchema.parse({
  construction: {
    facility_reference_t: 20,
    instrument_reference_t: 15,
    world_up_materials_t: 20,
    world_up_years: 30,
    grid_parts_per_impact_t: 7,
    rebuild_years_per_t: 2,
    planetary_depletion_enabled: true,
    crustal_reserve_t: 180,
    depletion_floor_ratio: 0.55,
  },
  expedition: {
    freight_capacity_t: 60,
    freight_t_per_year: 2,
    space_capacity_per_point_t: 2,
    reference_payload_t: 20,
    ship_loss_rate_per_ly: 0.01,
    work_hazard_rate_per_ly: 0.005,
  },
  stability: {
    fatal_low_rate: 0.0012,
    fatal_knee_sdi: 0.38,
    fatal_high_coeff: 0.40,
    crisis_threshold_sdi: 0.50,
    crisis_multiplier: 2.5,
    lag_decay_years: 15,
    pulse_decay_years: 40,
    auto_detach_sdi_threshold: 80,
  },
  hazards: {
    impact_rate_per_1000yr: 0.20,
    impact_base_warning_years: 30,
    impact_sdi_pulse_base: 0.10,
    storm_sdi_pulse_base: 0.06,
    supernova_fluence_ref_j_m2: 1.0e5,
  },
  beacon: {
    ping_cooldown_years: 5,
  },
  dyson: {
    grid_units_per_solar_luminosity: 100,
    belt_height: 0.2,
    arc_width: 0.12,
    min_orbit_au_floor: 0.25,
    min_radiator_k_floor: 40,
  },
  propulsion: DEFAULT_PROPULSION_CONFIG,
});

export const mechanicsReleaseSchema = z.object({
  revision: rev,
  catalog: mechanicsConfigSchema,
}).strict();
export type MechanicsRelease = z.infer<typeof mechanicsReleaseSchema>;

export const LAUNCH_MECHANICS: MechanicsRelease = {
  revision: 0,
  catalog: mechanicsConfigSchema.parse(DEFAULT_MECHANICS),
};
