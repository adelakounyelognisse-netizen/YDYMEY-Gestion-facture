import {
  api, html, raw, ic, money, number, dateFR, periodFR, todayISO, addDays, monthBounds, statusBadge, activityTag,
  toast, modal, confirmDialog, formData, busy, emptyState, linkRows, plural, REGIMES, regimeBadge, mpBadge,
  pageHero, photoTile, avatarColor, initials,
} from '../util.js';
import { clientModal } from './clients.js';

const go = (hash) => { location.hash = hash; };
const fr = (x) => String(x).replace('.', ',');

// ======================= LIST =======================
const FILTERS = [
  ['', 'Toutes'], ['unpaid', 'À encaisser'], ['partial', 'Partielles'], ['late', 'En retard'],
  ['paid', 'Payées'], ['draft', 'Brouillons'], ['cancelled', 'Annulées'],
];

export async function invoiceListView(el, ctx) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const state = {
    status: params.get('status') || '',
    q: '',
    period: params.get('period') || 'all',
    client: params.get('client') || '',
    regime: params.get('regime') || '',
  };
  const isMonth = /^\d{4}-\d{2}$/.test(state.period);

  // Global figures for the banner and the tab counters (independent of filters).
  const all = await api('GET', '/api/invoices');
  const year = todayISO().slice(0, 4);
  const issuedAll = all.filter((i) => i.status === 'issued');
  const yearIssued = issuedAll.filter((i) => i.issue_date.startsWith(year));
  const lateAll = issuedAll.filter((i) => i.display_status === 'late');
  const counts = all.reduce((m, i) => { m[i.display_status] = (m[i.display_status] || 0) + 1; return m; }, {});
  counts[''] = all.length;
  const sumOf = (arr, f) => arr.reduce((t, i) => t + f(i), 0);

  el.innerHTML = html`
    ${pageHero({
      image: '/img/auth-btp.jpg', pos: 'center 35%',
      eyebrow: 'Factures',
      title: `${money(sumOf(yearIssued, (i) => i.total))} facturés en ${year}`,
      sub: `${plural(yearIssued.length, 'facture validée', 'factures validées')} cette année, régimes A, B et D confondus.`,
      actions: html`<a class="btn" href="#/exports">${ic('download', 15)}Exporter</a><a class="btn btn-primary" href="#/factures/nouvelle">${ic('plus', 15)}Nouvelle facture</a>`,
      stats: [
        { label: 'Reste à encaisser', value: money(sumOf(issuedAll, (i) => i.remaining)), sub: plural(issuedAll.filter((i) => i.remaining > 0).length, 'facture ouverte', 'factures ouvertes') },
        { label: 'En retard de paiement', value: money(sumOf(lateAll, (i) => i.remaining)), sub: plural(lateAll.length, 'facture à relancer', 'factures à relancer'), tone: lateAll.length ? 'danger' : '' },
        { label: 'TVA facturée (année)', value: money(sumOf(yearIssued, (i) => i.tva_total)) },
        { label: 'Brouillons', value: String(counts.draft || 0), sub: 'à finaliser', tone: counts.draft ? 'warn' : '' },
      ],
    })}
    <div class="card">
      <div class="toolbar" style="border-bottom:1px solid var(--border)">
        <div class="seg" role="tablist" aria-label="Filtrer par statut">
          ${FILTERS.map(([v, l]) => html`<button role="tab" class="${v === state.status ? 'active' : ''}" aria-selected="${v === state.status}" data-status="${v}">${l}${counts[v] ? html` <span class="count">${counts[v]}</span>` : ''}</button>`)}
        </div>
      </div>
      <div class="toolbar">
        <label class="search"><span class="sr-only">Rechercher</span>${ic('search', 16)}<input class="input" type="search" placeholder="Rechercher un numéro ou un client" data-q /></label>
        <select class="select" data-period aria-label="Période">
          <option value="all">Toutes les dates</option>
          <option value="month">Ce mois-ci</option>
          <option value="prev">Mois dernier</option>
          <option value="year">Cette année</option>
          ${isMonth ? html`<option value="${state.period}">${periodFR(state.period)}</option>` : ''}
        </select>
        <select class="select" data-regime aria-label="Régime">
          <option value="">Tous les régimes</option>
          ${Object.values(REGIMES).map((r) => html`<option value="${r.code}" ${state.regime === r.code ? 'selected' : ''}>${r.code} — ${r.label}</option>`)}
        </select>
        ${state.client ? html`<button class="btn btn-sm" data-clear-client>${ic('x', 14)}Retirer le filtre client</button>` : ''}
        <span class="grow"></span>
        <span class="muted tabular" data-summary style="font-size:13px"></span>
      </div>
      <div data-table>${raw('<div class="loading"><div class="spinner"></div></div>')}</div>
    </div>
    <div class="tiles">
      ${photoTile({ image: '/img/auth-fournitures.jpg', pos: 'center 40%', title: 'Préparer la déclaration', text: 'Exportez les factures du mois en CSV, avec HT, TVA, AIB et IFU des clients.', href: '#/exports', cta: 'Exports', icon: 'download' })}
      ${photoTile({ image: '/img/auth-restauration-ydymef.jpg', pos: 'center 30%', title: 'Suivre les échéances', text: 'TVA, AIB et dossiers MP du régime D : toutes vos dates limites au même endroit.', href: '#/echeances', cta: 'Échéances', icon: 'calendar' })}
    </div>`.value;

  el.querySelector('[data-period]').value = state.period;
  const table = el.querySelector('[data-table]');
  const summary = el.querySelector('[data-summary]');
  let timer;

  async function load() {
    const qs = new URLSearchParams();
    if (state.status) qs.set('status', state.status);
    if (state.q) qs.set('q', state.q);
    if (state.client) qs.set('client_id', state.client);
    if (state.regime) qs.set('regime', state.regime);
    const today = todayISO();
    const set = (b) => { qs.set('from', b.from); qs.set('to', b.to); };
    if (state.period === 'month') set(monthBounds(today));
    if (state.period === 'prev') set(monthBounds(addDays(monthBounds(today).from, -1)));
    if (/^\d{4}-\d{2}$/.test(state.period)) set(monthBounds(`${state.period}-01`));
    if (state.period === 'year') set({ from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` });
    let rows;
    try { rows = await api('GET', `/api/invoices?${qs}`); } catch (e) { toast(e.message, 'err'); return; }
    const issued = rows.filter((r) => r.status === 'issued');
    const sum = issued.reduce((a, r) => ({ total: a.total + r.total, rem: a.rem + r.remaining }), { total: 0, rem: 0 });
    summary.textContent = rows.length ? `${plural(rows.length, 'facture', 'factures')} · ${money(sum.total)} · reste ${money(sum.rem)}` : '';
    const filtered = state.status || state.q || state.period !== 'all' || state.client;
    table.innerHTML = (rows.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>Numéro</th><th>Client</th><th class="hide-xs">Émise le</th><th class="hide-xs">Échéance</th><th>Statut</th><th class="num">Montant TTC</th><th class="num hide-xs">Reste dû</th></tr></thead>
        <tbody>${rows.map((i) => html`
          <tr data-href="#/factures/${i.id}" class="${i.status === 'cancelled' ? 'dim' : ''}">
            <td><div class="cell-main" style="display:flex;gap:8px;align-items:center">${regimeBadge(i.regime)}<span class="mono">${i.number || 'Brouillon'}</span></div>${i.declared_at ? html`<div class="cell-sub" style="display:flex;gap:4px;align-items:center">${ic('lock', 12)}Déclarée</div>` : ''}</td>
            <td><div class="inv-client"><span class="mini-avatar" style="background:${avatarColor(i.client_name || '')}">${initials(i.client_name || '—')}</span><div><div class="cell-main" style="white-space:normal">${i.client_name || '—'}</div><div class="cell-sub">${i.activity || ''}</div></div></div></td>
            <td class="nowrap hide-xs">${dateFR(i.issue_date)}</td>
            <td class="nowrap hide-xs ${i.display_status === 'late' ? '' : 'ink-2'}" style="${i.display_status === 'late' ? 'color:var(--danger)' : ''}">${i.due_date ? dateFR(i.due_date) : '—'}</td>
            <td><div style="display:flex;gap:4px;flex-wrap:wrap">${statusBadge(i.display_status)}${i.mp_state && i.mp_state !== 'awaiting_payment' ? mpBadge(i) : ''}</div></td>
            <td class="num"><span class="cell-main">${money(i.total)}</span>${i.regime === 'D' ? html`<div class="cell-sub">client : ${money(i.amount_due)}</div>` : ''}
              ${i.status === 'issued' ? html`<div class="pay-mini ${i.display_status === 'late' ? 'late' : ''}" title="${Math.round((i.paid / (i.amount_due || 1)) * 100)} % encaissé"><span style="width:${Math.min(100, Math.round((i.paid / (i.amount_due || 1)) * 100))}%"></span></div>` : ''}</td>
            <td class="num hide-xs ink-2">${i.status === 'issued' && i.remaining ? money(i.remaining) : '—'}</td>
          </tr>`)}</tbody></table></div>`
      : filtered ? emptyState('search', 'Aucun résultat', 'Aucune facture ne correspond à ces filtres.')
        : emptyState('file', 'Aucune facture', 'Vos factures apparaîtront ici.', html`<a class="btn btn-primary" href="#/factures/nouvelle">${ic('plus', 16)}Nouvelle facture</a>`)).value;
    linkRows(table);
  }

  el.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    state.status = b.dataset.status;
    el.querySelectorAll('[data-status]').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', String(x === b)); });
    load();
  }));
  el.querySelector('[data-q]').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = e.target.value.trim(); load(); }, 220);
  });
  el.querySelector('[data-period]').addEventListener('change', (e) => { state.period = e.target.value; load(); });
  el.querySelector('[data-regime]').addEventListener('change', (e) => { state.regime = e.target.value; load(); });
  el.querySelector('[data-clear-client]')?.addEventListener('click', () => go('#/factures'));
  await load();
}

