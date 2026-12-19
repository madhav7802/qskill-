import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3002);
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../data/ecommerce.sqlite');

const db = createDatabase(DB_PATH);
const server = createApp(db);

server.listen(PORT, () => {
  console.log(`NovaMart E-Commerce running at http://localhost:${PORT}`);
});
