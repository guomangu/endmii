# Lanceur Windows

`main.rs` écoute sur un port éphémère IPv4 de boucle locale. Il n’accepte que le lancement sans argument sous Windows, le contrôle autonome `--self-test` ou l’aperçu `--preview`. Ce dernier affiche uniquement l’URL locale de départ, utilisable sur un hôte Linux pour les tests.

`launch.rs` recherche Edge dans les dossiers système du poste, puis utilise ShellExecuteW si nécessaire. Seule la racine locale sans paramètre ni fragment peut être transmise au navigateur. `server.rs` sert les trois fichiers embarqués par GET et HEAD pendant cinq minutes, vérifie Host et borne à seize les requêtes simultanées. Il ne reçoit aucun formulaire.

Depuis `windows/`, lancer `cargo test --locked` et `cargo clippy --locked --all-targets -- -D warnings`. Pour compiler les appels Win32 et leurs tests, utiliser la [cible Windows](../README.md#compilation-et-validation).
