# Studio local · documents, PDF et projets

Ce pilote indépendant s’utilise sur des fichiers fictifs. Son contenu reste en mémoire jusqu’à l’export explicite. Seul le fichier séparé des notes PDF est chiffré. Les archives chiffrées du pilote TXT, le Drive, le relais d’équipe et les distributions RC58 ne sont pas connectés au studio.

Depuis la racine avec Node 22.23.4 et npm, installer les dépendances puis compiler. L’installation requiert le registre npm ou un cache préparé. Aucun accès externe n’est requis ensuite.

```bash
npm ci --prefix portable/team --ignore-scripts --no-audit
npm ci --prefix tests/studio --ignore-scripts --no-audit
npm run build --prefix tests/studio
python3 -m http.server 8766 --bind 127.0.0.1 --directory tests/studio
```

Ouvrir [le studio](http://127.0.0.1:8766/) sur une origine de test dédiée. Ctrl+C arrête le serveur. L’installation génère `node_modules/` et [build.mjs](build.mjs) produit trois scripts `*.bundle.js`. Ces fichiers locaux sont exclus de Git. Relancer la compilation après modification.

## Document

[studio.js](studio.js) édite des titres, paragraphes, listes et tableaux rectangulaires simples. Séparer les rangées par des retours à la ligne et les cellules par une barre verticale. Valider chaque bloc avec Ajouter ou Modifier avant d’exporter. Les commentaires suivent l’identifiant du bloc. Une suppression détache le fil. Les commentaires ne suivent pas une sélection de caractères.

Le [modèle JSON v1](../../portable/documents/rich.js), réexporté par [rich.js](rich.js) et partagé avec les [documents personnels](../../portable/documents/README.md#documents-riches), conserve une copie autonome et ses commentaires. Exporter une nouvelle copie à chaque révision à conserver. Le modèle refuse les champs inconnus, les identifiants ambigus et les fichiers dépassant 2 Mio. Au plus 1 024 blocs et 1 024 commentaires. Le HTML de lecture échappe le texte et exclut les commentaires. Aucun import HTML ou DOCX. Le studio refuse la v2 avant de remplacer le document affiché. Pour éditer les liens et images, ouvrir le JSON dans [Documents](../../portable/documents/README.md#liens-et-images).

## PDF

Les relais de test [SQLite](../team/browser-server.mjs) et [Axum](../../collaboration/tests/editor.mjs) utilisent [viewer-assets.mjs](viewer-assets.mjs) pour regrouper le lecteur dans un script classique autonome. Les deux intègrent le script et la feuille de style dans une iframe isolée. Le Studio indépendant conserve son propre lancement.

Le [mode Équipe](../../portable/team/README.md#annotations-pdf-partagées) réutilise le rendu isolé. Le studio autonome ne contacte aucun relais.

1. Dans l’onglet PDF, choisir un original de 8 Mio et 20 pages au maximum. Choisir un outil. Pour un commentaire, saisir le texte puis cliquer sur la page. Pour un surlignage, faire glisser le pointeur entre deux coins. Pour dessiner, maintenir le pointeur appuyé pendant le tracé. Échap interrompt le geste. Annuler retire le dernier ajout de la session. Les annotations restaurées restent protégées. La limite de 100 annotations inclut les trois types. Un commentaire accepte 120 unités UTF-16. Un tracé contient de 2 à 512 points, avec un plafond cumulé de 1 200 points. Le zoom et la rotation modifient uniquement l’affichage.
2. **Avant de verrouiller ou de fermer**, enregistrer les notes avec un mot de passe distinct de 12 caractères minimum. Vérifier le téléchargement de `annotations.guuu` (128 Kio maximum). Conserver séparément le PDF original, ce fichier et le mot de passe. Aucune sauvegarde automatique ni récupération de mot de passe.
3. Dans une nouvelle session, ouvrir l’original, sélectionner le fichier chiffré, saisir le mot de passe et restaurer. La [couche indépendante](../../portable/documents/pdf-annotations.js) vérifie l’empreinte SHA-256 des octets du PDF, la page et les coordonnées dans le repère PDF. Une copie réencodée ou le PDF annoté ne conviennent pas. Les fichiers v1 de commentaires sont lisibles. La v2 conserve aussi les rectangles et les tracés. Une restauration ne fusionne pas deux jeux de notes.
4. Pour vérifier la réouverture, revenir à la page annotée, changer le zoom et la rotation. Exporter une copie PDF si une version de lecture en clair est nécessaire. Tester le format avec `node --test tests/cloud-pdf-notes.mjs` et le parcours après compilation avec `node tests/browser/studio.mjs`.

[pdf.js](pdf.js) dessine dans un cadre sandbox sans origine partagée, accès réseau externe ni scripts du PDF. Les [formes](pdf-drawing.js) sont projetées dans la page affichée et dans la copie annotée. Le surlignage est un rectangle visuel, sans sélection de texte. Le moteur s’exécute dans ce cadre sur le fil de rendu. L’isolation du DOM n’assure pas de limite stricte de temps ou de mémoire face à un fichier hostile. Plafonds de 8 millions de pixels par page et 32 Mio de JPEG cumulés. Aucun chargement distant de polices. Vérifier le rendu des caractères et des éléments complexes avant usage.

L’export produit un PDF distinct à partir d’images JPEG, dans l’orientation du document. Il perd texte sélectionnable, formulaires, liens, annotations natives, accessibilité et validité des signatures. Il ne réalise aucune caviardisation sécurisée. Le téléchargement de l’original conserve les octets importés, y compris tout contenu actif.

## Projets et agenda

Ouvrir [Projets et agenda](http://127.0.0.1:8766/planner.html). Ajouter une tâche avec responsable et échéance. La liste, le tableau et l’agenda affichent la même tâche. Les actions sont accessibles au clavier par Tab et Entrée. Le statut se change aussi avec la liste déroulante. Le sélecteur de rôle sert à simuler les droits. Aucune identité n’est authentifiée dans cette page.

[Le modèle partagé](../../portable/team/tasks.mjs), réexporté par [tasks.js](tasks.js), rejette une révision périmée, les dates impossibles, les cycles de dépendances et les champs de droits injectés par JSON. Il limite un projet à 1 024 tâches et 2 Mio de JSON. Les commentaires, identifiants et révisions sont conservés à la réouverture. Le [projet partagé](../../portable/team/README.md#projet-partagé) applique les droits des kits et la révision atomique sur un relais séparé.

Dans **Agenda**, ouvrir **Nouvel événement** pour planifier une journée entière ou une plage horaire à Paris. Les séries saisies depuis la page sont limitées à 52 occurrences. L’import remplace les événements en mémoire après confirmation. Le calendrier ne crée pas de seconde carte pour une échéance de tâche déjà présente dans le projet.

[Le calendrier partagé](../../portable/team/calendar.mjs), réexporté par [calendar.js](calendar.js), traite un sous-ensemble ICS de 1 Mio, 500 événements et 4 096 occurrences au maximum. UID, SUMMARY, DTSTART et DTEND sont obligatoires. Les heures sont flottantes, UTC ou Europe/Paris. Les heures locales ambiguës ou inexistantes ne sont pas interprétées silencieusement. Le moteur prend en charge les règles quotidiennes, hebdomadaires, mensuelles et annuelles avec COUNT de 1 à 512 et INTERVAL de 1 à 52. EXDATE exclut une date. RECURRENCE-ID remplace une occurrence. Deux entrées identiques partagent une occurrence, deux variantes contradictoires sont refusées. Les alarmes, pièces jointes et VTIMEZONE incorporés ne sont pas pris en charge.

**Conserver deux exports.** Le JSON v1 sauvegarde le projet et ses tâches. L’ICS transporte les événements et les échéances. Ce sont des fichiers en clair. Ne pas fermer la page avant l’export. Aucune synchronisation CalDAV, notification à distance, invitation ou réservation de ressources.

Le [scénario Chromium](../browser/planner.mjs) vérifie la navigation au clavier, les trois vues, les droits de lecture, l’export et la réouverture ainsi que l’import répété d’un calendrier depuis un navigateur réglé sur Montréal. [Les tests du modèle](tasks.test.mjs) et [les tests de calendrier](calendar.test.mjs) complètent la recette.

## Validation

Après installation de Playwright et Chromium comme dans [la CI](../ci.sh), exécuter `npm test --prefix tests/studio`. Les [tests Node](rich.test.mjs) vérifient quotas, schéma, ancrages et texte inerte. [Le parcours Chromium](../browser/studio.mjs) réimporte les deux copies, refuse un PDF invalide, vérifie le cadre opaque, le rendu du texte et les pixels d’une note après rotation et zoom, la suppression de l’action JavaScript dans la copie et les octets de l’original.

Dépendances de laboratoire épinglées le 30 décembre 2026 dans [le verrou npm](package-lock.json). [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 (Apache-2.0), [jsPDF](https://github.com/parallax/jsPDF) 4.2.1 (MIT) et [esbuild](https://github.com/evanw/esbuild) 0.28.2 (MIT). Vérifier à nouveau licences, avis et dépendances transitives avant toute distribution.

Pour les projets, [ical.js](https://github.com/kewisch/ical.js) 2.2.1 (MPL-2.0), [Temporal](https://github.com/js-temporal/temporal-polyfill) 0.5.1 (ISC) et [SortableJS](https://github.com/SortableJS/Sortable) 1.15.7 (MIT) sont réservés au laboratoire.

Le Studio affiche et conserve les identifiants du champ ICS `X-GUUU-PARTICIPANTS`. Les rappels locaux se règlent uniquement dans [Équipe](../../portable/team/README.md#participants-et-rappels-locaux).
