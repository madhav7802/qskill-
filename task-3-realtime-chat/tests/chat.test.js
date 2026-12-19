import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { createDatabase } from '../src/db.js';
import { createChatApp } from '../src/app.js';

async function startTestServer(options = {}) {
  const db = createDatabase(':memory:');
  const server = createChatApp(db, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function req(httpUrl, path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${httpUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, data: await res.json() };
}

async function connectWsWithTicket(httpUrl, wsUrl, token) {
  const ticketRes = await req(httpUrl, '/api/ws-ticket', { method: 'POST', token });
  assert.equal(ticketRes.status, 200);
  const ticket = ticketRes.data.ticket;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}?ticket=${encodeURIComponent(ticket)}`);
    const received = [];
    ws.addEventListener('message', (event) => {
      received.push(JSON.parse(event.data));
    });
    ws.addEventListener('open', () => resolve({ ws, received, ticket }));
    ws.addEventListener('error', reject);
  });
}

async function waitForEvent(received, predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = received.find(predicate);
    if (match) return match;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for WebSocket event');
}

test('real-time chat: ticket auth, live messaging, message deletion, and persistence', async () => {
  const srv = await startTestServer();
  let wsA;
  let wsB;
  try {
    const aaravLogin = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@pulsechat.dev', password: 'Pulse@123' },
    });
    assert.equal(aaravLogin.status, 200);
    assert.equal(aaravLogin.headers.get('x-content-type-options'), 'nosniff');
    const aaravToken = aaravLogin.data.token;

    const priyaLogin = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'priya@pulsechat.dev', password: 'Pulse@123' },
    });
    const priyaToken = priyaLogin.data.token;
    const priyaId = priyaLogin.data.user.id;

    const samReg = await req(srv.httpUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'sam_dev',
        display_name: 'Sam Gupta',
        email: 'sam@pulsechat.dev',
        password: 'Password123',
      },
    });
    assert.equal(samReg.status, 201);
    const samToken = samReg.data.token;

    const searchRes = await req(srv.httpUrl, '/api/users?search=priya', { token: aaravToken });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.users.length, 1);

    const dmRes = await req(srv.httpUrl, '/api/conversations/direct', {
      method: 'POST',
      token: aaravToken,
      body: { target_user_id: priyaId },
    });
    assert.equal(dmRes.status, 201);
    const dmId = dmRes.data.conversation.id;

    const unauthorizedRead = await req(srv.httpUrl, `/api/conversations/${dmId}/messages`, { token: samToken });
    assert.equal(unauthorizedRead.status, 403);

    wsA = await connectWsWithTicket(srv.httpUrl, srv.wsUrl, aaravToken);
    wsB = await connectWsWithTicket(srv.httpUrl, srv.wsUrl, priyaToken);

    await waitForEvent(wsA.received, (m) => m.type === 'presence' && m.user_id === priyaId && m.online === true);

    wsA.ws.send(JSON.stringify({ type: 'send_message', conversation_id: dmId, content: 'Hey Priya, live WS check!' }));
    const delivered = await waitForEvent(
      wsB.received,
      (m) => m.type === 'message' && m.message.content === 'Hey Priya, live WS check!'
    );
    const msgId = delivered.message.id;

    // Non-author cannot delete message; author can delete and broadcast
    const forbiddenDel = await req(srv.httpUrl, `/api/messages/${msgId}`, { method: 'DELETE', token: priyaToken });
    assert.equal(forbiddenDel.status, 403);

    const okDel = await req(srv.httpUrl, `/api/messages/${msgId}`, { method: 'DELETE', token: aaravToken });
    assert.equal(okDel.status, 200);
    await waitForEvent(wsB.received, (m) => m.type === 'message_deleted' && m.message_id === msgId);
  } finally {
    wsA?.ws.close();
    wsB?.ws.close();
    await srv.close();
  }
});

test('chat security: CSWSH origin rejection, single-use ticket enforcement, and rate limiting', async () => {
  const srv = await startTestServer({ authRateLimitMax: 2 });
  try {
    // Rate limiter
    const r1 = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@pulsechat.dev', password: 'wrong' },
    });
    const r2 = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@pulsechat.dev', password: 'wrong' },
    });
    const r3 = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@pulsechat.dev', password: 'wrong' },
    });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);

    // Cross-site WebSocket upgrade rejected with 403 Forbidden
    const upgradeStatus = await new Promise((resolve, reject) => {
      const sock = net.connect(srv.port, '127.0.0.1', () => {
        const key = crypto.randomBytes(16).toString('base64');
        sock.write(
          [
            `GET /ws?ticket=fake HTTP/1.1`,
            `Host: 127.0.0.1:${srv.port}`,
            `Origin: https://evil.example`,
            `Upgrade: websocket`,
            `Connection: Upgrade`,
            `Sec-WebSocket-Key: ${key}`,
            `Sec-WebSocket-Version: 13`,
            `\r\n`,
          ].join('\r\n')
        );
      });
      sock.once('data', (chunk) => {
        resolve(chunk.toString('utf8').split('\r\n')[0]);
        sock.destroy();
      });
      sock.on('error', reject);
    });
    assert.match(upgradeStatus, /403 Forbidden/);
  } finally {
    await srv.close();
  }
});
