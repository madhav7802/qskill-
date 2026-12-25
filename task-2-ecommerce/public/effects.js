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
