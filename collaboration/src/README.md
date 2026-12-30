# Journal d’équipe

[lib.rs](lib.rs) expose `append`, `pull` et `revoke` sur une connexion PostgreSQL dédiée à l’appel. Un verrou de ligne par espace sérialise ces opérations. Chaque canal possède sa propre tête qui avance avec le message associé. Une reprise identique retrouve sa séquence après contrôle des droits, même si sa précondition initiale a vieilli. Un membre actif peut relire les époques antérieures de la génération courante par lots de 1 à 128 messages et au plus 2 Mio de charges brutes. Poursuivre après la dernière séquence reçue jusqu’au premier lot vide.

L’appelant de confiance doit authentifier l’organisation, le sujet et l’appareil, garantir la stabilité de la clé enrôlée, vérifier la signature Ed25519 puis transmettre les octets décodés du chiffré et de la signature. Pour reconstituer le message signé v1 de [web-signatures.mjs](../../portable/team/web-signatures.mjs), réencoder la charge en base64 canonique et employer l’époque et l’appareil du message. La clé historique brute occupe 32 octets. Aucune validation cryptographique ni distribution des nouvelles clés dans cette couche. Ne jamais exposer ces appels directement à un client.

Depuis `collaboration/`, exécuter `cargo fmt --check` et `cargo clippy --locked --all-targets -- -D warnings`, puis les [essais PostgreSQL isolés](../README.md).
