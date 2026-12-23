# AKIRA CYBERWAR — Compte rendu de la Phase 1 (Audit)

Date de l'audit : 18/12/2026. Fichiers originaux non modifiés.

## 1. État du projet existant

| Élément | Constat |
|---|---|
| Code existant | Aucun. Le dossier contient uniquement 2 fichiers. |
| `institutions_cameroun_sites_web.xlsx` | Référentiel des institutions (12 Ko) |
| `RansomLook — API Documentation.html` | Page Swagger UI enregistrée (liste des endpoints uniquement) |
| Environnement machine | Node.js 22.22, npm 9.2, MongoDB 9.0.9 (service **actif**), mongosh 2.14, Docker 29 |

Aucune technologie n'est imposée par l'existant : la stack proposée par le cahier des charges est donc retenue.

## 2. Référentiel des institutions

**Format** : XLSX, 1 feuille, chaînes inline (pas de `sharedStrings`). Lignes 1-2 = titre, ligne 3 vide, ligne 4 = en-têtes, lignes 5-63 = données.

**Colonnes** : `Catégorie` | `Institution / Ministère` | `Sigle` | `Site web`

**Contenu** : 59 institutions publiques
- Institutions de premier plan : 6
- Ministères sectoriels : 31
- Organismes rattachés : 22

**Informations absentes** : secteur détaillé, localisation, noms alternatifs. Le secteur sera dérivé de la catégorie et du libellé, puis enrichi dans l'application. La localisation est implicite : Cameroun.

**Anomalies à gérer à l'import** (sans toucher au fichier) :
- Domaines multiples séparés par « / » : Assemblée Nationale, MINEFOP, MINATD.
- Domaine « Non spécifié » : Sénat.
- Sigles vides : Présidence, Assemblée Nationale, Sénat.
- Incohérences entre sigle et domaine : MINDCAF/mindaf, MINDUH/minhdu, MINJEC/minjeun, CSPH/csp.cm, MINAC/mincult. Les deux formes deviennent des alias.
- Domaines hors `.cm` : diplocam.cm, minresi.net, douanescustoms-cm.net, arsel-cm.org, onzfi.org, ccaa.aero, cename.net, mincult-cameroun.com, investincameroon.net.
- **Sigles ambigus à fort risque de faux positifs** : CC, ART, INS, EDC, DGI, DGD, SNH, MINT, APN, ARMP, APME, NAIF, CIPA. Une correspondance sur un sigle de 4 lettres ou moins **exige un contexte camerounais** (TLD `.cm`, « Cameroun/Cameroon », ville…) pour dépasser le seuil.

**Mise à jour du référentiel** : import en base (collection `Institutions`), avec ré-import XLSX/CSV et édition dans l'interface (rôle Admin). Chaque import est versionné et journalisé.

## 3. API RansomLook

### 3.1 Source de vérité
La page HTML locale ne contient que la liste des endpoints. La spécification complète a été récupérée depuis `https://www.ransomlook.io/swagger.json` (Swagger 2.0, API v2.1.0). Les formats ont ensuite été **vérifiés sur des réponses réelles**, par des appels en lecture seule.

### 3.2 Endpoints utiles au projet (tous en GET, sans authentification sauf mention)

| Endpoint | Usage dans AKIRA | Réponse réelle constatée |
|---|---|---|
| `/api/stats` | Compteurs globaux de la plateforme | `{groups, posts_total, posts_24h, posts_90d, posts_year, …}` |
| `/api/groups` | Liste des groupes | `["sinobi", …]` (676 noms) |
| `/api/group/{name}` | Fiche d'un groupe : méta, miroirs, posts | `[group_obj, posts[]]` — **lourd** (2,3 Mo pour akira, captures en base64) |
| `/api/group-first-seen` | Première apparition d'un groupe | `{ "group": "ISO-Z" }` |
| `/api/hot/{days}` | Groupes tendance (max 365 j) | `{days, from_date, total_posts, rows:[{group,count,last_post}]}` |
| `/api/recent/{n}` | Synchronisation incrémentale | `Post[]` |
| `/api/last/{days}` | Synchronisation incrémentale (fenêtre en jours) | `Post[]` |
| `/api/posts/{year}/{month}` | Rattrapage de l'historique, mois par mois | `Post[]` (~1 Mo par mois) |
| `/api/posts?days=&from=&to=&groups=` | Statistiques légères | `{posts:[{group_name, post_title, discovered}]}` |
| `/api/search?q=` | Recherche ciblée (Cameroun) | `{groups, markets, posts, leaks, notes}` |
| `/api/compare?kind=&a=&b=` | Comparaison de deux groupes | `CompareResponse` |
| `/api/actors/`, `/api/actors/{name}` | Acteurs, alias, relations documentées | `ActorSummary[]`, `ActorDetail` |
| `/api/export/{db}` | Export complet | **Requiert une clé API** (en-tête `Authorization`) |

Endpoints non retenus : Crypto, Notes, RaaS rules, Leaks, RecordedFuture, Torrent. Ils sont hors périmètre ou liés aux données volées.

### 3.3 Objet `Post` réel (une victime revendiquée)
```
post_title   nom de la victime OU son domaine (ex. "www.issep.be", "CNPS Cameroun")
discovered   "2026-12-18 09:10:26.048132"  (sans fuseau ; /api/posts renvoie "…Z" → UTC)
description  texte libre publié par le groupe (peut être vide)
link         lien relatif au site du groupe (.onion) ou URL .onion, ou null
magnet       lien torrent des données volées   → JAMAIS stocké
screen       capture base64                    → JAMAIS stocké
private      booléen
misp_uuid    identifiant stable → clé de dédoublonnage
group_name   nom du groupe (sur les endpoints de liste uniquement)
```

