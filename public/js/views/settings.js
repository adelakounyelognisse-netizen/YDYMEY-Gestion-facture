import { api, html, ic, toast, formData, busy, confirmDialog } from '../util.js';
import { logout } from '../app.js';

const MAX_LOGO = 400 * 1024;

export async function settingsView(el, ctx) {
  const s = await api('GET', '/api/settings');
  const c = s.company, i = s.invoicing;

  el.innerHTML = html`
    <div class="settings">
      <nav class="settings-nav" aria-label="Sections">
        <a href="#s-company" data-jump>Entreprise</a>
        <a href="#s-invoicing" data-jump>Facturation</a>
        <a href="#s-reminders" data-jump>Rappels</a>
        <a href="#s-data" data-jump>Données</a>
        <a href="#s-account" data-jump>Compte</a>
      </nav>
      <div>
        <form class="card settings-section" id="s-company" data-company novalidate>
          <div class="card-head bordered"><div><h2>Entreprise</h2><p>Ces informations figurent sur vos factures.</p></div></div>
          <div class="card-body">
            <div class="field" style="margin-bottom:20px"><span class="label">Logo</span>
              <div class="logo-drop">
                <div class="logo-box" data-logo-box>${c.logo ? html`<img src="${c.logo}" alt="Logo" />` : ic('upload', 20)}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                  <label class="btn btn-sm" for="s-logo">Choisir une image</label>
                  <input id="s-logo" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-logo-file />
                  <button type="button" class="btn btn-sm btn-ghost" data-logo-remove ${c.logo ? '' : 'hidden'}>Retirer</button>
                  <span class="hint" style="width:100%">PNG, JPEG ou WebP · 400 Ko maximum</span>
                </div>
              </div></div>
            <div class="form-grid">
              <div class="field full"><label for="s-name">Raison sociale</label><input id="s-name" name="name" value="${c.name}" maxlength="150" /></div>
              <div class="field"><label for="s-form">Forme juridique</label><input id="s-form" name="legal_form" value="${c.legal_form}" maxlength="100" placeholder="Entreprise individuelle, SARL…" /></div>
              <div class="field"><label for="s-ifu">IFU</label><input id="s-ifu" name="ifu" value="${c.ifu}" maxlength="30" inputmode="numeric" /></div>
              <div class="field"><label for="s-rccm">RCCM</label><input id="s-rccm" name="rccm" value="${c.rccm}" maxlength="50" placeholder="RB/COT/…" /></div>
              <div class="field"><label for="s-phone">Téléphone</label><input id="s-phone" name="phone" value="${c.phone}" maxlength="50" inputmode="tel" /></div>
              <div class="field"><label for="s-address">Adresse</label><input id="s-address" name="address" value="${c.address}" maxlength="250" /></div>
              <div class="field"><label for="s-city">Ville</label><input id="s-city" name="city" value="${c.city}" maxlength="100" /></div>
              <div class="field full"><label for="s-email">E-mail de facturation</label><input id="s-email" name="email" type="email" value="${c.email}" maxlength="200" /></div>
              <div class="field full"><label for="s-acts">Activités</label><input id="s-acts" name="activities" value="${c.activities.join(', ')}" maxlength="600" />
                <span class="hint">Séparées par des virgules. Elles servent à classer vos factures.</span></div>
            </div>
          </div>
          <div class="card-foot"><button class="btn btn-primary" type="submit">Enregistrer</button></div>
        </form>

        <form class="card settings-section" id="s-invoicing" data-invoicing novalidate>
          <div class="card-head bordered"><div><h2>Facturation</h2><p>Valeurs proposées par défaut sur chaque nouvelle facture.</p></div></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label for="s-prefix">Préfixe de numérotation</label><input id="s-prefix" name="prefix" value="${i.prefix}" maxlength="10" />
                <span class="hint">Exemple : <span class="mono">${i.prefix}-${new Date().getFullYear()}-0001</span></span></div>
              <div class="field"><label for="s-days">Délai de paiement (jours)</label><input id="s-days" name="payment_days" type="number" min="0" max="365" value="${i.payment_days}" /></div>
              <div class="field"><label for="s-tva">TVA par défaut (%)</label><input id="s-tva" name="default_tva" type="number" min="0" max="100" step="any" value="${i.default_tva}" />
                <span class="hint">18 % au Bénin, 0 si vous n’êtes pas assujetti</span></div>
              <div class="field"><label for="s-regime">Régime par défaut</label><select id="s-regime" name="default_regime">
                ${[['B', 'B — Taxable'], ['D', 'D — Régime d’exception'], ['A', 'A — Exonéré']].map(([k, l]) => html`<option value="${k}" ${i.default_regime === k ? 'selected' : ''}>${l}</option>`)}</select></div>
              <div class="field"><label for="s-aib">AIB par défaut (%)</label><input id="s-aib" name="default_aib" type="number" min="0" max="100" step="any" value="${i.default_aib}" /></div>
              <div class="field full"><label for="s-footer">Mention de bas de facture</label><textarea id="s-footer" name="footer" maxlength="500" placeholder="Coordonnées bancaires, numéro Mobile Money, conditions…">${i.footer}</textarea></div>
            </div>
          </div>
          <div class="card-foot"><button class="btn btn-primary" type="submit">Enregistrer</button></div>
        </form>

        <form class="card settings-section" id="s-reminders" data-reminders novalidate>
          <div class="card-head bordered"><div><h2>Rappels</h2><p>Les rappels s’affichent quand l’application est ouverte dans un onglet.</p></div></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label for="s-time">Heure des rappels</label><input id="s-time" name="time" type="time" value="${s.reminders.time}" /></div>
              <div class="field"><span class="label">Obligations</span><a class="btn" href="#/echeances" style="justify-content:flex-start">${ic('calendar', 16)}Gérer les échéances</a></div>
            </div>
          </div>
          <div class="card-foot"><button class="btn btn-primary" type="submit">Enregistrer</button></div>
        </form>

        <section class="card settings-section danger-zone" id="s-data">
          <div class="card-head bordered"><div><h2>Données du compte</h2>
            <p>${ctx.user.demo_data ? 'Ce compte contient des données de démonstration (factures, clients, échéances fictives).' : 'Effacer toutes les factures, paiements, clients et déclarations de ce compte.'}</p></div>
            ${ctx.user.demo_data ? html`<span class="badge warn">Démonstration</span>` : ''}</div>
          <div class="card-body">
            <p class="ink-2" style="font-size:13.5px">Quand la présentation est terminée, effacez ces données pour commencer avec vos vraies factures. Vos paramètres d’entreprise, votre logo et vos obligations fiscales sont conservés. La numérotation repart à ${'FAC-' + new Date().getFullYear() + '-0001'}.</p>
          </div>
          <div class="card-foot"><button class="btn btn-danger" type="button" data-clear>${ic('trash', 15)}Effacer les données et passer aux vraies données</button></div>
        </section>

        <form class="card settings-section" id="s-account" data-password novalidate>
          <div class="card-head bordered"><div><h2>Compte</h2><p>${ctx.user.name} · ${ctx.user.email}</p></div>
            <button class="btn btn-sm" type="button" data-logout>${ic('logout', 15)}Se déconnecter</button></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label for="s-cur">Mot de passe actuel</label><input id="s-cur" name="current" type="password" autocomplete="current-password" /></div>
              <div class="field"><label for="s-new">Nouveau mot de passe</label><input id="s-new" name="next" type="password" minlength="8" autocomplete="new-password" /><span class="hint">8 caractères minimum</span></div>
            </div>
          </div>
          <div class="card-foot"><button class="btn btn-primary" type="submit">Changer le mot de passe</button></div>
        </form>
      </div>
    </div>`.value;

  el.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    el.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));

  let logo = c.logo;
  const box = el.querySelector('[data-logo-box]');
  const removeBtn = el.querySelector('[data-logo-remove]');
  const fileInput = el.querySelector('[data-logo-file]');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (file.size > MAX_LOGO) { toast('Image trop lourde (400 Ko maximum).', 'err'); fileInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      logo = reader.result;
      box.innerHTML = '';
      const img = document.createElement('img');
      img.src = logo; img.alt = 'Logo';
      box.append(img);
      removeBtn.hidden = false;
    };
    reader.readAsDataURL(file);
  });
  removeBtn.addEventListener('click', () => { logo = ''; box.innerHTML = html`${ic('upload', 20)}`.value; removeBtn.hidden = true; fileInput.value = ''; });

  const save = (form, body, msg) => busy(form.querySelector('[type=submit]'), async () => {
    await api('PUT', '/api/settings', body);
    await ctx.reloadSettings();
    toast(msg);
  });

  el.querySelector('[data-company]').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = formData(e.target);
    d.activities = d.activities.split(',').map((a) => a.trim()).filter(Boolean);
    d.logo = logo;
    save(e.target, { company: d }, 'Informations enregistrées');
  });
  el.querySelector('[data-invoicing]').addEventListener('submit', (e) => {
    e.preventDefault();
    save(e.target, { invoicing: formData(e.target) }, 'Réglages de facturation enregistrés');
  });
  el.querySelector('[data-reminders]').addEventListener('submit', (e) => {
    e.preventDefault();
    save(e.target, { reminders: formData(e.target) }, 'Heure des rappels enregistrée');
  });
  el.querySelector('[data-password]').addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy(e.target.querySelector('[type=submit]'), async () => {
      await api('PUT', '/api/account/password', formData(e.target));
      e.target.reset();
      toast('Mot de passe modifié');
    });
  });
  el.querySelector('[data-logout]').addEventListener('click', logout);
  el.querySelector('[data-clear]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await confirmDialog('Effacer toutes les données ?',
      'Toutes les factures, paiements, clients et déclarations de ce compte seront supprimés définitivement. Vos paramètres et obligations sont conservés. Cette action est irréversible.',
      'Oui, tout effacer', true))) return;
    await busy(btn, async () => {
      await api('POST', '/api/account/clear-data', { confirm: 'EFFACER' });
      ctx.user.demo_data = 0;
      await ctx.reloadSettings();
      ctx.refreshBadges();
      ctx.reminder.refresh();
      toast('Données effacées : vous pouvez saisir vos vraies factures');
      location.hash = '#/';
    });
  });
  if (location.hash.includes('donnees')) el.querySelector('#s-data').scrollIntoView();
}
