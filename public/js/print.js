import { api, html, raw, number, dateFR } from './util.js';
import { LOGO_FULL } from './icons.js';

// ---- French number to words (for "Arrêtée la présente facture à la somme de …") ----
const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
const TENS = ['', 'dix', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

function below100(n) {
  if (n <= 16) return UNITS[n];
  if (n < 20) return 'dix-' + UNITS[n - 10];
  if (n < 70) {
    const t = Math.floor(n / 10), u = n % 10;
    return TENS[t] + (u === 0 ? '' : u === 1 ? '-et-un' : '-' + UNITS[u]);
  }
  if (n < 80) return 'soixante' + (n === 71 ? '-et-onze' : '-' + below100(n - 60));
  if (n === 80) return 'quatre-vingts';
  return 'quatre-vingt-' + below100(n - 80);
}
function below1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  let s = '';
  if (h) s = (h === 1 ? 'cent' : UNITS[h] + '-cent' + (r === 0 ? 's' : ''));
  if (r) s += (s ? '-' : '') + below100(r);
  return s;
}
export function toWords(n) {
  n = Math.round(Math.abs(n));
  if (n === 0) return 'zéro';
  const parts = [];
  const scales = [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'mille']];
  for (const [v, name] of scales) {
    const q = Math.floor(n / v);
    if (q) {
      if (name === 'mille') parts.push(q === 1 ? 'mille' : below1000(q).replace(/(cent|vingt)s$/, '$1') + '-mille');
      else parts.push(below1000(q) + '-' + name + (q > 1 ? 's' : ''));
      n %= v;
    }
  }
  if (n) parts.push(below1000(n));
  return parts.join('-');
}

const fr = (x) => String(x).replace('.', ',');
const REG = { A: 'A — Exonéré', B: 'B — Taxable', D: 'D — Régime d’exception' };
const LONG = { day: 'numeric', month: 'long', year: 'numeric' };

