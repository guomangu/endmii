# Hébergement GUUU et liens chiffrés

`guuu.py` sert les fichiers du [client portable](../portable/README.md) et redirige `/`, `/portable` et `/s/` vers `/portable/`. Le fragment du lien reste côté navigateur. Le service ne détient aucun accès S3 et ne propose aucune API de compte. Le stockage facultatif de liens ne reçoit que des enveloppes déjà chiffrées et des paramètres de durée ou d’usage.

## Déploiement

Installer `guuu.py` et le dossier `portable/` à côté, avec Python 3 et SQLite. Sans `GUUU_LINKS_DIR`, le serveur reste statique. L’unité utilisateur `guuu-gateway.service` active les liens dans `~/.local/state/guuu-links`. Le dossier appartient à l’utilisateur du service, en mode 0700, et la base `links.sqlite3` en mode 0600. Aucun lien symbolique. Les anciennes bases restent séparées.

Le frontal HTTPS transmet le trafic sur le port 8888 depuis la boucle locale ou le couple réseau `GUUU_PROXY_PAIR`. Conserver Host guuu.fr, X-Forwarded-Proto https, Origin, Content-Type et Content-Length. Accepter POST et OPTIONS avec des corps jusqu’à 4 195 328 octets, sans compression ni transfert segmenté vers le processus Python. Ne pas enregistrer les corps ou identifiants. Vérifier les règles du frontal avant activation.

Préserver les CSP, le type JavaScript et le chemin de `/portable/media-sw.js`. Ce service worker ne se connecte pas au réseau. Le serveur ne résout jamais les URL temporaires `/portable/__media/`.

## Contrat des liens

Les routes acceptent du JSON par POST uniquement. Les origines admises sont `https://guuu.fr`, `https://appassets.androidplatform.net` et `http://127.0.0.1:port`. CORS limite les navigateurs mais ne constitue pas une authentification des clients.

- `/portable/links` reçoit box (base64url canonique sans remplissage, au plus 4 194 304 caractères), ttl (1 à 604 800 secondes) et once (booléen). La réponse contient id, readKey et token, indépendants et aléatoires sur 256 bits. Seules les empreintes des secrets de lecture et révocation sont conservées.
- `/portable/links/read` exige id et readKey. Pour une lecture unique, la première demande renvoie 409. Après confirmation explicite avec `confirm: true`, la consommation est validée en transaction avant l’envoi de box. Une perte de connexion après validation peut donc consommer le lien.
- `/portable/links/revoke` exige id et token. La révocation ne récupère pas les données déjà lues. Une référence absente, expirée, consommée ou un secret incorrect donnent 404.

La passerelle limite les liens à 10 000 lignes et 256 Mio de boîtes encodées, hors index et journal SQLite. Elle vérifie l’expiration à chaque lecture et nettoie les lignes expirées chaque minute. Le serveur limite les requêtes de liens par processus à 240 par minute glissante, dont 60 créations, et quatre POST en parallèle. Un quota atteint renvoie 429. Les ressources statiques restent disponibles indépendamment de ce quota.

## Validation

Lancer `python3 -B -m unittest discover -s gateway -v` depuis la racine du projet. Les tests emploient des dossiers temporaires, des enveloppes factices et la boucle locale. Contrôler notamment la concurrence sur un lien à usage unique, la révocation, l’expiration, les permissions et le refus des anciennes routes de compte.

## Appairage éphémère

`POST /portable/links/pair` reçoit `{offer}` et retourne trois valeurs aléatoires de 256 bits, `id`, `sender` et `receiver`. La base conserve leurs empreintes et les enveloppes opaques pendant 120 secondes au maximum d’accès, sans renouvellement. Les enregistrements expirés sont ensuite purgés au nettoyage périodique. Les enveloppes utilisent le base64url canonique sans remplissage et sont limitées chacune à 16 384 caractères. Le client vérifie les preuves cryptographiques et le consentement des deux personnes avant tout transfert.

Les sous-routes reçoivent `{id,key}`, où key désigne le secret du rôle. Pour `answer`, `accept` et `deliver`, fournir aussi `box`. Le destinataire lit offer par `poll`, puis envoie answer et accept dans cet ordre. L’émetteur lit ces valeurs par `poll`, puis transmet deliver. La première lecture finale par le destinataire consomme le message avant la réponse. Les deux rôles peuvent utiliser `cancel`. Un rejeu ou une transition invalide renvoie 409, une référence inconnue ou expirée renvoie 404.

La table SQLite accepte 128 appairages simultanés. Les créations utilisent le quota commun des liens. Les requêtes poll disposent d’un quota distinct de 2 400 par minute glissante et de 150 par secret authentifié. Interroger à intervalles d’une seconde. Les tests de concurrence utilisent exclusivement une base temporaire.
