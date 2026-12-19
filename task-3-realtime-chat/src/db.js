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
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      is_group INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (count > 0) return;

  const insertUser = db.prepare(
    'INSERT INTO users (username, display_name, email, password_hash, bio) VALUES (?, ?, ?, ?, ?)'
  );
  const aaravId = insertUser.run('aarav', 'Aarav Mehta', 'aarav@pulsechat.dev', hashPassword('Pulse@123'), 'Full Stack Developer').lastInsertRowid;
  const priyaId = insertUser.run('priya', 'Priya Nair', 'priya@pulsechat.dev', hashPassword('Pulse@123'), 'Product Designer').lastInsertRowid;
  const kabirId = insertUser.run('kabir', 'Kabir Rao', 'kabir@pulsechat.dev', hashPassword('Pulse@123'), 'Backend Engineer').lastInsertRowid;

  const convId = db
    .prepare('INSERT INTO conversations (name, is_group, created_by) VALUES (?, 1, ?)')
    .run('Engineering Lobby', aaravId).lastInsertRowid;

  const addMember = db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)');
  addMember.run(convId, aaravId);
  addMember.run(convId, priyaId);
  addMember.run(convId, kabirId);

  const addMsg = db.prepare('INSERT INTO messages (conversation_id, sender_id, content) VALUES (?, ?, ?)');
  addMsg.run(convId, aaravId, 'Welcome to PulseChat! Feel free to test real-time messaging here.');
  addMsg.run(convId, priyaId, 'Design review starts at 4 PM—drop your updates in this channel.');
}
