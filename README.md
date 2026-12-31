# GUUU · Guide utilisateur

**[Endmii Community & Commercial License 1.0](LICENSE) · Code source accessible** — Entrée en vigueur à la publication publique de la RC57 contenant cette licence. Les versions antérieures, dont la RC56, restent hors périmètre. Usage personnel ou professionnel interne, auto-hébergement et forks gratuits sous conditions. Pour commercialiser GUUU, accepter la licence par écrit. Au-delà de 10 000 € HT de recettes admissibles par exploitant et par année civile, [contrat signé](legal/COMMERCIAL.md) et [5 % sur le seul excédent](legal/ROYALTIES.md), sauf forfait convenu. [FAQ et contact](legal/FAQ.md) · [Droits tiers](THIRD_PARTY_NOTICES.md).

**RC58** — Sous Windows, GUUU peut rouvrir un profil importé après un changement de port. Si le repère local manque, le journal complet doit correspondre exactement au profil. La RC58 reprend expressément la [licence Endmii 1.0](LICENSE) et fournit les [notices tierces](THIRD_PARTY_NOTICES.md) dans les [six distributions](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58). Les codecs sont identiques à ceux de la RC57.

**Nouveauté RC56** — Le [partage permanent autonome](PARTAGE_AUTONOME.md) permet de lire une sélection publiée quand le propriétaire est hors ligne. Le relais et la copie chiffrée nécessitent une configuration séparée. Cette option expérimentale reste désactivée par défaut. Les anciens liens restent utilisables.

