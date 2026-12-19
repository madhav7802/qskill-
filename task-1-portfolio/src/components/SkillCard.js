import { escapeHtml } from '../utils/validation.js';

export function renderSkillCard(skill) {
  const level = Math.max(0, Math.min(100, Number(skill.level) || 0));
  return `
    <article class="skill-card reveal">
      <div class="skill-top">
        <span>${escapeHtml(skill.name)}</span>
        <span class="skill-category">${escapeHtml(skill.category)}</span>
      </div>
      <progress
        class="skill-progress"
        value="${level}"
        max="100"
        aria-label="${escapeHtml(skill.name)} proficiency"
      >${level}%</progress>
      <div class="skill-meta">
        <span>${level}% proficiency</span>
        <span>${escapeHtml(skill.years)}</span>
      </div>
    </article>
  `;
}
