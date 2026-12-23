import { initChromaGlow, initMagneticButtons, initSplashCursor } from './effects.js?v=3';

const state = {
  user: null,
  products: [],
  categories: [],
  cart: { items: [], subtotal: 0, count: 0 },
  view: 'store',
  authMode: 'login',
  searchDebounce: null,
  checkoutIdemKey: null,
};

const ICON_PATHS = {
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  lamp: '<path d="M8 2h8l4 8H4l4-8z"/><path d="M12 10v10M8 20h8"/>',
  backpack: '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V10z"/><path d="M9 6V4a3 3 0 0 1 6 0v2M8 14h8"/>',
  bottle: '<path d="M10 2h4v3l2 3v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V8l2-3V2z"/><path d="M8 12h8"/>',
  hub: '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h2M11 12h2M15 12h2"/>',
  mat: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10M7 15h10"/>',
  pouch: '<rect x="4" y="6" width="16" height="13" rx="2"/><path d="M8 6V4h8v2M9 12h6"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v9"/>',
};

const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function productSvg(iconKey) {
  const pathMarkup = ICON_PATHS[iconKey] || ICON_PATHS.box;
  return `<svg class="product-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathMarkup}</svg>`;
}

let toastTimer;
function showToast(message, type = 'success') {
  const el = document.getElementById('toast-banner');
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(path, options = {}, retried = false) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers,
  });
  const data = await res.json().catch(() => ({}));

  // Auto-refresh short-lived HttpOnly access cookie using rotating refresh token
  if (res.status === 401 && !retried && !path.startsWith('/api/auth/')) {
    const refreshRes = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (refreshRes.ok) {
      return api(path, options, true);
    }
  }

  if (!res.ok) {
    const detailText = data.details ? ` (${Object.values(data.details).join(' ')})` : '';
    const err = new Error((data.error || 'Request failed') + detailText);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function setUser(user) {
  state.user = user || null;
  renderAuthControls();
}

function renderAuthControls() {
  const container = document.getElementById('auth-controls');
  const adminTab = document.getElementById('admin-tab-btn');
  const mfaBtn = document.getElementById('mfa-open-btn');
  adminTab.classList.toggle('hidden', state.user?.role !== 'admin');
  mfaBtn.classList.toggle('hidden', !state.user);

  if (!state.user) {
    container.innerHTML = `<button type="button" id="open-auth-btn" class="btn btn-primary">Sign In / Register</button>`;
    container.querySelector('#open-auth-btn').addEventListener('click', () => openAuthModal('login'));
  } else {
    mfaBtn.textContent = state.user.mfa_enabled ? '2FA On' : 'Enable 2FA';
    container.innerHTML = `
      <span class="muted">${esc(state.user.name)} (${esc(state.user.role)})</span>
      <button type="button" id="logout-btn" class="btn btn-outline btn-sm">Logout</button>
    `;
    container.querySelector('#logout-btn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
      setUser(null);
      state.cart = { items: [], subtotal: 0, count: 0 };
      renderCart();
      switchView('store');
      showToast('Signed out.');
    });
  }
}

async function loadProducts() {
  const params = new URLSearchParams();
  const search = document.getElementById('search-input').value.trim();
  const category = document.getElementById('category-select').value;
  const minPrice = document.getElementById('min-price').value;
  const maxPrice = document.getElementById('max-price').value;
  const sort = document.getElementById('sort-select').value;

  if (search) params.set('search', search);
  if (category && category !== 'All') params.set('category', category);
  if (minPrice) params.set('minPrice', minPrice);
  if (maxPrice) params.set('maxPrice', maxPrice);
  if (sort) params.set('sort', sort);

  const data = await api(`/api/products?${params.toString()}`);
  state.products = data.products;
  state.categories = data.categories;

  const select = document.getElementById('category-select');
  const current = select.value || 'All';
  select.innerHTML =
    '<option value="All">All Categories</option>' +
    state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  select.value = state.categories.includes(current) ? current : 'All';

  renderCategoryPills(select.value);
  renderProducts();
}

