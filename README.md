# GUUU

GUUU vise à réunir plusieurs espaces S3 chiffrés dans un client Rust. Le lot 0 fournit une bibliothèque de test locale pour vérifier les futures lectures aléatoires sans compte S3.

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

## Repères

- [Cahier des charges](CAHIER_DES_CHARGES.md), [choix techniques](DECISION.md) et [jalons ouverts](ROADMAP.md)
- [Générateur dans src/](src/README.md) et [tests d’intégration](tests/README.md)
