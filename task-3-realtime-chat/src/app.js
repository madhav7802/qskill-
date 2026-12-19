import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword, signToken, verifyPassword, verifyToken } from './auth.js';
import { createRateLimiter, SECURITY_HEADERS } from './security.js';
import { attachWebSocketServer, sendWsJson } from './ws.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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
    if (total > 256 * 1024) throw new HttpError(413, 'Request body too large.');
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

export function createChatApp(db, options = {}) {
  const jwtSecret = options.jwtSecret || crypto.randomBytes(32).toString('hex');
  const authLimiter = createRateLimiter({
    windowMs: options.authWindowMs ?? 60_000,
    max: options.authRateLimitMax ?? 25,
  });

  // userId -> Set<Socket>
  const onlineSockets = new Map();
  // single-use opaque WS ticket -> { userId, expiresAt }
  const wsTickets = new Map();

  function issueWsTicket(userId) {
    const now = Date.now();
    for (const [k, v] of wsTickets.entries()) {
      if (v.expiresAt <= now) wsTickets.delete(k);
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    wsTickets.set(ticket, { userId, expiresAt: now + 30_000 });
    return ticket;
  }

  function consumeWsTicket(ticket) {
    if (!ticket) return null;
    const entry = wsTickets.get(ticket);
    wsTickets.delete(ticket);
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return db
      .prepare('SELECT id, username, display_name, email, bio, created_at FROM users WHERE id = ?')
      .get(entry.userId);
  }

  function isUserOnline(userId) {
    const set = onlineSockets.get(userId);
    return Boolean(set && set.size > 0);
  }

  function broadcastToUsers(userIds, payload, excludeSocket = null) {
    for (const uid of new Set(userIds)) {
      const sockets = onlineSockets.get(uid);
      if (!sockets) continue;
      for (const sock of sockets) {
        if (sock !== excludeSocket) sendWsJson(sock, payload);
      }
    }
  }

  function broadcastAll(payload, excludeSocket = null) {
    for (const sockets of onlineSockets.values()) {
      for (const sock of sockets) {
        if (sock !== excludeSocket) sendWsJson(sock, payload);
      }
    }
  }

  function getAuthenticatedUser(req) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required.');
    const parsed = verifyToken(header.slice(7).trim(), jwtSecret);
    if (!parsed?.userId) throw new HttpError(401, 'Invalid or expired token.');
    const user = db
      .prepare('SELECT id, username, display_name, email, bio, created_at FROM users WHERE id = ?')
      .get(parsed.userId);
    if (!user) throw new HttpError(401, 'User account not found.');
    return user;
  }

  function getConversationMemberIds(conversationId) {
    return db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
      .all(conversationId)
      .map((r) => r.user_id);
  }

  function assertMembership(conversationId, userId) {
    const member = db
      .prepare('SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId);
    if (!member) throw new HttpError(403, 'You do not have access to this conversation.');
    return member;
  }

  function enrichConversation(conv, currentUserId) {
    const members = db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.bio, cm.last_read_message_id
         FROM conversation_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.conversation_id = ?`
      )
      .all(conv.id)
      .map((m) => ({ ...m, online: isUserOnline(m.id) }));

    const lastMessage = db
      .prepare(
        `SELECT m.id, m.content, m.sender_id, m.created_at, u.display_name AS sender_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = ?
         ORDER BY m.id DESC
         LIMIT 1`
      )
      .get(conv.id);

    const selfMember = members.find((m) => m.id === currentUserId);
    const lastReadId = selfMember?.last_read_message_id || 0;
    const unreadCount = db
      .prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ? AND id > ? AND sender_id != ?')
      .get(conv.id, lastReadId, currentUserId).count;

    const otherMember = !conv.is_group ? members.find((m) => m.id !== currentUserId) : null;
    const title = conv.is_group ? conv.name : otherMember?.display_name || 'Direct Message';

    return {
      ...conv,
      is_group: Boolean(conv.is_group),
      title,
      members,
      last_message: lastMessage || null,
      unread_count: unreadCount,
    };
  }

  function createAndBroadcastMessage(conversationId, senderId, rawContent) {
    assertMembership(conversationId, senderId);
    const content = String(rawContent ?? '').trim();
    if (!content) throw new HttpError(400, 'Message content cannot be empty.');
    if (content.length > 2000) throw new HttpError(400, 'Message cannot exceed 2000 characters.');

    const res = db
      .prepare('INSERT INTO messages (conversation_id, sender_id, content) VALUES (?, ?, ?)')
      .run(conversationId, senderId, content);

    db.prepare(
      'UPDATE conversation_members SET last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?'
    ).run(res.lastInsertRowid, conversationId, senderId);

    const message = db
      .prepare(
        `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(res.lastInsertRowid);

    const memberIds = getConversationMemberIds(conversationId);
    broadcastToUsers(memberIds, { type: 'message', message });
    return message;
  }

  function markConversationRead(conversationId, userId) {
    assertMembership(conversationId, userId);
    const latest = db
      .prepare('SELECT MAX(id) AS max_id FROM messages WHERE conversation_id = ?')
      .get(conversationId);
    const maxId = latest?.max_id || 0;
    db.prepare(
      'UPDATE conversation_members SET last_read_message_id = MAX(last_read_message_id, ?) WHERE conversation_id = ? AND user_id = ?'
    ).run(maxId, conversationId, userId);

    const memberIds = getConversationMemberIds(conversationId);
    broadcastToUsers(memberIds, {
      type: 'read_receipt',
      conversation_id: conversationId,
      user_id: userId,
      last_read_message_id: maxId,
    });
    return maxId;
  }

  const server = http.createServer(async (req, res) => {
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
      if (method === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/auth/register')) {
        const ip = req.socket?.remoteAddress || 'unknown';
        const limit = authLimiter(`${pathname}:${ip}`);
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
        const username = String(body.username ?? '').trim().toLowerCase();
        const display_name = String(body.display_name ?? '').trim();
        const email = String(body.email ?? '').trim().toLowerCase();
        const password = String(body.password ?? '');
        const bio = String(body.bio ?? '').trim().slice(0, 140);

        const errors = {};
        if (!USERNAME_RE.test(username)) errors.username = 'Username must be 3-24 alphanumeric/underscore characters.';
        if (display_name.length < 2 || display_name.length > 60) errors.display_name = 'Display name must be 2–60 characters.';
        if (!EMAIL_RE.test(email)) errors.email = 'Valid email is required.';
        if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
          errors.password = 'Password must be at least 8 characters with letters and numbers.';
        }
        if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed.', errors);

        const existing = db.prepare('SELECT id FROM users WHERE email = ? OR username = ?').get(email, username);
        if (existing) throw new HttpError(409, 'Email or username is already registered.');

        const result = db
          .prepare('INSERT INTO users (username, display_name, email, password_hash, bio) VALUES (?, ?, ?, ?, ?)')
          .run(username, display_name, email, hashPassword(password), bio);

        const lobby = db.prepare('SELECT id FROM conversations WHERE is_group = 1 ORDER BY id ASC LIMIT 1').get();
        if (lobby) {
          db.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id, user_id) VALUES (?, ?)').run(
            lobby.id,
            result.lastInsertRowid
          );
        }

        const user = db
          .prepare('SELECT id, username, display_name, email, bio, created_at FROM users WHERE id = ?')
          .get(result.lastInsertRowid);
        const token = signToken({ userId: user.id }, jwtSecret);
        sendJson(res, 201, { user, token });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const email = String(body.email ?? '').trim().toLowerCase();
        const password = String(body.password ?? '');
        if (!EMAIL_RE.test(email) || !password) {
          throw new HttpError(400, 'Email and password are required.');
        }

        const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!row || !verifyPassword(password, row.password_hash)) {
          throw new HttpError(401, 'Invalid email or password.');
        }

        const user = {
          id: row.id,
          username: row.username,
          display_name: row.display_name,
          email: row.email,
          bio: row.bio,
          created_at: row.created_at,
        };
        const token = signToken({ userId: user.id }, jwtSecret);
        sendJson(res, 200, { user, token });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req);
        sendJson(res, 200, { user });
        return;
      }

      if (method === 'POST' && pathname === '/api/ws-ticket') {
        const user = getAuthenticatedUser(req);
        const ticket = issueWsTicket(user.id);
        sendJson(res, 200, { ticket });
        return;
      }

      if (method === 'GET' && pathname === '/api/users') {
        const currentUser = getAuthenticatedUser(req);
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        let rows;
        if (search) {
          const pattern = `%${search}%`;
          rows = db
            .prepare(
              `SELECT id, username, display_name, bio FROM users
               WHERE id != ? AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
               ORDER BY display_name ASC`
            )
            .all(currentUser.id, pattern, pattern);
        } else {
          rows = db
            .prepare('SELECT id, username, display_name, bio FROM users WHERE id != ? ORDER BY display_name ASC')
            .all(currentUser.id);
        }
        const users = rows.map((u) => ({ ...u, online: isUserOnline(u.id) }));
        sendJson(res, 200, { users });
        return;
      }

      if (method === 'GET' && pathname === '/api/conversations') {
        const user = getAuthenticatedUser(req);
        const rows = db
          .prepare(
            `SELECT c.*
             FROM conversations c
             JOIN conversation_members cm ON cm.conversation_id = c.id
             WHERE cm.user_id = ?
             ORDER BY c.id DESC`
          )
          .all(user.id);
        const conversations = rows.map((c) => enrichConversation(c, user.id));
        sendJson(res, 200, { conversations });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations/direct') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const targetId = Number(body.target_user_id);
        if (!Number.isInteger(targetId) || targetId <= 0 || targetId === user.id) {
          throw new HttpError(400, 'Valid target_user_id is required.');
        }

        const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
        if (!targetUser) throw new HttpError(404, 'Target user not found.');

        const existing = db
          .prepare(
            `SELECT c.*
             FROM conversations c
             JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
             JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
             WHERE c.is_group = 0
             LIMIT 1`
          )
          .get(user.id, targetId);

        if (existing) {
          sendJson(res, 200, { conversation: enrichConversation(existing, user.id) });
          return;
        }

        const resConv = db.prepare('INSERT INTO conversations (name, is_group, created_by) VALUES (NULL, 0, ?)').run(user.id);
        const addMember = db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)');
        addMember.run(resConv.lastInsertRowid, user.id);
        addMember.run(resConv.lastInsertRowid, targetId);

        const created = db.prepare('SELECT * FROM conversations WHERE id = ?').get(resConv.lastInsertRowid);
        broadcastToUsers([user.id, targetId], { type: 'conversation_created', conversation_id: created.id });
        sendJson(res, 201, { conversation: enrichConversation(created, user.id) });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations/group') {
        const user = getAuthenticatedUser(req);
        const body = await readJsonBody(req);
        const name = String(body.name ?? '').trim();
        const rawMembers = Array.isArray(body.member_ids) ? body.member_ids : [];
        if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Channel name must be 2–60 characters.');

        const uniqueMembers = [...new Set([user.id, ...rawMembers.map(Number).filter((id) => Number.isInteger(id) && id > 0)])];
        const resConv = db.prepare('INSERT INTO conversations (name, is_group, created_by) VALUES (?, 1, ?)').run(name, user.id);
        const addMember = db.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id, user_id) VALUES (?, ?)');
        for (const uid of uniqueMembers) {
          const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(uid);
          if (exists) addMember.run(resConv.lastInsertRowid, uid);
        }

        const created = db.prepare('SELECT * FROM conversations WHERE id = ?').get(resConv.lastInsertRowid);
        broadcastToUsers(uniqueMembers, { type: 'conversation_created', conversation_id: created.id });
        sendJson(res, 201, { conversation: enrichConversation(created, user.id) });
        return;
      }

      const msgMatch = pathname.match(/^\/api\/conversations\/(\d+)\/messages$/);
      if (msgMatch) {
        const user = getAuthenticatedUser(req);
        const conversationId = Number(msgMatch[1]);
        if (method === 'GET') {
          assertMembership(conversationId, user.id);
          const messages = db
            .prepare(
              `SELECT m.*, u.username AS sender_username, u.display_name AS sender_name
               FROM messages m
               JOIN users u ON u.id = m.sender_id
               WHERE m.conversation_id = ?
               ORDER BY m.id ASC`
            )
            .all(conversationId);
          markConversationRead(conversationId, user.id);
          sendJson(res, 200, { messages });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const message = createAndBroadcastMessage(conversationId, user.id, body.content);
          sendJson(res, 201, { message });
          return;
        }
      }

      const delMsgMatch = pathname.match(/^\/api\/messages\/(\d+)$/);
      if (method === 'DELETE' && delMsgMatch) {
        const user = getAuthenticatedUser(req);
        const messageId = Number(delMsgMatch[1]);
        const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
        if (!message) throw new HttpError(404, 'Message not found.');
        if (message.sender_id !== user.id) throw new HttpError(403, 'You can only delete your own messages.');

        db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
        const memberIds = getConversationMemberIds(message.conversation_id);
        broadcastToUsers(memberIds, {
          type: 'message_deleted',
          conversation_id: message.conversation_id,
          message_id: messageId,
        });
        sendJson(res, 200, { deleted: true });
        return;
      }

      const readMatch = pathname.match(/^\/api\/conversations\/(\d+)\/read$/);
      if (method === 'POST' && readMatch) {
        const user = getAuthenticatedUser(req);
        const conversationId = Number(readMatch[1]);
        const lastRead = markConversationRead(conversationId, user.id);
        sendJson(res, 200, { last_read_message_id: lastRead });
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
      console.error('Unhandled chat API error:', err);
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });

  attachWebSocketServer(server, {
    authenticateTicket: (ticket) => consumeWsTicket(ticket),
    onConnect: (user, socket) => {
      if (!onlineSockets.has(user.id)) onlineSockets.set(user.id, new Set());
      const wasOffline = onlineSockets.get(user.id).size === 0;
      onlineSockets.get(user.id).add(socket);

      sendWsJson(socket, {
        type: 'presence_snapshot',
        online_user_ids: [...onlineSockets.keys()],
      });

      if (wasOffline) {
        broadcastAll({ type: 'presence', user_id: user.id, online: true }, socket);
      }
    },
    onMessage: (user, socket, msg) => {
      try {
        if (msg.type === 'send_message') {
          createAndBroadcastMessage(Number(msg.conversation_id), user.id, msg.content);
        } else if (msg.type === 'typing') {
          const conversationId = Number(msg.conversation_id);
          assertMembership(conversationId, user.id);
          const memberIds = getConversationMemberIds(conversationId).filter((id) => id !== user.id);
          broadcastToUsers(memberIds, {
            type: 'typing',
            conversation_id: conversationId,
            user_id: user.id,
            display_name: user.display_name,
            is_typing: Boolean(msg.is_typing),
          });
        } else if (msg.type === 'mark_read') {
          markConversationRead(Number(msg.conversation_id), user.id);
        }
      } catch (err) {
        sendWsJson(socket, { type: 'error', error: err.message || 'WebSocket action failed.' });
      }
    },
    onClose: (user, socket) => {
      const set = onlineSockets.get(user.id);
      if (!set) return;
      set.delete(socket);
      if (set.size === 0) {
        onlineSockets.delete(user.id);
        broadcastAll({ type: 'presence', user_id: user.id, online: false });
      }
    },
  });

  return server;
}
