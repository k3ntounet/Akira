# AKIRA CYBERWAR
### CYBER THREAT INTELLIGENCE & MONITORING

Plateforme de veille sur les revendications de rançongiciels (sources : RansomLook, Ransomware.live, Ransomfeed ; avis officiels CISA et CERT-FR), centrée sur la détection des institutions camerounaises.

## Prérequis
- Node.js ≥ 20 (testé avec 22.22)
- MongoDB ≥ 7 (testé avec 9.0), authentification activée

## Installation

```bash
npm install
cp .env.example .env        # puis compléter (un .env avec JWT_SECRET généré existe déjà)
```

### 1. Créer l'utilisateur MongoDB de l'application
L'instance locale a l'authentification activée. Avec un compte administrateur MongoDB :

```bash
mongosh -u <admin_mongo> -p --authenticationDatabase admin
```
```js
use akira_cyberwar
db.createUser({ user: "akira_app", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "akira_cyberwar" }] })
```
Reporter ensuite le mot de passe dans `MONGODB_URI` (fichier `.env`), en encodant les caractères spéciaux (`@` → `%40`, `:` → `%3A`, `/` → `%2F`).

### 2. Créer le premier administrateur
```bash
npm run create-admin -- <identifiant> "Nom complet"
```
Le mot de passe temporaire n'est affiché qu'une seule fois. Il devra être changé à la première connexion.

### 3. Démarrer
```bash
npm start          # production
npm run dev        # rechargement automatique
```
Accès : http://127.0.0.1:3000. Santé du service : `GET /api/v1/health`.

Au premier démarrage, le serveur lance en arrière-plan trois opérations : la synchronisation des groupes, la synchronisation incrémentale, puis le **rattrapage de tout l'historique**. Le rattrapage prend quelques minutes et reprend là où il s'était arrêté en cas d'interruption. Ensuite, une synchronisation automatique tourne toutes les 30 minutes (intervalle modifiable par un administrateur).

### Synchronisation en ligne de commande
```bash
npm run sync -- status
npm run sync -- incremental
npm run sync -- groups
npm run sync -- group-details lockbit3 akira
npm run sync -- backfill [--from 2023-01] [--to 2024-12] [--force]
```

## Référentiel des institutions
- Sources : `institutions_cameroun_sites_web.xlsx` (59 institutions publiques) et `banques_et_logiciels_cameroun.xlsx` (19 banques, 12 éditeurs), **lus sans jamais être modifiés**. Un fichier nouveau ou modifié est importé au démarrage suivant. Pour en ajouter d'autres : `INSTITUTIONS_EXTRA_FILES` dans `.env`, ou l'import depuis la page Institutions.
- Domaines de groupe : `ecobank.com`, `citigroup.com`, `sc.com`, `groupebgfibank.com` et `accessbankplc.com` couvrent un groupe international. Seuls, ils donnent une correspondance « à vérifier », sans alerte.
- Enrichissement : `data/institutions_enrichment.json` contient les alias FR/EN, les secteurs, les institutions stratégiques et les noms « distinctifs », propres au Cameroun. Ce fichier est modifiable ; relancez ensuite l'import.
- Mise à jour : `POST /api/v1/institutions/import`, avec le fichier original ou un nouveau XLSX/CSV. Les ajouts manuels faits dans l'interface sont conservés. Chaque import est historisé, et toute modification déclenche une nouvelle corrélation complète.

## Tests
Les tests utilisent une base **dédiée**, jamais la base de production. Le nom de cette base doit contenir « test ». Par défaut : une instance sans authentification sur le port 27018.

```bash
mkdir -p /tmp/akira-mongo-test
mongod --dbpath /tmp/akira-mongo-test --port 27018 --bind_ip 127.0.0.1 --fork --logpath /tmp/akira-mongo-test.log
npm test
# ou : TEST_MONGODB_URI="mongodb://user:pwd@127.0.0.1:27017/akira_test?authSource=admin" npm test
```

## Structure
```
server/
  config/       env (validation zod), db, logger, constantes (rôles, permissions, statuts)
  models/       14 collections Mongoose
  middlewares/  auth JWT + RBAC, validation, anti-injection, rate-limit, erreurs
  services/     auth, audit, paramètres, notifications (Socket.IO / email / Telegram)
                ransomlook/ (client, normalisation, ingestion, synchro), sources/ (sources complémentaires, regroupement), enrichment/ (pays, secteur)
                institutions/ (référentiel), correlation/ (moteur + service), alerts/ (centre + règles), pipeline.js
                analysis/ (variations, synthèse), reports/ (construction, PDF, Excel)
  controllers/ routes/   API REST /api/v1
  jobs/         planificateur (intervalle modifiable à chaud)
  scripts/      outils CLI (création admin, synchronisation, sauvegarde, restauration)
deploy/         modèles systemd et nginx
public/         interface HTML/CSS/JS vanilla
docs/           comptes rendus de phase
tests/          node:test + supertest
```

