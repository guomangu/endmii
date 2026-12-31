# Aperçu web

## Charge mixte

À la racine, après [préparation de Chromium](../CLOUD_PILOTES.md#préparer-le-poste), installer aussi FFmpeg avec libvpx. Sous Linux, choisir un dossier temporaire hors dépôt avec au moins 6 Gio libres. Aucun compte ou fichier personnel n’est nécessaire.

```sh
TMPDIR=/tmp node tests/browser/mixed.mjs
TMPDIR=/tmp node tests/browser/mixed.mjs --full
```

Pour isoler la seconde passe après une première mesure complète, utiliser `--full --team-only`. La CI utilise le profil court (16 Mio et 8 × 1 Mio). Le [banc complet](mixed.mjs) rejoue successivement 1 Gio et 1 024 × 1 Mio par passe, sans puis avec [deux éditeurs](mixed-editors.mjs). Il écrit une ligne JSON par passe après relecture de chaque octet. Les mesures ne servent pas de seuils de réussite. Voir [le protocole et les résultats](../CLOUD_QUALIFICATION.md#charge-mixte-du-drive).

Le [stockage éphémère](mixed-store.mjs) est réservé à la boucle locale, avec répertoire privé supprimé en fin de scénario. [Deux onglets](mixed-page.js) ouvrent le même Drive chiffré v2. Le premier suspend le gros fichier après un bloc confirmé, ajoute le lot, puis ferme. Le second, déjà muni des mêmes sources, attend la libération du Web Lock, resoumet les deux lots et contrôle la réutilisation du bloc. La liste des fichiers est fournie par Playwright, sans persistance des autorisations de sélection. [Le lecteur et le téléchargement](mixed-media.js) restent dans cet onglet.

## Drive fictif

Le [catalogue et sa corbeille](../../collaboration/README.md#classer-et-restaurer-un-document) nécessitent le lanceur Axum. Le poste local exige l’en-tête `X-Guuu-Catalog: 2` sur `POST /drive-team`. Les clients antérieurs reçoivent un refus explicite 426. Une mutation sur une révision périmée renvoie 409.

Le [Drive de laboratoire relié à Axum](../../collaboration/README.md#espaces-depuis-le-drive) permet de créer des espaces et des documents avec des comptes fictifs. Lancer `bash collaboration/check.sh --drive` depuis la racine. Le Drive ordinaire reste indépendant du relais.

Depuis la racine, lancer `node tests/browser/drive-lab.mjs` et ouvrir l’URL affichée. Arrêter avec Ctrl+C. Le [serveur](drive-lab.mjs) ajoute au HTML de `/drive-lab.html` une entrée de test explicite et la feuille de style du panneau. Le JavaScript du client est servi octet pour octet depuis les sources. La racine ordinaire reste inactive, même avec `?documents=1`. La [simulation](drive-fixture.js) utilise les enveloppes et journaux du Drive avec un transport S3 en mémoire. Seuls les propriétaires créés par cette simulation reçoivent le bouton. Ne fournir aucun secret réel. Voir les [limites de reprise](../../portable/documents/README.md#copie-depuis-le-drive-fictif).

Après [préparation de Chromium](../CLOUD_PILOTES.md#préparer-le-poste), lancer `node --test tests/cloud-drive-copy.mjs` puis `node tests/browser/drive-copy.mjs`. Vérifier aussi l’absence du bouton sur **Exclu.bin** et la fermeture du panneau au verrouillage.
Le test ferme le Drive et son serveur avant de restaurer deux copies dans Documents vierge. Il contrôle les versions, le refus des brouillons, du mot de passe réutilisé, des archives altérées et des mots de passe incorrects.

## Autres parcours

Le parcours [coédition interactive](team.mjs) démarre le tableau local et le relais de test, puis vérifie les trois éditeurs sous Chromium, la coupure, le retrait d’accès, l’export privé et les refus HTTP. Lancer `node tests/browser/team.mjs` après installation des modules navigateur et équipe.

Le [parcours documentaire](cloud-documents.mjs) vérifie aussi le verrouillage, les marqueurs IndexedDB, le refus sur profil peuplé et les branches concurrentes. Les [résultats de qualification](../CLOUD_QUALIFICATION.md) précisent les mesures.

Le [projet du studio](../studio/README.md) se teste avec `node tests/browser/planner.mjs` après compilation. Le scénario vérifie les trois vues au clavier, le rôle lecteur, le retour JSON et la répétition du même calendrier depuis un navigateur configuré au Québec.

Le [studio local](../studio/README.md) se vérifie après compilation avec `node tests/browser/studio.mjs`. Les documents et PDF sont synthétiques, les ressources viennent uniquement des fichiers de test. Après fermeture du studio, le test restaure les annotations chiffrées sur le même PDF, contrôle les pixels du repère, du surlignage et du tracé libre à plusieurs zooms et rotations puis sur la copie PDF distincte. Les gestes souris couvrent aussi Échap et l’annulation du dernier ajout. Il contrôle les refus en cas de révision différente, mot de passe erroné, archive altérée et remplacement avec annotations actives.

Depuis la racine, `node tests/browser/cloud-documents.mjs` utilise des contextes Chromium vierges et intercepte toutes les requêtes. Les modules viennent du disque, aucun serveur ni compte réel ne sont nécessaires. Le parcours couvre le brouillon après fermeture, les versions et la restauration d’une archive sur un autre profil. Installer les dépendances et Chromium comme dans `tests/ci.sh`.

[Captures anonymisées des cinq vues du ZIP](captures/README.md) pour la comparaison T24.
Le contrôle `node tests/browser/capture-test.mjs` vérifie aussi le masquage du texte qui déborde de son cadre et le retour à l’affichage initial. Voir les [contrôles des bords sous charge](#sec-01-masquage-des-captures).

Pour les captures de `views.mjs`, `rc17.mjs` et `upgrade.mjs`, `capture.mjs` masque les champs de mot de passe renseignés, y compris les champs révélés de connexion, les éléments de récupération et de partage ciblés, les codes et QR d’association, les marqueurs `GUUU_PRIVATE_CANARY_`, les signatures S3 et les fragments `#link=`, `#access=`, `#invite=` et `#pair=` repérés dans le texte, les champs et certains attributs (titre, libellé, adresse, source). Les éléments marqués `data-private` sont aussi couverts. Vérifier le masquage en mémoire avec `node tests/browser/capture-test.mjs`. Utiliser uniquement des données fictives et inspecter les images avant diffusion. Le masque ne reconnaît pas le contenu arbitraire des images ou des vidéos.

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


À 320 et 1440 pixels, `preview.mjs` appelle `cast.mjs` avec un pont Tauri Linux simulé. Le panneau de diffusion chiffrée permet de rejoindre Mon Drive sans aucune commande de découverte ou de diffusion en clair.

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

`full.mjs` réserve deux numéros de port de test pour WebDriver. Le scénario déverrouille le bureau, crée un dossier, vérifie le consentement avant activation et ouvre le lien réel dans Chromium. Il contrôle la disparition du fragment, les deux thèmes et la création de dossiers à 1 440 et 390 pixels, puis vérifie leur présence dans le bureau, la fermeture du service et le verrouillage. Avant verrouillage, il démarre aussi le compagnon en 390 × 844, vérifie la bibliothèque vide et les deux thèmes, puis attend la réponse HTTP 204 à Quitter et le retrait du lien côté bureau au prochain contrôle périodique de cinq secondes. Aucun fichier utilisateur ni service distant n’intervient.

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

Lancer `node tests/browser/cold-https.mjs --delay=50` avec Chromium Playwright et OpenSSL. Ajouter `--http2` pour comparer HTTP/2 à HTTP/1.1. Le délai par OPTIONS et GET est réglable de 0 à 1 000 ms (50 par défaut). Deux serveurs temporaires sur la boucle locale séparent le client du stockage simulé. Le serveur ne vérifie pas les signatures.

Les 1 405 événements chiffrés avant mesure représentent 25 dossiers et 1 380 films fictifs de 4 Go, sans blocs vidéo. Depuis le clic de connexion, mesurer le premier dossier visible dans l’aperçu puis la navigation après validation. Contrôler les deux pages de 1 000 et 405 événements, les 1 409 GET, les OPTIONS, le pic simultané et le total des titres du centre Vidéos sans liste de fichiers parallèle. Ces durées dépendent du poste et ne prédisent pas le débit du fournisseur.

## Index chiffré sur stockage HTTPS simulé

Lancer `node tests/browser/index-https.mjs --delay=50` et ajouter `--http2` pour HTTP/2. Le module partagé `synthetic-https.mjs` fournit le même jeu de données que le test à froid. Pour ce scénario, chaque objet possède une taille et un ETag. Seules les créations conditionnelles des fragments et des têtes de l’index sont acceptées en mémoire.

Sans preuve de droits uniformes et de révocation compatible, la construction doit être refusée sans PUT. Dans un contexte Chromium neuf, vérifier la même projection complète avec 1 405 lectures du journal et zéro réutilisation de l’index. Le banc Node isolé `portable/tests/journal-index.mjs` exerce séparément les générations chiffrées en mémoire. Aucun fournisseur réel n’est qualifié.

## Référence RC17 du client portable

Après installation de Playwright comme ci-dessus, servir uniquement le dossier portable depuis la racine du dépôt dans un terminal isolé.

```sh
root=$(mktemp -d)
ln -s "$PWD/portable" "$root/portable"
python3 -m http.server 19417 --bind 127.0.0.1 --directory "$root"
```

Dans un autre terminal à la racine, lancer `node tests/browser/rc17.mjs`. Pour reproduire la référence, servir le dossier portable de la révision `20e72f0`. Chaque largeur démarre sur un profil vierge, sans service worker. Seuls les GET locaux sous /portable/ sont autorisés. Le test vérifie l’accès au formulaire de création et son indication de nouveau mot de passe, sans soumettre de données.

Les PNG et JSON de `target/rc17/` sont locaux, ignorés et remplacés à chaque passage. Le délai mesure le temps depuis la navigation jusqu’au constat de visibilité du bouton. Le nombre d’entrées et les octets reçus estimés par Performance Timing couvrent les chargements terminés à cet instant. Des ressources peuvent encore arriver. Le bilan compte les requêtes interdites et relève les erreurs HTTP, réseau et JavaScript sans URL. Cette mesure couvre le début de T01 uniquement. Elle ne qualifie ni la création et réouverture du coffre ni les échanges S3 ni T02 à T24.

## Aller-retour RC17 et révision locale

Depuis la racine, lancer `node tests/browser/upgrade.mjs` après installation de Playwright et Chromium. Le test exige Git, tar et l’objet Git RC17 `20e72f0` dans le dépôt local. Un clone superficiel de CI peut manquer cet historique. Le banc reste hors de la suite CI standard. Il extrait avec `git archive` le client portable RC17 et celui de `HEAD`. Les changements non commités sont exclus.

Pour chaque coffre v1 puis v2, Chromium utilise un profil temporaire distinct et alterne RC17, HEAD, RC17, HEAD. Le premier passage crée le coffre, mémorise le profil et importe un texte fictif. Le retour RC17 sur le profil migré doit refuser le repère v2 sans requête S3. HEAD doit ensuite rouvrir ce même profil. Un dernier passage RC17 utilise une copie locale antérieure à la migration. Chaque ouverture réussie compare les octets téléchargés et le stockage simulé initial, sans PUT. Playwright intercepte les ressources locales et les requêtes S3 sans serveur à lancer. Les compteurs indiquent les lectures, écritures et octets envoyés à S3. Le délai en millisecondes comprend le temps entre navigation et apparition du fichier.

Les huit captures sont conservées sous `target/upgrade/`, ignoré par Git. Les archives et profils temporaires sont supprimés en fin de test. Ce parcours exclut les caches du service worker, les migrations natives et les fournisseurs réels.

## Vues du client commun

Après installation de Playwright et Chromium, lancer `node tests/browser/views.mjs` depuis la racine. Le navigateur intercepte les ressources du dossier `portable/` et les échanges S3 en mémoire. Aucun serveur local ni compte réel requis. Un WAV synthétique au nom long sert aux cinq vues. Les captures PNG dans `target/views/` sont remplacées à chaque passage.

Le banc de vues lit le préfixe de génération depuis la page du ZIP pour vérifier les modules et styles réellement livrés. Pour T24, partir du ZIP de la même révision et utiliser un dossier neuf. Depuis la racine du dépôt, avec `lot` pointant sur le dossier des distributions vérifiées, exécuter les contrôles suivants.

```bash
node tests/browser/capture-test.mjs &&
  python3 -B packaging/static-zip.py --verify "$lot/guuu-web.zip" &&
  extrait=$(mktemp -d) &&
  python3 -m zipfile -e "$lot/guuu-web.zip" "$extrait" &&
  node tests/browser/views.mjs "$extrait"
```

Avec le ZIP extrait, le test utilise Python 3 et [le manifeste de distribution](../../packaging/legal_files.py) pour comparer chaque document juridique à HEAD et refuser tout ajout dans `legal/`. Ces documents restent distincts des ressources applicatives mesurées par `assetHash`.

Le test de capture contrôle le masquage des textes débordants après un nouveau rendu de la page entière. Il décode chaque PNG en mémoire et compare chaque pixel RGBA à une référence géométrique indépendante de la capture. Il vérifie le nettoyage du style et des attributs temporaires même si la capture échoue.

Le banc fige en mémoire les ressources du dossier extrait, refuse les liens et ne sert aucun fichier du checkout au navigateur. Les requêtes S3 utilisent uniquement le double de test. Il refuse une capture si des marqueurs privés ou des mots de passe renseignés apparaissent à l’écran. Le worker est désactivé. Les contrôles PWA et ceux des clients Android, Windows et Linux sont séparés.

Dans `target/views-zip/`, vérifier les 35 PNG de connexion, Drive, lecteur, partage et paramètres (30 aux six largeurs et cinq en paysage). Utiliser uniquement une série complète dont les empreintes concordent avec `measures.json`, écrit en fin de parcours. Le relevé contient la version Chromium, la densité, les dimensions CSS, le thème, le débordement horizontal et le SHA-256 de chaque PNG. Comparer `assetHash` à celui de `target/views/measures.json` sur la même révision. Cette empreinte porte sur les noms et empreintes des ressources triées. Conserver séparément le SHA-256 du ZIP.

Le banc vérifie l’absence de débordement horizontal du document à 320, 360, 390, 768, 1280 et 1920 pixels et en paysage 844 × 390. Les captures à 360 et 1280 utilisent le thème sombre. Toutes utilisent une densité de deux pixels par pixel CSS et demandent des animations réduites. Le test vérifie aussi Échap, la tabulation, les destinations, les réglages d’apparence et le retour à la sélection filtrée. Le zoom CSS à 200 % contrôle la mise en page du Drive. Le zoom natif, les lecteurs d’écran, la touche Retour Android et l’inspection visuelle des captures restent à vérifier séparément.

## Sauvegardes, partages et reprise

Depuis la racine, `node tests/browser/backups.mjs` utilise Node 22 et les mêmes prérequis historiques que `upgrade.mjs`, hors CI superficielle. Les deux clients proviennent de `git archive`. Pour v1 puis v2, RC17 sauvegarde un dossier, un fichier vide, un fichier de 4 194 341 octets, une liste et une position. HEAD refuse une archive altérée sans modifier la destination puis restaure la copie intacte dans un second stockage simulé. Un nouveau worker JavaScript reçoit seulement les objets chiffrés et les paramètres de connexion, rouvre le coffre et compare les SHA-256 et les métadonnées. Cette simulation de SEC-05 reste à compléter sur un appareil vierge.

Le même banc vérifie les kits dans les deux sens, une invitation de lecture historique et un lien S3 direct émis par RC17 puis ouvert par HEAD avec comparaison du contenu. Aucun relais ni fournisseur réel ne participe. Seule RC17 émet une invitation historique.

La CI exécute `node portable/tests/relaunch.mjs` sans historique Git. Le test T23 coupe le deuxième bloc, ferme Chromium, réutilise le profil temporaire sous `target/` puis fournit à nouveau le même fichier synthétique au moteur. Il vérifie une seule écriture réussie par bloc et compare les 8 388 645 octets relus. Le profil est supprimé à la fin. Cette reprise après fermeture contrôlée ne couvre ni une panne électrique ni une restauration sans le fichier source.

Dans la [qualification native RC58](../../.github/workflows/rc58.yml), `rc58-edge.mjs` rejoue le scénario de profil avec deux instances du lanceur Windows extrait et Edge. Seul le stockage S3 est simulé. Les instances utilisent le mode aperçu, sans persistance DPAPI.

Sur un compte Windows vierge du runner GitHub uniquement, `rc58-dpapi.ps1` ajoute temporairement un test Rust dans le checkout éphémère. Il vérifie le stockage DPAPI, le rejet d’une révision périmée et le verrouillage. Le ZIP reste inchangé.

## Synchronisation documentaire

Après préparation de Chromium, lancer `node tests/browser/cloud-s3.mjs`. Deux contextes vierges partagent une clé documentaire éphémère. Le test signe les requêtes pour `docs.s3.example.invalid` puis réécrit cette seule origine vers le [fournisseur en mémoire](s3-provider.mjs). Page et stockage utilisent deux ports HTTP distincts sur 127.0.0.1. Chromium gère les prévols OPTIONS et l’exposition des ETag. Le fournisseur vérifie le corps et la signature SigV4 pour le nom logique. Il ne reproduit ni TLS distant ni IAM.

Le test synchronise les deux auteurs juste avant le remplacement conditionnel. Une seule tête gagne, la branche concurrente reste lisible. Une coupure après écriture doit laisser une seule nouvelle version. La qualification échoue si les préconditions sont ignorées ou l’ETag caché. Dans cette recette, les données sont fictives et disparaissent à l’arrêt.

### Résolution de conflits

Lancer `node tests/browser/sync-lab.mjs` pour la [recette à deux fenêtres](../../portable/documents/README.md#comparer-deux-versions-dans-le-navigateur). Le premier navigateur crée une enveloppe chiffrée de 184 octets. Le [serveur local](sync-lab.mjs) accepte cette initialisation une seule fois. Sans option, il ne conserve aucun état sur disque.

Après installation de Playwright, lancer `node tests/browser/sync.mjs`. Le test contrôle deux profils dont un écran de 390 pixels, le refus d’une autre origine et d’un mot de passe incorrect, la comparaison périmée, la récupération après fermeture, la copie indépendante, la publication conditionnelle et le verrouillage pendant une lecture.

### Hors ligne

Lancer `node tests/browser/sync-offline.mjs` après préparation de Chromium. Le [test](sync-offline.mjs) coupe le réseau d’un profil, ferme la page après confirmation, modifie la note depuis un autre profil puis contrôle la comparaison à la réouverture. Il vérifie aussi les brouillons de nouvelles notes, le refus des onglets périmés, l’isolation des espaces et l’absence de marqueurs en clair. Une exception `QuotaExceededError` est injectée sur une écriture IndexedDB pour contrôler l’avertissement et relire le dernier brouillon confirmé.

### Redémarrage du serveur

Le [mode persistant](../../portable/documents/README.md#reprendre-le-serveur-après-arrêt) utilise [sync-store.mjs](sync-store.mjs) et deux ports fixes sur 127.0.0.1. Les sondes de qualification sont exclues de la base et de l’inventaire, avec un maximum de 128 sondes en mémoire. Le dossier de données est généré hors dépôt et réservé aux tests.

Depuis la racine, lancer `node tests/browser/sync-restart.mjs` sous Linux. Le test crée des profils et une base temporaires, tue le processus du laboratoire avec SIGKILL, ferme Chromium puis redémarre les deux. Il vérifie le refus du mauvais mot de passe, les deux révisions, le brouillon réservé au profil initial, les permissions, le rejet des liens symboliques et le refus d’un objet altéré. Il ne simule pas une panne électrique.

### Archive des notes

Après installation de Chromium, lancer `node tests/browser/sync-archive.mjs` pour la [sauvegarde et la récupération des branches](../../portable/documents/README.md#sauvegarder-les-notes-synchronisées). Deux profils éditent une note. Une publication concurrente puis un verrouillage interrompent chacun une sauvegarde. Le test ferme le laboratoire avant de restaurer l’archive dans Documents vierge, vérifie les refus d’une archive altérée et d’un mot de passe erroné, puis récupère la branche depuis l’historique et vérifie son export texte.

## Coédition dans les navigateurs

Après installation des modules navigateur, équipe et studio, lancer `node tests/browser/team-clients.mjs`. Le [test](team-clients.mjs) provisionne des kits jetables hors serveur et ouvre trois profils auteurs et un lecteur. Il contrôle les trames JSON, la vérification indépendante des signatures, les refus HTTP, la coupure réseau, la convergence, l’export privé et la rotation après retrait de Bob. Les profils et kits temporaires sont supprimés à la fin. Voir la [recette manuelle](../team/README.md#trois-profils-chiffrés).

Lancer `node tests/browser/team-rich.mjs` pour le [parcours riche](team-rich.mjs). Trois auteurs modifient le même paragraphe et des blocs distincts pendant une coupure. Un lecteur vérifie la convergence et le JSON. Après retrait, Bob conserve sa copie privée et un profil neuf retrouve la version commune.

Lancer `node tests/browser/team-project.mjs` pour le [projet partagé](team-project.mjs). Le test suit une tâche dans la liste personnelle, le tableau et l’agenda. Une modification concurrente est conservée comme copie, puis les profils vérifient l’ordre, les droits, la confidentialité et la reprise après révocation.

Lancer `node tests/browser/team-advanced.mjs` pour les [relations entre tâches](team-advanced.mjs). Quatre profils vérifient le refus d’un cycle mixte, la progression et le commentaire attribué. L’archivage impose la lecture seule au projet et à l’agenda, conserve la saisie ouverte et persiste pour un profil neuf. Après désarchivage, la saisie peut être publiée.

Lancer `node tests/browser/team-board.mjs` pour le [tableau et les jalons](team-board.mjs). Le test déplace les cartes par glisser-déposer et au clavier, réordonne les colonnes et suit un jalon daté sur deux tâches. Il vérifie les droits du lecteur puis retrouve le tableau archivé sur un profil neuf avant désarchivage.

Lancer `node tests/browser/team-calendar.mjs` pour l’[agenda partagé](team-calendar.mjs). Deux auteurs vérifient les séries de mars et octobre à Paris, une occurrence déplacée, les journées entières, un conflit et la fusion ICS sans doublon. Un lecteur et un profil neuf retrouvent les événements et l’échéance de tâche.

Lancer `node tests/browser/team-reminders.mjs` pour les [rappels locaux](team-reminders.mjs). Quatre profils à horloge contrôlée vérifient une occurrence déplacée, les participants ICS, le choix individuel des rappels, la reprise après coupure, l’acquittement local, le verrouillage et le retrait des droits.

Lancer `node tests/browser/team-description.mjs` pour les [descriptions de tâches](team-description.mjs). Pendant une coupure, deux profils ajoutent un préfixe et un suffixe. Le test vérifie leur fusion dans le même onglet après reconnexion, la conservation de l’échéance en cours de saisie, l’isolation entre tâches, les droits et la reprise après rotation.

Lancer `node tests/browser/team-pdf.mjs` pour le [PDF partagé](team-pdf.mjs). Trois auteurs annotent simultanément un PDF fictif. Le test vérifie les pixels, le refus d’une autre révision, la lecture seule, la révocation, la reprise sur un profil neuf et l’absence de texte privé dans les trames.

### Reprise des profils collaboratifs

Lancer `node tests/browser/team-restart.mjs` avec les mêmes dépendances. Le [test](team-restart.mjs) utilise uniquement des profils persistants temporaires et le [relais de laboratoire](../team/README.md#reprise-des-profils-et-du-relais). Il tue le serveur après validation mais avant remise de l’accusé au client, provoque un arrêt brutal des processus Chromium de test via CDP, puis vérifie le rejeu identique et la convergence. Il intercale une frappe au milieu de deux mises à jour reçues, contrôle le verrou inter-onglets, injecte une exception de quota IndexedDB et vérifie la copie privée après retrait ainsi que la quarantaine après reprise. Une panne électrique réelle n’est pas simulée.

## Instantanés Yjs

Après installation des modules équipe, studio et navigateur, lancer `node tests/browser/team-snapshot.mjs`. Le [parcours](team-snapshot.mjs) crée dix opérations, vérifie la sauvegarde automatique signée, ajoute une opération puis redémarre le relais persistant. Un lecteur vierge retrouve la séquence dix puis la modification suivante. Un autre reçoit une copie altérée et récupère le texte depuis le journal. Un éditeur déclenche ensuite la sauvegarde manuelle. Voir les [limites](../team/README.md#instantanés-yjs-vérifiés).

## Lecture du journal à froid et à chaud

Lancer `node tests/browser/team-proof.mjs` avec les dépendances navigateur, équipe et studio. Le [test](team-proof.mjs) publie 130 opérations, un instantané puis une opération supplémentaire. Chromium 160.0.8195.19 a effectué les requêtes suivantes avant affichage de la note de 131 opérations.

| Ouverture | Requête de droits et d’instantané | Curseurs demandés à `/pull` |
|---|---|---|
| Première validation | 1 appel à `/latest` | 0, 128, 130 |
| Même profil après redémarrage | 1 appel à `/latest` | 130 |

Le comptage porte sur les requêtes HTTP de reprise avant interrogation périodique. Il ne mesure pas la latence. Chaque lecture peut retourner jusqu’à 128 messages. Le test couvre aussi un autre appareil, un second profil, l’altération d’une preuve, une exception de quota injectée, le remplacement de l’instantané et la révocation du lecteur. Les [limites du cache](../team/README.md#réouverture-avec-preuve-locale) s’appliquent.

## Transfert personnel

Après le refus d’un fichier altéré, sélectionner un fichier valide de même nom. Déclencher l’aperçu pendant une lecture du journal d’équipe et vérifier qu’un seul clic suffit pour afficher le nouveau contenu après la lecture, sur une destination toujours vierge. Aucune publication ne doit précéder la confirmation.

Après installation des dépendances navigateur, studio et équipe, lancer `node tests/browser/team-transfer.mjs`. Le [scénario](team-transfer.mjs) copie une ancienne version Markdown sans modifier la source, vérifie les refus et l’annulation puis confronte deux confirmations et perd un accusé. Un profil vierge relit la note après redémarrage.

Lancer `node tests/browser/team-rich-transfer.mjs` pour le [transfert riche](team-rich-transfer.mjs). Le parcours compare les blocs avant et après édition en équipe, contrôle les refus et le verrouillage, puis vérifie le dédoublonnage du retour dans les notes.

## Commentaires ancrés

Lancer `node tests/browser/team-comments.mjs` avec les mêmes dépendances que pour la coédition. Le [parcours](team-comments.mjs) contrôle les permissions, la conservation de l’ancrage après insertion, le détachement, les réponses et l’absence de commentaires dans le téléchargement TXT. Voir la [recette manuelle](../team/README.md#commentaires-ancrés).

## Présence temporaire

Avec les mêmes dépendances que la coédition, lancer `node tests/browser/team-presence.mjs`. Ce [parcours multi-profils](team-presence.mjs) vérifie le consentement, les positions, l’expiration sans réseau et la confidentialité du [canal temporaire](../team/README.md#présence-temporaire).

## Invitation nominative

Exécuter `node tests/browser/team-invite.mjs` avec les dépendances du pilote équipe. Le [scénario](team-invite.mjs) couvre le refus avant acceptation, l’annulation, l’identité incorrecte, l’usage unique, la reprise du relais et le retrait de l’appareil. La [recette manuelle](../team/README.md#inviter-camille) décrit la distribution des fichiers hors bande.

## Rotation sélective

Avec les dépendances du pilote équipe, lancer `node tests/browser/team-rotation.mjs`. Le [parcours](team-rotation.mjs) retire Camille puis Bob et vérifie que les autres profils relisent la note après les relances. Les [consignes de rotation](../team/README.md#rotation-sélective) précisent où conserver et distribuer les kits privés.

## Membres configurables

Avec les dépendances de coédition, exécuter `node tests/browser/team-members.mjs`. Le [test multi-profils](team-members.mjs) vérifie l’adhésion de deux appareils aux droits différents sur des époques successives et la révocation. Voir la [recette des cartes et kits](../team/README.md#membres-configurables).

## Reprise sur profils vierges

Exécuter `node tests/browser/team-recovery.mjs` avec les dépendances de coédition. Le [test](team-recovery.mjs) conserve une ancienne archive, retire Bob, effectue une rotation et restaure une seconde archive. Il vérifie le TXT historique, la quarantaine durable, la reprise des commentaires et de l’instantané, le refus de Bob et une nouvelle édition. Le test termine réellement deux processus par `SIGKILL` après le gel et après la levée de quarantaine. Il vérifie les reprises répétées et le refus d’une deuxième destination. Les durées indiquées incluent le lancement des outils locaux. Voir les [limites de reprise](../team/README.md#sauvegarde-et-reprise).

## Reconstruction après perte du relais

Avec les dépendances du pilote équipe, lancer `node tests/browser/team-rebuild.mjs`. Le [parcours sur profil vierge](team-rebuild.mjs) perd le relais de test, sélectionne une révision antérieure et contrôle la provenance, le refus des anciens kits et l’édition dans le nouvel espace. Voir la [procédure hors ligne](../team/README.md#reconstruire-après-perte-du-relais).

Lancer aussi `node tests/browser/team-rebuild.mjs --rescue`. Cette variante crée un fichier de secours chiffré puis supprime les kits et le relais temporaires. Elle vérifie le refus d’un mauvais mot de passe, relit les révisions et les commentaires depuis l’archive, puis contrôle la provenance et l’édition sur un profil vierge. Le secret de test aléatoire est transmis uniquement sur l’entrée standard. La CI exécute les deux parcours.

Lancer `TMPDIR=/tmp node tests/browser/team-structured.mjs` pour le [projet partagé](team-structured.mjs). Après révocation et rotation, Alice complète la tâche. Le scénario supprime les kits et le relais temporaires puis relit le projet, le jalon, l’agenda, la description et les commentaires signés depuis l’archive et le secours chiffré. Il vérifie aussi le refus du mauvais secret et de l’écrasement du JSON privé. Il vérifie également la reconstruction d’un projet éditable.

Avec les dépendances de `tests/studio` (jsPDF) et du pilote équipe, lancer `TMPDIR=/tmp node tests/browser/team-rebuild-media.mjs`. Le [parcours Chromium](team-rebuild-media.mjs) reconstruit un document riche puis des annotations après suppression des kits et du relais fictifs. Il vérifie la provenance, les auteurs historiques, les nouvelles modifications et leur conservation après redémarrage. Le PDF synthétique original reste nécessaire et est fourni localement à chaque ouverture.

Les parcours projet, riche et PDF [interrompent la commande de reconstruction](interrupted-rebuild.mjs) par SIGKILL après publication des kits seuls (riche) ou des kits et du répertoire du relais avant activation (projet et PDF). Ils vérifient le refus de démarrage prématuré puis lancent `browser-rebuild.mjs --resume` avec les mêmes arguments et le mot de passe du secours sur l’entrée standard. Le projet subit ensuite une seconde perte complète.

## Navigation entre notes personnelles et équipe

Avec les dépendances navigateur, équipe et studio, lancer `node tests/browser/team-portable.mjs`. Le [parcours mobile](team-portable.mjs) vérifie que le mode personnel seul masque la navigation vers l’équipe. En mode partagé, il refuse de quitter une saisie en cours, retrouve le brouillon après déverrouillage et vérifie les retours par l’historique du navigateur. Après arrêt du relais d’équipe, la publication personnelle doit rester disponible.

Lancer `TMPDIR=/tmp node tests/browser/team-links.mjs` pour les [liaisons de tâches](team-links.mjs). Un éditeur associe une ancienne révision publiée sans exposer son titre. Avant l’archivage, le scénario attend que le lien apparaisse chez l’administrateur. Après la réouverture, il attend que l’éditeur puisse à nouveau retirer le lien. Le lecteur doit déverrouiller la note avec le mot de passe personnel. Le test couvre aussi l’archivage, le verrouillage, le retrait sans suppression, le refus d’une référence expirée ou d’un autre espace et la révocation pendant une ouverture.

## Reprise des deux espaces persistants

Lancer `node tests/browser/team-persistent.mjs` avec les dépendances du parcours mobile. Le [scénario](team-persistent.mjs) arrête brutalement le serveur, relance les deux espaces à la même adresse et retrouve le brouillon dans le profil initial. Pendant le blocage lié au retrait de Bob, un profil vierge lit la version personnelle publiée sans accès au relais. Après rotation hors ligne, le nouveau kit administrateur retrouve la note collective. Une sauvegarde et un export historique vérifient la récupération après arrêt.

## Rattachement de deux espaces existants

Lancer `node tests/browser/team-attach.mjs` avec les dépendances du parcours mobile. Le [scénario](team-attach.mjs) vérifie le refus du rattachement implicite et d’une empreinte erronée du kit administrateur (`DOC_HEX64:EMPREINTE_HEX64`), puis conserve le port personnel, deux versions et un brouillon après la liaison explicite. Il compare la sortie de `browser-identity.mjs` au calcul indépendant et vérifie que répéter la même commande de rattachement donne le même résultat. Il laisse volontairement une saisie de test hors ligne pour vérifier que sa file reste sur le port autonome et se synchronise à sa réouverture. Pour un [rattachement manuel](../../portable/team/README.md#rattacher-une-équipe-existante), vider les files avant la bascule.

## Du Drive aux notes et à l’équipe

Avec les dépendances du navigateur, du studio et de la coédition, lancer `node tests/browser/drive-transfer.mjs`. Le [scénario](drive-transfer.mjs) exporte une révision publiée depuis chacun des deux Drive fictifs. Il vérifie les refus, l’aperçu privé, le verrouillage et la confirmation, puis compare les octets téléchargés (BOM et fins de ligne mixtes). Un second profil retrouve la note sans doublon et la partage explicitement dans une équipe vierge.

## Documents riches synchronisés

Lancer `node tests/browser/cloud-rich.mjs` avec Chromium. Le [parcours](cloud-rich.mjs) vérifie les blocs, les commentaires détachés et l’échappement HTML. Deux profils confrontent un brouillon hors ligne à une version publiée. Après arrêt du serveur, un profil Documents vierge restaure la branche, la modifie, refuse un JSON invalide et crée un document autonome.

Lancer aussi `node tests/browser/cloud-rich-media.mjs` pour les images JPEG normalisées en PNG, le refus SVG, les liens HTTPS avec confirmation (destination fictive interceptée), les exports et la restauration sur profil autonome vierge.

### Fiabilité Linux

Les scénarios qui relancent un serveur à origine fixe utilisent [test-port.mjs](test-port.mjs). Le port et son voisin (fournisseur local) sont choisis hors de la plage éphémère Linux. Des sockets UDP locales coordonnent les processus de test pendant les interruptions TCP. Aucun verrou coopératif ne peut empêcher un programme indépendant de prendre le port TCP entre deux démarrages. Une collision après sélection reste une erreur. Exécuter `node --test tests/browser/team-persistent.test.mjs` pour contrôler le refus puis la reprise sur le port enregistré. Les serveurs éphémères sans redémarrage peuvent écouter directement sur le port 0.

### SEC-01 Masquage des captures

[La fonction de capture](capture.mjs) applique temporairement une opacité nulle et un découpage CSS aux cibles privées pour supprimer aussi le texte et les ombres qui débordent. En complément des masques Playwright, elle couvre chaque cible d’un rectangle opaque avec une marge de 2 pixels CSS sur les quatre côtés et arrondit les bords vers l’extérieur. Elle vérifie la géométrie et la couleur exacte avant et après la capture, avant toute écriture.

[Le contrôle natif](../native-boundaries.mjs) appelle [native-mask.mjs](native-mask.mjs) avec Playwright et Chromium. Sur une page synthétique hors ligne, il compare les pixels des champs privés et ordinaires, vérifie les valeurs saisies puis effacées et contrôle le retrait du style et des attributs temporaires. Les captures restent en mémoire. Aucun serveur d’aperçu ni compte réel n’est requis.

Depuis la racine, préparer le poste avec une connexion disponible avant le premier essai.

```sh
npm ci --prefix tests/browser
tests/browser/node_modules/.bin/playwright install chromium --only-shell
```

Hors ligne, conserver Chromium dans le cache Playwright du même utilisateur et les modules installés. Si seul `node_modules` manque et que le cache npm est complet, lancer `npm ci --prefix tests/browser --offline --no-audit`. La suite Node ne télécharge pas le navigateur.

```sh
node --test tests/native-boundaries.mjs
node --test --test-name-pattern='SEC-01' tests/native-boundaries.mjs
CI=true GITHUB_ACTIONS=true TMPDIR=/tmp node tests/browser/capture-test.mjs --stress
```

Une fois les masques posés, [capture.mjs](capture.mjs) change temporairement le fond de la racine, la découpe et la rend transparente pour invalider le rendu précédent, y compris les ombres hors cadre. Il attend deux trames dans cet état puis deux autres après restauration de la racine, masques toujours en place. Le [test hors ligne](native-mask.mjs) vérifie les quatre opacités successives (0, 0, 1, 1), la conservation du focus et le refus de toute capture si la racine reste opaque.

Le [test sous charge](capture-test.mjs) complète SEC-01. Chromium affiche en mode standard une grille fixe de 480 × 320 pixels sur un fond explicitement blanc. Avant chaque capture, Chromium peint les textes de test et leurs ombres débordantes. Le fond doit redevenir blanc à x = 1 pour y = 117, 152 et 216. Modifier les valeurs privées doit laisser tous les pixels identiques. Changer la couleur du bloc public doit modifier uniquement ce bloc. Le test compare les 153 600 pixels RGBA à une référence indépendante. Il exige du magenta opaque sur les sept masques et leurs marges, notamment à x = 7 pour y = 117, 152 et 216. Au-delà des marges, le fond doit rester blanc, même à gauche des glyphes avec ombre et à droite du texte trop long. Il refuse un masque neutralisé. Pour chaque région en échec, le diagnostic anonyme indique le nombre de pixels divergents, les coordonnées du premier écart et les bornes minimale et maximale sur chaque axe. Il ne révèle ni les couleurs observées ni le contenu des champs. Aucune image du test n’est écrite sur disque.
