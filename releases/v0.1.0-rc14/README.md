# GUUU 0.1.0 RC14

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc14/README.md) · [Mesures](https://github.com/guomangu/endmii/blob/v0.1.0-rc14/PERFORMANCE_DRIVE.md) · [Empreintes SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc14/SHA256SUMS)

**Préversion.** Gardez une copie indépendante de vos données. Le site public peut servir une autre version. Cette publication ne modifie aucun coffre existant.

## Liens partagés

Les invités arrivent dans les dossiers. Ils peuvent choisir Musique, Vidéos, Images ou Documents, trier, filtrer, sélectionner plusieurs éléments et télécharger un ZIP de 128 Mio maximum. Sélectionner un dossier inclut tout son contenu partagé, même hors filtre. Les anciens liens permettent de reconstituer les chemins disponibles, sans les dossiers vides absents du lien. Pour utiliser le nouveau lecteur si le site est plus ancien, ouvrez le lien depuis la RC14.

## Association des appareils

Un serveur de fichiers statiques seul ne peut pas créer le QR d’association. Le domaine choisi doit héberger la passerelle GUUU et autoriser le site émetteur. Si la création échoue, vérifiez l’adresse affichée avant de réessayer. Aucun basculement automatique vers un autre service.

## Réouverture

- Web et Android peuvent mémoriser les accès S3 sous forme chiffrée. Le mot de passe reste demandé à l’ouverture.
- Dans la fenêtre Linux intégrée, une deuxième case autorise l’ouverture automatique avec un trousseau compatible. Verrouiller suspend cette autorisation. Réservez-la à votre ordinateur personnel.
- Sous Windows, téléchargez le profil chiffré, puis importez-le après relance. Renouvelez le fichier après modification des accès. L’oubli dans l’application ne supprime pas les fichiers téléchargés.

## Portabilité et secours

Ouvrez une copie v1 avec son préfixe d’origine ou créez volontairement un coffre v2 à identité permanente. Les anciens clients peuvent ne pas reconnaître ces copies. La création v1 reste le choix par défaut.

Le coffre peut produire une référence et un kit de secours chiffré. Conservez séparément la clé de récupération. Le kit ne remplace ni les fichiers ni le journal. Le nouvel assistant vérifie la copie avant la bascule. Suspendez les écritures sur tous les clients et contrôlez les coûts, le quota et la protection contre l’écrasement chez le fournisseur.

## Compatibilité et contrôles

Android porte le code 14 et conserve le certificat de la RC12. Les paquets Fedora 44 et Debian 13 passent en révision 9. Les archives de bureau ciblent x86-64. Le ZIP Windows n’est pas signé.

Mise à jour vérifiée sur Android 15 émulé. Tests du lanceur Windows sous Linux et Chromium, compilation Windows x64. La qualification native sur Windows avec Edge, Debian 13, téléphone physique et la copie entre deux fournisseurs réels restent à compléter. Les accès par préfixe doivent être vérifiés avant tout partage. Ne confiez pas à un tiers une clé couvrant tout le bucket.
