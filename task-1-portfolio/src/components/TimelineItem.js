import { escapeHtml } from '../utils/validation.js';

export function renderTimelineItem(item) {
  return `
    <article class="timeline-item">
      <div class="timeline-period">${escapeHtml(item.period)}</div>
      <h4>${escapeHtml(item.title)}</h4>
      <div class="timeline-org">${escapeHtml(item.organization)}</div>
      <p>${escapeHtml(item.description)}</p>
    </article>
  `;
}
