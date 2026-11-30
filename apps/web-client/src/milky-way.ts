import * as THREE from 'three';
import type {PresentationProfile, QualityTier} from '@stars/client-core';
import {color} from '@stars/ui-tokens';

const SOLAR_RADIUS_KPC = 8.15;
const SOLAR_AZIMUTH_RAD = 1.80;
const SOLAR_Z_KPC = 0.021;
const BAR_ANGLE_RAD = SOLAR_AZIMUTH_RAD - (30 * Math.PI) / 180;
const DEFAULT_FIXTURE_KEY = '00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002:1';
const NOISE_SIZE = 64;

interface SkyTierSpec {
  faceSize: number;
  raySteps: number;
  starCount: number;
}

const TIER_SPECS: Record<QualityTier, SkyTierSpec> = {
  minimal: {faceSize: 256, raySteps: 40, starCount: 2800},
  low: {faceSize: 320, raySteps: 48, starCount: 4800},
  basic: {faceSize: 416, raySteps: 56, starCount: 7800},
  standard: {faceSize: 512, raySteps: 64, starCount: 12000},
  enhanced: {faceSize: 640, raySteps: 72, starCount: 17000},
  ultra: {faceSize: 768, raySteps: 80, starCount: 23000},
};

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Builds the orthogonal SO(3) matrix mapping a seat-local unit direction vector
 * into heliocentric Galactic Cartesian coordinates.
 */
function buildGalacticFromLocalMatrix(seatKey: string): THREE.Matrix3 {
  const uGC = new THREE.Vector3(-Math.cos(SOLAR_AZIMUTH_RAD), -Math.sin(SOLAR_AZIMUTH_RAD), 0).normalize();
  const uL90 = new THREE.Vector3(Math.sin(SOLAR_AZIMUTH_RAD), -Math.cos(SOLAR_AZIMUTH_RAD), 0).normalize();
  const uNGP = new THREE.Vector3(0, 0, 1);

  const celLook = new THREE.Vector3(
    Math.cos(THREE.MathUtils.degToRad(20)) * Math.cos(THREE.MathUtils.degToRad(-12)),
    Math.cos(THREE.MathUtils.degToRad(20)) * Math.sin(THREE.MathUtils.degToRad(-12)),
    Math.sin(THREE.MathUtils.degToRad(20)),
  ).normalize();
  const bubLook = new THREE.Vector3(2 - 7, 0 - 5, 0 - 9).normalize();

  let localNGP = new THREE.Vector3().crossVectors(bubLook, celLook).normalize();
  let localGC = celLook.clone().sub(localNGP.clone().multiplyScalar(celLook.dot(localNGP))).normalize();
  let localL90 = new THREE.Vector3().crossVectors(localNGP, localGC).normalize();

  // Center the Sagittarius Bulge, Pipe Nebula & Great Rift right in the initial Celestial Sphere viewport
  let planeLongitudeOffset = THREE.MathUtils.degToRad(-4);

  if (seatKey !== 'default' && seatKey !== DEFAULT_FIXTURE_KEY) {
    const rand = mulberry32(hashSeed(seatKey));
    planeLongitudeOffset = rand() * Math.PI * 2;
    const tiltAxis = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
    const tiltQuat = new THREE.Quaternion().setFromAxisAngle(tiltAxis, (rand() - 0.5) * 0.9);
    localNGP = localNGP.applyQuaternion(tiltQuat).normalize();
    localGC = localGC.applyQuaternion(tiltQuat);
    localGC.sub(localNGP.clone().multiplyScalar(localGC.dot(localNGP))).normalize();
    localL90 = new THREE.Vector3().crossVectors(localNGP, localGC).normalize();
  }

  const cosOff = Math.cos(planeLongitudeOffset);
  const sinOff = Math.sin(planeLongitudeOffset);
  const e1 = localGC.clone().multiplyScalar(cosOff).addScaledVector(localL90, sinOff).normalize();
  const e2 = new THREE.Vector3().crossVectors(localNGP, e1).normalize();
  const e3 = localNGP;

  const gMat = new THREE.Matrix3().set(
    uGC.x, uL90.x, uNGP.x,
    uGC.y, uL90.y, uNGP.y,
    uGC.z, uL90.z, uNGP.z,
  );
  const eTransposed = new THREE.Matrix3().set(
    e1.x, e1.y, e1.z,
    e2.x, e2.y, e2.z,
    e3.x, e3.y, e3.z,
  );
  return gMat.multiply(eTransposed);
}

