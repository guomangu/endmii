# GUUU · Ouverture du Drive

**18 décembre 2026** · [Guide technique](DEVELOPPEMENT.md) · [Banc de test](tests/browser/README.md)

## Réouverture stricte après la RC18

Sur le poste Linux, Node 22.23.4, stockage simulé avec 100 ms par requête, 510 événements dans dix dossiers. Le banc [opening.mjs](portable/tests/opening.mjs) verrouille puis rouvre vingt fois avec le même repère. Pour la référence, extraction Git de `8011f22`, même banc sans les assertions réservées au nouveau compteur et à la réutilisation de l’objet repère. Reproduire sur la nouvelle version avec `GUUU_REOPEN_RUNS=20 node --test portable/tests/opening.mjs`.

| Code | Première ouverture | Médiane des reprises | 95e percentile | GET journal par reprise |
| --- | ---: | ---: | ---: | ---: |
| RC18 8011f22 | 2 347 ms | 2 273 ms | 2 475 ms | 510 |
| 8420fce | 2 260 ms | 2 177 ms | 2 291 ms | 510 |

Un GET supplémentaire charge l’enveloppe. Les deux séries restituent le même arbre attendu, sans index distant et avec au plus 32 GET simultanés. L’actualisation de huit ajouts dispersés prend respectivement 310 et 311 ms, avec un pic de quatre GET. Le repère déjà vérifié est réutilisé à révision constante. Le test ne mesure pas un gain réseau au redémarrage. La compilation et d’autres tests tournaient sur le poste, ce qui limite l’interprétation des écarts. La médiane rapportée par le banc est la valeur centrale supérieure. Le cas client de deux minutes requiert les compteurs du poste et du fournisseur concernés.

## Parcours courant

Le client ouvre le journal source sans publier ni consulter d’index global. Une lecture réussie ne garantit pas des droits identiques sur les sources et les copies. Le mode indexé du banc est réservé au transport simulé à droits uniformes. Les copies historiques sur S3 doivent aussi être prises en compte lors du retrait des droits. La purge locale des pochettes vise le profil actif et sa mémoire de session. Elle laisse intacts les originaux, le journal, les transferts et les autres profils. Une écriture refusée par le navigateur peut laisser des données chiffrées sur disque.

### Coût des contrôles dans le client

- Le banc mesure `refresh()` sur un journal inchangé. Chaque actualisation à chaud a coûté un LIST et zéro octet GET dans les deux séries.
- Quand la page est visible, la session disponible et les reprises autorisées, `pollJournal()` est programmé toutes les 30 secondes. Il vérifie l’enveloppe et le descripteur du coffre v2, relit un événement connu à tour de rôle si disponible, puis inventorie le journal (un LIST par page) et récupère les nouveautés. Pour un coffre v2 non vide, stable sur une page, prévoir trois GET et un LIST par passage réussi. Les contrôles ne se chevauchent pas.
- L’actualisation manuelle `refresh(progress, true)` vérifie l’enveloppe et le descripteur, inventorie et relit **chaque événement**, même déjà en mémoire. Pour N événements en v2, prévoir N + 2 GET et les LIST, hors reprises. Ce contrôle ne lit pas tous les blocs des fichiers.

Un retrait ciblé peut échapper au sondage jusqu’au passage sur l’événement concerné. Les interruptions et les onglets masqués empêchent de garantir un délai maximal. Le refus sur un bloc média peut apparaître seulement à sa lecture. Les copies déjà obtenues restent hors de portée.

## Comparaison des moteurs avant et après ajout des contrôles

Depuis la racine, lancer `node portable/tests/fast.mjs` séparément sur chaque révision. Chaque ligne regroupe 20 ouvertures et 20 actualisations. Les deux séries totalisent **480 comparaisons réussies et zéro erreur** face à la lecture intégrale du coffre propriétaire (identifiants, arborescence, tailles, rôle, corbeille et révision). Chaque jeu comprend aussi un dossier actif et un dossier en corbeille. Les médias de 4 Go sont représentés par leurs métadonnées.