## API
| Méthode | Route | Permission |
|---|---|---|
| GET | `/api/v1/health` | publique |
| POST | `/api/v1/auth/login` | publique (limitée en débit) |
| POST | `/api/v1/auth/logout[?all=true]` | authentifié |
| GET | `/api/v1/auth/me` | authentifié |
| POST | `/api/v1/auth/password` | authentifié |
| GET/POST | `/api/v1/users` | `users:manage` (admin) |
| GET/PATCH | `/api/v1/users/:id` | `users:manage` |
| POST | `/api/v1/users/:id/reset-password`, `/unlock` | `users:manage` |
| GET | `/api/v1/admin/settings` | `settings:manage` (admin) |
| PUT/DELETE | `/api/v1/admin/settings/:key` | `settings:manage` |
| GET | `/api/v1/admin/audit` | `audit:read` (admin) |
| GET | `/api/v1/sync/status` | `data:read` (tous) |
| POST | `/api/v1/sync/run` `{kind: incremental\|groups\|group-details\|backfill}` | `sync:manage` (admin) |
| POST | `/api/v1/sync/backfill/cancel` | `sync:manage` |
| GET | `/api/v1/sync/history[/:id]` | `sync:manage` |
| GET | `/api/v1/institutions[/:id]` | `data:read` |
| POST/PATCH | `/api/v1/institutions[/:id]` | `institutions:manage` (admin) |
| POST | `/api/v1/institutions/import[?filename=x.xlsx\|x.csv]` (corps vide = fichier original) | `institutions:manage` |
| GET | `/api/v1/matches[/:id]` | `data:read` |
| PATCH | `/api/v1/matches/:id` `{status, note}` (note obligatoire pour confirmer/écarter) | `matches:review` (analyste) |
| POST | `/api/v1/correlation/run` | `institutions:manage` |
| GET | `/api/v1/alerts`, `/alerts/counters`, `/alerts/:id` | `alerts:read` |
| PATCH | `/api/v1/alerts/:id` `{status, note, assignedTo}` | `alerts:manage` (analyste) |
| POST | `/api/v1/alerts/read` `{ids}` | `alerts:read` |
| GET | `/api/v1/monitoring` | `data:read` |
| POST/DELETE | `/api/v1/monitoring/groups[/:id]`, `/monitoring/institutions[/:id]` | `monitoring:manage` (analyste) |

Clients navigateur : session par cookie httpOnly. Les requêtes qui modifient des données doivent envoyer l'en-tête `X-Requested-With: AkiraClient`. Scripts : `Authorization: Bearer <token>`.

### Phase 5 : lecture et agrégations

| Route | Rôle |
|---|---|
| `GET /analytics/{overview,timeline,top-groups,group-evolution,map,cameroon}` | Agrégations ; `period=24h\|7d\|30d\|90d\|1y\|all\|custom` (`from`, `to`) |
| `GET /analytics/breakdown/{country,sector,region}` | Répartition avec couverture et non déterminés |
| `GET /analytics/facets` | Valeurs des filtres |
| `GET /victims[/:id]`, `/attacks[/:id]`, `/groups[/:name]` | Listes et fiches |
| `POST /notes`, `DELETE /notes/:id` | Notes d'analyste |

L'interface est servie à la racine (`http://127.0.0.1:<PORT>/`).

### Phase 6 : analyse, rapports, alertes

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/analysis?period=` | Synthèse, tendances, variations inhabituelles |
| GET | `/analysis/compare?groups=a,b` | Comparaison de 2 à 4 groupes |
| GET | `/analysis/africa?months=24` | Évolution mensuelle en Afrique |
| GET, POST | `/reports` | Liste ; génération (analyste, administrateur) |
| GET, DELETE | `/reports/:id` | Consultation ; suppression (auteur ou administrateur) |
| GET | `/reports/:id/export/pdf` ou `/xlsx` | Téléchargement (20/min avec la génération) |
| PATCH | `/alerts` | Traitement groupé (statut, responsable, commentaire) |
| POST | `/alerts/read-all` | Tout marquer comme lu |
| GET | `/alerts/assignees` | Responsables possibles |
| POST | `/admin/notifications/test` | Message d'essai (administrateur) |

## Notifications externes

Dans `.env`, puis redémarrer :

```
SMTP_URL=smtps://utilisateur:motdepasse@smtp.exemple.cm:465
ALERT_EMAIL_TO=veille@exemple.cm,astreinte@exemple.cm
ALERT_EMAIL_FROM=akira@exemple.cm
```

Telegram : `TELEGRAM_BOT_TOKEN` et `TELEGRAM_CHAT_ID`. Les gravités envoyées se règlent dans Paramètres (`notifications.externalSeverities`). Le contenu des alertes quitte alors le serveur : choisir des destinataires et un relais autorisés. Les alertes issues de revendications anciennes ne sont jamais envoyées.

## Sauvegarde et mise en production

```bash
npm run backup                                   # crée et vérifie une sauvegarde
npm run restore -- backups/<fichier> --replace   # serveur arrêté
```
Procédures complètes : [docs/GUIDE_EXPLOITATION.md](docs/GUIDE_EXPLOITATION.md). Modèles systemd et nginx dans `deploy/`. API administrateur : `GET` et `POST /admin/backups`.

## Rapports

En-tête à définir dans Paramètres : organisme, service, mention de diffusion, destinataire, emblème (`logo.png`, désactivé par défaut).

## Principes de renseignement
- Sources complémentaires, licences et règles de regroupement : [docs/SOURCES_COMPLEMENTAIRES.md](docs/SOURCES_COMPLEMENTAIRES.md). Les liens d'attribution affichés sont obligatoires.
- Toute publication relevée est enregistrée comme **revendication criminelle non vérifiée**.
- Pays et secteur ne sont pas fournis par l'API : ils sont **déduits**, et la méthode ainsi que les indices sont conservés.
- Une correspondance automatique avec le référentiel n'est **jamais** une confirmation : seul un analyste confirme.
- Ne sont jamais stockés : liens magnet, captures d'écran, sources HTML des sites de fuite.
