import { portfolioData } from './data/portfolioData.js?v=5';
import { escapeHtml, filterProjects, validateContactForm } from './utils/validation.js?v=5';
import { renderNavbar } from './components/Navbar.js?v=5';
import { renderSkillCard } from './components/SkillCard.js?v=5';
import { renderProjectCard } from './components/ProjectCard.js?v=5';
import { renderTimelineItem } from './components/TimelineItem.js?v=5';
import { closeProjectModal, openProjectModal } from './components/Modal.js?v=5';
import { initFloatingLines } from './effects/FloatingLines.js?v=5';
import { initBorderGlow } from './effects/BorderGlow.js?v=5';
import { initTrueFocus } from './effects/TrueFocus.js?v=5';
import { initSplashCursor } from './effects/SplashCursor.js?v=5';
import { initChromaTilt } from './effects/ChromaTilt.js?v=5';
import { initMagneticButtons, initScrollProgress } from './effects/Magnetic.js?v=5';

const state = {
  theme: localStorage.getItem('portfolio_theme') || 'light',
  skillCategory: 'All',
  projectCategory: 'All',
  projectQuery: '',
};

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('portfolio_theme', theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme(state.theme);
  return state.theme;
}

function renderProfile() {
  const { profile } = portfolioData;
  document.getElementById('profile-bio').textContent = profile.bio;
  document.getElementById('card-name').textContent = profile.name;
  document.getElementById('card-location').textContent = profile.location;

  document.getElementById('hero-stats').innerHTML = profile.stats
    .map(
      (stat) => `
      <div class="stat-box">
        <span class="stat-value">${escapeHtml(stat.value)}</span>
        <span class="stat-label">${escapeHtml(stat.label)}</span>
      </div>
    `
    )
    .join('');

  document.getElementById('card-highlights').innerHTML = profile.highlights
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('');
}

function renderFilterButtons(container, categories, activeCategory, onSelect) {
  container.innerHTML = categories
    .map(
      (cat) => `
      <button
        type="button"
        class="filter-btn ${cat === activeCategory ? 'active' : ''}"
        data-category="${escapeHtml(cat)}"
        role="tab"
        aria-selected="${cat === activeCategory}"
      >${escapeHtml(cat)}</button>
    `
    )
    .join('');

  container.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => onSelect(btn.dataset.category));
  });
}

function observeReveals() {
  const els = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('visible'));
    return;
  }
  const revealObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08 }
  );
  els.forEach((el) => revealObserver.observe(el));
}

function renderSkillsSection() {
  const categories = ['All', ...new Set(portfolioData.skills.map((s) => s.category))];
  const filtersEl = document.getElementById('skill-filters');
  const gridEl = document.getElementById('skills-grid');

  const update = () => {
    renderFilterButtons(filtersEl, categories, state.skillCategory, (selected) => {
      state.skillCategory = selected;
      update();
    });
    const visible =
      state.skillCategory === 'All'
        ? portfolioData.skills
        : portfolioData.skills.filter((s) => s.category === state.skillCategory);
    gridEl.innerHTML = visible.map(renderSkillCard).join('');
    initBorderGlow('#skills-grid .skill-card');
    initChromaTilt('#skills-grid .skill-card', { maxTilt: 4 });
    observeReveals();
  };

  update();
}

function renderProjectsSection() {
  const categories = ['All', ...new Set(portfolioData.projects.map((p) => p.category))];
  const filtersEl = document.getElementById('project-filters');
  const gridEl = document.getElementById('projects-grid');
  const emptyEl = document.getElementById('projects-empty');
  const searchInput = document.getElementById('project-search');
  const modalEl = document.getElementById('project-modal');

  const update = () => {
    renderFilterButtons(filtersEl, categories, state.projectCategory, (selected) => {
      state.projectCategory = selected;
      update();
    });

    const filtered = filterProjects(portfolioData.projects, {
      category: state.projectCategory,
      query: state.projectQuery,
    });

    gridEl.innerHTML = filtered.map(renderProjectCard).join('');
    emptyEl.classList.toggle('hidden', filtered.length > 0);
    initBorderGlow('#projects-grid .project-card');
    initChromaTilt('#projects-grid .project-card', { maxTilt: 5 });
    initMagneticButtons('#projects-grid .btn');
    observeReveals();
  };

  searchInput.addEventListener('input', (event) => {
    state.projectQuery = event.target.value;
    update();
  });

  gridEl.addEventListener('click', (event) => {
    const btn = event.target.closest('.view-project-btn');
    if (!btn) return;
    const project = portfolioData.projects.find((p) => p.id === btn.dataset.projectId);
    openProjectModal(modalEl, project);
  });

  modalEl.addEventListener('click', (event) => {
    if (event.target === modalEl || event.target.closest('#close-modal-btn')) {
      closeProjectModal(modalEl);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modalEl.classList.contains('hidden')) {
      closeProjectModal(modalEl);
    }
  });

  update();
}

