# Essayer les pilotes locaux GUUU

Utiliser des contenus fictifs et une session de navigateur réservée aux essais. Les pilotes sont indépendants du coffre et des distributions RC58. Ne pas configurer de compte, de clé ou de bucket réel. Les commandes partent de la racine du dépôt.

## Préparer le poste

Environnement vérifié sous Linux avec Node 22.23.4, npm 10 et Python 3. Le téléchargement initial des dépendances nécessite le registre npm et les exécutables Playwright ou un cache préparé. Utiliser un checkout de test. `npm ci` remplace le dossier généré `node_modules` du module concerné.

```bash
npm ci --prefix tests/browser --ignore-scripts --no-audit
tests/browser/node_modules/.bin/playwright install chromium --only-shell
npm ci --prefix portable/team --ignore-scripts --no-audit
npm ci --prefix tests/studio --ignore-scripts --no-audit
npm run build --prefix tests/studio
```

## Lancer

**Drive fictif** — Ne saisir aucun secret réel. Les comptes et le stockage simulé existent uniquement en mémoire. Aucun envoi vers un fournisseur. Même une copie exportée vers ce Drive disparaît au rechargement. Les données chiffrées d’IndexedDB peuvent subsister mais deviennent inaccessibles depuis les nouveaux comptes. Pour garder les révisions avant rechargement, [télécharger l’archive des copies](../portable/documents/README.md#copie-depuis-le-drive-fictif) puis vérifier la restauration dans Documents vierge. Fermer la session de test et effacer les données de cette origine après l’essai.

| Pilote | Commande | Premier essai |
|---|---|---|
| [Conflits entre deux fenêtres](../portable/documents/README.md#comparer-deux-versions-dans-le-navigateur) | `node tests/browser/sync-lab.mjs` | Ouvrir deux fois l’adresse affichée. Créer une note et enregistrer deux modifications concurrentes. Ctrl+C efface toutes les notes. |
| [Documents et Équipe](../portable/team/README.md) | Ajouter `--team /chemin/vers/relay.json` au laboratoire temporaire | Changer d’espace puis déverrouiller à nouveau Documents |
| [Parcours combiné persistant](../portable/team/README.md) | Relancer avec `--resume PERSONNEL --team EQUIPE` | Vérifier les deux notes puis le profil personnel seul en cas de panne |
| [Rattachement sans écrasement](../portable/team/README.md#rattacher-une-équipe-existante) | Files synchronisées et serveurs arrêtés, lancer `node tests/browser/sync-lab.mjs --attach PERSONAL TEAMDIR DOC:EMPREINTE` avec les valeurs publiques du kit administrateur | Reprendre avec `--resume PERSONAL --team TEAMDIR` puis vérifier les deux espaces sur le port personnel |
| [Notes persistantes](../portable/documents/README.md#reprendre-le-serveur-après-arrêt) | `node tests/browser/sync-lab.mjs --init "$HOME/guuu-essai-notes" 18765` | Après arrêt, reprendre avec `node tests/browser/sync-lab.mjs --resume "$HOME/guuu-essai-notes"`. |
| [Documents riches](../portable/documents/README.md#documents-riches) | Lancer Notes et Documents local | Comparer deux versions puis restaurer l’archive dans un profil vierge |
| [Du Drive aux notes](../portable/documents/README.md#transférer-une-version-du-drive-vers-les-notes) | Lancer Drive fictif et Notes dans deux terminaux | Prévisualiser le transfert dans Notes, le confirmer puis ouvrir la note sur un deuxième profil |
| [Drive fictif v1 et v2](../portable/documents/README.md#copie-depuis-le-drive-fictif) | `node tests/browser/drive-lab.mjs` | Ouvrir l’URL affichée qui se termine par `/drive-lab.html`. Dans Fichiers, choisir **Éditer une copie** sur **Essai.md**. |
| [TXT et Markdown](../portable/documents/README.md) | `python3 -m http.server 8765 --bind 127.0.0.1 --directory portable` | Ouvrir [Documents](http://127.0.0.1:8765/documents/), créer un profil de test et importer un TXT fictif. |
| [Documents riches et PDF](studio/README.md) | `python3 -m http.server 8766 --bind 127.0.0.1 --directory tests/studio` | Ouvrir [Studio](http://127.0.0.1:8766/), ajouter un tableau, l’annoter et exporter le JSON. |
| [Projets et calendrier](studio/README.md#projets-et-agenda) | Garder le serveur du studio sur 8766 | Ouvrir [Projets](http://127.0.0.1:8766/planner.html), déplacer une tâche et exporter le projet JSON puis le calendrier ICS. |
| [Coédition côté navigateur](team/README.md#trois-profils-chiffrés) | Suivre la préparation des kits hors serveur puis démarrer `tests/team/browser-server.mjs` avec le seul fichier `relay.json`. | Charger un kit local distinct par profil. Vérifier la convergence et le retrait de Bob. |
| [Projet partagé](../portable/team/README.md#projet-partagé) | Créer un projet dans une équipe vierge | Attribuer une tâche à un appareil puis la modifier dans deux profils et vérifier la conservation des deux versions. |
| [Organisation du projet](../portable/team/README.md#organisation-du-projet) | Ouvrir un second profil commentateur | Ajouter une sous-tâche, publier dans la discussion et vérifier la lecture seule après archivage. |
| [Tableau et jalons](../portable/team/README.md#tableau-et-jalons) | Ouvrir deux profils éditeurs | Déplacer une carte au pointeur, changer une colonne au clavier et suivre la progression du jalon. |
| [Note liée](../portable/team/README.md#note-liée-à-une-tâche) | Utiliser le mode combiné | Préparer un lien depuis une version publiée, le confirmer sur une tâche et rouvrir la version avec le mot de passe personnel. |
| [Agenda partagé](../portable/team/README.md#agenda-partagé) | Garder deux profils du projet ouverts | Déplacer une occurrence, réimporter les événements et contrôler la révision sur le second profil. |
| [Participants et rappels](../portable/team/README.md#participants-et-rappels-locaux) | Renseigner un appareil lecteur | Activer ses rappels puis vérifier la suspension hors connexion. |
| [Commentaires](team/README.md#commentaires-ancrés) | Charger `commenter-1.json` et commenter une sélection | Vérifier la réponse et le détachement après suppression |
| [Invitation nominative](team/README.md#inviter-camille) | Créer une invitation depuis le profil administrateur puis l’accepter sur un profil distinct | Commenter, retirer l’accès puis ouvrir la nouvelle époque |
| [Rotation sélective](team/README.md#rotation-sélective) | Créer le relais persistant et les kits avec `--selective` | Après deux retraits, vérifier l’historique et l’accès des appareils restants |
| [Membres configurables](team/README.md#membres-configurables) | Définir les cartes via `--members` et remettre les kits après acceptation | Vérifier édition et lecture seule sur deux époques |
| [Présence temporaire](team/README.md#présence-temporaire) | Activer le partage dans deux profils de test | Vérifier le déplacement du curseur et sa disparition à la coupure |
| [Copie personnelle vers équipe](../portable/documents/README.md#copier-une-note-vers-une-équipe) | Télécharger la version choisie avec un mot de passe distinct | Prévisualiser sur une note équipe vierge avant confirmation |
| [Reprise des profils collaboratifs](team/README.md#reprise-des-profils-et-du-relais) | Choisir `--init` dès le premier démarrage et `--resume` après arrêt. | Garder le même profil et le même kit. Après restauration d’un ancien état, utiliser `--restored` pour la quarantaine. |
| [Sauvegarde du relais](team/README.md#sauvegarde-et-reprise) | Arrêter le relais sélectif et conserver le témoin sur le poste de confiance | Consulter en quarantaine. Seul `transfer` gèle la source et permet la bascule. [Reprendre une interruption](team/README.md#reprendre-un-transfert-interrompu) |
| [Secours indépendant](team/README.md#préparer-un-secours-indépendant) | Créer une enveloppe hors ligne liée à une sauvegarde | Relire la version choisie après perte du relais et des kits |
| [Secours structuré](team/README.md#secours-des-journaux-structurés) | Conserver une archive et son secours sur supports séparés | Vérifier le journal entier et lire une révision du projet en JSON hors ligne. |
| [Reprise de la reconstruction](team/README.md#reprendre-une-reconstruction-interrompue) | Garder les dossiers privés et le plan sur le poste de confiance | Reprendre la publication interrompue, sans modifier une destination déjà active. |
| [Perte totale du relais](team/README.md#reconstruire-après-perte-du-relais) | Rejouer la sauvegarde signée sur le poste de confiance et choisir une version | Ouvrir la nouvelle copie avec le nouveau kit administrateur |
| [Coédition interactive](team/README.md#essai-interactif) | `node tests/team/interactive.mjs` | Ouvrir l’URL affichée. Déconnecter un éditeur, modifier deux copies, reconnecter puis comparer les trois textes. Exporter avant Ctrl+C. |
| [Tests de coédition](team/README.md) | `node --test tests/team/demo.mjs tests/team/permissions.test.mjs` | Les clients et le relais temporaires se lancent automatiquement. Les assertions contrôlent convergence et refus. |

Utiliser deux terminaux pour les deux serveurs Web. Conserver les mêmes hôte, port et profil pour retrouver IndexedDB. Arrêter les serveurs avec Ctrl+C après export. Le studio conserve ses données en mémoire. Pour retrouver les notes après fermeture, enregistrer explicitement [la couche PDF chiffrée](studio/README.md#pdf) avant de quitter. Les autres exports, y compris la copie PDF annotée, restent en clair.

## Reprendre sans écraser

1. **Documents.** Attendre la confirmation de brouillon. Enregistrer une version avant d’exporter une archive chiffrée avec un mot de passe distinct. Les brouillons ne sont pas dans l’archive. Sur un autre profil de navigateur vierge, créer un profil de destination puis restaurer la copie. Comparer les titres, le nombre de versions et les octets exportés de chaque version attendue. Garder la source tant que ces contrôles ne sont pas terminés.
   Pour les notes synchronisées, [sauvegarder toutes les versions et les branches](../portable/documents/README.md#sauvegarder-les-notes-synchronisées) avant d’arrêter le serveur.
2. **Conflit.** Conserver le brouillon et exporter son texte avant toute résolution. Une révision concurrente reste disponible comme branche. Ne restaurer que la version choisie explicitement. Cette opération crée une nouvelle révision.
   Pour [reprendre une saisie hors ligne](../portable/documents/README.md#brouillons-hors-ligne), conserver le serveur actif et rouvrir la note dans le même profil après reconnexion.
3. **Studio.** Ouvrir une page vierge avant de réimporter le JSON, puis l’ICS pour les événements. Une importation remplace les événements précédemment ouverts. Rouvrir le PDF original à l’octet près, choisir `annotations.guuu`, saisir le mot de passe et restaurer. Vérifier la page, le rectangle de surlignage et le tracé à un autre zoom, puis après rotation. Conserver l’original et la copie PDF annotée séparément. Le HTML de consultation exclut les commentaires.
4. **Relais.** La démonstration crée ses propres répertoires temporaires. Pour simuler la remise en service d’une sauvegarde ancienne, elle appelle le relais sur une copie avec `--restored`. La quarantaine interdit lectures et écritures. Ne pas lever ce blocage à partir d’une base dont les autorisations peuvent être périmées. Réconcilier d’abord les droits et les époques depuis une autorité à jour. Une [archive signée du pilote sélectif](team/README.md#sauvegarde-et-reprise) dispose d’une procédure distincte avec témoin indépendant.
5. **Arrêt du pilote.** Interrompre les serveurs, conserver les exports utiles et rouvrir séparément le client RC58. Aucune migration de données utilisateur ne fait partie du test.

## Rejouer la qualification

```bash
node --test tests/cloud-*.mjs tests/team/demo.mjs tests/team/permissions.test.mjs tests/studio/*.test.mjs
node tests/browser/cloud-documents.mjs
node --test tests/cloud-rich.mjs tests/cloud-rich-image.mjs tests/cloud-rich-media.mjs
node tests/browser/cloud-rich.mjs
node tests/browser/cloud-rich-media.mjs
node tests/browser/drive-copy.mjs
node tests/browser/cloud-s3.mjs
node tests/browser/sync.mjs
node tests/browser/sync-offline.mjs
node tests/browser/sync-restart.mjs
node tests/browser/sync-archive.mjs
node tests/browser/studio.mjs
node tests/browser/planner.mjs
node tests/browser/team.mjs
node tests/browser/team-clients.mjs
node --test tests/team/rebuild-resume.test.mjs tests/team/recovery.test.mjs tests/team/history-state.test.mjs tests/team/browser-structured.test.mjs tests/team/project-links.test.mjs tests/team/board.test.mjs tests/team/project-board.test.mjs tests/team/project-advanced.test.mjs tests/team/reminders.test.mjs tests/team/project-calendar.test.mjs tests/team/task-description.test.mjs tests/team/project-description.test.mjs tests/team/project-client.test.mjs tests/team/pdf-client.test.mjs tests/team/rich-y.test.mjs tests/team/rich-client.test.mjs
node tests/browser/team-rich.mjs
node tests/browser/team-pdf.mjs
node tests/browser/team-project.mjs
node tests/browser/team-description.mjs
node tests/browser/team-calendar.mjs
node tests/browser/team-links.mjs
node tests/browser/team-board.mjs
node tests/browser/team-advanced.mjs
node tests/browser/team-reminders.mjs
node tests/browser/team-comments.mjs
node tests/browser/team-invite.mjs
node tests/browser/team-rotation.mjs
node tests/browser/team-members.mjs
node tests/browser/team-presence.mjs
node tests/browser/team-restart.mjs
node tests/browser/team-recovery.mjs
node tests/browser/team-rebuild.mjs
node tests/browser/team-structured.mjs
node tests/browser/team-rebuild-media.mjs
node --test tests/team/snapshot.test.mjs
node tests/browser/team-snapshot.mjs
node tests/browser/team-proof.mjs
node tests/browser/team-transfer.mjs
node tests/browser/team-rich-transfer.mjs
node --test tests/cloud-drive-transfer.mjs tests/cloud-import-once.mjs
node tests/browser/drive-transfer.mjs
node tests/browser/team-portable.mjs
node --test tests/browser/team-persistent.test.mjs
node tests/browser/team-persistent.mjs
node --test tests/browser/team-attach.test.mjs
node tests/browser/team-attach.mjs
node tests/team/load.mjs
python3 -B packaging/test_preflight.py
python3 -B packaging/test_release.py
python3 -B packaging/test_static_zip.py
```

Exécuter la charge seule. Les [résultats et limites](CLOUD_QUALIFICATION.md) concernent uniquement les configurations décrites.

## Option bureautique

Le [contrôle local DOCX](docx/README.md) examine des copies sans les modifier. Lancer `python3 -B -m unittest discover -s tests/docx` pour la recette synthétique. Aucune édition DOCX, conversion distante ou validation de rendu n’est activée.
