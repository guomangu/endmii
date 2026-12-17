# GUUU 0.1.0 RC11

[Guide d’installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc11/README.md) · [Client Web](https://guuu.fr/portable/) · [Empreintes SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc11/SHA256SUMS)

## Nouveautés

- Le lecteur propose les pistes audio et les sous-titres texte ou graphiques PGS des MKV compatibles. Le décodage local prend en charge DTS, AC-3, E-AC-3 et MP3. Les AVI MJPEG, Xvid et DivX disposent d’une conversion locale.
- Les rubriques multimédias privilégient les dernières lectures, avec dix ordres de tri disponibles.
- Le Drive traite le journal chiffré en parallèle et réutilise son index de dossiers. Sur 500 films simulés de 4 Go et 20 dossiers, la première ouverture a pris 4,53 s en HTTP/2 et 18,61 s en HTTP/1.1 avec 100 ms par requête locale. Les performances réelles dépendent du fournisseur et de la taille du journal.
- Fedora et Debian proposent la mémorisation facultative d’un compte dans le trousseau Linux. Utilisez cette option uniquement sur un poste personnel.

## Installation

Android porte le code 11 et conserve la signature des RC9 et RC10. Les paquets Fedora 44 et Debian 13 passent en révision 6. Les archives Linux et Windows ciblent x86-64. Le ZIP Windows est une compilation de test non signée. Pour l’auto-hébergement, utilisez guuu-static avec votre base existante. L’archive guuu-web réunit les interfaces Web sans le service de liens.

## Limites de cette préversion

Les tests Chromium et WebKitGTK portent sur des médias synthétiques, dont un MKV de 2 Gio logiques. La conversion dépend des encodeurs WebCodecs et le codec vidéo du MKV doit être lisible par l’appareil. Les essais sur téléphone physique, Windows et Debian natifs restent à compléter. Vérifiez le fichier téléchargé avec SHA256SUMS avant installation.
