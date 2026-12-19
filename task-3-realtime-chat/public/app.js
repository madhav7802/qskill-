const state = {
  token: localStorage.getItem('pc_token') || '',
  user: null,
  authMode: 'login',
  conversations: [],
  activeConvId: null,
  messages: [],
  msgQuery: '',
  onlineUserIds: new Set(),
  ws: null,
  typingUsers: new Map(),
  typingTimer: null,
};

const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

function avatarTone(id) {
  return `tone-${(Number(id) || 0) % 4}`;
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = data.details ? ` (${Object.values(data.details).join(' ')})` : '';
    throw new Error((data.error || 'Request failed') + details);
  }
  return data;
}

function setWsBadge(connected) {
  const el = document.getElementById('ws-status');
  const reconnectBtn = document.getElementById('ws-reconnect-btn');
  el.textContent = connected ? 'Live (WebSocket)' : 'Disconnected';
  el.className = `status-pill ${connected ? 'online' : 'offline'}`;
  reconnectBtn.classList.toggle('hidden', connected);
}

async function connectWebSocket() {
  if (!state.token) return;
  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }

  let ticket;
  try {
    const data = await api('/api/ws-ticket', { method: 'POST' });
    ticket = data.ticket;
  } catch {
    setWsBadge(false);
    return;
  }

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?ticket=${encodeURIComponent(ticket)}`);
  state.ws = ws;

  ws.addEventListener('open', () => setWsBadge(true));
  ws.addEventListener('close', () => {
    setWsBadge(false);
    if (state.token && state.ws === ws) {
      setTimeout(() => connectWebSocket(), 2500);
    }
  });

  ws.addEventListener('message', async (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === 'presence_snapshot') {
      state.onlineUserIds = new Set(msg.online_user_ids);
      renderConversations();
      loadUsers(document.getElementById('user-search-input').value).catch(() => {});
    } else if (msg.type === 'presence') {
      if (msg.online) state.onlineUserIds.add(msg.user_id);
      else state.onlineUserIds.delete(msg.user_id);
      renderConversations();
      updateActiveChatHeader();
      loadUsers(document.getElementById('user-search-input').value).catch(() => {});
    } else if (msg.type === 'message') {
      const m = msg.message;
      if (m.conversation_id === state.activeConvId) {
        if (!state.messages.some((existing) => existing.id === m.id)) {
          state.messages.push(m);
          renderMessages();
        }
        if (m.sender_id !== state.user.id && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'mark_read', conversation_id: m.conversation_id }));
        }
      }
      await loadConversations();
    } else if (msg.type === 'message_deleted') {
      if (msg.conversation_id === state.activeConvId) {
        state.messages = state.messages.filter((m) => m.id !== msg.message_id);
        renderMessages();
      }
      await loadConversations();
    } else if (msg.type === 'typing') {
      if (msg.conversation_id !== state.activeConvId || msg.user_id === state.user.id) return;
      if (msg.is_typing) state.typingUsers.set(msg.user_id, msg.display_name);
      else state.typingUsers.delete(msg.user_id);
      renderTypingIndicator();
    } else if (msg.type === 'read_receipt') {
      if (msg.conversation_id === state.activeConvId) {
        const conv = state.conversations.find((c) => c.id === state.activeConvId);
        const member = conv?.members.find((m) => m.id === msg.user_id);
        if (member) member.last_read_message_id = msg.last_read_message_id;
        renderMessages();
      }
    } else if (msg.type === 'conversation_created') {
      await loadConversations();
    }
  });
}

function renderTypingIndicator() {
  const el = document.getElementById('typing-indicator');
  const names = [...state.typingUsers.values()];
  if (!names.length) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.classList.remove('hidden');
    el.textContent = `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} typing...`;
  }
}

async function loadUsers(search = '') {
  const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  const { users } = await api(`/api/users${q}`);
  const container = document.getElementById('users-results');
  container.innerHTML = users
    .map((u) => {
      const online = state.onlineUserIds.has(u.id) || u.online;
      return `
        <button type="button" class="user-item" data-user-id="${u.id}">
          <div class="user-row-left">
            <span class="avatar-chip ${avatarTone(u.id)}">${esc(initials(u.display_name))}</span>
            <div>
              <div><span class="dot ${online ? 'online' : ''}"></span><strong>${esc(u.display_name)}</strong></div>
              <div class="muted">@${esc(u.username)} · ${esc(u.bio || 'Member')}</div>
            </div>
          </div>
          <span class="muted">Chat</span>
        </button>
      `;
    })
    .join('');
}

async function loadConversations() {
  const { conversations } = await api('/api/conversations');
  state.conversations = conversations;
  renderConversations();
  updateActiveChatHeader();
}

function renderConversations() {
  const container = document.getElementById('conversations-list');
  if (!state.conversations.length) {
    container.innerHTML = `<p class="muted">No conversations yet. Click a user above to start chatting.</p>`;
    return;
  }

  container.innerHTML = state.conversations
    .map((c) => {
      const other = !c.is_group ? c.members.find((m) => m.id !== state.user.id) : null;
      const online = other ? state.onlineUserIds.has(other.id) || other.online : false;
      const prefix = c.is_group ? '# ' : `<span class="dot ${online ? 'online' : ''}"></span>`;
      const preview = c.last_message
        ? `${c.last_message.sender_name}: ${c.last_message.content}`
        : 'No messages yet';
      return `
        <button type="button" class="conv-item ${c.id === state.activeConvId ? 'active' : ''}" data-conv-id="${c.id}">
          <div>
            <div>${prefix}<strong>${esc(c.title)}</strong></div>
            <div class="conv-preview">${esc(preview)}</div>
          </div>
          ${c.unread_count > 0 ? `<span class="unread-badge">${c.unread_count}</span>` : ''}
        </button>
      `;
    })
    .join('');
}

function updateActiveChatHeader() {
  const titleEl = document.getElementById('active-chat-title');
  const metaEl = document.getElementById('active-chat-meta');
  const searchEl = document.getElementById('msg-search-input');
  const conv = state.conversations.find((c) => c.id === state.activeConvId);
  if (!conv) {
    titleEl.textContent = 'Select a conversation';
    metaEl.textContent = '';
    searchEl.classList.add('hidden');
    return;
  }
  searchEl.classList.remove('hidden');
  titleEl.textContent = conv.is_group ? `# ${conv.title}` : conv.title;
  if (conv.is_group) {
    const onlineCount = conv.members.filter((m) => state.onlineUserIds.has(m.id) || m.online).length;
    metaEl.textContent = `${conv.members.length} members · ${onlineCount} online`;
  } else {
    const other = conv.members.find((m) => m.id !== state.user.id);
    const online = other && (state.onlineUserIds.has(other.id) || other.online);
    metaEl.textContent = online ? 'Online now' : 'Offline';
  }
}

