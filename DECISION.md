# Choix du prototype GUUU

Le 16 décembre 2026, sur Ultramarine 44 x86_64 avec rustc 1.100.0. Le dépôt initial contient le cahier GUUU v1.0 seul. Aucun code applicatif à reprendre.

## Comparaison

- [rclone crypt](https://rclone.org/crypt/) v1.75.2 ([MIT](https://rclone.org/licence/)) convient au montage avec secret de groupe. Sur stockage local jetable, après `copyto` de 8 388 608 octets synthétiques produits par `random.Random(42).randbytes(8388608)`, l’objet chiffré occupe 8 390 688 octets. Les sorties de `cat --offset 1048573 --count 131077` et de `cat` intégral correspondent au clair selon `cmp`. Le secret partagé impose une rotation collective et ne distingue pas les auteurs du catalogue.
- [Peergos web-ui v1.46.0](https://github.com/Peergos/web-ui/releases/tag/v1.46.0) ([GPL v3](https://github.com/Peergos/web-ui/blob/v1.46.0/LICENSE)) reste une référence de partage si un serveur Peergos devient acceptable. Son exploitation ajouterait un service à maintenir. Aucun composant repris.
- Retenir Rust et [age 0.13.0](https://docs.rs/crate/age/0.13.0) (MIT ou Apache-2.0) pour éprouver la lecture aléatoire locale avant S3. Déléguer le chiffrement à age. Le coût propre à GUUU reste la gestion des identités, des publications signées, des conflits et de la récupération.

## Limites

Aucun fournisseur de test désigné. Montage vidéo, comparaison de comptes, restauration sur poste vierge, exécution de Peergos, essais S3 et scénario invitation, double dépôt et révocation restent à vérifier. Le choix reste provisoire jusqu’aux mesures de lecture et aux tests de partage du cahier.