async function main() {
  const sheet = document.getElementById('sheet');
  document.getElementById('print').addEventListener('click', () => window.print());
  const id = Number(new URLSearchParams(location.search).get('id'));
  if (!id) { sheet.innerHTML = '<p class="error">Facture introuvable.</p>'; return; }
  document.getElementById('back').href = `/#/factures/${id}`;
  let inv, s;
  try {
    [inv, s] = await Promise.all([api('GET', `/api/invoices/${id}`), api('GET', '/api/settings')]);
  } catch (e) {
    sheet.innerHTML = html`<p class="error">${e.status === 401 ? 'Connectez-vous d’abord à l’application.' : e.message}</p>`.value;
    return;
  }
  const c = s.company;
  const cl = inv.client || {};
  document.title = `Facture ${inv.number || 'brouillon'} — ${c.name}`;
  const words = toWords(inv.amount_due ?? inv.total);

  sheet.innerHTML = html`
    <header class="head">
      <div class="issuer">
        ${c.logo ? html`<img src="${c.logo}" alt="Logo" />` : html`<span class="brand-logo">${raw(LOGO_FULL)}</span>`}
        <div>
          <h1>${c.name || 'Votre entreprise'}</h1>
          ${c.legal_form ? html`<p>${c.legal_form}</p>` : ''}
          ${c.address || c.city ? html`<p>${[c.address, c.city].filter(Boolean).join(', ')} — Bénin</p>` : ''}
          ${c.phone || c.email ? html`<p>${[c.phone, c.email].filter(Boolean).join(' · ')}</p>` : ''}
          ${c.ifu ? html`<p>IFU <span class="mono">${c.ifu}</span></p>` : ''}
          ${c.rccm ? html`<p>RCCM ${c.rccm}</p>` : ''}
        </div>
      </div>
      <div class="doc-title">
        <h2>Facture</h2>
        <div class="num">${inv.number || 'Sans numéro'}</div>
        ${inv.status === 'cancelled' ? html`<div class="stamp">ANNULÉE</div>` : inv.display_status === 'paid' ? html`<div class="stamp paid">PAYÉE</div>` : inv.status === 'draft' ? html`<div class="stamp draft">BROUILLON</div>` : ''}
      </div>
    </header>
    ${inv.status === 'draft' ? html`<div class="draft-note">Brouillon — document sans valeur comptable. Validez la facture pour lui attribuer un numéro définitif.</div>` : ''}

    <section class="meta-strip">
      <div><div class="lbl">Date d’émission</div><div class="val">${dateFR(inv.issue_date, LONG)}</div></div>
      <div><div class="lbl">Échéance</div><div class="val">${inv.due_date ? dateFR(inv.due_date, LONG) : '—'}</div></div>
      <div><div class="lbl">Activité</div><div class="val">${inv.activity || '—'}</div></div>
      <div><div class="lbl">Régime</div><div class="val">${REG[inv.regime] || 'B — Taxable'}</div></div>
    </section>

    <section class="parties">
      <div class="box">
        <h3>Facturé à</h3>
        <strong>${cl.name || '—'}</strong>
        ${cl.address || cl.city ? html`<p>${[cl.address, cl.city].filter(Boolean).join(', ')}</p>` : ''}
        ${cl.phone ? html`<p>${cl.phone}</p>` : ''}
        ${cl.email ? html`<p>${cl.email}</p>` : ''}
        ${cl.ifu ? html`<p>IFU <span class="mono">${cl.ifu}</span></p>` : ''}
      </div>
    </section>

    <div class="table-scroll"><table>
      <thead><tr><th>Désignation</th><th class="r">Qté</th><th class="r">Prix unitaire HT</th><th class="r">TVA</th><th class="r">Montant HT</th></tr></thead>
      <tbody>${inv.lines.map((l) => html`<tr>
        <td>${l.description}</td><td class="r">${fr(l.qty)}</td><td class="r">${number(l.unit_price)}</td>
        <td class="r">${fr(l.tva_rate)} %</td><td class="r">${number(l.total_ht)}</td></tr>`)}</tbody>
    </table></div>

    <section class="bottom">
      <div class="words">Arrêtée la présente facture à la somme de :
        <strong>${words.charAt(0).toUpperCase() + words.slice(1)} francs CFA (${number(inv.amount_due ?? inv.total)} FCFA)</strong></div>
      <div class="totals">
        <div><span>Total HT</span><span class="r">${number(inv.subtotal)} FCFA</span></div>
        <div><span>TVA</span><span class="r">${number(inv.tva_total)} FCFA</span></div>
        ${inv.aib_rate ? html`<div><span>AIB (${fr(inv.aib_rate)} %)</span><span class="r">${number(inv.aib_total)} FCFA</span></div>` : ''}
        <div class="grand"><span>Total TTC</span><span class="r">${number(inv.total)} FCFA</span></div>
        ${inv.regime === 'D' ? html`<div><span>TVA prise en charge par l’État</span><span class="r">− ${number(inv.tva_total)} FCFA</span></div>
          <div class="grand" style="margin-top:2px"><span>Net à payer</span><span class="r">${number(inv.amount_due)} FCFA</span></div>` : ''}
        ${inv.paid > 0 && inv.remaining > 0 && inv.status === 'issued' ? html`
          <div class="paid"><span>Déjà payé</span><span class="r">${number(inv.paid)} FCFA</span></div>
          <div><strong>Reste à payer</strong><strong class="r">${number(inv.remaining)} FCFA</strong></div>` : ''}
      </div>
    </section>

    ${inv.regime === 'D' ? html`<div class="notes">Facture établie sous régime d’exception (groupe D) : la TVA mentionnée est prise en charge par l’État et n’est pas exigible du client. Montant à régler : ${number(inv.amount_due)} FCFA.</div>` : ''}
    ${inv.regime === 'A' ? html`<div class="notes">Opération exonérée de TVA (groupe A).</div>` : ''}
    ${inv.notes ? html`<div class="notes">${inv.notes}</div>` : ''}
    <div class="sign"><div>Signature et cachet</div></div>
    ${s.invoicing.footer ? html`<footer class="foot">${s.invoicing.footer}</footer>` : ''}`.value;

  if (new URLSearchParams(location.search).get('print') === '1') setTimeout(() => window.print(), 300);
}

main();