async function openConversation(conversationId) {
  state.activeConvId = conversationId;
  state.msgQuery = '';
  document.getElementById('msg-search-input').value = '';
  state.typingUsers.clear();
  renderTypingIndicator();
  document.getElementById('chat-app').classList.add('in-chat');
  document.getElementById('message-form').classList.remove('hidden');

  const { messages } = await api(`/api/conversations/${conversationId}/messages`);
  state.messages = messages;
  await loadConversations();
  renderMessages();
}

function renderMessages() {
  const list = document.getElementById('messages-list');
  const conv = state.conversations.find((c) => c.id === state.activeConvId);
  const query = state.msgQuery.trim().toLowerCase();
  const visible = query
    ? state.messages.filter(
        (m) => m.content.toLowerCase().includes(query) || m.sender_name.toLowerCase().includes(query)
      )
    : state.messages;

  if (!visible.length) {
    list.innerHTML = `<p class="empty-msg">${
      query ? 'No messages match your search.' : 'No messages yet. Say hello!'
    }</p>`;
    return;
  }

  const otherMembers = conv ? conv.members.filter((m) => m.id !== state.user.id) : [];

  list.innerHTML = visible
    .map((m) => {
      const mine = m.sender_id === state.user.id;
      const seenBySomeone =
        mine && otherMembers.some((member) => (member.last_read_message_id || 0) >= m.id);
      const statusText = mine ? (seenBySomeone ? ' · Seen' : ' · Sent') : '';
      return `
        <article class="msg-bubble ${mine ? 'mine' : ''}">
          <div class="msg-meta">
            <strong>${esc(mine ? 'You' : m.sender_name)}</strong>
            <span>
              ${esc(m.created_at.slice(11, 16))}${statusText}
              ${mine ? `<button type="button" class="msg-delete-btn" data-msg-id="${m.id}">Delete</button>` : ''}
            </span>
          </div>
          <div>${esc(m.content)}</div>
        </article>
      `;
    })
    .join('');

  if (!query) {
    list.scrollTop = list.scrollHeight;
  }
}

async function enterWorkspace(user) {
  state.user = user;
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('chat-app').classList.remove('hidden');
  document.getElementById('current-user-label').textContent = `${user.display_name} (@${user.username})`;

  await connectWebSocket();
  await Promise.all([loadUsers(), loadConversations()]);
  if (state.conversations.length > 0 && !state.activeConvId) {
    await openConversation(state.conversations[0].id);
  }
}

