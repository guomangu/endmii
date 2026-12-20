# GUUU RC31 · Du dossier à la médiathèque

Préversion Web et Linux x86-64, révision 36. Les paquets Linux sont non signés. Windows reste sur la RC22 et Android sur la RC17.

## Utilisation

Dans **Fichiers**, ouvrez le dossier et choisissez **Analyser ce dossier**. Au premier passage, vous pouvez autoriser les recherches sur TVmaze et Wikidata ou garder le classement local. Une fois les recherches autorisées, les titres admissibles sont envoyés automatiquement aux services qui voient votre adresse IP. Aucun original n’est envoyé pour ces recherches.

Suivez le classement puis les appels API dans la barre des transferts pendant que le coffre est ouvert. Ouvrez **Médias** pour retrouver les œuvres et leurs épisodes. **Afficher les nouveautés** applique les changements différés pendant la lecture d’une rangée. Vous pouvez exclure des dossiers ou arrêter les recherches dans Médias.

## Correctifs

- Conservation du repère visible quand une autre instance ajoute des fichiers au journal.
- Reprise automatique du scan après changement du journal. Les appels attendent la fin de la réanalyse.
- Reconnaissance des sous-dossiers de bonus et des saisons qui reprennent le titre de la série. Rattachement des épisodes numérotés à une fiche vérifiée quand les positions concordent.
- Suppression des formulaires de correction des métadonnées et de réglage des fournisseurs dans la vue principale.

Sur 16 000 entrées simulées, la liste du Drive reste absente de Médias. Les trois modules locaux de référence UniversalMediaCenter et Endmii retrouvent les six mêmes racines et 24 bonus. Voir [les mesures et les limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc31/MEDIA_V2.md). Une identification peut rester en attente si le titre est ambigu ou si une source est indisponible.

## Téléchargement

Choisir le RPM Fedora, le DEB Debian, l’archive Linux ou le ZIP Web à servir sous HTTPS. Placer SHA256SUMS dans le même dossier puis exécuter `sha256sum --ignore-missing -c SHA256SUMS`. Conserver une copie indépendante des originaux et le kit de récupération.
