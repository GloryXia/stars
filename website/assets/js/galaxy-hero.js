(() => {
  const stage = document.getElementById('hero-stage');
  const backdrop = document.getElementById('galaxy-backdrop') || stage;
  const canvas = document.getElementById('hero-canvas');
  const viewHint = document.getElementById('galaxy-view-hint');
  const geometry = window.StarsGalaxyGeometry;
  if (!stage || !canvas || !geometry) return;

  const TAU = Math.PI * 2;
  const RAD = Math.PI / 180;
  const realMsPerSimYear = 60_000;
  // Representative orbital period at the Sun's radius, used for the homepage's disc rotation.
  // https://science.nasa.gov/sun/facts/
  const solarOrbitSimYears = 230_000_000;
  const initialSimYears = 18;
  const simulationStart = performance.now();
  const initialTilt = 46 * RAD;
  const minTilt = 20 * RAD;
  const maxTilt = 80 * RAD;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (edge0, edge1, x) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const mixColor = (a, b, t) => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];

  // Calibrated stellar blackbody populations + Balmer H II emission + CCM89 interstellar dust extinction
  const colors = {
    starO: [0.42, 0.67, 1.00],
    starB: [0.62, 0.80, 1.00],
    starA: [0.83, 0.90, 1.00],
    starF: [0.98, 0.96, 0.92],
    starG: [1.00, 0.89, 0.73],
    starK: [1.00, 0.77, 0.51],
    starM: [1.00, 0.60, 0.36],
    armBlue: [0.54, 0.75, 1.00],
    armPearl: [0.82, 0.89, 1.00],
    diskWarm: [0.96, 0.87, 0.73],
    barGold: [1.00, 0.83, 0.57],
    bulgeAmber: [1.00, 0.83, 0.58],
    bulgeCream: [1.00, 0.92, 0.79],
    hAlpha: [1.00, 0.22, 0.40],
    hCore: [1.00, 0.64, 0.78],
    // Wavelength-dependent dust optical depth ratios (A_B > A_V > A_R, Cardelli-Clayton-Mathis R_V=3.1)
    dustExtinct: [0.72, 0.87, 0.97],
    dustBarExtinct: [0.68, 0.85, 0.96]
  };

  const profiles = {
    light: {stars: 42000, armGlow: 560, gas: 3200, dust: 2800, hii: 165, sky: 340, dpr: 1.35, frameMs: 32},
    medium: {stars: 76000, armGlow: 900, gas: 5600, dust: 4800, hii: 260, sky: 520, dpr: 1.5, frameMs: 22},
    high: {stars: 124000, armGlow: 1280, gas: 8200, dust: 7200, hii: 360, sky: 780, dpr: 1.7, frameMs: 16}
  };

  // Reid et al. (2019) arm i18n keys matching geometry.arms indices
  const ARM_KEYS = [
    'hero.arm.3kpc',
    'hero.arm.norma',
    'hero.arm.outer',
    'hero.arm.scutum',
    'hero.arm.sagittarius',
    'hero.arm.perseus',
    'hero.arm.local'
  ];

  function randomSource(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Milky Way SBbc spiral structure (Reid et al. 2019; Churchwell et al. 2009; Wegg et al. 2015)
  function buildArmSamplers() {
    const majorSpans = [];
    const allSpans = [];
    const gasSpans = [];
    const probeSamples = [];
    let majorWeight = 0;
    let allWeight = 0;
    let gasWeight = 0;

    geometry.arms.forEach((arm, armIndex) => {
      const isScutum = armIndex === 3;
      const isPerseus = armIndex === 5;
      const isMajor = isScutum || isPerseus;
      const isCarina = armIndex === 4;
      const isLocal = armIndex === 6;

      const betaMin = arm.beta_min;
      const betaMax = isScutum ? 44
        : isPerseus ? 222
        : isCarina ? 68
        : armIndex === 0 ? 58
        : arm.beta_max;

      let last = null;
      let stepCounter = 0;
      for (let beta = betaMin; beta <= betaMax; beta += 0.5) {
        const pitch = beta <= arm.kink_beta ? arm.pitch_before : arm.pitch_after;
        let radius = geometry.kpcToRadius * arm.kink_radius_kpc *
          Math.exp(-(beta - arm.kink_beta) * RAD * Math.tan(pitch * RAD));

        if (isPerseus && beta > 120) {
          radius *= 1 - 0.14 * smoothstep(120, 222, beta);
        }

        const theta = geometry.solarAzimuth - beta * RAD;
        const x = Math.cos(theta) * radius;
        const y = Math.sin(theta) * radius;
        const barRootBlend = isScutum ? smoothstep(6, 42, beta)
          : isPerseus ? smoothstep(184, 220, beta)
          : 0;

        if (radius < 1.05 && stepCounter % 16 === 0) {
          probeSamples.push({x, y, armIndex});
        }
        stepCounter++;

        if (last && radius < 1.06) {
          const dx = x - last[0];
          const dy = y - last[1];
          const length = Math.hypot(dx, dy);
          const outside = arm.observedBeta
            ? Math.max(arm.observedBeta[0] - beta, beta - arm.observedBeta[1], 0)
            : 80;
          const confidence = 0.48 + 0.52 * Math.exp(-Math.pow(outside / 92, 2));

          const rootFade = isScutum ? smoothstep(46, 22, beta)
            : isPerseus ? smoothstep(224, 198, beta)
            : isCarina ? smoothstep(68, 30, beta)
            : armIndex === 0 ? smoothstep(58, 14, beta)
            : 1.0;
          const barTipBoost = isMajor ? 1 + 0.28 * Math.exp(-Math.pow((radius - 0.32) / 0.055, 2)) : 1.0;
          const radialFalloff = Math.exp(-1.38 * Math.max(0, radius - 0.26)) * smoothstep(1.06, 0.73, radius);
          const baseW = length * rootFade * radialFalloff * confidence * barTipBoost;

          if (baseW > 1e-7) {
            const clumping = 0.50
              + 0.28 * Math.sin(13 * x + 19 * y + 1.3 * Math.sin(10 * x - 8 * y))
              + 0.22 * Math.sin(33 * x - 27 * y + 1.8);
            const activity = clamp(clumping * (isCarina || isLocal ? 1.12 : 1.0), 0.14, 1.0);

            const width = clamp(arm.width_kpc, 0.27, 0.52) * geometry.kpcToRadius
              * (isCarina ? 0.94 : isMajor ? 1.24 : 1.04)
              * (1 + 0.55 * barRootBlend)
              * (0.94 + 0.22 * (1 - confidence));

            const spanBase = {
              x: last[0],
              y: last[1],
              dx,
              dy,
              radius,
              angle: Math.atan2(dy, dx),
              width,
              activity,
              isMajor,
              barRootBlend
            };

            const stellarBoost = isMajor ? 1.58 : isLocal ? 1.16 : 0.96;
            allWeight += baseW * stellarBoost;
            allSpans.push({...spanBase, weight: allWeight});

            if (isMajor) {
              majorWeight += baseW * 1.3;
              majorSpans.push({...spanBase, weight: majorWeight});
            }

            const gasBoost = isMajor ? 1.28 : isCarina ? 1.32 : isLocal ? 1.20 : 0.94;
            gasWeight += baseW * gasBoost * (0.52 + 0.72 * activity);
            gasSpans.push({...spanBase, weight: gasWeight});
          }
        }
        last = [x, y];
      }
    });

    const makePicker = (spans, total) => random => {
      const target = random() * total;
      let lo = 0;
      let hi = spans.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid].weight < target) lo = mid + 1;
        else hi = mid;
      }
      return spans[lo];
    };

    return {
      pickAll: makePicker(allSpans, allWeight),
      pickMajor: makePicker(majorSpans, majorWeight),
      pickGas: makePicker(gasSpans, gasWeight),
      probeSamples
    };
  }

  const sharedSamplers = buildArmSamplers();
  const [barLength, barWidth, barAngle] = geometry.bar;
  const cosBar = Math.cos(barAngle);
  const sinBar = Math.sin(barAngle);
  const toBarWorld = (bx, by) => [bx * cosBar - by * sinBar, bx * sinBar + by * cosBar];
  const toBarLocal = (wx, wy) => [wx * cosBar + wy * sinBar, -wx * sinBar + wy * cosBar];

  function classifyGalacticRegion(px, py) {
    const r = Math.hypot(px, py);
    if (r < 0.13) return 'hero.arm.bulge';
    const [bx, by] = toBarLocal(px, py);
    if (Math.abs(bx) < barLength * 0.96 && Math.abs(by) < barWidth * 2.15) {
      return 'hero.arm.bar';
    }
    let bestDistSq = Infinity;
    let bestArm = -1;
    const samples = sharedSamplers.probeSamples;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const dx = px - s.x;
      const dy = py - s.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestArm = s.armIndex;
      }
    }
    if (bestArm >= 0 && bestDistSq < 0.088 * 0.088) {
      return ARM_KEYS[bestArm] || 'hero.arm.disc';
    }
    return 'hero.arm.disc';
  }

  function makeParticles(profile) {
    const random = randomSource(163783);
    const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(TAU * random());
    const exponentialSigned = scale => -scale * Math.log(1 - random()) * (random() < 0.5 ? -1 : 1);
    const diskRadius = scale => -scale * Math.log((1 - random()) * (1 - random()));
    const {pickAll, pickMajor, pickGas} = sharedSamplers;

    const sampleArmPoint = (picker, spread, offset, height, meander = 0) => {
      const span = picker(random);
      const t = random();
      const px0 = span.x + t * span.dx;
      const py0 = span.y + t * span.dy;
      const wave = meander * (0.65 * Math.sin(18 * px0 + 14 * py0) + 0.35 * Math.sin(43 * px0 - 31 * py0));
      const cross = (offset + wave + gaussian() * spread) * span.width;
      return [
        px0 - Math.sin(span.angle) * cross,
        py0 + Math.cos(span.angle) * cross,
        gaussian() * height,
        span.angle,
        span.activity,
        span.radius,
        span.isMajor,
        span.barRootBlend
      ];
    };

    const sampleBar = (widthScale = 1.45, heightScale = 0.026) => {
      const u = random() * 2 - 1;
      const bx = Math.sign(u) * Math.pow(Math.abs(u), 0.78) * barLength * 0.95;
      const absNorm = Math.abs(bx) / barLength;
      const env = Math.pow(Math.max(0.16, 1 - Math.pow(absNorm, 1.9)), 0.52);
      const by = gaussian() * 0.74 * barWidth * widthScale * (0.48 + 0.52 * env);
      const [wx, wy] = toBarWorld(bx, by);
      return [wx, wy, gaussian() * heightScale * (1.45 - 0.55 * absNorm), barAngle, absNorm];
    };

    const sampleBulge = () => {
      const [along, across, vertical] = geometry.bulgeScales;
      const bx = exponentialSigned(along * 1.45);
      const by = exponentialSigned(across * 1.35);
      const peanut = 1 + 0.60 * Math.exp(-Math.pow((Math.abs(bx) - along * 1.1) / (along * 0.9), 2));
      const bz = exponentialSigned(vertical * 5.2 * peanut);
      const [wx, wy] = toBarWorld(bx, by);
      return [wx, wy, bz, barAngle, Math.hypot(bx, by)];
    };

    const sampleDisk = () => {
      const thick = random() < 0.34;
      const hScale = thick ? 0.054 : 0.015;
      for (let tries = 0; tries < 3; tries++) {
        const r = diskRadius(thick ? 0.25 : 0.23);
        if (r > 1.05) continue;
        const theta = random() * TAU;
        const wx = Math.cos(theta) * r;
        const wy = Math.sin(theta) * r;
        if (r < barLength * 0.88) {
          const [bx, by] = toBarLocal(wx, wy);
          const inCavity = Math.abs(by) > barWidth * 1.4 && Math.hypot(bx / (barLength * 0.86), by / (barLength * 0.74)) < 1;
          if (inCavity && random() < 0.25) continue;
        }
        return [wx, wy, gaussian() * hScale, theta, r];
      }
      const r = 0.24 + random() * 0.62;
      const theta = random() * TAU;
      return [Math.cos(theta) * r, Math.sin(theta) * r, gaussian() * hScale, theta, r];
    };

    const sky = [];
    const discLight = [];
    const backBulge = [];
    const frontBulge = [];
    const gas = [];
    const frontGas = [];
    const backStars = [];
    const dust = [];
    const hii = [];
    const frontStars = [];
    const transients = [];

    const put = (target, [x, y, z, angle], size, aspect, color, alpha, seedVal = random()) => {
      target.push(x, y, z, size, aspect, angle, seedVal, color[0], color[1], color[2], alpha);
    };

    // 1. Exponential Galactic Stellar Disk + Inner Ring + Soft 3D Golden Bar
    put(discLight, [0, 0, 0, 0], 1.16, 0.97, [0.46, 0.63, 0.92], 0.088, 0.11);
    put(discLight, [0, 0, 0, 0], 0.88, 0.96, [0.62, 0.75, 0.95], 0.125, 0.19);
    put(discLight, [0, 0, 0, 0], 0.62, 0.94, [0.80, 0.84, 0.92], 0.145, 0.29);
    put(discLight, [0, 0, 0, barAngle], 0.44, 0.78, colors.diskWarm, 0.135, 0.37);

    for (let k = 0; k < 28; k++) {
      const phi = (k / 28) * TAU;
      const [rx, ry] = toBarWorld(barLength * 0.98 * Math.cos(phi), barLength * 0.70 * Math.sin(phi));
      put(discLight, [rx, ry, 0, barAngle + phi + Math.PI * 0.5], 0.115, 0.62, colors.diskWarm, 0.026, 0.15 + k * 0.01);
    }

    for (let i = -8; i <= 8; i++) {
      const frac = i / 8;
      const absF = Math.abs(frac);
      const [bx, by] = toBarWorld(frac * barLength * 0.88, 0);
      const weight = 0.054 * Math.pow(1 - 0.52 * frac * frac, 1.1);
      const barCol = mixColor(colors.bulgeCream, colors.barGold, smoothstep(0.05, 0.85, absF));
      const segSize = 0.140 - 0.036 * absF;
      const barZ = 0.022 * (1.20 - 0.55 * absF);
      put(discLight, [bx, by, -barZ, barAngle], segSize, 0.58, barCol, weight * 0.62, 0.4 + i * 0.02);
      put(frontBulge, [bx, by, barZ, barAngle], segSize * 0.58, 0.58, barCol, weight * 0.28, 0.6 + i * 0.02);
    }

    const armGlowDensity = profiles.high.armGlow / profile.armGlow;
    for (let i = 0; i < profile.armGlow; i++) {
      const picker = i % 3 === 0 ? pickMajor : pickAll;
      const pt = sampleArmPoint(picker, 1.08, 0.12, 0.014, 0.16);
      const r = pt[5];
      const warmBlend = clamp(smoothstep(0.46, 0.25, r) + pt[7] * 0.60, 0, 1);
      const outerTint = mixColor(colors.armBlue, colors.armPearl, 0.56);
      const tint = mixColor(outerTint, colors.barGold, warmBlend * 0.86);
      const size = (0.072 + random() * 0.068) * (pt[6] ? 1.14 : 0.96);
      const alpha = (0.011 + 0.012 * pt[4]) * armGlowDensity;
      put(discLight, pt, size, 0.58 + random() * 0.24, tint, alpha);
    }

    // 2. Plump Volumetric 3D Boxy/Peanut Central Bulge
    const bulgeBackShells = [
      [0.240, 0.74, 0.036, colors.bulgeAmber, 0.14],
      [0.165, 0.78, 0.028, [1.00, 0.85, 0.62], 0.22],
      [0.105, 0.82, 0.018, colors.bulgeCream, 0.34],
      [0.058, 0.86, 0.010, [1.00, 0.95, 0.84], 0.48],
      [0.028, 0.90, 0.004, [1.00, 0.98, 0.91], 0.66]
    ];
    for (const [rad, aspect, zOff, col, alpha] of bulgeBackShells) {
      put(backBulge, [0, 0, -zOff, barAngle], rad, aspect, col, alpha * 0.62, 0.41);
    }
    const bulgeFrontShells = [
      [0.064, 0.84, 0.034, [1.00, 0.88, 0.66], 0.15],
      [0.042, 0.88, 0.022, colors.bulgeCream, 0.24],
      [0.022, 0.92, 0.010, [1.00, 0.98, 0.91], 0.36]
    ];
    for (const [rad, aspect, zOff, col, alpha] of bulgeFrontShells) {
      put(frontBulge, [0, 0, zOff, barAngle], rad, aspect, col, alpha, 0.67);
    }

    for (let i = 0; i < 360; i++) {
      const pt = sampleBulge();
      const radial = pt[4];
      const absZ = Math.abs(pt[2]);
      const col = mixColor(colors.bulgeCream, colors.bulgeAmber, smoothstep(0.02, 0.16, radial + absZ * 0.85));
      const puffAlpha = (0.015 + 0.024 * Math.exp(-radial * 9.5 - absZ * 11));
      if (pt[2] > 0.010) {
        const frontSize = clamp(0.024 + random() * 0.030, 0.020, Math.max(0.024, pt[2] * 1.15));
        put(frontBulge, pt, frontSize, 0.82 + random() * 0.16, col, puffAlpha * 1.15);
      } else {
        const backSize = clamp(0.034 + random() * 0.046, 0.028, Math.max(0.040, absZ * 1.45 + 0.024));
        put(backBulge, pt, backSize, 0.80 + random() * 0.16, col, puffAlpha * 1.05);
      }
    }

    // 3. Flocculent Star-Clouds, Feathery Branches & Multi-Strand Spiral Texture
    const gasDensity = Math.pow(profiles.high.gas / profile.gas, 0.80);
    for (let i = 0; i < profile.gas; i++) {
      const mode = random();
      if (mode < 0.66) {
        const picker = mode < 0.34 ? pickMajor : pickGas;
        const pt = sampleArmPoint(picker, 0.88, 0.06, 0.011, 0.26);
        const r = pt[5];
        const act = pt[4];
        const warmBlend = clamp(smoothstep(0.44, 0.25, r) + pt[7] * 0.55, 0, 1);
        const outerCol = random() < 0.54 ? colors.armBlue : colors.armPearl;
        const tint = mixColor(outerCol, colors.barGold, warmBlend * 0.82);
        const size = (0.022 + random() * 0.042) * (pt[6] ? 1.14 : 0.94);
        const alpha = (0.018 + 0.028 * act) * gasDensity * (0.65 + random() * 0.70);
        put(pt[2] > 0.005 ? frontGas : gas, pt, size, 0.36 + random() * 0.30, tint, alpha);
      } else {
        const pt = sampleArmPoint(pickAll, 0.75, 0.20 + random() * 0.95, 0.011, 0.30);
        pt[3] -= 0.52 + random() * 0.36;
        const warmBlend = smoothstep(0.42, 0.25, pt[5]);
        const tint = mixColor(mixColor(colors.armBlue, colors.armPearl, 0.52), colors.barGold, warmBlend * 0.72);
        put(pt[2] > 0.005 ? frontGas : gas, pt, 0.022 + random() * 0.038, 0.24 + random() * 0.22,
          tint, 0.016 * gasDensity * (0.48 + pt[4]));
      }
    }

    // 4. Fine Shimmering Stellar Granularity
    const starDensity = Math.pow(profiles.high.stars / profile.stars, 0.32);
    const pushStar = (loc, sizePx, tint, alpha) => {
      const target = loc[2] > 0.0018 ? frontStars : backStars;
      put(target, loc, sizePx, 1, tint, alpha);
    };

    const cloudAnchors = [];
    for (let c = 0; c < 360; c++) {
      const picker = c % 2 === 0 ? pickMajor : pickGas;
      cloudAnchors.push(sampleArmPoint(picker, 0.68, 0.06, 0.004, 0.20));
    }

    for (let i = 0; i < profile.stars; i++) {
      const pop = random();
      const spec = random();
      const mag = random();

      if (pop < 0.45) {
        let pt;
        const inStarCloud = pop < 0.11;
        const youngSpine = pop < 0.23;
        if (inStarCloud) {
          const anchor = cloudAnchors[(random() * cloudAnchors.length) | 0];
          const spreadR = 0.013 + random() * 0.028;
          pt = [
            anchor[0] + gaussian() * spreadR,
            anchor[1] + gaussian() * spreadR,
            gaussian() * 0.0045,
            anchor[3],
            anchor[4],
            anchor[5],
            anchor[6],
            anchor[7]
          ];
        } else {
          const picker = pop < 0.31 ? pickMajor : pickAll;
          pt = youngSpine
            ? sampleArmPoint(picker, 0.72, 0.04, 0.007, 0.18)
            : sampleArmPoint(picker, 1.32, 0.22, 0.016, 0.16);
        }
        const r = pt[5];
        const barWarmth = clamp(smoothstep(0.44, 0.25, r) + pt[7] * 0.55, 0, 1);
        let tint;
        if (youngSpine) {
          tint = spec < 0.34 ? colors.starO : spec < 0.74 ? colors.starB : spec < 0.95 ? colors.starA : colors.starM;
        } else {
          tint = spec < 0.24 ? colors.starB : spec < 0.56 ? colors.starA : spec < 0.80 ? colors.starF : colors.starG;
        }
        if (barWarmth > 0.01) tint = mixColor(tint, colors.barGold, barWarmth * 0.78);
        const sizePx = 0.68 + 1.22 * Math.pow(mag, 7.0) + (youngSpine && mag > 0.96 ? 0.50 : 0);
        const lum = (0.022 + 0.092 * Math.pow(mag, 4.5)) * (0.62 + 0.62 * pt[4]) * starDensity;
        pushStar(pt, sizePx, tint, lum);
      } else if (pop < 0.77) {
        const pt = sampleDisk();
        const r = pt[4];
        const tint = spec < 0.18 ? colors.starA : spec < 0.52 ? colors.starF : spec < 0.82 ? colors.starG : colors.starK;
        const sizePx = 0.66 + 1.15 * Math.pow(mag, 7.6);
        const lum = (0.021 + 0.085 * Math.pow(mag, 4.8)) * smoothstep(1.05, 0.70, r) * starDensity;
        pushStar(pt, sizePx, tint, lum);
      } else if (pop < 0.90) {
        const pt = sampleBar(1.45, 0.026);
        const tint = spec < 0.22 ? colors.starF : spec < 0.58 ? colors.starG : spec < 0.88 ? colors.starK : colors.starM;
        const sizePx = 0.68 + 1.18 * Math.pow(mag, 7.4);
        const lum = (0.024 + 0.090 * Math.pow(mag, 4.6)) * starDensity;
        pushStar(pt, sizePx, tint, lum);
      } else {
        const pt = sampleBulge();
        const tint = spec < 0.20 ? colors.starF : spec < 0.56 ? colors.starG : spec < 0.86 ? colors.starK : colors.starM;
        const sizePx = 0.68 + 1.24 * Math.pow(mag, 7.4);
        const lum = (0.026 + 0.098 * Math.pow(mag, 4.6)) * starDensity;
        pushStar(pt, sizePx, tint, lum);
      }
    }

    // 5. Balmer H II Emission Nebulae & Embedded OB Star Associations
    const hiiDensity = Math.pow(profiles.high.hii / profile.hii, 0.75);
    for (let i = 0; i < profile.hii; i++) {
      let cluster;
      if (i % 10 === 0) {
        const side = i % 2 === 0 ? 1 : -1;
        const bx = side * barLength * (0.80 + gaussian() * 0.10);
        const by = -side * barWidth * (0.15 + random() * 0.45) + gaussian() * 0.022;
        const [wx, wy] = toBarWorld(bx, by);
        cluster = [wx, wy, gaussian() * 0.003, barAngle + 0.5, 0.84, barLength, true, 0.5];
      } else {
        cluster = sampleArmPoint(pickGas, 0.52, -0.02 + random() * 0.22, 0.004, 0.20);
      }
      const activity = cluster[4];
      const giant = activity > 0.62 && random() < 0.50;
      const scale = giant ? 1.26 : 0.84;

      put(gas, cluster, (0.012 + random() * 0.015) * scale, 0.68, colors.armBlue, (0.022 + 0.034 * activity) * hiiDensity);
      if (activity > 0.35) {
        put(hii, cluster, (0.0074 + random() * 0.0090) * scale, 0.62 + random() * 0.24,
          colors.hAlpha, (0.088 + 0.13 * activity) * hiiDensity);
        put(hii, cluster, (0.0030 + random() * 0.0038) * scale, 0.78,
          colors.hCore, (0.13 + 0.16 * activity) * hiiDensity);
      }

      const clusterStars = giant ? 7 : 4;
      for (let j = 0; j < clusterStars; j++) {
        const sx = cluster[0] + gaussian() * 0.0052 * scale;
        const sy = cluster[1] + gaussian() * 0.0052 * scale;
        const sz = Math.abs(gaussian() * 0.0024) + 0.0018;
        const hotTint = j % 3 === 0 ? colors.starO : j % 3 === 1 ? colors.starB : colors.starF;
        put(frontStars, [sx, sy, sz, cluster[3]], 0.74 + Math.pow(random(), 4.8) * 1.25, 1,
          hotTint, (0.044 + random() * 0.09) * starDensity);
      }
    }

    // 6. Backlit CCM89 Dark Dust Lanes & Feathered Spurs
    const dustDensity = Math.pow(profiles.high.dust / profile.dust, 0.84);
    for (let i = 0; i < profile.dust; i++) {
      const mode = i / profile.dust;
      if (mode < 0.10) {
        const side = i % 2 === 0 ? 1 : -1;
        const u = 0.20 + 0.78 * Math.pow(random(), 0.82);
        const bx = side * u * barLength * 0.92 + gaussian() * 0.010;
        const laneOffset = 0.30 + 0.44 * Math.pow(u, 0.75) - 0.12 * u * u;
        const by = -side * barWidth * (laneOffset + gaussian() * 0.26);
        const [wx, wy] = toBarWorld(bx, by);
        const slope = -side * (barWidth / barLength) * (0.33 * Math.pow(u, -0.25) - 0.24 * u);
        const laneAngle = barAngle + Math.atan2(slope * side, side);
        const opacity = (0.09 + random() * 0.13) * dustDensity * smoothstep(0.18, 0.48, u) * smoothstep(1.0, 0.78, u);
        put(dust, [wx, wy, gaussian() * 0.0018, laneAngle],
          0.016 + random() * 0.024, 0.24 + random() * 0.18, colors.dustBarExtinct, clamp(opacity, 0, 0.38));
      } else if (mode < 0.62) {
        const picker = mode < 0.38 ? pickMajor : pickGas;
        const pt = sampleArmPoint(picker, 0.46, -0.34, 0.0025, 0.24);
        const radialWindow = smoothstep(0.16, 0.32, pt[5]) * smoothstep(0.96, 0.56, pt[5]);
        const opacity = (0.16 + random() * 0.24) * dustDensity * radialWindow * (0.45 + 0.70 * pt[4]);
        put(dust, pt, 0.015 + random() * 0.028, 0.20 + random() * 0.18,
          colors.dustExtinct, clamp(opacity, 0, 0.62));
      } else {
        const pt = sampleArmPoint(pickAll, 0.72, -0.28 + random() * 1.05, 0.0028, 0.28);
        pt[3] -= 0.56 + random() * 0.34;
        const radialWindow = smoothstep(0.16, 0.30, pt[5]) * smoothstep(0.92, 0.52, pt[5]);
        const opacity = (0.11 + random() * 0.19) * dustDensity * radialWindow * (0.42 + 0.65 * pt[4]);
        put(dust, pt, 0.014 + random() * 0.026, 0.18 + random() * 0.16,
          colors.dustExtinct, clamp(opacity, 0, 0.50));
      }
    }

    // 7. Ambient deep-field background stars (also act as relativistic rush-stream during warp)
    for (let i = 0; i < profile.sky; i++) {
      const light = random();
      const spec = random();
      const tint = spec < 0.18 ? colors.starB : spec < 0.50 ? colors.starA : spec < 0.80 ? colors.starF : colors.starK;
      put(sky, [random() * 2 - 1, random() * 2 - 1, random(), 0],
        0.72 + Math.pow(light, 7.5) * 1.50, 1, tint, 0.05 + Math.pow(light, 2.9) * 0.32);
    }

    // 8. Sparse Galactic Supernova Transients (JWST hairline diffraction glints along spiral arms)
    const transientCount = 18;
    for (let i = 0; i < transientCount; i++) {
      const pt = sampleArmPoint(i % 2 === 0 ? pickMajor : pickGas, 0.45, 0.04, 0.006, 0.15);
      const phase = (i + 0.18 + random() * 0.55) / transientCount;
      const tint = i % 3 === 0 ? [0.88, 0.95, 1.0] : i % 3 === 1 ? [0.76, 0.90, 1.0] : [1.0, 0.96, 0.90];
      put(transients, [pt[0], pt[1], pt[2] + 0.004, 0], 11.0 + random() * 5.0, 1, tint, 0.62, phase);
    }

    return {sky, discLight, backBulge, gas, frontGas, backStars, dust, frontBulge, hii, frontStars, transients};
  }

  const vertexSource = `#version 300 es
    precision highp float;
    precision highp int;
    layout(location=0) in vec3 position;
    layout(location=1) in vec4 shape;
    layout(location=2) in vec4 tint;
    uniform vec2 viewport;
    uniform vec2 center;
    uniform vec2 pointer;
    uniform vec3 camera;
    uniform vec2 focusOffset;
    uniform float radius;
    uniform float time;
    uniform float transientTime;
    uniform float warp;
    uniform int kind;
    out vec2 uv;
    out vec4 color;
    out float seed;
    out float streakAmt;
    vec2 rotate(vec2 p, float a) {
      float c = cos(a), s = sin(a);
      return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    }
    void main() {
      uv = vec2((gl_VertexID & 1) == 0 ? -1. : 1., (gl_VertexID & 2) == 0 ? -1. : 1.);
      bool isSky = kind == 3;
      bool isTransient = kind == 6;
      bool isCloud = kind == 1 || kind == 2 || kind == 4 || kind == 5;
      streakAmt = 0.;
      seed = shape.w;
      color = tint;

      if (isTransient) {
        if (warp > 0.12) {
          gl_Position = vec4(2., 2., 0., 1.);
          return;
        }
        float cyc = fract(transientTime / 270. + seed);
        if (cyc >= 0.017) {
          gl_Position = vec4(2., 2., 0., 1.);
          return;
        }
        float rise = smoothstep(0.0, 0.0028, cyc);
        float fall = exp(-(cyc - 0.0028) * 195.0);
        float env = cyc < 0.0028 ? rise : fall;
        env *= (1. - smoothstep(0.0, 0.12, warp));
        if (env < 0.008) {
          gl_Position = vec4(2., 2., 0., 1.);
          return;
        }
        vec2 relXY = position.xy - focusOffset;
        vec2 plane = rotate(relXY, camera.x);
        float ct = cos(camera.y), st = sin(camera.y);
        float depth = plane.y * st - position.z * ct;
        float perspective = 1. / max(0.18, 1. + depth * .46);
        vec2 projected = rotate(vec2(plane.x, plane.y * ct + position.z * st), camera.z);
        vec2 origin = center + projected * (radius * perspective);
        float sz = shape.x * (0.65 + 0.55 * env) * mix(1., perspective, .5);
        gl_Position = vec4((origin + uv * sz) * 2. / viewport, 0., 1.);
        color.a *= env;
        return;
      }

      if (isSky) {
        vec2 origin;
        float size = shape.x;
        if (warp > 0.001) {
          float warpPow = warp * warp;
          float zTravel = fract(position.z - warpPow * 2.45);
          float depthBlend = mix(1.0, max(0.075, zTravel), smoothstep(0.0, 0.22, warp));
          vec2 dirXY = position.xy;
          if (dot(dirXY, dirXY) < 0.002) dirXY = vec2(0.06, 0.04);
          origin = (dirXY / depthBlend) * viewport * .51;
          float radialPx = length(origin);
          vec2 radialDir = radialPx > 1. ? origin / radialPx : vec2(1., 0.);
          vec2 perpDir = vec2(-radialDir.y, radialDir.x);
          float radialFrac = radialPx / (0.5 * length(viewport));
          float streakLen = warpPow * (16. + 175. * radialFrac) * (1.25 - 0.55 * zTravel);
          float widthPx = max(size * (1. + 0.5 * warp), 0.9);
          vec2 delta = radialDir * (uv.x * (size + streakLen)) + perpDir * (uv.y * widthPx);
          vec2 shiftedOrigin = origin - radialDir * (streakLen * 0.35);
          gl_Position = vec4((shiftedOrigin + delta) * 2. / viewport, 0., 1.);
          float streamFade = smoothstep(0.02, 0.16, zTravel) * smoothstep(0.99, 0.72, zTravel);
          color.rgb = mix(color.rgb, vec3(0.76, 0.92, 1.0), warp * 0.65);
          color.a = mix(color.a, clamp(color.a * 2.8 + 0.14, 0., 0.88) * streamFade, smoothstep(0.0, 0.24, warp));
          streakAmt = clamp(streakLen / 32.0, 0., 1.);
          return;
        }
        origin = position.xy * viewport * .51 + pointer * (2. + 6. * position.z);
        gl_Position = vec4((origin + uv * size) * 2. / viewport, 0., 1.);
        color.a *= .93 + .07 * sin(time * .32 + seed * 37.);
        return;
      }

      vec2 relXY = position.xy - focusOffset;
      vec2 plane = rotate(relXY, camera.x);
      float ct = cos(camera.y), st = sin(camera.y);
      float depth = plane.y * st - position.z * ct;
      float perspective = 1. / max(0.14, 1. + depth * .46);
      vec2 projected = rotate(vec2(plane.x, plane.y * ct + position.z * st), camera.z);
      vec2 origin = center + projected * (radius * perspective);
      float size = isCloud ? shape.x * radius * perspective : shape.x * mix(1., perspective, .75);

      if (isCloud) {
        float maxCloudPx = max(viewport.x, viewport.y) * 1.1;
        size = min(size, maxCloudPx);
        vec2 delta = uv * size;
        vec2 inPlane = rotate(delta * vec2(1., shape.y), shape.z + camera.x);
        float flatten = kind == 5
          ? sqrt(ct * ct + .55 * st * st)
          : kind == 2 ? max(ct, .14) : mix(ct, 1., .22);
        delta = rotate(vec2(inPlane.x, inPlane.y * flatten), camera.z);
        gl_Position = vec4((origin + delta) * 2. / viewport, 0., 1.);
        float cloudWarpFade = 1. - smoothstep(0.38, 0.88, warp);
        color.a *= cloudWarpFade;
      } else if (warp > 0.01) {
        float radialPx = length(origin);
        vec2 radialDir = radialPx > 1. ? origin / radialPx : vec2(1., 0.);
        vec2 perpDir = vec2(-radialDir.y, radialDir.x);
        float radialFrac = radialPx / (0.5 * length(viewport));
        float warpPow = warp * warp;
        float streakLen = warpPow * (8. + 135. * radialFrac);
        float widthPx = max(size * (1. - 0.25 * warp), 0.72);
        vec2 delta = radialDir * (uv.x * (size + streakLen)) + perpDir * (uv.y * widthPx);
        vec2 shiftedOrigin = origin - radialDir * (streakLen * 0.30);
        gl_Position = vec4((shiftedOrigin + delta) * 2. / viewport, 0., 1.);
        color.rgb = mix(color.rgb, vec3(0.78, 0.93, 1.0), warp * 0.58);
        color.a *= 1. + warp * 0.85;
        streakAmt = clamp(streakLen / 28.0, 0., 1.);
      } else {
        vec2 delta = uv * size;
        gl_Position = vec4((origin + delta) * 2. / viewport, 0., 1.);
      }

      float depthShade = kind == 2
        ? clamp(1. - depth * .48, .55, 1.48)
        : kind == 5
          ? clamp(1. - depth * .18, .80, 1.20)
          : clamp(1. - depth * .30, .64, 1.34);
      color.a *= depthShade;
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    precision highp int;
    in vec2 uv;
    in vec4 color;
    in float seed;
    in float streakAmt;
    uniform sampler2D cloudNoise;
    uniform float storageScale;
    uniform int kind;
    out vec4 pixel;
    void main() {
      float r2 = dot(uv, uv);
      if (kind == 6) {
        if (r2 > 1.) discard;
        float core = exp(-r2 * 44.0) + 0.24 * exp(-r2 * 10.0);
        float spikeH = exp(-abs(uv.y) * 28.0) * exp(-abs(uv.x) * 3.8);
        float spikeV = exp(-abs(uv.x) * 28.0) * exp(-abs(uv.y) * 3.8);
        float fade = 1. - smoothstep(0.68, 1.0, r2);
        float light = (core + 0.52 * (spikeH + spikeV)) * fade;
        float a = clamp(color.a * light, 0., 1.);
        pixel = vec4(color.rgb * storageScale, a);
        return;
      }
      if (streakAmt > 0.02) {
        if (abs(uv.x) > 1. || abs(uv.y) > 1.) discard;
        float along = (1. - uv.x * uv.x);
        float across = exp(-uv.y * uv.y * 8.5);
        float headBoost = 0.65 + 0.55 * smoothstep(-0.3, 0.85, uv.x);
        float a = clamp(color.a * along * across * headBoost, 0., 1.);
        pixel = vec4(color.rgb * storageScale, a);
        return;
      }
      if (r2 > 1.) discard;
      float fade = 1. - smoothstep(.62, 1., r2);
      float light;
      if (kind == 4 || kind == 5) {
        light = exp(-r2 * (kind == 5 ? 3.4 : 2.5));
      } else if (kind == 1 || kind == 2) {
        vec2 shift = vec2(seed * 7.97, seed * 3.51);
        vec2 baseUv = vec2(uv.x * .28, uv.y * .80);
        float warpN = texture(cloudNoise, baseUv * .72 + shift).r - .5;
        vec2 warped = baseUv + vec2(warpN * .18, warpN * .32);
        float coarse = texture(cloudNoise, warped + shift).r;
        float mid = texture(cloudNoise, warped * 2.20 + shift.yx).r;
        float fine = texture(cloudNoise, vec2(uv.x * 1.40, uv.y * 3.00) - shift).r;
        float fbm = coarse * .50 + mid * .33 + fine * .17;
        float textureAlpha = kind == 2
          ? smoothstep(.27, .75, fbm)
          : smoothstep(.20, .80, fbm);
        light = exp(-r2 * (kind == 2 ? 2.3 : 2.7)) * textureAlpha;
      } else {
        light = exp(-r2 * 7.4) + .16 * exp(-r2 * 1.95);
      }
      float a = clamp(color.a * light * fade, 0., 1.);
      if (kind == 2) {
        pixel = vec4(color.rgb * a, a);
      } else {
        pixel = vec4(color.rgb * storageScale, a);
      }
    }`;

  const compositeVertex = `#version 300 es
    out vec2 uv;
    void main() {
      uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
      gl_Position = vec4(uv * 2. - 1., 0., 1.);
    }`;

  const compositeFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D galaxyLight;
    uniform float exposureScale;
    uniform float warp;
    out vec4 pixel;
    void main() {
      vec3 bg = vec3(.0196, .0275, .0431);
      vec3 light;
      if (warp > 0.04) {
        vec2 fromCenter = uv - 0.5;
        float ca = warp * warp * 0.0075;
        float rCh = texture(galaxyLight, clamp(uv - fromCenter * ca, 0., 1.)).r;
        float gCh = texture(galaxyLight, uv).g;
        float bCh = texture(galaxyLight, clamp(uv + fromCenter * ca, 0., 1.)).b;
        light = max(vec3(rCh, gCh, bCh) * exposureScale, vec3(0.));
      } else {
        light = max(texture(galaxyLight, uv).rgb * exposureScale, vec3(0.));
      }

      float lum = dot(light, vec3(.25, .62, .13));
      vec3 boosted = light * (1. + .12 * smoothstep(.04, .30, lum));
      // Restrained nuclear core rolloff so the bulge glows warmly without blowing out the darkroom (>=85% dark area)
      float nuclearHot = smoothstep(.78, 3.2, lum);
      vec3 coreWarm = vec3(lum * .96, lum * .90, lum * .80);
      vec3 hdr = mix(boosted, coreWarm, nuclearHot * .48);

      vec3 mapped = (1. - exp(-hdr * .82)) * .78;
      mapped = pow(clamp(mapped, 0., 1.), vec3(1.04));

      vec3 scene = clamp(bg + mapped * (1. - bg * .65), 0., 1.);
      pixel = vec4(scene, 1.);
    }`;

  function cloudTexture(gl) {
    const random = randomSource(40713);
    const size = 256;
    const noise = new Float32Array(size * size);
    for (const [grid, amplitude] of [[4, 0.36], [8, 0.27], [16, 0.19], [32, 0.11], [64, 0.05], [128, 0.02]]) {
      const values = Float32Array.from({length: grid * grid}, random);
      const at = (x, y) => values[(y % grid) * grid + (x % grid)];
      for (let y = 0; y < size; y++) {
        const v = y * grid / size;
        const y0 = Math.floor(v);
        const fy = v - y0;
        const wy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < size; x++) {
          const u = x * grid / size;
          const x0 = Math.floor(u);
          const fx = u - x0;
          const wx = fx * fx * (3 - 2 * fx);
          const top = at(x0, y0) * (1 - wx) + at(x0 + 1, y0) * wx;
          const bottom = at(x0, y0 + 1) * (1 - wx) + at(x0 + 1, y0 + 1) * wx;
          noise[y * size + x] += amplitude * (top * (1 - wy) + bottom * wy);
        }
      }
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE,
      Uint8Array.from(noise, value => Math.round(clamp(value, 0, 1) * 255)));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return texture;
  }

  function createProgram(gl, vertex, fragment) {
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(message);
      }
      return shader;
    };
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = compile(type, source);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(message);
    }
    return program;
  }

  function createRenderer(gl, profile) {
    const program = createProgram(gl, vertexSource, fragmentSource);
    const composite = createProgram(gl, compositeVertex, compositeFragment);
    const compExposure = gl.getUniformLocation(composite, 'exposureScale');
    const compWarp = gl.getUniformLocation(composite, 'warp');
    gl.useProgram(composite);
    gl.uniform1i(gl.getUniformLocation(composite, 'galaxyLight'), 0);
    gl.useProgram(program);
    const u = Object.fromEntries(
      ['viewport', 'center', 'pointer', 'camera', 'focusOffset', 'radius', 'time', 'transientTime', 'warp', 'kind', 'cloudNoise', 'storageScale']
        .map(name => [name, gl.getUniformLocation(program, name)])
    );
    const noise = cloudTexture(gl);
    gl.uniform1i(u.cloudNoise, 0);
    const layers = Object.fromEntries(Object.entries(makeParticles(profile)).map(([name, particles]) => {
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(particles), gl.STATIC_DRAW);
      for (const [index, size, offset] of [[0, 3, 0], [1, 4, 12], [2, 4, 28]]) {
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, gl.FLOAT, false, 44, offset);
        gl.vertexAttribDivisor(index, 1);
      }
      return [name, {vao, count: particles.length / 11}];
    }));
    gl.disable(gl.DEPTH_TEST);
    const light = gl.createTexture();
    const buffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, light);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, light, 0);
    let halfFloat = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    let storedWidth = 0;
    let storedHeight = 0;

    return (width, height, state) => {
      const {
        elapsed, transientTime, galacticRotation,
        centerX, centerY, camYaw, camTilt, camRoll, radius,
        focusX, focusY, exposureMul, warp, pointer
      } = state;

      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      if (storedWidth !== canvas.width || storedHeight !== canvas.height) {
        storedWidth = canvas.width;
        storedHeight = canvas.height;
        gl.bindTexture(gl.TEXTURE_2D, light);
        if (halfFloat) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, storedWidth, storedHeight, 0, gl.RGBA, gl.HALF_FLOAT, null);
          halfFloat = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        }
        if (!halfFloat) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, storedWidth, storedHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        }
      }
      const storageScale = halfFloat ? 1 : 0.22;
      gl.viewport(0, 0, storedWidth, storedHeight);
      gl.useProgram(program);
      gl.enable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D, noise);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.storageScale, storageScale);
      gl.uniform2f(u.viewport, width, height);
      gl.uniform2f(u.center, centerX, centerY);
      gl.uniform2f(u.pointer, pointer.x, pointer.y);
      gl.uniform3f(u.camera, camYaw + galacticRotation, camTilt, camRoll);
      gl.uniform2f(u.focusOffset, focusX, focusY);
      gl.uniform1f(u.radius, radius);
      gl.uniform1f(u.time, elapsed);
      gl.uniform1f(u.transientTime, transientTime);
      gl.uniform1f(u.warp, warp);

      const renderAdditive = (layer, kind) => {
        const entry = layers[layer];
        if (!entry || !entry.count) return;
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
        gl.uniform1i(u.kind, kind);
        gl.bindVertexArray(entry.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.count);
      };

      const renderDustExtinction = () => {
        const entry = layers.dust;
        if (!entry || !entry.count) return;
        gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE);
        gl.uniform1i(u.kind, 2);
        gl.bindVertexArray(entry.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.count);
      };

      renderAdditive('discLight', 4);
      renderAdditive('backBulge', 5);
      renderAdditive('gas', 1);
      renderAdditive('backStars', 0);
      renderDustExtinction();
      renderAdditive('frontBulge', 5);
      renderAdditive('frontGas', 1);
      renderAdditive('hii', 1);
      renderAdditive('frontStars', 0);
      renderAdditive('transients', 6);
      renderAdditive('sky', 3);

      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.useProgram(composite);
      gl.uniform1f(compExposure, (0.54 * exposureMul) / storageScale);
      gl.uniform1f(compWarp, warp);
      gl.bindTexture(gl.TEXTURE_2D, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      return {
        centerX,
        centerY,
        camYaw: camYaw + galacticRotation,
        camTilt,
        camRoll,
        radius,
        focusX,
        focusY
      };
    };
  }

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)');
  const memory = navigator.deviceMemory ?? 8;
  const profile = coarse.matches || memory <= 4 || (navigator.hardwareConcurrency ?? 4) <= 4
    ? profiles.light : (navigator.hardwareConcurrency ?? 4) < 8 ? profiles.medium : profiles.high;

  // DOM references
  const clock = document.getElementById('hero-sim-time');
  const elapsedEl = document.getElementById('hero-elapsed-years');
  const traveledLyEl = document.getElementById('delay-traveled-ly');
  const accelBtn = document.getElementById('scale-accel-btn');
  const accelBadge = document.getElementById('scale-accel-badge');
  const delaySvg = document.getElementById('galaxy-delay-svg');
  const delayPolarGroup = document.getElementById('delay-polar-group');
  const delayAxis = document.getElementById('delay-axis');
  const delayBeam = document.getElementById('delay-beam');
  const delayBeamGrad = document.getElementById('delay-beam-grad');
  const delayFrontGroup = document.getElementById('delay-front-group');
  const delayGcGroup = document.getElementById('delay-gc-group');
  const delaySolGroup = document.getElementById('delay-sol-group');
  const delaySolRipple = document.getElementById('delay-sol-ripple');
  const delayCaptionGroup = document.getElementById('delay-caption-group');
  const delayAccelShells = document.getElementById('delay-accel-shells');
  const probeGroup = document.getElementById('delay-probe-group');
  const probeLine = document.getElementById('delay-probe-line');
  const probeCross = document.getElementById('delay-probe-cross');
  const probeLabel1 = document.getElementById('delay-probe-label1');
  const probeLabel2 = document.getElementById('delay-probe-label2');
  const closingWaveSvg = document.getElementById('closing-wave-circle');

  const warpOverlay = document.getElementById('warp-overlay');
  const warpScaleVal = document.getElementById('warp-scale-val');
  const warpStatusEl = document.getElementById('warp-status');
  const warpCurtain = document.getElementById('warp-curtain');
  const warpPinpoint = document.getElementById('warp-pinpoint');

  const secClosing = document.querySelector('.section-closing');

  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false});
  const target = {x: 0, y: 0};
  const pointer = {x: 0, y: 0};
  const view = {yaw: 0, tilt: initialTilt};

  const solarRadiusNorm = 8.15 * geometry.kpcToRadius;
  const solarDistanceLy = 26000;
  const lyPerUnit = solarDistanceLy / solarRadiusNorm;
  const initialBeamLy = 10000;
  const solarXY = [
    Math.cos(geometry.solarAzimuth) * solarRadiusNorm,
    Math.sin(geometry.solarAzimuth) * solarRadiusNorm
  ];

  // State
  let drag = null;
  let render = null;
  let lastCam = null;
  let request = 0;
  let width = 0;
  let height = 0;
  let elapsed = 0;
  let transientTime = 11.5; // Starts near first gentle spiral-arm supernova (~6s after load)
  let lastFrame = 0;

  // Opening orbital reveal state (one-shot 1.85s cinematic camera lock-in)
  let introActive = !motion.matches;
  let introElapsed = 0;
  const introDuration = 1.85;

  // Hold-to-accelerate state (true scale by default; hold to compare 10^8x galactic time)
  let accelHeld = false;
  let accelBlend = 0;
  let extraSimYears = 0;
  let visualBeamLy = initialBeamLy;
  let patternSpin = 0;
  let solRippleAge = 99;

  // Galactic light-time probe state
  let hoverScreen = null;

  // Scroll choreography smoothed state
  const scrollCam = {cx: 0, cy: 0, yaw: 0, tilt: 0, radiusMul: 1, exposure: 1, delayOpacity: 1, closingWave: 0};
  let scrollCamInited = false;

  // Spacetime warp transition state
  let warpState = null; // { startMs, durationMs, href, startView, startScroll }

  function t(key, vars) {
    if (window.StarsI18n && typeof window.StarsI18n.t === 'function') {
      return window.StarsI18n.t(key, vars);
    }
    return key;
  }

  function formatGroupedInt(n) {
    const rounded = Math.max(0, Math.round(n));
    const locale = window.StarsI18n ? window.StarsI18n.getLocale() : 'zh-CN';
    const str = String(rounded);
    const sep = locale === 'en' ? ',' : ' ';
    return str.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }

  function projectGalacticPoint(px, py, pz, cam, w, h) {
    const relX = px - (cam.focusX || 0);
    const relY = py - (cam.focusY || 0);
    const cy = Math.cos(cam.camYaw), syaw = Math.sin(cam.camYaw);
    const rx = cy * relX - syaw * relY;
    const ry = syaw * relX + cy * relY;
    const ct = Math.cos(cam.camTilt), st = Math.sin(cam.camTilt);
    const depth = ry * st - pz * ct;
    const persp = 1 / Math.max(0.14, 1 + depth * 0.46);
    const tx = rx;
    const ty = ry * ct + pz * st;
    const cr = Math.cos(cam.camRoll), sr = Math.sin(cam.camRoll);
    const projX = cr * tx - sr * ty;
    const projY = sr * tx + cr * ty;
    const ox = cam.centerX + projX * cam.radius * persp;
    const oy = cam.centerY + projY * cam.radius * persp;
    return [w * 0.5 + ox, h * 0.5 - oy];
  }

  function unprojectToGalacticPlane(screenX, screenY, cam, w, h) {
    if (!cam || !cam.radius) return null;
    const ox = screenX - w * 0.5;
    const oy = h * 0.5 - screenY;
    const dx = (ox - cam.centerX) / cam.radius;
    const dy = (oy - cam.centerY) / cam.radius;
    const cr = Math.cos(cam.camRoll), sr = Math.sin(cam.camRoll);
    const ux = cr * dx + sr * dy;
    const uy = -sr * dx + cr * dy;
    const ct = Math.cos(cam.camTilt), st = Math.sin(cam.camTilt);
    const denom = ct - 0.46 * st * uy;
    if (denom <= 0.12) return null;
    const ry = uy / denom;
    const persp = 1 / (1 + 0.46 * ry * st);
    const rx = ux / persp;
    const cy = Math.cos(cam.camYaw), sy = Math.sin(cam.camYaw);
    const relX = cy * rx + sy * ry;
    const relY = -sy * rx + cy * ry;
    return [relX + (cam.focusX || 0), relY + (cam.focusY || 0)];
  }

  function buildPolarRingPath(radiusNorm, cam, w, h) {
    const segs = 64;
    let d = '';
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      const [x, y] = projectGalacticPoint(Math.cos(a) * radiusNorm, Math.sin(a) * radiusNorm, 0, cam, w, h, false);
      d += (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    return d + 'Z';
  }

  function computeScrollTargets() {
    const narrow = window.innerWidth <= 820;
    const pure = stage.classList.contains('is-pure-sky');
    const baseCx = pure ? 0 : narrow ? 0.02 : 0.165;
    const baseCy = pure ? 0 : narrow ? 0.21 : -0.02;

    if (pure || motion.matches) {
      return {
        cx: baseCx,
        cy: baseCy,
        yaw: 0,
        tilt: 0,
        radiusMul: 1,
        exposure: 1,
        delayOpacity: pure ? 0 : 1,
        closingWave: 0
      };
    }

    const vh = Math.max(1, window.innerHeight);
    const sy = window.scrollY || 0;
    const maxScroll = Math.max(vh, document.documentElement.scrollHeight - vh);

    // Phase 1: Enlarge smoothly into a grand full-bleed centered backdrop as user leaves Hero
    const grow = smoothstep(0, vh * 0.88, sy);
    // Phase 2: Once enlarged, glide slowly up/down in continuous vertical parallax with page scroll
    const pan = smoothstep(vh * 0.42, maxScroll, sy);

    const cx = lerp(baseCx, 0.0, grow);
    const enlargedCyStart = narrow ? 0.02 : -0.08;
    const enlargedCyEnd = narrow ? 0.28 : 0.34;
    const cy = lerp(baseCy, enlargedCyStart, grow) + (enlargedCyEnd - enlargedCyStart) * pan;

    const radiusMul = lerp(1.0, narrow ? 1.62 : 1.88, grow);
    // Gentle 3D perspective breathing as you pan vertically past the disc (zero horizontal wobble)
    const yaw = grow * 0.08 + pan * 0.16;
    const tilt = lerp(0, -5 * RAD, grow) + pan * (7 * RAD);
    // Smooth, luminous darkroom brightness after Hero (0.80 keeps the enlarged galaxy vivid while legible)
    const exposure = lerp(1.0, 0.80, smoothstep(vh * 0.06, vh * 0.78, sy));

    const closingStart = secClosing ? Math.max(vh, secClosing.offsetTop - vh * 0.72) : maxScroll - vh * 0.8;
    const closingWave = smoothstep(closingStart, Math.max(closingStart + 120, maxScroll), sy);

    return {
      cx,
      cy,
      yaw,
      tilt,
      radiusMul,
      exposure,
      delayOpacity: 1 - smoothstep(vh * 0.02, vh * 0.22, sy),
      closingWave
    };
  }

  function updateDelayOverlay(cam, dtSec) {
    if (!delaySvg || !delayBeam || !delayGcGroup || !delaySolGroup || !cam) return;
    const pure = stage.classList.contains('is-pure-sky');
    const warpFade = warpState ? (1 - smoothstep(0.0, 0.22, warpState.progress || 0)) : 1;
    const introOverlay = introActive ? smoothstep(0.32, 0.88, introElapsed / introDuration) : 1;
    const overlayOpacity = pure ? 0 : scrollCam.delayOpacity * warpFade * introOverlay;
    delaySvg.style.opacity = overlayOpacity.toFixed(3);
    if (overlayOpacity <= 0.01) return;

    if (delaySvg.getAttribute('viewBox') !== `0 0 ${width} ${height}`) {
      delaySvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }

    const [gcX, gcY] = projectGalacticPoint(0, 0, 0, cam, width, height, false);
    const [solX, solY] = projectGalacticPoint(solarXY[0], solarXY[1], 0, cam, width, height, true);

    // Subtle galactocentric polar rings (10 kly, 26 kly Sol orbit, 48 kly) projected onto z = 0
    if (delayPolarGroup) {
      const rings = delayPolarGroup.children;
      const radii = [10000 / lyPerUnit, solarRadiusNorm, 48000 / lyPerUnit];
      for (let i = 0; i < rings.length && i < radii.length; i++) {
        rings[i].setAttribute('d', buildPolarRingPath(radii[i], cam, width, height));
      }
      delayPolarGroup.style.opacity = (0.35 + accelBlend * 0.55).toFixed(3);
    }

    const beamProgress = (visualBeamLy % solarDistanceLy) / solarDistanceLy;
    const frontX = gcX + (solX - gcX) * beamProgress;
    const frontY = gcY + (solY - gcY) * beamProgress;

    if (delayAxis) {
      delayAxis.setAttribute('x1', frontX.toFixed(2));
      delayAxis.setAttribute('y1', frontY.toFixed(2));
      delayAxis.setAttribute('x2', solX.toFixed(1));
      delayAxis.setAttribute('y2', solY.toFixed(1));
    }

    delayBeam.setAttribute('x1', gcX.toFixed(1));
    delayBeam.setAttribute('y1', gcY.toFixed(1));
    delayBeam.setAttribute('x2', frontX.toFixed(2));
    delayBeam.setAttribute('y2', frontY.toFixed(2));

    if (delayBeamGrad) {
      delayBeamGrad.setAttribute('x1', gcX.toFixed(1));
      delayBeamGrad.setAttribute('y1', gcY.toFixed(1));
      delayBeamGrad.setAttribute('x2', frontX.toFixed(2));
      delayBeamGrad.setAttribute('y2', frontY.toFixed(2));
    }

    delayGcGroup.setAttribute('transform', `translate(${gcX.toFixed(1)}, ${gcY.toFixed(1)})`);
    delaySolGroup.setAttribute('transform', `translate(${solX.toFixed(1)}, ${solY.toFixed(1)})`);
    if (delayFrontGroup) {
      delayFrontGroup.setAttribute('transform', `translate(${frontX.toFixed(2)}, ${frontY.toFixed(2)})`);
      const frontLabel = delayFrontGroup.querySelector('.delay-front-label');
      if (frontLabel) {
        // Prevent label collision with Galactic Center or Sol labels when beam nears either endpoint
        const labelAlpha = smoothstep(0.06, 0.16, beamProgress) * (1 - smoothstep(0.68, 0.84, beamProgress));
        frontLabel.style.opacity = labelAlpha.toFixed(3);
      }
    }

    if (delayCaptionGroup) {
      const capX = clamp((gcX + solX) * 0.5, 72, Math.max(88, width - 72));
      const capY = clamp(Math.max(gcY, solY) + 28, 80, height - 92);
      delayCaptionGroup.setAttribute('transform', `translate(${capX.toFixed(1)}, ${capY.toFixed(1)})`);
    }

    // 600 ms cyan arrival ripple at Sol when accelerated beam or clicked probe light arrives
    if (delaySolRipple) {
      solRippleAge += dtSec;
      if (solRippleAge < 0.65) {
        const u = solRippleAge / 0.65;
        const r = 4 + 26 * (1 - Math.pow(1 - u, 2.2));
        delaySolRipple.setAttribute('r', r.toFixed(1));
        delaySolRipple.setAttribute('stroke-opacity', (0.85 * (1 - u)).toFixed(3));
        delaySolRipple.style.display = '';
      } else {
        delaySolRipple.style.display = 'none';
      }
    }

    // Ancient radiation wave shells blooming along spiral arms during ×10^8 time acceleration
    if (delayAccelShells) {
      const shells = delayAccelShells.children;
      if (accelBlend > 0.04) {
        delayAccelShells.style.display = '';
        const anchors = [
          [-0.44, 0.24, 0.0],
          [0.42, -0.28, 0.34],
          [-0.18, -0.52, 0.67]
        ];
        for (let i = 0; i < shells.length && i < anchors.length; i++) {
          const [ax, ay, ph] = anchors[i];
          const [sx, sy] = projectGalacticPoint(ax, ay, 0, cam, width, height, true);
          const cyc = ((elapsed * 0.42) + ph) % 1;
          const rx = (8 + cyc * 58) * (cam.radius / 380);
          const ry = rx * Math.max(0.28, Math.cos(cam.camTilt));
          shells[i].setAttribute('cx', sx.toFixed(1));
          shells[i].setAttribute('cy', sy.toFixed(1));
          shells[i].setAttribute('rx', Math.max(2, rx).toFixed(1));
          shells[i].setAttribute('ry', Math.max(1.5, ry).toFixed(1));
          const fade = Math.sin(cyc * Math.PI) * (1 - cyc * 0.35) * accelBlend * 0.55;
          shells[i].setAttribute('stroke-opacity', fade.toFixed(3));
        }
      } else {
        delayAccelShells.style.display = 'none';
      }
    }

    // Galactic Light-Time Probe on hover
    if (probeGroup) {
      let showProbe = false;
      if (hoverScreen && !drag && !warpState && !pure && scrollCam.delayOpacity > 0.65 && !coarse.matches) {
        const gPt = unprojectToGalacticPlane(hoverScreen.x, hoverScreen.y, cam, width, height);
        if (gPt) {
          const [gx, gy] = gPt;
          const rNorm = Math.hypot(gx, gy);
          if (rNorm <= 1.02) {
            const dSolLy = Math.hypot(gx - solarXY[0], gy - solarXY[1]) * lyPerUnit;
            // Avoid clutter right on top of Sol or Galactic Center labels
            if (dSolLy > 1800 && rNorm > 0.05) {
              showProbe = true;
              const regionKey = classifyGalacticRegion(gx, gy);
              const regionName = t(regionKey);
              const distText = `${t('hero.probe.fromSol')} ${formatGroupedInt(dSolLy)} ly`;
              const emitYear = 2026 - Math.round(dSolLy);
              let epochText;
              if (dSolLy < 500) {
                epochText = t('hero.probe.now');
              } else if (emitYear <= 0) {
                epochText = t('hero.probe.bce', {year: formatGroupedInt(1 - emitYear)});
              } else {
                epochText = t('hero.probe.ce', {year: formatGroupedInt(emitYear)});
              }

              probeLine.setAttribute('x1', hoverScreen.x.toFixed(1));
              probeLine.setAttribute('y1', hoverScreen.y.toFixed(1));
              probeLine.setAttribute('x2', solX.toFixed(1));
              probeLine.setAttribute('y2', solY.toFixed(1));
              probeCross.setAttribute('transform', `translate(${hoverScreen.x.toFixed(1)}, ${hoverScreen.y.toFixed(1)})`);

              const flipLeft = hoverScreen.x > width - 250;
              const tx = flipLeft ? hoverScreen.x - 14 : hoverScreen.x + 14;
              const anchor = flipLeft ? 'end' : 'start';
              const ty = clamp(hoverScreen.y - 8, 92, height - 108);
              probeLabel1.setAttribute('x', tx.toFixed(1));
              probeLabel1.setAttribute('y', ty.toFixed(1));
              probeLabel1.setAttribute('text-anchor', anchor);
              probeLabel1.textContent = `${regionName} · ${distText}`;
              probeLabel2.setAttribute('x', tx.toFixed(1));
              probeLabel2.setAttribute('y', (ty + 14).toFixed(1));
              probeLabel2.setAttribute('text-anchor', anchor);
              probeLabel2.textContent = epochText;
            }
          }
        }
      }
      probeGroup.style.opacity = showProbe ? '1' : '0';
    }
  }

  function updateClosingWave() {
    if (!closingWaveSvg) return;
    if (scrollCam.closingWave < 0.08 || motion.matches) return;
    const cyc = (elapsed * 0.14) % 1;
    const r = 18 + cyc * 140;
    const op = Math.sin(cyc * Math.PI) * (1 - cyc * 0.45) * 0.42 * scrollCam.closingWave;
    closingWaveSvg.setAttribute('r', r.toFixed(1));
    closingWaveSvg.setAttribute('stroke-opacity', op.toFixed(3));
  }

  // Synthesized ultra-restrained Web Audio warp dive sound (unlocked cleanly by user click)
  function playWarpDiveAudio() {
    if (motion.matches) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.exponentialRampToValueAtTime(0.11, now + 0.18);
      master.gain.exponentialRampToValueAtTime(0.06, now + 0.95);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 1.24);
      master.connect(ctx.destination);

      // Deep sub-harmonic gravitational dive sweep
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(68, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 1.15);
      osc.connect(master);
      osc.start(now);
      osc.stop(now + 1.26);

      // Filtered cosmic air rush (bandpass noise sweeping upward slightly for relativistic Doppler cue)
      const bufSize = Math.floor(ctx.sampleRate * 1.25);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.45;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(2.6, now);
      filter.frequency.setValueAtTime(140, now);
      filter.frequency.exponentialRampToValueAtTime(620, now + 0.98);
      filter.frequency.exponentialRampToValueAtTime(220, now + 1.22);
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.32, now);
      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(master);
      noise.start(now);
      noise.stop(now + 1.25);

      setTimeout(() => { try { ctx.close(); } catch (_) {} }, 1450);
    } catch (_) { /* Audio is purely optional */ }
  }

  function formatWarpScaleLy(ly) {
    if (ly >= 1000) return `${formatGroupedInt(ly)} ly`;
    if (ly >= 100) return `${Math.round(ly)} ly`;
    if (ly >= 10) return `${ly.toFixed(1)} ly`;
    return `${ly.toFixed(2)} ly`;
  }

  function buildWarpTargetUrl(rawHref) {
    try {
      const url = new URL(rawHref, window.location.href);
      url.searchParams.set('entry', 'warp');
      return url.toString();
    } catch (_) {
      return rawHref + (rawHref.includes('?') ? '&entry=warp' : '?entry=warp');
    }
  }

  function triggerWarp(rawHref) {
    if (warpState) return;
    const targetUrl = buildWarpTargetUrl(rawHref);

    // Prefetch destination immediately during dive
    try {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = rawHref;
      document.head.appendChild(link);
    } catch (_) {}

    try {
      sessionStorage.setItem('stars.warpEntry', String(Date.now()));
    } catch (_) {}

    if (motion.matches || !render) {
      document.body.classList.add('is-warping');
      if (warpOverlay) warpOverlay.hidden = false;
      if (warpCurtain) warpCurtain.style.opacity = '1';
      setTimeout(() => { window.location.href = targetUrl; }, 190);
      return;
    }

    introActive = false;
    accelHeld = false;
    hoverScreen = null;

    document.body.classList.add('is-warping');
    if (warpOverlay) {
      warpOverlay.hidden = false;
      warpOverlay.classList.add('is-active');
    }
    if (warpStatusEl) warpStatusEl.textContent = t('warp.status.lock');
    if (warpScaleVal) warpScaleVal.textContent = formatWarpScaleLy(100000);
    if (warpCurtain) warpCurtain.style.opacity = '0';
    if (warpPinpoint) warpPinpoint.style.opacity = '0';

    playWarpDiveAudio();

    warpState = {
      startMs: performance.now(),
      durationMs: 1240,
      href: targetUrl,
      progress: 0,
      navigated: false,
      targetSol: solarXY,
      startCx: scrollCam.cx,
      startCy: scrollCam.cy,
      startYaw: view.yaw + scrollCam.yaw,
      startTilt: clamp(view.tilt + scrollCam.tilt, minTilt, maxTilt),
      startRadiusMul: scrollCam.radiusMul,
      startExposure: scrollCam.exposure
    };
    schedule();
  }

  function resetWarpState() {
    warpState = null;
    document.body.classList.remove('is-warping');
    if (warpOverlay) {
      warpOverlay.hidden = true;
      warpOverlay.classList.remove('is-active');
    }
    if (warpCurtain) warpCurtain.style.opacity = '0';
    if (warpPinpoint) warpPinpoint.style.opacity = '0';
    resetFrame();
  }

  function totalSimYears(nowMs) {
    return Math.max(0, nowMs - simulationStart) / realMsPerSimYear + extraSimYears;
  }

  function updateClock() {
    if (document.hidden) return;
    const passed = totalSimYears(performance.now());
    if (clock) {
      const time = 'T+ ' + (initialSimYears + passed).toFixed(1) + ' YR';
      if (clock.textContent !== time) clock.textContent = time;
    }
    if (elapsedEl) {
      let formatted;
      if (passed >= 1000000) {
        formatted = (passed / 1e6).toFixed(2) + 'M';
      } else if (passed >= 10000) {
        formatted = formatGroupedInt(passed);
      } else {
        formatted = passed.toFixed(2);
      }
      if (elapsedEl.textContent !== formatted) elapsedEl.textContent = formatted;
    }
    if (traveledLyEl) {
      const formatted = passed >= 1000 ? formatGroupedInt(passed) : passed.toFixed(2);
      if (traveledLyEl.textContent !== formatted) traveledLyEl.textContent = formatted;
    }
    if (accelBadge) {
      if (accelBlend > 0.05) {
        const exp = Math.max(1, Math.round(accelBlend * 8));
        accelBadge.textContent = `×10${String(exp).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])}`;
        accelBadge.hidden = false;
      } else {
        accelBadge.hidden = true;
      }
    }
  }

  function schedule() {
    if (request || !render || document.hidden) return;
    request = requestAnimationFrame(frame);
  }

  function frame(now) {
    request = 0;
    if (document.hidden) return;
    const minStep = warpState ? 0 : profile.frameMs - 2;
    if (!lastFrame || motion.matches || now - lastFrame >= minStep) {
      const dtSec = lastFrame && !motion.matches ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
      elapsed += dtSec;
      lastFrame = now;

      if (render && width && height && !gl.isContextLost()) {
        // 1. Update opening orbital reveal
        let introYaw = 0;
        let introTilt = 0;
        let introRadiusMul = 1;
        let introExposure = 1;
        if (introActive && !motion.matches) {
          introElapsed += dtSec;
          const u = clamp(introElapsed / introDuration, 0, 1);
          const ease = 1 - Math.pow(1 - u, 4);
          introYaw = lerp(-0.22, 0, ease);
          introTilt = lerp(16 * RAD, 0, ease);
          introRadiusMul = lerp(0.88, 1.0, ease);
          introExposure = lerp(0.10, 1.0, smoothstep(0.0, 0.62, u));
          if (u >= 1) introActive = false;
        }

        // 2. Update hold-to-accelerate physics
        if (!warpState && !motion.matches) {
          const accelRate = accelHeld ? dtSec * 2.4 : -dtSec * 2.1;
          accelBlend = clamp(accelBlend + accelRate, 0, 1);
          if (accelBlend > 0.001) {
            const accelPow = accelBlend * accelBlend;
            // Rigid density-wave pattern rotation (Lin-Shu pattern speed — spiral arms & bar stay undistorted)
            patternSpin = (patternSpin + dtSec * 0.36 * accelPow) % TAU;
            // Real 10^8x sim-year readout + linear 1.00c beam sweeping 26,000 ly every ~1.7s at peak hold
            extraSimYears += dtSec * Math.pow(10, 1.5 + accelBlend * 5.2);
            const prevMod = visualBeamLy % solarDistanceLy;
            visualBeamLy += dtSec * (solarDistanceLy / 1.75) * accelPow;
            const nextMod = visualBeamLy % solarDistanceLy;
            if (nextMod < prevMod) {
              solRippleAge = 0; // Wavefront reached Sol -> cyan arrival ripple!
            }
            transientTime += dtSec * (1 + accelPow * 28);
            updateClock();
          } else {
            visualBeamLy += dtSec / 60;
            transientTime += dtSec;
          }
        } else {
          transientTime += dtSec;
        }

        // 3. Smooth scroll choreography
        const st = computeScrollTargets();
        if (!scrollCamInited || motion.matches) {
          Object.assign(scrollCam, st);
          scrollCamInited = true;
        } else {
          const damp = 1 - Math.exp(-dtSec * 9.0);
          scrollCam.cx = lerp(scrollCam.cx, st.cx, damp);
          scrollCam.cy = lerp(scrollCam.cy, st.cy, damp);
          scrollCam.yaw = lerp(scrollCam.yaw, st.yaw, damp);
          scrollCam.tilt = lerp(scrollCam.tilt, st.tilt, damp);
          scrollCam.radiusMul = lerp(scrollCam.radiusMul, st.radiusMul, damp);
          scrollCam.exposure = lerp(scrollCam.exposure, st.exposure, damp);
          scrollCam.delayOpacity = st.delayOpacity;
          scrollCam.closingWave = lerp(scrollCam.closingWave, st.closingWave, damp);
        }

        // 4. Smooth 3D pointer parallax (only on Screen 1, never fights drag or warp)
        const allowParallax = !motion.matches && !drag && !warpState && scrollCam.delayOpacity > 0.35;
        const pTargetX = allowParallax ? target.x : 0;
        const pTargetY = allowParallax ? target.y : 0;
        const pDamp = motion.matches ? 1 : (1 - Math.exp(-dtSec * 3.8));
        pointer.x = lerp(pointer.x, pTargetX, pDamp);
        pointer.y = lerp(pointer.y, pTargetY, pDamp);

        const baseRadius = width / height < 0.9
          ? Math.max(width * 0.54, height * 0.32)
          : Math.min(width * 0.39, height * 0.45 / Math.cos(initialTilt));

        let centerX = width * scrollCam.cx;
        let centerY = height * scrollCam.cy;
        let camYaw = -0.18 + view.yaw + scrollCam.yaw + introYaw + pointer.x * 0.068;
        let camTilt = clamp(view.tilt + scrollCam.tilt + introTilt - pointer.y * 0.052, minTilt, maxTilt);
        let camRoll = -0.22 + pointer.x * 0.015;
        let radius = baseRadius * scrollCam.radiusMul * introRadiusMul;
        let focusX = 0;
        let focusY = 0;
        let exposureMul = scrollCam.exposure * introExposure;
        let warpAmount = 0;

        // 5. Relativistic spacetime warp camera choreography
        if (warpState) {
          const u = clamp((now - warpState.startMs) / warpState.durationMs, 0, 1);
          warpState.progress = u;

          // Lock onto Sol quickly (0..0.32), then exponentially dive (0.14..0.96)
          const lockEase = 1 - Math.pow(1 - clamp(u / 0.34, 0, 1), 3);
          const diveRaw = clamp((u - 0.10) / 0.86, 0, 1);
          const diveEase = diveRaw * diveRaw * (0.35 + 0.65 * diveRaw);
          warpAmount = diveEase;

          centerX = width * lerp(warpState.startCx, 0, lockEase);
          centerY = height * lerp(warpState.startCy, 0, lockEase);
          focusX = lerp(0, warpState.targetSol[0], lockEase);
          focusY = lerp(0, warpState.targetSol[1], lockEase);
          camYaw = -0.18 + warpState.startYaw + diveEase * 0.42;
          camTilt = lerp(warpState.startTilt, 74 * RAD, diveEase);
          camRoll = lerp(-0.22, -0.04, lockEase);
          radius = baseRadius * warpState.startRadiusMul * Math.exp(diveEase * 4.45);
          exposureMul = lerp(warpState.startExposure, 1.32, smoothstep(0.0, 0.38, u))
            * (1 - smoothstep(0.84, 0.99, u));

          // Update Avionics scale countdown (100,000 ly -> 1.00 ly)
          if (warpScaleVal) {
            const logLy = lerp(5.0, 0.0, Math.pow(u, 1.45));
            warpScaleVal.textContent = formatWarpScaleLy(Math.pow(10, logLy));
          }
          if (warpStatusEl) {
            if (u > 0.82) warpStatusEl.textContent = t('warp.status.arrive');
            else if (u > 0.28) warpStatusEl.textContent = t('warp.status.dive');
          }
          if (warpPinpoint) {
            // Photosensitive-safe pinpoint convergence glow (peaks softly at u=0.88, never blinds)
            const pin = smoothstep(0.68, 0.88, u) * (1 - smoothstep(0.90, 1.0, u));
            warpPinpoint.style.opacity = (pin * 0.68).toFixed(3);
            warpPinpoint.style.transform = `translate(-50%, -50%) scale(${(0.35 + pin * 1.15).toFixed(3)})`;
          }
          if (warpCurtain) {
            const curtain = smoothstep(0.82, 0.98, u);
            warpCurtain.style.opacity = curtain.toFixed(3);
          }

          if (u >= 1 && !warpState.navigated) {
            warpState.navigated = true;
            window.location.href = warpState.href;
            return;
          }
        }

        // Positive shader angles turn counterclockwise. Viewed from galactic north, the disc rotates clockwise.
        const realSimYears = Math.max(0, now - simulationStart) / realMsPerSimYear;
        const galacticRotation = -TAU * (realSimYears % solarOrbitSimYears) / solarOrbitSimYears - patternSpin;

        lastCam = render(width, height, {
          elapsed,
          transientTime,
          galacticRotation,
          centerX,
          centerY,
          camYaw,
          camTilt,
          camRoll,
          radius,
          focusX,
          focusY,
          exposureMul,
          warp: warpAmount,
          pointer
        });

        updateDelayOverlay(lastCam, dtSec);
        updateClosingWave();

        if (stage.dataset.galaxyState !== 'live') {
          stage.dataset.galaxyState = 'live';
          if (backdrop) backdrop.dataset.galaxyState = 'live';
          if (viewHint) viewHint.hidden = false;
          canvas.removeAttribute('aria-hidden');
          canvas.tabIndex = 0;
        }
      }
    }
    if (!motion.matches || warpState) schedule();
  }

  function resetFrame() {
    lastFrame = 0;
    if (request) cancelAnimationFrame(request);
    request = 0;
    updateClock();
    schedule();
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, profile.dpr, Math.sqrt(2200000 / (width * height)));
    const pixelsWide = Math.max(1, Math.round(width * dpr));
    const pixelsHigh = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
    }
    resetFrame();
  }

  function initialize() {
    if (gl) {
      try {
        render = createRenderer(gl, profile);
      } catch (error) {
        console.warn('Galaxy renderer unavailable:', error);
      }
    }
    resize();
  }

  function orbit(yaw, tilt) {
    introActive = false;
    view.yaw = (view.yaw + yaw) % TAU;
    view.tilt = clamp(view.tilt + tilt, minTilt, maxTilt);
    schedule();
  }

  // Hold-to-accelerate controls
  function setAccelerating(active) {
    if (motion.matches || warpState) active = false;
    if (accelHeld === active) return;
    accelHeld = active;
    stage.classList.toggle('is-accelerating', active);
    if (accelBtn) {
      accelBtn.setAttribute('aria-pressed', String(active));
      accelBtn.classList.toggle('is-active', active);
    }
    schedule();
  }

  if (accelBtn) {
    accelBtn.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      try { accelBtn.setPointerCapture(e.pointerId); } catch (_) {}
      setAccelerating(true);
    });
    const endAccel = () => setAccelerating(false);
    accelBtn.addEventListener('pointerup', endAccel);
    accelBtn.addEventListener('pointercancel', endAccel);
    accelBtn.addEventListener('lostpointercapture', endAccel);
    accelBtn.addEventListener('keydown', e => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        setAccelerating(true);
      }
    });
    accelBtn.addEventListener('keyup', e => {
      if (e.key === ' ' || e.key === 'Enter') setAccelerating(false);
    });
    accelBtn.addEventListener('blur', endAccel);
  }

  canvas.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || warpState) return;
    switch (event.key) {
      case 'ArrowLeft': orbit(-0.13, 0); break;
      case 'ArrowRight': orbit(0.13, 0); break;
      case 'ArrowUp': orbit(0, -0.085); break;
      case 'ArrowDown': orbit(0, 0.085); break;
      default: return;
    }
    event.preventDefault();
  });

  canvas.addEventListener('pointerdown', event => {
    if (!render || drag || warpState || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
    canvas.classList.add('is-dragging');
  });

  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === drag?.id) {
      orbit((event.clientX - drag.x) * 0.009, -(event.clientY - drag.y) * 0.006);
      drag.x = event.clientX;
      drag.y = event.clientY;
      hoverScreen = null;
      return;
    }
    if (event.pointerType === 'mouse' && !motion.matches && !warpState) {
      const rect = canvas.getBoundingClientRect();
      hoverScreen = {x: event.clientX - rect.left, y: event.clientY - rect.top};
    }
  });

  function stopDrag(event) {
    if (event && event.pointerId !== drag?.id) return;
    drag = null;
    canvas.classList.remove('is-dragging');
  }

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, stopDrag);
  }

  canvas.addEventListener('pointerleave', () => {
    hoverScreen = null;
  }, {passive: true});

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    render = null;
    stopDrag();
    stage.dataset.galaxyState = 'still';
    if (backdrop) backdrop.dataset.galaxyState = 'still';
    if (viewHint) viewHint.hidden = true;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.removeAttribute('tabindex');
  });
  canvas.addEventListener('webglcontextrestored', initialize);

  window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || motion.matches || warpState) return;
    target.x = clamp((event.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
    target.y = clamp(1 - (event.clientY / Math.max(1, window.innerHeight)) * 2, -1, 1);
    // Clear probe if cursor enters hero UI or nav bar
    if (event.target && event.target !== canvas) {
      hoverScreen = null;
    }
  }, {passive: true});

  document.addEventListener('pointerleave', () => {
    target.x = 0;
    target.y = 0;
    hoverScreen = null;
  }, {passive: true});

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setAccelerating(false);
    resetFrame();
  });
  document.addEventListener('stars:skychange', () => {
    hoverScreen = null;
    setAccelerating(false);
    resetFrame();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted || warpState) resetWarpState();
  });
  motion.addEventListener('change', () => {
    if (motion.matches) {
      introActive = false;
      setAccelerating(false);
    }
    resetFrame();
  });
  new ResizeObserver(resize).observe(canvas);
  if (clock || elapsedEl) setInterval(updateClock, 500);

  // Expose public API for app.js warp transition links
  window.StarsGalaxyHero = {
    triggerWarp,
    resetWarpState
  };

  initialize();
})();
