# AKIRA CYBERWAR — Compte rendu de la Phase 2 (Fondations)

Date : 18/12/2026. Choix validés en fin de Phase 1 :
- pays et secteur déduits ;
- rattrapage de tout l'historique ;
- pas de clé API.

## 1. Éléments développés

### Backend
Node.js 22, Express 5, Mongoose 9, zod 4, Socket.IO 4, helmet, express-rate-limit, bcryptjs, jsonwebtoken, winston. Chart.js et Leaflet sont installés et **servis localement** (`/vendor/...`) : aucun CDN externe.

### Configuration (`server/config/`)
- `env.js` : toutes les variables sont validées au démarrage. L'application refuse de démarrer si la configuration est invalide (secret trop court, URI absente…).
- `.env` créé avec un `JWT_SECRET` aléatoire de 64 caractères (droits 600). `.env.example` est documenté. `.gitignore` exclut `.env` et `logs/`.
- `constants.js` : rôles, **matrice de permissions** (les routes vérifient une permission, jamais un rôle), et les statuts suivants :
  - nature de l'information : fait vérifié, revendication criminelle, source tierce, hypothèse analytique, correspondance automatique ;
  - statuts de vérification ;
  - statuts de correspondance : à vérifier, probable, confirmée, écartée ;
  - statuts d'alerte : nouvelle, en cours, confirmée, faux positif, clôturée.

### Modèles (`server/models/`) : 11 collections demandées + 3 techniques
| Collection | Points clés |
|---|---|
| Users | Hash bcrypt (non renvoyé par défaut), verrouillage, `tokenVersion` (révocation), changement de mot de passe imposé |
| Institutions | Nom, sigle, alias, domaines, catégorie, secteur ; **formes normalisées** pré-calculées pour la corrélation ; provenance (fichier, ligne, import) |
| RansomwareGroups | Métadonnées RansomLook (meta, profile, miroirs **sans captures**), première apparition, statistiques locales |
| Victims | Entité dédoublonnée (domaine ou nom normalisé) ; pays et secteur **déduits** avec méthode, confiance et indices ; indicateur Cameroun |
| Attacks | Une revendication = un post ; clé unique `misp_uuid` ou empreinte ; par défaut `criminal_claim` / `unverified` ; **magnet, screen et source jamais stockés** |
| Alerts | Identifiant lisible AKR-AAAA-NNNNNN, sévérité, règle, `dedupKey` unique, historique des statuts, livraisons par canal |
| MonitoredGroups / MonitoredInstitutions | Mise sous surveillance (auteur, motif, priorité) |
| AnalystNotes | Note rattachée à tout objet, avec sa nature (hypothèse, fait vérifié…) et ses sources |
| AuditLogs | Journal en ajout seul ; données sensibles masquées automatiquement |
| SyncHistory | Synchronisations et imports : appels, codes HTTP, durées, compteurs, erreurs |
| **InstitutionMatch** (ajout) | Résultat de corrélation à valider par un humain, avec les **éléments justificatifs** (règle, valeur, poids). Indispensable pour le §8 |
| **Setting** (ajout) | Paramètres modifiables à chaud : intervalle de synchronisation, seuil de confiance, pays surveillés… |
| **Counter** (ajout) | Compteurs atomiques pour les identifiants d'alerte |

### Sécurité
- **Authentification** :
  - JWT HS256, avec émetteur et audience contrôlés ;
  - cookie httpOnly, SameSite=Strict (Secure en production), ou en-tête Bearer pour les scripts ;
  - en-tête `X-Requested-With` exigé pour les requêtes modifiantes authentifiées par cookie (protection CSRF).
- **Révocation immédiate** par `tokenVersion` dans les cas suivants :
  - déconnexion globale ;
  - changement ou réinitialisation du mot de passe ;
  - changement de rôle ;
  - désactivation du compte.
- **Connexion** :
  - message identique pour un compte inconnu ou un mauvais mot de passe ;
  - comparaison factice pour un temps de réponse constant ;
  - verrouillage du compte après 5 échecs (15 minutes) ;
  - limitation de débit dédiée.
- **Mots de passe** : au moins 12 caractères, avec majuscule, minuscule, chiffre et symbole, sans contenir l'identifiant. Changement imposé à la première connexion.
- **Garde-fou** : impossible de retirer le dernier administrateur actif.
- **Entrées** :
  - validation zod sur chaque route (`strict` sur les corps) ;
  - middleware anti-injection : suppression des clés `$…`, des points et de `__proto__` ;
  - corps limités à 1 Mo.
