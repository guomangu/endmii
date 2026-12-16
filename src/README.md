# Corpus de test

Dans `lib.rs`, `fill_at` génère directement les octets demandés avec un espace auxiliaire constant. Le bloc v1 de rang n (à partir de zéro) encode n × 0x9e3779b97f4a7c15 modulo 2⁶⁴ sur huit octets en ordre big-endian. Toute plage débordante échoue avant écriture.

Ce motif prévisible permet de comparer des lectures fragmentées. Il ne représente ni une vidéo ni une source d’aléa. Exécuter `cargo test --lib` pour contrôler le vecteur de référence.
