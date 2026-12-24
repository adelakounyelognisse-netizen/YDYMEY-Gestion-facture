// Crée (ou recrée) un compte de DÉMONSTRATION rempli de fausses données,
// pour voir chaque fonctionnalité du site. Vos vrais comptes ne sont pas touchés.
//
//   npm run demo
//
// L'e-mail est fixe ; le mot de passe est tiré au hasard à chaque lancement
// (ou pris dans DEMO_PASSWORD) et écrit dans data/demo-acces.txt, qui n'est
// jamais publié (data/ est exclu de git).
export const DEMO_EMAIL = 'demo@ydymef.bj';

import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import crypto from 'node:crypto';

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || `Demo-${crypto.randomBytes(6).toString('base64url')}`;
import { openDb, tx } from '../src/db.js';
import { createApp } from '../src/app.js';
import { todayISO, addDays, addMonths } from '../src/calc.js';

const DB_FILE = process.env.DB_FILE || fileURLToPath(new URL('../data/fiscal-benin.db', import.meta.url));
const db = openDb(DB_FILE);

// 1. Supprimer l'ancien compte de démonstration (et seulement lui).
const old = db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL);
if (old) {
  tx(db, () => {
    db.prepare('DELETE FROM invoices WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(old.id);
  });
}

// 2. Passer par l'API réelle, pour que toutes les règles métier s'appliquent.
const app = createApp(db);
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

const today = todayISO();
const d = (n) => addDays(today, n); // date relative à aujourd'hui
const L = (description, qty, unit_price, tva_rate = 18) => ({ description, qty, unit_price, tva_rate });

try {
  await api('POST', '/api/auth/register', { email: DEMO_EMAIL, name: 'Compte Démo', company: 'YDYMEF SARL (démo)', password: DEMO_PASSWORD });
  await api('PUT', '/api/settings', {
    company: { ifu: '0202212345678', rccm: 'RB/COT/24 A 12345', address: 'Lot 214, Akpakpa', city: 'Cotonou', phone: '+229 01 97 00 00 00', email: 'contact@ydymef.bj' },
    invoicing: { footer: 'Paiement par virement (BOA Bénin) ou Mobile Money au +229 01 97 00 00 00. Merci de votre confiance.' },
  });

  const C = {};
  for (const [k, c] of Object.entries({
    sogea: { name: 'SOGEA Bénin', city: 'Cotonou', ifu: '3200000000000', phone: '+229 21 30 00 00', email: 'achats@sogea.bj' },
    ambassade: { name: 'Ambassade du Canada', city: 'Cotonou', phone: '+229 21 31 00 00' },
    ong: { name: 'ONG Santé Pour Tous', city: 'Parakou', ifu: '3201900011122' },
    hotel: { name: 'Hôtel du Port', city: 'Cotonou', ifu: '3201811112222' },
    ecole: { name: 'École Les Palmiers', city: 'Abomey-Calavi' },
    cabinet: { name: 'Cabinet ABC Conseil', city: 'Porto-Novo' },
    marche: { name: 'Coopérative du marché Dantokpa', city: 'Cotonou' },
  })) C[k] = (await api('POST', '/api/clients', c)).id;

  const issue = (o) => api('POST', '/api/invoices', { ...o, issue: true });
  const pay = (inv, date, amount, method = 'Virement') => api('POST', `/api/invoices/${inv.id}/payments`, { date, amount, method });

  // --- Historique sur 12 mois (payé, déclaré) pour les graphiques
  const history = [
    ['sogea', 'B', 'BTP', [L('Terrassement parcelle', 1, 850000)]],
    ['hotel', 'B', 'Restauration', [L('Buffet séminaire, 80 couverts', 80, 4500)]],
    ['ambassade', 'D', 'Fourniture de bureau', [L('Mobilier de bureau', 8, 85000)]],
    ['ecole', 'A', 'Fourniture de bureau', [L('Formation comptable (enseignement)', 12, 15000)]],
    ['sogea', 'B', 'BTP', [L('Coulage dalle', 1, 1200000)]],
    ['ong', 'D', 'Restauration', [L('Pauses-café, 3 jours', 120, 2500)]],
    ['cabinet', 'B', 'Fourniture de bureau', [L('Ramettes et classeurs', 60, 3500)]],
    ['hotel', 'B', 'Restauration', [L('Dîner de gala', 60, 9000)]],
    ['sogea', 'B', 'BTP', [L('Carrelage', 10, 25000), L("Main d'œuvre", 6, 25000)]],
    ['marche', 'A', 'Restauration', [L('Maïs (produit vivrier)', 40, 12000), L('Tomates (produit vivrier)', 30, 8000)]],
  ];
  const histInv = [];
  for (let k = 0; k < history.length; k++) {
    const [cl, regime, activity, lines] = history[k];
    const date = `${addMonths(today.slice(0, 7), -(11 - k))}-0${(k % 8) + 2}`;
    const inv = await issue({ client_id: C[cl], regime, activity, issue_date: date, due_date: addDays(date, 15), lines });
    await pay(inv, addDays(date, 10), inv.amount_due, k % 3 ? 'Virement' : 'Mobile Money');
    histInv.push(inv);
  }

  // --- Régime D : chaque étape du suivi MP
  const mpObtained = histInv[2]; // payé il y a ~9 mois → déposé puis obtenu
  await api('PUT', `/api/invoices/${mpObtained.id}/mp`, { status: 'deposited', deposited_at: addDays(mpObtained.issue_date, 30), reference: 'MFRE-2026-0141' });
  await api('PUT', `/api/invoices/${mpObtained.id}/mp`, { status: 'obtained', obtained_at: addDays(mpObtained.issue_date, 52) });
  // histInv[5] (ONG, payé il y a ~6 mois) reste "à déposer" → délai MP dépassé ou imminent
  const mpDeposited = await issue({ client_id: C.ambassade, regime: 'D', activity: 'BTP', issue_date: d(-75), due_date: d(-60), lines: [L('Réfection toiture chancellerie', 1, 950000)] });
  await pay(mpDeposited, d(-62), mpDeposited.amount_due);
  await api('PUT', `/api/invoices/${mpDeposited.id}/mp`, { status: 'deposited', deposited_at: d(-20), reference: 'MFRE-2026-0388' });
  const mpUrgent = await issue({ client_id: C.ong, regime: 'D', activity: 'Fourniture de bureau', issue_date: addDays(today, -175 - 20), due_date: addDays(today, -175 - 5), lines: [L('Kits informatiques', 10, 60000)] });
  await pay(mpUrgent, d(-165), mpUrgent.amount_due); // délai à J-15 environ
  const mpWaiting = await issue({ client_id: C.ambassade, regime: 'D', activity: 'Restauration', issue_date: d(-6), due_date: d(24), lines: [L('Réception fête nationale, 150 couverts', 150, 7000)] });

  // --- Mois précédent : factures B et A à déclarer (échéance AIB laissée en retard)
  const prevB = await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: `${addMonths(today.slice(0, 7), -1)}-12`, due_date: `${addMonths(today.slice(0, 7), -1)}-27`, lines: [L('Pose de pavés', 120, 6500)], aib_rate: 1 });
  await pay(prevB, `${addMonths(today.slice(0, 7), -1)}-25`, prevB.amount_due);
  await issue({ client_id: C.marche, regime: 'A', activity: 'Restauration', issue_date: `${addMonths(today.slice(0, 7), -1)}-18`, due_date: d(10), lines: [L('Maïs (produit vivrier)', 25, 12000)] });

  // --- Mois en cours : tous les statuts de paiement
  const paid = await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: d(-20), due_date: d(-5), lines: [L('Coulage dalle', 1, 780000)], aib_rate: 1 });
  await pay(paid, d(-8), paid.amount_due);
  const partial = await issue({ client_id: C.hotel, regime: 'B', activity: 'Restauration', issue_date: d(-9), due_date: d(21), lines: [L('Buffet de fin d’année', 120, 6000)] });
  await pay(partial, d(-2), 300000, 'Mobile Money');
  await issue({ client_id: C.cabinet, regime: 'B', activity: 'Fourniture de bureau', issue_date: d(-3), due_date: d(27), lines: [L('Fauteuils ergonomiques', 4, 65000), L('Lampes de bureau', 4, 18000)] });
  await issue({ client_id: C.ecole, regime: 'A', activity: 'Fourniture de bureau', issue_date: d(-12), due_date: d(3), lines: [L('Cours de soutien (enseignement)', 10, 15000)] });

  // --- Retards de paiement (ancienneté des créances)
  await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: d(-55), due_date: d(-40), lines: [L('Façade', 1, 640000)] });
  await issue({ client_id: C.cabinet, regime: 'B', activity: 'Fourniture de bureau', issue_date: d(-110), due_date: d(-95), lines: [L('Cartouches d’encre', 25, 9500)] });

  // --- Annulée et brouillon
  const cancelled = await issue({ client_id: C.hotel, regime: 'B', activity: 'Restauration', issue_date: d(-15), due_date: d(0), lines: [L('Cocktail (annulé par le client)', 50, 3000)] });
  await api('POST', `/api/invoices/${cancelled.id}/cancel`);
  await api('POST', '/api/invoices', { client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: today, lines: [L('Peinture extérieure (devis en cours)', 1, 150000)] });

  // --- Déclarations : périodes anciennes faites, mois précédent laissé en retard
  const obligations = await api('GET', '/api/obligations');
  const deadlines = await api('GET', '/api/deadlines?back=12&ahead=1');
  const prevPeriod = addMonths(today.slice(0, 7), -1);
  for (const dl of deadlines) {
    if (dl.period < prevPeriod) {
      await api('POST', '/api/declarations', { obligation_id: dl.obligation_id, period: dl.period, done_at: addDays(dl.date, -2) });
    }
  }
  // Mois précédent : TVA faite, AIB pas encore → une échéance en retard visible
  const tva = obligations.find((o) => o.name.includes('TVA'));
  if (prevPeriod >= deadlines[0]?.period) await api('POST', '/api/declarations', { obligation_id: tva.id, period: prevPeriod, done_at: addDays(`${today.slice(0, 7)}-10`, -1) });

  const all = await api('GET', '/api/invoices');
  console.log(`Compte de démonstration prêt : ${all.length} factures, ${Object.keys(C).length} clients.`);
  const accessFile = fileURLToPath(new URL('../data/demo-acces.txt', import.meta.url));
  fs.mkdirSync(fileURLToPath(new URL('../data/', import.meta.url)), { recursive: true });
  fs.writeFileSync(accessFile, `Compte de démonstration YDYMEF\nE-mail : ${DEMO_EMAIL}\nMot de passe : ${DEMO_PASSWORD}\n`, { mode: 0o600 });
  console.log(`Connexion : ${DEMO_EMAIL} — mot de passe dans data/demo-acces.txt`);
  void mpWaiting; void mpUrgent;
} finally {
  server.close();
}
