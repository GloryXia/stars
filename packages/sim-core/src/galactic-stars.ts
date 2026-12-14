import {
  MIN_TELESCOPE_OMEGA_DEG2,
  stellarLuminosity,
  type CatalogStar,
  type GalacticAnomalyClue,
  type GalacticStarCandidate,
  type GalacticStarTier,
  type GalacticSurvey,
} from '@stars/contracts';
import {
  SECTOR_CELLS_PER_LAYER,
  SECTOR_MAX_HEIGHT_LY,
  SECTOR_RADIUS_LY,
  applyRotation,
  galacticFieldAt,
  sampleRotationSO3,
  sectorIdForCoords,
  type GalacticEnvironment,
} from './galaxy.js';
import { hashSeed, uniform } from './growth.js';
import type { TransitPlanet } from './transits.js';

export type GalacticAnomalyNature = 'dust_mimic' | 'biosphere_candidate' | 'luminous_variable';

export interface DustClump {
  period_yr: number;
  phase: number;
  half_width: number;
  optical_depth: number;
}

export interface PulsationMode {
  period_yr: number;
  phase: number;
  amplitude: number;
}

export interface ResolvedGalacticStar {
  catalog_id: string;
  label: string;
  spectral_type: CatalogStar['spectral_type'];
  galactic_pos_vec3: [number, number, number];
  local_pos_vec3: [number, number, number];
  distance_ly: number;
  sector_id: string;
  tier: GalacticStarTier;
  clue: GalacticAnomalyClue;
  nature: GalacticAnomalyNature;
  luminosity_solar: number;
  progenitor_unstable: boolean;
  priority_score: number;
  dust_clumps: DustClump[];
  dust_ir_mid: number;
  dust_ir_far: number;
  pulsation_modes: PulsationMode[];
  planet?: TransitPlanet;
}

const MAX_CANDIDATES = 24;
const THIN_DISK_HALF_HEIGHT_LY = 750;
const GALACTIC_MEAN_RHO = 0.0022;
const SECTOR_AREA_LY2 = (Math.PI * SECTOR_RADIUS_LY ** 2) / SECTOR_CELLS_PER_LAYER;

const TIER_CELL_LY: Record<GalacticStarTier, number> = {
  local: 50,
  mid: 300,
  galactic: 2_000,
};

const TIER_CODE: Record<GalacticStarTier, 'L' | 'M' | 'G'> = {
  local: 'L',
  mid: 'M',
  galactic: 'G',
};

const CODE_TO_TIER: Record<string, GalacticStarTier> = {
  L: 'local',
  M: 'mid',
  G: 'galactic',
};

const BASE_SURVEY_RADIUS_LY = [0, 80, 450, 2_400, 10_000] as const;
const BASE_CANDIDATE_LIMIT = [0, 4, 8, 14, 20] as const;
const ID_PATTERN = /^GS-([LMG])(-?\d+)_(-?\d+)_(-?\d+)-([01])$/;

export function galacticPositionOf(env: GalacticEnvironment): [number, number, number] {
  return [env.r_gal_ly * Math.cos(env.theta_rad), env.r_gal_ly * Math.sin(env.theta_rad), env.z_ly];
}

export function surveyBudget(obsLevel: number, infoPoints = 0) {
  const lv = Math.max(0, Math.min(4, Math.floor(obsLevel)));
  if (lv < 1) return undefined;
  const infoScale = Math.min(2.0, 1 + 0.35 * Math.log1p(Math.max(0, infoPoints) / 15));
  const survey_radius_ly = Math.min(20_000, BASE_SURVEY_RADIUS_LY[lv]! * infoScale);
  const infoBonus = Math.min(4, Math.floor(Math.max(0, infoPoints) / 25));
  const candidate_limit = Math.min(MAX_CANDIDATES, BASE_CANDIDATE_LIMIT[lv]! + infoBonus);
  const narrow_fov_min_deg2 = MIN_TELESCOPE_OMEGA_DEG2[lv]!;
  return { obs_level: lv, survey_radius_ly, candidate_limit, narrow_fov_min_deg2 };
}

