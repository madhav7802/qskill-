const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

export function validateRegister(body) {
  const errors = {};
  const name = String(body?.name ?? '').trim();
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');

  if (name.length < 2) errors.name = 'Name must be at least 2 characters.';
  if (!EMAIL_RE.test(email)) errors.email = 'Valid email is required.';
  if (password.length < 6) errors.password = 'Password must be at least 6 characters.';

  return { valid: Object.keys(errors).length === 0, errors, data: { name, email, password } };
}

export function validateLogin(body) {
  const errors = {};
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');

  if (!EMAIL_RE.test(email)) errors.email = 'Valid email is required.';
  if (!password) errors.password = 'Password is required.';

  return { valid: Object.keys(errors).length === 0, errors, data: { email, password } };
}

export function validateProduct(body) {
  const errors = {};
  const name = String(body?.name ?? '').trim();
  const description = String(body?.description ?? '').trim();
  const category = String(body?.category ?? '').trim();
  const price = Number(body?.price);
  const stock = Number(body?.stock);
  const image_emoji = String(body?.image_emoji ?? '📦').trim() || '📦';

  if (name.length < 2) errors.name = 'Product name must be at least 2 characters.';
  if (description.length < 10) errors.description = 'Description must be at least 10 characters.';
  if (category.length < 2) errors.category = 'Category is required.';
  if (!Number.isFinite(price) || price < 0) errors.price = 'Price must be a non-negative number.';
  if (!Number.isInteger(stock) || stock < 0) errors.stock = 'Stock must be a non-negative integer.';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { name, description, category, price: Math.round(price * 100) / 100, stock, image_emoji },
  };
}

export function validateOrder(body) {
  const errors = {};
  const shipping_name = String(body?.shipping_name ?? '').trim();
  const shipping_address = String(body?.shipping_address ?? '').trim();
  const shipping_city = String(body?.shipping_city ?? '').trim();

  if (shipping_name.length < 2) errors.shipping_name = 'Recipient name is required.';
  if (shipping_address.length < 5) errors.shipping_address = 'Full street address is required.';
  if (shipping_city.length < 2) errors.shipping_city = 'City is required.';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { shipping_name, shipping_address, shipping_city },
  };
}