function buildSeamlessNoiseField(): {bytes: Uint8Array; sample: (ux: number, uy: number, uz: number) => number} {
  const size = NOISE_SIZE;
  const accum = new Float32Array(size * size * size);
  const rand = mulberry32(904177);

  for (const [grid, amp] of [[3, 0.46], [6, 0.30], [12, 0.16], [24, 0.08]] as const) {
    const lattice = Float32Array.from({length: grid * grid * grid}, rand);
    const at = (x: number, y: number, z: number) =>
      lattice[((z % grid) * grid + (y % grid)) * grid + (x % grid)]!;

    for (let z = 0; z < size; z++) {
      const wz = (z * grid) / size;
      const z0 = Math.floor(wz);
      const fz = wz - z0;
      const sz = fz * fz * (3 - 2 * fz);
      for (let y = 0; y < size; y++) {
        const wy = (y * grid) / size;
        const y0 = Math.floor(wy);
        const fy = wy - y0;
        const sy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < size; x++) {
          const wx = (x * grid) / size;
          const x0 = Math.floor(wx);
          const fx = wx - x0;
          const sx = fx * fx * (3 - 2 * fx);

          const c00 = at(x0, y0, z0) * (1 - sx) + at(x0 + 1, y0, z0) * sx;
          const c10 = at(x0, y0 + 1, z0) * (1 - sx) + at(x0 + 1, y0 + 1, z0) * sx;
          const c01 = at(x0, y0, z0 + 1) * (1 - sx) + at(x0 + 1, y0, z0 + 1) * sx;
          const c11 = at(x0, y0 + 1, z0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1, z0 + 1) * sx;
          const c0 = c00 * (1 - sy) + c10 * sy;
          const c1 = c01 * (1 - sy) + c11 * sy;
          accum[(z * size + y) * size + x]! += amp * (c0 * (1 - sz) + c1 * sz);
        }
      }
    }
  }

  const bytes = new Uint8Array(accum.length);
  for (let i = 0; i < accum.length; i++) {
    bytes[i] = Math.max(0, Math.min(255, Math.round(accum[i]! * 255)));
  }

  // Exact CPU trilinear sampler matching GLSL texture(uNoise3D, uvw) so resolved stars share the SAME Great Rift clouds!
  const wrap = (v: number) => {
    const f = v - Math.floor(v);
    return f * size;
  };
  const atTex = (ix: number, iy: number, iz: number) =>
    accum[(((iz & 63) * 64 + (iy & 63)) * 64) + (ix & 63)]!;

  const sample = (ux: number, uy: number, uz: number): number => {
    const gx = wrap(ux);
    const gy = wrap(uy);
    const gz = wrap(uz);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const z0 = Math.floor(gz);
    const fx = gx - x0;
    const fy = gy - y0;
    const fz = gz - z0;
    const c00 = atTex(x0, y0, z0) * (1 - fx) + atTex(x0 + 1, y0, z0) * fx;
    const c10 = atTex(x0, y0 + 1, z0) * (1 - fx) + atTex(x0 + 1, y0 + 1, z0) * fx;
    const c01 = atTex(x0, y0, z0 + 1) * (1 - fx) + atTex(x0 + 1, y0, z0 + 1) * fx;
    const c11 = atTex(x0, y0 + 1, z0 + 1) * (1 - fx) + atTex(x0 + 1, y0 + 1, z0 + 1) * fx;
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  };

  return {bytes, sample};
}

let cachedNoiseField: {bytes: Uint8Array; sample: (ux: number, uy: number, uz: number) => number} | undefined;
function getNoiseField(): {bytes: Uint8Array; sample: (ux: number, uy: number, uz: number) => number} {
  return (cachedNoiseField ??= buildSeamlessNoiseField());
}

