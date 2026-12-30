# Media Center · RC55 Web, Fedora et Android

## Films associés

Dans la RC55, la fiche du film présente les œuvres de sa saga dans une rangée horizontale. Si aucune saga ne contient d’autre œuvre accessible, la rangée reprend les films du même dossier direct par ordre alphabétique naturel. Elle ne crée pas de saga et ne modifie pas le classement.

La carte **Fiche ouverte** indique le film courant. **Voir la fiche** ouvre une autre œuvre. **Retour** rétablit la position et les cartes déjà affichées. **Lire** démarre au titre choisi dans l’ordre de la rangée. Les séries d’une saga mixte gardent leur ordre d’épisodes. Les affiches sont chargées à proximité de l’écran.

Après synchronisation, les données confirmées sont recalculées à partir des champs conservés. Deux appareils peuvent compléter chacun une partie d’un double épisode. Un résumé laissé vide et verrouillé reste absent.

## Navigation entre les fiches en RC54

**Voir la fiche** ouvre un épisode ou une piste. **Toute la série** ou **Tout l’album** affiche les médias accessibles sous la fiche. Le média choisi est repéré dans sa rangée. **Lire** démarre sur ce média et suit la liste ordonnée, y compris les épisodes hors écran. **Retour** retrouve les saisons et les pages déjà ouvertes. Les actions individuelles restent limitées au fichier choisi.

## Pauses et budget

Sous **Gérer la bibliothèque**, ouvrez **Fiches et illustrations en ligne** ou **Identifier mes médias**. Le champ **Budget local sur 24 h** vide active le mode automatique. Un nombre fixe votre plafond, zéro suspend les recherches réseau. Validez avec **Appliquer le budget**. Le compteur est commun aux comptes sur ce client. La synchronisation des fiches reste disponible même à zéro.

La RC53 retire le plafond quotidien automatique de 1 000 requêtes de la RC47. Le rythme de chaque service et les limites par œuvre et analyse restent actifs. Une limitation HTTP 429 ou un signal MediaWiki de surcharge suspend les requêtes concernées. Le client respecte le délai reçu ou ralentit progressivement si le délai manque. Les autres fournisseurs autorisés peuvent poursuivre leurs recherches. Une attente enregistrée en RC47 peut conserver son échéance initiale car son motif est inconnu.

Les affiches locales et en cache sont réutilisées sans relancer une recherche Wikidata pour chaque carte dépourvue de référence d’image.

## Coffrets mixtes et lecture en série

Dans la RC47, sélectionnez dans Fichiers le dossier qui annonce le coffret complet, puis **Analyser ce dossier**. Les dossiers qui dénombrent plusieurs catégories (films, séries, OVA) peuvent former une seule saga, même si les fichiers sont répartis en profondeur. L’analyse d’une seule sous-branche ne déduit pas la saga du nom d’un parent hors sélection. Un OVA nommé et daté peut avoir sa propre fiche. Les bandes-annonces restent des bonus.

Dans la fiche d’une série, **Lire** démarre à l’épisode choisi et **Lire dans l’ordre** au premier. Le lecteur suit les groupes affichés, y compris les épisodes après « Voir la suite ». Une version choisie remplace les autres pour la même position. **Lire la saga** suit le tri des œuvres et développe chaque série dans son ordre par défaut. Les épisodes indisponibles sont écartés.

## Médiathèque RC46

**Analyser** lit les en-têtes vidéo des fichiers du propriétaire dans la sélection. Cette étape peut consommer du trafic Drive, jusqu’à trois blocs de 4 Mio par vidéo. Elle ne se déclenche pas à la connexion. Les mesures réussies sont conservées dans le catalogue et peuvent être reçues sur les autres appareils autorisés quand le partage du catalogue est actif.

La catégorie de qualité dépend de la largeur mesurée. La fiche précise aussi les dimensions lues, par exemple 1 920 × 804. MKV, WebM, MP4 et MOV peuvent fournir les langues de leurs pistes audio et de sous-titres. Seules les dimensions sont lues dans les AVI. Une langue absente, une piste externe ou un en-tête inaccessible peuvent laisser la fiche incomplète. Les codes déclarés ne garantissent pas la langue réellement parlée.

Les recherches autorisées traitent les nouvelles œuvres puis les fiches les moins complètes parmi celles à actualiser. Les verrous, délais et quotas restent applicables. Une saga de dossier peut regrouper ses sous-ensembles automatiques sans supprimer les informations des films.

Une affiche locale unique du même dossier, par exemple `2023.Elemental-poster.jpg` pour `2023.Elemental.mkv`, peut illustrer une œuvre ou sa saga. Les images en ligne restent soumises aux autorisations de l’appareil. Les nouvelles autorisations automatiques incluent Wikimedia Commons. Pour un profil existant, vérifiez **Autoriser les images de Wikimedia Commons** dans la gestion en bas de page. Seuls les JPEG compatibles du domaine public ou sous CC0 sont admis depuis Commons. Une carte sans image disponible conserve son titre.

## Collections RC45

La grammaire vidéo 20 retire les dimensions reconnues des titres de films et accepte les numéros sur trois chiffres dans une intégrale datée. Les titres sans date fiable restent locaux. Pour une sélection autorisée, la nouvelle grammaire permet un reclassement à la connexion.

Pour les fichiers One Pace sous One Piece Kai, la plage entre crochets sert à ordonner les chapitres. « Zou 01 » désigne le premier épisode local de cet arc. Les numéros identiques de deux arcs restent distincts dans la liste de lecture. Aucun épisode de diffusion n’est déduit de ces chapitres.

## Rangées RC45

Chaque groupe conserve sa liste ordonnée de titres distincts. Un film peut figurer dans plusieurs pays ou studios. Le bouton « Voir tout » reste disponible pour la grille. La limite de dix groupes par famille avant « Afficher 10 groupes de plus » ne limite pas le nombre de cartes par rangée.

