import { html, ic, todayISO, addDays, monthBounds, download, toast, periodFR } from '../util.js';

export async function exportsView(el) {
  const today = todayISO();
  const prev = monthBounds(addDays(monthBounds(today).from, -1));

  el.innerHTML = html`
    <div class="grid grid-main">
      <div class="card">
        <div class="card-head bordered"><div><h2>Factures d’une période</h2><p>Fichiers CSV compatibles Excel, LibreOffice et Google Sheets</p></div></div>
        <div class="card-body">
          <form data-form novalidate>
            <div class="seg" style="margin-bottom:16px">
              <button type="button" class="active" data-range="prev">${periodFR(prev.from.slice(0, 7))}</button>
              <button type="button" data-range="month">Mois en cours</button>
              <button type="button" data-range="year">Année ${today.slice(0, 4)}</button>
              <button type="button" data-range="custom">Personnalisée</button>
            </div>
            <div class="form-grid">
              <div class="field"><label for="e-from">Du</label><input id="e-from" name="from" type="date" value="${prev.from}" required /></div>
              <div class="field"><label for="e-to">Au</label><input id="e-to" name="to" type="date" value="${prev.to}" required /></div>
            </div>
          </form>
          <hr class="divider" />
          <div style="display:grid;gap:10px">
            <button class="btn btn-lg" style="justify-content:flex-start;height:auto;padding:14px 16px;text-align:left" data-dl="invoices">
              <span class="empty-icon" style="margin:0;width:36px;height:36px;background:var(--accent-soft);color:var(--accent)">${ic('file', 18)}</span>
              <span style="flex:1;white-space:normal"><strong style="display:block;font-weight:600">Liste des factures</strong><span class="muted" style="font-size:13px;font-weight:400">Une ligne par facture : HT, TVA, AIB, TTC, encaissé, IFU client</span></span>${ic('download', 16)}</button>
            <button class="btn btn-lg" style="justify-content:flex-start;height:auto;padding:14px 16px;text-align:left" data-dl="lines">
              <span class="empty-icon" style="margin:0;width:36px;height:36px">${ic('receipt', 18)}</span>
              <span style="flex:1;white-space:normal"><strong style="display:block;font-weight:600">Détail des lignes</strong><span class="muted" style="font-size:13px;font-weight:400">Une ligne par article facturé, pour l’analyse ou la comptabilité</span></span>${ic('download', 16)}</button>
          </div>
        </div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-body">
          <div class="empty-icon" style="margin:0 0 12px">${ic('database', 18)}</div>
          <h2 style="font-size:15px">Sauvegarde complète</h2>
          <p class="ink-2" style="font-size:13.5px;margin:6px 0 16px">Paramètres, clients, factures, paiements et déclarations dans un fichier JSON. Conservez-en une copie chaque mois.</p>
          <button class="btn btn-block" data-backup>${ic('download', 16)}Télécharger la sauvegarde</button>
        </div></div>
        <div class="banner info" style="margin:16px 0 0">${ic('info', 18)}<div class="b-text"><strong>Pour votre déclaration</strong>
          <span class="b-sub">La liste des factures du mois écoulé contient les montants à reporter sur la plateforme de la DGI ou à transmettre à votre comptable.</span></div></div>
      </div>
    </div>`.value;

  const form = el.querySelector('[data-form]');
  el.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    el.querySelectorAll('[data-range]').forEach((x) => x.classList.toggle('active', x === b));
    const r = { prev, month: monthBounds(today), year: { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` } }[b.dataset.range];
    if (r) { form.from.value = r.from; form.to.value = r.to; } else form.from.focus();
  }));
  form.addEventListener('input', () => el.querySelectorAll('[data-range]').forEach((x) => x.classList.toggle('active', x.dataset.range === 'custom')));
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => {
    const from = form.from.value, to = form.to.value;
    if (!from || !to || from > to) { toast('Choisissez une période valide.', 'err'); return; }
    download(`/api/export/${b.dataset.dl}.csv?from=${from}&to=${to}`);
    toast('Téléchargement lancé');
  }));
  el.querySelector('[data-backup]').addEventListener('click', () => { download('/api/export/backup.json'); toast('Téléchargement lancé'); });
}
