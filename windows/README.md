# GUUU sur Windows x86-64

Ouvrir guuu-windows.exe pour lancer le [client portable](../portable/README.md) dans Edge ou le navigateur local. La CLI guuu.exe est indépendante. Le [serveur de ressources partagé](src/README.md) conserve le délai de cinq minutes du lanceur Windows. Sous Linux, la fenêtre intégrée gère son propre serveur.

## Compilation et validation

Depuis la racine du projet, prévoir Rust avec la cible x86_64-pc-windows-gnu et MinGW-w64. La construction du lanceur exige windres pour l’icône, configurable par la variable WINDRES. La CLI utilise aussi les dépendances natives de son arbre Cargo.

```sh
cargo build --locked --target x86_64-pc-windows-gnu
cargo build --locked --target x86_64-pc-windows-gnu --manifest-path windows/Cargo.toml
cargo test --locked --target x86_64-pc-windows-gnu --manifest-path windows/Cargo.toml --no-run
```

Les répertoires cibles par défaut sont `target/` et `windows/target/`, exclus de Git. Définir CARGO_TARGET_DIR pour les regrouper. Le [code Rust](src/README.md) embarque l’[accueil](ui/README.md). Aucun dossier de ressources annexes n’est nécessaire.

`guuu-windows.exe --self-test` vérifie hors ligne par un GET sur boucle locale que le serveur restitue les octets exacts de l’accueil. Vérifier le code de sortie zéro. Cette commande ne qualifie pas l’ouverture d’Edge. Sous Linux, exécuter les [tests Playwright](../tests/browser/README.md#accueil-windows) sur le lanceur compilé pour la machine hôte.

## Archive ZIP locale

Avec un CARGO_TARGET_DIR commun aux deux compilations, choisir une destination neuve hors Git.

```sh
python3 windows/package.py "$CARGO_TARGET_DIR/x86_64-pc-windows-gnu/debug" "$HOME/guuu-windows-x86_64.zip"
```

Le script requiert Python 3 et Git. Il vérifie le format PE32+ x86-64 et assemble exclusivement les deux exécutables, la notice utilisateur et leurs empreintes SHA-256. Il relit le ZIP et imprime son empreinte. Les dates, l’ordre et les attributs sont fixes. Les mêmes entrées et versions Python et zlib produisent les mêmes octets. L’archive de test reste non signée.
