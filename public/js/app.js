import { api, formData, dateLong, todayISO } from './util.js';
import { icon, LOGO } from './icons.js';
import * as reminder from './reminder.js';
import { dashboardView } from './views/dashboard.js';
import { invoiceListView, invoiceFormView, invoiceDetailView } from './views/invoices.js';
import { deadlinesView } from './views/deadlines.js';
import { clientsView } from './views/clients.js';
import { exportsView } from './views/exports.js';
import { settingsView } from './views/settings.js';

const $ = (id) => document.getElementById(id);

/** Shared app state passed to every view. */
export const ctx = {
  user: null,
  settings: null,
  async reloadSettings() {
    ctx.settings = await api('GET', '/api/settings');
    renderShell();
    reminder.setReminderTime(ctx.settings.reminders.time);
  },
  refreshBadges,
  reminder,
};

const greet = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Porto-Novo', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h < 18 ? 'Bonjour' : 'Bonsoir';
};

const ROUTES = [
  { re: /^\/?$/, nav: 'dashboard', title: () => `${greet()}, ${ctx.user.name.split(' ')[0]}`, sub: () => cap(dateLong(todayISO())), view: dashboardView },
  { re: /^\/factures\/nouvelle$/, nav: 'factures', title: 'Nouvelle facture', sub: 'Le numéro définitif est attribué à la validation', view: (el, c) => invoiceFormView(el, c, null), hideNew: true },
  { re: /^\/factures\/(\d+)\/modifier$/, nav: 'factures', title: 'Modifier la facture', sub: 'Les totaux se recalculent automatiquement', view: (el, c, m) => invoiceFormView(el, c, Number(m[1])), hideNew: true },
  { re: /^\/factures\/(\d+)$/, nav: 'factures', title: 'Facture', sub: 'Détail, encaissements et impression', view: (el, c, m) => invoiceDetailView(el, c, Number(m[1])) },
  { re: /^\/factures$/, nav: 'factures', title: 'Factures', sub: 'Suivi des factures émises et des encaissements', view: invoiceListView },
  { re: /^\/echeances$/, nav: 'echeances', title: 'Échéances fiscales', sub: 'Obligations déclaratives et rappels', view: deadlinesView },
  { re: /^\/clients$/, nav: 'clients', title: 'Clients', sub: 'Votre carnet de clients et leur historique', view: clientsView },
  { re: /^\/exports$/, nav: 'exports', title: 'Exports', sub: 'Données pour la déclaration et la comptabilité', view: exportsView },
  { re: /^\/parametres$/, nav: 'parametres', title: 'Paramètres', sub: 'Entreprise, facturation, rappels et compte', view: settingsView },
];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const val = (v) => (typeof v === 'function' ? v() : v);

let renderSeq = 0;
async function route() {
  if (!ctx.user) return;
  closeNav();
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const r = ROUTES.find((x) => x.re.test(path)) || ROUTES[0];
  const m = path.match(r.re);
  document.querySelectorAll('.nav-item').forEach((n) => {
    const on = n.dataset.route === r.nav;
    n.classList.toggle('active', on);
    if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
  });
  $('page-title').textContent = val(r.title);
  $('page-subtitle').textContent = val(r.sub);
  $('btn-new').hidden = !!r.hideNew;
  document.title = `${r.nav === 'dashboard' ? 'Tableau de bord' : val(r.title)} · YDYMEF`;
  const el = $('view');
  const seq = ++renderSeq;
  el.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  try {
    const holder = document.createElement('div');
    await r.view(holder, ctx, m);
    if (seq !== renderSeq) return; // a newer navigation happened meanwhile
    // The holder stays in the page: views keep a reference and re-render into it.
    el.replaceChildren(holder);
  } catch (e) {
    if (seq !== renderSeq) return;
    el.innerHTML = `<div class="card"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Impossible d’afficher cette page</h3><p></p></div></div>`;
    el.querySelector('p').textContent = e.message;
  }
  window.scrollTo({ top: 0 });
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ic]').forEach((el) => {
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.ic, el.classList.contains('nav-item') || el.classList.contains('pw-btn') ? 18 : 16));
    el.removeAttribute('data-ic');
  });
  root.querySelectorAll('[data-logo]').forEach((el) => { el.insertAdjacentHTML('afterbegin', LOGO); el.removeAttribute('data-logo'); });
  root.querySelectorAll('[data-logo-only]').forEach((el) => { el.outerHTML = LOGO; });
}

