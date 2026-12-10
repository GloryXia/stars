import { z } from 'zod';
import { starApparentMagnitude, type BirthZone, type CatalogStar, type PublicCatalog } from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';

function normal(rng: { rng_state: number }): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, uniform(rng)))) * Math.cos(2 * Math.PI * uniform(rng));
}

const finite = z.number().finite();
const nonnegative = finite.nonnegative();

export const SECTOR_RING_COUNT = 50;
export const SECTOR_RADIUS_LY = 50_000;
export const SECTOR_CELLS_PER_LAYER = 3_333;
export const SECTOR_LAYER_HALF_HEIGHT_LY = 275;
export const SECTOR_MAX_HEIGHT_LY = 3 * SECTOR_LAYER_HALF_HEIGHT_LY;
/** RECONS solar-neighborhood stellar density (~0.134 stars/pc^3 ≈ 0.00385 stars/ly^3). */
export const RHO_STAR_LOCAL = 0.00385;
export const R_SOLAR_GAL_LY = 26_600;
export const R_DISK_SCALE_LY = 9_500;
export const Z_DISK_SCALE_LY = 750;
/** Milky Way thick-disk vertical scale height (~900 pc ≈ 2,900 ly) and local normalization (~12%). */
export const Z_THICK_DISK_SCALE_LY = 2_900;
export const THICK_DISK_LOCAL_FRACTION = 0.12;
const R_B4_CATALOG = 60;
const B4_PER_PROGENITOR_1000YR = 0.0024;

export const SECTOR_CUMULATIVE_CELLS: readonly number[] = Array.from(
  { length: SECTOR_RING_COUNT + 1 },
  (_, i) => Math.round(SECTOR_CELLS_PER_LAYER * (i / SECTOR_RING_COUNT) ** 2),
);
export const SECTOR_RING_EDGES_LY: readonly number[] = SECTOR_CUMULATIVE_CELLS.map(
  cells => SECTOR_RADIUS_LY * Math.sqrt(cells / SECTOR_CELLS_PER_LAYER),
);
export const SECTOR_AZIMUTH_COUNTS: readonly number[] = Array.from(
  { length: SECTOR_RING_COUNT },
  (_, i) => SECTOR_CUMULATIVE_CELLS[i + 1]! - SECTOR_CUMULATIVE_CELLS[i]!,
);

export const galacticEnvironmentSchema = z.object({
  sector_id: z.string().min(1).max(32),
  instability_index: nonnegative,
  r_gal_ly: nonnegative,
  theta_rad: finite,
  z_ly: finite,
  spectral_type: z.enum(['O', 'B', 'A', 'F', 'G', 'K', 'M']),
  age_gyr: nonnegative,
  debris_index: nonnegative,
  flare_index: nonnegative,
  rho_star: nonnegative,
  progenitor_prob: nonnegative,
  b1a_per_1000yr: nonnegative,
  b1b_per_1000yr: nonnegative,
  b2_per_1000yr: nonnegative,
  b3_per_1000yr: nonnegative,
  b4_per_progenitor_1000yr: nonnegative,
  b1a_base_collapse_prob: nonnegative,
  b3_k_drop: nonnegative,
}).strict();
export type GalacticEnvironment = z.infer<typeof galacticEnvironmentSchema>;