function renderCategoryPills(activeCategory) {
  const container = document.getElementById('category-pills');
  const cats = ['All', ...state.categories];
  container.innerHTML = cats
    .map(
      (c) => `
      <button type="button" class="cat-pill ${c === activeCategory ? 'active' : ''}" data-cat="${esc(c)}">
        ${esc(c)}
      </button>
    `
    )
    .join('');
  initMagneticButtons('#category-pills .cat-pill', { strength: 0.16 });
}

function stockBadge(stock) {
  if (stock <= 0) return '<span class="stock-badge out">Out of stock</span>';
  if (stock <= 5) return `<span class="stock-badge low">Low stock (${stock} left)</span>`;
  return `<span class="stock-badge">${stock} in stock</span>`;
}

function renderProducts() {
  const grid = document.getElementById('products-grid');
  const empty = document.getElementById('products-empty');
  empty.classList.toggle('hidden', state.products.length > 0);

  grid.innerHTML = state.products
    .map(
      (p) => `
      <article class="product-card">
        <div class="product-art qv-trigger" data-id="${p.id}" role="button" tabindex="0" aria-label="Quick view ${esc(p.name)}">
          ${productSvg(p.icon_key)}
        </div>
        <div class="product-head">
          <button type="button" class="product-title-btn qv-trigger" data-id="${p.id}">${esc(p.name)}</button>
          <span class="pill">${esc(p.category)}</span>
        </div>
        <p class="muted">${esc(p.description)}</p>
        <div class="product-foot">
          <div>
            <div class="price">$${Number(p.price).toFixed(2)}</div>
            ${stockBadge(p.stock)}
          </div>
          <button type="button" class="btn btn-primary btn-sm add-cart-btn" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
            ${p.stock > 0 ? 'Add to Cart' : 'Sold Out'}
          </button>
        </div>
      </article>
    `
    )
    .join('');

  initChromaGlow('#products-grid .product-card', { maxTilt: 4.5 });
  initMagneticButtons('#products-grid .add-cart-btn', { strength: 0.2 });
}

function openQuickView(productId) {
  const p = state.products.find((item) => item.id === productId);
  if (!p) return;
  const modal = document.getElementById('product-modal');
  modal.innerHTML = `
    <div class="modal-card">
      <div class="drawer-head">
        <span class="pill">${esc(p.category)}</span>
        <button type="button" id="qv-close-btn" class="btn btn-ghost" aria-label="Close quick view">&times;</button>
      </div>
      <div class="product-art">${productSvg(p.icon_key)}</div>
      <h2 id="qv-title">${esc(p.name)}</h2>
      <p class="muted">${esc(p.description)}</p>
      <div class="product-foot">
        <span class="price">$${Number(p.price).toFixed(2)}</span>
        ${stockBadge(p.stock)}
      </div>
      <div class="field-row">
        <input type="number" id="qv-qty" value="1" min="1" max="${Math.max(1, p.stock)}" aria-label="Quantity" ${p.stock <= 0 ? 'disabled' : ''} />
        <button type="button" id="qv-add-btn" class="btn btn-primary" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
          ${p.stock > 0 ? 'Add to Cart' : 'Out of Stock'}
        </button>
      </div>
    </div>
  `;
  modal.classList.remove('hidden');
}

async function addToCart(productId, quantity = 1) {
  if (!state.user) {
    openAuthModal('login');
    showToast('Sign in to add items to your cart.', 'error');
    return;
  }
  state.cart = await api('/api/cart', {
    method: 'POST',
    body: JSON.stringify({ product_id: productId, quantity }),
  });
  state.checkoutIdemKey = null;
  renderCart();
  const badge = document.getElementById('cart-count');
  badge.classList.remove('pop');
  void badge.offsetWidth;
  badge.classList.add('pop');
  showToast('Added item to cart.');
}

async function loadCart() {
  if (!state.user) {
    state.cart = { items: [], subtotal: 0, count: 0 };
    renderCart();
    return;
  }
  try {
    state.cart = await api('/api/cart');
    renderCart();
  } catch {
    state.cart = { items: [], subtotal: 0, count: 0 };
    renderCart();
  }
}

