# GUUU 0.1.0 RC19

**Préversion Linux, Windows et Web.** Utilisez d’abord des données de test et gardez une copie indépendante de vos fichiers.

## Nouveautés

- Sur Fedora, sélectionnez un dossier depuis son parent. L’import conserve les dossiers vides et les fichiers homonymes dans des dossiers distincts.
- Collez un code dans votre propre application GUUU. Le partage direct fonctionne sans site public obligatoire. Le stockage S3 ou le relais utilisé doit rester accessible.
- Vérifiez les changements avant de republier un partage. Les accès reçus peuvent être conservés localement avec votre accord.
- Relancez une lecture bloquée par le navigateur et consultez les résultats de découverte par protocole dans le bureau complet.

## Distribution

Les cinq fichiers proviennent du code produit `741207d`. Comparez votre téléchargement au manifeste `SHA256SUMS`. Choisissez le RPM révision 14 pour Fedora x86-64, le DEB révision 14 pour Debian amd64, le tar.gz pour Linux x86-64, le ZIP Windows x64 ou le ZIP Web autonome.

**Android** reste sur la [RC17 signée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17). L’APK isolée de qualification ne remplace pas l’application de distribution.

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc19/README.md#installation) · [Auto-hébergement](https://github.com/guomangu/endmii/blob/v0.1.0-rc19/AUTO_HEBERGEMENT.md) · [Résultats et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc19/QUALIFICATION.md)

DNF a été testé en installation neuve et en mise à jour sur Fedora 44 et 45 en conteneurs. Le dialogue GTK a été testé séparément sur l’hôte avec stockage simulé. La qualification physique Wayland, Windows, des récepteurs multimédias et des droits S3 reste ouverte. Les tables de partage expérimentales restent désactivées en émission par défaut.
