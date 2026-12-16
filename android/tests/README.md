# Politique de navigation Android

Depuis la racine du dépôt, avec un JDK complet, exécuter hors réseau dans un dossier temporaire.

```sh
(
  set -eu
  classes=$(mktemp -d)
  trap 'rm -rf "$classes"' EXIT
  java -m jdk.compiler/com.sun.tools.javac.Main --release 8 -encoding UTF-8 -d "$classes" android/src/Policy.java android/tests/PolicyTest.java
  java -cp "$classes" app.guuu.android.PolicyTest
)
```

Le test couvre les liens synthétiques, la navigation principale, les méthodes HTTP et les chemins autorisés. Synchroniser les routes avec `gateway/guuu.py`, `desktop/src/dispatch.rs`, `web.rs` et `web_session.rs`. Le test hôte ne lance aucune WebView. Vérifier séparément sur Android les médias locaux `blob:` qui ne passent pas par le filtre HTTP.
