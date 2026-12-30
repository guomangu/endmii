# Versions personnelles

[documents.js](documents.js) expose `openDocuments({key,space,store})` pour les tests du pilote. Le stockage injecté doit déclarer `simulated` et `qualified` vrais. Aucune connexion au Drive ni à S3. Fournir une clé AES-GCM du profil de test et un identifiant d’espace opaque stable. Verrouiller chaque session avec `lock()` avant de changer de profil.

- `create({name,folder,format,bytes})` importe une copie indépendante. [document-objects.js](document-objects.js) conserve chaque révision en blocs chiffrés de 4 Mio puis écrit son manifeste. Limite de 64 Mio par révision, chargée en mémoire.
- `update(id,parent,changes)`, `remove(id,parent)` et `restore(id,parent,revision)` publient une nouvelle version via [document-heads.js](document-heads.js). Seule la tête confirmée sous `documents/v1/<espace>/<id>/head` fait foi. Une suppression conserve un marqueur et l’historique.
- Sur `conflict`, comparer `read(id,revision)` et `read(id)` avant une résolution explicite à partir du nouveau parent. `unpublished(id)` retrouve les révisions hors historique, y compris les écritures interrompues. Ne jamais les purger automatiquement. `list()` reconstruit les têtes par pagination, `history(id)` suit les parents et `exportBytes(id,revision)` renvoie une copie.
- Les méthodes de stockage attendues sont `get(path)`, `put(path,bytes,{create:true})` ou `put(path,bytes,{match:etag})` et `list(prefix,cursor)`. Voir le [simulateur et les tests](../../tests/cloud-documents.mjs). L’énumération et l’historique relisent les révisions nécessaires. Le pilote ne garantit ni les performances sur réseau ni la persistance de brouillons locaux.

Depuis la racine, lancer `node --test tests/cloud-documents.mjs`. L’interface publique reste inchangée.
