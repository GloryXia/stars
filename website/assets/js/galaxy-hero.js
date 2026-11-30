(() => {
  const stage = document.getElementById('hero-stage');
  const canvas = document.getElementById('hero-canvas');
  const viewHint = document.getElementById('galaxy-view-hint');
  const geometry = window.StarsGalaxyGeometry;
  if (!stage || !canvas || !viewHint || !geometry) return;

  const TAU = Math.PI * 2;
  const RAD = Math.PI / 180;
  const realMsPerSimYear = 60_000;
  // Representative orbital period at the Sun's radius, used for the homepage's disc rotation.
  // https://science.nasa.gov/sun/facts/
  const solarOrbitSimYears = 230_000_000;
  const initialSimYears = 18;
  const simulationStart = performance.now();
  const simYearsSinceLoad = now => Math.max(0, now - simulationStart) / realMsPerSimYear;
  const initialTilt = 46 * RAD;
  const minTilt = 20 * RAD;
  const maxTilt = 74 * RAD;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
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
    light: {stars: 42000, armGlow: 560, gas: 3200, dust: 2800, hii: 165, sky: 340, dpr: 1.35, frameMs: 34},
    medium: {stars: 76000, armGlow: 900, gas: 5600, dust: 4800, hii: 260, sky: 520, dpr: 1.5, frameMs: 24},
    high: {stars: 124000, armGlow: 1280, gas: 8200, dust: 7200, hii: 360, sky: 780, dpr: 1.7, frameMs: 16}
  };

  function randomSource(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Milky Way SBbc spiral structure (Reid et al. 2019; Churchwell et al. 2009; Wegg et al. 2015):
  // Pure un-kinked logarithmic spiral traces emerge tangentially from the ends of the 5-kpc Galactic bar & inner ring
  // (zero artificial Cartesian hairpin hooks!).
  function buildArmSamplers() {
    const majorSpans = [];
    const allSpans = [];
    const gasSpans = [];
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
      // Keep pure logarithmic spirals winding gently into the bar-end / 4.5-kpc inner ring zone:
      // Near bar tip is at beta=+30 deg; far bar tip is at beta=+210 deg (-150 deg).
      const betaMax = isScutum ? 44
        : isPerseus ? 222
        : isCarina ? 68
        : armIndex === 0 ? 58
        : arm.beta_max;

      let last = null;
      for (let beta = betaMin; beta <= betaMax; beta += 0.5) {
        const pitch = beta <= arm.kink_beta ? arm.pitch_before : arm.pitch_after;
        let radius = geometry.kpcToRadius * arm.kink_radius_kpc *
          Math.exp(-(beta - arm.kink_beta) * RAD * Math.tan(pitch * RAD));

        // Gentle monotonic radial pitch adjustment on inner Perseus so its pure spiral passes right through the far bar end (r~0.31)
        if (isPerseus && beta > 120) {
          radius *= 1 - 0.14 * smoothstep(120, 222, beta);
        }

        const theta = geometry.solarAzimuth - beta * RAD;
        const x = Math.cos(theta) * radius;
        const y = Math.sin(theta) * radius;
        const barRootBlend = isScutum ? smoothstep(6, 42, beta)
          : isPerseus ? smoothstep(184, 220, beta)
          : 0;

        if (last && radius < 1.06) {
          const dx = x - last[0];
          const dy = y - last[1];
          const length = Math.hypot(dx, dy);
          const outside = arm.observedBeta
            ? Math.max(arm.observedBeta[0] - beta, beta - arm.observedBeta[1], 0)
            : 80;
          const confidence = 0.48 + 0.52 * Math.exp(-Math.pow(outside / 92, 2));

          // Smoothly taper arm weight as the spiral merges tangentially into the soft golden bar & inner ring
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

            // Realistic SBbc Milky Way arm width: broad & feathery rather than thin tubular ribbons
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
      pickGas: makePicker(gasSpans, gasWeight)
    };
  }

  function makeParticles(profile) {
    const random = randomSource(163783);
    const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(TAU * random());
    const exponentialSigned = scale => -scale * Math.log(1 - random()) * (random() < 0.5 ? -1 : 1);
    const diskRadius = scale => -scale * Math.log((1 - random()) * (1 - random()));

    const [barLength, barWidth, barAngle] = geometry.bar;
    const cosBar = Math.cos(barAngle);
    const sinBar = Math.sin(barAngle);
    const toBarWorld = (bx, by) => [bx * cosBar - by * sinBar, bx * sinBar + by * cosBar];
    const toBarLocal = (wx, wy) => [wx * cosBar + wy * sinBar, -wx * sinBar + wy * cosBar];
    const {pickAll, pickMajor, pickGas} = buildArmSamplers();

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

    // Soft, realistic 3D 5-kpc stellar bar (Wegg et al. 2015) — plump boxy/oval profile without sharp corners
    const sampleBar = (widthScale = 1.45, heightScale = 0.014) => {
      const u = random() * 2 - 1;
      const bx = Math.sign(u) * Math.pow(Math.abs(u), 0.78) * barLength * 0.95;
      const absNorm = Math.abs(bx) / barLength;
      const env = Math.pow(Math.max(0.16, 1 - Math.pow(absNorm, 1.9)), 0.52);
      const by = gaussian() * 0.74 * barWidth * widthScale * (0.48 + 0.52 * env);
      const [wx, wy] = toBarWorld(bx, by);
      return [wx, wy, gaussian() * heightScale * (1.35 - 0.45 * absNorm), barAngle, absNorm];
    };

    // Plump triaxial boxy/peanut central bulge (Wegg & Gerhard 2013)
    const sampleBulge = () => {
      const [along, across, vertical] = geometry.bulgeScales;
      const bx = exponentialSigned(along * 1.38);
      const by = exponentialSigned(across * 1.30);
      const peanut = 1 + 0.45 * Math.exp(-Math.pow((Math.abs(bx) - along * 1.1) / (along * 0.9), 2));
      const bz = exponentialSigned(vertical * 1.48 * peanut);
      const [wx, wy] = toBarWorld(bx, by);
      return [wx, wy, bz, barAngle, Math.hypot(bx, by)];
    };

    // Freeman exponential old-star disk with mild bar-side dimming
    const sampleDisk = () => {
      for (let tries = 0; tries < 3; tries++) {
        const r = diskRadius(0.23);
        if (r > 1.05) continue;
        const theta = random() * TAU;
        const wx = Math.cos(theta) * r;
        const wy = Math.sin(theta) * r;
        if (r < barLength * 0.88) {
          const [bx, by] = toBarLocal(wx, wy);
          const inCavity = Math.abs(by) > barWidth * 1.4 && Math.hypot(bx / (barLength * 0.86), by / (barLength * 0.74)) < 1;
          if (inCavity && random() < 0.25) continue;
        }
        return [wx, wy, gaussian() * 0.014, theta, r];
      }
      const r = 0.24 + random() * 0.62;
      const theta = random() * TAU;
      return [Math.cos(theta) * r, Math.sin(theta) * r, gaussian() * 0.014, theta, r];
    };

    const sky = [];
    const discLight = [];
    const backBulge = [];
    const frontBulge = [];
    const gas = [];
    const backStars = [];
    const dust = [];
    const hii = [];
    const frontStars = [];

    const put = (target, [x, y, z, angle], size, aspect, color, alpha, seedVal = random()) => {
      target.push(x, y, z, size, aspect, angle, seedVal, color[0], color[1], color[2], alpha);
    };

    // 1. Cohesive Exponential Galactic Stellar Disk + Inner 4.5-kpc Molecular/Stellar Oval + Soft 3D Golden Bar:
    // Gives realistic ~3:1 arm-to-interarm surface-brightness contrast instead of isolated tubes on black!
    put(discLight, [0, 0, 0, 0], 1.16, 0.97, [0.46, 0.63, 0.92], 0.088, 0.11);
    put(discLight, [0, 0, 0, 0], 0.88, 0.96, [0.62, 0.75, 0.95], 0.125, 0.19);
    put(discLight, [0, 0, 0, 0], 0.62, 0.94, [0.80, 0.84, 0.92], 0.145, 0.29);
    put(discLight, [0, 0, 0, barAngle], 0.44, 0.78, colors.diskWarm, 0.135, 0.37);

    // Soft 4.5-kpc inner stellar/molecular ring bridging smoothly around the bar ends into all four spiral arms
    for (let k = 0; k < 28; k++) {
      const phi = (k / 28) * TAU;
      const [rx, ry] = toBarWorld(barLength * 0.98 * Math.cos(phi), barLength * 0.70 * Math.sin(phi));
      put(discLight, [rx, ry, 0, barAngle + phi + Math.PI * 0.5], 0.115, 0.62, colors.diskWarm, 0.026, 0.15 + k * 0.01);
    }

    // Soft, wide 3D 5-kpc Golden Stellar Bar split across back (z < 0) & front (z > 0)
    for (let i = -8; i <= 8; i++) {
      const frac = i / 8;
      const absF = Math.abs(frac);
      const [bx, by] = toBarWorld(frac * barLength * 0.88, 0);
      const weight = 0.064 * Math.pow(1 - 0.52 * frac * frac, 1.1);
      const barCol = mixColor(colors.bulgeCream, colors.barGold, smoothstep(0.05, 0.85, absF));
      const segSize = 0.152 - 0.036 * absF;
      put(discLight, [bx, by, -0.006, barAngle], segSize, 0.58, barCol, weight * 0.56, 0.4 + i * 0.02);
      put(frontBulge, [bx, by, 0.006, barAngle], segSize * 0.92, 0.58, barCol, weight * 0.44, 0.6 + i * 0.02);
    }

    // Broad, diffuse spiral density-wave stellar continuum (wide enough to blend smoothly into the disk without tubular edges!)
    const armGlowDensity = profiles.high.armGlow / profile.armGlow;
    for (let i = 0; i < profile.armGlow; i++) {
      const picker = i % 3 === 0 ? pickMajor : pickAll;
      const pt = sampleArmPoint(picker, 1.08, 0.12, 0.006, 0.16);
      const r = pt[5];
      const warmBlend = clamp(smoothstep(0.46, 0.25, r) + pt[7] * 0.60, 0, 1);
      const outerTint = mixColor(colors.armBlue, colors.armPearl, 0.56);
      const tint = mixColor(outerTint, colors.barGold, warmBlend * 0.86);
      const size = (0.072 + random() * 0.068) * (pt[6] ? 1.14 : 0.96);
      const alpha = (0.011 + 0.012 * pt[4]) * armGlowDensity;
      put(discLight, pt, size, 0.58 + random() * 0.24, tint, alpha);
    }

    // 2. Plump, Warm 3D Boxy/Peanut Central Bulge (Wegg & Gerhard 2013)
    const bulgeShells = [
      [0.265, 0.65, 0.018, colors.bulgeAmber, 0.22],
      [0.180, 0.68, 0.014, [1.00, 0.85, 0.62], 0.34],
      [0.115, 0.73, 0.010, colors.bulgeCream, 0.48],
      [0.068, 0.79, 0.006, [1.00, 0.95, 0.84], 0.68],
      [0.034, 0.85, 0.003, [1.00, 0.98, 0.91], 0.90]
    ];
    for (const [rad, aspect, zOff, col, alpha] of bulgeShells) {
      put(backBulge, [0, 0, -zOff, barAngle], rad, aspect, col, alpha * 0.52, 0.41);
      put(frontBulge, [0, 0, zOff, barAngle], rad, aspect, col, alpha * 0.48, 0.67);
    }

    // 3. Flocculent Star-Clouds, Feathery Branches & Multi-Strand Spiral Texture (breaks up any smooth ribbon look!)
    const gasDensity = Math.pow(profiles.high.gas / profile.gas, 0.80);
    for (let i = 0; i < profile.gas; i++) {
      const mode = random();
      if (mode < 0.66) {
        const picker = mode < 0.34 ? pickMajor : pickGas;
        const pt = sampleArmPoint(picker, 0.88, 0.06, 0.006, 0.26);
        const r = pt[5];
        const act = pt[4];
        const warmBlend = clamp(smoothstep(0.44, 0.25, r) + pt[7] * 0.55, 0, 1);
        const outerCol = random() < 0.54 ? colors.armBlue : colors.armPearl;
        const tint = mixColor(outerCol, colors.barGold, warmBlend * 0.82);
        const size = (0.022 + random() * 0.042) * (pt[6] ? 1.14 : 0.94);
        const alpha = (0.018 + 0.028 * act) * gasDensity * (0.65 + random() * 0.70);
        put(gas, pt, size, 0.36 + random() * 0.30, tint, alpha);
      } else {
        // Rich feathery stellar/nebular spurs shearing outward into the inter-arm disk (gives natural ragged spiral edges!)
        const pt = sampleArmPoint(pickAll, 0.75, 0.20 + random() * 0.95, 0.006, 0.30);
        pt[3] -= 0.52 + random() * 0.36;
        const warmBlend = smoothstep(0.42, 0.25, pt[5]);
        const tint = mixColor(mixColor(colors.armBlue, colors.armPearl, 0.52), colors.barGold, warmBlend * 0.72);
        put(gas, pt, 0.022 + random() * 0.038, 0.24 + random() * 0.22,
          tint, 0.016 * gasDensity * (0.48 + pt[4]));
      }
    }

    // 4. Fine Shimmering Stellar Granularity woven across arms, inter-arm disk, bar, and bulge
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
            ? sampleArmPoint(picker, 0.72, 0.04, 0.0045, 0.18)
            : sampleArmPoint(picker, 1.32, 0.22, 0.0095, 0.16);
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
        const pt = sampleBar(1.45, 0.013);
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

    // 6. Backlit CCM89 Dark Dust Lanes & Feathered Spurs across the glowing stellar disk & spiral arms
    const dustDensity = Math.pow(profiles.high.dust / profile.dust, 0.84);
    for (let i = 0; i < profile.dust; i++) {
      const mode = i / profile.dust;
      if (mode < 0.10) {
        // Subtle clockwise-leading bar dust lanes (veiled gently by the 3D golden bar & peanut bulge)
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
        // Primary concave / inner-edge spiral shock dust lanes
        const picker = mode < 0.38 ? pickMajor : pickGas;
        const pt = sampleArmPoint(picker, 0.46, -0.34, 0.0025, 0.24);
        const radialWindow = smoothstep(0.16, 0.32, pt[5]) * smoothstep(0.96, 0.56, pt[5]);
        const opacity = (0.16 + random() * 0.24) * dustDensity * radialWindow * (0.45 + 0.70 * pt[4]);
        put(dust, pt, 0.015 + random() * 0.028, 0.20 + random() * 0.18,
          colors.dustExtinct, clamp(opacity, 0, 0.62));
      } else {
        // Abundant sheared dark dust feathers & inter-arm filaments (creates realistic dusty Milky Way texture!)
        const pt = sampleArmPoint(pickAll, 0.72, -0.28 + random() * 1.05, 0.0028, 0.28);
        pt[3] -= 0.56 + random() * 0.34;
        const radialWindow = smoothstep(0.16, 0.30, pt[5]) * smoothstep(0.92, 0.52, pt[5]);
        const opacity = (0.11 + random() * 0.19) * dustDensity * radialWindow * (0.42 + 0.65 * pt[4]);
        put(dust, pt, 0.014 + random() * 0.026, 0.18 + random() * 0.16,
          colors.dustExtinct, clamp(opacity, 0, 0.50));
      }
    }

    // 7. Ambient deep-field background stars
    for (let i = 0; i < profile.sky; i++) {
      const light = random();
      const spec = random();
      const tint = spec < 0.18 ? colors.starB : spec < 0.50 ? colors.starA : spec < 0.80 ? colors.starF : colors.starK;
      put(sky, [random() * 2 - 1, random() * 2 - 1, random(), 0],
        0.72 + Math.pow(light, 7.5) * 1.50, 1, tint, 0.05 + Math.pow(light, 2.9) * 0.32);
    }

    return {sky, discLight, backBulge, gas, backStars, dust, frontBulge, hii, frontStars};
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
    uniform float radius;
    uniform float time;
    uniform int kind;
    out vec2 uv;
    out vec4 color;
    out float seed;
    vec2 rotate(vec2 p, float a) {
      float c = cos(a), s = sin(a);
      return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    }
    void main() {
      uv = vec2((gl_VertexID & 1) == 0 ? -1. : 1., (gl_VertexID & 2) == 0 ? -1. : 1.);
      bool isSky = kind == 3;
      bool isCloud = kind == 1 || kind == 2 || kind == 4 || kind == 5;
      vec2 plane = rotate(position.xy, camera.x);
      float ct = cos(camera.y), st = sin(camera.y);
      float depth = plane.y * st - position.z * ct;
      float perspective = 1. / (1. + depth * .27);
      vec2 projected = rotate(vec2(plane.x, plane.y * ct + position.z * st), camera.z);
      vec2 origin = isSky
        ? position.xy * viewport * .51 + pointer * (2. + 6. * position.z)
        : center + projected * (radius * perspective);
      float size = isSky ? shape.x : isCloud ? shape.x * radius * perspective : shape.x * mix(1., perspective, .65);
      vec2 delta = uv * size;
      if (isCloud) {
        vec2 inPlane = rotate(delta * vec2(1., shape.y), shape.z + camera.x);
        float flatten = kind == 5
          ? sqrt(ct * ct + .24 * st * st)
          : kind == 2 ? max(ct, .16) : mix(ct, 1., .08);
        delta = rotate(vec2(inPlane.x, inPlane.y * flatten), camera.z);
      }
      gl_Position = vec4((origin + delta) * 2. / viewport, 0., 1.);
      seed = shape.w;
      color = tint;
      if (isSky) color.a *= .93 + .07 * sin(time * .32 + seed * 37.);
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    precision highp int;
    in vec2 uv;
    in vec4 color;
    in float seed;
    uniform sampler2D cloudNoise;
    uniform float storageScale;
    uniform int kind;
    out vec4 pixel;
    void main() {
      float r2 = dot(uv, uv);
      if (r2 > 1.) discard;
      float fade = 1. - smoothstep(.62, 1., r2);
      float light;
      if (kind == 4 || kind == 5) {
        light = exp(-r2 * (kind == 5 ? 3.4 : 2.5));
      } else if (kind == 1 || kind == 2) {
        vec2 shift = vec2(seed * 7.97, seed * 3.51);
        vec2 baseUv = vec2(uv.x * .28, uv.y * .80);
        float warp = texture(cloudNoise, baseUv * .72 + shift).r - .5;
        vec2 warped = baseUv + vec2(warp * .18, warp * .32);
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
    out vec4 pixel;
    void main() {
      vec3 bg = vec3(.0196, .0275, .0431);
      vec3 light = max(texture(galaxyLight, uv).rgb * exposureScale, vec3(0.));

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
    const exposureScale = gl.getUniformLocation(composite, 'exposureScale');
    gl.useProgram(composite);
    gl.uniform1i(gl.getUniformLocation(composite, 'galaxyLight'), 0);
    gl.useProgram(program);
    const u = Object.fromEntries(
      ['viewport', 'center', 'pointer', 'camera', 'radius', 'time', 'kind', 'cloudNoise', 'storageScale']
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, light, 0);
    let halfFloat = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    let storedWidth = 0;
    let storedHeight = 0;

    return (width, height, elapsed, galacticRotation, pure, view, pointer) => {
      const narrow = window.innerWidth <= 820;
      // Art Direction v0.4: scale galaxy to ~72% viewport height, shifted right (x ~ 65%) to keep left 45% pure dark void
      const radius = width / height < 0.9
        ? Math.max(width * 0.54, height * 0.32)
        : Math.min(width * 0.39, height * 0.45 / Math.cos(initialTilt));
      const centerX = width * (pure ? 0 : narrow ? 0.02 : 0.165);
      const centerY = height * (pure ? 0 : narrow ? 0.21 : -0.02);
      const camYaw = -0.18 + view.yaw + galacticRotation;
      const camTilt = view.tilt;
      const camRoll = -0.22;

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
      gl.uniform3f(u.camera, camYaw, camTilt, camRoll);
      gl.uniform1f(u.radius, radius);
      gl.uniform1f(u.time, elapsed);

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
      renderAdditive('hii', 1);
      renderAdditive('frontStars', 0);
      renderAdditive('sky', 3);

      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.useProgram(composite);
      gl.uniform1f(exposureScale, 0.54 / storageScale);
      gl.bindTexture(gl.TEXTURE_2D, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      return { centerX, centerY, camYaw, camTilt, camRoll, radius };
    };
  }

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)');
  const memory = navigator.deviceMemory ?? 8;
  const profile = coarse.matches || memory <= 4 || (navigator.hardwareConcurrency ?? 4) <= 4
    ? profiles.light : (navigator.hardwareConcurrency ?? 4) < 8 ? profiles.medium : profiles.high;
  const clock = document.getElementById('hero-sim-time');
  const elapsedEl = document.getElementById('hero-elapsed-years');
  const delaySvg = document.getElementById('galaxy-delay-svg');
  const delayLine = document.getElementById('delay-line');
  const delayPhoton = document.getElementById('delay-photon');
  const delayGcGroup = document.getElementById('delay-gc-group');
  const delaySolGroup = document.getElementById('delay-sol-group');
  const delayCaption = document.getElementById('delay-caption');
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false});
  const target = {x: 0, y: 0};
  const pointer = {x: 0, y: 0};
  const view = {yaw: 0, tilt: initialTilt};
  const solarRadiusNorm = 8.15 * geometry.kpcToRadius;
  const solarXY = [
    Math.cos(geometry.solarAzimuth) * solarRadiusNorm,
    Math.sin(geometry.solarAzimuth) * solarRadiusNorm
  ];
  let delayHovered = false;
  let photonPhase = 0;
  let autoPhotonTimer = 14.5; // First auto photon triggers ~5.5 s after page load, then every 20 s
  let autoPhotonActive = false;
  let drag = null;
  let render = null;
  let visible = true;
  let request = 0;
  let width = 0;
  let height = 0;
  let elapsed = 0;
  let lastFrame = 0;

  if (delaySvg) {
    delaySvg.addEventListener('pointerenter', () => {
      delayHovered = true;
      autoPhotonActive = false;
      photonPhase = 0;
      schedule();
    });
    delaySvg.addEventListener('pointerleave', () => {
      delayHovered = false;
      autoPhotonTimer = 0;
    });
  }

  function projectGalacticPoint(px, py, pz, cam, w, h) {
    const cy = Math.cos(cam.camYaw), sy = Math.sin(cam.camYaw);
    const rx = cy * px - sy * py;
    const ry = sy * px + cy * py;
    const ct = Math.cos(cam.camTilt), st = Math.sin(cam.camTilt);
    const depth = ry * st - pz * ct;
    const persp = 1 / (1 + depth * 0.27);
    const tx = rx;
    const ty = ry * ct + pz * st;
    const cr = Math.cos(cam.camRoll), sr = Math.sin(cam.camRoll);
    const projX = cr * tx - sr * ty;
    const projY = sr * tx + cr * ty;
    const ox = cam.centerX + projX * cam.radius * persp;
    const oy = cam.centerY + projY * cam.radius * persp;
    return [w * 0.5 + ox, h * 0.5 - oy];
  }

  function updateDelayOverlay(cam, dtSec) {
    if (!delaySvg || !delayLine || !delayGcGroup || !delaySolGroup || !cam) return;
    if (delaySvg.getAttribute('viewBox') !== `0 0 ${width} ${height}`) {
      delaySvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }
    const [gcX, gcY] = projectGalacticPoint(0, 0, 0, cam, width, height);
    const [solX, solY] = projectGalacticPoint(solarXY[0], solarXY[1], 0, cam, width, height);

    delayLine.setAttribute('x1', gcX.toFixed(1));
    delayLine.setAttribute('y1', gcY.toFixed(1));
    delayLine.setAttribute('x2', solX.toFixed(1));
    delayLine.setAttribute('y2', solY.toFixed(1));

    delayGcGroup.setAttribute('transform', `translate(${gcX.toFixed(1)}, ${gcY.toFixed(1)})`);
    delaySolGroup.setAttribute('transform', `translate(${solX.toFixed(1)}, ${solY.toFixed(1)})`);

    if (delayCaption) {
      const capX = clamp((gcX + solX) * 0.5, 160, Math.max(180, width - 160));
      const capY = clamp(Math.max(gcY, solY) + 34, 80, height - 88);
      delayCaption.setAttribute('x', capX.toFixed(1));
      delayCaption.setAttribute('y', capY.toFixed(1));
    }

    if (delayPhoton) {
      if (motion.matches) {
        delayPhoton.setAttribute('opacity', '0');
      } else if (delayHovered) {
        photonPhase = (photonPhase + dtSec * 0.34) % 1;
        const px = gcX + (solX - gcX) * photonPhase;
        const py = gcY + (solY - gcY) * photonPhase;
        delayPhoton.setAttribute('cx', px.toFixed(1));
        delayPhoton.setAttribute('cy', py.toFixed(1));
        delayPhoton.setAttribute('opacity', '0.95');
      } else {
        // Periodic automatic linear photon transit from Galactic Center -> Sol every ~20 s
        if (autoPhotonActive) {
          photonPhase += dtSec * 0.32;
          if (photonPhase >= 1) {
            autoPhotonActive = false;
            autoPhotonTimer = 0;
            photonPhase = 0;
            delayPhoton.setAttribute('opacity', '0');
          } else {
            const px = gcX + (solX - gcX) * photonPhase;
            const py = gcY + (solY - gcY) * photonPhase;
            const edgeFade = Math.min(1, photonPhase / 0.1) * Math.min(1, (1 - photonPhase) / 0.12);
            delayPhoton.setAttribute('cx', px.toFixed(1));
            delayPhoton.setAttribute('cy', py.toFixed(1));
            delayPhoton.setAttribute('opacity', (0.92 * edgeFade).toFixed(2));
          }
        } else {
          autoPhotonTimer += dtSec;
          if (autoPhotonTimer >= 20) {
            autoPhotonActive = true;
            photonPhase = 0;
          }
          delayPhoton.setAttribute('opacity', '0');
        }
      }
    }
  }

  function schedule() {
    if (request || !render || !visible || document.hidden) return;
    request = requestAnimationFrame(frame);
  }

  function updateClock() {
    if (!visible || document.hidden) return;
    const passed = simYearsSinceLoad(performance.now());
    if (clock) {
      const time = 'T+ ' + (initialSimYears + passed).toFixed(1) + ' YR';
      if (clock.textContent !== time) clock.textContent = time;
    }
    if (elapsedEl) {
      const formatted = passed.toFixed(2);
      if (elapsedEl.textContent !== formatted) elapsedEl.textContent = formatted;
    }
  }

  function frame(now) {
    request = 0;
    if (!visible || document.hidden) return;
    if (!lastFrame || motion.matches || now - lastFrame >= profile.frameMs - 2) {
      const dtSec = lastFrame && !motion.matches ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
      elapsed += dtSec;
      lastFrame = now;
      if (render && width && height && !gl.isContextLost()) {
        pointer.x = motion.matches ? 0 : pointer.x + (target.x - pointer.x) * 0.060;
        pointer.y = motion.matches ? 0 : pointer.y + (target.y - pointer.y) * 0.060;
        // Positive shader angles turn counterclockwise. Viewed from galactic north, the disc rotates clockwise.
        const galacticRotation = -TAU * (simYearsSinceLoad(now) % solarOrbitSimYears) / solarOrbitSimYears;
        const cam = render(width, height, elapsed, galacticRotation, stage.classList.contains('is-pure-sky'), view, pointer);
        updateDelayOverlay(cam, dtSec);
        if (stage.dataset.galaxyState !== 'live') {
          stage.dataset.galaxyState = 'live';
          viewHint.hidden = false;
          canvas.removeAttribute('aria-hidden');
          canvas.tabIndex = 0;
        }
      }
    }
    if (!motion.matches) schedule();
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
    view.yaw = (view.yaw + yaw) % TAU;
    view.tilt = clamp(view.tilt + tilt, minTilt, maxTilt);
    schedule();
  }

  canvas.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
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
    if (!render || drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
    canvas.classList.add('is-dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    orbit((event.clientX - drag.x) * 0.009, (event.clientY - drag.y) * 0.006);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  function stopDrag(event) {
    if (event && event.pointerId !== drag?.id) return;
    drag = null;
    canvas.classList.remove('is-dragging');
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, stopDrag);
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    render = null;
    stopDrag();
    stage.dataset.galaxyState = 'still';
    viewHint.hidden = true;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.removeAttribute('tabindex');
  });
  canvas.addEventListener('webglcontextrestored', initialize);
  stage.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || motion.matches) return;
    const rect = stage.getBoundingClientRect();
    target.x = (event.clientX - rect.left) / rect.width * 2 - 1;
    target.y = 1 - (event.clientY - rect.top) / rect.height * 2;
  }, {passive: true});
  stage.addEventListener('pointerleave', () => { target.x = 0; target.y = 0; }, {passive: true});
  document.addEventListener('visibilitychange', resetFrame);
  document.addEventListener('stars:skychange', resetFrame);
  motion.addEventListener('change', resetFrame);
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    resetFrame();
  }).observe(stage);
  if (clock || elapsedEl) setInterval(updateClock, 500);
  initialize();
})();
