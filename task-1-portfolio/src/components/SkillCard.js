import { escapeHtml } from '../utils/validation.js';

export function renderSkillCard(skill) {
  const level = Math.max(0, Math.min(100, Number(skill.level) || 0));
  return `
    <article class="skill-card">
      <div class="skill-top">
        <span>${escapeHtml(skill.name)}</span>
        <span class="skill-category">${escapeHtml(skill.category)}</span>
      </div>
      <div class="progress-track" role="progressbar" aria-valuenow="${level}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(skill.name)} proficiency">
        <div class="progress-fill" style="width: ${level}%"></div>
      </div>
      <div class="skill-meta">${level}% proficiency · ${escapeHtml(skill.years)}</div>
    </article>
  `;
}