export function sectorIdForCoords(rGalLy: number, thetaRad: number, zLy: number): string {
  if (!(rGalLy >= 0 && rGalLy <= SECTOR_RADIUS_LY && Number.isFinite(thetaRad) && Math.abs(zLy) <= SECTOR_MAX_HEIGHT_LY)) {
    throw new RangeError('Coordinates are outside the 9,999 galactic sector registry');
  }
  let rIdx = 0;
  for (let i = 0; i < SECTOR_RING_COUNT; i++) {
    if (rGalLy >= SECTOR_RING_EDGES_LY[i]!) rIdx = i;
  }
  const count = SECTOR_AZIMUTH_COUNTS[rIdx]!;
  const wrapped = ((thetaRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const aIdx = rGalLy === 0 ? 0 : Math.min(count - 1, Math.floor((wrapped / (2 * Math.PI)) * count));
  const zTag = Math.abs(zLy) <= SECTOR_LAYER_HALF_HEIGHT_LY ? 'ZM' : zLy > 0 ? 'ZN' : 'ZS';
  return `SEC-R${String(rIdx).padStart(2, '0')}-A${String(aIdx).padStart(3, '0')}-${zTag}`;
}

export function galacticFieldAt(rGalLy: number, thetaRad: number, zLy: number) {
  const rRef = Math.max(2_000, rGalLy);
  const spiralPhase = 4 * (thetaRad - 2.6 * Math.log(rRef / 8_000));
  const arm_factor = 0.50 + 1.15 * ((0.5 + 0.5 * Math.cos(spiralPhase)) ** 1.6)
    * Math.exp(-Math.abs(zLy) / 380) * (1 + 0.30 * Math.exp(-(((rGalLy - 15_000) / 9_000) ** 2)));
  const sech2Thin = 1 / (Math.cosh(zLy / Z_DISK_SCALE_LY) ** 2);
  const sech2Thick = 1 / (Math.cosh(zLy / Z_THICK_DISK_SCALE_LY) ** 2);
  const bulgeRho = 0.25 * Math.exp(-Math.hypot(rGalLy, 1.8 * zLy) / 2_600);
  const radialDisk = Math.exp(-(rGalLy - R_SOLAR_GAL_LY) / R_DISK_SCALE_LY);
  const thinRho = RHO_STAR_LOCAL * (1 - THICK_DISK_LOCAL_FRACTION) * radialDisk * sech2Thin * arm_factor;
  const thickRho = RHO_STAR_LOCAL * THICK_DISK_LOCAL_FRACTION * radialDisk * sech2Thick;
  const rho_star = Math.max(0.00025, Math.min(2.5, thinRho + thickRho + bulgeRho));
  const tideTerm = Math.min(1, Math.log1p(rho_star / RHO_STAR_LOCAL) / Math.log1p(18));
  const obTerm = Math.min(1, (Math.max(0, arm_factor - 0.78) / 1.1)
    * Math.exp(-Math.abs(zLy) / 300) * Math.exp(-Math.max(0, rGalLy - 10_000) / 13_000));
  const coreRad = Math.exp(-Math.hypot(rGalLy, 1.3 * zLy) / 6_800);
  const instability_index = Math.max(0.03, Math.min(0.98, 0.06 + 0.34 * tideTerm + 0.30 * obTerm + 0.50 * coreRad));
  const pMetal = Math.min(1, Math.max(0.08, 1.05 * Math.exp(-Math.max(0, rGalLy - 17_000) / 16_000) * Math.exp(-Math.abs(zLy) / 1_100)));
  const birth_weight = rho_star * Math.max(500, rGalLy) * pMetal * Math.exp(-9.8 * (instability_index ** 1.55));
  const progenitor_prob = 0.00010 + 0.015 * (Math.max(0, arm_factor - 0.85) ** 2.2)
    * Math.exp(-Math.abs(zLy) / 260) * Math.exp(-Math.max(0, rGalLy - 10_000) / 13_000) + 0.0020 * coreRad;
  return { arm_factor, rho_star, instability_index, birth_weight, progenitor_prob };
}

export function computeGalacticEnvironment(options: {
  r_gal_ly: number;
  theta_rad: number;
  z_ly: number;
  spectral_type: 'F' | 'G' | 'K' | 'M';
  age_gyr: number;
  debris_scatter?: number;
}): GalacticEnvironment {
  const { r_gal_ly, theta_rad, z_ly, spectral_type, age_gyr, debris_scatter = 1 } = options;
  const sector_id = sectorIdForCoords(r_gal_ly, theta_rad, z_ly);
  const field = galacticFieldAt(r_gal_ly, theta_rad, z_ly);
  const debris_index = (0.30 + 6.5 * Math.exp(-age_gyr / 0.95)) * debris_scatter;
  const oortTide = (field.rho_star / RHO_STAR_LOCAL) ** 0.95;
  const b1a = 0.22 * (debris_index + 0.25 * oortTide);
  const b1b = 0.00035 * ((debris_index ** 2) + 1.2 * (oortTide ** 1.7));
  let flare_index: number, b2: number;
  if (spectral_type === 'M') {
    flare_index = 0.30 + 3.8 * Math.exp(-age_gyr / 1.6);
    b2 = 0.45 * Math.max(0, flare_index - 1.15) / 2.5;
  } else {
    flare_index = 0.20 + 1.8 * Math.exp(-age_gyr / 0.75);
    b2 = 0.06 * Math.max(0, 1.3 - age_gyr) / 1.3;
  }
  const b3 = 0.25 + 0.50 * flare_index;
  const b1a_base_collapse_prob = 0.14 * Math.min(1, Math.max(0, b1a - 0.60));
  const b3_k_drop = 0.015 + 0.012 * Math.min(1, Math.max(0, flare_index - 0.35) / 1.5);
  return {
    sector_id, instability_index: field.instability_index,
    r_gal_ly, theta_rad, z_ly, spectral_type, age_gyr,
    debris_index, flare_index, rho_star: field.rho_star, progenitor_prob: field.progenitor_prob,
    b1a_per_1000yr: b1a, b1b_per_1000yr: b1b, b2_per_1000yr: b2, b3_per_1000yr: b3,
    b4_per_progenitor_1000yr: B4_PER_PROGENITOR_1000YR,
    b1a_base_collapse_prob, b3_k_drop,
  };
}

export const SOLAR_ANALOG_ENV: GalacticEnvironment = computeGalacticEnvironment({
  r_gal_ly: 26_600, theta_rad: 1.80, z_ly: 65, spectral_type: 'G', age_gyr: 4.6, debris_scatter: 1,
});

export function sampleGalacticEnvironment(seed: string, birthZone?: BirthZone): GalacticEnvironment {
  if (birthZone === 'inner_frontier' || birthZone === 'outer_halo' || birthZone === 'spiral_arm') {
    return sampleGalacticEnvironmentForZone(seed, birthZone);
  }
  const rng = { rng_state: hashSeed(JSON.stringify(['galactic-env-v1', seed])) };
  // Rejection-sample over the galactic disk weighted by calibrated birth_weight.
  let r_gal_ly = 26_600, theta_rad = 1.80, z_ly = 0;
  for (let attempt = 0; attempt < 64; attempt++) {
    const r = 1_500 + 47_500 * Math.sqrt(uniform(rng));
    const th = uniform(rng) * 2 * Math.PI;
    const z = (uniform(rng) * 2 - 1) * 750;
    const f = galacticFieldAt(r, th, z);
    // Peak birth_weight around habitable ring is ~30 after solar-neighborhood density calibration.
    if (uniform(rng) * 36 <= f.birth_weight) {
      r_gal_ly = r; theta_rad = th; z_ly = z;
      break;
    }
  }
  return buildSampledEnvironment(rng, r_gal_ly, theta_rad, z_ly);
}

const BIRTH_ZONE_RANGES: Record<BirthZone, { rMin: number; rMax: number; zMax: number; fallbackR: number }> = {
  inner_frontier: { rMin: 2_200, rMax: 11_500, zMax: 320, fallbackR: 7_500 },
  spiral_arm: { rMin: 15_000, rMax: 31_000, zMax: 520, fallbackR: 25_000 },
  outer_halo: { rMin: 34_000, rMax: 48_000, zMax: 750, fallbackR: 40_500 },
};

export function sampleGalacticEnvironmentForZone(seed: string, birthZone: BirthZone): GalacticEnvironment {
  const range = BIRTH_ZONE_RANGES[birthZone];
  const rng = { rng_state: hashSeed(JSON.stringify(['galactic-env-zone-v1', birthZone, seed])) };
  let r_gal_ly = range.fallbackR;
  let theta_rad = uniform(rng) * 2 * Math.PI;
  let z_ly = (uniform(rng) * 2 - 1) * range.zMax * 0.4;
  let bestWeight = -1;
  for (let attempt = 0; attempt < 48; attempt++) {
    const u = uniform(rng);
    const r = Math.sqrt(range.rMin * range.rMin + u * (range.rMax * range.rMax - range.rMin * range.rMin));
    const th = uniform(rng) * 2 * Math.PI;
    const z = (uniform(rng) * 2 - 1) * range.zMax;
    const f = galacticFieldAt(r, th, z);
    const weight = birthZone === 'inner_frontier'
      ? f.rho_star * (0.4 + f.arm_factor)
      : birthZone === 'outer_halo'
        ? (1 - f.instability_index) * (0.5 + 0.5 * Math.exp(-Math.abs(z) / 500))
        : f.birth_weight;
    if (weight > bestWeight) {
      bestWeight = weight;
      r_gal_ly = r; theta_rad = th; z_ly = z;
    }
    if (birthZone === 'spiral_arm' && uniform(rng) * 36 <= f.birth_weight) {
      r_gal_ly = r; theta_rad = th; z_ly = z;
      break;
    }
  }
  return buildSampledEnvironment(rng, r_gal_ly, theta_rad, z_ly);
}

function buildSampledEnvironment(
  rng: { rng_state: number },
  r_gal_ly: number,
  theta_rad: number,
  z_ly: number,
): GalacticEnvironment {
  const f = galacticFieldAt(r_gal_ly, theta_rad, z_ly);
  const specRoll = uniform(rng);
  const spectral_type: 'F' | 'G' | 'K' | 'M' = specRoll < 0.36 ? 'K' : specRoll < 0.68 ? 'M' : specRoll < 0.94 ? 'G' : 'F';
  const youngProb = Math.min(0.45, Math.max(0.08, 0.12 + 0.25 * Math.max(0, f.arm_factor - 1)));
  let age_gyr = uniform(rng) < youngProb
    ? 0.25 + 1.95 * uniform(rng)
    : Math.max(0.3, Math.min(10.5, 5.6 + 1.2 * (Math.abs(z_ly) / 600) + 2.0 * normal(rng)));
  if (spectral_type === 'F') age_gyr = Math.min(age_gyr, 0.25 + 3.35 * uniform(rng));
  const debris_scatter = Math.exp(0.55 * normal(rng));
  return computeGalacticEnvironment({ r_gal_ly, theta_rad, z_ly, spectral_type, age_gyr, debris_scatter });
}

/** Deterministic uniform SO(3) orthogonal matrix (det = +1) via Shoemake quaternion sampling. */
export function sampleRotationSO3(seed: string): readonly [number, number, number, number, number, number, number, number, number] {
  const rng = { rng_state: hashSeed(JSON.stringify(['so3-v1', seed])) };
  const u1 = uniform(rng), u2 = uniform(rng) * 2 * Math.PI, u3 = uniform(rng) * 2 * Math.PI;
  const s1 = Math.sqrt(1 - u1), s2 = Math.sqrt(u1);
  const x = s1 * Math.sin(u2), y = s1 * Math.cos(u2), z = s2 * Math.sin(u3), w = s2 * Math.cos(u3);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

export function applyRotation(
  rot: readonly [number, number, number, number, number, number, number, number, number],
  [x, y, z]: readonly [number, number, number],
): [number, number, number] {
  return [
    rot[0] * x + rot[1] * y + rot[2] * z,
    rot[3] * x + rot[4] * y + rot[5] * z,
    rot[6] * x + rot[7] * y + rot[8] * z,
  ];
}

/** Sample deterministic 3D Poisson local neighbor starfield in caller's rotated SO(3) frame. */
export function sampleSectorCatalog(seed: string, env: GalacticEnvironment, maxNeighbors = 12): PublicCatalog {
  const rng = { rng_state: hashSeed(JSON.stringify(['sector-catalog-v1', seed])) };
  const rot = sampleRotationSO3(seed);
  const cradle: CatalogStar = { catalog_id: 'A', label: 'A', local_pos_vec3: [0, 0, 0], spectral_type: env.spectral_type };
  const stars: CatalogStar[] = [cradle];
  const coeff = (4 / 3) * Math.PI * env.rho_star;
  let cumV = 0;
  for (let idx = 1; idx <= maxNeighbors; idx++) {
    cumV += -Math.log(uniform(rng));
    const dRaw = (cumV / coeff) ** (1 / 3);
    if (dRaw > 25 && stars.length >= 4) break;
    const d = Math.max(0.8, Math.min(25, dRaw));
    const cosT = uniform(rng) * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = uniform(rng) * 2 * Math.PI;
    const unrotated: [number, number, number] = [d * sinT * Math.cos(phi), d * sinT * Math.sin(phi), d * cosT];
    const pos = applyRotation(rot, unrotated);
    const sRoll = uniform(rng);
    // Massive O/B supernova progenitors are short-lived (3–30 Myr) and only appear within R_B4_CATALOG beyond 12 ly of a mature cradle.
    const unstable = d >= 12 && d <= R_B4_CATALOG && uniform(rng) < env.progenitor_prob;
    // Main-sequence stellar IMF (RECONS Milky Way census): M ~76%, K ~12%, G ~7.6%, F ~3.0%, A ~1.1%, B ~0.3%.
    const spectral_type: CatalogStar['spectral_type'] = unstable
      ? (uniform(rng) < 0.25 ? 'O' : 'B')
      : sRoll < 0.76
        ? 'M'
        : sRoll < 0.88
          ? 'K'
          : sRoll < 0.956
            ? 'G'
            : sRoll < 0.986
              ? 'F'
              : sRoll < 0.997
                ? 'A'
                : 'B';
    const id = `S${idx}`;
    stars.push({ catalog_id: id, label: id, local_pos_vec3: pos, spectral_type, ...(unstable ? { progenitor_unstable: true } : {}) });
  }

  // Cold-start reachability guard: ensure every sector has at least one neighbor star discoverable at
  // Observatory Lv.1 (m_V <= 6.5, parallax <= 10 ly) and reachable by a baseline 0.10c, 60t freighter (<= 5.2 ly).
  // Adjusting radial distance only preserves the RECONS main-sequence IMF distribution intact.
  const hasColdStartTarget = stars.slice(1).some(star => {
    const dist = Math.hypot(...star.local_pos_vec3);
    return dist <= 5.2 && starApparentMagnitude(star.spectral_type, dist) <= 6.5;
  });
  if (!hasColdStartTarget && stars.length > 1) {
    const first = stars[1]!;
    const curDist = Math.hypot(...first.local_pos_vec3) || 1;
    const maxSafeDist = first.spectral_type === 'M' ? 3.2 : 5.2;
    const minSafeDist = first.spectral_type === 'M' ? 1.8 : 2.8;
    const t = 1 - Math.exp(-Math.max(0, curDist - maxSafeDist) / 8);
    const targetDist = Math.min(maxSafeDist, minSafeDist + (maxSafeDist - minSafeDist) * (0.35 + 0.65 * t));
    const scale = targetDist / curDist;
    first.local_pos_vec3 = [
      first.local_pos_vec3[0] * scale,
      first.local_pos_vec3[1] * scale,
      first.local_pos_vec3[2] * scale,
    ];
    if (first.progenitor_unstable) delete first.progenitor_unstable;
  }

  return stars;
}
