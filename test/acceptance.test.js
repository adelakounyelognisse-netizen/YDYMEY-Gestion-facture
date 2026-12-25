// Recette fonctionnelle : chaque bloc vérifie une fonctionnalité demandée.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { todayISO, addDays, addMonths } from '../src/calc.js';

let server, base, cookie = '';
const today = todayISO();
const year = today.slice(0, 4);

async function api(method, url, body, { raw = false } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  if (raw) return res;
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}
const line = (description, qty, unit_price, tva_rate = 18) => ({ description, qty, unit_price, tva_rate });

before(async () => {
  const app = createApp(openDb(':memory:'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

let clientId, otherClientId;

test('1. Comptes : inscription, connexion, erreurs, déconnexion, mot de passe', async () => {
  let r = await api('POST', '/api/auth/register', { email: 'x', name: 'A', password: 'motdepasse1' });
  assert.equal(r.status, 400, 'e-mail invalide refusé');
  r = await api('POST', '/api/auth/register', { email: 'a@ydymef.bj', name: 'A', password: 'court' });
  assert.equal(r.status, 400, 'mot de passe trop court refusé');
  r = await api('POST', '/api/auth/register', { email: 'a@ydymef.bj', name: 'Awa', company: 'YDYMEF SARL', password: 'motdepasse1' });
  assert.equal(r.status, 201);
  r = await api('POST', '/api/auth/register', { email: 'A@ydymef.bj', name: 'Awa', password: 'motdepasse1' });
  assert.equal(r.status, 409, 'e-mail déjà utilisé (insensible à la casse)');
  await api('POST', '/api/auth/logout');
  r = await api('GET', '/api/clients');
  assert.equal(r.status, 401, 'déconnecté');
  r = await api('POST', '/api/auth/login', { email: 'a@ydymef.bj', password: 'mauvais' });
  assert.equal(r.status, 401);
  r = await api('POST', '/api/auth/login', { email: 'a@ydymef.bj', password: 'motdepasse1', remember: true });
  assert.equal(r.status, 200);
  r = await api('PUT', '/api/account/password', { current: 'faux', next: 'nouveaumdp1' });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/account/password', { current: 'motdepasse1', next: 'nouveaumdp1' });
  assert.equal(r.status, 200);
});

test('2. Paramètres : entreprise, facturation, régime par défaut', async () => {
  let r = await api('GET', '/api/settings');
  assert.equal(r.data.company.name, 'YDYMEF SARL');
  assert.equal(r.data.invoicing.default_regime, 'B');
  r = await api('PUT', '/api/settings', { company: { ifu: '0202212345678', rccm: 'RB/COT/24 A 1' }, invoicing: { default_regime: 'D', payment_days: 30 } });
  assert.equal(r.status, 200);
  assert.equal(r.data.invoicing.default_regime, 'D');
  r = await api('PUT', '/api/settings', { invoicing: { default_regime: 'Z' } });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/settings', { invoicing: { prefix: 'f@c' } });
  assert.equal(r.status, 400);
});

test('3. Clients : création, modification, suppression protégée', async () => {
  let r = await api('POST', '/api/clients', { name: '' });
  assert.equal(r.status, 400);
  r = await api('POST', '/api/clients', { name: 'SOGEA Bénin', ifu: '3200000000000', city: 'Cotonou' });
  clientId = r.data.id;
  r = await api('POST', '/api/clients', { name: 'Ambassade X', city: 'Cotonou' });
  otherClientId = r.data.id;
  r = await api('PUT', `/api/clients/${clientId}`, { name: 'SOGEA Bénin SA', ifu: '3200000000000' });
  assert.equal(r.data.name, 'SOGEA Bénin SA');
});

test('4. Factures : brouillon sans numéro, numérotation continue, annulation', async () => {
  let r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', issue_date: today, lines: [line('Brouillon', 1, 1000)] });
  assert.equal(r.data.number, null);
  const draftId = r.data.id;
  r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', activity: 'BTP', issue_date: today, lines: [line('Dalle', 1, 100000)], issue: true });
  assert.equal(r.data.number, `FAC-${year}-0001`);
  const first = r.data.id;
  r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', issue_date: today, lines: [line('Annulée', 1, 5000)], issue: true });
  assert.equal(r.data.number, `FAC-${year}-0002`);
  r = await api('POST', `/api/invoices/${r.data.id}/cancel`);
  assert.equal(r.data.status, 'cancelled');
  r = await api('PUT', `/api/invoices/${draftId}`, { client_id: clientId, regime: 'B', issue_date: today, lines: [line('Brouillon', 1, 1000)], issue: true });
  assert.equal(r.data.number, `FAC-${year}-0003`, 'le numéro annulé reste réservé');
  r = await api('DELETE', `/api/invoices/${first}`);
  assert.equal(r.status, 409, 'une facture validée ne se supprime pas');
  r = await api('POST', '/api/invoices', { client_id: clientId, issue_date: today, lines: [], issue: true });
  assert.equal(r.status, 400, 'validation sans ligne refusée');
  r = await api('DELETE', `/api/clients/${clientId}`);
  assert.equal(r.status, 409, 'client avec factures non supprimable');
});

test('5. Régimes A / B / D : TVA et montant payé par le client', async () => {
  const L = [line('Prestation', 2, 50000, 18)];
  let r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', issue_date: today, lines: L, issue: true });
  assert.deepEqual([r.data.subtotal, r.data.tva_total, r.data.total, r.data.amount_due], [100000, 18000, 118000, 118000]);
  r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'A', issue_date: today, lines: L, issue: true });
  assert.deepEqual([r.data.tva_total, r.data.total, r.data.amount_due], [0, 100000, 100000]);
  r = await api('POST', '/api/invoices', { client_id: otherClientId, regime: 'D', issue_date: today, aib_rate: 1, lines: L, issue: true });
  assert.deepEqual([r.data.tva_total, r.data.aib_total, r.data.total, r.data.amount_due], [18000, 1000, 119000, 101000]);
});

test('6. Paiements, statuts et retard', async () => {
  const past = addDays(today, -40);
  let r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', issue_date: past, due_date: addDays(past, 10), lines: [line('Ancienne', 1, 100000)], issue: true });
  const id = r.data.id;
  assert.equal(r.data.display_status, 'late');
  r = await api('POST', `/api/invoices/${id}/payments`, { date: today, amount: 999999 });
  assert.equal(r.status, 400, 'trop-perçu refusé');
  r = await api('POST', `/api/invoices/${id}/payments`, { date: today, amount: 18000 });
  assert.equal(r.data.remaining, 100000);
  r = await api('POST', `/api/invoices/${id}/payments`, { date: today, amount: 100000 });
  assert.equal(r.data.display_status, 'paid');
  r = await api('DELETE', `/api/payments/${r.data.payments[1].id}`);
  assert.equal(r.data.remaining, 100000, 'suppression de paiement recalculée');
});

test('7. Régime D : suivi MP, délai de 6 mois, étapes', async () => {
  let r = await api('POST', '/api/invoices', { client_id: otherClientId, regime: 'D', issue_date: today, lines: [line('Mobilier', 1, 200000)], issue: true });
  const id = r.data.id;
  assert.equal(r.data.mp_state, 'awaiting_payment');
  r = await api('POST', `/api/invoices/${id}/payments`, { date: today, amount: 200000 });
  assert.equal(r.data.mp_state, 'to_file');
  assert.equal(r.data.mp_deadline.slice(0, 7), addMonths(today.slice(0, 7), 6), 'délai = paiement + 6 mois');
  assert.ok(r.data.mp_days_left >= 178 && r.data.mp_days_left <= 184);
  r = await api('GET', '/api/mp-followups');
  assert.ok(r.data.some((i) => i.id === id));
  r = await api('PUT', `/api/invoices/${id}/mp`, { status: 'obtained', obtained_at: today });
  assert.equal(r.status, 400, 'obtention impossible sans date de dépôt');
  r = await api('PUT', `/api/invoices/${id}/mp`, { status: 'deposited', deposited_at: today, reference: 'MFRE-1' });
  assert.equal(r.data.mp_state, 'deposited');
  r = await api('PUT', `/api/invoices/${id}/mp`, { status: 'obtained', obtained_at: today });
  assert.equal(r.data.mp_state, 'obtained');
  r = await api('GET', '/api/mp-followups');
  assert.ok(!r.data.some((i) => i.id === id), 'sort du suivi une fois le crédit obtenu');
  r = await api('PUT', `/api/invoices/${(await api('POST', '/api/invoices', { client_id: clientId, regime: 'B', issue_date: today, lines: [line('x', 1, 1)], issue: true })).data.id}/mp`, { status: 'deposited', deposited_at: today });
  assert.equal(r.status, 409, 'suivi MP réservé au régime D');
});

test('8. Échéances : périodes, détail par régime, déclaration et verrouillage', async () => {
  let r = await api('GET', '/api/deadlines');
  const cur = r.data.find((d) => d.period === today.slice(0, 7) && d.name.includes('TVA'));
  assert.ok(cur, 'échéance TVA de la période courante');
  assert.ok(cur.count_b > 0 && cur.count_d > 0 && cur.count_a > 0);
  assert.ok(cur.tva_d > 0 && cur.ht_exonere > 0);
  r = await api('POST', '/api/declarations', { obligation_id: cur.obligation_id, period: cur.period });
  assert.equal(r.status, 201);
  const any = (await api('GET', `/api/invoices?from=${today.slice(0, 7)}-01&to=${today}`)).data.find((i) => i.status === 'issued');
  r = await api('PUT', `/api/invoices/${any.id}`, { client_id: clientId, issue_date: today, lines: [line('x', 1, 1)] });
  assert.equal(r.status, 409, 'facture déclarée verrouillée');
  const d = (await api('GET', '/api/deadlines')).data.find((x) => x.obligation_id === cur.obligation_id && x.period === cur.period);
  await api('DELETE', `/api/declarations/${d.declaration_id}`);
  r = await api('GET', `/api/invoices/${any.id}`);
  assert.equal(r.data.declared_at, null, 'déverrouillée après réouverture');
});

test('9. Tableau de bord : périodes synchronisées et cohérentes', async () => {
  const m = (await api('GET', '/api/dashboard?period=month')).data;
  const q = (await api('GET', '/api/dashboard?period=quarter')).data;
  const y = (await api('GET', '/api/dashboard?period=year')).data;
  for (const d of [m, q, y]) {
    const sumRegimes = d.regimes.reduce((s, r) => s + r.ttc, 0);
    const sumActs = d.by_activity.reduce((s, a) => s + a.total, 0);
    assert.equal(sumRegimes, d.kpi.billed, `${d.period.kind} : régimes = facturé`);
    assert.equal(sumActs, d.kpi.billed, `${d.period.kind} : activités = facturé`);
    assert.equal(d.series.length, 12);
    assert.equal(d.aging.reduce((s, b) => s + b.amount, 0), d.outstanding.amount, 'ancienneté = reste à encaisser');
  }
  assert.ok(y.kpi.billed >= q.kpi.billed && q.kpi.billed >= m.kpi.billed);
  assert.equal(y.series.filter((s) => s.in_range).length, Number(today.slice(5, 7)));
  assert.ok(m.aging.find((b) => b.key === 'd30').amount > 0, 'facture en retard dans la tranche 1-30 j');
});

test('10. Exports CSV et sauvegarde', async () => {
  let res = await api('GET', `/api/export/invoices.csv?from=${year}-01-01&to=${year}-12-31`, null, { raw: true });
  const csv = await res.text();
  assert.match(csv.split('\r\n')[0], /Régime;Client;IFU client;.*Net à payer client.*Suivi MP/);
  assert.match(csv, /;D;Ambassade X;/);
  res = await api('GET', '/api/export/lines.csv', null, { raw: true });
  assert.equal(res.status, 200);
  const b = (await api('GET', '/api/export/backup.json')).data;
  assert.ok(b.invoices.length >= 8 && b.clients.length === 2 && b.settings.company.ifu === '0202212345678');
});

test('11. Mode présentation : données de démo à l’inscription, puis effacement', async () => {
  const app2 = createApp(openDb(':memory:'), { demoOnSignup: true });
  const srv = await new Promise((r) => { const s = app2.listen(0, '127.0.0.1', () => r(s)); });
  const b2 = `http://127.0.0.1:${srv.address().port}`;
  let ck = '';
  const call = async (method, url, body) => {
    const res = await fetch(b2 + url, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Cookie: ck }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) ck = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    let r = await call('POST', '/api/auth/register', { email: 'client@exemple.bj', name: 'Client', company: 'Présentation SARL', password: 'motdepasse9' });
    assert.equal(r.status, 201);
    assert.equal(r.data.user.demo_data, 1);
    const inv = (await call('GET', '/api/invoices')).data;
    assert.ok(inv.length >= 20, 'factures de démo créées');
    for (const reg of ['A', 'B', 'D']) assert.ok(inv.some((i) => i.regime === reg), `régime ${reg} présent`);
    for (const st of ['paid', 'partial', 'late', 'unpaid', 'cancelled', 'draft']) assert.ok(inv.some((i) => i.display_status === st), `statut ${st} présent`);
    assert.ok(inv.some((i) => i.mp_state === 'deposited') && inv.some((i) => i.mp_state === 'to_file'));
    assert.equal((await call('GET', '/api/settings')).data.company.name, 'Présentation SARL', 'nom saisi conservé');
    r = await call('POST', '/api/clients', { name: 'Client ajouté pendant la démo' });
    assert.equal(r.status, 201, 'on peut simuler librement');
    r = await call('POST', '/api/account/clear-data', {});
    assert.equal(r.status, 400, 'confirmation exigée');
    r = await call('POST', '/api/account/clear-data', { confirm: 'EFFACER' });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/invoices')).data.length, 0);
    assert.equal((await call('GET', '/api/clients')).data.length, 0);
    assert.equal((await call('GET', '/api/auth/me')).data.user.demo_data, 0);
    r = await call('POST', '/api/invoices', { client_id: (await call('POST', '/api/clients', { name: 'Vrai client' })).data.id, issue_date: today, lines: [line('Vraie prestation', 1, 1000)], issue: true });
    assert.equal(r.data.number, `FAC-${year}-0001`, 'la numérotation repart à 1');
  } finally { srv.close(); }
});
