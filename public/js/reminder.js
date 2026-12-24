// Fiscal deadline reminders: banner + browser notification + sound loop.
// Works while a tab of the app is open.
import { api, dateLong, periodFR, todayISO, toast, number } from './util.js';
import { icon } from './icons.js';

const ACK_KEY = 'fb_reminder_ack_v1';
const SOUND_KEY = 'fb_sound_v1';
const MAX_LOOP_MS = 2 * 60 * 1000;

let deadlines = [];
let mpItems = [];
let reminderTime = '09:00';
let audioCtx = null;
let loopTimer = null;
let loopStarted = 0;
let currentKey = null;
let lastFetch = 0;

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const soundWanted = () => store.get(SOUND_KEY, false);

function ensureAudio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

export function playChime() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.02;
  [[880, 0], [660, 0.22], [880, 0.44]].forEach(([freq, at]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + at);
    gain.gain.exponentialRampToValueAtTime(0.35, t0 + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + 0.22);
  });
}

function startLoop() {
  if (loopTimer || !soundWanted()) return;
  loopStarted = Date.now();
  playChime();
  loopTimer = setInterval(() => {
    if (Date.now() - loopStarted > MAX_LOOP_MS) return stopLoop();
    playChime();
  }, 4000);
}
function stopLoop() { clearInterval(loopTimer); loopTimer = null; }

function renderSoundUI() {
  const on = soundWanted();
  const btn = $('btn-sound');
  btn.innerHTML = icon(on ? 'bell' : 'bellOff', 18);
  btn.classList.toggle('on', on);
  btn.title = on ? 'Rappels sonores activés — cliquer pour couper' : 'Activer les rappels sonores et les notifications';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', String(on));
}

const acked = () => store.get(ACK_KEY, []);
function ack(key) {
  const list = acked().slice(-50);
  list.push(key);
  store.set(ACK_KEY, list);
}

/** Pick the deadline that deserves an alert right now, if any. */
function pickAlert(now = new Date()) {
  const today = todayISO();
  const [hh, mm] = reminderTime.split(':').map(Number);
  const [nh, nm] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Porto-Novo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(now).split(':').map(Number);
  const nowMin = nh * 60 + nm;
  if (nowMin < hh * 60 + mm) return null;
  const done = acked();
  const candidates = deadlines.filter((d) => d.status === 'late' || (d.status === 'todo' && d.remind_days.includes(d.days_left)))
    .map((d) => ({ ...d, key: `${d.obligation_id}|${d.period}|${today}` }))
    .filter((d) => !done.includes(d.key));
  // Régime D: remind every day during the last 30 days before the MFRE deadline, and after it.
  for (const i of mpItems) {
    if (i.mp_state !== 'to_file' || i.mp_days_left > 30) continue;
    const key = `mp|${i.id}|${today}`;
    if (!done.includes(key)) candidates.push({ kind: 'mp', key, days_left: i.mp_days_left, inv: i });
  }
  candidates.sort((a, b) => a.days_left - b.days_left);
  return candidates[0] || null;
}

function paintAlert({ tone, iconName, tag, count, countLabel, title, msg, href, linkText, key, notifTag }) {
  const banner = $('alert-banner');
  banner.className = `alert-x ${tone}`;
  $('alert-icon').innerHTML = icon(iconName, 22);
  $('alert-tag').textContent = tag;
  $('alert-count').innerHTML = `<b>${count}</b><span>${countLabel}</span>`;
  $('alert-title').textContent = title;
  $('alert-message').textContent = msg;
  $('alert-link').href = href;
  $('alert-link').innerHTML = `${linkText}${icon('arrowRight', 15)}`;
  banner.hidden = false;
  if (currentKey !== key) {
    currentKey = key;
    banner.classList.remove('ax-enter'); void banner.offsetWidth; banner.classList.add('ax-enter');
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification(`YDYMEF — ${title}`, { body: msg, tag: notifTag }); } catch { /* ignore */ }
    }
    startLoop();
  }
}

const countFor = (days) => (days < 0
  ? { count: `+${-days}`, countLabel: -days > 1 ? 'jours de retard' : 'jour de retard' }
  : days === 0 ? { count: 'J', countLabel: 'aujourd’hui' }
    : { count: `J-${days}`, countLabel: days > 1 ? `${days} jours restants` : 'demain' });

