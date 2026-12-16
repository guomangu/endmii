# Bureau GUUU pour Linux

`build.rs` prépare Tauri 2. `tauri.conf.json` embarque le build local de [Vue](../ui/README.md), interdit les scripts distants et désactive le dépôt de fichiers par glisser-déposer. `icon.png` est le visuel local. Le [code Rust](src/README.md) relie les commandes à la bibliothèque du projet.

Compiler d’abord l’interface dans `../ui`. Avec les dépendances natives GTK et WebKitGTK installées, exécuter ici `cargo test --locked` puis `cargo build --locked`. Cargo et Tauri génèrent les répertoires exclus `target/` et `gen/`. Tester le binaire dans une session de bureau jetable avec Secret Service, secret-tool et Zenity. Les données locales sous le répertoire applicatif de l’utilisateur restent hors dépôt. Aucun paquet signé n’est produit.

La [copie S3 et la lecture distante](src/README.md#copie-et-lecture-s3) dépendent du coffre et de l’index locaux. Conserver ces deux éléments pour rouvrir les objets. Les copies persistent sur le bucket après fermeture. Les tests unitaires ne nécessitent aucun accès S3.
