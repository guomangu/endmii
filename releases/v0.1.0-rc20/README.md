# GUUU 0.1.0 RC20

**Préversion pour Fedora, Debian, Linux x86-64, Windows x64 et Web.** Utilisez d’abord des données de test. L’APK Android de distribution reste celle de la [RC17 signée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17).

## Lecture dans le Drive Fedora

- Le lecteur essaie de lire les AVI directement avec les décodeurs du système, par plages et sans réencodage. Si l’image ne peut pas être décodée, le convertisseur local prend le relais quand les codecs le permettent. Le RPM révision 15 exige le greffon de traitement Opus nécessaire à cette conversion.
- Les MKV dont les images clés sont très espacées pouvaient rester bloqués après cinq secondes. Le lecteur régule désormais l’avance sur les fragments réellement transmis au lecteur.
- Fermez le Drive après la fin des transferts, installez la révision 15 puis relancez GUUU depuis le menu des applications.

## Connexion Web

Le ZIP donne des noms propres à chaque génération de scripts et de styles. Il évite de réutiliser les anciens modules avec une page plus récente. Remplacez le site en une opération avec le contenu complet de `guuu-web.zip`, puis rechargez la page sans effacer les profils du navigateur.

Pour associer un autre appareil, utilisez **Copier le code** dans le Drive puis **Ouvrir un code, un lien ou un fichier** sur le Web. Vérifiez le stockage indiqué et comparez les douze chiffres sur les deux appareils avant de confirmer. Si le délai de deux minutes est écoulé, générez un nouveau code.

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc20/README.md#installation) · [Auto-hébergement](https://github.com/guomangu/endmii/blob/v0.1.0-rc20/AUTO_HEBERGEMENT.md) · [Essais et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc20/QUALIFICATION.md#rc20)

Vérifiez les cinq distributions avec `SHA256SUMS`. Les essais utilisent des médias synthétiques et un stockage simulé. La compatibilité avec tous les codecs, les fichiers personnels et le comportement sous Windows natif restent à vérifier.
