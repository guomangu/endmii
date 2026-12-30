# Qualification des clients GUUU depuis la RC17

## RC58 · Contrôles natifs du 25 décembre 2026

[Lot de référence](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) au commit b1505a5. [Qualification GitHub Actions](https://github.com/guomangu/endmii/actions/runs/51795253658) avec trois tâches réussies. Les binaires publiés et les codecs sont inchangés. Chaque client en ligne de commande a validé 100 plages sur un corpus synthétique de 1 048 613 octets.

- [Windows Server 2025 x64](https://github.com/guomangu/endmii/actions/runs/51795253658/job/160125665500). ZIP vérifié, serveur local, association puis retrait du protocole, huit tests Rust et un essai DPAPI supplémentaire sur compte vierge (lecture, refus de révision périmée et verrouillage). Edge à 320, 390 et 1440 pixels. Deux instances du lanceur en mode aperçu ont servi le parcours d’export et d’import sur deux ports avec S3 simulé. Le test DPAPI séparé exerce le code Rust du tag. Pas de validation multi-utilisateur ni de stockage S3 réel.
- [Fedora 44](https://github.com/guomangu/endmii/actions/runs/51795253658/job/160125665197) et [Debian 13](https://github.com/guomangu/endmii/actions/runs/51795253658/job/160125665490). Installation du RPM et du DEB en conteneurs propres, vérification des notices et ouverture de GUUU · Mon Drive sous Xvfb. Sur Ultramarine 44, ouverture du Drive et du bureau depuis l’archive Linux avec un profil isolé. Les exécutables extraits des trois formats sont identiques. Aucun essai multimédia matériel.
- Android physique en attente. Signature APK et manifeste contrôlés. La mise à niveau depuis la RC57 sur émulateur Android 15 reste la dernière preuve d’exécution. Sur téléphone de test, vérifier la mise à jour sans désinstallation, le profil, la lecture et la reprise après verrouillage.

Le cahier du 18 décembre 2026 définit les scénarios ci-dessous. « À qualifier » indique une preuve encore manquante pour le parcours complet. Les identifiants T01 à T24 de ce tableau sont indépendants des anciens numéros des tests Rust. Consulter la [matrice des clients](DEVELOPPEMENT.md) et les [mesures du Drive](PERFORMANCE_DRIVE.md).

## RC20

Code de construction `143fb42`, dépendance RPM `56d7237`. Contrôles locaux du 18 décembre 2026.

### Connexion depuis le Drive

Le HTML et les modules principaux obtenus hors cache correspondaient à la RC19. Une requête conditionnelle pour app.js avec la date du 1er janvier 1980 recevait une réponse 304. Les anciennes archives attribuaient la même date à toutes les générations. Cette observation explique un mécanisme possible de réutilisation, sans accès au cache de la personne concernée.

La reproduction Chromium utilise la page RC19 et les modules de la RC12 quand ils existent. Après ouverture et action Tout effacer, 38 scripts anciens sont repris, avec deux erreurs onchange et deux erreurs hidden sur éléments absents. Dans le ZIP RC20 soumis au même banc, aucun ancien module repris, aucune erreur et formulaire de collage accessible. Le [générateur](packaging/static-zip.py) renomme scripts et styles selon l’empreinte des ressources et le [test d’archive](packaging/test_static_zip.py) vérifie toutes les références.

Dans [le test d’association](portable/tests/direct-pairing-browser.mjs), une origine Drive sur la boucle locale émet un code GUUU2 avec le bouton de copie. Une seconde fenêtre HTTPS charge le ZIP extrait, refuse une première fois, puis saisit le code, compare les douze chiffres, valide sur les deux appareils et rouvre le profil après rechargement. Réussi avec les modules de la RC19 comparés à ceux du RPM 14 et avec le client courant. Le presse-papiers, les requêtes vers le domaine de test et S3 sont simulés. Aucun code personnel utilisé. Le test QR historique reste distinct.

Réussite des contrôles du ZIP sur quatre portées HTTPS, des tests de confidentialité et des vues Chromium. Les octets du ZIP de vérification doivent être identiques à ceux distribués. Voir la [mise à jour d’un hébergement](AUTO_HEBERGEMENT.md#remplacer-un-ancien-zip-sans-mélanger-les-versions).

### Lecteur Fedora

- MKV H.264/AAC synthétique de 55 s, longue séquence entre les images clés à 5 et 36 s. Avant correction, l’attente sur les paquets entrants empêchait de publier le fragment nécessaire à la suite. Sous WebKitGTK, blocage à 5 s puis, après correction, progression au-delà de 18 s, déplacement à 40 s et reprise au-delà de 42 s. Les paquets vidéo H.264 restent inchangés. Le banc couvre aussi le refus par quota et la régulation des fragments.
- AVI Xvid/MP3. Sur WebKitGTK, augmenter le débit de conversion VP8 seul ne modifiait pas les images mesurées. Le chemin natif de la RC20 lit les blocs originaux via une route révocable. Sur la mire 1 280 × 720 à 25 images/s, aucun appel à VideoEncoder, lecture au-delà de 18 s et reprise à 27 s. Pour deux images communes en niveaux de gris (130 et 132), le PSNR RVB mesuré contre FFmpeg passe de 32,832 à 51,267 dB. Sur douze images en couleur sans métadonnées de matrice, le résultat varie selon la référence, de 22,038 à 31,297 dB pour BT.709 et de 25,057 à 23,584 dB pour BT.601. Ces échantillons ne prédisent pas la fidélité de tous les films.
- Les cinq cas de [WebKitGTK sous Mutter](tests/native/webkit_media.py) passent, MKV à trou de 2 Gio, AVI MJPEG et Xvid convertis, Xvid natif avec piste audio et invalidation de la route à la fermeture, puis refus natif injecté avec reprise par conversion. Le groupe de quatorze tests Node sur sécurité, AVI, MKV et reprise du lecteur passe. Les codecs GStreamer disponibles restent déterminants. Sur une installation Fedora minimale, le greffon opusparse rétablit la prise en charge du flux WebM avec Opus. Le RPM exige désormais gstreamer1-plugins-bad-free.

Ces résultats ne couvrent pas les fichiers personnels, une écoute physique, un vrai stockage S3 ou une installation Windows native. La production Web reste gérée par son exploitant.

Le test de recherche pendant une suppression du tampon reproduit aussi un échec distinct de la limite des cinq secondes. Un appel à abort sur un tampon MediaSource en cours de suppression peut déclencher InvalidStateError. Les lecteurs AVI et MKV attendent maintenant la fin de cette opération et seule la dernière demande reprend. Le [test de double recherche](portable/tests/remux-flow.mjs) échouait avant le correctif. Sur Fedora sans décodeur Xvid, l’essai de repli VP8/Opus a dépassé 18 s, puis 29 s après déplacement à 27 s.

### Installation et distributions

Les quatre installations DNF du RPM final ont réussi en conteneurs Fedora 44 et 45, en neuf et en mise à niveau 14 vers 15. Vérification du paquet, lancement GIO, fenêtre visible, 73 modules identiques aux sources et contrôle de l’arborescence sur banc GTK. Activation D-Bus à froid et à chaud sur le binaire issu du RPM. WebKitGTK 2.54.3 et 2.54.5, GTK 3.24.52 et gstreamer1-plugins-bad-free 1.28.10. Sans décodeur Xvid, reprise après déplacement à 27 s puis progression à 29,47 s sur Fedora 44 et 29,20 s sur Fedora 45.

Les quatre parcours Chromium du lecteur sont passés. La revue BrowserOS Neo a contrôlé l’ouverture, les commandes et la fermeture du lecteur dans un onglet local unique. Cet onglet masqué ne permettait pas de confirmer la lecture. Les preuves de progression viennent des bancs automatisés. Les contrôles de construction Linux, du ZIP Windows compilé en croisé, de l’APK de test isolée et des 80 ressources Web ont réussi. L’APK de test reste hors distribution. Voir [les cinq fichiers](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc20) et [leurs empreintes](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc20/SHA256SUMS).

## Diagnostic après la RC18

Évaluation locale du 18 décembre 2026. Référence publiée `8011f22`, code candidat `741207d`, révision Linux 14. Les essais utilisent des identifiants fictifs. Le tableau distingue le périmètre réussi de la recette bloquée sur matériel. Les anciens résultats ci-dessous restent attachés à leur propre version.

### Incidents, corrections et limites

| Lot | Reproduction et intervention | Preuve et portée |
|---|---|---|
| 1 · Lecture | Sous WebKitGTK, un premier appel à play peut être refusé avant le premier échantillon. Le lecteur conserve l’erreur locale et propose **Lire**. | Réussi sur écran virtuel avec [médias courts](tests/native/short_media.py), WAV, MP3, WebM, MP4 et refus injecté suivi d’une reprise. L’avancement du lecteur ne prouve pas une sortie sonore sur les haut-parleurs. |
| 2 · Journal | Un repère déjà vérifié était relu. Le moteur réutilise cette preuve pendant l’ouverture et expose les compteurs. | Réussi en mode strict, [20 reprises et huit ajouts](PERFORMANCE_DRIVE.md). Les 510 anciens événements requièrent toujours 510 lectures. Aucun index de test en production. Cache segmenté persistant différé tant que l’équivalence des droits individuels reste indémontrée. |
| 3 · Identifiants | Une demande de sauvegarde pouvait aboutir sans conservation. Le formulaire distingue l’envoi, la récupération et le déverrouillage demandé. | Réussi avec gestionnaire simulé dans [password-browser](portable/tests/password-browser.mjs). Vérification des invites et de la persistance du gestionnaire réel bloquée. |
| 4 · Diffusion | Les erreurs d’import pouvaient donner une liste vide. Le bureau complet distingue les états Cast, DLNA et AirPlay et conserve les réponses partielles. Le Drive expose la capacité du navigateur. | [Tests Python](desktop/src/cast_test.py) et vérifications du pont. Aucune certification de récepteur physique. Intégration de services natifs supplémentaires au Drive Windows et Android non livrée. |
| 5–6 · Accès | Des entrées QR, URL, fichier et collage suivaient des chemins différents. Validation commune avant consentement et conservation temporaire en cas de session occupée. Vérification des profils importés avant bascule. | [Codes](portable/tests/access-code.mjs), [fichiers](portable/tests/access-file.mjs), [association](portable/tests/direct-pairing.mjs) et [migration de profil](portable/tests/profile-transfer-browser.mjs). L’aperçu ne consomme pas un retrait. Pas de lecture spontanée du presse-papiers. |
| 7 · Taille | Les signatures d’un gros partage pouvaient dépasser le manifeste. Découpage par racines et lecteur expérimental par pages. | [5 To logiques et six blocs vérifiés](PERFORMANCE_DRIVE.md). Émission des pages désactivée par défaut. Stockage réel et coût fournisseur à qualifier. |
| 8 · Durée et retrait | Distinguer durée du lien et autorisations déjà remises. Contrôle du manifeste avant retrait, vérification après suppression et présentation des changements avant publication manuelle. | [Tests du relais](portable/tests/links.mjs) et [accès direct](portable/tests/direct-sharing.mjs). L’actualisation automatique refuse tout changement de contenu. Pas de diffusion automatique des futurs ajouts ni de retrait des copies déjà obtenues. |
| 9 · Historique | Une limite locale pouvait empêcher de conserver le moyen de révoquer. Historique émis paginé et chiffré, accès reçus sur consentement, liés au profil local. | Quotas et écritures concurrentes testés localement. Pas de synchronisation des historiques entre appareils sans garanties de confidentialité et de convergence des retraits. |

### Codes et adresses

L01–L06 et L12 font intervenir deux origines HTTPS interceptées par Playwright. [direct-sharing-browser](portable/tests/direct-sharing-browser.mjs) limite chaque client aux ressources de son propre site et vérifie que chaque autre requête cible le seul S3 simulé. Le mode `--code-only` n’autorise donc aucune requête à guuu.fr ou au site d’émission depuis l’invité. Le téléchargement est comparé au témoin. Cette preuve concerne le parcours intercepté et ne couvre pas le trafic système du navigateur.

L07–L11 sont répartis entre les suites d’association, les tests de configuration, les tests d’activation et [la PWA statique](portable/tests/static-pwa.mjs). Les refus de stockage, les anciennes bases, l’échéance et les versions inconnues doivent rester bloquants. Les essais locaux ne remplacent pas une politique CORS et IAM du fournisseur. Voir les [paramètres et la marche arrière](AUTO_HEBERGEMENT.md).

### F1 · Sélection Fedora

Sur le poste de référence, Ultramarine 44 avec GNOME Wayland, RPM 13, GTK 3.24.52 et WebKitGTK 2.54.3. Le banc reproduit une demande d’ouverture de fichiers multiples pour webkitdirectory. Le [pont GTK](desktop/src/README.md) réserve SELECT_FOLDER au bouton de dossier. Il remet des chemins relatifs et des tranches bornées au document local. Le bouton de fichiers garde son propre chemin. Voir [GTK 3, actions du sélecteur](https://docs.gtk.org/gtk3/enum.FileChooserAction.html) et [webkitdirectory](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory), consultés le 18 décembre 2026.

Quatre conteneurs Podman sans privilèges, DNF hors réseau. Installation de la révision 14 ou installation de la 13 puis mise à jour. Pour chaque ligne, rpm -V réussi, démarrage de l’entrée de menu par GIO sous Xvfb et fenêtre visible. Les 73 modules JavaScript servis par chaque installation correspondent au dépôt. Pour l’aller-retour, ces modules ont été injectés dans le [banc GTK](tests/native/README.md) sur l’hôte sous Mutter avec le pont Rust de test et S3 simulé. Le sélecteur dans le conteneur échoue sur l’imbrication Glycin/Bubblewrap. L’essai du menu et du sélecteur en une seule passe sur un poste Wayland physique reste bloqué.

| Fedora | GTK et WebKitGTK | DNF et lancement | Arbre après réouverture | SHA-256 des fichiers |
|---|---|---|---|---|
| 44 neuf | 3.24.52-3 et 2.54.3 | Réussi | 5 dossiers sur 5 | 4 sur 4 |
| 44 mise à jour | 3.24.52-3 et 2.54.3 | Réussi | 5 sur 5 | 4 sur 4 |
| 45 neuf | 3.24.52-7 et 2.54.5 | Réussi | 5 sur 5 | 4 sur 4 |
| 45 mise à jour | 3.24.52-7 et 2.54.5 | Réussi | 5 sur 5 | 4 sur 4 |

La [comparaison](tests/native/directory.html) exige la racine Essai GUUU, Musique, Musique/Été, Vidéos et Vide. Les deux commun.txt de contenus distincts, notes.txt et zéro.bin sont relus via le moteur déchiffrant. Chaque empreinte est comparée au contenu témoin. Le stress de 4 101 fichiers et la lecture de plages d’un fichier creux de 16 Gio ont réussi, avec 176 844 Kio pour le processus enfant le plus coûteux du banc QA, puis 180 012 Kio sur le binaire de test recompilé avec les ressources de la mise à jour Fedora 45. Ce chiffre ne représente pas la somme des processus. Aucun envoi de 16 Gio vers un fournisseur.

### Q1 · Parcours par plateforme

| Cible | Réussi sur le banc | Bloqué ou non qualifié |
|---|---|---|
| Drive Fedora | Résultats F1. Binaire extrait du RPM, démarrage à froid et à chaud via D-Bus, focus et absence de lecture du presse-papiers. Revue BrowserOS de l’annulation puis de la confirmation avec pont et S3 simulés. | Portail Wayland, redémarrage du poste, profils réels et sortie acoustique. |
| Bureau complet Linux | Construction, contrôle des ressources du client complet et du Drive, tests du pont et du lecteur. | Diffusion de bout en bout vers un appareil physique. |
| Windows x64 | Compilation croisée, vérification du ZIP, tests Rust et simulation navigateur. | Processus natif, stockage DPAPI, Edge, reprise et port dynamique sous Windows réel. |
| Android | APK isolée, vérification de signature de test, manifeste et 262 144 cas canoniques Java. Android 15 émulé avec WebView 124, collage à froid, réception GUUU1 à froid et à chaud avec consentement refusé, demande d’association conservée pendant le collage puis visible après annulation. | Certificat historique, mise à niveau sur téléphone, association de domaine vérifiée et arrière-plan réel. Le test démarre l’activité explicitement. |
| HTTPS | Chromium 160.0.8195.19 et Firefox Playwright 162.0, partage direct sur deux origines, code seul et lien compatible. Contrôle de confidentialité Chromium sur ZIP extrait. | Gestionnaire réel, CORS d’un stockage externe, caméra matérielle. |
| PWA | ZIP extrait sous HTTPS local aux chemins /, /s/, /portable/ et /drive_1/app-v2/, port explicite, lecture par plages, transfert, réouverture, hors connexion et migration de profil. | Installation depuis le menu système sur appareils réels, mise à jour longue pendant lecture et transfert. |

Ces parcours séparés ne constituent pas une recette continue sur six appareils. Le scénario complet avec deux comptes réels isolés, reprise d’un film, récepteur physique, révocation concurrente et retour à une version antérieure reste à effectuer sur données synthétiques avec droits vérifiés. Ne pas modifier la politique du stockage de l’utilisateur pour le reproduire.

### Régressions vérifiées

- Node 22.23.4, cinq groupes portables et adaptateurs du bureau, 248 réussites. Cinq tests supplémentaires sur les transferts en arrière-plan et les frontières natives. Onze tests du bureau Web. Douze tests Python de distribution et trois du service de diffusion.
- Rust, 54 réussites à la racine, 78 sur le bureau et huit pour Windows sur l’hôte Linux. Sur huit cas ignorés par défaut, sept ont réussi séparément en environnement isolé, coffre, restauration, amorçage CLI, MPRIS, connexion GTK, plein écran et sélection de dossier. Le huitième exige un espace S3 réel et reste bloqué. Formatage et Clippy avec avertissements bloquants réussis pour les trois manifestes Rust sur Linux.
- Chromium, 36 suites portables, mode code seul et deux essais courts d’endurance. Les six parcours [multi-navigateurs](portable/tests/README.md#codes-consentement-et-grands-partages) sont passés sous Chromium et Firefox. Firefox a aussi couvert l’association directe et par relais, l’import de profil et la sélection de dossier simulée. La seconde passe Chromium a nécessité de rétablir son propre chemin d’installation après le test avec un répertoire réservé à Firefox.
- Bureau complet, prévisualisation à 1 440, 1 024, 390 et 320 pixels. Commandes de diffusion et expiration simulées à 320 et 1 440 pixels. Contrôle du masquage des captures en mémoire. Les contrôles ont été exécutés par groupes, sans lancement intégral de la CI ni nouvel audit des dépendances.

### Livraison locale et reprise

Le dossier local `target/qualification-741207d` est exclu de Git. Depuis ce dossier, exécuter `sha256sum -c SHA256SUMS`. Les empreintes identifient cette construction locale. Elles ne constituent pas une signature de distribution. Le RPM n’a pas de signature OpenPGP vérifiée et l’APK est signée avec une clé de qualification éphémère. Le contrôle des ressources Web a comparé 80 fichiers. Le binaire Linux embarqué porte l’empreinte SHA-256 `74a52a301bc17055d48077208b496d3bf66fec9981a1ed45261091239ba0b02f`.

```text
c33d936ea7b703f1969afe0e7b531cab4376bfeec34c1b12e31776f8e100bb05  guuu-0.1.0-14.fc44.x86_64.rpm
b6947c88ad101bf10f374d1df5f989af92ce80c5c317a7e917085da899f52dc9  guuu-0.1.0-linux-x86_64.tar.gz
7e1d68d9397e8da9130e6ba7f1547f12bca87201fb6905f3a95c3cd6a2f2f4a8  guuu-android-test.apk
dbfb145dfa8ea89dba68676c6f5a018996f30553570b1fd3485b3cf10ddee7d4  guuu-web.zip
d9fcbeedd83fa2d512f081c6e957c1a5e7fa786a75598180c78413f6124b7d07  guuu-windows-x86_64.zip
4faf501e62a36248de9290ef54278cb87ea6352f62d8bc612fc872bccab41043  guuu_0.1.0-14_amd64.deb
```

En cas de régression, arrêter les nouvelles émissions concernées en gardant les lecteurs. Conserver une copie chiffrée vérifiée des profils, des capacités de révocation et de l’état récent avant de changer de client. Revenir au site statique précédent par bascule du répertoire uniquement s’il comprend les formats utilisés. Pour les applications installées, tester la version antérieure sur un profil de qualification distinct, sans remplacer le profil courant. Si une ancienne version ne comprend pas une génération récente, revenir au lecteur compatible et rapprocher les opérations avant toute nouvelle écriture. Ne pas vider globalement caches, trousseau ou stockage S3.

Références de vérification du 18 décembre 2026 pour les conditions de suppression et les autorisations déjà remises, [suppressions conditionnelles S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-deletes.html) et [durée des URL présignées](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html). L’implémentation du fournisseur utilisé doit encore être qualifiée.

## Référence avant modification du produit

Le code produit de `c50cbe4` correspond à `20e72f0` (RC17). Les huit fichiers de distribution locaux concordent avec `SHA256SUMS`. La comparaison du site déployé reste ouverte.

- BASE-01, BASE-02 et BASE-05. Les six chemins de démarrage sont décrits dans la matrice. Une capacité détectée dans le code reste à exercer sur chaque plateforme.
- BASE-03. Les [tests de droits simulés](tests/rc17-access.mjs) distinguent deux propriétaires, un invité et deux appareils. Ils ne valident aucune politique chez un fournisseur.
- BASE-04. Sur Chromium 160.0.8195.19, le bouton est apparu en 289 ms à 320 px et 375 ms à 1440 px, avec 59 entrées réseau, 772 956 octets estimés à chaque largeur et aucune erreur observée. Une mesure par largeur, sans compte ni requête S3. [Reproduire les captures anonymes](tests/browser/README.md#référence-rc17-du-client-portable).
- BASE-06. Les [fixtures de compatibilité](tests/rc17-compat.mjs) couvrent des coffres vides et un export Windows simulé sous Node. Refaire avec des coffres peuplés et un export du lanceur natif.

### Mise à niveau et retour arrière dans Chromium

Le 18 décembre 2026, sur deux profils vierges indépendants, créer avec la RC17 un coffre v1 ou v2, enregistrer les accès locaux sans ouverture automatique puis importer un fichier fictif de 45 octets. Fermer Chromium entre les étapes. Réutiliser le même profil IndexedDB à la même origine, sans service worker. Se reconnecter au seul mot de passe, télécharger et comparer chaque octet. Toute écriture distante ou altération de l’inventaire après création entraîne l’échec.

| Étape | Largeur | Coffre v1 | Coffre v2 |
|---|---:|---|---|
| Création et import `20e72f0` | 1280 | 1 271 ms, 4 lectures, 5 écritures | 1 467 ms, 5 lectures, 6 écritures |
| Mise à niveau `fe936f6` | 390 | 796 ms, 5 lectures | 957 ms, 6 lectures |
| Retour RC17 | 768 | 967 ms, 5 lectures | 918 ms, 6 lectures |
| Seconde mise à niveau `fe936f6` | 320 | 944 ms, 5 lectures | 959 ms, 6 lectures |

Temps de navigation jusqu’au fichier visible, interactions automatisées incluses. Les requêtes comptées couvrent aussi le téléchargement. Les six téléchargements sont identiques à la source. Aucune écriture au redémarrage. Une exécution par configuration sur stockage simulé, sans valeur de référence pour la vitesse du fournisseur.

Dans un essai distinct, créer un partage direct protégé par phrase avec la RC17. Ouvrir et télécharger sur le client `fe936f6`. Recharger également le propriétaire avec ce client et retrouver le lien dans son historique. Vérifier la conservation après conflit de révocation, puis le refus d’ouverture après révocation réussie. Refaire en inversant les deux clients. Les deux sens ont réussi avec les contrôles de `direct-sharing-browser.mjs` en remplaçant les ressources servies à l’invité et au propriétaire après rechargement. Ce contrôle ne qualifie ni le relais ni une mise à niveau des paquets natifs.

Le parcours de réouverture est maintenant [reproductible avec Playwright](tests/browser/README.md#aller-retour-rc17-et-révision-locale). Un second passage sur `b60b34c` a confirmé les six réouvertures sans écriture et les téléchargements identiques.

## Lecture et permissions

À `291068b`, les tests ciblés couvrent le journal local borné, les commandes tardives, les plages invitées, le lecteur réduit et les permissions de la passerelle. Voir les [contrôles Android](android/README.md) et les [tests portables](portable/tests/README.md). Les erreurs réseau, le retrait d’accès et la libération des ressources restent à éprouver sur les plateformes installées.

Sur Android 15 émulé x86-64, WebView 124.0.6367.219, l’APK RC17 signée démarre en 1 937 ms sur profil vierge puis 754 ms après arrêt forcé et désactivation du Wi-Fi et des données mobiles. Ces durées proviennent de `am start -W`, avant vérification du formulaire par UIAutomator. La fenêtre protégée par `FLAG_SECURE` exclut les captures. Aucun dialogue micro observé au démarrage. Build Tools 36.0.0 confirme l’absence de RECORD_AUDIO.

Le délai supplémentaire Android est borné. [AudioManager.isMusicActive](https://developer.android.com/reference/android/media/AudioManager#isMusicActive()) peut signaler une autre application. Comparer avec un [service Media3](https://developer.android.com/media/media3/session/background-playback) avant de décider d’une migration. Références consultées le 18 décembre 2026.

Les seuils restent de deux heures par mode (écran verrouillé, arrière-plan, lecteur réduit ou détaché, film 4K), quatre heures pour la file, dix changements de réseau et vingt cycles de veille. Vérifier propriétaire et invité, puis l’arrêt à expiration. Une piste synthétique locale ne couvre ni le déchiffrement ni la reprise réseau.

### Reprise et interruptions

À `1ee240c`, [range-resume.mjs](portable/tests/range-resume.mjs) simule dix coupures par rôle. Propriétaire et invité reprennent au même bloc, sans renouveler le lien invité. Les scénarios de refus, d’absence, de corruption et d’expiration arrêtent la lecture. Au plus quatre essais et trois attentes, soit 105 secondes hors traitement. Les vingt cycles de visibilité simulés dans Chromium ne mesurent pas la mise en veille du matériel. La pause volontaire survit à la réduction et à la restauration. BrowserOS Neo confirme la reprise explicite, le changement de piste et la fermeture. Le scénario `expiry` du [banc d’endurance](portable/tests/endurance.mjs) retire le lecteur 186 ms après l’échéance d’une minute sur stockage simulé. Le MP4 virtuel de 5,37 Go permet la recherche à 63 secondes et le changement de piste audio. Ce test ne qualifie pas deux heures de décodage 4K.

### Deux heures avec le propriétaire et l’invité

Sur `ca2f4af`, `node portable/tests/endurance.mjs audio` a réussi dans Chromium 160.0.8195.19. Stockage S3 simulé, MP3 synthétique de 7 380 s chiffré par le client, lien direct de trois heures. Le propriétaire garde le lecteur réduit et l’invité utilise une seconde page. Les deux pages sont visibles. Au dernier relevé à 7 240 s, les positions respectives sont de 7 238,84 s et 7 239,01 s. Aucun événement de pause, d’erreur ou d’attente enregistré pendant la mesure. La restauration du lecteur n’a pas interrompu la lecture. Cette mesure distingue explicitement le lecteur réduit d’un onglet masqué.

### Essais de durée interrompus

Le 18 décembre à 16 h 44, le système hôte a arrêté l’émulateur par manque de mémoire. Dernier relevé Android conservé à 5 715 s de lecture. En parallèle, la playlist Chromium a atteint 19 transitions sans double lecture enregistrée avant une dérive supérieure à 60 s. Les écoutes propriétaire et invité ont aussi dépassé le seuil de retard admis. Ces exécutions ne valident aucune durée minimale. Repartir de zéro et séparer les charges.

### Prototype MED-06

Le [laboratoire Media3](android/media3-lab/README.md) à `c832abb` utilise [Media3 1.11.1](https://developer.android.com/jetpack/androidx/releases/media3#1.11.1) du 25 novembre 2026 et un [service de session](https://developer.android.com/media/media3/session/background-playback). Deux constructions de test, dont une hors ligne, donnent les mêmes DEX. Signature de test, service privé, absence de réseau et de microphone vérifiés. Les vecteurs Node et Java couvrent les contextes v1/v2, la corruption, la limite de bloc et la pause abandonnée. La piste synthétique de sept minutes et les refus simulés ne démontrent pas le fonctionnement S3. Conserver le lecteur de production pendant la comparaison sur appareil.

Sur l’émulateur Android 15 sans sortie audio, le laboratoire atteint « Lecture terminée » pour une piste de 420 s, sans page Web. L’APK de laboratoire utilisé a pour SHA-256 `4832c7f703dd80bcdea596d11f38a51c7f98e04c9f6cf1e4015b9f44f6eef0e1`. Écran éteint, la session indique les positions suivantes, à la précision de la dernière notification du lecteur.

| Temps écoulé (s) | 235 | 245 | 261 | 265 | 310 | 390 | 410 | 431 |
|---|---|---|---|---|---|---|---|---|
| Position déclarée (s) | 233,55 | 242,55 | 257,55 | 263,55 | 308,30 | 388,80 | 406,80 | Terminée |

Un second essai confirme la pause à 6 s, la reprise et vingt alternances de veille et réveil, avec maintien du service au premier plan. Une pause de plus de 60 s retire la session et une commande système de lecture ne la réactive pas. Après verrouillage ou refus simulé, arrêt explicite et retrait de la tâche, aucun service, notification active ou verrou de veille identifié au nom du paquet. Le contrôle ne mesure ni la continuité audible ni la consommation d’un téléphone. Ce prototype ne remplace pas le moteur livré.

### Reproduction MED-03 sur Android 15 émulé

Deux APK de qualification à signature éphémère, WebView 124.0.6367.219, processeur x86-64. La page de test lit un WAV synthétique mono 8 kHz de 330 s via un élément Audio. Elle utilise le pont Android du commit testé et neutralise les envois d’état « playing » pendant 260 s après le premier signal. Les autres commandes restent actives. Notifications refusées, écran mis en veille après démarrage. Contrôler le temps monotone depuis « playing », la position du média toutes les dix secondes et les événements de la commande native et du lecteur. Vérifier la veille et le service par `dumpsys power` et `dumpsys activity services`.

| Code | Résultat observé |
|---|---|
| `20e72f0` | Commande native à 240 249 ms, pause du lecteur à 240 310 ms, position 234 s. Service média disparu. |
| `8e0c05f` | Progression à 240, 260 puis 310 s sans pause. Service média actif écran éteint après l’échéance. Arrêt forcé en fin de mesure. |

Avec les signaux normaux à `8e0c05f`, le lecteur a atteint 260 s écran éteint. Après `cmd media_session dispatch pause`, la commande a été reçue à 266 140 ms, suivie de la pause à 266 144 ms. La position était encore de 265 s lors de l’arrêt volontaire à 286 341 ms. Avant la fermeture forcée du processus, aucun service de lecture, verrou de veille GUUU ou session média ne subsistait dans les relevés. La notification et les transferts concurrents restent à contrôler séparément.

La commande précède la pause de 61 ms dans le scénario de référence. Une seule exécution par version. L’émulateur sans sortie sonore permet de vérifier la progression du lecteur. Il ne prouve ni le son audible ni la cause sur téléphone. Aucun compte réel, média S3 ou transfert simultané dans ce test. Sous Linux à `291068b`, `python3 tests/native/fullscreen.py` a retrouvé l’image et les sous-titres WebKitGTK en plein écran 1440 × 960, puis mesuré zéro pixel de sous-titres après désactivation et le retour en 1120 × 760.

## Comptes et autonomie

À `f79c4b4`, 23 tests Node et neuf parcours Chromium passent. Le trousseau simulé ne reçoit rien avant validation et décision. Échap ou refus conserve seulement le profil chiffré. La fermeture du parent efface les brouillons secrets hors opération active. La migration vérifie avant écriture si le même emplacement et préfixe sont ouverts dans l’instance, y compris avec des clés différentes et après l’inspection. Verrouiller aussi les autres fenêtres et appareils, et vérifier les alias du stockage.

À `a786c68`, sur Chromium avec S3 et pont Windows simulés, création sur le port 31621 puis réouverture sur 31622 avec le seul mot de passe, sans import. Un mauvais mot de passe a été rejeté avant toute nouvelle requête S3. Le scénario vérifie le retrait du fragment et l’absence de stockage IndexedDB. Le lanceur compilé pour x86_64-pc-windows-gnu avec Rust 1.100.1 et MinGW 16.2.1 importe CryptProtectData et CryptUnprotectData. Le test ne lance pas Edge ni le chiffrement [DPAPI utilisateur](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata). Vérifier sur Windows le changement d’utilisateur, le refus du stockage et le risque de visibilité du jeton dans les arguments du navigateur. Les transferts délégués au système et la sélection automatique du format restent à qualifier.

Sur `4429d0a`, BrowserOS Neo a exercé la création avec nom et la création par référence portable, puis le verrouillage et la déconnexion. [La politique de création](portable/tests/creation-policy.mjs) interdit une écriture après refus de liste, erreur réseau ou annulation. Deux créations sans nom lancées simultanément peuvent chacune voir un espace vide et créer deux préfixes différents. Les écritures conditionnelles par objet ne fournissent pas de transaction entre ces deux préfixes. Terminer une seule création et utiliser sa référence sur le deuxième appareil.

## Ouverture et synchronisation

À `dd42efc`, le parcours courant ne demande plus de politique d’index. Le client relit le journal quand il ne peut pas démontrer l’uniformité des droits, ce qui concerne tous les fournisseurs réels actuels. Le banc de référence compare la vue et la corbeille du propriétaire, sans trafic S3 réel. Voir les [mesures après restriction](PERFORMANCE_DRIVE.md#contrôle-après-restriction-des-droits-sur-lindex). Refaire les scénarios avec retrait de droits sur le stockage dédié, quota épuisé et cache endommagé.

Sur `5bdfb1a`, vingt démarrages indépendants de Chromium 160.0.8195.19 sur Linux, espace v1 sans index, [benchmark-login.mjs](portable/tests/benchmark-login.mjs) instrumenté, 50 dossiers de dix films logiques de 4 Go, délai simulé de 100 ms par requête. Lecture audio d’endurance en parallèle. Le p95 est le dix-neuvième temps trié.

| Repère | Médiane (ms) | p95 (ms) |
|---|---:|---:|
| Fin de navigation initiale du navigateur | 128,5 | 148 |
| Soumission → première ligne visible dans le DOM | 2 304,5 | 2 323 |
| Soumission → 50 dossiers présents | 2 310 | 2 332 |
| Clic sur le premier dossier → dix entrées dans le DOM | 4 | 4 |

Par essai, 2 LIST et 551 GET, 203 266 octets de corps GET, hors réponses LIST et en-têtes, au plus 32 requêtes simultanées, aucun bloc de film lu, aucune erreur. Maximum RSS relevé par GNU time sur les lancements Node, 228 160 Kio. Cette valeur ne cumule pas la mémoire des processus Chromium. Les repères DOM ne mesurent ni la peinture à l’écran ni un fournisseur réel.

Sur `bd55d5e`, [entry-window-browser.mjs](portable/tests/entry-window-browser.mjs) avec `--measure`, Chromium 1280 × 800, 300 éléments, 150 par page et 20 allers-retours. Les commandes de dix lignes sont montées pour 674 nœuds. Médiane et p95 de 6,55 et 11,1 ms dans le DOM, 33,35 et 33,7 ms après deux trames, 33,3 et 33,6 ms au retour. Sélection multipage, filtre, clavier, purge isolée et refus 403 vérifiés. Le [rapport du moteur](PERFORMANCE_DRIVE.md) détaille les 480 comparaisons séparées.

## Partage

À `de60105`, 45 tests Node et trois parcours Chromium valident la révision dès l’aperçu, l’ordre des pistes et la borne temporelle du relais simulé. Un 401 ou 403 interrompt les lectures et préchargements du fichier concerné. Le nouveau lien doit être confirmé si la sélection a changé. Les URL S3 déjà sorties de l’application gardent leurs propres limites.

À `d4f4138`, le [fichier d’accès](portable/README.md#accès-par-fichier-lien-ou-qr) et le QR transportent le même droit que le lien. Le fichier est transmissible. Conserver la phrase séparément. La vérification locale de l’archive ZIP a retrouvé les 70 ressources attendues, y compris les modules de diagnostic et d’accès. Les permissions réelles, les dossiers évolutifs et les appareils physiques restent à qualifier.

Sur `5bdfb1a`, l’interface et le moteur refusent les nouvelles invitations durables à un compte faute de preuve d’isolation effective. La commande du bureau échoue avant accès au stockage. [Les tests de délégation](portable/tests/delegation.mjs) distinguent cette interdiction de la lecture des anciennes invitations. Une sélection temporaire ne donne aucune identité générale au destinataire. Une adresse stable sur relais facultatif peut renouveler les autorisations ciblées de lecture, limitées à sept jours par émission.

Une révocation confirmée avertit les lecteurs de la page et, si BroadcastChannel est disponible, les fenêtres à l’écoute de la même origine. Sur les autres appareils, une URL signée déjà obtenue reste potentiellement utilisable jusqu’à échéance. Le système peut terminer un téléchargement déjà délégué.

À `99339d7`, un partage direct de 60 s sur S3 simulé a transmis un MP3 de 125 s. Dans Chromium, la lecture invitée progressait encore à 54,91 s, 3 169 ms avant l’échéance. Le test a constaté l’avis d’expiration, la pause, le retrait du lecteur et le masquage de la bibliothèque 161 ms après échéance. Mesure en temps réel sur un seul passage.

## Paramètres et navigation

[Voir les cinq captures anonymisées](tests/browser/captures/README.md) de `874d3eb`. Les 35 captures du ZIP sous Chromium à échelle 2× ont chacune une empreinte vérifiée et zéro pixel de débordement horizontal mesuré. Ce contrôle ne mesure ni les chevauchements internes ni le rendu des applications natives.

Les dix rubriques de paramètres ont été ouvertes et refermées au clavier sous Chromium sur `55bf383`. À 320, 360, 390, 768, 1280 et 1920 pixels, les contrôles visibles restent dans le cadre. Le banc [Vues du client commun](tests/browser/README.md#vues-du-client-commun) couvre aussi un nom long, les thèmes, la sélection et la réduction des animations.

Sur `20e72f0`, `74447e5` et `b39320b`, le même fichier fictif « Au bord du lac.wav » de 45 secondes a servi à comparer connexion, Drive, lecteur, partage et paramètres aux six largeurs. Les 90 captures locales sont dans `target/comparaison/` sur le poste de qualification. Les deux premières versions servent de référence. Sur la troisième, le fichier et ses actions sont visibles à 320 pixels après import. Les transferts terminés sont repliés et les rubriques du Drive dépendent de la destination. Le test ne remplace ni l’essai sur appareil ni un contrôle au lecteur d’écran.

Sur l’archive extraite de `5ba9da4`, 30 captures ont servi à compléter le comparatif local. Firefox 162.0 sous Xvfb et Orca 50.3, registre AT-SPI et profil temporaires, sortie Speech Dispatcher simulée. À 150 % de zoom natif enregistré, les annonces au clavier exposent les quatre parcours d’accueil, le choix « Accès », l’adresse obligatoire, le diagnostic replié et la région facultative. Le choix de connexion se répète sur cette version.

Sur le ZIP `bd79aee` de 78 ressources, même banc et zoom natif enregistré à 200 %, parcourir l’accueil par Tab. Orca annonce une seule fois chacune des quatre actions et distingue le choix « Espace existant ». Le test exclut l’évaluation de la voix elle-même. La nouvelle comparaison locale regroupe 150 captures (cinq versions, cinq vues, six largeurs). Les 35 captures de la suite Chromium ont également été régénérées sur les sources et sur le ZIP extrait.

## Pochettes et lecture

Sur `1f5acea`, FFmpeg 8.1.4 et Mutagen 1.47.0 ont servi à fabriquer des extraits de deux secondes en MP3, FLAC, M4A, Ogg Vorbis et Opus. Le titre accentué, l’artiste, l’album et l’année ont été lus et le PNG extrait était identique à l’icône de test. Un second M4A de 4 697 249 octets avec la boîte `moov` en fin de fichier échouait avec la lecture du premier bloc. Après correction, le lecteur de métadonnées local demande 39 932 octets et retrouve le titre et le PNG. Cette mesure exclut le transport S3, qui exige l’authentification de blocs entiers.

[Parcours Chromium](portable/tests/artwork-browser.mjs) et contrôle BrowserOS Neo en lecture normale et réduite. Sur `81a1ddf`, le test WebKitGTK sous Mutter compte 3 395 pixels blancs avec les sous-titres SRT, zéro après désactivation et retrouve la taille initiale à la sortie du plein écran. À rejouer sur les clients emballés.

## Automatismes et limites

Sur `eb0b2d4`, 55 tests Node et neuf parcours Chromium ont réussi. [Le test de vérification](portable/tests/automation-browser.mjs) suspend une lecture distante sur deux fichiers simulés. L’annulation et le verrouillage n’ont entraîné aucune modification ni requête supplémentaire au retour en ligne. Une requête déjà envoyée peut néanmoins se terminer.

À `3603a9a`, le contrôle manuel prélève un bloc par fichier sur huit fichiers non vides au plus, avec un plafond de 32 Mio et 45 secondes. Le deuxième passage trouve l’altération du neuvième fichier sans écriture sur la source. La rotation reprend au début à chaque nouvelle session. Un échantillon ne prouve pas l’intégrité du reste du coffre. Une purge refusée peut être relancée dans la même session sous Chromium HTTPS. Tant qu’elle échoue, des données chiffrées peuvent rester sur disque. L’analyse après import traite au plus les 32 dernières pistes en trois secondes sans lecture distante supplémentaire. Les déclencheurs et arrêts sont décrits dans le [guide du client](portable/README.md).

## Distribution candidate

À `874d3eb`, le ZIP Web contient 78 ressources, SHA-256 `f42169537c4f232f8cdb1ad01724c409200861895435b60e895fdad7a710743a`. Rejouer [T19 sur le ZIP extrait](portable/tests/README.md) à la racine HTTPS, sous `/portable/` et sous `/drive_1/app-v2/`. Sous Chromium et S3 simulé, le worker mis à jour attend pendant la lecture et le transfert de 4 194 371 octets. L’envoi aboutit sans altération et la piste arrive au terme prévu. Le contrôleur reste identique pendant les opérations, sans fuite de plage observée. Après fermeture du dernier onglet et réouverture, le marqueur de révision confirme le changement de worker, le profil est disponible et le téléchargement est identique. La migration du profil entre origines, le fonctionnement hors connexion et la coexistence des workers passent. Revue BrowserOS Neo sur les trois chemins avec ouverture et annulation de lien.

Le [contrôle final](packaging/release.py) exige les six distributions, les sommes locales et les exécutables Windows de référence. L’APK de test renommé échoue sur le certificat, celui de RC17 sur la version et le ZIP Windows de `eb0b2d4` sur les ressources périmées. Ces refus ne démontrent pas la conformité du futur lot signé. Suivre la [procédure de diffusion](packaging/DISTRIBUTIONS.md).

Sur `6546552`, deux assemblages Linux et Web donnent le même manifeste SHA-256. Le contrôle par extraction de `packaging/verify.sh` passe. Le ZIP Windows x86-64 GNU correspond aux exécutables optimisés de référence selon `windows/verify.py`. Le prévol a examiné le Web, Windows, l’APK de test et quatre traces synthétiques. Le lancement Windows, la protection DPAPI native et la signature Android de diffusion restent à vérifier.

| Prévol local de la RC18 | SHA-256 |
|---|---|
| `guuu-0.1.0-13.fc44.x86_64.rpm` | `fe8b06d5e79189a8de1c6ca27bd4a5a1c17c2d35136b5e0a169e7570ce973a81` |
| `guuu_0.1.0-13_amd64.deb` | `4cb8acb4e471512a0fb147d45206c5996b979a0d35367ccd31ddc2ec6600d862` |
| `guuu-0.1.0-linux-x86_64.tar.gz` | `5a37305701ee377aa8dba05cc69c9731a0ee0d8d943abcb6b85da792f41eefb5` |
| `guuu-web.zip` | `f42169537c4f232f8cdb1ad01724c409200861895435b60e895fdad7a710743a` |
| `guuu-windows-x86_64.zip` | `38ed46f22df9f35a0412ce1c842252b84c1e84d7b7827f90a59ef1179983a0dc` |

L’APK de test, exclu de la diffusion, passe `android/verify.sh` avec Build Tools 36.0.0, code 18, huit permissions sans microphone, trois services et un récepteur privés. Le certificat éphémère ne permet pas de remplacer l’application officielle.

## Sauvegarde et migration

Android 15 émulé, mise à niveau sans désinstallation par `adb install -r` d’un paquet de test distinct. Deux APK instrumentés basés sur `20e72f0` et `c6ad5bd`, codes 17 et 18, utilisent le même certificat jetable. Le banc remplace la page de démarrage, crée deux profils fictifs v1 et v2 sans ouverture automatique puis relit leur contenu après mise à jour et après arrêt forcé. Les deux mots de passe erronés sont refusés à chaque passage. Le pont natif de stockage et Android Keystore sont exercés, sans accès S3. La continuité du certificat et la mise à niveau de la RC17 publique exigent l’APK de diffusion.

Sur `874d3eb`, [validate-upgrade.sh](packaging/validate-upgrade.sh) vérifie les objets Git SHA-256 locaux de RC17 et du candidat. Les deux bancs passent, y compris les sauvegardes v1/v2 de 4 194 341 octets, les invitations, liens directs et kits.

Sur stockage simulé, pour chaque format v1 et v2, exporter depuis RC17 un dossier contenant un fichier vide et un fichier de 4 194 341 octets, une liste de lecture et une position de 1,25 s. Fermer puis restaurer avec `5bdfb1a` sur un autre coffre neuf et une autre origine. Une altération du dernier octet a été refusée avant toute écriture. Après restauration de la copie intacte, verrouillage et nouvelle ouverture, comparer les SHA-256, le dossier parent, la référence de piste remappée et la position. Ces contrôles réussissent, le stockage source reste identique.

Sur `fe60051`, cinq tests réussis dans [archive.mjs](portable/tests/archive.mjs) et [migration-engine.mjs](portable/tests/migration-engine.mjs). L’interruption après le premier objet, le refus d’une cible divergente et la reprise avec comparaison des deux stockages sont couverts. Les contrôles suivants couvrent les autres points d’interruption sur stockage simulé. La réouverture physique reste à qualifier.

La [matrice de compatibilité](COMPATIBILITE.md) décrit les options de retour. Sur `26f64b6`, [backups.mjs](tests/browser/backups.mjs) restaure les deux formats depuis RC17 dans un contexte JavaScript vierge. [relaunch.mjs](portable/tests/relaunch.mjs) reproduit la reprise après interruption dans Chromium.

## Contrôles transversaux

Sur `6546552`, le 18 décembre 2026 de 16 h 59 à 17 h 07 (Paris), `bash tests/ci.sh --offline` réussit. Les comptes TAP de Node totalisent 239 tests. Les tests Rust exécutés dans cette commande se répartissent entre 54 du cœur (dont 4 de publication et 3 de partage), 74 du bureau et un test MPRIS isolé. Les scénarios Chromium, la construction Vue et les contrôles de format et Clippy passent aussi. Le double de test des captures a été corrigé après un premier échec sur `2f31490`, sans modifier le masquage des données.

Sur cette même révision, `tests/isolated.sh`, `tests/recovery.sh` et le test de préparation `isolated_seed_cli` ont réussi dans des trousseaux jetables. Les tests `private_webkit_login` et `private_webkit_fullscreen` passent sous Mutter avec Xwayland. Le banc `tests/native/fullscreen.py` confirme le retour à la taille initiale. Les trois modes de [qualification native](tests/native/README.md) sur le binaire optimisé valident la fenêtre unique du Drive, la fermeture du serveur privé, les lecteurs et la hiérarchie sur deux sessions, les dossiers bidirectionnels et le verrouillage. Le test `real_space` exige un espace de test dédié et reste exclu.

Le 18 décembre 2026, `npm audit --audit-level=low` sur ui et tests/browser n’a signalé aucune vulnérabilité. `cargo audit` 0.23.0, base du 18 décembre `d1dd20eee` actualisée en ligne, a contrôlé les trois fichiers Cargo.lock sur `db503d5`. Avertissement de maintenance pour basic-toml 0.1.10 dans le cœur et le bureau, [RUSTSEC-2026-0374](https://rustsec.org/advisories/RUSTSEC-2026-0374.html). Dépendance de compilation via i18n-config 0.4.8 et les macros de traduction de age 0.13.0. Aucun correctif disponible dans l’avis consulté.

L’APK de test `f13c446` a été reconstruit après renforcement du canal Android de sauvegarde. Huit permissions, aucun microphone, contrôle Android réussi. Le [prévol](packaging/preflight.py) a examiné les deux APK de test (`eb0b2d4` et `f13c446`), les ZIP Windows et Web de `eb0b2d4` et quatre traces synthétiques (sauvegarde, expiration, lecture Android et écoute partagée). Un faux positif qui traversait plusieurs chaînes du DEX est corrigé. La recherche de marqueurs de test et d’adresses privées ne suffit pas à exclure toute fuite.

## Couverture des exigences

Chaque ligne précise le périmètre de la preuve. « Vérifié localement » vaut pour le scénario indiqué. « Partiel » signale un contrôle manquant ou une limite connue. Les essais simulés ne prouvent pas les droits du fournisseur. Les tests cités par nom se trouvent dans [portable/tests](portable/tests/README.md). Voir aussi la [matrice de compatibilité](COMPATIBILITE.md) et les [mesures du Drive](PERFORMANCE_DRIVE.md).

| Exigence | État | Preuve ou contrôle restant |
|---|---|---|
| BASE-01 | Vérifié localement | Référence RC17 et état Git, voir le début du rapport. |
| BASE-02 | Partiel | Démarrage hors site T06, vérifier aussi le lanceur sous Windows. |
| BASE-03 | Partiel | T01, T03 et T15 sur comptes synthétiques, identités IAM dédiées manquantes. |
| BASE-04 | Partiel | Captures RC17 et mesures initiales, pas de chronométrage natif des 24 scénarios. |
| BASE-05 | Partiel | Matrice COMPATIBILITE.md, conserver les réserves par moteur. |
| BASE-06 | Partiel | T12 et T22 sur profils peuplés v1/v2, exports Windows réels à obtenir. |
| MED-01 | Partiel | T17, séparer réduction, détachement vidéo, arrière-plan et écran verrouillé sur appareils. |
| MED-02 | Vérifié localement | playback-log.mjs, chronologie locale bornée sans données privées. |
| MED-03 | Vérifié localement | Reproduction à 240 249 ms sur Android 15 émulé, voir MED-03. |
| MED-04 | Partiel | playback-cycle.mjs et T17, vérifier aussi les transitions Linux installées. |
| MED-05 | Vérifié localement | Pause explicite et commande périmée, playback-cycle.mjs et revue Neo. |
| MED-06 | Partiel | Délai WebView corrigé et comparaison Media3 sur émulateur, essai physique requis. |
| MED-07 | Partiel | Vérifier la libération du service sans signal de page sur téléphone. |
| MED-08 | Partiel | T16 et MP4 par plages, film 4K complet à qualifier. |
| MED-09 | Partiel | range-resume.mjs, dix pannes simulées par rôle, bascules radio à mesurer. |
| MED-10 | Partiel | T17, tester le PiP et son repli dans les moteurs installés. |
| MED-11 | Partiel | T17 et fermeture du lecteur, contrôler notification et verrous sur appareil. |
| PERM-01 | Partiel | T18, compléter les profils vierges Linux et Windows. |
| PERM-02 | Vérifié localement | T18 et privacy-browser.mjs, lecture sans demande audio. |
| PERM-03 | Partiel | Politique de passerelle et ZIP autonome T18, contrôler les en-têtes de chaque hébergeur. |
| PERM-04 | Partiel | android/verify.sh et T18, dernier APK signé à vérifier. |
| AUTH-01 | Partiel | T01 et T21, vérifier les formulaires installés. |
| AUTH-02 | Vérifié localement | T01 et discovery.mjs sur appareil simulé sans profil. |
| AUTH-03 | Partiel | T01, proposition locale AWS et IDrive, accord puis connexion distincte. Les services exclusivement par chemin restent incompatibles. |
| AUTH-04 | Vérifié localement | creation-policy.mjs et discovery.mjs, création et recherche séparées. |
| AUTH-05 | Vérifié localement | T01 et T12, création et activation sur parcours distincts. |
| AUTH-06 | Partiel | T21 et settings-secrets.mjs, rubriques vidées à la fermeture. Vérifier les gestionnaires natifs. |
| AUTH-07 | Partiel | T01 et T12, récupération dépendante des moyens conservés. |
| AUTH-08 | Vérifié localement | T02, coffre validé avant décision, profil seul après refus et sauvegarde unique après accord. |
| AUTH-09 | Partiel | T04, Keystore émulé et trousseau Linux isolé, DPAPI réel à qualifier. |
| AUTH-10 | Partiel | T03, vérifier chaque action sur les installations. |
| AUTH-11 | Partiel | T03 et T23, confirmer les copies déléguées en cours. |
| AUTH-12 | Partiel | T05, rotation de clés sur fournisseur réel à tester. |
| AUTH-13 | Partiel | T04, pont Windows simulé sur deux ports, DPAPI réel manquant. |
| AUTH-14 | Vérifié localement | T04 et T19, refus de stockage et transfert entre origines sur Chromium. |
| AUTH-15 | Partiel | T12 et T22, vérifier les exports de profils natifs. |
| AUTH-16 | Partiel | T06, examiner chaque application installée sans site ni relais. |
| FAST-01 | Vérifié localement | T07, suppression du choix manuel dans le parcours courant. |
| FAST-02 | Vérifié localement | T09 et journal-index.mjs, relecture en l’absence de preuve de droits uniformes. |
| FAST-03 | Partiel | T09, index global refusé, espaces IAM réels non qualifiés. |
| FAST-04 | Vérifié localement | T07, journal-index.mjs et journal-anchor.mjs, altération et rattachement. |
| FAST-05 | Partiel | T08, génération candidate en simulation, publication fournisseur à qualifier. |
| FAST-06 | Partiel | T08 et T23, mesurer les écritures après import groupé sur stockage réel. |
| FAST-07 | Partiel | T07 et entry-window-browser.mjs, 300 entrées et vingt navigations. |
| FAST-08 | Partiel | T03 et T09, refus de stockage et quotas à exercer par plateforme. |
| FAST-09 | Partiel | T08 et T09, coupures simulées et réconciliation, retrait distant à confirmer. |
| FAST-10 | Vérifié localement | T07 à T09, 480 comparaisons moteur sans divergence sur les jeux testés. |
| FAST-11 | Partiel | PERFORMANCE_DRIVE.md, temps locaux et requêtes, compléter les mesures distantes. |
| FAST-12 | Partiel | Vingt démarrages v1 et vingt navigations, étendre aux volumes et réseaux cibles. |
| SHARE-01 | Vérifié localement | T10, nouvel accord requis après modification de la sélection ou de la playlist. |
| SHARE-02 | Vérifié localement | T13, échéance minimale du relais et des URL signées, anciens relais compatibles. |
| SHARE-03 | Partiel | T10 et T15, vérifier dépôt et modification avec droits réels. |
| SHARE-04 | Vérifié localement | T13 et links.mjs, refus de phrase incorrecte. |
| SHARE-05 | Vérifié localement | T10, même accès transmis par lien, fichier ou QR. |
| SHARE-06 | Partiel | T10 et T18, vérifier le scan et les associations système. |
| SHARE-07 | Partiel | T12, prévisualisation des accès historiques et limites de confiance. |
| SHARE-08 | Partiel | T10 et T13, vérifier les historiques après changement de profil. |
| SHARE-09 | Vérifié localement | access-file.mjs et T12, conteneur versionné. |
| SHARE-10 | Vérifié localement | access-file.mjs, limites et rejet des entrées invalides. |
| SHARE-11 | Vérifié localement | T12, anciens formats et kits RC17 sur fixtures locales. |
| SHARE-12 | Partiel | T10 et T19, associations HTTPS natives non qualifiées. |
| SHARE-13 | Vérifié localement | T18 et prévol Web, scripts locaux et absence de marqueurs sensibles. |
| SHARE-14 | Partiel | T06 et T10, collage direct à vérifier sur tous les lanceurs. |
| SHARE-15 | Vérifié localement | T10, QR local et repli pour contenu trop long. |
| SHARE-16 | Partiel | T10 et T13, requêtes présignées simulées, fournisseur à vérifier. |
| SHARE-17 | Partiel | T11 et T15, délégation refusée sans preuve d’isolation. |
| SHARE-18 | Partiel | T11, vérifier aussi l’ajout pendant la confirmation de l’aperçu. |
| SHARE-19 | Partiel | T13 et T15, limites des copies et des signatures déjà émises. |
| SHARE-20 | Partiel | T06 et direct-pairing-browser.mjs, tester le fournisseur sans relais. |
| SHARE-21 | Vérifié localement | T06, T10 et relay-browser.mjs, relais facultatif. |
| SHARE-22 | Vérifié localement | T14, deux remises concurrentes, une seule réussit. |
| SHARE-23 | Partiel | direct-sharing.mjs, nettoyage conditionnel, politique réelle à confirmer. |
| UX-01 | Vérifié localement | T21, dix rubriques ouvertes et refermées au clavier. |
| UX-02 | Partiel | T03 et T24, vérifier la portée locale des informations d’appareil. |
| UX-03 | Partiel | T20 et T24, poursuivre les contrôles des fonctions avancées installées. |
| UX-04 | Partiel | T24, vocabulaire comparé sur Web, autres moteurs à vérifier. |
| UX-05 | Partiel | T04, T13 et T23, confirmer les messages de récupération en situation réelle. |
| UX-06 | Partiel | T12 et T20, tester les trois moyens de récupération sur appareil vierge. |
| UX-07 | Partiel | T23 et automation-browser.mjs, vérifier l’arrêt des tâches natives. |
| UI-01 | Partiel | T24, cinq vues communes, parité des lanceurs à vérifier. |
| UI-02 | Partiel | T21 et T24, navigation sur six largeurs, retour Android à confirmer. |
| UI-03 | Partiel | T21, thèmes et styles communs à contrôler sur les clients emballés. |
| UI-04 | Partiel | T21, compléter le contrôle des états hors ligne et d’erreur. |
| UI-05 | Partiel | T21, six largeurs, Orca et zoom Firefox, lecteur d’écran mobile manquant. |
| UI-06 | Partiel | T24, captures de référence et ZIP, rendus natifs manquants. |
| DIST-01 | Vérifié localement | T19 et packaging/web.sh, un seul ZIP public prévu pour la RC18. |
| DIST-02 | Vérifié localement | T19, racine et deux sous-chemins HTTPS, manifeste et navigation. |
| DIST-03 | Partiel | T06 et T19, CORS réels du fournisseur à vérifier. |
| DIST-04 | Vérifié localement | T19, attente puis activation après fermeture, profil et contenu préservés. |
| DIST-05 | Partiel | Six distributions prévues, étude AppImage et MSIX dans packaging/README.md. |
| DIST-06 | Partiel | Contrôles de rejet réussis, tester un lot complet signé et la mise à niveau. |
| DIST-07 | Vérifié localement | T12 et T19, routes historiques et profil transféré entre origines sur Chromium. |
| ART-01 | Vérifié localement | audio-tags.mjs et six extraits, choix documenté dans portable/tests/README.md. |
| ART-02 | Vérifié localement | T16, images intégrées vérifiées sur les formats du banc. |
| ART-03 | Vérifié localement | artwork.mjs et T16, repli en l’absence de pochette valide. |
| ART-04 | Vérifié localement | T16, lecture bornée y compris pour un atome moov distant. |
| ART-05 | Vérifié localement | artwork-browser.mjs et T16, métadonnées et repli en lecture. |
| ART-06 | Partiel | T16, lecteur réduit testé, intégration système à qualifier. |
| ART-07 | Partiel | T03 et T16, nouvelle purge après refus sur Chromium HTTPS, confirmer sur appareils. |
| ART-08 | Partiel | T16, pistes et sous-titres WebKitGTK, vérifier les clients emballés. |
| AUTO-01 | Vérifié localement | reconnect.mjs, arrêt de la requête active et des suivantes. |
| AUTO-02 | Partiel | T23, relance Chromium, compléter les transferts natifs compatibles. |
| AUTO-03 | Vérifié localement | T16, analyse bornée après import et média défectueux. |
| AUTO-04 | Partiel | T16, choix manuel et repli, persistance à vérifier après relance native. |
| AUTO-05 | Partiel | T04 et artwork.mjs, tester quotas et purge sur appareils. |
| AUTO-06 | Vérifié localement | integrity.mjs, tâche de fond bornée sur demande, anomalie signalée sans écriture. |
| AUTO-07 | Différé P2 | Jalon 100c, suggestions de doublons après validation de l’isolation des comptes. |
| AUTO-08 | Différé P2 | Jalon 100c, planification après restauration sur compte de test dédié. |
| AUTO-09 | Différé P2 | Jalon 100c, notification après validation de la politique de distribution. |
| AUTO-10 | Différé P2 | Jalon 100c, préchargement après mesure du réseau, de la batterie et du stockage. |
| AUTO-11 | Partiel | T23, priorités et annulation sous charge native à mesurer. |
| AUTO-12 | Partiel | Guide portable et T23, vérifier les déclencheurs et arrêts sur chaque plateforme. |
| MIG-01 | Partiel | COMPATIBILITE.md, T12 et T22, compléter les profils natifs. |
| MIG-02 | Partiel | T20, refus avant écriture pour destination ouverte dans la même instance. Autres appareils non détectés. |
| MIG-03 | Partiel | T07 et T20, vérifier les replis indépendants sur les clients installés. |
| MIG-04 | Partiel | T03 et T23, changement de profil pendant transfert natif à qualifier. |
| SEC-01 | Partiel | Prévol des traces, captures et archives, rejouer sur les fichiers finaux. |
| SEC-02 | Partiel | T09, T15 et T20, altération simulée, compléter les parcours installés. |
| SEC-03 | Partiel | T15, identités IAM dédiées et audit fournisseur requis. |
| SEC-04 | Partiel | Audits npm et Rust, notices et permissions, contrôle final des paquets requis. |
| SEC-05 | Partiel | T20, restauration et comparaison locales, confirmer sur appareil vierge indépendant. |
| FIN-01 | Partiel | Matrice par identifiant et jalon 100c, actualiser après les derniers essais. |
| FIN-02 | Partiel | T06 et T19, autonomie des clients installés à confirmer. |
| FIN-03 | Partiel | T01 à T05 et T22, mise à niveau et trousseaux natifs à qualifier. |
| FIN-04 | Partiel | T07 à T09, aucune divergence simulée, vérifier les droits fournisseur. |
| FIN-05 | Partiel | T10 à T15, compléter les essais de partage réel. |
| FIN-06 | Partiel | T16 à T18, mesures longues et permissions finales à consolider. |
| FIN-07 | Partiel | T01 à T24, joindre les captures et expliciter les plateformes manquantes. |

## Parcours et résultats

| ID | Procédure | Attendu | État vérifié |
|---|---|---|---|
| T01 | Installer sur profil vierge, créer puis rouvrir le coffre | Parcours simple, aucune question sur le journal ou sa version | Partiel. Création et réouverture v1/v2 sous Chromium, paquets natifs à qualifier. |
| T02 | Essayer les trois politiques de mémorisation, fermer puis relancer deux fois | Comportement conforme à chaque choix | Partiel. Chromium sur bb4ffa6, trousseau simulé, deux redémarrages complets par politique. Aucune mémorisation, profil manuel et ouverture automatique conformes. Restent les trousseaux natifs. |
| T03 | Verrouiller, déconnecter, oublier A puis ouvrir B | Aucune réouverture involontaire, aucun contenu croisé | Partiel. Même banc, verrouillage maintenu au redémarrage, mot de passe retiré à la déconnexion, profil oublié, aucun nom ni fichier de A dans B. À répéter sur appareils. |
| T04 | Invalider le trousseau, refuser le stockage navigateur, changer le port Windows | Solution manuelle sûre et conservation des profils valides | Partiel. Changement de port simulé, refus et invalidation natifs à qualifier. |
| T05 | Changer les autorisations S3 puis reconnecter le même coffre | Aucun coffre dupliqué, aucune perte de données | Partiel. [policies-browser.mjs](portable/tests/policies-browser.mjs) vérifie sur bb4ffa6 le refus distant, le refus local, le remplacement sans doublon et la réouverture. journal-index.mjs ignore l’index antérieur. Reste la modification IAM réelle avec reconnexion au profil. |
| T06 | Bloquer site GUUU et relais depuis une application installée | Drive, lecture, import direct et partage temporaire opérationnels | Partiel. Connexion affichée dans l’APK RC17 sans réseau. Fonctionnement S3 à contrôler. |
| T07 | Ouvrir à froid, à chaud, avec index absent, ancien ou endommagé | Données correctes, aucun choix de mode lent | Partiel. 480 contrôles sur deux révisions, stockage simulé et droits uniformes fictifs. |
| T08 | Écrire simultanément sur deux appareils, couper une publication, reprendre | Aucun événement perdu ou appliqué deux fois | Partiel. 1c29302, deux sessions simulées par format v1 et v2, dix paires de créations simultanées, index à 20, ajout puis panne avant publication du manifeste. Réouverture à 21, republication et égalité avec la lecture intégrale. À reproduire sur appareils. |
| T09 | Retirer un droit puis ouvrir depuis un cache et un index antérieurs | Aucune nouvelle exposition par une copie locale ou distante devenue inadmissible | Partiel. journal-index.mjs refuse GET et LIST simulés malgré l’index antérieur. Après refus LIST à l’actualisation, session verrouillée et entrées vidées. Restent cache persistant et retrait IAM réel. |
| T10 | Partager un fichier, un dossier et une sélection par lien, fichier puis QR | Même portée et même durée dans les trois cas | Réussi sur Chromium et S3 simulé, 5bdfb1a. Même URL et portée pour un fichier, un dossier et une sélection de deux fichiers. |
| T11 | Ajouter un fichier après partage figé, répéter sur dossier évolutif autorisé | Seul le mode évolutif expose l’ajout prévu | Partiel. Nouvel élément absent de la sélection figée. Mode évolutif non qualifié. |
| T12 | Importer une ancienne invitation et un kit, tester un format invalide | Compatibilité conservée, refus clair sans altération de session | Partiel. RC17 ↔ 81a1ddf, kits et invitations v1/v2 décodés dans les deux sens. Lecteur ouvert sur le dossier attendu. Kit tronqué, invitation altérée et type incorrect refusés. Vue et objets simulés inchangés. Reste le diagnostic dans l’interface. |
| T13 | Ouvrir un lien expiré, révoqué ou protégé par une phrase incorrecte | Refus conforme à la garantie réelle, limites indiquées | Partiel. direct-sharing.mjs v1/v2 refuse après révocation et bloque le GET à échéance. Sur 1c29302, Chromium affiche « Phrase incorrecte ou lien invalide » sans téléchargement. Révocation locale des sessions averties testée. Reste le fournisseur réel. |
| T14 | Retirer deux fois en parallèle un kit à usage unique | Une seule remise réussie | Test passerelle test_confirm_once, une remise 200 et un refus 404. |
| T15 | Vérifier les accès voisins avec un invité et une boîte de dépôt | Aucun droit supplémentaire par accès direct au stockage | Partiel. 21 tests locaux de droits, invitations et remise. La politique de dépôt autorise la relecture dans la boîte dédiée. Les nouvelles délégations non vérifiées sont refusées. L’isolation IAM chez le fournisseur reste à contrôler. |
| T16 | Lire des morceaux avec et sans illustration, changer rapidement de piste | Image correcte, lecture immédiate, aucune fuite de pochette privée | Chromium réussi. Pochette 256 × 256 visible après réduction, disparition au changement de piste sans image, aucune lecture privée. Contrôles natifs à qualifier. |
| T17 | Réduire, restaurer, détacher, changer d’application, verrouiller l’écran | Aucune pause involontaire dans les modes pris en charge | Partiel. Réduction et restauration automatisées dans Chromium. Voir les limites de durée ci-dessus. |
| T18 | Installer sur profils vierges, lire, diffuser et scanner un QR | Aucune demande micro, refus caméra contournable par collage | Partiel. RC17 et APK de test sans microphone. Lecture et collage de lien dans Chromium avec micro, notifications et caméra refusés, sur sources et ZIP. Diffusion et QR à vérifier sur appareil. |
| T19 | Déployer le même ZIP à la racine puis en sous-dossier, installer la PWA et la mettre à jour | Liens, assets, workers et navigation opérationnels | Partiel. ZIP extrait sur trois chemins HTTPS, worker en attente pendant lecture et envoi simultanés réussis. Installation depuis le menu système à qualifier. |
| T20 | Restaurer une sauvegarde et simuler une migration interrompue | Intégrité vérifiée et retour à un état utilisable | Partiel. Restauration Linux isolée et RC17 v1/v2 simulées réussies. Interruption après le premier objet, reprise et comparaison réussies. Voir Sauvegarde et migration. |
| T21 | Naviguer au clavier et sur téléphone avec zoom, thème sombre et noms longs | Actions accessibles, texte lisible, focus conservé | Partiel. 1c29302, 35 captures Chromium, six largeurs, paysage, sombre, noms longs, clavier et zoom CSS à 200 %. Orca et zoom natif 200 % sur l’accueil Firefox. Restent téléphone et retour Android. |
| T22 | Mettre à jour la RC17 avec profils et partages existants | Aucun besoin de supprimer l’installation ni de recréer le compte | Partiel. Profils Android instrumentés, voir Sauvegarde et migration. Partages directs RC17 ↔ fe936f6. Sur v1 et v2, RC17 → bb4ffa6 → RC17 → bb4ffa6, six téléchargements identiques sans écriture à la réouverture. |
| T23 | Couper la connexion pendant un transfert puis relancer | Reprise compatible sans corruption ou indication explicite de la limite | Partiel. transfers.mjs interrompt après un bloc, verrouille, rouvre, rejette source et bloc altérés, reprend puis compare chaque octet exporté. Sur bb4ffa6, Chromium persistant, S3 simulé, erreur internetdisconnected au PUT du deuxième bloc puis fermeture et relance du navigateur. Même fichier et date, trois PUT réussis distincts, une entrée, les 8 388 645 octets déchiffrés correspondent. Reste la coupure sur appareil. |
| T24 | Comparer les cinq vues principales sur les versions emballées | Même vocabulaire et fonctionnalités communes, écarts documentés | Partiel. Cinq écrans Web aux six largeurs sur ZIP extrait. Comparaison des paquets natifs à faire. |

## Après RC20 · MKV et grands journaux

Sur un MKV de 20 secondes en H.264/AAC 1920 × 1080 de 39 Mio, Chromium termine sans attente après démarrage avec un délai simulé de 800 puis 2 700 ms par bloc. WebKitGTK sous Mutter atteint 19,08 s avec 800 ms par bloc et une seule attente à zéro. Essais ponctuels sur données synthétiques. Les tests reproductibles de prélecture, partage, reprise et annulation sont dans portable/tests/remux-flow.mjs.

Avec 4 748 événements et 50 ms de délai par GET simulé, le temps du journal Web seul passe de 7,73 s à 3,97 s en exécution isolée. Avec le plafond Linux simulé, 5,21 s. Une exécution Web en parallèle avec les autres tests a pris 5,23 s. Lancer `node --test portable/tests/large-opening.mjs`. Aucun gain garanti sur un serveur qui limite le parallélisme. Chaque réouverture vérifie toujours les droits sur chaque événement.

## RC22 · Durée MKV sous WebKitGTK

Sur un témoin H.264 à 23,976 images/s avec piste AC3 5.1 à 48 kHz, la durée annoncée de 90,007 s atteignait 21 254,982 s et le lecteur s’arrêtait à 5,05 s. Le tampon audio contenait 18 plages disjointes. Le moteur répétait la durée du lot PCM (5 secondes) sur chaque paquet Opus de 20 ms. Le correctif recalcule les positions à partir du nombre d’échantillons encodés en conservant le premier horodatage. Le même fichier a atteint sa fin à 90,006 s, avec une seule plage audio et aucune attente après démarrage. Mesure sur un fichier synthétique, sans accès au stockage de l’utilisateur.

Pour vérifier les variations de durée et le déplacement, lancer `node --test portable/tests/remux-flow.mjs` et `python3 -B tests/native/webkit_media.py --mutter`. La variante MKV avec AC3 est générée par `portable/tests/remux-browser.mjs --webkit-sample --ac3`.

## Audit Web et transferts RC27, 20 décembre 2026

Base `2ab2396`, code Web de test `14f1fb0`. La version de travail n’est pas publiée. Reconstruire avec `python3 packaging/static-zip.py CHEMIN_NEUF.zip`. Le diagnostic affiche la génération des modules distribués. Le ZIP local contient 87 ressources vérifiées en HTTP local avec `packaging/verify-served.py`. Les 85 requêtes de comparaison du lot **publié** RC27 vers https://guuu.fr/portable/ ont expiré. Aucun écart de contenu public établi.

**Preuves locales.** 309 tests Node réussis sur les suites utilisant node:test et le prototype Cast, puis 45 réussites ciblées après ajustements. Bureau Rust, 79 réussites et six essais isolés ignorés (D-Bus, GTK, récupération). Trois simulations Python du pont et douze tests de packaging réussis. BrowserOS Neo a exécuté directement les modules de file et de dialogue sur la prévisualisation sans pont. Voir les [scénarios reproductibles](portable/tests/README.md). Playwright Chromium vérifie la relance du sélecteur, dix ajouts pendant un PUT, la recherche, les homonymes et le diagnostic. Le scénario moteur contrôle les octets du ZIP de 1 Mio, de la lecture indépendante et des dix fichiers de 1 Mio exportés pendant la pause. La migration HTTPS d’un profil vers une origine sans repère exige une sauvegarde et un accord explicite. Le candidat reste temporaire.

**Revue complémentaire.** Les tests security, migration-engine, journal-anchor et vault couvrent sur données synthétiques les droits v1/v2, les reprises, la concurrence et une sauvegarde sur disque de 5 001 entrées. Les quatre SHA-256 de la publication RC27 concordent localement. RPM indique les condensats sans signature vérifiée, le DEB n’a pas de signature embarquée. Le contrôle Linux attend désormais la révision 25. Le contrôle à six livrables release.py reste historique RC22. Aucun nouveau paquet signé. Les onze dépendances directes UI installées correspondent au manifeste (npm ls --depth=0). Cet inventaire ne qualifie ni les dépendances transitives ni leur sécurité.

**Recette ouverte.** Employer des données jetables et préserver une copie indépendante avant restauration. Valider les politiques IAM par profil sur un bucket de qualification vierge, la restauration complète et les écritures concurrentes depuis deux appareils. Sur Pixel 8 Pro, répéter Chrome puis PWA, fournisseur distant et annulation Android, double pause et annulation, coupure, verrouillage et reprise sans écrasement. Mesurer mémoire, réseau et latence du lecteur. Sur chaque TV consigner modèle, protocole, navigateur, version, mode, source et position distante pour MP4 H.264/AAC puis format incompatible. Tester refus, saut, arrêt, perte réseau et expiration. Pour [Cast Web](web/cast/README.md), qualifier d’abord un média de démonstration HTTPS et le cadre tiers. Les essais simulés ne prouvent ni l’association physique ni le décodage. La diffusion reste expérimentale.

## Streaming après RC27 · 20 décembre 2026

Le code `ef0a5ab` remplace le transfert intégral et le délai fixe du prototype. Le lecteur du Drive WebKit et le récepteur Cast demandent au plus 256 Kio par lecture. Le coffre authentifie ses blocs de 4 Mio. Le cache de diffusion côté coffre conserve un bloc, hors tampons du lecteur. Sur Fedora, fermer le lecteur ou verrouiller révoque le relais. Sur Web, garder le panneau ouvert.

- `node --test web/cast/test.mjs portable/tests/{cast,viewer-container,playback-cycle}.mjs` donne 14 réussites. Dans Chromium, un MP4 H.264/AAC de 45 secondes contient une zone vide virtuelle de 5 Gio avant l’index. Le test lit les images, suspend et reprend après un saut à 36 secondes avec un canal Cast simulé. Le test du coordinateur avance l’horloge de trois heures.
- `node portable/tests/cast-range-browser.mjs` vérifie les plages et le verrouillage sur un média virtuel de 8 Gio. Le test Rust du relais effectue un GET au-delà de 5 Gio. Suite bureau de l’intégration, 80 réussites et six essais isolés ignorés. Python, quatre tests dont l’API PyChromecast 13.1. BrowserOS Neo a ouvert et fermé le panneau sans pont.
- La construction optimisée du RPM x86_64 Fedora 44 révision 26 est validée par `packaging/verify.sh`, tout comme les 88 ressources Web. Contrôle DNF local sans installation, mise à niveau de 25 vers 26 et résolution des fournisseurs de PyChromecast et aiohttp. Aucune signature de distribution ajoutée. La préparation des trois origines a été testée avec un ID fictif.
- Restent la configuration HTTPS et l’enregistrement Google, les essais TV réels sur Chrome Android, PWA et Fedora, le débit soutenu sur un long film, la mémoire côté téléphone et TV, les pertes réseau, la mise en veille, le pare-feu local et le comportement de la TV après arrêt. Le test virtuel ne transporte pas 5 Gio de vidéo. Ne pas annoncer une qualification matérielle.

## TV chiffrée · lot Linux 27 et Web du 20 décembre 2026

Ce lot remplace les parcours TV en clair décrits dans les qualifications antérieures. Code testé au commit `fd37019`. Les clients ne proposent plus de secours HTTP, DLNA ou AirPlay. Depuis le bureau Fedora, ouvrir le film MP4 du coffre S3 dans Mon Drive. Les fichiers exclusifs au profil local ne sont pas diffusables par ce chemin. Le [guide d’association](web/cast/README.md) décrit les origines, le code et les dépendances Google Cast.

**Validation locale.** Les tests Chromium utilisent les deux adaptateurs simulés, le code du récepteur, un MP4 H.264/AAC de 45 secondes et un index déplacé après 5 Gio virtuels. Ils vérifient la lecture, le saut et la fermeture. Le rejet du code n’entraîne aucune lecture du film. Le refus de la caméra permet la saisie manuelle. Les tests de canal vérifient l’ordre, l’intégrité et l’isolation des sens et des séances. Les 17 tests ciblés Node passent, ainsi que 80 tests Rust du bureau (six essais isolés ignorés), sept tests Python du pont et 13 de packaging. Le build Vue et les parcours du panneau ont été contrôlés avec Playwright et BrowserOS Neo. La compilation optimisée signale des fonctions inutilisées de l’ancien relais et de ses commandes multimédias.

**Paquets.** Le contrôle local compare les six fichiers du RPM, du DEB et de l’archive Linux au build. Les 90 ressources Web correspondent à la reconstruction. Préparation de trois origines simulées, contrôle de confidentialité Chromium et quatre parcours PWA HTTPS avec migration réussis. DNF résout la mise à niveau test de la révision 25 vers 27. Sur ce poste une transaction hors ligne était en attente, aucune installation. Les paquets de test ne sont pas signés.

**Limites.** Ni déploiement, ni identifiant Cast enregistré, ni qualification sur téléphone ou TV physique. Tester sur le LAN réel, avec Chrome Android, PWA et Fedora indépendamment, la caméra, le débit d’un film complet, les interruptions, la fermeture du coffre et les versions du récepteur. Les simulations ne prouvent pas le chemin réseau du SDK sur un appareil donné. La protection dépend de l’intégrité du client et du logiciel exécuté sur la TV. Aucune certification indépendante du protocole.
