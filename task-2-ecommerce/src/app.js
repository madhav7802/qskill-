import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  decryptSensitive,
  encryptSensitive,
  generateRefreshToken,
  generateTotpSecret,
  hashPassword,
  hashRefreshToken,
  signToken,
  verifyPassword,
  verifyToken,
  verifyTotpCode,
} from './auth.js';
import {
  checkCsrfOrigin,
  createRateLimiter,
  isHttpsRequest,
  parseCookies,
  SECURITY_HEADERS,
  serializeCookie,
  verifyWebhookSignature,
} from './security.js';
import {
  ORDER_STATUSES,
  validateLogin,
  validateOrder,
  validateProduct,
  validateRegister,
} from './validators.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const MAX_FAILED_LOGINS = 5;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

class HttpError extends Error {
  constructor(status, message, details = null, headers = null, extraBody = null) {
    super(message);
    this.status = status;
    this.details = details;
    this.headers = headers;
    this.extraBody = extraBody;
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

function stripDangerousKeys(value) {
  if (Array.isArray(value)) return value.map(stripDangerousKeys);
  if (typeof value === 'object' && value !== null) {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = stripDangerousKeys(v);
    }
    return clean;
  }
  return value;
}

async function readRawBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 256 * 1024) {
      throw new HttpError(413, 'Request body too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const rawBuf = await readRawBody(req);
  const raw = rawBuf.toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON payload must be an object.');
    }
    return stripDangerousKeys(parsed);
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
      'Cache-Control': 'no-store',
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
  const webhookSecret = options.webhookSecret || crypto.randomBytes(32).toString('hex');
  const mfaEncryptionKey = options.mfaEncryptionKey || jwtSecret;
  const authLimiter = createRateLimiter({
    windowMs: options.authWindowMs ?? 60_000,
    max: options.authRateLimitMax ?? 25,
  });

  function writeAuditLog({ actorUserId = null, eventType, severity = 'info', ipAddress = null, details = {} }) {
    db.prepare(
      'INSERT INTO audit_logs (actor_user_id, event_type, severity, ip_address, details) VALUES (?, ?, ?, ?, ?)'
    ).run(actorUserId, eventType, severity, ipAddress, JSON.stringify(details));
  }

  function issueSessionCookies(req, user, existingFamilyId = null) {
    const accessToken = signToken({ userId: user.id, role: user.role }, jwtSecret, 60 * 15);
    const refreshRaw = generateRefreshToken();
    const familyId = existingFamilyId || crypto.randomUUID();
    const refreshHash = hashRefreshToken(refreshRaw);

    db.prepare(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
       VALUES (?, ?, ?, datetime('now', '+7 days'))`
    ).run(user.id, familyId, refreshHash);

    const secure = isHttpsRequest(req);
    const cookies = [
      serializeCookie('nm_access', accessToken, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: 900 }),
      serializeCookie('nm_refresh', refreshRaw, {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/api/auth',
        maxAge: 604800,
      }),
    ];
    return { accessToken, refreshRaw, cookies };
  }

  function clearSessionCookies(req) {
    const secure = isHttpsRequest(req);
    return [
      serializeCookie('nm_access', '', { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: 0 }),
      serializeCookie('nm_refresh', '', { httpOnly: true, secure, sameSite: 'Lax', path: '/api/auth', maxAge: 0 }),
    ];
  }

  function getAuthenticatedUser(req) {
    const authHeader = req.headers.authorization || '';
    const cookies = parseCookies(req);
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookies.nm_access;

    if (!token) {
      throw new HttpError(401, 'Authentication required.');
    }
    const payload = verifyToken(token, jwtSecret);
    if (!payload?.userId) {
      throw new HttpError(401, 'Invalid or expired token.');
    }
    const user = db
      .prepare('SELECT id, name, email, role, mfa_enabled, created_at FROM users WHERE id = ?')
      .get(payload.userId);
    if (!user) {
      throw new HttpError(401, 'User account not found.');
    }
    return { ...user, mfa_enabled: Boolean(user.mfa_enabled) };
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
      // CSRF origin check on all API mutations except cryptographic webhooks
      if (pathname !== '/api/webhooks/payment') {
        const csrf = checkCsrfOrigin(req);
        if (!csrf.ok) {
          throw new HttpError(403, csrf.reason);
        }
      }

      // Rate limit auth endpoints
      if (method === 'POST' && ['/api/auth/login', '/api/auth/register', '/api/auth/refresh'].includes(pathname)) {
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

        const row = db
          .prepare('SELECT id, name, email, role, mfa_enabled, created_at FROM users WHERE id = ?')
          .get(result.lastInsertRowid);
        const user = { ...row, mfa_enabled: Boolean(row.mfa_enabled) };
        const session = issueSessionCookies(req, user);
        writeAuditLog({
          actorUserId: user.id,
          eventType: 'auth.register',
          ipAddress: getClientIp(req),
          details: { email: user.email },
        });
        sendJson(res, 201, { user, token: session.accessToken }, { 'Set-Cookie': session.cookies });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateLogin(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const row = db.prepare('SELECT * FROM users WHERE email = ?').get(data.email);
        if (row?.locked_until && new Date(row.locked_until + 'Z').getTime() > Date.now()) {
          writeAuditLog({
            actorUserId: row.id,
            eventType: 'auth.login_blocked_locked',
            severity: 'warning',
            ipAddress: getClientIp(req),
            details: { email: data.email },
          });
          throw new HttpError(423, 'Account temporarily locked due to repeated failed attempts. Try again in 5 minutes.');
        }

        if (!row || !verifyPassword(data.password, row.password_hash)) {
          if (row) {
            const nextFails = (row.failed_login_attempts || 0) + 1;
            const shouldLock = nextFails >= MAX_FAILED_LOGINS;
            db.prepare(
              `UPDATE users
               SET failed_login_attempts = ?,
                   locked_until = CASE WHEN ? THEN datetime('now', '+5 minutes') ELSE NULL END
               WHERE id = ?`
            ).run(nextFails, shouldLock ? 1 : 0, row.id);
            writeAuditLog({
              actorUserId: row.id,
              eventType: shouldLock ? 'auth.account_locked' : 'auth.login_failed',
              severity: 'warning',
              ipAddress: getClientIp(req),
              details: { email: data.email, attempts: nextFails },
            });
          } else {
            writeAuditLog({
              eventType: 'auth.login_failed',
              severity: 'warning',
              ipAddress: getClientIp(req),
              details: { email: data.email },
            });
          }
          throw new HttpError(401, 'Invalid email or password.');
        }

        if (row.mfa_enabled) {
          const mfaSecret = decryptSensitive(row.mfa_secret_enc, mfaEncryptionKey);
          if (!data.totpCode) {
            throw new HttpError(401, '6-digit MFA authenticator code required.', null, null, { mfaRequired: true });
          }
          if (!mfaSecret || !verifyTotpCode(mfaSecret, data.totpCode)) {
            writeAuditLog({
              actorUserId: row.id,
              eventType: 'auth.mfa_failed',
              severity: 'warning',
              ipAddress: getClientIp(req),
            });
            throw new HttpError(401, 'Invalid MFA verification code.', null, null, { mfaRequired: true });
          }
        }

        db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(row.id);

        const user = {
          id: row.id,
          name: row.name,
          email: row.email,
          role: row.role,
          mfa_enabled: Boolean(row.mfa_enabled),
          created_at: row.created_at,
        };
        const session = issueSessionCookies(req, user);
        writeAuditLog({
          actorUserId: user.id,
          eventType: 'auth.login_success',
          ipAddress: getClientIp(req),
          details: { role: user.role, mfa: user.mfa_enabled },
        });
        sendJson(res, 200, { user, token: session.accessToken }, { 'Set-Cookie': session.cookies });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/refresh') {
        const cookies = parseCookies(req);
        const presented = cookies.nm_refresh;
        if (!presented) throw new HttpError(401, 'Missing refresh token.');

        const presentedHash = hashRefreshToken(presented);
        const tokenRow = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(presentedHash);
        if (!tokenRow) {
          throw new HttpError(401, 'Invalid refresh token.');
        }

        const isExpired = new Date(tokenRow.expires_at + 'Z').getTime() <= Date.now();
        if (tokenRow.revoked_at || isExpired) {
          // Replay / reuse detected -> revoke entire token family
          db.prepare("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, datetime('now')) WHERE family_id = ?").run(
            tokenRow.family_id
          );
          writeAuditLog({
            actorUserId: tokenRow.user_id,
            eventType: 'auth.refresh_reuse_detected',
            severity: 'critical',
            ipAddress: getClientIp(req),
            details: { familyId: tokenRow.family_id },
          });
          sendJson(res, 401, { error: 'Session revoked due to refresh token reuse.' }, { 'Set-Cookie': clearSessionCookies(req) });
          return;
        }

        db.prepare("UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?").run(tokenRow.id);
        const row = db
          .prepare('SELECT id, name, email, role, mfa_enabled, created_at FROM users WHERE id = ?')
          .get(tokenRow.user_id);
        if (!row) throw new HttpError(401, 'User account not found.');

        const user = { ...row, mfa_enabled: Boolean(row.mfa_enabled) };
        const session = issueSessionCookies(req, user, tokenRow.family_id);
        sendJson(res, 200, { user, token: session.accessToken }, { 'Set-Cookie': session.cookies });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const cookies = parseCookies(req);
        if (cookies.nm_refresh) {
          const hash = hashRefreshToken(cookies.nm_refresh);
          const row = db.prepare('SELECT family_id FROM refresh_tokens WHERE token_hash = ?').get(hash);
          if (row) {
            db.prepare("UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, datetime('now')) WHERE family_id = ?").run(
              row.family_id
            );
          }
        }
        sendJson(res, 200, { loggedOut: true }, { 'Set-Cookie': clearSessionCookies(req) });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req);
        sendJson(res, 200, { user });
        return;
      }

      // MFA Setup / Enable / Disable
      if (method === 'POST' && pathname === '/api/auth/mfa/setup') {
        const user = getAuthenticatedUser(req);
        const secret = generateTotpSecret();
        const encrypted = encryptSensitive(secret, mfaEncryptionKey);
        db.prepare('UPDATE users SET mfa_secret_enc = ?, mfa_enabled = 0 WHERE id = ?').run(encrypted, user.id);
        const otpauthUrl = `otpauth://totp/NovaMart:${encodeURIComponent(user.email)}?secret=${secret}&issuer=NovaMart`;
        sendJson(res, 200, { secret, otpauthUrl });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/mfa/enable') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const row = db.prepare('SELECT mfa_secret_enc FROM users WHERE id = ?').get(user.id);
        const secret = decryptSensitive(row?.mfa_secret_enc, mfaEncryptionKey);
        if (!secret) throw new HttpError(400, 'Initialize MFA setup first.');
        if (!verifyTotpCode(secret, body.code)) throw new HttpError(400, 'Invalid 6-digit TOTP verification code.');

        db.prepare('UPDATE users SET mfa_enabled = 1 WHERE id = ?').run(user.id);
        writeAuditLog({ actorUserId: user.id, eventType: 'auth.mfa_enabled', ipAddress: getClientIp(req) });
        sendJson(res, 200, { mfa_enabled: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/mfa/disable') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const row = db.prepare('SELECT password_hash, mfa_enabled FROM users WHERE id = ?').get(user.id);
        if (!row?.mfa_enabled) throw new HttpError(400, 'MFA is not enabled.');
        if (!verifyPassword(String(body.password || ''), row.password_hash)) {
          throw new HttpError(401, 'Current password is required to disable MFA.');
        }
        db.prepare('UPDATE users SET mfa_enabled = 0, mfa_secret_enc = NULL WHERE id = ?').run(user.id);
        writeAuditLog({
          actorUserId: user.id,
          eventType: 'auth.mfa_disabled',
          severity: 'warning',
          ipAddress: getClientIp(req),
        });
        sendJson(res, 200, { mfa_enabled: false });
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
          const admin = requireAdmin(req);
          const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (!existing) throw new HttpError(404, 'Product not found.');
          const body = await readJsonBody(req);
          const { valid, errors, data } = validateProduct(body);
          if (!valid) throw new HttpError(400, 'Validation failed.', errors);

          db.prepare(
            'UPDATE products SET name = ?, description = ?, category = ?, price = ?, stock = ?, icon_key = ? WHERE id = ?'
          ).run(data.name, data.description, data.category, data.price, data.stock, data.icon_key, productId);
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          writeAuditLog({
            actorUserId: admin.id,
            eventType: 'product.updated',
            ipAddress: getClientIp(req),
            details: { productId },
          });
          sendJson(res, 200, { product });
          return;
        }
        if (method === 'DELETE') {
          const admin = requireAdmin(req);
          const info = db.prepare('DELETE FROM products WHERE id = ?').run(productId);
          if (info.changes === 0) throw new HttpError(404, 'Product not found.');
          writeAuditLog({
            actorUserId: admin.id,
            eventType: 'product.deleted',
            severity: 'warning',
            ipAddress: getClientIp(req),
            details: { productId },
          });
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/products') {
        const admin = requireAdmin(req);
        const body = await readJsonBody(req);
        const { valid, errors, data } = validateProduct(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const result = db
          .prepare(
            'INSERT INTO products (name, description, category, price, stock, icon_key) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(data.name, data.description, data.category, data.price, data.stock, data.icon_key);
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
        writeAuditLog({
          actorUserId: admin.id,
          eventType: 'product.created',
          ipAddress: getClientIp(req),
          details: { productId: product.id },
        });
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

      // Orders & Idempotent Checkout
      if (method === 'GET' && pathname === '/api/orders') {
        const user = getAuthenticatedUser(req);
        const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(user.id);
        sendJson(res, 200, { orders: attachOrderItems(db, rows) });
        return;
      }

      if (method === 'POST' && pathname === '/api/orders') {
        const user = getAuthenticatedUser(req);
        const rawIdemKey = req.headers['idempotency-key'];
        let idempotencyKey = null;
        if (rawIdemKey !== undefined) {
          idempotencyKey = String(rawIdemKey).trim();
          if (!/^[a-zA-Z0-9_-]{16,64}$/.test(idempotencyKey)) {
            throw new HttpError(400, 'Invalid Idempotency-Key header format.');
          }
          const existingOrder = db
            .prepare('SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?')
            .get(user.id, idempotencyKey);
          if (existingOrder) {
            const [order] = attachOrderItems(db, [existingOrder]);
            sendJson(res, 200, { order, idempotentReplay: true });
            return;
          }
        }

        const body = await readJsonBody(req);
        const { valid, errors, data } = validateOrder(body);
        if (!valid) throw new HttpError(400, 'Validation failed.', errors);

        const cart = getCartSnapshot(db, user.id);
        if (cart.items.length === 0) {
          throw new HttpError(400, 'Your shopping cart is empty.');
        }

        const paymentIntentId = `pi_tok_${crypto.randomBytes(12).toString('hex')}`;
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
              `INSERT INTO orders
               (user_id, payment_intent_id, idempotency_key, shipping_name, shipping_address, shipping_city, total_amount, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              user.id,
              paymentIntentId,
              idempotencyKey,
              data.shipping_name,
              data.shipping_address,
              data.shipping_city,
              totalAmount,
              'awaiting_payment'
            );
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
        writeAuditLog({
          actorUserId: user.id,
          eventType: 'order.created',
          ipAddress: getClientIp(req),
          details: { orderId: orderRow.id, paymentIntentId, totalAmount: orderRow.total_amount },
        });
        const [order] = attachOrderItems(db, [orderRow]);
        sendJson(res, 201, { order });
        return;
      }

      // Cryptographic Payment Webhook (PCI DSS SAQ-A callback)
      if (method === 'POST' && pathname === '/api/webhooks/payment') {
        const rawBuf = await readRawBody(req);
        const signature = req.headers['x-webhook-signature'];
        if (!verifyWebhookSignature(rawBuf, signature, webhookSecret)) {
          writeAuditLog({
            eventType: 'payment.webhook_invalid_signature',
            severity: 'critical',
            ipAddress: getClientIp(req),
          });
          throw new HttpError(400, 'Invalid webhook signature.');
        }

        let event;
        try {
          event = stripDangerousKeys(JSON.parse(rawBuf.toString('utf8')));
        } catch {
          throw new HttpError(400, 'Invalid webhook JSON.');
        }

        const eventId = String(event?.id || '');
        const eventType = String(event?.type || '');
        const paymentIntentId = String(event?.data?.payment_intent_id || '');
        const amountCents = Number(event?.data?.amount_received_cents);

        if (!eventId || !eventType || !paymentIntentId) {
          throw new HttpError(400, 'Incomplete webhook event payload.');
        }

        db.exec('BEGIN IMMEDIATE;');
        try {
          const dedup = db
            .prepare('INSERT OR IGNORE INTO webhook_events (provider_event_id, event_type) VALUES (?, ?)')
            .run(eventId, eventType);

          if (dedup.changes === 0) {
            db.exec('COMMIT;');
            sendJson(res, 200, { received: true, duplicate: true });
            return;
          }

          if (eventType === 'payment_intent.succeeded') {
            const order = db.prepare('SELECT * FROM orders WHERE payment_intent_id = ?').get(paymentIntentId);
            if (!order || Math.round(order.total_amount * 100) !== amountCents) {
              writeAuditLog({
                actorUserId: order?.user_id || null,
                eventType: 'payment.amount_mismatch',
                severity: 'critical',
                ipAddress: getClientIp(req),
                details: { paymentIntentId, expectedCents: order ? Math.round(order.total_amount * 100) : null, amountCents },
              });
            } else {
              db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now') WHERE id = ?").run(order.id);
              writeAuditLog({
                actorUserId: order.user_id,
                eventType: 'payment.webhook_verified',
                ipAddress: getClientIp(req),
                details: { orderId: order.id, paymentIntentId, amountCents },
              });
            }
          }

          db.exec('COMMIT;');
          sendJson(res, 200, { received: true });
          return;
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      }

      // Admin order management, metrics & security audit logs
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
            pendingOrders: (byStatus.pending || 0) + (byStatus.awaiting_payment || 0),
            lowStockCount,
            byStatus,
          },
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/admin/audit-logs') {
        requireAdmin(req);
        const logs = db
          .prepare(
            `SELECT a.*, u.email AS actor_email
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.actor_user_id
             ORDER BY a.id DESC
             LIMIT 50`
          )
          .all();
        sendJson(res, 200, { logs });
        return;
      }

      const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
      if (method === 'PATCH' && adminOrderMatch) {
        const admin = requireAdmin(req);
        const orderId = Number(adminOrderMatch[1]);
        const body = await readJsonBody(req);
        const status = String(body.status ?? '').trim();
        if (!ORDER_STATUSES.includes(status)) {
          throw new HttpError(400, `Invalid status. Allowed: ${ORDER_STATUSES.join(', ')}.`);
        }
        const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
        if (info.changes === 0) throw new HttpError(404, 'Order not found.');
        writeAuditLog({
          actorUserId: admin.id,
          eventType: 'order.status_updated',
          ipAddress: getClientIp(req),
          details: { orderId, status },
        });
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
          {
            error: err.message,
            ...(err.details ? { details: err.details } : {}),
            ...(err.extraBody || {}),
          },
          err.headers || {}
        );
        return;
      }
      console.error('Unhandled API error:', err);
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });
}
