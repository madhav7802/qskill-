export function initSplashCursor(canvas) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let lastX = null;
  let lastY = null;
  let hueOffset = 205;

  const particles = [];
  const MAX_PARTICLES = 72;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextW = Math.floor(width * dpr);
    const nextH = Math.floor(height * dpr);
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnTrail(x, y, vx, vy) {
    const speed = Math.min(Math.hypot(vx, vy), 36);
    const count = speed > 6 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      const angle = Math.atan2(vy, vx) + (Math.random() - 0.5) * 1.1;
      const spreadSpeed = 0.4 + Math.random() * 1.4;
      hueOffset = (hueOffset + 1.6) % 360;
      const hue = 195 + Math.sin((hueOffset * Math.PI) / 180) * 65 + 45; // cyan -> indigo -> magenta
      particles.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y + (Math.random() - 0.5) * 6,
        vx: Math.cos(angle) * spreadSpeed + vx * 0.08,
        vy: Math.sin(angle) * spreadSpeed + vy * 0.08,
        radius: 14 + speed * 0.55 + Math.random() * 10,
        alpha: 0.28 + Math.min(speed / 60, 0.2),
        hue,
      });
    }
  }

  function tick() {
    ctx.clearRect(0, 0, width, height);
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    ctx.globalCompositeOperation = isDark ? 'lighter' : 'source-over';

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.radius *= 0.985;
      p.alpha *= 0.91;

      if (p.alpha < 0.015 || p.radius < 2) {
        particles.splice(i, 1);
        continue;
      }

      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius);
      grad.addColorStop(0, `hsla(${p.hue}, 92%, ${isDark ? 65 : 56}%, ${p.alpha})`);
      grad.addColorStop(0.5, `hsla(${(p.hue + 28) % 360}, 88%, 62%, ${p.alpha * 0.45})`);
      grad.addColorStop(1, `hsla(${p.hue}, 90%, 60%, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalCompositeOperation = 'source-over';
    if (particles.length > 0 && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
    }
  }

  function ensureLoop() {
    if (rafId === null && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function onPointerMove(e) {
    const x = e.clientX;
    const y = e.clientY;
    const vx = lastX === null ? 0 : x - lastX;
    const vy = lastY === null ? 0 : y - lastY;
    lastX = x;
    lastY = y;
    spawnTrail(x, y, vx, vy);
    ensureLoop();
  }

  function onPointerDown(e) {
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      spawnTrail(e.clientX, e.clientY, Math.cos(a) * 14, Math.sin(a) * 14);
    }
    ensureLoop();
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });

  return () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
  };
}
