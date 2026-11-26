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
  const initialTilt = 48 * RAD;
  const minTilt = 24 * RAD;
  const maxTilt = 72 * RAD;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const colors = {
    blue: [0.66, 0.80, 1],
    white: [0.88, 0.94, 1],
    warm: [1, 0.87, 0.70],
    amber: [1, 0.75, 0.56],
    hydrogen: [1, 0.40, 0.50],
    dust: [0.043, 0.031, 0.028]
  };
  const profiles = {
    light: {stars: 22000, gas: 2400, dust: 1500, sky: 190, dpr: 1.35, frameMs: 34},
    medium: {stars: 42000, gas: 4400, dust: 3000, sky: 310, dpr: 1.5, frameMs: 24},
    high: {stars: 74000, gas: 7600, dust: 4700, sky: 440, dpr: 1.7, frameMs: 16}
  };

  function randomSource(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function armSampler() {
    const spans = [];
    let weight = 0;
    for (const arm of geometry.arms) {
      let last;
      for (let beta = arm.beta_min; beta <= arm.beta_max; beta += 0.5) {
        const pitch = beta <= arm.kink_beta ? arm.pitch_before : arm.pitch_after;
        const radius = geometry.kpcToRadius * arm.kink_radius_kpc *
          Math.exp(-(beta - arm.kink_beta) * RAD * Math.tan(pitch * RAD));
        const theta = geometry.solarAzimuth - beta * RAD;
        const x = Math.cos(theta) * radius;
        const y = Math.sin(theta) * radius;
        if (last && radius < 1.07) {
          const dx = x - last[0], dy = y - last[1];
          const length = Math.hypot(dx, dy);
          // Keep extrapolated sections broad and faint where direct parallax coverage runs out.
          const outside = arm.observedBeta
            ? Math.max(arm.observedBeta[0] - beta, beta - arm.observedBeta[1], 0)
            : 82;
          const confidence = .39 + .61 * Math.exp(-Math.pow(outside / 82, 2));
          weight += length * Math.exp(-1.5 * radius) * confidence;
          // Procedural variation in the visible gas and dust along the fitted arm traces.
          const activity = .5 + .30 * Math.sin(11 * x + 17 * y + 1.25 * Math.sin(12 * x - 7 * y)) +
            .20 * Math.sin(30 * x - 24 * y + 1.7);
          spans.push({x: last[0], y: last[1], dx, dy, angle: Math.atan2(dy, dx),
            width: Math.max(.22, arm.width_kpc) * geometry.kpcToRadius / Math.sqrt(confidence), activity, weight});
        }
        last = [x, y];
      }
    }
    return random => {
      const target = random() * weight;
      let lo = 0, hi = spans.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid].weight < target) lo = mid + 1;
        else hi = mid;
      }
      return spans[lo];
    };
  }

  function makeParticles(profile) {
    const random = randomSource(163783);
    const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(TAU * random());
    const exponential = scale => -scale * Math.log(1 - random()) * (random() < .5 ? -1 : 1);
    const [barLength, barWidth, barAngle] = geometry.bar;
    const c = Math.cos(barAngle), s = Math.sin(barAngle);
    const sampleArm = armSampler();
    const arm = (spread, offset, height, drift = 0) => {
      const span = sampleArm(random);
      const t = random();
      const lane = offset + drift * Math.sin(19 * span.x + 11 * span.y);
      const cross = (lane + gaussian() * spread) * span.width;
      return [span.x + t * span.dx - Math.sin(span.angle) * cross,
        span.y + t * span.dy + Math.cos(span.angle) * cross, gaussian() * height, span.angle, span.activity];
    };
    const bar = (spread = 1) => {
      const t = random() * TAU;
      const r = Math.pow(random(), .85);
      const x = Math.cos(t) * r * barLength, y = Math.sin(t) * r * barWidth * spread;
      return [x * c - y * s, x * s + y * c, gaussian() * .013, barAngle];
    };
    const disk = () => {
      const theta = random() * TAU;
      const r = .99 * Math.pow(random(), 1.1);
      return [Math.cos(theta) * r, Math.sin(theta) * r, gaussian() * .016, theta];
    };
    const bulge = () => {
      const [along, across, vertical] = geometry.bulgeScales;
      const x = exponential(along), y = exponential(across);
      return [x * c - y * s, x * s + y * c, exponential(vertical), barAngle];
    };

    const stars = [], gas = [], dust = [], discLight = [], nucleus = [], sky = [];
    const put = (target, [x,y,z,angle], size, aspect, color, alpha) => {
      target.push(x,y,z, size,aspect,angle,random(), ...color,alpha);
    };
    const starDensity = Math.pow(profiles.high.stars / profile.stars, .24);
    for (let i = 0; i < profile.stars; i++) {
      const kind = random(), temp = random(), light = random();
      const inArm = kind < .66;
      const location = inArm ? arm(1.13, -.06, .007) : kind < .86 ? disk() : kind < .96 ? bar(1.15) : bulge();
      const tint = inArm ? (temp < .58 ? colors.blue : colors.white) :
        temp < .55 ? colors.warm : temp < .85 ? colors.white : colors.amber;
      const contrast = Math.min(1, .62 + Math.hypot(location[0], location[1]) * 2.1);
      // Stars in the disc are unresolved at this scale. Each sprite only contributes to surface brightness.
      put(stars, location, .29 + .18 * Math.pow(light, 7), 1, tint,
        (.083 + .23 * Math.pow(light, 5)) * starDensity * contrast);
    }
    const gasDensity = Math.pow(profiles.high.gas / profile.gas, .83);
    for (let i = 0; i < profile.gas; i++) {
      const kind = random();
      const inArm = kind < .67;
      const shape = inArm ? arm(1.39, -.21, .010) : kind < .81 ? disk() : kind < .94 ? bar(1.4) : bulge();
      const tint = kind < .37 ? colors.blue : kind < .81 ? colors.white : kind < .94 ? colors.warm : colors.amber;
      const size = inArm ? .022 + random() * .057 : kind < .81 ? .050 + random() * .078 : .032 + random() * .052;
      const strength = inArm ? .041 : kind < .81 ? .018 : .0055;
      const variation = .42 + .54 * (shape[4] ?? .55);
      put(gas, shape, size, .52 + random() * .37, tint, strength * gasDensity * (.65 + random() * .8) * variation);
    }
    // Unresolved old stars form a continuous disk, with a creamy-white peak in the bulge.
    // Lighting reference: https://www.esa.int/media/the-best-milky-way-map-by-gaia
    put(discLight, [0,0,0,0], 1.19, .95, [.76, .82, .92], .28);
    put(discLight, [0,0,0,barAngle], .81, .90, [.91, .85, .77], .152);
    put(discLight, [0,0,0,barAngle], .54, .74, colors.warm, .076);
    put(discLight, [0,0,.004,barAngle], barLength, barWidth * 1.22 / barLength, [.96, .82, .63], .23);
    put(nucleus, [0,0,.007,barAngle], .32, .60, [.96, .86, .74], .44);
    put(nucleus, [0,0,.007,barAngle], .19, .64, [1, .96, .89], .34);
    // Young star associations and their compact H II clouds follow the arm crests.
    for (let i = 0; i < 106; i++) {
      const cluster = arm(.54, -.30, .006);
      const activity = cluster[4];
      const ionized = i % 2 === 0 && activity > .59;
      put(gas, cluster, .015 + random() * .018, .78, colors.blue, .05 + activity * .07);
      if (ionized) {
        put(gas, cluster, .009 + random() * .008, .63, colors.hydrogen, .18 + random() * .17);
        put(gas, cluster, .004 + random() * .005, .81, [1, .67, .67], .32 + random() * .18);
      }
      for (let j = 0; j < 18; j++) {
        const [x,y,z,a] = cluster;
        put(stars, [x + gaussian() * .007, y + gaussian() * .007, z + gaussian() * .003, a],
          .32 + Math.pow(random(), 5) * .22, 1, colors.white, .15 + random() * .20);
      }
    }
    const dustDensity = profiles.high.dust / profile.dust;
    for (let i = 0; i < profile.dust; i++) {
      const inBar = i % 7 === 0;
      let shape;
      if (inBar) {
        const x = (random() * 2 - 1) * barLength;
        const side = x >= 0 ? 1 : -1;
        const y = barWidth * (side * (.56 + .23 * Math.sin(x / barLength * 3)) + gaussian() * .22);
        shape = [x * c - y * s, x * s + y * c, gaussian() * .004, barAngle];
      } else {
        const secondaryLane = i % 4 === 0;
        shape = arm(secondaryLane ? .62 : .48, secondaryLane ? 1.24 : .54, .004, .32);
      }
      const coreFade = Math.min(1, .14 + Math.hypot(shape[0], shape[1]) / .24);
      const opacity = inBar ? .75 : .33 + .80 * shape[4];
      put(dust, shape, .010 + random() * .024, .22 + random() * .36,
        colors.dust, (.056 + random() * .10) * dustDensity * coreFade * opacity);
    }
    for (let i = 0; i < profile.sky; i++) {
      const light = random();
      const tint = random() < .23 ? colors.warm : colors.white;
      put(sky, [random() * 2 - 1, random() * 2 - 1, random(), 0],
        .35 + Math.pow(light, 8) * .69, 1, tint, .055 + Math.pow(light, 2.7) * .30);
    }
    put(nucleus, [0,0,.007,barAngle], .095, .78, [1, .98, .95], .82);
    return {stars, gas, dust, discLight, nucleus, sky};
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
      return vec2(c*p.x-s*p.y, s*p.x+c*p.y);
    }
    void main() {
      uv = vec2((gl_VertexID & 1) == 0 ? -1. : 1., (gl_VertexID & 2) == 0 ? -1. : 1.);
      bool sky = kind == 3;
      bool cloud = kind == 1 || kind == 2 || kind == 4;
      vec2 plane = rotate(position.xy, camera.x);
      float ct = cos(camera.y), st = sin(camera.y);
      float depth = plane.y*st - position.z*ct;
      float perspective = 1. / (1. + depth*.24);
      vec2 projected = rotate(vec2(plane.x, plane.y*ct + position.z*st), camera.z);
      vec2 origin = sky ? position.xy * viewport*.51 + pointer * (2. + 6.*position.z)
                        : center + projected * (radius * perspective);
      float size = sky ? shape.x : cloud ? shape.x * radius * perspective : shape.x * perspective;
      vec2 delta = uv * size;
      if (cloud) {
        vec2 inPlane = rotate(delta * vec2(1.,shape.y), shape.z + camera.x);
        float flatten = kind == 2 ? ct : mix(ct,1.,.30);
        delta = rotate(vec2(inPlane.x,inPlane.y*flatten),camera.z);
      }
      gl_Position = vec4((origin + delta) * 2. / viewport, 0., 1.);
      seed = shape.w;
      color = tint;
      if (sky) color.a *= .94 + .06*sin(time*.28 + seed*31.);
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
      float r2 = dot(uv,uv);
      if (r2 > 1.) discard;
      float fade = 1. - smoothstep(.66, 1., r2);
      float light;
      if (kind == 4) {
        light = exp(-r2 * 3.6);
      } else if (kind == 1 || kind == 2) {
        vec2 shift = vec2(seed*7.97, seed*3.51);
        float noise = texture(cloudNoise, uv*.38 + shift).r;
        float detail = texture(cloudNoise, uv*1.14 + shift.yx).r;
        float grain = texture(cloudNoise, uv*2.9 - shift).r;
        float textureAlpha = kind == 2
          ? smoothstep(.25,.76,noise*.54 + detail*.33 + grain*.13)
          : smoothstep(.19,.81,noise*.62 + detail*.26 + grain*.12);
        light = exp(-r2 * (kind == 2 ? 2.4 : 2.8)) * textureAlpha;
      } else {
        light = exp(-r2*5.5) + .09*exp(-r2*2.7);
      }
      pixel = vec4(color.rgb * storageScale, clamp(color.a * light * fade, 0., 1.));
    }`;

  const compositeVertex = `#version 300 es
    out vec2 uv;
    void main() {
      uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
      gl_Position = vec4(uv * 2. - 1.,0.,1.);
    }`;

  const compositeFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D galaxyLight;
    uniform float exposureScale;
    out vec4 pixel;
    void main() {
      vec4 stored = texture(galaxyLight,uv);
      vec3 light = stored.rgb * exposureScale;
      float peak = max(light.r,max(light.g,light.b));
      // Lift the disc's midtones while keeping the darkest sky at the original exposure.
      float exposed = peak * (1. + .22 * smoothstep(.06,.26,peak));
      // Apply the same rolloff to all three channels, including where spiral arms overlap.
      float mapped = exposed <= .43 ? exposed : .43 + .42 * (1. - exp(-(exposed - .43) / .42));
      vec3 scene = light * mapped / max(peak,.0001);
      // The soft bulge profiles accumulate coverage in alpha for a local highlight.
      pixel = vec4(mix(scene,vec3(1.,.986,.953),stored.a*.96),1.);
    }`;

  function cloudTexture(gl) {
    const random = randomSource(40713);
    const size = 128;
    const noise = new Float32Array(size * size);
    for (const [grid, amplitude] of [[4,.39],[8,.28],[16,.19],[32,.10],[64,.04]]) {
      const values = Float32Array.from({length:grid * grid}, random);
      const at = (x,y) => values[(y % grid) * grid + x % grid];
      for (let y = 0; y < size; y++) {
        const v = y * grid / size, y0 = Math.floor(v);
        const fy = v - y0, wy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < size; x++) {
          const u = x * grid / size, x0 = Math.floor(u);
          const fx = u - x0, wx = fx * fx * (3 - 2 * fx);
          const top = at(x0,y0) * (1 - wx) + at(x0 + 1,y0) * wx;
          const bottom = at(x0,y0 + 1) * (1 - wx) + at(x0 + 1,y0 + 1) * wx;
          noise[y * size + x] += amplitude * (top * (1 - wy) + bottom * wy);
        }
      }
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE,
      Uint8Array.from(noise, value => Math.round(value * 255)));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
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
    const u = Object.fromEntries(['viewport','center','pointer','camera','radius','time','kind','cloudNoise','storageScale']
      .map(name => [name, gl.getUniformLocation(program, name)]));
    const noise = cloudTexture(gl);
    gl.uniform1i(u.cloudNoise, 0);
    const layers = Object.fromEntries(Object.entries(makeParticles(profile)).map(([name, particles]) => {
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(particles), gl.STATIC_DRAW);
      for (const [index, size, offset] of [[0,3,0],[1,4,12],[2,4,28]]) {
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, gl.FLOAT, false, 44, offset);
        gl.vertexAttribDivisor(index, 1);
      }
      return [name, {vao, count:particles.length / 11}];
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
    let storedWidth = 0, storedHeight = 0;

    return (width, height, elapsed, galacticRotation, pure, view, pointer) => {
      const narrow = window.innerWidth <= 820;
      const radius = width / height < .9
        ? Math.max(width * .76, height * .48)
        : Math.max(width * .57, height * .66 / Math.cos(initialTilt));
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
      // Normalized storage keeps headroom on devices without a renderable floating-point texture.
      const storageScale = halfFloat ? 1 : 1 / 3;
      gl.viewport(0, 0, storedWidth, storedHeight);
      gl.useProgram(program);
      gl.enable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D, noise);
      gl.clearColor(.020 * storageScale, .027 * storageScale, .043 * storageScale, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.storageScale, storageScale);
      gl.uniform2f(u.viewport, width, height);
      gl.uniform2f(u.center, width * (pure ? 0 : narrow ? .055 : .125), height * (pure ? 0 : narrow ? .20 : .045));
      gl.uniform2f(u.pointer, pointer.x, pointer.y);
      gl.uniform3f(u.camera, -.18 + view.yaw + galacticRotation, view.tilt, -.22);
      gl.uniform1f(u.radius, radius);
      gl.uniform1f(u.time, elapsed);
      const render = (layer, kind, blend) => {
        const nucleus = layer === 'nucleus';
        gl.blendFuncSeparate(gl.SRC_ALPHA, blend, nucleus ? gl.ONE : gl.ZERO, nucleus ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
        gl.uniform1i(u.kind, kind);
        gl.bindVertexArray(layers[layer].vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layers[layer].count);
      };
      render('sky', 3, gl.ONE);
      render('discLight', 4, gl.ONE);
      render('gas', 1, gl.ONE);
      render('stars', 0, gl.ONE);
      render('dust', 2, gl.ONE_MINUS_SRC_ALPHA);
      render('nucleus', 4, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.useProgram(composite);
      gl.uniform1f(exposureScale, 1 / storageScale);
      gl.bindTexture(gl.TEXTURE_2D, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)');
  const memory = navigator.deviceMemory ?? 8;
  const profile = coarse.matches || window.innerWidth <= 820 || memory <= 4
    ? profiles.light : (navigator.hardwareConcurrency ?? 4) < 8 ? profiles.medium : profiles.high;
  const clock = document.getElementById('hero-sim-time');
  const gl = canvas.getContext('webgl2', {alpha:false, antialias:false, depth:false, stencil:false});
  const target = {x:0,y:0}, pointer = {x:0,y:0};
  const view = {yaw:0, tilt:initialTilt};
  let drag = null;
  let render = null, visible = true, request = 0, width = 0, height = 0;
  let elapsed = 0, lastFrame = 0;

  function schedule() {
    if (request || !render || !visible || document.hidden) return;
    request = requestAnimationFrame(frame);
  }

  function updateClock() {
    if (!clock || !visible || document.hidden) return;
    const time = 'T+ ' + (initialSimYears + simYearsSinceLoad(performance.now())).toFixed(1) + ' YR';
    if (clock.textContent !== time) clock.textContent = time;
  }

  function frame(now) {
    request = 0;
    if (!visible || document.hidden) return;
    if (!lastFrame || motion.matches || now - lastFrame >= profile.frameMs - 2) {
      if (lastFrame && !motion.matches) {
        elapsed += Math.min((now - lastFrame) / 1000, .08);
      }
      lastFrame = now;
      if (render && width && height && !gl.isContextLost()) {
        pointer.x = motion.matches ? 0 : pointer.x + (target.x - pointer.x) * .060;
        pointer.y = motion.matches ? 0 : pointer.y + (target.y - pointer.y) * .060;
        // Positive shader angles turn counterclockwise. Viewed from galactic north, the disc rotates clockwise.
        const galacticRotation = -TAU * (simYearsSinceLoad(now) % solarOrbitSimYears) / solarOrbitSimYears;
        render(width, height, elapsed, galacticRotation, stage.classList.contains('is-pure-sky'), view, pointer);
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
    const pixelsWide = Math.max(1, Math.round(width * dpr)), pixelsHigh = Math.max(1, Math.round(height * dpr));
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
      case 'ArrowLeft': orbit(-.13, 0); break;
      case 'ArrowRight': orbit(.13, 0); break;
      case 'ArrowUp': orbit(0, -.085); break;
      case 'ArrowDown': orbit(0, .085); break;
      default: return;
    }
    event.preventDefault();
  });

  canvas.addEventListener('pointerdown', event => {
    if (!render || drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY};
    canvas.classList.add('is-dragging');
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    orbit((event.clientX - drag.x) * .009, (event.clientY - drag.y) * .006);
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
  }, {passive:true});
  stage.addEventListener('pointerleave', () => { target.x = 0; target.y = 0; }, {passive:true});
  document.addEventListener('visibilitychange', resetFrame);
  document.addEventListener('stars:skychange', resetFrame);
  motion.addEventListener('change', resetFrame);
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    resetFrame();
  }).observe(stage);
  if (clock) setInterval(updateClock, 700);
  initialize();
})();
