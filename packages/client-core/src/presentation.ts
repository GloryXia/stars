export const QUALITY_TIERS = [
  "minimal",
  "low",
  "basic",
  "standard",
  "enhanced",
  "ultra",
] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];
export type QualityPreference = "auto" | QualityTier;
export interface PresentationCapabilities {
  graphics: boolean;
  reducedMotion: boolean;
  saveData: boolean;
}
export interface PresentationProfile {
  tier: QualityTier;
  maxPixelRatio: number;
  maxFps: number;
  antialias: boolean;
  sphereSegments: number;
  glowLayers: number;
  trailParticles: number;
  animateEffects: boolean;
}

type Budget = Omit<PresentationProfile, "tier" | "animateEffects">;
const BUDGETS: Record<QualityTier, Budget> = {
  minimal: {
    maxPixelRatio: 0.6,
    maxFps: 30,
    antialias: false,
    sphereSegments: 6,
    glowLayers: 0,
    trailParticles: 0,
  },
  low: {
    maxPixelRatio: 0.75,
    maxFps: 30,
    antialias: false,
    sphereSegments: 8,
    glowLayers: 0,
    trailParticles: 4,
  },
  basic: {
    maxPixelRatio: 1,
    maxFps: 30,
    antialias: false,
    sphereSegments: 12,
    glowLayers: 1,
    trailParticles: 8,
  },
  standard: {
    maxPixelRatio: 1.25,
    maxFps: 60,
    antialias: true,
    sphereSegments: 16,
    glowLayers: 1,
    trailParticles: 16,
  },
  enhanced: {
    maxPixelRatio: 1.5,
    maxFps: 60,
    antialias: true,
    sphereSegments: 24,
    glowLayers: 2,
    trailParticles: 24,
  },
  ultra: {
    maxPixelRatio: 2,
    maxFps: 60,
    antialias: true,
    sphereSegments: 32,
    glowLayers: 3,
    trailParticles: 48,
  },
};

export function isQualityPreference(
  value: unknown,
): value is QualityPreference {
  return value === "auto" || QUALITY_TIERS.some((tier) => tier === value);
}

/** All budgets retain the same 3D objects, interactions and seat evidence. */
export function presentationProfile(
  preference: QualityPreference,
  capabilities: PresentationCapabilities,
): PresentationProfile {
  if (!capabilities.graphics) throw new Error("GRAPHICS_UNAVAILABLE");
  const tier =
    preference === "auto"
      ? capabilities.saveData
        ? "minimal"
        : "standard"
      : preference;
  return {
    tier,
    ...BUDGETS[tier],
    animateEffects: !capabilities.reducedMotion,
  };
}

/** Values are measured at the current frame cap. Return at most one adjacent step. */
export function nextQuality(
  tier: QualityTier,
  frameMs: number,
  renderMs: number,
  allowUpgrade: boolean,
): QualityTier {
  if (
    !Number.isFinite(frameMs) ||
    !Number.isFinite(renderMs) ||
    frameMs <= 0 ||
    renderMs < 0
  )
    return tier;
  const index = QUALITY_TIERS.indexOf(tier);
  const frameBudget = 1000 / BUDGETS[tier].maxFps;
  const cpuHeavy = renderMs > frameBudget * 0.8;
  const severelySlow = frameMs > Math.max(40, frameBudget * 1.5);
  const moderateDropWithLoad =
    frameMs > frameBudget * 1.5 && renderMs >= frameBudget * 0.3;
  if (cpuHeavy || severelySlow || moderateDropWithLoad) {
    return QUALITY_TIERS[Math.max(0, index - 1)]!;
  }
  if (
    allowUpgrade &&
    frameMs < frameBudget * 1.15 &&
    renderMs < frameBudget * 0.3
  ) {
    return QUALITY_TIERS[Math.min(QUALITY_TIERS.length - 1, index + 1)]!;
  }
  return tier;
}
