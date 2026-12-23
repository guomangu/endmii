# Client Android GUUU

Android 9 ou ultérieur avec WebView à jour. Le [client portable](../portable/README.md) s’ouvre directement. Importer le kit chiffré ou utiliser ses propres coordonnées S3.

[Laboratoire Media3](media3-lab/README.md) · Comparaison isolée avec la lecture WebView, tests de plages chiffrées et arrêt après pause.

Sur l’origine interne de l’APK, le formulaire ne consulte jamais BarcodeDetector. Avec WebView 124 sur Android 15 AOSP, la simple détection des formats peut arrêter le processus dans le fournisseur Google Play. Utiliser la caméra externe, le collage ou un fichier compatible. Vérifier le lancement à froid et à chaud, puis après arrêt forcé. Le test Chromium `portable/tests/links-browser.mjs` refuse même la lecture de cette propriété.

## APK de qualification

Pour installer **GUUU Test** à côté de GUUU, préfixer les deux commandes ci-dessous par `GUUU_ISOLATED_TEST=1`. Le paquet `app.guuu.android.qualification` utilise ses propres données locales et une signature temporaire. Il ne revendique aucun lien Web. La connexion S3 accède au même stockage distant si vous utilisez les mêmes identifiants. Le mode isolé refuse la clé de distribution.

Depuis la racine du dépôt, utiliser Bash, Python 3, OpenSSL, zip, Git, un JDK complet avec le module jdk.compiler et keytool, Android SDK plateforme 36 et Build Tools 36.0.0. Le script utilise ANDROID_HOME ou ANDROID_SDK_ROOT et, par défaut, `$HOME/Android/Sdk`. Choisir un répertoire neuf sous un parent existant hors Git.

```bash
bash android/build.sh "$HOME/guuu-apk"
bash android/verify.sh "$HOME/guuu-apk/guuu-android-test.apk"
```

`build.sh` compile les [sources](src/README.md), réutilise l’icône du bureau et assemble le manifeste et le DEX. Une clé de test temporaire est générée hors dépôt et retirée à la fin. Chaque compilation produit une signature différente. Désinstaller la précédente version de test avant réinstallation. L’APK, son éventuelle signature v4 annexe et les sommes SHA-256 restent dans le dossier choisi. Aucun de ces fichiers ne doit être publié comme version de production.

`verify.sh` vérifie la signature, l’alignement, l’icône, le DEX et les restrictions de `AndroidManifest.xml`. Le contrôle compare chaque ressource extraite de l’APK aux fichiers HTML, JS, CSS et à la licence hash-wasm du checkout de construction. Il compare également la licence Endmii et les notices dans `assets/` octet par octet avec la sélection de [legal_files.py](../packaging/legal_files.py). Il exige la version RC57 dans la page et le manifeste. Pour `guuu-android.apk` hors test isolé, le certificat unique doit correspondre à celui de la RC17. Pour une archive renommée, utiliser `GUUU_VERIFY_RELEASE=1 bash android/verify.sh chemin.apk`. Une rotation de certificat nécessitera une mise à jour coordonnée avec les liens Android.

Sur un appareil de qualification disposant déjà de la RC17 signée avec des données synthétiques, vérifier le certificat puis utiliser `adb install -r guuu-android.apk`. Vérifier le code 57, le déverrouillage du profil existant et la lecture d’un fichier témoin avant d’accepter la mise à niveau. En cas d’échec, conserver l’installation et les données pour diagnostic. La qualification isolée avec clé éphémère ne couvre pas ce scénario.

Sur appareil, vérifier le refus d’un lien synthétique, la visibilité immédiate de l’erreur en petit écran, la rotation, les thèmes et le retour au formulaire. Une session réelle reste nécessaire pour qualifier les lecteurs et la révocation de bout en bout.

Sur émulateur Android 15 (480 × 854), la version de qualification a ouvert la bibliothèque via le domaine public, affiché le refus d’un lien synthétique invalide et révoqué une session valide avec confirmation du bureau. Les essais sur téléphone physique et la lecture multimédia mobile restent à faire.

La sauvegarde intégrale V2 passe par le sélecteur de dossier Android ou par S3. Elle évite le téléchargement Blob historique. Choisir le même dossier parent et le même nom lors de la reprise. Le fournisseur de documents doit accepter la création et le renommage, par exemple un disque local accessible en écriture. Les fichiers part-* interrompus peuvent rester sur le support.

