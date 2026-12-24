// Pure business logic shared by the API: amounts, statuses, dates, deadlines.

export const TIMEZONE = 'Africa/Porto-Novo';

/** Today's date in Benin as 'YYYY-MM-DD'. */
export function todayISO(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addMonths(period, n) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function daysBetween(fromISO, toISO) {
  return Math.round((Date.parse(toISO + 'T00:00:00Z') - Date.parse(fromISO + 'T00:00:00Z')) / 86400000);
}

export function addDays(iso, n) {
  const d = new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000);
  return d.toISOString().slice(0, 10);
}

/** Last day of a 'YYYY-MM' period as 'YYYY-MM-DD'. */
export function periodEnd(period) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export const REGIMES = {
  A: { code: 'A', label: 'Exonéré', short: 'Régime A — Exonéré de TVA' },
  B: { code: 'B', label: 'Taxable', short: 'Régime B — Taxable (TVA 18 %)' },
  D: { code: 'D', label: 'Régime d’exception', short: 'Régime D — TVA prise en charge par l’État' },
};

/**
 * Compute invoice totals in whole FCFA. Each line is rounded on its own, so the
 * printed lines always add up to the printed totals.
 *  - A (exonéré): no VAT at all, whatever the line rates say.
 *  - B (taxable): the client pays HT + TVA (+ AIB).
 *  - D (régime d'exception): TVA is shown on the invoice but borne by the State;
 *    the client pays HT (+ AIB) and the supplier recovers the TVA via a MP credit.
 */
export function computeInvoice(lines, aibRate = 0, regime = 'B') {
  let subtotal = 0, tva = 0;
  const out = lines.map((l) => {
    const rate = regime === 'A' ? 0 : Number(l.tva_rate);
    const ht = Math.round(Number(l.qty) * Number(l.unit_price));
    const lineTva = Math.round((ht * rate) / 100);
    subtotal += ht;
    tva += lineTva;
    return { ...l, tva_rate: rate, total_ht: ht, total_tva: lineTva, total_ttc: ht + lineTva };
  });
  const aib = Math.round((subtotal * Number(aibRate)) / 100);
  const total = subtotal + tva + aib;
  return { lines: out, subtotal, tva_total: tva, aib_total: aib, total, amount_due: regime === 'D' ? total - tva : total };
}

/** Deadline to file the MP credit file with the MFRE: 6 months after full payment. */
export function mpDeadline(paidOnISO) {
  if (!paidOnISO) return null;
  const [y, m, d] = paidOnISO.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + 6, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** Display status combining lifecycle and payments. */
export function paymentStatus(inv, paid, today = todayISO()) {
  if (inv.status === 'draft') return 'draft';
  if (inv.status === 'cancelled') return 'cancelled';
  const due = inv.amount_due ?? inv.total;
  if (paid >= due) return 'paid';
  if (inv.due_date && inv.due_date < today) return 'late';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

export function parseRemindDays(str) {
  return [...new Set(String(str || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, b) => b - a);
}

/**
 * Build deadline occurrences: for each obligation, the deadline on `day` of month M
 * covers the activity of month M-1 (the "period").
 */
export function buildDeadlines(obligations, declarations, { fromPeriod, toPeriod, today = todayISO() }) {
  const done = new Map(declarations.map((d) => [`${d.obligation_id}|${d.period}`, d]));
  const out = [];
  for (const o of obligations) {
    for (let p = fromPeriod; p <= toPeriod; p = addMonths(p, 1)) {
      const deadlineMonth = addMonths(p, 1);
      const date = `${deadlineMonth}-${String(o.day).padStart(2, '0')}`;
      const decl = done.get(`${o.id}|${p}`);
      const diff = daysBetween(today, date);
      out.push({
        obligation_id: o.id,
        name: o.name,
        uses_invoices: !!o.uses_invoices,
        remind_days: parseRemindDays(o.remind_days),
        period: p,
        date,
        days_left: diff,
        status: decl ? 'done' : diff < 0 ? 'late' : 'todo',
        done_at: decl ? decl.done_at : null,
        declaration_id: decl ? decl.id : null,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

export function formatNumber(prefix, year, n) {
  return `${prefix}-${year}-${String(n).padStart(4, '0')}`;
}
