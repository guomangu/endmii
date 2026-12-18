# GUUU 0.1.0 RC17

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc17/README.md) · [Qualification](https://github.com/guomangu/endmii/blob/v0.1.0-rc17/DEVELOPPEMENT.md#qualification-rc17) · [Empreintes SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc17/SHA256SUMS)

**Préversion.** Conservez une copie indépendante de vos données.

## Plein écran du lecteur sous Linux

Le bouton dans le coin supérieur gauche de la vidéo agrandit la fenêtre en conservant la surface de lecture WebKitGTK. Sur Fedora, le bouton natif de l’ancien lecteur pouvait masquer l’image et laisser les sous-titres seuls sur fond noir. La touche Échap revient à la lecture en fenêtre.

Les paquets Fedora 44 et Debian 13 passent en révision 12. Après mise à jour, fermez l’ancienne application et lancez `/usr/bin/guuu-desktop --drive` si le menu utilise encore un raccourci personnel.

## Supprimer plusieurs fichiers et dossiers

Dans le Drive propriétaire, cliquez sur **Sélectionner**, cochez les éléments puis choisissez **Supprimer**. Vérifiez le contenu de la sélection avant confirmation. La **Corbeille** permet la restauration. Les objets S3 et les partages déjà diffusés sont conservés. Une suppression ne libère donc pas d’espace de stockage.

Mettez tous les clients à jour pour avoir la même vue du coffre. Une ancienne version peut encore afficher des éléments placés dans la corbeille.

## Distributions

L’APK Android porte le code 17. Le ZIP Windows x86-64 reste non signé. Pour les destinataires sans application installée, décompressez [guuu-static.zip](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc17/guuu-static.zip) dans un répertoire vide servi à la racine HTTPS de votre site. Conservez les données du navigateur. Les accès directs utilisent toujours S3.
