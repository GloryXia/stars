import { z } from 'zod';

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const positive = finite.positive();

export const propulsionTierSchema = z.object({
  id: z.enum(['fusion_baseline', 'icf_fusion', 'laser_sail', 'antimatter_torch']),
  /** Strictly sublight cruise fraction beta = v / c (always < 0.90c). */
  speed_c: positive.min(0.02).max(0.85),
  min_space_points: nonnegative.max(10_000),
  min_energy_points: nonnegative.max(10_000),
  /** Relativistic ISM dust/ion erosion multiplier relative to 0.10c baseline. */
  ism_erosion_mult: positive.min(0.5).max(10),
}).strict();
export type PropulsionTier = z.infer<typeof propulsionTierSchema>;

export const propulsionConfigSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(propulsionTierSchema).min(1).max(6),
  /** Multiplier applied per 0.001/ly of active GMC extinction delta on ship loss rate. */
  gmc_erosion_sensitivity: nonnegative.max(1_000),
}).strict();
export type PropulsionConfig = z.infer<typeof propulsionConfigSchema>;

export const DEFAULT_PROPULSION_CONFIG: PropulsionConfig = propulsionConfigSchema.parse({
  enabled: true,
  tiers: [
    { id: 'fusion_baseline', speed_c: 0.1, min_space_points: 0, min_energy_points: 0, ism_erosion_mult: 1.0 },
    { id: 'icf_fusion', speed_c: 0.15, min_space_points: 15, min_energy_points: 10, ism_erosion_mult: 1.15 },
    { id: 'laser_sail', speed_c: 0.22, min_space_points: 35, min_energy_points: 25, ism_erosion_mult: 1.35 },
    { id: 'antimatter_torch', speed_c: 0.35, min_space_points: 70, min_energy_points: 50, ism_erosion_mult: 1.65 },
  ],
  gmc_erosion_sensitivity: 150,
});

/** Relativistic Lorentz factor gamma = 1 / sqrt(1 - beta^2). */
export function lorentzGamma(beta: number): number {
  const clamped = Math.max(0, Math.min(0.9999, beta));
  return 1 / Math.sqrt(1 - clamped * clamped);
}

/** Resolve highest unlocked sublight propulsion tier for current civilization capabilities. */
export function resolvePropulsionTier(
  spacePoints: number,
  energyPoints: number,
  cfg: PropulsionConfig = DEFAULT_PROPULSION_CONFIG,
): PropulsionTier {
  const baseline = cfg.tiers[0]!;
  if (!cfg.enabled) return baseline;
  let best = baseline;
  for (const tier of cfg.tiers) {
    if (spacePoints >= tier.min_space_points && energyPoints >= tier.min_energy_points && tier.speed_c >= best.speed_c) {
      best = tier;
    }
  }
  return best;
}

/** Ship loss multiplier from interstellar dust erosion during dense Giant Molecular Cloud passage. */
export function gmcErosionMultiplier(extinctionDeltaPerLy: number, sensitivity = 150): number {
  if (extinctionDeltaPerLy <= 0 || sensitivity <= 0) return 1;
  return Math.min(6, 1 + extinctionDeltaPerLy * sensitivity);
}
