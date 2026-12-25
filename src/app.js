import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tx } from './db.js';
import { seedDemoData } from './demo.js';
import {
  COOKIE, hashPassword, verifyPassword, createSession, destroySession, userFromToken,
  parseCookies, tooManyAttempts, recordFailure, clearFailures,
} from './auth.js';
import {
  todayISO, addMonths, periodEnd, computeInvoice, paymentStatus, mpDeadline, daysBetween, REGIMES,
  buildDeadlines, formatNumber, parseRemindDays,
} from './calc.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export const DEFAULT_SETTINGS = {
  company: {
    name: '', legal_form: 'Entreprise individuelle', ifu: '', rccm: '', address: '',
    city: 'Cotonou', phone: '', email: '', activities: ['BTP', 'Restauration', 'Fourniture de bureau'], logo: '',
  },
  invoicing: { prefix: 'FAC', default_tva: 18, default_aib: 0, payment_days: 15, footer: '', default_regime: 'B' },
  reminders: { time: '09:00' },
};

const DEFAULT_OBLIGATIONS = [
  { name: 'Déclaration TVA', day: 10, remind_days: '3,1,0', uses_invoices: 1 },
  { name: 'AIB à reverser', day: 15, remind_days: '3,1,0', uses_invoices: 1 },
];

// ---------- validation helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_RE = /^\d{4}-\d{2}$/;

function str(v, max = 200) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}
function date(v, field, { optional = false } = {}) {
  if (!v && optional) return null;
  if (typeof v !== 'string' || !DATE_RE.test(v) || Number.isNaN(Date.parse(v))) throw bad(`Date invalide : ${field}`);
  return v;
}
function num(v, field, { min = -Infinity, max = Infinity, int = false } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw bad(`Valeur invalide : ${field}`);
  return n;
}
function id(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Introuvable');
  return n;
}