function bindEvents() {
  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authMode = btn.dataset.mode;
      document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('register-fields').classList.toggle('hidden', state.authMode === 'login');
      document.getElementById('auth-submit-btn').textContent =
        state.authMode === 'login' ? 'Sign In' : 'Create Account';
      document.getElementById('auth-error').classList.add('hidden');
    });
  });

  document.querySelectorAll('.demo-login-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelector('[data-mode="login"]').click();
      document.getElementById('auth-email').value = btn.dataset.email;
      document.getElementById('auth-password').value = 'Pulse@123';
    });
  });

  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('auth-error');
    errEl.classList.add('hidden');
    try {
      const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = {
        email: document.getElementById('auth-email').value,
        password: document.getElementById('auth-password').value,
      };
      if (state.authMode === 'register') {
        body.username = document.getElementById('reg-username').value;
        body.display_name = document.getElementById('reg-display').value;
        body.bio = document.getElementById('reg-bio').value;
      }
      const data = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
      state.token = data.token;
      localStorage.setItem('pc_token', data.token);
      await enterWorkspace(data.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    state.token = '';
    state.user = null;
    state.activeConvId = null;
    localStorage.removeItem('pc_token');
    if (state.ws) {
      state.ws.close();
      state.ws = null;
    }
    document.getElementById('chat-app').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
  });

  document.getElementById('ws-reconnect-btn').addEventListener('click', () => {
    connectWebSocket();
  });

  document.getElementById('user-search-input').addEventListener('input', (e) => {
    loadUsers(e.target.value).catch(() => {});
  });

  document.getElementById('msg-search-input').addEventListener('input', (e) => {
    state.msgQuery = e.target.value;
    renderMessages();
  });

  const messagesList = document.getElementById('messages-list');
  const scrollBtn = document.getElementById('scroll-bottom-btn');
  messagesList.addEventListener('scroll', () => {
    const distanceFromBottom = messagesList.scrollHeight - messagesList.scrollTop - messagesList.clientHeight;
    scrollBtn.classList.toggle('hidden', distanceFromBottom < 120);
  });

  scrollBtn.addEventListener('click', () => {
    messagesList.scrollTo({ top: messagesList.scrollHeight, behavior: 'smooth' });
  });

  messagesList.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('.msg-delete-btn');
    if (!delBtn) return;
    try {
      await api(`/api/messages/${delBtn.dataset.msgId}`, { method: 'DELETE' });
    } catch {
      // Ignore if already deleted
    }
  });

  document.getElementById('users-results').addEventListener('click', async (e) => {
    const btn = e.target.closest('.user-item');
    if (!btn) return;
    const { conversation } = await api('/api/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ target_user_id: Number(btn.dataset.userId) }),
    });
    await loadConversations();
    await openConversation(conversation.id);
  });

  document.getElementById('conversations-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.conv-item');
    if (!btn) return;
    openConversation(Number(btn.dataset.convId)).catch(() => {});
  });

  document.getElementById('mobile-back-btn').addEventListener('click', () => {
    document.getElementById('chat-app').classList.remove('in-chat');
  });

  const msgInput = document.getElementById('message-input');
  msgInput.addEventListener('input', () => {
    if (!state.activeConvId || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
    state.ws.send(JSON.stringify({ type: 'typing', conversation_id: state.activeConvId, is_typing: true }));
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      if (state.ws?.readyState === WebSocket.OPEN && state.activeConvId) {
        state.ws.send(JSON.stringify({ type: 'typing', conversation_id: state.activeConvId, is_typing: false }));
      }
    }, 1200);
  });

  document.getElementById('message-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const content = msgInput.value.trim();
    if (!content || !state.activeConvId) return;
    msgInput.value = '';
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: 'send_message', conversation_id: state.activeConvId, content }));
      state.ws.send(JSON.stringify({ type: 'typing', conversation_id: state.activeConvId, is_typing: false }));
    } else {
      await api(`/api/conversations/${state.activeConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      await openConversation(state.activeConvId);
    }
  });

  document.getElementById('open-group-modal').addEventListener('click', async () => {
    const { users } = await api('/api/users');
    document.getElementById('group-members-checklist').innerHTML = users
      .map(
        (u) => `
        <label class="check-row">
          <input type="checkbox" value="${u.id}" />
          <span>${esc(u.display_name)} (@${esc(u.username)})</span>
        </label>
      `
      )
      .join('');
    document.getElementById('group-modal').classList.remove('hidden');
  });

  document.getElementById('close-group-modal').addEventListener('click', () => {
    document.getElementById('group-modal').classList.add('hidden');
  });

  document.getElementById('group-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('group-name').value.trim();
    const memberIds = [...document.querySelectorAll('#group-members-checklist input:checked')].map((c) =>
      Number(c.value)
    );
    const { conversation } = await api('/api/conversations/group', {
      method: 'POST',
      body: JSON.stringify({ name, member_ids: memberIds }),
    });
    e.target.reset();
    document.getElementById('group-modal').classList.add('hidden');
    await loadConversations();
    await openConversation(conversation.id);
  });
}

async function init() {
  bindEvents();
  if (state.token) {
    try {
      const { user } = await api('/api/auth/me');
      await enterWorkspace(user);
    } catch {
      localStorage.removeItem('pc_token');
      state.token = '';
    }
  }
}

init();
