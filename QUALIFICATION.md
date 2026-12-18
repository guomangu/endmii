# Qualification des clients GUUU depuis la RC17

Le cahier du 18 décembre 2026 définit les scénarios ci-dessous. « À qualifier » indique une preuve encore manquante pour le parcours complet. Les identifiants T01 à T24 de ce tableau sont indépendants des anciens numéros des tests Rust. Consulter la [matrice des clients](DEVELOPPEMENT.md) et les [mesures du Drive](PERFORMANCE_DRIVE.md).

## Référence avant modification du produit

Le code produit de `c50cbe4` correspond à `20e72f0` (RC17). Les huit fichiers de distribution locaux concordent avec `SHA256SUMS`. La comparaison du site déployé reste ouverte.

- BASE-01, BASE-02 et BASE-05. Les six chemins de démarrage sont décrits dans la matrice. Une capacité détectée dans le code reste à exercer sur chaque plateforme.
- BASE-03. Les [tests de droits simulés](tests/rc17-access.mjs) distinguent deux propriétaires, un invité et deux appareils. Ils ne valident aucune politique chez un fournisseur.
- BASE-04. Sur Chromium 160.0.8195.19, le bouton est apparu en 289 ms à 320 px et 375 ms à 1440 px, avec 59 entrées réseau, 772 956 octets estimés à chaque largeur et aucune erreur observée. Une mesure par largeur, sans compte ni requête S3. [Reproduire les captures anonymes](tests/browser/README.md#référence-rc17-du-client-portable).
- BASE-06. Les [fixtures de compatibilité](tests/rc17-compat.mjs) couvrent des coffres vides et un export Windows simulé sous Node. Refaire avec des coffres peuplés et un export du lanceur natif.

### Mise à niveau et retour arrière dans Chromium

Le 18 décembre 2026, sur deux profils vierges indépendants, créer avec la RC17 un coffre v1 ou v2, enregistrer les accès locaux sans ouverture automatique puis importer un fichier fictif de 45 octets. Fermer Chromium entre les étapes. Réutiliser le même profil IndexedDB à la même origine, sans service worker. Se reconnecter au seul mot de passe, télécharger et comparer chaque octet. Toute écriture distante ou altération de l’inventaire après création entraîne l’échec.

| Étape | Largeur | Coffre v1 | Coffre v2 |
|---|---:|---|---|
| Création et import `20e72f0` | 1280 | 1 271 ms, 4 lectures, 5 écritures | 1 467 ms, 5 lectures, 6 écritures |
| Mise à niveau `fe936f6` | 390 | 796 ms, 5 lectures | 957 ms, 6 lectures |
| Retour RC17 | 768 | 967 ms, 5 lectures | 918 ms, 6 lectures |
| Seconde mise à niveau `fe936f6` | 320 | 944 ms, 5 lectures | 959 ms, 6 lectures |

Temps de navigation jusqu’au fichier visible, interactions automatisées incluses. Les requêtes comptées couvrent aussi le téléchargement. Les six téléchargements sont identiques à la source. Aucune écriture au redémarrage. Une exécution par configuration sur stockage simulé, sans valeur de référence pour la vitesse du fournisseur.

Dans un essai distinct, créer un partage direct protégé par phrase avec la RC17. Ouvrir et télécharger sur le client `fe936f6`. Recharger également le propriétaire avec ce client et retrouver le lien dans son historique. Vérifier la conservation après conflit de révocation, puis le refus d’ouverture après révocation réussie. Refaire en inversant les deux clients. Les deux sens ont réussi avec les contrôles de `direct-sharing-browser.mjs` en remplaçant les ressources servies à l’invité et au propriétaire après rechargement. Ce contrôle ne qualifie ni le relais ni une mise à niveau des paquets natifs.

Le parcours de réouverture est maintenant [reproductible avec Playwright](tests/browser/README.md#aller-retour-rc17-et-révision-locale). Un second passage sur `b60b34c` a confirmé les six réouvertures sans écriture et les téléchargements identiques.

## Lecture et permissions

À `291068b`, les tests ciblés couvrent le journal local borné, les commandes tardives, les plages invitées, le lecteur réduit et les permissions de la passerelle. Voir les [contrôles Android](android/README.md) et les [tests portables](portable/tests/README.md). Les erreurs réseau, le retrait d’accès et la libération des ressources restent à éprouver sur les plateformes installées.

Sur Android 15 émulé x86-64, WebView 124.0.6367.219, l’APK RC17 signée démarre en 1 937 ms sur profil vierge puis 754 ms après arrêt forcé et désactivation du Wi-Fi et des données mobiles. Ces durées proviennent de `am start -W`, avant vérification du formulaire par UIAutomator. La fenêtre protégée par `FLAG_SECURE` exclut les captures. Aucun dialogue micro observé au démarrage. Build Tools 36.0.0 confirme l’absence de RECORD_AUDIO.

Le délai supplémentaire Android est borné. [AudioManager.isMusicActive](https://developer.android.com/reference/android/media/AudioManager#isMusicActive()) peut signaler une autre application. Comparer avec un [service Media3](https://developer.android.com/media/media3/session/background-playback) avant de décider d’une migration. Références consultées le 18 décembre 2026.

Les seuils restent de deux heures par mode (écran verrouillé, arrière-plan, lecteur réduit ou détaché, film 4K), quatre heures pour la file, dix changements de réseau et vingt cycles de veille. Vérifier propriétaire et invité, puis l’arrêt à expiration. Une piste synthétique locale ne couvre ni le déchiffrement ni la reprise réseau.

### Reprise et interruptions

À `1ee240c`, [range-resume.mjs](portable/tests/range-resume.mjs) simule dix coupures par rôle. Propriétaire et invité reprennent au même bloc, sans renouveler le lien invité. Les scénarios de refus, d’absence, de corruption et d’expiration arrêtent la lecture. Au plus quatre essais et trois attentes, soit 105 secondes hors traitement. Les vingt cycles de visibilité simulés dans Chromium ne mesurent pas la mise en veille du matériel. La pause volontaire survit à la réduction et à la restauration. BrowserOS Neo confirme la reprise explicite, le changement de piste et la fermeture. Le scénario `expiry` du [banc d’endurance](portable/tests/endurance.mjs) retire le lecteur 186 ms après l’échéance d’une minute sur stockage simulé. Le MP4 virtuel de 5,37 Go permet la recherche à 63 secondes et le changement de piste audio. Ce test ne qualifie pas deux heures de décodage 4K.

### Prototype MED-06

Le [laboratoire Media3](android/media3-lab/README.md) à `c832abb` utilise [Media3 1.11.1](https://developer.android.com/jetpack/androidx/releases/media3#1.11.1) du 25 novembre 2026 et un [service de session](https://developer.android.com/media/media3/session/background-playback). Deux constructions de test, dont une hors ligne, donnent les mêmes DEX. Signature de test, service privé, absence de réseau et de microphone vérifiés. Les vecteurs Node et Java couvrent les contextes v1/v2, la corruption, la limite de bloc et la pause abandonnée. La piste synthétique de sept minutes et les refus simulés ne démontrent pas le fonctionnement S3. Conserver le lecteur de production pendant la comparaison sur appareil.

### Reproduction MED-03 sur Android 15 émulé

Deux APK de qualification à signature éphémère, WebView 124.0.6367.219, processeur x86-64. La page de test lit un WAV synthétique mono 8 kHz de 330 s via un élément Audio. Elle utilise le pont Android du commit testé et neutralise les envois d’état « playing » pendant 260 s après le premier signal. Les autres commandes restent actives. Notifications refusées, écran mis en veille après démarrage. Contrôler le temps monotone depuis « playing », la position du média toutes les dix secondes et les événements de la commande native et du lecteur. Vérifier la veille et le service par `dumpsys power` et `dumpsys activity services`.

| Code | Résultat observé |
|---|---|
| `20e72f0` | Commande native à 240 249 ms, pause du lecteur à 240 310 ms, position 234 s. Service média disparu. |
| `8e0c05f` | Progression à 240, 260 puis 310 s sans pause. Service média actif écran éteint après l’échéance. Arrêt forcé en fin de mesure. |

Avec les signaux normaux à `8e0c05f`, le lecteur a atteint 260 s écran éteint. Après `cmd media_session dispatch pause`, la commande a été reçue à 266 140 ms, suivie de la pause à 266 144 ms. La position était encore de 265 s lors de l’arrêt volontaire à 286 341 ms. Avant la fermeture forcée du processus, aucun service de lecture, verrou de veille GUUU ou session média ne subsistait dans les relevés. La notification et les transferts concurrents restent à contrôler séparément.

La commande précède la pause de 61 ms dans le scénario de référence. Une seule exécution par version. L’émulateur sans sortie sonore permet de vérifier la progression du lecteur. Il ne prouve ni le son audible ni la cause sur téléphone. Aucun compte réel, média S3 ou transfert simultané dans ce test. Sous Linux à `291068b`, `python3 tests/native/fullscreen.py` a retrouvé l’image et les sous-titres WebKitGTK en plein écran 1440 × 960, puis mesuré zéro pixel de sous-titres après désactivation et le retour en 1120 × 760.

## Comptes et autonomie

À `a786c68`, sur Chromium avec S3 et pont Windows simulés, création sur le port 31621 puis réouverture sur 31622 avec le seul mot de passe, sans import. Un mauvais mot de passe a été rejeté avant toute nouvelle requête S3. Le scénario vérifie le retrait du fragment et l’absence de stockage IndexedDB. Le lanceur compilé pour x86_64-pc-windows-gnu avec Rust 1.100.1 et MinGW 16.2.1 importe CryptProtectData et CryptUnprotectData. Le test ne lance pas Edge ni le chiffrement [DPAPI utilisateur](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata). Vérifier sur Windows le changement d’utilisateur, le refus du stockage et le risque de visibilité du jeton dans les arguments du navigateur. Les transferts délégués au système et la sélection automatique du format restent à qualifier.

Sur `4429d0a`, BrowserOS Neo a exercé la création avec nom et la création par référence portable, puis le verrouillage et la déconnexion. [La politique de création](portable/tests/creation-policy.mjs) interdit une écriture après refus de liste, erreur réseau ou annulation. Deux créations sans nom lancées simultanément peuvent chacune voir un espace vide et créer deux préfixes différents. Les écritures conditionnelles par objet ne fournissent pas de transaction entre ces deux préfixes. Terminer une seule création et utiliser sa référence sur le deuxième appareil.

## Ouverture et synchronisation

À `dd42efc`, le parcours courant ne demande plus de politique d’index. Le client relit le journal quand il ne peut pas démontrer l’uniformité des droits, ce qui concerne tous les fournisseurs réels actuels. Le banc de référence compare la vue et la corbeille du propriétaire, sans trafic S3 réel. Voir les [mesures après restriction](PERFORMANCE_DRIVE.md#contrôle-après-restriction-des-droits-sur-lindex). Refaire les scénarios avec retrait de droits sur le stockage dédié, quota épuisé et cache endommagé.

Sur `5bdfb1a`, vingt démarrages indépendants de Chromium 160.0.8195.19 sur Linux, espace v1 sans index, [benchmark-login.mjs](portable/tests/benchmark-login.mjs) instrumenté, 50 dossiers de dix films logiques de 4 Go, délai simulé de 100 ms par requête. Lecture audio d’endurance en parallèle. Le p95 est le dix-neuvième temps trié.

| Repère | Médiane (ms) | p95 (ms) |
|---|---:|---:|
| Fin de navigation initiale du navigateur | 128,5 | 148 |
| Soumission → première ligne visible dans le DOM | 2 304,5 | 2 323 |
| Soumission → 50 dossiers présents | 2 310 | 2 332 |
| Clic sur le premier dossier → dix entrées dans le DOM | 4 | 4 |

Par essai, 2 LIST et 551 GET, 203 266 octets de corps GET, hors réponses LIST et en-têtes, au plus 32 requêtes simultanées, aucun bloc de film lu, aucune erreur. Maximum RSS relevé par GNU time sur les lancements Node, 228 160 Kio. Cette valeur ne cumule pas la mémoire des processus Chromium. Les repères DOM ne mesurent ni la peinture à l’écran ni un fournisseur réel.

Sur `bd55d5e`, [entry-window-browser.mjs](portable/tests/entry-window-browser.mjs) avec `--measure`, Chromium 1280 × 800, 300 éléments, 150 par page et 20 allers-retours. Les commandes de dix lignes sont montées pour 674 nœuds. Médiane et p95 de 6,55 et 11,1 ms dans le DOM, 33,35 et 33,7 ms après deux trames, 33,3 et 33,6 ms au retour. Sélection multipage, filtre, clavier, purge isolée et refus 403 vérifiés. Le [rapport du moteur](PERFORMANCE_DRIVE.md) détaille les 480 comparaisons séparées.

## Partage

À `d4f4138`, le [fichier d’accès](portable/README.md#accès-par-fichier-lien-ou-qr) et le QR transportent le même droit que le lien. Le fichier est transmissible. Conserver la phrase séparément. La vérification locale de l’archive ZIP a retrouvé les 70 ressources attendues, y compris les modules de diagnostic et d’accès. Les permissions réelles, les dossiers évolutifs et les appareils physiques restent à qualifier.

Sur `5bdfb1a`, l’interface et le moteur refusent les nouvelles invitations durables à un compte faute de preuve d’isolation effective. La commande du bureau échoue avant accès au stockage. [Les tests de délégation](portable/tests/delegation.mjs) distinguent cette interdiction de la lecture des anciennes invitations. Une sélection temporaire ne donne aucune identité générale au destinataire. Une adresse stable sur relais facultatif peut renouveler les autorisations ciblées de lecture, limitées à sept jours par émission.

Une révocation confirmée avertit les lecteurs de la page et, si BroadcastChannel est disponible, les fenêtres à l’écoute de la même origine. Sur les autres appareils, une URL signée déjà obtenue reste potentiellement utilisable jusqu’à échéance. Le système peut terminer un téléchargement déjà délégué.

À `99339d7`, un partage direct de 60 s sur S3 simulé a transmis un MP3 de 125 s. Dans Chromium, la lecture invitée progressait encore à 54,91 s, 3 169 ms avant l’échéance. Le test a constaté l’avis d’expiration, la pause, le retrait du lecteur et le masquage de la bibliothèque 161 ms après échéance. Mesure en temps réel sur un seul passage.

## Paramètres et navigation

Les dix rubriques de paramètres ont été ouvertes et refermées au clavier sous Chromium sur `55bf383`. À 320, 360, 390, 768, 1280 et 1920 pixels, les contrôles visibles restent dans le cadre. Le banc [Vues du client commun](tests/browser/README.md#vues-du-client-commun) couvre aussi un nom long, les thèmes, la sélection et la réduction des animations.

Sur `20e72f0`, `74447e5` et `b39320b`, le même fichier fictif « Au bord du lac.wav » de 45 secondes a servi à comparer connexion, Drive, lecteur, partage et paramètres aux six largeurs. Les 90 captures locales sont dans `target/comparaison/` sur le poste de qualification. Les deux premières versions servent de référence. Sur la troisième, le fichier et ses actions sont visibles à 320 pixels après import. Les transferts terminés sont repliés et les rubriques du Drive dépendent de la destination. Le test ne remplace ni l’essai sur appareil ni un contrôle au lecteur d’écran.

Sur l’archive extraite de `5ba9da4`, 30 captures ont servi à compléter le comparatif local. Firefox 162.0 sous Xvfb et Orca 50.3, registre AT-SPI et profil temporaires, sortie Speech Dispatcher simulée. À 150 % de zoom natif enregistré, les annonces au clavier exposent les quatre parcours d’accueil, le choix « Accès », l’adresse obligatoire, le diagnostic replié et la région facultative. Le choix de connexion se répète sur cette version.

Sur le ZIP `bd79aee` de 78 ressources, même banc et zoom natif enregistré à 200 %, parcourir l’accueil par Tab. Orca annonce une seule fois chacune des quatre actions et distingue le choix « Espace existant ». Le test exclut l’évaluation de la voix elle-même. La nouvelle comparaison locale regroupe 150 captures (cinq versions, cinq vues, six largeurs). Les 35 captures de la suite Chromium ont également été régénérées sur les sources et sur le ZIP extrait.

## Pochettes et lecture

Sur `1f5acea`, FFmpeg 8.1.4 et Mutagen 1.47.0 ont servi à fabriquer des extraits de deux secondes en MP3, FLAC, M4A, Ogg Vorbis et Opus. Le titre accentué, l’artiste, l’album et l’année ont été lus et le PNG extrait était identique à l’icône de test. Un second M4A de 4 697 249 octets avec la boîte `moov` en fin de fichier échouait avec la lecture du premier bloc. Après correction, le lecteur de métadonnées local demande 39 932 octets et retrouve le titre et le PNG. Cette mesure exclut le transport S3, qui exige l’authentification de blocs entiers.

[Parcours Chromium](portable/tests/artwork-browser.mjs) et contrôle BrowserOS Neo en lecture normale et réduite. Sur `81a1ddf`, le test WebKitGTK sous Mutter compte 3 395 pixels blancs avec les sous-titres SRT, zéro après désactivation et retrouve la taille initiale à la sortie du plein écran. À rejouer sur les clients emballés.

## Automatismes et limites

Sur `eb0b2d4`, 55 tests Node et neuf parcours Chromium ont réussi. [Le test de vérification](portable/tests/automation-browser.mjs) suspend une lecture distante sur deux fichiers simulés. L’annulation et le verrouillage n’ont entraîné aucune modification ni requête supplémentaire au retour en ligne. Une requête déjà envoyée peut néanmoins se terminer.

Le contrôle manuel prélève un bloc par fichier parmi les huit premiers fichiers non vides, avec un plafond de 32 Mio et 45 secondes. Il ne prouve pas l’intégrité du reste du coffre. L’analyse après import traite au plus les 32 dernières pistes en trois secondes sans lecture distante supplémentaire. Les déclencheurs et arrêts sont décrits dans le [guide du client](portable/README.md).

## Distribution candidate

À `6c4b769`, le ZIP Web contient 78 ressources, SHA-256 `dbde50512d23a002d9fa34e3dc6502ff5563fd3d83035065ec1b754a33c39b08`. Rejouer [T19 sur le ZIP extrait](portable/tests/README.md) à la racine HTTPS, sous `/portable/` et sous `/drive_1/app-v2/`. Sous Chromium et S3 simulé, le worker mis à jour attend pendant la lecture et le transfert de 4 194 371 octets. L’envoi aboutit sans altération et la piste arrive au terme prévu. Le contrôleur reste identique, aucune fuite de plage observée. La migration du profil entre origines, le fonctionnement hors connexion et la coexistence des workers passent. Revue BrowserOS Neo sur les trois chemins avec ouverture et annulation de lien.

Le [contrôle final](packaging/release.py) exige les six distributions, les sommes locales et les exécutables Windows de référence. L’APK de test renommé échoue sur le certificat, celui de RC17 sur la version et le ZIP Windows de `eb0b2d4` sur les ressources périmées. Ces refus ne démontrent pas la conformité du futur lot signé. Suivre la [procédure de diffusion](releases/README.md).

Sur les sources Android et Windows de `eb0b2d4`, la construction de qualification Android avec Build Tools 36.0.0 et `android/verify.sh` confirme la version 0.1.0-rc18 (18), le manifeste, les huit permissions sans microphone, les ressources et la signature de test. Cette clé éphémère ne permet aucune mise à niveau de la RC17 publiée. La signature stable et l’installation en conservant les données restent à vérifier.

Le prévol Linux sur `eb0b2d4` a comparé aux sources six fichiers dans chacun des trois paquets (tar Linux, RPM 13.fc44, DEB révision 13). Le premier essai avait refusé une page embarquée antérieure à la fusion. Après recompilation, `packaging/verify.sh` réussit. Le ZIP Web contient désormais 77 ressources, SHA-256 `014ca12c78f503e186fd21123be6870ea57ab65a353ae015a5a74bac2ff6f37e`. Les 70 fichiers JavaScript et les deux feuilles de style du ZIP sont identiques aux ressources de l’APK de test et présents dans le binaire Windows. La page Windows ajoute le marqueur du lanceur et le script local de session. Ces contrôles statiques ne valident pas le rendu natif.

Le lanceur Windows x86_64 GNU et la CLI optimisés ont été emballés avec `windows/package.py`. Le contrôle du client embarqué, la décompression et les six sommes internes réussissent. Version 0.1.0-rc18 et notice Microsoft présentes après extraction. Exécution sur Windows et protection DPAPI native à qualifier. Les archives de prévol sont exclues de la diffusion.

## Sauvegarde et migration

Sur stockage simulé, pour chaque format v1 et v2, exporter depuis RC17 un dossier contenant un fichier vide et un fichier de 4 194 341 octets, une liste de lecture et une position de 1,25 s. Fermer puis restaurer avec `5bdfb1a` sur un autre coffre neuf et une autre origine. Une altération du dernier octet a été refusée avant toute écriture. Après restauration de la copie intacte, verrouillage et nouvelle ouverture, comparer les SHA-256, le dossier parent, la référence de piste remappée et la position. Ces contrôles réussissent, le stockage source reste identique.

Sur `fe60051`, cinq tests réussis dans [archive.mjs](portable/tests/archive.mjs) et [migration-engine.mjs](portable/tests/migration-engine.mjs). L’interruption après le premier objet, le refus d’une cible divergente et la reprise avec comparaison des deux stockages sont couverts. Les contrôles suivants couvrent les autres points d’interruption sur stockage simulé. La réouverture physique reste à qualifier.

La [matrice de compatibilité](COMPATIBILITE.md) décrit les options de retour. Sur `26f64b6`, [backups.mjs](tests/browser/backups.mjs) restaure les deux formats depuis RC17 dans un contexte JavaScript vierge. [relaunch.mjs](portable/tests/relaunch.mjs) reproduit la reprise après interruption dans Chromium.

## Contrôles transversaux

Les suites Rust `publication` (4) et `sharing` (3) passent sur le cœur du jalon 95c. Pendant les intégrations, exécutions successives sur le checkout de travail, à rejouer sur une révision unique avant diffusion. 147 tests Node du début de la CI et 11 du bureau, 54 tests Rust du cœur et 73 du bureau, plus MPRIS isolé. `tests/isolated.sh` et `tests/recovery.sh` ont réussi dans un trousseau jetable. Les contrôles du bureau ont nécessité WebKitGTK et JavaScriptCoreGTK 2.54.3 via pkg-config. Les tests natifs private_webkit_login et private_webkit_fullscreen du binaire de qualification des comptes ont réussi sous Mutter avec Xwayland, D-Bus et trousseau jetables. Les essais fournisseur restent distincts.

Le 18 décembre 2026, `npm audit --audit-level=low` sur ui et tests/browser n’a signalé aucune vulnérabilité. `cargo audit` 0.23.0, base du 18 décembre `d1dd20eee` actualisée en ligne, a contrôlé les trois fichiers Cargo.lock sur `db503d5`. Avertissement de maintenance pour basic-toml 0.1.10 dans le cœur et le bureau, [RUSTSEC-2026-0374](https://rustsec.org/advisories/RUSTSEC-2026-0374.html). Dépendance de compilation via i18n-config 0.4.8 et les macros de traduction de age 0.13.0. Aucun correctif disponible dans l’avis consulté.

L’APK de test `f13c446` a été reconstruit après renforcement du canal Android de sauvegarde. Huit permissions, aucun microphone, contrôle Android réussi. Le [prévol](packaging/preflight.py) a examiné les deux APK de test (`eb0b2d4` et `f13c446`), les ZIP Windows et Web de `eb0b2d4` et quatre traces synthétiques (sauvegarde, expiration, lecture Android et écoute partagée). Un faux positif qui traversait plusieurs chaînes du DEX est corrigé. La recherche de marqueurs de test et d’adresses privées ne suffit pas à exclure toute fuite.

## Couverture des exigences

Les intervalles incluent les deux bornes. « Partiel » réserve la décision de clôture jusqu’au contrôle indiqué. Les preuves T01 à T24 ci-dessous détaillent le contexte et les limites des essais. Un résultat sur stockage simulé ne valide pas les politiques du fournisseur.

| Exigences | État | Preuve disponible ou contrôle restant |
|---|---|---|
| BASE-01 à BASE-06 | Partiel | Référence, plateformes et essais de retour RC17, compléter T01, T22 et T24 sur les installations. |
| MED-01 à MED-05 | Partiel | Reproduction MED-03 et diagnostic local, vérifier la chronologie de chaque mode T17. |
| MED-06 à MED-07 | Partiel | Délai Android borné, qualifier au-delà de la prolongation et évaluer le service natif. |
| MED-08 à MED-11 | Partiel | T16–T17, vérifier réseau intermittent, vidéo détachée et libération après arrêt. |
| PERM-01 à PERM-04 | Partiel | T18 et vérification Android, examiner les paquets finaux et la diffusion sur appareil. |
| AUTH-01 à AUTH-07 | Partiel | T01, T04 et T12, vérifier découverte sans LIST et récupération sur profils vierges. |
| AUTH-08 à AUTH-11 | Partiel | T02–T04, vérifier les trousseaux natifs et les transferts délégués. |
| AUTH-12 à AUTH-16 | Partiel | T04–T06, T19, T22, vérifier changement d’identité, export et démarrage hors site. |
| FAST-01 à FAST-06 | Partiel | [Performances](PERFORMANCE_DRIVE.md), T07–T09. Index synthétique réservé aux droits uniformes. Mesurer le chemin effectif chez le fournisseur. |
| FAST-07 à FAST-12 | Partiel | T07–T09 et banc comparatif, compléter échelle, cache, quota et révocation. |
| SHARE-01 à SHARE-08 | Partiel | T10–T13, compléter les parcours par type d’accès et les vues d’historique. |
| SHARE-09 à SHARE-15 | Partiel | T10, T12, T18, T22. Exercer les associations de fichiers et de liens sur chaque système. |
| SHARE-16 à SHARE-21 | Partiel | T11, T13, T15. Vérifier les droits réels et la révocation en cours de lecture. |
| SHARE-22 | Vérifié en local | T14 sur passerelle SQLite, concurrence de deux retraits. |
| SHARE-23 | Partiel | Nettoyage conditionnel simulé dans direct-sharing.mjs, vérifier la politique d’expiration du stockage. |
| UX-01 à UX-07 | Partiel | Rubriques et clavier, vérifier les messages de récupération, annulations et confirmations sur appareils. |
| UI-01 à UI-06 | Partiel | T21 et T24, captures et navigation Chromium, compléter retour Android et accessibilité native. |
| DIST-01 à DIST-04 | Partiel | T19, archive et mise à jour locales, installation PWA système à exercer. |
| DIST-05 à DIST-07 | Partiel | T19, T22, T24, vérifier paquets signés, anciennes routes et profils après mise à niveau. |
| ART-01 à ART-08 | Partiel | T16 et six extraits, contrôler l’intégration des clients natifs et le comportement sur écran verrouillé. |
| AUTO-01 à AUTO-06, AUTO-11 à AUTO-12 | Partiel | T23 et tests des automatismes. Vérifier la persistance des préférences et la reprise sur appareils. |
| AUTO-07 à AUTO-10 | À instruire | Dépendances et priorité P2 dans la feuille de route. |
| MIG-01 à MIG-04 | Partiel | T05, T12, T19–T20, T22, compléter interruption et désactivation séparée. |
| SEC-01 à SEC-05 | Partiel | T09, T15, T18, T20 et contrôles transversaux, renouveler les audits sur le candidat final. |
| FIN-01 à FIN-07 | Ouvert | Rapprocher cette matrice des preuves de distribution, des durées et des essais externes avant publication. |

## Parcours et résultats

| ID | Procédure | Attendu | État vérifié |
|---|---|---|---|
| T01 | Installer sur profil vierge, créer puis rouvrir le coffre | Parcours simple, aucune question sur le journal ou sa version | Partiel. Création et réouverture v1/v2 sous Chromium, paquets natifs à qualifier. |
| T02 | Essayer les trois politiques de mémorisation, fermer puis relancer deux fois | Comportement conforme à chaque choix | Partiel. Chromium sur bb4ffa6, trousseau simulé, deux redémarrages complets par politique. Aucune mémorisation, profil manuel et ouverture automatique conformes. Restent les trousseaux natifs. |
| T03 | Verrouiller, déconnecter, oublier A puis ouvrir B | Aucune réouverture involontaire, aucun contenu croisé | Partiel. Même banc, verrouillage maintenu au redémarrage, mot de passe retiré à la déconnexion, profil oublié, aucun nom ni fichier de A dans B. À répéter sur appareils. |
| T04 | Invalider le trousseau, refuser le stockage navigateur, changer le port Windows | Solution manuelle sûre et conservation des profils valides | Partiel. Changement de port simulé, refus et invalidation natifs à qualifier. |
| T05 | Changer les autorisations S3 puis reconnecter le même coffre | Aucun coffre dupliqué, aucune perte de données | Partiel. [policies-browser.mjs](portable/tests/policies-browser.mjs) vérifie sur bb4ffa6 le refus distant, le refus local, le remplacement sans doublon et la réouverture. journal-index.mjs ignore l’index antérieur. Reste la modification IAM réelle avec reconnexion au profil. |
| T06 | Bloquer site GUUU et relais depuis une application installée | Drive, lecture, import direct et partage temporaire opérationnels | Partiel. Connexion affichée dans l’APK RC17 sans réseau. Fonctionnement S3 à contrôler. |
| T07 | Ouvrir à froid, à chaud, avec index absent, ancien ou endommagé | Données correctes, aucun choix de mode lent | Partiel. 480 contrôles sur deux révisions, stockage simulé et droits uniformes fictifs. |
| T08 | Écrire simultanément sur deux appareils, couper une publication, reprendre | Aucun événement perdu ou appliqué deux fois | Partiel. 1c29302, deux sessions simulées par format v1 et v2, dix paires de créations simultanées, index à 20, ajout puis panne avant publication du manifeste. Réouverture à 21, republication et égalité avec la lecture intégrale. À reproduire sur appareils. |
| T09 | Retirer un droit puis ouvrir depuis un cache et un index antérieurs | Aucune nouvelle exposition par une copie locale ou distante devenue inadmissible | Partiel. journal-index.mjs refuse GET et LIST simulés malgré l’index antérieur. Après refus LIST à l’actualisation, session verrouillée et entrées vidées. Restent cache persistant et retrait IAM réel. |
| T10 | Partager un fichier, un dossier et une sélection par lien, fichier puis QR | Même portée et même durée dans les trois cas | Réussi sur Chromium et S3 simulé, 5bdfb1a. Même URL et portée pour un fichier, un dossier et une sélection de deux fichiers. |
| T11 | Ajouter un fichier après partage figé, répéter sur dossier évolutif autorisé | Seul le mode évolutif expose l’ajout prévu | Partiel. Nouvel élément absent de la sélection figée. Mode évolutif non qualifié. |
| T12 | Importer une ancienne invitation et un kit, tester un format invalide | Compatibilité conservée, refus clair sans altération de session | Partiel. RC17 ↔ 81a1ddf, kits et invitations v1/v2 décodés dans les deux sens. Lecteur ouvert sur le dossier attendu. Kit tronqué, invitation altérée et type incorrect refusés. Vue et objets simulés inchangés. Reste le diagnostic dans l’interface. |
| T13 | Ouvrir un lien expiré, révoqué ou protégé par une phrase incorrecte | Refus conforme à la garantie réelle, limites indiquées | Partiel. direct-sharing.mjs v1/v2 refuse après révocation et bloque le GET à échéance. Sur 1c29302, Chromium affiche « Phrase incorrecte ou lien invalide » sans téléchargement. Révocation locale des sessions averties testée. Reste le fournisseur réel. |
| T14 | Retirer deux fois en parallèle un kit à usage unique | Une seule remise réussie | Test passerelle test_confirm_once, une remise 200 et un refus 404. |
| T15 | Vérifier les accès voisins avec un invité et une boîte de dépôt | Aucun droit supplémentaire par accès direct au stockage | Partiel. 21 tests locaux de droits, invitations et remise. La politique de dépôt autorise la relecture dans la boîte dédiée. Les nouvelles délégations non vérifiées sont refusées. L’isolation IAM chez le fournisseur reste à contrôler. |
| T16 | Lire des morceaux avec et sans illustration, changer rapidement de piste | Image correcte, lecture immédiate, aucune fuite de pochette privée | Chromium réussi. Pochette 256 × 256 visible après réduction, disparition au changement de piste sans image, aucune lecture privée. Contrôles natifs à qualifier. |
| T17 | Réduire, restaurer, détacher, changer d’application, verrouiller l’écran | Aucune pause involontaire dans les modes pris en charge | Partiel. Réduction et restauration automatisées dans Chromium. Voir les limites de durée ci-dessus. |
| T18 | Installer sur profils vierges, lire, diffuser et scanner un QR | Aucune demande micro, refus caméra contournable par collage | Partiel. RC17 et APK de test sans microphone. Lecture et collage de lien dans Chromium avec micro, notifications et caméra refusés, sur sources et ZIP. Diffusion et QR à vérifier sur appareil. |
| T19 | Déployer le même ZIP à la racine puis en sous-dossier, installer la PWA et la mettre à jour | Liens, assets, workers et navigation opérationnels | Partiel. ZIP extrait sur trois chemins HTTPS, worker en attente pendant lecture et envoi simultanés réussis. Installation depuis le menu système à qualifier. |
| T20 | Restaurer une sauvegarde et simuler une migration interrompue | Intégrité vérifiée et retour à un état utilisable | Partiel. Restauration Linux isolée et RC17 v1/v2 simulées réussies. Interruption après le premier objet, reprise et comparaison réussies. Voir Sauvegarde et migration. |
| T21 | Naviguer au clavier et sur téléphone avec zoom, thème sombre et noms longs | Actions accessibles, texte lisible, focus conservé | Partiel. 1c29302, 35 captures Chromium, six largeurs, paysage, sombre, noms longs, clavier et zoom CSS à 200 %. Orca et zoom natif 200 % sur l’accueil Firefox. Restent téléphone et retour Android. |
| T22 | Mettre à jour la RC17 avec profils et partages existants | Aucun besoin de supprimer l’installation ni de recréer le compte | Partiel. Partages directs RC17 ↔ fe936f6. Sur v1 et v2, RC17 → bb4ffa6 → RC17 → bb4ffa6, six téléchargements identiques sans écriture à la réouverture. |
| T23 | Couper la connexion pendant un transfert puis relancer | Reprise compatible sans corruption ou indication explicite de la limite | Partiel. transfers.mjs interrompt après un bloc, verrouille, rouvre, rejette source et bloc altérés, reprend puis compare chaque octet exporté. Sur bb4ffa6, Chromium persistant, S3 simulé, erreur internetdisconnected au PUT du deuxième bloc puis fermeture et relance du navigateur. Même fichier et date, trois PUT réussis distincts, une entrée, les 8 388 645 octets déchiffrés correspondent. Reste la coupure sur appareil. |
| T24 | Comparer les cinq vues principales sur les versions emballées | Même vocabulaire et fonctionnalités communes, écarts documentés | Partiel. Cinq écrans Web aux six largeurs sur ZIP extrait. Comparaison des paquets natifs à faire. |
