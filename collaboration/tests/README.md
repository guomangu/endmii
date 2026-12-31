# Journal PostgreSQL

Lancer depuis la racine du projet `bash collaboration/check.sh`, la recette isolée décrite dans le [guide de la crate](../README.md). Le test `journal` attend un schéma neuf avec sa migration déjà appliquée. Le test `restart` est explicitement lancé par la recette après arrêt puis redémarrage du même cluster. Les connexions utilisent exclusivement le socket Unix privé sous `/tmp/guuu-pg-*`. Aucun test ne vide une base.

Les deux organisations fictives partagent tous les identifiants locaux. Trois auteurs utilisent des connexions indépendantes. Une course de révision doit avoir un seul gagnant. Une publication concurrente au retrait doit soit précéder celui-ci, soit être refusée. Après redémarrage, la recette vérifie la continuité, les permissions, la dernière charge et la déduplication avec une ancienne révision attendue.

Les cas de concurrence utilisent des octets synthétiques. Le [test de compatibilité](wire/README.md) signe séparément un message avec une paire Ed25519 jetable, puis vérifie la signature après redémarrage. Cette étape ne dépend pas du fournisseur OIDC.

Les canaux `text` et `comment` ont chacun une séquence continue. Un même appareil peut réutiliser un identifiant d’opération sur un autre canal ou à une autre époque. Quatre charges de 675 000 octets vérifient que la lecture renvoie trois éléments puis le quatrième sans trou au curseur suivant.

[http.mjs](http.mjs) lance deux fois le binaire Axum de test sur une boucle locale éphémère. Les clients portables partagent deux clés de test distinctes pour le texte et les commentaires. Le scénario contrôle les signatures, le rejeu divergent, la portée de session, les refus de rôle et d’origine, la relecture après redémarrage et l’absence de témoins privés dans les traces. Les sessions fictives sont provisionnées dans le cluster temporaire par la recette, sans serveur d’identité. Le retrait et l’expiration sont injectés directement en base.

Une organisation de test dédiée aux versions 1 à 11 contrôle l’initialisation concurrente d’une note, la convergence des modifications Yjs d’un paragraphe, deux annotations PDF concurrentes et un projet avec conflit de révision, commentaire et archivage administratif. Le banc envoie aussi des opérations signées interdites pour vérifier le refus côté relais. Après changement d’époque et redémarrage du relais, un nouveau lecteur relit les quatre journaux et compare leur contenu aux états attendus.

Sur le relais actif, 32 lectures doivent aboutir pendant qu’une autre transaction conserve des verrous partagés sur la note et l’espace. Le contrôle des processus PostgreSQL vérifie la borne de 16 connexions, la réutilisation après lecture et l’absence de transaction abandonnée après un refus. La première lecture après redémarrage de PostgreSQL doit réussir sans relance HTTP, puis la recette redémarre le relais.

Le scénario de contention bloque une lecture autorisée sur la ligne de l’espace `wire`. Il observe le blocage avec `pg_blocking_pids`, puis attend que `clock_timestamp()` atteigne l’expiration de la session avant de libérer le verrou. La lecture doit alors être refusée sans livrer le message. Le test échoue si ce parcours dépasse dix secondes.

## Charge et reprise

Lancer `bash collaboration/check.sh --load` depuis la racine. Le [banc](load.mjs) utilise le binaire du profil `pilot`, des sessions fictives de cinq minutes et des clés en mémoire. La [fixture PostgreSQL](load-pg.mjs) crée deux organisations avec les mêmes noms d’espace, de documents et d’appareils. Chaque organisation reçoit une note de 100 Kio et une de 2 Mio avant les insertions. Les [20 clients Yjs](load-clients.mjs) signent et chiffrent réellement leurs opérations. Cinq auteurs écrivent par note, pendant cinq vagues simultanées. Le [transport HTTP](load-http.mjs) retarde chaque trajet de 25 ms sur la boucle locale.