export function estimateScreenedStars(env: GalacticEnvironment, radiusLy: number): {
  screened_stars_est: number;
  sectors_in_range: number;
} {
  const r = Math.max(1, radiusLy);
  const h = THIN_DISK_HALF_HEIGHT_LY;
  // Exact volume of a sphere of radius r intersected with the thin-disk slab |z| <= h.
  const volume = r <= h ? (4 / 3) * Math.PI * r ** 3 : 2 * Math.PI * h * (r * r - (h * h) / 3);
  const blend = Math.exp(-r / 4_000);
  const effRho = env.rho_star * blend + GALACTIC_MEAN_RHO * (1 - blend);
  const screened_stars_est = Math.max(1, Math.round(volume * effRho));
  const footprintSectors = Math.max(1, (Math.PI * r * r) / SECTOR_AREA_LY2);
  const layerMult = r > 350 ? Math.min(3, 1 + r / 550) : 1;
  const sectors_in_range = Math.max(1, Math.min(9_999, Math.round(footprintSectors * layerMult)));
  return { screened_stars_est, sectors_in_range };
}

function buildCellStar(
  tier: GalacticStarTier,
  cx: number,
  cy: number,
  cz: number,
  slot: number,
  observerGal: readonly [number, number, number],
  rotation: readonly [number, number, number, number, number, number, number, number, number],
): ResolvedGalacticStar | undefined {
  const cellLy = TIER_CELL_LY[tier];
  const rng = { rng_state: hashSeed(JSON.stringify(['galactic-star-v1', tier, cx, cy, cz, slot])) };
  const gx = (cx + 0.08 + 0.84 * uniform(rng)) * cellLy;
  const gy = (cy + 0.08 + 0.84 * uniform(rng)) * cellLy;
  const gz =
    tier === 'galactic'
      ? (uniform(rng) * 2 - 1) * THIN_DISK_HALF_HEIGHT_LY
      : (cz + 0.08 + 0.84 * uniform(rng)) * cellLy;
  const rGal = Math.hypot(gx, gy);
  if (rGal > SECTOR_RADIUS_LY || Math.abs(gz) > SECTOR_MAX_HEIGHT_LY) return undefined;

  const dx = gx - observerGal[0];
  const dy = gy - observerGal[1];
  const dz = gz - observerGal[2];
  const distance_ly = Math.hypot(dx, dy, dz);
  if (distance_ly < 5.5) return undefined;

  const thetaGal = Math.atan2(gy, gx);
  const sector_id = sectorIdForCoords(rGal, thetaGal, gz);
  const field = galacticFieldAt(rGal, thetaGal, gz);
  const local_pos_vec3 = applyRotation(rotation, [dx, dy, dz]);
  const catalog_id = `GS-${TIER_CODE[tier]}${cx}_${cy}_${cz}-${slot}`;

  let nature: GalacticAnomalyNature;
  let spectral_type: CatalogStar['spectral_type'];
  let clue: GalacticAnomalyClue;
  let luminosity_solar: number;
  let progenitor_unstable = false;
  let dust_clumps: DustClump[] = [];
  let dust_ir_mid = 0;
  let dust_ir_far = 0;
  let pulsation_modes: PulsationMode[] = [];
  let planet: TransitPlanet | undefined;

  const roll = uniform(rng);
  if (tier === 'local') {
    const bio = slot === 0 ? roll < 0.5 : roll < 0.35;
    if (bio) {
      nature = 'biosphere_candidate';
      const s = uniform(rng);
      // Real transmission spectroscopy surveys (e.g. JWST) favor smaller K/M hosts and rocky super-Earths.
      spectral_type = s < 0.45 ? 'M' : s < 0.85 ? 'K' : 'G';
      // Coarse broadband screening cannot distinguish planetary transits from cometary dust occultations upfront.
      clue = hashSeed('clue:' + catalog_id) % 2 === 0 ? 'transit_candidate' : 'optical_dip';
      luminosity_solar = stellarLuminosity(spectral_type);
      // Transit candidates are surfaced by the screening pipeline specifically because their
      // orbital plane is edge-on to the observer's sightline (normal orthogonal to star -> observer).
      const ux = -dx / distance_ly,
        uy = -dy / distance_ly,
        uz = -dz / distance_ly;
      const ref: readonly [number, number, number] = Math.abs(uz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const axRaw = uy * ref[2] - uz * ref[1];
      const ayRaw = uz * ref[0] - ux * ref[2];
      const azRaw = ux * ref[1] - uy * ref[0];
      const aNorm = Math.hypot(axRaw, ayRaw, azRaw) || 1;
      const ax = axRaw / aNorm,
        ay = ayRaw / aNorm,
        az = azRaw / aNorm;
      const bx = uy * az - uz * ay,
        by = uz * ax - ux * az,
        bz = ux * ay - uy * ax;
      const psi = 2 * Math.PI * uniform(rng);
      const nx = Math.cos(psi) * ax + Math.sin(psi) * bx;
      const ny = Math.cos(psi) * ay + Math.sin(psi) * by;
      const nz = Math.cos(psi) * az + Math.sin(psi) * bz;
      planet = {
        orbit_au: spectral_type === 'M' ? 0.09 + 0.18 * uniform(rng) : 0.25 + 0.75 * uniform(rng),
        radius_km: 6_500 + 5_000 * uniform(rng),
        pole_lon: (Math.atan2(ny, nx) + 2 * Math.PI) % (2 * Math.PI),
        pole_lat: Math.asin(Math.max(-1, Math.min(1, nz))),
        phase_turns: uniform(rng),
        oxygen_height_km: 35 + 40 * uniform(rng),
        water_height_km: 45 + 50 * uniform(rng),
      };
    } else {
      nature = 'dust_mimic';
      const s = uniform(rng);
      spectral_type = s < 0.4 ? 'K' : s < 0.78 ? 'G' : 'F';
      const clueRoll = uniform(rng);
      clue = clueRoll < 0.38 ? 'transit_candidate' : clueRoll < 0.72 ? 'optical_dip' : 'ir_excess';
      luminosity_solar = stellarLuminosity(spectral_type);
      dust_clumps = [
        { period_yr: 0.43 + 0.75 * uniform(rng), phase: uniform(rng), half_width: 0.06 + 0.06 * uniform(rng), optical_depth: 0.06 + 0.09 * uniform(rng) },
        { period_yr: 1.17 + 1.35 * uniform(rng), phase: uniform(rng), half_width: 0.05 + 0.07 * uniform(rng), optical_depth: 0.04 + 0.07 * uniform(rng) },
        { period_yr: 2.31 + 1.9 * uniform(rng), phase: uniform(rng), half_width: 0.08 + 0.08 * uniform(rng), optical_depth: 0.03 + 0.05 * uniform(rng) },
      ];
      dust_ir_mid = 0.012 + 0.028 * uniform(rng);
      dust_ir_far = 0.018 + 0.045 * uniform(rng);
    }
  } else if (tier === 'mid') {
    if (roll < 0.65) {
      nature = 'dust_mimic';
      const dustyGiant = uniform(rng) < 0.55;
      spectral_type = dustyGiant ? (uniform(rng) < 0.6 ? 'M' : 'K') : uniform(rng) < 0.5 ? 'A' : 'F';
      clue = dustyGiant ? 'ir_excess' : 'optical_dip';
      // Evolved AGB / giant branch stars or luminous A/F debris hosts stay observable across hundreds of ly.
      luminosity_solar = dustyGiant ? 40 + 180 * uniform(rng) : stellarLuminosity(spectral_type) * (1.2 + 2.5 * uniform(rng));
      dust_clumps = [
        { period_yr: 0.62 + 0.9 * uniform(rng), phase: uniform(rng), half_width: 0.07 + 0.07 * uniform(rng), optical_depth: 0.08 + 0.11 * uniform(rng) },
        { period_yr: 1.73 + 1.6 * uniform(rng), phase: uniform(rng), half_width: 0.08 + 0.08 * uniform(rng), optical_depth: 0.05 + 0.08 * uniform(rng) },
        { period_yr: 3.19 + 2.1 * uniform(rng), phase: uniform(rng), half_width: 0.09 + 0.09 * uniform(rng), optical_depth: 0.04 + 0.06 * uniform(rng) },
      ];
      dust_ir_mid = 0.022 + 0.045 * uniform(rng);
      dust_ir_far = 0.03 + 0.07 * uniform(rng);
    } else {
      nature = 'luminous_variable';
      spectral_type = uniform(rng) < 0.5 ? 'B' : 'A';
      clue = hashSeed('clue:' + catalog_id) % 3 === 0 ? 'optical_dip' : 'luminous_variable';
      luminosity_solar = spectral_type === 'B' ? 600 + 2_200 * uniform(rng) : 45 + 160 * uniform(rng);
      pulsation_modes = [
        { period_yr: 0.08 + 0.35 * uniform(rng), phase: uniform(rng), amplitude: 0.035 + 0.045 * uniform(rng) },
        { period_yr: 0.51 + 0.9 * uniform(rng), phase: uniform(rng), amplitude: 0.02 + 0.03 * uniform(rng) },
      ];
    }
  } else {
    // Galactic macro-tier: only luminous supergiants / hypergiants rise above the confusion limit across sectors.
    if (roll < 0.68) {
      nature = 'luminous_variable';
      const s = uniform(rng);
      spectral_type = s < 0.45 ? 'O' : s < 0.8 ? 'B' : 'M';
      clue = hashSeed('clue:' + catalog_id) % 3 === 0 ? 'optical_dip' : 'luminous_variable';
      luminosity_solar =
        spectral_type === 'O'
          ? 40_000 + 90_000 * uniform(rng)
          : spectral_type === 'B'
            ? 12_000 + 38_000 * uniform(rng)
            : 18_000 + 45_000 * uniform(rng);
      progenitor_unstable = (spectral_type === 'O' || spectral_type === 'B') && uniform(rng) < Math.min(0.65, 0.2 + 20 * field.progenitor_prob);
      pulsation_modes = [
        { period_yr: 0.45 + 1.4 * uniform(rng), phase: uniform(rng), amplitude: 0.04 + 0.06 * uniform(rng) },
        { period_yr: 1.85 + 2.8 * uniform(rng), phase: uniform(rng), amplitude: 0.025 + 0.04 * uniform(rng) },
      ];
      if (spectral_type === 'M') {
        dust_ir_mid = 0.015 + 0.025 * uniform(rng);
        dust_ir_far = 0.025 + 0.04 * uniform(rng);
      }
    } else {
      nature = 'dust_mimic';
      spectral_type = uniform(rng) < 0.65 ? 'M' : 'K';
      clue = uniform(rng) < 0.6 ? 'ir_excess' : 'optical_dip';
      // Betelgeuse / extreme dusty red supergiant analogue.
      luminosity_solar = 15_000 + 55_000 * uniform(rng);
      progenitor_unstable = uniform(rng) < 0.25;
      dust_clumps = [
        { period_yr: 1.15 + 1.4 * uniform(rng), phase: uniform(rng), half_width: 0.09 + 0.08 * uniform(rng), optical_depth: 0.10 + 0.12 * uniform(rng) },
        { period_yr: 2.83 + 2.3 * uniform(rng), phase: uniform(rng), half_width: 0.1 + 0.09 * uniform(rng), optical_depth: 0.06 + 0.09 * uniform(rng) },
      ];
      dust_ir_mid = 0.035 + 0.06 * uniform(rng);
      dust_ir_far = 0.05 + 0.09 * uniform(rng);
    }
  }

  // Apparent detectability score favors brighter / closer anomalies within each tier.
  const apparentFlux = (luminosity_solar / distance_ly ** 2) * Math.exp(-0.0005 * distance_ly);
  const priority_score = Math.log10(Math.max(1e-12, apparentFlux)) + 0.35 * uniform(rng);

  return {
    catalog_id,
    label: `${catalog_id} · ${spectral_type}`,
    spectral_type,
    galactic_pos_vec3: [gx, gy, gz],
    local_pos_vec3,
    distance_ly,
    sector_id,
    tier,
    clue,
    nature,
    luminosity_solar,
    progenitor_unstable,
    priority_score,
    dust_clumps,
    dust_ir_mid,
    dust_ir_far,
    pulsation_modes,
    ...(planet ? { planet } : {}),
  };
}

/** O(1) deterministic lookup of a screened non-civilization star from its globally consistent cell ID. */
export function resolveGalacticStarById(
  catalogId: string,
  observerEnv: GalacticEnvironment | undefined,
  observerSeed: string,
): ResolvedGalacticStar | undefined {
  if (!observerEnv) return undefined;
  const match = ID_PATTERN.exec(catalogId);
  if (!match) return undefined;
  const tier = CODE_TO_TIER[match[1]!];
  if (!tier) return undefined;
  const cx = Number(match[2]);
  const cy = Number(match[3]);
  const cz = Number(match[4]);
  const slot = Number(match[5]);
  if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy) || !Number.isSafeInteger(cz)) return undefined;
  return buildCellStar(tier, cx, cy, cz, slot, galacticPositionOf(observerEnv), sampleRotationSO3(observerSeed));
}

