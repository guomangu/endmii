# Tests d’intégration

Depuis la racine du projet, lancer `cargo test --locked --test corpus`.
`corpus.rs` vérifie les lectures discontinues, les adresses au-delà de 4 Gio et la limite de `u64` via l’API publique. Aucun fichier de données ni accès réseau requis pour les scénarios.

`cargo test --locked --test lecture` couvre T06 sur pages simulées, la commande T10 locale et les fins de flux age autour des multiples de 64 Kio.

`cargo test --locked --test cache` contrôle la promotion et l’éviction LRU à la 33e page de 1 Mio, puis la relecture systématique des pages invalides sans restitution.
