/* 《光锥之外》内页暗室星幕（含时空跃迁减速落地接力） */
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
        depth: 0.35 + rand() * 0.65,
        color: SPECTRAL_COLORS[specIdx],
        radius,
        alpha,
        halo: magTier > 0.95
      });
    }
    return stars;
  }

  function detectWarpArrival() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('entry') === 'warp') return true;
      const stamp = Number(sessionStorage.getItem('stars.warpEntry') || '0');
      if (stamp && Date.now() - stamp < 8000) return true;
    } catch (_) {}
    return Boolean(window.__STARS_WARP_ARRIVAL__);
  }

  function initAmbientCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const stars = createStars(220, 42197);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let warpBrakeStart = (!reduced && detectWarpArrival()) ? performance.now() : 0;
    const warpBrakeDuration = 860;
    let rafId = 0;

    function drawFrame(nowMs) {
      rafId = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      let brakePower = 0;
      let arrivalU = 1;
      if (warpBrakeStart > 0) {
        arrivalU = Math.min(1, Math.max(0, (nowMs - warpBrakeStart) / warpBrakeDuration));
        // Quintic astronomical deceleration: starts fast with streaks, smoothly locks to pinpoint stars
        brakePower = Math.pow(1 - arrivalU, 3.6);
        if (arrivalU >= 1) warpBrakeStart = 0;
      }

      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxDiag = Math.hypot(cx, cy) || 1;

      for (const s of stars) {
        const basePx = s.x * w;
        const basePy = s.y * h;
        const dx = basePx - cx;
        const dy = basePy - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = dx / dist;
        const ny = dy / dist;

        // Stars glide radially outward into their resting positions as camera brakes from warp
        const radialPull = 1 - brakePower * 0.28 * s.depth;
        const px = cx + dx * radialPull;
        const py = cy + dy * radialPull;

        if (brakePower > 0.012) {
          const streakLen = brakePower * (18 + 150 * (dist / maxDiag)) * s.depth;
          const tailX = px - nx * streakLen;
          const tailY = py - ny * streakLen;
          const grad = ctx.createLinearGradient(tailX, tailY, px, py);
          grad.addColorStop(0, 'rgba(111, 227, 255, 0)');
          grad.addColorStop(0.65, 'rgba(186, 224, 255, ' + (s.alpha * 0.65).toFixed(3) + ')');
          grad.addColorStop(1, 'rgba(234, 242, 255, ' + Math.min(1, s.alpha + 0.22).toFixed(3) + ')');
          ctx.strokeStyle = grad;
          ctx.lineWidth = Math.max(0.85, s.radius * 0.95);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(px, py);
          ctx.stroke();
        } else {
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
      }

      // Single crisp cyan arrival horizon ring expanding gently as deceleration settles
      if (arrivalU < 0.78 && brakePower > 0) {
        const ringU = arrivalU / 0.78;
        const ringEase = 1 - Math.pow(1 - ringU, 3);
        const ringR = 14 + ringEase * Math.min(w, h) * 0.34;
        ctx.globalAlpha = 0.42 * (1 - ringU);
        ctx.strokeStyle = '#6FE3FF';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.globalAlpha = 1;

      if (warpBrakeStart > 0) {
        rafId = requestAnimationFrame(drawFrame);
      }
    }

    function trigger() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(drawFrame);
    }

    document.addEventListener('stars:warparrival', (e) => {
      if (e.detail && e.detail.reduced) return;
      if (!warpBrakeStart) {
        warpBrakeStart = performance.now();
        trigger();
      }
    });

    trigger();
    window.addEventListener('resize', trigger, { passive: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const ambientCanvas = document.getElementById('ambient-canvas');
    if (ambientCanvas) initAmbientCanvas(ambientCanvas);
  });
})();
