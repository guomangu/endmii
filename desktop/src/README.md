# Adaptateur natif

`main.rs` démarre verrouillé. Les commandes asynchrones unlock, list, mkdir, import_file et lock accèdent à une seule instance de `Drive` protégée par mutex. Seul Zenity fournit le chemin d’import. `drive.rs` gère les dossiers, les objets chiffrés et l’index sous le répertoire local de l’application.

## Lecture vidéo

Pour une vidéo de 8 Mio ou moins, `preview_video` transmet le contenu déchiffré par IPC binaire. [L’interface](../../ui/README.md) révoque l’URL Blob temporaire à la fermeture, en cas d’erreur ou au verrouillage.

Au-delà de 8 Mio, les commandes `open_video` et `close_video` pilotent le pont HTTP de `bridge.rs` sur 127.0.0.1 avec port éphémère. Le chemin contient un jeton de session à garder hors des journaux. Chaque GET complet ou partiel lit le fichier chiffré par blocs de 512 Kio maximum. Fermer le pont révoque l’accès futur sans effacer les octets déjà livrés.

`protocol.rs` contrôle la requête, le chemin, Host et l’origine. HEAD annonce la longueur. GET accepte une plage simple fermée, ouverte ou suffixe. Les plages multiples ou impossibles entraînent un refus 416.

Depuis `desktop/`, lancer `cargo test --locked encrypted_http_stream` pour contrôler sur TCP le contenu d’un import synthétique après suppression du fichier source, les plages et le refus d’un mauvais jeton. Lancer aussi `cargo test --locked` pour le protocole et la fermeture. Ce corpus ne contient aucune piste vidéo. Mesurer séparément la lecture, les sauts et le verrouillage avec un média décodable dans WebKitGTK.
