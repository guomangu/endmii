# Hébergement GUUU et liens chiffrés

`guuu.py` sert les fichiers du [client portable](../portable/README.md) et répond à `/` avec une page HTML de démarrage (HTTP 200). Elle ouvre le document `/portable/index.html` par navigation réelle sur la même origine afin de garder la portée du service worker, en préservant le fragment local. Un lien direct reste disponible sans JavaScript. Les routes `/portable` et `/s/` conservent leur destination `/portable/`. Le fragment du lien reste côté navigateur. Le service ne détient aucun accès S3 et ne propose aucune API de compte. Le stockage facultatif de liens ne reçoit que des enveloppes déjà chiffrées et des paramètres de durée ou d’usage.

La passerelle envoie `Permissions-Policy: microphone=()` sur l’accueil et le client. Vérifier avec `python3 -m unittest discover -s gateway`. Pour une archive statique hébergée ailleurs, configurer cet en-tête côté serveur. Les tests Chromium de connexion et de lecture utilisent un serveur local sans cet en-tête et refusent les permissions du navigateur.

## Diagnostic

Si le profil habituel échoue alors que la navigation privée fonctionne, ouvrir `/portable/diagnostic.html`. Cette page vérifie les deux chemins par HEAD et indique si un service worker couvre la racine. Le bouton facultatif envoie une demande de suppression du seul cache HTTP du site après contrôle de l’origine. Il ne supprime ni les cookies ni le stockage local et ne désinscrit aucun service worker. Ne pas mettre en cache ces réponses sur le frontal.

## Déploiement facultatif

Le [client Web unique](../packaging/README.md) fonctionne directement avec S3 sur un serveur HTTPS statique compatible. Pour ajouter la passerelle, extraire le contenu vérifié de `guuu-web.zip` dans le dossier `portable/` voisin de `guuu.py`. Le script et la base SQLite restent hors de l’archive publique. Ne jamais servir le dossier contenant la base comme racine statique.

Installer `guuu.py` et le dossier `portable/` à côté, avec Python 3 et SQLite. Sans `GUUU_LINKS_DIR`, le serveur reste statique. L’unité utilisateur `guuu-gateway.service` active les liens dans `~/.local/state/guuu-links`. Le dossier appartient à l’utilisateur du service, en mode 0700, et la base `links.sqlite3` en mode 0600. Aucun lien symbolique. Les anciennes bases restent séparées.

Le frontal HTTPS transmet le trafic sur le port 8888 depuis la boucle locale ou le couple réseau `GUUU_PROXY_PAIR`. Transmettre le nom public exact dans Host, sans port, avec X-Forwarded-Proto https, Origin, Content-Type et Content-Length. Accepter POST et OPTIONS avec des corps jusqu’à 4 195 328 octets, sans compression ni transfert segmenté vers le processus Python. Ne pas enregistrer les corps ou identifiants. Vérifier les règles du frontal avant activation.

Pour la PWA, copier aussi `portable/manifest.webmanifest`, `guuu-192.png` et `guuu-512.png` avec le client. Servir en HTTPS au chemin `/portable/`. Le manifeste doit conserver le type `application/manifest+json`. Tester le lancement après installation dans un profil Chrome vierge, puis la coupure et la reprise réseau. L’identité de l’application est liée au domaine.

Préserver les CSP, le type JavaScript et le chemin de `/portable/media-sw.js`. Ce service worker ne se connecte pas au réseau. Le serveur ne résout jamais les URL temporaires `/portable/__media/`.

## Taille des segments TCP sous Linux

Sans `GUUU_TCP_MAXSEG`, la passerelle conserve le réglage TCP du système. Si le diagnostic révèle un problème de taille de segments sur le trajet entre le proxy et la passerelle, cette variable permet de fixer `TCP_MAXSEG` en octets sur la socket d’écoute avant `bind`. Elle ne modifie ni la liaison entre le navigateur et le proxy ni les échanges directs avec S3. Une erreur `ERR_FAILED` ne suffit pas à justifier ce réglage.

La valeur doit être un entier décimal de 88 à 32767 inclus, écrit en chiffres ASCII, sans signe, espaces ni zéro initial. Une valeur vide est invalide. Pour essayer 1200 octets, ajouter uniquement à la surcharge systemd utilisateur de `guuu-gateway.service` la configuration suivante.

```ini
[Service]
Environment=GUUU_TCP_MAXSEG=1200
```

Recharger la configuration systemd utilisateur et redémarrer cette seule unité. Comparer les requêtes sur le même trajet avant et après le changement. Pour revenir au comportement par défaut, retirer la ligne de la surcharge, puis répéter le rechargement et le redémarrage.