Le test de régression de 39 titres répartis entre huit pays reproduit le cas où 21 des 22 films américains étaient réservés à d’autres groupes. Les tests de synchronisation contrôlent également les deux pays d’une coproduction après réception et correction.

## Collections RC44

La grammaire vidéo 18 reconnaît une année initiale suivie du titre dans une intégrale ou devant des indications de diffusion reconnues. Le nom du dossier ne fournit jamais une année commune aux films. Les fichiers NFO et les affiches restent des annexes. Une fiche traduite peut correspondre à un titre anglais si la recherche et la fiche permettent de le vérifier avec le type film et la même année. Les choix manuels restent prioritaires.

La présentation de saga utilise la description de la relation Wikidata P179 déjà reçue. À défaut, le catalogue indique le nombre d’œuvres et les années connues. Les liens de réalisation, de studio et de genre viennent des œuvres disponibles. Ouvrir la saga ne lance aucune recherche. Une ancienne fiche peut attendre son prochain enrichissement avant de fournir la description.

Les groupes les plus fournis passent en tête, en conservant les raccourcis de reprise et les épingles. Les volets gardent leur ordre de lecture. Un film peut figurer dans plusieurs rangées de genres.

## Reconnaissance et synchronisation RC43

Au déverrouillage d’un profil propriétaire qui a autorisé l’analyse automatique, les anciennes fiches à reclasser peuvent déclencher un nouvel inventaire de la sélection, même si le Drive est inchangé. Le classement reconnaît davantage de suffixes techniques après une année. Une réédition placée en tête des réponses ne détermine plus à elle seule l’année de sortie. Le client privilégie le rang préféré puis l’année précise la plus ancienne de ce rang.

