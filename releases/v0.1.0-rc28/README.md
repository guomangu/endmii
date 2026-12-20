# GUUU v0.1.0-rc28 · Media Center

Préversion Linux x86-64 et Web, révision Linux 32. Windows reste sur la RC22 et Android sur la RC17.

**Avant de migrer depuis la RC17**, conservez votre kit de récupération. Le profil local migré utilise un repère de journal v2 que la RC17 ne peut pas lire. Rouvrez ce profil avec la RC28. Le passage à la RC28 a été testé sans écriture sur le stockage distant simulé.

## Ce qui change

- La vue Médias classe les fichiers sans les déplacer. Vous pouvez vérifier les associations avant de les accepter.
- Une recherche TVmaze ou Wikidata peut reprendre pendant 24 heures avec votre accord, quand le Drive est ouvert et le coffre déverrouillé.
- Pour réutiliser les résultats sur un autre appareil, lancez **Synchroniser** et **Synchroniser les réponses** sur le premier appareil puis sur le second. Chaque appareil conserve ses autorisations.
- Le Drive GTK propose MusicBrainz et l’index Cover Art Archive. iTunes France affiche des liens texte sur demande. Les services peuvent limiter les requêtes. MusicBrainz a répondu à la recherche et à la consultation directe de 11 pistes, avec des erreurs HTTP 503 lors du parcours enchaîné.
- Les exports Linux interrompus par un disque plein vérifient les octets partiellement écrits avant de reprendre.

## Installation et vérification

Choisissez le RPM pour Fedora 44, le DEB pour Debian 13 ou l’archive Linux générique. Le ZIP Web contient le client à héberger sur une origine HTTPS. La publication ne met pas à jour le site public.

Téléchargez SHA256SUMS dans le même dossier que les fichiers choisis puis exécutez `sha256sum --ignore-missing -c SHA256SUMS`. Les empreintes et les paquets ne sont pas signés. Gardez une copie indépendante des fichiers importants. Les appareils physiques et la compatibilité avec tous les stockages S3 restent à qualifier.

[Guide utilisateur](https://github.com/guomangu/endmii/blob/v0.1.0-rc28/README.md) · [Qualification du Media Center](https://github.com/guomangu/endmii/blob/v0.1.0-rc28/MEDIA_API_QUALIFICATION.md)
