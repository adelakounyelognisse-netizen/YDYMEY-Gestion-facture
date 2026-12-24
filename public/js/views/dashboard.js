import {
  api, html, raw, ic, money, number, compact, dateFR, periodFR, monthShort, statusBadge, activityColor,
  emptyState, linkRows, plural, regimeBadge,
} from '../util.js';

const PERIOD_KEY = 'fb_dash_period_v1';
const PERIODS = [['month', 'Ce mois'], ['quarter', 'Ce trimestre'], ['year', 'Cette année']];
const store = {
  get() { try { return localStorage.getItem(PERIOD_KEY) || 'month'; } catch { return 'month'; } },
  set(v) { try { localStorage.setItem(PERIOD_KEY, v); } catch { /* ignore */ } },
};

/** Compact deadline row (also used elsewhere). */
export function deadlineRow(d) {
  const day = Number(d.date.slice(8, 10));
  const mon = dateFR(d.date, { month: 'short' }).replace('.', '');
  const tone = d.status === 'late' ? 'danger' : d.days_left <= 5 ? 'warn' : '';
  const when = d.status === 'late' ? html`<span class="badge danger">En retard</span>`
    : d.days_left === 0 ? html`<span class="badge warn">Aujourd’hui</span>`
      : html`<span class="badge ${tone || 'plain'}">J-${d.days_left}</span>`;
  return html`
    <li class="list-item">
      <div class="date-tile ${tone}"><b>${day}</b><span>${mon}</span></div>
      <div class="li-main"><div class="li-title">${d.name}</div>
        <div class="li-sub">Période ${periodFR(d.period)}${d.uses_invoices ? ` · ${plural(d.invoice_count || 0, 'facture', 'factures')}` : ''}</div></div>
      ${when}
    </li>`;
}

// ---------------------------------------------------------------- charts
function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

function heroChart(series) {
  const W = 680, H = 150, padX = 14, padT = 14, padB = 24;
  const max = Math.max(1, ...series.flatMap((s) => [s.billed, s.collected]));
  const step = (W - padX * 2) / (series.length - 1);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ptsB = series.map((s, i) => [padX + i * step, y(s.billed)]);
  const ptsC = series.map((s, i) => [padX + i * step, y(s.collected)]);
  const first = series.findIndex((s) => s.in_range);
  const last = series.length - 1 - [...series].reverse().findIndex((s) => s.in_range);
  const band = first >= 0
    ? `<rect class="hc-band" x="${Math.max(0, padX + first * step - step / 2)}" y="0" width="${Math.min(W, (last - first + 1) * step)}" height="${H - padB + 4}" rx="10"/>` : '';
  const line = smoothPath(ptsB);
  const area = `${line} L${ptsB.at(-1)[0]},${H - padB} L${ptsB[0][0]},${H - padB} Z`;
  const dots = series.map((s, i) => (s.in_range ? `<circle class="hc-dot" cx="${ptsB[i][0]}" cy="${ptsB[i][1]}" r="3.5"><title>${periodFR(s.period)} : facturé ${money(s.billed)}, encaissé ${money(s.collected)}</title></circle>` : '')).join('');
  const labels = series.map((s, i) => `<text class="hc-lbl${s.in_range ? ' on' : ''}" x="${padX + i * step}" y="${H - 6}" text-anchor="middle">${monthShort(s.period)}</text>`).join('');
  return raw(`<svg class="hero-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Facturé et encaissé sur 12 mois">
    <defs><linearGradient id="hcFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    ${band}<path class="hc-area" d="${area}"/><path class="hc-line" d="${line}"/><path class="hc-line2" d="${smoothPath(ptsC)}"/>${dots}${labels}</svg>`);
}

function ring(pct, size = 64, stroke = 7, cls = '') {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct ?? 0));
  return raw(`<svg class="ring ${cls}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-bg" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-fg" stroke-width="${stroke}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - v / 100)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`);
}

