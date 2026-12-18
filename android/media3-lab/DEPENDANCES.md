# Outils et licences du laboratoire

Ce prototype de qualification est isolé du client Android distribué. Les références ont été contrôlées le 18 décembre 2026.

- [Media3 1.11.1](https://developer.android.com/jetpack/androidx/releases/media3#1.11.1), Android Open Source Project. Les métadonnées des modules [ExoPlayer](https://dl.google.com/dl/android/maven2/androidx/media3/media3-exoplayer/1.11.1/media3-exoplayer-1.11.1.pom) et [Session](https://dl.google.com/dl/android/maven2/androidx/media3/media3-session/1.11.1/media3-session-1.11.1.pom) indiquent la [licence Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0).
- [Android Gradle Plugin 9.1.1](https://developer.android.com/build/releases/agp-9-1-0-release-notes), Gradle 9.3.1, Build Tools 36.0.0, plateforme 36, API minimale 28. Utiliser un JDK complet avec une cible Java 17. La JVM 25 du poste sans compilateur provoque une erreur `JAVA_COMPILER`.
- Les dépôts de construction sont Google Maven et Maven Central. La première compilation peut télécharger les dépendances. L’APK ne demande aucun accès réseau. Avant toute redistribution, inventorier également les dépendances transitives et leurs notices. Ce laboratoire ne fait partie d’aucune publication.

Définir `JAVA_HOME` vers un JDK complet contenant `java`, `javac`, `jlink` et `keytool`. Si cette variable est absente ou incomplète, le script cherche un JDK 17 sous `~/.local/opt/jdk-17*`, puis `~/.gradle/jdks/*`. Il configure `PATH` et la JVM Gradle pour ce lancement, sans télécharger de JDK.

Depuis la racine, lancer `bash android/media3-lab/build.sh /chemin/vers/dossier-neuf` hors Git. Le script détecte le binaire local de Gradle 9.3.1 installé par le wrapper ou accepte un chemin absolu via `GRADLE_BIN`. Utiliser `GUUU_LAB_OFFLINE=1` après préparation des caches. Aucune commande ne cible un appareil.

Le script prépare un projet temporaire avec les sources Java du laboratoire sauf les fichiers `*Test.java`, le manifeste local et le répertoire `assets/` s’il existe. La clé de débogage change à chaque construction, donc les empreintes des APK peuvent différer. Le dossier final contient uniquement `guuu-media3-lab-debug.apk` et `SHA256SUMS`. Relancer `bash android/media3-lab/verify.sh chemin.apk` pour contrôler l’identité, la signature de test et les permissions fusionnées. Ce contrôle ne qualifie pas la lecture sur appareil.
