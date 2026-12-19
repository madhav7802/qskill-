import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';

async function startTestServer(options = {}) {
  const db = createDatabase(':memory:');
  const server = createApp(db, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function req(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, headers: res.headers, data };
}

test('full e-commerce flow: auth, filtering, cart, checkout, and admin KPIs', async () => {
  const srv = await startTestServer();
  try {
    // 1. Register new customer (enforces strong password)
    const weakReg = await req(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Riya Patel', email: 'riya@example.com', password: 'short' },
    });
    assert.equal(weakReg.status, 400);

    const reg = await req(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Riya Patel', email: 'riya@example.com', password: 'Password123' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.role, 'customer');
    assert.equal(reg.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(reg.headers.get('cache-control'), 'no-store');
    const customerToken = reg.data.token;

    // Duplicate registration rejected
    const dup = await req(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Riya Patel', email: 'riya@example.com', password: 'Password123' },
    });
    assert.equal(dup.status, 409);

    // 2. Browse & filter products
    const filtered = await req(srv.baseUrl, '/api/products?category=Electronics&maxPrice=150');
    assert.equal(filtered.status, 200);
    assert.ok(filtered.data.products.length >= 1);
    assert.ok(filtered.data.products.every((p) => p.category === 'Electronics' && p.price <= 150));

    // 3. Role-based authorization: customer cannot create products
    const forbidden = await req(srv.baseUrl, '/api/products', {
      method: 'POST',
      token: customerToken,
      body: {
        name: 'Unauthorized Item',
        description: 'Should fail with 403',
        category: 'Test',
        price: 10,
        stock: 5,
      },
    });
    assert.equal(forbidden.status, 403);

    // 4. Admin login & product creation
    const adminLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@novamart.dev', password: 'Admin@123' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    const createdProd = await req(srv.baseUrl, '/api/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Studio Monitor Stand',
        description: 'Solid aluminum riser stand for dual monitors and accessories.',
        category: 'Home Office',
        price: 65.0,
        stock: 4,
        icon_key: 'hub',
      },
    });
    assert.equal(createdProd.status, 201);
    const newProdId = createdProd.data.product.id;

    // 5. Cart operations & stock enforcement
    const overStock = await req(srv.baseUrl, '/api/cart', {
      method: 'POST',
      token: customerToken,
      body: { product_id: newProdId, quantity: 10 },
    });
    assert.equal(overStock.status, 409);

    const added = await req(srv.baseUrl, '/api/cart', {
      method: 'POST',
      token: customerToken,
      body: { product_id: newProdId, quantity: 2 },
    });
    assert.equal(added.status, 200);
    assert.equal(added.data.subtotal, 130);
    assert.equal(added.data.count, 2);

    // 6. Order checkout
    const badOrder = await req(srv.baseUrl, '/api/orders', {
      method: 'POST',
      token: customerToken,
      body: { shipping_name: '', shipping_address: '12', shipping_city: '' },
    });
    assert.equal(badOrder.status, 400);

    const orderRes = await req(srv.baseUrl, '/api/orders', {
      method: 'POST',
      token: customerToken,
      body: {
        shipping_name: 'Riya Patel',
        shipping_address: '42 MG Road, Indiranagar',
        shipping_city: 'Bengaluru 560038',
      },
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.order.total_amount, 130);

    // 7. Admin orders + KPI summary
    const adminOrders = await req(srv.baseUrl, '/api/admin/orders', { token: adminToken });
    assert.equal(adminOrders.status, 200);
    assert.equal(adminOrders.data.summary.totalRevenue, 130);
    assert.equal(adminOrders.data.summary.totalOrders, 1);

    const statusUpdate = await req(srv.baseUrl, `/api/admin/orders/${orderRes.data.order.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'shipped' },
    });
    assert.equal(statusUpdate.status, 200);
    assert.equal(statusUpdate.data.order.status, 'shipped');
  } finally {
    await srv.close();
  }
});

test('e-commerce security: rate limiting, security headers, and static traversal protection', async () => {
  const srv = await startTestServer({ authRateLimitMax: 2 });
  try {
    const r1 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    const r2 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    const r3 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'customer@novamart.dev', password: 'wrong' },
    });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));

    const home = await fetch(`${srv.baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-security-policy'), /style-src 'self'/);

    const dotFile = await fetch(`${srv.baseUrl}/.secret`);
    assert.equal(dotFile.status, 404);
  } finally {
    await srv.close();
  }
});
