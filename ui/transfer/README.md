# Transferts Linux hors fenêtre

`disk.mjs` indique les ajouts non atomiques au moteur. En cas de disque plein, la reprise compare la fin partielle aux blocs authentifiés avant de poursuivre. Valider avec `node --test tests/background.mjs` à la racine après reconstruction du transfert.

Depuis `ui`, exécuter `npm ci` puis `npm run build` avec Node 22.12 ou ultérieur. `npm run build:transfer` reconstruit uniquement `target/transfer/runner.cjs`. Ce bundle hors site est intégré au bureau avec les licences [xmldom 0.9.12](LICENSE.xmldom) et [hash-wasm](../../portable/LICENSE.hash-wasm). Il ne nécessite aucune résolution npm à l’exécution.

Le bureau Linux lance Node avec un verrou hérité, dans la session utilisateur. Il envoie une fois sur stdin le JSON `{request,directory,runtime,storage}`. Les dossiers privés runtime et storage doivent appartenir à l’utilisateur et être en mode 0700. Ne jamais fournir la requête sur la ligne de commande. Le moteur lit `command` (pause, resume ou cancel), remplace `status.json` en mode 0600 et tente de bloquer la veille pendant le travail. Fermer la fenêtre ne termine pas le transfert. Une déconnexion ou un redémarrage nécessite une nouvelle connexion au coffre et une nouvelle sélection du même dossier.

`runner.mjs` réutilise le client portable. `disk.mjs` borne les accès aux dossiers validés, refuse liens et fichiers spéciaux et garde les repères chiffrés sous des noms opaques hors du dossier utilisateur sélectionné. Ne pas modifier ce dossier pendant le travail. L’import préserve le nom du dossier racine et ignore les dossiers vides. Limites de 10 000 fichiers, 100 000 entrées parcourues, 64 niveaux et 2 Tio par fichier. Un import terminé suivi d’un autre import est un nouveau lot.

L’export produit des fichiers en clair et utilise des intervalles de 64 Mio en ajout seul. Après interruption, le préfixe publié est vérifié par empreinte. Les octets éventuellement ajoutés depuis le dernier repère sont comparés aux blocs déchiffrés avant toute nouvelle écriture. Aucun fichier existant sans repère valide ne peut être repris. Si le stockage privé est supprimé, utiliser un dossier de destination vide.

Valider sur stockage fictif, avec une sélection jetable. Vérifier pause, fermeture de fenêtre, reprise après coupure ou disque plein, refus des liens, collisions et altérations, identité des octets et absence d’identifiants dans le statut.