## Domaine personnalisé

À défaut de configuration, le service accepte le nom public `guuu.fr`. Pour héberger vos liens sur votre domaine, créez son enregistrement DNS, configurez le certificat TLS et dirigez les routes API vers cette instance. Le client Web peut être installé sur un autre domaine. Dans ce cas, ajouter les origines exactes des clients Web de création et de réception à `GUUU_ALLOWED_ORIGINS`. Dans une surcharge de l’unité utilisateur, adaptez cet exemple à votre domaine.

```ini
[Service]
Environment=GUUU_PUBLIC_ORIGIN=https://links.example.org
Environment=GUUU_ALLOWED_ORIGINS=https://client.example.org,https://guuu.fr
```

La première variable fixe le seul hôte accepté par le frontal applicatif. La seconde permet aux sites indiqués de créer ou consulter des liens sur ce serveur depuis leur navigateur. Elle n’ajoute aucun hôte HTTP. Omettez-la pour un hébergement autonome sans accès implicite depuis guuu.fr. Seuls le site configuré et les clients locaux intégrés restent alors autorisés.

Chaque origine doit être une adresse HTTPS avec un nom DNS public ASCII. Le serveur convertit les majuscules et retire une éventuelle barre finale. Il refuse les jokers, IP, ports explicites, identifiants, chemins, paramètres, fragments, suffixes locaux ou réservés et le domaine virtuel Android. Une mauvaise configuration interrompt le démarrage. La vérification est syntaxique, sans résolution DNS.

Après modification, recharger la configuration systemd utilisateur et redémarrer l’instance concernée. Vérifier avec des liens fictifs que `/s/` redirige vers `/portable/` sur le même hôte et que les requêtes OPTIONS et POST fonctionnent depuis chaque origine autorisée. Configurer ensuite séparément le site de réception et l’origine de ce relais dans **Adresse publique des liens**. Pour le client intégré à la passerelle, choisir le chemin `/portable/` sur un domaine personnalisé.

En migration, conserver l’ancien domaine, son certificat et sa base jusqu’à expiration ou révocation des liens émis. Servir le nouveau domaine avec une autre instance, un port local distinct et son propre `GUUU_LINKS_DIR`. Ne pas rediriger les liens d’un domaine vers l’autre. Le navigateur pourrait transmettre le fragment à la nouvelle page. Un ancien lien ne change pas d’origine lorsque le paramètre du client est modifié.

## Contrat des liens

