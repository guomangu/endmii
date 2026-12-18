# Servir GUUU sur son domaine

Cette notice vise les clients de qualification après la RC18. Pour un envoi direct entre deux applications installées, laissez les deux champs de **Partage et connexion** vides. Le destinataire colle le code dans son application. Il doit pouvoir joindre le stockage S3 qui détient le partage.

## Site statique

1. Vérifiez l’empreinte de `guuu-web.zip`. Décompressez l’ensemble dans un répertoire neuf et basculez le serveur vers ce répertoire en une seule opération. Conservez l’ancienne génération pour le retour arrière.
2. Servez l’ensemble avec un certificat HTTPS valide. Une origine dédiée évite de partager le stockage navigateur avec une autre application. Exemples possibles, `https://drive.example.org/`, `https://drive.example.org/guuu/` et `https://drive.example.org:8443/s/`. Conservez la barre finale et la casse. Les segments de chemin utilisent des lettres ASCII, des chiffres, des tirets ou des traits de soulignement.
3. Servez directement `index.html` à la racine du dossier et son URL explicite. Gardez les chemins relatifs des modules, des icônes, de `manifest.webmanifest` et de `media-sw.js`. Utilisez les bons types MIME, notamment JavaScript pour les modules. Les ressources sans nom versionné doivent être revalidées à chaque accès. Aucun proxy ne doit renvoyer du HTML à la place d’un module absent.
4. Évitez les redirections entre origines, les scripts externes et la collecte d’URL privées. Une page qui reçoit un fragment peut le lire. Ne visitez pas un site inconnu pour tester un code. Collez le code dans une application de confiance.
5. Contrôlez l’origine et la portée du manifeste, installez la PWA et vérifiez une lecture par plages après réouverture. Si le proxy utilise déjà `/s/` pour des liens historiques ou un autre service worker, choisissez un autre préfixe. Le serveur historique officiel conserve ses routes. L’installation sous `/s/` concerne un répertoire statique indépendant.

## Remplacer un ancien ZIP sans mélanger les versions

À partir de la RC20, déployez tous les fichiers ensemble en conservant leurs noms. Les scripts et styles du ZIP portent une empreinte de génération. Faites revalider la page, le manifeste et le service worker ou utilisez `Cache-Control: no-store`. Un ancien ZIP extrait avec la date du 1er janvier 1980 peut provoquer une réponse HTTP 304 erronée. Vérifiez que le serveur renvoie la nouvelle page pour une requête conditionnelle avec cette ancienne date. Si un CDN est présent, invalidez uniquement les réponses statiques obsolètes.

Contrôlez que le document affiche la nouvelle version et demande les scripts préfixés, puis testez **Ouvrir un code, un lien ou un fichier**. En cas d’onglet resté sur l’ancienne interface, terminez les opérations et rechargez la page sans effacer le stockage du site. Fermez aussi les fenêtres de la PWA avant de la relancer. Un code d’association expiré doit être régénéré sur l’appareil source.

## Paramètres publics de l’instance

Dans le fichier HTML extrait, modifier les valeurs existantes sans dupliquer les balises. Ne jamais y inscrire de secret.

```html
<meta name="guuu-launch-base" content="https://drive.example.org:8443/guuu/">
<meta name="guuu-launch-host" content="">
<meta name="guuu-relay-origin" content="">
```

Une base vide propose le site HTTPS courant compatible. La valeur `none` propose le code seul. Pour un intranet, `guuu-launch-host` approuve un seul nom exact, par exemple `drive.intranet`, exclusivement pour l’adresse de lancement. Aucun assouplissement des validations S3 ou du relais. Un relais personnel doit avoir une origine HTTPS publique sans chemin ni port explicite et prendre en charge les [opérations de la passerelle](gateway/README.md). Laisser vide pour ne proposer aucun relais. La remise à usage unique et les liens actualisables nécessitent un relais choisi et confirmé.

Le profil local peut remplacer le réglage de l’appareil, lui-même prioritaire sur les valeurs de l’instance. **Rétablir les réglages par défaut** réapplique la proposition de l’instance. Le stockage privé GTK et DPAPI Windows conserve les préférences malgré le port éphémère. Le Web utilise l’origine courante. Une erreur de persistance est signalée. Un lien reçu ne modifie aucun réglage.

## Changer de domaine

- Préparez le nouveau site. Autorisez son **origine exacte**, port compris, dans les règles [CORS S3](DEVELOPPEMENT.md#cors-s3) et celles du relais éventuel. Le chemin ne fait pas partie de l’origine. Testez GET, les écritures conditionnelles et la lecture d’ETag avec un coffre jetable. Ne désactivez ni TLS ni les restrictions d’origine.
- Transférez le profil chiffré selon le [guide](README.md) avant de perdre l’accès à l’ancien site. Les données locales du navigateur, les historiques et le service worker ne changent pas de domaine. Vérifiez les liens encore gérés depuis l’ancien profil.
- Utilisez **Copier le code** ou **Copier avec mon adresse Web**. Le nouveau site ouvre le ticket intérieur, dont le contexte initial et la destination restent inchangés. Pour un ancien client, utilisez **Copier le lien compatible** lorsqu’il est disponible. Ne modifiez jamais le domaine d’un ancien ticket à la main.
- En cas d’échec, vérifiez l’horloge, l’échéance, le réseau, le certificat, les autorisations du stockage et le relais affiché. Si la destination elle-même a disparu, demandez une réémission. Révoquez séparément l’ancien partage si nécessaire.

## Compatibilité et retour arrière

Déployer les lecteurs avant les émetteurs. Régler `guuu-code-emission` sur `disabled` pour interdire la création de GUUU2, en conservant la lecture et les émissions historiques sur un site compatible. La lecture de GUUU1 garde la base complète du ticket d’origine. Un QR trop dense peut être remplacé par le code lui-même. Une phrase de protection voyage séparément.

Garder `guuu-share-table` sur `disabled` hors qualification. Le [contrat des tables expérimentales](DECISION.md) demande un lecteur récent, une politique d’expiration des objets temporaires et une revue préalable. La reprise des groupes est locale aux origines HTTPS disposant d’espace. Ne pas restaurer une version incapable de lire les codes, profils ou historiques déjà créés sans sauvegarde vérifiée et moyen de revenir au lecteur récent.

Pour reproduire les contrôles sans réseau externe, exécuter `node --test portable/tests/access-code.mjs`, `node portable/tests/direct-sharing-browser.mjs --code-only` et `node portable/tests/static-pwa.mjs` depuis la racine.
