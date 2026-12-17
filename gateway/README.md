# Hébergement statique facultatif

Le nom historique du dossier et de l’unité systemd conserve la configuration réseau du poste. guuu.py sert uniquement les fichiers du [client portable](../portable/README.md) et redirige la racine vers /portable/. Aucune API de compte, session distante, clé S3 ou transmission de fichiers du coffre. Les anciennes fiches SQLite restent sur disque, inaccessibles via HTTP. Pour reprendre un compte existant, utiliser ses coordonnées S3 et son mot de passe.

Le service utilisateur écoute sur 8888 et exige les en-têtes HTTPS et Host du frontal guuu.fr. Seuls la boucle locale et le couple réseau GUUU_PROXY_PAIR configuré sont reçus. Installer guuu.py avec portable/ à côté, puis charger guuu-gateway.service et la configuration réseau locale. Un autre hébergement HTTPS du seul dossier portable/ fonctionne aussi, sous réserve d’autoriser cette origine dans CORS du stockage.

Vérifier avec `python3 -B -m unittest discover -s gateway`. Les anciennes routes /api/ et /portable/profile doivent échouer.

La page autorise le service worker de même origine /portable/media-sw.js et les médias de même origine ou Blob. Ce script classique a sa propre politique sans connexion réseau. Conserver les en-têtes CSP, le type JavaScript et le chemin exact derrière le frontal HTTPS. Les URL temporaires /portable/__media/ ne sont jamais résolues par le serveur. Le contrôle `test_worker` vérifie les en-têtes sans ouvrir de port.
