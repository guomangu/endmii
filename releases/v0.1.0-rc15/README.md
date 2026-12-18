# GUUU 0.1.0 RC15

[Installation](https://github.com/guomangu/endmii/blob/ca0827fcfc21eca04d0de83a7a5746c97921543928b0ead0c8aa8f1832b10984/README.md) · [Qualification](https://github.com/guomangu/endmii/blob/ca0827fcfc21eca04d0de83a7a5746c97921543928b0ead0c8aa8f1832b10984/DEVELOPPEMENT.md#qualification-rc15) · [Empreintes SHA-256](./SHA256SUMS)

**Version intermédiaire.** Conservez une copie indépendante de vos données.

## Sauvegarder le mot de passe

Sur un site HTTPS ou dans sa PWA, cochez les deux options de sauvegarde sur votre appareil personnel. Validez la proposition du navigateur après avoir ouvert le coffre. Pour un profil existant, le choix est également accessible depuis l’écran de déverrouillage ou le menu du compte.

Le gestionnaire du navigateur peut synchroniser le mot de passe. À la réouverture, demandez le remplissage et choisissez **Déverrouiller**. L’option **Oublier cet appareil** ne supprime pas la copie du gestionnaire. Si votre navigateur ne prend pas en charge ce parcours, utilisez le remplissage habituel ou la saisie manuelle.

Le Drive Linux peut ouvrir automatiquement un coffre avec un trousseau compatible et votre accord explicite. Le client indique les problèmes de disponibilité et permet de refaire le contrôle. Sous Windows et dans l’APK Android, le mot de passe reste à saisir. Le profil Windows doit être exporté avant fermeture.

## Installer le site statique

Décompressez [guuu-static.zip](./guuu-static.zip) dans un répertoire neuf et servez son contenu à la racine HTTPS de votre site. Vérifiez que le fichier index.html est directement accessible. Remplacez ensemble les ressources de la version précédente. Gardez une copie pour le retour arrière. N’effacez pas le stockage du navigateur.

Pour une instance avec sa propre passerelle, utilisez l’archive guuu-static-0.1.0.tar.gz et le [guide de configuration](https://github.com/guomangu/endmii/blob/ca0827fcfc21eca04d0de83a7a5746c97921543928b0ead0c8aa8f1832b10984/gateway/README.md).

Lorsque l’adresse choisie est `https://guuv.fr`, le site statique propose d’utiliser la passerelle `https://guuu.fr` pour chaque nouvelle association, chaque partage ou chaque envoi d’accès. Confirmez uniquement si vous faites confiance à ce service. Le QR et le lien utilisent le domaine du relais. Le réglage reste inchangé. Le relais doit être joignable pendant l’échange et pour la consultation des partages.

## Compatibilité

Android porte le code 15 et conserve le certificat de la RC14. Les paquets Fedora 44 et Debian 13 passent en révision 10. Les binaires de bureau ciblent x86-64. En cas d’ancien raccourci Linux, lancez explicitement le binaire installé avec l’option `--drive`. Le ZIP Windows n’est pas signé. Windows avec Edge, Debian 13 et un téléphone physique restent à qualifier sur matériel réel.