function sampleTierCandidates(
  tier: GalacticStarTier,
  minDist: number,
  maxDist: number,
  observerGal: readonly [number, number, number],
  rotation: readonly [number, number, number, number, number, number, number, number, number],
): ResolvedGalacticStar[] {
  if (maxDist <= minDist) return [];
  const cellLy = TIER_CELL_LY[tier];
  const baseX = Math.floor(observerGal[0] / cellLy);
  const baseY = Math.floor(observerGal[1] / cellLy);
  const baseZ = tier === 'galactic' ? 0 : Math.floor(observerGal[2] / cellLy);
  const stepSpan = Math.min(tier === 'galactic' ? 3 : 2, Math.max(1, Math.ceil(maxDist / cellLy)));
  const zSpan = tier === 'galactic' ? 0 : Math.min(1, stepSpan);
  const slots = tier === 'local' ? 2 : 1;
  const out: ResolvedGalacticStar[] = [];

  for (let dx = -stepSpan; dx <= stepSpan; dx++) {
    for (let dy = -stepSpan; dy <= stepSpan; dy++) {
      for (let dz = -zSpan; dz <= zSpan; dz++) {
        for (let slot = 0; slot < slots; slot++) {
          const star = buildCellStar(tier, baseX + dx, baseY + dy, baseZ + dz, slot, observerGal, rotation);
          if (star && star.distance_ly >= minDist && star.distance_ly <= maxDist) {
            out.push(star);
          }
        }
      }
    }
  }
  return out.sort((a, b) => b.priority_score - a.priority_score || a.catalog_id.localeCompare(b.catalog_id));
}

