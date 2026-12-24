import { api, html, raw, ic, money, dateFR, periodFR, todayISO, toast, modal, confirmDialog, formData, busy, emptyState, plural, mpBadge, linkRows } from '../util.js';

function obligationModal(o = null) {
  const v = o || { name: '', day: 10, remind_days: '3,1,0', uses_invoices: 1, active: 1 };
  return modal(o ? 'Modifier l’obligation' : 'Nouvelle obligation', html`
    <form novalidate>
      <div class="form-grid">
        <div class="field full"><label for="o-name">Intitulé</label><input id="o-name" name="name" value="${v.name}" maxlength="100" required placeholder="Ex. : Déclaration TVA" /></div>
        <div class="field"><label for="o-day">Date limite</label><input id="o-day" name="day" type="number" min="1" max="28" value="${v.day}" required />
          <span class="hint">Jour du mois suivant la période</span></div>
        <div class="field"><label for="o-remind">Rappels</label><input id="o-remind" name="remind_days" value="${v.remind_days}" maxlength="40" />
          <span class="hint">Jours avant : 3,1,0 = J-3, J-1, jour J</span></div>
        <label class="check full"><input type="checkbox" name="uses_invoices" ${v.uses_invoices ? 'checked' : ''} />
          <span>Basée sur les factures de la période<br><span class="muted" style="font-size:12.5px">Les factures sont verrouillées une fois la déclaration marquée comme faite.</span></span></label>
        <label class="check full"><input type="checkbox" name="active" ${v.active ? 'checked' : ''} /><span>Active</span></label>
      </div>
      <p class="form-error" data-error></p>
      <div class="form-actions"><button type="button" class="btn" data-cancel>Annuler</button><button type="submit" class="btn btn-primary">Enregistrer</button></div>
    </form>`.value, (body, close) => {
    const form = body.querySelector('form');
    body.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { close(o ? await api('PUT', `/api/obligations/${o.id}`, formData(form)) : await api('POST', '/api/obligations', formData(form))); }
      catch (ex) { form.querySelector('[data-error]').textContent = ex.message; }
    });
  });
}

function whenBadge(d) {
  if (d.status === 'done') return html`<span class="badge success">Déposée le ${dateFR(d.done_at, { day: 'numeric', month: 'short' })}</span>`;
  if (d.status === 'late') return html`<span class="badge danger">Retard de ${plural(-d.days_left, 'jour', 'jours')}</span>`;
  if (d.days_left === 0) return html`<span class="badge warn">Aujourd’hui</span>`;
  return html`<span class="badge ${d.days_left <= 5 ? 'warn' : 'plain'}">Dans ${plural(d.days_left, 'jour', 'jours')}</span>`;
}

