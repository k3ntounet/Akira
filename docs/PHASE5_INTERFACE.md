# AKIRA CYBERWAR — Compte rendu de la Phase 5 (Interface web)

Date : 18/12/2026. Version 0.5.0.

## 1. Éléments développés

### API de lecture et d'agrégation
- `/analytics/*` : indicateurs, chronologie, répartitions (pays, secteur, continent), top groupes, évolution par groupe, carte, synthèse Cameroun, valeurs de filtres.
- `/victims`, `/attacks`, `/groups` (listes filtrées et fiches), `/notes` (notes d'analyste).
- Périodes 24 h, 7 j, 30 j, 90 j, 1 an, tout, personnalisée. Regroupements calculés en heure de Douala (UTC+1).

### Interface (`public/`, HTML/CSS/JS sans framework)
| Page | Contenu |
|---|---|
| Vue globale (Module 1) | 9 indicateurs, chronologie, top 10, carte, pays, secteurs, continents, évolution de 5 groupes, dernières revendications |
| Surveillance Cameroun (Module 2) | Institutions exposées, file de validation, revendications à contexte camerounais ; fiche de correspondance avec preuves et décision motivée |
| Groupes (Module 3) | Liste, profil, historique mensuel, ciblage, mise sous surveillance |
| Victimes (Module 4) | Tableau filtrable et triable, fiche victime, fiche revendication |
| Alertes (Module 5, base) | Liste, filtres, détail, changement de statut |
| Administration | Collecte, institutions, utilisateurs, paramètres, journal d'audit |

Connexion, changement de mot de passe obligatoire, menus selon le rôle, horloge du Cameroun, notifications temps réel, affichage mobile.

## 2. Choix à connaître
- **Données partielles affichées comme telles.** Chaque répartition indique son taux de couverture et le nombre de « non déterminé ». Les valeurs déduites portent l'étiquette « déduit » (méthode, confiance, indices au survol).
- **Carte locale.** Les tuiles CARTO prévues exigent désormais une clé. Le fond (Natural Earth, paquet `world-atlas`) est servi par AKIRA : le navigateur ne contacte aucun site tiers. Les cercles sont au centre du pays déduit, pas à l'emplacement de la victime.
- **Horodatages RansomLook en avance.** Environ 30 min d'avance constatées sur quelques revendications ; une tolérance de 2 h évite de les exclure.
- **Adresses des sites de fuite** affichées en texte, jamais cliquables.
- Dépendances ajoutées : `world-countries` (centroïdes, ODbL, mention affichée), `world-atlas` et `topojson-client` (ISC).

## 3. Défauts trouvés et corrigés pendant la phase
- Une note d'analyste acceptait une source `javascript:` affichée en lien : seuls http et https sont acceptés.
- La gravité « modérée » n'était pas reconnue par l'interface (filtre en erreur).
- La barre de progression du rattrapage était multipliée par 100.
- La réponse d'un ancien filtre pouvait remplacer celle du filtre courant.

## 4. Vérifications
- Tests automatisés : **131/131** (119 existants, 12 nouveaux).
- Navigateur Chromium, compte administrateur : connexion, 15 pages et deux fiches parcourues sans erreur JavaScript, aucune requête externe, aucun débordement à 390 px sur la vue globale.
- Fichier des institutions inchangé (SHA-256 `3d99275f…d130`).

## 5. Limites
- L'interface n'a pas été parcourue dans un navigateur avec les rôles analyste et lecteur (droits testés côté API), ni sous Firefox ou Safari.
- L'arrivée d'une alerte en direct dans l'interface n'a pas été observée dans le navigateur (l'émission est couverte par les tests Socket.IO).
- Analyse et Rapports sont des pages d'attente jusqu'à la Phase 6.
- `npm audit` signale toujours des vulnérabilités dans des dépendances ; à traiter en Phase 7.
- La base de démonstration contenant l'historique complet (39 180 revendications) était temporaire et a disparu au redémarrage de la machine. Les contrôles finaux ont porté sur 7 197 revendications réelles. L'historique sera recollecté au premier démarrage sur votre base (environ 4 min).

## 6. Prochaine étape
Phase 6 : centre d'alertes complet, courriel, analyses et synthèses (Module 6), rapports PDF et Excel (Module 7).