// ======================= EDITOR =======================
function lineRow(l, defaultTva) {
  const rate = l.tva_rate ?? defaultTva;
  const rates = [...new Set([0, 18, Number(defaultTva), Number(rate)])].sort((a, b) => a - b);
  return html`
    <tr data-line>
      <td class="c-desc"><input name="description" value="${l.description || ''}" maxlength="300" placeholder="Désignation de la prestation ou du produit" aria-label="Désignation" /></td>
      <td class="c-qty"><input name="qty" type="number" min="0" step="any" value="${l.qty ?? 1}" aria-label="Quantité" /></td>
      <td class="c-pu"><input name="unit_price" type="number" min="0" step="1" value="${l.unit_price ?? ''}" placeholder="0" aria-label="Prix unitaire HT" /></td>
      <td class="c-tva"><select name="tva_rate" aria-label="Taux de TVA">${rates.map((r) => html`<option value="${r}" ${r === Number(rate) ? 'selected' : ''}>${fr(r)} %</option>`)}</select></td>
      <td class="c-tot" data-total>0</td>
      <td class="c-act"><button type="button" class="icon-btn sm" data-remove title="Supprimer la ligne" aria-label="Supprimer la ligne">${ic('trash', 15)}</button></td>
    </tr>`;
}

export async function invoiceFormView(el, ctx, invoiceId) {
  const s = ctx.settings;
  const [clients, inv] = await Promise.all([
    api('GET', '/api/clients'),
    invoiceId ? api('GET', `/api/invoices/${invoiceId}`) : null,
  ]);
  if (inv && (inv.status === 'cancelled' || inv.declared_at)) {
    el.innerHTML = html`<div class="card">${emptyState('lock', 'Cette facture n’est plus modifiable',
      inv.status === 'cancelled' ? 'Elle a été annulée.' : 'Elle est incluse dans une déclaration.',
      html`<a class="btn" href="#/factures/${inv.id}">Retour à la facture</a>`)}</div>`.value;
    return;
  }
  const isDraft = !inv || inv.status === 'draft';
  const issueDate = inv?.issue_date || todayISO();
  const v = {
    client_id: inv?.client_id || new URLSearchParams(location.hash.split('?')[1] || '').get('client') || '',
    activity: inv?.activity ?? (s.company.activities[0] || ''),
    issue_date: issueDate,
    due_date: inv ? inv.due_date || '' : addDays(issueDate, Number(s.invoicing.payment_days) || 0),
    aib_rate: inv?.aib_rate ?? s.invoicing.default_aib,
    regime: inv?.regime || s.invoicing.default_regime || 'B',
    notes: inv?.notes || '',
    lines: inv?.lines?.length ? inv.lines : [{ description: '', qty: 1, unit_price: '', tva_rate: s.invoicing.default_tva }],
  };
  const numberPreview = inv?.number || (await api('GET', `/api/invoices/next-number?date=${issueDate}`)).number;
  const activities = [...new Set([...s.company.activities, v.activity].filter(Boolean))];
  const aibRates = [...new Set([0, 1, 5, Number(s.invoicing.default_aib), Number(v.aib_rate)])].sort((a, b) => a - b);
  const back = inv ? `#/factures/${inv.id}` : '#/factures';

  el.innerHTML = html`
    <a class="back-link" href="${back}">${ic('arrowLeft', 14)}${inv ? 'Retour à la facture' : 'Factures'}</a>
    <form class="editor" novalidate data-form>
      <div>
        <div class="card">
          <div class="card-head bordered"><div><h2>Régime de facturation</h2><p>Détermine la TVA facturée et le montant que paie le client</p></div></div>
          <div class="card-body">
            <div class="regime-picker" role="radiogroup" aria-label="Régime de facturation">
              ${Object.values(REGIMES).map((r) => html`<label class="regime-opt">
                <input type="radio" name="regime" value="${r.code}" ${v.regime === r.code ? 'checked' : ''} />
                <span class="ro-head"><span class="ro-code">${r.code}</span>${r.label}</span>
                <p>${r.hint}</p></label>`)}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head bordered"><div><h2>Client et dates</h2></div></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field full"><label for="f-client">Client</label>
                <select id="f-client" name="client_id">
                  <option value="">Choisir un client…</option>
                  ${clients.map((c) => html`<option value="${c.id}" ${String(c.id) === String(v.client_id) ? 'selected' : ''}>${c.name}${c.city ? ` — ${c.city}` : ''}</option>`)}
                  <option value="__new">+ Ajouter un nouveau client</option>
                </select></div>
              <div class="field"><label for="f-issue">Date d’émission</label><input id="f-issue" type="date" name="issue_date" value="${v.issue_date}" required /></div>
              <div class="field"><label for="f-due">Échéance de paiement</label><input id="f-due" type="date" name="due_date" value="${v.due_date}" />
                <span class="hint">Délai par défaut : ${s.invoicing.payment_days} jours</span></div>
              <div class="field"><label for="f-activity">Activité</label>
                <select id="f-activity" name="activity">
                  ${activities.map((a) => html`<option ${a === v.activity ? 'selected' : ''}>${a}</option>`)}
                  <option value="" ${v.activity ? '' : 'selected'}>Aucune</option>
                </select></div>
              <div class="field"><label for="f-aib">AIB</label>
                <select id="f-aib" name="aib_rate">${aibRates.map((r) => html`<option value="${r}" ${r === Number(v.aib_rate) ? 'selected' : ''}>${r ? `${fr(r)} % du montant HT` : 'Non applicable'}</option>`)}</select></div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head bordered"><div><h2>Lignes</h2><p>Prix unitaires hors taxes, en FCFA · Entrée pour ajouter une ligne</p></div></div>
          <div class="card-body" style="padding-top:8px">
            <div class="table-wrap"><table class="lines">
              <thead><tr><th class="c-desc">Désignation</th><th class="c-qty num">Qté</th><th class="c-pu num">Prix unitaire</th><th class="c-tva">TVA</th><th class="c-tot num">Total TTC</th><th class="c-act"></th></tr></thead>
              <tbody data-lines>${v.lines.map((l) => lineRow(l, s.invoicing.default_tva))}</tbody>
            </table></div>
            <button type="button" class="add-line" data-add>${ic('plus', 15)}Ajouter une ligne</button>
          </div>
        </div>

        <div class="card">
          <div class="card-body">
            <div class="field"><label for="f-notes">Conditions et mentions <span class="muted" style="font-weight:400">— facultatif</span></label>
              <textarea id="f-notes" name="notes" maxlength="1000" placeholder="Ex. : paiement par virement ou Mobile Money sous 15 jours">${v.notes}</textarea></div>
          </div>
        </div>
      </div>

      <aside class="summary">
        <div class="card">
          <div class="card-body">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
              <div><div class="muted" style="font-size:12px">${isDraft ? 'Numéro prévu' : 'Numéro'}</div><div class="mono" style="font-weight:600;font-size:15px" data-number>${numberPreview}</div></div>
              ${isDraft ? html`<span class="badge">Brouillon</span>` : statusBadge(inv.display_status)}
            </div>
            <div class="sum-row"><span>Total HT</span><span data-t="subtotal">0</span></div>
            <div class="sum-row"><span>TVA</span><span data-t="tva">0</span></div>
            <div class="sum-row" data-aib-row><span data-t="aib-label">AIB</span><span data-t="aib">0</span></div>
            <div class="sum-row total"><span>Total TTC</span><span data-t="total">0</span></div>
            <div class="sum-row due" data-due-row hidden><span>Net à payer par le client</span><span data-t="due">0</span></div>
            <p class="cell-sub" data-regime-note style="margin-top:10px;white-space:normal"></p>
            <p class="form-error" data-error></p>
            <div style="display:grid;gap:8px;margin-top:18px">
              ${isDraft ? html`
                <button type="button" class="btn btn-primary btn-lg" data-save="issue">${ic('check', 16)}Valider la facture</button>
                <button type="button" class="btn" data-save="draft">Enregistrer comme brouillon</button>`
              : html`<button type="button" class="btn btn-primary btn-lg" data-save="update">Enregistrer les modifications</button>`}
              <a class="btn btn-ghost" href="${back}">Annuler</a>
            </div>
          </div>
          ${isDraft ? html`<div class="card-foot" style="justify-content:flex-start;font-size:12.5px;color:var(--ink-3);gap:8px">${ic('info', 14)}<span>Une fois validée, la facture reçoit son numéro définitif.</span></div>` : ''}
        </div>
      </aside>
    </form>`.value;

  const form = el.querySelector('[data-form]');
  const tbody = el.querySelector('[data-lines]');
  const clientSel = el.querySelector('#f-client');
  const issueInput = el.querySelector('#f-issue');
  const dueInput = el.querySelector('#f-due');
  const q = (sel) => el.querySelector(sel);
  let lastClient = clientSel.value;

  const readLines = () => [...tbody.querySelectorAll('[data-line]')].map((tr) => ({
    description: tr.querySelector('[name=description]').value.trim(),
    qty: Number(tr.querySelector('[name=qty]').value) || 0,
    unit_price: Math.round(Number(tr.querySelector('[name=unit_price]').value) || 0),
    tva_rate: regimeOf() === 'A' ? 0 : Number(tr.querySelector('[name=tva_rate]').value) || 0,
  }));

  const regimeOf = () => (form.querySelector('[name=regime]:checked') || {}).value || 'B';
  function recalc() {
    let sub = 0, tva = 0;
    const regime = regimeOf();
    tbody.querySelectorAll('[data-line]').forEach((tr) => {
      const sel = tr.querySelector('[name=tva_rate]');
      sel.disabled = regime === 'A';
      const ht = Math.round((Number(tr.querySelector('[name=qty]').value) || 0) * Math.round(Number(tr.querySelector('[name=unit_price]').value) || 0));
      const t = regime === 'A' ? 0 : Math.round((ht * (Number(sel.value) || 0)) / 100);
      sub += ht; tva += t;
      tr.querySelector('[data-total]').textContent = number(ht + t);
    });
    const aibRate = Number(q('#f-aib').value) || 0;
    const aib = Math.round((sub * aibRate) / 100);
    q('[data-t=subtotal]').textContent = money(sub);
    q('[data-t=tva]').textContent = money(tva);
    q('[data-aib-row]').hidden = !aibRate;
    q('[data-t=aib-label]').textContent = `AIB (${fr(aibRate)} %)`;
    q('[data-t=aib]').textContent = money(aib);
    q('[data-t=total]').textContent = money(sub + tva + aib);
    q('[data-due-row]').hidden = regime !== 'D';
    q('[data-t=due]').textContent = money(sub + aib);
    q('[data-regime-note]').textContent = regime === 'D'
      ? `TVA de ${money(tva)} prise en charge par l’État : à récupérer via un dossier de crédit MP à la MFRE, dans les 6 mois suivant le paiement.`
      : regime === 'A' ? 'Facture exonérée : aucune TVA n’est facturée.' : '';
  }

  form.addEventListener('input', recalc);
  form.addEventListener('change', recalc);
  const addLine = () => {
    tbody.insertAdjacentHTML('beforeend', lineRow({ qty: 1, tva_rate: s.invoicing.default_tva }, s.invoicing.default_tva).value);
    tbody.lastElementChild.querySelector('input').focus();
    recalc();
  };
  q('[data-add]').addEventListener('click', addLine);
  // Enter inside a line moves on like a spreadsheet: adds a line from the last row.
  tbody.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) {
      e.preventDefault();
      if (e.target.closest('tr') === tbody.lastElementChild) addLine();
    }
  });
  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    if (tbody.children.length === 1) tbody.querySelectorAll('input').forEach((i) => { i.value = i.name === 'qty' ? 1 : ''; });
    else btn.closest('tr').remove();
    recalc();
  });
  clientSel.addEventListener('change', async () => {
    if (clientSel.value !== '__new') { lastClient = clientSel.value; return; }
    const c = await clientModal();
    if (c) {
      clientSel.querySelector('option[value="__new"]').insertAdjacentHTML('beforebegin', html`<option value="${c.id}">${c.name}</option>`.value);
      clientSel.value = String(c.id);
      lastClient = clientSel.value;
      toast('Client ajouté');
    } else clientSel.value = lastClient;
  });
  let dueAuto = !inv;
  dueInput.addEventListener('input', () => { dueAuto = false; });
  issueInput.addEventListener('change', async () => {
    if (dueAuto && issueInput.value) dueInput.value = addDays(issueInput.value, Number(s.invoicing.payment_days) || 0);
    if (isDraft && issueInput.value) {
      try { q('[data-number]').textContent = (await api('GET', `/api/invoices/next-number?date=${issueInput.value}`)).number; } catch { /* ignore */ }
    }
  });

  el.querySelectorAll('[data-save]').forEach((btn) => btn.addEventListener('click', async () => {
    const mode = btn.dataset.save;
    const err = q('[data-error]');
    err.textContent = '';
    const body = { ...formData(form), lines: readLines(), issue: mode === 'issue' };
    if (body.client_id === '__new') body.client_id = '';
    if (mode === 'issue' && !(await confirmDialog('Valider cette facture ?',
      'Elle recevra un numéro définitif. Vous pourrez encore la corriger tant qu’elle n’est pas déclarée.', 'Valider'))) return;
    await busy(btn, async () => {
      try {
        const saved = inv ? await api('PUT', `/api/invoices/${inv.id}`, body) : await api('POST', '/api/invoices', body);
        toast(mode === 'issue' ? `Facture ${saved.number} validée` : mode === 'draft' ? 'Brouillon enregistré' : 'Modifications enregistrées');
        ctx.refreshBadges();
        ctx.reminder.refresh();
        go(`#/factures/${saved.id}`);
      } catch (ex) { err.textContent = ex.message; }
    });
  }));
  recalc();
}