export function createApp(db, { allowSignup = true, secureCookies = false, demoOnSignup = false, trustProxy = 'loopback' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    });
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Auth: attach user from session cookie.
  app.use((req, _res, next) => {
    req.token = parseCookies(req.headers.cookie)[COOKIE];
    req.user = userFromToken(db, req.token);
    next();
  });

  // CSRF: every state-changing API call must carry a custom header, which a
  // cross-site form or image cannot send.
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'fetch') {
      return next(new HttpError(403, 'Requête refusée'));
    }
    next();
  });

  const setCookie = (res, token, maxAge) => res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/', ...(maxAge ? { maxAge } : {}),
  });

  // ---------- settings helpers ----------
  function getSettings(userId) {
    const row = db.prepare('SELECT data FROM settings WHERE user_id = ?').get(userId);
    const s = row ? JSON.parse(row.data) : {};
    return {
      company: { ...DEFAULT_SETTINGS.company, ...s.company },
      invoicing: { ...DEFAULT_SETTINGS.invoicing, ...s.invoicing },
      reminders: { ...DEFAULT_SETTINGS.reminders, ...s.reminders },
    };
  }

  // ---------- auth routes ----------
  app.get('/api/auth/config', (_req, res) => res.json({ allowSignup }));
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  app.post('/api/auth/register', async (req, res) => {
    if (!allowSignup) throw new HttpError(403, 'Les inscriptions sont fermées.');
    const email = str(req.body.email, 200).toLowerCase();
    const name = str(req.body.name, 100);
    const company = str(req.body.company, 150);
    const password = String(req.body.password || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Adresse e-mail invalide.');
    if (!name) throw bad('Merci d’indiquer votre nom.');
    if (password.length < 8) throw bad('Le mot de passe doit faire au moins 8 caractères.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Un compte existe déjà avec cet e-mail.');
    const hash = await hashPassword(password);
    const userId = tx(db, () => {
      const { lastInsertRowid } = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run(email, name, hash);
      const uid = Number(lastInsertRowid);
      const settings = structuredClone(DEFAULT_SETTINGS);
      settings.company.name = company || name;
      settings.company.email = email;
      db.prepare('INSERT INTO settings (user_id, data) VALUES (?, ?)').run(uid, JSON.stringify(settings));
      const ins = db.prepare('INSERT INTO obligations (user_id, name, day, remind_days, uses_invoices) VALUES (?, ?, ?, ?, ?)');
      for (const o of DEFAULT_OBLIGATIONS) ins.run(uid, o.name, o.day, o.remind_days, o.uses_invoices);
      return uid;
    });
    const s = createSession(db, userId);
    let demo = 0;
    if (demoOnSignup) {
      // Mode présentation : remplir le nouveau compte via l'API, en son nom.
      const base = `http://127.0.0.1:${req.socket.localPort}`;
      const call = async (method, url, body) => {
        const r = await fetch(base + url, {
          method,
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Cookie: `${COOKIE}=${s.token}` },
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(`${method} ${url}: ${data && data.error}`);
        return data;
      };
      try {
        await seedDemoData(call);
        db.prepare('UPDATE users SET demo_data = 1 WHERE id = ?').run(userId);
        demo = 1;
      } catch (e) {
        console.error('Données de démonstration non créées :', e.message);
      }
    }
    setCookie(res, s.token, s.maxAge);
    res.status(201).json({ user: { id: userId, email, name, demo_data: demo } });
  });

  app.post('/api/auth/login', async (req, res) => {
    const email = str(req.body.email, 200).toLowerCase();
    const key = `${req.ip}|${email}`;
    if (tooManyAttempts(key)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
    const row = db.prepare('SELECT id, email, name, password_hash, demo_data FROM users WHERE email = ?').get(email);
    const ok = row && await verifyPassword(String(req.body.password || ''), row.password_hash);
    if (!ok) { recordFailure(key); throw new HttpError(401, 'E-mail ou mot de passe incorrect.'); }
    clearFailures(key);
    const s = createSession(db, row.id, { remember: req.body.remember !== false });
    setCookie(res, s.token, s.maxAge);
    res.json({ user: { id: row.id, email: row.email, name: row.name, demo_data: row.demo_data } });
  });

  app.post('/api/auth/logout', (req, res) => {
    destroySession(db, req.token);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => res.json({ user: req.user }));

  // Everything below requires a signed-in user.
  app.use('/api', (req, _res, next) => (req.user ? next() : next(new HttpError(401, 'Connexion requise'))));

  app.put('/api/account/password', async (req, res) => {
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!(await verifyPassword(String(req.body.current || ''), row.password_hash))) throw bad('Mot de passe actuel incorrect.');
    const next = String(req.body.next || '');
    if (next.length < 8) throw bad('Le nouveau mot de passe doit faire au moins 8 caractères.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next), req.user.id);
    res.json({ ok: true });
  });

  // Passage aux vraies données : efface factures, paiements, clients et
  // déclarations du compte (paramètres et obligations conservés). Irréversible.
  app.post('/api/account/clear-data', (req, res) => {
    if (req.body.confirm !== 'EFFACER') throw bad('Confirmation manquante.');
    const uid = req.user.id;
    tx(db, () => {
      db.prepare('DELETE FROM invoices WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM declarations WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM clients WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM counters WHERE user_id = ?').run(uid);
      db.prepare('UPDATE users SET demo_data = 0 WHERE id = ?').run(uid);
    });
    res.json({ ok: true });
  });

  // ---------- settings ----------
  app.get('/api/settings', (req, res) => res.json(getSettings(req.user.id)));

  app.put('/api/settings', (req, res) => {
    const cur = getSettings(req.user.id);
    const c = req.body.company || {}, i = req.body.invoicing || {}, r = req.body.reminders || {};
    const logo = c.logo === undefined ? cur.company.logo : str(c.logo, 700000);
    if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw bad('Logo invalide (PNG, JPEG ou WebP).');
    const activities = Array.isArray(c.activities)
      ? [...new Set(c.activities.map((a) => str(a, 60)).filter(Boolean))].slice(0, 20)
      : cur.company.activities;
    const prefix = i.prefix === undefined ? cur.invoicing.prefix : str(i.prefix, 10).toUpperCase();
    if (!/^[A-Z0-9]{1,10}$/.test(prefix)) throw bad('Préfixe de numérotation invalide (lettres et chiffres).');
    const time = r.time === undefined ? cur.reminders.time : str(r.time, 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Heure de rappel invalide.');
    const pick = (obj, key, fallback, max) => (obj[key] === undefined ? fallback : str(obj[key], max));
    const next = {
      company: {
        name: pick(c, 'name', cur.company.name, 150),
        legal_form: pick(c, 'legal_form', cur.company.legal_form, 100),
        ifu: pick(c, 'ifu', cur.company.ifu, 30),
        rccm: pick(c, 'rccm', cur.company.rccm, 50),
        address: pick(c, 'address', cur.company.address, 250),
        city: pick(c, 'city', cur.company.city, 100),
        phone: pick(c, 'phone', cur.company.phone, 50),
        email: pick(c, 'email', cur.company.email, 200),
        activities,
        logo,
      },
      invoicing: {
        prefix,
        default_tva: i.default_tva === undefined ? cur.invoicing.default_tva : num(i.default_tva, 'TVA', { min: 0, max: 100 }),
        default_aib: i.default_aib === undefined ? cur.invoicing.default_aib : num(i.default_aib, 'AIB', { min: 0, max: 100 }),
        payment_days: i.payment_days === undefined ? cur.invoicing.payment_days : num(i.payment_days, 'délai', { min: 0, max: 365, int: true }),
        footer: pick(i, 'footer', cur.invoicing.footer, 500),
        default_regime: i.default_regime === undefined ? cur.invoicing.default_regime
          : (REGIMES[String(i.default_regime).toUpperCase()] ? String(i.default_regime).toUpperCase() : (() => { throw bad('Régime par défaut invalide.'); })()),
      },
      reminders: { time },
    };
    db.prepare('INSERT INTO settings (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data')
      .run(req.user.id, JSON.stringify(next));
    res.json(next);
  });

  // ---------- clients ----------
  const clientFields = (b) => {
    const name = str(b.name, 150);
    if (!name) throw bad('Le nom du client est obligatoire.');
    return [name, str(b.phone, 50), str(b.email, 200), str(b.city, 100), str(b.address, 250), str(b.ifu, 30)];
  };

  app.get('/api/clients', (req, res) => {
    const rows = db.prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM invoices i WHERE i.client_id = c.id AND i.status = 'issued') AS invoice_count,
        (SELECT COALESCE(SUM(total), 0) FROM invoices i WHERE i.client_id = c.id AND i.status = 'issued') AS total_billed,
        (SELECT COALESCE(SUM(amount_due), 0) FROM invoices i WHERE i.client_id = c.id AND i.status = 'issued')
          - (SELECT COALESCE(SUM(p.amount), 0) FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.client_id = c.id AND i.status = 'issued') AS outstanding,
        (SELECT MAX(issue_date) FROM invoices i WHERE i.client_id = c.id AND i.status = 'issued') AS last_invoice
      FROM clients c WHERE c.user_id = ? ORDER BY c.name COLLATE NOCASE`).all(req.user.id);
    res.json(rows);
  });

  app.post('/api/clients', (req, res) => {
    const f = clientFields(req.body);
    const { lastInsertRowid } = db.prepare(
      'INSERT INTO clients (user_id, name, phone, email, city, address, ifu) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(req.user.id, ...f);
    res.status(201).json(db.prepare('SELECT * FROM clients WHERE id = ?').get(lastInsertRowid));
  });

  app.put('/api/clients/:id', (req, res) => {
    const f = clientFields(req.body);
    const r = db.prepare('UPDATE clients SET name=?, phone=?, email=?, city=?, address=?, ifu=? WHERE id = ? AND user_id = ?')
      .run(...f, id(req.params.id), req.user.id);
    if (!r.changes) throw new HttpError(404, 'Client introuvable');
    res.json(db.prepare('SELECT * FROM clients WHERE id = ?').get(id(req.params.id)));
  });

  app.delete('/api/clients/:id', (req, res) => {
    const cid = id(req.params.id);
    if (db.prepare('SELECT 1 FROM invoices WHERE client_id = ? AND user_id = ?').get(cid, req.user.id)) {
      throw new HttpError(409, 'Ce client a des factures : il ne peut pas être supprimé.');
    }
    const r = db.prepare('DELETE FROM clients WHERE id = ? AND user_id = ?').run(cid, req.user.id);
    if (!r.changes) throw new HttpError(404, 'Client introuvable');
    res.json({ ok: true });
  });

  // ---------- invoices ----------
  const paidStmt = db.prepare('SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE invoice_id = ?');

  const paymentsStmt = db.prepare('SELECT date, amount FROM payments WHERE invoice_id = ? ORDER BY date, id');

  /** Régime D follow-up: the TVA is recovered through a MP credit filed with the MFRE. */
  function mpInfo(inv, paid, today) {
    if (inv.regime !== 'D' || inv.status !== 'issued') return { mp_state: null };
    if (inv.mp_status === 'obtained') return { mp_state: 'obtained' };
    let paidOn = null;
    if (paid >= inv.amount_due) {
      let cum = 0;
      for (const p of paymentsStmt.all(inv.id)) { cum += p.amount; if (cum >= inv.amount_due) { paidOn = p.date; break; } }
    }
    const deadline = mpDeadline(paidOn);
    return {
      mp_state: inv.mp_status === 'deposited' ? 'deposited' : paidOn ? 'to_file' : 'awaiting_payment',
      mp_paid_on: paidOn,
      mp_deadline: deadline,
      mp_days_left: deadline ? daysBetween(today, deadline) : null,
    };
  }

  function decorate(inv, today = todayISO()) {
    const paid = paidStmt.get(inv.id).paid;
    const due = inv.amount_due ?? inv.total;
    return {
      ...inv, amount_due: due, paid, remaining: Math.max(0, due - paid),
      display_status: paymentStatus(inv, paid, today), ...mpInfo({ ...inv, amount_due: due }, paid, today),
    };
  }

  function loadInvoice(userId, invoiceId) {
    const inv = db.prepare(`
      SELECT i.*, c.name AS client_name FROM invoices i LEFT JOIN clients c ON c.id = i.client_id
      WHERE i.id = ? AND i.user_id = ?`).get(invoiceId, userId);
    if (!inv) throw new HttpError(404, 'Facture introuvable');
    return inv;
  }

  function fullInvoice(userId, invoiceId) {
    const inv = decorate(loadInvoice(userId, invoiceId));
    const lines = db.prepare('SELECT description, qty, unit_price, tva_rate FROM invoice_lines WHERE invoice_id = ? ORDER BY position').all(invoiceId);
    inv.lines = computeInvoice(lines, inv.aib_rate, inv.regime).lines;
    inv.payments = db.prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY date, id').all(invoiceId);
    inv.client = inv.client_id ? db.prepare('SELECT * FROM clients WHERE id = ?').get(inv.client_id) : null;
    return inv;
  }

  function nextNumber(userId, year, { reserve }) {
    const prefix = getSettings(userId).invoicing.prefix;
    const row = db.prepare('SELECT last FROM counters WHERE user_id = ? AND year = ?').get(userId, year);
    let n = (row ? row.last : 0) + 1;
    // Never collide with an existing number (e.g. after a prefix change back).
    while (db.prepare('SELECT 1 FROM invoices WHERE user_id = ? AND number = ?').get(userId, formatNumber(prefix, year, n))) n++;
    if (reserve) {
      db.prepare('INSERT INTO counters (user_id, year, last) VALUES (?, ?, ?) ON CONFLICT(user_id, year) DO UPDATE SET last = excluded.last')
        .run(userId, year, n);
    }
    return formatNumber(prefix, year, n);
  }

  function parseInvoiceBody(userId, b, { issuing }) {
    const clientId = b.client_id ? Number(b.client_id) : null;
    if (clientId && !db.prepare('SELECT 1 FROM clients WHERE id = ? AND user_id = ?').get(clientId, userId)) throw bad('Client inconnu.');
    if (!Array.isArray(b.lines)) throw bad('Lignes de facture manquantes.');
    if (b.lines.length > 200) throw bad('Trop de lignes.');
    const lines = b.lines
      .map((l) => ({
        description: str(l.description, 300),
        qty: num(l.qty ?? 0, 'quantité', { min: 0, max: 1e9 }),
        unit_price: Math.round(num(l.unit_price ?? 0, 'prix unitaire', { min: 0, max: 1e12 })),
        tva_rate: num(l.tva_rate ?? 0, 'TVA', { min: 0, max: 100 }),
      }))
      .filter((l) => l.description || l.qty || l.unit_price);
    const regime = str(b.regime || 'B', 1).toUpperCase();
    if (!REGIMES[regime]) throw bad('Régime de facturation invalide (A, B ou D).');
    const data = {
      regime,
      client_id: clientId,
      activity: str(b.activity, 60),
      issue_date: date(b.issue_date, 'date d’émission'),
      due_date: date(b.due_date, 'date d’échéance', { optional: true }),
      aib_rate: num(b.aib_rate ?? 0, 'AIB', { min: 0, max: 100 }),
      notes: str(b.notes, 1000),
      lines,
    };
    if (data.due_date && data.due_date < data.issue_date) throw bad('L’échéance de paiement ne peut pas précéder la date d’émission.');
    if (issuing) {
      if (!data.client_id) throw bad('Choisissez un client avant de valider la facture.');
      if (!lines.length) throw bad('Ajoutez au moins une ligne.');
      if (lines.some((l) => !l.description || l.qty <= 0)) throw bad('Chaque ligne doit avoir une désignation et une quantité.');
    }
    return data;
  }

  function saveLines(invoiceId, lines) {
    db.prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(invoiceId);
    const ins = db.prepare('INSERT INTO invoice_lines (invoice_id, position, description, qty, unit_price, tva_rate) VALUES (?, ?, ?, ?, ?, ?)');
    lines.forEach((l, i) => ins.run(invoiceId, i, l.description, l.qty, l.unit_price, l.tva_rate));
  }

  app.get('/api/invoices', (req, res) => {
    const where = ['i.user_id = ?'], args = [req.user.id];
    if (req.query.from) { where.push('i.issue_date >= ?'); args.push(date(req.query.from, 'du')); }
    if (req.query.to) { where.push('i.issue_date <= ?'); args.push(date(req.query.to, 'au')); }
    if (req.query.client_id) { where.push('i.client_id = ?'); args.push(Number(req.query.client_id)); }
    if (req.query.activity) { where.push('i.activity = ?'); args.push(str(req.query.activity, 60)); }
    if (req.query.regime) { where.push('i.regime = ?'); args.push(str(req.query.regime, 1).toUpperCase()); }
    if (req.query.q) {
      where.push("(i.number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
      const like = `%${str(req.query.q, 100).replace(/[\\%_]/g, (m) => '\\' + m)}%`;
      args.push(like, like);
    }
    const today = todayISO();
    let rows = db.prepare(`
      SELECT i.*, c.name AS client_name FROM invoices i LEFT JOIN clients c ON c.id = i.client_id
      WHERE ${where.join(' AND ')} ORDER BY i.issue_date DESC, i.id DESC`).all(...args).map((r) => decorate(r, today));
    if (req.query.status) rows = rows.filter((r) => r.display_status === req.query.status);
    res.json(rows);
  });

  app.get('/api/invoices/next-number', (req, res) => {
    const year = Number(String(req.query.date || todayISO()).slice(0, 4)) || Number(todayISO().slice(0, 4));
    res.json({ number: nextNumber(req.user.id, year, { reserve: false }) });
  });

  app.get('/api/invoices/:id', (req, res) => res.json(fullInvoice(req.user.id, id(req.params.id))));

  app.post('/api/invoices', (req, res) => {
    const issuing = !!req.body.issue;
    const d = parseInvoiceBody(req.user.id, req.body, { issuing });
    const totals = computeInvoice(d.lines, d.aib_rate, d.regime);
    const newId = tx(db, () => {
      const number = issuing ? nextNumber(req.user.id, Number(d.issue_date.slice(0, 4)), { reserve: true }) : null;
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO invoices (user_id, number, client_id, activity, issue_date, due_date, status, regime, aib_rate, notes, subtotal, tva_total, aib_total, total, amount_due)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        req.user.id, number, d.client_id, d.activity, d.issue_date, d.due_date, issuing ? 'issued' : 'draft', d.regime,
        d.aib_rate, d.notes, totals.subtotal, totals.tva_total, totals.aib_total, totals.total, totals.amount_due);
      saveLines(Number(lastInsertRowid), d.lines);
      return Number(lastInsertRowid);
    });
    res.status(201).json(fullInvoice(req.user.id, newId));
  });

  app.put('/api/invoices/:id', (req, res) => {
    const invId = id(req.params.id);
    const cur = loadInvoice(req.user.id, invId);
    if (cur.status === 'cancelled') throw new HttpError(409, 'Une facture annulée ne peut plus être modifiée.');
    if (cur.declared_at) throw new HttpError(409, 'Cette facture a déjà été déclarée : elle ne peut plus être modifiée.');
    const issuing = cur.status === 'issued' || !!req.body.issue;
    const d = parseInvoiceBody(req.user.id, req.body, { issuing });
    const totals = computeInvoice(d.lines, d.aib_rate, d.regime);
    const paid = paidStmt.get(invId).paid;
    if (paid > totals.amount_due) throw bad('Le nouveau montant à payer est inférieur aux paiements déjà reçus.');
    tx(db, () => {
      let number = cur.number;
      if (cur.status === 'draft' && issuing) number = nextNumber(req.user.id, Number(d.issue_date.slice(0, 4)), { reserve: true });
      db.prepare(`
        UPDATE invoices SET number=?, client_id=?, activity=?, issue_date=?, due_date=?, status=?, regime=?, aib_rate=?, notes=?,
          subtotal=?, tva_total=?, aib_total=?, total=?, amount_due=?,
          mp_status = CASE WHEN ? = 'D' THEN mp_status ELSE NULL END, updated_at=datetime('now')
        WHERE id = ? AND user_id = ?`).run(
        number, d.client_id, d.activity, d.issue_date, d.due_date, issuing ? 'issued' : 'draft', d.regime, d.aib_rate, d.notes,
        totals.subtotal, totals.tva_total, totals.aib_total, totals.total, totals.amount_due, d.regime, invId, req.user.id);
      saveLines(invId, d.lines);
    });
    res.json(fullInvoice(req.user.id, invId));
  });

  app.post('/api/invoices/:id/cancel', (req, res) => {
    const invId = id(req.params.id);
    const cur = loadInvoice(req.user.id, invId);
    if (cur.status !== 'issued') throw new HttpError(409, 'Seule une facture validée peut être annulée.');
    if (cur.declared_at) throw new HttpError(409, 'Facture déjà déclarée : établissez plutôt un avoir avec votre comptable.');
    db.prepare("UPDATE invoices SET status='cancelled', updated_at=datetime('now') WHERE id = ?").run(invId);
    res.json(fullInvoice(req.user.id, invId));
  });

  app.delete('/api/invoices/:id', (req, res) => {
    const invId = id(req.params.id);
    const cur = loadInvoice(req.user.id, invId);
    if (cur.status !== 'draft') throw new HttpError(409, 'Seuls les brouillons peuvent être supprimés. Une facture validée s’annule.');
    db.prepare('DELETE FROM invoices WHERE id = ?').run(invId);
    res.json({ ok: true });
  });

  app.post('/api/invoices/:id/payments', (req, res) => {
    const invId = id(req.params.id);
    const inv = decorate(loadInvoice(req.user.id, invId));
    if (inv.status !== 'issued') throw new HttpError(409, 'Les paiements se saisissent sur une facture validée.');
    const amount = Math.round(num(req.body.amount, 'montant', { min: 1 }));
    if (amount > inv.remaining) throw bad(`Le montant dépasse le reste à payer (${inv.remaining} FCFA).`);
    db.prepare('INSERT INTO payments (invoice_id, date, amount, method, note) VALUES (?, ?, ?, ?, ?)')
      .run(invId, date(req.body.date, 'date du paiement'), amount, str(req.body.method, 50), str(req.body.note, 200));
    res.status(201).json(fullInvoice(req.user.id, invId));
  });

  // Régime D: record the MP credit file filed with the MFRE, then the credit obtained.
  app.put('/api/invoices/:id/mp', (req, res) => {
    const invId = id(req.params.id);
    const inv = loadInvoice(req.user.id, invId);
    if (inv.regime !== 'D' || inv.status !== 'issued') throw new HttpError(409, 'Le suivi MP ne concerne que les factures validées au régime D.');
    const status = req.body.status || null;
    if (![null, 'deposited', 'obtained'].includes(status)) throw bad('Statut MP invalide.');
    const deposited = status ? date(req.body.deposited_at || inv.mp_deposited_at, 'date de dépôt') : null;
    const obtained = status === 'obtained' ? date(req.body.obtained_at, 'date d’obtention') : null;
    if (obtained && obtained < deposited) throw bad('L’obtention ne peut pas précéder le dépôt.');
    db.prepare("UPDATE invoices SET mp_status = ?, mp_deposited_at = ?, mp_obtained_at = ?, mp_reference = ?, updated_at = datetime('now') WHERE id = ?")
      .run(status, deposited, obtained, status ? str(req.body.reference ?? inv.mp_reference, 80) : '', invId);
    res.json(fullInvoice(req.user.id, invId));
  });

  app.delete('/api/payments/:id', (req, res) => {
    const p = db.prepare(`SELECT p.id, p.invoice_id FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE p.id = ? AND i.user_id = ?`).get(id(req.params.id), req.user.id);
    if (!p) throw new HttpError(404, 'Paiement introuvable');
    db.prepare('DELETE FROM payments WHERE id = ?').run(p.id);
    res.json(fullInvoice(req.user.id, p.invoice_id));
  });

  // ---------- obligations & deadlines ----------
  const obligationFields = (b) => {
    const name = str(b.name, 100);
    if (!name) throw bad('Nom de l’obligation obligatoire.');
    const remind = parseRemindDays(b.remind_days);
    return [name, num(b.day, 'jour limite', { min: 1, max: 28, int: true }), remind.join(',') || '0', b.uses_invoices ? 1 : 0, b.active === false ? 0 : 1];
  };

  app.get('/api/obligations', (req, res) => {
    res.json(db.prepare('SELECT * FROM obligations WHERE user_id = ? ORDER BY day, name').all(req.user.id));
  });
  app.post('/api/obligations', (req, res) => {
    const f = obligationFields(req.body);
    const { lastInsertRowid } = db.prepare('INSERT INTO obligations (user_id, name, day, remind_days, uses_invoices, active) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.user.id, ...f);
    res.status(201).json(db.prepare('SELECT * FROM obligations WHERE id = ?').get(lastInsertRowid));
  });
  app.put('/api/obligations/:id', (req, res) => {
    const f = obligationFields(req.body);
    const r = db.prepare('UPDATE obligations SET name=?, day=?, remind_days=?, uses_invoices=?, active=? WHERE id = ? AND user_id = ?')
      .run(...f, id(req.params.id), req.user.id);
    if (!r.changes) throw new HttpError(404, 'Obligation introuvable');
    res.json(db.prepare('SELECT * FROM obligations WHERE id = ?').get(id(req.params.id)));
  });
  app.delete('/api/obligations/:id', (req, res) => {
    const oid = id(req.params.id);
    tx(db, () => {
      const periods = db.prepare('SELECT period FROM declarations WHERE obligation_id = ? AND user_id = ?').all(oid, req.user.id);
      const r = db.prepare('DELETE FROM obligations WHERE id = ? AND user_id = ?').run(oid, req.user.id);
      if (!r.changes) throw new HttpError(404, 'Obligation introuvable');
      for (const { period } of periods) refreshDeclaredLock(req.user.id, period);
    });
    res.json({ ok: true });
  });

  function periodCounts(userId, period) {
    return db.prepare(`
      SELECT COUNT(*) AS invoice_count, COALESCE(SUM(total), 0) AS invoice_total,
        COALESCE(SUM(tva_total), 0) AS tva_total, COALESCE(SUM(aib_total), 0) AS aib_total,
        COALESCE(SUM(CASE WHEN regime = 'B' THEN tva_total END), 0) AS tva_b,
        COALESCE(SUM(CASE WHEN regime = 'D' THEN tva_total END), 0) AS tva_d,
        COALESCE(SUM(CASE WHEN regime = 'A' THEN subtotal END), 0) AS ht_exonere,
        SUM(CASE WHEN regime = 'A' THEN 1 ELSE 0 END) AS count_a,
        SUM(CASE WHEN regime = 'B' THEN 1 ELSE 0 END) AS count_b,
        SUM(CASE WHEN regime = 'D' THEN 1 ELSE 0 END) AS count_d,
        SUM(CASE WHEN declared_at IS NULL THEN 1 ELSE 0 END) AS undeclared_count
      FROM invoices WHERE user_id = ? AND status = 'issued' AND issue_date BETWEEN ? AND ?`)
      .get(userId, `${period}-01`, periodEnd(period));
  }

  function deadlinesFor(userId, { back = 6, ahead = 2, activeOnly = true } = {}) {
    const today = todayISO();
    const cur = today.slice(0, 7);
    const obligations = db.prepare(`SELECT * FROM obligations WHERE user_id = ? ${activeOnly ? 'AND active = 1' : ''}`).all(userId);
    const decls = db.prepare('SELECT * FROM declarations WHERE user_id = ?').all(userId);
    // Don't invent overdue deadlines for months before the user started: begin at the
    // earliest of account creation, first invoice and first recorded declaration.
    const start = db.prepare(`SELECT MIN(p) AS p FROM (
        SELECT substr(created_at, 1, 7) AS p FROM users WHERE id = ?
        UNION ALL SELECT substr(MIN(issue_date), 1, 7) FROM invoices WHERE user_id = ? AND status = 'issued'
        UNION ALL SELECT MIN(period) FROM declarations WHERE user_id = ?)`).get(userId, userId, userId).p || cur;
    const earliest = addMonths(cur, -back);
    const list = buildDeadlines(obligations, decls, { fromPeriod: start > earliest ? start : earliest, toPeriod: addMonths(cur, ahead - 1), today });
    const cache = new Map();
    return list.map((d) => {
      if (!d.uses_invoices) return d;
      if (!cache.has(d.period)) cache.set(d.period, periodCounts(userId, d.period));
      return { ...d, ...cache.get(d.period) };
    });
  }

  app.get('/api/deadlines', (req, res) => {
    const back = Math.min(24, Math.max(0, Number(req.query.back ?? 6) || 0));
    const ahead = Math.min(12, Math.max(1, Number(req.query.ahead ?? 2) || 1));
    res.json(deadlinesFor(req.user.id, { back, ahead }));
  });

  // Lock (declared_at) issued invoices of a period while at least one
  // invoice-based declaration exists for it; unlock otherwise.
  function refreshDeclaredLock(userId, period) {
    const decl = db.prepare(`SELECT MIN(d.done_at) AS done_at FROM declarations d JOIN obligations o ON o.id = d.obligation_id
      WHERE d.user_id = ? AND d.period = ? AND o.uses_invoices = 1`).get(userId, period);
    const args = [userId, `${period}-01`, periodEnd(period)];
    if (decl.done_at) {
      db.prepare(`UPDATE invoices SET declared_at = ? WHERE user_id = ? AND status = 'issued' AND declared_at IS NULL AND issue_date BETWEEN ? AND ?`)
        .run(decl.done_at, ...args);
    } else {
      db.prepare('UPDATE invoices SET declared_at = NULL WHERE user_id = ? AND issue_date BETWEEN ? AND ?').run(...args);
    }
  }

  app.post('/api/declarations', (req, res) => {
    const oid = Number(req.body.obligation_id);
    const ob = db.prepare('SELECT * FROM obligations WHERE id = ? AND user_id = ?').get(oid, req.user.id);
    if (!ob) throw bad('Obligation inconnue.');
    const period = str(req.body.period, 7);
    if (!PERIOD_RE.test(period)) throw bad('Période invalide.');
    if (period > todayISO().slice(0, 7)) throw bad('On ne déclare pas une période qui n’est pas encore commencée.');
    const doneAt = req.body.done_at ? date(req.body.done_at, 'date de déclaration') : todayISO();
    tx(db, () => {
      if (db.prepare('SELECT 1 FROM declarations WHERE obligation_id = ? AND period = ?').get(oid, period)) {
        throw new HttpError(409, 'Déjà marquée comme faite.');
      }
      db.prepare('INSERT INTO declarations (user_id, obligation_id, period, done_at, note) VALUES (?, ?, ?, ?, ?)')
        .run(req.user.id, oid, period, doneAt, str(req.body.note, 300));
      refreshDeclaredLock(req.user.id, period);
    });
    res.status(201).json({ ok: true });
  });

  app.delete('/api/declarations/:id', (req, res) => {
    const d = db.prepare('SELECT * FROM declarations WHERE id = ? AND user_id = ?').get(id(req.params.id), req.user.id);
    if (!d) throw new HttpError(404, 'Déclaration introuvable');
    tx(db, () => {
      db.prepare('DELETE FROM declarations WHERE id = ?').run(d.id);
      refreshDeclaredLock(req.user.id, d.period);
    });
    res.json({ ok: true });
  });

  // ---------- régime D follow-ups ----------
  function mpFollowups(userId) {
    const today = todayISO();
    return db.prepare(`SELECT i.*, c.name AS client_name FROM invoices i LEFT JOIN clients c ON c.id = i.client_id
      WHERE i.user_id = ? AND i.status = 'issued' AND i.regime = 'D' AND COALESCE(i.mp_status, '') != 'obtained'
      ORDER BY i.issue_date`).all(userId).map((r) => decorate(r, today))
      .sort((a, b) => (a.mp_deadline || '9999').localeCompare(b.mp_deadline || '9999'));
  }
  app.get('/api/mp-followups', (req, res) => res.json(mpFollowups(req.user.id)));

  // ---------- dashboard ----------
  // ?period=month|quarter|year — every period-dependent block uses the same range,
  // so all sections of the dashboard stay in sync.
  function periodRange(kind, today) {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    const pad = (n) => String(n).padStart(2, '0');
    if (kind === 'year') {
      return { from: `${y}-01-01`, to: `${y}-12-31`, prevFrom: `${y - 1}-01-01`, prevTo: `${y - 1}-12-31`, label: `Année ${y}`, months: 12, start: `${y}-01` };
    }
    if (kind === 'quarter') {
      const q = Math.floor((m - 1) / 3), sm = q * 3 + 1;
      const start = `${y}-${pad(sm)}`, prevStart = addMonths(start, -3);
      return { from: `${start}-01`, to: periodEnd(addMonths(start, 2)), prevFrom: `${prevStart}-01`, prevTo: periodEnd(addMonths(prevStart, 2)), label: `T${q + 1} ${y}`, months: 3, start };
    }
    const cur = today.slice(0, 7), prev = addMonths(cur, -1);
    return { from: `${cur}-01`, to: periodEnd(cur), prevFrom: `${prev}-01`, prevTo: periodEnd(prev), label: null, months: 1, start: cur };
  }

  app.get('/api/dashboard', (req, res) => {
    const uid = req.user.id;
    const today = todayISO();
    const kind = ['month', 'quarter', 'year'].includes(req.query.period) ? req.query.period : 'month';
    const R = periodRange(kind, today);
    const month = today.slice(0, 7);
    const issued = db.prepare(`SELECT i.*, c.name AS client_name FROM invoices i LEFT JOIN clients c ON c.id = i.client_id
      WHERE i.user_id = ? AND i.status = 'issued' ORDER BY i.issue_date DESC, i.id DESC`).all(uid).map((r) => decorate(r, today));
    const inRange = (i, from = R.from, to = R.to) => i.issue_date >= from && i.issue_date <= to;
    const cur = issued.filter((i) => inRange(i));
    const prev = issued.filter((i) => inRange(i, R.prevFrom, R.prevTo));
    const payStmt = db.prepare(`SELECT COALESCE(SUM(p.amount), 0) AS s, COUNT(*) AS n FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE i.user_id = ? AND i.status = 'issued' AND p.date BETWEEN ? AND ?`);
    const collected = payStmt.get(uid, R.from, R.to);
    const open = issued.filter((i) => i.remaining > 0);
    const late = open.filter((i) => i.display_status === 'late');
    const sum = (arr, f) => arr.reduce((s, i) => s + f(i), 0);

    // Receivables ageing (by days past the payment due date).
    const buckets = [
      { key: 'current', label: 'Non échues', amount: 0, count: 0 },
      { key: 'd30', label: '1 à 30 j', amount: 0, count: 0 },
      { key: 'd60', label: '31 à 60 j', amount: 0, count: 0 },
      { key: 'd90', label: '61 à 90 j', amount: 0, count: 0 },
      { key: 'd90p', label: 'Plus de 90 j', amount: 0, count: 0 },
    ];
    for (const i of open) {
      const late_days = i.due_date ? daysBetween(i.due_date, today) : 0;
      const b = late_days <= 0 ? 0 : late_days <= 30 ? 1 : late_days <= 60 ? 2 : late_days <= 90 ? 3 : 4;
      buckets[b].amount += i.remaining; buckets[b].count++;
    }

    // Split by regime and by activity for the selected range.
    const regimes = ['B', 'D', 'A'].map((r) => {
      const list = cur.filter((i) => i.regime === r);
      return { regime: r, count: list.length, ht: sum(list, (i) => i.subtotal), tva: sum(list, (i) => i.tva_total), ttc: sum(list, (i) => i.total) };
    });
    const actMap = new Map();
    for (const i of cur) {
      const k = i.activity || 'Sans activité';
      const a = actMap.get(k) || { activity: k, count: 0, total: 0, paid: 0, remaining: 0 };
      a.count++; a.total += i.total; a.paid += Math.min(i.paid, i.amount_due); a.remaining += i.remaining;
      actMap.set(k, a);
    }
    const clientMap = new Map();
    for (const i of cur) {
      const k = i.client_id || 0;
      const c = clientMap.get(k) || { client_id: i.client_id, name: i.client_name || '—', count: 0, total: 0, remaining: 0 };
      c.count++; c.total += i.total; c.remaining += i.remaining;
      clientMap.set(k, c);
    }

    // 12-month history; months inside the selected range are flagged.
    const series = [];
    for (let k = 11; k >= 0; k--) {
      const p = addMonths(month, -k);
      series.push({
        period: p,
        billed: sum(issued.filter((i) => i.issue_date.startsWith(p)), (i) => i.total),
        collected: payStmt.get(uid, `${p}-01`, periodEnd(p)).s,
        in_range: `${p}-01` >= R.from && `${p}-01` <= R.to,
      });
    }

    const upcoming = deadlinesFor(uid, { back: 3, ahead: 2 }).filter((d) => d.status !== 'done').slice(0, 5);
    const drafts = db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE user_id = ? AND status = 'draft'").get(uid).n;
    const mp = mpFollowups(uid);
    const mpToFile = mp.filter((i) => i.mp_state === 'to_file');
    const billed = sum(cur, (i) => i.total);
    const due = sum(cur, (i) => i.amount_due);
    const paidOnRange = sum(cur, (i) => Math.min(i.paid, i.amount_due));

    res.json({
      today,
      period: { kind, from: R.from, to: R.to, label: R.label },
      kpi: {
        billed, billed_prev: sum(prev, (i) => i.total), count: cur.length,
        collected: collected.s, collected_count: collected.n,
        collection_rate: due ? Math.round((paidOnRange / due) * 100) : null,
        tva: sum(cur, (i) => i.tva_total),
      },
      // kept for the sidebar badges and older callers
      month: { billed, count: cur.length, previous: sum(prev, (i) => i.total) },
      collected: { amount: collected.s, count: collected.n },
      outstanding: { amount: sum(open, (i) => i.remaining), count: open.length },
      late: { amount: sum(late, (i) => i.remaining), count: late.length },
      aging: buckets,
      regimes,
      by_activity: [...actMap.values()].sort((x, y) => y.total - x.total),
      top_clients: [...clientMap.values()].sort((x, y) => y.total - x.total).slice(0, 5),
      drafts,
      recent: issued.slice(0, 6),
      upcoming,
      series,
      mp: {
        tva_pending: sum(mp, (i) => i.tva_total),
        count: mp.length,
        to_file: mpToFile.length,
        urgent: mpToFile.filter((i) => i.mp_days_left <= 30).length,
        overdue: mpToFile.filter((i) => i.mp_days_left < 0).length,
        next: mpToFile[0] ? { id: mpToFile[0].id, number: mpToFile[0].number, deadline: mpToFile[0].mp_deadline, days_left: mpToFile[0].mp_days_left, tva: mpToFile[0].tva_total } : null,
      },
    });
  });

  // ---------- exports ----------
  const csvCell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
  const STATUS_FR = { draft: 'Brouillon', cancelled: 'Annulée', paid: 'Payée', partial: 'Partielle', late: 'En retard', unpaid: 'Non payée' };

  function exportRange(req) {
    const from = req.query.from ? date(req.query.from, 'du') : '0000-01-01';
    const to = req.query.to ? date(req.query.to, 'au') : '9999-12-31';
    return { from, to };
  }
  function sendCsv(res, name, rows) {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.send(toCsv(rows));
  }

  app.get('/api/export/invoices.csv', (req, res) => {
    const { from, to } = exportRange(req);
    const today = todayISO();
    const rows = db.prepare(`SELECT i.*, c.name AS client_name, c.ifu AS client_ifu FROM invoices i LEFT JOIN clients c ON c.id = i.client_id
      WHERE i.user_id = ? AND i.status != 'draft' AND i.issue_date BETWEEN ? AND ? ORDER BY i.issue_date, i.number`).all(req.user.id, from, to);
    const out = [['Numéro', 'Date', 'Échéance', 'Régime', 'Client', 'IFU client', 'Activité', 'Total HT', 'TVA', 'AIB', 'Total TTC', 'Net à payer client', 'Payé', 'Reste', 'Statut', 'Déclarée le', 'Suivi MP (régime D)']];
    const MP_FR = { awaiting_payment: 'En attente du paiement client', to_file: 'Dossier MP à déposer', deposited: 'Déposé à la MFRE', obtained: 'Crédit MP obtenu' };
    for (const r of rows) {
      const d = decorate(r, today);
      out.push([d.number, d.issue_date, d.due_date || '', d.regime, d.client_name || '', r.client_ifu || '', d.activity,
        d.subtotal, d.tva_total, d.aib_total, d.total, d.amount_due, d.status === 'cancelled' ? 0 : d.paid, d.status === 'cancelled' ? 0 : d.remaining,
        STATUS_FR[d.display_status], d.declared_at || '', d.mp_state ? MP_FR[d.mp_state] : '']);
    }
    sendCsv(res, `factures_${from === '0000-01-01' ? 'debut' : from}_${to === '9999-12-31' ? 'fin' : to}.csv`, out);
  });

  app.get('/api/export/lines.csv', (req, res) => {
    const { from, to } = exportRange(req);
    const rows = db.prepare(`SELECT i.number, i.issue_date, i.activity, i.regime, c.name AS client_name, l.description, l.qty, l.unit_price, l.tva_rate
      FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN clients c ON c.id = i.client_id
      WHERE i.user_id = ? AND i.status = 'issued' AND i.issue_date BETWEEN ? AND ? ORDER BY i.issue_date, i.number, l.position`)
      .all(req.user.id, from, to);
    const out = [['Numéro', 'Date', 'Régime', 'Client', 'Activité', 'Désignation', 'Quantité', 'Prix unitaire', 'Taux TVA %', 'Total HT', 'TVA', 'Total TTC']];
    for (const r of rows) {
      const [l] = computeInvoice([r], 0, r.regime).lines;
      out.push([r.number, r.issue_date, r.regime, r.client_name || '', r.activity, r.description, String(r.qty).replace('.', ','), r.unit_price,
        String(r.tva_rate).replace('.', ','), l.total_ht, l.total_tva, l.total_ttc]);
    }
    sendCsv(res, `lignes_factures_${from === '0000-01-01' ? 'debut' : from}_${to === '9999-12-31' ? 'fin' : to}.csv`, out);
  });

  app.get('/api/export/backup.json', (req, res) => {
    const uid = req.user.id;
    const invoices = db.prepare('SELECT id FROM invoices WHERE user_id = ? ORDER BY id').all(uid).map((r) => fullInvoice(uid, r.id));
    res.set('Content-Disposition', `attachment; filename="sauvegarde_fiscal_benin_${todayISO()}.json"`);
    res.json({
      exported_at: new Date().toISOString(),
      settings: getSettings(uid),
      clients: db.prepare('SELECT * FROM clients WHERE user_id = ?').all(uid),
      obligations: db.prepare('SELECT * FROM obligations WHERE user_id = ?').all(uid),
      declarations: db.prepare('SELECT * FROM declarations WHERE user_id = ?').all(uid),
      invoices,
    });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Route inconnue')));

  // ---------- static front-end ----------
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: 0 }));
  app.get('/{*splat}', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Requête mal formée.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Contenu trop volumineux.' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Erreur interne, réessayez.' : err.message });
  });

  return app;
}