function showBanner(d) {
  const late = d.days_left < 0;
  if (d.kind === 'mp') return showMpBanner(d, late);
  let msg = `Période ${periodFR(d.period)} · date limite le ${dateLong(d.date)}.`;
  if (d.uses_invoices) {
    msg += d.invoice_count
      ? ` ${d.invoice_count} facture${d.invoice_count > 1 ? 's' : ''} à déclarer, payées ou non.`
      : ' Aucune facture sur la période : vérifiez si une déclaration néant est requise.';
  }
  paintAlert({
    tone: late ? 'danger' : d.days_left <= 1 ? 'urgent' : 'warn',
    iconName: late ? 'alert' : 'bell',
    tag: late ? 'Déclaration en retard' : 'Rappel fiscal',
    ...countFor(d.days_left),
    title: late ? `${d.name} : régularisez au plus vite` : d.days_left === 0 ? `${d.name} à déposer aujourd’hui` : `${d.name} à déposer`,
    msg, href: '#/echeances', linkText: 'Voir l’échéance', key: d.key, notifTag: 'ydymef-fiscal',
  });
}

function showMpBanner(d, late) {
  const i = d.inv;
  paintAlert({
    tone: late ? 'danger' : d.days_left <= 7 ? 'urgent' : 'warn',
    iconName: late ? 'alert' : 'receipt',
    tag: late ? 'Dossier MP en retard' : 'Régime D · dossier MP',
    ...countFor(d.days_left),
    title: `${number(i.tva_total)} FCFA de TVA à récupérer · ${i.number}`,
    msg: `Déposez le dossier de crédit MP à la MFRE avant le ${dateLong(i.mp_deadline)}. Sans ce dossier, la TVA reste due aux impôts.`,
    href: `#/factures/${i.id}`, linkText: 'Ouvrir la facture', key: d.key, notifTag: 'ydymef-mp',
  });
}

function hideBanner() {
  $('alert-banner').hidden = true;
  currentKey = null;
  stopLoop();
}

export function check() {
  const d = pickAlert();
  if (d) showBanner(d); else hideBanner();
  const mpUrgent = mpItems.filter((i) => i.mp_state === 'to_file' && i.mp_days_left <= 30);
  const pending = deadlines.filter((x) => x.status === 'late' || (x.status === 'todo' && x.days_left <= 7)).length + mpUrgent.length;
  const late = deadlines.some((x) => x.status === 'late') || mpUrgent.some((i) => i.mp_days_left < 0);
  const badge = $('count-deadlines');
  badge.hidden = !pending;
  badge.textContent = pending;
  badge.className = `nav-count${late ? ' alert' : ''}`;
}

export async function refresh() {
  try {
    [deadlines, mpItems] = await Promise.all([api('GET', '/api/deadlines?back=3&ahead=2'), api('GET', '/api/mp-followups')]);
    lastFetch = Date.now();
    check();
  } catch { /* offline or logged out: keep last state */ }
}

export function setReminderTime(t) { reminderTime = t || '09:00'; check(); }

let started = false;
export function start(settings) {
  setReminderTime(settings.reminders.time);
  renderSoundUI();
  refresh();
  if (started) return;
  started = true;

  $('btn-sound').addEventListener('click', async () => {
    const on = !soundWanted();
    store.set(SOUND_KEY, on);
    renderSoundUI();
    if (on) {
      ensureAudio();
      playChime();
      if ('Notification' in window && Notification.permission === 'default') {
        try { await Notification.requestPermission(); } catch { /* ignore */ }
      }
      if (currentKey) startLoop();
      toast('Rappels sonores activés');
    } else { stopLoop(); toast('Rappels sonores coupés'); }
  });
  $('btn-alert-ack').addEventListener('click', () => { if (currentKey) ack(currentKey); hideBanner(); check(); });
  // Browsers only allow audio after a user gesture: unlock on the first click.
  document.addEventListener('pointerdown', () => { if (soundWanted()) ensureAudio(); }, { once: true });

  setInterval(() => {
    if (Date.now() - lastFetch > 10 * 60 * 1000) refresh(); else check();
  }, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

export function stop() { hideBanner(); deadlines = []; mpItems = []; }
