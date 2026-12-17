# GUUU 0.1.0 RC12

[Guide d’installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc12/README.md) · [Client Web](https://guuu.fr/portable/) · [Empreintes SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc12/SHA256SUMS)

## Nouveautés

- Le Drive peut réutiliser un index chiffré sur S3 dès la première connexion sur un nouvel appareil. Dans **Gérer le compte**, choisissez **Accélérer l’ouverture du compte** puis **Créer ou reconstruire l’index**. Les nouveaux événements restent visibles après la création.
- Activez cette copie uniquement si les droits sont uniformes sur tout le journal et sur l’index. Une révocation individuelle ne retire pas les événements déjà copiés. Pour consulter directement les originaux, cochez **Lecture intégrale du journal sans index**. Gardez une sauvegarde indépendante.
- Sur le Drive de test indexé, la médiane de trois ouvertures à froid par profil Chromium atteint 3,36 s sur ordinateur et 2,45 s en émulation mobile. [Protocole et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc12/PERFORMANCE_DRIVE.md).
- Le lecteur MKV conserve les pistes audio lors de déplacements rapprochés dans la vidéo.
- Pendant la lecture vidéo, GUUU demande le maintien de l’écran allumé sur Android et dans les navigateurs compatibles.

## Installation

Android porte le code 12 et conserve la signature des RC9 à RC11. Les paquets Fedora 44 et Debian 13 passent en révision 7. Les archives Linux et Windows ciblent x86-64. Le ZIP Windows est une compilation de test non signée. Pour l’auto-hébergement, utilisez guuu-static avec votre base existante. L’archive guuu-web réunit les interfaces Web sans le service de liens.

Les essais sur téléphone physique, Windows et Debian natifs restent à compléter. Vérifiez le fichier téléchargé avec SHA256SUMS avant installation.