export async function deadlinesView(el, ctx) {
  const [obligations, deadlines, mp] = await Promise.all([api('GET', '/api/obligations'), api('GET', '/api/deadlines?back=12&ahead=2'), api('GET', '/api/mp-followups')]);
  const curPeriod = todayISO().slice(0, 7);
  const counts = {
    open: deadlines.filter((d) => d.status !== 'done').length,
    done: deadlines.filter((d) => d.status === 'done').length,
    late: deadlines.filter((d) => d.status === 'late').length,
  };
  const next = deadlines.find((d) => d.status === 'todo');
  const state = { filter: 'open' };

  el.innerHTML = html`
    <div class="card"><div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><div class="kpi-label">Prochaine échéance</div>
        <div class="kpi-value" style="font-size:20px">${next ? dateFR(next.date, { day: 'numeric', month: 'long' }) : '—'}</div>
        <div class="kpi-meta">${next ? `${next.name} · ${periodFR(next.period)}` : 'Aucune échéance à venir'}</div></div>
      <div class="kpi ${counts.late ? 'danger' : ''}"><div class="kpi-label">En retard</div>
        <div class="kpi-value" style="font-size:20px">${counts.late}</div><div class="kpi-meta">${counts.late ? 'À régulariser au plus vite' : 'Aucun retard'}</div></div>
      <div class="kpi"><div class="kpi-label">Rappels</div>
        <div class="kpi-value" style="font-size:20px">${ctx.settings.reminders.time}</div><div class="kpi-meta">Activez l’icône cloche pour le son et les notifications</div></div>
    </div></div>

    <div class="card">
      <div class="toolbar">
        <div class="seg" role="tablist">
          <button class="active" data-f="open">À déposer <span class="count">${counts.open}</span></button>
          <button data-f="done">Déposées <span class="count">${counts.done}</span></button>
          <button data-f="all">Toutes</button>
        </div>
      </div>
      <div data-table></div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Récupération de la TVA — régime D</h2><p>Dossier de crédit MP à déposer à la MFRE dans les 6 mois suivant le paiement du client</p></div>
        <span class="muted tabular" style="font-size:13px">${money(mp.reduce((a, i) => a + i.tva_total, 0))} en cours</span></div>
      ${mp.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>Facture</th><th class="num">TVA à récupérer</th><th class="hide-xs">Payée le</th><th>Délai de dépôt</th><th>Suivi</th></tr></thead>
        <tbody>${mp.map((i) => html`<tr data-href="#/factures/${i.id}">
          <td><div class="cell-main mono">${i.number}</div><div class="cell-sub">${i.client_name || '—'}</div></td>
          <td class="num"><span class="cell-main">${money(i.tva_total)}</span></td>
          <td class="hide-xs nowrap">${i.mp_paid_on ? dateFR(i.mp_paid_on) : raw('<span class="muted">Non soldée</span>')}</td>
          <td class="nowrap" style="${i.mp_state === 'to_file' && i.mp_days_left < 0 ? 'color:var(--danger)' : ''}">${i.mp_deadline && i.mp_state === 'to_file'
            ? html`${dateFR(i.mp_deadline)}<div class="cell-sub">${i.mp_days_left < 0 ? `dépassé de ${plural(-i.mp_days_left, 'jour', 'jours')}` : `${plural(i.mp_days_left, 'jour', 'jours')} restants`}</div>`
            : i.mp_state === 'deposited' ? html`Déposé le ${dateFR(i.mp_deposited_at)}` : raw('<span class="muted">Après paiement</span>')}</td>
          <td>${mpBadge(i)}</td></tr>`)}</tbody></table></div>`
        : emptyState('receipt', 'Aucune TVA à récupérer', 'Les factures au régime D apparaîtront ici jusqu’à l’obtention du crédit MP.')}
    </div>

    <div class="card">
      <div class="card-body">
        <h2 style="font-size:15px;margin-bottom:12px">Délais à respecter selon le régime</h2>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
          <div class="banner neutral" style="margin:0;align-items:flex-start"><span class="badge plain regime-B">B</span><div class="b-text"><strong>Taxable</strong><span class="b-sub">TVA collectée à déclarer et reverser avec la déclaration mensuelle de la période (date limite de votre obligation TVA, par défaut le 10 du mois suivant).</span></div></div>
          <div class="banner neutral" style="margin:0;align-items:flex-start"><span class="badge plain regime-D">D</span><div class="b-text"><strong>Régime d’exception</strong><span class="b-sub">TVA déclarée comme une facture B, puis dossier de crédit MP à déposer à la MFRE dans les 6 mois suivant le paiement. Au-delà, amende pouvant atteindre 1 000 000 FCFA, et la TVA reste due.</span></div></div>
          <div class="banner neutral" style="margin:0;align-items:flex-start"><span class="badge plain regime-A">A</span><div class="b-text"><strong>Exonéré</strong><span class="b-sub">Pas de TVA, mais l’opération se déclare comme opération exonérée dans la déclaration mensuelle de la période.</span></div></div>
        </div>
        <p class="cell-sub" style="margin-top:12px;white-space:normal">Sources : DGI Bénin (régimes d’exception de la Mission fiscale, facture normalisée). Faites valider ces délais par votre comptable : ils peuvent évoluer avec la loi de finances.</p>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Obligations suivies</h2><p>Dates indicatives : faites-les valider par votre comptable ou la DGI.</p></div>
        <button class="btn btn-sm" data-new>${ic('plus', 15)}Ajouter</button></div>
      ${obligations.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>Obligation</th><th>Date limite</th><th class="hide-xs">Rappels</th><th>État</th><th></th></tr></thead>
        <tbody>${obligations.map((o) => html`<tr>
          <td><div class="cell-main">${o.name}</div><div class="cell-sub">${o.uses_invoices ? 'Basée sur les factures' : 'Indépendante des factures'}</div></td>
          <td class="nowrap">Le ${o.day} du mois</td>
          <td class="hide-xs ink-2">${o.remind_days.split(',').map((d) => (d === '0' ? 'Jour J' : `J-${d}`)).join(', ')}</td>
          <td>${o.active ? raw('<span class="badge success">Active</span>') : raw('<span class="badge">En pause</span>')}</td>
          <td><div class="actions"><button class="icon-btn sm" data-edit="${o.id}" title="Modifier" aria-label="Modifier ${o.name}">${ic('pencil', 15)}</button>
            <button class="icon-btn sm" data-del="${o.id}" title="Supprimer" aria-label="Supprimer ${o.name}">${ic('trash', 15)}</button></div></td></tr>`)}</tbody>
      </table></div>` : emptyState('calendar', 'Aucune obligation', 'Ajoutez les déclarations que vous devez déposer.')}
    </div>`.value;

  function renderTable() {
    const rows = deadlines.filter((d) => (state.filter === 'all' ? true : state.filter === 'done' ? d.status === 'done' : d.status !== 'done'));
    if (state.filter !== 'open') rows.reverse();
    el.querySelector('[data-table]').innerHTML = (rows.length ? html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Obligation</th><th>Date limite</th><th class="hide-xs">Factures de la période</th><th>Statut</th><th></th></tr></thead>
      <tbody>${rows.map((d) => html`<tr>
        <td><div class="cell-main">${d.name}</div><div class="cell-sub">Période ${periodFR(d.period)}</div></td>
        <td class="nowrap">${dateFR(d.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</td>
        <td class="hide-xs">${d.uses_invoices ? html`<a href="#/factures?period=${d.period}">${plural(d.invoice_count, 'facture', 'factures')}</a>
          <div class="cell-sub" style="white-space:normal;line-height:1.5;max-width:360px">${[d.count_b ? `B : TVA ${money(d.tva_b)}` : '', d.count_d ? `D : TVA ${money(d.tva_d)}` : '', d.count_a ? `A : ${money(d.ht_exonere)} HT exonéré` : '', d.aib_total ? `AIB ${money(d.aib_total)}` : ''].filter(Boolean).join(' · ') || 'Aucune facture'}</div>` : raw('<span class="muted">—</span>')}</td>
        <td>${whenBadge(d)}</td>
        <td><div class="actions">${d.status === 'done'
          ? html`<button class="btn btn-sm btn-ghost" data-undo="${d.declaration_id}">Rouvrir</button>`
          : d.period <= curPeriod ? html`<button class="btn btn-sm" data-done="${d.obligation_id}|${d.period}">${ic('check', 14)}Marquer déposée</button>`
            : raw('<span class="cell-sub">Période en cours</span>')}</div></td>
      </tr>`)}</tbody></table></div>`
      : emptyState(state.filter === 'open' ? 'check' : 'calendar', state.filter === 'open' ? 'Tout est à jour' : 'Rien à afficher',
        state.filter === 'open' ? 'Aucune déclaration en attente.' : 'Aucune déclaration sur cette période.')).value;
  }
  renderTable();
  linkRows(el);

  const reload = () => { ctx.reminder.refresh(); deadlinesView(el, ctx); };
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.f;
    el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('active', x === b));
    renderTable();
  }));
  el.querySelector('[data-new]').addEventListener('click', async () => { if (await obligationModal()) { toast('Obligation ajoutée'); reload(); } });
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
    if (await obligationModal(obligations.find((o) => o.id === Number(b.dataset.edit)))) { toast('Obligation mise à jour'); reload(); }
  }));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const o = obligations.find((x) => x.id === Number(b.dataset.del));
    if (!(await confirmDialog('Supprimer cette obligation ?', `« ${o.name} » et l’historique de ses déclarations seront supprimés. Vous pouvez aussi simplement la mettre en pause.`, 'Supprimer', true))) return;
    await busy(b, async () => { await api('DELETE', `/api/obligations/${o.id}`); toast('Obligation supprimée'); reload(); });
  }));

  el.querySelector('[data-table]').addEventListener('click', async (e) => {
    const done = e.target.closest('[data-done]');
    const undo = e.target.closest('[data-undo]');
    if (done) {
      const [oid, period] = done.dataset.done.split('|');
      const d = deadlines.find((x) => String(x.obligation_id) === oid && x.period === period);
      const msg = d.uses_invoices
        ? `Les ${plural(d.invoice_count, 'facture', 'factures')} de ${periodFR(period)} seront verrouillées. Vous pourrez rouvrir la déclaration si besoin.`
        : `L’échéance de ${periodFR(period)} sera marquée comme déposée.`;
      if (!(await confirmDialog(`${d.name} déposée ?`, msg, 'Confirmer le dépôt'))) return;
      await busy(done, async () => { await api('POST', '/api/declarations', { obligation_id: Number(oid), period }); toast('Déclaration enregistrée'); reload(); });
    }
    if (undo) {
      if (!(await confirmDialog('Rouvrir cette déclaration ?', 'Les rappels reprendront et les factures de la période redeviendront modifiables.', 'Rouvrir'))) return;
      await busy(undo, async () => { await api('DELETE', `/api/declarations/${undo.dataset.undo}`); toast('Déclaration rouverte'); reload(); });
    }
  });
}