function renderCart() {
  document.getElementById('cart-count').textContent = String(state.cart.count || 0);
  document.getElementById('cart-subtotal').textContent = `$${Number(state.cart.subtotal || 0).toFixed(2)}`;
  const container = document.getElementById('cart-items');

  if (!state.user) {
    container.innerHTML = `<p class="empty-msg">Please sign in to manage your shopping cart.</p>`;
    return;
  }
  if (!state.cart.items.length) {
    container.innerHTML = `<p class="empty-msg">Your cart is currently empty.</p>`;
    return;
  }

  container.innerHTML = state.cart.items
    .map(
      (item) => `
      <div class="cart-row">
        <div class="cart-row-top">
          <strong>${esc(item.name)}</strong>
          <button type="button" class="btn btn-ghost btn-sm remove-cart-btn" data-id="${item.product_id}">Remove</button>
        </div>
        <div class="cart-qty">
          <span class="muted">$${Number(item.price).toFixed(2)} each</span>
          <div class="qty-controls">
            <button type="button" class="btn btn-outline btn-sm qty-btn" data-id="${item.product_id}" data-qty="${item.quantity - 1}" aria-label="Decrease quantity">-</button>
            <span>${item.quantity}</span>
            <button type="button" class="btn btn-outline btn-sm qty-btn" data-id="${item.product_id}" data-qty="${item.quantity + 1}" aria-label="Increase quantity">+</button>
          </div>
        </div>
      </div>
    `
    )
    .join('');
}

async function loadOrders() {
  const container = document.getElementById('orders-list');
  if (!state.user) {
    container.innerHTML = `<p class="empty-msg">Sign in to view your order history.</p>`;
    return;
  }
  const { orders } = await api('/api/orders');
  if (!orders.length) {
    container.innerHTML = `<p class="empty-msg">You have not placed any orders yet.</p>`;
    return;
  }
  container.innerHTML = orders
    .map(
      (o) => `
      <article class="order-card">
        <div class="order-head">
          <strong>Order #${o.id}</strong>
          <span class="pill">${esc(o.status.toUpperCase())}</span>
          <strong>$${Number(o.total_amount).toFixed(2)}</strong>
        </div>
        <div class="muted">Ref: ${esc(o.payment_intent_id || 'N/A')} · Ship to: ${esc(o.shipping_name)}, ${esc(o.shipping_address)}, ${esc(o.shipping_city)}</div>
        <ul class="order-items-list">
          ${o.items.map((i) => `<li>${esc(i.product_name)} &times; ${i.quantity} ($${Number(i.unit_price).toFixed(2)})</li>`).join('')}
        </ul>
      </article>
    `
    )
    .join('');
  initChromaGlow('#orders-list .order-card', { maxTilt: 2.5 });
}

