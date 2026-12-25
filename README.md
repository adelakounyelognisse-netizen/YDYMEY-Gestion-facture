# YDYMEF

Application web de gestion de factures, de clients et d’échéances fiscales pour les entreprises au Bénin
(montants en FCFA, TVA, AIB, IFU, RCCM). Elle prend la suite de la maquette `maquette.html` du dépôt
YDYMEY-Gestion-facture.

## Fonctionnalités

- **Comptes utilisateurs** : inscription et connexion par e-mail et mot de passe. Chaque compte ne voit que ses propres données.
- **Clients** : création, modification, recherche, IFU, total facturé.
- **Factures**
  - Brouillon, puis validation. Le numéro définitif (`FAC-AAAA-0001`) n’est attribué qu’à la validation, ce qui garde une numérotation continue, sans trou.
  - Lignes avec quantité, prix unitaire HT et taux de TVA (18 % par défaut), AIB optionnel (1 %, 5 %…), totaux recalculés en direct.
  - Suivi des paiements (espèces, Mobile Money, virement…) avec statut automatique : non payée, partielle, payée, en retard.
  - Une facture validée ne se supprime pas : elle s’**annule** et son numéro reste réservé.
  - **Facture imprimable / PDF** : logo, IFU, RCCM, montant en lettres, mention de bas de page.
- **Régimes de facturation (groupes de la facture normalisée)**
  - **B — Taxable** : le client paie HT + TVA 18 %, TVA à reverser.
  - **D — Régime d’exception** : TVA facturée mais prise en charge par l’État ; le client paie le HT. Suivi du dossier de crédit MP à la MFRE (à déposer dans les 6 mois suivant le paiement), avec rappels.
  - **A — Exonéré** : aucune TVA (enseignement, produits vivriers…).
- **Tableau de bord** : un sélecteur Mois / Trimestre / Année pilote toutes les sections (CA, encaissements, créances par ancienneté, répartition par régime et par activité, principaux clients, prochaine échéance).
- **Échéances fiscales**
  - Obligations configurables : TVA le 10, AIB le 15 par défaut, à valider avec votre comptable.
  - Calendrier des échéances avec le nombre de factures et la TVA de chaque période.
  - Rappels aux jours choisis (J-3, J-1, J…) et à l’heure choisie : bannière, notification du navigateur et son.
  - « Marquer fait » verrouille les factures de la période, qui ne sont alors plus modifiables.
- **Exports** : liste des factures et détail des lignes en CSV (ouverture directe dans Excel), sauvegarde complète en JSON.

## Démarrer

Il faut **Node.js 22.13 ou plus récent**. La base de données SQLite est intégrée à Node : il n’y a rien d’autre à installer.

```bash
npm install
npm start
```

Ouvrez ensuite http://localhost:3000 et créez votre compte.

Les données sont enregistrées dans `data/fiscal-benin.db`. **Sauvegardez ce fichier**, ou utilisez l’export JSON.

### Variables d’environnement

| Variable | Par défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port HTTP |
| `HOST` | `127.0.0.1` | Adresse d’écoute (`0.0.0.0` pour l’ouvrir au réseau) |
| `DB_FILE` | `data/fiscal-benin.db` | Chemin de la base |
| `ALLOW_SIGNUP` | `true` | Mettre `false` pour fermer les inscriptions après avoir créé vos comptes |
| `SECURE_COOKIES` | `false` | Mettre `true` en production derrière HTTPS |
| `DEMO_ON_SIGNUP` | `true` | Phase de présentation : chaque nouveau compte reçoit des données de démonstration. Mettre `false` pour les vrais comptes. Dans l’application, *Paramètres → Données* efface ces données pour passer aux vraies factures. |

## Hébergement de démonstration sur Render (gratuit)

Le fichier `render.yaml` décrit le service. Sur [Render](https://render.com) : **New → Blueprint**, choisir ce dépôt, puis saisir `DEMO_PASSWORD` quand Render le demande.

- Formule gratuite : le service s’endort après 15 minutes sans visite (environ 1 minute pour se réveiller) et **la base est effacée à chaque redémarrage**. Ne pas y saisir de vraies données.
- Au démarrage, le compte `DEMO_EMAIL` est recréé avec `DEMO_PASSWORD`, rempli de données de démonstration.
- Pour conserver les données : passer l’instance en formule payante, ajouter un disque permanent monté sur `/var/data` et définir `DB_FILE=/var/data/fiscal-benin.db`.

## Mise en ligne (production)

1. Un petit serveur Linux (VPS) avec Node.js 22 ou plus.
2. `npm install --omit=dev`, puis lancement avec un gestionnaire de processus (systemd ou pm2) :
   `HOST=127.0.0.1 PORT=3000 SECURE_COOKIES=true ALLOW_SIGNUP=false node server.js`
3. Un reverse proxy **HTTPS** devant (Caddy ou Nginx + Let’s Encrypt) qui renvoie vers `127.0.0.1:3000`.
4. Une sauvegarde quotidienne du fichier `data/fiscal-benin.db`.

## Tests

```bash
npm test
```

## Structure

```
server.js            point d’entrée
src/db.js            schéma SQLite
src/app.js           API REST (auth, clients, factures, paiements, échéances, exports)
src/calc.js          calculs (totaux, statuts, échéances)
src/auth.js          mots de passe (scrypt), sessions, limitation des tentatives
public/              interface (HTML/CSS/JS sans étape de build)
public/facture.html  facture imprimable
test/                tests automatiques
```

## Points à valider avec votre comptable

- Les **dates limites** (le 10 pour la TVA, le 15 pour l’AIB) et les **taux d’AIB** sont des réglages par défaut. Ils sont modifiables dans l’application.
- Cette application ne remplace pas la **facture normalisée e-MECeF** de la DGI lorsqu’elle est obligatoire pour votre entreprise. L’intégration à l’API e-MECeF est une évolution possible.

## Compte de démonstration

```bash
npm run demo
```

Crée (ou recrée) le compte `demo@ydymef.bj`, rempli de fausses factures qui couvrent tous les cas : régimes A/B/D, suivi MP, retards, paiements partiels, annulation, brouillon, échéances. Le mot de passe est tiré au hasard et écrit dans `data/demo-acces.txt` (jamais publié). Les autres comptes ne sont pas touchés.

## Crédits photos

- `public/img/auth-restauration-ydymef.jpg` : photo YDYMEF (propriété de l’entreprise).
- Photos [Pexels](https://www.pexels.com/license/), licence libre autorisant l’usage commercial :
  - `public/img/auth-btp.jpg` : https://www.pexels.com/photo/construction-workers-on-busy-building-site-38706754/
  - `public/img/auth-fournitures.jpg` : https://www.pexels.com/photo/photo-of-office-supplies-6193095/
