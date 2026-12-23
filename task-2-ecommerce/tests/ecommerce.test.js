import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { generateTotpCode } from '../src/auth.js';
import { signWebhookPayload } from '../src/security.js';

async function startTestServer(options = {}) {
  const db = createDatabase(':memory:');
  const webhookSecret = options.webhookSecret || crypto.randomBytes(32).toString('hex');
  const server = createApp(db, { ...options, webhookSecret });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    webhookSecret,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function req(baseUrl, path, { method = 'GET', token, cookie, headers = {}, body } = {}) {
  const reqHeaders = { 'Content-Type': 'application/json', ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (cookie) reqHeaders.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json();
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { status: res.status, headers: res.headers, setCookies, data };
}

function cookieHeaderFromSetCookies(setCookies) {
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

test('full e-commerce flow: HttpOnly cookies, refresh rotation, idempotent checkout, and webhook verification', async () => {
  const srv = await startTestServer();
  try {
    // 1. Register customer -> receives HttpOnly cookies
    const reg = await req(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Riya Patel', email: 'riya@example.com', password: 'Password123' },
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.setCookies.some((c) => c.startsWith('nm_access=') && c.includes('HttpOnly')));
    assert.ok(reg.setCookies.some((c) => c.startsWith('nm_refresh=') && c.includes('HttpOnly')));
    const initialCookies = cookieHeaderFromSetCookies(reg.setCookies);

    // 2. Refresh token rotation & reuse detection
    const rotated = await req(srv.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      cookie: initialCookies,
      body: {},
    });
    assert.equal(rotated.status, 200);
    const rotatedCookies = cookieHeaderFromSetCookies(rotated.setCookies);

    // Replaying old refresh token fails and revokes family
    const replay = await req(srv.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      cookie: initialCookies,
      body: {},
    });
    assert.equal(replay.status, 401);

    // Re-login cleanly
    const login = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'riya@example.com', password: 'Password123' },
    });
    assert.equal(login.status, 200);
    const customerCookies = cookieHeaderFromSetCookies(login.setCookies);

    // 3. Admin login + create product + check stock
    const adminLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@novamart.dev', password: 'Admin@123' },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookies = cookieHeaderFromSetCookies(adminLogin.setCookies);

    const createdProd = await req(srv.baseUrl, '/api/products', {
      method: 'POST',
      cookie: adminCookies,
      body: {
        name: 'Studio Monitor Stand',
        description: 'Solid aluminum riser stand for dual monitors and accessories.',
        category: 'Home Office',
        price: 65.0,
        stock: 5,
        icon_key: 'hub',
      },
    });
    assert.equal(createdProd.status, 201);
    const prodId = createdProd.data.product.id;

    // 4. Add to cart + Idempotent checkout
    const added = await req(srv.baseUrl, '/api/cart', {
      method: 'POST',
      cookie: customerCookies,
      body: { product_id: prodId, quantity: 2 },
    });
    assert.equal(added.status, 200);

    const idemKey = `idem_${crypto.randomUUID()}`;
    const order1 = await req(srv.baseUrl, '/api/orders', {
      method: 'POST',
      cookie: customerCookies,
      headers: { 'Idempotency-Key': idemKey },
      body: {
        shipping_name: 'Riya Patel',
        shipping_address: '42 MG Road, Indiranagar',
        shipping_city: 'Bengaluru 560038',
      },
    });
    assert.equal(order1.status, 201);
    assert.equal(order1.data.order.status, 'awaiting_payment');
    assert.match(order1.data.order.payment_intent_id, /^pi_tok_/);

    // Replay with same Idempotency-Key does not create a second order or decrement stock again
    const orderReplay = await req(srv.baseUrl, '/api/orders', {
      method: 'POST',
      cookie: customerCookies,
      headers: { 'Idempotency-Key': idemKey },
      body: {
        shipping_name: 'Riya Patel',
        shipping_address: '42 MG Road, Indiranagar',
        shipping_city: 'Bengaluru 560038',
      },
    });
    assert.equal(orderReplay.status, 200);
    assert.equal(orderReplay.data.idempotentReplay, true);
    assert.equal(orderReplay.data.order.id, order1.data.order.id);

    const prodAfter = await req(srv.baseUrl, `/api/products/${prodId}`);
    assert.equal(prodAfter.data.product.stock, 3);

    // 5. Cryptographic Webhook Signature Verification & Deduplication
    const webhookBody = JSON.stringify({
      id: 'evt_test_001',
      type: 'payment_intent.succeeded',
      data: {
        payment_intent_id: order1.data.order.payment_intent_id,
        amount_received_cents: 13000,
      },
    });

    const badWebhook = await req(srv.baseUrl, '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': 't=123,v1=' + '0'.repeat(64) },
      body: webhookBody,
    });
    assert.equal(badWebhook.status, 400);

    const validSig = signWebhookPayload(webhookBody, srv.webhookSecret);
    const goodWebhook = await req(srv.baseUrl, '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': validSig },
      body: webhookBody,
    });
    assert.equal(goodWebhook.status, 200);
    assert.equal(goodWebhook.data.received, true);

    const dupWebhook = await req(srv.baseUrl, '/api/webhooks/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': validSig },
      body: webhookBody,
    });
    assert.equal(dupWebhook.status, 200);
    assert.equal(dupWebhook.data.duplicate, true);

    // Order transitioned to 'paid' & audit logs recorded
    const ordersAfter = await req(srv.baseUrl, '/api/orders', { cookie: customerCookies });
    assert.equal(ordersAfter.data.orders[0].status, 'paid');

    const auditRes = await req(srv.baseUrl, '/api/admin/audit-logs', { cookie: adminCookies });
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'payment.webhook_verified'));
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'auth.refresh_reuse_detected'));
  } finally {
    await srv.close();
  }
});

