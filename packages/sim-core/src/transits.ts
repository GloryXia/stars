import { stellarMass, type CatalogStar } from '@stars/contracts';
import { hashSeed, uniform } from './growth.js';

type Vec = readonly [number, number, number];
type SpectralType = CatalogStar['spectral_type'];
const stellarRadiusSolar = { O: 9, B: 3.3, A: 1.7, F: 1.3, G: 1, K: 0.8, M: 0.4 };
const AU_KM = 149_597_870.7;
const SOLAR_RADIUS_KM = 695_700;

export interface TransitPlanet {
  orbit_au: number;
  radius_km: number;
  pole_lon: number; // radians in the source frame
  pole_lat: number;
  phase_turns: number;
  oxygen_height_km: number;
  water_height_km: number;
}

// A stable natural foreground for each star, including epochs before the civilization arose.
export function planetForStar(seed: string, host: string): TransitPlanet {
  const rng = { rng_state: hashSeed(JSON.stringify(['transiting-planet-v1', seed, host])) };
  const giant = uniform(rng) < 0.35;
  const airless = !giant && uniform(rng) < 0.35;
  return {
    orbit_au: 0.08 + uniform(rng) ** 2 * 1.9,
    radius_km: giant ? 25_000 + 45_000 * uniform(rng) : 3_500 + 6_000 * uniform(rng),
    // The fixed catalog's B system shares its reference plane with the A–B sightline.
    pole_lon: 2 * Math.PI * uniform(rng),
    pole_lat: host === 'B' ? Math.PI / 2 : Math.asin(2 * uniform(rng) - 1),
    phase_turns: uniform(rng),
    oxygen_height_km: airless || giant ? 0 : 4 + 36 * uniform(rng),
    water_height_km: airless ? 0 : (giant ? 300 : 45) * uniform(rng),
  };
}

// Area of intersection of the planetary disk and a unit-radius uniform stellar disk,
// divided by the stellar area. Handles grazing contacts and complete occultations.
function coveredFraction(distance: number, radius: number) {
  if (distance >= 1 + radius) return 0;
  if (distance <= Math.abs(1 - radius)) return Math.min(1, radius ** 2);
  const cosine = (v: number) => Math.max(-1, Math.min(1, v));
  const d2 = distance ** 2,
    r2 = radius ** 2;
  const starAngle = Math.acos(cosine((d2 + 1 - r2) / (2 * distance)));
  const planetAngle = Math.acos(cosine((d2 + r2 - 1) / (2 * distance * radius)));
  const kite = Math.sqrt(
    Math.max(0, (1 + radius - distance) * (distance + 1 - radius) * (distance - 1 + radius) * (distance + 1 + radius)),
  );
  return Math.max(0, Math.min(1, (starAngle + r2 * planetAngle - 0.5 * kite) / Math.PI));
}

export function transitDepths(planet: TransitPlanet, type: SpectralType, sight: Vec, sourceYear: number) {
  const period = Math.sqrt(planet.orbit_au ** 3 / stellarMass(type));
  const phase = 2 * Math.PI * ((sourceYear / period + planet.phase_turns) % 1);
  const lon = planet.pole_lon,
    lat = planet.pole_lat;
  // An orthonormal basis in the orbital plane, expressed in source coordinates.
  const x = -Math.cos(phase) * Math.sin(lon) - Math.sin(phase) * Math.sin(lat) * Math.cos(lon);
  const y = Math.cos(phase) * Math.cos(lon) - Math.sin(phase) * Math.sin(lat) * Math.sin(lon);
  const z = Math.sin(phase) * Math.cos(lat);
  const forward = x * sight[0] + y * sight[1] + z * sight[2];
  let optical = 0,
    oxygen = 0,
    water = 0;
  if (forward > 0) {
    const stellarKm = SOLAR_RADIUS_KM * stellarRadiusSolar[type];
    const separation =
      ((planet.orbit_au * AU_KM) / stellarKm) *
      Math.hypot(x - forward * sight[0], y - forward * sight[1], z - forward * sight[2]);
    const depth = (height: number) => coveredFraction(separation, (planet.radius_km + height) / stellarKm);
    optical = depth(0);
    oxygen = Math.max(0, depth(planet.oxygen_height_km) - optical);
    water = Math.max(0, depth(planet.water_height_km) - optical);
  }
  return { optical, oxygen, water };
}
