// Crée (ou recrée) le compte de DÉMONSTRATION demo@ydymef.bj rempli de fausses
// données. Les autres comptes ne sont pas touchés.
//
//   npm run demo
//
// Le mot de passe est tiré au hasard à chaque lancement (ou pris dans
// DEMO_PASSWORD) et écrit dans data/demo-acces.txt, jamais publié.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { openDb, tx } from '../src/db.js';
import { createApp } from '../src/app.js';

export const DEMO_EMAIL = 'demo@ydymef.bj';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || `Demo-${crypto.randomBytes(6).toString('base64url')}`;
const DB_FILE = process.env.DB_FILE || fileURLToPath(new URL('../data/fiscal-benin.db', import.meta.url));
const db = openDb(DB_FILE);

const old = db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL);
if (old) {
  tx(db, () => {
    db.prepare('DELETE FROM invoices WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(old.id);
  });
}

// demoOnSignup remplit le compte au moment de l'inscription.
const app = createApp(db, { demoOnSignup: true });
const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
let cookie = '';
async function api(method, url, body) {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${data && data.error}`);
  return data;
}

try {
  await api('POST', '/api/auth/register', { email: DEMO_EMAIL, name: 'Compte Démo', company: 'YDYMEF SARL (démo)', password: DEMO_PASSWORD });
  const all = await api('GET', '/api/invoices');
  console.log(`Compte de démonstration prêt : ${all.length} factures.`);
  fs.mkdirSync(fileURLToPath(new URL('../data/', import.meta.url)), { recursive: true });
  fs.writeFileSync(fileURLToPath(new URL('../data/demo-acces.txt', import.meta.url)),
    `Compte de démonstration YDYMEF\nE-mail : ${DEMO_EMAIL}\nMot de passe : ${DEMO_PASSWORD}\n`, { mode: 0o600 });
  console.log(`Connexion : ${DEMO_EMAIL} — mot de passe dans data/demo-acces.txt`);
} finally {
  server.close();
}

