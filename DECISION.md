# Choix du prototype GUUU

Le 16 décembre 2026, sur Ultramarine 44 x86_64 avec rustc 1.100.0. Le dépôt initial contient le cahier GUUU v1.0 seul. Aucun code applicatif à reprendre.

## Comparaison

- [rclone crypt](https://rclone.org/crypt/) v1.75.2 ([MIT](https://rclone.org/licence/)) convient au montage avec secret de groupe. Sur stockage local jetable, après `copyto` de 8 388 608 octets synthétiques produits par `random.Random(42).randbytes(8388608)`, l’objet chiffré occupe 8 390 688 octets. Les sorties de `cat --offset 1048573 --count 131077` et de `cat` intégral correspondent au clair selon `cmp`. Le secret partagé impose une rotation collective et ne distingue pas les auteurs du catalogue.
- [Peergos web-ui v1.46.0](https://github.com/Peergos/web-ui/releases/tag/v1.46.0) ([GPL v3](https://github.com/Peergos/web-ui/blob/v1.46.0/LICENSE)) reste une référence de partage si un serveur Peergos devient acceptable. Son exploitation ajouterait un service à maintenir. Aucun composant repris.
- Retenir Rust et [age 0.13.0](https://docs.rs/crate/age/0.13.0) (MIT ou Apache-2.0) pour éprouver la lecture aléatoire locale avant S3. Déléguer le chiffrement à age. Le coût propre à GUUU reste la gestion des identités, des publications signées, des conflits et de la récupération.

## Limites

Les lectures S3 et la restauration locale en profil vierge sont vérifiées ci-dessous. Restent à qualifier le partage intercomptes sur S3, la restauration chez un autre fournisseur et la comparaison complète avec Peergos et rclone.

## Lecture locale du 16 décembre 2026

Sur Ultramarine 44 x86_64, la première version à une page a lu 106 961 949 octets chiffrés pour 6 638 230 octets utiles sur 100 plages du corpus de 8 388 645 octets. En debug, p95 de 206 ms et pic RSS de 5 564 Kio. Les lectures répétées justifient un cache borné avant la mesure S3.

Interopérabilité ponctuelle avec [age Go 1.4.0](https://github.com/FiloSottile/age). Générer une identité en mémoire avec age-keygen, transmettre le destinataire public à encrypt_corpus pour 2 097 155 octets, puis déchiffrer avec age -d en fournissant la clé par tube. Comparaison exacte au motif v1 pour X25519 classique puis pour le destinataire hybride par défaut. Réserver X25519 classique aux essais du cahier.

## Qualification du stockage

Réserver les essais réseau au bucket dédié configuré hors Git. Les contrôles hors réseau couvrent le format des plages et les erreurs de réponse. Vérifier séparément auprès du fournisseur les préconditions de création, de lecture et de suppression. En l’absence d’ETag après un PUT, signaler un résidu possible et éviter toute suppression inconditionnelle.

## Cache de 32 pages

En release sur les mêmes 100 plages du corpus de 8 Mio + 37 octets, les lectures de chiffré passent de 106 961 865 à 8 390 953 octets (9 chargements), le pic RSS de 3 700 à 11 732 Kio. Sur 128 Mio + 37 octets, elles passent de 117 506 776 à 94 404 979 octets, le pic RSS de 3 900 à 35 856 Kio et le p95 de 3 866 à 4 552 µs. Mesures ponctuelles avec /usr/bin/time, hors réseau. Retenir la réduction des volumes sans conclure à un gain systématique de latence.

## Qualification S3 du 16 décembre 2026

IDrive e2, bucket de test dédié. Après activation de l’offre, les PUT HTTPS fonctionnent. Avec le SDK Python, GET Range des 36 derniers octets sur 1 048 605 renvoie 206 et les octets attendus. Mauvais If-Match en lecture et création répétée avec If-None-Match refusés par 412. Deux PUT concurrents avec le même ETag donnent 200 et 412. Une connexion perdue avant confirmation du nettoyage a nécessité une relecture et un DELETE conditionnel ciblé.

Avec la CLI Rust en release et 100 plages par corpus, cache applicatif initialement vide, le corpus de 8 Mio + 37 octets demande 9 chargements et 8 390 956 octets chiffrés, p95 de 52 ms. Sur 128 Mio + 37 octets, 91 chargements, 94 404 894 octets lus pour 6 638 230 octets utiles, p95 de 205 ms et RSS maximal de 41 384 Kio. Préfixe de test vide après contrôle. Ces essais ne mesurent ni le décodage vidéo, ni les rôles distincts, ni le multipart.

## Bureau Linux du 16 décembre 2026

Sous WebKitGTK 2.54.3 et Tauri 2.13.1, WebDriver dans une session D-Bus et X11 jetable valide la création d’un dossier, l’import Zenity, le verrouillage et la réouverture. Une mire VP8 WebM 480 × 270 de sept secondes produite par FFmpeg affiche la trame à quatre secondes via Blob. Le protocole guuu-media échoue avec MediaError 4 sur la même mire répétée quinze fois (10,2 Mio). Tester le repli Range du §8 en visant la position 72 s.

Avec le SDK Python sur le stockage distant de test, abandon multipart 204, pagination de deux parties une par page, finalisation conditionnelle 200, lecture exacte de six octets à la jonction (206) et refus au-delà de la fin (416). Aucun objet ni transfert résiduel. Cette validation fournisseur ne constitue pas un import multipart depuis l’interface.

## Validation du pont vidéo et limite du DELETE

La lecture HTTP sur boucle locale a remplacé le protocole personnalisé au-delà de 8 Mio. Sur la même mire de 10,2 Mio, le client Tauri de développement restitue 104,985 secondes et 480 × 270 pixels. Après un saut à 72 s, 20 déplacements supplémentaires ont réussi, avec un p95 de 2 264 ms incluant le pilotage WebDriver. Verrouillage et réouverture validés. Ce test local ne qualifie pas le scénario vidéo distant de 50 Go.

Sur IDrive e2, une seconde finalisation multipart avec If-None-Match a renvoyé 412 et préservé les données. En revanche DELETE avec un If-Match incorrect a renvoyé 204. Un second essai a remplacé un objet de test, envoyé DELETE avec son ancien ETag puis vérifié HEAD 404. Ne pas utiliser DELETE conditionnel comme protection contre une modification concurrente. Le nettoyage de la CLI est réservé à ses propres objets jetables à identifiant aléatoire sur bucket dédié. Ne jamais purger automatiquement les objets partagés.

## Lecture de bureau depuis S3

Le 16 décembre 2026, dans un profil GNOME isolé, importer les deux mires WebM séparément et confirmer leur copie sur le bucket dédié. Dans chaque cas, comparaison SHA-256 du chiffré local et distant réussie. Après verrouillage et déverrouillage, déplacer le fichier chiffré local avant la lecture depuis S3. Lecture à quatre secondes réussie sur la mire de sept secondes. Sur celle de 104,985 secondes, lecture à 72 s puis 20 déplacements vérifiés, p95 de 1 802 ms incluant WebDriver sur la version de développement. Le cache de 32 Mio peut contenir cette mire entière. Aucune conclusion sur un film de 50 Go. Les deux objets synthétiques ont été retirés après identification par empreinte. Les reçus locaux et le trousseau restent nécessaires.

## Dépassement du cache et récupération

Le 16 décembre 2026, répéter la mire WebM 70 fois (47,6 Mio, 489,93 secondes), confirmer la copie S3 puis écarter le fichier local après vérification de son empreinte. Déplacement à 400 s et 20 sauts répartis sur le média réussis dans WebKitGTK, p95 de 2 255 ms avec WebDriver. Le chiffré a été comparé et retiré du bucket dédié. La taille dépasse le cache de 32 Mio.

Le scénario tests/recovery.sh restaure après retrait du profil et de la clé synthétiques, avec un nouveau trousseau logique. Les commandes de sauvegarde et restauration ont aussi été testées en terminal isolé. Elles dépendent de la présence des fichiers locaux à la création de la sauvegarde. Ce test ne couvre pas une migration de fournisseur.

## Sortir un fichier du coffre

Le 16 décembre 2026, audit du bureau sur 1495461. Un document peut être importé et copié vers S3, mais le seul usage de ses octets hors du coffre est la lecture vidéo. L’export unitaire répond au besoin de récupération (impact 10, alignement 10, effort 4, score 25). Le partage de liens publics reste hors périmètre (alignement 2). La référence [rclone copyto](https://rclone.org/commands/rclone_copyto/) v1.75.2, [licence MIT](https://rclone.org/licence/), montre l’intérêt d’une destination explicite. GUUU doit en outre vérifier les données avant publication et refuser tout écrasement, y compris si un autre processus a créé la cible entre-temps. Réutiliser les lecteurs Rust existants et le sélecteur système.

## Export et sélection de la destination

Le 16 décembre 2026, la version optimisée a exporté le même document synthétique de 305 000 octets depuis le disque et depuis S3 (chiffré local temporairement déplacé). Les deux sorties correspondent octet par octet à la source, mode 0600. Nettoyage confirmé. Le nouveau passage sur la vidéo distante de 47,6 Mio donne un p95 de 829 ms sur 20 sauts, WebDriver inclus.

Une seule configuration active limite l’usage multi-bucket du cahier. Conserver une destination explicite par copie et retrouver le bon compte par empreinte de destination évite les erreurs après réorganisation (impact 9, alignement 10, effort 5, score 18). Les [destinations nommées de rclone](https://rclone.org/docs/) v1.75.2, licence MIT, fournissent un point de comparaison. Utiliser des alias locaux et conserver les secrets dans le processus natif. Aucun second fournisseur qualifié.

## Destinations multiples

Le 16 décembre 2026, fournir deux configurations au bureau de test. L’une utilise un domaine réservé hors ligne, l’autre le vrai bucket de développement. Sélection explicite de la seconde, confirmation de copie, verrouillage puis réouverture. Le filtre de la première masque le fichier et celui de la seconde le retrouve. L’export S3 réussit sans fichier local disponible et restitue les octets d’origine avec les droits 0600. Aucune connexion au domaine hors ligne. Cette vérification de routage ne remplace pas un essai sur deux fournisseurs réels.

## Envoyer les fichiers volumineux

Le 16 décembre 2026, audit de Object::upload. Un PUT unique perd tout le transfert à la première coupure et son délai global borne la taille praticable. Le [multipart S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) permet de réessayer une partie. Réutiliser rusty-s3 0.12.0 (BSD-2-Clause) pour les signatures, borner la mémoire et vérifier la [finalisation](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompleteMultipartUpload.html), y compris le corps d’une réponse HTTP 200. Impact 10, alignement 10, effort 5, score 20. Priorité au transfert séquentiel. Le parallélisme augmente les besoins de mémoire et attend des mesures de débit.

## Résultat multipart sur IDrive e2

Le 16 décembre 2026, le client Rust optimisé a envoyé un corpus de 50 331 685 octets en quatre parties chiffrées, puis validé 100 lectures aléatoires (53 chargements, 53 502 728 octets lus, p95 de 136 ms, RSS maximal de 41 676 Kio). Durée totale CLI de 9,03 s. Sur le même fournisseur, la fenêtre Tauri installée a copié la mire de 47,6 Mio en trois parties. Le SHA-256 du chiffré distant correspondait au fichier local. Ce dernier déplacé, la lecture à 400 s et les 20 sauts ont réussi, p95 de 487 ms avec WebDriver. Ces mesures ponctuelles ne garantissent pas la latence sur une autre machine. Le contrôle final du préfixe de test ne trouve aucun objet ni multipart ouvert. La reprise après arrêt du processus reste à qualifier et à implémenter.

## Parcours natif et stockage réel du 16 décembre 2026

Sur Linux x86_64, Rust 1.100.1, GTK 3 et Tauri 2.13.1, le [corpus mixte](tests/native/README.md) a produit six chiffrés sur IDrive e2 avec une seule validation. La représentation initialement locale des dossiers est complétée par les marqueurs chiffrés ci-dessous. Le choix unique s’appuie sur une liste GTK car les [actions du sélecteur GTK 3.24](https://docs.gtk.org/gtk3/enum.FileChooserAction.html) distinguent ouverture de fichier et sélection de répertoire.

WebDriver dans un profil Linux jetable, après verrouillage et déverrouillage, avec les chiffrés locaux temporairement renommés, a vérifié la lecture WAV et WebM avec déplacement à 3 secondes, un PNG de 320 pixels de large, deux textes distincts dont des balises affichées littéralement et les deux pages PDF. Même protocole pour le texte DOCX, ODT et XLSX de trois documents supplémentaires. Les neuf objets ont été identifiés par empreinte du chiffré et nettoyés. Aucun contrôle de la sortie physique des haut-parleurs ni de fidélité de la mise en page Office.

## Reprise après interruption sur IDrive e2

Le 16 décembre 2026, le bureau Linux en profil de test isolé a importé un WebM de 49 887 257 octets. L’essai a arrêté brutalement le processus de ce profil après le troisième remplacement de l’index. Une partie de 16 Mio correspondant au chiffré était alors présente sur le fournisseur. Après réouverture et **Réessayer**, la comparaison SHA-256 du chiffré complet a réussi. Le test unitaire de reprise contrôle séparément le numéro de la première partie réémise.

Avec le chiffré local renommé, 20 sauts ont réussi dans la vidéo distante de 489,93 secondes. Le p95 observé valait 2 256 ms, pilotage WebDriver inclus, sur ce poste et cette connexion uniquement. Après nettoyage ciblé, le préfixe présentait le même ensemble de clés et aucun envoi incomplet. Le film de 50 Go et une panne à chaque transition restent à qualifier. Les [règles multipart S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) documentent la conservation des numéros de parties et ETag.

## Catalogue partagé sur IDrive e2

Le 16 décembre 2026, `real_space` a réussi en 7,54 s avec trois identités GUUU, des connexions distinctes et un seul compte physique. Deux propositions, une publication gagnante, un conflit, une répétition idempotente et une révocation ont été contrôlés. Le lecteur restant ouvre la nouvelle révision. Le contributeur retiré reçoit NoMatchingKeys. Les onze objets du préfixe aléatoire neuf (47 523 octets au total) ont été supprimés par le banc de test après contrôle. Les permissions entre comptes, les gros dépôts partagés et une révocation physique restent à tester.

## Partage depuis le bureau

Le 16 décembre 2026, WebDriver a piloté trois profils Linux jetables sur IDrive e2 via l’interface et ses commandes Tauri. Après échange des cartes publiques, création et invitation, la proposition texte est restée en attente jusqu’à acceptation. Les contrôles ont rejeté deux empreintes différentes de celles attendues, une seconde acceptation, une écriture du lecteur et la synchronisation du contributeur retiré. Le lecteur a encore lu le texte après redémarrage, balises littérales incluses. Les douze objets identifiés ont été vérifiés puis nettoyés. Le même compte physique était configuré sur les trois profils.

## Cinéma sur trois profils

Le 16 décembre 2026, WebDriver a réutilisé trois profils de test et un trousseau GNOME isolé. Depuis son coffre, le contributeur a proposé un WebM de 49 887 257 octets. Le propriétaire a accepté son code de dépôt puis révoqué le contributeur. Après fermeture du profil propriétaire, le lecteur autorisé, sans copie locale, a ouvert la vidéo de 489,93 secondes et rejoint 20 positions via S3, p95 observé 2 110 ms avec WebDriver. Le contributeur retiré ne pouvait plus synchroniser. Vérification du préfixe et nettoyage de 14 objets, dont le média (49 901 204 octets) et son manifeste (5 114 octets). Aucun multipart ouvert. Ce résultat ne qualifie ni le plafond de 50 Gio ni des droits physiques distincts.

## Consultation web locale

Le 16 décembre 2026, IDrive e2 ne renvoyait aucune règle CORS pour le bucket de test. Aucune identité S3 temporaire renouvelable n’était fournie. Compte tenu du [modèle CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/cors.html) et du cahier §9, conserver la distribution statique et offrir une consultation facultative sur le poste déverrouillé. Le navigateur n’obtient aucun identifiant S3. Utiliser uniquement un navigateur et un profil de confiance. La révocation ne peut pas effacer des octets déjà consultés ou enregistrés.

Sur six fichiers de test avec les chiffrés locaux inaccessibles, le binaire Tauri et Chromium piloté par Playwright ont vérifié WAV, WebM avec saut à quatre secondes, PNG et PDF. Largeurs 1 280 et 390 px, aucune requête du navigateur vers un hôte externe. Le serveur a refusé les demandes sans jeton, avec un jeton erroné ou avec une origine et un hôte non autorisés. Arrêt explicite et verrouillage ont tous deux coupé l’accès au catalogue. Nettoyage des six objets vérifié.

## Dossiers distants

Le 16 décembre 2026, reprise du corpus mixte après intégration des dossiers. L’import en une seule sélection a produit six fichiers vérifiés par SHA-256 et quatre objets folder.age, sans nom de dossier en clair. Le client a ouvert Notes puis Vide depuis S3 après reverrouillage. Chromium a retrouvé les six fichiers, y compris les éléments imbriqués. Le banc a vérifié la suppression ciblée des dix objets. Les clés préexistantes sont restées en place et aucun multipart n’était ouvert. La migration de l’index et le rattachement des anciennes copies à la racine reposent sur des tests automatisés avec profils synthétiques.

## Composants de diffusion évalués le 16 décembre 2026

Sur Linux, imports vérifiés sous Python 3.14.10 pour [PyChromecast 14.1.1](https://github.com/home-assistant-libs/pychromecast) (MIT), [async-upnp-client 0.49.2](https://github.com/StevenLooman/async_upnp_client/blob/development/async_upnp_client/profiles/dlna.py) (Apache-2.0) et [pyatv 0.18.0](https://pyatv.dev/development/stream/) (MIT). Ils couvrent respectivement les récepteurs Google Cast dont certaines TV Android, le profil MediaRenderer DLNA et AirPlay. Les [formats Cast](https://developers.google.com/cast/docs/media) et les [fonctions Apple TV](https://pyatv.dev/documentation/supported_features/) varient selon le matériel et l’appairage. La sortie d’un document doit rester passive. Ne transmettre au récepteur que le contenu choisi, aucune clé S3.

## Enrichissement des médias

Essais HTTPS du 16 décembre 2026, requêtes de référence publiques sans clé ni donnée utilisateur, réponse JSON 200 pour ces six services.

- [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API), enregistrements et artistes, recherche Imagine. Identifier le client et espacer les appels.
- [Open Opus](https://github.com/openopus-org/openopus_api/blob/master/USAGE.md), compositeurs classiques, recherche Mozart.
- [iTunes Search](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/), morceaux et films, recherche Imagine. Limiter l’intégration aux métadonnées, exclure extraits et visuels promotionnels.
- [TVmaze](https://www.tvmaze.com/api), séries, recherche Friends. Préserver attribution et conditions CC BY-SA.
- [Kitsu](https://github.com/hummingbird-me/api-docs), animation, recherche Akira.
- [Wikidata](https://www.wikidata.org/wiki/Help:Data_access), entités culturelles et identifiants, recherche Inception.

Un point d’accès public sans clé ne garantit ni disponibilité future ni droit général de redistribution. Jikan a dépassé deux fois le délai TLS. [FFprobe](https://ffmpeg.org/ffprobe.html) fournit les caractéristiques du conteneur, des pistes et des chapitres indépendamment des services externes.

## Réglages à chaud

Le 16 décembre 2026, WebDriver a ouvert le bureau sans configuration, connecté un fichier S3 privé via le sélecteur GTK, vérifié la destination active, déconnecté puis reconnecté la même destination IDrive. Après verrouillage et déverrouillage, aucune connexion temporaire ne subsistait. Le thème sombre persistait au redémarrage du profil de test. Le retour au clair et les deux choix de thème dans Chromium ont fonctionné. Les essais n’ont pas saisi de secrets au clavier.

## Réception DLNA vérifiée le 16 décembre 2026

Deux espaces réseau Linux reliés par une paire veth, sans route externe, séparent le bureau Tauri de Rygel Playbin 45.2. La découverte SSDP trouve le seul récepteur de test. L'absence de consentement bloque le démarrage. Sur WAV, Rygel confirme lecture, pause, reprise, volume à 30 %, saut à 25 s et arrêt. Sur MP4 H.264, WebDriver commande ces mêmes opérations depuis le dialogue avec saut à 20 s. Le récepteur indique la position demandée puis STOPPED. La photo PNG, la page 2 d'un PDF et la première page d'un texte passent en lecture. Le WebM de test est refusé sur cette configuration. Le pont accepte l'en-tête getContentFeatures.dlna.org du récepteur. Ces essais utilisent un coffre local jetable. La lecture depuis IDrive a été testée séparément. Google Cast et AirPlay restent à qualifier sur matériel réel.

Le même scénario MP4 a réussi avec l’option trois heures sélectionnée, sans essai d’endurance de trois heures.

## Fiches et recherche du 16 décembre 2026

FFprobe 8.1.4 a analysé automatiquement le WAV, le MP4 et le WebM parmi six fichiers importés dans un profil jetable. Le MP4 inclut un titre, un artiste, un genre et une année de test. L’analyse à la demande a réussi. Le bureau Rust a cherché les six termes publics indiqués plus haut, reçu des candidats de chaque source et enregistré la première fiche de chacune sur deux fichiers synthétiques. Le redémarrage a conservé exactement les fiches, identifiants, noms et dossiers parents. Avec les critères codec_name=h264 et genre=Animation, seul le MP4 reste visible. Un genre incompatible donne zéro résultat et la réinitialisation restitue les six entrées. Kitsu exige un en-tête Accept adapté au format JSON:API.

## Langues et sous-titres du 16 décembre 2026

[FFmpeg 8.1.4](https://ffmpeg.org/ffmpeg.html) permet de sélectionner un flux par index. [audioTracks](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/audioTracks) seul ne couvre pas tous les navigateurs. GUUU utilise FFmpeg et des sous-titres [WebVTT](https://developer.mozilla.org/en-US/docs/Web/API/WebVTT_API).

Test avec deux vidéos de 30 secondes, deux fréquences 440 et 880 Hz, sous-titres français et anglais et fichiers SRT et VTT. Après copie sur IDrive puis retrait des quatre chiffrés locaux, le bureau WebKitGTK et Chromium ont affiché sur WebM les sous-titres français et anglais puis le SRT externe. À cinq secondes, sélection de la deuxième piste dans Chromium, décodage de la réponse et mesure de 880 passages ascendants par seconde, position conservée. Après révocation et nettoyage des quatre objets, inventaire initial intact.

## Web complet du 16 décembre 2026

Chromium a créé un dossier et connecté le profil IDrive via le sélecteur GTK. Quatre imports ont produit quatre chiffrés identiques aux copies locales. Le dialogue de métadonnées et le lecteur multilingue ont été ouverts. Les deux sous-titres internes, la mesure de 880 Hz et le SRT ont été vérifiés. Origine et jeton incorrects, déverrouillage et création de session par le web ont été refusés. Révocation et nettoyage vérifiés. En réseau isolé, le navigateur pilote Rygel sur MP4 avec lecture, pause, reprise, volume à 30 %, saut à 20 s et arrêt confirmés par le récepteur.

## Compatibilité des extensions du diagnostic RC18

L’interface publie les instantanés compatibles déjà pris en charge. La version d’un coffre, celle d’une route liée au relais, celle du registre local des envois et celle d’un manifeste partagé sont indépendantes.

### Pages de partage expérimentales

Le domaine de test `GUUU-share-pages-lab-1` est réservé au [banc sans réseau](portable/tests/share-pages.mjs). Aucun client ne doit produire d’adresse publique pour ce format. Les données témoins utilisent les primitives du projet. Les identifiants sont opaques. La racine supposée authentifiée fixe partage, génération, échéance et portée. Pour chaque fichier, le lecteur dispose de sa taille et de références de groupes authentifiées. Un groupe couvre au plus 64 pages de 256 autorisations de blocs de 4 Mio. Position et génération font partie des données associées du chiffrement. Chaque référence comprend l’empreinte SHA-256 du chiffré attendu. Les signatures du banc sont des valeurs fictives.

Pour le bloc b, chercher la page p = floor(b/256), le groupe floor(p/64), puis les positions p modulo 64 et b modulo 256. Refuser avant lecture les bornes incorrectes. Revérifier la validité après chaque attente. Un saut au dernier bloc lit deux objets dans ce modèle, une fois la fiche obtenue. Aucune preuve de téléchargement réel de 5 To n’en découle.

Avant toute émission, définir et faire relire la racine, la pagination des dossiers, les droits de lecture par objet et les politiques de retrait. Les liens ne doivent jamais conférer LIST. Chaque page reste immuable. Publier la racine en dernier sous condition de version et après vérification de toutes les pages. Ne reprendre un envoi interrompu qu’avec journal local chiffré, même sélection et durée restante suffisante. Nettoyer uniquement les objets prouvés orphelins. Un relais sans contrat de lecture, modification conditionnelle et révocation ne reçoit que les formats historiques. L’écriture reste désactivée par absence de route de production.

### Journal et modifications futures

Le repère local ne prouve aucun droit. Le contrat d’un segment devrait lier coffre, génération, périmètre d’autorisation, borne et identifiants des événements couverts. Il faudrait une preuve actuelle de droits uniformes sur chaque unité faisant autorité et une vérification des événements hors segments, y compris les ajouts des anciens clients. Sans cette preuve, relire les objets. Les tests de `journal-index.js` restent limités au double Node en .invalid.

Le renouvellement automatique exige le même contenu et une version distante correspondante. Un dossier vivant ou un historique synchronisé entre propriétaires exige un état de révocation partagé et un contrôle de concurrence. Ils restent désactivés. Ne pas déduire une autorisation future d’une sélection ponctuelle.

### Contrat de qualification des pages S3 « GUUU-share-table-1 »

Le lecteur expérimental accepte uniquement le transport direct et un contexte de lancement nul dans GUUU2. Le manifeste v3 réutilise la racine chiffrée, les identifiants de dossier et les droits en lecture seule. La table des noms reste bornée à 10 000 éléments et au budget de la racine. Les signatures suivent l’ordre des fichiers puis des blocs de 4 Mio. Pour l’ordinal global b, lire le groupe floor(b/16384), la page floor(b/256) modulo 64 et le jeton b modulo 256. Chaque groupe contient au plus 64 références, chaque page au plus 256 signatures. Plafond de 2 097 152 blocs. Le vecteur b=16400 donne le groupe 1, la page 0 et la position 16.

Chaque objet enfant utilise un identifiant aléatoire distinct dans le même espace shares, un GET signé limité à cet objet et une empreinte SHA-256 du chiffré. Le contexte authentifié est le tableau JSON du domaine, de l’identifiant racine, de la génération, de l’échéance en millisecondes, de la nature et de l’ordinal de page. Les bornes, le nombre exact, l’intégrité et le délai sont vérifiés avant utilisation. Pas de LIST ni de droit d’écriture remis au lecteur. Les objets sont créés sous condition de non-existence avant la racine. Un retrait conditionnel de la racine empêche sa nouvelle récupération. Les capacités de pages déjà reçues restent utilisables au plus jusqu’à l’échéance des signatures. Prévoir une expiration S3 sur le préfixe dédié aux partages temporaires après la durée maximale de sept jours, y compris pour les objets orphelins.

Émission désactivée par défaut. Activer uniquement dans une instance de qualification sous contrôle après validation du protocole et de la politique du stockage. Garder la lecture lors du retour arrière. Les anciens clients et les relais ne doivent recevoir que des lots de l’ancien format.
