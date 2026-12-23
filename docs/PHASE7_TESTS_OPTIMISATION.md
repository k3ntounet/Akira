# AKIRA CYBERWAR — Compte rendu de la Phase 7 (tests et optimisation)

Date : 18/12/2026. Version 1.0.0.

## 1. Vérifications demandées
| Point | Résultat |
|---|---|
| Tests automatisés | **161/161** (147 existants, 14 nouveaux) |
| Performances | Historique complet (39 188 revendications) : 27 requêtes mesurées, toutes sous 350 ms ; 10 tableaux de bord simultanés servis en 0,3 s |
| Sécurité | `npm audit` : 8 vulnérabilités → **0** ; droits testés sur toutes les routes déclarées, pour chaque rôle |
| Erreurs API RansomLook | Pannes, lenteurs, limitation de débit et réponses invalides simulées : données locales intactes, reprise automatique |
| Panne de MongoDB | Simulée en marche : réponse 503 immédiate, reconnexion automatique |
| Cohérence des statistiques | Recalcul indépendant : 106 contrôles sur 107 identiques. Le dernier était une différence de définition (voir § 3). Totaux global, annuel et mensuel **identiques à ceux de RansomLook** |
| Navigateurs | Firefox et Chromium : 14 pages sans erreur ; alerte en direct vérifiée dans Chromium |

## 2. Ajouts
- **Sauvegarde et restauration** sans outil externe : automatique, vérifiée, avec rotation. Environ 3 s pour 75 000 documents. Après restauration, empreintes MongoDB identiques, hors comptes (sessions fermées volontairement) et collections vides.
- **Déploiement** : `deploy/akira.service`, `deploy/nginx.conf` et [guide d'exploitation](GUIDE_EXPLOITATION.md). Ces fichiers n'ont pas été essayés sur un vrai serveur.

## 3. Défauts trouvés et corrigés
- **Sécurité** : un compte désactivé continuait de recevoir les alertes en direct tant que sa page restait ouverte. Le flux est maintenant coupé aussitôt.
- Un caractère nul dans une recherche provoquait une erreur 500.
- Base arrêtée : chaque requête attendait 10 s avant d'échouer.
- Les rapports citaient des homonymes à faible score (« Iraqi Ministry of Finance » rapproché du MINFI) parmi les institutions concernées. Ils n'en donnent plus que le nombre.
- Le bouton « Collecter » pouvait attendre plus d'une minute, et retardait les alertes.
- Une synchronisation interrompue restait « en cours » dans l'historique.
- Comparaison de groupes : « Total connu » comptait des victimes distinctes et non des revendications ; libellé corrigé.

## 4. Limites
- Pays et secteur sont déduits, donc incomplets et parfois faux.
- 7 rapprochements à faible score attendent un examen sur l'historique complet ; ils ne déclenchent aucune alerte.
- Les sauvegardes ne sont ni chiffrées ni copiées hors du serveur.
- Pas de double authentification, ni de rapports programmés.
- Envoi réel par courriel et Telegram non essayé.
- Les tests de sécurité sont internes : un audit indépendant reste conseillé avant une ouverture hors du réseau du service.
