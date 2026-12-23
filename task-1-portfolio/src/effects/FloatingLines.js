export function initFloatingLines(canvas, hostEl) {
  if (!canvas || !hostEl) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const speedScale = reducedMotion ? 0.35 : 1;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let isVisible = true;
  const startTime = performance.now();

  const mouse = { x: 0.5, y: 0.5, targetX: 0.5, targetY: 0.5, influence: 0, targetInfluence: 0 };

  function getPalette() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return isDark
      ? ['#38bdf8', '#818cf8', '#c084fc', '#f472b6']
      : ['#2563eb', '#6366f1', '#9333ea', '#db2777'];
  }

  function resize() {
    const rect = hostEl.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextW = Math.floor(width * dpr);
    const nextH = Math.floor(height * dpr);
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawFrame(now) {
    const t = ((now - startTime) * 0.001) * speedScale;
    mouse.x += (mouse.targetX - mouse.x) * 0.07;
    mouse.y += (mouse.targetY - mouse.y) * 0.07;
    mouse.influence += (mouse.targetInfluence - mouse.influence) * 0.07;

    ctx.clearRect(0, 0, width, height);

    const lineColors = getPalette();
    const waveGroups = [
      { count: 5, baseY: height * 0.25, amp: 24, freq: 0.0055, speed: 0.65, spread: 14, color: lineColors[0], alpha: 0.34 },
      { count: 6, baseY: height * 0.52, amp: 30, freq: 0.0045, speed: -0.55, spread: 16, color: lineColors[2], alpha: 0.32 },
      { count: 5, baseY: height * 0.79, amp: 22, freq: 0.0062, speed: 0.5, spread: 13, color: lineColors[3], alpha: 0.28 },
    ];

    const step = Math.max(10, Math.floor(width / 70));
    const mousePxX = mouse.x * width;
    const mousePxY = mouse.y * height;
    const bendRadiusSq = 230 * 230;

    for (const group of waveGroups) {
      ctx.strokeStyle = group.color;
      ctx.lineWidth = 1.65;

      for (let i = 0; i < group.count; i++) {
        const offset = (i - (group.count - 1) / 2) * group.spread;
        ctx.globalAlpha = group.alpha * (1 - Math.abs(i - group.count / 2) * 0.11);
        ctx.beginPath();

        for (let x = 0; x <= width + step; x += step) {
          const phase = x * group.freq + t * group.speed + i * 0.42;
          let y = group.baseY + offset + Math.sin(phase) * group.amp + Math.cos(phase * 0.55) * (group.amp * 0.35);

          if (mouse.influence > 0.01) {
            const dx = x - mousePxX;
            const dy = y - mousePxY;
            const distSq = dx * dx + dy * dy;
            const falloff = Math.exp(-distSq / bendRadiusSq);
            y += (mousePxY - y) * falloff * 0.42 * mouse.influence;
          }

          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    if (isVisible && !document.hidden) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = null;
    }
  }

  function startLoop() {
    if (rafId === null && isVisible && !document.hidden) {
      rafId = requestAnimationFrame(drawFrame);
    }
  }

  function onPointerMove(e) {
    const rect = hostEl.getBoundingClientRect();
    mouse.targetX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    mouse.targetY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    mouse.targetInfluence = 1;
  }

  function onPointerLeave() {
    mouse.targetInfluence = 0;
  }

  function onVisibilityChange() {
    if (document.hidden && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    } else {
      startLoop();
    }
  }

  resize();
  startLoop();

  const resizeObs =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          resize();
          if (rafId === null && isVisible && !document.hidden) startLoop();
        })
      : null;
  resizeObs?.observe(hostEl);

  const intersectObs =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          isVisible = entries[0]?.isIntersecting ?? true;
          if (isVisible) startLoop();
        })
      : null;
  intersectObs?.observe(hostEl);

  hostEl.addEventListener('pointermove', onPointerMove, { passive: true });
  hostEl.addEventListener('pointerleave', onPointerLeave, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    resizeObs?.disconnect();
    intersectObs?.disconnect();
    hostEl.removeEventListener('pointermove', onPointerMove);
    hostEl.removeEventListener('pointerleave', onPointerLeave);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
