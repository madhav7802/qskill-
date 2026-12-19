const state = {
  token: localStorage.getItem('nm_token') || '',
  user: null,
  products: [],
  categories: [],
  cart: { items: [], subtotal: 0, count: 0 },
  view: 'store',
  authMode: 'login',
};

const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

let toastTimer;
function showToast(message, type = 'success') {
  const el = document.getElementById('toast-banner');
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detailText = data.details ? ` (${Object.values(data.details).join(' ')})` : '';
    throw new Error((data.error || 'Request failed') + detailText);
  }
  return data;
}

function setAuth(token, user) {
  state.token = token || '';
  state.user = user || null;
  if (token) localStorage.setItem('nm_token', token);
  else localStorage.removeItem('nm_token');
  renderAuthControls();
}

function renderAuthControls() {
  const container = document.getElementById('auth-controls');
  const adminTab = document.getElementById('admin-tab-btn');
  adminTab.classList.toggle('hidden', state.user?.role !== 'admin');

  if (!state.user) {
    container.innerHTML = `<button type="button" id="open-auth-btn" class="btn btn-primary">Sign In / Register</button>`;
    container.querySelector('#open-auth-btn').addEventListener('click', () => openAuthModal('login'));
  } else {
    container.innerHTML = `
      <span class="muted">${esc(state.user.name)} (${esc(state.user.role)})</span>
      <button type="button" id="logout-btn" class="btn btn-outline btn-sm">Logout</button>
    `;
    container.querySelector('#logout-btn').addEventListener('click', () => {
      setAuth('', null);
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

  renderProducts();
}

function renderProducts() {
  const grid = document.getElementById('products-grid');
  const empty = document.getElementById('products-empty');
  empty.classList.toggle('hidden', state.products.length > 0);

  grid.innerHTML = state.products
    .map(
      (p) => `
      <article class="product-card">
        <div class="product-emoji">${esc(p.image_emoji)}</div>
        <div class="product-head">
          <h3>${esc(p.name)}</h3>
          <span class="pill">${esc(p.category)}</span>
        </div>
        <p class="muted">${esc(p.description)}</p>
        <div class="product-foot">
          <div>
            <div class="price">$${Number(p.price).toFixed(2)}</div>
            <small class="muted">${p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}</small>
          </div>
          <button type="button" class="btn btn-primary btn-sm add-cart-btn" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
            ${p.stock > 0 ? 'Add to Cart' : 'Sold Out'}
          </button>
        </div>
      </article>
    `
    )
    .join('');
}

async function loadCart() {
  if (!state.token) {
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
          <strong>${esc(item.image_emoji)} ${esc(item.name)}</strong>
          <button type="button" class="btn btn-ghost btn-sm remove-cart-btn" data-id="${item.product_id}">Remove</button>
        </div>
        <div class="cart-qty">
          <span class="muted">$${Number(item.price).toFixed(2)} each</span>
          <div style="display:flex;align-items:center;gap:0.4rem;">
            <button type="button" class="btn btn-outline btn-sm qty-btn" data-id="${item.product_id}" data-qty="${item.quantity - 1}">-</button>
            <span>${item.quantity}</span>
            <button type="button" class="btn btn-outline btn-sm qty-btn" data-id="${item.product_id}" data-qty="${item.quantity + 1}">+</button>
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
        <div class="muted">Ship to: ${esc(o.shipping_name)}, ${esc(o.shipping_address)}, ${esc(o.shipping_city)}</div>
        <ul style="padding-left:1.2rem;font-size:0.9rem;">
          ${o.items.map((i) => `<li>${esc(i.product_name)} &times; ${i.quantity} ($${Number(i.unit_price).toFixed(2)})</li>`).join('')}
        </ul>
      </article>
    `
    )
    .join('');
}

async function loadAdminDashboard() {
  if (state.user?.role !== 'admin') return;
  const [{ products }, { orders }] = await Promise.all([api('/api/products'), api('/api/admin/orders')]);

  const prodList = document.getElementById('admin-products-list');
  prodList.innerHTML = products
    .map(
      (p) => `
      <div class="admin-row">
        <div>
          <strong>${esc(p.image_emoji)} ${esc(p.name)}</strong>
          <div class="muted">${esc(p.category)} · $${Number(p.price).toFixed(2)} · Stock: ${p.stock}</div>
        </div>
        <div style="display:flex;gap:0.4rem;">
          <button type="button" class="btn btn-outline btn-sm admin-edit-prod" data-id="${p.id}">Edit</button>
          <button type="button" class="btn btn-danger btn-sm admin-del-prod" data-id="${p.id}">Delete</button>
        </div>
      </div>
    `
    )
    .join('');

  const statuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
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
            <span class="muted">${esc(o.shipping_address)}, ${esc(o.shipping_city)}</span>
            <select class="admin-order-status" data-id="${o.id}" style="width:auto;">
              ${statuses.map((s) => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
        </article>
      `
        )
        .join('')
    : `<p class="empty-msg">No orders placed yet.</p>`;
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
  document.querySelectorAll('[data-auth-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.authMode === mode);
  });
}

function closeAuthModal() {
  document.getElementById('auth-modal').classList.add('hidden');
}

function bindEvents() {
  document.querySelectorAll('.nav-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  ['search-input', 'category-select', 'min-price', 'max-price', 'sort-select'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      loadProducts().catch((e) => showToast(e.message, 'error'));
    });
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
    const btn = e.target.closest('.add-cart-btn');
    if (!btn) return;
    if (!state.user) {
      openAuthModal('login');
      showToast('Sign in to add items to your cart.', 'error');
      return;
    }
    try {
      state.cart = await api('/api/cart', {
        method: 'POST',
        body: JSON.stringify({ product_id: Number(btn.dataset.id), quantity: 1 }),
      });
      renderCart();
      showToast('Added item to cart.');
    } catch (err) {
      showToast(err.message, 'error');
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
        renderCart();
      } else if (remBtn) {
        state.cart = await api(`/api/cart/${remBtn.dataset.id}`, { method: 'DELETE' });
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
    try {
      const { order } = await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          shipping_name: document.getElementById('ship-name').value,
          shipping_address: document.getElementById('ship-address').value,
          shipping_city: document.getElementById('ship-city').value,
        }),
      });
      e.target.reset();
      document.getElementById('cart-drawer').classList.add('hidden');
      await Promise.all([loadCart(), loadProducts()]);
      showToast(`Order #${order.id} placed successfully!`);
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
      }
      const data = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      setAuth(data.token, data.user);
      closeAuthModal();
      await loadCart();
      showToast(`Welcome, ${data.user.name}!`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Admin product form
  const resetProdForm = () => {
    document.getElementById('admin-product-form').reset();
    document.getElementById('prod-id').value = '';
    document.getElementById('prod-emoji').value = '📦';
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
      image_emoji: document.getElementById('prod-emoji').value,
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
      document.getElementById('prod-emoji').value = p.image_emoji;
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
      showToast(`Order #${select.dataset.id} marked ${select.value}.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  if (state.token) {
    try {
      const { user } = await api('/api/auth/me');
      setAuth(state.token, user);
    } catch {
      setAuth('', null);
    }
  } else {
    renderAuthControls();
  }
  await Promise.all([loadProducts(), loadCart()]);
}

init().catch((err) => showToast(err.message, 'error'));
