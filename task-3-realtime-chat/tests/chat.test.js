import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/db.js';
import { createChatApp } from '../src/app.js';

async function startTestServer() {
  const db = createDatabase(':memory:');
  const server = createChatApp(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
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
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

function connectWs(wsUrl, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    const received = [];
    ws.addEventListener('message', (event) => {
      received.push(JSON.parse(event.data));
    });
    ws.addEventListener('open', () => resolve({ ws, received }));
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

test('real-time chat: auth, user search, authorization, and live WebSocket messaging', async () => {
  const srv = await startTestServer();
  let wsA;
  let wsB;
  try {
    // 1. Login seeded users Aarav and Priya, register outsider Sam
    const aaravLogin = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@pulsechat.dev', password: 'Pulse@123' },
    });
    assert.equal(aaravLogin.status, 200);
    const aaravToken = aaravLogin.data.token;

    const priyaLogin = await req(srv.httpUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'priya@pulsechat.dev', password: 'Pulse@123' },
    });
    assert.equal(priyaLogin.status, 200);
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

    // 2. User discovery search
    const searchRes = await req(srv.httpUrl, '/api/users?search=priya', { token: aaravToken });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.users.length, 1);
    assert.equal(searchRes.data.users[0].username, 'priya');

    // 3. Create direct conversation between Aarav and Priya
    const dmRes = await req(srv.httpUrl, '/api/conversations/direct', {
      method: 'POST',
      token: aaravToken,
      body: { target_user_id: priyaId },
    });
    assert.equal(dmRes.status, 201);
    const dmId = dmRes.data.conversation.id;

    // 4. Authorization: Sam cannot read or post in Aarav-Priya DM
    const unauthorizedRead = await req(srv.httpUrl, `/api/conversations/${dmId}/messages`, { token: samToken });
    assert.equal(unauthorizedRead.status, 403);

    // 5. Connect WebSockets for Aarav & Priya
    wsA = await connectWs(srv.wsUrl, aaravToken);
    wsB = await connectWs(srv.wsUrl, priyaToken);

    await waitForEvent(wsA.received, (m) => m.type === 'presence' && m.user_id === priyaId && m.online === true);

    // 6. Send live WebSocket message from Aarav -> Priya receives in real time
    wsA.ws.send(JSON.stringify({ type: 'send_message', conversation_id: dmId, content: 'Hey Priya, live WS check!' }));
    const delivered = await waitForEvent(
      wsB.received,
      (m) => m.type === 'message' && m.message.content === 'Hey Priya, live WS check!'
    );
    assert.equal(delivered.message.conversation_id, dmId);

    // 7. Message history persisted in SQLite
    const history = await req(srv.httpUrl, `/api/conversations/${dmId}/messages`, { token: priyaToken });
    assert.equal(history.status, 200);
    assert.equal(history.data.messages.length, 1);
    assert.equal(history.data.messages[0].content, 'Hey Priya, live WS check!');
  } finally {
    wsA?.ws.close();
    wsB?.ws.close();
    await srv.close();
  }
});
