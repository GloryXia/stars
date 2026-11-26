/* 《光锥之外》内页暗室星幕 */
(function () {
  const SPECTRAL_COLORS = [
    '#9DB4FF', // O
    '#AABFFF', // B
    '#CAD8FF', // A
    '#FBF8FF', // F
    '#FFF4E8', // G
    '#FFDDB4', // K
    '#FFBD6F'  // M
  ];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createStars(count, seed) {
    const rand = mulberry32(seed);
    const stars = [];
    for (let i = 0; i < count; i++) {
      const rPick = rand();
      // Weighted realistic distribution toward G/K/M stars, few O/B
      const specIdx =
        rPick < 0.03 ? 0 :
        rPick < 0.10 ? 1 :
        rPick < 0.22 ? 2 :
        rPick < 0.38 ? 3 :
        rPick < 0.58 ? 4 :
        rPick < 0.80 ? 5 : 6;
      const magTier = rand();
      const radius = magTier > 0.96 ? 1.85 : magTier > 0.86 ? 1.35 : magTier > 0.55 ? 0.95 : 0.65;
      const alpha = magTier > 0.94 ? 0.88 : magTier > 0.72 ? 0.56 : 0.30;
      stars.push({
        x: rand(),
        y: rand(),
        color: SPECTRAL_COLORS[specIdx],
        radius,
        alpha,
        halo: magTier > 0.95
      });
    }
    return stars;
  }

  function initAmbientCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const stars = createStars(210, 42197);

    function draw() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const s of stars) {
        const px = s.x * w;
        const py = s.y * h;
        if (s.halo) {
          const grad = ctx.createRadialGradient(px, py, 0, px, py, s.radius * 5.5);
          grad.addColorStop(0, s.color + '44');
          grad.addColorStop(1, s.color + '00');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, s.radius * 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(px, py, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    draw();
    window.addEventListener('resize', draw, { passive: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const ambientCanvas = document.getElementById('ambient-canvas');
    if (ambientCanvas) initAmbientCanvas(ambientCanvas);
  });
})();
