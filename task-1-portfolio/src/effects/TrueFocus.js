import { escapeHtml } from '../utils/validation.js';

export function initTrueFocus(container, phrases = ['Software Engineer', 'Full Stack', 'AI Systems']) {
  if (!container || !phrases.length) return () => {};
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  container.className = 'focus-container';
  container.innerHTML = `
    ${phrases
      .map(
        (phrase, index) => `
        <span class="focus-word ${index === 0 ? 'active' : 'blurred'}" data-focus-idx="${index}" tabindex="0">
          ${escapeHtml(phrase)}
        </span>`
      )
      .join('')}
    <div class="focus-frame" aria-hidden="true">
      <span class="corner top-left"></span>
      <span class="corner top-right"></span>
      <span class="corner bottom-left"></span>
      <span class="corner bottom-right"></span>
    </div>
  `;

  const wordEls = [...container.querySelectorAll('.focus-word')];
  const frameEl = container.querySelector('.focus-frame');
  let activeIndex = 0;
  let paused = false;

  function updateFrame() {
    const parentRect = container.getBoundingClientRect();
    const target = wordEls[activeIndex];
    if (!target || !parentRect.width) return;

    const r = target.getBoundingClientRect();
    const x = r.left - parentRect.left;
    const y = r.top - parentRect.top;
    frameEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    frameEl.style.width = `${r.width.toFixed(1)}px`;
    frameEl.style.height = `${r.height.toFixed(1)}px`;

    wordEls.forEach((el, i) => {
      el.classList.toggle('active', i === activeIndex);
      el.classList.toggle('blurred', i !== activeIndex);
    });
  }

  function setFocus(index) {
    activeIndex = index;
    updateFrame();
  }

  wordEls.forEach((el, idx) => {
    el.addEventListener('pointerenter', () => {
      paused = true;
      setFocus(idx);
    });
    el.addEventListener('focus', () => {
      paused = true;
      setFocus(idx);
    });
  });

  container.addEventListener('pointerleave', () => {
    paused = false;
  });

  const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateFrame) : null;
  resizeObs?.observe(container);

  requestAnimationFrame(updateFrame);

  const timer = reducedMotion
    ? null
    : setInterval(() => {
        if (!paused && !document.hidden) {
          setFocus((activeIndex + 1) % wordEls.length);
        }
      }, 2200);

  return () => {
    if (timer) clearInterval(timer);
    resizeObs?.disconnect();
  };
}
