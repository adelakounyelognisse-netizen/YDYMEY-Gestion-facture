import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { computeInvoice, buildDeadlines, todayISO, addMonths } from '../src/calc.js';

let server, base, cookie = '';

async function api(method, url, body, { raw = false, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Cookie: cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  if (raw) return res;
  const data = await res.json();
  return { status: res.status, data };
}

before(async () => {
  const app = createApp(openDb(':memory:'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('computeInvoice rounds per line and adds AIB on HT', () => {
  const r = computeInvoice([
    { qty: 10, unit_price: 25000, tva_rate: 18 },
    { qty: 1, unit_price: 50000, tva_rate: 18 },
  ], 1);
  assert.equal(r.subtotal, 300000);
  assert.equal(r.tva_total, 54000);
  assert.equal(r.aib_total, 3000);
  assert.equal(r.total, 357000);
});

test('buildDeadlines: deadline of month M covers period M-1', () => {
  const list = buildDeadlines([{ id: 1, name: 'TVA', day: 10, remind_days: '3,1,0', uses_invoices: 1 }], [],
    { fromPeriod: '2026-11', toPeriod: '2026-12', today: '2026-12-24' });
  assert.deepEqual(list.map((d) => [d.period, d.date, d.status]), [['2026-11', '2026-12-10', 'late'], ['2026-12', '2027-01-10', 'todo']]);
  assert.equal(list[1].days_left, 17);
});

test('rejects API writes without the CSRF header', async () => {
  const res = await api('POST', '/api/auth/register', { email: 'x@y.bj' }, { raw: true, headers: { 'X-Requested-With': '' } });
  assert.equal(res.status, 403);
});

test('requires login', async () => {
  const r = await api('GET', '/api/clients');
  assert.equal(r.status, 401);
});

test('full flow: register, client, invoice, payment, declaration, export', async () => {
  let r = await api('POST', '/api/auth/register', { email: 'awa@exemple.bj', name: 'Awa', company: 'Awa BTP', password: 'motdepasse1' });
  assert.equal(r.status, 201);

  r = await api('POST', '/api/clients', { name: 'SOGEA Bénin', city: 'Cotonou', ifu: '3200000000000' });
  assert.equal(r.status, 201);
  const clientId = r.data.id;

  // Validation: issuing without lines fails
  r = await api('POST', '/api/invoices', { client_id: clientId, issue_date: todayISO(), lines: [], issue: true });
  assert.equal(r.status, 400);

  // Draft gets no number
  r = await api('POST', '/api/invoices', { client_id: clientId, issue_date: todayISO(), lines: [{ description: 'Test', qty: 1, unit_price: 1000, tva_rate: 18 }] });
  assert.equal(r.status, 201);
  assert.equal(r.data.number, null);
  assert.equal(r.data.display_status, 'draft');
  const draftId = r.data.id;

  // Issue an invoice: gets sequential number
  const year = todayISO().slice(0, 4);
  r = await api('POST', '/api/invoices', {
    client_id: clientId, activity: 'BTP', issue_date: todayISO(), aib_rate: 0,
    lines: [{ description: 'Carrelage', qty: 10, unit_price: 25000, tva_rate: 18 }, { description: 'Main d’œuvre', qty: 1, unit_price: 50000, tva_rate: 18 }],
    issue: true,
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.number, `FAC-${year}-0001`);
  assert.equal(r.data.total, 354000);
  const invId = r.data.id;

  // Issuing the draft takes the next number
  r = await api('PUT', `/api/invoices/${draftId}`, { client_id: clientId, issue_date: todayISO(), lines: [{ description: 'Test', qty: 1, unit_price: 1000, tva_rate: 18 }], issue: true });
  assert.equal(r.data.number, `FAC-${year}-0002`);

  // Issued invoices cannot be deleted
  r = await api('DELETE', `/api/invoices/${invId}`);
  assert.equal(r.status, 409);

  // Payments
  r = await api('POST', `/api/invoices/${invId}/payments`, { date: todayISO(), amount: 400000 });
  assert.equal(r.status, 400, 'overpayment refused');
  r = await api('POST', `/api/invoices/${invId}/payments`, { date: todayISO(), amount: 100000, method: 'Mobile Money' });
  assert.equal(r.data.display_status, 'partial');
  assert.equal(r.data.remaining, 254000);

  // Dashboard
  r = await api('GET', '/api/dashboard');
  assert.equal(r.data.month.billed, 354000 + 1180);
  assert.equal(r.data.collected.amount, 100000);

  // Declaration locks invoices of the period (declare the current period, which is allowed)
  const period = todayISO().slice(0, 7);
  const obligations = (await api('GET', '/api/obligations')).data;
  const tva = obligations.find((o) => o.name.includes('TVA'));
  r = await api('POST', '/api/declarations', { obligation_id: tva.id, period });
  assert.equal(r.status, 201);
  r = await api('PUT', `/api/invoices/${invId}`, { client_id: clientId, issue_date: todayISO(), lines: [{ description: 'x', qty: 1, unit_price: 1, tva_rate: 0 }] });
  assert.equal(r.status, 409);

  // Undo declaration unlocks
  const deadlines = (await api('GET', '/api/deadlines')).data;
  const d = deadlines.find((x) => x.obligation_id === tva.id && x.period === period);
  assert.equal(d.status, 'done');
  assert.equal(d.invoice_count, 2);
  r = await api('DELETE', `/api/declarations/${d.declaration_id}`);
  assert.equal(r.status, 200);
  r = await api('GET', `/api/invoices/${invId}`);
  assert.equal(r.data.declared_at, null);

  // Future period cannot be declared
  r = await api('POST', '/api/declarations', { obligation_id: tva.id, period: addMonths(period, 1) });
  assert.equal(r.status, 400);

  // CSV export
  const res = await api('GET', '/api/export/invoices.csv', null, { raw: true });
  const text = await res.text();
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.match(text, new RegExp(`FAC-${year}-0001;[^;]*;[^;]*;B;SOGEA Bénin;3200000000000;BTP;300000;54000;0;354000;354000;100000;254000;Partielle`));

  // Client with invoices cannot be deleted
  r = await api('DELETE', `/api/clients/${clientId}`);
  assert.equal(r.status, 409);
});

test('regimes: A is VAT-free, D shows VAT but the client pays HT, then MP follow-up', async () => {
  const clientId = (await api('POST', '/api/clients', { name: 'Ambassade X' })).data.id;
  const lines = [{ description: 'Prestation', qty: 1, unit_price: 100000, tva_rate: 18 }];
  let r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'A', issue_date: '2026-11-02', lines, issue: true });
  assert.equal(r.data.tva_total, 0);
  assert.equal(r.data.total, 100000);
  assert.equal(r.data.amount_due, 100000);
  assert.equal(r.data.lines[0].tva_rate, 0);

  r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'D', issue_date: '2026-11-02', lines, issue: true });
  const d = r.data;
  assert.equal(d.tva_total, 18000);
  assert.equal(d.total, 118000);
  assert.equal(d.amount_due, 100000, 'client pays HT only');
  assert.equal(d.mp_state, 'awaiting_payment');
  r = await api('POST', `/api/invoices/${d.id}/payments`, { date: '2026-11-20', amount: 118000 });
  assert.equal(r.status, 400, 'cannot collect the VAT from the client');
  r = await api('POST', `/api/invoices/${d.id}/payments`, { date: '2026-11-20', amount: 100000 });
  assert.equal(r.data.display_status, 'paid');
  assert.equal(r.data.mp_state, 'to_file');
  assert.equal(r.data.mp_deadline, '2027-05-20');

  r = await api('PUT', `/api/invoices/${d.id}/mp`, { status: 'deposited', deposited_at: '2026-12-01', reference: 'MFRE-123' });
  assert.equal(r.data.mp_state, 'deposited');
  r = await api('PUT', `/api/invoices/${d.id}/mp`, { status: 'obtained', obtained_at: '2026-12-15' });
  assert.equal(r.data.mp_state, 'obtained');
  assert.equal(r.data.mp_reference, 'MFRE-123');

  r = await api('GET', '/api/deadlines?back=24');
  const nov = r.data.find((x) => x.period === '2026-11' && x.uses_invoices);
  assert.equal(nov.tva_d, 18000);
  assert.equal(nov.ht_exonere, 100000);

  r = await api('POST', '/api/invoices', { client_id: clientId, regime: 'Z', issue_date: '2026-11-02', lines, issue: true });
  assert.equal(r.status, 400);
});

test('login without "Rester connecté" sets a browser-session cookie', async () => {
  const email = 'session@exemple.bj';
  await api('POST', '/api/auth/register', { email, name: 'S', password: 'motdepasse3' });
  let res = await api('POST', '/api/auth/login', { email, password: 'motdepasse3', remember: false }, { raw: true });
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.headers.get('set-cookie'), /Max-Age/i);
  res = await api('POST', '/api/auth/login', { email, password: 'motdepasse3', remember: true }, { raw: true });
  assert.match(res.headers.get('set-cookie'), /Max-Age=2592000/);
});

test('users cannot see each other’s data', async () => {
  cookie = '';
  await api('POST', '/api/auth/register', { email: 'autre@exemple.bj', name: 'Autre', password: 'motdepasse2' });
  const r = await api('GET', '/api/invoices');
  assert.equal(r.data.length, 0);
  const r2 = await api('GET', '/api/invoices/1');
  assert.equal(r2.status, 404);
});
