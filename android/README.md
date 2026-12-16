# Client Android GUUU

Le client Java ouvre la session distante du [bureau Linux](../desktop/README.md) par la [passerelle HTTPS](../gateway/README.md). Il exige Android 9 ou ultérieur et une version récente d’Android System WebView. Le formulaire de départ est natif et fonctionne sans connexion. Le coffre, ses clés et les sélecteurs de fichiers restent sur Linux.

Depuis le bureau déverrouillé, autoriser l’accès distant. Sur un appareil de confiance, coller le lien privé, confirmer puis choisir **Se connecter à guuu.fr**. Le clavier et le presse-papiers du système restent hors du contrôle de GUUU. Ne pas conserver le lien dans une application de synchronisation. Le proxy HTTPS peut voir les contenus déchiffrés.

**Révoquer** ferme la vue et demande la fin de session au serveur. Le passage à l’arrière-plan tente aussi cette opération. En cas de panne réseau, fermeture forcée ou message de refus, vérifier l’arrêt dans le bureau ou verrouiller le coffre. Fermer la vue ne garantit pas la révocation distante. La session du bureau expire au bout de trois heures au maximum.

## APK de qualification

Depuis la racine du dépôt, utiliser Bash, OpenSSL, zip, Git, un JDK complet avec le module jdk.compiler et keytool, Android SDK plateforme 36 et Build Tools 36.0.0. Le script utilise ANDROID_HOME ou ANDROID_SDK_ROOT et, par défaut, `$HOME/Android/Sdk`. Choisir un répertoire neuf sous un parent existant hors Git.

```bash
bash android/build.sh "$HOME/guuu-apk"
bash android/verify.sh "$HOME/guuu-apk/guuu-android-test.apk"
```

`build.sh` lance les [tests hôte](tests/README.md), compile les [sources](src/README.md), réutilise l’icône du bureau et assemble le manifeste et le DEX. Une clé de test temporaire est générée hors dépôt et retirée à la fin. Chaque compilation produit une signature différente. Désinstaller la précédente version de test avant réinstallation. L’APK, son éventuelle signature v4 annexe et les sommes SHA-256 restent dans le dossier choisi. Aucun de ces fichiers ne doit être publié comme version de production.

`verify.sh` vérifie la signature, l’alignement, l’icône, le DEX et les restrictions de `AndroidManifest.xml`. Sur appareil, vérifier le refus d’un lien synthétique, la visibilité immédiate de l’erreur en petit écran, la rotation, les thèmes et le retour au formulaire. Une session réelle reste nécessaire pour qualifier les lecteurs et la révocation de bout en bout.

Sur émulateur Android 15 (480 × 854), la version de qualification a ouvert la bibliothèque via le domaine public, affiché le refus d’un lien synthétique invalide et révoqué une session valide avec confirmation du bureau. Les essais sur téléphone physique et la lecture multimédia mobile restent à faire.