// ======================= DETAIL =======================
export async function invoiceDetailView(el, ctx, invoiceId) {
  const inv = await api('GET', `/api/invoices/${invoiceId}`);
  const acts = ctx.settings.company.activities;
  const editable = inv.status !== 'cancelled' && !inv.declared_at;
  const reload = () => invoiceDetailView(el, ctx, invoiceId);
  const paidPct = inv.amount_due ? Math.min(100, Math.round((inv.paid / inv.amount_due) * 100)) : 0;
  const cl = inv.client || {};
  const long = { day: 'numeric', month: 'long', year: 'numeric' };

  el.innerHTML = html`
    <a class="back-link" href="#/factures">${ic('arrowLeft', 14)}Factures</a>
    <div class="page-head">
      <div><h2><span class="mono">${inv.number || 'Brouillon'}</span> ${statusBadge(inv.display_status)}</h2>
        <p>${REGIMES[inv.regime].long} · ${cl.name || 'Client non renseigné'} · émise le ${dateFR(inv.issue_date, long)}</p></div>
      <div class="actions">
        ${inv.status === 'draft' ? html`<button class="btn btn-danger-ghost" data-delete>${ic('trash', 15)}Supprimer</button>` : ''}
        ${inv.status === 'issued' && !inv.declared_at ? html`<button class="btn btn-danger-ghost" data-cancel>${ic('ban', 15)}Annuler</button>` : ''}
        ${editable ? html`<a class="btn ${inv.status === 'draft' ? 'btn-primary' : ''}" href="#/factures/${inv.id}/modifier">${ic('pencil', 15)}${inv.status === 'draft' ? 'Finaliser' : 'Modifier'}</a>` : ''}
        ${inv.status !== 'draft' ? html`<a class="btn btn-primary" href="/facture.html?id=${inv.id}" target="_blank" rel="noopener">${ic('printer', 15)}Imprimer / PDF</a>` : ''}
      </div>
    </div>
    ${inv.declared_at ? html`<div class="banner info">${ic('lock', 18)}<div class="b-text"><strong>Facture déclarée</strong><span class="b-sub">Incluse dans une déclaration du ${dateFR(inv.declared_at, long)}. Elle n’est plus modifiable ; les paiements restent saisissables.</span></div></div>` : ''}
    ${inv.status === 'cancelled' ? html`<div class="banner neutral">${ic('ban', 18)}<div class="b-text"><strong>Facture annulée</strong><span class="b-sub">Elle n’entre plus dans vos totaux. Son numéro reste réservé pour garantir une numérotation continue.</span></div></div>` : ''}

    <div class="grid grid-main">
      <div class="card doc">
        <div class="doc-top">
          <div><div class="lbl">Facturé à</div><div class="val">${cl.name || '—'}</div>
            ${cl.city || cl.address ? html`<div class="ink-2" style="font-size:13px">${[cl.address, cl.city].filter(Boolean).join(', ')}</div>` : ''}
            ${cl.ifu ? html`<div class="ink-2" style="font-size:13px">IFU ${cl.ifu}</div>` : ''}</div>
          <div><div class="lbl">Émise le</div><div class="val">${dateFR(inv.issue_date)}</div></div>
          <div><div class="lbl">Échéance</div><div class="val" style="${inv.display_status === 'late' ? 'color:var(--danger)' : ''}">${inv.due_date ? dateFR(inv.due_date) : '—'}</div></div>
          <div><div class="lbl">Activité</div><div class="val">${activityTag(inv.activity, acts)}</div></div>
        </div>
        <div class="table-wrap"><table class="table flush-top" style="margin-top:8px">
          <thead><tr><th style="background:none;padding-left:0">Désignation</th><th class="num" style="background:none">Qté</th><th class="num hide-xs" style="background:none">PU HT</th><th class="num hide-xs" style="background:none">TVA</th><th class="num" style="background:none;padding-right:0">Total HT</th></tr></thead>
          <tbody>${inv.lines.length ? inv.lines.map((l) => html`<tr>
            <td style="padding-left:0">${l.description}</td><td class="num">${fr(l.qty)}</td><td class="num hide-xs">${number(l.unit_price)}</td>
            <td class="num hide-xs">${fr(l.tva_rate)} %</td><td class="num" style="padding-right:0">${number(l.total_ht)}</td></tr>`)
            : raw('<tr><td colspan="5" class="muted" style="padding-left:0">Aucune ligne</td></tr>')}</tbody>
        </table></div>
        <div class="doc-totals">
          <div class="sum-row"><span>Total HT</span><span>${money(inv.subtotal)}</span></div>
          <div class="sum-row"><span>TVA</span><span>${money(inv.tva_total)}</span></div>
          ${inv.aib_rate ? html`<div class="sum-row"><span>AIB (${fr(inv.aib_rate)} %)</span><span>${money(inv.aib_total)}</span></div>` : ''}
          <div class="sum-row total"><span>Total TTC</span><span>${money(inv.total)}</span></div>
          ${inv.regime === 'D' ? html`<div class="sum-row"><span>TVA prise en charge par l’État</span><span>− ${money(inv.tva_total)}</span></div>
            <div class="sum-row due"><span>Net à payer par le client</span><span>${money(inv.amount_due)}</span></div>` : ''}
          ${inv.regime === 'A' ? html`<p class="cell-sub" style="text-align:right;margin-top:6px">Exonéré de TVA</p>` : ''}
        </div>
        ${inv.notes ? html`<p class="ink-2" style="margin-top:20px;white-space:pre-line;font-size:13px;border-top:1px solid var(--border);padding-top:16px">${inv.notes}</p>` : ''}
      </div>

      <div class="stack">
        ${inv.status === 'issued' ? html`
        <div class="card">
          <div class="card-head"><div><h2>Encaissement</h2></div><span class="muted tabular" style="font-size:13px">${paidPct} %</span></div>
          <div class="card-body" style="padding-top:0">
            <div class="muted" style="font-size:12.5px">Reste à encaisser</div>
            <div class="pay-amount">${money(inv.remaining)}</div>
            <div class="progress" style="margin:12px 0 6px"><span style="width:${paidPct}%"></span></div>
            <div class="cell-sub">${money(inv.paid)} reçus sur ${money(inv.amount_due)}${inv.regime === 'D' ? ' (montant HT payé par le client)' : ''}</div>
          </div>
          ${inv.payments.length ? html`<ul class="list" style="border-top:1px solid var(--border)">${inv.payments.map((p) => html`
            <li class="list-item"><div class="li-main"><div class="li-title tabular">${money(p.amount)}</div>
              <div class="li-sub">${dateFR(p.date)}${p.method ? ` · ${p.method}` : ''}${p.note ? ` · ${p.note}` : ''}</div></div>
              <button class="icon-btn sm" data-del-payment="${p.id}" title="Supprimer ce paiement" aria-label="Supprimer ce paiement">${ic('trash', 15)}</button></li>`)}</ul>` : ''}
          ${inv.remaining > 0 ? html`<div class="card-foot"><button class="btn btn-primary btn-block" data-pay>${ic('wallet', 16)}Enregistrer un paiement</button></div>` : ''}
        </div>` : ''}
        ${inv.mp_state ? mpCard(inv) : ''}
        ${inv.status === 'draft' ? html`<div class="card"><div class="card-body">
          <h2 style="font-size:15px">Brouillon</h2><p class="ink-2" style="margin:6px 0 14px;font-size:13.5px">Ce brouillon n’a pas encore de numéro et n’apparaît pas dans vos totaux.</p>
          <a class="btn btn-primary btn-block" href="#/factures/${inv.id}/modifier">Finaliser et valider</a></div></div>` : ''}
        <div class="card">
          <div class="card-head"><h2>Client</h2>${cl.id ? html`<a class="btn btn-sm btn-ghost" href="#/factures?client=${cl.id}">Ses factures ${ic('chevronRight', 14)}</a>` : ''}</div>
          <div class="card-body" style="padding-top:0"><dl class="kv">
            <dt>Nom</dt><dd>${cl.name || '—'}</dd>
            <dt>IFU</dt><dd class="mono">${cl.ifu || '—'}</dd>
            <dt>Téléphone</dt><dd>${cl.phone || '—'}</dd>
            <dt>E-mail</dt><dd>${cl.email || '—'}</dd>
          </dl></div>
        </div>
      </div>
    </div>`.value;

  el.querySelector('[data-mp-deposit]')?.addEventListener('click', async () => {
    if (await mpModal(inv, 'deposited')) { toast('Dépôt du dossier MP enregistré'); ctx.reminder.refresh(); reload(); }
  });
  el.querySelector('[data-mp-obtain]')?.addEventListener('click', async () => {
    if (await mpModal(inv, 'obtained')) { toast('Crédit MP enregistré'); ctx.reminder.refresh(); reload(); }
  });
  el.querySelector('[data-mp-undo]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const back = inv.mp_state === 'obtained' ? { status: 'deposited' } : { status: null };
    if (!(await confirmDialog('Revenir à l’étape précédente ?', 'Le suivi MP de cette facture sera remis à l’étape précédente.', 'Confirmer'))) return;
    await busy(btn, async () => { await api('PUT', `/api/invoices/${inv.id}/mp`, back); ctx.reminder.refresh(); reload(); });
  });
  el.querySelector('[data-pay]')?.addEventListener('click', async () => {
    if (await paymentModal(inv)) { toast('Paiement enregistré'); ctx.refreshBadges(); reload(); }
  });
  el.querySelectorAll('[data-del-payment]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer ce paiement ?', 'Le reste à encaisser sera recalculé.', 'Supprimer', true))) return;
    await busy(b, async () => { await api('DELETE', `/api/payments/${b.dataset.delPayment}`); toast('Paiement supprimé'); ctx.refreshBadges(); reload(); });
  }));
  el.querySelector('[data-cancel]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await confirmDialog('Annuler cette facture ?', `La facture ${inv.number} sera marquée comme annulée et sortira de vos totaux. Son numéro reste réservé. Cette action est définitive.`, 'Annuler la facture', true))) return;
    await busy(btn, async () => { await api('POST', `/api/invoices/${inv.id}/cancel`); toast('Facture annulée'); ctx.refreshBadges(); reload(); });
  });
  el.querySelector('[data-delete]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await confirmDialog('Supprimer ce brouillon ?', 'Le brouillon sera supprimé définitivement.', 'Supprimer', true))) return;
    await busy(btn, async () => { await api('DELETE', `/api/invoices/${inv.id}`); toast('Brouillon supprimé'); go('#/factures'); });
  });
}

