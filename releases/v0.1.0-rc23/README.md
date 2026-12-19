# GUUU v0.1.0-rc23

Préversion intégrant les améliorations du cahier de développement consolidé 04 :

- **Envoi parallèle borné** (`portable/engine.js`) : pipeline de téléversement parallèle borné (4 Mio/bloc), conservation stricte de la chaîne de reprise et avancée du curseur uniquement sur le préfixe contigu confirmé, mode séquentiel de secours et métriques par bloc.
- **Réouverture rapide (lots 1 à 3)** (`portable/local-index.js`, `portable/fast-reopen.js`, `portable/sync.js`) : index local chiffré par profil (IndexedDB/mémoire), coordination de génération distante et rattrapage différentiel, synchronisation en arrière-plan avec coordination inter-onglets (`BroadcastChannel`) sans secrets, et matrice de tests `IDX-01` à `IDX-14`.
- **Connexion automatique facultative** (`portable/auto-login.js`, `portable/browser-password.js`) : consentement explicite par profil et génération, demande silencieuse unique au démarrage, suspension immédiate sur verrouillage, échec ou révocation.
- **Diffusion / Cast** (`portable/cast.js`, `portable/viewer.js`) : diagnostic des sources locales (Blob, Service Worker, loopback), séparation entre diffusion d'onglet et lecture distante native, et bail de relais local E2EE révocable à durée limitée.

## Fichiers vérifiés

- `guuu-web.zip` (84 ressources vérifiées, prévol OK)
- `SHA256SUMS`

> Les paquets natifs Linux (RPM/DEB/tar.gz), Windows ZIP et Android APK signés nécessitent leurs chaînes de compilation et clés de signature respectives.
