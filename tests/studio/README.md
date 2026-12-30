# Studio local · documents riches et PDF

Ce pilote indépendant s’utilise sur des fichiers fictifs. Son contenu reste en mémoire jusqu’à l’export explicite en clair. Les archives chiffrées du pilote TXT, le Drive, le relais d’équipe et les distributions RC58 ne sont pas connectés au studio.

Depuis la racine avec Node 22.23.4 et npm, installer les dépendances puis compiler. L’installation requiert le registre npm ou un cache préparé. Aucun accès externe n’est requis ensuite.

```bash
npm ci --prefix tests/studio --ignore-scripts --no-audit
npm run build --prefix tests/studio
python3 -m http.server 8766 --bind 127.0.0.1 --directory tests/studio
```

Ouvrir [le studio](http://127.0.0.1:8766/) sur une origine de test dédiée. Ctrl+C arrête le serveur. L’installation génère `node_modules/` et [build.mjs](build.mjs) produit deux scripts `*.bundle.js`. Ces fichiers locaux sont exclus de Git. Relancer la compilation après modification.

## Document

[studio.js](studio.js) édite des titres, paragraphes, listes et tableaux rectangulaires simples. Séparer les rangées par des retours à la ligne et les cellules par une barre verticale. Valider chaque bloc avec Ajouter ou Modifier avant d’exporter. Les commentaires suivent l’identifiant du bloc. Une suppression détache le fil. Les commentaires ne suivent pas une sélection de caractères.

Le [modèle JSON v1](rich.js) conserve une copie autonome et ses commentaires. Exporter une nouvelle copie à chaque révision à conserver. Le modèle refuse les champs inconnus, les identifiants ambigus et les fichiers dépassant 2 Mio. Au plus 1 024 blocs et 1 024 commentaires. Le HTML de lecture échappe le texte et exclut les commentaires. Aucun import HTML ou DOCX.

## PDF

Dans l’onglet PDF, choisir un original de 8 Mio et 20 pages au maximum. Saisir une note puis cliquer sur la page. Les 100 notes temporaires de 120 caractères maximum utilisent l’empreinte SHA-256 des octets, le numéro de page et les coordonnées PDF. Le zoom et la rotation d’affichage changent la projection. **Exporter avant de charger un autre PDF** ou fermer la fenêtre. Les annotations ne sont pas récupérables séparément.

[pdf.js](pdf.js) dessine dans un cadre sandbox sans origine partagée, accès réseau externe ni scripts du PDF. Le moteur s’exécute dans ce cadre sur le fil de rendu. L’isolation du DOM n’assure pas de limite stricte de temps ou de mémoire face à un fichier hostile. Plafonds de 8 millions de pixels par page et 32 Mio de JPEG cumulés. Aucun chargement distant de polices. Vérifier le rendu des caractères et des éléments complexes avant usage.

L’export produit un PDF distinct à partir d’images JPEG, dans l’orientation du document. Il perd texte sélectionnable, formulaires, liens, annotations natives, accessibilité et validité des signatures. Il ne réalise aucune caviardisation sécurisée. Le téléchargement de l’original conserve les octets importés, y compris tout contenu actif.

## Validation

Après installation de Playwright et Chromium comme dans [la CI](../ci.sh), exécuter `npm test --prefix tests/studio`. Les [tests Node](rich.test.mjs) vérifient quotas, schéma, ancrages et texte inerte. [Le parcours Chromium](../browser/studio.mjs) réimporte les deux copies, refuse un PDF invalide, vérifie le cadre opaque, le rendu du texte et les pixels d’une note après rotation et zoom, la suppression de l’action JavaScript dans la copie et les octets de l’original.

Dépendances de laboratoire épinglées le 30 décembre 2026 dans [le verrou npm](package-lock.json). [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 (Apache-2.0), [jsPDF](https://github.com/parallax/jsPDF) 4.2.1 (MIT) et [esbuild](https://github.com/evanw/esbuild) 0.28.2 (MIT). Vérifier à nouveau licences, avis et dépendances transitives avant toute distribution.
