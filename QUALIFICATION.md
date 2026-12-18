# Qualification des clients GUUU depuis la RC17

Le cahier du 18 décembre 2026 définit les scénarios ci-dessous. « À qualifier » indique une preuve encore manquante pour le parcours complet. Les identifiants T01 à T24 de ce tableau sont indépendants des anciens numéros des tests Rust. Consulter la [matrice des clients](DEVELOPPEMENT.md) et les [mesures du Drive](PERFORMANCE_DRIVE.md).

## Référence avant modification du produit

Le code produit de `c50cbe4` correspond à `20e72f0` (RC17). Les huit fichiers de distribution locaux concordent avec `SHA256SUMS`. La comparaison du site déployé reste ouverte.

- BASE-01, BASE-02 et BASE-05. Les six chemins de démarrage sont décrits dans la matrice. Une capacité détectée dans le code reste à exercer sur chaque plateforme.
- BASE-03. Les [tests de droits simulés](tests/rc17-access.mjs) distinguent deux propriétaires, un invité et deux appareils. Ils ne valident aucune politique chez un fournisseur.
- BASE-04. Sur Chromium 160.0.8195.19, le bouton est apparu en 289 ms à 320 px et 375 ms à 1440 px, avec 59 entrées réseau, 772 956 octets estimés à chaque largeur et aucune erreur observée. Une mesure par largeur, sans compte ni requête S3. [Reproduire les captures anonymes](tests/browser/README.md#référence-rc17-du-client-portable).
- BASE-06. Les [fixtures de compatibilité](tests/rc17-compat.mjs) couvrent des coffres vides et un export Windows simulé sous Node. Refaire avec des coffres peuplés et un export du lanceur natif.

## Lecture et permissions

À `291068b`, les tests ciblés couvrent le journal local borné, les commandes tardives, les plages invitées, le lecteur réduit et les permissions de la passerelle. Voir les [contrôles Android](android/README.md) et les [tests portables](portable/tests/README.md). Les erreurs réseau, le retrait d’accès et la libération des ressources restent à éprouver sur les plateformes installées.

Sur Android 15 émulé x86-64, WebView 124.0.6367.219, l’APK RC17 signée démarre en 1 937 ms sur profil vierge puis 754 ms après arrêt forcé et désactivation du Wi-Fi et des données mobiles. Ces durées proviennent de `am start -W`, avant vérification du formulaire par UIAutomator. La fenêtre protégée par `FLAG_SECURE` exclut les captures. Aucun dialogue micro observé au démarrage. Build Tools 36.0.0 confirme l’absence de RECORD_AUDIO.

Le délai supplémentaire Android est borné. [AudioManager.isMusicActive](https://developer.android.com/reference/android/media/AudioManager#isMusicActive()) peut signaler une autre application. Comparer avec un [service Media3](https://developer.android.com/media/media3/session/background-playback) avant de décider d’une migration. Références consultées le 18 décembre 2026.

Les seuils restent de deux heures par mode (écran verrouillé, arrière-plan, lecteur réduit ou détaché, film 4K), quatre heures pour la file, dix changements de réseau et vingt cycles de veille. Vérifier propriétaire et invité, puis l’arrêt à expiration. Une piste synthétique locale ne couvre ni le déchiffrement ni la reprise réseau.

## Parcours et résultats

| ID | Procédure | Attendu | État vérifié |
|---|---|---|---|
| T01 | Installer sur profil vierge, créer puis rouvrir le coffre | Parcours simple, aucune question sur le journal ou sa version | Partiel. Accès au formulaire sur profil vierge, sans soumission. |
| T02 | Essayer les trois politiques de mémorisation, fermer puis relancer deux fois | Comportement conforme à chaque choix | À qualifier |
| T03 | Verrouiller, déconnecter, oublier A puis ouvrir B | Aucune réouverture involontaire, aucun contenu croisé | À qualifier |
| T04 | Invalider le trousseau, refuser le stockage navigateur, changer le port Windows | Solution manuelle sûre et conservation des profils valides | À qualifier |
| T05 | Changer les autorisations S3 puis reconnecter le même coffre | Aucun coffre dupliqué, aucune perte de données | À qualifier |
| T06 | Bloquer site GUUU et relais depuis une application installée | Drive, lecture, import direct et partage temporaire opérationnels | Partiel. Connexion affichée dans l’APK RC17 sans réseau. Fonctionnement S3 à contrôler. |
| T07 | Ouvrir à froid, à chaud, avec index absent, ancien ou endommagé | Données correctes, aucun choix de mode lent | À qualifier |
| T08 | Écrire simultanément sur deux appareils, couper une publication, reprendre | Aucun événement perdu ou appliqué deux fois | À qualifier |
| T09 | Retirer un droit puis ouvrir depuis un cache et un index antérieurs | Aucune nouvelle exposition par une copie locale ou distante devenue inadmissible | À qualifier |
| T10 | Partager un fichier, un dossier et une sélection par lien, fichier puis QR | Même portée et même durée dans les trois cas | À qualifier |
| T11 | Ajouter un fichier après partage figé, répéter sur dossier évolutif autorisé | Seul le mode évolutif expose l’ajout prévu | À qualifier |
| T12 | Importer une ancienne invitation et un kit, tester un format invalide | Compatibilité conservée, refus clair sans altération de session | À qualifier |
| T13 | Ouvrir un lien expiré, révoqué ou protégé par une phrase incorrecte | Refus conforme à la garantie réelle, limites indiquées | À qualifier |
| T14 | Retirer deux fois en parallèle un kit à usage unique | Une seule remise réussie | À qualifier |
| T15 | Vérifier les accès voisins avec un invité et une boîte de dépôt | Aucun droit supplémentaire par accès direct au stockage | À qualifier |
| T16 | Lire des morceaux avec et sans illustration, changer rapidement de piste | Image correcte, lecture immédiate, aucune fuite de pochette privée | À qualifier |
| T17 | Réduire, restaurer, détacher, changer d’application, verrouiller l’écran | Aucune pause involontaire dans les modes pris en charge | Partiel. Réduction et restauration automatisées dans Chromium. Voir les limites de durée ci-dessous. |
| T18 | Installer sur profils vierges, lire, diffuser et scanner un QR | Aucune demande micro, refus caméra contournable par collage | Partiel. Permissions du paquet RC17 et refus dans Chromium. Diffusion et QR à vérifier sur appareil. |
| T19 | Déployer le même ZIP à la racine puis en sous-dossier, installer la PWA et la mettre à jour | Liens, assets, workers et navigation opérationnels | À qualifier |
| T20 | Restaurer une sauvegarde et simuler une migration interrompue | Intégrité vérifiée et retour à un état utilisable | À qualifier |
| T21 | Naviguer au clavier et sur téléphone avec zoom, thème sombre et noms longs | Actions accessibles, texte lisible, focus conservé | À qualifier |
| T22 | Mettre à jour la RC17 avec profils et partages existants | Aucun besoin de supprimer l’installation ni de recréer le compte | À qualifier |
| T23 | Couper la connexion pendant un transfert puis relancer | Reprise compatible sans corruption ou indication explicite de la limite | À qualifier |
| T24 | Comparer les cinq vues principales sur les versions emballées | Même vocabulaire et fonctionnalités communes, écarts documentés | À qualifier |