Le banc perd volontairement un accusé de publication puis rejoue la file. Pendant une autre vague, un verrou PostgreSQL garantit qu’une écriture est en cours au moment du SIGKILL du relais. Le cluster est arrêté en mode immédiat puis redémarré avec récupération WAL. Les clients conservent leur file en mémoire et se reconnectent au nouveau relais. La vérification relit les notes sur des clients neufs, contrôle les séquences SQL et refuse toute perte, tout doublon ou mélange de contenus. Les refus attendus de périmètre et de taille doivent laisser les lectures valides fonctionner.

Ce test ne mesure ni un réseau physique, ni une interruption de dix minutes, ni la perte des processus clients. Il ne reproduit pas la charge mixte des médias et des transferts ou la série de 1, 5 puis 20 auteurs sur un seul document. Les cibles de 50 ms en local et 500 ms à distance servent de repères pour le p95.

### Référence avant réutilisation des connexions

Exécution isolée de `--load` sous Linux avec PostgreSQL 18.3 et Node 22.23.4, sans option de compilation optimisée. Les durées partent du début de l’insertion et incluent respectivement la mise en file locale, la réception de la réponse HTTP à la publication et la fin de synchronisation du dernier auteur de la note. Les mesures de convergence des cinq auteurs partagent donc la même heure de fin. Chaque colonne indique la médiane puis le p95 en millisecondes, par rang supérieur parmi 50 mesures par taille.

| Taille initiale | Insertion locale | Accusé | Convergence |
| --- | ---: | ---: | ---: |
| 100 Kio | 13,76 / 15,51 | 140,69 / 196,44 | 365,31 / 377,09 |
| 2 Mio | 13,86 / 15,60 | 214,41 / 250,93 | 416,34 / 440,60 |

Les 100 insertions mesurées ont pris 2,268 s, soit 44,1 opérations/s, contrôles de convergence inclus. Sur tout le scénario, 510 requêtes ont produit 484 réponses HTTP 200 dont une écartée côté client, quatre refus 401, deux refus 413 et 20 interruptions attendues. Les corps JSON représentent 5 972 847 octets soumis au transport HTTP et 35 679 333 octets reçus, hors en-têtes. Aucune erreur inattendue. La reprise a demandé 643 ms du début du redémarrage PostgreSQL à la convergence des clients conservés. La relecture indépendante a ensuite retrouvé 134 opérations distinctes, amorçage et pannes compris. Ces chiffres varient avec l’ordonnancement et ne constituent pas un seuil bloquant de CI.

## Concurrence sur une note

Depuis la racine, lancer le [scénario](notes.mjs) avec `bash collaboration/check.sh --notes` ou `bash collaboration/check.sh --notes-long`. Les [clients Yjs](load-clients.mjs) travaillent successivement par groupes de 1, 5 et 20 sur une même note de 100 Kio par groupe, puis de 2 Mio. Cinq vagues d’insertions par groupe mesurent la saisie locale, l’accusé et la convergence avec un aller-retour simulé de 50 ms. Les groupes fournissent respectivement 5, 25 et 100 mesures par taille. Le p95 du groupe à un éditeur correspond donc au maximum observé.

Les six groupes subissent ensemble un arrêt réel du relais. Chaque éditeur conserve deux opérations chiffrées et signées après un essai de synchronisation hors ligne. La version courte de CI attend au moins une seconde et force l’expiration en base. La version longue attend au moins 600 000 ms sur une horloge monotone et exige que les sessions de cinq minutes aient expiré naturellement. Le [banc PostgreSQL](load-pg.mjs) crée de nouvelles sessions fictives sans passer par OIDC. La reprise garde les files en mémoire dans le processus de test. Elle ne mesure pas la survie à la perte du poste client.