function createNoise3DTexture(bytes: Uint8Array): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(bytes, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Evaluates foreground Gould-Belt / Great-Rift molecular cloud optical depth along galDir
 * on the CPU using the exact same 3D noise field as BAKE_FRAGMENT!
 */
function sampleForegroundRiftTau(
  sunPos: THREE.Vector3,
  galDir: THREE.Vector3,
  sample3D: (x: number, y: number, z: number) => number,
): number {
  if (Math.abs(galDir.z) > 0.32) return 0;
  const fbm = (px: number, py: number, pz: number) => {
    const ux = px * 0.085;
    const uy = py * 0.085;
    const uz = pz * 0.42;
    const n0 = sample3D(ux, uy, uz);
    const w = (n0 - 0.5) * 0.22;
    const n1 = sample3D(ux * 2.3 + w + 0.37, uy * 2.3 + w + 0.37, uz * 2.3 + w + 0.37);
    const n2 = sample3D(ux * 5.1 - w * 1.4 + 0.71, uy * 5.1 - w * 1.4 + 0.71, uz * 5.1 - w * 1.4 + 0.71);
    return n0 * 0.52 + n1 * 0.32 + n2 * 0.16;
  };

  let tau = 0;
  for (const [s, ds] of [[0.22, 0.20], [0.48, 0.30], [0.85, 0.42], [1.35, 0.55], [2.05, 0.75]] as const) {
    const px = sunPos.x + galDir.x * s;
    const py = sunPos.y + galDir.y * s;
    const pz = sunPos.z + galDir.z * s;
    const zShift = 0.058 * Math.sin(px * 0.85 + py * 0.65) + 0.032 * Math.cos(px * 1.9 - py * 1.4);
    const vert = Math.exp(-0.5 * Math.pow((pz - zShift) / 0.088, 2));
    if (vert < 0.03) continue;
    const n = fbm(px * 1.65 + 0.35, py * 1.65 - 0.18, pz * 1.35 + 0.11);
    const cloud = Math.pow(smoothstep01(0.48, 0.68, n), 1.15);
    const nearBelt = Math.exp(-Math.pow((s - 0.78) / 0.85, 2));
    tau += 12.5 * nearBelt * cloud * vert * ds;
  }
  return tau;
}

const BAKE_VERTEX = `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BAKE_FRAGMENT = `
precision highp float;
precision highp sampler3D;

in vec2 vUv;
uniform mat3 uGalacticFromLocal;
uniform sampler3D uNoise3D;
uniform vec3 uSunPosKpc;
uniform vec2 uBarCosSin;
uniform int uFaceIndex;
uniform int uSteps;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const float SOLAR_AZIMUTH = 1.80;

vec3 cubeFaceDirection(int face, vec2 uv) {
  float s = uv.x * 2.0 - 1.0;
  float t = uv.y * 2.0 - 1.0;
  if (face == 0) return normalize(vec3( 1.0, -t, -s));
  if (face == 1) return normalize(vec3(-1.0, -t,  s));
  if (face == 2) return normalize(vec3( s,  1.0,  t));
  if (face == 3) return normalize(vec3( s, -1.0, -t));
  if (face == 4) return normalize(vec3( s, -t,  1.0));
  return normalize(vec3(-s, -t, -1.0));
}

vec3 evaluateSpiralArms(float rKpc, float theta) {
  if (rKpc < 2.6 || rKpc > 16.5) return vec3(0.0);
  float rawBeta = SOLAR_AZIMUTH - theta;

  const vec4 armsA[4] = vec4[4](
    vec4(4.91, 0.4014, 0.228, 0.54), // Scutum-Centaurus (Major Arm 1)
    vec4(8.87, 0.6981, 0.168, 0.58), // Perseus (Major Arm 2)
    vec4(6.04, 0.4189, 0.195, 0.45), // Sagittarius-Carina
    vec4(4.46, 0.3142, 0.205, 0.44)  // Norma-Outer
  );
  const float armBoost[4] = float[4](1.48, 1.32, 1.12, 0.92);

  float broadArm = 0.0;
  float youngSpine = 0.0;
  float shockDust = 0.0;

  for (int i = 0; i < 4; i++) {
    vec4 a = armsA[i];
    for (int wrap = -1; wrap <= 1; wrap++) {
      float b = rawBeta + float(wrap) * TAU;
      float rArm = a.x * exp(-(b - a.y) * a.z);
      if (rArm < 3.0 || rArm > 15.8) continue;
      float delta = rKpc - rArm;
      float w = a.w * (0.88 + 0.04 * rArm);
      float boost = armBoost[i];
      broadArm += boost * exp(-0.5 * pow((delta - 0.05) / (w * 1.35), 2.0));
      youngSpine += boost * exp(-0.5 * pow((delta - 0.02) / (w * 0.62), 2.0));
      shockDust += boost * exp(-0.5 * pow((delta + w * 0.38) / (w * 0.45), 2.0));
    }
  }

  float bLocal = mod(rawBeta + PI, TAU) - PI;
  if (bLocal > -0.38 && bLocal < 0.88) {
    float rLoc = 8.28 * exp(-(bLocal - 0.157) * 0.202);
    float dLoc = rKpc - rLoc;
    float envLoc = smoothstep(-0.38, -0.05, bLocal) * smoothstep(0.88, 0.48, bLocal);
    broadArm += 1.05 * envLoc * exp(-0.5 * pow(dLoc / 0.48, 2.0));
    youngSpine += 1.15 * envLoc * exp(-0.5 * pow(dLoc / 0.26, 2.0));
    shockDust += 0.85 * envLoc * exp(-0.5 * pow((dLoc + 0.16) / 0.22, 2.0));
  }

  float innerGate = smoothstep(2.7, 4.1, rKpc) * smoothstep(16.2, 11.8, rKpc);
  return vec3(broadArm, youngSpine, shockDust) * innerGate;
}

// Large-scale (~3.8 kpc macro period) + filamentary 3D FBM so giant star clouds & dark rifts
// do NOT average out along long sightlines!
float sampleFbm(vec3 pKpc) {
  vec3 u = pKpc * vec3(0.085, 0.085, 0.42);
  float n0 = texture(uNoise3D, u).r;
  vec3 warp = vec3(n0 - 0.5) * 0.22;
  float n1 = texture(uNoise3D, u * 2.3 + warp + 0.37).r;
  float n2 = texture(uNoise3D, u * 5.1 - warp * 1.4 + 0.71).r;
  return n0 * 0.52 + n1 * 0.32 + n2 * 0.16;
}

void main() {
  vec3 localDir = cubeFaceDirection(uFaceIndex, vUv);
  vec3 galDir = normalize(uGalacticFromLocal * localDir);

  vec3 accumLight = vec3(0.0);
  vec3 trans = vec3(1.0);

  int N = uSteps;
  float prevS = 0.03;

  for (int i = 0; i < 84; i++) {
    if (i >= N) break;
    float u = (float(i) + 0.5) / float(N);
    float s = 0.03 + 22.5 * pow(u, 2.15);
    float ds = s - prevS;
    prevS = s;

    vec3 p = uSunPosKpc + galDir * s;
    float absZ = abs(p.z);
    if (absZ > 3.8) continue;

    float rXY = length(p.xy);
    if (rXY > 16.5) continue;

    vec2 barXY = vec2(
      p.x * uBarCosSin.x + p.y * uBarCosSin.y,
      -p.x * uBarCosSin.y + p.y * uBarCosSin.x
    );

    float fbmMacro = sampleFbm(p);
    float starCloudMod = 0.48 + 1.08 * smoothstep(0.24, 0.78, fbmMacro);

    // 1. Prominent 3D Boxy/Peanut Sagittarius/Scorpius Galactic Bulge (~30 deg wide x ~18 deg tall swelling!)
    float peanutInner = 0.42 + 0.24 * exp(-pow((abs(barXY.x) - 0.95) / 0.85, 2.0));
    float bulgeInnerR = sqrt(pow(barXY.x / 1.35, 2.0) + pow(barXY.y / 0.92, 2.0) + pow(p.z / peanutInner, 2.0));
    float peanutOuter = 1.08 + 0.42 * exp(-pow((abs(barXY.x) - 1.65) / 1.35, 2.0));
    float bulgeOuterR = sqrt(pow(barXY.x / 2.85, 2.0) + pow(barXY.y / 1.95, 2.0) + pow(p.z / peanutOuter, 2.0));
    float bulgeDensity = (0.64 * exp(-bulgeInnerR * 1.40) + 0.32 * exp(-bulgeOuterR * 1.50)) * (0.72 + 0.52 * smoothstep(0.25, 0.75, fbmMacro));

    // 5-kpc Long Galactic Bar
    float barEnv = pow(abs(barXY.x) / 4.90, 2.1) + pow(abs(barXY.y) / 0.96, 2.0);
    float barDensity = 0.22 * exp(-barEnv) * exp(-absZ / 0.38) * starCloudMod;

    // 2. Patchy Exponential Stellar Disk (visibly brighter toward inner Galaxy than outer anti-center!)
    float diskVert = 0.68 * exp(-absZ / 0.36) + 0.32 * exp(-absZ / 1.05);
    float diskRadial = exp(-rXY / 3.45) + 0.12 * exp(-pow((rXY - 8.0) / 2.4, 2.0));
    float diskDensity = 0.058 * diskRadial * diskVert * starCloudMod * smoothstep(16.0, 11.2, rXY);

    // 3. Clumpy Spiral-Arm Star Clouds & Balmer H II Emission Nebulae
    float theta = atan(p.y, p.x);
    vec3 arms = evaluateSpiralArms(rXY, theta);
    float fbmDetail = sampleFbm(p * 2.4 + vec3(0.61, -0.43, 0.29));
    float cloudClump = smoothstep(0.26, 0.76, fbmMacro * 0.58 + fbmDetail * 0.42);
    float armVert = exp(-0.5 * pow(p.z / 0.27, 2.0));

    float armOldGlow = 0.056 * arms.x * exp(-absZ / 0.34) * (0.45 + 1.05 * cloudClump);
    float armYoungBlue = 0.095 * arms.y * armVert * (0.30 + 1.45 * cloudClump);

    float hiiKnot = pow(smoothstep(0.58, 0.84, fbmDetail), 1.3) * arms.y * exp(-0.5 * pow(p.z / 0.13, 2.0));

    vec3 bulgeColor = mix(vec3(1.00, 0.79, 0.50), vec3(1.00, 0.92, 0.77), clamp(exp(-bulgeInnerR * 1.15), 0.0, 1.0));
    vec3 barColor = vec3(1.00, 0.80, 0.52);
    vec3 diskColor = mix(vec3(0.66, 0.78, 0.98), vec3(0.97, 0.86, 0.69), smoothstep(8.6, 3.2, rXY));
    vec3 youngColor = mix(vec3(0.46, 0.71, 1.00), vec3(0.84, 0.91, 1.00), cloudClump * 0.55);
    vec3 hiiColor = vec3(1.00, 0.21, 0.39);

    vec3 emission = bulgeDensity * bulgeColor
      + barDensity * barColor
      + (diskDensity + armOldGlow) * diskColor
      + armYoungBlue * youngColor
      + (0.20 * hiiKnot) * hiiColor;

    // 4. Ragged Giant Molecular Cloud Rifts (Great Rift, Aquila, Cygnus, Pipe Nebula, Coalsack):
    // High-threshold clumpy clouds leave wide-open golden/blue star-cloud windows while carving deep ebony silhouettes!
    float zWarp = 0.058 * sin(p.x * 0.85 + p.y * 0.65) + 0.032 * cos(p.x * 1.9 - p.y * 1.4);
    float nearBelt = exp(-pow((s - 0.78) / 0.85, 2.0));
    float nearNoise = sampleFbm(vec3(p.xy * 1.65 + vec2(0.35, -0.18), p.z * 1.35 + 0.11));
    float nearTendrils = sampleFbm(p * 4.8 - vec3(1.2, 0.8, -0.4));
    float nearCloud = pow(smoothstep(0.48, 0.68, nearNoise * 0.70 + nearTendrils * 0.30), 1.15);
    float localDarkRift = 13.5 * nearBelt * nearCloud * exp(-0.5 * pow((p.z - zWarp) / 0.088, 2.0));

    // Distant inner-disk & spiral-shock dust lanes
    float dustVert = exp(-0.5 * pow((p.z - zWarp * 0.45) / 0.105, 2.0));
    float farCloud = pow(smoothstep(0.46, 0.72, fbmMacro * 0.58 + nearTendrils * 0.42), 1.25);
    float galacticDust = (0.12 * exp(-rXY / 7.5) + 0.30 * arms.z) * smoothstep(0.9, 2.6, rXY) * dustVert * (0.04 + 3.2 * farCloud);

    float dustKappa = localDarkRift + galacticDust;

    // Opaque ebony cores in dense dark nebulae, with subtle warm CCM89 reddening along translucent cloud rims
    vec3 stepTau = dustKappa * ds * vec3(0.84, 0.94, 1.04);
    vec3 stepTrans = exp(-stepTau);
    vec3 integralFactor = (vec3(1.0) - stepTrans) / max(stepTau, vec3(1e-4));

    accumLight += trans * emission * integralFactor * ds;
    trans *= stepTrans;

    if (max(trans.r, max(trans.g, trans.b)) < 0.008) break;
  }

  // Calibrated to match homepage Milky Way dust-lane contrast while keeping >=85% deep-space darkness.
  float lum = dot(accumLight, vec3(0.25, 0.62, 0.13));
  vec3 lifted = accumLight * (1.0 + 0.16 * smoothstep(0.04, 0.34, lum));
  float coreWarmth = smoothstep(0.55, 2.0, lum);
  vec3 hdr = mix(lifted, vec3(lum * 1.02, lum * 0.96, lum * 0.87), coreWarmth * 0.34);

  vec3 mapped = (1.0 - exp(-hdr * 0.88)) * 0.28;
  mapped = pow(clamp(mapped, 0.0, 1.0), vec3(1.06));

  vec3 bg = vec3(5.0 / 255.0, 7.0 / 255.0, 11.0 / 255.0);
  vec3 finalRgb = clamp(bg + mapped * (1.0 - bg * 0.7), 0.0, 1.0);
  fragColor = vec4(finalRgb, 1.0);
}
`;

const SKYBOX_VERTEX = `
precision highp float;
in vec3 position;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec3 vLocalDir;
void main() {
  vLocalDir = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SKYBOX_FRAGMENT = `
precision highp float;
in vec3 vLocalDir;
uniform samplerCube uSkyCube;
out vec4 fragColor;
void main() {
  fragColor = vec4(texture(uSkyCube, normalize(vLocalDir)).rgb, 1.0);
}
`;

const STARFIELD_VERTEX = `
precision highp float;
in vec3 position;
in vec3 instanceColor;
in vec2 starMeta;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uPixelRatio;
out vec3 vColor;
out float vAlpha;
void main() {
  vColor = instanceColor;
  vAlpha = starMeta.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = starMeta.x * uPixelRatio;
}
`;

const STARFIELD_FRAGMENT = `
precision highp float;
in vec3 vColor;
in float vAlpha;
out vec4 fragColor;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;
  float psf = exp(-r2 * 6.8) + 0.16 * exp(-r2 * 1.9);
  float fade = 1.0 - smoothstep(0.65, 1.0, r2);
  fragColor = vec4(vColor, clamp(vAlpha * psf * fade, 0.0, 1.0));
}
`;

function hexToRgb01(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

interface PendingCubemapBake {
  cubeTarget: THREE.WebGLCubeRenderTarget;
  noise3D: THREE.Data3DTexture;
  bakeMat: THREE.RawShaderMaterial;
  triGeo: THREE.BufferGeometry;
  quadScene: THREE.Scene;
  dummyCam: THREE.Camera;
  nextFace: number;
  localFromGal: THREE.Matrix3;
}

export class MilkyWaySky {
  readonly group = new THREE.Group();
  private cubeTarget: THREE.WebGLCubeRenderTarget | undefined;
  private skyboxMesh: THREE.Mesh | undefined;
  private skyboxMat: THREE.RawShaderMaterial | undefined;
  private starPoints: THREE.Points | undefined;
  private starMat: THREE.RawShaderMaterial | undefined;
  private pendingBake: PendingCubemapBake | undefined;
  private seatKey = '';
  private spec: SkyTierSpec;

  constructor(renderer: THREE.WebGLRenderer, private profile: PresentationProfile, initialSeatKey = 'default') {
    this.spec = TIER_SPECS[profile.tier];
    this.group.name = 'milky-way-sky';
    const normalized = initialSeatKey === DEFAULT_FIXTURE_KEY ? 'default' : initialSeatKey;
    this.rebuildForSeat(normalized, renderer);
  }

  setSeatContext(seatKey: string, renderer: THREE.WebGLRenderer): void {
    const normalized = seatKey === DEFAULT_FIXTURE_KEY ? 'default' : seatKey;
    if (normalized === this.seatKey) return;
    this.seatKey = normalized;
    if (this.skyboxMesh) {
      this.startIncrementalBake(normalized);
    } else {
      this.rebuildForSeat(normalized, renderer);
    }
  }

  setProfile(_renderer: THREE.WebGLRenderer, profile: PresentationProfile): void {
    this.profile = profile;
    const nextSpec = TIER_SPECS[profile.tier];
    if (
      nextSpec.faceSize === this.spec.faceSize &&
      nextSpec.raySteps === this.spec.raySteps &&
      nextSpec.starCount === this.spec.starCount
    ) {
      return;
    }
    this.spec = nextSpec;
    this.startIncrementalBake(this.seatKey || 'default');
  }

  /**
   * Advances any in-flight tier/seat skybox bake by a single cubemap face per frame so
   * upgrading/downgrading never stalls the GPU or blanks the existing skybox.
   */
  stepPendingBake(renderer: THREE.WebGLRenderer): boolean {
    const pending = this.pendingBake;
    if (!pending) return false;
    try {
      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = true;
      pending.bakeMat.uniforms.uFaceIndex!.value = pending.nextFace;
      renderer.setRenderTarget(pending.cubeTarget, pending.nextFace);
      renderer.render(pending.quadScene, pending.dummyCam);
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;

      pending.nextFace++;
      if (pending.nextFace >= 6) {
        const prevCube = this.cubeTarget;
        this.cubeTarget = pending.cubeTarget;
        this.attachSkyboxTexture(this.cubeTarget.texture);
        prevCube?.dispose();

        this.buildResolvedStarfield(pending.localFromGal, renderer.getPixelRatio(), getNoiseField().sample);

        pending.triGeo.dispose();
        pending.bakeMat.dispose();
        pending.noise3D.dispose();
        this.pendingBake = undefined;
      }
      return true;
    } catch {
      this.cancelPendingBake();
      return false;
    }
  }

  syncToCamera(cameraPosition: THREE.Vector3, pixelRatio: number): void {
    this.group.position.copy(cameraPosition);
    if (this.starMat) {
      this.starMat.uniforms.uPixelRatio!.value = pixelRatio;
    }
  }

  private cancelPendingBake(): void {
    if (!this.pendingBake) return;
    this.pendingBake.triGeo.dispose();
    this.pendingBake.bakeMat.dispose();
    this.pendingBake.noise3D.dispose();
    this.pendingBake.cubeTarget.dispose();
    this.pendingBake = undefined;
  }

  private createBakePipeline(galFromLocal: THREE.Matrix3, noiseBytes: Uint8Array): Omit<PendingCubemapBake, 'nextFace' | 'localFromGal'> {
    const cubeTarget = new THREE.WebGLCubeRenderTarget(this.spec.faceSize, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    const noise3D = createNoise3DTexture(noiseBytes);
    const sunPos = new THREE.Vector3(
      SOLAR_RADIUS_KPC * Math.cos(SOLAR_AZIMUTH_RAD),
      SOLAR_RADIUS_KPC * Math.sin(SOLAR_AZIMUTH_RAD),
      SOLAR_Z_KPC,
    );

    const bakeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BAKE_VERTEX,
      fragmentShader: BAKE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uGalacticFromLocal: {value: galFromLocal},
        uNoise3D: {value: noise3D},
        uSunPosKpc: {value: sunPos},
        uBarCosSin: {value: new THREE.Vector2(Math.cos(BAR_ANGLE_RAD), Math.sin(BAR_ANGLE_RAD))},
        uFaceIndex: {value: 0},
        uSteps: {value: this.spec.raySteps},
      },
    });

    const triGeo = new THREE.BufferGeometry();
    triGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const quadScene = new THREE.Scene();
    const quadMesh = new THREE.Mesh(triGeo, bakeMat);
    quadMesh.frustumCulled = false;
    quadScene.add(quadMesh);
    const dummyCam = new THREE.Camera();

    return {cubeTarget, noise3D, bakeMat, triGeo, quadScene, dummyCam};
  }

  private attachSkyboxTexture(texture: THREE.CubeTexture): void {
    if (!this.skyboxMesh) {
      const boxGeo = new THREE.BoxGeometry(500, 500, 500);
      this.skyboxMat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SKYBOX_VERTEX,
        fragmentShader: SKYBOX_FRAGMENT,
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uSkyCube: {value: texture},
        },
      });
      this.skyboxMesh = new THREE.Mesh(boxGeo, this.skyboxMat);
      this.skyboxMesh.frustumCulled = false;
      this.skyboxMesh.renderOrder = -1000;
      this.skyboxMesh.raycast = () => {};
      this.group.add(this.skyboxMesh);
    } else if (this.skyboxMat) {
      this.skyboxMat.uniforms.uSkyCube!.value = texture;
    }
  }

  private startIncrementalBake(seatKey: string): void {
    this.cancelPendingBake();
    const galFromLocal = buildGalacticFromLocalMatrix(seatKey);
    const localFromGal = galFromLocal.clone().transpose();
    try {
      const noiseField = getNoiseField();
      const pipeline = this.createBakePipeline(galFromLocal, noiseField.bytes);
      this.pendingBake = {
        ...pipeline,
        nextFace: 0,
        localFromGal,
      };
    } catch {
      this.cancelPendingBake();
    }
  }

  private rebuildForSeat(seatKey: string, renderer: THREE.WebGLRenderer): void {
    this.cancelPendingBake();
    this.seatKey = seatKey;
    const galFromLocal = buildGalacticFromLocalMatrix(seatKey);
    const localFromGal = galFromLocal.clone().transpose();

    try {
      const noiseField = getNoiseField();
      this.bakeCubemap(renderer, galFromLocal, noiseField.bytes);
      this.buildResolvedStarfield(localFromGal, renderer.getPixelRatio(), noiseField.sample);
    } catch {
      // Degrade gracefully if an environment lacks WebGL2 3D textures or cubemap FBO support.
    }
  }

  private bakeCubemap(renderer: THREE.WebGLRenderer, galFromLocal: THREE.Matrix3, noiseBytes: Uint8Array): void {
    const {cubeTarget, noise3D, bakeMat, triGeo, quadScene, dummyCam} = this.createBakePipeline(galFromLocal, noiseBytes);

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;

    for (let face = 0; face < 6; face++) {
      bakeMat.uniforms.uFaceIndex!.value = face;
      renderer.setRenderTarget(cubeTarget, face);
      renderer.render(quadScene, dummyCam);
    }

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;

    triGeo.dispose();
    bakeMat.dispose();
    noise3D.dispose();

    const prevCube = this.cubeTarget;
    this.cubeTarget = cubeTarget;
    this.attachSkyboxTexture(this.cubeTarget.texture);
    prevCube?.dispose();
  }

  private buildResolvedStarfield(
    localFromGal: THREE.Matrix3,
    pixelRatio: number,
    sample3D: (x: number, y: number, z: number) => number,
  ): void {
    if (this.starPoints) {
      this.starPoints.geometry.dispose();
      this.starMat?.dispose();
      this.group.remove(this.starPoints);
      this.starPoints = undefined;
      this.starMat = undefined;
    }

    const count = this.spec.starCount;
    const positions = new Float32Array(count * 3);
    const colorsBuf = new Float32Array(count * 3);
    const metaBuf = new Float32Array(count * 2);
    const rand = mulberry32(3141592 ^ hashSeed(this.seatKey));

    const palette = {
      O: hexToRgb01(color.star.O),
      B: hexToRgb01(color.star.B),
      A: hexToRgb01(color.star.A),
      F: hexToRgb01(color.star.F),
      G: hexToRgb01(color.star.G),
      K: hexToRgb01(color.star.K),
      M: hexToRgb01(color.star.M),
    };

    const sunPos = new THREE.Vector3(
      SOLAR_RADIUS_KPC * Math.cos(SOLAR_AZIMUTH_RAD),
      SOLAR_RADIUS_KPC * Math.sin(SOLAR_AZIMUTH_RAD),
      SOLAR_Z_KPC,
    );
    const uGC = new THREE.Vector3(-Math.cos(SOLAR_AZIMUTH_RAD), -Math.sin(SOLAR_AZIMUTH_RAD), 0).normalize();
    const uL90 = new THREE.Vector3(Math.sin(SOLAR_AZIMUTH_RAD), -Math.cos(SOLAR_AZIMUTH_RAD), 0).normalize();
    const uNGP = new THREE.Vector3(0, 0, 1);
    const galDir = new THREE.Vector3();
    const localDir = new THREE.Vector3();
    const radius = 460;

    for (let i = 0; i < count; i++) {
      const mode = rand();
      let galL: number;
      let sinB: number;

      if (mode < 0.54) {
        const innerBias = rand() < 0.56;
        galL = innerBias ? (rand() * 2 - 1) * ((rand() + rand()) * 0.70) * Math.PI : (rand() * 2 - 1) * Math.PI;
        const scaleB = innerBias ? 0.17 : 0.23;
        const u = rand() * 2 - 1;
        sinB = Math.max(-0.99, Math.min(0.99, Math.sign(u) * Math.pow(Math.abs(u), 1.65) * 1.95 * scaleB));
      } else if (mode < 0.74) {
        // Sagittarius / Scorpius bulge star clouds (~28 deg x 16 deg)
        galL = (rand() + rand() + rand() - 1.5) * 0.56;
        sinB = (rand() + rand() + rand() - 1.5) * 0.32;
      } else {
        galL = (rand() * 2 - 1) * Math.PI;
        sinB = rand() * 2 - 1;
      }

      const cosB = Math.sqrt(Math.max(0, 1 - sinB * sinB));
      const cL = Math.cos(galL);
      const sL = Math.sin(galL);

      galDir.set(0, 0, 0)
        .addScaledVector(uGC, cosB * cL)
        .addScaledVector(uL90, cosB * sL)
        .addScaledVector(uNGP, sinB)
        .normalize();

      localDir.copy(galDir).applyMatrix3(localFromGal).normalize();

      positions[i * 3] = localDir.x * radius;
      positions[i * 3 + 1] = localDir.y * radius;
      positions[i * 3 + 2] = localDir.z * radius;

      // Sample the EXACT SAME 3D molecular cloud noise field so background stars are occluded by the Great Rift!
      const isForegroundStar = rand() < 0.14;
      const tau = isForegroundStar ? 0 : sampleForegroundRiftTau(sunPos, galDir, sample3D);
      const trans = Math.exp(-tau * 0.86);

      const spec = rand();
      const nearPlane = Math.abs(sinB) < 0.18;
      const nearBulge = Math.abs(galL) < 0.50 && Math.abs(sinB) < 0.26;
      const baseRgb = nearBulge
        ? (spec < 0.24 ? palette.F : spec < 0.60 ? palette.G : spec < 0.88 ? palette.K : palette.M)
        : nearPlane
          ? (spec < 0.15 ? palette.O : spec < 0.40 ? palette.B : spec < 0.68 ? palette.A : spec < 0.86 ? palette.F : palette.K)
          : (spec < 0.16 ? palette.B : spec < 0.44 ? palette.A : spec < 0.74 ? palette.F : spec < 0.92 ? palette.G : palette.K);

      // CCM89 differential reddening for stars shining through cloud edges
      colorsBuf[i * 3] = baseRgb[0] * Math.exp(-tau * 0.12);
      colorsBuf[i * 3 + 1] = baseRgb[1] * Math.exp(-tau * 0.24);
      colorsBuf[i * 3 + 2] = baseRgb[2] * Math.exp(-tau * 0.36);

      const mag = rand();
      metaBuf[i * 2] = 1.00 + Math.pow(mag, 6.5) * 2.05;
      metaBuf[i * 2 + 1] = (0.06 + Math.pow(mag, 3.8) * 0.42) * trans;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('instanceColor', new THREE.BufferAttribute(colorsBuf, 3));
    geo.setAttribute('starMeta', new THREE.BufferAttribute(metaBuf, 2));

    this.starMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: STARFIELD_VERTEX,
      fragmentShader: STARFIELD_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: {value: pixelRatio},
      },
    });

    this.starPoints = new THREE.Points(geo, this.starMat);
    this.starPoints.frustumCulled = false;
    this.starPoints.renderOrder = -999;
    this.starPoints.raycast = () => {};
    this.group.add(this.starPoints);
  }

  dispose(): void {
    this.cancelPendingBake();
    this.skyboxMesh?.geometry.dispose();
    this.skyboxMat?.dispose();
    this.starPoints?.geometry.dispose();
    this.starMat?.dispose();
    this.cubeTarget?.dispose();
    this.group.clear();
  }
}
