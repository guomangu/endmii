# GUUU

GUUU vise à réunir plusieurs espaces S3 chiffrés dans un client Rust. Le prototype teste les lectures aléatoires locales sans compte S3.

## Vérifier 100 plages

```sh
cargo run --release --locked
cargo run --release --locked -- 16777216
```

La commande accepte une taille positive en octets (8 Mio + 37 par défaut). Prévoir assez de disque pour le fichier temporaire chiffré avec age. La clé reste en mémoire. La bibliothèque age 0.13 déprécie X25519 en raison de sa vulnérabilité aux attaques quantiques. Ce prototype réserve cette identité aux données synthétiques jetables. Le manifeste calculé sur place sert de référence pour cette exécution.

Le contrôle T10 compare les octets déchiffrés au corpus sur 100 plages déterministes, dont le début, la fin et les frontières de 64 Kio et 1 Mio si la taille le permet. Le p95 mesure le déplacement et la lecture, hors comparaison. Le compteur chiffré inclut l’ouverture du lecteur et exclut la construction du manifeste. Ces mesures locales ne couvrent ni le réseau ni le décodage vidéo.

Chaque lecteur conserve au plus 32 pages chiffrées de 1 Mio et évince la moins récemment utilisée (LRU). Les chargements réussis comptent les pages vérifiées depuis la source, y compris les rechargements après éviction. Une lecture servie par le cache ne les incrémente pas. Pour comparer deux versions, répéter la même commande en mode release sur la même machine avec une taille identique. Chaque exécution démarre avec un cache applicatif vide. Utiliser 67108864 octets pour dépasser la capacité du cache.

## Simuler S3 sur la boucle locale

Dans un environnement Python avec `moto[server]==5.2.7`, lancer le scénario isolé.

```sh
cargo build --locked
python tests/moto_local.py target/debug/guuu
```

La commande `guuu s3-local PORT [octets]` cible exclusivement un simulateur Moto jetable. Elle génère le chiffré et son manifeste localement, envoie le chiffré puis rejoue T10 avec des lectures HTTP par plages. Elle tente de supprimer l’objet même si la lecture échoue. Vérifier le code de sortie en plus du message `T10 s3-local OK`.

Le prototype utilise rusty-s3 0.12 pour la signature et ureq 3 pour le transport HTTP sans TLS sur boucle locale. Le compteur mesure les octets chiffrés lus, hors envoi et en-têtes HTTP. Cet essai ne valide ni le SDK AWS, ni les identifiants réels, ni la compatibilité avec un fournisseur distant.

## Reproduire une plage

Cet exemple génère neuf octets à partir de la position 7 sans lire le début du corpus.

```rust
fn main() -> std::io::Result<()> {
    let mut plage = [0; 9];
    guuu::fill_at(7, &mut plage)?;
    assert_eq!(plage, [0, 0x9e, 0x37, 0x79, 0xb9, 0x7f, 0x4a, 0x7c, 0x15]);
    Ok(())
}
```

Le motif est prévisible. Réserver ces données aux tests et ne jamais en dériver de clés.

## Valider

Depuis la racine du projet, avec Rust édition 2024, rustfmt et Clippy, exécuter les commandes suivantes.

```sh
cargo build --locked
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

Cargo produit les artefacts locaux dans `target/`, exclu de Git.

## Vérifier l’identité dans une session jetable

Sous Linux, utiliser `bash tests/isolated.sh` avec D-Bus, GNOME Keyring et `/usr/bin/secret-tool`. La commande `guuu identity-demo` exige `GUUU_ISOLATED=1` et une adresse de bus de session. Ces variables ne garantissent pas à elles seules l’isolation. Réserver la commande au script et ne jamais la lancer sur le trousseau personnel.

La démonstration crée une identité synthétique, la relit depuis un profil temporaire du coffre puis efface cette entrée. Elle restaure le kit chiffré, compare l’empreinte des deux clés publiques à la référence initiale et vérifie une invitation signée de lecture sans connexion réseau. Le kit et sa clé de récupération restent en mémoire. Ce test ne couvre ni le redémarrage du poste ni la vérification des empreintes entre deux personnes.

## Vérifier la publication locale

Lancer `cargo test --locked --test publication` pour contrôler trois scénarios sur SQLite embarqué. Deux auteurs concurrents sur la même base ne peuvent faire avancer le pointeur qu’une fois (T04). Rejouer une publication après perte de sa confirmation ne duplique pas la révision et ne ramène pas le pointeur en arrière (T05). Un lecteur refuse un recul depuis son dernier état fiable, un autre espace ou un catalogue auquel il n’a pas accès (T07).

Le [protocole local](src/README.md#publication-conditionnelle) traite le contenu du catalogue comme des octets opaques. Le schéma métier des dossiers, fichiers et preuves reste à implémenter. Les tests ne valident ni la persistance du dernier état fiable après redémarrage ni les écritures conditionnelles S3.

## Repères

- [Cahier des charges](CAHIER_DES_CHARGES.md), [choix techniques](DECISION.md) et [jalons ouverts](ROADMAP.md)
- [Cœur Rust et CLI dans src/](src/README.md) et [tests d’intégration](tests/README.md)