/**
 * Stateless Top-K anomaly screening across 3 luminosity/distance tiers.
 * Never enumerates ordinary stars; bounds work to a small fixed neighborhood of spatial cells.
 */
export function screenGalacticStars(
  env: GalacticEnvironment,
  obsLevel: number,
  infoPoints: number,
  observerSeed: string,
): { survey: GalacticSurvey; resolved: ResolvedGalacticStar[] } | undefined {
  const budget = surveyBudget(obsLevel, infoPoints);
  if (!budget) return undefined;

  const observerGal = galacticPositionOf(env);
  const rotation = sampleRotationSO3(observerSeed);
  const { screened_stars_est, sectors_in_range } = estimateScreenedStars(env, budget.survey_radius_ly);

  const localPool = sampleTierCandidates('local', 5.5, Math.min(50, budget.survey_radius_ly), observerGal, rotation);
  const midPool =
    budget.survey_radius_ly > 50
      ? sampleTierCandidates('mid', 50, Math.min(600, budget.survey_radius_ly), observerGal, rotation)
      : [];
  const galacticPool =
    budget.obs_level >= 3 && budget.survey_radius_ly > 600
      ? sampleTierCandidates('galactic', 600, budget.survey_radius_ly, observerGal, rotation)
      : [];

  // Allocate balanced slots per tier so local exoplanet candidates, mid-range dust mimics,
  // and cross-sector luminous supergiants all surface naturally as observation improves.
  const limit = budget.candidate_limit;
  const wantLocal = budget.obs_level === 1 ? Math.min(limit, 3) : Math.min(localPool.length, Math.max(2, Math.floor(limit * 0.35)));
  const wantGalactic = budget.obs_level >= 3 ? Math.min(galacticPool.length, Math.max(2, Math.floor(limit * 0.35))) : 0;
  const wantMid = Math.min(midPool.length, Math.max(0, limit - wantLocal - wantGalactic));

  const picked: ResolvedGalacticStar[] = [
    ...localPool.slice(0, wantLocal),
    ...midPool.slice(0, wantMid),
    ...galacticPool.slice(0, wantGalactic),
  ];

  // Fill any unused quota from remaining pools if observer is near the outer galactic rim.
  const seen = new Set(picked.map((s) => s.catalog_id));
  const leftovers = [...localPool, ...midPool, ...galacticPool].filter((s) => !seen.has(s.catalog_id));
  for (const extra of leftovers) {
    if (picked.length >= limit) break;
    picked.push(extra);
    seen.add(extra.catalog_id);
  }

  picked.sort((a, b) => a.distance_ly - b.distance_ly || a.catalog_id.localeCompare(b.catalog_id));

  // Public projection strips all hidden physical truth (nature, clumps, oxygen_height_km, etc.).
  const candidates: GalacticStarCandidate[] = picked.map((s) => ({
    catalog_id: s.catalog_id,
    label: s.label,
    spectral_type: s.spectral_type,
    distance_ly: Number(s.distance_ly.toFixed(2)),
    sector_id: s.sector_id,
    tier: s.tier,
    clue: s.clue,
  }));

  return {
    survey: {
      obs_level: budget.obs_level,
      survey_radius_ly: Number(budget.survey_radius_ly.toFixed(1)),
      sectors_in_range,
      screened_stars_est,
      narrow_fov_min_deg2: budget.narrow_fov_min_deg2,
      candidates,
    },
    resolved: picked,
  };
}

