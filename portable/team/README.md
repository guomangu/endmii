# Équipe dans le client portable

Le client navigateur de coédition réunit l’[interface](browser.html), la [gestion de session](browser.js), le [modèle Yjs](client.mjs), les [signatures](web-signatures.mjs), la [file chiffrée](browser-outbox.mjs) et les [preuves locales](browser-proof.mjs). Le navigateur chiffre et signe les contributions. Il utilise le relais local pour la coordination et le journal. Les clés privées restent dans le navigateur pendant la session. Ces fichiers sont hors du ZIP RC58.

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

La même origine locale héberge les deux pages. Elles partagent la confiance accordée à son code. Le relais et le stockage personnel de cette recette sont temporaires. Un arrêt complet supprime leur contenu et une nouvelle origine ne retrouvera pas les brouillons. Exporter les copies utiles avant l’arrêt. Pour le mode personnel autonome, lancer `node tests/browser/sync-lab.mjs` sans option.

## Reprendre les deux espaces

Pour un essai persistant, utiliser des chemins absolus séparés, non imbriqués, sur un disque privé. Depuis la racine, après installation des dépendances, créer les kits sélectifs et les deux espaces une seule fois. Choisir des dossiers neufs.

```bash
node tests/team/browser-kits.mjs --selective "$HOME/guuu-kits"
node tests/browser/sync-lab.mjs --init "$HOME/guuu-personnel" 18765 --team "$HOME/guuu-equipe" "$HOME/guuu-kits/relay.json"
```

La liaison est créée uniquement lors de cette première initialisation. Elle associe le port et l’espace personnel au document d’équipe. Un autre document au même port est refusé. Le contrôle détecte une substitution accidentelle, sans protection contre la réécriture malveillante des bases ni le retour à une ancienne copie intégrale. Pour choisir les membres, utiliser la [configuration des invités](../../tests/team/README.md#membres-configurables) lors de la création des kits.

Si la création de l’équipe échoue, les notes restent utilisables seules. Une liaison manquante ne se crée jamais en reprise. Ne pas écraser les dossiers partiellement créés. Pour refaire l’essai, exporter les notes utiles et utiliser deux nouveaux dossiers. Si la panne survient après une création réussie, vérifier les permissions, terminer la rotation en attente ou traiter la quarantaine selon le guide du relais.

Après arrêt par Ctrl+C, reprendre les deux espaces sur le port enregistré.

```bash
node tests/browser/sync-lab.mjs --resume "$HOME/guuu-personnel" --team "$HOME/guuu-equipe"
```

Si le relais est indisponible, une alerte reste visible dans Documents, même après verrouillage. Vérifier le chemin, les permissions et l’état du relais avant de reprendre. Ne pas réinitialiser les dossiers. Pour accéder uniquement aux notes sans dépendance au relais, lancer `node tests/browser/sync-lab.mjs --resume "$HOME/guuu-personnel"`. Arrêter le serveur avant toute rotation ou sauvegarde du relais et suivre le [guide équipe](../../tests/team/README.md).

Après [préparation du poste](../../tests/CLOUD_PILOTES.md#préparer-le-poste), vérifier avec `node --test tests/team/portable.test.mjs`, `node tests/browser/team-portable.mjs`, `node --test tests/browser/team-persistent.test.mjs`, `node tests/browser/team-persistent.mjs` et `python3 -B packaging/test_static_zip.py`.
