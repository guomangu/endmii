# Tests d’intégration

Depuis la racine du projet, lancer `cargo test --locked --test corpus`.
`corpus.rs` vérifie les lectures discontinues, les adresses au-delà de 4 Gio et la limite de `u64` via l’API publique. Aucun fichier de données ni accès réseau requis pour les scénarios.

`cargo test --locked --test lecture` couvre T06 sur pages simulées, la commande T10 locale et les fins de flux age autour des multiples de 64 Kio.

`cargo test --locked --test cache` contrôle la promotion et l’éviction LRU à la 33e page de 1 Mio, puis la relecture systématique des pages invalides sans restitution.

## Simulation S3

Dans un environnement virtuel hors dépôt, installer `python -m pip install 'moto[server]==5.2.7'`. Après `cargo build --locked`, exécuter `python tests/moto_local.py target/debug/guuu`. Le serveur éphémère sur 127.0.0.1 vérifie Range et If-Match, puis simule un statut 200 inattendu. Le bucket doit être vide après chaque scénario. Les sorties du client sont capturées sans affichage. Ce test ne qualifie aucun fournisseur réel.