En cas de modification simultanée, un champ verrouillé peut rester volontairement vide. Deux modifications verrouillées incompatibles sont présentées comme conflit. La [recette sur trois moteurs](portable/tests/README.md#échanges-entre-trois-moteurs) vérifie que les associations et leurs métadonnées survivent aux corrections de titre.

### Audit du parseur

Les deux exemples de films numérotés transmis pour la RC43 perdaient leur année au milieu des mentions de qualité et de sous-titres. Les tests vérifient les titres, les années 2001 et 2002 et les positions 1 et 2 dans la même saga. Le numéro est retiré du titre soumis uniquement lorsque le contexte du dossier et la forme du sous-titre le permettent. Un titre numérique ou un numéro de suite légitime peut rester dans le titre. Une différence d’accent exige une fiche de film datée concordante et une candidature sans ambiguïté.

Les tests de [collections et métadonnées](portable/tests/README.md#collections-et-métadonnées) incluent des noms Unicode, des chaînes techniques, des éditions, des années multiples, des pistes et des numéros d’épisodes. Ils contrôlent aussi les abstentions. Les noms de capture et les libellés privés reconnus ne doivent pas déclencher de recherche automatique. Excluez les dossiers personnels, car un nom banal ne permet pas de reconnaître toutes les données privées.

Les neuf dossiers du signalement sont représentés par 140 fichiers synthétiques. Leurs titres et années sont construits pour le test. Seuls deux noms de fichiers individuels ont été fournis. Les résultats ne mesurent donc pas la couverture des 233 fichiers à identifier sur le coffre réel.

## Recherches et publication

**Depuis la RC42.** Si vous avez autorisé la recherche automatique, ouvrir la session propriétaire vérifie localement les fiches de la sélection. Quand une recherche est nécessaire, le client utilise le même parcours que **Analyser** dans Fichiers. Il actualise le Drive, classe les fichiers, enrichit les fiches, publie et affiche le bilan. Une reprise conserve les crédits déjà consommés. Une sélection bloquée par un plafond fixe peut être relancée avec **Nouvelle analyse de cette sélection**, dans les limites de l’appareil.

Les 64 recherches dont 8 requêtes API et 56 blocages sont reproductibles avec 12 quotas TVmaze et 44 quotas Wikidata déjà consommés. Ces compteurs ne permettent pas de déterminer à eux seuls quel événement a lancé le traitement.

Le bilan distingue l’inventaire de tous les fichiers, les fichiers à identifier dans le catalogue et les indices insuffisants pour interroger un fournisseur. Un titre local peut être lisible sans avoir d’année confirmée. Un numéro seul donne une position provisoire à vérifier. Les dates d’une intégrale ne deviennent jamais les dates de sortie des films.

Une réponse Wikidata rejetée est localisée à l’étape de recherche, de lecture de la fiche ou des libellés associés. Un candidat sans libellé est ignoré. Une erreur sur une recherche laisse les associations déjà validées disponibles. Une publication confirmée peut donc accompagner un bilan partiel.

Depuis la RC41, le catalogue continue de recevoir les corrections pendant les reports de recherche. Une analyse peut publier le catalogue et ne trouver aucune nouvelle association. Une autre instance doit encore recevoir les changements. Le bilan distingue les requêtes réellement émises, les réponses en cache, les recherches bloquées et les reports avec une date de reprise.

- **Quota par œuvre ou par analyse atteint** — Le client cesse de réessayer automatiquement pour cette tâche. Après sa fin, une nouvelle analyse demandée dans Fichiers dispose de son propre budget sous réserve des limites de l’appareil. Les reprises et les changements de consentement conservent les dépenses.
- **Quota quotidien atteint** — L’échéance dépend des requêtes déjà parties dans les dernières 24 heures. Une limite fixée à zéro ne génère pas de minuteur.
- **Réseau ou limite du fournisseur** — Le bilan attribue l’échec au service concerné et distingue les autres recherches reportées. Les échanges du catalogue restent actifs pendant l’attente.

Le signalement de 65 œuvres, 51 recherches et 45 erreurs est reproductible avec 45 quotas de groupe épuisés. Le bilan initial ne permet pas de confirmer la cause sur le coffre réel. La [recette multiplateforme](portable/tests/README.md#échanges-entre-trois-moteurs) vérifie que la correction publiée depuis Fedora arrive sur Android malgré 45 reports, puis que celle d’Android arrive sur le Web et Fedora. Le stockage de test reçoit des lots chiffrés. L’essai utilise Chromium, WebKitGTK et WebView 124 sur émulateur Android 15 avec IndexedDB. Il ne couvre ni un téléphone physique, ni un serveur S3 réel, ni les trois applications installées ensemble.

Les rangées **Sagas** et **Séries** permettent de parcourir chaque collection ou série horizontalement. Une carte de saga ouvre les œuvres associées. Une carte de série ouvre ses saisons et ses épisodes. Chaque œuvre garde ses différentes sources. Les séparations manuelles et les adaptations incompatibles restent distinctes.

Le bilan de **Fichiers → Analyser ce dossier** sépare les œuvres locales des recherches en ligne. **Détail par dossier** indique les titres associés aux sous-dossiers directs et les sources à identifier. Plusieurs saisons peuvent appartenir à la même série. Un dossier vide ou technique ne crée aucune œuvre. Dans Médias, le nombre de titres de la rubrique Animés ouvre la grille complète.

## Réanalyse dans la RC40

Le bilan compare les identités avant et après le scan. Si E02 arrive pendant que E01 disparaît, le bilan indique un épisode ajouté même si le total reste stable. En mode **Par fichier**, le détail conserve le nom et la miniature de la version sélectionnée.

Une réponse partielle sur une œuvre déjà identifiée peut compléter ses genres ou ses crédits. Le catalogue garde les champs verrouillés et conserve les versions incompatibles de deux appareils pour vérification. La date de contrôle seule ne crée pas de conflit. Les recherches restent soumises aux autorisations et aux délais des fournisseurs.

## Catalogue partagé et sagas

Ces changements concernent la RC40. Pour un nouveau coffre, le partage chiffré est activé entre propriétaires. Pour un ancien profil contenant des données locales, utilisez **Gérer la bibliothèque → Identifier mes médias → Synchroniser le catalogue chiffré entre mes appareils** pour publier ces données. Un refus est conservé. L’autorisation de contacter les fournisseurs se décide sur chaque appareil. Les règles de dossier, exclusions et vues marquées comme partagées suivent le coffre. Gardez une sauvegarde chiffrée avant une migration.

Le **Journal des opérations** du bilan distingue l’inventaire, les recherches, la publication, la projection et la réception. Le compteur des requêtes peut atteindre son total avant la fin. Un champ en cours de modification retarde le remplacement de la fiche. Une image peut apparaître ensuite. Les étapes sont conservées en mémoire jusqu’à la fermeture du catalogue. Les appareils propriétaires au premier plan contrôlent le coffre toutes les 45 secondes. Une source sans droit confirmé reste en attente, les autres peuvent être publiées.

Dans **Sagas**, ouvrez une collection pour retrouver ses œuvres ou choisir **Lire la saga**. Dans **Pourquoi ce classement ?**, vous pouvez modifier l’ordre ou retirer une œuvre de la collection concernée. Les indices viennent des dossiers, des étiquettes et des relations publiques. Un titre déduit uniquement d’un dossier ne déclenche pas d’envoi automatique.

### Recette du code portable df5d9dc

Les 629 tests Node ont réussi sans échec ni omission. La [procédure](portable/tests/README.md#catalogue-partagé) utilise des données synthétiques. Les deux scripts externes cités par l’audit n’étaient pas joints. Les cas sont reconstruits dans le dépôt.

| Cas | Vérification locale |
| --- | --- |
| T01 à T03, T10 et T11 | Trois profils Chromium avec bases distinctes. Réouverture après purge du cache HTTP, réception sans analyse, reconnexion, comparaison des lignes, des vues et des cartes. Correction reçue en 44,55 à 44,87 s sur les deux dernières exécutions avec deux listages, une lecture de 542 octets et aucune écriture du récepteur. |
| T04 et T05 | Ajouts concurrents dans les deux ordres, correction manuelle, retrait de droits, lots mixtes et republication après retour des droits. |
| T06 et T07 | Dernier envoi suspendu plus de cinq secondes, focus dans un champ, centre Vidéos retardé. Aucun signal de fin avant libération. |
| T08 et T09 | Panne, quota, refus, erreurs fournisseur et reprise répartis entre tests de stockage, transport et navigateur. Mesure des positions avant et après décodage différé d’une miniature. |
| T12 | Aller-retour avec le client Web RC29 extrait et stockage de test commun. Reprise et restauration des décisions dans les tests de migration. Banc détaillé ci-dessous. |
| S01 à S12 | Moteur, projection, P179 et ordre. BrowserOS Neo a reconnu trois fichiers génériques auparavant inconnus. La seconde analyse les a réutilisés. Chromium a retrouvé Aube, Zénith et Crépuscule dans cet ordre sur A, B mobile et C reconnecté. |
| Web | ZIP contrôlé, 119 ressources. PWA HTTPS testée à la racine et sous trois préfixes, hors connexion et après migration du profil. |
| Fedora | Test isolé WebKitGTK `private_webkit_media_center` sous Xvfb avec ressources embarquées. |
| Android | APK de test compilé, signature éphémère, ressources, alignement, permissions et manifeste contrôlés. |

### Charge du catalogue chiffré en mémoire

Node 22.23.4, stockage simulé, fournisseurs désactivés et aucun appel API. Le pic RSS est cumulatif par taille. Les octets excluent les réponses de listage et les en-têtes HTTP. L’interruption survient après modification d’un nom et validation du premier lot. Les essais ne mesurent ni la latence S3 ni le décodage de médias.

| Sources initiales | Passage | Durée ms | Pic Kio | Réutilisées | LIST | GET | PUT | Octets lus | Octets envoyés |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1000 | Initial | 240 | 81708 | 0 | 4 | 0 | 6 | 0 | 428723 |
| 1000 | Identique | 85 | 83064 | 1000 | 4 | 1 | 0 | 123 | 0 |
| 1000 | +100 | 132 | 87892 | 1000 | 4 | 1 | 1 | 123 | 43430 |
| 1000 | Interrompu | 102 | 89980 | 298 | 2 | 1 | 0 | 123 | 0 |
| 1000 | Restauration | 157 | 97204 | 1100 | 4 | 1 | 1 | 123 | 523 |
| 10000 | Initial | 1249 | 140736 | 0 | 4 | 0 | 42 | 0 | 4328603 |
| 10000 | Identique | 493 | 142336 | 9700 | 4 | 1 | 0 | 123 | 0 |
| 10000 | +100 | 606 | 142336 | 9700 | 4 | 1 | 1 | 123 | 43930 |
| 10000 | Interrompu | 358 | 142336 | 298 | 2 | 1 | 0 | 123 | 0 |
| 10000 | Restauration | 597 | 148820 | 9800 | 4 | 1 | 1 | 123 | 523 |
| 100000 | Initial | 10296 | 381500 | 0 | 4 | 0 | 402 | 0 | 43849403 |
| 100000 | Identique | 3083 | 391712 | 99700 | 4 | 1 | 0 | 123 | 0 |
| 100000 | +100 | 4570 | 394292 | 99700 | 4 | 1 | 1 | 123 | 44430 |
| 100000 | Interrompu | 2958 | 396292 | 298 | 2 | 1 | 0 | 123 | 0 |
| 100000 | Restauration | 4885 | 405772 | 99800 | 4 | 1 | 1 | 123 | 523 |

**Limites** — Les mesures ne qualifient pas un corpus réel ou un fournisseur S3 réel. Restent à vérifier sur une copie autorisée les éditions complexes, l’historique long, les crédits et les visuels de fournisseurs réels, la parité complète entre installations Fedora et Android et la restauration de cette copie. L’index compact des publications par écrivain reste une piste pour les grands historiques. Le client liste toujours les journaux immuables. Aucune suppression distante des anciens lots.

## Réanalyser un dossier

**Analyser ce dossier** lance le même parcours à chaque passage. Le Drive récupère les événements publiés, puis inventorie les descendants accessibles. Les fichiers classés et inchangés peuvent conserver leur classement. Les fiches incomplètes sont réexaminées même sans ajout. Une réponse partielle conserve les informations déjà vérifiées.

- **Analyse partielle** indique une étape reportée. Le bilan affiche la date de l’instantané si elle est connue. Gardez le coffre ouvert pour la reconnexion automatique. Après fermeture, déverrouillez le même profil. **Annuler** supprime la reprise de la tâche.
- Dans **Gérer la bibliothèque**, le propriétaire peut activer la synchronisation du catalogue chiffré. Sur un coffre existant sans choix enregistré, activez-la pour publier vos données locales. Le réglage des fiches en ligne est indépendant. Les images Commons nécessitent un accord supplémentaire.
- Dans **Pourquoi ce classement ?**, choisissez **Ne plus rechercher cette œuvre** pour empêcher un nouvel envoi. Retirer une fiche seule permet une identification ultérieure. Les homonymes restent à confirmer.
- Une affiche de série illustre l’œuvre. Une image d’épisode accompagne uniquement la position confirmée. Pour une version, une piste ou un fichier, seule une image de la source est admise. Une piste Wikidata exige une position explicite et un titre local concordant.

La [recette automatisée](portable/tests/README.md#réanalyse-du-catalogue) utilise des données simulées. Les clients déjà publiés sous le nom RC38 conservent le comportement de leur version.

## Vérifier les rangées en RC38

Après ouverture, contrôler la rangée **Séries** puis relancer **Analyser ce dossier** pour recalculer les anciens regroupements vidéo. Les dossiers d’épisode ou de saison doivent correspondre à la numérotation du fichier. Deux séries homonymes rangées dans des bibliothèques indépendantes ne sont pas fusionnées sur leur seul titre.

Sur quatre arborescences simulées de *Inside No 9*, les 18 épisodes répartis en trois saisons donnent une fiche au lieu de 18 ou 3 en RC37. Le test Chromium `node portable/tests/catalog-rails-browser.mjs` vérifie les rangées de 52 et 300 séries, les sagas, le retour et le clavier aux largeurs de 390 et 1 366 pixels.

Au-delà de 120 cartes, le défilement renouvelle une fenêtre de 72 cartes. En essai synthétique local sur 50 000 titres, la dernière carte est accessible. Le premier rendu a pris 1,87 s contre 1,43 s en RC37, qui limitait la rangée aux 48 premières cartes. Ces mesures ponctuelles dépendent de la machine.

## Vérifier le classement des animés en RC37

Dans **Transferts**, « 36 œuvres en local · Recherches en ligne 7 / 7 » indique que les sept recherches prévues sont terminées. Les requêtes API et les réponses réutilisées depuis le cache se comptent séparément. Une fiche complète peut demander plusieurs appels. Le classement local reste disponible hors ligne. Pour lire le détail dans Médias, développer **Bilan**, puis **Détail par dossier** après l’analyse d’un dossier.

[Le test Chromium](portable/tests/catalog-anime-browser.mjs) couvre 108 vidéos réparties entre 36 séries dont sept seulement avec titre explicite. Après réouverture hors ligne, l’accès par le nombre de titres présente les 36 œuvres une seule fois. [Le test de recherche](portable/tests/catalog-automatic.mjs) vérifie que le préfixe de diffusion et l’adresse du distributeur ne font pas partie du titre envoyé.

La reproduction Ajin avec six noms MP4 et des annexes simulées passe de six inconnus en RC35 à une série de six positions en RC37. La révision du deuxième épisode est conservée. Le passage par un catalogue chiffré de test, son second scan et la restauration ont été vérifiés sans lecture vidéo. Ces contrôles ne permettent pas de prédire le nombre exact d’œuvres dans une collection réelle.

## Parcourir Médias

Le sommaire propose les familles présentes dans la bibliothèque. Chaque œuvre apparaît une seule fois sur la page, toutes rangées confondues. Un groupe sans aperçu disponible reste accessible via le sommaire ou un lien. La page du groupe contient tous ses titres. Les trois raccourcis du menu Médias ouvrent des sélections locales, y compris avant toute analyse. Images utilise les miniatures disponibles et l’année de modification ou d’import, sans déduire une date de prise de vue. **Dossiers** relie les titres par leur dossier parent et ses ancêtres accessibles. Deux dossiers homonymes restent distincts. Les dossiers de saison peuvent préciser une numérotation compatible sans remplacer une identification contradictoire. Les répertoires conservent toutes ses appartenances. La recherche et les filtres réduisent la sélection. Ouvrir une fiche puis revenir replace le focus sur la carte consultée. Sur Android le bouton système suit ce parcours. Les rôles disponibles sont visibles dans **Distribution**. Utiliser les raccourcis de saison, puis les flèches ou le balayage pour parcourir les épisodes. Les commandes secondaires de la fiche sont dans **Plus d’options**. Pour corriger le classement, ouvrir **Gérer la bibliothèque**.

La recette automatisée est décrite dans [les tests du client](portable/tests/README.md). Les mesures des versions précédentes restent identifiées ci-dessous.

## Du dossier aux œuvres

Une fiche explique son classement, les restrictions de recherche et les épisodes effectivement associés. **Analyser ce dossier** présente les changements dans le bilan. Une entrée absente de l’ancien index est indiquée sans historique. Chaque analyse complète les fiches déjà identifiées. Arrêter une analyse conserve les résultats enregistrés. Une réponse partielle ne vide pas les champs absents.

Dans **Fichiers**, ouvrir le dossier puis choisir **Analyser ce dossier**. Le propriétaire peut autoriser la recherche automatique dès le premier scan ou conserver le classement local. Le choix reste propre à cet appareil. La recherche fonctionne tant que le coffre est ouvert, y compris si Médias reste fermé. Un nouveau scan définit le périmètre à suivre.

Le premier compteur progresse en fichiers examinés. La phase suivante compte les groupes à traiter. Les requêtes HTTP partent séparément, parfois plusieurs pour une œuvre, parfois aucune si le résultat est déjà disponible. Un bilan à zéro nouvelle association lors d’un second passage ne supprime pas les fiches du premier.

Dans **Médias**, parcourir les œuvres ou ouvrir **Vérifiés**. Les corrections manuelles et les réglages techniques des fournisseurs ont quitté cette vue. Les anciennes associations et exclusions restent protégées. Pour arrêter les nouvelles recherches, ouvrir **Fiches et illustrations en ligne** et désactiver les associations automatiques. Les analyses explicites n’envoient aucun fichier média aux fournisseurs.

## Recette locale V5

Le kit ZIP mentionné dans l’audit n’était pas disponible. Les 35 tests de [catalog-v5.mjs](portable/tests/catalog-v5.mjs) reconstituent les cas décrits et ajoutent des témoins. Ils passent à 14/35 sur RC35 et 35/35 sur la version locale. Pour reproduire la comparaison depuis la racine du dépôt, utiliser un répertoire temporaire et le même test des deux côtés.

```bash
ref=$(mktemp -d)
git archive e75b294 portable | tar -xf - -C "$ref"
cp portable/tests/catalog-v5.mjs "$ref/portable/tests/"
node --test "$ref/portable/tests/catalog-v5.mjs" # échecs attendus sur RC35
V5_REFERENCE="file://$ref/portable/" node --test portable/tests/catalog-v5.mjs
node portable/tests/catalog-v5-browser.mjs
```

| Contrôle indépendant | RC35 | RC36 |
|---|---:|---:|
| Sources autorisées visibles | 13/14 | 14/14 |
| Identités correctes parmi les classées | 4/13 | 11/11 |
| Abstentions parmi les sources visibles | 0/13 | 3/14 |
| Séries fragmentées | 3/4 | 0/4 |
| Groupes réunis à tort | 0/12 | 0/9 |
| Unités et identités correctes | 2/8 | 8/8 |
| Groupes accessibles | 12/12 | 9/9 |

Les dénominateurs sont ceux du petit inventaire synthétique de contrôle, sans extrapolation au coffre. Le contrôle par cause couvre le nom et le dossier (B03 à B13, H02, S04), les formats admis (B14 à B16, A03), le classement incertain et les bonus (X01 à X04), les artistes et albums (A01 à A04). Les deux séries H01 et H02 ont chacune 148 positions dans une seule œuvre. [Le scénario MIX](portable/tests/catalog-automatic.mjs) contrôle la fiche partielle après réouverture et le réemploi sans requête. [Le retour RC35](portable/tests/catalog-repair.mjs) contrôle les décisions et les ajouts.

Le parcours Drive sur stockage simulé passe par Fichiers, l’analyse hors ligne, Médias, Bleach et l’arc 04. L’épisode 168 est accessible. Le scénario automatisé de Vidéos vérifie la source remise au lecteur en 390 et 1 366 px, sans décoder le film.

### Mesures ponctuelles en millisecondes

Chromium sous Linux, catalogue synthétique chiffré en mémoire, fenêtre 1 366 × 850. La migration inclut le chargement du catalogue RC35, le rejeu inclut sa réouverture. La dernière colonne mesure la recherche après coupure réseau, capture comprise. Le rejeu réutilise toutes les signatures. Les exécutions concurrentes rendent ces durées indicatives.

| Ressources | Titres | Scan neuf | Migration | Rejeu après migration | Recherche hors ligne après migration |
|---|---:|---:|---:|---:|---:|
| Web source | 3 001 | — | 186 | 95 | 241 |
| Web source | 50 000 | — | 2 791 | 1 330 | 401 |
| ZIP HTTPS avec service worker | 3 001 | 117 | 145 | 90 | 213 |
| ZIP HTTPS avec service worker | 50 000 | 1 482 | 3 309 | 1 304 | 470 |
| Serveur du binaire extrait du RPM | 3 001 | 233 | 355 | 174 | 283 |
| Serveur du binaire extrait du RPM | 50 000 | 2 069 | 3 740 | 1 232 | 394 |

Le premier affichage Web sans analyse préalable passe de 868 à 1 557 ms sur 50 000 titres. Ce surcoût reste à réduire. Le contrôle WebKitGTK natif porte séparément sur le classement, la réouverture et les positions. Aucun RPM installé, aucune PWA installée, aucun coffre personnel et aucun fournisseur distant réel n’ont servi aux mesures. Le cache fournisseur froid puis chaud est simulé séparément. La revue BrowserOS Neo reste en attente du rétablissement du serveur MCP.

## Recette V3

Départ sur `a302211603c6f329e5265fc21b3c5fa76990cc1b000f0d6203d0bcacfd32022a`. La RC31 présentait Orbite trois fois et Hunter deux fois sur la page synthétique. Les trois épisodes absolus n’affichaient aucune carte Bleach sur cette page. La RC32 présente une carte par œuvre et conserve les destinations des groupes.

Avec **Analyser ce dossier**, une branche numérotée concordant avec la série garde son numéro d’arc. Le suffixe du fichier fournit le titre de l’épisode. **Par arcs** et **Tous les épisodes** utilisent les données locales. Une correspondance vérifiée permet aussi **Ordre de diffusion**. Les épisodes non reliés restent accessibles. Le sélecteur de versions change le fichier proposé pour une même position absolue.

Les reclassements fiables sont appliqués par **Analyser ce dossier**. Le bilan permet de les vérifier. Le passage à un nouveau parseur conserve le catalogue courant sans proposer de restauration globale. Les choix humains et les suppressions restent prioritaires.

| Défauts | Vérification depuis la racine |
|---|---|
| C1–C3 | `catalog-automatic.mjs` et `catalog-folders.mjs` couvrent les arcs, les permutations, les sources ambiguës, les saisons et les bonus. |
| C4–C5 | `catalog-automatic.mjs` couvre les positions manquantes, l’année de diffusion et les correspondances contradictoires. |
| C6, C11 | `catalog-job.mjs` et `catalog-upgrade-browser.mjs` vérifient la reprise RC31, la fiche, la navigation et la conservation d’une décision manuelle. |
| C7 | `catalog-art.mjs` et `catalog-drive-browser.mjs` couvrent l’affiche, le quota, la révocation et la réouverture. |
| C8–C9, C14 | `catalog-views.mjs`, `catalog-v2-browser.mjs` et `catalog-views-bench.mjs` contrôlent les appartenances, l’unicité, la navigation et la taille du catalogue. |
| C10, C12–C13 | `catalog-automatic.mjs` et `catalog-drive-browser.mjs` vérifient le bilan, les homonymes, les critères musicaux et la projection. Le stockage conserve des champs partagés répétés par source. |
| F, G | `auto-login.mjs`, `password-browser.mjs`, `keyring-browser.mjs` et `policies-browser.mjs` utilisent des gestionnaires simulés. |
| H | [Recette Cast](web/cast/README.md#validation) avec décodage Chromium et transport simulé. |

Les fichiers de test du tableau sont sous [portable/tests](portable/tests/README.md). Les captures de la reprise à 390 et 1 366 px sont régénérées sous `target/qa-rc32`. Les fichiers vidéo sont représentés par des entrées synthétiques dont la lecture est interdite.

Le 21 décembre 2026, le parcours public Chromium avec le seul titre « Bleach » a produit une intention, deux réponses HTTP 200 de [TVmaze](https://www.tvmaze.com/api), une fiche (1905), 366 épisodes et une image HTTP 200 réutilisée hors ligne. La position 2008×14 porte l’identifiant 158524. La liaison avec 168 repose sur une preuve synthétique dans le test. Aucune conversion universelle des positions par rang n’est supposée. Attribution des données TVmaze sous CC BY-SA.

Sur Node 22.23.4, les cinq tailles 2 999, 3 000, 3 001, 16 000 et 100 000 donnent sept genres et 84 cartes planifiées. À 100 000, une exécution a mesuré 1 069 ms de construction, 129 ms de préparation et un pic cumulé du processus de 216 680 Kio. Ces mesures excluent le DOM. Pour 84 vignettes synthétiques de 32 000 octets, le deuxième passage relit 84 entrées contre 48 avant adaptation, sans éviction au lieu de 36. Les limites par octets et les refus du stockage priment.

Le comparatif RC32 reproduit les résultats RC31 ci-dessous, ainsi que 432 noms correctement classés par les deux moteurs. La référence locale ne mesure ni les fiches ni les affiches ni la navigation du serveur complet. La PWA installée, les trousseaux physiques, les téléphones et les téléviseurs restent à qualifier. Le scénario Windows simulé de la RC31 ouvre neuf fois IndexedDB malgré une attente de zéro. Vérifier séparément le lanceur natif avant de conclure sur ce point.

### État du candidat local

Sur le code portable c845696, 495 tests Node, 13 tests d’emballage et la reprise depuis RC17 passent. Le ZIP vérifié contient 113 ressources. Le test du Drive sur ce ZIP traite 16 000 entrées simulées. Les quatre chemins HTTPS ont passé les tests du service worker. WebKitGTK a chargé puis rouvert le catalogue en environnement isolé. Les six scénarios du kit Cast assemblé ont passé le transport simulé. Le premier lancement de la sélection d’homonymes sous forte charge a dépassé le délai, la relance isolée a réussi.

Paquets non signés et empreintes sous `target/v3/lot`. Le serveur public n’a pas répondu au contrôle de version. Aucun déploiement effectué. La conversion vidéo côté émetteur, la récupération automatique des images Commons et la qualification simultanée de deux appareils de générations différentes restent ouvertes. Les tests de migration utilisent des données synthétiques.

## Essais RC31

Le 21 décembre 2026, BrowserOS Neo a reproduit la perte du repère de lecture sur un journal synthétique de 16 000 entrées. L’insertion distante déplaçait la liste d’un article à défilement constant. Après correction, la même ligne reste à 48,66 pixels du haut de la fenêtre. La navigation Médias ne rend aucune ligne du Drive. Sur 16 épisodes, la recherche simulée effectue deux requêtes TVmaze après autorisation depuis Fichiers. Le test de reprise couvre trois révisions successives et 603 fichiers. Le test réel sur les exemples publics Dark, Interstellar et Abbey Road a retrouvé les trois fiches. Ces essais n’utilisent aucun média personnel.

### Regroupements

Le banc `portable/tests/catalog-folders.mjs` construit six séries, trois saisons par série, un arc par troisième saison, 108 épisodes et 24 bonus. Il mesure les positions sur les noms et la cohésion des groupes en comparant chaque paire d’épisodes. Une position exige un titre, une saison et un numéro exacts.

| Moteur | Positions sur 108 | Bonus sur 24 | Paires séparées à tort | Fusions entre séries |
|---|---:|---:|---:|---:|
| Endmii RC30 | 54 | 0 | 744 | 0 |
| UniversalMediaCenter, trois modules locaux | 54 | 24 | 0 | 0 |
| Endmii RC31 | 108 | 24 | 0 | 0 |

La référence utilise directement les fonctions `resolveSeriesRoot`, `analyzeFolderGrouping` et `parseLexicalFilename` de la copie locale. Pour éviter la connexion à la base de données, extraire uniquement les imports utiles et la définition complète du premier résolveur. Vérifier les bornes si la révision change. La comparaison exclut les autres passes d’enrichissement, les nœuds en base et le serveur UniversalMediaCenter.

```bash
# WATCHER désigne backend/src/watcher de la copie locale de confiance.
out=target/rc31/reference
mkdir -p "$out"
sed -n '1,2p;7,96p' "$WATCHER/hierarchyResolver.ts" >"$out/roots.ts"
ui/node_modules/.bin/tsc --noCheck --target es2022 --module es2022 --outDir "$out" "$WATCHER/folderGrouper.ts" "$WATCHER/pipeline/lexicalParser.ts"
ui/node_modules/.bin/tsc --noCheck --target es2022 --module es2022 "$out/roots.ts"
node portable/tests/catalog-folders.mjs "$out"
node portable/tests/catalog-families.mjs "$out"
```

Le corpus précédent de 432 cas reste couvert. Le regroupement local accepte les saisons préfixées du titre correspondant et les épisodes numérotés avec sous-titre. Une fiche confirmée par deux positions nommées peut enrichir localement les épisodes numérotés du même groupe si leurs positions existent chez le fournisseur. Les fichiers isolés ambigus ne suffisent pas à déclencher cet envoi.

Une œuvre conserve ses appartenances dans plusieurs groupes. La V3 réserve une seule carte par page. La file dédoublonne les cibles reconnues par édition et position. Une appartenance commune ne prouve aucune identité. Une vidéo au titre incertain reste accessible sans être envoyée aux services. Les demandes en ligne exigent une autorisation. Sur une fiche Wikidata compatible, **Compléter les groupes depuis le cache** apparaît si des données valides peuvent remplir des champs absents sans requête.

## Données

Le format chiffré du catalogue reste v1. La signature passe à 15 pour les vidéos et à 12 pour les extensions audio. Un numéro absolu, la plage attendue, l’arc, une saison et les épisodes sont des champs distincts. La plage annoncée ne crée aucune source. Le classement Animés peut provenir du dossier ou d’une hypothèse sur le lot de diffusion. Les indications du nom restent distinctes des mesures.

Le [dictionnaire des axes](portable/catalog-views.js) associe chaque valeur à des sources autorisées et à ses preuves locales, éditoriales, manuelles ou de dossier. Les champs `tags` et `exclusions` portent les décisions. Les axes privés restent dans `localAxes` sur cet appareil. Le manifeste local contient jusqu’à 100 définitions dans `savedViews` et, pendant une migration, `previousCatalog`. Les numéros internes de l’index ne sont pas synchronisés. Une révocation invalide la projection.

Les faits Wikidata conservent identifiant, propriété, rôle, libellé et langue sous la fiche source. Le lecteur maintient les champs simples RC29. [P179](https://www.wikidata.org/wiki/Property:P179) décrit la série d’œuvres, [P1080](https://www.wikidata.org/wiki/Property:P1080) l’univers et [P272](https://www.wikidata.org/wiki/Property:P272) la production. Les autres axes incluent réalisation P57, interprétation P161, artiste P175, pays P495, langue originale P364, genre P136 et piste P658. La résolution des libellés est plafonnée à 48 identifiants liés par fiche. Les champs autrefois rejetés ne sont récupérables que si une réponse autorisée les contient encore. Sources consultées le 20 décembre 2026, [accès Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) et [API TVmaze](https://www.tvmaze.com/api).

## Recette initiale V2

Depuis la racine avec Node 22.23.4, Chromium et les dépendances des [tests](portable/tests/README.md#media-center).

```bash
node --test --test-concurrency=2 $(grep -lE 'from .node:test' portable/tests/catalog-*.mjs)
node portable/tests/catalog-v2-browser.mjs
node portable/tests/catalog-views-bench.mjs
node portable/tests/catalog-storage-bench.mjs
python3 -m zipfile -e releases/v0.1.0-rc29/guuu-web.zip target/media-v2/rc29
node portable/tests/catalog-compat.mjs target/media-v2/rc29
node portable/tests/catalog-parity.mjs
```

Pour la comparaison facultative, définir UMC sur la racine locale de la référence et compiler ses seules dépendances lexicales en dehors des sources distribuées.

```bash
ui/node_modules/.bin/tsc --noCheck --module es2022 --target es2022 --outDir target/media-v2/reference "$UMC/backend/src/watcher/pipeline/lexicalParser.ts"
node portable/tests/catalog-parity.mjs target/media-v2/reference/pipeline/lexicalParser.js
```

- G01–08, G16–18 et G22–23. Six rangées, treize apparitions, filtrage sur une version unique, refus et valeurs secondaires. Cinq cartes partagent une lecture d’illustration et une URL libérée à la fermeture.
- G09–15 et G24. Dix fichiers produisaient dix films sur RC29. BrowserOS Neo retrouve une série et dix positions présentes. Le corpus de 532 fichiers contient 148 épisodes et huit familles de 48 voisins. Le résultat reste identique après inversion et découpage en lots de treize.
- G19. Sur cet hôte, 100 000 fiches synthétiques, index en 596 ms, 100 définitions pour 4 401 octets JSON et 1,60 ms en moyenne par sélection de 1 000 fiches. Maximum RSS du processus Node de 192 640 Kio. Les vues réutilisent les références. Cette mesure exclut le DOM et le stockage chiffré. Mesure séparée du catalogue en mémoire avec chiffrement réel, 2 918 ms à froid puis 1 364 ms à chaud. Après 1 % de changements, 99 000 analyses réutilisées en 1 805 ms. Les 100 vues enregistrées puis relues ajoutent 8 505 octets chiffrés sans augmenter les 603 enregistrements locaux.
- G20–21. Une ambiguïté laisse les 100 épisodes fiables admissibles. Reprise hors ligne, consentement retiré, changement de profil, migration et synchronisation simulée couverts séparément. Aller-retour RC29 → V2 → RC29 → V2 vérifié avec le module de stockage du ZIP original. Les opérations ajoutent les changements d’appartenance dans `membership` pour respecter la liste fermée de champs de RC29.
- Comparaison lexicale avec la copie locale UniversalMediaCenter. Les deux moteurs obtiennent 4/4 films, 12/12 épisodes saisonniers multilingues et 148/148 numéros absolus sur titre, année et position. La révision de la copie locale n’est pas attestée. Ces résultats ne qualifient ni sa pile complète ni la parité éditoriale.
- Chromium à 390 et 1 366 px, vues enregistrées puis rouvertes hors ligne et aucune demande externe. Captures locales sous `target/qa-v2/` avec les préfixes `orbite-`, `categories-` et `axes-`. Le parcours Drive à cinq largeurs surveille aussi les lectures de blocs.

## Couverture des clients

| Client | Détection et organisation | Ouverture et lecture | Enrichissement |
|---|---|---|---|
| Web Chromium | Tests réels du moteur, du worker et des vues | Navigation et transfert au lecteur existant, codecs selon navigateur | Réponses simulées et cache chiffré |
| PWA | Même code Web, ZIP contrôlé | Installation et lecture hors connexion sur téléphone à confirmer | Reprise en contexte Chromium hors ligne |
| Fedora WebKitGTK | Test isolé du catalogue embarqué | Fenêtre de test, lecture physique des formats non requalifiée | Identification native contrôlée, MusicBrainz et Cover Art Archive testés |
| EPUB, CBZ et CBR sur ces clients | Classement par nom, tome et chapitre | Aucun lecteur ajouté | Aucun envoi automatique |

Les langues de pistes inconnues, les relations d’adaptation non documentées et les saisons indéterminées restent à confirmer. Les catégories personnalisées acceptent des axes nommés, sans éditeur de grammaire. Les tests ne couvrent pas toutes les arborescences, ni la latence des groupes de 100 000 membres sur téléphone. La qualification physique et la parité complète demeurent ouvertes.

## Essais RC30

Le 20 décembre 2026, sur des titres publics, le parcours automatique Chromium a associé trois fichiers de Dark (2017) à une fiche [TVmaze](https://www.tvmaze.com/api) de 26 épisodes. [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) a fourni Christopher Nolan pour Interstellar (2014) et The Beatles pour Abbey Road (1969). Les libellés multilingues sont utilisés après le français et l’anglais. Une réponse non réutilisable ne doit pas devenir une entrée de cache partagée. Le contrôle des homonymes précède la limitation des suggestions visibles. Les films sans année et les albums sans artiste suffisamment étayé restent locaux.

Les recherches complémentaires ont trouvé cinq notices BnF pour Germinal, dont Germinal (Lormont), cinq résultats [Open Library](https://openlibrary.org/developers/api) pour Dune, Claude Debussy sur Open Opus et une page Wikipédia en français. Aucune attribution automatique au premier résultat. Sur Linux, la recherche et les pistes d’Abbey Road via [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) ainsi que l’index Cover Art Archive ont répondu. Une autre demande MusicBrainz avait renvoyé 503. iTunes France a renvoyé cinq liens pour Mozart. Ces observations ponctuelles ne garantissent pas la disponibilité.

Pour la comparaison, compiler séparément `backend/src/watcher/folderGrouper.ts` et `backend/src/watcher/pipeline/lexicalParser.ts` de la copie locale UniversalMediaCenter avec tsc, options `--noCheck --target es2022 --module es2022 --outDir target/rc30/reference`. Exécuter `node portable/tests/catalog-families.mjs target/rc30/reference`. Sur huit titres inventés, 24 films, 120 épisodes saisonniers et 288 fichiers de lots, le résultat Endmii passe de 240 à 432 cas corrects sur 432, comme la référence. Les plages entre crochets et les tirets longs expliquaient les écarts. Ce banc mesure la structure locale, sans serveur de référence.

BrowserOS Neo et Chromium ont affiché 13 cartes et zéro ligne du Drive sur 16 000 entrées simulées. Le test Chromium tolère moins de cinq pixels de déplacement pendant la progression. Une mise à jour différée peut être ouverte avec Afficher les nouveautés. Les 478 tests Node passent avec `node --test --test-concurrency=2 $(grep -lE "from .node:test" portable/tests/*.mjs)`. WebKitGTK sous Xvfb, la migration RC17, les 13 tests Python d’emballage et la vérification des quatre [distributions](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc30) sont passés.
