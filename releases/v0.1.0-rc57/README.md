# Endmii RC57 · Licence et notices de distribution

La publication de cette préversion met en vigueur [Endmii Community & Commercial License 1.0](https://github.com/guomangu/endmii/blob/v0.1.0-rc57/LICENSE) pour la RC57. La RC56 et les éditions précédentes conservent leurs conditions. L’usage personnel et l’usage professionnel interne restent gratuits sous les conditions du texte. Pour commercialiser GUUU, accepter la licence par écrit. Au-delà de 10 000 € HT de recettes admissibles par exploitant et par année civile, un contrat signé est requis. Le taux standard est de 5 % sur le seul excédent.

[FAQ et contact](https://github.com/guomangu/endmii/blob/v0.1.0-rc57/legal/FAQ.md) · [Contrat commercial](https://github.com/guomangu/endmii/blob/v0.1.0-rc57/legal/COMMERCIAL.md) · [Notices tierces](https://github.com/guomangu/endmii/blob/v0.1.0-rc57/THIRD_PARTY_NOTICES.md)

## Téléchargements

| Cible | Fichier | Licence et notices |
|---|---|---|
| Fedora 44 x86-64 | `guuu-0.1.0-57.fc44.x86_64.rpm` | /usr/share/doc/guuu |
| Debian 13 amd64 | `guuu_0.1.0-57_amd64.deb` | /usr/share/doc/guuu |
| Linux x86-64 | `guuu-0.1.0-linux-x86_64.tar.gz` | usr/share/doc/guuu sous le dossier extrait |
| Windows x64 | `guuu-windows-x86_64.zip` | Racine du ZIP, avec LISEZ-MOI.txt corrigé |
| Android 9 et plus | `guuu-android.apk` | assets dans l’APK signé, code 57 |
| Web et PWA | `guuu-web.zip` | Racine du ZIP à servir sous HTTPS |

Télécharger le manifeste SHA256SUMS et vérifier les fichiers avec `sha256sum --ignore-missing -c SHA256SUMS` ou Get-FileHash sous Windows. Les sommes ne sont pas signées. Les archives Windows et le RPM ne sont pas signés. Conserver une sauvegarde indépendante avant installation.

Les codecs sont identiques à la RC56. Le kit de sources FFmpeg fourni à part garde le nom RC56 et son empreinte propre. Il permet de reproduire le décodeur de ces deux éditions. Aucune modification des transferts, du chiffrement ou du partage. Le partage permanent expérimental reste désactivé par défaut. Cette publication GitHub ne déploie pas le site public.

## Vérifications

Les six paquets contiennent les 23 documents attendus. Les quatre modules embarqués contrôlés sont identiques à la RC56. La mise à jour Android RC56 vers RC57 a réussi sur émulateur Android 15 avec le même certificat. Le ZIP Web a été reconstruit et testé sous HTTPS local. Les paquets Linux ont été vérifiés sans installation. Windows a été compilé en environnement croisé, sans essai natif. Aucun essai sur téléphone physique. Avant une exploitation commerciale internationale, examiner les brevets audiovisuels dans les territoires concernés.
