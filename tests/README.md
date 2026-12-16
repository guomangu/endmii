# Tests d’intégration

Depuis la racine du projet, lancer `cargo test --locked --test corpus`.
`corpus.rs` vérifie les lectures discontinues, les adresses au-delà de 4 Gio et la limite de `u64` via l’API publique. Aucun fichier de données ni accès réseau requis pour les scénarios.