async function loadAdminDashboard() {
  if (state.user?.role !== 'admin') return;
  const [{ products }, { orders, summary }, { logs }] = await Promise.all([
    api('/api/products'),
    api('/api/admin/orders'),
    api('/api/admin/audit-logs'),
  ]);

  const kpiEl = document.getElementById('admin-kpis');
  kpiEl.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Net Revenue</div>
      <div class="kpi-value">$${Number(summary.totalRevenue || 0).toFixed(2)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Orders</div>
      <div class="kpi-value">${summary.totalOrders}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Pending / Awaiting Pay</div>
      <div class="kpi-value">${summary.pendingOrders}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Low Stock SKUs</div>
      <div class="kpi-value">${summary.lowStockCount}</div>
    </div>
  `;

  const prodList = document.getElementById('admin-products-list');
  prodList.innerHTML = products
    .map(
      (p) => `
      <div class="admin-row">
        <div>
          <strong>${esc(p.name)}</strong>
          <div class="muted">${esc(p.category)} · $${Number(p.price).toFixed(2)} · Stock: ${p.stock}</div>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn btn-outline btn-sm admin-edit-prod" data-id="${p.id}">Edit</button>
          <button type="button" class="btn btn-danger btn-sm admin-del-prod" data-id="${p.id}">Delete</button>
        </div>
      </div>
    `
    )
    .join('');

  const statuses = ['awaiting_payment', 'paid', 'pending', 'processing', 'shipped', 'delivered', 'cancelled'];
  const ordList = document.getElementById('admin-orders-list');
  ordList.innerHTML = orders.length
    ? orders
        .map(
          (o) => `
        <article class="order-card">
          <div class="order-head">
            <strong>Order #${o.id} — ${esc(o.customer_name)} (${esc(o.customer_email)})</strong>
            <strong>$${Number(o.total_amount).toFixed(2)}</strong>
          </div>
          <div class="order-head">
            <span class="muted">${esc(o.shipping_address)}, ${esc(o.shipping_city)} · ${esc(o.payment_intent_id || '')}</span>
            <select class="admin-order-status select-auto" data-id="${o.id}" aria-label="Order status">
              ${statuses.map((s) => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
        </article>
      `
        )
        .join('')
    : `<p class="empty-msg">No orders placed yet.</p>`;

  const auditEl = document.getElementById('admin-audit-list');
  auditEl.innerHTML = logs.length
    ? logs
        .map(
          (l) => `
        <article class="order-card">
          <div class="order-head">
            <strong>${esc(l.event_type)}</strong>
            <span class="sev-badge sev-${esc(l.severity)}">${esc(l.severity)}</span>
          </div>
          <div class="muted">${esc(l.created_at)} · Actor: ${esc(l.actor_email || 'anonymous')} · ${esc(l.details)}</div>
        </article>
      `
        )
        .join('')
    : `<p class="empty-msg">No audit events recorded yet.</p>`;

  initChromaGlow('#admin-kpis .kpi-card', { maxTilt: 4 });
}

function switchView(view) {
  state.view = view;
  ['store', 'orders', 'admin'].forEach((v) => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== view);
  });
  document.querySelectorAll('.nav-tabs .tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  if (view === 'orders') loadOrders().catch((e) => showToast(e.message, 'error'));
  if (view === 'admin') loadAdminDashboard().catch((e) => showToast(e.message, 'error'));
}

function openAuthModal(mode = 'login') {
  state.authMode = mode;
  document.getElementById('auth-modal').classList.remove('hidden');
  document.getElementById('auth-title').textContent = mode === 'login' ? 'Sign In' : 'Create Account';
  document.getElementById('auth-submit-btn').textContent = mode === 'login' ? 'Sign In' : 'Register';
  document.getElementById('auth-name-field').classList.toggle('hidden', mode === 'login');
  document.getElementById('auth-mfa-field').classList.add('hidden');
  document.getElementById('auth-totp').value = '';
  document.querySelectorAll('[data-auth-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.authMode === mode);
  });
}

function closeAuthModal() {
  document.getElementById('auth-modal').classList.add('hidden');
}

function openMfaModal() {
  const modal = document.getElementById('mfa-modal');
  const enabled = Boolean(state.user?.mfa_enabled);
  document.getElementById('mfa-status-text').textContent = enabled
    ? 'Two-factor authentication is currently active on your account.'
    : 'Protect your account with a 6-digit TOTP authenticator code.';
  document.getElementById('mfa-start-btn').classList.toggle('hidden', enabled);
  document.getElementById('mfa-disable-form').classList.toggle('hidden', !enabled);
  document.getElementById('mfa-setup-area').classList.add('hidden');
  modal.classList.remove('hidden');
}

function bindEvents() {
  document.querySelectorAll('.nav-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.getElementById('search-input').addEventListener('input', () => {
    clearTimeout(state.searchDebounce);
    state.searchDebounce = setTimeout(() => {
      loadProducts().catch((e) => showToast(e.message, 'error'));
    }, 180);
  });

  ['category-select', 'min-price', 'max-price', 'sort-select'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      loadProducts().catch((e) => showToast(e.message, 'error'));
    });
  });

  document.getElementById('category-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('.cat-pill');
    if (!pill) return;
    document.getElementById('category-select').value = pill.dataset.cat;
    loadProducts().catch((err) => showToast(err.message, 'error'));
  });

  document.getElementById('clear-filters-btn').addEventListener('click', () => {
    document.getElementById('search-input').value = '';
    document.getElementById('category-select').value = 'All';
    document.getElementById('min-price').value = '';
    document.getElementById('max-price').value = '';
    document.getElementById('sort-select').value = 'newest';
    loadProducts().catch((e) => showToast(e.message, 'error'));
  });

  document.getElementById('products-grid').addEventListener('click', async (e) => {
    const addBtn = e.target.closest('.add-cart-btn');
    if (addBtn) {
      try {
        await addToCart(Number(addBtn.dataset.id), 1);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
    const qv = e.target.closest('.qv-trigger');
    if (qv) openQuickView(Number(qv.dataset.id));
  });

  document.getElementById('products-grid').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const qv = e.target.closest('.product-art.qv-trigger');
      if (qv) {
        e.preventDefault();
        openQuickView(Number(qv.dataset.id));
      }
    }
  });

  const qvModal = document.getElementById('product-modal');
  qvModal.addEventListener('click', async (e) => {
    if (e.target === qvModal || e.target.closest('#qv-close-btn')) {
      qvModal.classList.add('hidden');
      qvModal.innerHTML = '';
      return;
    }
    const addBtn = e.target.closest('#qv-add-btn');
    if (addBtn) {
      const qty = Math.max(1, Number(document.getElementById('qv-qty').value) || 1);
      try {
        await addToCart(Number(addBtn.dataset.id), qty);
        qvModal.classList.add('hidden');
        qvModal.innerHTML = '';
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('cart-open-btn').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.remove('hidden');
  });
  document.getElementById('cart-close-btn').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.add('hidden');
  });

  document.getElementById('cart-items').addEventListener('click', async (e) => {
    const qtyBtn = e.target.closest('.qty-btn');
    const remBtn = e.target.closest('.remove-cart-btn');
    try {
      if (qtyBtn) {
        state.cart = await api(`/api/cart/${qtyBtn.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ quantity: Number(qtyBtn.dataset.qty) }),
        });
        state.checkoutIdemKey = null;
        renderCart();
      } else if (remBtn) {
        state.cart = await api(`/api/cart/${remBtn.dataset.id}`, { method: 'DELETE' });
        state.checkoutIdemKey = null;
        renderCart();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('checkout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) {
      openAuthModal('login');
      return;
    }

    const shipName = document.getElementById('ship-name').value.trim();
    const shipAddress = document.getElementById('ship-address').value.trim();
    const shipCity = document.getElementById('ship-city').value.trim();

    document.getElementById('err-ship-name').textContent = shipName.length < 2 ? 'Recipient name is required.' : '';
    document.getElementById('err-ship-address').textContent =
      shipAddress.length < 5 ? 'Street address must be at least 5 chars.' : '';
    document.getElementById('err-ship-city').textContent = shipCity.length < 2 ? 'City & postal code is required.' : '';
    if (shipName.length < 2 || shipAddress.length < 5 || shipCity.length < 2) return;

    if (!state.checkoutIdemKey) {
      state.checkoutIdemKey = `idem_${crypto.randomUUID()}`;
    }

    try {
      const { order } = await api('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': state.checkoutIdemKey },
        body: JSON.stringify({
          shipping_name: shipName,
          shipping_address: shipAddress,
          shipping_city: shipCity,
        }),
      });
      state.checkoutIdemKey = null;
      e.target.reset();
      document.getElementById('cart-drawer').classList.add('hidden');
      await Promise.all([loadCart(), loadProducts()]);
      showToast(`Order #${order.id} created (Ref: ${order.payment_intent_id}).`);
      switchView('orders');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('auth-close-btn').addEventListener('click', closeAuthModal);
  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => openAuthModal(btn.dataset.authMode));
  });

  document.getElementById('fill-customer-btn').addEventListener('click', () => {
    openAuthModal('login');
    document.getElementById('auth-email').value = 'customer@novamart.dev';
    document.getElementById('auth-password').value = 'Customer@123';
  });
  document.getElementById('fill-admin-btn').addEventListener('click', () => {
    openAuthModal('login');
    document.getElementById('auth-email').value = 'admin@novamart.dev';
    document.getElementById('auth-password').value = 'Admin@123';
  });

  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload = {
        email: document.getElementById('auth-email').value,
        password: document.getElementById('auth-password').value,
      };
      if (state.authMode === 'register') {
        payload.name = document.getElementById('auth-name').value;
      } else {
        const totp = document.getElementById('auth-totp').value.trim();
        if (totp) payload.totp_code = totp;
      }
      const data = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      setUser(data.user);
      closeAuthModal();
      await loadCart();
      showToast(`Welcome, ${data.user.name}.`);
    } catch (err) {
      if (err.data?.mfaRequired) {
        document.getElementById('auth-mfa-field').classList.remove('hidden');
        document.getElementById('auth-totp').focus();
      }
      showToast(err.message, 'error');
    }
  });

  // MFA Modal handlers
  document.getElementById('mfa-open-btn').addEventListener('click', openMfaModal);
  document.getElementById('mfa-close-btn').addEventListener('click', () => {
    document.getElementById('mfa-modal').classList.add('hidden');
  });

  document.getElementById('mfa-start-btn').addEventListener('click', async () => {
    try {
      const { secret } = await api('/api/auth/mfa/setup', { method: 'POST', body: '{}' });
      document.getElementById('mfa-secret-display').textContent = secret;
      document.getElementById('mfa-setup-area').classList.remove('hidden');
      document.getElementById('mfa-start-btn').classList.add('hidden');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('mfa-enable-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const code = document.getElementById('mfa-verify-code').value.trim();
      await api('/api/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code }) });
      state.user.mfa_enabled = true;
      renderAuthControls();
      e.target.reset();
      document.getElementById('mfa-modal').classList.add('hidden');
      showToast('Two-factor authentication enabled.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('mfa-disable-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const password = document.getElementById('mfa-disable-password').value;
      await api('/api/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ password }) });
      state.user.mfa_enabled = false;
      renderAuthControls();
      e.target.reset();
      document.getElementById('mfa-modal').classList.add('hidden');
      showToast('Two-factor authentication disabled.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const resetProdForm = () => {
    document.getElementById('admin-product-form').reset();
    document.getElementById('prod-id').value = '';
    document.getElementById('prod-icon').value = 'box';
    document.getElementById('product-form-title').textContent = 'Add New Product';
    document.getElementById('prod-cancel-edit').classList.add('hidden');
  };

  document.getElementById('prod-cancel-edit').addEventListener('click', resetProdForm);

  document.getElementById('admin-product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('prod-id').value;
    const payload = {
      name: document.getElementById('prod-name').value,
      category: document.getElementById('prod-category').value,
      icon_key: document.getElementById('prod-icon').value,
      price: Number(document.getElementById('prod-price').value),
      stock: Number(document.getElementById('prod-stock').value),
      description: document.getElementById('prod-desc').value,
    };
    try {
      if (id) {
        await api(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        showToast('Product updated.');
      } else {
        await api('/api/products', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Product created.');
      }
      resetProdForm();
      await Promise.all([loadProducts(), loadAdminDashboard()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('admin-products-list').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.admin-edit-prod');
    const delBtn = e.target.closest('.admin-del-prod');
    if (editBtn) {
      const p = state.products.find((item) => item.id === Number(editBtn.dataset.id));
      if (!p) return;
      document.getElementById('prod-id').value = p.id;
      document.getElementById('prod-name').value = p.name;
      document.getElementById('prod-category').value = p.category;
      document.getElementById('prod-icon').value = p.icon_key || 'box';
      document.getElementById('prod-price').value = p.price;
      document.getElementById('prod-stock').value = p.stock;
      document.getElementById('prod-desc').value = p.description;
      document.getElementById('product-form-title').textContent = `Edit Product #${p.id}`;
      document.getElementById('prod-cancel-edit').classList.remove('hidden');
    } else if (delBtn) {
      try {
        await api(`/api/products/${delBtn.dataset.id}`, { method: 'DELETE' });
        showToast('Product deleted.');
        await Promise.all([loadProducts(), loadAdminDashboard()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('admin-orders-list').addEventListener('change', async (e) => {
    const select = e.target.closest('.admin-order-status');
    if (!select) return;
    try {
      await api(`/api/admin/orders/${select.dataset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: select.value }),
      });
      await loadAdminDashboard();
      showToast(`Order #${select.dataset.id} marked ${select.value}.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  initSplashCursor(document.getElementById('splash-cursor-canvas'));
  initMagneticButtons('.topbar .btn, .nav-tabs .tab-btn', { strength: 0.16 });
  try {
    const { user } = await api('/api/auth/me');
    setUser(user);
  } catch {
    setUser(null);
  }
  await Promise.all([loadProducts(), loadCart()]);
}

init().catch((err) => showToast(err.message, 'error'));
