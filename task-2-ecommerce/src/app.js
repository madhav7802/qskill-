import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword, signToken, verifyPassword, verifyToken } from './auth.js';
import { createRateLimiter, SECURITY_HEADERS } from './security.js';
import {
  ORDER_STATUSES,
  validateLogin,
  validateOrder,
  validateProduct,
  validateRegister,
} from './validators.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

class HttpError extends Error {
  constructor(status, message, details = null, headers = null) {
    super(message);
    this.status = status;
    this.details = details;
    this.headers = headers;
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 256 * 1024) {
      throw new HttpError(413, 'Request body too large.');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON payload must be an object.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON payload.');
  }
}

function getClientIp(req) {
  return req.socket?.remoteAddress || 'unknown';
}

function serveStatic(req, res, pathname) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (decoded.includes('\0')) {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  if (rel.split('/').some((part) => part.startsWith('.') || part === '..')) {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

function getCartSnapshot(db, userId) {
  const items = db
    .prepare(
      `SELECT c.product_id, c.quantity, p.name, p.price, p.stock, p.category, p.icon_key
       FROM cart_items c
       JOIN products p ON p.id = c.product_id
       WHERE c.user_id = ?
       ORDER BY c.id ASC`
    )
    .all(userId);
  const subtotal = Math.round(items.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100;
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  return { items, subtotal, count };
}

function attachOrderItems(db, orders) {
  const itemStmt = db.prepare(
    'SELECT product_id, product_name, unit_price, quantity FROM order_items WHERE order_id = ?'
  );
  return orders.map((order) => ({
    ...order,
    items: itemStmt.all(order.id),
  }));
}

export function createApp(db, options = {}) {
  const jwtSecret = options.jwtSecret || crypto.randomBytes(32).toString('hex');
  const authLimiter = createRateLimiter({
    windowMs: options.authWindowMs ?? 60_000,
    max: options.authRateLimitMax ?? 25,
  });

  function getAuthenticatedUser(req) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new HttpError(401, 'Authentication required.');
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyToken(token, jwtSecret);
    if (!payload?.userId) {
      throw new HttpError(401, 'Invalid or expired token.');
    }
    const user = db
      .prepare('SELECT id, name, email, role, created_at FROM users WHERE id = ?')
      .get(payload.userId);
    if (!user) {
      throw new HttpError(401, 'User account not found.');
    }
    return user;
  }

  function requireAdmin(req) {
    const user = getAuthenticatedUser(req);
    if (user.role !== 'admin') {
      throw new HttpError(403, 'Administrator privileges required.');
    }
    return user;
  }

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL.' });
      return;
    }

    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (!pathname.startsWith('/api/')) {
      serveStatic(req, res, pathname);
      return;
    }

    try {
      // Rate limit auth endpoints
      if (method === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/auth/register')) {
        const limit = authLimiter(`${pathname}:${getClientIp(req)}`);
        if (!limit.allowed) {
          throw new HttpError(
            429,
            'Too many authentication attempts. Please try again shortly.',
            null,
            { 'Retry-After': String(limit.retryAfterSeconds) }
          );
        }
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateRegister(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email);
        if (existing) throw new HttpError(409, 'An account with this email already exists.');

        const result = db
          .prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
          .run(data.name, data.email, hashPassword(data.password), 'customer');

        const user = db
          .prepare('SELECT id, name, email, role, created_at FROM users WHERE id = ?')
          .get(result.lastInsertRowid);
        const token = signToken({ userId: user.id, role: user.role }, jwtSecret);
        sendJson(res, 201, { user, token });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateLogin(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const row = db.prepare('SELECT * FROM users WHERE email = ?').get(data.email);
        if (!row || !verifyPassword(data.password, row.password_hash)) {
          throw new HttpError(401, 'Invalid email or password.');
        }

        const user = { id: row.id, name: row.name, email: row.email, role: row.role, created_at: row.created_at };
        const token = signToken({ userId: user.id, role: user.role }, jwtSecret);
        sendJson(res, 200, { user, token });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req);
        sendJson(res, 200, { user });
        return;
      }

      // Product browsing
      if (method === 'GET' && pathname === '/api/products') {
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const category = (url.searchParams.get('category') || '').trim();
        const minPrice = url.searchParams.get('minPrice');
        const maxPrice = url.searchParams.get('maxPrice');
        const sort = url.searchParams.get('sort') || 'newest';

        const clauses = [];
        const params = [];

        if (search) {
          clauses.push('(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)');
          const pattern = `%${search}%`;
          params.push(pattern, pattern, pattern);
        }
        if (category && category !== 'All') {
          clauses.push('category = ?');
          params.push(category);
        }
        if (minPrice !== null && minPrice !== '') {
          const min = Number(minPrice);
          if (!Number.isFinite(min) || min < 0) throw new HttpError(400, 'Invalid minPrice filter.');
          clauses.push('price >= ?');
          params.push(min);
        }
        if (maxPrice !== null && maxPrice !== '') {
          const max = Number(maxPrice);
          if (!Number.isFinite(max) || max < 0) throw new HttpError(400, 'Invalid maxPrice filter.');
          clauses.push('price <= ?');
          params.push(max);
        }

        const sortMap = {
          newest: 'id DESC',
          price_asc: 'price ASC',
          price_desc: 'price DESC',
          name_asc: 'name ASC',
        };
        const orderBy = sortMap[sort] || 'id DESC';
        const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const products = db.prepare(`SELECT * FROM products ${whereSql} ORDER BY ${orderBy}`).all(...params);
        const categories = db
          .prepare('SELECT DISTINCT category FROM products ORDER BY category ASC')
          .all()
          .map((r) => r.category);

        sendJson(res, 200, { products, categories });
        return;
      }

      const productIdMatch = pathname.match(/^\/api\/products\/(\d+)$/);
      if (productIdMatch) {
        const productId = Number(productIdMatch[1]);
        if (method === 'GET') {
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (!product) throw new HttpError(404, 'Product not found.');
          sendJson(res, 200, { product });
          return;
        }
        if (method === 'PUT') {
          requireAdmin(req);
          const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (!existing) throw new HttpError(404, 'Product not found.');
          const body = await readJsonBody(req);
          const { valid, errors, data } = validateProduct(body);
          if (!valid) throw new HttpError(400, 'Validation failed.', errors);

          db.prepare(
            'UPDATE products SET name = ?, description = ?, category = ?, price = ?, stock = ?, icon_key = ? WHERE id = ?'
          ).run(data.name, data.description, data.category, data.price, data.stock, data.icon_key, productId);
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          sendJson(res, 200, { product });
          return;
        }
        if (method === 'DELETE') {
          requireAdmin(req);
          const info = db.prepare('DELETE FROM products WHERE id = ?').run(productId);
          if (info.changes === 0) throw new HttpError(404, 'Product not found.');
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/products') {
        requireAdmin(req);
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateProduct(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const result = db
          .prepare(
            'INSERT INTO products (name, description, category, price, stock, icon_key) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(data.name, data.description, data.category, data.price, data.stock, data.icon_key);
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
        sendJson(res, 201, { product });
        return;
      }

      // Cart routes
      if (method === 'GET' && pathname === '/api/cart') {
        const user = getAuthenticatedUser(req);
        sendJson(res, 200, getCartSnapshot(db, user.id));
        return;
      }

      if (method === 'POST' && pathname === '/api/cart') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const productId = Number(body.product_id);
        const quantity = Number(body.quantity ?? 1);

        if (!Number.isInteger(productId) || productId <= 0) {
          throw new HttpError(400, 'Valid product_id is required.');
        }
        if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 99) {
          throw new HttpError(400, 'Quantity must be between 1 and 99.');
        }

        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
        if (!product) throw new HttpError(404, 'Product not found.');

        const existing = db
          .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ?')
          .get(user.id, productId);
        const nextQty = (existing?.quantity || 0) + quantity;
        if (nextQty > product.stock) {
          throw new HttpError(409, `Only ${product.stock} unit(s) of "${product.name}" available in stock.`);
        }

        if (existing) {
          db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?').run(
            nextQty,
            user.id,
            productId
          );
        } else {
          db.prepare('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)').run(
            user.id,
            productId,
            nextQty
          );
        }

        sendJson(res, 200, getCartSnapshot(db, user.id));
        return;
      }

      const cartProductMatch = pathname.match(/^\/api\/cart\/(\d+)$/);
      if (cartProductMatch) {
        const user = getAuthenticatedUser(req);
        const productId = Number(cartProductMatch[1]);

        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const quantity = Number(body.quantity);
          if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99) {
            throw new HttpError(400, 'Quantity must be an integer between 0 and 99.');
          }

          if (quantity === 0) {
            db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
            sendJson(res, 200, getCartSnapshot(db, user.id));
            return;
          }

          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (!product) throw new HttpError(404, 'Product not found.');
          if (quantity > product.stock) {
            throw new HttpError(409, `Only ${product.stock} unit(s) available in stock.`);
          }

          const info = db
            .prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?')
            .run(quantity, user.id, productId);
          if (info.changes === 0) throw new HttpError(404, 'Item not in cart.');
          sendJson(res, 200, getCartSnapshot(db, user.id));
          return;
        }

        if (method === 'DELETE') {
          db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, productId);
          sendJson(res, 200, getCartSnapshot(db, user.id));
          return;
        }
      }

      // Orders routes
      if (method === 'GET' && pathname === '/api/orders') {
        const user = getAuthenticatedUser(req);
        const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(user.id);
        sendJson(res, 200, { orders: attachOrderItems(db, rows) });
        return;
      }

      if (method === 'POST' && pathname === '/api/orders') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateOrder(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const cart = getCartSnapshot(db, user.id);
        if (cart.items.length === 0) {
          throw new HttpError(400, 'Your shopping cart is empty.');
        }

        let createdOrderId;
        db.exec('BEGIN IMMEDIATE;');
        try {
          let totalAmount = 0;
          for (const item of cart.items) {
            const product = db.prepare('SELECT id, name, price, stock FROM products WHERE id = ?').get(item.product_id);
            if (!product || product.stock < item.quantity) {
              throw new HttpError(409, `Insufficient stock for "${item.name}".`);
            }
            totalAmount += product.price * item.quantity;
          }
          totalAmount = Math.round(totalAmount * 100) / 100;

          const orderResult = db
            .prepare(
              'INSERT INTO orders (user_id, shipping_name, shipping_address, shipping_city, total_amount, status) VALUES (?, ?, ?, ?, ?, ?)'
            )
            .run(user.id, data.shipping_name, data.shipping_address, data.shipping_city, totalAmount, 'pending');
          createdOrderId = orderResult.lastInsertRowid;

          const insertOrderItem = db.prepare(
            'INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, ?, ?, ?, ?)'
          );
          const decrementStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

          for (const item of cart.items) {
            insertOrderItem.run(createdOrderId, item.product_id, item.name, item.price, item.quantity);
            decrementStock.run(item.quantity, item.product_id);
          }

          db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }

        const orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(createdOrderId);
        const [order] = attachOrderItems(db, [orderRow]);
        sendJson(res, 201, { order });
        return;
      }

      // Admin order management & metrics
      if (method === 'GET' && pathname === '/api/admin/orders') {
        requireAdmin(req);
        const rows = db
          .prepare(
            `SELECT o.*, u.name AS customer_name, u.email AS customer_email
             FROM orders o
             JOIN users u ON u.id = o.user_id
             ORDER BY o.id DESC`
          )
          .all();

        const lowStockCount = db.prepare('SELECT COUNT(*) AS count FROM products WHERE stock <= 5').get().count;
        const byStatus = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0]));
        let totalRevenue = 0;
        for (const o of rows) {
          if (byStatus[o.status] !== undefined) byStatus[o.status] += 1;
          if (o.status !== 'cancelled') totalRevenue += Number(o.total_amount || 0);
        }

        sendJson(res, 200, {
          orders: attachOrderItems(db, rows),
          summary: {
            totalRevenue: Math.round(totalRevenue * 100) / 100,
            totalOrders: rows.length,
            pendingOrders: byStatus.pending,
            lowStockCount,
            byStatus,
          },
        });
        return;
      }

      const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
      if (method === 'PATCH' && adminOrderMatch) {
        requireAdmin(req);
        const orderId = Number(adminOrderMatch[1]);
        const body = await readJsonBody(req);
        const status = String(body.status ?? '').trim();
        if (!ORDER_STATUSES.includes(status)) {
          throw new HttpError(400, `Invalid status. Allowed: ${ORDER_STATUSES.join(', ')}.`);
        }
        const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
        if (info.changes === 0) throw new HttpError(404, 'Order not found.');
        const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
        const [order] = attachOrderItems(db, [row]);
        sendJson(res, 200, { order });
        return;
      }

      throw new HttpError(404, `Route ${method} ${pathname} not found.`);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(
          res,
          err.status,
          { error: err.message, ...(err.details ? { details: err.details } : {}) },
          err.headers || {}
        );
        return;
      }
      console.error('Unhandled API error:', err);
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });
}
