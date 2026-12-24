import {
  api, html, ic, money, number, dateFR, toast, modal, confirmDialog, formData, busy, emptyState, plural,
  pageHero, avatarColor, initials,
} from '../util.js';

/** Create/edit client modal. Resolves with the saved client, or null. */
export function clientModal(client = null) {
  const c = client || {};
  return modal(client ? 'Modifier le client' : 'Nouveau client', html`
    <form novalidate>
      <div class="form-grid">
        <div class="field full"><label for="c-name">Nom ou raison sociale</label><input id="c-name" name="name" value="${c.name || ''}" maxlength="150" required /></div>
        <div class="field"><label for="c-ifu">IFU</label><input id="c-ifu" name="ifu" value="${c.ifu || ''}" maxlength="30" inputmode="numeric" placeholder="13 chiffres" /></div>
        <div class="field"><label for="c-phone">Téléphone</label><input id="c-phone" name="phone" value="${c.phone || ''}" maxlength="50" placeholder="+229" inputmode="tel" /></div>
        <div class="field full"><label for="c-email">E-mail</label><input id="c-email" name="email" type="email" value="${c.email || ''}" maxlength="200" /></div>
        <div class="field"><label for="c-address">Adresse</label><input id="c-address" name="address" value="${c.address || ''}" maxlength="250" /></div>
        <div class="field"><label for="c-city">Ville</label><input id="c-city" name="city" value="${c.city || ''}" maxlength="100" /></div>
      </div>
      <p class="form-error" data-error></p>
      <div class="form-actions">
        <button type="button" class="btn" data-cancel>Annuler</button>
        <button type="submit" class="btn btn-primary">${client ? 'Enregistrer' : 'Ajouter le client'}</button>
      </div>
    </form>`.value, (body, close) => {
    const form = body.querySelector('form');
    body.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        close(client ? await api('PUT', `/api/clients/${client.id}`, formData(form)) : await api('POST', '/api/clients', formData(form)));
      } catch (ex) {
        form.querySelector('[data-error]').textContent = ex.message;
      } finally { btn.disabled = false; }
    });
  });
}

const SORTS = [['billed', 'Plus gros clients'], ['due', 'Reste dû'], ['name', 'Nom'], ['recent', 'Activité récente']];