- **En-têtes HTTP** : helmet avec une CSP stricte (`script-src 'self'`, `frame-ancestors 'none'`), sans `x-powered-by`.
- **Erreurs** : réponses JSON homogènes, sans pile d'appels en production, journalisées (`logs/app.log`, `logs/error.log`).
- **Audit** : connexions (réussies ou non), refus d'accès, gestion des utilisateurs, paramètres.

### Services
- `auth`, `user`, `audit` et `settings` : un événement `change` est émis à chaque modification de paramètre.
- **Hub de notifications** :
  - canal interface (Socket.IO authentifié par cookie ou jeton) ;
  - canal Telegram prêt (actif dès que `TELEGRAM_*` est renseigné) ;
  - canal email prêt à brancher (nodemailer à ajouter) ;
  - chaque livraison est tracée dans l'alerte.
- **Planificateur** :
  - les tâches lisent leur intervalle dans les paramètres ;
  - **replanification à chaud** quand un administrateur modifie l'intervalle ;
  - verrou contre les exécutions simultanées.
- Script `npm run create-admin`.

## 2. Tests réalisés
**29 tests automatisés, 29 réussis** (`npm test`, base de test isolée). Ils couvrent :
- la santé du service, les en-têtes de sécurité et la CSP ;
- la connexion : non-énumération des comptes, cookie httpOnly/SameSite, verrouillage (423), protection CSRF, jeton falsifié, déconnexion globale ;
- le changement de mot de passe obligatoire : blocage, politique, révocation de l'ancien jeton ;
- les droits : refus pour lecteur et analyste (refus audité), création par l'admin (politique, doublon 409, rôle invalide), révocation au changement de rôle, protection du dernier admin, réinitialisation et déverrouillage ;
- les injections : opérateurs MongoDB dans le JSON et dans la query string, pollution de prototype, JSON malformé ;
- les paramètres (validation, événement, réinitialisation) et l'audit (aucun mot de passe journalisé) ;
- les modèles : index des 14 collections, unicité des revendications, valeurs par défaut « non vérifiée », compteur atomique sur 20 opérations concurrentes ;
- le planificateur (pas d'exécution simultanée) ;
- Socket.IO : connexion refusée sans jeton, réception des alertes par jeton et par cookie, livraison tracée.

**Test de bout en bout** sur le serveur réel :
1. `create-admin` ;
2. connexion HTTP ;
3. accès bloqué tant que le mot de passe n'est pas changé ;
4. refus d'un nouveau mot de passe contenant l'identifiant (comportement attendu) ;
5. changement de mot de passe accepté ;
6. liste des utilisateurs, puis vérification dans l'audit.

## 3. Problèmes rencontrés et décisions
1. **MongoDB local avec authentification**, sans identifiants disponibles. L'application lit `MONGODB_URI` depuis `.env`, qui contient un modèle `akira_app:CHANGER_MOI`. Le README donne la commande de création de l'utilisateur. Les tests ont tourné sur une instance `mongod` séparée (port 27018, données temporaires), **sans toucher à l'instance principale**.
2. Remarque : l'instance principale écoute aussi sur `192.168.1.172` (réseau local). C'est acceptable avec l'authentification activée, mais à restreindre à `127.0.0.1` si l'accès réseau n'est pas nécessaire.
3. `sanitizeFilter` (Mongoose) neutralisait aussi les opérateurs légitimes de l'application. La protection a été déplacée au niveau HTTP (middleware et validation zod).
4. `express-mongo-sanitize` est incompatible avec Express 5 : remplacé par un middleware maison, testé.
5. `node-cron` a été retiré au profit d'un intervalle modifiable à chaud.
6. `npm audit` signale des vulnérabilités **modérées** dans des dépendances indirectes d'`exceljs` (glob, uuid). Elles ne sont pas exploitables dans notre usage ; à réévaluer en Phase 7.

## 4. Prochaine étape : Phase 3 (intégration RansomLook)
- Client HTTP avec délai entre appels, nouvelles tentatives et backoff.
- Normalisation et dédoublonnage des posts ; déduction du pays et du secteur.
- Rattrapage de tout l'historique mois par mois.
- Synchronisation incrémentale toutes les 30 minutes, plus un déclenchement manuel.
- Synchronisation des groupes.
