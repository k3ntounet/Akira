# AKIRA CYBERWAR — Compte rendu de la Phase 4 (Moteur de corrélation et alertes)

Date : 18/12/2026.

## 1. Éléments développés

### Référentiel des institutions (`services/institutions/referential.service.js`)
- **Lecture seule** du fichier `institutions_cameroun_sites_web.xlsx`. Le hash SHA-256 `3d99275f…d130` est identique avant et après la phase, et un test le vérifie à chaque exécution.
- Détection automatique de la ligne d'en-tête (le titre est sur des cellules fusionnées). Lecture des hyperliens. Prise en charge de plusieurs domaines par cellule (« / ») ; la mention « Non spécifié » est signalée comme avertissement.
- Accepte aussi des **fichiers CSV** (séparateur `;` ou `,`) et d'autres libellés de colonnes (nom/name, sigle/acronym, alias, secteur, ville).
- **Fichier d'enrichissement distinct**, `data/institutions_enrichment.json`, modifiable par l'administrateur :
  - alias français et anglais (le pays est bilingue et certaines revendications sont rédigées en anglais) ;
  - variantes de sigles déduites des domaines (MINDAF, MINHDU, MINJEUN…) ;
  - secteurs ;
  - **30 institutions stratégiques** ;
  - 7 institutions « distinctives », c'est-à-dire propres au Cameroun : CAMWATER, ELECAM, CENAME, LANACOME, ARSEL, CCAA, DGD.

  Trois alias que j'avais envisagés ont été écartés car trop risqués : « API », « PAD » et une variante corrompue.
- **Import historisé** dans `SyncHistory`. Une institution modifiée à la main n'est jamais écrasée par un ré-import. **Toute modification du référentiel déclenche une recorrélation complète.**
- Import automatique au premier démarrage si la base est vide.

### Moteur de corrélation (`services/correlation/engine.js`)
Module pur et déterministe (version 1.0) qui applique les 9 étapes demandées :
1. normalisation des noms ;
2. suppression de la casse, des accents, de la ponctuation et des formes juridiques ;
3. comparaison des noms exacts ;
4. comparaison des sigles ;
5. comparaison des domaines ;
6. correspondance approximative ;
7. calcul d'un score de 0 à 100 ;
8. alerte ;
9. enregistrement pour validation humaine.

| Règle | Score |
|---|---|
| Domaine identique (ou sous-domaine) | 95 |
| Même libellé de domaine sous .cm / domaine cité dans la description | 80 |
| Titre identique au nom ou à un alias | 90 |
| Titre réduit au sigle (« CNPS Cameroun ») | 80 |
| Nom ou alias contenu dans le titre / dans la description | 80 / 65 |
| Sigle long (≥ 5) / court (≤ 4) dans le titre | 70 / 45 |
| Similarité approximative (Dice ≥ 0,82, avec un mot significatif en commun) | 50 à 80 |

