import { z } from 'zod';

const finite = z.number().finite();
const positive = finite.positive();
const nonnegative = finite.nonnegative();
const unitFraction = finite.min(0).max(1);
const rev = z.number().int().min(0).max(2_147_483_646);

const fourLevelsPositive = z.tuple([positive, positive, positive, positive]);

export const rayMechanicSchema = z.object({
  enabled: z.boolean(),
  min_level: z.number().int().min(1).max(4),
  cd_years: nonnegative.max(10_000),
  recoil_years: nonnegative.max(1_000),
}).strict();
export type RayMechanicConfig = z.infer<typeof rayMechanicSchema>;

export const mechanicsConfigSchema = z.object({
  construction: z.object({
    facility_reference_t: positive.min(1).max(1_000),
    grid_parts_per_impact_t: nonnegative.max(500),
    base_extraction_share: unitFraction,
    raw_capacity_t: positive.min(1).max(10_000),
    rebuild_years_per_t: positive.min(0.05).max(100),
    tech_years: fourLevelsPositive,
    tech_materials_t: fourLevelsPositive,
  }).strict(),
  expedition: z.object({
    freight_capacity_t: positive.min(1).max(10_000),
    freight_t_per_year: positive.min(0.01).max(1_000),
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
  }).strict(),
  hazards: z.object({
    b1a_rate_per_1000yr: nonnegative.max(100),
    b1_base_warning_years: positive.min(1).max(500),
    b1a_damage_k_base: nonnegative.max(1),
    b1a_sdi_pulse_base: nonnegative.max(1),
    b4_fluence_ref_j_m2: positive.min(1e3).max(1e15),
  }).strict(),
  stealth: z.object({
    heat_sink_years: positive.min(1).max(5_000),
    heat_sink_fill_frac: finite.min(0.05).max(1),
    heat_vent_net_factor: positive.min(0.1).max(100),
    heat_overload_pct_per_yr: nonnegative.max(100),
    suppress_duration_years: nonnegative.max(1_000),
    em_visibility: z.object({
      emcon: positive.max(10),
      hemisphere_front: positive.max(10),
      hemisphere_back: positive.max(20),
      heat_sink: positive.max(10),
      vent_sink: positive.max(50),
      blackbody_mimic: positive.max(10),
    }).strict(),
  }).strict(),
  operations: z.object({
    lurk_achievement_years: positive.min(1).max(500),
    migration_plume_years: positive.min(1).max(200),
    rays: z.object({
      ping: rayMechanicSchema,
      laser: rayMechanicSchema,
      decoy_probe: rayMechanicSchema,
      kinetic_pulse: rayMechanicSchema,
      rkv: rayMechanicSchema,
      berserker: rayMechanicSchema,
      dyson_beam: rayMechanicSchema,
      induce_grb: rayMechanicSchema,
    }).strict(),
  }).strict(),
  sentinel: z.object({
    grace_period_real_s: nonnegative.max(3_600),
    slot_cooldown_real_s: nonnegative.max(3_600),
    sdi_trigger_threshold: finite.min(10).max(100),
    heat_sink_trigger_pct: finite.min(10).max(100),
  }).strict(),
  dyson: z.object({
    grid_units_per_solar_luminosity: positive.min(1).max(10_000),
    belt_height: finite.min(0.02).max(1),
    arc_width: finite.min(0.01).max(0.5),
    min_orbit_au_floor: positive.min(0.05).max(4),
    min_radiator_k_floor: positive.min(10).max(300),
  }).strict(),
}).strict();

export type MechanicsConfig = z.infer<typeof mechanicsConfigSchema>;

export const DEFAULT_MECHANICS: MechanicsConfig = mechanicsConfigSchema.parse({
  construction: {
    facility_reference_t: 20,
    grid_parts_per_impact_t: 7,
    base_extraction_share: 0.25,
    raw_capacity_t: 60,
    rebuild_years_per_t: 2,
    tech_years: [15, 45, 90, 180],
    tech_materials_t: [5, 15, 30, 60],
  },
  expedition: {
    freight_capacity_t: 60,
    freight_t_per_year: 2,
    reference_payload_t: 20,
    ship_loss_rate_per_ly: 0.01,
    work_hazard_rate_per_ly: 0.005,
  },
  stability: {
    fatal_low_rate: 0.0015,
    fatal_knee_sdi: 0.38,
    fatal_high_coeff: 0.45,
    crisis_threshold_sdi: 0.50,
    crisis_multiplier: 2.5,
    lag_decay_years: 15,
    pulse_decay_years: 40,
  },
  hazards: {
    b1a_rate_per_1000yr: 0.20,
    b1_base_warning_years: 30,
    b1a_damage_k_base: 0.025,
    b1a_sdi_pulse_base: 0.10,
    b4_fluence_ref_j_m2: 1.0e8,
  },
  stealth: {
    heat_sink_years: 180,
    heat_sink_fill_frac: 0.994,
    heat_vent_net_factor: 4.0,
    heat_overload_pct_per_yr: 1.5,
    suppress_duration_years: 30,
    em_visibility: {
      emcon: 0.50,
      hemisphere_front: 0.04,
      hemisphere_back: 2.25,
      heat_sink: 0.006,
      vent_sink: 5.0,
      blackbody_mimic: 1e-4,
    },
  },
  operations: {
    lurk_achievement_years: 20,
    migration_plume_years: 10,
    rays: {
      ping: { enabled: true, min_level: 1, cd_years: 5, recoil_years: 0 },
      laser: { enabled: true, min_level: 2, cd_years: 15, recoil_years: 5 },
      decoy_probe: { enabled: true, min_level: 3, cd_years: 45, recoil_years: 5 },
      kinetic_pulse: { enabled: true, min_level: 1, cd_years: 15, recoil_years: 10 },
      rkv: { enabled: true, min_level: 2, cd_years: 45, recoil_years: 15 },
      berserker: { enabled: true, min_level: 3, cd_years: 90, recoil_years: 15 },
      dyson_beam: { enabled: true, min_level: 4, cd_years: 120, recoil_years: 20 },
      induce_grb: { enabled: true, min_level: 4, cd_years: 180, recoil_years: 15 },
    },
  },
  sentinel: {
    grace_period_real_s: 30,
    slot_cooldown_real_s: 60,
    sdi_trigger_threshold: 80,
    heat_sink_trigger_pct: 98,
  },
  dyson: {
    grid_units_per_solar_luminosity: 100,
    belt_height: 0.2,
    arc_width: 0.12,
    min_orbit_au_floor: 0.25,
    min_radiator_k_floor: 40,
  },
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