Au retour du relais, le [transport](note-http.mjs) exige le refus des 52 anciennes sessions. Il livre la seconde opération avant la première, répète la seconde puis laisse chaque client rejouer sa file. La relecture paginée vérifie les 535 accusés contre les 379 opérations distinctes du journal, dont 15 opérations initiales, 260 en ligne et 104 hors ligne. Les 156 doublons doivent retrouver leur séquence initiale. Des clients neufs vérifient le contenu final. La durée de reprise inclut les rejeux et la convergence des six groupes successifs après renouvellement des sessions.

### Coupure longue avec le profil pilot

Sur Linux avec PostgreSQL 18.3 et Node 22.23.4, la recette longue de `0064ba6` a réussi (code 0, cluster arrêté). La coupure réelle a duré **600,101 s**. Le transport a bloqué 52 tentatives hors ligne. Après expiration naturelle, le relais a refusé les 52 anciennes sessions avec le statut 401. Le banc a compté 619 requêtes HTTP avant la coupure et 452 après. Les 52 paires livrées en ordre inverse et les 156 rejeux ont donné 535 accusés pour 379 opérations distinctes, sans perte ni doublon dans les journaux.

La reprise a pris **5,868 s**, contre 16,886 s pour le binaire de développement précédent après 600,100 s de coupure. Ce délai couvre le rejeu des six groupes et la relecture sur clients neufs. Il exclut le renouvellement synthétique, le redémarrage, les 52 contrôles de refus et les comparaisons HTTP et SQL finales.

Le tableau donne les p95 en millisecondes avant coupure. Les mesures sont corrélées dans chaque vague, car les auteurs partagent la même fin de synchronisation.

| Note | Éditeurs | Saisie | Accusé | Convergence | Convergence précédente |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 Kio | 1 | 2,24 | 80,33 | 155,25 | 253,18 |
| 100 Kio | 5 | 4,18 | 86,84 | 179,83 | 287,82 |
| 100 Kio | 20 | 14,58 | 143,52 | 349,71 | 741,49 |
| 2 Mio | 1 | 2,68 | 92,54 | 167,37 | 235,35 |
| 2 Mio | 5 | 7,99 | 93,19 | 197,32 | 279,69 |
| 2 Mio | 20 | 31,04 | 161,28 | 334,55 | 704,19 |

Les six groupes respectent les cibles de 50 ms de saisie et 500 ms de convergence. Les clients partagent une machine et un processus Node. L’aller-retour simulé de 50 ms ne qualifie pas un réseau physique.

Un essai court séparé avec `opt-level = 3` limité au paquet Cargo `curve25519-dalek:4.1.4` du profil de développement a donné 493 et 487 ms de convergence à 20 éditeurs, contre 718 et 688 ms avec les options par défaut. Un autre passage optimisé pendant les essais Chromium a donné 640 et 699 ms. Ces mesures ponctuelles justifient de contrôler la charge de la machine avant de conclure. Ces essais exploratoires précèdent le profil `pilot` actuel.

### Latence à vingt auteurs avec le profil pilot

Sur Linux, PostgreSQL 18.3 et Node 22.23.4, lancer trois fois de suite `bash collaboration/check.sh --notes` sur une machine au repos. Le tableau donne les p95 en millisecondes des trois passages consécutifs, sans nouvelle tentative. Chaque case donne les mesures pour 100 Kio puis 2 Mio, avec 50 ms d’aller-retour simulé. Les tests des clients, les tailles et les cinq vagues restent identiques à la référence.

| Passage | Saisie | Accusé | Convergence |
| --- | ---: | ---: | ---: |
| 1 | 9,19 / 28,46 | 133,61 / 165,61 | 277,52 / 289,44 |
| 2 | 7,92 / 27,10 | 125,15 / 141,84 | 269,74 / 273,61 |
| 3 | 7,23 / 27,32 | 127,93 / 143,31 | 276,72 / 276,65 |

