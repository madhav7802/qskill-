import { escapeHtml } from '../utils/validation.js';

export function openProjectModal(modalEl, project) {
  if (!project) return;

  modalEl.innerHTML = `
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <span class="skill-category">${escapeHtml(project.category)}</span>
          <h3 id="modal-title">${escapeHtml(project.title)}</h3>
        </div>
        <button type="button" class="icon-btn" id="close-modal-btn" aria-label="Close modal">&times; Close</button>
      </div>
      <p>${escapeHtml(project.summary)}</p>
      <div>
        <strong>Key Engineering Highlights</strong>
        <ul class="modal-highlights">
          ${(project.highlights || []).map((point) => `<li>${escapeHtml(point)}</li>`).join('')}
        </ul>
      </div>
      <div class="tag-list">
        ${(project.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}
      </div>
    </div>
  `;

  modalEl.classList.remove('hidden');
  const closeBtn = modalEl.querySelector('#close-modal-btn');
  closeBtn.focus();
}

export function closeProjectModal(modalEl) {
  modalEl.classList.add('hidden');
  modalEl.innerHTML = '';
}