Temps en ms, médiane/p95 (19ᵉ valeur triée sur 20 pour le p95). Compte et dérivation de clé sont des durées distinctes. Premier dossier signalé, fin de synchronisation et racine complète sont chronométrés depuis le début de l’ouverture. Les appels et octets GET à froid ont la même médiane et le même p95. Les octets excluent en-têtes et réponses LIST. Le pic RSS en Kio est le maximum cumulé du processus Linux à ce stade, partagé entre modes.

| Révision | Fichiers | Index simulé | Compte | Clé | Premier dossier | Synchronisé | Racine | Appels | Octets GET | À chaud | Pic RSS |
|---|---|---|---|---|---|---|---|---:|---:|---|---:|
| `7fa342f` | 5 × 512 o | non | 0/0 | 171/183 | 171/183 | 172/183 | 172/184 | 11 | 2790 | 0/0 | 141672 |
| `7fa342f` | 5 × 512 o | oui | 0/0 | 173/210 | 174,5/211 | 174,5/211 | 174,5/211 | 8 | 5473 | 0/0 | 141672 |
| `7fa342f` | 500 × 512 o | non | 0/0 | 216,5/260 | 236/280 | 236/281 | 236/281 | 506 | 189213 | 2/2 | 177452 |
| `7fa342f` | 500 × 512 o | oui | 0/1 | 213,5/249 | 252/300 | 252/300 | 252/300 | 8 | 323398 | 2/2 | 177452 |
| `7fa342f` | 4 × 4 Go | non | 0/0 | 213,5/237 | 214,5/238 | 214,5/238 | 214,5/238 | 10 | 2445 | 0/0 | 177452 |
| `7fa342f` | 4 × 4 Go | oui | 0/0 | 211/234 | 213/237 | 213/237 | 213/237 | 8 | 4711 | 0/0 | 177452 |
| `c5fefc3` | 5 × 512 o | non | 0/0 | 167,5/182 | 168/183 | 168/183 | 168/183 | 11 | 2790 | 0/0 | 138232 |
| `c5fefc3` | 5 × 512 o | oui | 0/0 | 167/179 | 169,5/181 | 169,5/181 | 169,5/181 | 8 | 5473 | 0/0 | 138232 |
| `c5fefc3` | 500 × 512 o | non | 0/0 | 172,5/186 | 189/203 | 189/203 | 189/203 | 506 | 189213 | 1/2 | 223536 |
| `c5fefc3` | 500 × 512 o | oui | 0/0 | 172/186 | 203/221 | 203/221 | 203/221 | 8 | 323396 | 1/2 | 223536 |
| `c5fefc3` | 4 × 4 Go | non | 0/0 | 215/305 | 215,5/306 | 215,5/306 | 215,5/306 | 10 | 2445 | 0/0 | 223536 |
| `c5fefc3` | 4 × 4 Go | oui | 0/0 | 227,5/322 | 229/325 | 229,5/325 | 229,5/325 | 8 | 4712 | 0/0 | 223536 |

