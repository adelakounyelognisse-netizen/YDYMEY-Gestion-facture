// Données de démonstration : un jeu de fausses factures qui couvre chaque cas
// (régimes A/B/D, suivi MP, retards, paiements partiels, annulation, brouillon,
// échéances). Tout passe par l'API réelle, donc par les mêmes règles métier.
//
// `api(method, url, body)` doit appeler l'API au nom de l'utilisateur à remplir.
import { todayISO, addDays, addMonths } from './calc.js';

export async function seedDemoData(api, { today = todayISO() } = {}) {
  const d = (n) => addDays(today, n);
  const L = (description, qty, unit_price, tva_rate = 18) => ({ description, qty, unit_price, tva_rate });
  const month = today.slice(0, 7);
  const prevPeriod = addMonths(month, -1);

  // Coordonnées d'entreprise fictives (le nom saisi à l'inscription est conservé).
  const s = await api('GET', '/api/settings');
  await api('PUT', '/api/settings', {
    company: {
      ifu: s.company.ifu || '0202212345678', rccm: s.company.rccm || 'RB/COT/24 A 12345',
      address: s.company.address || 'Lot 214, Akpakpa', city: s.company.city || 'Cotonou',
      phone: s.company.phone || '+229 01 97 00 00 00',
    },
    invoicing: { footer: s.invoicing.footer || 'Paiement par virement (BOA Bénin) ou Mobile Money au +229 01 97 00 00 00. Merci de votre confiance.' },
  });

  const C = {};
  for (const [k, c] of Object.entries({
    sogea: { name: 'SOGEA Bénin', city: 'Cotonou', ifu: '3200000000000', phone: '+229 21 30 00 00', email: 'achats@sogea.bj' },
    ambassade: { name: 'Ambassade du Canada', city: 'Cotonou', phone: '+229 21 31 00 00' },
    ong: { name: 'ONG Santé Pour Tous', city: 'Parakou', ifu: '3201900011122' },
    hotel: { name: 'Hôtel du Port', city: 'Cotonou', ifu: '3201811112222' },
    ecole: { name: 'École Les Palmiers', city: 'Abomey-Calavi' },
    cabinet: { name: 'Cabinet ABC Conseil', city: 'Porto-Novo' },
    marche: { name: 'Coopérative du marché Dantokpa', city: 'Cotonou' },
  })) C[k] = (await api('POST', '/api/clients', c)).id;

  const issue = (o) => api('POST', '/api/invoices', { ...o, issue: true });
  const pay = (inv, date, amount, method = 'Virement') => api('POST', `/api/invoices/${inv.id}/payments`, { date, amount, method });

  // Historique sur 12 mois (payé) pour les graphiques
  const history = [
    ['sogea', 'B', 'BTP', [L('Terrassement parcelle', 1, 850000)]],
    ['hotel', 'B', 'Restauration', [L('Buffet séminaire, 80 couverts', 80, 4500)]],
    ['ambassade', 'D', 'Fourniture de bureau', [L('Mobilier de bureau', 8, 85000)]],
    ['ecole', 'A', 'Fourniture de bureau', [L('Formation comptable (enseignement)', 12, 15000)]],
    ['sogea', 'B', 'BTP', [L('Coulage dalle', 1, 1200000)]],
    ['ong', 'D', 'Restauration', [L('Pauses-café, 3 jours', 120, 2500)]],
    ['cabinet', 'B', 'Fourniture de bureau', [L('Ramettes et classeurs', 60, 3500)]],
    ['hotel', 'B', 'Restauration', [L('Dîner de gala', 60, 9000)]],
    ['sogea', 'B', 'BTP', [L('Carrelage', 10, 25000), L("Main d'œuvre", 6, 25000)]],
    ['marche', 'A', 'Restauration', [L('Maïs (produit vivrier)', 40, 12000), L('Tomates (produit vivrier)', 30, 8000)]],
  ];
  const histInv = [];
  for (let k = 0; k < history.length; k++) {
    const [cl, regime, activity, lines] = history[k];
    const date = `${addMonths(month, -(11 - k))}-0${(k % 8) + 2}`;
    const inv = await issue({ client_id: C[cl], regime, activity, issue_date: date, due_date: addDays(date, 15), lines });
    await pay(inv, addDays(date, 10), inv.amount_due, k % 3 ? 'Virement' : 'Mobile Money');
    histInv.push(inv);
  }

  // Régime D : chaque étape du suivi MP
  const mpObtained = histInv[2];
  await api('PUT', `/api/invoices/${mpObtained.id}/mp`, { status: 'deposited', deposited_at: addDays(mpObtained.issue_date, 30), reference: 'MFRE-2026-0141' });
  await api('PUT', `/api/invoices/${mpObtained.id}/mp`, { status: 'obtained', obtained_at: addDays(mpObtained.issue_date, 52) });
  const mpDeposited = await issue({ client_id: C.ambassade, regime: 'D', activity: 'BTP', issue_date: d(-75), due_date: d(-60), lines: [L('Réfection toiture chancellerie', 1, 950000)] });
  await pay(mpDeposited, d(-62), mpDeposited.amount_due);
  await api('PUT', `/api/invoices/${mpDeposited.id}/mp`, { status: 'deposited', deposited_at: d(-20), reference: 'MFRE-2026-0388' });
  const mpUrgent = await issue({ client_id: C.ong, regime: 'D', activity: 'Fourniture de bureau', issue_date: d(-195), due_date: d(-180), lines: [L('Kits informatiques', 10, 60000)] });
  await pay(mpUrgent, d(-165), mpUrgent.amount_due); // délai MP dans ~15 jours
  await issue({ client_id: C.ambassade, regime: 'D', activity: 'Restauration', issue_date: d(-6), due_date: d(24), lines: [L('Réception fête nationale, 150 couverts', 150, 7000)] });

  // Mois précédent : factures B et A à déclarer
  const prevB = await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: `${prevPeriod}-12`, due_date: `${prevPeriod}-27`, lines: [L('Pose de pavés', 120, 6500)], aib_rate: 1 });
  await pay(prevB, `${prevPeriod}-25`, prevB.amount_due);
  await issue({ client_id: C.marche, regime: 'A', activity: 'Restauration', issue_date: `${prevPeriod}-18`, due_date: d(10), lines: [L('Maïs (produit vivrier)', 25, 12000)] });

  // Mois en cours : tous les statuts de paiement
  const paid = await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: d(-20), due_date: d(-5), lines: [L('Coulage dalle', 1, 780000)], aib_rate: 1 });
  await pay(paid, d(-8), paid.amount_due);
  const partial = await issue({ client_id: C.hotel, regime: 'B', activity: 'Restauration', issue_date: d(-9), due_date: d(21), lines: [L('Buffet de fin d’année', 120, 6000)] });
  await pay(partial, d(-2), 300000, 'Mobile Money');
  await issue({ client_id: C.cabinet, regime: 'B', activity: 'Fourniture de bureau', issue_date: d(-3), due_date: d(27), lines: [L('Fauteuils ergonomiques', 4, 65000), L('Lampes de bureau', 4, 18000)] });
  await issue({ client_id: C.ecole, regime: 'A', activity: 'Fourniture de bureau', issue_date: d(-12), due_date: d(3), lines: [L('Cours de soutien (enseignement)', 10, 15000)] });

  // Retards de paiement
  await issue({ client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: d(-55), due_date: d(-40), lines: [L('Façade', 1, 640000)] });
  await issue({ client_id: C.cabinet, regime: 'B', activity: 'Fourniture de bureau', issue_date: d(-110), due_date: d(-95), lines: [L('Cartouches d’encre', 25, 9500)] });

  // Annulée et brouillon
  const cancelled = await issue({ client_id: C.hotel, regime: 'B', activity: 'Restauration', issue_date: d(-15), due_date: d(0), lines: [L('Cocktail (annulé par le client)', 50, 3000)] });
  await api('POST', `/api/invoices/${cancelled.id}/cancel`);
  await api('POST', '/api/invoices', { client_id: C.sogea, regime: 'B', activity: 'BTP', issue_date: today, lines: [L('Peinture extérieure (devis en cours)', 1, 150000)] });

  // Déclarations : périodes anciennes faites ; mois précédent : TVA faite, AIB en retard
  const obligations = await api('GET', '/api/obligations');
  const deadlines = await api('GET', '/api/deadlines?back=12&ahead=1');
  for (const dl of deadlines) {
    if (dl.period < prevPeriod) await api('POST', '/api/declarations', { obligation_id: dl.obligation_id, period: dl.period, done_at: addDays(dl.date, -2) });
  }
  const tva = obligations.find((o) => o.name.includes('TVA'));
  if (tva && deadlines.some((x) => x.period === prevPeriod)) {
    await api('POST', '/api/declarations', { obligation_id: tva.id, period: prevPeriod, done_at: addDays(`${month}-10`, -1) <= today ? addDays(`${month}-10`, -1) : today });
  }

  return { clients: Object.keys(C).length };
}
