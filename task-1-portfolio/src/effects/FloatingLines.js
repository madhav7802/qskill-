export function initFloatingLines(canvas, hostEl) {
  if (!canvas || !hostEl) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const lineColors = ['#38bdf8', '#818cf8', '#c084fc', '#f472b6'];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let isVisible = true;
  let startTime = performance.now();

  const mouse = { x: 0.5, y: 0.5, targetX: 0.5, targetY: 0.5, influence: 0, targetInfluence: 0 };

  function resize() {
    const rect = hostEl.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawFrame(now) {
    const t = reducedMotion ? 0 : (now - startTime) * 0.001;
    mouse.x += (mouse.targetX - mouse.x) * 0.06;
    mouse.y += (mouse.targetY - mouse.y) * 0.06;
    mouse.influence += (mouse.targetInfluence - mouse.influence) * 0.06;

    ctx.clearRect(0, 0, width, height);

    const waveGroups = [
      { count: 5, baseY: height * 0.28, amp: 24, freq: 0.0055, speed: 0.55, spread: 14, color: lineColors[0], alpha: 0.26 },
      { count: 6, baseY: height * 0.52, amp: 30, freq: 0.0045, speed: -0.45, spread: 16, color: lineColors[2], alpha: 0.24 },
      { count: 5, baseY: height * 0.76, amp: 22, freq: 0.0062, speed: 0.4, spread: 13, color: lineColors[3], alpha: 0.22 },
    ];

    const step = Math.max(10, Math.floor(width / 70));
    const mousePxX = mouse.x * width;
    const mousePxY = mouse.y * height;
    const bendRadiusSq = 220 * 220;

    for (const group of waveGroups) {
      ctx.strokeStyle = group.color;
      ctx.lineWidth = 1.25;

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
            y += (mousePxY - y) * falloff * 0.38 * mouse.influence;
          }

          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    if (!reducedMotion && isVisible && !document.hidden) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = null;
    }
  }

  function startLoop() {
    if (rafId === null && !reducedMotion && isVisible && !document.hidden) {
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
  drawFrame(performance.now());

  const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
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
