# GUUU · Pourquoi la première ouverture dépasse 30 secondes

**Rapport du 17 décembre 2026** · [Guide technique](DEVELOPPEMENT.md) · [Banc de test](tests/browser/README.md)

Sur le Drive testé, le premier affichage complet a demandé **41,56 s sur le profil mobile et 43,44 s sur le profil bureau** après soumission. Le chargement préalable du formulaire public prend environ deux secondes. L’essentiel de l’attente se situe entre le navigateur et le stockage S3.

La version locale affiche les premiers dossiers en environ 1,5 s. L’utilisateur peut parcourir les dossiers déjà authentifiés pendant la suite des contrôles. **L’accès complet aux fichiers reste autour de 40 à 43 s dans le navigateur.** Les changements ne sont pas publiés sur guuu.fr.

## Ce qui a été mesuré

Les trois visites à froid de [guuu.fr](https://guuu.fr/portable/) ont chargé 46 ressources identiques octet pour octet à la révision `96d8351`. Sept fichiers chargés différaient de la branche locale au début de l’audit. Le site servait 541 061 octets de corps de réponse sans compression, en HTTP/2 avec `Cache-Control: no-store`. Le formulaire était prêt en 2,11 s, 1,94 s et 2,22 s, dont 0,39 à 0,53 s avant le premier octet du document.

Pour isoler le stockage, Chromium 160.0.8195.19 sur Linux a exécuté les fichiers vérifiés depuis une origine locale, dans un profil neuf, sans service worker. Seules les lectures de l’enveloppe, du journal et de leurs inventaires étaient permises. Les identifiants n’ont pas été saisis sur le site public. Aucun média téléchargé, aucune écriture S3. Les profils 390 × 844 tactile et 1 440 × 900 simulent deux interfaces sur le même poste. Ils partagent le même accès réseau.

### Chronologie après la soumission, en secondes

| Étape cumulative | Code public mobile | Local mobile | Code public bureau | Local bureau |
|---|---:|---:|---:|---:|
| Réponses de contrôle du compte | 0,53 | 0,52 | 0,55 | 0,50 |
| Début d’inventaire après déverrouillage | 0,78 | 0,77 | 0,80 | 0,77 |
| Première réponse du journal | 1,40 | 1,42 | 1,54 | 1,50 |
| Dernière réponse LIST | 1,50 | 1,45 | 1,57 | 1,52 |
| Premier dossier racine dans l’aperçu | 6,92 | **1,50** | 7,31 | **1,57** |
| Dernière réponse GET du journal | 41,39 | 43,09 | 43,41 | 40,16 |
| Liste principale disponible | **41,56** | **43,12** | **43,44** | **40,18** |

Révision locale `3655f8f`. Une ouverture par combinaison, dans l’ordre public mobile, public bureau, local mobile et local bureau. Les temps de réponse correspondent à la réception des en-têtes. Les listes sont détectées dans le DOM à la cadence d’affichage. Les phases se chevauchent. Le résultat complet varie de +1,56 s sur mobile à −3,26 s sur bureau. Cet échantillon ne prouve aucun gain global reproductible. La mesure antérieure de 22,53 s portait sur le moteur seul, avec un autre dispositif d’interception et à un autre moment. Elle ne constitue pas un délai garanti.

## Diagnostic

1. **Le nombre d’événements détermine en grande partie le délai.** Pour 1 405 événements et environ 629 ko chiffrés, il a fallu 1 405 GET d’objets, un GET d’enveloppe, un LIST du compte et deux LIST du journal. Un LIST est lui-même une requête HTTP GET. Les pages de 1 000 et 405 éléments sont conformes à [ListObjectsV2](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html). Le nombre de vidéos ne suffit pas à prévoir le coût. Les favoris, positions de lecture et autres mutations s’ajoutent aussi au journal.
2. **Les quatre ouvertures ont chacune généré 2 818 réponses S3 en HTTP/1.1**, dont 1 409 GET réussis et 1 409 OPTIONS réussis. Les en-têtes signés impliquent un contrôle CORS. Le [cache de prévalidation Fetch](https://fetch.spec.whatwg.org/#cors-preflight-cache) tient compte de l’URL. Un délai de cache plus long sur une URL ne mutualise pas les contrôles de 1 405 chemins distincts. Aucun refus ni limitation HTTP observé pendant ces essais.
3. **La file réseau limite la concurrence.** [Chromium documente six connexions HTTP/1.1 simultanées par origine](https://developer.chrome.com/docs/devtools/network/reference/#timing). Le navigateur peut avoir plus de promesses en attente que de transferts actifs. Le GET médian du code public, attente incluse, a pris 221 ms sur mobile et 464 ms sur bureau, avec des p95 de 254 et 675 ms. Le profil bureau lance davantage de lectures, sans raccourcir systématiquement le délai global.
4. **La validation finale ne monopolise pas 40 secondes.** Après la dernière réponse du journal, la liste principale apparaît en 25 à 163 ms dans ces quatre essais. Une partie du travail cryptographique est déjà réalisée au fil de l’eau. Ni une baisse du coût cryptographique ni une nouvelle pagination de l’écran ne cible le délai dominant.
5. **Le site et le stockage utilisent des connexions distinctes.** Le HTTP/2 de guuu.fr ne change pas le protocole négocié avec le bucket. Les ponts des clients installés sont absents d’une page Web ordinaire.

### Vérification des deux adresses régionales

Les deux [adresses de Paris documentées par IDrive](https://developers.idrive.com/s3-storage-e2/e2-endpoint-urls), `s3.eu-west-4.idrivee2.com` et `s3.par-1.idrivee2.com`, ont négocié HTTP/1.1 en proposant `h2,http/1.1` avec OpenSSL. Dans les mêmes conditions, guuu.fr a négocié h2. Les trois certificats ont été validés. Il s’agit d’une observation depuis ce réseau, sans identifiant de bucket dans les sondes régionales.

**Ne pas remplacer directement l’adresse du compte.** Dans [engine.js](portable/engine.js), `accountId` dérive le préfixe du coffre à partir de l’origine et de l’identifiant normalisé. Un changement d’origine peut donc faire chercher le journal sous un autre préfixe. Si un autre transport devient disponible, dissocier explicitement l’identité historique du compte et la destination réseau, après validation du fournisseur et de la compatibilité des signatures.

### Expérience contrôlée sur le protocole

Même scénario synthétique de 1 405 événements, deux pages, 50 ms de délai par réponse, même Chromium, deux serveurs HTTPS de stockage locaux successifs. Le code simule 25 dossiers et 1 380 films sans créer les blocs des films.

| Protocole | Premier dossier | Navigation complète | Pic serveur | GET + OPTIONS |
|---|---:|---:|---:|---:|
| HTTP/1.1 | 0,695 s | 25,018 s | 6 | 1 409 + 1 409 |
| HTTP/2 | 0,643 s | 5,968 s | 32 | 1 409 + 1 409 |

À volume et latence fixés, HTTP/2 réduit ici le délai de 76 %. Les mêmes requêtes restent nécessaires. Cette expérience isole un effet de concurrence, sans prédire les performances d’un fournisseur réel. Le serveur synthétique ne valide pas les signatures.

## Changements et couverture

| Parcours | Changement intégré | Validation et limite |
|---|---|---|
| Web et application Web installée | Formulaire allégé, chargement du lecteur en parallèle de la connexion, ZIP et sauvegarde V2 à la demande. Compression gzip des ressources publiques par la passerelle. | 40 ressources et 475 986 octets avant compression. Estimation gzip de 156 206 octets, soit 71 % de moins que le site actuel hors en-têtes. À confirmer après déploiement avec transmission de Accept-Encoding. |
| Tous les clients portables | Priorité aux objets courts pour faire apparaître tôt les dossiers. La taille sert uniquement à ordonner les lectures. | Premier dossier environ 78 % plus tôt dans les deux profils. Toutes les autorisations et validations restent obligatoires. |
| Windows | Le lanceur utilise Edge ou le navigateur local. Préchargement des modules différés après le chargement pour éviter leur indisponibilité quand le serveur local s’arrête. | Profil boucle locale testé. Windows et Edge natifs non testés. Le trajet S3 reste celui du navigateur. |
| Android | Canal natif limité au journal IDrive signé, 20 lectures sur petit écran avec réseau adapté. | Essai précédent du code Java sur JVM de bureau en 9,23 s. Ce résultat ne mesure pas un téléphone. La nouvelle version du formulaire devra être incorporée dans une nouvelle APK. |
| Linux | Canal natif réservé à la fenêtre WebKitGTK privée, plafond de 24 lectures. | Injection testée sous WebKitGTK. Aucun chronométrage réel de ce binaire dans cet audit. Le navigateur classique Linux suit la ligne Web. |
| Autres navigateurs et appareils | Repli Web commun sans dépendance au pont natif. | Firefox, Safari et iOS non chronométrés. Aucune extrapolation à leur gestion des connexions. |

Le chargement différé et gzip réduisent le coût avant la saisie et déplacent certains téléchargements au moment de leur utilisation. Le corps d’une réponse S3 ne transite pas par la passerelle. La compression ne réduit donc pas le nombre de lectures du journal.

## Décisions pour la suite

1. **Priorité au trajet navigateur–S3.** Vérifier avec le fournisseur si une origine compatible HTTP/2 est disponible pour le même stockage, avec la bonne région de signature, TLS et CORS. Comparer à données identiques avant de changer une configuration. Le fournisseur et les données restent inchangés.
2. **Si HTTP/1.1 reste imposé**, étudier sur un espace synthétique un index distant chiffré par lots. Un premier appareil n’en bénéficie que si un autre client a déjà publié un index valide. Avant activation, démontrer que l’index ne donne accès à aucun objet refusé, détecte remplacements et suppressions et reste compatible avec les anciens clients. Rejeter le lot au moindre doute. Aucun regroupement distant n’est activé.
3. **Pour les reconnexions**, un cache local chiffré pourrait accélérer l’aperçu sur appareil de confiance. Il ne garantit ni l’autorisation actuelle ni l’identité du contenu. Ne pas ouvrir les fichiers ou les écritures à partir de cette seule vue. Ce cache n’aide pas un navigateur vierge.
4. **Écarter les raccourcis sans preuve.** Les URL présignées temporaires testées précédemment ont réduit les OPTIONS à quatre sans gain global démontré. Ne pas augmenter arbitrairement la concurrence, contourner les permissions, supprimer des événements ni transférer les clés au serveur GUUU.

Avant toute annonce de gain global, alterner les deux versions sur le même appareil et le même réseau, avec des essais à froid et à chaud séparés. Relever au minimum la médiane, le p95, les erreurs, le premier dossier, l’accès effectif aux fichiers et le protocole S3. Un test de révocation ou de corruption doit toujours échouer sans publier de session.

## Reproduction locale sans compte

Depuis la racine du dépôt, après installation des prérequis du [catalogue navigateur](tests/browser/README.md).

```bash
node tests/browser/cold-https.mjs --delay=50
node tests/browser/cold-https.mjs --delay=50 --http2
node --test portable/tests/{native-journal,signing,opening,screen-wake,transfers}.mjs
(cd gateway && python3 -B -m unittest -q)
```

Le diagnostic facultatif du [client portable](portable/tests/README.md) ne conserve que des compteurs et durées. Éviter les exports HAR et les journaux d’en-têtes signés. Les références techniques ont été consultées le 17 décembre 2026.
