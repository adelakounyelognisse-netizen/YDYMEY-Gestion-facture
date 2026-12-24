// Shared front-end helpers.
import { icon } from './icons.js';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event('fb:logout'));
    throw new ApiError(res.status, (data && data.error) || 'Une erreur est survenue.');
  }
  return data;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Tagged template: escapes interpolations unless wrapped with raw(). */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) {
      const v = values[i];
      if (v && v.__raw) out += v.value;
      else if (Array.isArray(v)) out += v.map((x) => (x && x.__raw ? x.value : esc(x))).join('');
      else if (v === false || v === null || v === undefined) out += '';
      else out += esc(v);
    }
  });
  return raw(out);
}
export const raw = (value) => ({ __raw: true, value: String(value), toString() { return this.value; } });
export const ic = (name, size, cls) => raw(icon(name, size, cls));

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const number = (n) => nf.format(Math.round(Number(n) || 0));
export const money = (n) => `${number(n)} FCFA`;
export function compact(n) {
  const v = Math.abs(n);
  if (v >= 1e9) return `${(n / 1e9).toFixed(1).replace('.', ',').replace(',0', '')} Md`;
  if (v >= 1e6) return `${(n / 1e6).toFixed(1).replace('.', ',').replace(',0', '')} M`;
  if (v >= 1e3) return `${Math.round(n / 1e3)} k`;
  return String(n);
}