function donut(items, total, size = 132) {
  const stroke = 18, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  let off = 0;
  const segs = items.map((it) => {
    const len = total ? (it.value / total) * c : 0;
    const gap = items.length > 1 ? 2 : 0;
    const s = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${stroke}" stroke-dasharray="${Math.max(0, len - gap)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${it.label}</title></circle>`;
    off += len;
    return s;
  }).join('');
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${stroke}"/>${segs}</svg>`);
}

// ---------------------------------------------------------------- view
const AGING_COLORS = ['#3f9b6c', '#e0a33a', '#e07b39', '#d4532f', '#b42318'];
const REGIME_META = {
  B: { label: 'Taxable', color: '#0c6b48', note: 'TVA collectée à reverser' },
  D: { label: 'Régime d’exception', color: '#c98a10', note: 'TVA prise en charge par l’État' },
  A: { label: 'Exonéré', color: '#8b8b93', note: 'Sans TVA' },
};

export async function dashboardView(el, ctx) {
  let period = store.get();
  el.innerHTML = html`<div class="dash-wrap" data-dash>${raw('<div class="loading"><div class="spinner"></div></div>')}</div>`.value;
  const root = el.querySelector('[data-dash]');

  async function render() {
    root.classList.add('is-loading');
    let d;
    try { d = await api('GET', `/api/dashboard?period=${period}`); } finally { root.classList.remove('is-loading'); }
    paint(d);
  }

  function paint(d) {
    const acts = ctx.settings.company.activities;
    const label = d.period.label || periodFR(d.today.slice(0, 7));
    const k = d.kpi;
    const delta = k.billed_prev ? Math.round(((k.billed - k.billed_prev) / k.billed_prev) * 100) : null;
    const prevLabel = { month: 'le mois précédent', quarter: 'le trimestre précédent', year: 'l’année précédente' }[d.period.kind];
    const next = d.upcoming[0];
    const agingTotal = d.aging.reduce((s, b) => s + b.amount, 0);
    const regTotal = d.regimes.reduce((s, r) => s + r.ttc, 0);
    const actTotal = d.by_activity.reduce((s, a) => s + a.total, 0);
    const topMax = Math.max(1, ...d.top_clients.map((c) => c.total));
    const c = ctx.settings.company;

    root.innerHTML = html`
      <div class="dash-toolbar">
        <div class="seg" role="tablist" aria-label="Période du tableau de bord">
          ${PERIODS.map(([v, l]) => html`<button role="tab" aria-selected="${v === period}" class="${v === period ? 'active' : ''}" data-period="${v}">${l}</button>`)}
        </div>
        <span class="dash-range">${ic('calendar', 14)}${dateFR(d.period.from)} – ${dateFR(d.period.to)}</span>
        ${!c.ifu ? html`<a class="dash-hint" href="#/parametres">${ic('building', 14)}Compléter l’IFU de l’entreprise</a>` : ''}
      </div>

      <section class="dash-grid">
        <article class="d-card d-hero">
          <div class="dh-top">
            <div>
              <p class="dh-kicker">Chiffre d’affaires facturé · ${label}</p>
              <p class="dh-amount">${number(k.billed)}<span>FCFA</span></p>
              <p class="dh-meta">${delta !== null
                ? html`<span class="dh-delta ${delta >= 0 ? 'up' : 'down'}">${ic(delta >= 0 ? 'trend' : 'alert', 13)}${delta >= 0 ? '+' : ''}${delta} %</span> par rapport à ${prevLabel}`
                : html`${plural(k.count, 'facture émise', 'factures émises')}`}</p>
            </div>
            <div class="dh-legend"><span><i></i>Facturé</span><span><i class="c"></i>Encaissé</span></div>
          </div>
          ${heroChart(d.series)}
          <div class="dh-stats">
            <div><span>Encaissé sur la période</span><b>${money(k.collected)}</b></div>
            <div><span>Reste à encaisser</span><b>${money(d.outstanding.amount)}</b></div>
            <div><span>TVA facturée</span><b>${money(k.tva)}</b></div>
            <div class="dh-rate">${ring(k.collection_rate, 46, 5, 'light')}<div><span>Taux d’encaissement</span><b>${k.collection_rate === null ? '—' : `${k.collection_rate} %`}</b></div></div>
          </div>
        </article>

        <article class="d-card d-fiscal">
          <header class="dc-head"><h2>Prochaine échéance</h2><a class="dc-link" href="#/echeances">Calendrier ${ic('chevronRight', 14)}</a></header>
          ${next ? html`
            <div class="df-count ${next.status === 'late' ? 'late' : next.days_left <= 5 ? 'soon' : ''}">
              <div class="df-num">${Math.abs(next.days_left)}<small>${next.status === 'late' ? 'j de retard' : Math.abs(next.days_left) > 1 ? 'jours' : 'jour'}</small></div>
              <div class="df-what"><b>${next.name}</b><span>Période ${periodFR(next.period)}</span><span>Avant le ${dateFR(next.date, { day: 'numeric', month: 'long' })}</span></div>
            </div>
            ${next.uses_invoices ? html`<dl class="df-split">
              <div><dt>${regimeBadge('B')} TVA collectée</dt><dd>${money(next.tva_b || 0)}</dd></div>
              <div><dt>${regimeBadge('D')} TVA régime D</dt><dd>${money(next.tva_d || 0)}</dd></div>
              <div><dt>${regimeBadge('A')} HT exonéré</dt><dd>${money(next.ht_exonere || 0)}</dd></div>
            </dl>` : ''}
            <a class="btn btn-primary btn-block" href="#/factures?period=${next.period}">Voir les ${plural(next.invoice_count || 0, 'facture', 'factures')} à déclarer</a>`
          : emptyState('check', 'Tout est à jour', 'Aucune déclaration en attente.')}
          <div class="df-mp ${d.mp.overdue ? 'danger' : d.mp.urgent ? 'warn' : ''}">
            ${ic('receipt', 16)}
            <div><b>${money(d.mp.tva_pending)}</b> de TVA régime D à récupérer
              <span>${d.mp.next ? `Dossier ${d.mp.next.number} : ${d.mp.next.days_left < 0 ? `délai dépassé de ${-d.mp.next.days_left} j` : `à déposer sous ${d.mp.next.days_left} j`}` : d.mp.count ? 'Dossiers en cours à la MFRE' : 'Aucun dossier MP en attente'}</span></div>
          </div>
        </article>

        <article class="d-card">
          <header class="dc-head"><h2>Créances par ancienneté</h2><span class="dc-sub">${money(agingTotal)}</span></header>
          ${agingTotal ? html`
            <div class="stack-bar">${d.aging.map((b, i) => (b.amount ? html`<span style="width:${(b.amount / agingTotal) * 100}%;background:${AGING_COLORS[i]}" title="${b.label} : ${money(b.amount)}"></span>` : ''))}</div>
            <ul class="kv-list">${d.aging.map((b, i) => html`<li><i style="background:${AGING_COLORS[i]}"></i><span>${b.label}</span><em>${b.count ? plural(b.count, 'facture', 'factures') : '—'}</em><b>${money(b.amount)}</b></li>`)}</ul>
            ${d.late.count ? html`<a class="dc-foot danger" href="#/factures?status=late">${ic('alert', 14)}${plural(d.late.count, 'facture à relancer', 'factures à relancer')}</a>` : html`<p class="dc-foot ok">${ic('check', 14)}Aucun retard de paiement</p>`}`
          : emptyState('wallet', 'Aucune créance', 'Toutes vos factures sont encaissées.')}
        </article>

        <article class="d-card">
          <header class="dc-head"><h2>Facturation par régime</h2><span class="dc-sub">${label}</span></header>
          ${regTotal ? html`<ul class="reg-list">${d.regimes.map((r) => html`
            <li>
              <div class="rl-top">${regimeBadge(r.regime)}<span class="rl-name">${REGIME_META[r.regime].label}</span><b>${money(r.ttc)}</b></div>
              <div class="bar"><span style="width:${(r.ttc / regTotal) * 100}%;background:${REGIME_META[r.regime].color}"></span></div>
              <div class="rl-sub">${plural(r.count, 'facture', 'factures')} · ${r.regime === 'A' ? 'sans TVA' : `TVA ${money(r.tva)}`} · ${REGIME_META[r.regime].note}</div>
            </li>`)}</ul>`
          : emptyState('receipt', 'Aucune facture', 'Rien de facturé sur cette période.')}
        </article>

        <article class="d-card">
          <header class="dc-head"><h2>Activités</h2><span class="dc-sub">${label}</span></header>
          ${actTotal ? html`<div class="act-wrap">
            <div class="act-donut">${donut(d.by_activity.map((a) => ({ value: a.total, color: activityColor(a.activity, acts), label: `${a.activity} : ${money(a.total)}` })), actTotal)}
              <div class="act-center"><b>${compact(actTotal)}</b><span>FCFA</span></div></div>
            <ul class="kv-list compact">${d.by_activity.map((a) => html`<li><i style="background:${activityColor(a.activity, acts)}"></i><span>${a.activity}</span><b>${Math.round((a.total / actTotal) * 100)} %</b></li>`)}</ul>
          </div>` : emptyState('trend', 'Pas encore de données', 'La répartition apparaîtra avec vos factures.')}
        </article>

        <article class="d-card d-wide">
          <header class="dc-head"><h2>Dernières factures</h2><a class="dc-link" href="#/factures">Toutes les factures ${ic('chevronRight', 14)}</a></header>
          ${d.recent.length ? html`<div class="table-wrap"><table class="table flush-top">
            <thead><tr><th>Facture</th><th>Client</th><th class="hide-xs">Émise le</th><th>Statut</th><th class="num">Montant</th></tr></thead>
            <tbody>${d.recent.map((i) => html`<tr data-href="#/factures/${i.id}">
              <td><div class="cell-main" style="display:flex;gap:8px;align-items:center">${regimeBadge(i.regime)}<span class="mono">${i.number}</span></div></td>
              <td><div class="cell-main" style="white-space:normal">${i.client_name || '—'}</div><div class="cell-sub">${i.activity || ''}</div></td>
              <td class="hide-xs nowrap ink-2">${dateFR(i.issue_date)}</td>
              <td>${statusBadge(i.display_status)}</td>
              <td class="num"><span class="cell-main">${money(i.total)}</span></td></tr>`)}</tbody></table></div>`
          : emptyState('file', 'Aucune facture validée', d.drafts ? `${plural(d.drafts, 'brouillon', 'brouillons')} à finaliser.` : 'Créez votre première facture.',
            html`<a class="btn btn-primary" href="#/factures/nouvelle">${ic('plus', 16)}Nouvelle facture</a>`)}
        </article>

        <article class="d-card">
          <header class="dc-head"><h2>Principaux clients</h2><span class="dc-sub">${label}</span></header>
          ${d.top_clients.length ? html`<ol class="top-list">${d.top_clients.map((cl, i) => html`<li>
            <span class="tl-rank">${i + 1}</span>
            <div class="tl-main"><div class="tl-row"><span class="tl-name">${cl.name}</span><b>${money(cl.total)}</b></div>
              <div class="bar"><span style="width:${(cl.total / topMax) * 100}%"></span></div>
              <div class="tl-sub">${plural(cl.count, 'facture', 'factures')}${cl.remaining ? ` · ${money(cl.remaining)} dû` : ' · soldé'}</div></div></li>`)}</ol>`
          : emptyState('users', 'Aucun client facturé', 'Sur cette période.')}
        </article>
      </section>`.value;

    root.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.period === period) return;
      period = b.dataset.period;
      store.set(period);
      render();
    }));
    linkRows(root);
  }

  await render();
}