Pour compter les ouvertures, relever `SELECT sessions FROM pg_stat_database WHERE datname='guuu'` depuis la base `postgres` immédiatement avant et après l’appel à `notes.mjs` dans le cluster privé. Sur le code initial, l’écart était de 1 454 sessions pour 1 448 requêtes HTTP. Avec le pool, les trois passages ont chacun ouvert 36 sessions dont quatre pour la préparation et les contrôles SQL et 32 réparties sur les deux lancements du relais. Les ouvertures ont donc baissé d’environ 97,5 %. La mesure inclut la charge système et ne permet pas d’isoler le gain temporel par connexion.

Les mesures intermédiaires de convergence à vingt auteurs sont conservées pour distinguer les effets des changements. Avec le pool, les lectures partagées et l’optimisation de la seule dépendance de vérification, les trois couples valaient 560 / 481, 521 / 526 et 612 / 555 ms. Le profil `pilot` et la réutilisation des imports de clés publiques ont donné 415 / 477, 519 / 439 et 396 / 432 ms. Le calcul exact de `more` sur la frontière verrouillée a ensuite réduit le trafic de 1 447 à 1 071 requêtes sur ces essais. La cible locale de 500 ms tient sur les six mesures finales. Elle ne constitue pas une garantie en production ou sous charge mixte.

## Connexion OIDC

[oidc.mjs](oidc.mjs) lance un fournisseur synthétique et un relais sur la boucle locale. Chromium suit le parcours avec PKCE S256 et attestation MFA simulée. La preuve de possession de la clé de l’appareil permet une lecture autorisée. Un autre profil, une autre clé, une autre organisation ou un défi déjà consommé doivent échouer. Le retrait du membre bloque la finalisation en attente ainsi que la lecture avec la session existante.

