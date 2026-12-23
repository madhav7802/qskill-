function computeEdgeProximity(width, height, x, y) {
  const cx = width / 2;
  const cy = height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const kx = dx !== 0 ? cx / Math.abs(dx) : Infinity;
  const ky = dy !== 0 ? cy / Math.abs(dy) : Infinity;
  return Math.min(Math.max(1 / Math.min(kx, ky), 0), 1);
}

function computeCursorAngle(width, height, x, y) {
  const dx = x - width / 2;
  const dy = y - height / 2;
  if (dx === 0 && dy === 0) return 0;
  let degrees = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
  if (degrees < 0) degrees += 360;
  return degrees;
}

export function initChromaGlow(selector, { maxTilt = 4.5 } = {}) {
  document.querySelectorAll(selector).forEach((card) => {
    if (card.dataset.chromaGlowBound === 'true') return;
    card.dataset.chromaGlowBound = 'true';
    card.classList.add('chroma-glow-card');

    if (!card.querySelector(':scope > .edge-light')) {
      const edgeLight = document.createElement('span');
      edgeLight.className = 'edge-light';
      edgeLight.setAttribute('aria-hidden', 'true');
      card.prepend(edgeLight);
    }

    let rafId = null;
    let last = null;

    card.addEventListener(
      'pointermove',
      (e) => {
        last = { clientX: e.clientX, clientY: e.clientY };
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (!last) return;
          const rect = card.getBoundingClientRect();
          const x = last.clientX - rect.left;
          const y = last.clientY - rect.top;
          const edge = computeEdgeProximity(rect.width, rect.height, x, y);
          const angle = computeCursorAngle(rect.width, rect.height, x, y);
          const nx = (x / Math.max(1, rect.width) - 0.5) * 2;
          const ny = (y / Math.max(1, rect.height) - 0.5) * 2;

          card.style.setProperty('--edge-proximity', (edge * 100).toFixed(2));
          card.style.setProperty('--cursor-angle', `${angle.toFixed(2)}deg`);
          card.style.setProperty('--mouse-x', `${x.toFixed(1)}px`);
          card.style.setProperty('--mouse-y', `${y.toFixed(1)}px`);
          card.style.setProperty('--tilt-y', `${(nx * maxTilt).toFixed(2)}deg`);
          card.style.setProperty('--tilt-x', `${(-ny * maxTilt).toFixed(2)}deg`);
        });
      },
      { passive: true }
    );

    card.addEventListener(
      'pointerleave',
      () => {
        card.style.setProperty('--edge-proximity', '0');
        card.style.setProperty('--tilt-x', '0deg');
        card.style.setProperty('--tilt-y', '0deg');
      },
      { passive: true }
    );
  });
}

export function initMagneticButtons(selector, { strength = 0.22 } = {}) {
  document.querySelectorAll(selector).forEach((btn) => {
    if (btn.dataset.magneticBound === 'true') return;
    btn.dataset.magneticBound = 'true';
    btn.classList.add('magnetic-btn');

    let rafId = null;
    let last = null;

    btn.addEventListener(
      'pointermove',
      (e) => {
        last = { clientX: e.clientX, clientY: e.clientY };
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (!last) return;
          const rect = btn.getBoundingClientRect();
          const dx = (last.clientX - (rect.left + rect.width / 2)) * strength;
          const dy = (last.clientY - (rect.top + rect.height / 2)) * strength;
          btn.style.setProperty('--mag-x', `${dx.toFixed(1)}px`);
          btn.style.setProperty('--mag-y', `${dy.toFixed(1)}px`);
        });
      },
      { passive: true }
    );

    btn.addEventListener(
      'pointerleave',
      () => {
        btn.style.setProperty('--mag-x', '0px');
        btn.style.setProperty('--mag-y', '0px');
      },
      { passive: true }
    );
  });
}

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
  let hueOffset = 215;

  const particles = [];
  const MAX_PARTICLES = 60;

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
    const speed = Math.min(Math.hypot(vx, vy), 34);
    const count = speed > 6 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      const angle = Math.atan2(vy, vx) + (Math.random() - 0.5) * 1.1;
      const spreadSpeed = 0.35 + Math.random() * 1.2;
      hueOffset = (hueOffset + 1.8) % 360;
      const hue = 210 + Math.sin((hueOffset * Math.PI) / 180) * 55 + 30;
      particles.push({
        x: x + (Math.random() - 0.5) * 5,
        y: y + (Math.random() - 0.5) * 5,
        vx: Math.cos(angle) * spreadSpeed + vx * 0.07,
        vy: Math.sin(angle) * spreadSpeed + vy * 0.07,
        radius: 12 + speed * 0.45 + Math.random() * 8,
        alpha: 0.22 + Math.min(speed / 65, 0.18),
        hue,
      });
    }
  }

  function tick() {
    ctx.clearRect(0, 0, width, height);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.radius *= 0.985;
      p.alpha *= 0.9;

      if (p.alpha < 0.015 || p.radius < 2) {
        particles.splice(i, 1);
        continue;
      }

      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius);
      grad.addColorStop(0, `hsla(${p.hue}, 90%, 58%, ${p.alpha})`);
      grad.addColorStop(0.55, `hsla(${(p.hue + 24) % 360}, 85%, 60%, ${p.alpha * 0.4})`);
      grad.addColorStop(1, `hsla(${p.hue}, 90%, 60%, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }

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
    const vx = lastX === null ? 0 : e.clientX - lastX;
    const vy = lastY === null ? 0 : e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    spawnTrail(e.clientX, e.clientY, vx, vy);
    ensureLoop();
  }

  function onPointerDown(e) {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      spawnTrail(e.clientX, e.clientY, Math.cos(a) * 12, Math.sin(a) * 12);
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