function renderTimelineSection() {
  document.getElementById('experience-timeline').innerHTML = portfolioData.experience
    .map(renderTimelineItem)
    .join('');
  document.getElementById('education-timeline').innerHTML = portfolioData.education
    .map(renderTimelineItem)
    .join('');
}

function setupContactSection() {
  const contactList = document.getElementById('contact-list');
  contactList.innerHTML = portfolioData.contact
    .map(
      (c) => `
      <li class="contact-item">
        <div>
          <strong>${escapeHtml(c.label)}</strong>
          ${
            c.href
              ? `<a href="${escapeHtml(c.href)}" target="${c.href.startsWith('http') ? '_blank' : '_self'}" rel="${c.href.startsWith('http') ? 'noreferrer noopener' : ''}">${escapeHtml(c.value)}</a>`
              : `<span>${escapeHtml(c.value)}</span>`
          }
        </div>
        ${
          c.copyable
            ? `<button type="button" class="btn btn-outline copy-btn" data-copy="${escapeHtml(c.value)}">Copy</button>`
            : ''
        }
      </li>`
    )
    .join('');

  contactList.addEventListener('click', async (event) => {
    const btn = event.target.closest('.copy-btn');
    if (!btn || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(btn.dataset.copy);
      const prev = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => {
        btn.textContent = prev;
      }, 1600);
    } catch {
      btn.textContent = 'Failed';
    }
  });

  const form = document.getElementById('contact-form');
  const messageInput = document.getElementById('contact-message');
  const charCount = document.getElementById('message-char-count');
  const feedback = document.getElementById('form-feedback');

  const fieldNames = ['name', 'email', 'subject', 'message'];

  const showErrors = (errors) => {
    fieldNames.forEach((field) => {
      const inputEl = document.getElementById(`contact-${field}`);
      const errorEl = document.getElementById(`error-${field}`);
      const msg = errors[field] || '';
      errorEl.textContent = msg;
      inputEl.classList.toggle('invalid', Boolean(msg));
    });
  };

  messageInput.addEventListener('input', () => {
    charCount.textContent = `${messageInput.value.length} / 500`;
  });

  form.addEventListener('input', (event) => {
    const targetName = event.target.name;
    if (!fieldNames.includes(targetName)) return;
    const formData = Object.fromEntries(new FormData(form).entries());
    const result = validateContactForm(formData);
    const errorEl = document.getElementById(`error-${targetName}`);
    const msg = result.errors[targetName] || '';
    errorEl.textContent = msg;
    event.target.classList.toggle('invalid', Boolean(msg));
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = Object.fromEntries(new FormData(form).entries());
    const result = validateContactForm(formData);

    showErrors(result.errors);
    feedback.classList.remove('hidden', 'success', 'error');

    if (!result.valid) {
      feedback.classList.add('error');
      feedback.textContent = 'Please fix the highlighted fields before sending your message.';
      return;
    }

    feedback.classList.add('success');
    feedback.textContent = `Thanks, ${result.sanitized.name}! Your inquiry ("${result.sanitized.subject}") has been validated and queued.`;
    form.reset();
    charCount.textContent = '0 / 500';
  });
}

function setupActiveNavAndFooter() {
  document.getElementById('footer-year').textContent = String(new Date().getFullYear());
  document.getElementById('back-to-top').addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const sections = document.querySelectorAll('main section[id]');
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        document.querySelectorAll('.nav-links a').forEach((link) => {
          link.classList.toggle('active', link.getAttribute('href') === `#${entry.id}`);
        });
      });
    },
    { rootMargin: '-40% 0px -50% 0px' }
  );
  sections.forEach((section) => observer.observe(section));
}

function init() {
  applyTheme(state.theme);
  renderNavbar(document.getElementById('site-header'), {
    theme: state.theme,
    onToggleTheme: toggleTheme,
  });
  renderProfile();
  renderSkillsSection();
  renderProjectsSection();
  renderTimelineSection();
  setupContactSection();
  setupActiveNavAndFooter();

  initSplashCursor(document.getElementById('splash-cursor-canvas'));
  initScrollProgress(document.getElementById('scroll-progress-bar'));
  initFloatingLines(
    document.getElementById('hero-floating-lines'),
    document.getElementById('about')
  );
  initTrueFocus(document.getElementById('typed-role'), [
    'Software Engineer',
    'Full Stack',
    '3D & AI Web',
  ]);
  initBorderGlow('.hero-card, .contact-form', { initialSweep: true });
  initChromaTilt('.hero-card, .timeline-item', { maxTilt: 5 });
  initMagneticButtons('.hero-actions .btn, .filter-btn, .contact-form .btn');
}

init();
