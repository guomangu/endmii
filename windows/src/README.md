# Lanceur Windows

Le module partagé server.rs sert aussi les fichiers du [client S3 autonome](../../portable/README.md) sous /portable/ avec une politique de sécurité distincte. La table est créée par ../embed.rs à la compilation. Vérifier le chargement de tous les modules et le refus des autres chemins.

`main.rs` écoute sur un port éphémère IPv4 de boucle locale. Il n’accepte que le lancement sans argument sous Windows, la paire exacte `--open-link guuu://open` sous Windows, le contrôle autonome `--self-test` ou l’aperçu `--preview`. Ce dernier affiche uniquement l’URL locale de départ, utilisable sur un hôte Linux pour les tests.

`launch.rs` recherche Edge dans les dossiers système du poste, puis utilise ShellExecuteW si nécessaire. Seules la racine locale et la route fixe `/portable/`, sans paramètre ni fragment, peuvent être transmises au navigateur. `server.rs` sert l’accueil et les ressources portables embarquées par GET et HEAD pendant cinq minutes, vérifie Host et borne à seize les requêtes simultanées. Il ne reçoit aucun formulaire.

Sous Linux, `DesktopServer::start()` lie une instance au cycle de vie de la fenêtre privée WebKitGTK. Seules les routes autorisées de `/portable/` répondent. La fermeture arrête le serveur et ses connexions, même en présence de préconnexions inactives. Le test `desktop_window_owns_private_listener` vérifie l’accès aux ressources, le refus des autres routes, l’arrêt et la réouverture sur boucle locale. Le délai Windows ne concerne pas cette fenêtre.

Depuis `windows/`, lancer `cargo test --locked` et `cargo clippy --locked --all-targets -- -D warnings`. Pour compiler les appels Win32 et leurs tests, utiliser la [cible Windows](../README.md#compilation-et-validation).

Le client portable autorise les workers de même origine et les médias locaux ou Blob. La route /portable/media-sw.js fournit le script classique avec une politique interdisant ses connexions réseau. Le serveur ne fournit aucun flux /portable/__media/. Le worker traite ces URL dans le navigateur. Exécuter `cargo test --locked portable_worker` depuis windows après une modification de la politique ou des ressources.
