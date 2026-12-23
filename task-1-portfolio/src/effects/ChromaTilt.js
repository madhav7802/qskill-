export function attachChromaTilt(el, { maxTilt = 6 } = {}) {
  if (!el || el.dataset.chromaTiltBound === 'true') return;
  el.dataset.chromaTiltBound = 'true';
  el.classList.add('chroma-tilt-card');

  let rafId = null;
  let lastCoords = null;

  el.addEventListener(
    'pointermove',
    (e) => {
      lastCoords = { clientX: e.clientX, clientY: e.clientY };
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!lastCoords) return;
        const rect = el.getBoundingClientRect();
        const x = lastCoords.clientX - rect.left;
        const y = lastCoords.clientY - rect.top;
        const nx = (x / Math.max(1, rect.width) - 0.5) * 2;
        const ny = (y / Math.max(1, rect.height) - 0.5) * 2;

        el.style.setProperty('--mouse-x', `${x.toFixed(1)}px`);
        el.style.setProperty('--mouse-y', `${y.toFixed(1)}px`);
        el.style.setProperty('--tilt-y', `${(nx * maxTilt).toFixed(2)}deg`);
        el.style.setProperty('--tilt-x', `${(-ny * maxTilt).toFixed(2)}deg`);
      });
    },
    { passive: true }
  );

  el.addEventListener(
    'pointerleave',
    () => {
      el.style.setProperty('--tilt-x', '0deg');
      el.style.setProperty('--tilt-y', '0deg');
    },
    { passive: true }
  );
}

export function initChromaTilt(selector, options = {}) {
  document.querySelectorAll(selector).forEach((el) => attachChromaTilt(el, options));
}