function renderShell() {
  const c = ctx.settings.company;
  $('brand-company').textContent = c.name || 'Votre entreprise';
  $('user-name').textContent = ctx.user.name;
  $('user-email').textContent = ctx.user.email;
  $('avatar').textContent = ctx.user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  $('demo-ribbon').hidden = !ctx.user.demo_data;
}

async function refreshBadges() {
  try {
    const d = await api('GET', '/api/dashboard');
    const b = $('count-invoices');
    b.hidden = !d.late.count;
    b.textContent = d.late.count;
    b.className = 'nav-count alert';
    b.title = `${d.late.count} facture(s) en retard de paiement`;
  } catch { /* ignore */ }
}

const closeNav = () => $('app').classList.remove('nav-open');

async function enterApp(user) {
  ctx.user = user;
  ctx.settings = await api('GET', '/api/settings');
  $('auth').hidden = true;
  $('app').hidden = false;
  renderShell();
  reminder.start(ctx.settings);
  refreshBadges();
  route();
}

let signupAllowed = true;
const AUTH_HASH = { login: '#/connexion', register: '#/inscription' };

function showAuth(config) {
  ctx.user = null;
  reminder.stop();
  signupAllowed = !!config.allowSignup;
  $('app').hidden = true;
  $('auth').hidden = false;
  document.querySelectorAll('[data-signup-only]').forEach((e) => { e.hidden = !signupAllowed; });
  showAuthScreen(location.hash === AUTH_HASH.register && signupAllowed ? 'register' : 'login', { focus: true, push: false });
}

function showAuthScreen(name, { focus = false, push = true } = {}) {
  if (name === 'register' && !signupAllowed) name = 'login';
  for (const n of ['login', 'register']) {
    const on = n === name;
    $(`screen-${n}`).hidden = !on;
  }
  document.title = `${name === 'register' ? 'Créer un compte' : 'Connexion'} · YDYMEF`;
  if (push && location.hash !== AUTH_HASH[name]) history.replaceState(null, '', AUTH_HASH[name]);
  if (focus) setTimeout(() => $(`screen-${name}`).querySelector('input')?.focus(), 30);
}

function passwordScore(pw) {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  else if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) s += 0.5;
  return Math.max(1, Math.min(4, Math.floor(s)));
}
const PW_LABEL = ['', 'Trop faible', 'Moyen', 'Bon', 'Excellent'];

const FIELD_MSG = {
  email: 'Saisissez une adresse e-mail valide.',
  password: 'Saisissez votre mot de passe.',
  name: 'Indiquez votre nom.',
};

const SLIDE_MS = 7000;
function setupSlideshow() {
  const slides = [...document.querySelectorAll('.hero-slide')];
  const tabs = [...document.querySelectorAll('.hero-tabs [data-slide]')];
  if (!slides.length) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelector('.hero-tabs').style.setProperty('--slide-ms', `${SLIDE_MS}ms`);
  if (reduced) document.querySelector('.hero-tabs').classList.add('paused');
  let cur = 0, timer;
  const show = (i) => {
    cur = (i + slides.length) % slides.length;
    slides.forEach((s, k) => s.classList.toggle('active', k === cur));
    tabs.forEach((t, k) => {
      t.classList.remove('active');
      if (k === cur) { void t.offsetWidth; t.classList.add('active'); } // restart the progress bar
      t.setAttribute('aria-current', k === cur ? 'true' : 'false');
    });
  };
  const start = () => {
    clearInterval(timer);
    if (!reduced) timer = setInterval(() => { if (!$('auth').hidden) show(cur + 1); }, SLIDE_MS);
  };
  tabs.forEach((t, k) => t.addEventListener('click', () => { show(k); start(); }));
  slides.forEach((s) => { if (s.dataset.pos) s.style.backgroundPosition = s.dataset.pos; });
  show(0);
  start();
}

