import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { loadOrCreateSecret } from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3002);
const DATA_DIR = path.resolve(__dirname, '../data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'ecommerce.sqlite');
const SECRET_PATH = path.join(DATA_DIR, '.jwt-secret');

const db = createDatabase(DB_PATH);
const jwtSecret = loadOrCreateSecret(SECRET_PATH);
const server = createApp(db, { jwtSecret });

server.listen(PORT, () => {
  console.log(`NovaMart E-Commerce running at http://localhost:${PORT}`);
});
