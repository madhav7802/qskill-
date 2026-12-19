import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.js';

export function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      price REAL NOT NULL CHECK (price >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      image_emoji TEXT NOT NULL DEFAULT '📦',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      UNIQUE (user_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      shipping_name TEXT NOT NULL,
      shipping_address TEXT NOT NULL,
      shipping_city TEXT NOT NULL,
      total_amount REAL NOT NULL CHECK (total_amount >= 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'shipped', 'delivered', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0)
    );
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
    );
    insertUser.run('Store Admin', 'admin@novamart.dev', hashPassword('Admin@123'), 'admin');
    insertUser.run('Demo Customer', 'customer@novamart.dev', hashPassword('Customer@123'), 'customer');
  }

  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insertProduct = db.prepare(
      'INSERT INTO products (name, description, category, price, stock, image_emoji) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const seedProducts = [
      ['Mechanical Keyboard Pro', 'Hot-swappable tactile wireless mechanical keyboard with aluminum chassis and RGB backlight.', 'Electronics', 119.99, 25, '⌨️'],
      ['Noise-Canceling Headphones', 'Over-ear ANC wireless headphones with 35-hour battery life and spatial audio support.', 'Electronics', 179.50, 18, '🎧'],
      ['Ergonomic Desk Lamp', 'Stepless dimming LED monitor & desk lamp with adjustable color temperature.', 'Home Office', 49.00, 40, '💡'],
      ['Minimalist Backpack', 'Water-resistant 22L commuter backpack with padded 16-inch laptop compartment.', 'Accessories', 74.95, 30, '🎒'],
      ['Stainless Insulated Flask', 'Double-wall vacuum insulated 750ml bottle keeping drinks cold for 24h.', 'Lifestyle', 28.00, 60, '🧴'],
      ['USB-C 8-in-1 Hub', '4K HDMI, 100W PD pass-through, Gigabit Ethernet, and SD card reader.', 'Electronics', 59.99, 32, '🔌'],
      ['Standing Desk Mat', 'High-density anti-fatigue comfort mat designed for standing workstations.', 'Home Office', 42.50, 22, '🧘'],
      ['Leather Cable Organizer', 'Compact magnetic pouch for keeping chargers, adapters, and SSDs tidy.', 'Accessories', 24.99, 45, '🧳'],
    ];
    for (const p of seedProducts) {
      insertProduct.run(...p);
    }
  }
}
