# GUUU

GUUU réunit plusieurs coffres S3 chiffrés. Le [client portable](portable/README.md) est embarqué dans les applications Linux, Windows et Android. Sur le Web, ouvrir [guuu.fr/portable/](https://guuu.fr/portable/).
[Audit de l’architecture et couverture des essais T01 à T15](AUDIT_ARCHITECTURE.md)
Pour un coffre entier, utiliser **Sauvegarde complète · V2** dans le [client portable](portable/README.md). Les dossiers locaux et les destinations S3 acceptent une restauration reprenable par blocs. Le fichier unique .guuu reste disponible pour la compatibilité.
Le premier compte connecté ne devient pas administrateur du bucket. Le propriétaire d’un compte GUUU peut [inviter des membres](portable/README.md) dans cet espace. Seul le gestionnaire S3 peut attribuer les droits physiques correspondants.


## Premiers pas

1. Choisir **Mes coffres S3 · accès direct**, puis **Créer un compte GUUU** pour un espace neuf. Saisir l’URL HTTPS du bucket, la région si nécessaire, les accès du fournisseur, un identifiant et un mot de passe distinct. Conserver la clé de récupération hors ligne.
2. Pour retrouver le compte avec trois champs, cocher **Activer la connexion simplifiée** lors de la création ou d’une connexion directe. Le navigateur chiffre les accès avant leur enregistrement. Conserver aussi les accès directs. La fiche de connexion dépend de la disponibilité de guuu.fr.
3. Utiliser **+ Compte** pour ouvrir d’autres espaces, puis le sélecteur du compte actif. La validation de la sélection envoie immédiatement les fichiers au compte affiché. Verrouiller tous les comptes sur un poste partagé.

Pour retrouver les coordonnées des autres comptes sur un appareil neuf, ouvrir les deux comptes puis choisir **Carnet synchronisé** dans celui qui doit retenir l’autre. Ce carnet chiffré ne contient aucun mot de passe. **Mes adresses S3** sert aux raccourcis locaux et à leur export en clair.

## Reprendre un ancien coffre Linux

Le stockage portable a son propre format. Un ancien préfixe S3 ne permet pas de reconstituer le trousseau Linux. Conserver le profil et sa sauvegarde. Dans le bureau, déverrouiller le coffre, autoriser **Activer le web** local et déplier **Copier vers un coffre portable**. Ouvrir le lien privé dans le navigateur de ce poste. Ouvrir le compte de destination et choisir **Migrer**. Vérifier la copie avant d’arrêter le web local. Chaque migration crée une nouvelle arborescence et consomme du stockage supplémentaire. Aucune suppression automatique des originaux.

## Bureau Linux et accès par lien

Le coffre Linux historique conserve son trousseau, ses invitations et ses fonctions de lecture avancées. Les instructions ci-dessous concernent ce mode.

**Avant d’importer**, déverrouillez le coffre et vérifiez la destination affichée dans **Mes fichiers**. Au premier lancement avec S3 configuré, la première destination est présélectionnée. Les imports suivants utilisent votre choix mémorisé. Vous pouvez la changer avant de cliquer sur **Importer**. **Valider la sélection déclenche l’envoi chiffré de chaque fichier, sous-dossiers compris, sans autre confirmation.** Sans configuration S3, l’import reste local. Les originaux sont conservés.

Le sélecteur GTK accepte des fichiers et des dossiers dans une même sélection. Double-cliquez sur un dossier pour le parcourir. Utilisez Ctrl ou Maj avec le clic pour sélectionner plusieurs éléments. Pour importer tout le contenu visible d’un dossier, faites Ctrl+L, saisissez son chemin, appuyez sur Entrée puis sur Ctrl+A et Entrée. Les entrées cachées rencontrées dans les sous-dossiers sont exclues et comptées dans les échecs. Consultez le bilan après l’import. Si un dossier dépasse les [limites de parcours](desktop/src/README.md#import-mixte), vérifiez les fichiers déjà importés avant de sélectionner les éléments manquants par lots plus petits.

**Pour consulter un fichier**, ouvrez **Images**, **Musique**, **Vidéos** ou **Documents**, recherchez son nom puis sélectionnez-le. La mention **S3** ou **Local** indique la source. Une copie S3 nécessite une connexion, même depuis **Mes fichiers**. Les pages PDF se parcourent avec **Précédente** et **Suivante**. Les aperçus Office et OpenDocument affichent uniquement le texte extrait, sans mise en forme. Les catégories incluent aussi des fichiers sans aperçu intégré, notamment HEIC, TIFF, AVI, MOV et WMA. Consultez les [formats et limites](desktop/src/README.md#aperçus-et-lecture).

**Pour choisir la langue**, ouvrez le lecteur du bureau ou du compagnon, puis choisissez **Audio** ou **Sous-titres**. Importez les fichiers SRT ou VTT dans le coffre pour les retrouver parmi les pistes externes. Le compagnon affiche uniquement les copies S3. Si une piste manque sur un ancien fichier, lancez l’analyse FFprobe depuis le bureau. Consultez les [formats et limites](desktop/README.md#pistes-du-lecteur).

**Pour consulter les métadonnées**, ouvrez la fiche du fichier. FFprobe analyse automatiquement la musique et les vidéos compatibles à l’import. Pour les anciens fichiers, choisissez **Analyser avec FFprobe**. Pour enrichir la fiche, choisissez une source et saisissez vous-même le texte transmis au fournisseur. Sélectionnez **Associer ce résultat** après vérification. Les résultats distincts sont conservés par groupe dans l’index chiffré. **Filtrer les métadonnées** combine plusieurs critères sans changer l’ordre ni les dossiers. Voir les [limites de l’analyse et des recherches](desktop/README.md#métadonnées-et-recherches).

**Pour diffuser sur un récepteur du réseau local**, ouvrez **Diffuser** sur le bureau déverrouillé. Choisissez un fichier, puis une page pour un document. Lancez la recherche et vérifiez le récepteur avant d’autoriser la transmission **en clair**. Utilisez un réseau de confiance. Voir les [prérequis et limites](desktop/README.md#diffusion-locale).

**Gardez une sauvegarde indépendante.** Un bucket seul ne permet pas de retrouver vos fichiers. L’index local contient les références et les empreintes des copies. Le bureau permet aussi de [partager des textes et des fichiers](#partager-des-textes-et-des-fichiers) dans un espace S3 distinct de la bibliothèque de fichiers. Réservez ce prototype aux données de test jusqu’à l’audit indépendant.

**Pour utiliser GUUU dans le navigateur sur ce poste**, déverrouillez le bureau, cochez l’autorisation puis choisissez **Activer le web**. Le [lien privé](desktop/README.md#interface-web-complète) donne accès au coffre et aux exports en clair pendant trois heures au maximum. Ne le partagez pas. Terminez par **Quitter** dans le navigateur ou **Arrêter le web** sur le bureau.

**Pour ouvrir le coffre à distance**, configurez la [passerelle privée guuu.fr](gateway/README.md) et autorisez explicitement l’accès distant dans le bureau. Le lien donne les droits du web complet pendant trois heures maximum. Le proxy HTTPS voit les données déchiffrées.

**Pour consulter les copies S3 dans un navigateur**, activez le [compagnon local](desktop/README.md#compagnon-navigateur) dans le bureau déverrouillé. Le lien donne accès en lecture seule pendant dix minutes. Le [site de téléchargement et sa procédure de signature](web/README.md) sont indépendants du compagnon.

## Construire le client Linux

Installer Node.js, npm, Rust et les bibliothèques de développement GTK 3 et WebKitGTK 4.1 requises par Tauri 2. Pour les PDF, installer les outils Poppler `/usr/bin/pdfinfo` et `/usr/bin/pdftoppm` ainsi que `/usr/bin/prlimit` (util-linux). Les aperçus bureautiques nécessitent Python 3 dans `/usr/bin/python3` et le même outil `prlimit`. Prévoir Zenity, secret-tool et une session GNOME avec trousseau accessible pour les fonctions natives.

```sh
(cd ui && npm ci && npm run build)
cargo build --locked --manifest-path desktop/Cargo.toml
./desktop/target/debug/guuu-desktop
```

Le [client Vue](ui/README.md) fournit les ressources du [binaire Tauri autonome](desktop/README.md). Pour contrôler l’aperçu sans ouvrir le coffre, suivre [les tests Playwright](tests/browser/README.md).

### Copier depuis le bureau vers S3

Ouvrez **Réglages** pour choisir **Clair** ou **Sombre**. Le [compagnon](web/companion/README.md) dispose de son propre choix de thème.

Après déverrouillage, utilisez **Connecter S3** pour saisir les clés dans la fenêtre native ou **Depuis un fichier** pour choisir une configuration privée. Le bureau vérifie l’accès au bucket en lecture. La nouvelle connexion devient la destination des imports. **Déconnecter** ou verrouiller le coffre retire les connexions temporaires concernées sans supprimer les objets ni leurs reçus. Si la destination mémorisée est absente, reconnectez-la ou choisissez explicitement une autre destination. Sans connexion, choisissez **Import local uniquement**.

Pour disposer de destinations à chaque lancement, définir soit `GUUU_S3_CONFIG` pour un fichier privé, soit `GUUU_S3_CONFIGS` pour plusieurs chemins absolus séparés par `:` sous Linux. Ces variables sont exclusives. Sans elles, le mode local reste disponible. Chaque fichier suit la [configuration S3](#vérifier-les-lectures-sur-un-bucket-s3-dédié) et peut inclure un libellé public `S3_LABEL`. À défaut, le client affiche « Destination 1 », « Destination 2 », etc. Une seule copie par fichier est prise en charge. Voir les [règles de configuration](desktop/README.md#destinations-s3).

- Pour un nouvel import, vérifiez le libellé sous **Envoi S3 immédiat**. Si la configuration est invalide, corrigez-la et actualisez avant d’importer.
- En cas d’envoi en attente, **Réessayer** cible uniquement la destination d’origine. Si elle manque, rétablissez sa configuration et actualisez.
- Pour un fichier local existant sans copie ni envoi en attente, choisissez **Copier vers S3**, sélectionnez la destination puis **Confirmer la copie**.
- Ouvrez **S3** pour parcourir les copies par destination. Les dossiers importés, même vides, ont leur propre copie chiffrée. Les copies sans dossier parent sur cette destination, notamment les anciennes, restent accessibles à la racine. La recherche porte sur toute la destination. La lecture de tout fichier marqué copié utilise S3 dans toutes les vues, sans repli local.

Conserver l’index local et le trousseau. Ils sont indispensables pour retrouver et déchiffrer les copies. L’onglet ne parcourt pas le bucket et ne garantit pas la disponibilité actuelle des objets. Le client de bureau ne supprime pas les copies distantes. Prévoir le coût du stockage.

Au-delà de 16 Mio **après chiffrement**, GUUU envoie les données en parties successives de 16 Mio, avec une dernière partie éventuellement plus courte. Le plafond de 10 000 parties correspond à 156,25 Gio chiffrés. Le fournisseur peut imposer une limite plus basse. Après réouverture du bureau, choisir **Réessayer** pour reprendre à partir des parties acquittées et enregistrées. Si le transfert a expiré, le client ne le réinitialise pas automatiquement. La CLI ne reprend pas les transferts interrompus. Voir [les précautions après interruption](desktop/README.md#interruption-dune-copie-s3).

### Partager des textes et des fichiers

Dans l’application de bureau déverrouillée, ouvrez **Partage**. Chaque appareil doit disposer de sa propre identité et d’un accès au même stockage. Configurez les autorisations S3 séparément auprès du fournisseur. Une invitation GUUU ne les accorde pas.

1. **Créer.** Le propriétaire sélectionne la destination S3 et choisit **Créer un espace**.
2. **Inviter.** L’invité transmet sa carte publique depuis **Mon appareil**. Le propriétaire la colle dans **Inviter un appareil**, affiche son empreinte et la compare avec celle de l’invité en personne ou par un autre canal de confiance. En cas de différence, interrompez la procédure. Choisissez **Lecture** ou **Contribution**, puis **Créer l’invitation**. Les nouveaux membres pourront lire les documents et médias déjà publiés.
3. **Rejoindre.** L’invité sélectionne la même destination, colle l’invitation et saisit l’empreinte du propriétaire vérifiée séparément avant de choisir **Rejoindre**. Ne transmettez jamais de clé privée.
4. **Déposer et approuver.** Le contributeur saisit un nom et un texte brut de 1 à 65 536 octets UTF-8. Il choisit **Déposer** et transmet le code au propriétaire. Celui-ci vérifie la provenance du code, le saisit dans **Accepter un dépôt**, puis choisit **Accepter et publier**.
5. **Lire ou révoquer.** Ouvrez l’espace, actualisez-le et sélectionnez un nom dans **Textes publiés**. Pour retirer un appareil, le propriétaire vérifie son empreinte dans **Membres** et confirme **Révoquer**. Retirez aussi les droits S3. Les copies déjà obtenues restent lisibles.

**Pour un fichier du coffre**, le contributeur sélectionne le fichier dans l’espace de partage, puis transmet le code de dépôt au propriétaire. L’application rechiffre le contenu avec une nouvelle clé avant de l’envoyer. Prévoyez de la place pour cette copie chiffrée temporaire et les coûts du transfert. Une fois le dépôt accepté, chaque lecteur autorisé peut ouvrir le média directement depuis S3, même lorsque le propriétaire est hors ligne. Les fichiers d’origine restent dans leur bibliothèque.

Sur le moteur historique, le plafond de 50 Gio pour les médias est une limite logicielle. La taille effectivement testée dépend du fournisseur et de la machine. Un envoi interrompu ou un dépôt non approuvé peut laisser des objets facturables. Aucune suppression automatique des pièces jointes n’est prévue.

### Exporter un fichier en clair

Dans **Mes fichiers** ou **S3**, choisir **Exporter** sur la ligne du fichier. Vérifier la source et le nom dans **Exporter en clair**, puis confirmer avec **Choisir la destination**. Dans Zenity, saisir un nom de fichier neuf dans un dossier sûr hors du profil GUUU. Un fichier existant ne sera pas remplacé.

La copie en clair reste lisible par votre compte après verrouillage du coffre. Depuis S3, le client lit la copie distante sans repli local. Prévoir le coût du téléchargement. Voir les [limites de l’export](desktop/README.md#export-unitaire).

### Sauvegarder le profil de bureau

Utiliser [la procédure hors ligne](desktop/README.md#sauvegarde-hors-ligne) pour créer une sauvegarde indépendante du profil verrouillé avec `guuu-desktop backup`. La commande `guuu-desktop restore` exige un profil absent. Les deux commandes nécessitent un terminal et un trousseau accessible. Conserver la phrase séparément. La sauvegarde inclut les objets locaux et ne contacte pas S3.

## Vérifier 100 plages

```sh
cargo run --release --locked
cargo run --release --locked -- 16777216
```

La commande accepte une taille positive en octets (8 Mio + 37 par défaut). Prévoir assez de disque pour le fichier temporaire chiffré avec age. La clé reste en mémoire. La bibliothèque age 0.13 déprécie X25519 en raison de sa vulnérabilité aux attaques quantiques. Ce prototype réserve cette identité aux données synthétiques jetables. Le manifeste calculé sur place sert de référence pour cette exécution.

Le contrôle T10 compare les octets déchiffrés au corpus sur 100 plages déterministes, dont le début, la fin et les frontières de 64 Kio et 1 Mio si la taille le permet. Le p95 mesure le déplacement et la lecture, hors comparaison. Le compteur chiffré inclut l’ouverture du lecteur et exclut la construction du manifeste. Ces mesures locales ne couvrent ni le réseau ni le décodage vidéo.

Chaque lecteur conserve au plus 32 pages chiffrées de 1 Mio et évince la moins récemment utilisée (LRU). Les chargements réussis comptent les pages vérifiées depuis la source, y compris les rechargements après éviction. Une lecture servie par le cache ne les incrémente pas. Pour comparer deux versions, répéter la même commande en mode release sur la même machine avec une taille identique. Chaque exécution démarre avec un cache applicatif vide. Utiliser 67108864 octets pour dépasser la capacité du cache.

## Vérifier les lectures sur un bucket S3 dédié

Cette commande écrit sur le fournisseur réel. Utiliser uniquement un bucket de test sans données personnelles et des identifiants réservés aux essais. Depuis la racine du projet, indiquer le chemin du fichier privé puis, éventuellement, la taille du corpus en octets.

```sh
cargo run --release --locked -- s3-test ../../.env 8388645
```

Le fichier hors Git doit définir `S3_BUCKET`, `S3_ENDPOINT` (hôte DNS sans schéma ni chemin), `S3_REGION`, `S3_ACCESS_KEY` et `S3_SECRET_KEY`. Garder les secrets hors des arguments et des journaux. Le client utilise HTTPS sans redirection et place le nom du bucket dans le chemin de la requête.

Le test envoie un corpus synthétique chiffré sous `guuu-tests/<nonce>/payload.age`, puis lit les plages en les comparant au manifeste local. Le compteur couvre les octets chiffrés lus, hors envoi et en-têtes HTTP. Après création, le client tente une suppression conditionnelle de cet objet même si la lecture échoue. Il affiche `T10 s3-test OK` après lecture et nettoyage réussis. Une interruption peut laisser un objet résiduel. Ne jamais purger le préfixe partagé. IDrive e2 a accepté une suppression malgré un ETag périmé pendant les [essais du fournisseur](DECISION.md).

## Valider

Pour reproduire la [validation Linux](tests/README.md#validation-linux) avec les caches déjà prêts, lancer `bash tests/ci.sh`. Le [workflow GitHub](.github/README.md) ajoute les audits npm en ligne. Ces contrôles ne nécessitent ni secrets ni compte S3.

Depuis la racine du projet, avec Rust édition 2024, rustfmt et Clippy, exécuter les commandes suivantes.

```sh
cargo build --locked
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

Cargo produit les artefacts locaux dans `target/`, exclu de Git.

### Contrôler les dépendances Rust

Installer `cargo-audit` et actualiser la base RustSec avec `cargo audit` lors de la préparation du contrôle. Depuis la racine, comparer les deux résolutions avec la même base locale.

```sh
cargo audit --no-fetch --file Cargo.lock
cargo audit --no-fetch --file desktop/Cargo.lock
```

Conserver la date et la révision de la base avec les résultats. `--no-fetch` dépend du contenu déjà téléchargé. Examiner séparément les vulnérabilités et les avertissements de maintenance. Pour [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html), vérifier que chaque résolution de `curve25519-dalek` utilise au moins 5.1.0, y compris les versions transitives. Voir [la portée du correctif](src/README.md#dépendances-cryptographiques). Ce contrôle ne couvre ni les dépendances JavaScript ni la conception cryptographique du projet.

## Vérifier l’identité dans une session jetable

Sous Linux, utiliser `bash tests/isolated.sh` avec D-Bus, GNOME Keyring et `/usr/bin/secret-tool`. La commande `guuu identity-demo` exige `GUUU_ISOLATED=1` et une adresse de bus de session. Ces variables ne garantissent pas à elles seules l’isolation. Réserver la commande au script et ne jamais la lancer sur le trousseau personnel.

La démonstration crée une identité synthétique, la relit depuis un profil temporaire du coffre puis efface cette entrée. Elle restaure le kit chiffré, compare l’empreinte des deux clés publiques à la référence initiale et vérifie une invitation signée de lecture sans connexion réseau. Le kit et sa clé de récupération restent en mémoire. Ce test ne couvre ni le redémarrage du poste ni la vérification des empreintes entre deux personnes.

## Vérifier la publication SQLite et S3

Lancer `cargo test --locked --test publication` pour contrôler trois scénarios sur SQLite embarqué. Deux auteurs concurrents sur la même base ne peuvent faire avancer le pointeur qu’une fois (T04). Rejouer une publication après perte de sa confirmation ne duplique pas la révision et ne ramène pas le pointeur en arrière (T05). Un lecteur refuse un recul depuis son dernier état fiable, un autre espace ou un catalogue auquel il n’a pas accès (T07).

Le [protocole de publication](src/README.md#publication-conditionnelle) traite le contenu du catalogue comme des octets opaques. Le cœur Rust utilise SQLite ou un espace S3 dédié. Le bureau utilise S3 pour les espaces de partage. Chaque fournisseur doit respecter les préconditions de création et de remplacement du pointeur signé. Le test distant `tests/real_space.rs`, ignoré par défaut, écrit sur un stockage réel. Le réserver à la validation coordonnée sur un espace de test neuf. Voir le [guide des tests](tests/README.md).

## Vérifier le partage

Lancer `cargo test --locked --test sharing` pour vérifier la séparation des espaces, le refus des dépôts non autorisés, le rejeu et la révocation. Le [catalogue de partage](src/README.md#partage) intègre les textes ou les descripteurs de pièces jointes dans la limite de 64 Kio par dépôt et 1 Mio pour le corps complet du catalogue. Les fichiers et leurs manifestes sont chiffrés et stockés séparément. Le bureau conserve la dernière révision de confiance dans l’index chiffré. Cette ancre permet de détecter un recul distant après redémarrage tant que l’index local est à jour. Restaurer une ancienne copie de cet index peut aussi ramener l’ancre en arrière.

Après publication de la révocation, l’appareil retiré ne peut plus déchiffrer les nouveaux catalogues. Il conserve les clés et copies déjà obtenues. Le retrait des droits S3 reste une opération distincte.

## Repères

- [Cahier des charges](CAHIER_DES_CHARGES.md), [choix techniques](DECISION.md) et [jalons ouverts](ROADMAP.md)
- [Cœur Rust et CLI dans src/](src/README.md) et [tests d’intégration](tests/README.md)
- [Interface Vue](ui/README.md), [bureau Tauri](desktop/README.md) et [parcours navigateur](tests/browser/README.md)
- [Paquets Linux et clients web](packaging/README.md) et [site de distribution](web/README.md)
- [Client Windows x86-64 et CLI](windows/README.md)
- [Client Android et APK de qualification](android/README.md)
