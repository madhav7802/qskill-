import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, filterProjects, validateContactForm } from '../src/utils/validation.js';
import { portfolioData } from '../src/data/portfolioData.js';
import { renderProjectCard } from '../src/components/ProjectCard.js';
import { renderSkillCard } from '../src/components/SkillCard.js';
import { createPortfolioServer } from '../server.js';

test('validateContactForm rejects invalid inputs with specific field errors', () => {
  const result = validateContactForm({
    name: 'A',
    email: 'invalid-email',
    subject: 'Hi',
    message: 'Too short',
  });

  assert.equal(result.valid, false);
  assert.ok(result.errors.name);
  assert.ok(result.errors.email);
  assert.ok(result.errors.subject);
  assert.ok(result.errors.message);
});

test('validateContactForm accepts valid trimmed inputs', () => {
  const result = validateContactForm({
    name: '  Priya Sharma  ',
    email: 'priya@example.com',
    subject: 'Full Stack Opportunity',
    message: 'Hello Aarav, we would love to invite you for an interview next week.',
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.sanitized.name, 'Priya Sharma');
});

test('filterProjects filters by category and search query', () => {
  const fullStack = filterProjects(portfolioData.projects, { category: 'Full Stack' });
  assert.equal(fullStack.length, 1);
  assert.equal(fullStack[0].id, 'ecommerce-platform');

  const wsSearch = filterProjects(portfolioData.projects, { category: 'All', query: 'websocket' });
  assert.equal(wsSearch.length, 1);
  assert.equal(wsSearch[0].id, 'realtime-chat');
});

test('component renderers escape HTML and avoid inline styles', () => {
  const escaped = escapeHtml('<script>alert(1)</script>');
  assert.equal(escaped, '&lt;script&gt;alert(1)&lt;/script&gt;');

  const cardHtml = renderProjectCard({
    id: 'demo',
    title: '<b>Demo</b>',
    category: 'Frontend',
    summary: 'Clean UI',
    tags: ['HTML5', 'CSS3'],
  });
  assert.match(cardHtml, /&lt;b&gt;Demo&lt;\/b&gt;/);
  assert.match(cardHtml, /data-project-id="demo"/);

  const skillHtml = renderSkillCard({ name: 'Node.js', category: 'Backend', level: 88, years: '2 yrs' });
  assert.match(skillHtml, /value="88"/);
  assert.doesNotMatch(skillHtml, /style="/);
});

test('portfolio static server enforces security headers and blocks non-public files', async () => {
  const server = createPortfolioServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.match(home.headers.get('content-security-policy'), /style-src 'self'/);

    const portrait = await fetch(`${baseUrl}/assets/voxel-portrait.jpg`);
    assert.equal(portrait.status, 200);
    assert.equal(portrait.headers.get('content-type'), 'image/jpeg');

    const effectsCss = await fetch(`${baseUrl}/styles/effects.css`);
    assert.equal(effectsCss.status, 200);

    const floatingJs = await fetch(`${baseUrl}/src/effects/FloatingLines.js`);
    assert.equal(floatingJs.status, 200);

    const splashJs = await fetch(`${baseUrl}/src/effects/SplashCursor.js`);
    assert.equal(splashJs.status, 200);

    const chromaJs = await fetch(`${baseUrl}/src/effects/ChromaTilt.js`);
    assert.equal(chromaJs.status, 200);

    const blockedPkg = await fetch(`${baseUrl}/package.json`);
    assert.equal(blockedPkg.status, 404);

    const blockedServer = await fetch(`${baseUrl}/server.js`);
    assert.equal(blockedServer.status, 404);

    const blockedDot = await fetch(`${baseUrl}/.gitignore`);
    assert.equal(blockedDot.status, 404);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
