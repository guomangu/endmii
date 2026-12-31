# Journal PostgreSQL et relais Axum expérimental

Cette bibliothèque Rust autonome conserve les messages chiffrés de l’équipe, du texte simple aux projets. La recette relie le [client portable](../portable/team/README.md) au [relais HTTP local](src/README.md) sur un port aléatoire de la boucle locale. Les [formats v1 à v11](src/README.md#formats-et-transitions) couvrent les notes, les documents riches Yjs, les annotations PDF et les projets. La [présence éphémère](src/README.md#présence-éphémère) partage les curseurs à la demande entre appareils autorisés. Elle exige des horloges synchronisées et une seule instance du relais. Ce pilote reste séparé de la passerelle, du pilote SQLite et du ZIP RC58.

## Validation locale

Sur Linux, utiliser un compte non privilégié avec PostgreSQL 18 (`postgres`, `initdb`, `pg_ctl`, `psql` dans le PATH), Rust 1.100.1 avec Clippy et rustfmt, et Node.js 22.23.4. Depuis la racine du dépôt, lancer

```bash
npm ci --prefix portable/team --ignore-scripts --no-audit
npm ci --prefix tests/studio --ignore-scripts --no-audit
npm ci --prefix tests/browser --ignore-scripts --no-audit
(cd tests/browser && ./node_modules/.bin/playwright install chromium)
bash collaboration/check.sh
```

Pour isoler le [banc de charge et de reprise](tests/README.md#charge-et-reprise), lancer `bash collaboration/check.sh --load` dans le même environnement. La commande complète l’exécute aussi en CI. Elle exige la convergence et la continuité du journal. Les latences sont indicatives et dépendent de la machine.

Le script compile le relais avec le [profil Cargo](https://doc.rust-lang.org/cargo/reference/profiles.html) `pilot` de [Cargo.toml](Cargo.toml), dérivé de `dev` avec optimisation de niveau 2. Les assertions de développement et les contrôles de débordement restent actifs. Les tests Rust gardent leur profil habituel. Les [connexions réutilisées](src/pool.rs) desservent aussi les parcours OIDC et les tests de reprise.

Pour tester [la concurrence sur une note](tests/README.md#concurrence-sur-une-note), lancer `bash collaboration/check.sh --notes` pour la version courte incluse en CI ou `bash collaboration/check.sh --notes-long` pour dix minutes réelles de coupure. Les six groupes partagent la même interruption.

Le [script](check.sh) ignore les variables PG héritées. Il crée sous `/tmp` un dossier privé 0700 et un cluster neuf, sans écoute TCP. Seul le socket Unix privé accepte les connexions locales de test sans mot de passe. La recette vérifie l’isolation et la durabilité, applique les [migrations](migrations/README.md), lance les [tests concurrents](tests/README.md), force un arrêt immédiat, puis vérifie la récupération WAL et une [signature du client portable](tests/wire/README.md). Elle [redémarre le cluster](tests/restart.mjs) entre deux lancements du relais HTTP. Des profils vierges vérifient les [instantanés Yjs](src/README.md#instantanés-yjs) des notes et des documents riches puis relisent les éditions suivantes. PostgreSQL garde le journal intégral et détermine quel instantané fait foi. Le [banc S3 local](src/README.md#stockage-objet-local) utilise des identifiants fictifs et teste aussi la lecture des anciens instantanés conservés en base. Ne fournir aucun secret réel. La recette ne contacte aucun service S3 externe et n’active aucun stockage dans le client distribué. Elle exerce enfin la [connexion OIDC sous Chromium](tests/README.md#connexion-oidc) sur la boucle locale. Elle arrête le serveur avant de supprimer le dossier temporaire. Une interruption non interceptable du script peut nécessiter de contrôler ce dossier manuellement. Les produits Cargo sous `target/` sont exclus de Git.

## Secours PostgreSQL et S3

Depuis la racine, après installation des dépendances, exécuter `bash collaboration/check.sh --recovery`. Cette recette Linux autonome crée deux clusters et deux fournisseurs S3 de test. Elle s’exécute aussi dans la validation complète. Elle efface les répertoires privés et les serveurs jetables à la fin. Elle ne prend en entrée aucune adresse de production ni aucun secret réel. Voir la [procédure et les mesures](tests/README.md#exercice-de-secours).

La sauvegarde chiffre les journaux, les références et les instantanés actifs. Elle ne contient aucun kit, aucune clé de déchiffrement des documents, aucune session ni invitation réutilisable. Garder les clés des clients sur leurs appareils. Le répertoire privé d’autorité contient les clés de sauvegarde et de signature ainsi que les reçus courants. Il doit rester séparé de l’archive et du relais. Dans la recette, ces emplacements sont distincts sur la même machine. Il ne s’agit pas de supports physiques indépendants.

L’exercice simule une bascule planifiée. Il exige un témoin signé sur la source gelée, une horloge fiable et une autorité indépendante à jour. Une sauvegarde ordinaire ne permet pas seule de rouvrir un service. Si le poste de confiance entier revient à une version antérieure, il ne peut pas le détecter localement. Une perte imprévue sans témoin final, la restauration chez un fournisseur S3 distant, le renouvellement de l’identité OIDC et la reprise d’un administrateur en production restent hors qualification.

## Reprendre le Drive sur un profil vierge

Depuis la racine, après installation des dépendances du pilote, lancer `bash collaboration/check.sh --drive-restore`. Cette démonstration prépare deux documents fictifs dans le Drive, retire Bob, renouvelle tous les kits puis arrête le Drive, le relais, PostgreSQL et le stockage d’origine. Elle supprime les dossiers sources des kits et des fichiers après sauvegarde, restaure sur deux nouveaux emplacements privés et ouvre la cible à la vérification. L’identité OIDC de laboratoire reste disponible indépendamment du relais. N’utiliser aucune donnée réelle.

1. Attendre le message **Drive fictif restauré** et ouvrir l’adresse affichée dans un nouveau profil. Dans **Équipe**, sélectionner `drive-v1.json` dans le dossier des kits restaurés. L’espace **Atelier des Alpes** est à l’époque 2. Bob n’est plus proposé.
2. Ouvrir **Planification**. Choisir le kit `alice.json` du document au chemin indiqué puis Alice chez le fournisseur fictif. Ouvrir la tâche **Planification 731** et sélectionner `linked.txt` dans les originaux privés affichés par le terminal. **Vérifier le fichier** confirme la correspondance exacte. La tâche contient l’empreinte chiffrée. Les octets sont conservés dans la sauvegarde du poste. Dans l’agenda d’avril 2032, contrôler les trois occurrences de **Planification 364**.
3. Ouvrir **Dossier PDF** avec le kit d’Alice propre à ce document. Choisir `original.pdf` dans le dossier des originaux. Le lecteur isolé retrouve la note **Annotation privée 862** uniquement pour cette révision. Conserver les deux fichiers sur le poste privé.
4. Fermer les onglets puis appuyer sur Entrée dans le terminal pour effacer les emplacements et arrêter la cible. Les cartes et les clés ne doivent jamais être envoyées à un tiers.

Le [contrôle automatisé](tests/README.md#restauration-du-poste-drive) s’exécute aussi via `bash collaboration/check.sh --drive-restore-test`. Le lanceur crée son propre jeu de données et ses archives éphémères. Il ne restaure aucun compte existant. Une bascule réelle exigerait des supports indépendants pour les archives, les clés privées et le témoin de droits.

## Espaces depuis le Drive

Après installation des dépendances ci-dessus, lancer `bash collaboration/check.sh --drive` sur un poste privé. Ce mode démarre un Drive avec stockage simulé, un relais et une base jetables sans les quatre documents préparés du mode éditeur.

1. Ouvrir l’adresse du Drive affichée, choisir Équipe puis sélectionner dans le dossier temporaire indiqué la carte `drive-v1.json` du premier compte ou `drive-v2.json` du second. Garder la carte privée. Elle autorise la gestion de son catalogue et en déchiffre les titres.
2. Nommer l’espace, choisir les membres fictifs et créer les documents. L’administrateur est inclus. Alice et Bob peuvent éditer si sélectionnés, le lecteur peut consulter. Limites de 12 espaces par compte et 64 documents par espace. Le propriétaire peut ensuite [modifier les membres](#modifier-les-membres-du-drive).
3. Ouvrir le document, sélectionner le kit du membre au chemin affiché sous le dossier temporaire et choisir son identité dans la fenêtre OIDC. Pour un autre profil, copier uniquement son kit par un canal privé et conserver les originaux en place. Verrouiller aussi chaque onglet Équipe ouvert, qui dispose de sa propre session.
4. Recharger le Drive et présenter la même carte pour retrouver les titres et documents. Entrée dans le terminal arrête le pilote et supprime le cluster et le dossier privé. Ce mode ne fournit aucune sauvegarde durable.

Le navigateur chiffre les libellés. Le poste Node de confiance détient les cartes et les kits en clair et communique avec Axum par une autorisation temporaire distincte. Le relais connaît les identifiants, rôles, clés publiques et tailles. Toute personne disposant des fichiers privés et du simulacre d’identité local peut en exercer les droits. Ce scénario ne doit utiliser aucune donnée réelle. La [recette automatisée](tests/README.md#drive-et-provisionnement) vérifie la reprise pendant la vie du banc.

### Classer et restaurer un document

Dans le panneau Équipe, saisir un nom puis choisir **Renommer**, ou indiquer un dossier et choisir **Déplacer**. Vider le dossier ramène le document à la racine du même espace. Le classement utilise un seul niveau. Les noms et dossiers sont chiffrés ensemble. Le relais connaît les numéros de révision et le passage en corbeille. Les opérations sur le catalogue n’écrivent pas dans le texte du document. Si une autre fenêtre a modifié la version affichée, actualiser et vérifier la nouvelle valeur avant de recommencer.

**Mettre à la corbeille** suspend la lecture et l’écriture côté relais. Les copies déjà reçues restent sur les appareils. **Afficher la corbeille** puis **Restaurer** crée une nouvelle époque pour tout l’espace. Remettre de nouveaux kits aux appareils encore autorisés. La restauration garde le journal et le classement. Une ancienne écriture signée reste refusée, même avec une nouvelle session.

En cas de saisie non publiée sur une note, conserver une copie privée avant de fermer la fenêtre. Pour une file locale déjà enregistrée, se reconnecter sur le même profil, avec le même appareil, la même origine et un kit à jour. Après vérification des droits, le bouton de téléchargement permet de récupérer l’ancienne saisie en clair sans l’envoyer au relais. Les données locales effacées ou non enregistrées ne sont pas récupérables par ce parcours. La sauvegarde serveur ne contient pas ces files.

La limite de douze époques réserve une restauration par document en corbeille et un retrait urgent par appareil actif hors administrateur. Une fois cette réserve atteinte, ces deux actions restent disponibles. Les nouveaux ajouts, changements de rôle et mises à la corbeille qui dépasseraient le plafond sont refusés.

### Modifier les membres du Drive

Dans **Équipe**, ouvrir l’espace. Choisir Alice, Bob ou le lecteur de test et un rôle de lecture, commentaire ou édition. Un ajout demande de confirmer le partage de **tout l’historique**, y compris les commentaires. Sans cet accord, créer plutôt un nouvel espace vierge. Retirer un membre le rend inéligible à un nouvel ajout dans cet espace. L’administrateur reste en place.

Chaque modification fait avancer l’époque de tout l’espace et ferme ses sessions côté relais. Les appareils encore autorisés doivent se reconnecter avec le kit du document indiqué par le panneau. À partir de la deuxième époque, le chemin est `<espace>/epoch-2/<document>/<appareil>.json`, en remplaçant 2 par l’époque actuelle. Distribuer séparément chaque kit sur le poste privé. Les anciens fichiers restent disponibles localement pour la reprise. Un retrait ne peut effacer les copies ni les clés déjà remises. Un appareil hors ligne ne reçoit plus les nouvelles clés, mais peut encore relire ses anciennes données.

Après un refus ou une interruption, actualiser le répertoire et vérifier l’époque et les rôles avant toute nouvelle demande. Une réponse perdue après validation peut laisser des kits en attente. La lecture du répertoire compare alors les clés publiques avec la préparation privée avant de terminer la remise. En cas de divergence, ne pas supprimer les fichiers pour forcer la régénération. La reprise requiert le même répertoire privé et la même base jetable. Limite du pilote de douze époques par espace. La carte de gestion authentifie le propriétaire auprès du poste de test. Le scénario ne comporte ni invitation externe ni vérification d’une identité réelle.

## Essayer l’éditeur

Après installation des dépendances ci-dessus, exécuter `bash collaboration/check.sh --editor` dans un terminal local. Le script affiche l’adresse de la page et le dossier temporaire des kits. Utiliser uniquement des profils de test jetables.

1. Dans un premier profil Chromium, ouvrir l’adresse indiquée, sélectionner le document 1 et charger `alice-1.json`. Cliquer sur le bouton de connexion puis choisir **alice** dans la fenêtre du fournisseur fictif.
2. Ouvrir la même adresse dans un second profil et répéter avec `bob-1.json` et **bob**. Choisir ensemble l’un des formats ci-dessous et modifier le contenu depuis les deux fenêtres. Pour vérifier la lecture seule, utiliser `reader-1.json` et **reader**.
3. Cliquer sur **Fermer la session** avant de changer de kit. Vérifier la confirmation de déconnexion distante. La reconnexion nécessite une nouvelle authentification. Pour arrêter les deux serveurs et supprimer le cluster et les kits, appuyer sur Entrée dans le terminal. Ne conserver aucune donnée utile dans cet essai.

Le [client Équipe](../portable/team/README.md) utilise ici Axum et PostgreSQL. Les kits contiennent les clés de test sans jeton de session. Ils restent hors des fichiers servis. La file locale peut garder des opérations chiffrées dans IndexedDB. Le cache de preuve accélérée est désactivé pour éviter de conserver une clé locale. Le parcours SQLite reste disponible séparément.

### Choisir le format

Chaque lancement manuel prépare quatre documents vierges dans l’espace `essai`. La première publication de chaque document en fixe le format. Tous les membres partagent les rôles de cet espace. Pour changer de document, fermer la session, choisir son numéro, ouvrir le kit correspondant et se reconnecter. Par exemple, Alice utilise `alice-1.json` pour le premier document, puis `doc-2-alice-1.json`, `doc-3-alice-1.json` et `doc-4-alice-1.json`. Le dernier nombre désigne l’époque. Les noms des fichiers ne servent pas de preuve d’accès.

Chaque appareil conserve son identité de signature des contributions. Chaque document possède des clés de chiffrement distinctes et une clé de connexion Ed25519 par appareil. Le serveur vérifie la preuve de connexion avec la clé publique enregistrée pour le document et lie la session à ce document. Il renvoie aussi le numéro enregistré en base. Les opérations hors ligne restent séparées par document et par époque dans le profil du navigateur. Attendre la confirmation locale avant de fermer la session. Une reconnexion au même document avec le kit approprié permet de reprendre la file tant que l’origine du pilote et l’époque sont inchangées.

- **Texte** — écrire directement dans la note.
- **Document riche** — cliquer sur **Créer un document riche sur cette note vierge**, ajouter un paragraphe puis le modifier à deux. Attendre la synchronisation et comparer les contenus.
- **Annotations PDF** — choisir **Partager des annotations PDF**, charger un fichier fictif local puis confirmer sa révision. Chaque profil doit ouvrir séparément le même fichier. Voir le [contrôle de révision](#annotations-pdf).
- **Projet** — ouvrir **Créer un projet partagé**, le nommer et confirmer. Créer une tâche attribuée à Alice avec une échéance. Dans son profil, retrouver la même tâche dans Mes tâches, le tableau et l’agenda. Essayer la discussion et créer un événement. En cas de conflit sur une fiche, vérifier les changements distants avant de reprendre la saisie.

Pour contrôler les droits ou retirer un appareil, utiliser le profil d’administration de l’espace `essai`. La session expire après cinq minutes quel que soit le format.

### Copier une note entre les espaces

Lancer séparément `node tests/browser/sync-lab.mjs` et `bash collaboration/check.sh --editor`. Conserver les deux origines locales distinctes et utiliser uniquement des données fictives.

1. Dans Notes, enregistrer la révision TXT, Markdown ou riche à partager. Choisir cette version publiée et télécharger le fichier `.guuu` avec un mot de passe de transfert distinct de celui de l’espace personnel.
2. Dans Équipe, sélectionner un document vierge, ouvrir le kit correspondant et se connecter comme éditeur ou administrateur. Vérifier la destination et l’aperçu privé avant de confirmer. La première publication réserve le document. Une autre publication ne peut pas le remplacer. La provenance déclarée identifie la version copiée, sans fournir d’accès au coffre.
3. Pour le retour, attendre la synchronisation, choisir un nouveau mot de passe de transfert et télécharger la copie chiffrée. Dans Notes, vérifier la copie avant de confirmer la création d’un document distinct. Réimporter le même fichier ne crée pas de doublon. Un nouvel export est une nouvelle copie.

Les fichiers transportent un état du contenu, sans historique, fils de discussion, droits ni clés de session. Le texte de travail utilise UTF-8 et des fins de ligne LF. Ce parcours ne conserve pas le BOM ni les séparateurs de ligne du fichier source. Voir les [limites du format riche](../portable/documents/README.md#transfert-riche-dans-les-deux-sens). Le fichier et son mot de passe permettent de lire la copie indépendamment de la session. Un retrait ne peut annuler un téléchargement antérieur.

### Annotations PDF

Utiliser un PDF de 8 Mio et 20 pages au maximum. Dans deux profils éditeurs, ajouter une note, surligner un rectangle et dessiner un trait. Vérifier leur apparition dans les deux fenêtres. Fermer la session, se reconnecter puis choisir une autre version du PDF. Le lecteur refuse de superposer les annotations si l’empreinte ou la géométrie des pages diffère. Verrouiller le lecteur et rouvrir l’original pour retrouver la couche partagée. Le profil lecteur peut la consulter sans écrire.

Le [lecteur isolé](src/README.md) charge sa logique et ses styles dans une seule iframe, sans requête de contenu. Le PDF reste sur chaque appareil. Le journal contient les données de référence et les annotations chiffrées, avec un maximum de 100 contributions. Le relais peut observer le rythme des échanges et la taille des messages. La copie annotée téléchargée est un PDF **en clair**, composé d’images de pages. Elle ne remplace pas l’original et ne conserve ni son texte sélectionnable ni ses signatures. Une fermeture de session ne supprime pas les fichiers déjà téléchargés.

### Invitation nominative

**Une invitation donne accès à l’historique complet des quatre documents.** Le laboratoire ne propose qu’un appareil invité fictif, `guest`, pré-enrôlé comme commentateur. Aucun courriel ne part. Le poste privé conserve les kits, hors des ressources web.

1. Dans un lancement neuf, se connecter avec `admin-1.json` et **admin**. Créer une invitation depuis la gestion des accès. Transmettre sa référence directement à l’appareil de test, sans la placer dans une URL. Conserver la référence pour pouvoir annuler avant acceptation. Elle expire après 15 minutes.
2. Dans un autre profil, utiliser le fichier d’identité `guest-identity.json` et la référence, accepter puis choisir **guest** auprès du fournisseur fictif. L’appareil prouve la possession de sa clé privée. Cette opération ne fournit ni jeton de lecture ni clé de contenu. Une référence ne peut servir qu’une fois.
3. Après acceptation, les sessions de l’espace sont invalidées. Sur le poste privé, suivre la [procédure de rotation](#retrait-et-rotation) avec le numéro de l’époque précédant l’acceptation. Dans cet exemple, lancer `node collaboration/tests/rotate.mjs DOSSIER_KITS 1`. Attendre la confirmation avant de remettre les nouveaux kits aux membres actifs.
4. Pour l’invité, utiliser `guest-2.json` ou `doc-2-guest-2.json` pour les deux premiers documents. Se reconnecter avec **guest** pour lire et commenter une note. La modification du texte et la gestion des accès restent interdites. Pour retirer cet appareil, utiliser un kit administrateur à jour et effectuer une nouvelle rotation. Le retrait ne peut effacer les versions déjà lues.

### Retrait et rotation

1. Garder le terminal du pilote ouvert. Dans un troisième profil, charger `admin-1.json`, choisir **admin** puis retirer **bob** et confirmer. Le retrait invalide les sessions des quatre documents et bloque les connexions pendant la rotation. Chacun conserve son journal.
2. Sur le poste de confiance, ouvrir un autre terminal à la racine du dépôt avec `psql` disponible. Remplacer `DOSSIER_KITS` par le chemin exact affiché au démarrage et lancer `node collaboration/tests/rotate.mjs DOSSIER_KITS 1`. Le nombre désigne l’époque **avant** le retrait. Le [programme de rotation](tests/rotate.mjs) contrôle le registre du cluster jetable. Il renouvelle les clés des canaux et les clés de connexion des quatre documents avant la reprise des accès. La clé de signature des contributions reste stable pour permettre la relecture. Ne jamais distribuer le répertoire complet.
3. Remettre séparément à chaque membre actif ses nouveaux kits. Pour le document 1, se reconnecter avec `alice-2.json` et `admin-2.json`. Pour le document 2, utiliser `doc-2-alice-2.json` et `doc-2-admin-2.json`. Vérifier les anciennes éditions puis une nouvelle modification. Aucun kit de deuxième époque ne doit exister pour Bob.

Le dossier privé conserve la génération préparée dans `.rotation-2`. En cas d’interruption avant la validation SQL, relancer la même commande. Elle vérifie les fichiers déjà publiés sans les écraser. Si la validation est déjà faite, toute nouvelle rotation avec le même numéro est refusée. En cas de résultat incertain, contrôler le registre avant toute remise. Les répertoires de travail interrompus sont supprimés avec le cluster. Le pilote démarre avec quatre membres et accepte au plus un invité supplémentaire. Un appareil retiré ne peut pas revenir par une nouvelle invitation.

Ce laboratoire utilise le même compte système pour plusieurs processus de confiance. Les clés ne transitent pas par l’API du relais. L’isolation du poste privé contre un processus local malveillant reste à établir. Un retrait ne rappelle ni les copies déjà déchiffrées ni les clés passées. Un navigateur hors ligne peut ignorer le retrait jusqu’au prochain contact. Conserver son profil pour préserver les opérations locales chiffrées. Elles ne donnent aucun droit de publication dans la nouvelle époque.

### Fermeture et reprise

Le verrouillage local masque la note sans attendre le serveur. Le relais invalide seulement le jeton présenté à `POST /logout`. Les autres connexions du même appareil restent autorisées. En cas de panne ou de fermeture de l’onglet sans confirmation, considérer que le jeton peut rester utilisable jusqu’à son échéance de cinq minutes. Le navigateur contrôle aussi cette échéance hors ligne et au réveil. Une page suspendue ne peut exécuter ses contrôles qu’à sa reprise.

Avant de quitter, attendre la confirmation de stockage local des modifications hors ligne. Seules les écritures confirmées sont garanties récupérables. Revenir sur la même origine et dans le même profil, sélectionner le même kit et se reconnecter avant l’arrêt du banc. Les opérations chiffrées en attente sont alors reprises. Les fichiers de kit et les copies déjà exportées restent sous le contrôle de leur détenteur.

## Authentification de laboratoire

La recette génère localement les identités de test et les clés du fournisseur. Le [relais](src/README.md#connexion-du-navigateur) exige une attestation MFA signée par ce fournisseur et une preuve distincte de possession de la clé de l’appareil. La session obtenue dure cinq minutes. Aucun mot de passe ni code OTP réel n’est demandé. Les facteurs sont simulés par le fournisseur. Le test ne qualifie donc ni une authentification humaine ni une infrastructure de production.

Utiliser uniquement un poste de test de confiance. Le transport HTTP sur `127.0.0.1` est réservé à cet essai. Les cookies ne sont pas isolés par port. Ne fournir aucune identité réelle et ne pas déployer ce banc. Le pilote ne gère ni découverte dynamique du fournisseur, ni renouvellement automatique des sessions.

## Contrat et limites

- La [bibliothèque](src/README.md) utilise tokio-postgres 0.7.19 verrouillé par Cargo.lock. Chaque requête verrouille une ligne d’espace avant de contrôler le membre et le document. Les espaces indépendants peuvent avancer en parallèle. Cette stratégie sérialise aussi les lectures d’un même espace.
- Les rôles actifs peuvent lire la génération courante, y compris les époques antérieures. Un lecteur ne publie rien. Un commentateur peut commenter une note sur `comment` ou une tâche en v9 sur `text`. Éditeur et administrateur peuvent aussi créer et modifier les documents. L’archivage et la réouverture des projets sont réservés aux administrateurs. L’administrateur peut révoquer un autre appareil à l’échelle de l’espace. Le retrait et le changement d’époque sont atomiques.
- Dans la bibliothèque interne, le curseur attendu facultatif concerne uniquement le canal demandé. En cas de perte d’accusé, renvoyer exactement la même opération dans son contexte signé. Après contrôle des droits, la séquence précédente est restituée avant comparaison du curseur. Les divergences sont refusées. Poursuivre la pagination jusqu’à une page vide, même si la page précédente était courte. Le plafond de 2 Mio porte sur les charges binaires, avant encodage Base64 et métadonnées.
- Le relais contrôle le jeton opaque en base et vérifie chaque publication avec [Ed25519 strict](https://docs.rs/ed25519-dalek/2.2.0/ed25519_dalek/struct.VerifyingKey.html#method.verify_strict), y compris les rejeux. La date d’expiration est revérifiée avec [l’heure courante PostgreSQL](https://www.postgresql.org/docs/18/functions-datetime.html) après les attentes sur verrous. Seul le banc local émet les sessions de test. Le poste local simule le provisionnement et la rotation. La distribution aux appareils et la séparation physique des autorités restent à qualifier. Ne jamais remettre de connexion SQL aux clients. Les tests ne qualifient ni un fournisseur OIDC externe, ni la réplication, ni la restauration après perte du serveur. Le relais contrôle les transitions du journal. Le client valide les contenus après déchiffrement. Le PDF original reste local.

La recette locale utilise PostgreSQL 18.3. Voir les références PostgreSQL 18 sur les [verrous de lignes](https://www.postgresql.org/docs/18/explicit-locking.html), la [durabilité des confirmations](https://www.postgresql.org/docs/18/runtime-config-wal.html) et les [sockets Unix](https://www.postgresql.org/docs/18/runtime-config-connection.html). Le [job Linux](../.github/workflows/ci.yml) compile les sources 18.3 vérifiées par SHA-256 sur un runner éphémère.

### Avertissement de maintenance

L’audit du verrou signale [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html) pour `chrono 0.4.46`, dépendance indirecte de `openidconnect 4.1.1` et de `oauth2 5.1.0`. Aucune version corrigée n’est indiquée. La chaîne se vérifie avec `cargo tree --manifest-path collaboration/Cargo.toml --locked -i chrono`. Conserver l’audit sans exclusion. Avant toute activation hors laboratoire, passer à une chaîne maintenue et requalifier les contrôles temporels, les refus d’authentification et la recette complète.
