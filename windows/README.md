# GUUU sur Windows x86-64

Ouvrir guuu-windows.exe pour lancer le [client portable](../portable/README.md) dans Edge ou le navigateur local. La CLI guuu.exe est indépendante. Le [serveur de ressources partagé](src/README.md) reste disponible tant que la page renouvelle son accès. Il s’arrête après dix minutes sans signal. Une longue mise en veille ou une suspension de l’onglet peut interrompre ce renouvellement. Terminer les transferts en cours puis relancer GUUU si le serveur est devenu indisponible. Le port change à chaque lancement, ne pas utiliser une ancienne URL en favori. Sous Linux, la fenêtre intégrée gère son propre serveur.

## Réouverture sur un port temporaire

Depuis le lanceur Windows, choisir la sauvegarde des identifiants pour retrouver le profil au prochain lancement, même si le port change. Saisir le mot de passe à chaque ouverture. Les accès restent chiffrés par le client et le catalogue local est protégé par [DPAPI du compte Windows courant](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) dans `%LOCALAPPDATA%\GUUU\profiles.v1`. Une autre application sous ce compte pourrait accéder aux enveloppes chiffrées. Ne pas partager le compte Windows ni l’adresse initiale du lanceur.

Avec **Importer mon profil chiffré**, le profil reste en mémoire jusqu’à la vérification du mot de passe, du coffre et du repère. Le pont persistant peut alors enregistrer la copie sans autorisation d’ouverture automatique. Conserver le fichier source jusqu’au déverrouillage réussi. **Télécharger mon profil** exporte une enveloppe sans autorisation automatique. Après un changement des accès ou du journal, renouveler la copie de secours. Oublier un profil laisse les fichiers téléchargés intacts.

L’aperçu, une adresse recopiée après démarrage ou un rechargement sans jeton utilisent seulement la mémoire de la page. Pour retrouver les profils, relancer le programme. Faire de même après douze heures ou en cas de conflit entre instances. La connexion manuelle reste disponible.

Exécuter `node windows/profiles-test.mjs` depuis la racine pour simuler deux ports, un import, un oubli et un conflit. Sur Windows, tester aussi un redémarrage avec Edge, un autre compte système, une écriture refusée et la récupération du profil initial. Les simulations Linux ne vérifient pas DPAPI.

## Association facultative

Depuis un dossier local de confiance et après vérification de l’archive, ouvrir PowerShell dans ce dossier. Exécuter `./protocol.ps1 Install` pour enregistrer le protocole GUUU dans le compte courant. Exécuter `./protocol.ps1 Remove` avant tout déplacement ou retrait. Le script refuse une association existante à l’installation ou modifiée au retrait. Si la politique du système interdit les scripts, garder l’ouverture manuelle.

Après confirmation, `guuu://open` demande le formulaire de collage vide. Aucune lecture du presse-papiers. Utilisez **Ouvrir un code, un lien ou un fichier** si la fenêtre ne passe pas au premier plan. La préférence de lancement et les historiques chiffrés des profils enregistrés utilisent des fichiers DPAPI séparés du catalogue. Un changement de port conserve ces données. Voir le [guide de partage](../AUTO_HEBERGEMENT.md).

## Licence et notices

La licence Endmii Community & Commercial License 1.0 prend effet à la publication publique de la RC57 contenant ce texte. Consultez LICENSE à la racine du ZIP, ainsi que THIRD_PARTY_NOTICES.md, LICENCES.txt et le dossier legal pour les droits tiers.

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

Le script requiert Python 3 et Git. Il relit le ZIP après assemblage. Pour contrôler un ZIP déjà produit depuis la racine du même checkout, sans extraction ni exécution, utiliser la commande suivante.

```sh
python3 -B windows/verify.py "$HOME/guuu-windows-x86_64.zip" --binaries "$CARGO_TARGET_DIR/x86_64-pc-windows-gnu/debug"
```

Le contrôle exige les entrées prévues, y compris chaque fichier fourni par [le manifeste juridique](../packaging/legal_files.py), leurs métadonnées fixes et leurs empreintes `SHA256SUMS`. Il vérifie le format PE32+ x86-64, les octets de l’icône, des ressources portables et de l’accueil Windows embarqués, les notices, le guide et le script de protocole. La version fonctionnelle 0.1.0-rc58 figure dans la page intégrée et `VERSION.txt`. La version Cargo reste 0.1.0. En cas de succès, la commande affiche le SHA-256 du ZIP.

Pour une qualification, comparer les deux exécutables octet par octet avec une compilation indépendante de confiance du même commit et des mêmes fichiers Cargo.lock via `--binaries`. Sans cette option, le contrôle autonome ne peut pas établir la provenance du code machine. Des sommes internes recalculées ne constituent pas une signature. Tester ensuite le lanceur sur Windows.

`LICENCES.txt` réunit la licence hash-wasm et la notice Microsoft MIT identique des crates windows-sys 0.61.2 et windows-link 0.2.1, conservée dans `LICENSE.windows-mit`. Lors d’un changement des dépendances, comparer les fichiers `license-mit` du registre Cargo aux versions verrouillées et adapter le contrôle de leur empreinte. Les dates, l’ordre et les attributs sont fixes. Les mêmes entrées et versions Python et zlib produisent les mêmes octets. L’archive de test reste non signée.
