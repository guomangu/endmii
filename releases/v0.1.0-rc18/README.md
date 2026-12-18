# GUUU 0.1.0 RC18

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc18/README.md#installation) · [Qualification](https://github.com/guomangu/endmii/blob/v0.1.0-rc18/QUALIFICATION.md) · [Captures](https://github.com/guomangu/endmii/tree/v0.1.0-rc18/tests/browser/captures)

**Préversion pour essais sur Linux, Windows et le Web.** Gardez une copie indépendante de vos données. Commencez avec un espace et des fichiers de test.

## Nouveautés

- Choisissez entre la connexion manuelle, le profil local chiffré et la réouverture automatique sur les appareils compatibles. Le consentement vient après vérification du coffre.
- Retrouvez vos fichiers, médias, partages et paramètres dans la nouvelle navigation. Le Drive choisit automatiquement son mode d’ouverture.
- Partagez une sélection figée par lien, fichier ou QR. Si son contenu change avant confirmation, vérifiez la sélection à nouveau.
- Réduisez le lecteur sans perdre votre position. Les pochettes, les reprises après interruption réseau et les changements de piste ont été retravaillés.
- Déployez le même ZIP Web à la racine HTTPS ou dans un sous-dossier. Le relais reste facultatif pour le stockage S3 direct.

## Choisir un fichier

| Plateforme | Fichier |
|---|---|
| Fedora 44 x86-64 | `guuu-0.1.0-13.fc44.x86_64.rpm` |
| Debian 13 amd64 | `guuu_0.1.0-13_amd64.deb` |
| Linux x86-64 | `guuu-0.1.0-linux-x86_64.tar.gz` |
| Windows x64 | `guuu-windows-x86_64.zip` |
| Web autonome | `guuu-web.zip` |

Les cinq fichiers ont été construits à partir de `6546552`. Comparez votre téléchargement à `SHA256SUMS`. Les archives de code source générées par GitHub servent au développement.

**Android** reste sur la [RC17 signée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17). La continuité de signature de la RC18 reste à établir. Conservez votre installation et vos profils. Aucun APK de qualification n’est distribué.

## Vérifications et limites

La suite locale, les essais Linux isolés, la migration depuis la RC17 et les contrôles du ZIP sur trois chemins HTTPS ont réussi. Deux heures de lecture propriétaire et invitée ont été mesurées sur stockage simulé. La qualification complète reste ouverte, notamment pour Windows natif, les appareils physiques, le film 4K, les changements de réseau mobile, les droits IAM sur stockage réel et les essais de durée encore en cours à la publication.
