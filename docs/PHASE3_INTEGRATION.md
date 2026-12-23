# AKIRA CYBERWAR — Compte rendu de la Phase 3 (Intégration des données RansomLook)

Date : 18/12/2026.

## 1. Éléments développés

### Connecteur (`server/services/ransomlook/`)
| Fichier | Rôle |
|---|---|
| `client.js` | Client HTTP limité aux **endpoints documentés** (swagger 2.1.0) : `stats`, `groups`, `group/{name}`, `group-first-seen`, `hot/{days}`, `recent/{n}`, `last/{days}`, `posts/{year}/{month}`, `posts?…`, `search?q=` |
| `normalizer.js` | Conversion d'un post RansomLook en revendication interne : dates en UTC, identifiant stable, domaine, clé de dédoublonnage de la victime. Conversion de la fiche groupe |
| `ingest.js` | Enregistrement par lots de 1 000, dédoublonnage, entités victimes, création des groupes inconnus, événement `attacks:inserted` (branché sur la corrélation en Phase 4) |
| `sync.service.js` | Synchronisations incrémentale, groupes, fiches détaillées et rattrapage, état global |

**Politesse et robustesse du client** (aucune limite de débit n'est documentée) :
- un seul appel à la fois, avec au moins 1,5 s entre deux appels ;
- User-Agent identifiable ;
- délai maximal de 60 s par appel ;
- jusqu'à 4 tentatives, avec un délai doublé à chaque fois, sur erreur réseau, 429, 5xx ou réponse non JSON ;
- l'en-tête `Retry-After` est respecté ;
- pas de nouvelle tentative sur une erreur 4xx ;
- un état de santé de l'API (`up`, `degraded`, `down`) est exposé à l'interface.

### Synchronisations
| Type | Endpoint | Fréquence |
|---|---|---|
| Incrémentale | `/api/last/{jours}` | Toutes les 30 min (modifiable). La fenêtre est calculée depuis la dernière synchronisation réussie, avec 12 h de marge, entre 1 et 30 jours : **une coupure est rattrapée automatiquement** |
| Groupes | `/api/groups` + `/api/group-first-seen` | Toutes les 6 h. Les groupes retirés de la liste publique sont **conservés** et marqués |
| Fiches de groupe | `/api/group/{name}` | 5 groupes par cycle, en rotation (endpoint lourd : jusqu'à 2,3 Mo, à cause des captures que nous ignorons) |
| Rattrapage | `/api/posts/{année}/{mois}` | Au premier démarrage, puis à la demande. Du plus récent au plus ancien, **reprenable** : un mois complet n'est pas relu. Arrêt après 3 échecs consécutifs. Relancé automatiquement après une coupure de plus de 30 jours |

Chaque exécution est enregistrée dans `SyncHistory` : déclencheur, appels HTTP (code, durée, nombre de tentatives), compteurs et erreurs. La progression est diffusée en temps réel (`sync:started`, `sync:finished`, `sync:backfill`).

**En cas d'indisponibilité** : la synchronisation est marquée « failed » avec le message « les données locales restent disponibles ». Le dashboard continue d'utiliser la base locale.

### Déduction du pays et du secteur (`server/services/enrichment/`)
L'API ne fournit ni pays ni secteur. Chaque déduction conserve sa **valeur, sa méthode, sa confiance (0-100) et ses indices**.

- **Pays**, par ordre de fiabilité :
  1. ccTLD du domaine (confiance 85, ou 95 si le texte le confirme). Les ccTLD utilisés comme domaines génériques (.io, .co, .ai…) sont exclus.
  2. Domaines .gov, .mil et .edu, attribués aux États-Unis.
  3. Mentions dans le texte : noms de pays en anglais et en français (fournis par Node.js) et alias, puis villes et régions (poids plus faible).

  Garde-fous :
  - recherche sensible à la casse, sur des mots entiers ;
  - noms ambigus écartés (Chad, Jordan, Georgia, Maurice…) ;
  - si les indices se contredisent, le résultat est « inconnu », avec l'explication.
- **Contexte camerounais** : pays déduit CM, ou mention du Cameroun ou d'une ville camerounaise (Douala, Yaoundé, Bafoussam…).
- **Secteur** : 18 secteurs, mots-clés en français et en anglais, plus des indices tirés du domaine (.gov, .gouv, .edu, .ac.xx). Les mots situés au-delà des 300 premiers caractères de la description comptent moins, car les groupes y listent souvent les données volées. Confiance plafonnée à 75.
- **Saisie de l'analyste** : une valeur saisie par un analyste n'est **jamais** écrasée par une déduction automatique.

### Données jamais stockées
- `magnet` : liens vers les données volées ;
- `screen` : captures d'écran ;
- `source` : code HTML des sites de fuite, y compris dans les fiches de groupe.

Les liens publiés par les groupes (.onion ou chemins relatifs) sont gardés comme **métadonnées** uniquement. Le lien public présenté à l'analyste est `https://www.ransomlook.io/group/{nom}`.

### API et outils
- `GET /api/v1/sync/status` (tous les rôles) ;
- `POST /api/v1/sync/run` (administrateur ; limité à 5 appels par minute) ;
- `POST /api/v1/sync/backfill/cancel` ;
- `GET /api/v1/sync/history[/:id]` ;
- `npm run sync -- incremental | groups | group-details [noms] | backfill [--from] [--to] [--force] | status` ;
- synchronisation au démarrage (`SYNC_ON_STARTUP`) : groupes, puis incrémentale, puis rattrapage des mois manquants, en arrière-plan.

## 2. Tests réalisés

**Tests automatisés : 76 sur 76 réussis**, dont 47 nouveaux pour la Phase 3. Ils utilisent des **réponses réelles RansomLook enregistrées** (`tests/fixtures/`) et un faux serveur qui sait simuler des pannes.
- Dates (deux formats), rejet des valeurs aberrantes ; absence de magnet et de captures dans les données stockées.
- Identifiant stable ; noms masqués (« Company #264 ») non fusionnés entre groupes ; même organisation revendiquée par deux groupes, donc une seule victime ; description tronquée et signalée.
- Pays : ccTLD, .gov.cm, ccTLD génériques, **cas camerounais réels** (CNPS Cameroun, Hevea-Cameroun, ASCOMA, ACTIVA…), noms ambigus, mots courants, indices contradictoires.
- Client : erreur 500 suivie d'un succès, 429 avec `Retry-After`, 404 sans nouvelle tentative, page HTML d'erreur, dépassement du délai, état `down` puis `up`, appels bien espacés.
- Ingestion : relancée sur les mêmes données, elle ne crée aucun doublon ; une modification de contenu est détectée ; une saisie d'analyste est préservée ; les statistiques des groupes sont recalculées.
- Synchronisations :
  - fenêtre incrémentale initiale et rattrapage d'une coupure de 10 jours ;
  - **API indisponible : échec historisé, données locales intactes** ;
  - groupes retirés de la liste conservés ;
  - fiche de groupe sans captures ;
  - rattrapage dans l'ordre, reprise, option `--force`, arrêt après 3 échecs.
- Routes : lecture pour tous, refus pour l'analyste, validation, lancement en arrière-plan (202), refus d'un second lancement (409), annulation, pas d'exécution simultanée.

**Test réel contre l'API RansomLook** : voir la section 3.

## 3. Rattrapage réel (instance de test)
Rattrapage complet exécuté contre l'API réelle (`npm run sync -- groups`, puis `backfill`), sur une base de test séparée.

| Mesure | Résultat |
|---|---|
| Période | Janvier 2020 → décembre 2026, soit 84 mois (début : plus ancienne première apparition connue, le groupe *lorenz*) |
| Durée | **233 s** (≈ 2,8 s par mois, délai de politesse compris), 0 mois en échec, 0 nouvelle tentative |
| Revendications | **39 180**, dont 38 120 identifiées par `misp_uuid` et 1 060 par empreinte ; 0 doublon ; 0 sans victime ni groupe |
| Victimes (dédoublonnées) | 34 731, dont 1 176 revendiquées par plusieurs groupes |
| Groupes | 676 publics, dont 379 avec au moins une revendication |
| Volume en base | 61,6 Mo (sans captures ni sources HTML) |

**Cohérence avec les statistiques officielles (`/api/stats`, relevées au même moment)** :

| Indicateur | RansomLook | AKIRA (base locale) |
|---|---|---|
| Total | 39 180 | **39 180** |
| Mois en cours | 1 449 | **1 449** |
| 90 jours | 4 339 | **4 339** |
| Année | 11 936 | **11 936** |
| 24 heures | 220 | 221 (fenêtre glissante, écart dû à l'heure de chaque relevé) |

**Idempotence vérifiée en conditions réelles** :
- une synchronisation incrémentale lancée juste après le rattrapage a reçu 375 posts, dont 375 déjà connus : **0 insertion** ;
- les fiches détaillées d'*akira* et de *space bears* ont fourni 1 783 posts, tous reconnus comme doublons ;
- la fiche *akira* contient 4 miroirs (3 en ligne), 3 sources publiques, 1 586 victimes et **aucune capture**.

**Revendications avec contexte camerounais détectées dans l'historique (7)** :

| Date | Groupe | Nom déclaré | Pays déduit | Indices |
|---|---|---|---|---|
| 09/11/2026 | hyflock | Cameroon government troops leaked | CM | mention dans le titre |
| 13/07/2026 | space bears | Turbosoft | CM | domaine turbosoft.cm + mention |
| 08/08/2025 | walocker | Hevea-Cameroun S.A. | CM | titre + description |
| 31/05/2025 | worldleaks | ASCOMA Cameroon | CM | titre |
| 12/09/2024 | space bears | **CNPS Cameroun** (institution du référentiel) | CM | domaine cnps.cm + titre |
| 21/08/2024 | space bears | Codival | CI | domaine ivoirien, Cameroun cité dans la description |
| 21/04/2023 | alphv | Groupe ACTIVA | CM | Douala + Cameroon dans la description |

Ces 7 revendications forment la base de travail de la Phase 4. Le moteur de corrélation devra rapprocher « CNPS Cameroun » de l'institution CNPS du référentiel. Les autres, des entreprises privées ou un groupe d'État, ne figurent pas dans le référentiel et compteront comme « victimes camerounaises », pas comme « institutions ».

**Couverture des déductions sur tout l'historique** : pays connu pour **29,4 %** des revendications (dont 11,4 % par ccTLD), secteur pour **23,0 %**. Ces taux sont plus bas que sur novembre 2026 (pays 55 %), car les posts anciens n'ont souvent pas de description. 391 revendications sont rattachées à l'Afrique ; les pays les plus représentés sont ZA (92), EG (50), CD (29) et MA (29). **Ces répartitions géographiques et sectorielles reposent sur un échantillon partiel. L'interface les présentera toujours avec leur taux de couverture**, jamais comme des totaux.

## 4. Problèmes rencontrés et corrections
1. `insertMany({ lean: true })` sautait les valeurs par défaut du modèle : les revendications n'étaient pas marquées « revendication criminelle non vérifiée ». **Détecté par les tests et corrigé.** Les documents invalides écartés sans bruit par Mongoose sont désormais comptés et journalisés.
2. La fenêtre de la synchronisation incrémentale comptait un jour de trop (arrondi) : remplacé par une marge de 12 h.
3. Les sigles avec points (« S.A. », « U.S.A. ») n'étaient pas reconnus comme formes juridiques : corrigé.
4. Un observateur d'appels global dans le client aurait mélangé les journaux d'une synchronisation incrémentale et d'un rattrapage simultanés : remplacé par un observateur propre à chaque exécution.
5. Couverture de la déduction mesurée sur 1 324 posts réels (novembre 2026) : **pays 55 %** (5 % par ccTLD, 50 % par le texte), **secteur 35 %**. Le reste est marqué « inconnu » et ne sera jamais affiché comme une certitude. L'interface indiquera ce taux de couverture à côté de chaque graphique par pays ou par secteur.