Sur Android 15 émulé avec WebView 124, une compilation instrumentée a confirmé le déverrouillage d’un compte existant en lecture seule. Sur stockage simulé, tester un refus 403, corriger la saisie sans remplacer les autres champs, créer un compte puis se reconnecter. Recharger la page avant validation et vérifier que les deux clés et le mot de passe sont vides. Les tests de navigation doivent aussi couvrir le bouton **Tout effacer**.

Le contrôle de signature utilise la locale C.UTF-8 pour accepter les chemins accentués comme Téléchargements. Chaque build local utilise une signature temporaire différente. Android peut refuser la mise à jour sur une installation signée autrement. Tester de préférence sur un profil vierge.

Pour la qualification manuelle sur téléphone, installer l’APK de test sur un profil dédié. Contrôler le formulaire d’invitation et le thème avant connexion. Sur un compte de test autorisé, vérifier la sélection multiple, la lecture avec sous-titres, le verrouillage, puis un aller-retour V2 via le même dossier parent et un compte cible neuf. Relever les versions Android et WebView sans identifiants.

En lecture, Retour quitte d’abord le plein écran, puis ferme le lecteur pour retrouver la liste. Dans Médias, Retour revient ensuite à la vue précédente de la bibliothèque si elle est disponible. À la racine, Retour place GUUU en arrière-plan. Exécuter `node android/media-back.mjs` pour contrôler la priorité des actions dans Chromium. Revenir depuis les applications récentes. **Fermer mes coffres** termine explicitement la session. Le contenu reste protégé par FLAG_SECURE. La session en mémoire est perdue si Android détruit le processus. Voir [le parcours de validation Android](src/README.md).

## Téléchargement groupé

Dans **Sélectionner**, cocher les fichiers ou dossiers, choisir **Télécharger** puis un dossier réservé via le sélecteur système. Le [pont de dossiers](src/README.md) n’obtient aucun accès général au stockage. Le fournisseur doit prendre en charge les écritures en ajout, la synchronisation sur disque et des tailles et dates fiables. Prévoir de la place pour les fichiers en clair et jusqu’à 64 Mio temporaires par transaction. Pour reprendre, garder les données de l’application et sélectionner le même dossier et le même compte. Si la dernière écriture physique est restée incomplète ou si un fichier a changé, conserver la copie et choisir une nouvelle destination.

## Activité en arrière-plan

Sur Android 15 émulé, GUUU Test a démarré à froid. Une seconde compilation instrumentée a lu un WebM synthétique de 60 s. Avec un délai de veille de 15 s et le maintien sous alimentation désactivé, `dumpsys window` a confirmé `KEEP_SCREEN_ON` pendant plus de 19 s, sa disparition à la pause, son retour à la reprise puis sa libération à la fermeture. Le téléphone physique et le plein écran restent à qualifier.

