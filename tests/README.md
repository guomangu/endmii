# Tests d’intégration

Depuis la racine du projet, lancer `cargo test --locked --test corpus`.
`corpus.rs` vérifie les lectures discontinues, les adresses au-delà de 4 Gio et la limite de `u64` via l’API publique. Aucun fichier de données ni accès réseau requis pour les scénarios.

`cargo test --locked --test lecture` couvre T06 sur pages simulées, la commande T10 locale et les fins de flux age autour des multiples de 64 Kio.

`cargo test --locked --test cache` contrôle la promotion et l’éviction LRU à la 33e page de 1 Mio, puis la relecture systématique des pages invalides sans restitution.

## Simulation S3

Dans un environnement virtuel hors dépôt, installer `python -m pip install 'moto[server]==5.2.7'`. Après `cargo build --locked`, exécuter `python tests/moto_local.py target/debug/guuu`. Le serveur éphémère sur 127.0.0.1 vérifie Range et If-Match, puis simule un statut 200 inattendu. Le bucket doit être vide après chaque scénario. Les sorties du client sont capturées sans affichage. Ce test ne qualifie aucun fournisseur réel.

## Coffre Linux jetable

Lancer `tests/isolated.sh` avec Bash, Cargo, Python 3, OpenSSL, D-Bus, GNOME Keyring et un tmpfs accessible sous `/dev/shm`. Après compilation, le script démarre un bus privé avec un profil temporaire, déverrouille le trousseau par un mot de passe aléatoire transmis par tube, puis exécute le test ignoré `isolated_vault` et `guuu identity-demo`. Les sorties de ces deux commandes restent masquées. Ne pas définir `GUUU_ISOLATED` dans une session de bureau.

## Publication SQLite

`cargo test --locked --test publication` utilise une base temporaire par scénario. T04 synchronise deux écrivains sur des connexions distinctes. T05 ignore la réponse puis rouvre la base et réessaie la même publication. T07 remplace directement le pointeur par un ancien état ou celui d’un autre espace et vérifie aussi le refus d’un lecteur sans droit. Ces simulations locales ne mesurent pas les garanties d’un service distant.
