# AKIRA CYBERWAR — Compte rendu de la Phase 6 (alertes, analyse, rapports)

Date : 18/12/2026. Version 0.6.0.

## 1. Éléments développés

### Centre d'alertes (Module 5)
- Attribution à un responsable (analyste ou administrateur actif), traitement groupé, historique par alerte.
- Filtres par règle, responsable et alertes non lues ; « tout marquer comme lu ».
- Courriel (SMTP) opérationnel, en plus de l'interface et de Telegram. Bouton d'essai dans Paramètres. Résultat de chaque envoi visible dans la fiche de l'alerte.
- Gravités envoyées à l'extérieur réglables (par défaut : critique et élevée). Les alertes sur des revendications anciennes ne sont jamais envoyées.

### Analyse (Module 6)
- Synthèse automatique avec période, sources et limites ; chaque constat porte sa nature (source tierce, revendication criminelle, hypothèse analytique, correspondance automatique, fait vérifié).
- Tendances, pays, secteurs, groupes, évolution mensuelle en Afrique, suivi Cameroun, comparaison de 2 à 4 groupes.
- Variations inhabituelles : 7 derniers jours contre les 8 semaines précédentes. Seuil de 2 écarts-types pour le volume global, 3 pour un groupe, un pays ou un secteur, et au moins 5 revendications d'écart.

### Rapports (Module 7)
- Sept types : quotidien, hebdomadaire, mensuel, Cameroun, groupe, secteur, institution.
- Les huit rubriques demandées, un commentaire d'analyste facultatif et un visa de la hiérarchie.
- PDF A4 administratif et classeur Excel de 8 feuilles avec la liste des revendications (3 000 au maximum).
- Génération par les analystes et administrateurs, consultation par tous, suppression par l'auteur ou un administrateur. Génération, export et suppression sont journalisés.

## 2. Choix à connaître
- **Synthèse par règles, sans modèle d'IA.** Chaque phrase découle d'un calcul reproductible et aucune donnée ne sort du serveur.
- **Rapport figé.** Son contenu ne change plus après génération, même si de nouvelles données arrivent.
- **Périodes calendaires.** Sans date, un rapport quotidien, hebdomadaire ou mensuel porte sur la dernière période complète (heure de Douala). Une période en cours est marquée « provisoire ».
- **Historique manquant signalé.** Les mois non collectés sont mentionnés dans les limites.
- **Emblème.** `logo.png` porte l'emblème de la Direction Générale de la Recherche Extérieure. Il n'est pas apposé sur les PDF tant qu'un administrateur ne l'active pas.
- Dépendances ajoutées : `pdfkit`, `nodemailer`, `dejavu-fonts-ttf` (police embarquée dans les PDF).

## 3. Défauts trouvés et corrigés pendant la phase
- Une période commençant avant l'historique collecté ne le signalait pas.
- Une recommandation sectorielle pouvait reposer sur une seule revendication ; il en faut désormais cinq.
- « Aucune revendication camerounaise » était étiqueté « revendication criminelle ».
- La valeur de la plus grande barre d'un graphique pouvait manquer.
- La page Analyse débordait sur mobile.

## 4. Vérifications
- Tests automatisés : **147/147** (131 existants, 16 nouveaux).
- Données réelles (environ 10 000 revendications, historique partiel) : les 7 types générés, 7 PDF et 6 classeurs Excel téléchargés. Le septième, arrêté par la limite de 20 par minute, est couvert par les tests.
- PDF mensuel, Cameroun et institution contrôlés visuellement.
- Navigateur Chromium avec les trois rôles : aucune erreur JavaScript, aucune requête externe, droits respectés.
- Courriel testé avec un serveur SMTP factice local, panne comprise. **Aucun envoi réel** n'a été fait.
- Fichier des institutions inchangé (SHA-256 `3d99275f…d130`).

## 5. Limites
- Pas de génération programmée des rapports : ils sont créés à la demande.
- Secteur et pays déduits : ils peuvent être faux. Exemple : la revendication « CNPS Cameroun » est classée en Santé, alors que le référentiel classe la CNPS en Finance & Banque.
- Non vérifiés : Firefox, envoi réel par courriel ou Telegram, apparition en direct d'une alerte dans le navigateur.

## 6. Suite : Phase 7
Vulnérabilités signalées par `npm audit`, sauvegarde, optimisation, guide de mise en production.