Lancer la [recette complète](../README.md#validation-locale) avec les seules données éphémères du banc. Ne pas activer de traces réseau ni enregistrer les réponses du fournisseur.

## Instantanés après redémarrage

Les clients de [la recette HTTP](http.mjs) signent et chiffrent des instantanés de texte et de document riche. Deux auteurs concurrents doivent produire un seul gagnant. Le test refuse les signatures modifiées, les frontières en retard ou en avance, les rôles non autorisés, les générations ou époques périmées et les formats PDF et projet.

Après redémarrage de PostgreSQL et du relais, des clients vierges vérifient le préfixe complet depuis zéro puis relisent la suite à partir de la frontière. Le retrait de l’auteur masque son instantané. Un lecteur autorisé peut toujours relire le journal complet.

### Présence éphémère

Le [scénario HTTP](http.mjs) utilise des clients chiffrés éditeur et lecteur, une seconde organisation homonyme et deux envois simultanés du même paquet. Il vérifie la sélection relative, le départ signé, les rejeux, les horodatages invalides, la révocation et l’expiration effective côté serveur après six secondes. Les identifiants et versions de lignes des tables applicatives sont comparés avant et après ces échanges. Le redémarrage doit s’achever avant l’expiration du dernier curseur pour distinguer la perte en mémoire de la simple expiration. Aucun paquet de présence n’est conservé dans les résultats.

### Stockage S3 simulé

Le [fournisseur temporaire](objects.mjs) vit en mémoire sur la boucle locale. Il vérifie indépendamment les signatures SigV4 des requêtes GET et PUT, les chemins opaques et la précondition signée `If-None-Match: *`. Les clés sont aléatoires et limitées à la recette. Aucun compte externe ni service S3 n’est nécessaire.

Le test HTTP ouvre aussi un relais sans configuration S3 pour contrôler la lecture des anciens instantanés PostgreSQL. Il simule la perte de réponse, les conflits 409 et 412, une collision de contenu, une révocation entre le dépôt et sa validation, une panne et une altération. Une lecture refusée laisse le journal complet utilisable. La simulation ne qualifie ni la durabilité physique ni la configuration d’un fournisseur réel.

## Éditeur dans Chromium

[editor.mjs](editor.mjs) prépare avec esbuild l’interface et le [lecteur PDF isolé](../../tests/studio/viewer-assets.mjs) et lance le relais en mode navigateur. [profiles.mjs](profiles.mjs) crée un fournisseur fictif et des kits de test hors de la racine servie. [editor-flow.mjs](editor-flow.mjs) exerce la connexion et l’édition depuis les commandes visibles. Utiliser la [recette interactive](../README.md#essayer-léditeur) pour reproduire le parcours manuellement.

Le [parcours structuré](structured-flow.mjs) exerce la coédition riche et les projets dans deux espaces PostgreSQL distincts. Le [parcours PDF](pdf-flow.mjs) utilise un troisième espace pour comparer les annotations de deux auteurs, refuser un original différent et vérifier la copie annotée. Chacun possède un identifiant `s_` suivi de 32 chiffres hexadécimaux, un document et des clés de contenu, de commentaires et de présence indépendantes. Les mêmes appareils fictifs conservent leur identité de signature. Le [parcours de transfert](transfer-flow.mjs) ajoute deux destinations pour vérifier l’aller-retour de fichiers chiffrés entre les notes personnelles et Axum sur deux origines locales distinctes. Ces journaux coexistent jusqu’à la suppression du cluster. Le retrait et la rotation restent réservés au scénario `essai`.

La [recette de session](oidc.mjs) vérifie que deux connexions du même appareil restent indépendantes, y compris après deux fermetures du même jeton. Le [parcours visible](editor-flow.mjs) contrôle le verrouillage hors ligne, la reprise des opérations chiffrées après authentification et le retour dans l’historique. Voir les [limites de reprise](../README.md#fermeture-et-reprise).

Le [parcours Équipe](editor-flow.mjs) couvre aussi la sélection de documents, la séparation des sessions et des files locales sur un même appareil et la reprise après retrait. Les quatre documents de l’espace interactif utilisent des kits distincts et les mêmes règles d’accès. Le [programme de rotation](rotate.mjs) s’exécute hors du relais sur le poste qui détient les kits. Suivre la [recette de retrait](../README.md#retrait-et-rotation) avec trois profils. Vérifier que la suspension persiste après redémarrage et que seules les personnes encore autorisées disposent de nouvelles clés et peuvent relire les contributions historiques après authentification.

Après le premier retrait et la reprise du relais, le [parcours d’invitation](invitation-flow.mjs) vérifie le destinataire OIDC, la preuve d’appareil, l’usage unique et l’annulation sur le cluster jetable. La [remise privée des kits](../README.md#invitation-nominative) exige une rotation des quatre documents. Le scénario contrôle le rôle de commentaire puis le retrait de cet invité.

## Drive et provisionnement

Depuis la racine, `bash collaboration/check.sh --drive-test` exécute [drive-flow.mjs](drive-flow.mjs) sur une base neuve. La recette complète lance également ce parcours. [editor.mjs](editor.mjs) relie le Drive simulé au [poste privé](drive-station.mjs) uniquement dans les deux modes Drive. Les requêtes sont sérialisées sur ce poste. Les clés préparées sont immuables et la lecture du catalogue permet de compléter la remise des kits après perte de réponse.

Chromium vérifie la création de sept documents répartis sur deux espaces, le consentement au partage de l’historique, le passage d’éditeur à lecteur, le refus de l’ancienne session puis le retrait sans effacer les contributions, l’immuabilité du kit après deux demandes concurrentes, le refus de lire et publier dans un autre espace avec une session du même sujet, l’identité OIDC, les refus de carte et d’origine, la lecture dans un autre profil, le cloisonnement des comptes puis la réouverture après redémarrage. Voir le [parcours manuel et ses limites](../README.md#espaces-depuis-le-drive).

La [recette de reprise](drive-recovery.mjs) soumet au vrai relais des changements incomplets ou concurrents, coupe le transport avant l’écriture puis après validation, et présente un annuaire de connexion altéré à une nouvelle instance du poste privé. La remise doit rester bloquée tant que les références publiques divergent. Une lecture valide reconstitue les kits attendus sans les remplacer lors des lectures suivantes. Les données et l’autorisation de provisionnement restent dans le banc local.

## Exercice de secours

Lancer `bash collaboration/check.sh --recovery` depuis la racine. L’[orchestrateur de la recette](recovery.mjs) s’appuie sur les clients chiffrés de [http.mjs](http.mjs). Les essais sont réservés aux comptes fictifs et aux sockets Unix privés du banc.

1. Arrêter les processus Axum qui écrivent dans la base. Après `createVault` sur le poste privé, `checkpoint` extrait les tables via une [lecture PostgreSQL cohérente](recovery-pg.mjs), vérifie les signatures des contributions et capture les [objets référencés](recovery-objects.mjs). L’adaptateur lit localement le stockage du simulateur S3. Les objets orphelins restent sur la source. Le [coffre](recovery-vault.mjs) authentifie l’enveloppe versionnée par AES-256-GCM et inclut les effectifs des tables, les noms, tailles et empreintes SHA-256 des objets. Plafonds de 64 Mio pour le fichier encodé, 200 000 lignes par table et 1 024 instantanés.
2. Le poste de confiance signe avec Ed25519 un inventaire indépendant lu sur la base. Après le retrait simulé d’un membre, il prend une nouvelle sauvegarde et ferme les nouvelles connexions à la base source depuis la base administrative. La dernière connexion vérifie qu’elle est seule et lit l’état final. Le poste arrête PostgreSQL et S3 avant d’émettre le témoin final. Les reçus interdisent de revenir sur un retrait au même numéro d’époque. Cette opération est explicite, sans synchronisation continue avec les changements de droits.
3. Sur une cible migrée vide, `recover` contrôle le témoin, les signatures et les clés publiques. Les objets sont vérifiés avant import SQL atomique. Une reprise accepte uniquement les objets identiques. Le relais ne démarre qu’après relecture intégrale. La durée de validité du témoin est de 24 heures. Une date future, une attestation ordinaire ou un retrait postérieur à la capture empêchent la remise en service. Le verrou de l’autorité couvre le contrôle, la consommation du reçu et la relecture par le relais. En cas d’arrêt brutal, ne pas supprimer un verrou ni un reçu pour forcer une ouverture. Un incident entre publication du reçu et activation peut exiger une nouvelle bascule contrôlée.
4. Les anciens jetons doivent échouer. Des sessions de lecture synthétiques neuves réutilisent les clés clientes conservées en mémoire. Les clients relisent les états intermédiaires et finaux TXT et riche, les commentaires, deux annotations PDF, une tâche avec discussion et un événement de journée entière. L’original PDF et les pièces jointes ne sont pas stockés par ce relais. L’exercice ne teste ni des fichiers binaires originaux, ni les récurrences, ni le réenrôlement complet par OIDC.

Sur le poste Linux local avec PostgreSQL 18.3 et Node 22.23.4, une exécution isolée de cette commande a vérifié 20 messages et 2 objets. Elle a mesuré 330 ms pour sauvegarder et arrêter la source, puis 3 783 ms pour les contrôles négatifs, l’initialisation de la cible, la restauration et la relecture. Zéro message acquitté perdu sur ce jeu fermé, avec comparaison de toutes les lignes et des deux objets. Aucun délai maximal ni aucune borne de perte continue ne sont démontrés. Les opérations hors ligne non publiées et celles postérieures à la sauvegarde n’y figurent pas. Une divergence entre la capture et l’attestation finale bloque la bascule.

### Catalogue et corbeille

Le [parcours Drive](drive-flow.mjs) vérifie le refus du catalogue antérieur, le renommage et le changement de dossier pendant une édition. Il suspend une publication réelle, la laisse atteindre le relais après la mise à la corbeille (403), puis rejoue la trame après restauration avec la session expirée (401) et une session neuve (409). La copie privée est comparée à la saisie initiale sur l’appareil autorisé. Le retrait invalide ensuite cet accès. Le [test de concurrence](drive-recovery.mjs) confronte deux mutations à la même révision, perd la réponse de restauration et consomme les réserves de retrait et de restauration aux époques 11 et 12. La [reprise sur profil vierge](recovery-browser.mjs) contrôle aussi le classement chiffré du PDF.

## Restauration du poste Drive

Exécuter `bash collaboration/check.sh --drive-restore-test` ou le [parcours interactif](../README.md#reprendre-le-drive-sur-un-profil-vierge). La recette complète en CI emploie un cluster source distinct pour ce scénario.

- [recovery-drive.mjs](recovery-drive.mjs) gèle la base après arrêt des écritures, ferme la source et rattache la sauvegarde privée au SHA-256 de l’état PostgreSQL attesté. Le relais cible redémarre sur une nouvelle origine avec un nouveau secret de provisionnement. Le même fournisseur synthétique OIDC permet une nouvelle authentification. Aucune session ni invitation n’est importée.
- [recovery-private.mjs](recovery-private.mjs) chiffre les cartes, les kits actifs, l’état du poste et les deux originaux avec AES-256-GCM et une clé aléatoire distincte du coffre serveur. Le journal des documents garde ses clés historiques chez les appareils actifs. Les anciennes clés privées de Bob et les kits antérieurs sont exclus. Seule sa clé publique de signature est conservée pour lire les contributions historiques. Le banc garde un ancien kit uniquement en mémoire pour vérifier le refus, puis efface ce tampon.
- [recovery-browser.mjs](recovery-browser.mjs) ferme le premier Chromium avant la sauvegarde et utilise un nouveau processus avec un profil vierge. Le [projet](recovery-project.mjs) retrouve une tâche attribuée à Alice, trois occurrences quotidiennes de même UID et le fichier associé. La comparaison refuse un octet modifié et l’édition reprend après restauration. Le [lecteur PDF](pdf-flow.mjs) refuse une autre révision avant de retrouver la note. Les empreintes des originaux sont vérifiées avant réouverture.
- [recovery-private.test.mjs](recovery-private.test.mjs) contrôle clé et référence erronées, archive altérée, droits trop larges, liens symboliques, fichier absent et refus de remplacement. Le poste de test doit être arrêté. L’enveloppe privée est limitée à 64 Mio et exige les fichiers `linked.txt` et `original.pdf`. Le lecteur du pilote limite les PDF à 8 Mio et les tâches acceptent des fichiers de 2 Mio maximum. Un espace vide ou des préparations ambiguës bloquent l’export. Les deux dossiers sont publiés par deux renommages distincts. Après une interruption entre ces opérations, reprendre sur des destinations vierges en conservant le dossier déjà publié.

Ce test ne récupère pas les fichiers personnels du stockage S3 simulé, les brouillons ou les opérations locales non publiées. Il couvre un nouvel environnement logique sur un même ordinateur. L’archive locale et sa clé sont deux fichiers privés distincts sur le même support temporaire. La perte simultanée du poste d’autorité et de ses clés reste hors périmètre.

Avec PostgreSQL 18.3, Node 22.23.4 et Chromium 160.0.8195.19 sous Linux, la phase de reprise a pris 8,53 s dans la recette complète et 10,59 s en mode interactif. La mesure commence après fermeture des clients et du relais d’origine. Elle englobe les deux sauvegardes, la création de la cible, la relecture et une nouvelle modification de la tâche. Les deux fichiers sont identiques octet pour octet et aucun élément publié du scénario n’a été perdu. Ces durées locales ne constituent pas un engagement de service.
