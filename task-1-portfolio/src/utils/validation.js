export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateContactForm(fields) {
  const errors = {};
  const name = String(fields?.name ?? '').trim();
  const email = String(fields?.email ?? '').trim();
  const subject = String(fields?.subject ?? '').trim();
  const message = String(fields?.message ?? '').trim();

  if (name.length < 2) {
    errors.name = 'Please enter your full name (at least 2 characters).';
  }
  if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'Please enter a valid email address.';
  }
  if (subject.length < 3) {
    errors.subject = 'Subject must be at least 3 characters long.';
  }
  if (message.length < 15) {
    errors.message = 'Message must be at least 15 characters long.';
  } else if (message.length > 500) {
    errors.message = 'Message cannot exceed 500 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: { name, email, subject, message },
  };
}

export function filterProjects(projects, { category = 'All', query = '' } = {}) {
  const normalizedQuery = query.trim().toLowerCase();
  return projects.filter((project) => {
    const matchesCategory = category === 'All' || project.category === category;
    if (!matchesCategory) return false;
    if (!normalizedQuery) return true;
    const haystack = [project.title, project.summary, project.category, ...(project.tags || [])]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}
