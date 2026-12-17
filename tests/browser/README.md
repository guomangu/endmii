# Aperçu web

Voir la [matrice des actions](ACTIONS.md) pour distinguer aperçu, profil isolé et vérifications manuelles.
À 320 et 1440 pixels, `preview.mjs` injecte uniquement un pont Tauri de test pour vérifier l’accueil verrouillé, le maintien du déverrouillage local et l’appel à `open_portable`. Le dialogue Linux démarre un import et un export fictifs sans accès HTTP. Le test vérifie la conservation des champs après annulation du sélecteur, leur effacement explicite, puis la pause, la réouverture, la reprise et l’annulation du transfert. Il ne lance pas le navigateur système.

Depuis `ui/`, lancer `npm ci && npm run build && npx vite preview --host 127.0.0.1 --port 1420 --strictPort`. Dans un autre terminal sous `tests/browser/`, lancer `npm ci`, puis `npx playwright install chromium --only-shell` si Chromium manque, et `npm test`. npm génère `node_modules/`, ignoré par Git.

Avec Node.js 22.23.4, `npm test` commence par les tests purs de [tree.ts](../../ui/tree.ts). Pour les exécuter seuls, lancer `node --experimental-strip-types --test tree.test.mjs`. Ils couvrent les dossiers vides, les copies orphelines, les parents en attente ou d’une autre destination et la recherche globale par nom. Le filtre de destination reste appliqué dans Vue.

`node --experimental-strip-types --test metadata.test.mjs` vérifie [metadata.ts](../../ui/metadata.ts) en mémoire. Les tests contrôlent l’ordre des groupes, les indices de tableaux, les valeurs vides et la combinaison des critères par ET. Chaque paire clé et valeur doit correspondre à une même ligne. Le chemin accepte un préfixe de groupe ou un fragment sans distinction de casse.

`node --experimental-strip-types --test tracks.test.mjs` vérifie [tracks.ts](../../ui/tracks.ts). Les pistes audio et les sous-titres gardent leurs indices FFprobe globaux, leur langue et leur titre. Le test contrôle les données absentes ou invalides et le type MIME attendu après remuxage, notamment MP4 pour MKV H.264 et Ogg vidéo pour OGV. Il ne lance aucun décodeur.

Dans les vues vides sur ordinateur et mobile, les sélecteurs de pistes audio et de sous-titres doivent rester absents sans lecteur.

`preview.mjs` utilise Chromium à 1440 × 900, 1024 × 768, 390 × 844 et 320 × 640. Il contrôle la largeur, la recherche, les filtres et la fermeture du dialogue de création. L’aperçu doit signaler les limites natives et empêcher la création. Dans l’onglet S3, il vérifie l’état vide, la portée globale de la recherche, le retour à Racine S3, les filtres Dossiers et Vidéos uniquement, la réinitialisation sans quitter l’onglet et le retour à Mon Drive. Mon Drive présente un unique bouton Importer désactivé. L’onglet S3 ne propose aucun import. Aucun des deux écrans ne doit proposer de destination d’import ni de bouton Réessayer.

L’aperçu Vue démarre deux fois par largeur, avec un fragment invalide puis sans fragment. Le fragment invalide doit disparaître de l’adresse. La bibliothèque doit rester vide, les actions Actualiser et Verrouiller désactivées et les commandes de session web absentes. Le test observe les requêtes vers `/api/` pendant tout le parcours et échoue au premier appel constaté. Il n’utilise aucun jeton valide et ne remplace aucune réponse.

Dans Réglages, vérifier la sélection des thèmes sombre et clair, la fermeture par Échap puis par le bouton Fermer et la persistance du choix après rechargement. L’aperçu ne doit proposer ni connexion S3 active ni choix de fichier de configuration.

À chaque largeur et dans chaque thème, ouvrir Diffusion locale et vérifier le message de restriction au bureau. Les sélecteurs doivent être vides, le consentement décoché et les commandes de découverte et de démarrage désactivées. Les contrôles de page et de lecture sont absents sans contenu ni session. Vérifier la largeur du dialogue et sa fermeture par le bouton puis par Échap. Vérifier la présence des durées de 30 et 180 minutes et l’absence de l’option 12 heures dans l’aperçu Web. Le test ne lance aucune recherche réseau.

À 320 et 1440 pixels, `preview.mjs` appelle `cast.mjs` avec un pont Tauri Linux simulé. Le test vérifie que changer la durée révoque le consentement, que la fermeture du dialogue laisse les commandes accessibles et que la pause système se reflète dans l’interface. Les expirations par état du récepteur et par horloge accélérée à 12 heures rétablissent le choix de 30 minutes sans consentement. Aucun bus ni récepteur réel n’intervient.

Aux mêmes dimensions et dans les deux thèmes, ajouter deux critères de métadonnées, en retirer un puis réinitialiser. Dans l’aperçu vide, contrôler le passage de la liste vide à Aucun résultat puis le retour à l’état initial. Aucun appel de fournisseur ni analyse de fichier ne sont nécessaires.

Dans les vues vides Mon Drive et S3, le test vérifie qu’aucun bouton Exporter, dialogue de confirmation ou choix de destination n’est accessible. Les deux vues doivent aussi exclure la copie et sa confirmation, les étiquettes de destination et toute option réelle ou sélection active, même dans un formulaire masqué. Il répète ces contrôles après réinitialisation des filtres et retour à la vue locale.

Le parcours visite Images, Musique, Vidéos et Documents. Dans chaque catégorie, il vérifie le titre, la recherche et sa remise à zéro, puis l’absence de ligne et de dialogue de détail ouvert. Il revient à Mon Drive avant de passer à S3.

