# GUUU 0.1.0 RC16

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc16/README.md) · [Qualification](https://github.com/guomangu/endmii/blob/v0.1.0-rc16/DEVELOPPEMENT.md#qualification-rc16) · [Empreintes SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc16/SHA256SUMS)

**Préversion.** Conservez une copie indépendante de vos données.

## Utiliser GUUU avec le seul stockage S3

Les applications Linux, Windows et Android embarquent l’interface du Drive. L’association et le partage temporaire utilisent directement le stockage du propriétaire. Pour éviter toute visite du site de secours, ouvrez **Ouvrir un lien GUUU** et collez le lien privé complet dans l’application. Sur Android, seuls les liens officiels vérifiés peuvent ouvrir automatiquement cette APK.

Pour associer un appareil, comparez les codes sur les deux écrans dans les deux minutes. Pour un partage de lecture, choisissez une durée maximale de sept jours. Le destinataire retrouve les dossiers, les vues multimédias, les filtres et la sélection multiple. La révocation ne reprend ni les copies ni les autorisations déjà reçues.

Vérifiez les droits sur les préfixes temporaires du coffre, les écritures conditionnelles et les règles CORS. Une autorisation expirée ne supprime pas l’objet S3. Les politiques restreintes peuvent empêcher une révocation anticipée. Testez sur un espace dédié avant toute utilisation réelle.

## Sauvegarder le mot de passe

Sur un site HTTPS ou dans sa PWA, cochez les deux options de sauvegarde sur votre appareil personnel. Validez la proposition du navigateur après avoir ouvert le coffre. Pour un profil existant, le choix est également accessible depuis l’écran de déverrouillage ou le menu du compte.

Le gestionnaire du navigateur peut synchroniser le mot de passe. À la réouverture, demandez le remplissage et choisissez **Déverrouiller**. L’option **Oublier cet appareil** ne supprime pas la copie du gestionnaire. Si votre navigateur ne prend pas en charge ce parcours, utilisez le remplissage habituel ou la saisie manuelle.

Le Drive Linux peut ouvrir automatiquement un coffre avec un trousseau compatible et votre accord explicite. Le client indique les problèmes de disponibilité et permet de refaire le contrôle. Sous Windows et dans l’APK Android, le mot de passe reste à saisir. Le profil Windows doit être exporté avant fermeture.

## Installer le site statique

Décompressez [guuu-static.zip](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc16/guuu-static.zip) dans un répertoire neuf et servez son contenu à la racine HTTPS de votre site. Vérifiez que le fichier index.html est directement accessible. Remplacez ensemble les ressources de la version précédente. Gardez une copie pour le retour arrière. N’effacez pas le stockage du navigateur.

Pour une instance avec sa propre passerelle, utilisez l’archive guuu-static-0.1.0.tar.gz et le [guide de configuration](https://github.com/guomangu/endmii/blob/v0.1.0-rc16/gateway/README.md).

Dans **Adresse publique des liens**, saisissez le site HTTPS de confiance à utiliser si une personne n’a pas l’application. La modification s’applique aux prochains liens et QR. Le relais est un réglage indépendant. Il reste utile pour les anciens liens, les adresses permanentes et les remises à usage unique. Vous pouvez aussi envoyer directement le fichier chiffré du kit ou de l’invitation et sa phrase par un canal séparé.

## Compatibilité

Android porte le code 16 et conserve le certificat de la RC14. Les paquets Fedora 44 et Debian 13 passent en révision 11. Les binaires de bureau ciblent x86-64. En cas d’ancien raccourci Linux, lancez explicitement le binaire installé avec l’option `--drive`. Le ZIP Windows n’est pas signé. Windows avec Edge, Debian 13 et un téléphone physique restent à qualifier sur matériel réel.
