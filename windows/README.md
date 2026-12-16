# GUUU sur Windows x86-64

Ouvrir `guuu-windows.exe` puis **Mes coffres S3 · connexion directe**. Le [client embarqué](../portable/README.md) communique avec le fournisseur S3 dans Edge ou le navigateur par défaut, sans bureau Linux. L’accueil local fournit les ressources pendant cinq minutes. Une page déjà chargée reste utilisable. Relancer le programme pour recharger la page expirée. La connexion simplifiée utilise le répertoire chiffré de guuu.fr. Conserver les clés S3 et la clé de récupération hors ligne.

L’autre option permet de piloter le bureau Linux depuis un lien temporaire. La CLI `guuu.exe` est indépendante du lanceur.

## Accès par lien au bureau Linux

1. Sur Linux, fermer le mode web complet local s’il est actif. Autoriser puis activer l’accès distant. Garder GUUU ouvert.
2. Sur un PC de confiance, lancer `guuu-windows.exe` sans argument. Edge ouvre une fenêtre d’application. À défaut, le navigateur par défaut ouvre la page locale. Ne jamais placer le lien dans une ligne de commande ou un raccourci.
3. Coller le lien privé dans le champ masqué, confirmer puis se connecter. Effacer le presse-papiers et refuser tout enregistrement de mot de passe. Relancer le client si l’accueil de cinq minutes a expiré.
4. Utiliser **Quitter** dans l’interface ou **Arrêter l’accès distant** dans le bureau. Fermer seulement la fenêtre laisse le lien utilisable jusqu’à révocation, verrouillage ou expiration après trois heures.

Le lien donne accès aux contenus déchiffrés. Le navigateur, le système et le proxy de terminaison TLS doivent être de confiance. L’interface n’enregistre pas le lien mais ne contrôle pas les extensions, la synchronisation ou l’historique du navigateur.

Pour vérifier la CLI sans réseau ni coffre, exécuter `guuu.exe 1048576` dans un terminal. Cette commande chiffre un corpus synthétique puis compare cent plages locales.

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
