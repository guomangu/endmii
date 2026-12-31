# Documents personnels · TXT, Markdown et documents riches

Depuis la racine du projet, lancer `python3 -m http.server 8765 --bind 127.0.0.1 --directory portable` puis ouvrir [Mes documents](http://127.0.0.1:8765/documents/). Réserver cette origine à un profil de navigateur de test. Garder le même hôte et le même port pour retrouver les données. Arrêter le serveur avec Ctrl+C. Cette page autonome reste hors du ZIP Web RC58 et sans accès au Drive.

1. Créer un profil avec un mot de passe de test de 12 caractères ou plus. Importer une copie fictive TXT ou MD en UTF-8 (2 Mio maximum). Markdown est édité comme texte brut. [text.js](text.js) conserve le BOM et les séparateurs existants. Une nouvelle ligne adopte le premier séparateur rencontré ou LF par défaut.
2. Modifier le texte et attendre la confirmation du brouillon avant de fermer. Ouvrir à nouveau le profil, sélectionner le document et enregistrer une version. Restaurer une version ajoute une révision. L’export texte crée une copie en clair à protéger.
3. Pour transférer les versions, télécharger une archive avec un mot de passe distinct et la restaurer dans un profil vierge, par exemple dans un autre navigateur. Les brouillons sont exclus. Enregistrer une version avant la sauvegarde. Sans les mots de passe, aucune récupération n’est prévue.

[editor.js](editor.js) pilote la page locale. [local.js](local.js) sépare les objets et brouillons chiffrés dans IndexedDB, base `guuu-documents-local-v1`. Toute suppression des données de l’origine efface ce profil. Une transaction échouée ou une fermeture avant confirmation peut perdre la dernière saisie. [archive.js](archive.js) valide l’inventaire, les parents et l’intégrité avant de rechiffrer les versions pour la destination. L’installation est atomique. L’archive v1 est traitée en mémoire et limitée à 128 Mio, 8 Mio d’inventaire et 4 096 révisions.

Depuis la racine, lancer `node --test tests/cloud-{documents,text}.mjs` puis [le test Chromium](../../tests/browser/README.md). Les essais automatisés utilisent des profils éphémères.

## Couche PDF du studio

Le [module de sauvegarde des annotations](pdf-annotations.js) fournit au [studio isolé](../../tests/studio/README.md#pdf) la lecture et l’écriture chiffrées d’un fichier de notes séparé du PDF. Les coordonnées des commentaires, surlignages et tracés utilisent les limites des pages de l’original. Le format v2 conserve la lecture des fichiers de notes v1. Aucun rendu PDF, envoi réseau ou rattachement automatique aux notes synchronisées dans ce module.

## Documents riches

Dans Documents local ou dans les [notes synchronisées](#comparer-deux-versions-dans-le-navigateur), choisir **Nouveau document riche**. Ajouter des titres, paragraphes, listes ou tableaux. Les commentaires sont attachés aux blocs par identifiant. Supprimer un bloc détache ses commentaires. Le [composant visuel](rich-editor.js) traite la saisie comme du texte, sans exécuter le balisage. Attendre la confirmation du brouillon chiffré puis enregistrer une version pour la publier ou l’archiver.

Les deux éditeurs utilisent le [modèle versionné](rich.js) et lisent aussi les documents v1 du studio. Le JSON UTF-8 de 2 Mio maximum contient le titre, les blocs et leurs commentaires, y compris les discussions détachées. **L’export JSON est en clair.** Importer un fichier `.guuu.json` ou le `document.json` issu du studio dans Documents local pour en éditer une copie. Le HTML de lecture est également en clair et exclut les commentaires. Les transferts du Drive restent réservés aux TXT et MD. Pour la coédition, [copier un document compatible vers Équipe](#transfert-riche-dans-les-deux-sens). Les documents Word ne sont pas pris en charge.

Pour tester un conflit, modifier la même version dans deux profils synchronisés. Publier le premier puis le second. Comparer les deux contenus structurés avant de choisir la résolution ou de conserver les deux. Pour la reprise, télécharger l’archive des versions avec un secret distinct, ouvrir Documents local dans un profil vierge et restaurer l’archive. Sélectionner le document, vérifier son historique et ses commentaires, modifier un bloc puis enregistrer une nouvelle version. Les brouillons locaux ne font pas partie de l’archive.

Vérifier le modèle et le parcours avec `node --test tests/cloud-rich.mjs tests/studio/rich.test.mjs` et `node tests/browser/cloud-rich.mjs`.

### Liens et images

Dans un document riche, ajouter un lien HTTPS avec son libellé ou choisir une image locale et saisir un texte alternatif. Vérifier l’aperçu avant de confirmer. Le premier ajout de ce type passe le document en v2. Les anciennes révisions v1 restent disponibles. Le studio historique refuse la v2 sans remplacer sa copie en mémoire.

L’éditeur ne contacte pas les sites liés. Vérifier l’adresse complète dans la demande de confirmation avant de quitter le document. Un lien HTTPS peut mener vers un site malveillant. Le HTML exporté présente les adresses comme texte inerte, sans commentaires. Il contient les images incorporées. Protéger tous les exports en clair.

Le [traitement local](rich-image.js) accepte les PNG et JPEG de 2 Mio maximum, dans la limite de 2 048 pixels par côté et de 2 millions de pixels. Chaque image est réencodée en PNG sans métadonnées source. Le PNG interne est limité à 1 Mio, avec au plus huit images. Le plafond global reste **2 Mio pour le JSON complet**, encodage base64 inclus. Une image peut donc être refusée après conversion. Réduire ses dimensions avant de réessayer. Les images restent dans les versions chiffrées et dans l’archive. Elles ne disposent pas d’une adresse de téléchargement publique.

## Répertoire Équipe du Drive fictif

Le [client Drive](../app.js) appelle [mountTeam](drive-panel.js) après contrôle de la session synthétique et retire le bouton et la fenêtre au verrouillage ou au changement de compte. Le module reçoit la version du compte et une fonction de contrôle, sans accès à la session.

Dans la [recette locale Axum](../../collaboration/README.md#espaces-depuis-le-drive), ouvrir **Équipe** puis choisir le fichier d’accès du Drive actif, `drive-v1.json` ou `drive-v2.json`. Le [panneau](drive-team.js) utilise son ticket pour accéder au poste de confiance. La clé du fichier chiffre et déchiffre les noms dans le navigateur. Le contexte lie chaque nom au Drive, à l’espace, aux membres et, pour un document, à son identifiant. Les identifiants opaques, les membres et le nombre de documents restent visibles au relais.

Créer un espace et choisir ses membres avant d’ajouter des documents vierges. Dans **Gérer les accès**, choisir un appareil et son rôle. Pour un ajout, autoriser explicitement la lecture de tout l’historique. Après confirmation, remettre les nouveaux kits aux membres actifs. Les retraits sont définitifs pour cet espace et les copies antérieures restent lisibles. La limite est de douze époques. Les noms restent liés aux membres initiaux pour que les changements de droits ne les rendent pas illisibles.

Dans le catalogue v2, **Renommer** et **Déplacer** changent chacun un champ du document. Un dossier est un nom de classement sur un seul niveau. Vider le champ pour revenir à la racine. Le navigateur chiffre les deux champs ensemble et trie les documents par dossier puis par nom. Le libellé chiffré initial reste intact. En cas de conflit, actualiser et vérifier la nouvelle version avant de recommencer.

**Mettre à la corbeille** suspend l’accès sans supprimer le journal. Dans **Afficher la corbeille**, **Restaurer** renouvelle les kits de tout l’espace. Chaque document en corbeille et chaque membre actif hors administration réservent une des douze époques pour une restauration ou un retrait. Un ajout demande deux places libres. À la limite, les retraits et restaurations restent possibles. Distribuer les nouveaux kits hors bande, y compris pour les autres documents. Les anciens clients doivent être mis à jour.

**Ouvrir** lance [Équipe](../team/README.md) dans un autre onglet. Demander au poste de confiance le kit du document pour son appareil. **Verrouiller le répertoire** efface les noms du panneau et interrompt ses requêtes. Fermer séparément les sessions Équipe ouvertes. Réserver ce mode aux données fictives.

## Copie depuis le Drive fictif

Le [laboratoire](../../tests/browser/README.md#drive-fictif) ouvre deux Drives fictifs v1 et v2. Lancer `node tests/browser/drive-lab.mjs` et ouvrir l’adresse locale affichée, terminée par `/drive-lab.html`. Cette page charge la simulation qui appelle `installDriveLab()` dans [app.js](../app.js). Le client vérifie l’origine, le chemin et la présence du script de laboratoire avant de charger les modules documentaires. Un paramètre d’URL ne suffit pas. Les modules optionnels et la simulation restent absents du ZIP RC58. Dans **Fichiers**, choisir **Éditer une copie** sur **Essai.md** ou **Note.txt**. [drive-panel.js](drive-panel.js) demande un mot de passe de test distinct de 12 caractères minimum. Ne saisir aucun secret réel. Seul un propriétaire de test déverrouillé peut ouvrir une copie TXT ou MD UTF-8 de 2 Mio maximum.

[drive-copy.js](drive-copy.js) importe une version indépendante. Modifier le texte, enregistrer une version puis restaurer une version précédente. **Exporter une copie dans le Drive** crée un fichier distinct dans le dossier source du Drive simulé. L’original reste intact. Aucun envoi externe.

Pour conserver **toutes les copies de la partition active et leurs révisions**, enregistrer chaque brouillon puis choisir un mot de passe d’archive distinct du profil local (12 caractères minimum). Cliquer sur **Télécharger l’archive**. Un brouillon dans une autre copie bloque aussi la sauvegarde. Le fichier `copies-drive.guuu` exclut les autres comptes, les fichiers Drive non importés et les identifiants de connexion.

Après arrêt du Drive, lancer Documents comme indiqué en haut de page. Créer un profil vierge avec un mot de passe différent de celui de l’archive. Déplier **Archive chiffrée**, saisir le mot de passe de sauvegarde et sélectionner le fichier. Vérifier les titres et versions avant d’effacer les données du navigateur.

Pour conserver le texte avant rechargement ou changement de mot de passe Drive, fermer le panneau après export et cliquer sur **Télécharger** sur la ligne du nouveau fichier `Copie-…`. Ce fichier en clair exclut l’historique. Le protéger et vérifier son contenu.

Les versions et brouillons chiffrés dans IndexedDB sont séparés par version du coffre, identifiant de session du coffre, identifiant de connexion et empreinte de l’enveloppe. Une rotation de l’enveloppe change cette partition, sans migration automatique. Pour tester la reprise, verrouiller puis utiliser **Rouvrir v1** ou **Rouvrir v2** dans la même page avec le même mot de passe de copie. Recharger recrée les comptes et les Drives en mémoire. Le contenu non téléchargé, y compris les exports dans ces Drives, devient alors inaccessible même si les données chiffrées subsistent dans IndexedDB.

## Transférer une version du Drive vers les notes

Utiliser uniquement les profils fictifs. Lancer le [Drive local](#copie-depuis-le-drive-fictif) et [Notes](#comparer-deux-versions-dans-le-navigateur) dans deux terminaux. Choisir le mode persistant pour retrouver les notes après un redémarrage.

1. Dans la copie Drive, enregistrer le brouillon, sélectionner la version voulue dans l’historique et cliquer sur **Télécharger la version sélectionnée** avec une phrase secrète dédiée d’au moins 12 caractères. Conserver le fichier et le secret séparément. Le secret doit différer de celui du profil local.
2. Déverrouiller Notes. Choisir le fichier de transfert et saisir son secret. Vérifier le nom, la révision et le texte avant de confirmer la création. Une annulation laisse les notes intactes.
3. Dans un autre profil, ouvrir le même espace avec son mot de passe puis vérifier la note. Pour poursuivre vers Équipe, utiliser le [second transfert](#copier-une-note-vers-une-équipe), avec un autre secret et une nouvelle confirmation.

Le [fichier de transfert](drive-transfer.js) contient les octets d’une seule révision confirmée, son nom, son format et son identifiant opaque. Il exclut le brouillon, les versions antérieures, le dossier et les clés du Drive. Toute personne détenant le fichier et son secret peut le lire hors ligne. La copie synchronisée conserve le BOM UTF-8 et les fins de ligne TXT ou Markdown, jusqu’à 2 Mio. L’aperçu normalise les retours à la ligne. La copie ultérieure vers Équipe suit ses propres limites de texte.

Si la connexion est interrompue, rouvrir le même espace et recommencer avec la même version. La publication conditionnelle reprend les objets complets et refuse tout écrasement. Une même révision ne crée qu’une note par espace, même si elle est exportée de nouveau. Une autre révision peut créer une note distincte de même nom. Une note supprimée n’est pas réactivée. Si deux profils confirment la même révision simultanément et qu’un accusé se perd, chacun peut annoncer la création de la même note. Actualiser la liste pour vérifier le résultat.

Les identifiants de destination dépendent de l’espace et de la révision opaque. Le nom et le contenu ne servent pas d’identifiant. Avant publication du manifeste, un bloc isolé permet de comparer les octets uniquement. Pour une reprise fidèle, conserver le fichier de transfert initial.

## Adaptateur de versions

[documents.js](documents.js) expose `openDocuments({key,space,store})` pour les tests du pilote. Le stockage injecté doit déclarer `simulated` et `qualified` vrais. Aucune connexion au Drive ni à S3. Fournir une clé AES-GCM du profil de test et un identifiant d’espace opaque stable. Verrouiller chaque session avec `lock()` avant de changer de profil.

- `create({name,folder,format,bytes})` importe une copie indépendante. [document-objects.js](document-objects.js) conserve chaque révision en blocs chiffrés de 4 Mio puis écrit son manifeste. Limite de 64 Mio par révision, chargée en mémoire.
- `update(id,parent,changes)`, `remove(id,parent)` et `restore(id,parent,revision)` publient une nouvelle version via [document-heads.js](document-heads.js). Seule la tête confirmée sous `documents/v1/<espace>/<id>/head` fait foi. Une suppression conserve un marqueur et l’historique.
- Sur `conflict`, comparer `read(id,revision)` et `read(id)` avant une résolution explicite à partir du nouveau parent. `unpublished(id)` retrouve les révisions hors historique, y compris les écritures interrompues. Ne jamais les purger automatiquement. `list()` reconstruit les têtes par pagination, `history(id)` suit les parents et `exportBytes(id,revision)` renvoie une copie.
- Les méthodes de stockage attendues sont `get(path)`, `put(path,bytes,{create:true})` ou `put(path,bytes,{match:etag})` et `list(prefix,cursor)`. Voir le [simulateur et les tests](../../tests/cloud-documents.mjs). L’énumération et l’historique relisent les révisions nécessaires. Le stockage simulé sans IndexedDB ne conserve aucun brouillon après fermeture.

Depuis la racine, lancer `node --test tests/cloud-documents.mjs`. L’interface publique reste inchangée.

## Synchronisation S3 simulée

[s3-store.js](s3-store.js) expose `qualifyDocumentStore({config,prefix,space,signal})` pour le [test à deux profils](../../tests/browser/README.md#synchronisation-documentaire). Fournir uniquement les identifiants fictifs du test, l’origine logique `https://docs.s3.example.invalid`, un préfixe de coffre v1 ou v2 et un espace de 64 chiffres hexadécimaux minuscules. Passer le stockage renvoyé à `openDocuments` avec la même clé AES-GCM et le même espace sur les deux profils. À la fermeture, annuler le signal puis verrouiller la session.

Sous `documents/v1/<espace>/`, chaque connexion écrit une sonde aléatoire sans contenu utilisateur dans `probes/`. Elle exige le refus 412 des doublons et des remplacements périmés, puis contrôle le contenu et les ETag visibles après relecture. Les sondes disparaissent avec le fournisseur en mémoire. Une qualification ponctuelle ne garantit pas le comportement futur. Les blocs et manifestes sont créés sans remplacement. Seule une tête existante accepte une mise à jour avec son ETag fort. Une réponse perdue déclenche une relecture de la tête. En cas de conflit, retrouver la branche par `unpublished(id)` et la lire avant toute résolution.

La méthode dédiée `S3.putDocument` de [s3.js](../s3.js) interdit les autres destinations. Le remplacement de l’enveloppe reste réservé à `putIfMatch`. Le test distribue une clé éphémère aux profils. La gestion des clés, les politiques IAM, un service S3 réel et l’activation dans le client restent hors de cet essai.

## Comparer deux versions dans le navigateur

Depuis la racine, exécuter `node tests/browser/sync-lab.mjs` et ouvrir l’adresse affichée dans deux fenêtres, par exemple une normale et une privée. Utiliser exclusivement du texte fictif. Le premier profil crée l’espace avec un mot de passe de test d’au moins 12 caractères. Saisir ce même mot de passe dans le second. [Le client](sync-client.js) utilise les fonctions de création et d’ouverture d’enveloppe de GUUU. Aucun compte Drive ni profil Documents existant n’est nécessaire.

1. Dans la première fenêtre, créer une note. Dans la seconde, cliquer sur **Actualiser** puis ouvrir la note.
2. Modifier la note et enregistrer une version dans chaque fenêtre sans actualiser entre les deux écritures. La première version publiée reste courante. La seconde apparaît face au texte du serveur.
3. Pour créer une copie indépendante, choisir **Garder les deux notes**. Pour intégrer des modifications, ajuster **Votre texte** et choisir **Publier sur la version comparée**. Si la tête a changé, comparer à nouveau. La branche antérieure reste accessible depuis **Historique et branches** puis **Comparer**.
4. Utiliser **Télécharger mon texte** pour conserver une copie en clair du texte affiché, sans historique. Protéger cette copie. Avant fermeture ou verrouillage, attendre **Brouillon enregistré sur cet appareil** ou télécharger la saisie si le stockage échoue.

[La page](sync.html) et [ses actions](sync.js) ne sont servies ensemble que par le [lanceur du laboratoire](../../tests/browser/sync-lab.mjs). Par défaut, le serveur garde en mémoire l’enveloppe et les objets chiffrés jusqu’à Ctrl+C. Les fenêtres partagent une clé et les mêmes droits. Il n’existe ni récupération du mot de passe, ni authentification individuelle. Ce parcours est distinct du pilote de copies Drive.


### Brouillons hors ligne

Une fois la note ouverte, couper le réseau puis modifier son texte. [Le stockage local](sync-drafts.js) confirme le brouillon après validation de la transaction IndexedDB. Le texte, le nom et la révision de départ sont chiffrés avec la clé de l’espace. Limite de 2 Mio par note. Le profil conserve un brouillon par note et un emplacement pour une nouvelle note. Une écriture provenant d’un onglet périmé échoue, même après effacement du brouillon. En cas d’erreur ou de quota dépassé, télécharger le texte avant de quitter.

Après reconnexion au **même serveur actif ou repris**, ouvrir la même adresse dans le même profil et saisir le mot de passe. Une note non publiée réapparaît directement. Pour une note existante, la sélectionner dans la liste. Si une autre personne a publié une version entre-temps, comparer les textes avant de choisir. Le brouillon reste local jusqu’à une publication explicite. Aucune transmission automatique à la reconnexion.

Le lancement à froid et le déverrouillage exigent une connexion. Le verrouillage efface la vue, pas les brouillons confirmés. En mode éphémère, l’arrêt du serveur supprime l’enveloppe et rend les brouillons inaccessibles, même si les données chiffrées restent sur disque. Exporter les textes à conserver avant Ctrl+C.

### Reprendre le serveur après arrêt

Le mode persistant est facultatif. Sur Linux, réserver deux ports consécutifs libres et un **nouveau** dossier hors dépôt, sous un parent personnel accessible en écriture. Depuis la racine, avec Node 22.23.4, exécuter une fois la commande suivante.

```bash
node tests/browser/sync-lab.mjs --init "$HOME/guuu-essai-notes" 18765
```

Ouvrir l’adresse affichée, créer un espace de test puis enregistrer une version. Le navigateur chiffre les notes et leur historique avant envoi. Le [stockage SQLite](../../tests/browser/sync-store.mjs) conserve l’enveloppe et les objets chiffrés. Les identifiants opaques, chemins, tailles, empreintes et ports restent visibles. Les sondes de qualification restent en mémoire. Le brouillon demeure exclusivement dans le profil de navigateur. Après Ctrl+C ou une interruption du processus, relancer avec le **même** dossier.

```bash
node tests/browser/sync-lab.mjs --resume "$HOME/guuu-essai-notes"
```

Retrouver le même profil, l’adresse exacte et le mot de passe de test. Le premier port sert la page et le suivant le fournisseur local. Sans les deux ports disponibles, libérer les ports avant de reprendre. En cas de refus, vérifier le chemin absolu, le propriétaire, les droits privés et l’absence d’une autre instance. Si l’état est dégradé, conserver le dossier intact et repartir d’une sauvegarde vérifiée. Éviter toute réinitialisation. Le contrôle d’intégrité détecte les altérations accidentelles. Il ne détecte pas le retour à une ancienne base complète ou la falsification avec recalcul des empreintes. Cette persistance de laboratoire ne remplace pas une sauvegarde indépendante et ne résiste pas à un poste compromis.

### Sauvegarder les notes synchronisées

Depuis la page de synchronisation ouverte, terminer chaque brouillon du profil en enregistrant une version ou en conservant une copie indépendante. Les brouillons du profil bloquent la sauvegarde, même sur une autre note. Les saisies locales des autres profils sont exclues. Les publier auparavant depuis leur appareil si elles doivent figurer dans l’archive.

1. Choisir un mot de passe de sauvegarde différent de celui de l’espace, d’au moins 12 caractères. Cliquer sur **Télécharger l’archive**. Conserver `notes.guuu` et son mot de passe séparément.
2. [La sauvegarde](sync-archive.js) rassemble les notes synchronisées, leurs révisions et les branches complètes dans le format chiffré de Documents. Limites de 128 Mio et 4 096 révisions. Elle relit les objets et compare les ETag, les octets et les inventaires. Si une modification est détectée, attendre la fin des écritures puis recommencer. Les contrôles de brouillons encadrent cette opération. Aucune transaction ne couvre simultanément le serveur et les navigateurs.
3. Après arrêt du serveur, ouvrir [Documents autonome](#documents-locaux--txt-et-markdown) dans un profil vierge, avec un nouveau mot de passe de profil. Déplier **Archive chiffrée**, saisir le mot de passe de sauvegarde et sélectionner `notes.guuu`. Vérifier la liste et les versions.
4. Ouvrir la note, choisir **Branche** dans **Historique** puis **Restaurer cette version**. La restauration ajoute une version. Utiliser **Exporter le texte** pour récupérer la branche en clair. Conserver la source tant que le contenu n’a pas été vérifié.

Si une interruption laisse des blocs sans manifeste, la sauvegarde les laisse sur le serveur et n’inclut pas ces fragments. Les noms de ces blocs restent dans la comparaison des inventaires, limitée à 73 728 chemins. Les branches complètes d’une note avec tête sont incluses. Si une note possède un manifeste complet sans aucune tête ou si un bloc référencé manque, le format v1 refuse la sauvegarde. Conserver la source et rétablir la publication ou le bloc manquant avant de réessayer.

## Copier une note vers une équipe

Dans le laboratoire de synchronisation, publier le brouillon puis choisir une révision publiée dans l’historique. Saisir un mot de passe distinct de celui du profil, de 12 caractères minimum, et télécharger `copie-equipe.guuu`. Transmettre séparément le fichier et le mot de passe au [pilote équipe](../../tests/team/README.md#initialiser-une-note-vierge). Les deux pilotes peuvent fonctionner successivement.

[Le transfert](team-transfer.js) chiffre sous une clé indépendante le nom, le format TXT ou Markdown, la révision et son texte UTF-8 normalisé en LF sans BOM. Limites de 64 000 unités UTF-16 et 512 Kio par fichier. La source reste intacte. Aucune clé du profil, aucun historique, brouillon ou contenu de branche ne suit la copie. Pour préserver les octets d’origine, utiliser la sauvegarde documentaire.

### Retour d’une note TXT ou Markdown

Dans [Équipe sous Axum](../../collaboration/README.md#essayer-léditeur), sélectionner le bon document et attendre la synchronisation. Avec un rôle éditeur ou administrateur, exporter une copie chiffrée sous un secret de transfert distinct de celui des Notes. Dans « Importer un document d’équipe », choisir ce fichier `.guuu`, contrôler le format et le texte puis confirmer. Le mot de passe du profil personnel est refusé pour les retours texte et riches.

La nouvelle note `Copie équipe.txt` ou `Copie équipe.md` contient uniquement le texte partagé, en UTF-8 avec fins de ligne LF. Le fichier chiffré contient aussi un identifiant aléatoire de copie et le format. Aucun kit, droit, commentaire ou historique ne suit. La direction et la provenance Équipe distinguent ces imports de ceux du Drive. Reprendre avec le même fichier après une interruption. Un nouvel export crée une autre copie. Ces transferts de fichiers fonctionnent entre deux origines locales indépendantes.

### Transfert riche dans les deux sens

Depuis une révision publiée dans les notes synchronisées, utiliser le même parcours d’export. La copie contient le titre et les blocs dans leur ordre. Un éditeur ou administrateur ouvre le fichier dans une équipe vierge et vérifie l’aperçu avant confirmation. La création est atomique. En cas de réponse perdue, rouvrir le kit pour vérifier la création avant de réessayer.

Le document doit contenir de 1 à 128 blocs, pour 64 000 unités UTF-16 cumulées hors titre. Les titres, paragraphes, listes de trois éléments et tableaux de deux lignes et deux colonnes sont acceptés. Chaque élément de liste et chaque cellule sont limités à 4 096 unités. Les identifiants internes de bloc non compatibles sont réattribués. Les autres dimensions, images, liens et commentaires, même détachés, empêchent la copie. Le fichier chiffré doit tenir dans 512 Kio. Conserver la version originale.

Pour le retour, avec un rôle éditeur ou administrateur, attendre la synchronisation dans Équipe, choisir un mot de passe indépendant et exporter la copie chiffrée. Dans les notes synchronisées, ouvrir le fichier, vérifier l’aperçu et confirmer. Un document créé directement en équipe reçoit le titre `Document`. Une nouvelle copie apparaît sous le nom `Copie équipe.guuu.json`. Rejouer le même fichier après une interruption ne remplace aucune modification. Un nouvel export est une nouvelle copie indépendante. Les versions et les droits ne sont pas transférés. Les deux espaces restent indépendants après la copie.

La [navigation locale entre Documents et Équipe](../team/README.md) exige l’option `--team` et verrouille chaque session avant de changer d’espace.

Pour conserver les deux espaces sur la même origine, suivre la [recette de reprise combinée](../team/README.md#reprendre-les-deux-espaces). Le mode `--init PERSONAL PORT --team TEAMDIR /abs/relay.json` exige un relais sélectif et des chemins absolus séparés, non imbriqués. Arrêter le serveur avant une rotation ou une sauvegarde du relais. Relancer avec `--resume PERSONAL --team TEAMDIR`. Si une alerte indique que l’équipe est indisponible, vérifier le relais avant de relancer, sans réinitialiser les espaces. La commande `node tests/browser/sync-lab.mjs --resume PERSONAL` reste autonome et ne dépend pas de l’équipe.

Pour un espace personnel existant sans liaison, [rattacher un relais sélectif](../team/README.md#rattacher-une-équipe-existante) avec les deux serveurs arrêtés. Après confirmation du document et de l’empreinte de la clé publique depuis le kit administrateur, utiliser `node tests/browser/sync-lab.mjs --attach PERSONAL TEAMDIR DOC:EMPREINTE`, puis `node tests/browser/sync-lab.mjs --resume PERSONAL --team TEAMDIR`. Une file d’équipe non synchronisée reste liée à son ancien port.

### Révision liée à un projet

Le [parcours depuis une tâche](../team/README.md#note-liée-à-une-tâche) est réservé au laboratoire synchronisé avec Équipe. [task-link.js](task-link.js) valide les identifiants et assure le passage local entre pages sans paramètre d’URL. L’ouverture redemande le mot de passe et contrôle l’espace, l’état du document et son historique publié. La lecture dédiée exclut les brouillons, y compris lorsque la révision liée a été remplacée par une version plus récente.
