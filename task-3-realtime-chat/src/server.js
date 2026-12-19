import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createChatApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3003);
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../data/chat.sqlite');

const db = createDatabase(DB_PATH);
const server = createChatApp(db);

server.listen(PORT, () => {
  console.log(`PulseChat Real-Time App running at http://localhost:${PORT}`);
});