**Garde-fous contre les faux positifs** :
- **Contexte camerounais** (.cm, mention du Cameroun, d'une ville camerounaise…) : +10.
- **Autre pays déduit** (confiance ≥ 60) : −50.
- **Pays inconnu** : score multiplié par 0,75.
- **Aucun indice camerounais ni domaine** : score plafonné à **50**. La correspondance est conservée « à vérifier », mais **ne déclenche jamais d'alerte**. Pour un sigle court seul, le plafond est de 40.
- **Sigles de moins de 7 lettres** : reconnus uniquement en MAJUSCULES (« Minas Gerais » n'est pas MINAS, « Mint Mobile » n'est pas MINT).
- Les mots « Cameroun/Cameroon » sont retirés **du titre de la revendication**, jamais des noms du référentiel.

**Chaque point du score est justifié** : règle, poids, valeur trouvée et explication en clair. Tout est conservé dans la correspondance, pour que l'analyste comprenne pourquoi l'alerte a été déclenchée.

### Service de corrélation et validation humaine
- Les correspondances sont enregistrées dans `InstitutionMatch` :
  - en dessous de 50 : rien n'est conservé ;
  - de 50 au seuil (70 par défaut) : « À vérifier », sans alerte ;
  - du seuil à 85 : « À vérifier », avec alerte ;
  - 85 et plus : « Correspondance probable », avec alerte.
- **Jamais « confirmée » automatiquement.** Le type d'information est toujours « correspondance automatique ».
- Validation par un analyste : statuts « confirmée » ou « écartée », **avec une justification obligatoire** (au moins 5 caractères), une note d'analyste, un historique et une entrée dans l'audit. Une recorrélation ne requalifie jamais une correspondance déjà examinée.
- Les seuils (stockage, alerte, probable) se règlent dans les paramètres d'administration.

### Centre d'alertes (API)
- Identifiants AKR-AAAA-NNNNNN. **Création idempotente** : chaque événement a une clé de dédoublonnage unique, ce qui exclut tout doublon, même lors de synchronisations simultanées.
- Statuts : Nouvelle, En cours d'analyse, Confirmée, Faux positif, Clôturée. Historique (qui, quand, note), assignation, lu/non lu, compteurs pour les badges de l'interface.
- Diffusion en temps réel (Socket.IO) ; email et Telegram sont prévus pour les alertes critiques et élevées.

| Criticité | Règle | Déclencheur |
|---|---|---|
| CRITIQUE | `CM_INSTITUTION_CLAIM` / `CM_STRATEGIC_INSTITUTION_CLAIM` | Correspondance ≥ seuil. Une revendication ancienne est explicitement marquée **HISTORIQUE** |
| CRITIQUE | `MONITORED_INSTITUTION_POST` | Nouvelle publication concernant une institution placée sous surveillance |
| ÉLEVÉE | `ACTIVE_GROUP` | Groupe dépassant 30 revendications en 7 jours (seuil réglable) |
| ÉLEVÉE | `SECTOR_SURGE` | Secteur stratégique : volume sur 7 jours ≥ ×2 la moyenne des 4 semaines précédentes (au moins 5) |
| ÉLEVÉE | `AFRICA_CAMPAIGN` | Au moins 2 revendications d'un même groupe contre un même pays africain en 7 jours |
| MODÉRÉE | `WATCHED_COUNTRY_VICTIM` | Victime dans un pays surveillé (CM par défaut ; contexte camerounais inclus) ; revendication de 30 jours au plus |
| MODÉRÉE | `GROUP_SURGE` | Activité d'un groupe ≥ ×2 sa moyenne (au moins 5) |
| MODÉRÉE | `NEW_GROUP` | Groupe apparu depuis moins de 30 jours selon RansomLook |
| MODÉRÉE | `MONITORED_GROUP_POST` | Nouvelle revendication d'un groupe surveillé |

Les tendances sont évaluées après chaque cycle de synchronisation. Une même tendance n'alerte **qu'une fois par semaine ISO**. Les alertes fondées sur le pays ou le secteur précisent qu'il s'agit d'informations déduites.

### Chaîne automatique (`services/pipeline.js`)
Ingestion RansomLook → corrélation des nouvelles revendications → règles par revendication. Les lots sont traités les uns après les autres, dans l'ordre. Toute modification du référentiel relance une corrélation complète.

### API ajoutée
`/institutions` (consultation, création, modification, import), `/matches` (consultation, validation), `/correlation/run`, `/alerts` (liste filtrable, détail, traitement, lu, compteurs), `/monitoring` (groupes et institutions sous surveillance). Le détail est dans le README.

## 2. Tests réalisés

**Tests automatisés : 119 sur 119 réussis**, dont 43 nouveaux.
- **Rappel (12 cas, tous détectés au-dessus du seuil)** : CNPS Cameroun, cnps.cm, www.minsante.cm, « Ministère de la Santé Publique du Cameroun », « Ministry of Public Health » + Yaoundé, **faute de frappe** « Prevoyance Socile » + Douala, CAMWATER, ELECAM, Elections Cameroon, SNH + Cameroun, DGI + impots.cm, minfi.gov.cm.
- **Précision (9 pièges, aucun au-dessus du seuil)** : Iraqi Ministry of Finance, CNPS de Côte d'Ivoire, Mint Mobile, Minas Gerais, Water Utilities Corporation, ART Gallery, Texas Senate, CCAA seul, Hevea-Cameroun.
- Import : fichier original (59 institutions, avertissement pour le Sénat, **fichier intact**), ré-import idempotent, modification manuelle préservée, CSV (ajout et fusion), fichier invalide refusé et historisé, extension non autorisée refusée.
- Chaîne complète :
  - une correspondance probable produit une alerte critique « non vérifiée » ;
  - une revendication ancienne produit une alerte marquée historique, sans alerte « pays surveillé » ;
  - une réingestion ne crée aucune alerte en double ;
  - un faux positif évident ne produit aucune correspondance ;
  - une victime camerounaise hors référentiel produit une alerte modérée ;
  - les institutions et groupes surveillés produisent leurs alertes dédiées.
- Tendances : groupe actif, hausse d'activité, campagne africaine, nouveau groupe, aucun doublon dans la semaine, calcul des semaines ISO (y compris le 1er janvier 2027, qui tombe en semaine 53 de 2026).
- Routes et droits : le lecteur consulte mais ne peut ni valider ni traiter ; l'analyste valide (justification obligatoire, audit, note) et traite les alertes (historique, compteurs, lu/non lu) ; une correspondance confirmée n'est pas modifiée par une recorrélation ; l'administrateur ajoute une institution, ce qui **rapproche automatiquement les revendications antérieures**.

## 3. Validation sur les données réelles (39 180 revendications, 2020-2026)
| Mesure | Résultat |
|---|---|
| Corrélation complète | 19 s (écriture en base comprise) ; 6 s pour le calcul seul |
| Correspondances ≥ seuil | **1 : CNPS Cameroun** (space bears, 12/09/2024), score 100 (domaine cnps.cm + sigle + contexte camerounais), statut « probable » |
| Correspondances « à vérifier » (50, sans alerte) | 7, toutes des faux positifs plafonnés à 50 : Iraqi Ministry of Finance (×2), Hungarian Investment Promotion Agency (×2), « CCAA » (×2), Ministry of Transport and Public Works |
| Alerte critique | **1 seule**, AKR-2026-000001 : l'institution stratégique CNPS. **Aucune fausse alerte critique sur 6 ans de données** |
| Alertes de tendance (premier passage) | 3 groupes particulièrement actifs (bavacai : 156 revendications en 7 jours, 2027 dataleaks : 84, n0n : 50), 1 hausse dans le secteur Finance & Banque, 13 hausses d'activité, 21 nouveaux groupes apparus en 30 jours |
| Pays surveillé (30 derniers jours) | 0. C'est exact : la dernière revendication camerounaise (hyflock) date du 09/11/2026 |

Les corrections suivantes viennent toutes de cette évaluation sur données réelles :
- « Water Utilities Corporation » rattachée à CAMWATER ;
- « Minas Gerais » rattaché à MINAS ;
- « CCAA » seul noté 80 ;
- « Iraqi Ministry of Finance » noté 60.

## 4. Limites et points d'attention
1. **Pays des victimes** : les noms de nationalité (« Iraqi », « Hungarian ») ne sont pas reconnus comme indices de pays. Ces cas restent plafonnés à 50, sans alerte, mais apparaissent dans la liste « à vérifier » : un clic de l'analyste suffit à les écarter.
2. **Revendication sans aucun indice** : un titre limité à un nom générique (« Ministère des Finances »), sans domaine ni mention du Cameroun, est conservé « à vérifier » mais n'alerte pas. C'est un choix assumé : ces noms existent dans de nombreux pays francophones. Le seuil reste réglable.
3. **Premier démarrage** : les règles « nouveau groupe » et « hausse d'activité » produisent une vingtaine d'alertes modérées, qui correspondent à l'état actuel. Ensuite, au plus une alerte par groupe et par semaine.
4. Le canal email reste à brancher (nodemailer) ; Telegram est prêt dès que le jeton du bot est configuré.
5. Les alias anglais sont des traductions usuelles, à faire valider par le service : ils sont dans le fichier d'enrichissement, modifiable.
