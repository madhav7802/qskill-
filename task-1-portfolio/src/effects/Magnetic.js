export function initMagneticButtons(selector, { strength = 0.24 } = {}) {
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

export function initScrollProgress(barEl) {
  if (!barEl) return () => {};
  let rafId = null;

  function update() {
    rafId = null;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
    barEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }

  function onScroll() {
    if (rafId === null) rafId = requestAnimationFrame(update);
  }

  update();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  return () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
  };
}
