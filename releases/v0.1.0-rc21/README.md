# GUUU 0.1.0 RC21

Cette préversion regroupe le RPM Fedora 44, le DEB Debian 13, l’archive Linux, le ZIP Windows et le ZIP Web. Android reste sur la [RC17 signée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17).

## Lecture MKV et ouverture du Drive

- Le lecteur MKV prépare jusqu’à deux blocs supplémentaires pendant la lecture. Les pistes audio et vidéo partagent les mêmes blocs. Un échec de prélecture permet un nouvel essai à la demande.
- Sur ordinateur, les grands journaux peuvent utiliser davantage de lectures simultanées. Chaque événement reste vérifié auprès du stockage à chaque ouverture. Il n’y a pas de cache persistant du journal.
- Avec 4 748 événements simulés et 50 ms de latence par lecture, le temps du journal Web seul est passé de 7,73 à 3,97 secondes en test isolé. Le débit réel dépend du fournisseur. Les essais vidéo ont porté sur un MKV 1080p synthétique dans Chromium et WebKitGTK. La 4K et Windows natif restent à vérifier.

## Mise à jour

Terminez les transferts et fermez GUUU avant d’installer la révision Linux 16. Pour le Web, déployez ensemble tous les fichiers du ZIP, puis fermez les anciens onglets et rouvrez le site. Vérifiez les fichiers téléchargés avec `SHA256SUMS`.

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc21/README.md#installation) · [Auto-hébergement](https://github.com/guomangu/endmii/blob/v0.1.0-rc21/AUTO_HEBERGEMENT.md) · [Essais et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc21/QUALIFICATION.md)
