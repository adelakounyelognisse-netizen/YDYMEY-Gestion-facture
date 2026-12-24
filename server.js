import { fileURLToPath } from 'node:url';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DB_FILE = process.env.DB_FILE || fileURLToPath(new URL('./data/fiscal-benin.db', import.meta.url));

const db = openDb(DB_FILE);
const app = createApp(db, {
  allowSignup: process.env.ALLOW_SIGNUP !== 'false',
  secureCookies: process.env.SECURE_COOKIES === 'true',
});

app.listen(PORT, HOST, () => {
  console.log(`YDYMEF démarré sur http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