export async function clientsView(el) {
  const clients = await api('GET', '/api/clients');
  const reload = () => clientsView(el);
  const totalBilled = clients.reduce((s, c) => s + c.total_billed, 0);
  const totalDue = clients.reduce((s, c) => s + Math.max(0, c.outstanding || 0), 0);
  const withDue = clients.filter((c) => (c.outstanding || 0) > 0).length;
  const best = [...clients].sort((a, b) => b.total_billed - a.total_billed)[0];
  const state = { q: '', sort: 'billed' };

  el.innerHTML = html`
    ${pageHero({
      image: '/img/auth-restauration-ydymef.jpg', pos: 'center 30%',
      eyebrow: 'Clients',
      title: clients.length ? `${plural(clients.length, 'client', 'clients')} dans votre carnet` : 'Votre carnet de clients',
      sub: 'Entreprises, ambassades, ONG et particuliers : leur historique de facturation et ce qu’il reste à encaisser.',
      actions: html`<button class="btn btn-primary" data-new>${ic('plus', 15)}Nouveau client</button>`,
      stats: [
        { label: 'Total facturé', value: money(totalBilled) },
        { label: 'Reste à encaisser', value: money(totalDue), sub: plural(withDue, 'client concerné', 'clients concernés'), tone: totalDue ? 'warn' : '' },
        { label: 'Premier client', value: best && best.total_billed ? best.name : '—', sub: best && best.total_billed ? money(best.total_billed) : '' },
      ],
    })}

    ${clients.length ? html`
      <div class="client-toolbar">
        <label class="search"><span class="sr-only">Rechercher</span>${ic('search', 16)}<input class="input" type="search" placeholder="Rechercher par nom, ville, IFU, téléphone…" data-q /></label>
        <div class="seg" role="tablist" aria-label="Trier">${SORTS.map(([v, l]) => html`<button data-sort="${v}" class="${v === state.sort ? 'active' : ''}">${l}</button>`)}</div>
      </div>
      <div class="client-grid" data-grid></div>`
    : html`<div class="card">${emptyState('users', 'Aucun client', 'Ajoutez les entreprises et particuliers que vous facturez.', html`<button class="btn btn-primary" data-new>${ic('plus', 16)}Ajouter un client</button>`)}</div>`}`.value;

  function card(c) {
    const color = avatarColor(c.name);
    const due = Math.max(0, c.outstanding || 0);
    return html`
      <article class="client-card" style="--cc-color:${color}">
        <div class="cc-band"></div>
        <div class="cc-avatar">${initials(c.name)}</div>
        <div class="cc-body">
          <div class="cc-name">${c.name}</div>
          <div class="cc-meta">
            ${c.city ? html`<span>${ic('building', 13)}${c.city}</span>` : ''}
            ${c.phone ? html`<span>${ic('info', 13)}${c.phone}</span>` : ''}
            ${c.ifu ? html`<span class="mono">IFU ${c.ifu}</span>` : ''}
          </div>
          <div class="cc-stats">
            <div><span>Factures</span><b>${c.invoice_count}</b></div>
            <div><span>Facturé (FCFA)</span><b title="${money(c.total_billed)}">${number(c.total_billed)}</b></div>
            <div><span>Reste dû (FCFA)</span><b class="${due ? 'due' : ''}" title="${money(due)}">${due ? number(due) : 'Soldé'}</b></div>
          </div>
          ${c.last_invoice ? html`<div class="cell-sub" style="margin-top:10px">Dernière facture le ${dateFR(c.last_invoice)}</div>` : html`<div class="cell-sub" style="margin-top:10px">Aucune facture pour l’instant</div>`}
        </div>
        <div class="cc-foot">
          <a class="btn btn-sm btn-primary" href="#/factures/nouvelle?client=${c.id}">${ic('plus', 14)}Facturer</a>
          ${c.invoice_count ? html`<a class="btn btn-sm" href="#/factures?client=${c.id}">${ic('file', 14)}Factures</a>` : ''}
          <button class="icon-btn sm" data-edit="${c.id}" title="Modifier" aria-label="Modifier ${c.name}">${ic('pencil', 15)}</button>
          ${c.invoice_count ? '' : html`<button class="icon-btn sm" data-del="${c.id}" title="Supprimer" aria-label="Supprimer ${c.name}">${ic('trash', 15)}</button>`}
        </div>
      </article>`;
  }

  function renderGrid() {
    const grid = el.querySelector('[data-grid]');
    if (!grid) return;
    const q = state.q.toLowerCase();
    const list = clients
      .filter((c) => !q || [c.name, c.phone, c.city, c.ifu, c.email].join(' ').toLowerCase().includes(q))
      .sort((a, b) => ({
        billed: b.total_billed - a.total_billed,
        due: (b.outstanding || 0) - (a.outstanding || 0),
        name: a.name.localeCompare(b.name, 'fr'),
        recent: (b.last_invoice || '').localeCompare(a.last_invoice || ''),
      }[state.sort]));
    grid.innerHTML = list.length
      ? html`${list.map(card)}<button class="client-card add" data-new><div><div class="add-ic">${ic('plus', 22)}</div><b>Ajouter un client</b><div class="cell-sub" style="margin-top:4px">Il sera disponible dans vos factures</div></div></button>`.value
      : emptyState('search', 'Aucun client trouvé', 'Essayez un autre nom, une ville ou un IFU.').value;
    bind(grid);
  }

  function bind(root) {
    root.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', async () => {
      if (await clientModal()) { toast('Client ajouté'); reload(); }
    }));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
      if (await clientModal(clients.find((x) => x.id === Number(b.dataset.edit)))) { toast('Client mis à jour'); reload(); }
    }));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const c = clients.find((x) => x.id === Number(b.dataset.del));
      if (!(await confirmDialog('Supprimer ce client ?', `${c.name} sera supprimé définitivement.`, 'Supprimer', true))) return;
      await busy(b, async () => { await api('DELETE', `/api/clients/${c.id}`); toast('Client supprimé'); reload(); });
    }));
  }

  bind(el.querySelector('.p-hero'));
  const emptyCard = el.querySelector('.card');
  if (emptyCard) bind(emptyCard);
  el.querySelector('[data-q]')?.addEventListener('input', (e) => { state.q = e.target.value.trim(); renderGrid(); });
  el.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
    state.sort = b.dataset.sort;
    el.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('active', x === b));
    renderGrid();
  }));
  renderGrid();
}
