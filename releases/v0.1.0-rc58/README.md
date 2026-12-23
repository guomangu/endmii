# Endmii RC58 · Réouverture des profils Windows et maintenance Linux

Cette préversion reprend expressément la licence [Endmii Community & Commercial License 1.0](https://github.com/guomangu/endmii/blob/v0.1.0-rc58/LICENSE) entrée en vigueur à la RC57. La RC56 et les éditions précédentes conservent leurs conditions. L’usage personnel et l’usage professionnel interne restent gratuits sous les conditions du texte. Pour commercialiser GUUU, accepter la licence par écrit. Au-delà de 10 000 € HT de recettes admissibles par exploitant et par année civile, un contrat signé est requis. Le taux standard est de 5 % sur le seul excédent.

[FAQ et contact](https://github.com/guomangu/endmii/blob/v0.1.0-rc58/legal/FAQ.md) · [Contrat commercial](https://github.com/guomangu/endmii/blob/v0.1.0-rc58/legal/COMMERCIAL.md) · [Notices tierces](https://github.com/guomangu/endmii/blob/v0.1.0-rc58/THIRD_PARTY_NOTICES.md)

## Correctifs

Sous Windows, un profil importé sur un nouveau port peut être rouvert si son repère local manque. GUUU relit alors le journal complet sans cache et vérifie le nombre d’événements et leur empreinte. Toute différence bloque cette reprise, même un ajout légitime. Conserver le profil le plus récent et une sauvegarde indépendante.

Sous Linux, la maintenance Rust retire des fonctions inaccessibles et réserve les auxiliaires de test aux essais. Les tests couvrent notamment le catalogue, la position dans le Drive, les reconnexions et le masquage des informations privées.

## Téléchargements

| Cible | Fichier | Licence et notices |
|---|---|---|
| Fedora 44 x86-64 | `guuu-0.1.0-58.fc44.x86_64.rpm` | /usr/share/doc/guuu |
| Debian 13 amd64 | `guuu_0.1.0-58_amd64.deb` | /usr/share/doc/guuu |
| Linux x86-64 | `guuu-0.1.0-linux-x86_64.tar.gz` | usr/share/doc/guuu sous le dossier extrait |
| Windows x64 | `guuu-windows-x86_64.zip` | Racine du ZIP, avec LISEZ-MOI.txt |
| Android 9 et plus | `guuu-android.apk` | assets dans l’APK signé, code 58 |
| Web et PWA | `guuu-web.zip` | Racine du ZIP à servir sous HTTPS |

Télécharger le manifeste SHA256SUMS et vérifier les fichiers avec `sha256sum --ignore-missing -c SHA256SUMS` ou Get-FileHash sous Windows. Les sommes ne sont pas signées. Les archives Windows et le RPM ne sont pas signés. Conserver une sauvegarde indépendante avant installation.

Les codecs sont identiques à ceux des RC56 et RC57. Le kit de sources FFmpeg fourni à part garde le nom RC56 et son empreinte propre. Il permet de reproduire le décodeur de ces trois éditions. Aucune modification des transferts, du chiffrement ou du partage. Le partage permanent expérimental reste désactivé par défaut. Cette publication GitHub ne déploie pas le site public.

## Vérifications et limites

Les six distributions contiennent les 23 documents de licence et d’attribution vérifiés contre le dépôt. Les quatre modules embarqués contrôlés sont identiques à ceux de la RC57. Le ZIP Web a été reconstruit et testé sur HTTPS local. L’installation de la RC58 par-dessus la RC57 a réussi sur émulateur Android 15 avec le même certificat.

Le parcours Windows sur deux ports est testé sous Chromium avec un stockage simulé. La compilation Windows est croisée. Aucun essai Windows natif, sur téléphone physique ou après installation des paquets Linux. L’audit Rust signale que basic-toml 0.1.10 n’est plus maintenu. Avant une exploitation commerciale internationale, examiner les brevets audiovisuels par territoire.
