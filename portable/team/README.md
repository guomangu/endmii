# Équipe dans le client portable

Chaque client possède son propre [cache de clés publiques](web-signatures.mjs). Seules les clés Ed25519 importées depuis son annuaire sont réutilisées. Chaque message et instantané nécessite une nouvelle vérification de signature. La fermeture vide le cache.

Le client navigateur de coédition réunit l’[interface](browser.html), la [gestion de session](browser.js), le [modèle Yjs](client.mjs), les [signatures](web-signatures.mjs), la [file chiffrée](browser-outbox.mjs) et les [preuves locales](browser-proof.mjs). Le navigateur chiffre et signe les contributions. Il utilise le relais local pour la coordination et le journal. Les clés privées restent dans le navigateur pendant la session. Ces fichiers sont hors du ZIP RC58.


L’[éditeur Équipe sous Axum](../../collaboration/README.md#essayer-léditeur) se teste localement dans deux profils Chromium avec des kits temporaires sans jeton et une connexion OIDC simulée. Voir aussi le [transfert chiffré de notes](../../collaboration/README.md#copier-une-note-entre-les-espaces).

Pour les [espaces créés depuis le Drive fictif](../documents/README.md#répertoire-équipe-du-drive-fictif), choisir **Ouvrir** puis charger le kit privé `<espace>/<document>/<appareil>.json` remis hors bande. Le kit sélectionne son numéro de document automatiquement. Se connecter avec le compte de test correspondant. Le relais vérifie l’identité et le périmètre lors de la connexion. Après une modification des membres dans le Drive, demander le nouveau kit `<espace>/epoch-2/<document>/<appareil>.json` pour l’époque 2, puis adapter le numéro jusqu’à 12. Les clés des époques précédentes servent à la lecture. L’annuaire de signatures conserve les auteurs retirés pour vérifier leurs contributions. Les commandes d’invitation et de rotation de l’espace essai ne sont pas proposées pour ces espaces.

Dans l’espace de test Axum, choisir **Document 1** à **Document 4**, puis charger le kit de l’appareil pour ce document et cette époque. À la première époque, Alice ouvre respectivement `alice-1.json`, `doc-2-alice-1.json`, `doc-3-alice-1.json` ou `doc-4-alice-1.json`. Le numéro actif apparaît dans l’en-tête. Attendre la confirmation locale puis utiliser **Fermer la session** pour changer de document. La reconnexion exige le kit correspondant et une nouvelle authentification. Chaque document a sa propre clé de connexion et ses propres clés de chiffrement. Les files chiffrées sont séparées par document, appareil, génération et époque.

Sur une note vierge, un éditeur ou un administrateur peut commencer un texte, créer un document riche, créer un projet ou [partager des annotations PDF](#annotations-pdf-partagées). Chaque document possède son propre journal et garde le format de sa première publication. Dans un projet Axum, les responsables proposés viennent des appareils actifs du kit. Les attributions historiques restent lisibles et ne confèrent aucun droit. Publier les changements de tâches, les discussions et les événements avant de fermer la session. La liaison avec les notes personnelles reste indisponible sous Axum. Les espaces isolés réservés aux tests automatiques conservent les droits de gestion du projet sans proposer la rotation du laboratoire interactif.

Sous Axum, **Fermer la session** efface immédiatement le texte affiché et demande au relais d’invalider uniquement cette session. Si la déconnexion distante n’est pas confirmée, le jeton peut rester valide côté serveur jusqu’à son échéance. Le navigateur verrouille aussi la note à l’échéance de cinq minutes, même hors ligne, et revérifie l’heure au réveil. Le retour par l’historique impose une nouvelle connexion.

Dans **Gestion des accès**, le pilote Axum de l’espace essai propose une invitation nominative à **guest** pour commenter et relire **tout l’historique des quatre documents**. Transmettre en privé la référence à usage unique, valable 15 minutes. La conserver séparément pour annuler avant acceptation, car fermer la session efface le champ. Dans un autre profil, utiliser **Rejoindre l’espace essai** avec `guest-identity.json`, la référence et le compte de test guest. L’acceptation ferme les sessions et ne remet aucune clé de document. L’administrateur doit alors exécuter la commande de rotation affichée sur le poste privé et distribuer les kits mis à jour.

Dans **Gestion des accès**, l’administrateur Axum choisit un autre appareil du kit de cette époque et confirme le retrait. Le serveur invalide toutes les sessions de l’espace. Sur le poste de confiance, exécuter la commande affichée en laissant le pilote ouvert, puis distribuer individuellement les nouveaux kits aux seuls membres restants. Chaque membre doit se reconnecter. Les anciens auteurs restent identifiables lors de la relecture. Les copies déjà déchiffrées ne peuvent pas être rappelées. La file locale chiffrée de l’ancienne époque reste isolée dans le navigateur et ne sera pas republiée sous les nouvelles clés.

Les opérations déjà confirmées dans la file chiffrée restent disponibles après reconnexion avec le même kit, le même profil et la même origine. Une saisie encore en cours au verrouillage peut manquer. Attendre la confirmation locale avant de quitter. Le laboratoire recrée une origine et des kits temporaires à chaque lancement.

Le [pilote PostgreSQL](../../collaboration/README.md) exerce le client v1 par HTTP sur la boucle locale. Un lot de lecture marqué `more: true` impose de poursuivre au dernier numéro reçu, même avec moins de 128 entrées. Une page vide annonçant une suite est invalide. Les relais sans ce champ gardent la pagination historique.

## Transfert avec le pilote Axum

La [copie explicite entre deux origines](../../collaboration/README.md#copier-une-note-entre-les-espaces) prend en charge TXT, Markdown et les blocs riches compatibles. La création dans Équipe exige un journal vierge. Contrôler le numéro du document et la révision affichée avant de confirmer. Une copie de retour contient uniquement le contenu synchronisé. Le bouton de transfert chiffré est réservé aux éditeurs et administrateurs. Cette restriction ne protège pas contre une recopie manuelle par un lecteur.

Les nouvelles copies riches vers Équipe incluent le nom et la révision déclarés dans le premier message chiffré v3. Mettre à jour tous les clients avant cet import. Les anciens clients ne décodent pas cette variante. Le client actuel continue à lire les journaux riches antérieurs. La vérification des anciens instantanés repart du journal complet lors du changement de version du cache local.

## Passer de Documents à Équipe

Depuis la racine, utiliser Node 22, un navigateur Chromium et des données fictives. Installer les versions verrouillées. Le dossier généré `node_modules/` reste local. Yjs 13.6.33 est intégré en mémoire par le serveur de test avec esbuild. Aucun téléchargement de code n’est nécessaire pendant l’utilisation.

```bash
npm ci --prefix portable/team --ignore-scripts --no-audit
npm ci --prefix tests/studio --ignore-scripts --no-audit
travail=$(mktemp -d)
node tests/team/browser-kits.mjs "$travail/kits"
node tests/browser/sync-lab.mjs --team "$travail/kits/relay.json"
```

L’option `--team` active le parcours local pour cette exécution uniquement. Ouvrir l’adresse affichée, déverrouiller Documents avec un mot de passe fictif et attendre la confirmation du brouillon avant de passer à Équipe. Ouvrir le kit de test `alice-1.json` puis, dans un autre profil, `bob-1.json`. Éditer la note partagée puis revenir à Documents. Chaque bascule verrouille la session quittée. S’authentifier à nouveau pour reprendre son travail. Aucun mot de passe ni kit ne passe automatiquement d’un espace à l’autre. Pour transférer une version, suivre la [procédure de copie explicite](../documents/README.md#copier-une-note-vers-une-équipe).

Après le refus d’un fichier altéré, sélectionner la copie valide, même si elle porte le même nom, puis ressaisir le mot de passe et demander l’aperçu. Si une synchronisation est en cours, Équipe attend la fin de la lecture du journal et vérifie que la destination est toujours vierge avant de déchiffrer la copie. La publication nécessite une confirmation.

La même origine locale héberge les deux pages. Elles partagent la confiance accordée à son code. Le relais et le stockage personnel de cette recette sont temporaires. Un arrêt complet supprime leur contenu et une nouvelle origine ne retrouvera pas les brouillons. Exporter les copies utiles avant l’arrêt. Pour le mode personnel autonome, lancer `node tests/browser/sync-lab.mjs` sans option.

## Reprendre les deux espaces

Pour un essai persistant, utiliser des chemins absolus séparés, non imbriqués, sur un disque privé. Depuis la racine, après installation des dépendances, créer les kits sélectifs et les deux espaces une seule fois. Choisir des dossiers neufs.

```bash
node tests/team/browser-kits.mjs --selective "$HOME/guuu-kits"
node tests/browser/sync-lab.mjs --init "$HOME/guuu-personnel" 18765 --team "$HOME/guuu-equipe" "$HOME/guuu-kits/relay.json"
```

Cette initialisation crée une liaison entre l’espace personnel et le document d’équipe. Un autre document au même port est refusé. Le contrôle détecte une substitution accidentelle, sans protection contre la réécriture malveillante des bases ni le retour à une ancienne copie intégrale. Pour choisir les membres, utiliser la [configuration des invités](../../tests/team/README.md#membres-configurables) lors de la création des kits.

Si la création de l’équipe échoue, les notes restent utilisables seules. Une liaison manquante ne se crée jamais en reprise. Ne pas écraser les dossiers partiellement créés. Si les notes sont intactes et sans liaison, suivre la procédure de rattachement ci-dessous. Si la panne survient après une création réussie, vérifier les permissions, terminer la rotation en attente ou traiter la quarantaine selon le guide du relais.

Après arrêt par Ctrl+C, reprendre les deux espaces sur le port enregistré.

```bash
node tests/browser/sync-lab.mjs --resume "$HOME/guuu-personnel" --team "$HOME/guuu-equipe"
```

Si le relais est indisponible, une alerte reste visible dans Documents, même après verrouillage. Vérifier le chemin, les permissions et l’état du relais avant de reprendre. Ne pas réinitialiser les dossiers. Pour accéder uniquement aux notes sans dépendance au relais, lancer `node tests/browser/sync-lab.mjs --resume "$HOME/guuu-personnel"`. Arrêter le serveur avant toute rotation ou sauvegarde du relais et suivre le [guide équipe](../../tests/team/README.md).

## Rattacher une équipe existante

Utiliser cette procédure uniquement pour un espace personnel persistant **sans liaison** et un relais sélectif. Choisir des chemins absolus privés, séparés et non imbriqués. Si l’équipe existe déjà, conserver ses kits et son état. Sinon, créer uniquement l’équipe dans des dossiers neufs, par exemple sur le port 18770.

```bash
node tests/team/browser-kits.mjs --selective "$HOME/guuu-kits"
node tests/team/browser-server.mjs --init "$HOME/guuu-equipe" 18770 "$HOME/guuu-kits/relay.json"
```

**Avant de changer de port**, dans chaque profil, synchroniser les modifications et attendre que la file soit vide. Télécharger une copie de tout texte refusé ou non confirmé. Les files IndexedDB restent sur leur origine, sans migration automatique. Fermer les onglets et arrêter les deux serveurs avec Ctrl+C.

Sur le poste de confiance, obtenir l’identifiant public et l’empreinte de la clé administrateur liée au contexte depuis le kit reçu séparément du relais. Adapter le chemin au kit en cours. Le fichier privé reste sur ce poste.

```bash
node tests/team/browser-identity.mjs "$HOME/guuu-kits/admin-1.json"
```

Vérifier l’identité de l’équipe puis remplacer `DOC:EMPREINTE` par les deux valeurs publiques affichées ensemble. La première commande rattache les dossiers sans écraser une liaison existante. Ne lancer la seconde qu’en cas de succès.

```bash
node tests/browser/sync-lab.mjs --attach "$HOME/guuu-personnel" "$HOME/guuu-equipe" DOC:EMPREINTE
node tests/browser/sync-lab.mjs --resume "$HOME/guuu-personnel" --team "$HOME/guuu-equipe"
```

Le parcours combiné utilise le port personnel. Les anciennes liaisons v1 exigent le même port pour les deux espaces. Une nouvelle liaison v2 mémorise aussi l’empreinte de la clé publique administrateur et le port d’origine du relais, qui peut différer. La liaison ne détecte pas le retour à une ancienne image complète de cette même équipe. Vérifier la provenance des dossiers et des kits avant de les associer.

Pour retrouver une file restée sur l’ancien port, arrêter le serveur combiné puis lancer `node tests/team/browser-server.mjs --resume "$HOME/guuu-equipe"` avec le profil et le kit d’origine. Ne jamais lancer les deux serveurs sur le même dossier simultanément.

Après [préparation du poste](../../tests/CLOUD_PILOTES.md#préparer-le-poste), vérifier avec `node --test tests/team/portable.test.mjs`, `node tests/browser/team-portable.mjs`, `node --test tests/browser/team-persistent.test.mjs`, `node tests/browser/team-persistent.mjs` et `python3 -B packaging/test_static_zip.py`.

## Coédition par blocs

Sur une équipe vierge, l’administrateur ou un éditeur connecté peut initialiser un document riche. Les autres appareils doivent aussi utiliser cette version du client. Ajouter un titre, un paragraphe, une liste de trois éléments ou un tableau de deux lignes et deux colonnes. Pour essayer la fusion, déconnecter un éditeur après synchronisation, saisir à deux endroits du même paragraphe et dans deux cellules différentes puis reconnecter. Attendre la confirmation de la file locale avant de fermer.

Le [modèle structuré](rich-y.mjs) associe les champs à des textes Yjs indépendants. Le format de travail est propre à l’équipe. Le JSON téléchargé est une copie privée en clair. Conserver cette copie en lieu sûr. Le [transfert riche](../documents/README.md#transfert-riche-dans-les-deux-sens) permet une copie entre les deux espaces avec un mot de passe distinct. La récupération TXT hors ligne, les images, les liens, les commentaires et les curseurs partagés ne sont pas disponibles pour ces documents. Les anciennes notes restent en mode texte.

Les blocs sont ajoutés en fin de document, sans déplacement ni suppression. Une copie locale accepte 128 blocs et 64 000 unités UTF-16. Pour que trois appareils puissent atteindre ensemble leur plafond pendant une coupure, la lecture autorise jusqu’à 384 blocs et 192 000 unités. Réduire le texte avant de reprendre les ajouts. Au-delà de la marge de fusion, le client refuse la mise à jour et ne peut plus avancer dans le journal. Télécharger les copies privées disponibles sur les appareils concernés.

## Annotations PDF partagées

Sur une équipe vierge, ouvrir **Partager des annotations PDF** avec un kit administrateur ou éditeur. Choisir un fichier fictif et confirmer son empreinte pour toute l’équipe. Les autres membres ouvrent leur exemplaire du même PDF dans le cadre affiché automatiquement. Si l’empreinte ou les dimensions diffèrent, verrouiller le PDF et choisir le bon fichier. Distribuer l’original séparément.

Ajouter un commentaire, surligner ou dessiner comme dans le [studio](../../tests/studio/README.md#pdf). Attendre la confirmation de chaque geste. Les annotations confirmées restent dans le journal, sans modification ni suppression partagée. Lecteurs et commentateurs peuvent les consulter. La publication exige la connexion. En cas de doute, relire la liste avant de répéter le geste. Aucun brouillon de tracé hors ligne. La révocation coupe les accès futurs sans effacer les copies déjà reçues.

Le rendu reste dans un cadre isolé du laboratoire, sous SQLite comme sous Axum. Sous Axum, la fermeture ou l’expiration de session détruit ce cadre. Après reconnexion, rouvrir le fichier original pour retrouver les annotations publiées. Les octets du PDF ne transitent pas par le relais. L’empreinte, les limites des pages et les annotations sont chiffrées. Le relais connaît notamment les auteurs, le format, les tailles et le nombre d’opérations. Les membres autorisés peuvent extraire la couche déchiffrée indépendamment de l’interface. Le contrôle de révision évite les erreurs d’affichage. Il ne constitue pas un contrôle d’accès au fichier original. Conserver à part l’original, le fichier de notes chiffré et la copie PDF en clair.

## Projet partagé

Sur une note vierge, déplier **Créer un projet partagé**, saisir un nom fictif et confirmer. Avec un autre kit de la même équipe, vérifier l’apparition du projet. Un administrateur ou un éditeur peut ajouter une tâche. Indiquer le nom exact de l’appareil responsable, par exemple `alice`, pour la retrouver dans **Mes tâches** sur ce profil. Cette attribution n’accorde aucun droit. Les lecteurs peuvent consulter le projet. Les commentateurs peuvent aussi écrire dans les discussions.

Le tableau classe les tâches selon leur état et leur ordre numérique. L’agenda les classe par échéance. La priorité ne change pas l’ordre. Dans chaque vue, ouvrir la même tâche pour modifier ses champs. Si une version concurrente apparaît, comparer les valeurs, conserver la saisie locale comme seconde tâche ou charger la version distante après confirmation. Une copie possède son propre identifiant.

L’enregistrement exige une connexion au relais. Les saisies non confirmées restent dans le formulaire pendant la session. Avant fermeture, conserver séparément celles qui n’ont pas été publiées. Vérifier le tableau après une interruption avant de répéter une création. Le projet ne se synchronise pas avec le Studio local.

### Description collaborative

Ouvrir une tâche enregistrée et compléter la description. La publier avec la commande dédiée. Les modifications des champs de gestion, comme l’échéance ou le statut, suivent leur propre révision. Les anciennes tâches commencent avec une description vide.

Pour vérifier la fusion, partir du même paragraphe sur deux appareils. Ajouter un préfixe sur le premier et une fin sur le second, puis enregistrer chaque description. Relire le résultat, notamment si les deux auteurs ont remplacé le même passage. Yjs peut conserver deux formulations concurrentes. Les contributions concernent uniquement la tâche ouverte.

Limite de saisie de 12 000 unités UTF-16 par description. Une modification encodée doit tenir dans 32 000 octets. Le résultat fusionné est limité à 36 000 unités et l’état Yjs à 256 Kio par tâche. Réduire une description trop longue avant de la publier. En cas de coupure, laisser la page ouverte, conserver la saisie et vérifier la synchronisation après reconnexion. Les brouillons de description ne sont pas conservés après fermeture. Après un retrait des droits, copier le texte local avant de fermer.

### Agenda partagé

Dans un projet, les échéances de tâches et les événements sont réunis dans l’agenda. Les premières restent modifiables depuis la tâche. Pour un événement, choisir une journée entière avec une date de fin exclusive, ou une plage horaire. Une série peut être quotidienne, hebdomadaire, mensuelle ou annuelle. Déplacer une occurrence crée une exception liée à son heure d’origine.

Les éditeurs et administrateurs enregistrent une version complète de l’agenda chiffré. Vérifier le mois et les heures avant de confirmer. Si un autre membre publie entre-temps, la version locale ne remplace pas sa modification. Une modification des tâches ou de leurs descriptions ne change pas la révision de l’agenda. Garder l’onglet ouvert jusqu’à confirmation et conserver à part toute saisie en attente.

**Le fichier ICS exporté est en clair.** Il contient les événements et les exceptions. Les tâches restent dans le projet. Vérifier l’aperçu avant de fusionner un fichier ICS. Les identités UID et RECURRENCE-ID déjà présentes avec le même contenu ne créent pas de doublons. Une divergence bloque l’import. L’export ne constitue pas une sauvegarde des droits, du journal ou des tâches.

Le [moteur commun au Studio](calendar.mjs) prend en charge les dates sans heure et les horaires UTC, flottants ou Europe/Paris. Les plages ambiguës ou inexistantes à Paris sont refusées, même dans une occurrence ultérieure hors du mois affiché. Les fonctions hors du sous-ensemble accepté, notamment les alarmes VALARM, les participants ATTENDEE et les définitions VTIMEZONE, ne sont pas importées. Le fichier ICS est limité à 1 Mio, le calendrier à 500 événements et 4 096 occurrences, et la publication à 45 000 octets de JSON pour l’ensemble de l’agenda et sa révision.

### Participants et rappels locaux

Dans l’agenda, saisir jusqu’à 32 identifiants d’appareils séparés par des virgules. Respecter la casse du kit. Cette attribution est visible des lecteurs du projet, sans invitation ni modification des droits. L’export ICS en clair inclut ces identifiants dans `X-GUUU-PARTICIPANTS`. Un logiciel tiers peut ignorer ou supprimer ce champ.

Sur un appareil désigné, même lecteur, activer les rappels pour la session. Ils apparaissent dans la page à l’heure prévue (heure flottante interprétée à Paris, journée entière à 9 h à Paris). Après une veille, la page visible attend la synchronisation autorisée et reprend les occurrences depuis l’activation dans la limite des dernières 24 h. Une exception déplacée conserve une identité distincte. Fermer une alerte l’acquitte pour cette échéance dans cet onglet (8 192 acquittements maximum).

Aucun envoi externe ni notification système. Les rappels sont suspendus hors connexion et lors d’un refus d’accès. Désactiver ou verrouiller efface les acquittements et le choix local. Les autres onglets restent indépendants.

### Organisation du projet

Ouvrir une tâche et choisir sa tâche parente ou les tâches dont elle dépend. Un parent dépend de ses enfants. Toute boucle, même indirecte entre ces deux sortes de liens, empêche l’enregistrement. La progression compte les tâches terminées sur le total du projet, sous-tâches comprises. L’état de chaque tâche reste manuel.

La discussion appartient à la tâche. Un commentaire publié affiche l’appareil signataire. Cette identité de test ne certifie pas l’identité civile de son auteur. Un commentaire avance la révision de la tâche. Vérifier la version affichée avant de reprendre une modification concurrente. Limites de 128 commentaires par tâche et 4 096 unités UTF-16 par commentaire.

Seul un administrateur peut archiver le projet ou le rouvrir. Après archivage, les tâches, discussions, descriptions et événements restent consultables. Le relais refuse leur modification, même depuis un onglet qui n’a pas encore actualisé l’affichage. Conserver séparément les saisies non publiées avant fermeture. Utiliser des clients à jour pour relire ces opérations.

### Tableau et jalons

Dans le tableau, saisir une carte par sa poignée et la déposer à la position voulue, y compris dans une autre colonne. Au clavier, utiliser Tab puis Entrée sur les boutons de déplacement de la carte ou de la colonne. Le déplacement change ensemble la position et, si nécessaire, l’état. Le classement des colonnes est commun au projet.

Créer un jalon en saisissant son nom, sa date et les tâches à suivre. La date du jalon ne modifie pas les échéances individuelles. La progression est recalculée à partir des tâches terminées. Une même tâche peut contribuer à plusieurs jalons. Limites de 128 jalons, 512 unités UTF-16 par nom et 45 000 octets de JSON pour le tableau et ses associations.

Seuls les éditeurs et administrateurs d’un projet ouvert peuvent publier. Si le projet a changé, vérifier la nouvelle position et les tâches concernées avant de renouveler l’action. Les anciens projets s’ouvrent dans l’ordre À faire, En cours, Terminée, sans jalon. Le laboratoire intègre [SortableJS](https://github.com/SortableJS/Sortable) 1.15.7 (MIT) depuis les dépendances verrouillées.

### Après la restauration d’un document Drive

Dans le [répertoire du Drive](../documents/README.md#répertoire-équipe-du-drive-fictif), le passage en corbeille suspend les échanges. En cas de refus pendant la saisie, conserver la copie privée avant fermeture. Après restauration, se reconnecter avec le nouveau kit. Sur le même profil, la même origine et le même appareil, les saisies TXT ou riches déjà confirmées dans la file locale d’une ancienne époque restent téléchargeables en clair, sans publication automatique. La copie contient le dernier aperçu local de cette époque. Les saisies encore en mémoire, les formulaires de projet et les fichiers PDF ne sont pas récupérés par ce mécanisme.

### Fichier local lié à une tâche

Dans un projet créé depuis le [Drive de laboratoire Axum](../../collaboration/README.md#espaces-depuis-le-drive), ouvrir une tâche enregistrée. Un éditeur ou administrateur peut choisir **Associer le fichier** puis confirmer, remplacer l’empreinte ou la retirer tant que le projet reste ouvert. Le journal chiffré et signé enregistre la référence `local-file-sha256-v1` et le SHA-256 des octets, sous contrôle de révision de la tâche. Le fichier sélectionné (TXT, MD ou binaire, 2 Mio maximum), son chemin et son nom restent locaux.

Conserver une copie séparée du fichier. Sur un nouveau poste, rouvrir la tâche avec le kit autorisé, sélectionner cette copie puis choisir **Vérifier le fichier**. Même un lecteur peut comparer les octets après vérification en ligne de son accès. Le nom peut changer, une modification des fins de ligne change le résultat. Les membres peuvent identifier un fichier connu par comparaison et retrouver les anciennes empreintes dans le journal. La référence ne donne aucun accès au fichier et ne permet pas de le restaurer.

### Note liée à une tâche

Utiliser le [laboratoire combiné](../../tests/CLOUD_PILOTES.md) sur une seule origine locale. Dans les notes synchronisées, choisir une version publiée dans l’historique et préparer son lien. Les notes se verrouillent avant le passage à Équipe. Charger le kit du projet, ouvrir une tâche existante puis confirmer l’association. Un éditeur ou un administrateur peut remplacer ou retirer le lien tant que le projet est ouvert. Ces actions ne modifient pas la note.

Le journal chiffré conserve une référence par tâche comprenant les identifiants opaques de l’espace personnel, du document et de la révision. Aucun titre de note, contenu, mot de passe ni droit personnel n’est transmis. Les membres peuvent reconnaître la même référence et les anciennes associations restent dans le journal.

Pour consulter cette version, ouvrir le lien depuis la tâche. Le client vérifie à nouveau l’accès au projet en ligne puis verrouille Équipe. Saisir le mot de passe des notes pour une lecture seule de la révision indiquée. Le passage entre pages utilise un élément temporaire du stockage de session de cet onglet, consommé à destination. Le délai de cinq minutes s’applique à chaque passage, y compris la saisie du mot de passe. Une fois la page des notes ouverte, seul le droit personnel est contrôlé. Un lecteur du projet dépourvu du mot de passe ne peut pas lire la note. Retirer une association ou révoquer un membre ne retire pas un accès personnel déjà détenu.

Pour récupérer une version hors ligne, consulter le [secours des journaux structurés](../../tests/team/README.md#secours-des-journaux-structurés). L’export JSON privé fonctionne après perte du relais et des kits si le secours correspondant a été préparé.

Une [copie reconstruite](../../tests/team/README.md#reconstruction-structurée) affiche sa provenance. Les anciennes contributions portent la mention « Historique ». Vérifier les attributions avant de distribuer les nouveaux kits.