function paymentModal(inv) {
  return modal('Enregistrer un paiement', html`
    <form novalidate>
      <div class="form-grid">
        <div class="field full"><label for="p-amount">Montant reçu (FCFA)</label><input id="p-amount" name="amount" type="number" min="1" max="${inv.remaining}" step="1" value="${inv.remaining}" required />
          <span class="hint">Reste à encaisser : ${money(inv.remaining)}</span></div>
        <div class="field"><label for="p-date">Date</label><input id="p-date" name="date" type="date" value="${todayISO()}" required /></div>
        <div class="field"><label for="p-method">Moyen de paiement</label><select id="p-method" name="method">
          <option>Virement</option><option>Mobile Money</option><option>Espèces</option><option>Chèque</option><option>Autre</option></select></div>
        <div class="field full"><label for="p-note">Référence <span class="muted" style="font-weight:400">— facultatif</span></label><input id="p-note" name="note" maxlength="200" placeholder="N° de transaction, de chèque…" /></div>
      </div>
      <p class="form-error" data-error></p>
      <div class="form-actions"><button type="button" class="btn" data-cancel>Annuler</button><button type="submit" class="btn btn-primary">Enregistrer</button></div>
    </form>`.value, (body, close) => {
    const form = body.querySelector('form');
    body.querySelector('[data-cancel]').addEventListener('click', () => close(false));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try { await api('POST', `/api/invoices/${inv.id}/payments`, formData(form)); close(true); }
      catch (ex) { form.querySelector('[data-error]').textContent = ex.message; }
      finally { btn.disabled = false; }
    });
  });
}

