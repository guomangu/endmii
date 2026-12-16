# Adaptateur natif

`main.rs` démarre verrouillé. Les commandes asynchrones unlock, list, mkdir, import_file et lock accèdent à une seule instance de `Drive` protégée par mutex. Seul Zenity fournit le chemin d’import. `drive.rs` gère les dossiers, les objets chiffrés et l’index sous le répertoire local de l’application.

## Lecture vidéo

Pour une vidéo de 8 Mio ou moins, `preview_video` transmet le contenu déchiffré par IPC binaire. [L’interface](../../ui/README.md) révoque l’URL Blob temporaire à la fermeture, en cas d’erreur ou au verrouillage.

Au-delà de 8 Mio, les commandes `open_video` et `close_video` pilotent le pont HTTP de `bridge.rs` sur 127.0.0.1 avec port éphémère. Le chemin contient un jeton de session à garder hors des journaux. Chaque GET complet ou partiel lit le fichier chiffré par blocs de 512 Kio maximum. Fermer le pont révoque l’accès futur sans effacer les octets déjà livrés.

`protocol.rs` contrôle la requête, le chemin, Host et l’origine. HEAD annonce la longueur. GET accepte une plage simple fermée, ouverte ou suffixe. Les plages multiples ou impossibles entraînent un refus 416.

Depuis `desktop/`, lancer `cargo test --locked encrypted_http_stream` pour contrôler sur TCP le contenu d’un import synthétique après suppression du fichier source, les plages et le refus d’un mauvais jeton. Lancer aussi `cargo test --locked` pour le protocole et la fermeture. Ce corpus ne contient aucune piste vidéo. Mesurer séparément la lecture, les sauts et le verrouillage avec un média décodable dans WebKitGTK.

## Copie et lecture S3

`copy_s3` reçoit un identifiant local et renvoie la liste actualisée après copie. La commande garde le verrou de session pendant le transfert. Une copie S3 ne remplace ni l’index chiffré local contenant les reçus ni les clés du coffre. Aucune commande ne supprime la copie distante.

Avec `remote=true`, `preview_video` et `open_video` exigent une entrée marquée copiée. L’aperçu utilise `remote_range`. Pour le pont, une ouverture crée un seul lecteur distant dont le cache de pages vérifiées reste partagé sous mutex entre les requêtes. Les positions claires excluent les 64 octets du préfixe authentifié. En cas d’échec, aucun repli sur le fichier local. La fermeture attend la fin des lectures en cours puis libère le lecteur et son cache.

`cargo test --locked remote_offsets` contrôle les sauts et les lectures tronquées en mémoire. Ce test ne qualifie ni le réseau ni la lecture WebKitGTK.

## Récupération du profil

Avant l’initialisation de Tauri, `main.rs` délègue les commandes à `cli.rs`. Le terminal fournit la phrase masquée via rpassword. Les chaînes de saisie sont effacées à leur libération avec Zeroizing. Les erreurs affichées excluent les données de l’archive et les secrets.

`recovery.rs` sauvegarde le manifeste `manifest.age` protégé par phrase, l’index `index.age` et les objets locaux déjà chiffrés. Le manifeste lie l’identité de récupération aux empreintes SHA-256 des fichiers. La restauration vérifie les fichiers et l’index avant de publier le profil sans écraser un dossier existant. Les données intermédiaires sont préparées dans un dossier temporaire privé voisin de la destination.

Depuis la racine du projet, lancer `bash tests/recovery.sh` pour valider la récupération isolée. Voir le [mode opératoire](../README.md#sauvegarde-hors-ligne).

## Export en clair

`main.rs` reçoit via `export_file` un identifiant et le choix de source. Zenity fournit le seul chemin de sortie. `Drive::export` refuse les dossiers, les destinations dans le profil et les cibles existantes. Il ouvre le lecteur local ou le lecteur S3 vérifié, sans basculer entre sources en cas d’erreur.

`export.rs` ouvre chaque dossier sans suivre les liens symboliques. Il écrit le clair en mode `0600` dans un fichier temporaire, contrôle la longueur et la fin du flux avant publication sans écrasement. Le mécanisme Linux utilise `/proc/self/fd` et privilégie `O_TMPFILE`. Depuis `desktop/`, utiliser `cargo test --locked export` pour contrôler la restitution, les permissions et les refus sur données temporaires. La sélection Zenity et le téléchargement distant nécessitent une validation distincte.
