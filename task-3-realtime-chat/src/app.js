import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, signToken, verifyPassword, verifyToken } from './auth.js';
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
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON payload.');
  }
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const normalized = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain' });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

export function createChatApp(db) {
  // userId -> Set<Socket>
  const onlineSockets = new Map();

  function isUserOnline(userId) {
    const set = onlineSockets.get(userId);
    return Boolean(set && set.size > 0);
  }

  function broadcastToUsers(userIds, payload, excludeSocket = null) {
    for (const uid of new Set(userIds)) {
      const sockets = onlineSockets.get(uid);
      if (!sockets) continue;
      for (const sock of sockets) {
        if (sock !== excludeSocket) {
          sendWsJson(sock, payload);
        }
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

  function getUserByToken(token) {
    const parsed = verifyToken(token);
    if (!parsed?.userId) return null;
    return db
      .prepare('SELECT id, username, display_name, email, bio, created_at FROM users WHERE id = ?')
      .get(parsed.userId);
  }

  function getAuthenticatedUser(req) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required.');
    const user = getUserByToken(header.slice(7).trim());
    if (!user) throw new HttpError(401, 'Invalid or expired token.');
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
      .prepare(
        'SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ? AND id > ? AND sender_id != ?'
      )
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
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (!pathname.startsWith('/api/')) {
      serveStatic(res, pathname);
      return;
    }

    try {
      // Auth
      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const username = String(body.username ?? '').trim().toLowerCase();
        const display_name = String(body.display_name ?? '').trim();
        const email = String(body.email ?? '').trim().toLowerCase();
        const password = String(body.password ?? '');
        const bio = String(body.bio ?? '').trim();

        const errors = {};
        if (!USERNAME_RE.test(username)) errors.username = 'Username must be 3-24 alphanumeric/underscore characters.';
        if (display_name.length < 2) errors.display_name = 'Display name must be at least 2 characters.';
        if (!EMAIL_RE.test(email)) errors.email = 'Valid email is required.';
        if (password.length < 6) errors.password = 'Password must be at least 6 characters.';
        if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed.', errors);

        const existing = db.prepare('SELECT id FROM users WHERE email = ? OR username = ?').get(email, username);
        if (existing) throw new HttpError(409, 'Email or username is already registered.');

        const result = db
          .prepare('INSERT INTO users (username, display_name, email, password_hash, bio) VALUES (?, ?, ?, ?, ?)')
          .run(username, display_name, email, hashPassword(password), bio);

        // Auto-join Engineering Lobby if it exists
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
        const token = signToken({ userId: user.id });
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
        const token = signToken({ userId: user.id });
        sendJson(res, 200, { user, token });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req);
        sendJson(res, 200, { user });
        return;
      }

      // User discovery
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

      // Conversations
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
        if (name.length < 2) throw new HttpError(400, 'Channel name must be at least 2 characters.');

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
        sendJson(res, err.status, {
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        });
        return;
      }
      console.error('Unhandled chat API error:', err);
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });

  attachWebSocketServer(server, {
    authenticate: (token) => getUserByToken(token),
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