function mpCard(inv) {
  const st = inv.mp_state;
  const order = ['awaiting_payment', 'to_file', 'deposited', 'obtained'];
  const at = order.indexOf(st);
  const cls = (k) => (at > k ? 'done' : at === k ? 'current' : '');
  const late = st === 'to_file' && inv.mp_days_left < 0;
  return html`<div class="card">
    <div class="card-head"><div><h2>Récupération de la TVA</h2><p>Régime D · ${money(inv.tva_total)} à récupérer</p></div>${mpBadge(inv)}</div>
    <div class="card-body" style="padding-top:0">
      <ol class="steps">
        <li class="step ${cls(0)}"><span class="dot">${ic('wallet', 12)}</span><div><div class="st-title">Paiement du HT par le client</div>
          <div class="st-sub">${inv.mp_paid_on ? `Soldé le ${dateFR(inv.mp_paid_on)}` : `Reste ${money(inv.remaining)} à encaisser`}</div></div></li>
        <li class="step ${cls(1)}"><span class="dot">${ic('file', 12)}</span><div><div class="st-title">Dépôt du dossier de crédit MP à la MFRE</div>
          <div class="st-sub" style="${late ? 'color:var(--danger)' : ''}">${inv.mp_deposited_at ? `Déposé le ${dateFR(inv.mp_deposited_at)}${inv.mp_reference ? ` · réf. ${inv.mp_reference}` : ''}`
            : inv.mp_deadline ? `Au plus tard le ${dateFR(inv.mp_deadline, { day: 'numeric', month: 'long', year: 'numeric' })} (${late ? `dépassé de ${plural(-inv.mp_days_left, 'jour', 'jours')}` : `${plural(inv.mp_days_left, 'jour', 'jours')} restants`})`
              : 'Délai de 6 mois à compter du paiement complet'}</div></div></li>
        <li class="step ${cls(3) || (st === 'deposited' ? 'current' : '')}"><span class="dot">${ic('check', 12)}</span><div><div class="st-title">Crédit MP obtenu, à présenter aux impôts</div>
          <div class="st-sub">${inv.mp_obtained_at ? `Obtenu le ${dateFR(inv.mp_obtained_at)}` : 'Sans ce document, la TVA reste considérée comme due'}</div></div></li>
      </ol>
    </div>
    <div class="card-foot">
      ${st === 'deposited' || st === 'obtained' ? html`<button class="btn btn-sm btn-ghost" data-mp-undo>Annuler la dernière étape</button>` : ''}
      ${st === 'to_file' ? html`<button class="btn btn-sm btn-primary" data-mp-deposit>Dossier déposé</button>` : ''}
      ${st === 'awaiting_payment' ? html`<span class="cell-sub" style="margin-right:auto">Le dossier se dépose une fois le HT encaissé.</span>` : ''}
      ${st === 'deposited' ? html`<button class="btn btn-sm btn-primary" data-mp-obtain>Crédit obtenu</button>` : ''}
    </div>
  </div>`;
}

