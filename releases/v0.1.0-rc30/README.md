# GUUU RC30 · Médiathèque automatique

Préversion Web et Linux x86-64, révision 35. Paquets non signés. Windows reste sur la RC22 et Android sur la RC17.

## Prise en main

1. Ouvrir Médias et choisir **Classer tous les fichiers**. Les dossiers et noms fournissent la première organisation. La liste brute reste dans Fichiers.
2. Pour compléter les fiches, choisir **Identifier mes médias → Autoriser les fiches automatiques**. TVmaze et Wikidata reçoivent des termes de recherche et voient votre adresse IP. Le choix reste propre à cet appareil. Pour garder le classement local, ignorer cette étape.
3. Parcourir les œuvres vérifiées ou les autres rangées. Pendant la lecture d’une rangée, **Afficher les nouveautés** applique les résultats en attente sans interrompre la navigation.

La RC30 améliore les groupes d’épisodes, les éditions, les crédits multilingues et les reprises après indisponibilité d’un service. Les correspondances ambiguës restent locales. Les classements manuels sont prioritaires. Avant de valider la migration RC29, vérifier les nouvelles fiches et conserver le kit de récupération.

## Téléchargement

Choisir le RPM Fedora, le DEB Debian, l’archive Linux ou le ZIP Web à servir sous HTTPS. Placer SHA256SUMS dans le même dossier puis exécuter `sha256sum --ignore-missing -c SHA256SUMS`. La somme contrôle le contenu téléchargé. Conserver une copie indépendante des originaux.

Les essais portent sur des bibliothèques de test et des titres publics. La couverture des fournisseurs varie selon les œuvres et les quotas. Voir [la qualification RC30](https://github.com/guomangu/endmii/blob/v0.1.0-rc30/MEDIA_V2.md).