### 3.4 Écarts entre la documentation et la réalité (à respecter)
1. **Aucun champ pays ni secteur** dans l'API. Les répartitions par pays et par secteur, la carte et le compteur « victimes africaines » devront être **déduits** : ccTLD du domaine, mots-clés dans le titre ou la description. Ils seront affichés comme *information déduite*, avec le taux de couverture (« X % des victimes sans pays déterminé »).
2. Le champ `website` est documenté mais **absent dans la pratique** (0 sur 1 603 posts akira).
3. L'objet groupe n'a **pas de champ `name`**, contrairement à l'exemple Python. Le nom est celui de l'URL.
4. `/api/search` utilise le paramètre **`q`**, et non `query` comme dans l'exemple.
5. L'endpoint acteur est **`/api/actors/{name}`**, et non `/api/actor/`.
6. `/api/posts` renvoie un **objet** `{posts:[…]}`, pas une liste.
7. Le champ `link` est relatif au site du groupe (.onion). Lien public retenu pour l'analyste : `https://www.ransomlook.io/group/{name}` (vérifié : HTTP 200). Les liens .onion sont conservés comme métadonnées non cliquables.
8. Limites de débit : **non documentées**, et aucun en-tête de rate-limit renvoyé. Le connecteur sera donc prudent : 1 requête à la fois, délai entre appels, backoff exponentiel, en-tête User-Agent identifiable.

### 3.5 Validation terrain
Une recherche `cameroon`/`cameroun` renvoie des revendications réelles, dont **« CNPS Cameroun » (groupe *space bears*, 12/09/2024)**. La CNPS figure dans le référentiel : ce sera le cas de test de référence du moteur de corrélation. On trouve aussi des victimes camerounaises **hors référentiel** : Hevea-Cameroun, ASCOMA Cameroon, Groupe ACTIVA. Le système doit donc compter deux choses distinctes :
- les *victimes camerounaises* (contexte pays détecté) ;
- les *institutions du référentiel* correspondantes.

## 4. Architecture proposée

```
akira-cyberwar/
├── server/
│   ├── config/          env, connexion Mongo, logger
│   ├── models/          User, Institution, RansomwareGroup, Victim, Attack, Alert,
│   │                    MonitoredGroup, MonitoredInstitution, AnalystNote, AuditLog, SyncHistory
│   ├── services/
│   │   ├── ransomlook/  client HTTP (retry/backoff), normaliseur, synchroniseur
│   │   ├── correlation/ normalisation des noms, exact/sigle/alias/domaine/fuzzy, scoring
│   │   ├── enrichment/  déduction pays (ccTLD + gazetteer) et secteur (mots-clés)
│   │   ├── alerts/      règles, canaux (UI/Socket.IO ; interfaces email/Telegram)
│   │   ├── analytics/   agrégations Mongo, détection d'anomalies, synthèses
│   │   └── reports/     PDF (pdfkit), Excel (exceljs)
│   ├── controllers/  routes/  middlewares/ (auth JWT, RBAC, validation, rate-limit, audit)
│   ├── jobs/            planificateur (node-cron, 30 min par défaut, configurable)
│   └── scripts/         import du référentiel, création de l'admin, rattrapage
├── public/              HTML/CSS/JS vanilla, Chart.js, Leaflet, tableaux maison
├── data/                copie de travail du référentiel (l'original reste intact)
└── tests/
```

**Stratégie de synchronisation**
- *Rattrapage initial* : `/api/posts/{year}/{month}` sur l'historique disponible, soit environ 39 000 posts (~80 requêtes espacées).
- *Incrémental* (toutes les 30 min) : `/api/last/2` et `/api/recent/200`, dédoublonnage par `misp_uuid` (sinon hash de groupe + titre + date).
- *Groupes* : `/api/groups` + `/api/group-first-seen` + `/api/hot/{n}`. Les fiches `/api/group/{name}` sont récupérées à la demande ou par rotation quotidienne, en retirant captures et sources.
- Chaque synchronisation est journalisée (`SyncHistory`). En cas d'erreur, la base locale continue de servir le dashboard.

**Distinction des niveaux d'information** : chaque victime ou correspondance porte un champ `informationType` ∈ {`verified_fact`, `criminal_claim`, `third_party`, `analytic_hypothesis`, `automatic_match`}. Par défaut, tout post RansomLook est une `criminal_claim`.

## 5. Tests réalisés en Phase 1
- Lecture intégrale du XLSX : 59 institutions extraites.
- Swagger : 52 opérations et 32 schémas analysés.
- Appels réels : stats, groups, group/akira, recent, last, posts (mois et période), search, hot, group-first-seen → tous en HTTP 200, formats relevés ci-dessus.
- Environnement : MongoDB actif, Node 22 disponible.

## 6. Points à valider avant la Phase 2
1. Pays et secteur **déduits** (ccTLD et mots-clés), affichés comme tels avec le taux de couverture.
2. Profondeur du rattrapage historique initial : tout l'historique (~39 000 posts) ou depuis 2023.
3. Clé API RansomLook : en disposez-vous ? Elle n'est nécessaire que pour `/api/export`, qui reste facultatif.
