import { fileURLToPath } from 'node:url';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

// Sur Render (variable RENDER définie), écouter sur toutes les interfaces.
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const DB_FILE = process.env.DB_FILE || fileURLToPath(new URL('./data/fiscal-benin.db', import.meta.url));

const db = openDb(DB_FILE);
const app = createApp(db, {
  allowSignup: process.env.ALLOW_SIGNUP !== 'false',
  secureCookies: process.env.SECURE_COOKIES === 'true',
  // Derrière le proxy HTTPS de Render : faire confiance au premier proxy
  // (adresse IP réelle pour la limitation des tentatives de connexion).
  trustProxy: process.env.TRUST_PROXY ? (Number.isNaN(Number(process.env.TRUST_PROXY)) ? process.env.TRUST_PROXY : Number(process.env.TRUST_PROXY)) : 'loopback',
  // Phase de présentation : chaque nouveau compte reçoit des données de démo.
  // Mettre DEMO_ON_SIGNUP=false pour passer aux vraies données.
  demoOnSignup: process.env.DEMO_ON_SIGNUP !== 'false',
});

app.listen(PORT, HOST, () => {
  console.log(`YDYMEF démarré sur http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (base : ${DB_FILE})`);
  ensureDemoAccount().catch((e) => console.error('Compte de démonstration non créé :', e.message));
});

// Hébergement de démonstration (ex. Render gratuit, sans disque) : la base
// repart de zéro à chaque redémarrage. Si DEMO_EMAIL et DEMO_PASSWORD sont
// définis, on recrée ce compte — rempli de données si DEMO_ON_SIGNUP est actif.
async function ensureDemoAccount() {
  const email = process.env.DEMO_EMAIL, password = process.env.DEMO_PASSWORD;
  if (!email || !password) return;
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email.toLowerCase())) return;
  const res = await fetch(`http://127.0.0.1:${PORT}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify({ email, password, name: 'Compte Démo', company: 'YDYMEF SARL (démo)' }),
  });
  if (!res.ok) throw new Error(`inscription refusée (${res.status})`);
  console.log(`Compte de démonstration ${email} prêt.`);
}