export function dateFR(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d || 1).toLocaleDateString('fr-FR', opts);
}
export const dateLong = (iso) => dateFR(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const periodFR = (p) => cap(dateFR(p + '-01', { month: 'long', year: 'numeric' }));
export const monthShort = (p) => cap(dateFR(p + '-01', { month: 'short' }).replace('.', ''));

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Porto-Novo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function addDays(iso, n) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
export function monthBounds(iso = todayISO()) {
  const [y, m] = iso.split('-').map(Number);
  return { from: `${iso.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
export const plural = (n, one, many) => `${number(n)} ${n > 1 ? many : one}`;

export const STATUS = {
  draft: { label: 'Brouillon', cls: '' },
  unpaid: { label: 'À encaisser', cls: 'info' },
  partial: { label: 'Partiellement payée', cls: 'warn' },
  paid: { label: 'Payée', cls: 'success' },
  late: { label: 'En retard', cls: 'danger' },
  cancelled: { label: 'Annulée', cls: '' },
};
export const statusBadge = (s) => html`<span class="badge ${STATUS[s]?.cls || ''}">${STATUS[s]?.label || s}</span>`;

const TAG_COLORS = ['#0c6b48', '#c2410c', '#1d5fc4', '#7c3aed', '#be185d', '#0e7490'];
export function activityTag(name, activities = []) {
  if (!name) return raw('<span class="muted">—</span>');
  const i = Math.max(0, activities.indexOf(name));
  return html`<span class="tag"><i style="background:${TAG_COLORS[i % TAG_COLORS.length]}"></i>${name}</span>`;
}
export const activityColor = (name, activities = []) => TAG_COLORS[Math.max(0, activities.indexOf(name)) % TAG_COLORS.length];

export const emptyState = (iconName, title, text, action = '') => html`
  <div class="empty"><div class="empty-icon">${ic(iconName, 20)}</div><h3>${title}</h3><p>${text}</p>${action}</div>`;
export const loading = () => raw('<div class="loading"><div class="spinner"></div></div>');

let toastTimer;
export function toast(message, kind = 'ok') {
  const el = document.getElementById('toast');
  el.innerHTML = icon(kind === 'err' ? 'alert' : 'check', 16) + `<span>${esc(message)}</span>`;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
}

/** Open a modal; onMount(body, close) wires it. Resolves with close(value). */
export function modal(title, contentHtml, onMount, { width } = {}) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    const prevFocus = document.activeElement;
    root.innerHTML = html`
      <div class="modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" ${raw(width ? `style="max-width:${width}px"` : '')}>
          <div class="modal-header"><h3 id="modal-title">${title}</h3><button class="icon-btn sm" data-close aria-label="Fermer">${ic('x', 16)}</button></div>
          <div class="modal-body">${raw(contentHtml)}</div>
        </div>
      </div>`.value;
    const close = (result) => {
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(result);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-close]').addEventListener('click', () => close(null));
    root.querySelector('.modal-backdrop').addEventListener('mousedown', (e) => { if (e.target.classList.contains('modal-backdrop')) close(null); });
    onMount(root.querySelector('.modal-body'), close);
    const first = root.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea, .modal-body [data-yes]');
    if (first) first.focus();
  });
}

export function confirmDialog(title, message, okLabel = 'Confirmer', danger = false) {
  return modal(title, html`
    <p>${message}</p>
    <div class="form-actions">
      <button class="btn" data-no>Annuler</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${okLabel}</button>
    </div>`.value, (body, close) => {
    body.querySelector('[data-no]').addEventListener('click', () => close(false));
    body.querySelector('[data-yes]').addEventListener('click', () => close(true));
  });
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; continue; }
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

/** Disable a button while an async action runs; toast any error. */
export async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message, 'err'); return undefined; } finally { if (btn) btn.disabled = false; }
}

export function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Make table rows with data-href navigable by click and Enter. */
export function linkRows(root) {
  root.querySelectorAll('tr[data-href]').forEach((tr) => {
    tr.classList.add('row-link');
    tr.tabIndex = 0;
    const go = (e) => { if (e.target.closest('a,button,input,select')) return; location.hash = tr.dataset.href; };
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(e); });
  });
}

export const REGIMES = {
  A: { code: 'A', label: 'Exonéré', long: 'Régime A — Exonéré de TVA', cls: '', hint: 'Enseignement, produits vivriers (maïs, tomate…). Aucune TVA facturée.' },
  B: { code: 'B', label: 'Taxable', long: 'Régime B — Taxable', cls: 'accent', hint: 'Le client paie le HT + la TVA, que vous reversez aux impôts.' },
  D: { code: 'D', label: 'Exception', long: 'Régime D — Régime d’exception', cls: 'warn', hint: 'TVA facturée mais prise en charge par l’État : le client paie le HT, vous récupérez la TVA via un crédit MP auprès de la MFRE.' },
};
export const regimeBadge = (r) => html`<span class="badge plain regime-${r || 'B'}" title="${REGIMES[r || 'B'].long}">${r || 'B'}</span>`;

export const MP_STATES = {
  awaiting_payment: { label: 'Attente paiement client', cls: '' },
  to_file: { label: 'Dossier MP à déposer', cls: 'warn' },
  deposited: { label: 'Déposé à la MFRE', cls: 'info' },
  obtained: { label: 'Crédit MP obtenu', cls: 'success' },
};
export function mpBadge(inv) {
  if (!inv.mp_state) return raw('');
  const s = MP_STATES[inv.mp_state];
  const late = inv.mp_state === 'to_file' && inv.mp_days_left < 0;
  return html`<span class="badge ${late ? 'danger' : s.cls}">${late ? 'Délai MP dépassé' : s.label}</span>`;
}

/**
 * Photo banner at the top of a section page.
 * stats: [{ label, value, sub?, tone?: 'danger'|'warn'|'ok' }]
 */
export function pageHero({ image, pos = 'center', eyebrow, title, sub, stats = [], actions = '' }) {
  return html`
    <section class="p-hero" style="--hero-img:url('${image}');--hero-pos:${pos}">
      <div class="ph-body">
        <div class="ph-text">
          ${eyebrow ? html`<p class="ph-eyebrow">${eyebrow}</p>` : ''}
          <h2 class="ph-title">${title}</h2>
          ${sub ? html`<p class="ph-sub">${sub}</p>` : ''}
        </div>
        ${actions ? html`<div class="ph-actions">${actions}</div>` : ''}
      </div>
      ${stats.length ? html`<div class="ph-stats">${stats.map((s) => html`
        <div class="ph-stat ${s.tone || ''}"><span>${s.label}</span><b>${s.value}</b>${s.sub ? html`<em>${s.sub}</em>` : ''}</div>`)}</div>` : ''}
    </section>`;
}

/** Image-backed call-to-action tile. */
export function photoTile({ image, pos = 'center', title, text, href, cta, icon: iconName = 'arrowRight' }) {
  return html`
    <a class="photo-tile" href="${href}" style="--tile-img:url('${image}');--tile-pos:${pos}">
      <div><h3>${title}</h3><p>${text}</p></div>
      <span class="pt-cta">${cta}${ic(iconName, 15)}</span>
    </a>`;
}

const AVATAR_COLORS = ['#0c6b48', '#1d5fc4', '#c2410c', '#7c3aed', '#be185d', '#0e7490', '#a16207'];
export function avatarColor(name = '') {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export const initials = (name = '') => name.split(/\s+/).filter((w) => /\p{L}/u.test(w[0] || '')).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
