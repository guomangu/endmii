# Documents locaux · TXT et Markdown

Depuis la racine du projet, lancer `python3 -m http.server 8765 --bind 127.0.0.1 --directory portable` puis ouvrir [Mes documents](http://127.0.0.1:8765/documents/). Réserver cette origine à un profil de navigateur de test. Garder le même hôte et le même port pour retrouver les données. Arrêter le serveur avec Ctrl+C. Le pilote reste hors du ZIP Web RC58 et sans accès au Drive.

1. Créer un profil avec un mot de passe de test de 12 caractères ou plus. Importer une copie fictive TXT ou MD en UTF-8 (2 Mio maximum). Markdown est édité comme texte brut. [text.js](text.js) conserve le BOM et les séparateurs existants. Une nouvelle ligne adopte le premier séparateur rencontré ou LF par défaut.
2. Modifier le texte et attendre la confirmation du brouillon avant de fermer. Ouvrir à nouveau le profil, sélectionner le document et enregistrer une version. Restaurer une version ajoute une révision. L’export texte crée une copie en clair à protéger.
3. Pour transférer les versions, télécharger une archive avec un mot de passe distinct et la restaurer dans un profil vierge, par exemple dans un autre navigateur. Les brouillons sont exclus. Enregistrer une version avant la sauvegarde. Sans les mots de passe, aucune récupération n’est prévue.

[editor.js](editor.js) pilote la page locale. [local.js](local.js) sépare les objets et brouillons chiffrés dans IndexedDB, base `guuu-documents-local-v1`. Toute suppression des données de l’origine efface ce profil. Une transaction échouée ou une fermeture avant confirmation peut perdre la dernière saisie. [archive.js](archive.js) valide l’inventaire, les parents et l’intégrité avant de rechiffrer les versions pour la destination. L’installation est atomique. L’archive v1 est traitée en mémoire et limitée à 128 Mio, 8 Mio d’inventaire et 4 096 révisions.

Depuis la racine, lancer `node --test tests/cloud-{documents,text}.mjs` puis [le test Chromium](../../tests/browser/README.md). Les essais automatisés utilisent des profils éphémères.

## Adaptateur de versions

[documents.js](documents.js) expose `openDocuments({key,space,store})` pour les tests du pilote. Le stockage injecté doit déclarer `simulated` et `qualified` vrais. Aucune connexion au Drive ni à S3. Fournir une clé AES-GCM du profil de test et un identifiant d’espace opaque stable. Verrouiller chaque session avec `lock()` avant de changer de profil.

- `create({name,folder,format,bytes})` importe une copie indépendante. [document-objects.js](document-objects.js) conserve chaque révision en blocs chiffrés de 4 Mio puis écrit son manifeste. Limite de 64 Mio par révision, chargée en mémoire.
- `update(id,parent,changes)`, `remove(id,parent)` et `restore(id,parent,revision)` publient une nouvelle version via [document-heads.js](document-heads.js). Seule la tête confirmée sous `documents/v1/<espace>/<id>/head` fait foi. Une suppression conserve un marqueur et l’historique.
- Sur `conflict`, comparer `read(id,revision)` et `read(id)` avant une résolution explicite à partir du nouveau parent. `unpublished(id)` retrouve les révisions hors historique, y compris les écritures interrompues. Ne jamais les purger automatiquement. `list()` reconstruit les têtes par pagination, `history(id)` suit les parents et `exportBytes(id,revision)` renvoie une copie.
- Les méthodes de stockage attendues sont `get(path)`, `put(path,bytes,{create:true})` ou `put(path,bytes,{match:etag})` et `list(prefix,cursor)`. Voir le [simulateur et les tests](../../tests/cloud-documents.mjs). L’énumération et l’historique relisent les révisions nécessaires. Le stockage simulé sans IndexedDB ne conserve aucun brouillon après fermeture.

Depuis la racine, lancer `node --test tests/cloud-documents.mjs`. L’interface publique reste inchangée.
