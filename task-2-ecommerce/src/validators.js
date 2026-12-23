const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const ORDER_STATUSES = ['awaiting_payment', 'paid', 'pending', 'processing', 'shipped', 'delivered', 'cancelled'];
export const PRODUCT_ICONS = ['keyboard', 'headphones', 'lamp', 'backpack', 'bottle', 'hub', 'mat', 'pouch', 'box'];

export function validateRegister(body) {
  const errors = {};
  const name = String(body?.name ?? '').trim();
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');

  if (name.length < 2 || name.length > 80) errors.name = 'Name must be between 2 and 80 characters.';
  if (!EMAIL_RE.test(email) || email.length > 160) errors.email = 'Valid email is required.';
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    errors.password = 'Password must be at least 8 characters and include letters and numbers.';
  }

  return { valid: Object.keys(errors).length === 0, errors, data: { name, email, password } };
}

export function validateLogin(body) {
  const errors = {};
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  const totpCode = body?.totp_code !== undefined ? String(body.totp_code).trim() : '';

  if (!EMAIL_RE.test(email)) errors.email = 'Valid email is required.';
  if (!password) errors.password = 'Password is required.';

  return { valid: Object.keys(errors).length === 0, errors, data: { email, password, totpCode } };
}

export function validateProduct(body) {
  const errors = {};
  const name = String(body?.name ?? '').trim();
  const description = String(body?.description ?? '').trim();
  const category = String(body?.category ?? '').trim();
  const price = Number(body?.price);
  const stock = Number(body?.stock);
  const rawIcon = String(body?.icon_key ?? 'box').trim().toLowerCase();
  const icon_key = PRODUCT_ICONS.includes(rawIcon) ? rawIcon : 'box';

  if (name.length < 2 || name.length > 100) errors.name = 'Product name must be 2–100 characters.';
  if (description.length < 10 || description.length > 600) errors.description = 'Description must be 10–600 characters.';
  if (category.length < 2 || category.length > 50) errors.category = 'Category must be 2–50 characters.';
  if (!Number.isFinite(price) || price < 0 || price > 1_000_000) errors.price = 'Price must be between 0 and 1,000,000.';
  if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) errors.stock = 'Stock must be a non-negative integer.';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { name, description, category, price: Math.round(price * 100) / 100, stock, icon_key },
  };
}

export function validateOrder(body) {
  const errors = {};
  const shipping_name = String(body?.shipping_name ?? '').trim();
  const shipping_address = String(body?.shipping_address ?? '').trim();
  const shipping_city = String(body?.shipping_city ?? '').trim();

  if (shipping_name.length < 2 || shipping_name.length > 100) errors.shipping_name = 'Recipient name is required (2–100 chars).';
  if (shipping_address.length < 5 || shipping_address.length > 200) errors.shipping_address = 'Full street address is required (5–200 chars).';
  if (shipping_city.length < 2 || shipping_city.length > 100) errors.shipping_city = 'City & postal code is required.';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { shipping_name, shipping_address, shipping_city },
  };
}