**Nouveautés RC55** — Sous la fiche d’un film, parcourez les cartes de la saga ou, à défaut, celles du dossier parent. **Lire** démarre au film choisi. [Navigation et synchronisation](MEDIA_V2.md#films-associés).

**Analyses cumulatives** — Chaque analyse complète les fiches de la même œuvre. **Arrêter l’analyse** conserve les enrichissements déjà enregistrés.

**Depuis une série ou un album**, choisissez **Voir la fiche** sur un épisode ou une piste. Retrouvez le groupe complet sous la fiche et les autres œuvres de la saga lorsqu’elle est identifiée.

**Recherche en ligne** — [Pauses des services et budget de métadonnées](MEDIA_V2.md#pauses-et-budget). Laissez le budget vide pour le mode automatique.

**Collections** — [Coffrets mixtes et lecture en série](MEDIA_V2.md#coffrets-mixtes-et-lecture-en-série). Pour actualiser une collection, analysez le dossier du coffret complet.

**Pistes et affiches** — [Analyse des pistes, affiches et préchargement](MEDIA_V2.md#médiathèque-rc46). Les réglages et le bilan détaillé se trouvent en bas de page.

**Médiathèque RC55** — Le client distingue mieux les titres, années et numéros de volet dans les intégrales. Pour actualiser une sélection, utilisez **Analyser** dans Fichiers. Le [bilan](MEDIA_V2.md#recherches-et-publication) sépare le classement local et les recherches en ligne.

**Rangées complètes** — Les rangées de pays, studios et réalisateurs permettent de parcourir tous leurs titres horizontalement, même si les mêmes œuvres figurent ailleurs.

**Navigation vidéo** — Dans Médias → Vidéos, faites défiler les genres horizontalement. Ouvrez une saga pour lire sa présentation et explorer les autres œuvres du même studio, du même réalisateur ou du même genre. [Détails et limites](MEDIA_V2.md#collections-rc45).

GUUU chiffre vos fichiers sur votre appareil avant de les envoyer vers votre stockage S3. Un **bucket** est un conteneur de stockage. Un **espace GUUU** est un coffre chiffré dans ce conteneur. Plusieurs espaces peuvent partager un bucket si le fournisseur sait isoler leurs droits.

**Une application GUUU et un stockage S3 suffisent.** Le site Web permet aux personnes sans application d’ouvrir les liens dans leur navigateur. Vous pouvez héberger vous-même cette interface statique.

[Ouvrir GUUU sur le Web](https://guuu.fr/portable/) · [Télécharger la RC58](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) · [Fichiers sur main](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) · [Guide technique](DEVELOPPEMENT.md)

> **La RC58 est une préversion pour Linux, Windows, le Web et Android.** Le site public peut servir une version antérieure. Commencez avec des fichiers de test et gardez une copie indépendante de vos données.

**Quelle interface utilisez-vous ?** Les parcours ci-dessous décrivent le client portable RC58. Si vous avez installé la RC17, le menu **Gérer le compte** rassemble encore les actions. Consultez le [guide de la RC17](https://github.com/guomangu/endmii/blob/v0.1.0-rc17/README.md) pour retrouver ses libellés. La présence d’une fonction dans ce guide ne garantit pas sa disponibilité dans le téléchargement RC17 ou sur le site public.

## Cloud collaboratif en expérimentation

Pour retrouver un projet et un PDF annoté après une rotation, suivre la [reprise du Drive sur profil vierge](collaboration/README.md#reprendre-le-drive-sur-un-profil-vierge).

La [recette de secours PostgreSQL et S3](collaboration/README.md#secours-postgresql-et-s3) restaure le jeu synthétique sur un relais neuf, après arrêt de la source.

Le [Drive de laboratoire relié à Axum](collaboration/README.md#espaces-depuis-le-drive) permet de créer des espaces et des documents avec des comptes fictifs. Lancer `bash collaboration/check.sh --drive` depuis la racine. Le Drive ordinaire reste indépendant du relais.

Le [guide des pilotes locaux](tests/CLOUD_PILOTES.md) présente l’éditeur TXT et Markdown, la [coédition chiffrée entre trois profils](tests/team/README.md#trois-profils-chiffrés), les documents riches, les annotations PDF, les projets et l’agenda. Utiliser uniquement des données fictives. Ces outils sont séparés du Drive et ne font pas partie des distributions RC58. Voir les [résultats et limites](tests/CLOUD_QUALIFICATION.md) et le [prévol DOCX](tests/docx/README.md).

L’[éditeur Équipe sous Axum](collaboration/README.md#essayer-léditeur) se teste localement dans plusieurs profils Chromium avec des kits temporaires sans jeton et une connexion OIDC simulée. [Choisir parmi quatre documents et définir leur format](collaboration/README.md#choisir-le-format) avant la première publication. Voir l’[invitation nominative](collaboration/README.md#invitation-nominative), le [retrait d’un appareil](collaboration/README.md#retrait-et-rotation) et les [conditions de fermeture et de reprise](collaboration/README.md#fermeture-et-reprise). Voir aussi le [transfert chiffré de notes](collaboration/README.md#copier-une-note-entre-les-espaces).

Le [pilote PostgreSQL et Axum](collaboration/README.md) prend en charge les notes, les documents riches, les annotations PDF et les projets. Les [instantanés chiffrés](collaboration/src/README.md#instantanés-yjs) permettent de reprendre les notes et les documents riches. Le pilote teste leur stockage sur un simulateur S3 local, sans accès à un compte réel. Sur demande, le [partage de curseurs](collaboration/src/README.md#présence-éphémère) expire après six secondes. Le pilote teste aussi la connexion OIDC dans Chromium avec un fournisseur fictif local, une attestation MFA simulée et une preuve signée par l’appareil. Le [banc de charge local](collaboration/tests/README.md#charge-et-reprise) contrôle la convergence après interruption du relais. Une [recette sur une note partagée](collaboration/tests/README.md#concurrence-sur-une-note) teste aussi la reprise de 1, 5 et 20 éditeurs après expiration de leurs sessions.


## Médiathèque

Dans **Médias**, parcourez les familles du sommaire, filtrez les affiches puis revenez à votre position après consultation. **Gérer la bibliothèque** regroupe les réglages avancés. Une seule carte représente une œuvre sur toute la page. Pour retrouver les autres appartenances, ouvrez leur rubrique ou utilisez **Voir tout**. Les raccourcis **Images**, **Musique** et **Vidéos** ouvrent chacun une médiathèque filtrée, même avant la première analyse. Les saisons et la distribution se parcourent horizontalement. Sur une série organisée en arcs, passez de **Par arcs** à **Tous les épisodes** sans relancer la recherche. Pour réexaminer un classement ou compléter une fiche, relancez **Analyser ce dossier** depuis le Drive. Vous pouvez conserver le catalogue et les caches.

1. Dans **Fichiers**, ouvrez le dossier et choisissez **Analyser ce dossier**. Vous pouvez aussi analyser une sélection.
2. Au premier scan, choisissez **Autoriser les fiches automatiques** pour envoyer des titres à TVmaze et Wikidata depuis cet appareil. Ces services voient votre adresse IP. Les originaux restent dans le coffre. **Rester hors ligne** conserve le classement par dossiers et noms.
3. Ouvrez **Médias** pour parcourir les œuvres. La barre des transferts indique le classement, les recherches en ligne et les résultats réutilisés. Vous pouvez continuer à naviguer pendant ce temps.

**Catalogue partagé** — Dans **Médias → Gérer la bibliothèque**, le propriétaire peut synchroniser son catalogue chiffré. Un autre appareil autorisé reçoit les fiches sans lancer de recherche externe. Le bilan distingue analyse locale, publication et réception. Les dossiers numérotés d’une saga servent à ordonner les films, même si les fichiers portent tous le nom `video.mkv`. Voir le [guide du catalogue partagé](MEDIA_V2.md#catalogue-partagé-et-sagas).

L’analyse actualise le Drive avant de parcourir les sous-dossiers. Si le réseau est indisponible, **Analyse partielle** signale le report. La reprise est automatique au retour du réseau dans une session ouverte. Le bilan distingue les fichiers, les œuvres et les épisodes. Dans la version de développement, les ajouts sont comptés même si un autre épisode disparaît. Ouvrez **Fichiers à vérifier et exclusions** pour comprendre les écarts.

En mode **Par fichier**, seule une image propre au fichier peut apparaître. Une carte sans miniature garde son titre et ses commandes. Les nouveautés s’affichent dès la fin de l’interaction avec la vue. Un titre incertain reste local. Les options de confidentialité permettent de désactiver les recherches ou d’exclure un dossier. Voir [le guide du catalogue](MEDIA_V2.md).

**Mise à niveau depuis la RC17** — conservez votre kit de récupération avant la première ouverture. La RC29 modernise le repère local du journal. La RC17 ne peut plus déverrouiller ce profil local après migration. Rouvrez-le avec la RC31. Le stockage distant reste inchangé pendant cette ouverture.

## Nouveautés de la RC31

Le classement démarre dans le Drive et les recherches continuent en arrière-plan tant que le coffre est ouvert. Les rangées conservent leur position quand un autre appareil ajoute des fichiers. Les dossiers de saisons et de bonus sont mieux distingués.

### Rappel de la RC30

La médiathèque sépare désormais les rangées de cartes de la liste du Drive. Le classement reconnaît mieux les plages d’épisodes, les éditions et les crédits multilingues.

### Rappel de la RC29

Dans **Médias → Plan et suivi**, choisissez **Gérer les sources** pour ouvrir les réglages. Le bilan distingue le mode local, les sources autorisées, les sources non autorisées et celles qui sont indisponibles sur cet appareil. Ouvrir les réglages ne transmet aucun titre.

### Rappel de la RC28

- **[Media Center V2](MEDIA_V2.md)** — dans Médias → Organiser, explorez les œuvres par univers, genre, artiste ou saison. Enregistrez vos vues hors ligne et corrigez les associations depuis les fiches. Les originaux restent à leur emplacement.
- **Second appareil** — le propriétaire peut synchroniser séparément les décisions et les réponses réutilisables. Les autorisations restent locales.
- **Métadonnées** — consultation ponctuelle des éditions et pistes MusicBrainz et de l’index Cover Art Archive dans le Drive GTK identifié. iTunes France propose des liens texte sur demande. Voir le [bilan des API](MEDIA_API_QUALIFICATION.md).
- **Transferts Linux** — lors d’une reprise après saturation du disque, le client vérifie les octets déjà écrits avant de poursuivre. Voir aussi les [changements précédents](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc27).

### Rappels de la RC24

- **Reconnexion multiappareil sans effacer le profil (J1–J4)** : repère local chiffré **v2** (`local-anchor.js`), réconciliation CAS entre onglets, synchronisation bornée en fin de lot et relecture intégrale (`verifySources=true`) pour `verifyFullJournal`.
- **Import rapide de petits fichiers et arborescences massives (T1–T6, J5)** : parallélisme inter-fichiers borné (≤ 256 Kio), suppression du plafond de 10 000 fichiers (Web, glisser-déposer, sélecteur natif Fedora), arrêt propre des écritures en vol, compteurs stricts, index privé O(1), coordinateur global de saturation S3 et capacité étendue au-delà de 100 000 événements (`GUUUTR02`).

### Rappels des RC22–RC23

La RC22 corrige les coupures et la durée qui augmente pendant la lecture de certains MKV sur Fedora. La conversion audio en Opus calcule maintenant les positions à partir des échantillons encodés. Consultez les [essais et limites](QUALIFICATION.md) et le [guide d’auto-hébergement](AUTO_HEBERGEMENT.md).

**Boutons inactifs après mise à jour du site** — terminez vos transferts, fermez les anciennes fenêtres GUUU, puis rouvrez le site et forcez le rechargement avec Ctrl + Maj + R sur ordinateur. Conservez les données du site, qui peuvent contenir vos profils locaux. Le ZIP RC22 sépare les scripts des différentes versions.

**Associer Fedora au Web** — depuis le Drive ouvert, ouvrez les paramètres des appareils, lancez l’association et choisissez **Copier le code**. Dans le navigateur, cliquez sur **Ouvrir un code, un lien ou un fichier**, collez le code entier puis vérifiez le stockage indiqué. Comparez les douze chiffres affichés sur les deux appareils avant de confirmer des deux côtés. Ces chiffres servent uniquement à la comparaison. Gardez les deux fenêtres ouvertes et générez un nouveau code si les deux minutes sont écoulées.

Pour ouvrir un code sans visiter le site d’envoi, collez-le dans GUUU. GUUU1 conserve le lien historique complet. GUUU2 permet un accès direct sans site public. Si vous avez seulement le fragment d’un ancien lien et que GUUU vous demande l’adresse d’origine, indiquez l’adresse exacte fournie par l’émetteur, avec le port éventuel, le chemin et la barre finale. Si la vérification échoue, demandez le lien complet. Ne transmettez ni le code ni le fragment à un service de dépannage.

Dans le Drive installé sous Fedora, ouvrez le dossier de destination, puis **Importer un dossier**. Sélectionnez une seule racine et vérifiez le récapitulatif avant l’envoi. Les dossiers vides et les homonymes dans des dossiers distincts sont conservés. Une source modifiée ou un lien symbolique demande une nouvelle sélection. Sur le Web, certains sélecteurs ne signalent pas les dossiers vides. Pour des fichiers indépendants, utilisez **Importer des fichiers**.

## Installer GUUU comme application Web

Ouvrez [guuu.fr/portable/](https://guuu.fr/portable/) ou [votre propre instance HTTPS](#web-autonome) dans Chrome. Utilisez **Installer GUUU** en haut de page quand Chrome le propose, puis confirmez. Vous pouvez aussi passer par le menu d’installation du navigateur. Sur l’appareil, lancez ensuite **GUUU** depuis le menu des applications ou l’écran d’accueil. Le raccourci ouvre une fenêtre dédiée sans reprendre de lien privé.

L’application Web nécessite une connexion pour accéder à S3. En cas de coupure, rétablissez le réseau puis choisissez **Réessayer**. Évitez de fermer la fenêtre pendant un transfert. L’installation ne confère pas les services de fond natifs de Fedora ou d’Android.

## Quel parcours choisir ?

| Votre situation | Par où commencer |
|---|---|
| Je veux installer GUUU | [Téléchargements et installation](#installation) |
| Je suis déjà connecté sur un autre appareil | [Associer mes appareils](#appairage) |
| J’ai reçu un lien à usage unique | [Recevoir mon accès](#lien-unique) |
| Je possède mes accès S3 | [Créer ou rouvrir mon coffre](#connexion) |
| Je gère le bucket pour mes amis | [Préparer un compte privé](#gestionnaire) |
| J’ai reçu un fichier .guuuaccount | [Activer mon espace personnel](#activation) |
| J’ai reçu un fichier .guuuinvite | [Accepter une invitation historique](#accepter-une-invitation) |
| Je veux importer, regarder ou écouter | [Utiliser la bibliothèque](#bibliotheque) |
| Je change d’appareil ou de stockage | [Sauvegarder et restaurer](#sauvegarde) |
| Je prépare une mise à jour ou un retour arrière | [Compatibilité, migration et reprise](COMPATIBILITE.md) |
| Je rencontre une erreur | [Dépannage](#depannage) |
| Je veux comprendre les protections | [Trois stratégies sans serveur central](#strategies) |

## Ouvrir le Drive

Choisissez **Se connecter**. GUUU vérifie l’historique chiffré des modifications avant de donner accès aux fichiers. Quand il ne peut pas confirmer que les droits sont uniformes, il lit directement les événements sans utiliser d’index global. Un ancien index peut encore exister dans le stockage. Retirer un droit ne rappelle pas les copies déjà obtenues.

Les versions RC17 proposent encore une reconstruction manuelle de l’index. Sur ces versions, privilégiez **Lecture intégrale du journal sans index** si les droits varient ou sont inconnus. Consultez les [mesures et limites](PERFORMANCE_DRIVE.md) et les [contrôles de qualification](QUALIFICATION.md).

<a id="installation"></a>
## Télécharger et installer

La [RC58](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) réunit les six distributions. Le RPM et le DEB portent la révision 58, et l’APK signé le code 58.

| Plateforme | Fichier ou accès | Installation |
|---|---|---|
| Android 9 et plus | [APK RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu-android.apk) | Transférez le fichier sur le téléphone. Ouvrez-le depuis Fichiers. Autorisez ponctuellement cette source si nécessaire, installez puis retirez cette autorisation. Gardez Android System WebView à jour. |
| Windows x64 | [Archive ZIP RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu-windows-x86_64.zip) | Extrayez tout le ZIP. Lancez **guuu-windows.exe**. Le navigateur ouvre une adresse locale. **guuu.exe** est l’outil en ligne de commande. |
| Fedora 44 et 45 x86-64 | [RPM RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu-0.1.0-58.fc44.x86_64.rpm) | Ouvrez le RPM dans le gestionnaire de logiciels, puis lancez GUUU depuis le menu des applications. |
| Debian 13 amd64 | [DEB RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu_0.1.0-58_amd64.deb) | Installez le paquet avec le gestionnaire de logiciels, puis lancez GUUU. |
| Linux x86-64 | [Archive Linux RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu-0.1.0-linux-x86_64.tar.gz) | Extrayez le dossier et lancez `./guuu-0.1.0/usr/bin/guuu-desktop --drive`. Vérifiez les [bibliothèques système requises](packaging/USAGE.md). |
| Navigateur et site autonome | [Accès immédiat](https://guuu.fr/portable/) · [ZIP RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/guuu-web.zip) | [Servir le contenu du ZIP sous HTTPS](#web-autonome) pour un navigateur ou une installation PWA. |

Le menu Fedora (RC58) ou Debian (RC58) ouvre directement le Drive intégré. L’action **Bureau complet** garde les outils locaux. Pour diagnostiquer une ancienne installation Fedora, comparez `command -v guuu-desktop` et `/usr/bin/guuu-desktop`. Un fichier personnel `~/.local/share/applications/guuu.desktop` peut masquer le lanceur du paquet. Pour tester la version du paquet, ouvrez `/usr/bin/guuu-desktop --drive`.

**Vidéo sous Linux.** Cliquez sur l’icône dans le coin supérieur gauche de la vidéo. Le lecteur agrandit la fenêtre en conservant la surface de lecture et les sous-titres. Déplacez le pointeur pour retrouver les commandes. Échap revient au lecteur en fenêtre.

Le formulaire **Se connecter** d’un profil portable est distinct du coffre local historique. Sur Android, Windows et le Web, ce client s’ouvre directement. Vous pouvez l’utiliser sans bureau Linux actif. Le site distribue les fichiers de l’interface. Les requêtes de stockage vont de votre appareil à votre fournisseur.

**Mise à jour Android.** La RC58 (code de version 58) conserve le certificat de la RC17, différent de celui de la RC8. Si Android refuse la mise à jour, vérifiez d’abord que vous pouvez rouvrir le coffre depuis un autre appareil. Une désinstallation peut effacer les réglages locaux. Gardez vos accès, vos kits et vos clés de récupération hors du téléphone.

**Vérifier le téléchargement.** Comparez chaque fichier au [manifeste SHA256SUMS de la RC58](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc58/SHA256SUMS).

```powershell
Get-FileHash .\guuu-windows-x86_64.zip -Algorithm SHA256
```

```bash
sha256sum guuu-android.apk
# Depuis le répertoire contenant le paquet de votre distribution
sudo dnf install ./guuu-0.1.0-58.fc44.x86_64.rpm
# ou, sur Debian
sudo apt install ./guuu_0.1.0-58_amd64.deb
```

<a id="web-autonome"></a>
### Héberger GUUU sur le Web

1. Vérifiez l’empreinte de `guuu-web.zip` et extrayez son contenu dans un répertoire neuf. Servez directement `index.html` et ses fichiers voisins sous HTTPS. Choisissez la racine `/`, `/portable/` ou un chemin tel que `/apps/drive/`. Gardez la barre finale. L’ouverture locale avec `file://` ne convient pas.
2. Sur un domaine de confiance, autorisez [l’origine exacte dans CORS](DEVELOPPEMENT.md#cors-s3), sans inclure le chemin. Préférez un domaine réservé à GUUU. Si la page signale un autre service worker, la lecture par plages est désactivée. Conservez les données du navigateur et utilisez une origine dédiée.
3. Vérifiez avec un coffre de test la connexion, la lecture et l’ouverture d’un lien dans un second navigateur. Configurez ensuite [l’adresse publique des nouveaux liens](#choisir-le-domaine-des-liens). L’accès direct à S3 fonctionne sans serveur GUUU supplémentaire. La [passerelle Python et SQLite](gateway/README.md) reste séparée et facultative pour les fonctions qui utilisent un service de partage.

**Avant de changer de domaine ou de port**, terminez les transferts et gardez l’ancienne instance accessible. Le profil du navigateur est lié à son origine. Vérifiez que vous disposez de vos accès S3, de la référence du coffre et du mot de passe ou d’un moyen de récupération. Connectez la nouvelle instance par association ou saisie manuelle. Vérifiez le contenu et rouvrez le profil après fermeture avant d’oublier l’ancien. Les liens déjà diffusés conservent leur adresse d’origine. Gardez cette adresse disponible ou distribuez de nouveaux liens.

<a id="connexion"></a>
## Créer ou rouvrir mon coffre

**Appareil personnel uniquement**

- Pour une connexion ponctuelle, laissez **Sauvegarder les identifiants sur cet appareil** décoché.
- Avec **Sauvegarder les identifiants sur cet appareil**, GUUU protège les paramètres S3 avec votre mot de passe. À la prochaine ouverture, sélectionnez le coffre si nécessaire, saisissez son mot de passe puis choisissez **Se connecter**. Le stockage doit rester accessible.
- Après vérification du coffre, sur un appareil compatible, vérifiez le compte et le serveur affichés. Choisissez **Garder la saisie manuelle** pour conserver uniquement le profil chiffré, ou cochez **Sauvegarder le mot de passe** puis confirmez. Ce choix concerne ce compte sur cet appareil et ne figure pas dans le profil exporté.
- Sur le Web et en PWA HTTPS, confirmez également la demande dans le gestionnaire du navigateur. Sur un profil déjà enregistré, cette option se trouve aussi sur l’écran de déverrouillage et dans **Paramètres → Sécurité**.
- Dans la RC32 Web ou PWA HTTPS, **Me connecter automatiquement sur cet appareil** autorise une tentative silencieuse au démarrage pour le profil vérifié. Un mot de passe déjà sauvegardé ne donne pas cet accord. Le navigateur peut exiger une intervention. Désactivez ce choix dans **Paramètres → Sécurité**. Un autre navigateur ou une autre origine dispose de ses propres réglages.
- **Verrouiller** suspend la connexion automatique. Après sélection du profil, laissez la réactivation décochée pour une seule ouverture ou cochez **Réactiver la connexion automatique après ce déverrouillage**. Sur un appareil partagé, laissez cette option désactivée.
- Au retour, sélectionnez le profil. **Remplir avec le gestionnaire** vous laisse vérifier la saisie avant de cliquer sur **Se connecter**. **Déverrouiller avec le gestionnaire** lance aussi la connexion après votre accord. Si le champ est déjà rempli, utilisez directement **Se connecter**. Le navigateur décide de la conservation et peut synchroniser le mot de passe. Si la fonction est absente ou refusée, utilisez le remplissage habituel ou la saisie manuelle. Pour retirer la copie du gestionnaire, supprimez aussi son entrée dans les paramètres du navigateur.
- Dans l’APK Android, la sauvegarde des accès S3 laisse le mot de passe à saisir. Pour utiliser le gestionnaire Web sur Android, ouvrez le site HTTPS dans un navigateur compatible.
- Sur le bureau Linux avec un [trousseau disponible](desktop/README.md), **Sauvegarder le mot de passe** autorise aussi l’ouverture automatique. Toute personne ayant accès à votre session déverrouillée peut alors lire vos fichiers. Fermer la fenêtre conserve ce choix. Utilisez **Verrouiller** pour imposer une saisie manuelle avant une nouvelle reprise.

**Sur Windows**, le port du lanceur change à chaque démarrage. Le lanceur RC18 conserve le profil chiffré sous votre compte Windows avec DPAPI si vous demandez sa sauvegarde. Le mot de passe GUUU reste nécessaire. Dans la RC18, **Paramètres → Mon compte → Télécharger mon profil** permet aussi de conserver une copie indépendante lorsque cette option est proposée. Avec le lanceur RC17, utilisez **Gérer le compte → Télécharger mon profil** puis importez manuellement ce fichier à la prochaine ouverture. Conservez votre copie jusqu’à vérification de la réouverture. Exportez-le à nouveau après une rotation des accès ou pour actualiser le repère du journal. L’oubli dans GUUU laisse les fichiers téléchargés sur le disque. Supprimez séparément les exemplaires devenus inutiles.

**Oublier cet appareil** retire le profil choisi localement. Gardez vos coordonnées et vos accès S3 séparément. Effacer les données du site, changer de navigateur ou quitter une session privée peut imposer de tout ressaisir. La protection locale ne protège pas contre un script malveillant actif pendant la connexion. Un ancien indice d’adresse ne contient pas les clés nécessaires à la reprise.

Si GUUU signale un historique des modifications différent du repère enregistré, interrompez les écritures. Un retour à une ancienne copie ou des ajouts concurrents peuvent provoquer cette alerte. Vérifiez le bon emplacement, comparez le journal à une référence indépendante et contrôlez les derniers fichiers avant de recréer un profil. Conservez l’ancien repère durant ce contrôle.

Sans profil enregistré, choisissez **Se connecter**, **Je crée mon espace**, **J’active un accès reçu** ou **Ouvrir un lien ou un fichier**. Pour récupérer un coffre, ouvrez **Mot de passe oublié ?**. Sur chaque appareil, utilisez les mêmes coordonnées et le même identifiant GUUU. Les clés S3 donnent accès au stockage. Votre mot de passe GUUU déchiffre le coffre sur cet appareil. Seuls les fichiers importés dans cet espace GUUU apparaissent dans **Mon Drive**.

Utilisez l’adresse HTTPS du stockage avec le nom du bucket en premier. Par exemple, `https://mes-fichiers.s3.eu-west-1.amazonaws.com`. Avec IDrive e2, vous pouvez aussi saisir le point de terminaison seul, par exemple `s3.eu-west-4.idrivee2.com`, puis le nom du bucket dans le champ séparé. Pour un coffre existant, gardez l’adresse utilisée à sa création, même si le fournisseur propose un autre nom pour le même stockage.

Si vous collez une adresse reconnue avec le bucket dans le chemin, comme `https://s3.eu-west-1.amazonaws.com/mes-fichiers`, GUUU peut proposer l’adresse avec le bucket dans le nom d’hôte. Vérifiez le fournisseur, le nom complet et la région dans votre console S3. **Utiliser cette adresse et cette région** remplace les deux champs sans vous connecter. Cette action efface les clés et le mot de passe saisis, le choix du coffre et le choix de mémorisation. Corrigez la région si nécessaire, sélectionnez à nouveau le coffre ou indiquez son préfixe, puis saisissez vos secrets et lancez la connexion séparément.

Sans proposition, demandez au fournisseur une adresse HTTPS compatible. Ne collez ni URL signée ni chemin de fichier. GUUU ne suit pas les redirections S3. Sur un grand Drive, le compteur indique combien d’entrées de l’historique chiffré ont été traitées. Vous pouvez annuler la connexion puis corriger un champ.

Après un refus ou une annulation, ressaisissez les deux clés S3 et le mot de passe ou la clé de récupération. Vérifiez aussi l’adresse du stockage, la région et l’identifiant. **Tout effacer** les retire. Si vous rechargez la page, seuls l’adresse valide, l’identifiant et la région saisie peuvent revenir dans cet onglet. GUUU ne place ni mot de passe ni clés S3 dans ce brouillon. Le gestionnaire de mots de passe de l’appareil a ses propres réglages.

### Ouvrir une copie v1 dans un autre bucket

Dans la RC17, renseignez l’adresse, la région et les clés du **nouveau** stockage. Dépliez **Ouvrir un coffre existant** et choisissez **Rechercher les coffres**. Si vous connaissez le préfixe, collez-le directement, y compris le dernier `/`. Une référence v1 commence par `guuu-portable-v1/` et contient 64 caractères hexadécimaux minuscules. L’alias est facultatif. Utilisez votre mot de passe habituel ou le parcours de récupération.

La recherche exige le droit de lister les préfixes. La saisie directe exige toujours les droits sur les objets et le journal du coffre. Si le préfixe a été renommé, retrouvez la référence originale avant de poursuivre. Ne créez pas de coffre pour contourner une erreur d’ouverture.

**Avant toute écriture**, vérifiez la destination et la date des dernières opérations. Sur un nouvel appareil, une ancienne copie valide peut sembler à jour. Conservez la source, évitez les écritures concurrentes et renouvelez les autorisations, invitations et liens rattachés à l’ancien fournisseur. Les anciens clients peuvent continuer à pointer sur la source.

### Créer un coffre portable v2

Dans la RC18, choisissez **Je crée mon espace**. GUUU détermine le format sans demander de numéro de version.

- **Avec un identifiant**, vous pourrez retrouver le coffre par son nom sur ce stockage. Privilégiez ce choix pour conserver la compatibilité avec les anciens appareils.
- **Sans identifiant**, utilisez un stockage vide et des applications récentes. Si le client propose ce choix, conservez la référence avant de confirmer la création. Si GUUU détecte un coffre ou ne peut pas vérifier les emplacements, recherchez le coffre existant ou demandez les droits nécessaires.

Si les clés S3 changent sur le même stockage, verrouillez le compte puis choisissez **Mettre à jour mes accès**. Conservez les anciens accès jusqu’à ce que vous ayez rouvert le profil avec les nouveaux. La mise à jour locale ne révoque aucune clé chez le fournisseur.

Dans la RC17, cochez **Créer un coffre portable v2** uniquement si vos appareils disposent du lecteur compatible. Sans cette option, la création reste en v1. Un coffre existant garde son format. La version d’une archive de sauvegarde est indépendante de celle du coffre.

Conservez le préfixe `guuu/v2/<identifiant>/` et mettez la clé de récupération à l’abri séparément avant de confirmer. L’identifiant est aléatoire. Le nom et le fournisseur ne permettent pas de le recalculer. Pour rouvrir le coffre, utilisez **Ouvrir un coffre existant** avec le préfixe ou la recherche.

Si la création est interrompue, vérifiez d’abord ce préfixe. Si seule l’enveloppe `account.key` a été enregistrée, choisissez la réparation du descripteur manquant après authentification. Si le descripteur est présent mais invalide, conservez la copie intacte et contrôlez votre sauvegarde. Ne remplacez jamais l’enveloppe à l’aveugle.

<a id="préparer-le-secours-du-propriétaire"></a>

### Récupérer mon compte

Depuis le coffre ouvert, choisissez **Paramètres → Sauvegarde et restauration → Récupérer mon compte**. Téléchargez la référence, puis choisissez **Enregistrer les informations de récupération** avec un mot de passe distinct. Gardez la clé de récupération séparément. La référence permet de comparer l’empreinte des informations de récupération, sans garantir que la copie est la plus récente.

Ce fichier sert à retrouver l’accès au compte. Il ne contient ni l’historique des modifications ni les fichiers. Si `account.key` manque, indiquez les coordonnées S3 et le secret du coffre, puis ouvrez **Ouvrir un coffre existant → Restaurer les informations de récupération**. Vérifiez le kit et le préfixe avant de confirmer. Contrôlez ensuite l’historique des modifications et les fichiers. Une ancienne copie des informations de récupération peut rendre un ancien mot de passe utilisable. Renouvelez le kit après changement de secret. Si la clé maîtresse est compromise, rechiffrez les données dans un nouveau coffre.

### Changer de stockage

1. Vérifiez le quota, les frais de transfert, le chiffrement côté fournisseur et les droits sur un espace de test. Vérifiez qu’une création conditionnelle refuse réellement d’écraser un objet. Gardez une sauvegarde indépendante.
2. Sur le coffre source, choisissez **Paramètres → Stockage → Changer de stockage**, entrez les nouveaux accès puis **Comparer les inventaires**. Contrôlez les deux adresses et le volume. Prévoyez plusieurs lectures complètes.
3. Arrêtez les écritures sur tous les appareils. Confirmez puis choisissez **Copier et vérifier**. En cas d’interruption, relancez la comparaison avec les mêmes accès. Les objets présents sont contrôlés de nouveau. En cas de divergence, conservez les deux copies et examinez le conflit.
4. Sans fermer les paramètres, choisissez **Tester l’ouverture de la copie**. GUUU lit le premier bloc d’un fichier non vide. Si aucun fichier ne contient de données, il actualise la liste. Vérifiez l’adresse et les nombres de fichiers et de dossiers affichés. Si le test échoue, la source reste active. Avant confirmation, annuler ou fermer le compte source verrouille aussi la copie en attente sans effacer les objets copiés. Vérifiez les droits de lecture et la connexion avant de réessayer.
5. Gardez les écritures suspendues et choisissez **Basculer vers la destination**. GUUU contrôle de nouveau les deux inventaires, compare les objets et vérifie leurs empreintes, puis relit les inventaires avant de changer de compte actif. Ces lectures peuvent être facturées. Si le changement reste incertain, conservez les deux copies et vérifiez les profils locaux avant de reprendre.
6. Sur la destination, contrôlez les dossiers, les tags, les positions de lecture et un téléchargement. Renouvelez les liens et droits nécessaires. Gardez la source intacte. Si vous avez écrit sur la destination, réconciliez les changements avant tout retour à la source.

Pour renouveler uniquement les clés du même emplacement, choisissez **Mettre à jour mes accès** depuis le profil verrouillé. Vérifiez la connexion avec la nouvelle paire avant de révoquer vous-même les anciens accès.

### Coordonnées de connexion

Préparez vos accès avec ces exemples fictifs.

| Champ | Exemple ou provenance |
|---|---|
| URL du bucket | `https://mes-fichiers.s3.eu-west-4.idrivee2.com` avec le nom du bucket en premier, sans chemin |
| Région | `eu-west-4` ou la région indiquée par votre fournisseur |
| Clé d’accès et clé secrète | Paire délivrée par le fournisseur pour cette identité S3. Limitez ses droits au seul espace voulu. |
| Identifiant GUUU | Par exemple `alice`. Gardez exactement la même adresse et le même identifiant sur tous les appareils. |
| Mot de passe privé | Choisi par le titulaire, unique et long, au moins 12 caractères. Ne le confiez pas au gestionnaire. |

1. Pour retrouver vos fichiers, choisissez **Se connecter**. Dans **Mon espace S3**, vérifiez que **Espace existant** est sélectionné. Pour créer un coffre distinct, choisissez **Je crée mon espace** puis vérifiez que le formulaire indique **Nouvel espace**.
2. Renseignez les champs. Vérifiez le nom du bucket et la région avant de valider. Le premier compte connecté ne devient pas administrateur du bucket.
3. À la création, notez la **clé de récupération** et conservez-la séparément de vos accès S3. Cochez la confirmation, puis **Ouvrir mon espace**.
4. Importez un petit fichier, verrouillez le compte et reconnectez-vous. Vérifiez que vous pouvez le relire avant de transférer votre bibliothèque.

**Mot de passe perdu.** Ouvrez **Mot de passe oublié ? → Utiliser ma clé de récupération**. Dans **Mon espace S3**, vérifiez que **Récupération par clé** est sélectionné. Utilisez la même URL, le même identifiant et des accès S3 encore valides. Une clé de récupération ne remplace ni les droits S3 ni les objets supprimés. Si vous perdez à la fois le mot de passe et la clé de récupération, le gestionnaire ne peut pas retrouver le contenu pour vous.

**Ancienne connexion simplifiée.** La RC17 ne consulte plus le registre des anciennes versions. Utilisez les coordonnées S3 du compte existant et votre mot de passe. Ne recréez pas un compte pour chercher les fichiers d’un espace existant.

<a id="appairage"></a>
### Connecter un autre appareil personnel

1. Sur l’appareil connecté, ouvrez **Paramètres → Mes appareils → Ajouter un appareil**.
2. Sur votre deuxième appareil, scannez le QR code ou ouvrez le lien privé dans les deux minutes. Choisissez **Continuer**.
3. Vérifiez le compte, le stockage et les trois groupes de chiffres **sur les deux écrans**. S’ils diffèrent ou si vous n’avez pas demandé cette opération, fermez la fenêtre. Si tout correspond, acceptez sur chaque appareil.
4. Saisissez votre mot de passe GUUU sur le nouvel appareil. Si la saisie échoue, réessayez dans le même formulaire.

Par défaut, les deux appareils échangent via le stockage S3 du coffre. Vous pouvez coller le lien directement dans **Ouvrir un lien ou un fichier** sans charger le site. Si le QR échoue, vérifiez l’horloge, les droits de lecture et d’écriture sous `pair/`, les écritures conditionnelles et les [règles CORS](portable/README.md). Si votre stockage ne permet pas cet échange, ouvrez **Mes appareils → Ajouter via un service de partage → Associer via le service configuré**.

Les autorisations expirent après deux minutes. L’expiration ne supprime pas les objets. Configurez si possible une règle de cycle de vie limitée au préfixe temporaire `pair/` de ce coffre. Ne l’appliquez jamais au coffre entier.

**Réservez cette opération à vos appareils de confiance.** L’appairage transmet les clés S3 et tous leurs droits au deuxième appareil. Le mot de passe GUUU et la clé de récupération restent séparés. En cas de perte du matériel, révoquez les clés S3 concernées chez le fournisseur. Les autres appareils qui utilisent ces clés devront également les remplacer.

<a id="lien-unique"></a>
### Recevoir un compte ou une invitation par lien

Pour activer un nouveau compte, transmettez directement le kit chiffré et communiquez la phrase séparément. Pour passer par le service facultatif, le gestionnaire peut choisir **Lien à usage unique via le service de partage avancé** puis copier le lien ou montrer son QR code. Il transmet la phrase de transport séparément. Le lien reste disponible une heure au maximum. **Un kit correspond à un seul identifiant et à un seul compte.** Créez un kit et un lien distincts pour chaque nouveau titulaire. Le QR code est produit sur l’appareil.

Sur l’appareil destinataire, ouvrez le lien, puis **Continuer** lorsque vous êtes prêt. Cette confirmation consomme le lien, même si la connexion se coupe pendant la réception. Conservez le fichier reçu pour pouvoir réessayer après fermeture. Vérifiez l’origine du stockage et le compte auprès de l’expéditeur par un autre canal avant de poursuivre.

- Un **fichier d’activation du compte** permet de choisir votre mot de passe personnel et d’activer un espace préparé pour vous. Le gestionnaire doit déjà avoir configuré vos droits S3. GUUU ne crée pas d’abonnement E2 et n’impose pas de quota fournisseur.
- Une **invitation historique** encore valide donne accès à un espace existant ou à une boîte de dépôt selon le rôle attribué. L’invitation demande toujours vos propres clés S3 dédiées.

<a id="gestionnaire"></a>
## Gestionnaire du bucket · préparer un compte privé

Le gestionnaire attribue du stockage. Le titulaire administre le contenu de son espace. La personne qui contrôle le bucket peut toujours bloquer l’accès, supprimer ou remplacer des objets selon ses droits. Elle ne reçoit pas automatiquement les secrets de déchiffrement.

1. Convenez avec votre ami d’un identifiant neuf. Dans **Gestionnaire · Préparer un fichier d’activation**, saisissez le nom du bucket, son origine HTTPS, la région et cet identifiant.
2. Cliquez sur **Télécharger la politique IAM**. IAM désigne les règles de permissions du fournisseur. Le fichier décrit les droits demandés pour le préfixe de ce compte. Son téléchargement ne modifie aucun droit.
3. Dans la console du fournisseur, créez une identité dédiée sans autres autorisations. Appliquez la politique si elle est prise en charge. Vérifiez les droits hérités des groupes et les règles du bucket. Si le fournisseur propose uniquement l’accès au bucket entier, **arrêtez ici**.
4. Vérifiez avec cette identité qu’elle peut lire et créer dans son espace, qu’elle ne peut pas écraser un objet existant, supprimer un fichier, lire un autre espace ou modifier les règles du bucket. Réservez les essais aux objets de test. Le protocole automatisé pour bucket vide décrit dans [les tests de permissions](tests/permissions/README.md) ne convient pas à un bucket déjà utilisé.
5. Dans GUUU, entrez uniquement la paire de clés dédiée. Choisissez une phrase de transport forte, indépendante du futur mot de passe. Confirmez puis cliquez sur **Générer le fichier .guuuaccount**.
6. Remettez le fichier et sa phrase par deux canaux différents. Confirmez séparément l’adresse HTTPS et l’identifiant. Le fichier contient les accès S3 chiffrés. Protégez-le comme un secret.

GUUU vérifie notamment que le compte semble libre, qu’une demande de liste hors de son préfixe est refusée et qu’un objet témoin ne peut pas être remplacé. Ce contrôle ponctuel ne prouve pas tous les droits. Le fichier prépare une activation. Il ne réserve pas définitivement l’identifiant. Toute personne disposant des droits nécessaires pourrait tenter de l’activer avant son destinataire.

<details>
<summary>Compatibilité S3 et configuration du navigateur</summary>

Le client utilise les adresses HTTPS avec nom du bucket dans le nom d’hôte, les requêtes signées SigV4, les listes d’objets et les créations conditionnelles. Le fournisseur doit respecter `If-None-Match: *` et renvoyer 412 si l’objet existe déjà. GUUU conserve un témoin de contrôle dans le compte.

[Configurez CORS](DEVELOPPEMENT.md#cors-s3) pour autoriser l’origine exacte de l’application, GET et PUT ainsi que les en-têtes `Authorization`, `If-None-Match`, `x-amz-date` et `x-amz-content-sha256`. Pour révoquer un partage direct ou nettoyer une offre d’association, exposez aussi `ETag` et autorisez `If-Match` et DELETE sous les seuls préfixes concernés. Une politique restreinte du fichier d’activation ne permet pas la suppression. Sans ces droits, choisissez une courte durée dès la création. Le site public utilise `https://guuu.fr` et l’APK utilise `https://appassets.androidplatform.net`. Les lanceurs locaux peuvent employer un port variable. Vérifiez l’origine réellement utilisée. CORS permet au navigateur de communiquer avec S3. Seuls les contrôles d’identité du stockage déterminent les droits réels.

</details>

<a id="activation"></a>
## Titulaire · activer mon espace personnel

1. Dépliez **Utiliser un fichier d’activation du compte**. Dans **Ouvrir mon fichier d’activation du compte**, choisissez le fichier `.guuuaccount` et saisissez sa phrase de transport.
2. Indiquez l’URL et l’identifiant que vous avez confirmés avec le gestionnaire. N’envoyez vos accès à aucune adresse inconnue.
3. Cochez **Première activation** une seule fois. Choisissez votre propre mot de passe, différent de la phrase de transport, puis cliquez sur **Ouvrir mon Drive**.
4. Notez votre clé de récupération hors de l’appareil. Le gestionnaire n’a besoin ni de cette clé ni de votre mot de passe.
5. Pour les connexions suivantes, réutilisez le fichier d’activation, sa phrase, les mêmes coordonnées et votre mot de passe, sans cocher la première activation.

Si le compte est déjà actif alors que vous ne l’avez jamais ouvert, interrompez la procédure et contactez le gestionnaire. S’il manque le fichier d’activation ou si ses clés ont été révoquées, demandez des accès S3 de remplacement limités au même espace. Utilisez ensuite le formulaire direct.

<a id="bibliotheque"></a>
## Utiliser la bibliothèque

**Client RC18.** Après connexion, la barre de navigation se trouve en bas sur petit écran et à gauche sur grand écran. La RC17 conserve son ancienne navigation et le menu **Gérer le compte**.

| Destination | Ce que vous y trouverez |
|---|---|
| Accueil | Récents, favoris, reprises de lecture et historique |
| Fichiers | Dossiers, documents et corbeille du propriétaire |
| Médias | Images, musique, vidéos et listes de lecture |
| Partages | Liens reçus ou envoyés, accès historiques et dépôts selon vos droits |
| Paramètres | Comptes, appareils, préférences et sécurité |

Les sous-rubriques changent avec la destination et les droits du compte actif. Sur téléphone, faites défiler les sous-rubriques horizontalement si nécessaire. Touchez **⋯** sur un fichier pour voir ses actions. **Retour** retrouve la destination précédente. Par exemple, après un passage dans **Médias**, revenez dans **Fichiers** pour retrouver votre dossier, votre recherche et les éléments encore disponibles de votre sélection.

Au clavier, les flèches déplacent le focus dans la barre. **Entrée** ouvre la destination. Dans **Partages** et **Paramètres**, **Échap** revient en arrière hors d’un champ de saisie ou d’une boîte de dialogue.

Dans **Paramètres → Apparence**, choisissez **Liste** ou **Grille** sous **Vue par défaut**, une densité **Confortable** ou **Compacte** et un texte de taille **Normale** ou **Grande**. Ces choix s’appliquent immédiatement. **Au démarrage** définit la destination après connexion, parmi **Fichiers**, **Accueil** et **Médias**. Ces quatre préférences restent locales au navigateur et à l’adresse de l’application. Elles peuvent disparaître si le stockage local est bloqué ou si le lanceur change de port. Pour le thème du compte, choisissez **Enregistrer**.

| Dans Paramètres | Où aller |
|---|---|
| Mon compte | Ajouter un compte, retrouver le carnet synchronisé ou télécharger un profil Windows |
| Mes appareils | Ajouter un appareil personnel. GUUU ne connaît pas tous les appareils autorisés à distance. |
| Partages | Ouvrir un lien ou un fichier, gérer les envois et traiter les dépôts historiques |
| Sauvegarde et restauration | Copier les fichiers, vérifier une sauvegarde ou préparer la récupération du compte |
| Stockage | Consulter le fournisseur et changer d’emplacement. « Non disponible » signifie que le quota est inconnu. |
| Lecture multimédia | Choisir les langues audio et les sous-titres |
| Apparence | Choisir le thème du compte et régler la présentation sur cet appareil |
| Sécurité | Gérer l’ouverture automatique et verrouiller toutes les sessions locales |
| Paramètres avancés | Configurer le site de partage ou vérifier les fichiers |
| À propos | Identifier le client, sa plateforme et les sources d’aide |

**Trois copies à distinguer.** Le profil enregistré facilite la connexion. Les informations de récupération servent à rouvrir le coffre. Seule une sauvegarde des données contient une copie de vos fichiers.

**Avant chaque import, vérifiez le compte actif et le dossier ouvert.** La sélection déclenche immédiatement le chiffrement et l’envoi. Les fichiers d’origine restent sur votre appareil.

| Je veux… | Action |
|---|---|
| Importer des fichiers et des dossiers | Déposez-les dans la fenêtre lorsque votre navigateur le permet. Sinon, ouvrez **Nouveau** puis **Importer des fichiers** ou **Importer un dossier**. Les possibilités de sélection multiple dépendent du système. |
| Retrouver mon classement | Parcourez les dossiers ou utilisez les vues images, musique, vidéos et documents. Les catégories et filtres ne déplacent pas les originaux. |
| Retrouver un élément | Recherchez son nom, filtrez par étiquette, consultez vos favoris ou ouvrez une liste de lecture. Réinitialisez les étiquettes si une vue paraît vide. |
| Lire une vidéo ou un morceau | Ouvrez le fichier dans son lecteur. Dans **Paramètres → Lecture multimédia**, choisissez les langues, par exemple `fr` ou `en`, puis **Enregistrer**. Les pistes proposées dépendent du média et du lecteur. |
| Afficher les sous-titres | Placez par exemple `Film.webm` et `Film.fr.srt` ou `Film.fr.vtt` dans le même dossier. Sélectionnez la piste dans le lecteur. Utilisez `off` pour désactiver la sélection automatique. |
| Afficher une photo ou un document | Ouvrez l’aperçu. Si le format n’est pas reconnu, téléchargez une copie et ouvrez-la avec une application compatible. Une copie exportée en clair reste lisible après verrouillage. |
| Changer de compte | Dans **Paramètres → Mon compte**, cliquez sur **+ Compte**, connectez le second espace puis choisissez le compte actif. Le cadenas **Verrouiller** ferme le compte actif et interrompt ses transferts. Les autres comptes ouverts restent accessibles. **Paramètres → Sécurité → Tout verrouiller** ferme toutes les sessions locales. |
| Retrouver mes adresses | **Mes adresses S3** conserve les raccourcis sur cet appareil. Pour les synchroniser, ouvrez les deux comptes, revenez au premier et utilisez **Paramètres → Mon compte → Carnet synchronisé** puis **Mémoriser dans le compte actif**. Les clés et mots de passe restent à fournir. |

### Transférer un lot volumineux

Dans la RC17, choisissez **Nouveau** pour importer. Pour exporter en clair, choisissez **Sélectionner**, cochez les éléments puis utilisez **Télécharger** et désignez un dossier réservé au lot. Un dossier sélectionné comprend ses sous-dossiers. Vérifiez l’espace disponible avant de commencer.

Ouvrez **Transferts** pour consulter les octets traités, suspendre, reprendre ou annuler un lot. Vous pouvez parcourir le Drive pendant un transfert. La pause prend effet entre deux blocs. Annuler laisse les éléments terminés et peut conserver une copie partielle en clair. Verrouiller le compte interrompt ses travaux.

| Situation | Comment reprendre |
|---|---|
| Import interrompu sur votre compte | Reconnectez-vous sur le même appareil et la même origine. Sélectionnez les mêmes fichiers, inchangés et dans le même ordre, dans le même dossier du Drive. Le logiciel vérifie le contenu déjà envoyé. Si le navigateur a perdu le repère local, vérifiez les fichiers déjà publiés avant de relancer. |
| Téléchargement interrompu | Choisissez le même lot et le même dossier. Laissez les fichiers partiels et leurs marqueurs de reprise en place. Ne modifiez pas le dossier avec un autre programme. Une fermeture brutale peut perdre les blocs en cours d’écriture. |
| Conflit de noms ou contenu modifié | Conservez la première copie. Choisissez une destination vide ou corrigez les noms avant de réessayer. |

Les limites restent de 2 Tio par fichier, 10 000 fichiers par sélection et 100 000 événements dans l’historique des modifications par compte. Un lot peut dépasser 2 Tio. La reprise d’import nécessite un compte propriétaire et un stockage local disponible. Sur le Web, gardez l’onglet ouvert. Les navigateurs peuvent suspendre les pages inactives. Le téléchargement groupé exige un sélecteur de dossiers compatible. [Sur Android](android/README.md#téléchargement-groupé), privilégiez un dossier local dédié. Lancez le transfert avec GUUU visible puis revenez à l’accueil du téléphone. Gardez l’application dans les tâches récentes. Le système peut interrompre son processus.

### Fermer la fenêtre pendant un transfert sur Linux

Dans la RC17, utilisez **Transferts en arrière-plan** à l’accueil du bureau Linux. Ce mode nécessite Node.js 22 ou plus récent dans `/usr/bin/node` et un compte GUUU portable existant. Un lot lancé dans le navigateur reste attaché à son onglet.

1. Choisissez **Importer un dossier** vers la racine du Drive ou **Télécharger mon Drive** vers un dossier local réservé. Le téléchargement crée des fichiers en clair.
2. Saisissez les accès du compte et choisissez le dossier dans la fenêtre système. Attendez la confirmation du démarrage avant de fermer le bureau.
3. Gardez la session Linux ouverte, le disque connecté et le réseau disponible. Rouvrez **Transferts en arrière-plan** pour consulter la progression, mettre en pause, reprendre ou annuler. Un seul lot détaché fonctionne à la fois.
4. Après un arrêt du processus ou un redémarrage, renseignez à nouveau les accès et sélectionnez le même dossier inchangé. Le programme conserve des repères chiffrés. Il ne mémorise ni votre mot de passe ni vos clés S3.

### Lire et parcourir les fichiers

Dans le Drive de la RC17, ouvrez un fichier par son nom. **Fermer** ou **Échap** vous ramène à la liste. Sur Android, **Retour** quitte d’abord la vidéo plein écran, puis le lecteur. Depuis la bibliothèque, Retour place GUUU en arrière-plan. Utilisez **Fermer mes coffres** pour verrouiller la session.

| Contenu | Commandes utiles |
|---|---|
| Tous les formats | **Précédent** et **Suivant** parcourent la file. Ouvrez-la pour filtrer par type. **Tous** retrouve les autres fichiers. Utilisez **Plein écran** si disponible. |
| Vidéo et musique | **K** alterne lecture et pause. **J** recule de dix secondes, **L** avance d’autant. Sur écran tactile, utilisez les boutons sous le média. Réglez la vitesse dans le menu **1 ×**. |
| Vidéo | Choisissez le plein écran si disponible. Les pistes audio et les sous-titres dépendent du format et de l’appareil. Dans la RC17, le menu **Audio** gère aussi les pistes de MP4, M4A et M4V classiques non fragmentés sous Chromium. La RC17 étend la lecture des MKV et AVI, notamment Xvid et DivX, selon les codecs et les capacités du navigateur. Pour des sous-titres non détectés, utilisez un fichier SRT ou VTT associé. |
| Photos et documents | Utilisez **+** et **−** pour le zoom, **Ajuster** pour revenir à la vue initiale. Les flèches gauche et droite changent de fichier. Si le navigateur bloque le PDF isolé, utilisez **Télécharger**. |

Cliquez sur **Sélectionner** et cochez des fichiers ou des dossiers. Ouvrez un autre dossier par son nom pour compléter votre sélection. **Tous les résultats** inclut toutes les pages de la vue. Choisissez **Lire la sélection** pour parcourir les fichiers compatibles, sous-dossiers compris, ou **Ajouter à une liste** pour les retrouver plus tard. Un fichier coché en même temps que son dossier apparaît une seule fois. Sans sélection, ouvrir un fichier utilise la vue courante.

**Pour supprimer plusieurs éléments**, choisissez **Sélectionner**, cochez les fichiers et dossiers, puis **Supprimer**. Vérifiez le décompte avant de confirmer. Le contenu d’un dossier coché est inclus une seule fois. Le propriétaire peut retrouver les éléments dans la **Corbeille** et les restaurer. Les anciens clients peuvent encore les afficher à leur ancien emplacement. Mettez tous les appareils à jour.

Cette opération ne libère pas d’espace sur S3 et ne révoque pas les partages déjà diffusés. Gérez ces liens dans **Partages → Mes liens de partage**.

**Pour ranger vos fichiers**, cochez les éléments puis choisissez **Copier** ou **Couper**. Ouvrez le dossier de destination dans **Mon Drive** et choisissez **Coller ici**. Les raccourcis Ctrl+C, Ctrl+X et Ctrl+V fonctionnent aussi avec la touche ⌘. Ce presse-papiers appartient au compte propriétaire ouvert et disparaît au verrouillage. **Couper** laisse les originaux en place jusqu’au collage.

**Dans la RC17**, la barre de copie avance à chaque bloc de 4 Mio et à chaque validation de métadonnées. **+ Compte** attend la fin ou l’annulation du collage, de l’export simple ou de l’archive. Les transferts de dossiers restent attachés à leur compte. L’icône **Actualiser** près du thème relit le journal pour mettre à jour le Drive. Elle ne republie aucun partage. Pendant une ouverture lente, choisissez un dossier dans l’aperçu partiel. Le Drive s’ouvre sur son emplacement vérifié à la fin de la synchronisation. La navigation prépare les sous-dossiers de la vue courante. La première ouverture vérifie encore le journal complet, sans télécharger le contenu de tous les fichiers.

Un nom déjà pris reçoit un numéro, par exemple `Film (2).mp4`. Une copie télécharge, déchiffre puis rechiffre les données par blocs pour les renvoyer au stockage. Elle consomme de la bande passante et de l’espace supplémentaire. Un déplacement change le classement sans renvoyer le contenu. Après interruption, actualisez la destination et vérifiez les éléments déjà traités avant de relancer. Utilisez la nouvelle version sur chaque appareil pour voir les déplacements. La RC8 affiche encore les anciens emplacements.

**Télécharger** exporte la sélection en clair. Sans sélecteur de dossier, GUUU propose de répartir les lots entre des ZIP de 128 Mio et 10 000 entrées maximum chacun, en-têtes et dossiers compris, sans reprise. Un fichier seul doit tenir dans une archive. Pour un gros lot, choisissez un appareil avec accès à un dossier de destination.

**Pour continuer à écouter en travaillant**, choisissez **Réduire le lecteur**. Vous pouvez parcourir les dossiers et consulter les transferts. **Restaurer le lecteur** redonne accès à la file et aux commandes de diffusion. Les commandes système dépendent de l’appareil. Sur Android, autorisez les notifications si vous souhaitez contrôler l’activité depuis le volet. **Tout arrêter** interrompt la lecture et les transferts.

Dans la RC17, la prélecture prépare jusqu’à 12 blocs de 4 Mio du titre suivant, dans un budget partagé de 48 Mio. L’économie de données signalée par le navigateur désactive cette lecture anticipée. Sur Android, Retour à la racine met GUUU en arrière-plan. **Fermer mes coffres** verrouille explicitement la session. Si Android supprime le processus, il faut rouvrir le coffre.

Dans la RC28, un import et un export peuvent progresser ensemble. Suspendre un lot démarré conserve sa place dans son sens. Un téléchargement individuel reste indépendant. Si le sélecteur ne répond plus, utilisez la relance ou annulez la sélection. Consultez le diagnostic dans Paramètres → À propos.

**Diffusion TV chiffrée.** Ouvrez une vidéo du Drive et choisissez **Diffuser**. Le nouveau récepteur RC32 accepte l’analyse des conteneurs MP4, MKV, AVI et WebM. Le résultat dépend des codecs du téléviseur et de la capacité du récepteur à convertir les pistes. Les essais ont utilisé Chromium avec un transport simulé. En cas de refus, revenez à la lecture locale. Choisissez le téléviseur et associez-le avec le QR ou les huit groupes affichés à l’écran. Gardez le panneau ouvert au premier plan. Le [récepteur GUUU pour Google Cast](web/cast/README.md) doit être configuré. Sans association, aucune plage du film n’est envoyée.

**Tri dans la RC18.** L’historique, les vidéos, les images, la musique, les documents et les autres fichiers affichent les dernières lectures en premier, à la seconde près. Les fichiers jamais ouverts viennent ensuite. Ouvrez **Trier par** pour inverser l’ordre ou choisir le nom, la taille, le type ou la date de modification. **Récents** conserve par défaut la date de modification. Une liste personnalisée garde son ordre de lecture.

**MKV et AVI dans la RC18.** Utilisez **Audio** et **Sous-titres** pour changer de langue. GUUU lit les sous-titres texte et graphiques PGS intégrés aux MKV, ainsi que les fichiers SRT ou VTT associés. Les pistes DTS, AC-3, E-AC-3 et MP3 peuvent être converties en stéréo sur l’appareil. Les AVI MJPEG, Xvid, DivX et DivX 3 avec pistes PCM 16 bits ou MP3 disposent aussi d’une conversion locale. Cette fonction dépend des encodeurs WebCodecs du système. La vidéo MKV conserve son codec et doit être décodable par le moteur de lecture. Voir les [limites du lecteur](portable/README.md#lecteur-intégré).

**Films de plusieurs gigaoctets.** Ouvrez la vidéo comme un autre fichier. Au-delà de 256 Mio, le lecteur peut demander uniquement les parties nécessaires au démarrage ou à un saut. Gardez le coffre ouvert pendant la lecture. La prise en charge du conteneur et des codecs dépend de l’appareil. Essayez un extrait avant de transférer toute votre collection.

Sur le Web, utilisez HTTPS et autorisez les service workers de ce site. En leur absence, certains formats se lisent uniquement dans l’ordre et d’autres nécessitent un téléchargement. Les aperçus des images et PDF restent limités à 256 Mio, le texte à 2 Mio. Pour le diagnostic des codecs, les métadonnées et la diffusion réseau du bureau Linux, voir la section Linux plus bas.

<a id="partage"></a>
## Partager avec un ami

Le [guide du partage autonome](PARTAGE_AUTONOME.md) compare les trois modes. La copie chiffrée permanente reste facultative et désactivée sans configuration. Voir la [qualification locale](PARTAGE_RECETTE.md) avant tout essai.

### Ouvrir un code, un lien ou un fichier

Un **code d’accès** est un secret long. Collez-le tel quel dans GUUU sans visiter le site d’envoi. Le code court affiché sur deux appareils sert seulement à comparer les appareils. Une phrase additionnelle, si elle existe, reste nécessaire pour déchiffrer le partage.

**RC22.** À l’accueil ou dans **Partages**, choisissez **Ouvrir un code, un lien ou un fichier**. Collez le code ou le lien, choisissez le fichier d’accès `Acces-GUUU.guuu` ou chargez l’image du QR si votre appareil le permet. Vérifiez le domaine avant de confirmer. Fermez le partage en lecture seule pour retrouver votre Drive. Verrouillez le compte avant une association ou une activation.

Le code, le lien, le QR et le fichier donnent les mêmes droits jusqu’à la même échéance. Toute personne qui les reçoit peut les transmettre. Envoyez la phrase de protection séparément. Les fichiers ajoutés ensuite au dossier restent privés.

**Ouvrir un fichier GUUU** reconnaît le contenu d’une sauvegarde, d’un kit, d’une invitation, d’un repère, d’un profil ou d’une référence. Vérifiez la destination proposée avant de continuer. Un QR d’association exige toujours la comparaison des codes sur les deux appareils. Le fichier d’accès v1 ne sert pas à associer un appareil.

Si un lien arrive pendant une opération, utilisez **Après l’opération**, puis **Ouvrir maintenant**. La fenêtre garde au plus une demande pendant dix minutes, parfois moins si le lien expire. Un rechargement ou un verrouillage indépendant efface la demande. Pour changer de compte, terminez les transferts et vérifiez le nombre de comptes à verrouiller avant de confirmer.

**Une sauvegarde peut aussi porter l’extension `.guuu`.** Utilisez la restauration pour une sauvegarde. Le fichier d’accès ouvre le partage et ne contient aucune copie des documents.

Sur Android, la version signée de GUUU peut ouvrir les liens `https://guuu.fr/s/` directement si le système a validé le domaine et si les paramètres de l’appareil l’autorisent. Pour tout domaine, vous pouvez aussi coller le lien directement à l’accueil de l’application sans visiter le site. Avec la RC17, terminez vos opérations, verrouillez le compte puis choisissez **Ouvrir un lien GUUU** à l’accueil.

Sur ordinateur et sur Android, vous pouvez poursuivre dans la page Web ou choisir **Copier et ouvrir GUUU**. Confirmez la copie du lien privé, puis collez-le dans **Ouvrir un code, un lien ou un fichier** à l’accueil. La commande de lancement contient uniquement `guuu://open`. Un gestionnaire de presse-papiers peut conserver le lien. Sur Windows, [enregistrez le protocole](windows/README.md#association-facultative) pour activer le lancement. L’ouverture Web reste disponible si l’application est absente.

### Choisir le domaine des liens

Ouvrez **Partage et connexion**. Laissez les deux adresses vides pour partager directement par code via S3. Pour ajouter un lien cliquable, indiquez une instance HTTPS de confiance. **Copier avec mon adresse Web** utilise cette adresse sans modifier la destination du partage. Un ancien lien doit garder son adresse originale. Si le site a disparu, collez le code ou le lien original dans GUUU. Si le stockage ou le relais a disparu, demandez une nouvelle remise.

Un relais est facultatif en S3 direct. Pour une remise à usage unique ou un lien actualisable, choisissez votre relais personnel ou explicitement le service guuu.fr. Voir le [guide d’auto-hébergement et de migration](AUTO_HEBERGEMENT.md).

### Envoyer seulement les fichiers choisis

1. Dans **Mon Drive**, choisissez **Sélectionner** et cochez des fichiers ou des dossiers. Pour une liste existante, utilisez **Partager la liste**.
2. Choisissez **Partager** puis une durée de 1 heure, 24 heures, 7 jours ou une durée personnalisée de 1 à 10 080 minutes. Vérifiez la sélection, le volume et le site indiqués. Pour les contenus privés, ajoutez une phrase distincte et transmettez-la séparément. Choisissez **Annuler** pour revenir sans créer le lien.
3. Choisissez **Créer le lien**, puis **Copier le code**. Pour un ancien client, choisissez **Copier le lien compatible** si cette option est proposée. Le destinataire peut consulter les fichiers et les télécharger sans compte. Toute personne possédant le lien complet et, si nécessaire, sa phrase, a le même accès. Évitez les raccourcisseurs de liens.
4. Utilisez **Retirer l’accès** pour demander le retrait du manifeste. Vérifiez la confirmation et la date limite affichée. Les personnes qui ont déjà récupéré le partage peuvent conserver les données et utiliser les autorisations de lecture déjà reçues jusqu’à leur expiration.

Si le contenu du Drive ou une liste change entre l’aperçu et l’envoi, GUUU peut refuser la publication. Fermez la fenêtre de partage, rouvrez-la et vérifiez de nouveau la sélection avant de créer le lien. Une fois le lien créé, les ajouts ultérieurs au dossier restent privés.

Si la copie automatique échoue, copiez manuellement le lien affiché. GUUU le masque de nouveau après 15 secondes, dès la copie, lorsque le champ perd le focus ou lorsque la page devient invisible. Le masquage ne vide pas le presse-papiers.

Le mode direct crée un manifeste sous `shares/` dans le coffre. Prévoyez son nettoyage après expiration. Pour changer la sélection ou la durée, créez un autre lien. Le lien contient un secret après `#`. GUUU publie un inventaire chiffré de la sélection, avec des autorisations temporaires de lecture des seuls blocs choisis. Le contenu reste sur S3. L’identifiant public de la clé de signature et le nom du stockage sont visibles du destinataire. La clé secrète S3 et le journal du compte ne lui sont pas communiqués. Les gros lots peuvent dépasser la taille maximale de l’inventaire. Dans ce cas, répartissez les fichiers sur plusieurs liens.

### Parcourir les dossiers reçus par lien

Si le site affiche encore une liste plate, collez le lien complet à l’accueil du client RC17 ou d’une version plus récente.

Pour un partage sans dossier, le tri **Ordre du partage** conserve par défaut la séquence choisie, notamment pour une liste de lecture. Avec des dossiers, la vue **Dossiers** s’ouvre par défaut. Choisissez un dossier, puis **Retour** pour remonter d’un niveau ou **Racine** pour revenir au début du partage. L’invité ne voit que la sélection publiée. Pour partager une arborescence entière, le propriétaire doit sélectionner le dossier qui la contient.

- **Musique**, **Vidéos**, **Images** et **Documents** rassemblent les fichiers du type choisi dans tous les sous-dossiers. Les autres formats apparaissent dans **Autres**.
- Recherchez un nom, filtrez par type et choisissez un ordre de tri. Les chemins aident à distinguer les fichiers de même nom.
- Cochez plusieurs éléments ou choisissez **Tout sélectionner** pour inclure tous les résultats, même sur les pages suivantes. Un dossier sélectionné inclut son contenu. Le tri conserve la sélection. Changer de rubrique, de dossier ou de filtre, ou modifier la recherche, la réinitialise.
- Utilisez **Lire la sélection** pour les médias ou **Télécharger la sélection en ZIP** pour obtenir une archive structurée. La limite de 128 Mio inclut les en-têtes ZIP. Au-delà, réduisez la sélection ou téléchargez les fichiers séparément.

La lecture s’arrête à la première échéance connue entre celle du service de partage avancé et celle des autorisations S3. Si le stockage refuse un fichier, celui-ci reste bloqué pour cette ouverture. Les autres fichiers autorisés restent accessibles. Après correction des droits, rouvrez le lien pour réessayer. Si le lien a expiré, demandez un nouvel accès.

Les anciens liens retrouvent les dossiers à partir des chemins conservés. Les dossiers vides absents de ces liens ne peuvent réapparaître que si le propriétaire actualise le partage avec le nouveau client. Un lien de lecture ne donne aucun droit de modifier le coffre.

### Adresse sans expiration

Dans **Partager par lien**, cochez **Service de partage avancé**, vérifiez le service indiqué puis sélectionnez **Sans expiration** dans **Durée de validité**. Conservez l’historique sur cet appareil. Sur le bureau éphémère, préférez le client Web HTTPS pour garder la gestion après fermeture.

L’adresse reste révocable. Les [autorisations S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) durent au maximum sept jours et peuvent expirer plus tôt avec des identifiants temporaires. GUUU tente de les renouveler dans les trois derniers jours quand le compte propriétaire est ouvert au premier plan sur cet appareil. Une phrase de protection ou une sélection modifiée impose une actualisation manuelle. Si le propriétaire reste absent trop longtemps, la lecture est suspendue. **Actualiser** dans **Partages → Mes liens de partage** rétablit l’accès sur la même adresse. Cette option ne concerne jamais les invitations ni les kits.

### Retrouver mes liens de lecture

Ouvrez **Partages → Mes liens de partage** dans le compte qui les a créés. Le client conserve un historique local chiffré sur les origines HTTPS stables. Sur le bureau à port temporaire, il disparaît à la fermeture de la fenêtre. Un autre appareil ou un navigateur dont vous avez effacé les données ne retrouve pas cet historique. Retirez les accès encore actifs avant d’effacer les données du client.

**Reçus** montre des résumés temporaires. Sur une origine HTTPS avec un profil propriétaire déverrouillé, **Conserver cet accès sur cet appareil** mémorise le lien chiffré sans la phrase. Il peut donner accès aux fichiers. **Vérifier et rouvrir** prépare une nouvelle ouverture, qui contrôle à nouveau le partage distant. **Oublier les accès conservés ici** retire les liens reçus de ce profil sans les révoquer.

Si un partage dépasse les limites et que les racines tiennent séparément, choisissez un lot et vérifiez sa durée. Les autres lots exigent chacun un nouvel accord. Si un lien est créé sans enregistrement local confirmé, gardez la fenêtre ouverte. Réessayez l’enregistrement ou retirez l’accès. Avant de passer à un historique paginé, mettez à jour les clients qui utilisent ce même stockage local.

Si la révocation directe reste incertaine, choisissez **Vérifier le manifeste S3**. GUUU contrôle sa présence avec les droits du propriétaire. Pour les nouveaux liens, il compare aussi l’empreinte du contenu chiffré avant de récupérer un ETag manquant. Une erreur de droits ne prouve pas le retrait. Une fois la version reconnue, confirmez séparément la suppression. Les autorisations de lecture déjà remises peuvent rester valides jusqu’à leur échéance.

**Retirer de ma liste** efface uniquement la ligne locale. Le lien continue de fonctionner. Pour arrêter le partage, choisissez d’abord **Retirer l’accès** et vérifiez la confirmation avant de retirer la ligne.

Pour les liens créés via le service de partage avancé, **Actualiser** conserve le lien et son échéance. Dépliez la liste des changements pour contrôler les ajouts, retraits et déplacements. Un fichier remplacé par un autre identifiant apparaît comme un retrait et un ajout. Vérifiez tous les fichiers, y compris les ajouts dans les sous-dossiers, puis cochez la confirmation et choisissez **Actualiser le même lien**. Un lien protégé demande sa phrase. Rien de nouveau n’est publié sans votre accord. Le destinataire doit rouvrir le lien pour voir les changements. Les fichiers déjà récupérés restent chez le destinataire.

Pour ces mêmes partages, **Renouveler** crée une nouvelle adresse sur le domaine d’origine. Vérifiez le contenu actuel des dossiers avant publication. Si l’ancienne adresse ne doit plus servir, cochez **Retirer l’accès par l’ancien lien après création du nouveau** et vérifiez le résultat des deux opérations.

### Accès historiques à un espace entier

**Un fichier d’activation donne accès à son propre coffre. Une invitation donne accès à l’espace de quelqu’un d’autre.** Le fichier `.guuuaccount` sert au premier usage. Le fichier `.guuuinvite` sert au second. Une invitation ne contient pas les clés S3 du propriétaire.

> Un lecteur historique peut déchiffrer **tout le compte partagé**, notamment son historique et son carnet, ainsi que les ajouts futurs. Un dossier ou un filtre ne constitue pas une frontière de sécurité.

| Rôle dans le client portable | Peut lire | Peut écrire |
|---|---|---|
| Gestionnaire du bucket | Les objets stockés selon les droits du fournisseur. Il faut les clés privées pour en lire le contenu. | Configure les identités et leurs droits physiques. |
| Administrateur d’espace | Son espace et les dépôts auxquels il a accès. | Importe, organise et approuve les dépôts existants dans son espace. |
| Lecteur | Tout le compte partagé, avec possibilité de conserver une copie. | Aucune publication dans cet espace. |
| Déposant | Sa boîte individuelle. Ses droits techniques peuvent lui permettre de relire ses propres dépôts. | Ajoute des fichiers dans sa boîte uniquement. |
| Contributeur | L’espace partagé et sa propre boîte. | Propose des fichiers dans sa boîte. Le propriétaire décide de leur publication. |

La RC18 conserve la lecture des anciennes invitations. La création de nouvelles invitations est désactivée, car le client ne peut pas garantir l’isolation des autres données chez le fournisseur. Pour partager une sélection figée, ouvrez **Partages → Quels droits puis-je partager ? → Choisir les fichiers à partager** puis [créez un lien temporaire](#envoyer-seulement-les-fichiers-choisis). Les fichiers ajoutés ensuite au dossier restent privés.

### Accepter une invitation

À l’accueil, ouvrez **Ouvrir une invitation**. Sélectionnez le fichier, saisissez sa phrase, confirmez l’origine du bucket et indiquez vos clés S3 dédiées. Lisez la confirmation sur les droits avant de valider. Si la destination est inattendue ou si vous avez reçu des clés d’administration, arrêtez-vous.

### Recevoir un dépôt et le publier

Pour une boîte existante, conservez **l’identifiant et le mot de passe privé de la boîte** avant de changer de compte. Ne transmettez jamais ce mot de passe au déposant. Celui-ci utilise son invitation et importe ses fichiers dans sa boîte. Le contributeur voit aussi une session de lecture distincte.

Ouvrez la boîte en tant que propriétaire ainsi que le compte destinataire. Sélectionnez la destination et cliquez sur **Approuver** sur le fichier voulu. La copie apparaît à la racine du compte choisi. Le dépôt d’origine reste dans la boîte. Vérifiez les fichiers reçus avant de les ouvrir.

### Retirer un accès

Faites désactiver la clé dédiée chez le fournisseur. Vérifiez avec l’identité retirée qu’une nouvelle lecture échoue, y compris après expiration des sessions. Pour exclure une ancienne clé de lecture des publications futures, créez un nouvel espace, transférez les contenus voulus et partagez les seules sélections voulues par des liens temporaires. Les copies déjà téléchargées ne peuvent pas être rappelées.

<a id="strategies"></a>
## Trois stratégies de partage sans serveur central

La RC17 chiffre les données côté client. Le chiffrement seul ne peut empêcher une clé S3 trop large de supprimer les fichiers d’autrui. Les trois stratégies suivantes conservent un seul bucket et ne nécessitent aucune passerelle GUUU.

| Stratégie | Quand la choisir | Limite et état |
|---|---|---|
| **1. Une identité S3 par membre et des droits par préfixe** | Pour un espace vivant, mis à jour régulièrement. Chaque lecteur reçoit uniquement les lectures nécessaires. Chaque contributeur peut créer dans sa boîte. | Accès historiques uniquement. La création d’invitations est désactivée. Le fournisseur doit faire respecter les limites de chaque identité. |
| **2. Une copie chiffrée indépendante remise directement** | Pour transmettre une collection figée dès aujourd’hui. Placez les seuls éléments partageables dans un compte dédié sans carnet privé. Exportez sa sauvegarde V2 sur support local. Remettez le dossier, son nom et sa phrase séparément. Le destinataire restaure dans son propre compte vierge sur un stockage auquel il a déjà droit. | Possible avec les outils actuels. Aucune clé S3 de la source ne circule. Le destinataire contrôle sa copie. Aucune synchronisation ni révocation rétroactive. |
| **3. Des liens S3 temporaires émis par l’appareil du propriétaire** | Pour partager ponctuellement un fichier sans donner de clé S3 durable. Le propriétaire autorise localement les lectures des seuls blocs choisis. | **Partage direct disponible.** Un lien peut être retransmis. L’expiration interrompt les nouvelles requêtes, y compris certaines lectures vidéo. Le propriétaire doit émettre de nouveaux liens. Ne jamais donner le catalogue privé pour partager un fichier isolé. |

### Ce qui bloque aujourd’hui

Sur le bucket de test, la demande d’installation d’une politique de préfixe a reçu **HTTP 403 AccessDenied**. Aucune politique n’a été installée. Une clé autorisée à lister un autre préfixe a été refusée par le générateur de kits. Cela ne permet pas de conclure que tous les comptes du fournisseur ont cette limitation.

Les [options de clés IDrive e2](https://www.idrive.com/s3-storage-e2/faq-access-keys) portent notamment sur le choix des buckets. L’existence d’une [API de politique de bucket](https://learn.idrive.com/s3-storage-e2/s3-compatible-api) ne garantit pas les conditions nécessaires. Vérifiez les [restrictions par préfixe](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html), les [créations conditionnelles](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html) et la portée des [liens présignés](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) auprès du fournisseur choisi. Références consultées le 16 décembre 2026.

**Critère de mise en service.** Avec les vraies clés du lecteur, la lecture autorisée doit fonctionner et les écritures, suppressions et lectures hors espace doivent échouer directement sur S3. Avec celles du déposant, la création dans sa boîte doit réussir, le remplacement d’un objet existant et la publication dans le compte commun doivent échouer. Si le test est incomplet, gardez les espaces privés.

<a id="sauvegarde"></a>
## Sauvegarder, contrôler et restaurer

Trois fichiers ou dossiers ont des usages différents.

| Élément | À quoi sert-il ? |
|---|---|
| Clé de récupération | Rouvrir un compte existant avec des accès S3 valides quand le mot de passe est perdu. |
| Repère `.guuutrust` | Détecter la disparition ou le remplacement d’événements connus. Il ne contient pas les fichiers. |
| Sauvegarde V2 | Recréer le contenu du compte sur une destination neuve après perte de la source. |

<a id="sauvegarde-complète-v2"></a>

### Sauvegarder mes données par blocs

1. Vérifiez le compte actif. Ouvrez **Paramètres → Sauvegarde et restauration → Sauvegarder mes données** et choisissez **Exporter**. Répétez l’opération séparément pour chaque compte à protéger.
2. Choisissez **Dossier local** sur un support indépendant ou **Espace de stockage S3** si vous disposez d’une destination autorisée. Avec un seul bucket, préférez un disque externe. Une deuxième copie dans le même bucket disparaîtrait avec lui.
3. Donnez un nom exact à l’archive et un mot de passe de sauvegarde robuste et distinct. Conservez ces deux informations séparément du support. Laissez le traitement aller jusqu’à la vérification finale.
4. Choisissez **Vérifier**. Sélectionnez le même dossier parent ou la même destination et indiquez le nom et le mot de passe. Ne déplacez pas séparément les fichiers chiffrés du dossier.
5. Pour restaurer, ouvrez un compte neuf et vide. Ne modifiez même pas ses préférences. Choisissez **Restaurer** et réutilisez les mêmes informations. GUUU contrôle les blocs avant de les transférer. Vérifiez plusieurs fichiers et leur classement avant de retirer une ancienne copie.

**Interruption.** Pour reprendre un export, conservez le compte source inchangé, la même destination, le même nom et le même mot de passe. Sinon, choisissez un nouveau nom. Pour reprendre une restauration V2, relancez-la avec la même archive et le même compte cible.

**Capacité.** Les contenus sont traités par blocs de 4 Mio. La V2 accepte jusqu’à 2 Tio par fichier, un manifeste de 128 Mio et un journal de restauration de 100 000 événements. Un fichier et ses étiquettes, favoris ou appartenances à des listes peuvent consommer plusieurs événements. Un transfert physique d’un téraoctet n’a pas été qualifié. Les relectures complètes peuvent entraîner des frais. Prévoyez de l’espace supplémentaire.

**Ce qu’il faut conserver séparément.** Les dossiers, contenus, métadonnées, listes, historique, préférences et carnet sont sauvegardés. Gardez à part les accès S3, kits, clés de récupération et invitations. Une restauration ne reproduit pas les droits du fournisseur.

**Anciennes archives.** Pour un fichier unique `.guuu`, utilisez **Paramètres → Sauvegarde et restauration → Sauvegarde en fichier unique .guuu**. Ce format est limité à 256 Mio et 5 000 éléments. À l’accueil, **Vérifier une sauvegarde hors ligne** fonctionne une fois le client chargé. En cas d’interruption après réservation d’un ancien compte cible, recommencez sur un autre compte neuf.

### Suivre les tâches en cours

Dans la RC18, **Actualiser** peut relancer une connexion interrompue jusqu’à trois fois, avec des pauses croissantes. Un refus d’accès arrête les tentatives. Dans **Transferts et tâches**, choisissez **Arrêter les tentatives** pour conserver la dernière liste affichée. GUUU interrompt les lectures en cours et ne lance pas le groupe suivant. Le fournisseur peut déjà avoir reçu une requête. Les lectures S3 peuvent être facturées. Gardez la page ouverte et vérifiez l’état des transferts après une coupure.

Dans **Paramètres → Paramètres avancés → Vérifier mes fichiers**, choisissez **Vérifier un échantillon**. GUUU lit un bloc par fichier, jusqu’à huit fichiers non vides et 32 Mio au total. Dans la même session, le contrôle suivant commence après le dernier fichier sélectionné, puis revient au début de la liste si nécessaire. Suivez la progression dans **Transferts et tâches** et choisissez **Annuler le contrôle** pour l’interrompre. La lecture multimédia et les transferts ont priorité. Si le contrôle est interrompu, relancez-le plus tard. Il ne modifie aucun fichier. Un résultat positif ne garantit pas l’intégrité du reste du coffre.

Le lecteur du propriétaire peut mémoriser la position et les langues choisies. Ces préférences demandent un accès en écriture. Si une piste manque, vérifiez les options du lecteur. Quand l’espace local se réduit, GUUU peut limiter la conservation des pochettes chiffrées. Les originaux restent sur votre stockage.

Dans **Paramètres → Stockage**, choisissez **Vider le cache des pochettes**. Si le nettoyage échoue, GUUU bloque ce cache pour ce compte dans la page ouverte. Vérifiez le stockage local puis réessayez sans vous déconnecter. Le nettoyage ne touche ni les autres profils ni les transferts en attente.

### Vérifier qu’aucun fichier ne manque

Dans **Paramètres → Paramètres avancés → Vérifier mes fichiers**, acceptez la relecture du compte puis choisissez **Contrôler le compte**. Après un contrôle réussi, utilisez **Créer un repère** et placez le fichier hors du bucket. Après reconnexion, choisissez **Comparer au repère** avec la dernière version fiable. Les ajouts sont permis. Si un événement manque, conservez le repère précédent et vérifiez la sauvegarde indépendante. Le contrôle sans repère peut accepter un état ancien mais cohérent. Verrouillez le compte pour interrompre la lecture.

<a id="depannage"></a>
## Dépannage

| Symptôme | Action conseillée |
|---|---|
| Compte introuvable | Vérifiez l’origine exacte, la région et l’identifiant. Pour un ancien coffre Linux, utilisez la migration ci-dessous. |
| 403 ou fichier d’activation refusé | Vérifiez les droits de l’identité dédiée. Un 403 hors espace est attendu pour le contrôle d’isolation. Un accès hors espace réussi est dangereux. Ne contournez pas ce contrôle avec une clé administrateur. |
| Connexion Android | Comparez la destination affichée et l’identifiant avec ceux du bureau. Utilisez **Se connecter** pour un compte existant. Vérifiez l’heure automatique et la version de WebView. Si le compteur avance, laissez la lecture du journal se terminer. En cas d’échec, relevez uniquement le message et l’étape, sans joindre vos clés. |
| Connexion bloquée dans le navigateur | Vérifiez le certificat HTTPS, CORS et l’horloge de l’appareil. Confirmez que les erreurs S3 sont aussi visibles par le navigateur. |
| Conflit 412 | Le second envoi du témoin doit échouer ainsi. Pour une création déjà effectuée, revenez à **Se connecter**. Ne supprimez pas les objets du compte. |
| Import interrompu | Vérifiez les fichiers publiés et suivez la procédure de reprise du lot. Les sauvegardes V2 ont leur propre mécanisme de reprise. |
| Dossier local indisponible | Utilisez un navigateur compatible avec la sélection de dossier, comme Chromium, ou l’application Android avec un support qui accepte les renommages. |
| Vidéo sans son ou sous-titres absents | Contrôlez les codecs, les langues et le nom du fichier de sous-titres. Essayez un fichier court avant d’importer une série entière. |
| Archive refusée | Vérifiez nom, casse, phrase et dossier parent. Ne réutilisez pas une destination de restauration déjà remplie par un autre compte. |
| Suspicion de fuite de clé | Révoquez la clé S3 concernée chez le fournisseur, contrôlez le coffre et renouvelez les accès. Ne publiez aucun secret, kit, lien signé ou capture contenant un identifiant. |

## Reprendre un ancien coffre Linux

Le stockage portable a son propre format. Un ancien préfixe S3 ne permet pas de reconstituer le trousseau Linux. Conserver le profil et sa sauvegarde. Dans le bureau, déverrouiller le coffre, autoriser **Activer le web** local et déplier **Copier vers un coffre portable**. Ouvrir le lien privé dans le navigateur de ce poste. Ouvrir le compte de destination et choisir **Migrer**. Vérifier la copie avant d’arrêter le web local. Chaque migration crée une nouvelle arborescence et consomme du stockage supplémentaire. Aucune suppression automatique des originaux.

## Bureau Linux et accès par lien

Le coffre Linux historique conserve son trousseau, ses invitations et ses fonctions de lecture avancées. Les instructions ci-dessous concernent ce mode.

**Avant d’importer**, déverrouillez le coffre et vérifiez la destination affichée dans **Mon Drive**. Au premier lancement avec S3 configuré, la première destination est présélectionnée. Les imports suivants utilisent votre choix mémorisé. Vous pouvez la changer avant de cliquer sur **Importer**. **Valider la sélection déclenche l’envoi chiffré de chaque fichier, sous-dossiers compris, sans autre confirmation.** Sans configuration S3, l’import reste local. Les originaux sont conservés.

Le sélecteur GTK accepte des fichiers et des dossiers dans une même sélection. Double-cliquez sur un dossier pour le parcourir. Utilisez Ctrl ou Maj avec le clic pour sélectionner plusieurs éléments. Pour importer tout le contenu visible d’un dossier, faites Ctrl+L, saisissez son chemin, appuyez sur Entrée puis sur Ctrl+A et Entrée. Les entrées cachées rencontrées dans les sous-dossiers sont exclues et comptées dans les échecs. Consultez le bilan après l’import. Si un dossier dépasse les [limites de parcours](desktop/src/README.md#import-mixte), vérifiez les fichiers déjà importés avant de sélectionner les éléments manquants par lots plus petits.

**Pour consulter un fichier**, ouvrez **Images**, **Musique**, **Vidéos** ou **Documents**, recherchez son nom puis sélectionnez-le. La mention **S3** ou **Local** indique la source. Une copie S3 nécessite une connexion, même depuis **Mon Drive**. Les pages PDF se parcourent avec **Précédente** et **Suivante**. Les aperçus Office et OpenDocument affichent uniquement le texte extrait, sans mise en forme. Les catégories incluent aussi des fichiers sans aperçu intégré, notamment HEIC, TIFF, AVI, MOV et WMA. Consultez les [formats et limites](desktop/src/README.md#aperçus-et-lecture).

**Pour choisir la langue**, ouvrez le lecteur du bureau ou du compagnon, puis choisissez **Audio** ou **Sous-titres**. Importez les fichiers SRT ou VTT dans le coffre pour les retrouver parmi les pistes externes. Le compagnon affiche uniquement les copies S3. Si une piste manque sur un ancien fichier, lancez l’analyse FFprobe depuis le bureau. Consultez les [formats et limites](desktop/README.md#pistes-du-lecteur).

**Pour consulter les métadonnées**, ouvrez la fiche du fichier. FFprobe analyse automatiquement la musique et les vidéos compatibles à l’import. Pour les anciens fichiers, choisissez **Analyser avec FFprobe**. Pour enrichir la fiche, choisissez une source et saisissez vous-même le texte transmis au fournisseur. Sélectionnez **Associer ce résultat** après vérification. Les résultats distincts sont conservés par groupe dans l’index chiffré. **Filtrer les métadonnées** combine plusieurs critères sans changer l’ordre ni les dossiers. Voir les [limites de l’analyse et des recherches](desktop/README.md#métadonnées-et-recherches).

**Pour diffuser sur le réseau local**, choisissez **Diffuser** puis **Ouvrir Mon Drive**. Le lecteur du profil local ne publie plus de fichier en HTTP. Le Drive chiffré communique avec le récepteur GUUU de la TV. Les lecteurs DLNA et AirPlay ordinaires ne sont pas compatibles.

**Gardez une sauvegarde indépendante.** Un bucket seul ne permet pas de retrouver vos fichiers. L’index local contient les références et les empreintes des copies. Le bureau permet aussi de [partager des textes et des fichiers](#partager-des-textes-et-des-fichiers) dans un espace S3 distinct de la bibliothèque de fichiers. Réservez ce prototype aux données de test jusqu’à l’audit indépendant.

**Pour utiliser GUUU dans le navigateur sur ce poste**, déverrouillez le bureau, cochez l’autorisation puis choisissez **Activer le web**. Le [lien privé](desktop/README.md#interface-web-complète) donne accès au coffre et aux exports en clair pendant trois heures au maximum. Ne le partagez pas. Terminez par **Quitter** dans le navigateur ou **Arrêter le web** sur le bureau.

Le [site statique](#web-autonome) héberge le même client que les applications. Les anciennes fiches du registre ne sont plus servies. Utiliser les identifiants S3 d’origine pour retrouver un compte existant.

**Pour consulter les copies S3 dans un navigateur**, activez le [compagnon local](desktop/README.md#compagnon-navigateur) dans le bureau déverrouillé. Le lien donne accès en lecture seule pendant dix minutes. Le [site de téléchargement et sa procédure de signature](web/README.md) sont indépendants du compagnon.

### Copier depuis le bureau vers S3

Ouvrez **Réglages** pour choisir **Clair** ou **Sombre**. Le [compagnon](web/companion/README.md) dispose de son propre choix de thème.

Après déverrouillage, utilisez **Connecter S3** pour saisir les clés dans la fenêtre native ou **Depuis un fichier** pour choisir une configuration privée. Le bureau vérifie l’accès au bucket en lecture. La nouvelle connexion devient la destination des imports. **Déconnecter** ou verrouiller le coffre retire les connexions temporaires concernées sans supprimer les objets ni leurs reçus. Si la destination mémorisée est absente, reconnectez-la ou choisissez explicitement une autre destination. Sans connexion, choisissez **Import local uniquement**.

Pour disposer de destinations à chaque lancement, définir soit `GUUU_S3_CONFIG` pour un fichier privé, soit `GUUU_S3_CONFIGS` pour plusieurs chemins absolus séparés par `:` sous Linux. Ces variables sont exclusives. Sans elles, le mode local reste disponible. Chaque fichier suit la [configuration S3](DEVELOPPEMENT.md#vérifier-les-lectures-sur-un-bucket-s3-dédié) et peut inclure un libellé public `S3_LABEL`. À défaut, le client affiche « Destination 1 », « Destination 2 », etc. Une seule copie par fichier est prise en charge. Voir les [règles de configuration](desktop/README.md#destinations-s3).

- Pour un nouvel import, vérifiez le libellé sous **Envoi S3 immédiat**. Si la configuration est invalide, corrigez-la et actualisez avant d’importer.
- En cas d’envoi en attente, **Réessayer** cible uniquement la destination d’origine. Si elle manque, rétablissez sa configuration et actualisez.
- Pour un fichier local existant sans copie ni envoi en attente, choisissez **Copier vers S3**, sélectionnez la destination puis **Confirmer la copie**.
- Ouvrez **S3** pour parcourir les copies par destination. Les dossiers importés, même vides, ont leur propre copie chiffrée. Les copies sans dossier parent sur cette destination, notamment les anciennes, restent accessibles à la racine. La recherche porte sur toute la destination. La lecture de tout fichier marqué copié utilise S3 dans toutes les vues, sans repli local.

Conserver l’index local et le trousseau. Ils sont indispensables pour retrouver et déchiffrer les copies. L’onglet ne parcourt pas le bucket et ne garantit pas la disponibilité actuelle des objets. Le client de bureau ne supprime pas les copies distantes. Prévoir le coût du stockage.

Au-delà de 16 Mio **après chiffrement**, GUUU envoie les données en parties successives de 16 Mio, avec une dernière partie éventuellement plus courte. Le plafond de 10 000 parties correspond à 156,25 Gio chiffrés. Le fournisseur peut imposer une limite plus basse. Après réouverture du bureau, choisir **Réessayer** pour reprendre à partir des parties acquittées et enregistrées. Si le transfert a expiré, le client ne le réinitialise pas automatiquement. La CLI ne reprend pas les transferts interrompus. Voir [les précautions après interruption](desktop/README.md#interruption-dune-copie-s3).

### Partager des textes et des fichiers

Dans l’application de bureau déverrouillée, ouvrez **Partage**. Chaque appareil doit disposer de sa propre identité et d’un accès au même stockage. Configurez les autorisations S3 séparément auprès du fournisseur. Une invitation GUUU ne les accorde pas.

Dans la RC18, le bureau historique ne crée plus d’invitation. Les anciennes invitations valides permettent encore de rejoindre un espace. Pour donner un nouvel accès, utilisez le [partage temporaire du Drive](#envoyer-seulement-les-fichiers-choisis).

1. **Rejoindre.** Sélectionnez la même destination, collez l’invitation existante et saisissez l’empreinte du propriétaire vérifiée séparément avant de choisir **Rejoindre**. Ne transmettez jamais de clé privée.
2. **Déposer et approuver.** Un contributeur déjà autorisé choisit **Déposer** et transmet le code au propriétaire. Celui-ci vérifie la provenance du code, le saisit dans **Accepter un dépôt**, puis choisit **Accepter et publier**.
3. **Lire ou révoquer.** Ouvrez l’espace, actualisez-le et sélectionnez un nom dans **Textes publiés**. Pour retirer un appareil, le propriétaire vérifie son empreinte dans **Membres** et confirme **Révoquer**. Retirez aussi les droits S3. Les copies déjà obtenues restent lisibles.

**Pour un fichier du coffre**, le contributeur sélectionne le fichier dans l’espace de partage, puis transmet le code de dépôt au propriétaire. L’application rechiffre le contenu avec une nouvelle clé avant de l’envoyer. Prévoyez de la place pour cette copie chiffrée temporaire et les coûts du transfert. Une fois le dépôt accepté, chaque lecteur autorisé peut ouvrir le média directement depuis S3, même lorsque le propriétaire est hors ligne. Les fichiers d’origine restent dans leur bibliothèque.

Sur le moteur historique, le plafond de 50 Gio pour les médias est une limite logicielle. La taille effectivement testée dépend du fournisseur et de la machine. Un envoi interrompu ou un dépôt non approuvé peut laisser des objets facturables. Aucune suppression automatique des pièces jointes n’est prévue.

### Exporter un fichier en clair

Dans **Mon Drive** ou **S3**, choisir **Exporter** sur la ligne du fichier. Vérifier la source et le nom dans **Exporter en clair**, puis confirmer avec **Choisir la destination**. Dans Zenity, saisir un nom de fichier neuf dans un dossier sûr hors du profil GUUU. Un fichier existant ne sera pas remplacé.

La copie en clair reste lisible par votre compte après verrouillage du coffre. Depuis S3, le client lit la copie distante sans repli local. Prévoir le coût du téléchargement. Voir les [limites de l’export](desktop/README.md#export-unitaire).

### Sauvegarder le profil de bureau

Utiliser [la procédure hors ligne](desktop/README.md#sauvegarde-hors-ligne) pour créer une sauvegarde indépendante du profil verrouillé avec `guuu-desktop backup`. La commande `guuu-desktop restore` exige un profil absent. Les deux commandes nécessitent un terminal et un trousseau accessible. Conserver la phrase séparément. La sauvegarde inclut les objets locaux et ne contacte pas S3.

## Documentation et qualification

- [Installation depuis les sources, tests, dépendances et index des modules](DEVELOPPEMENT.md)
- [Contrôles réalisés et limites avant production](AUDIT_ARCHITECTURE.md)
- [Architecture initiale](GUUU_Architecture_Rust_S3_E2EE.md) · [Décisions](DECISION.md) · [Travail restant](ROADMAP.md)
- [Accès par fichier, lien ou QR dans la RC18](portable/README.md#accès-par-fichier-lien-ou-qr)
- [Guide du client portable](portable/README.md) · [Android](android/README.md) · [Windows](windows/README.md) · [Linux](desktop/README.md)
