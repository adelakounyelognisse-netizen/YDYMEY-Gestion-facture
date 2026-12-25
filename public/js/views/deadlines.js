import {
  api, html, raw, ic, money, dateFR, periodFR, todayISO, toast, modal, confirmDialog, formData, busy, emptyState, plural,
  mpBadge, regimeBadge, pageHero,
} from '../util.js';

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
  const late = deadlines.filter((d) => d.status === 'late');
  const next = deadlines.find((d) => d.status === 'todo');
  const focus = late[0] || next;
  const mpTva = mp.reduce((a, i) => a + i.tva_total, 0);
  const mpLate = mp.filter((i) => i.mp_state === 'to_file' && i.mp_days_left < 0).length;
  const state = { filter: 'open' };

  const heroTitle = !focus ? 'Toutes vos déclarations sont à jour'
    : focus.status === 'late' ? `${focus.name} en retard de ${plural(-focus.days_left, 'jour', 'jours')}`
      : focus.days_left === 0 ? `${focus.name} à déposer aujourd’hui`
        : `${focus.name} dans ${plural(focus.days_left, 'jour', 'jours')}`;

  el.innerHTML = html`
    ${pageHero({
      image: '/img/auth-fournitures.jpg', pos: 'center 40%',
      eyebrow: 'Échéances fiscales',
      title: heroTitle,
      sub: focus ? `Période ${periodFR(focus.period)} · date limite le ${dateFR(focus.date, { weekday: 'long', day: 'numeric', month: 'long' })}${focus.uses_invoices ? ` · ${plural(focus.invoice_count || 0, 'facture', 'factures')} à déclarer` : ''}.` : 'Aucune déclaration en attente. Les rappels se déclencheront avant la prochaine date limite.',
      actions: focus && focus.period <= curPeriod
        ? html`<a class="btn" href="#/factures?period=${focus.period}">${ic('file', 15)}Voir les factures</a><button class="btn btn-primary" data-done="${focus.obligation_id}|${focus.period}">${ic('check', 15)}Marquer déposée</button>`
        : '',
      stats: [
        { label: 'À déposer', value: String(counts.open), sub: 'déclarations ouvertes' },
        { label: 'En retard', value: String(counts.late), sub: counts.late ? 'à régulariser vite' : 'aucun retard', tone: counts.late ? 'danger' : '' },
        { label: 'TVA régime D à récupérer', value: money(mpTva), sub: mpLate ? `${plural(mpLate, 'dossier en retard', 'dossiers en retard')}` : plural(mp.length, 'dossier MP', 'dossiers MP'), tone: mpLate ? 'danger' : mp.length ? 'warn' : '' },
        { label: 'Heure des rappels', value: ctx.settings.reminders.time, sub: 'cloche en haut à droite' },
      ],
    })}

    <div class="card">
      <div class="card-head" style="padding-bottom:6px">
        <div><h2>Calendrier des déclarations</h2><p>Chaque échéance couvre les factures du mois précédent</p></div>
        <div class="seg" role="tablist">
          <button class="active" data-f="open">À déposer <span class="count">${counts.open}</span></button>
          <button data-f="done">Déposées <span class="count">${counts.done}</span></button>
          <button data-f="all">Toutes</button>
        </div>
      </div>
      <div data-table style="padding:0 20px 8px"></div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Récupération de la TVA — régime D</h2><p>Dossier de crédit MP à déposer à la MFRE dans les 6 mois suivant le paiement du client</p></div>
        <span class="muted tabular" style="font-size:13px">${money(mpTva)} en cours</span></div>
      <div class="card-body" style="padding-top:0">
        ${mp.length ? html`<div class="mp-grid">${mp.map((i) => {
          const isLate = i.mp_state === 'to_file' && i.mp_days_left < 0;
          const soon = i.mp_state === 'to_file' && !isLate && i.mp_days_left <= 30;
          const step = { awaiting_payment: 0, to_file: 1, deposited: 2 }[i.mp_state] ?? 0;
          return html`<a class="mp-card ${isLate ? 'late' : soon ? 'soon' : ''}" href="#/factures/${i.id}">
            <div class="mp-top"><div><div class="mp-num">${i.number}</div><div class="mp-client">${i.client_name || '—'}</div></div>${mpBadge(i)}</div>
            <div class="mp-amount">${money(i.tva_total)}</div>
            <div class="mp-steps">${[0, 1, 2].map((k) => html`<i class="${k < step ? 'on' : k === step ? 'cur on' : ''}"></i>`)}</div>
            <div class="mp-foot">${i.mp_state === 'awaiting_payment' ? `En attente du paiement du HT (${money(i.remaining)})`
              : i.mp_state === 'deposited' ? `Déposé le ${dateFR(i.mp_deposited_at)}${i.mp_reference ? ` · réf. ${i.mp_reference}` : ''}`
                : isLate ? `Délai dépassé de ${plural(-i.mp_days_left, 'jour', 'jours')} (${dateFR(i.mp_deadline)})`
                  : `À déposer avant le ${dateFR(i.mp_deadline)} · ${plural(i.mp_days_left, 'jour', 'jours')}`}</div>
          </a>`;
        })}</div>` : emptyState('receipt', 'Aucune TVA à récupérer', 'Les factures au régime D apparaîtront ici jusqu’à l’obtention du crédit MP.')}
      </div>
    </div>

    <div class="rule-tiles" style="margin-top:16px">
      <div class="rule-tile" style="--rt-color:#0c6b48"><div class="rt-code">B</div><h3>Taxable</h3>
        <p>Le client paie le HT + 18 % de TVA. Vous collectez cette TVA et la reversez aux impôts.</p>
        <div class="rt-deadline">À déclarer : <b>le ${obligations.find((o) => o.name.includes('TVA'))?.day || 10} du mois suivant</b></div></div>
      <div class="rule-tile" style="--rt-color:#c98a10"><div class="rt-code">D</div><h3>Régime d’exception</h3>
        <p>TVA facturée mais prise en charge par l’État : le client paie le HT. Sans dossier MP, la TVA reste due.</p>
        <div class="rt-deadline">Dossier MFRE : <b>6 mois après le paiement</b> · amende jusqu’à 1 000 000 FCFA</div></div>
      <div class="rule-tile" style="--rt-color:#8b8b93"><div class="rt-code">A</div><h3>Exonéré</h3>
        <p>Enseignement, produits vivriers (maïs, tomate…) : aucune TVA, mais l’opération reste à déclarer.</p>
        <div class="rt-deadline">À déclarer : <b>en opération exonérée, chaque mois</b></div></div>
    </div>
    <p class="cell-sub" style="margin:10px 2px 0;white-space:normal">Sources : DGI Bénin (régimes d’exception de la Mission fiscale, facture normalisée). Délais à valider avec votre comptable.</p>

    <div class="card section">
      <div class="card-head"><div><h2>Obligations suivies</h2><p>Dates et rappels personnalisables</p></div>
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

  function item(d) {
    const day = Number(d.date.slice(8, 10));
    const mon = dateFR(d.date, { month: 'short' }).replace('.', '');
    const tone = d.status === 'done' ? 'done' : d.status === 'late' ? 'late' : d.days_left <= 5 ? 'soon' : d.period > curPeriod ? 'future' : '';
    const chips = d.uses_invoices ? [
      d.count_b ? html`<span class="chip">${regimeBadge('B')}TVA ${money(d.tva_b)}</span>` : '',
      d.count_d ? html`<span class="chip">${regimeBadge('D')}TVA ${money(d.tva_d)}</span>` : '',
      d.count_a ? html`<span class="chip">${regimeBadge('A')}${money(d.ht_exonere)} HT</span>` : '',
      d.aib_total ? html`<span class="chip">AIB ${money(d.aib_total)}</span>` : '',
    ].filter(Boolean) : [];
    return html`<li class="tl-item ${tone}">
      <div class="tl-date"><b>${day}</b><span>${mon}</span></div>
      <div class="tl-main">
        <div class="tl-title">${d.name} ${whenBadge(d)}</div>
        <div class="tl-sub">Période ${periodFR(d.period)}${d.uses_invoices ? html` · <a href="#/factures?period=${d.period}">${plural(d.invoice_count || 0, 'facture', 'factures')}</a>` : ''}</div>
        ${chips.length ? html`<div class="tl-chips">${chips}</div>` : d.uses_invoices ? html`<div class="tl-chips"><span class="chip">Aucune facture : déclaration néant possible</span></div>` : ''}
      </div>
      <div class="tl-act">${d.status === 'done'
        ? html`<button class="btn btn-sm btn-ghost" data-undo="${d.declaration_id}">Rouvrir</button>`
        : d.period <= curPeriod ? html`<button class="btn btn-sm ${d.status === 'late' ? 'btn-primary' : ''}" data-done="${d.obligation_id}|${d.period}">${ic('check', 14)}Marquer déposée</button>`
          : raw('<span class="cell-sub">Période en cours</span>')}</div>
    </li>`;
  }

  function renderTable() {
    const rows = deadlines.filter((d) => (state.filter === 'all' ? true : state.filter === 'done' ? d.status === 'done' : d.status !== 'done'));
    if (state.filter !== 'open') rows.reverse();
    let lastMonth = '';
    const parts = rows.map((d) => {
      const m = d.date.slice(0, 7);
      const head = m !== lastMonth ? html`<li class="tl-month">${periodFR(m)}</li>` : '';
      lastMonth = m;
      return html`${head}${item(d)}`;
    });
    el.querySelector('[data-table]').innerHTML = (rows.length ? html`<ol class="tl">${parts}</ol>`
      : emptyState(state.filter === 'open' ? 'check' : 'calendar', state.filter === 'open' ? 'Tout est à jour' : 'Rien à afficher',
        state.filter === 'open' ? 'Aucune déclaration en attente.' : 'Aucune déclaration sur cette période.')).value;
  }
  renderTable();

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

  // "Marquer déposée" / "Rouvrir" — from the timeline or the banner.
  // The view re-renders into the same element, so replace any previous handler.
  if (el._deadlineClick) el.removeEventListener('click', el._deadlineClick);
  el._deadlineClick = async (e) => {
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
  };
  el.addEventListener('click', el._deadlineClick);
}