function clumpAttenuation(clump: DustClump, emissionYear: number): number {
  const phase = ((emissionYear / clump.period_yr + clump.phase) % 1 + 1) % 1;
  const delta = Math.min(phase, 1 - phase);
  if (delta >= clump.half_width) return 1;
  // Asymmetric dusty cometary/debris tail profile (steep ingress, gradual egress).
  const norm = delta / clump.half_width;
  const shape = (1 - norm) ** 1.6;
  return Math.exp(-clump.optical_depth * shape);
}

/** Pure retarded-time physical signature f(star, t_emit) for a screened non-civilization star. */
export function galacticStarSignature(star: ResolvedGalacticStar, emissionYear: number): {
  optical: number;
  mid: number;
  far: number;
} {
  let optical = 1;
  for (const clump of star.dust_clumps) {
    optical *= clumpAttenuation(clump, emissionYear);
  }
  let pulse = 0;
  for (const mode of star.pulsation_modes) {
    pulse += mode.amplitude * Math.sin(2 * Math.PI * (emissionYear / mode.period_yr + mode.phase));
  }
  optical = Math.max(0.25, Math.min(1.25, optical * (1 + pulse)));
  // Subtle thermal modulation when dusty clumps pass near periastron / occulting line.
  const irMod = 1 + 0.08 * (1 - Math.min(1, optical));
  return {
    optical,
    mid: star.dust_ir_mid * irMod,
    far: star.dust_ir_far * irMod,
  };
}
