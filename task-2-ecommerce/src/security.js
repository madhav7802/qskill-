import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function loadOrCreateSecret(secretFilePath, envName = 'JWT_SECRET') {
  const envVal = process.env[envName];
  if (envVal && envVal.length >= 32) return envVal;

  if (secretFilePath) {
    try {
      const existing = fs.readFileSync(secretFilePath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    } catch {
      // Create new secret below
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretFilePath), { recursive: true });
    fs.writeFileSync(secretFilePath, generated, { mode: 0o600 });
    return generated;
  }
  return crypto.randomBytes(32).toString('hex');
}

export function createRateLimiter({ windowMs = 60_000, max = 30 } = {}) {
  const hits = new Map();

  return function checkLimit(key) {
    const now = Date.now();
    const record = hits.get(key);
    if (!record || record.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    record.count += 1;
    if (record.count > max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((record.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = Object.create(null);
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function serializeCookie(name, value, { httpOnly = true, secure = false, sameSite = 'Lax', path: cookiePath = '/', maxAge } = {}) {
  const segments = [`${name}=${encodeURIComponent(value)}`, `Path=${cookiePath}`, `SameSite=${sameSite}`];
  if (httpOnly) segments.push('HttpOnly');
  if (secure) segments.push('Secure');
  if (typeof maxAge === 'number') segments.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  return segments.join('; ');
}

export function isHttpsRequest(req) {
  return Boolean(req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
}

export function checkCsrfOrigin(req) {
  const method = req.method || 'GET';
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return { ok: true };

  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return { ok: false, reason: 'Cross-site request blocked.' };
  }

  const host = req.headers.host;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host !== host) {
        return { ok: false, reason: 'Untrusted request origin.' };
      }
    } catch {
      return { ok: false, reason: 'Malformed Origin header.' };
    }
  }

  return { ok: true };
}

export function verifyWebhookSignature(rawBodyBuf, signatureHeader, secret, toleranceSeconds = 300) {
  if (!signatureHeader || typeof signatureHeader !== 'string' || !secret) return false;
  const parts = Object.create(null);
  for (const segment of signatureHeader.split(',')) {
    const [k, v] = segment.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }
  const timestamp = Number(parts.t);
  const sigHex = parts.v1;
  if (!Number.isFinite(timestamp) || !sigHex || !/^[a-f0-9]{64}$/i.test(sigHex)) {
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return false;
  }

  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBodyBuf]);
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest();
  const provided = Buffer.from(sigHex, 'hex');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

export function signWebhookPayload(rawPayload, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const buf = Buffer.isBuffer(rawPayload) ? rawPayload : Buffer.from(String(rawPayload), 'utf8');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), buf]))
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}
