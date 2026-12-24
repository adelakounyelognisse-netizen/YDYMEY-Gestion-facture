import { api, html, ic, money, toast, modal, confirmDialog, formData, busy, emptyState, plural } from '../util.js';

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

const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export async function clientsView(el) {
  const clients = await api('GET', '/api/clients');
  const reload = () => clientsView(el);

  el.innerHTML = html`
    <div class="card">
      ${clients.length ? html`
      <div class="toolbar">
        <label class="search"><span class="sr-only">Rechercher</span>${ic('search', 16)}<input class="input" type="search" placeholder="Rechercher par nom, ville, IFU…" data-q /></label>
        <span class="grow"></span>
        <span class="muted" style="font-size:13px">${plural(clients.length, 'client', 'clients')}</span>
        <button class="btn btn-primary" data-new>${ic('plus', 16)}Nouveau client</button>
      </div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Client</th><th class="hide-xs">Contact</th><th class="hide-xs">IFU</th><th class="num">Factures</th><th class="num">Total facturé</th><th></th></tr></thead>
        <tbody>${clients.map((c) => html`
          <tr data-row data-search="${[c.name, c.phone, c.city, c.ifu, c.email].join(' ').toLowerCase()}">
            <td><div style="display:flex;align-items:center;gap:12px"><div class="avatar" style="background:var(--surface-3);color:var(--ink-2)">${initials(c.name)}</div>
              <div><div class="cell-main" style="white-space:normal">${c.name}</div><div class="cell-sub">${c.city || '—'}</div></div></div></td>
            <td class="hide-xs"><div class="ink-2">${c.phone || '—'}</div><div class="cell-sub">${c.email || ''}</div></td>
            <td class="hide-xs mono ink-2">${c.ifu || '—'}</td>
            <td class="num">${c.invoice_count ? html`<a href="#/factures?client=${c.id}">${c.invoice_count}</a>` : html`<span class="muted">0</span>`}</td>
            <td class="num"><span class="cell-main">${money(c.total_billed)}</span></td>
            <td><div class="actions">
              <a class="icon-btn sm" href="#/factures/nouvelle?client=${c.id}" title="Nouvelle facture pour ce client" aria-label="Nouvelle facture pour ${c.name}">${ic('plus', 15)}</a>
              <button class="icon-btn sm" data-edit="${c.id}" title="Modifier" aria-label="Modifier ${c.name}">${ic('pencil', 15)}</button>
              ${c.invoice_count ? '' : html`<button class="icon-btn sm" data-del="${c.id}" title="Supprimer" aria-label="Supprimer ${c.name}">${ic('trash', 15)}</button>`}
            </div></td>
          </tr>`)}</tbody>
      </table></div>
      <div data-noresult hidden>${emptyState('search', 'Aucun client trouvé', 'Essayez un autre nom, une ville ou un IFU.')}</div>`
      : emptyState('users', 'Aucun client', 'Ajoutez les entreprises et particuliers que vous facturez. Vous pourrez aussi en créer depuis une facture.',
        html`<button class="btn btn-primary" data-new>${ic('plus', 16)}Ajouter un client</button>`)}
    </div>`.value;

  el.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', async () => {
    if (await clientModal()) { toast('Client ajouté'); reload(); }
  }));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
    if (await clientModal(clients.find((x) => x.id === Number(b.dataset.edit)))) { toast('Client mis à jour'); reload(); }
  }));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const c = clients.find((x) => x.id === Number(b.dataset.del));
    if (!(await confirmDialog('Supprimer ce client ?', `${c.name} sera supprimé définitivement.`, 'Supprimer', true))) return;
    await busy(b, async () => { await api('DELETE', `/api/clients/${c.id}`); toast('Client supprimé'); reload(); });
  }));
  const q = el.querySelector('[data-q]');
  q?.addEventListener('input', () => {
    const v = q.value.trim().toLowerCase();
    let shown = 0;
    el.querySelectorAll('[data-row]').forEach((tr) => { tr.hidden = !!v && !tr.dataset.search.includes(v); if (!tr.hidden) shown++; });
    el.querySelector('[data-noresult]').hidden = shown > 0;
    el.querySelector('.table-wrap').hidden = shown === 0;
  });
}
