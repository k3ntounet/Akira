# Sources complémentaires (version 1.1.0)

RansomLook reste la source principale. Quatre sources publiques, lues sans clé, la complètent.

| Source | Contenu | Licence | Fréquence |
|---|---|---|---|
| [Ransomware.live](https://www.ransomware.live) | Revendications, avec pays, secteur et site attribués par le collecteur | Usage non commercial et gouvernemental autorisé, attribution obligatoire | Historique une fois, puis début du fichier de l'année toutes les heures |
| [Ransomfeed](https://ransomfeed.it) | 1 000 dernières revendications et toutes celles rattachées au Cameroun | CC BY 4.0 (Dario Fadda) | Toutes les heures |
| [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) | Vulnérabilités dont l'exploitation est avérée | CC0 1.0 | Toutes les heures |
| [CERT-FR](https://www.cert.ssi.gouv.fr) | Alertes et avis de sécurité | Licence Ouverte 2.0 | Toutes les heures |

## Conditions à respecter
- **Ransomware.live** : ne pas republier les données brutes, ne pas les revendre, ne pas s'en servir pour démarcher les victimes. Chaque fichier n'est téléchargeable qu'une fois par 30 minutes ; AKIRA ne descend pas sous 60 minutes.
- Les liens vers les collecteurs, dans le menu, les fiches et les rapports, sont une obligation de licence : ne pas les retirer.

## Une revendication n'est comptée qu'une fois
Deux relevés sont regroupés sur une même fiche si :
- le groupe est le même (« space bears » = « spacebears ») et la victime aussi (nom, nom tronqué ou domaine), à 90 jours près ;
- ou le groupe est nommé autrement, mais le nom ou le domaine de la victime est identique, à 3 jours près.

Le nom employé par chaque collecteur est conservé sur la fiche. Ce regroupement n'établit aucun lien entre groupes. Quelques doublons restent possibles, surtout pour des noms masqués (« R***C »).

## Lecture des résultats
- Plusieurs collecteurs confirment la **publication**, pas l'attaque : ils lisent les mêmes sites, et Ransomfeed reprend en partie RansomLook.
- Un pays, un secteur ou un site venant d'un collecteur est affiché comme « attribué par un collecteur tiers ». Il ne remplace ni une saisie d'analyste, ni un indice plus fiable.
- Dans le moteur de corrélation, un domaine attribué par un tiers pèse 80 au lieu de 95.
- Les avis officiels ne sont reliés à aucune victime et ne créent pas d'alerte.

## Exploitation
- État et apport de chaque source : **Administration → Synchronisation**. Bouton **Lire les sources complémentaires** pour forcer une lecture.
- Activation et intervalle : **Administration → Paramètres**.
- Une source en panne n'arrête pas les autres ; elle est relue au cycle suivant.
- Les adresses se changent dans `.env` (voir `.env.example`).

## Sources écartées
- **ransomwatch** : projet archivé, sans nouvelle donnée depuis juin 2025.
- **API PRO de Ransomware.live** : demande un compte et une clé au nom de l'organisme.