Sur `c5fefc3`, pour 500 fichiers, l’index fictif réduit les appels de 506 à 8 mais augmente le volume lu et la médiane de disponibilité de la racine (203 ms contre 189 ms). Le banc en mémoire sans délai réseau n’isole pas les effets de charge entre séries. Il ne chronomètre ni le sondage automatique ni la vérification manuelle et ne démontre aucun gain sur fournisseur réel. Pour le démarrage du navigateur et la première ligne visible dans le DOM, voir les [20 essais Chromium distincts](QUALIFICATION.md#ouverture-et-synchronisation).

## Archives des mesures du 17 décembre 2026

La révision applicative `762b35c` était déployée lors des mesures sur [guuu.fr](https://guuu.fr/portable/). Le compte de test a reçu un fragment et un manifeste chiffrés. Aucun événement original ni fichier n’a été supprimé ou remplacé.

## Résultat sur le Drive de test

Mesures depuis la soumission du formulaire jusqu’à l’apparition des lignes de la liste principale. Les trois essais de chaque profil ont utilisé des navigateurs Chromium vierges sur le même poste Linux. Les 46 ressources utilisées lors de chaque essai public ont été comparées aux fichiers locaux avant exécution. Le profil mobile 390 × 844 simule un écran tactile. Il ne mesure pas un téléphone physique.

| Profil | Ancien code sans index¹ | Trois essais sur guuu.fr avec index | Médiane avec index |
|---|---:|---|---:|
| Bureau | 43,44 s | 3,357 · 3,432 · 2,480 s | **3,357 s** |
| Mobile | 41,56 s | 2,454 · 2,572 · 2,244 s | **2,454 s** |

¹ Référence précédente rejouée localement contre S3 réel. Les conditions réseau et le mode de chargement des scripts diffèrent. Comparer les ordres de grandeur et les compteurs, sans déduire une garantie de latence.

À chaque ouverture, 11 GET et 11 OPTIONS ont suffi au lieu de 1 409 GET et 1 409 OPTIONS. Les GET comprennent le contrôle et la lecture de l’enveloppe, deux inventaires du journal de deux pages chacun, un inventaire des manifestes, un manifeste, un fragment et deux événements témoins. Les 1 405 événements sont authentifiés, déchiffrés et rejoués. Aucun PUT pendant la connexion.

Sur le même stockage, la lecture intégrale du moteur local a pris 44,98 s et la construction explicite 54,20 s supplémentaires, dont une relecture complète des sources. Les ouvertures suivantes ont donné une vue identique à la référence par comparaison d’empreintes en mémoire. La construction est payée une fois par génération, sans installation locale d’un cache sur les appareils suivants.

Sur cette révision historique, le scénario HTTP/1.1 simulé avec 50 ms de délai donnait 25,15 s sans index et 1,53 s avec index. La construction prenait 29,48 s et deux PUT. Les commandes de création et de contournement de cette époque ont été retirées de l’interface.

## Diagnostic de référence avant déploiement

### Mesures de la version précédente

Les trois visites à froid de [guuu.fr](https://guuu.fr/portable/) ont chargé 46 ressources identiques octet pour octet à la révision `96d8351`. Sept fichiers chargés différaient de la branche locale au début de l’audit. Le site servait 541 061 octets de corps de réponse sans compression, en HTTP/2 avec `Cache-Control: no-store`. Le formulaire était prêt en 2,11 s, 1,94 s et 2,22 s, dont 0,39 à 0,53 s avant le premier octet du document.

Pour isoler le stockage, Chromium 160.0.8195.19 sur Linux a exécuté les fichiers vérifiés depuis une origine locale, dans un profil neuf, sans service worker. Seules les lectures de l’enveloppe, du journal et de leurs inventaires étaient permises. Les identifiants n’ont pas été saisis sur le site public. Aucun média téléchargé, aucune écriture S3. Les profils 390 × 844 tactile et 1 440 × 900 simulent deux interfaces sur le même poste. Ils partagent le même accès réseau.

### Chronologie après la soumission, en secondes

Ces mesures décrivent la révision indiquée sous le tableau. Depuis la prise en charge de la corbeille, la première lecture authentifiée d’un dossier racine ne suffit plus à autoriser son affichage. Les noms attendent la projection complète du journal pour exclure les dossiers masqués. Les mesures d’aperçu antérieures ne sont donc pas représentatives du délai actuel.

| Étape cumulative | Code public mobile | Local mobile | Code public bureau | Local bureau |
|---|---:|---:|---:|---:|
| Réponses de contrôle du compte | 0,53 | 0,52 | 0,55 | 0,50 |
| Début d’inventaire après déverrouillage | 0,78 | 0,77 | 0,80 | 0,77 |
| Première réponse du journal | 1,40 | 1,42 | 1,54 | 1,50 |
| Dernière réponse LIST | 1,50 | 1,45 | 1,57 | 1,52 |
| Premier dossier racine dans l’aperçu | 6,92 | **1,50** | 7,31 | **1,57** |
| Dernière réponse GET du journal | 41,39 | 43,09 | 43,41 | 40,16 |
| Liste principale disponible | **41,56** | **43,12** | **43,44** | **40,18** |

Révision locale `3655f8f`. Une ouverture par combinaison, dans l’ordre public mobile, public bureau, local mobile et local bureau. Les temps de réponse correspondent à la réception des en-têtes. Les listes sont détectées dans le DOM à la cadence d’affichage. Les phases se chevauchent. Le résultat complet varie de +1,56 s sur mobile à −3,26 s sur bureau. Cet échantillon ne prouve aucun gain global reproductible. La mesure antérieure de 22,53 s portait sur le moteur seul, avec un autre dispositif d’interception et à un autre moment. Elle ne constitue pas un délai garanti.

## Diagnostic

1. **Le nombre d’événements détermine en grande partie le délai.** Pour 1 405 événements et environ 629 ko chiffrés, il a fallu 1 405 GET d’objets, un GET d’enveloppe, un LIST du compte et deux LIST du journal. Un LIST est lui-même une requête HTTP GET. Les pages de 1 000 et 405 éléments sont conformes à [ListObjectsV2](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html). Le nombre de vidéos ne suffit pas à prévoir le coût. Les favoris, positions de lecture et autres mutations s’ajoutent aussi au journal.
2. **Les quatre ouvertures ont chacune généré 2 818 réponses S3 en HTTP/1.1**, dont 1 409 GET réussis et 1 409 OPTIONS réussis. Les en-têtes signés impliquent un contrôle CORS. Le [cache de prévalidation Fetch](https://fetch.spec.whatwg.org/#cors-preflight-cache) tient compte de l’URL. Un délai de cache plus long sur une URL ne mutualise pas les contrôles de 1 405 chemins distincts. Aucun refus ni limitation HTTP observé pendant ces essais.
3. **La file réseau limite la concurrence.** [Chromium documente six connexions HTTP/1.1 simultanées par origine](https://developer.chrome.com/docs/devtools/network/reference/#timing). Le navigateur peut avoir plus de promesses en attente que de transferts actifs. Le GET médian du code public, attente incluse, a pris 221 ms sur mobile et 464 ms sur bureau, avec des p95 de 254 et 675 ms. Le profil bureau lance davantage de lectures, sans raccourcir systématiquement le délai global.
4. **La validation finale ne monopolise pas 40 secondes.** Après la dernière réponse du journal, la liste principale apparaît en 25 à 163 ms dans ces quatre essais. Une partie du travail cryptographique est déjà réalisée au fil de l’eau. Ni une baisse du coût cryptographique ni une nouvelle pagination de l’écran ne cible le délai dominant.
5. **Le site et le stockage utilisent des connexions distinctes.** Le HTTP/2 de guuu.fr ne change pas le protocole négocié avec le bucket. Les ponts des clients installés sont absents d’une page Web ordinaire.

### Vérification des deux adresses régionales

Les deux [adresses de Paris documentées par IDrive](https://developers.idrive.com/s3-storage-e2/e2-endpoint-urls), `s3.eu-west-4.idrivee2.com` et `s3.par-1.idrivee2.com`, ont négocié HTTP/1.1 en proposant `h2,http/1.1` avec OpenSSL. Dans les mêmes conditions, guuu.fr a négocié h2. Les trois certificats ont été validés. Il s’agit d’une observation depuis ce réseau, sans identifiant de bucket dans les sondes régionales.

**Ne pas remplacer directement l’adresse du compte.** Dans [engine.js](portable/engine.js), `accountId` dérive le préfixe du coffre à partir de l’origine et de l’identifiant normalisé. Un changement d’origine peut donc faire chercher le journal sous un autre préfixe. Si un autre transport devient disponible, dissocier explicitement l’identité historique du compte et la destination réseau, après validation du fournisseur et de la compatibilité des signatures.

### Expérience contrôlée sur le protocole

Même scénario synthétique de 1 405 événements, deux pages, 50 ms de délai par réponse, même Chromium, deux serveurs HTTPS de stockage locaux successifs. Le code simule 25 dossiers et 1 380 films sans créer les blocs des films.

| Protocole | Premier dossier | Navigation complète | Pic serveur | GET + OPTIONS |
|---|---:|---:|---:|---:|
| HTTP/1.1 | 0,695 s | 25,018 s | 6 | 1 409 + 1 409 |
| HTTP/2 | 0,643 s | 5,968 s | 32 | 1 409 + 1 409 |

À volume et latence fixés, HTTP/2 réduit ici le délai de 76 %. Les mêmes requêtes restent nécessaires. Cette expérience isole un effet de concurrence, sans prédire les performances d’un fournisseur réel. Le serveur synthétique ne valide pas les signatures.

## Changements et couverture

| Parcours | Changement intégré | Validation et limite |
|---|---|---|
| Web et application Web installée | Formulaire allégé, chargement du lecteur en parallèle de la connexion, ZIP et sauvegarde V2 à la demande. Compression gzip des ressources publiques par la passerelle. | 40 ressources et 475 986 octets avant compression. Estimation gzip de 156 206 octets, soit 71 % de moins que le site actuel hors en-têtes. À confirmer après déploiement avec transmission de Accept-Encoding. |
| Tous les clients portables | Priorité aux objets courts pour faire apparaître tôt les dossiers. La taille sert uniquement à ordonner les lectures. | Premier dossier environ 78 % plus tôt dans les deux profils. Toutes les autorisations et validations restent obligatoires. |
| Windows | Le lanceur utilise Edge ou le navigateur local. Préchargement des modules différés après le chargement pour éviter leur indisponibilité quand le serveur local s’arrête. | Profil boucle locale testé. Windows et Edge natifs non testés. Le trajet S3 reste celui du navigateur. |
| Android | Canal natif limité au journal IDrive signé, 20 lectures sur petit écran avec réseau adapté. | Essai précédent du code Java sur JVM de bureau en 9,23 s. Ce résultat ne mesure pas un téléphone. La nouvelle version du formulaire devra être incorporée dans une nouvelle APK. |
| Linux | Canal natif réservé à la fenêtre WebKitGTK privée, plafond de 24 lectures. | Injection testée sous WebKitGTK. Aucun chronométrage réel de ce binaire dans cet audit. Le navigateur classique Linux suit la ligne Web. |
| Autres navigateurs et appareils | Repli Web commun sans dépendance au pont natif. | Firefox, Safari et iOS non chronométrés. Aucune extrapolation à leur gestion des connexions. |

Le chargement différé et gzip réduisent le coût avant la saisie et déplacent certains téléchargements au moment de leur utilisation. Le corps d’une réponse S3 ne transite pas par la passerelle. La compression ne réduit donc pas le nombre de lectures du journal.

## Pistes évaluées avant la publication

1. **Priorité au trajet navigateur–S3.** Vérifier avec le fournisseur si une origine compatible HTTP/2 est disponible pour le même stockage, avec la bonne région de signature, TLS et CORS. Comparer à données identiques avant de changer une configuration. Le fournisseur et les données restent inchangés.
2. **Si HTTP/1.1 reste imposé**, étudier sur un espace synthétique un index distant chiffré par lots. Un premier appareil n’en bénéficie que si un autre client a déjà publié un index valide. Avant activation, démontrer que l’index ne donne accès à aucun objet refusé, détecte remplacements et suppressions et reste compatible avec les anciens clients. Rejeter le lot au moindre doute. Cette piste reste limitée au banc simulé.
3. **Pour les reconnexions**, un cache local chiffré pourrait accélérer l’aperçu sur appareil de confiance. Il ne garantit ni l’autorisation actuelle ni l’identité du contenu. Ne pas ouvrir les fichiers ou les écritures à partir de cette seule vue. Ce cache n’aide pas un navigateur vierge.
4. **Écarter les raccourcis sans preuve.** Les URL présignées temporaires testées précédemment ont réduit les OPTIONS à quatre sans gain global démontré. Ne pas augmenter arbitrairement la concurrence, contourner les permissions, supprimer des événements ni transférer les clés au serveur GUUU.

Avant toute annonce de gain global, alterner les deux versions sur le même appareil et le même réseau, avec des essais à froid et à chaud séparés. Relever au minimum la médiane, le p95, les erreurs, le premier dossier, l’accès effectif aux fichiers et le protocole S3. Un test de révocation ou de corruption doit toujours échouer sans publier de session.

## Reproduction locale sans compte

Depuis la racine du dépôt, après installation des prérequis du [catalogue navigateur](tests/browser/README.md).

```bash
node tests/browser/cold-https.mjs --delay=50
node tests/browser/cold-https.mjs --delay=50 --http2
node --test portable/tests/{native-journal,signing,opening,screen-wake,transfers}.mjs
(cd gateway && python3 -B -m unittest -q)
```

Le diagnostic facultatif du [client portable](portable/tests/README.md) ne conserve que des compteurs et durées. Éviter les exports HAR et les journaux d’en-têtes signés. Les références techniques ont été consultées le 17 décembre 2026.

## Réouverture protégée · référence locale

Le 17 décembre 2026, sur Linux avec Node 22.23.4, dix exécutions indépendantes de `node --test portable/tests/opening.mjs` à partir de 536f852 donnent 3 138 ms au p50 et 3 668 ms au p95 pour l’ouverture (rang supérieur entier, 500 films simulés, dix dossiers, 100 ms par requête, pic de 32 GET). Les compilations concurrentes ajoutent de la variabilité. Le p95 sur dix essais est le maximum observé.

À 99be527, vingt appels successifs à `unlockProfile` sur un profil synthétique déjà sauvegardé donnent 347 ms au p50 et 458 ms au p95. Le pont de test clone le catalogue en mémoire. Ce coût inclut la dérivation locale et la validation du profil. Il exclut le trousseau réel, le réseau et la seconde dérivation pour ouvrir le coffre distant.

Le binaire Linux installé au début des mesures (SHA-256 `4ca0eb10fc1e59d0afe2e223b8267c58e09742384251e34e0ed32829af70e893`) contient les octets de app.js de ba8dac3, engine.js de c87d17b et index.html de 914b024. Les fichiers accounts.js et device.js correspondent à 536f852. Ces correspondances partielles ne suffisent pas à établir une version de distribution. Les mesures portent sur les sources.

### Comparaison alternée après intégration du lecteur v2

Dix paires de mesures Node, en alternant les sources extraites de 536f852 et la branche à aeeb5c8, sur le même scénario v1 de dix dossiers sans profil local. La série alternée limite le biais de charge de la première série. Le pic reste de 32 GET simultanés.

| Version | p50 | p95 |
|---|---:|---:|
| 536f852 | 2 146 ms | 2 234 ms |
| aeeb5c8 | 2 136 ms | 2 320 ms |

L’écart de 86 ms au p95 correspond à un seul essai extrême. Répéter sur matériel dédié avant de conclure.

Sous Chromium, dix exécutions instrumentées de `portable/tests/benchmark-login.mjs` à aeeb5c8 ont utilisé un profil v1 enregistré dans IndexedDB, le rechargement de la page, puis la saisie dans le champ local. Les 500 films sont répartis dans **50 dossiers**. Le double S3 impose 100 ms par requête. Le champ est visible à 144/229 ms (p50/p95 depuis la navigation). À compter de la soumission, le premier appel S3 se produit à 294/351 ms et les 50 dossiers sont affichés à 2 621/2 734 ms. Chaque essai compte deux LIST, 551 GET dont 550 pour le journal, zéro bloc média et un pic de 32 GET. Ces chiffres ne mesurent ni un débit 4K ni un temps sur fournisseur réel.

### Contrôle fournisseur en lecture seule · 18 décembre 2026

Sur 2d92ca9, Chromium a chargé les modules du dépôt par interception locale, avec un contexte vierge et uniquement des requêtes GET et de prévalidation vers le stockage de test autorisé. Aucun déploiement. La première ouverture v1 a pris 4 324 ms. Les premier et dernier blocs d’un même fichier ont été authentifiés et déchiffrés. Les 396 réponses S3 observées étaient des HTTP 200.

Lors du second essai, la découverte par délimiteur a retrouvé la référence. Après verrouillage, la réouverture avec un profil chiffré temporaire en mémoire a pris 3 711 ms dont 223 ms de déverrouillage local. La référence, l’empreinte de l’enveloppe et le repère du journal concordaient. Le catalogue a été vidé. Les 798 réponses observées étaient des HTTP 200. Le journal avait évolué entre les deux essais indépendants. Ces observations ponctuelles ne qualifient ni les écritures conditionnelles, ni les permissions par préfixe, ni une migration à chaud.

## RC12 à RC14 · contrôle des archives du 18 décembre 2026

Les trois archives statiques ont été extraites hors dépôt. Pour chaque version, le même `portable/tests/benchmark-login.mjs` de 89be0f9 a été lancé trois fois dans Chromium, puis trois fois avec `--native`. Les fichiers applicatifs proviennent de chaque archive. Le double S3 simule 100 ms par requête et 500 films de 4 Go dans 50 dossiers. Le chronomètre part de la soumission et s’arrête à l’affichage des 50 dossiers. La recherche doit ensuite retrouver les 500 fichiers.

| Transport | RC12 médiane | RC13 médiane | RC14 médiane | RC14 min–max |
|---|---:|---:|---:|---:|
| Web | 2 566 ms | 2 540 ms | 2 532 ms | 2 484–2 567 ms |
| Pont de journal simulé | 3 083 ms | 3 065 ms | 3 124 ms | 3 123–3 188 ms |

En RC13 et RC14, chaque ouverture exige deux LIST, la lecture de l’enveloppe et 550 événements, sans lecture de blocs vidéo. Pics de 32 lectures Web et 24 via le pont. Ces séries courtes, réalisées pendant les compilations, montrent des temps proches. Elles ne prouvent pas un gain mesurable, ne comparent pas deux appareils physiques et ne mesurent pas la lecture continue d’un film.

## Référence simulée du 18 décembre 2026 avant restriction de l’index

Moteur `5b4c74b`, Node 22.23.4, Linux x86_64, Intel i5-1240P. [Banc et commande](portable/tests/README.md#ouverture-et-actualisation-simulées). Chaque ligne couvre 20 ouvertures et 20 actualisations. **Aucune erreur ni divergence sur 240 contrôles** des vues, identifiants, parents, tailles, rôle propriétaire, corbeille et révision face à une relecture intégrale du même coffre. Chaque coffre contient aussi un dossier actif et un dossier en corbeille. Les tailles représentent des métadonnées, sans contenu à transférer.

Les temps indiquent médiane / p95 en millisecondes. Le départ est l’appel à `open` dans un processus déjà lancé. Compte mesure les contrôles initiaux, clé le déverrouillage suivant, dérivation comprise. Les trois temps suivants sont cumulés jusqu’au premier dossier signalé, au retour de la synchronisation et à la consultation de la racine complète. À chaud, la session reste ouverte et le journal inchangé.

| Fichiers | Index | Compte | Clé | Dossier signalé | Synchronisé | Racine | Appels à froid | Octets GET | À chaud |
|---|---|---|---|---|---|---|---:|---:|---|
| 5 × 512 o | non | 0/0 | 242,5/311 | 243,5/316 | 243,5/317 | 243,5/318 | 11 | 2 790 | 0/0 |
| 5 × 512 o | oui | 0/1 | 239,5/303 | 242,5/307 | 242,5/307 | 242,5/308 | 8 | 5 319 | 0/0 |
| 500 × 512 o | non | 0/1 | 255,5/376 | 278/416 | 278,5/417 | 278,5/417 | 506 | 189 213 | 2/4 |
| 500 × 512 o | oui | 0/1 | 242/391 | 286/456 | 286,5/457 | 286,5/457 | 8 | 323 398 | 2/5 |
| 4 × 4 Go | non | 0/0 | 236/272 | 237/273 | 237/273 | 237/273 | 10 | 2 445 | 0/0 |
| 4 × 4 Go | oui | 0/0 | 239/276 | 241/279 | 241/279 | 241/279 | 8 | 4 873 | 0/0 |

Pic RSS cumulé du processus Linux de 141 632 Kio après le premier coffre puis 176 964 Kio pour les deux suivants. À chaud, un LIST et zéro octet GET par essai. Les compteurs excluent le XML des LIST, les en-têtes et la préparation. Les zéros reflètent l’arrondi à la milliseconde. Sur 500 objets, l’index réduit les appels mais augmente le volume lu et ne réduit pas la médiane locale. Ce banc sans latence, sous droits uniformes fictifs, ne mesure ni le démarrage de l’application ni le rendu interactif, les droits hétérogènes ou un fournisseur réel. Il ne justifie aucune activation en production.

## Contrôle après restriction des droits sur l’index

Sur le code intégré à `dd42efc`, même banc et même unité, 20 passages par ligne, 120 ouvertures et 120 actualisations. Les 240 comparaisons à la référence ont réussi. L’index est réservé ici à un transport fictif sur un domaine `.invalid`. Un client installé sans garantie des droits suit les lignes « non ». Les temps ne sont pas directement comparables à la série précédente, la charge de la machine ayant varié.

| Fichiers | Index simulé | Compte | Clé | Premier dossier | Synchronisé | Racine | Appels | Octets GET | À chaud | Pic RSS cumulé (Kio) |
|---|---|---|---|---|---|---|---:|---:|---|---:|
| 5 × 512 o | non | 0/0 | 287/373 | 289/374 | 289/374 | 289/374 | 11 | 2790 | 0/0 | 139800 |
| 5 × 512 o | oui | 0/1 | 298,5/462 | 301/465 | 301/465 | 301/466 | 8 | 5473 | 0/0 | 139800 |
| 500 × 512 o | non | 0,5/1 | 407,5/580 | 452,5/730 | 453/730 | 453,5/730 | 506 | 189213 | 3/6 | 176368 |
| 500 × 512 o | oui | 0,5/1 | 384,5/438 | 482/569 | 483/569 | 483,5/570 | 8 | 323398 | 3/7 | 176368 |
| 4 × 4 Go | non | 0/1 | 369/616 | 370/619 | 370/619 | 370,5/620 | 10 | 2445 | 0/0 | 176368 |
| 4 × 4 Go | oui | 0/1 | 355,5/457 | 359,5/464 | 360/464 | 360/464 | 8 | 4712 | 0/0 | 176368 |

Chaque actualisation à chaud a effectué un LIST sans GET. Pour 500 fichiers, les 8 appels avec index simulé coûtent 323 398 octets contre 189 213 sans index. Aucune accélération de la médiane locale ne justifie de relâcher les vérifications de droits.

## Partage expérimental de 5 To après la RC18

Le 18 décembre 2026 avec Node 22.23.4, le [banc des tables de signatures](portable/tests/share-table.mjs) a traité cinq fichiers logiques de 1 To, soit 1 192 095 signatures de lecture. Reproduction depuis la racine du projet avec `GUUU_TEST_TABLE_5TB=1 node --max-old-space-size=512 --test portable/tests/share-table.mjs`.

| Mesure locale | Résultat |
|---|---:|
| Publication interrompue puis reprise | 66 056 ms |
| Ouverture de la racine | 94 ms |
| Pic mémoire du processus avec stockage simulé | 470 832 Kio |
| Requêtes de tout le scénario, contrôles et reprise inclus | 4 731 PUT et 9 475 GET |
| Blocs de données générés, déchiffrés et comparés par SHA-256 | 6 |

Les échantillons couvrent le début, le milieu et la fin de deux fichiers. Le banc exerce aussi le rejet d’une corruption. Il ne transfère pas 5 To sur le réseau. Une mesure unique sur stockage simulé ne prédit ni le débit, ni le coût, ni la mémoire d’un téléphone. L’émission reste désactivée par défaut. Voir le [contrat des pages](DECISION.md#contrat-de-qualification-des-pages-s3-guuu-share-table-1) avant tout essai.
