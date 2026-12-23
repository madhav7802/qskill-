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

export function attachBorderGlow(card, { initialSweep = false } = {}) {
  if (!card || card.dataset.glowBound === 'true') return;
  card.dataset.glowBound = 'true';
  card.classList.add('border-glow-card');

  if (!card.querySelector(':scope > .edge-light')) {
    const edgeLight = document.createElement('span');
    edgeLight.className = 'edge-light';
    edgeLight.setAttribute('aria-hidden', 'true');
    card.prepend(edgeLight);
  }

  let rafId = null;
  let lastEvent = null;

  card.addEventListener(
    'pointermove',
    (e) => {
      lastEvent = { clientX: e.clientX, clientY: e.clientY };
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!lastEvent) return;
        const rect = card.getBoundingClientRect();
        const x = lastEvent.clientX - rect.left;
        const y = lastEvent.clientY - rect.top;
        const edge = computeEdgeProximity(rect.width, rect.height, x, y);
        const angle = computeCursorAngle(rect.width, rect.height, x, y);
        card.style.setProperty('--edge-proximity', (edge * 100).toFixed(2));
        card.style.setProperty('--cursor-angle', `${angle.toFixed(2)}deg`);
      });
    },
    { passive: true }
  );

  card.addEventListener(
    'pointerleave',
    () => {
      card.style.setProperty('--edge-proximity', '0');
    },
    { passive: true }
  );

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (initialSweep && !reducedMotion) {
    card.classList.add('sweep-active');
    const start = performance.now();
    const duration = 2200;
    const sweep = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const angle = 110 + progress * 350;
      const edge = progress < 0.7 ? Math.min(1, progress * 2) * 100 : (1 - (progress - 0.7) / 0.3) * 100;
      card.style.setProperty('--cursor-angle', `${angle.toFixed(1)}deg`);
      card.style.setProperty('--edge-proximity', edge.toFixed(1));
      if (progress < 1) {
        requestAnimationFrame(sweep);
      } else {
        card.classList.remove('sweep-active');
        card.style.setProperty('--edge-proximity', '0');
      }
    };
    requestAnimationFrame(sweep);
  }
}

export function initBorderGlow(selector, options = {}) {
  document.querySelectorAll(selector).forEach((el, idx) => {
    attachBorderGlow(el, { initialSweep: Boolean(options.initialSweep && idx === 0) });
  });
}