test('security controls: TOTP MFA, account lockout, CSRF protection, and rate limiting', async () => {
  const srv = await startTestServer({ authRateLimitMax: 20 });
  try {
    // 1. CSRF check blocks cross-site origin / Sec-Fetch-Site
    const csrfBlocked = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: { email: 'customer@novamart.dev', password: 'Customer@123' },
    });
    assert.equal(csrfBlocked.status, 403);

    const secFetchBlocked = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: { email: 'customer@novamart.dev', password: 'Customer@123' },
    });
    assert.equal(secFetchBlocked.status, 403);

    // 2. TOTP MFA setup, enable, and enforcement on login
    const custLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'Customer@123' },
    });
    const custCookies = cookieHeaderFromSetCookies(custLogin.setCookies);

    const mfaSetup = await req(srv.baseUrl, '/api/auth/mfa/setup', {
      method: 'POST',
      cookie: custCookies,
      body: {},
    });
    assert.equal(mfaSetup.status, 200);
    const code = generateTotpCode(mfaSetup.data.secret);

    const mfaEnable = await req(srv.baseUrl, '/api/auth/mfa/enable', {
      method: 'POST',
      cookie: custCookies,
      body: { code },
    });
    assert.equal(mfaEnable.status, 200);

    const loginNoCode = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'Customer@123' },
    });
    assert.equal(loginNoCode.status, 401);
    assert.equal(loginNoCode.data.mfaRequired, true);

    const loginWithCode = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'Customer@123', totp_code: code },
    });
    assert.equal(loginWithCode.status, 200);

    // 3. Account lockout after 5 failed password attempts
    for (let i = 0; i < 5; i++) {
      await req(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@novamart.dev', password: 'WrongPassword1' },
      });
    }
    const lockedRes = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@novamart.dev', password: 'Admin@123' },
    });
    assert.equal(lockedRes.status, 423);
  } finally {
    await srv.close();
  }
});

test('rate limiter returns 429 with Retry-After', async () => {
  const srv = await startTestServer({ authRateLimitMax: 2 });
  try {
    await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    const r3 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));

    const effectsCss = await fetch(`${srv.baseUrl}/effects.css`);
    assert.equal(effectsCss.status, 200);
    assert.match(effectsCss.headers.get('content-security-policy'), /style-src 'self'/);

    const effectsJs = await fetch(`${srv.baseUrl}/effects.js`);
    assert.equal(effectsJs.status, 200);
  } finally {
    await srv.close();
  }
});
