# GUUU sur Windows x86-64

Ouvrir guuu-windows.exe pour lancer le [client portable](../portable/README.md) dans Edge ou le navigateur local. La CLI guuu.exe est indépendante. Le [serveur de ressources partagé](src/README.md) reste disponible tant que la page renouvelle son accès. Il s’arrête après dix minutes sans signal. Une longue mise en veille ou une suspension de l’onglet peut interrompre ce renouvellement. Terminer les transferts en cours puis relancer GUUU si le serveur est devenu indisponible. Le port change à chaque lancement, ne pas utiliser une ancienne URL en favori. Sous Linux, la fenêtre intégrée gère son propre serveur.

## Réouverture sur un port temporaire

La connexion manuelle reste disponible. Le lanceur ne recherche aucun profil dans le stockage associé au port du navigateur. Pour réutiliser les identifiants, choisir leur sauvegarde puis **Télécharger mon profil**. Conserver ce fichier chiffré dans un emplacement privé. Au lancement suivant, sélectionner **Importer mon profil chiffré** puis saisir le mot de passe du coffre. Le fichier contient les accès S3 chiffrés. Il ne contient pas le mot de passe et ne permet pas une ouverture automatique.

Après un changement d’accès ou une mise à jour du journal, exporter à nouveau le profil pour actualiser la copie sur disque. Un ancien fichier ne contient pas les repères plus récents. Oublier le profil dans la page ne supprime pas les fichiers téléchargés. Supprimer séparément les exemplaires devenus inutiles.

## Association facultative

Depuis un dossier local de confiance et après vérification de l’archive, ouvrir PowerShell dans ce dossier. Exécuter `./protocol.ps1 Install` pour enregistrer le protocole GUUU dans le compte courant. Exécuter `./protocol.ps1 Remove` avant tout déplacement ou retrait. Le script refuse une association existante à l’installation ou modifiée au retrait. Si la politique du système interdit les scripts, garder l’ouverture manuelle.

Tout site HTTPS validé peut ensuite demander l’ouverture de `guuu://open` après confirmation. Vérifier le client proposé et coller le lien privé dans **Ouvrir un lien GUUU**. Si le lancement est bloqué, ouvrir le client manuellement. Seule la constante de lancement doit circuler dans le protocole. Le presse-papiers peut conserver ou synchroniser le lien, à effacer après usage.

## Compilation et validation

Sur Linux, le test partagé `desktop_window_owns_private_listener` lance sa propre instance du binaire de test. Il vérifie que le port refuse immédiatement les connexions après fermeture, sans hériter des descripteurs des autres tests.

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

Le script requiert Python 3 et Git. Il vérifie le format PE32+ x86-64 et assemble exclusivement les deux exécutables, le script facultatif, la notice utilisateur et leurs empreintes SHA-256. Il relit le ZIP et imprime son empreinte. Les dates, l’ordre et les attributs sont fixes. Les mêmes entrées et versions Python et zlib produisent les mêmes octets. L’archive de test reste non signée.
