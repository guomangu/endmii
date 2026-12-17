# Client Android GUUU

Android 9 ou ultérieur avec WebView à jour. Le [client portable](../portable/README.md) s’ouvre directement. Importer le kit chiffré ou utiliser ses propres coordonnées S3.

## APK de qualification

Depuis la racine du dépôt, utiliser Bash, OpenSSL, zip, Git, un JDK complet avec le module jdk.compiler et keytool, Android SDK plateforme 36 et Build Tools 36.0.0. Le script utilise ANDROID_HOME ou ANDROID_SDK_ROOT et, par défaut, `$HOME/Android/Sdk`. Choisir un répertoire neuf sous un parent existant hors Git.

```bash
bash android/build.sh "$HOME/guuu-apk"
bash android/verify.sh "$HOME/guuu-apk/guuu-android-test.apk"
```

`build.sh` compile les [sources](src/README.md), réutilise l’icône du bureau et assemble le manifeste et le DEX. Une clé de test temporaire est générée hors dépôt et retirée à la fin. Chaque compilation produit une signature différente. Désinstaller la précédente version de test avant réinstallation. L’APK, son éventuelle signature v4 annexe et les sommes SHA-256 restent dans le dossier choisi. Aucun de ces fichiers ne doit être publié comme version de production.

`verify.sh` vérifie la signature, l’alignement, l’icône, le DEX et les restrictions de `AndroidManifest.xml`. Sur appareil, vérifier le refus d’un lien synthétique, la visibilité immédiate de l’erreur en petit écran, la rotation, les thèmes et le retour au formulaire. Une session réelle reste nécessaire pour qualifier les lecteurs et la révocation de bout en bout.

Sur émulateur Android 15 (480 × 854), la version de qualification a ouvert la bibliothèque via le domaine public, affiché le refus d’un lien synthétique invalide et révoqué une session valide avec confirmation du bureau. Les essais sur téléphone physique et la lecture multimédia mobile restent à faire.

La sauvegarde intégrale V2 passe par le sélecteur de dossier Android ou par S3. Elle évite le téléchargement Blob historique. Choisir le même dossier parent et le même nom lors de la reprise. Le fournisseur de documents doit accepter la création et le renommage, par exemple un disque local accessible en écriture. Les fichiers part-* interrompus peuvent rester sur le support.

Le contrôle de signature utilise la locale C.UTF-8 pour accepter les chemins accentués comme Téléchargements. Chaque build local utilise une signature temporaire différente. Android peut refuser la mise à jour sur une installation signée autrement. Tester de préférence sur un profil vierge.

Pour la qualification manuelle sur téléphone, installer l’APK de test sur un profil dédié. Contrôler le formulaire d’invitation et le thème avant connexion. Sur un compte de test autorisé, vérifier la sélection multiple, la lecture avec sous-titres, le verrouillage, puis un aller-retour V2 via le même dossier parent et un compte cible neuf. Relever les versions Android et WebView sans identifiants.

En lecture, Retour quitte d’abord le plein écran, puis ferme le lecteur pour retrouver la liste. En dehors du lecteur, Retour ferme les coffres. Voir [le parcours de validation Android](src/README.md).

## Activité en arrière-plan

La lecture et les transferts démarrés depuis l’écran GUUU visible utilisent deux services privés distincts. Autoriser les notifications sous Android 13 ou ultérieur pour disposer des commandes dans le volet. **Tout arrêter** interrompt la lecture et les transferts. Revenir avec la notification pour retrouver le coffre. Fermer le coffre termine les deux services. Aucune permission générale de stockage n’est demandée.

Le traitement dépend de la WebView. Un verrou CPU temporaire laisse l’écran s’éteindre et ne garantit ni le réseau ni la survie du processus en veille. Après une interruption, sélectionner le même lot pour reprendre. Sous Android 15 et versions suivantes, le budget de fond de dataSync est de six heures cumulées sur 24 heures pour cette cible, réinitialisé au retour au premier plan. Le dépassement arrête le transfert indépendamment de la lecture.

Vérifier sur appareil la permission acceptée puis refusée, les commandes multimédias, la veille, le retour, le verrouillage, la suppression de la tâche et le délai dataSync. Les [types de service](https://developer.android.com/develop/background-work/services/fgs/service-types) et les [délais Android 15](https://developer.android.com/develop/background-work/services/fgs/timeout) ont été consultés le 17 décembre 2026 pour la cible 36.
