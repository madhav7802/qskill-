import { escapeHtml } from '../utils/validation.js';

export function renderProjectCard(project) {
  return `
    <article class="project-card reveal" data-project-id="${escapeHtml(project.id)}">
      <div class="project-card-head">
        <h3>${escapeHtml(project.title)}</h3>
        <span class="skill-category">${escapeHtml(project.category)}</span>
      </div>
      <p>${escapeHtml(project.summary)}</p>
      <div class="tag-list">
        ${(project.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}
      </div>
      <button type="button" class="btn btn-outline view-project-btn" data-project-id="${escapeHtml(project.id)}">
        View Details
      </button>
    </article>
  `;
}