Ces routes concernent les anciens liens et le relais avancé. Le [partage direct](../portable/README.md#liens-de-lecture) stocke le manifeste chiffré sur S3. Les kits et invitations peuvent aussi être transmis par fichier sans contacter cette passerelle.

Les routes acceptent du JSON par POST uniquement. Les origines admises sont le site public configuré, les origines supplémentaires explicites, `https://appassets.androidplatform.net` et `http://127.0.0.1:port`. CORS limite les navigateurs mais ne constitue pas une authentification des clients.

- `/portable/links` reçoit box (base64url canonique sans remplissage, au plus 4 194 304 caractères), ttl (1 à 604 800 secondes, ou `null` pour une adresse permanente si once vaut false) et once (booléen). La réponse contient id, readKey et token, indépendants et aléatoires sur 256 bits. Seules les empreintes des secrets de lecture et de gestion sont conservées. Le token autorise la révocation et, pour les liens réutilisables, le remplacement de la boîte.
- `/portable/links/read` exige id et readKey. La réponse contient box, version (initialement 1) et expires (échéance Unix en millisecondes). Pour une lecture unique, la première demande renvoie 409. Après confirmation explicite avec `confirm: true`, la consommation est validée en transaction avant l’envoi de box. Une perte de connexion après validation peut donc consommer le lien.
- `/portable/links/update` exige id, token, box et version attendue. La boîte suit les règles de création. Le remplacement atomique renvoie `ok: true`, la nouvelle version et expires inchangé. Un usage unique ou une version dépassée donne 409. Relire le lien et vérifier la sélection avant toute nouvelle tentative. Un lien expiré ou révoqué ne peut pas être recréé par cette route. Les copies déjà obtenues ne changent pas.
- `/portable/links/revoke` exige id et token. La révocation ne récupère pas les données déjà lues. Une référence absente, expirée, consommée ou un secret incorrect donnent 404.

La passerelle limite les liens à 10 000 lignes et 256 Mio de boîtes encodées, hors index et journal SQLite. Les adresses sans échéance partagent un sous-quota de 1 000 lignes et 64 Mio, contrôlé aussi au remplacement. Leur valeur expires est 8640000000000000. La passerelle ne peut pas renouveler les autorisations S3. Elle vérifie l’expiration à chaque lecture et nettoie les lignes expirées chaque minute. Le serveur limite les requêtes de liens par processus à 240 par minute glissante, dont 60 créations et mises à jour cumulées, et quatre POST en parallèle. Un quota atteint renvoie 429. Les ressources statiques restent disponibles indépendamment de ce quota.

## Migration SQLite

Arrêter le processus avant le remplacement et sauvegarder la base fermée dans un emplacement privé. Au démarrage, la passerelle crée la colonne version sous verrou d’écriture si elle manque. Les liens existants prennent la version 1 sans changement des secrets ni de l’échéance. Les redémarrages conservent les versions ultérieures. Éviter de relancer une ancienne passerelle sur la base migrée, car ses insertions attendent six colonnes. Une restauration d’une ancienne copie pourrait réactiver des liens révoqués entre-temps.

## Validation

Lancer `python3 -B -m unittest discover -s gateway -v` depuis la racine du projet. Les tests emploient des dossiers temporaires, des enveloppes factices et la boucle locale. Contrôler notamment la concurrence sur un lien à usage unique, la révocation, l’expiration, les permissions et le refus des anciennes routes de compte.

## Appairage éphémère

Ce service concerne les anciens liens et le mode avancé par relais. Le [mode direct par défaut](../portable/README.md#recevoir-un-accès-et-associer-deux-appareils) utilise uniquement S3 pour échanger les messages.

En cas de blocage après changement de domaine, vérifier sur une instance de test que `OPTIONS /portable/links/pair` avec `Origin` du client Web, `Access-Control-Request-Method: POST` et `Access-Control-Request-Headers: content-type` renvoie 204 et cette origine exacte. Une réponse 501 peut signaler un frontal qui ne traite pas OPTIONS. En cas de 403, contrôler le Host transmis, le protocole HTTPS et la liste des origines autorisées. Ne pas ajouter de joker. Le QR et le lien doivent conserver le même domaine et le fragment privé. Les domaines personnalisés s’ouvrent dans le navigateur ou par collage dans GUUU. Seul guuu.fr bénéficie de l’association Android vérifiée de cette distribution.

Depuis `gateway/`, `python3 -m unittest test_gateway.LinkAPI.test_pair_custom_domain_and_return_to_default` vérifie les requêtes préalables, les échanges sur domaine personnalisé, les refus et le retour à l’origine par défaut. Les origines des clients sont simulées, sans frontal TLS ni appareil réel.

`POST /portable/links/pair` reçoit `{offer}` et retourne trois valeurs aléatoires de 256 bits, `id`, `sender` et `receiver`. La base conserve leurs empreintes et les enveloppes opaques pendant 120 secondes au maximum d’accès, sans renouvellement. Les enregistrements expirés sont ensuite purgés au nettoyage périodique. Les enveloppes utilisent le base64url canonique sans remplissage et sont limitées chacune à 16 384 caractères. Le client vérifie les preuves cryptographiques et le consentement des deux personnes avant tout transfert.

Les sous-routes reçoivent `{id,key}`, où key désigne le secret du rôle. Pour `answer`, `accept` et `deliver`, fournir aussi `box`. Le destinataire lit offer par `poll`, puis envoie answer et accept dans cet ordre. L’émetteur lit ces valeurs par `poll`, puis transmet deliver. La première lecture finale par le destinataire consomme le message avant la réponse. Les deux rôles peuvent utiliser `cancel`. Un rejeu ou une transition invalide renvoie 409, une référence inconnue ou expirée renvoie 404.

La table SQLite accepte 128 appairages simultanés. Les créations utilisent le quota commun des liens. Les requêtes poll disposent d’un quota distinct de 2 400 par minute glissante et de 150 par secret authentifié. Interroger à intervalles d’une seconde. Les tests de concurrence utilisent exclusivement une base temporaire.

## Association Android

Sur guuu.fr uniquement, le frontal HTTPS doit transmettre aussi `/.well-known/assetlinks.json` à cette passerelle sans redirection. Vérifier la réponse JSON 200 et comparer l’empreinte publique SHA-256 du certificat de l’APK signé avec celle du document. La clé de qualification éphémère ne permet pas l’association. Lors d’une rotation, coordonner le renouvellement des certificats avec le [client Android](../android/README.md) et le test d’association.

## Compression des ressources publiques

Le frontal peut transmettre `Accept-Encoding` pour les GET et HEAD. Le serveur propose gzip sur les fichiers texte publics de `portable/` de 1 Kio à 4 Mio, garde `Cache-Control: no-store` et indique `Vary: Accept-Encoding`. Le cache interne de 64 entrées utilise le chemin et la version du fichier. Les PNG, réponses des liens, requêtes entrantes et données S3 en sont exclus. Lancer `python3 -B -m unittest -q` depuis ce dossier. Après publication, contrôler les en-têtes et comparer les octets décompressés à ceux du fichier installé.

## Relais autonome facultatif

`publications.py` est un processus séparé. Ne jamais le configurer avec le
stockage source. Préparer l’utilisateur système dédié de `publications.service`,
un environnement virtuel avec `boto3==1.45.6 (verrou publications-requirements.txt)` et une copie de
`publications.env.example` hors racine Web. Le fichier JSON privé 0600 contient
`access`, `secret` pour la seule lecture GetObject de permanent/v1/ sur la
destination et `owners`, tableau des empreintes calculées hors ligne par
`hash_token('owner','',token)` pour chaque jeton indépendant de 32 octets
aléatoires base64url sans remplissage. Aucun jeton brut dans la configuration.
Préparer un répertoire parent privé 0700, laisser le service créer state.
Réserver WITNESS à un volume distinct fiable, compatible avec le verrouillage
SQLite et les transactions attachées. Assurer sa réplication indépendante.
Le démarrage compare toutes les versions et révocations. Ne jamais restaurer
ensemble deux copies anciennes. Sans témoin actuel de confiance, maintenir le
service arrêté. Pour une sauvegarde cohérente appeler Registry.backup sur un
chemin neuf privé. Tester la restauration hors ligne avant remise en service.

Derrière HTTPS uniquement, configurer nginx sur une origine distincte du client,
sans journalisation des corps, en-têtes, chemins ni cache en amont.

```nginx
location ^~ /portable/publications/v1/ {
    access_log off;
    client_max_body_size 1m;
    proxy_cache off;
    proxy_buffering off;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_pass http://127.0.0.1:8091;
}
```

ENABLED=1 autorise le lancement. SUSPENDED=0 ouvre les lectures et révocations.
CREATE=1 active les publications après qualification. Redémarrer après chaque
modification, y compris rotation de la clé de lecture. Le journal JSON donne
statut, octets et latence sans identité. Surveiller 429, 503 (dont refus S3),
disque, certificat et disponibilité du processus. GUUU_PUBLICATIONS_LIMITS
accepte un objet JSON avec les plafonds entiers objects (1 million), bytes
(1 Tio de références cumulées par propriétaire), drafts (64), links (8 lectures
simultanées par lien), ips (32 requêtes par IP). Les versions retirées comptent
dans le quota. Aucun nettoyage. Les contrôles de vérification portent sur
128 objets à la fois, quatre tâches simultanées. Interroger verify jusqu’à
verified ou erreur. Tester par `python3 -B -m unittest discover -s gateway`.

Pour évaluer les coûts sans donner de droit de liste au service, fournir
un export JSONL indépendant avec une ligne par clé unique de permanent/v1/
(champs key et size en octets). Exécuter dans gateway
`python3 publication_inventory.py sauvegarde.sqlite export.jsonl 0.01`
avec le tarif par Go de la période. Les catégories inactive et unknown sont
des candidats orphelins, susceptibles de refléter un décalage des instantanés.
Ne jamais les utiliser comme autorisation de suppression.

Pour sauvegarder le registre seul, lancer depuis ce dossier
`python3 publication_backup.py /chemin/registry.sqlite /prive/nouvelle.sqlite`.
Choisir un emplacement neuf dans un répertoire privé. La commande utilise
l’API SQLite, refuse un écrasement et contrôle l’intégrité de la copie. En cas
d’échec, écarter la sortie incomplète. Maintenir le témoin courant séparément.
L’inventaire refuse les doublons, les tailles discordantes et les exports où
manque un objet actif. Refaire alors les deux instantanés au repos.

La route de gestion `renew` accepte `id` et `attempt` avant expiration et
prolonge le brouillon de 24 heures. `status` avec tentative indique le nombre
d’octets vérifiés et réservés. Retirer une empreinte propriétaire du fichier
puis redémarrer interdit les nouvelles écritures de ce propriétaire. Les
lectures actives, la consultation, l’annulation et la révocation restent
possibles avec les droits correspondants.
