import { escapeHtml } from '../utils/validation.js';

const NAV_ITEMS = [
  { href: '#about', label: 'About' },
  { href: '#skills', label: 'Skills' },
  { href: '#projects', label: 'Projects' },
  { href: '#journey', label: 'Journey' },
  { href: '#contact', label: 'Contact' },
];

export function renderNavbar(container, { theme, onToggleTheme }) {
  container.innerHTML = `
    <nav class="container nav-bar" aria-label="Primary navigation">
      <a href="#about" class="brand">Ojasvi<span>.dev</span></a>
      <ul class="nav-links" id="nav-links">
        ${NAV_ITEMS.map((item) => `<li><a href="${item.href}">${escapeHtml(item.label)}</a></li>`).join('')}
      </ul>
      <div class="nav-controls">
        <button type="button" id="theme-toggle" class="icon-btn" aria-label="Toggle color theme">
          ${theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
        <button type="button" id="menu-toggle" class="icon-btn menu-toggle" aria-expanded="false" aria-controls="nav-links">
          Menu
        </button>
      </div>
    </nav>
    <div class="scroll-progress-track" aria-hidden="true">
      <div id="scroll-progress-bar" class="scroll-progress-bar"></div>
    </div>
  `;

  const themeBtn = container.querySelector('#theme-toggle');
  const menuBtn = container.querySelector('#menu-toggle');
  const navLinks = container.querySelector('#nav-links');

  themeBtn.addEventListener('click', () => {
    const nextTheme = onToggleTheme();
    themeBtn.textContent = nextTheme === 'dark' ? 'Light Mode' : 'Dark Mode';
  });

  menuBtn.addEventListener('click', () => {
    const isOpen = navLinks.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(isOpen));
  });

  navLinks.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      navLinks.classList.remove('open');
      menuBtn.setAttribute('aria-expanded', 'false');
    });
  });
}