function setupAuth() {
  setupSlideshow();
  document.querySelectorAll('[data-year]').forEach((e) => { e.textContent = new Date().getFullYear(); });
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => showAuthScreen(b.dataset.go, { focus: true })));
  window.addEventListener('hashchange', () => {
    if (ctx.user) return;
    if (location.hash === AUTH_HASH.register) showAuthScreen('register', { push: false });
    else if (location.hash === AUTH_HASH.login) showAuthScreen('login', { push: false });
  });

  document.querySelectorAll('[data-pw-toggle]').forEach((btn) => btn.addEventListener('click', () => {
    const input = $(btn.getAttribute('aria-controls'));
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.innerHTML = icon(show ? 'eyeOff' : 'eye', 18);
    btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    input.focus();
  }));

  document.querySelector('[data-forgot]').addEventListener('click', () => {
    const msg = document.querySelector('[data-forgot-msg]');
    msg.hidden = !msg.hidden;
  });

  const pw = $('r-pass');
  const meter = document.querySelector('[data-pw-meter]');
  const hint = document.querySelector('[data-pw-hint]');
  pw.addEventListener('input', () => {
    const sc = passwordScore(pw.value);
    meter.dataset.score = pw.value ? sc : 0;
    hint.textContent = pw.value
      ? (pw.value.length < 8 ? `Encore ${8 - pw.value.length} caractère(s) minimum.` : `Sécurité : ${PW_LABEL[sc]}`)
      : 'Au moins 8 caractères, idéalement avec chiffres et majuscules.';
  });

  for (const [formId, url] of [['form-login', '/api/auth/login'], ['form-register', '/api/auth/register']]) {
    const form = $(formId);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      const err = form.querySelector('[data-error]');
      err.textContent = '';
      const invalid = [...form.elements].find((el) => el.willValidate && !el.checkValidity());
      if (invalid) {
        err.textContent = invalid.name === 'password' && formId === 'form-register'
          ? 'Le mot de passe doit contenir au moins 8 caractères.'
          : FIELD_MSG[invalid.name] || 'Vérifiez les champs du formulaire.';
        invalid.focus();
        return;
      }
      btn.disabled = true;
      const label = btn.innerHTML;
      btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-color:rgba(255,255,255,.4);border-top-color:#fff"></span>';
      try {
        const { user } = await api('POST', url, formData(form));
        form.reset();
        meter.dataset.score = 0;
        document.querySelectorAll('[data-pw-toggle]').forEach((b) => { b.innerHTML = icon('eye', 18); $(b.getAttribute('aria-controls')).type = 'password'; });
        history.replaceState(null, '', '#/');
        await enterApp(user);
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        btn.disabled = false;
        btn.innerHTML = label;
      }
    });
  }
}

export async function logout() {
  try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
  history.replaceState(null, '', AUTH_HASH.login);
  showAuth(await api('GET', '/api/auth/config'));
}

function setupShell() {
  $('btn-logout').addEventListener('click', logout);
  $('btn-menu').addEventListener('click', () => $('app').classList.add('nav-open'));
  $('scrim').addEventListener('click', closeNav);
  window.addEventListener('scroll', () => $('topbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  // Keyboard shortcut: "n" opens a new invoice (when not typing).
  document.addEventListener('keydown', (e) => {
    if (!ctx.user || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('.modal')) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); location.hash = '#/factures/nouvelle'; }
  });
}

async function boot() {
  hydrateIcons();
  setupAuth();
  setupShell();
  window.addEventListener('hashchange', route);
  window.addEventListener('fb:logout', async () => { if (ctx.user) showAuth(await api('GET', '/api/auth/config')); });
  try {
    const [{ user }, config] = await Promise.all([api('GET', '/api/auth/me'), api('GET', '/api/auth/config')]);
    $('boot').remove();
    if (user) await enterApp(user); else showAuth(config);
  } catch {
    $('boot').textContent = 'Le serveur ne répond pas. Vérifiez qu’il est démarré, puis rechargez la page.';
  }
}

boot();