Aux quatre largeurs, ouvrir Partage depuis les catégories puis depuis Mon Drive. Vérifier la navigation active, le message d’indisponibilité native et l’absence de formulaires, de carte, de membres, d’espaces et de commandes pour les pièces jointes. Contrôler le retour à Mon Drive puis à S3. Les invitations et les droits des appareils nécessitent un [parcours natif distinct](../README.md#partage-sur-le-bureau).

Pour le contrôle natif séparé, ouvrir une ligne par `.list .row > button:first-child`. Dans `dialog[aria-labelledby="detail-title"]`, vérifier `.source-label` et le contenu adapté (`video`, `audio`, `img`, `pre` ou `.pdf-page img`). Vérifier Précédente et Suivante sur un PDF de plusieurs pages.

Les tests de l’aperçu Vue ne contactent aucun stockage distant. Aucun fichier ni appel Tauri n’est simulé. Le parcours isolé ci-dessous utilise le vrai coffre.

## Guide et compagnon web

`npm test` lance aussi `static.mjs`, qui sert uniquement les six ressources HTML, CSS et JavaScript nécessaires depuis `web/`, sur un port éphémère de 127.0.0.1 libéré en fin de test. Aux deux largeurs, il contrôle le lien vers le guide, les commandes de vérification et les cibles de téléchargement. Les archives et signatures générées séparément ne sont ni téléchargées ni validées par ce parcours.

Le compagnon doit refuser une session sans jeton ou avec un fragment invalide, effacer le fragment et ne déclencher aucune requête API. La bibliothèque reste masquée. Sans jeton, changer le thème reste possible sans requête API ni écriture dans les stockages local et de session du navigateur. Le rechargement rétablit le thème clair. L’aperçu Vue ne propose aucune commande de démarrage du compagnon. Le scénario avec une session autorisée relève de la validation native.

## Session complète isolée sous Linux

Après construction du bureau avec l’interface embarquée, installer les dépendances Playwright ci-dessus. Prévoir Xvfb, tauri-driver, WebKitWebDriver, Python 3, OpenSSL, D-Bus, GNOME Keyring et secret-tool dans le PATH. Depuis la racine du dépôt, lancer le scénario distinct de `npm test` avec le chemin du binaire à qualifier.

```sh
bash tests/browser/full.sh target/desktop/debug/guuu-desktop
```

`full.sh` utilise le [lanceur isolé commun](../native/README.md) pour créer un profil privé en mémoire sous `/dev/shm`, un bus sans activation des services du poste, un trousseau jetable et un affichage Xvfb sans accès TCP. Le parcours sélectionne « Déverrouiller » dans le coffre local pour démarrer la session Web. Le script conserve les chemins des ressources système et du cache Chromium. Les variables de configuration S3 ne sont pas transmises. Aucun besoin de Vite.

`full.mjs` réserve deux numéros de port éphémères pour WebDriver. Le scénario déverrouille le bureau, crée un dossier, vérifie le consentement avant activation et ouvre le lien réel dans Chromium. Il contrôle la disparition du fragment, les deux thèmes et la création de dossiers à 1 440 et 390 pixels, puis vérifie leur présence dans le bureau, la fermeture du service et le verrouillage. Avant verrouillage, il démarre aussi le compagnon en 390 × 844, vérifie la bibliothèque vide et les deux thèmes, puis attend la réponse HTTP 204 à Quitter et le retrait du lien côté bureau au prochain contrôle périodique de cinq secondes. Aucun fichier utilisateur ni service distant n’intervient.

Un succès correspond uniquement au binaire testé. Ce parcours ne couvre pas les médias, S3 ni l’expiration de trois heures. Le diagnostic indique la phase en échec. Ne pas activer les traces, captures ou journaux de débogage contenant le lien privé.

## Relais HTTPS local

Le test statique du site se trouve dans gateway/test_gateway.py.

## Accueil Windows

Après installation de Playwright et de Chromium, depuis la racine du projet sur Linux, compiler le lanceur pour l’hôte et tester son serveur embarqué.

```sh
cargo build --locked --manifest-path windows/Cargo.toml
node tests/browser/windows.mjs "$PWD/windows/target/debug/guuu-windows"
```

windows.mjs vérifie le passage au client local en trois largeurs sans sortie réseau.

## Ouverture à froid via HTTPS

Lancer `node tests/browser/cold-https.mjs` après installation de Playwright et Chromium, avec OpenSSL disponible. Deux serveurs temporaires sur la boucle locale séparent le client et le stockage simulé. Le test ajoute 100 ms à chaque OPTIONS et GET en HTTP/1.1. Ajouter `--http2` pour comparer avec le multiplexage HTTP/2. Le navigateur limite lui-même le nombre de connexions. Les 500 fiches de films de 4 Go et les 20 dossiers sont chiffrés avant le chronométrage. La mesure commence à la connexion et s’arrête au premier affichage des dossiers. La rubrique Vidéos doit ensuite contenir les 500 fichiers. Aucune vidéo réelle et aucun accès S3 externe. Le serveur ne vérifie pas les signatures.

Mesures du 17 décembre 2026 avec 20 dossiers, 500 films fictifs de 4 Go, 523 OPTIONS et 523 GET, zéro bloc vidéo. Entre `6190c7c` et `96d8351`, HTTP/1.1 est resté proche de 18,6 s (6 requêtes simultanées). En HTTP/2 le temps est passé de 7,906 à 4,532 s (16 puis 32 requêtes simultanées). Essai local unique par configuration, sans garantie du débit ni du protocole d’un fournisseur. La latence et le nombre d’événements du journal déterminent le coût de la première ouverture.