function mpModal(inv, status) {
  const deposit = status === 'deposited';
  return modal(deposit ? 'Dossier MP déposé à la MFRE' : 'Crédit MP obtenu', html`
    <form novalidate>
      <div class="form-grid">
        <div class="field"><label for="mp-date">${deposit ? 'Date de dépôt' : 'Date d’obtention'}</label><input id="mp-date" name="date" type="date" value="${todayISO()}" required /></div>
        <div class="field"><label for="mp-ref">Référence <span class="muted" style="font-weight:400">— facultatif</span></label><input id="mp-ref" name="reference" value="${inv.mp_reference || ''}" maxlength="80" placeholder="N° de dossier ou de certificat" /></div>
      </div>
      <p class="form-error" data-error></p>
      <div class="form-actions"><button type="button" class="btn" data-cancel>Annuler</button><button type="submit" class="btn btn-primary">Enregistrer</button></div>
    </form>`.value, (body, close) => {
    const form = body.querySelector('form');
    body.querySelector('[data-cancel]').addEventListener('click', () => close(false));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(form);
      const payload = deposit ? { status, deposited_at: d.date, reference: d.reference } : { status, obtained_at: d.date, reference: d.reference };
      try { await api('PUT', `/api/invoices/${inv.id}/mp`, payload); close(true); }
      catch (ex) { form.querySelector('[data-error]').textContent = ex.message; }
    });
  });
}