Pendant la lecture vidéo, GUUU garde l’écran allumé en mode normal et en plein écran. Vérifier avec un délai de veille court que la pause, le retour à l’accueil Android et la lecture audio seule rétablissent la veille habituelle. [Documentation Android, cible 36](https://developer.android.com/develop/background-work/background-tasks/awake/screen-on), consultée le 17 décembre 2026.

La lecture démarrée dans GUUU utilise un service privé avec MediaSession. Les transferts lancés depuis la fenêtre visible utilisent JobScheduler en mode UIDT à partir d’Android 14 et un service dataSync sur Android 9 à 13. Autoriser les notifications sous Android 13 ou ultérieur pour accéder aux commandes dans le volet. **Tout arrêter** interrompt la lecture et les transferts. Revenir avec la notification pour retrouver le coffre. Fermer le coffre termine le travail. Aucune permission générale de stockage n’est demandée.

La WebView reste propriétaire du flux. TransferJob.java enregistre seulement un identifiant aléatoire temporaire dans JobScheduler. Le système gère la notification et le maintien du processeur pendant la tâche. Une perte de réseau autorise la replanification tant que la même session est active. Un arrêt système définitif ou quatre minutes sans signal de la page interrompent le transfert indépendamment de la lecture. La fermeture du processus exige de sélectionner à nouveau le même lot pour reprendre. Si Android refuse la planification, garder GUUU visible.

Vérifier sur appareil les notifications acceptées et refusées, les commandes multimédias, la veille, le retour, le verrouillage, la suppression de la tâche et la reconnexion. Tester Android 13 et Android 14 ou ultérieur. Contrôler que la tâche 703 disparaît après arrêt et qu’une ancienne notification ne commande pas un nouveau transfert.

Références Android consultées le 17 décembre 2026 pour la cible 36 : [UIDT depuis Android 14](https://developer.android.com/develop/background-work/background-tasks/uidt), [cycle JobService](https://developer.android.com/reference/android/app/job/JobService) et [exigence d’accès à l’état du réseau](https://developer.android.com/reference/android/app/job/JobInfo.Builder#setRequiredNetworkType(int)).

## Signature stable et liens Android

La version 0.1.0-rc57 porte le code 57. Pour produire `guuu-android.apk`, fournir ensemble `GUUU_ANDROID_KEYSTORE` (chemin absolu vers un fichier .p12 privé hors dépôt, alias guuu) et `GUUU_STORE_PASS` par environnement protégé. Ne jamais saisir le secret dans les arguments. Sans ces variables le script conserve la signature de qualification.

Seul `https://guuu.fr/s/` est déclaré en vérification automatique. L’association et le partage directs via S3 utilisent le même filtre officiel et acceptent le collage des liens personnalisés. Le compte peut choisir une interface Web et un relais indépendants. Les liens des autres sites s’ouvrent dans un navigateur ou par collage dans **Ouvrir un lien GUUU**. Voir le [filtre App Link](src/README.md). Comparer le SHA-256 du certificat affiché par `verify.sh` à celui de la [passerelle](../gateway/README.md). Après publication HTTPS de l’association et installation d’un APK signé par ce certificat, contrôler le domaine avec `adb shell pm get-app-links app.guuu.android` sur Android 12 ou ultérieur. Sans association vérifiée, le navigateur reste le repli. Utiliser uniquement des liens fictifs pour les diagnostics.

Un site personnalisé peut aussi proposer l’ouverture de l’application avec la commande fixe `guuu://open`. Android peut afficher un sélecteur d’application ou rester sur le site. Si nécessaire, ouvrir GUUU manuellement et coller le lien privé dans **Ouvrir un lien GUUU**. Cette commande sans donnée ne demande aucun accès au coffre. Le paquet de qualification isolé ne revendique aucune des deux routes.

## Lecture du journal iDrive e2

Le port privé `guuu-journal` accepte uniquement les lectures HTTPS signées des événements individuels. Il ne reçoit aucune clé secrète. Vérifier les refus hors ligne depuis la racine avec un JDK 17 ou supérieur.

```sh
mkdir -p target/journal-test
javac -d target/journal-test android/src/JournalPolicy.java android/JournalPolicyTest.java
java -cp target/journal-test app.guuu.android.JournalPolicyTest
```

Les profils locaux utilisent le [pont Profiles](src/README.md) et Android Keystore. Tester sur un appareil dédié le bouton **Fermer mes coffres** immédiatement après une modification, la réouverture et l’oubli. Si le dernier repère du journal ne peut pas être confirmé sous 2,5 secondes, un avertissement apparaît et la fermeture continue. Le mot de passe reste requis.

## Référence RC17 et contrôles du lecteur

L’équipe QA a contrôlé l’APK RC17 avec SHA256SUMS et `android/verify.sh` sur un émulateur vierge Android 15 API 35 x86_64, WebView 124.0.6367.219. Avec `am start -W`, le démarrage à froid a pris 1 937 ms, puis 754 ms après `svc wifi disable`, `svc data disable` et `am force-stop`. UIAutomator a retrouvé « Ouvrir mon Drive » hors ligne. Conserver FLAG_SECURE qui empêche la capture. La commande `cmd appops get app.guuu.android RECORD_AUDIO` a indiqué `ignore`. Aucun dialogue micro au lancement. Ces observations ne couvrent ni la lecture ni un téléphone physique.

Depuis la racine, contrôler le délai simulé et les commandes périmées avec un JDK et Node 22.

```bash
mkdir -p target/lease
java -m jdk.compiler/com.sun.tools.javac.Main -d target/lease android/src/PlaybackLease.java android/PlaybackLeaseTest.java
java -cp target/lease app.guuu.android.PlaybackLeaseTest
node android/playback-port.mjs
```

Le test simule cinq minutes de retard, la pause volontaire, la disparition du son et les signaux réguliers. Il ne mesure pas la sortie sonore. La WebView reste le seul moteur. Une suspension dépassant six minutes reste à qualifier avant d’envisager une migration vers Media3. Sur appareil, comparer lecture continue, pause et perte de signaux, puis vérifier par dumpsys la disparition du service média, de sa notification et du verrou GUUU:playback après arrêt, avec un transfert simultané.
