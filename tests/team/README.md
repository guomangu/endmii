# Coédition de texte et de blocs · laboratoire local

Depuis la racine, avec Node 22.23.4 et npm, exécuter le scénario complet. Le module intégré `node:sqlite` émet un avertissement expérimental sur cette version.

```bash
npm ci --prefix portable/team --ignore-scripts --no-audit
node --test tests/team/demo.mjs tests/team/permissions.test.mjs
```

[demo.mjs](demo.mjs) génère les identités et les clés de test, lance un processus distinct sur un port aléatoire de `127.0.0.1` et supprime son répertoire temporaire à la fin. Ne fournir ni compte, ni fichier personnel, ni configuration de production. Le [client portable](../../portable/team/README.md) fournit le moteur partagé et `node_modules/` est exclu de Git. Rien ne rejoint les distributions RC58.

## Trois profils chiffrés

Pour retirer des appareils indépendamment, commencer par la [rotation sélective](#rotation-sélective). Le scénario historique ci-dessous prépare les clés suivantes à l’avance et sert à vérifier la compatibilité.

Installer les modules de l’équipe ci-dessus puis exécuter les commandes suivantes sous Linux. Choisir un dossier privé **inexistant**, hors dépôt. Chaque essai utilise de nouveaux kits. Aucun fichier réel ni compte de production.

```bash
npm ci --prefix tests/studio --ignore-scripts --no-audit
node tests/team/browser-kits.mjs "$HOME/guuu-kits-essai"
node tests/team/browser-server.mjs "$HOME/guuu-kits-essai/relay.json"
```

[La préparation](browser-kits.mjs) génère des identités, des paires Ed25519 et des clés de test séparées par canal et par époque dans un processus qui termine avant le lancement du serveur. Les fichiers JSON sont en clair dans un dossier privé. `relay.json` contient les rôles, les jetons de test et les clés publiques. Garder les kits individuels séparés du serveur et transmettre chaque kit uniquement à son profil par un canal local de confiance. Ne jamais les publier, les déposer dans le code ou les passer par URL.

1. Ouvrir la même adresse locale dans **trois profils Chromium distincts**. Choisir respectivement `admin-1.json`, `alice-1.json` et `bob-1.json`. Un quatrième profil avec `reader-1.json` peut lire la note.
2. Saisir une phrase, passer Bob hors ligne puis modifier la fin du texte chez Bob et le début chez Alice. Reconnecter Bob et comparer les trois copies.
3. Faire une nouvelle saisie hors ligne chez Bob puis retirer son accès depuis le profil administrateur. Bob peut télécharger en clair le texte déjà obtenu. Sa reconnexion doit échouer. Après rotation, fermer les sessions autorisées puis ouvrir les kits `admin-2.json`, `alice-2.json` et éventuellement `reader-2.json` et `commenter-2.json`. Ils incluent les clés précédentes pour relire l’historique. Ne pas distribuer les kits de seconde époque avant le retrait.
4. Télécharger les textes utiles avant fermeture. Attendre « Copie locale chiffrée enregistrée » pour une modification en attente ou la confirmation de synchronisation. En mode éphémère, Ctrl+C détruit le journal et la prochaine origine peut différer. Supprimer les kits de test après l’essai. Redémarrer avec les mêmes fichiers recréerait les droits initiaux, y compris ceux de Bob.

Le [test des signatures](web-signatures.test.mjs) compte les imports de clés publiques par client et vérifie le refus d’un message altéré après un premier succès.

[Le navigateur](../../portable/team/browser.js) utilise Yjs 13.6.33 et [WebCrypto Ed25519](../../portable/team/web-signatures.mjs). Il lit le kit localement, chiffre et signe les modifications avant envoi, puis vérifie et déchiffre les messages reçus. [Le serveur](browser-server.mjs) assemble les ressources en mémoire avec esbuild du studio. Il ne sert que la page, sa feuille de style et le module compilé. Le relais SQLite vérifie les signatures indépendamment. Le serveur et le relais ne reçoivent ni clé de contenu ni clé privée via ce protocole. Ils voient les jetons, métadonnées et tailles. Ce laboratoire sur un seul poste suppose un serveur de code et un système local de confiance. Il ne protège pas contre un serveur qui modifierait le JavaScript fourni, un processus lisant les kits sur disque ou un destinataire qui conserverait le contenu reçu.

Lancer `node tests/browser/team-clients.mjs` après installation de Chromium pour le [contrôle à quatre profils](../browser/README.md#coédition-dans-les-navigateurs). La compatibilité des signatures se vérifie avec `node --test tests/team/web-signatures.test.mjs`.

### Reprise des profils et du relais

Pour [rattacher un relais sélectif à Documents](../../portable/team/README.md#rattacher-une-équipe-existante), synchroniser chaque profil sur son port d’origine et arrêter les deux serveurs. Les files ne suivent pas un changement de port. La liaison v2 conserve le port autonome et l’empreinte de la clé publique administrateur. Utiliser [browser-identity.mjs](browser-identity.mjs) sur le poste de confiance. Après arrêt du serveur combiné, la commande de reprise autonome ci-dessous permet de retrouver l’origine initiale.

Utiliser le mode persistant dès le premier démarrage pour conserver une origine stable. Préparer **de nouveaux kits** comme indiqué plus haut. Choisir un port local libre et un nouveau dossier privé hors dépôt, distinct des kits. Remplacer le lancement éphémère par la commande suivante.

```bash
node tests/team/browser-server.mjs --init "$HOME/guuu-relais-test" 18770 "$HOME/guuu-kits-essai/relay.json"
```

Après Ctrl+C ou un arrêt imprévu, relancer sans réimporter les identités ni rétablir les droits retirés.

```bash
node tests/team/browser-server.mjs --resume "$HOME/guuu-relais-test"
```

Ouvrir la même adresse dans le même profil et choisir le même kit. Un seul onglet par appareil et par profil peut écrire. [La file IndexedDB](../../portable/team/browser-outbox.mjs) enregistre chaque message signé et chiffré avec une copie privée chiffrée du texte dans une transaction stricte. Une opération sans accusé est renvoyée avec le même identifiant après contrôle des droits. Une opération confirmée est retirée de la file. Limites par file de 4 096 opérations, 8 Mio de messages en base64 et 2 Mio de texte privé en UTF-8. La page limite la saisie à 64 000 unités UTF-16. Le navigateur peut effacer ses données locales. En cas d’échec d’écriture, télécharger immédiatement le texte.

Les files sont séparées par espace, document, appareil, génération et époque. Après retrait ou changement d’époque, rouvrir l’ancien kit dans le profil initial pour télécharger les modifications en attente depuis la copie locale en lecture seule. Aucun envoi de ces modifications n’est autorisé après le refus du relais. Les nouvelles clés n’effacent pas les anciennes files. Les kits restent nécessaires au déchiffrement.

[Le relais persistant](browser-state.mjs) garde dans `team.sqlite` les droits et empreintes de jetons, les messages signés chiffrés, les clés publiques et les métadonnées. Il vérifie droits du répertoire, intégrité, signatures et empreinte à la reprise. Les limites sont de 4 096 messages et 32 Mio de contenu base64. Si l’ouverture échoue, conserver le dossier intact et vérifier son propriétaire, les permissions privées, le port et l’absence de seconde instance. Aucune réparation automatique.

**Après restauration d’une ancienne copie**, utiliser `node tests/team/browser-server.mjs --restored "$HOME/guuu-relais-test"` avant toute ouverture. Cette commande place durablement le relais en quarantaine. Même `--resume` ne la lève pas. Le laboratoire ne peut pas détecter le remplacement par un ancien état complet valide ni une réécriture avec recalcul d’empreinte. Pour les archives signées du pilote sélectif, suivre la [reprise contrôlée](#sauvegarde-et-reprise).

Lancer `node tests/browser/team-restart.mjs` après installation de Chromium pour le [test d’interruption](../browser/README.md#reprise-des-profils-collaboratifs).

### Instantanés Yjs vérifiés

Une fois la session synchronisée, un éditeur ou administrateur peut enregistrer un instantané. Une tentative automatique intervient après dix opérations supplémentaires depuis la dernière sauvegarde connue. Le client refuse la sauvegarde si une modification attend encore son accusé ou si la saisie est en cours. Le relais accepte uniquement une séquence continue jusqu’à la dernière opération de texte. Une publication concurrente peut nécessiter une nouvelle synchronisation.

L’instantané contient l’état complet de Yjs chiffré et signé, lié à l’organisation, à l’espace, à la note, à l’auteur, à la génération, au canal, à l’époque et au numéro de la dernière opération incluse. Il est limité à 675 000 octets chiffrés, soit 900 000 caractères base64. Le relais ne conserve que le dernier instantané par flux, compris dans le quota persistant de 32 Mio. Une base précédente sans table d’instantanés reste lisible. Le journal n’est jamais purgé.

À l’ouverture sans opération en attente, le client vérifie l’instantané de l’époque courante. Il reconstruit séparément le préfixe du journal signé et compare l’encodage complet de l’état Yjs octet par octet. Un simple texte identique ne suffit pas. Après validation, il installe l’état puis applique la suite du journal. Si la validation échoue, il reprend depuis le journal sans installer l’état suspect. Une file en attente impose la reprise ordinaire. Lors de la première validation, le contrôle nécessite la relecture du préfixe complet.

Lancer `node --test tests/team/snapshot.test.mjs` puis `node tests/browser/team-snapshot.mjs` pour le [contrôle de restauration](../browser/README.md#instantanés-yjs).

### Réouverture avec preuve locale

Après validation indépendante, [le cache du navigateur](../../portable/team/browser-proof.mjs) chiffre la liste complète des identités d’opérations vérifiées. Chaque preuve utilise une clé locale AES-GCM 256 non exportable distincte de la clé de groupe. Le stockage est isolé par origine et profil. L’adresse et le contexte authentifié dépendent de l’appareil, du rôle, de l’annuaire public, du document, du canal, des versions du vérificateur et de Yjs, de la génération, de l’époque et de l’empreinte exacte de l’instantané signé.

Le relais contrôle toujours les droits lors de la demande du dernier instantané. Le navigateur revérifie la signature et déchiffre l’état. « Preuve locale vérifiée » indique que la liste des opérations précédentes a pu être rétablie sans relire le préfixe. Cette liste permet de refuser un ancien identifiant dans la suite. « Journal revérifié » indique une validation indépendante complète. Une nouvelle preuve ne permet pas d’ignorer une opération locale en attente.

IndexedDB conserve au maximum huit preuves par origine, chacune limitée à 4 096 identités et 2 Mio avant chiffrement. En cas d’absence, d’altération, de quota ou de changement de contexte, le client relit le journal. Le navigateur peut évincer ces données sans affecter la file d’envoi. La preuve ne protège pas contre un poste ou un code de même origine compromis, ni contre un retour du serveur à une ancienne sauvegarde complète. En cas de restauration, la quarantaine reste obligatoire.

Reproduire le [comptage des lectures](../browser/README.md#lecture-du-journal-à-froid-et-à-chaud) avec `node tests/browser/team-proof.mjs`.

## Essai interactif

Après l’installation ci-dessus, exécuter `node tests/team/interactive.mjs` puis ouvrir dans Chromium l’adresse locale affichée. Utiliser une seule page avec des données fictives. Chaque lancement crée trois appareils de test et une nouvelle note vide. Les trois éditeurs partagent la même page, avec un contrôleur qui peut révoquer les appareils. Ils ne représentent pas trois comptes authentifiés.

1. Écrire dans la première carte et vérifier que les deux autres reçoivent le texte.
2. Passer le deuxième appareil hors ligne. Ajouter un mot à la fin de sa copie. Ajouter un autre mot au début de la première. Reconnecter le deuxième appareil et comparer les trois textes.
3. Déconnecter le troisième, saisir une modification locale, puis révoquer son accès. Les deux premiers continuent sous la nouvelle époque. Le troisième garde sa copie antérieure et peut l’exporter en TXT. Une révocation est refusée si un autre appareil hors ligne a des écritures en attente. Le reconnecter avant de recommencer.
4. Les exports sont en clair. Télécharger les copies à conserver avant de couper le processus avec Ctrl+C. Un rechargement retrouve seulement l’état transmis au processus encore actif. Les saisies non envoyées peuvent être perdues.

[Le contrôleur](interactive.mjs) sert trois ressources locales et les commandes JSON sur un port aléatoire de boucle locale. Il vérifie Host, Origin et le jeton anti-CSRF. La page et ce contrôleur ont accès aux trois textes en clair. **Ce mécanisme n’isole pas les utilisateurs du poste les uns des autres.** Un autre processus local peut ouvrir la page. Ne pas partager le port ni y accéder par un proxy.

[La session](session.mjs) transforme les changements en opérations sur trois vrais clients Yjs dans le processus du contrôleur. Le relais tourne dans un processus distinct avec SQLite en mémoire, sans clé privée ni clé de contenu. La coupure suspend les échanges d’un client avec le relais. La page continue de joindre le contrôleur. Les files de ce scénario sont volatiles. Les essais sur disque restent séparés dans la démonstration automatisée.

[Le test Playwright](../browser/team.mjs) se lance avec `node tests/browser/team.mjs` après installation de Chromium et des dépendances du navigateur. Il utilise uniquement de nouvelles sessions de test.

## Résultats attendus

1. Trois éditeurs travaillent hors ligne. Un accusé est perdu et le processus s’arrête brutalement. Après reprise sur le même SQLite et répétition de l’envoi, chaque texte contient une fois les trois contributions. L’autre entreprise utilise les mêmes noms d’espace, de document et d’appareil sans lire les contributions.
2. Un retrait bloque les publications jusqu’à la rotation. L’appareil révoqué conserve sa saisie en attente et ne peut plus lire ou écrire, y compris après un second arrêt. Les autres clients reprennent les opérations des deux époques. Une vérification recherche les témoins de texte et les jetons dans les fichiers SQLite.
3. Les appels hors périmètre, les droits insuffisants et le réemploi d’une opération avec des octets différents sont rejetés. Un message altéré ou une séquence discontinue arrête le client avant avancement du curseur.
4. Deux appareils remplacent et suppriment des caractères au même moment. Une file chiffrée transmise au client rouvert permet la convergence, y compris pour un emoji.

5. [Un client séparé](offline.mjs) écrit hors ligne et subit un arrêt brutal. La file est rouverte deux fois, avant puis après une réponse perdue. Une seule opération est acquittée et rejouée dans le texte.
6. Deux requêtes acceptent simultanément la même invitation. Une seule réussit. Un sujet différent, un jeton modifié, une invitation annulée ou déjà utilisée et le rejeu après restauration déclarée sont refusés.

## Contrat et limites

[client.mjs](../../portable/team/client.mjs) applique les [mises à jour Yjs](https://docs.yjs.dev/api/document-updates) 13.6.33, licence [MIT](https://github.com/yjs/yjs/blob/main/LICENSE). Les modifications de texte sont préparées sur une réplique locale maintenue à jour. En cas d’échec de chiffrement ou de file, elle est abandonnée et reconstruite avant la prochaine édition. Le texte visible ne reçoit la modification qu’après mise en file. La file contient les mises à jour chiffrées avec [crypto.js](../../portable/crypto.js). Chaque enveloppe lie organisation, espace, document, génération, canal, appareil, époque, opération et version. Une saisie est limitée à 640 Kio et le message chiffré à 675 000 octets. Le client tire les événements par pages de 128. Le curseur désigne la réception continue des enveloppes validées. Yjs gère les dépendances internes. Les instantanés sont facultatifs. Le journal reste intégralement conservé.

[relay.mjs](relay.mjs) accepte seulement des POST JSON locaux sans Origin, avec jeton Bearer. [store.mjs](store.mjs) utilise SQLite et des transactions immédiates sur un seul hôte. L’accusé suit la validation de la transaction. Le stockage contient les empreintes des jetons, les métadonnées en clair et les contenus chiffrés. Les lecteurs consultent, les commentateurs écrivent dans le canal de commentaires, les éditeurs écrivent aussi le texte. Seul un administrateur peut retirer un autre appareil ou avancer l’époque. L’initialisation passe par une ligne JSON sur l’entrée standard du processus. Une session HTTP ne conserve aucun droit entre requêtes.

[signatures.mjs](signatures.mjs) utilise Ed25519 via Node pour signer le contenu chiffré et son contexte, avant attribution du numéro de réception. Le relais les vérifie avec Node et les clients avec WebCrypto. Le scénario fournit à chaque client un annuaire de confiance distinct par document et entreprise. La signature d’acceptation lie l’appareil, le sujet, la portée, l’époque, l’invitation et le nouveau jeton. L’administrateur doit connaître la clé publique du destinataire. Le service n’établit pas l’identité civile du sujet.

[outbox.mjs](outbox.mjs) conserve les enveloppes chiffrées et signées par appareil et génération dans une base SQLite distincte. Les clés et jetons de test sont réinjectés par le scénario. La file par défaut reste volatile si le client ne reçoit pas cette base. Une ancienne époque interdit la republication implicite. La révocation ne peut effacer ce que le destinataire a déjà obtenu.

**Restauration.** Après retour à une sauvegarde ancienne, le lanceur doit ajouter `--restored` à la commande du relais. Le test impose la quarantaine durable avant toute écoute et vérifie son maintien au prochain démarrage. Cette procédure ne détecte pas un remplacement silencieux de la base. Seules les [archives signées](#sauvegarde-et-reprise) du pilote sélectif ont une procédure d’activation avec témoin de confiance.

**Limites.** Le scénario provisionne les appareils, les clés par époque et le répertoire de vérification. Le relais reste responsable des séquences et des autorisations. OIDC/MFA, distribution et récupération des clés, conservation dans les trousseaux, réplication PostgreSQL et déploiement public restent à qualifier. Le service ne rejoint ni les routes de publication ni le coffre personnel.

## Charge et limites du relais

Le [test des permissions](permissions.test.mjs) exerce les rejets HTTP, les champs inattendus et la reprise de quarantaine. Chaque message persistant doit contenir uniquement les champs du protocole. Ce contrôle ne peut pas empêcher un client autorisé de placer du texte dans un champ permis. Le relais connaît les identifiants, les époques et la taille des messages.

Lancer `node tests/team/load.mjs` séparément sur un hôte disponible. [Le banc](load.mjs) crée un répertoire temporaire par scénario, puis le retire après fermeture de la base. Il émet six lignes JSON. Voir [les mesures et leur portée](../CLOUD_QUALIFICATION.md). Les avertissements de Node sur SQLite sont attendus.

## Initialiser une note vierge

Préparer un nouveau jeu de kits selon [Trois profils chiffrés](#trois-profils-chiffrés). Avec un kit d’administration ou d’édition en ligne, ouvrir le [transfert personnel](../../portable/documents/README.md#copier-une-note-vers-une-équipe) et saisir son mot de passe. Vérifier localement le titre, la révision et le texte, puis confirmer ou annuler. Le laboratoire autorise WebAssembly pour Argon2id. Le fichier reste réutilisable sur une autre équipe avec son mot de passe. La provenance déclarée ne prouve pas l’identité de l’auteur personnel.

La note utilise l’identité et les clés propres aux kits équipe. Le premier message signé v2 chiffre la mise à jour Yjs et la provenance. Le relais réserve cette version à `/initialize`, sous contrôle des droits et dans la transaction qui exige un journal vierge, même si l’éditeur paraît vide. Une réponse perdue déclenche un seul nouvel envoi identique. En cas de doute, conserver le fichier et rouvrir la note pour vérifier la publication. Fermer la session ne rappelle pas une requête déjà transmise. Aucun transfert n’est mis en file hors ligne.

Tester avec `node --test tests/team/initialize.test.mjs tests/team/permissions.test.mjs` puis [le parcours navigateur](../browser/README.md#transfert-personnel).

## Commentaires ancrés

Ouvrir les [profils chiffrés](#trois-profils-chiffrés) et écrire une phrase dans le profil administrateur. Dans un profil distinct, charger `commenter-1.json`. Sélectionner un passage, rédiger un commentaire de 2 000 unités UTF-16 maximum puis le publier en ligne. Le texte de la note reste en lecture seule pour ce rôle. Répondre depuis Alice, ajouter du texte avant le passage puis supprimer le passage. Le fil suit la sélection par positions relatives Yjs puis apparaît détaché. Le lecteur peut consulter les fils. Seuls les rôles administration, édition et commentaire peuvent publier.

Le navigateur signe les contributions sous l’identité de l’appareil et chiffre le canal `comment` avec une clé distincte par époque. Le relais voit le canal, les appareils, les tailles et les séquences. Les commentaires sont relus séparément du journal de texte et de ses instantanés. Les exports TXT et transferts personnels ne les incluent pas. Les saisies de commentaires ne sont pas enregistrées dans la file hors ligne. Attendre la confirmation avant de fermer. La révocation bloque les échanges futurs sans effacer les données déjà reçues. Les kits historiques à quatre identités restent limités au texte.

Exécuter `node --test tests/team/comments.test.mjs` et [la recette Playwright](../browser/README.md#commentaires-ancrés).

## Présence temporaire

Après avoir [créé de nouveaux kits](#trois-profils-chiffrés), ouvrir deux profils et activer explicitement la présence dans chacun. Le choix est désactivé à chaque ouverture. Sélectionner un passage puis déplacer le curseur. L’autre profil affiche l’appareil et les positions, sans recopier le passage. Le lecteur peut participer sans droit d’édition. Les anciens kits à quatre ou cinq identités dépourvus de clé de présence conservent leurs fonctions antérieures.

Le canal de présence signe chaque envoi et chiffre les positions relatives Yjs sous une clé dédiée à l’époque. Le relais voit l’identité de l’appareil, les horaires, les tailles et le signal de départ. Il conserve en mémoire au plus 128 entrées, départs compris, pendant six secondes après émission. Les horloges du laboratoire partagent le même poste. Une page suspendue ne peut rafraîchir son affichage qu’à la reprise. Le retrait d’accès ou la rotation invalident la présence côté relais. Rien n’est ajouté au journal, aux instantanés, aux files d’attente ou aux exports TXT.

Valider avec `node --test tests/team/presence.test.mjs tests/team/permissions.test.mjs` et la [recette Chromium](../browser/README.md#présence-temporaire).

## Inviter Camille

Utiliser le [relais persistant](#reprise-des-profils-et-du-relais) et de **nouveaux kits**. Seul le laboratoire local est concerné. Le provisionnement inscrit la clé publique fictive de Camille dans l’annuaire des six auteurs pour vérifier aussi ses contributions après rotation. Le relais démarre avec cinq appareils autorisés. Les anciens kits à quatre ou cinq auteurs restent utilisables sans les invitations.

1. Remettre `guest-identity.json` au profil de Camille hors bande. Ce fichier privé sert à signer l’acceptation et ne contient aucune clé de contenu. Garder `guest-1.json` auprès du responsable du test jusqu’à confirmation de l’acceptation.
2. Avec `admin-1.json`, choisir `guest-public.json`. Vérifier la carte de Camille et confirmer l’invitation. L’invitation expire après 15 minutes. La limite est de 128 émissions par génération de la note, y compris les invitations annulées et expirées. Conserver le fichier téléchargé pour pouvoir annuler une invitation en attente, même après redémarrage. Remettre une copie au profil de Camille hors bande. Ne jamais publier le fichier ni l’insérer dans une URL.
3. À l’accueil d’un autre profil, choisir l’identité et l’invitation puis accepter. Le navigateur signe avec Ed25519 le contexte, le sujet fictif, l’identifiant d’invitation et le jeton du nouvel appareil. Le relais valide la signature et consomme l’invitation dans la transaction d’ajout. L’annulation et la réutilisation échouent après acceptation.
4. Après succès, transmettre séparément `guest-1.json` et ouvrir ce kit. Camille lit la note et son historique, publie des commentaires et peut activer la présence. Elle ne peut ni éditer la note ni administrer les droits. Le kit contient les clés de la première époque et doit rester confidentiel. La signature prouve la possession de la clé du laboratoire, sans vérification d’identité civile.
5. En [mode sélectif](#rotation-sélective), poursuivre avec la procédure de rotation hors bande. Dans le mode historique, retirer Camille puis ouvrir `admin-2.json`. Ce mode historique ne prévoit qu’une rotation. Seuls Bob et Camille peuvent faire l’objet d’un retrait via ce pilote. Aucun des deux ne reçoit de kit de seconde époque, même si un seul est retiré. Les copies déjà obtenues ne peuvent pas être rappelées.

Contrôler les [tests navigateur](../browser/README.md#invitation-nominative) et lancer `node --test tests/team/web-signatures.test.mjs tests/team/permissions.test.mjs tests/team/demo.mjs`.

## Rotation sélective

Pour plusieurs invités ou des rôles différents, utiliser la [configuration des membres](#membres-configurables) dès la création.

Utiliser des identités fictives, les dépendances du [pilote navigateur](#trois-profils-chiffrés) et deux dossiers privés inexistants hors dépôt. Le poste chargé du provisionnement doit être de confiance. Les modes historiques ne sont pas convertis.

```bash
kits="$HOME/guuu-kits-selectifs"
etat="$HOME/guuu-relais-selectif"
node tests/team/browser-kits.mjs --selective "$kits"
node tests/team/browser-server.mjs --init "$etat" 18771 "$kits/relay.json"
```

Le relais doit être persistant. Distribuer séparément à chaque profil son kit d’époque 1. Le provisionnement initial ne crée aucune clé future. Pour inclure Camille, [l’inviter](#inviter-camille) avant le premier retrait. Après acceptation, actualiser la liste des appareils dans le profil administrateur.

1. Attendre la synchronisation des contributions. Avec `admin-1.json`, sélectionner Camille puis confirmer le retrait. L’administrateur ne peut pas se retirer. Le relais bloque les nouvelles publications jusqu’à la rotation.
2. Arrêter le relais avec Ctrl+C. Sur le poste de confiance, conserver les dossiers à leur emplacement et exécuter ces commandes avec l’époque qui vient de se terminer.

```bash
node tests/team/browser-rotate.mjs "$kits" "$etat" 1
node tests/team/browser-server.mjs --resume "$etat"
```

3. Distribuer chaque fichier de `epoch-2/` à son seul destinataire par un canal privé. Fermer les anciennes sessions et charger les nouveaux kits. Bob peut ouvrir `epoch-2/bob-2.json` et modifier le texte. Camille n’a pas de nouveau kit.
4. Avec `epoch-2/admin-2.json`, retirer Bob, arrêter le relais puis répéter les commandes avec `2` à la place de `1`. Alice retrouve l’historique avec `epoch-3/alice-3.json`. Aucun kit de cette époque ne doit être transmis à Bob ou Camille.

[L’outil local](browser-rotate.mjs) ouvre le registre arrêté sous verrou exclusif, vérifie les droits et prépare les trois nouvelles clés de groupe pour les seuls appareils actifs. Les kits conservent les clés précédentes et l’annuaire des auteurs pour relire les messages. Ne jamais distribuer le dossier complet. Un retrait ne rappelle pas les copies déjà reçues. Pour les saisies non publiées, suivre la [récupération des anciennes files](#reprise-des-profils-et-du-relais).

Conserver le dossier privé des kits en mode 0700 et ses fichiers en mode 0600. L’outil lit l’ensemble des kits initiaux, puis les générations successives. Il contrôle les jetons actifs et les clés publiques du registre. Il prépare les fichiers sous `.pending-N/`, vérifie les reçus Ed25519 `.epoch-N.receipt.json` et publie le dossier `epoch-N/` avant de valider la transaction du relais. Une époque correspond à un retrait. Avec l’invité prédéfini, le laboratoire permet cinq retraits au plus. Avec des [membres configurables](#membres-configurables), la limite dépend du nombre de cartes et l’invitation peut intervenir après rotation.

Si la préparation est interrompue, conserver les deux dossiers, arrêter le relais et reprendre la même commande. Un dossier partiellement rempli est repris si les fichiers déjà créés sont cohérents. Un fichier tronqué, une incohérence de reçu ou un fichier étranger bloquent la reprise sans écrasement. Attendre la confirmation avant de distribuer les kits. Une époque périmée est refusée. Ne pas supprimer de kits ni initialiser un second relais pour contourner un refus. Une restauration ancienne relève de la procédure de quarantaine.

Contrôler le provisionnement avec `node --test tests/team/browser-rotate.test.mjs` puis [tester les profils](../browser/README.md#rotation-sélective).

## Membres configurables

Le [mode sélectif](#rotation-sélective) accepte un annuaire préparé lors de la création du laboratoire. Utiliser uniquement des pseudonymes fictifs. Le dossier de confiance, le registre et les kits exposent les identifiants et les rôles de test aux participants autorisés. Ne jamais employer un nom réel.

```bash
essai=$(mktemp -d)
kits="$essai/kits"
etat="$essai/relais"
printf '%s\n' '[{"subject":"Atelier-1","role":"editor"},{"subject":"Atelier-2","role":"reader"}]' > "$essai/membres.json"
node tests/team/browser-kits.mjs --selective "$kits" --members "$essai/membres.json"
node tests/team/browser-server.mjs --init "$etat" 18772 "$kits/relay.json"
```

Le fichier JSON décrit un à huit sujets distincts, composés de 1 à 48 lettres ASCII, chiffres, tirets ou traits de soulignement. Le rôle est fixé au provisionnement. Un lecteur (`reader`) peut consulter la note et les discussions. Un commentateur (`commenter`) peut également répondre et ouvrir un fil. Un éditeur (`editor`) peut aussi écrire et publier un instantané. Aucun invité ne reçoit les droits d’administration.

1. Repérer la carte `DEVICE-public.json` du premier sujet. Remplacer `DEVICE` dans les consignes par l’identifiant aléatoire commençant par `g_`. Transmettre uniquement `DEVICE-identity.json` au profil concerné via un canal privé. Il contient la clé de signature individuelle, sans clé de contenu.
2. Ouvrir le kit administrateur, sélectionner la carte publique, vérifier le sujet et le rôle puis confirmer. Transmettre le fichier téléchargé hors bande. L’invité l’accepte avec son identité privée. Les mêmes règles d’expiration, d’annulation et d’usage unique que pour [l’invitation historique](#inviter-camille) s’appliquent.
3. Après acceptation, arrêter le relais. Sur le poste de confiance, remplacer `DEVICE` par l’identifiant de la carte et `1` par l’époque courante si nécessaire.

```bash
node tests/team/browser-rotate.mjs "$kits" "$etat" 1 --issue DEVICE
node tests/team/browser-server.mjs --resume "$etat"
```

4. Distribuer hors bande le seul fichier `DEVICE-1.json` de cette émission. Le nouveau membre peut relire l’historique depuis la première époque. Le kit peut donc révéler des échanges antérieurs à son adhésion. Vérifier ce point avant de partager.
5. Pour retirer cet appareil, suivre la [rotation sélective](#rotation-sélective). Depuis le nouveau kit d’administration, inviter le deuxième sujet et répéter l’émission avec l’époque courante. La carte d’origine reste utilisable pour un appareil jamais admis. Une invitation en attente doit être réémise après rotation. Un appareil révoqué ne peut pas être réinscrit.

Les cinq comptes initiaux restent disponibles. Les invités configurés remplacent l’invité prédéfini. Les rôles sont fixes et l’ajout de cartes à un registre déjà créé n’est pas prévu. Vérifier le [parcours multi-profils](../browser/README.md#membres-configurables).

## Sauvegarde et reprise

Cette procédure concerne le [relais sélectif](#rotation-sélective) persistant. Utiliser les chemins absolus `kits` et `etat` du laboratoire. Choisir des dossiers privés distincts et non imbriqués. Le poste de confiance doit conserver les kits, les reçus de rotation et le témoin courant indépendamment des archives. Ne pas le remettre au relais. Les clés privées et les clés des canaux restent nécessaires à la récupération.

**Sauvegarder.** Attendre les accusés de synchronisation, terminer les rotations et arrêter le relais. Utiliser une destination inexistante. L’outil prend un verrou SQLite exclusif et vérifie le registre, les séquences et les signatures. [La copie](browser-archive.mjs) contient déjà la quarantaine et invalide les invitations en attente. Les messages de texte et de commentaires, les instantanés et les droits sont préservés. Le contenu des messages reste chiffré. Les métadonnées, les clés publiques et les empreintes des jetons restent visibles. Limite de 128 Mio pour l’image SQLite.

```bash
archive="$HOME/guuu-archive-1"
destination="$HOME/guuu-reprise-1"
node tests/team/browser-backup.mjs save "$kits" "$etat" "$archive"
```

[La commande](browser-backup.mjs) crée `archive.sqlite` et `manifest.json`. Le manifeste signé Ed25519 lie l’empreinte SHA-256, le document, l’époque, la date et un identifiant aléatoire. Le dernier témoin signé remplace atomiquement `.backup-current.json` dans les kits. Ne jamais recopier le manifeste de l’archive vers le poste de confiance. La commande `save` laisse le relais source intact. La copie reste exclusivement destinée à la consultation privée et à la restauration en quarantaine. Elle ne peut pas être activée, même en cas de perte de la source.

**Consulter un ancien état.** La signature et l’intégrité restent vérifiables après expiration. [La lecture locale](browser-history.mjs) rejoue les messages de texte avec les clés de l’époque conservées par l’administrateur. Le résultat est un nouveau TXT en clair, sans commentaires, dans un dossier privé. Cette opération n’ouvre aucune écoute.

```bash
lecture=$(mktemp -d)
node tests/team/browser-history.mjs "$kits" "$archive" "$lecture/note.txt"
```

**Restaurer sans rouvrir les accès.** La commande suivante exige un dossier neuf. La copie reste isolée même après redémarrage. La restauration vérifie la signature et l’intégrité sans exiger de témoin récent.

```bash
node tests/team/browser-backup.mjs restore "$kits" "$archive" "$destination"
```

**Transfert planifié avec arrêt définitif de la source.** Choisir ce parcours séparé uniquement pour basculer vers un nouveau relais. Arrêter la source, vérifier que les accusés sont reçus et que les droits sont à jour. La commande `transfer` crée une nouvelle archive avant de **geler durablement la source** sous verrou SQLite. Elle invalide les invitations en attente. Elle signe ensuite une attestation de gel séparée `.backup-origin.json` sur le poste de confiance. Une sauvegarde ordinaire ne produit jamais cette attestation.

```bash
transfert="$HOME/guuu-transfert-1"
nouveau="$HOME/guuu-relais-2"
node tests/team/browser-backup.mjs transfer "$kits" "$etat" "$transfert"
node tests/team/browser-backup.mjs restore "$kits" "$transfert" "$nouveau"
node tests/team/browser-backup.mjs activate "$kits" "$nouveau"
node tests/team/browser-server.mjs --resume "$nouveau"
```

Attendre la réussite de chaque commande. L’activation hors ligne exige l’attestation de gel, le témoin courant de moins de 24 heures, l’égalité exacte des octets restaurés et des reçus de rotation cohérents. Chaque capture porte une marque aléatoire distincte. Une rotation plus récente ou inachevée interdit l’activation. La validation durable consomme les deux témoins. La source reste en quarantaine. Sauvegarder le nouveau relais après reprise.

### Reprendre un transfert interrompu

Arrêter les relais concernés et conserver les dossiers et fichiers à leur emplacement initial. Le [journal de confiance](trust-lock.mjs) `.backup-guard.sqlite` conserve une étape signée par l’administrateur. Le verrou SQLite est commun aux sauvegardes, aux transferts, aux rotations et à la remise des kits. Le système le libère même après un arrêt brutal. Ne supprimer ni cette base ni son journal SQLite. L’ancien fichier `.backup-lock` entraîne un refus, sans suppression automatique.

Si la source a été gelée mais que l’attestation n’a pas été écrite, reprendre avec les trois dossiers d’origine. La commande vérifie les empreintes, l’époque, le manifeste et la marque de gel inscrite dans la transaction de quarantaine. Elle ne gèle pas une source encore active.

```bash
node tests/team/browser-backup.mjs resume-transfer "$kits" "$etat" "$transfert"
```

Après succès, poursuivre par la restauration dans un dossier neuf, puis l’activation. Si l’activation a été réservée ou validée mais que la consommation des témoins a été interrompue, reprendre avec **la même destination**.

```bash
node tests/team/browser-backup.mjs resume-activate "$kits" "$nouveau"
```

La réservation est persistée avant la levée de quarantaine. La marque d’activation est validée dans la même transaction que la levée. Une reprise sur une destination déjà active termine le nettoyage sans l’activer de nouveau. Chaque commande peut être répétée à son étape. Les chemins, périphériques et numéros d’inode des fichiers concernés doivent rester identiques. Une autre copie, même du même transfert, reste en quarantaine. Ne jamais lancer un second relais pour contourner un refus.

Ces commandes ne convertissent pas une sauvegarde ordinaire en transfert. Elles ne compensent pas un fichier détruit, un déplacement de dossier, l’absence de journal signé, une preuve périmée ou une interruption avant la validation du gel. Une copie intègre reste consultable hors ligne. Les transferts préparés avant l’introduction du journal et dépourvus de marque de gel ne peuvent pas être repris par ces commandes.

**Pertes possibles.** Les modifications postérieures à la sauvegarde, les files locales, les brouillons et la présence ne sont pas récupérés. Les invitations en attente doivent être recréées. Un témoin local ne détecte ni le retour simultané de tout le poste de confiance et du relais à un état ancien, ni un retrait plus récent jamais enregistré sur ce poste. Le gel préalable empêche une nouvelle révocation sur la source officielle après émission de l’attestation. Il ne protège pas contre une autre copie active créée en dehors de ce parcours. Ne pas activer si la fraîcheur réelle est incertaine. Aucune garantie contre une horloge locale faussée ou un administrateur compromis.

Le [test Chromium](../browser/README.md#reprise-sur-profils-vierges) a mesuré sur une petite note fictive 0,17 s de sauvegarde, 0,16 s de reprise du transfert, 0,17 s de restauration, 0,25 s de reprise de l’activation puis 1,04 s pour rouvrir la note sur un profil vierge. Ces mesures locales excluent l’intervention humaine et la distribution des kits. Elles ne fixent aucun délai garanti. Vérifier les refus avec `node --test tests/team/browser-backup.test.mjs`.

## Préparer un secours indépendant

Sur le poste de confiance, après chaque sauvegarde signée et **avant** de perdre les kits, créer une enveloppe propre à cette image. Les chemins sont absolus. Choisir un emplacement privé neuf, séparé de l’archive. Saisir deux fois une phrase secrète longue et unique au terminal sans écho. Ne jamais la mettre dans une commande, un fichier de configuration ou une variable d’environnement.

```bash
support=$(mktemp -d)
secours="$support/secours.guuu"
node tests/team/browser-rescue.mjs "$kits" "$archive" "$secours"
node tests/team/browser-history.mjs "$secours" "$archive" --list
```

Le répertoire temporaire sert à la recette. Le fichier `.guuu` est limité à 32 Kio. Prévoir au moins 12 caractères et au plus 4 096 unités UTF-16. L’[entrée privée](browser-password.mjs) accepte également les flux anonymes des tests sous Linux avec `/proc` et refuse les fichiers ordinaires. Conserver durablement sur des supports privés distincts l’archive complète, le secours et le secret. Préserver des dossiers 0700 et fichiers 0600. Vérifier la provenance de ces supports indépendamment avant de leur faire confiance. En cas de perte du relais **et** des kits, définir `kits="$secours"` dans les commandes de consultation et de reconstruction ci-dessous. Elles déchiffrent directement le secours en mémoire et redemandent le secret à chaque exécution. Sans le bon couple archive et secours ou sans le secret, ce parcours est impossible.

L’[enveloppe](browser-rescue.mjs) utilise les primitives GUUU du client portable. Elle conserve le manifeste signé, le contexte, l’annuaire public et les clés de texte et de commentaires des époques sauvegardées. **Donner accès au secours et au secret autorise la lecture hors ligne**, même après révocation. Les clés symétriques extraites pourraient aussi déchiffrer d’autres messages obtenus des mêmes époques. Une rotation protège les époques futures. Aucun jeton de connexion, aucune clé privée de signature ou de présence, aucune autorisation de lever la quarantaine ne sont fournis. La liaison au manifeste refuse une autre sauvegarde mais ne prouve pas que l’image est la plus récente. Les sorties TXT et JSON restent à protéger séparément.

## Reconstruire après perte du relais

Cette procédure part d’une [sauvegarde signée](#sauvegarde-et-reprise) et du dossier de confiance d’origine ou du secours correspondant. Elle reste utilisable sans le relais et après expiration du témoin. Elle ne lève jamais la quarantaine et ne permet pas de retrouver des clés perdues. Les commandes utilisent les chemins absolus `kits` et `archive` décrits plus haut. Exécuter toutes les étapes de préparation sur le poste privé, avec les dépendances du pilote équipe.

**Choisir la révision.** L’[outil de consultation](browser-history.mjs) vérifie l’archive puis rejoue le journal. Un numéro correspond au nombre d’opérations de texte appliquées, pas à une heure. La révision 0 est vide pour le TXT. Pour les autres formats, voir le [secours des journaux structurés](#secours-des-journaux-structurés). Pour les exports ci-dessous, remplacer 1 par une révision disponible. Sans numéro, la dernière est utilisée.

```bash
node tests/team/browser-history.mjs "$kits" "$archive" --list
revision=1
travail=$(mktemp -d)
node tests/team/browser-history.mjs "$kits" "$archive" "$travail/note.txt" "$revision"
node tests/team/browser-history.mjs "$kits" "$archive" "$travail/discussions.json" "$revision"
```

Le TXT ne contient que la note. Le JSON inclut le texte et les discussions, y compris les réponses et les fils détachés. Les deux fichiers sont **en clair**. Les commentaires ont leur propre séquence et ne permettent pas de déduire leur date exacte par rapport aux éditions. Les positions sont interprétées sur la version choisie. Conserver l’archive signée et les kits initiaux séparément pour vérifier à nouveau l’historique. Un export en clair seul n’est pas une preuve.

**Créer la copie collaborative.** Choisir deux nouveaux dossiers distincts sous un parent privé en mode 0700 et un port local libre. Les exports précédents sont facultatifs. La [reconstruction](browser-rebuild.mjs) lit directement la sauvegarde.

```bash
nouveaux_kits="$travail/kits"
nouvel_etat="$travail/relais"
node tests/team/browser-rebuild.mjs "$kits" "$archive" "$revision" "$nouveaux_kits" "$nouvel_etat" 18773
node tests/team/browser-server.mjs --resume "$nouvel_etat"
```

Ouvrir l’adresse affichée dans un profil vierge avec le seul fichier `admin-1.json` des **nouveaux** kits. Vérifier le texte et la provenance déclarée, qui indique la version et l’empreinte SHA-256 de l’image SQLite signée. L’espace, le document, les jetons et toutes les clés sont neufs. Les profils de démonstration conservent des noms familiers mais représentent de nouvelles identités. Aucun kit n’est distribué automatiquement. Conserver tous les fichiers sur le poste de confiance et décider séparément de chaque remise de kit. Ne transmettre au relais ni le dossier des kits ni l’archive ni les exports.

Pour le TXT, la nouvelle note commence avec une seule version chiffrée et signée par le nouvel administrateur, limitée à 64 000 unités UTF-16. La limite d’image est de 128 Mio. Les fils historiques restent consultables dans l’archive. Aucun ancien droit, invitation, appareil, curseur, instantané ni opération en attente n’est importé. La récupération est limitée aux données effectivement sauvegardées. Après une interruption, suivre la [procédure de reprise](#reprendre-une-reconstruction-interrompue).

Valider avec `node --test tests/team/browser-history.test.mjs` et le [test sur profil vierge](../browser/README.md#reconstruction-après-perte-du-relais).

## Journal structuré

Suivre le [parcours par blocs](../../portable/team/README.md#coédition-par-blocs) dans les clients navigateur indépendants. Le relais distingue le format par la version signée de la première opération. Il accepte le texte historique v1 ou son initialisation v2 suivie de v1, ou bien une initialisation structurée v3 suivie exclusivement de v4. La création vérifie le journal vierge dans la transaction. Une saisie texte hors ligne antérieure qui arrive après cette création est refusée. En conserver une copie privée. Le relais observe le format, les tailles et les auteurs sans obtenir les blocs en clair.

Pour les nouvelles copies riches avec provenance, suivre les [conditions de compatibilité du client](../../portable/team/README.md#transfert-avec-le-pilote-axum). Le contrôle de reconstruction de [recovery.test.mjs](recovery.test.mjs) couvre également cette forme chiffrée de la première opération.

Depuis la racine, exécuter `node --test tests/team/{rich-y,rich-client,permissions}.test.mjs` et `node tests/browser/team-rich.mjs`. Vérifier aussi le [transfert riche](../../portable/documents/README.md#transfert-riche-dans-les-deux-sens) avec `node tests/browser/team-rich-transfer.mjs`. La sauvegarde opaque conserve le journal. Les outils de lecture et reconstruction TXT refusent les documents riches.

## Journal PDF

Le [lecteur autonome](../studio/viewer-assets.mjs) est compilé en mémoire au premier chargement de l’iframe. Le pilote Axum utilise le même lecteur.

Suivre le [parcours PDF](../../portable/team/README.md#annotations-pdf-partagées). Le relais accepte une initialisation signée v5 puis au plus 100 ajouts v6 dans le flux principal. Chaque identifiant d’ajout lie la frontière attendue aux huit premiers chiffres hexadécimaux. Le contrôle du rejeu exact précède celui de la frontière. En concurrence, le client relit et revalide le cumul avant de resoumettre après conflit confirmé. Le plafond de 1 200 points reste commun aux auteurs. Les anciens flux texte et structurés sont exclusifs de ce mode.

Le serveur opaque ne peut pas valider la géométrie. Un appareil autorisé modifié peut signer un contenu invalide. Une initialisation invalide empêche l’ouverture. En cas de dépassement authentifié dans une suite, le client limite la consultation au préfixe validé. Les instantanés, la récupération TXT et la modification du PDF original ne sont pas proposés. Les essais synthétiques se lancent avec `node --test tests/team/pdf-client.test.mjs tests/team/permissions.test.mjs` puis `node tests/browser/team-pdf.mjs`.

## Journal des projets

Vérifier le [parcours à plusieurs profils](../../portable/team/README.md#projet-partagé) avec `node --test tests/team/project-client.test.mjs tests/team/permissions.test.mjs` et `node tests/browser/team-project.mjs`. Le modèle de tâches du Studio est [partagé avec le client](../../portable/team/tasks.mjs). Les opérations chiffrées et signées v7 (création) et v8 (ajout ou modification) occupent un journal dédié. La frontière attendue figure dans l’identifiant signé. Une modification concurrente oblige à relire le journal et à contrôler la révision de la tâche avant de soumettre à nouveau. Un identifiant déjà confirmé avec la même signature renvoie son accusé.

Limites de 4 096 opérations, création incluse, 65 536 caractères de charge chiffrée par message, 1 024 tâches et 2 Mio de JSON pour le modèle. Les clients relisent toutes les opérations. Un auteur autorisé modifié peut envoyer des données opaques incompatibles. Une initialisation invalide empêche l’ouverture. Une modification incompatible interrompt la lecture et préserve le préfixe validé. Aucun instantané Yjs ni récupération TXT pour ce mode.

### Descriptions Yjs

Le [modèle de description](../../portable/team/task-description.mjs) utilise un Y.Text indépendant pour chaque identifiant de tâche. Les mises à jour empruntent le journal v8 signé et chiffré. Chaque publication consomme une opération du journal, sans changer les révisions des champs de gestion. Utiliser la même version du client sur tous les appareils. Les journaux existants restent lisibles. Après un accusé perdu, le client relit le journal et peut terminer le premier envoi avant de publier le texte corrigé. Cet état de reprise est limité à la session. Un ancien client peut refuser les opérations de description qu’il ne connaît pas.

Exécuter `node --test tests/team/task-description.test.mjs tests/team/project-description.test.mjs` puis `node tests/browser/team-description.mjs`. Le parcours [à deux appareils](../../portable/team/README.md#description-collaborative) couvre la fusion et l’isolation des tâches.

### Agenda partagé

Le [parcours multi-profils](../../portable/team/README.md#agenda-partagé) utilise une révision globale indépendante des tâches. Vérifier le contrôle des conflits et la réouverture avec `node --test tests/studio/calendar.test.mjs tests/team/project-calendar.test.mjs` puis `node tests/browser/team-calendar.mjs`. Une opération v8 signe et chiffre l’ensemble des événements. Les identités existantes doivent être conservées. L’agenda apparaît vide à la lecture des projets antérieurs à son introduction. Utiliser des clients de même version pour écrire et relire les nouvelles opérations.

Le [test des rappels](reminders.test.mjs) vérifie les horaires et les acquittements indépendants avec `node --test tests/team/reminders.test.mjs`. Voir le [parcours des participants](../../portable/team/README.md#participants-et-rappels-locaux).

### Organisation et archivage

Tester le [parcours du projet](../../portable/team/README.md#organisation-du-projet) avec `node --test tests/team/project-advanced.test.mjs tests/team/permissions.test.mjs` et `node tests/browser/team-advanced.mjs`. Les signatures du journal lient le type et l’auteur à chaque opération. Le relais connaît les types discussion (v9), archivage (v10) et réouverture (v11). Il vérifie les rôles et la frontière du journal sous transaction. Le client valide après déchiffrement les références, les cycles et la forme attendue pour le type signé. Les commentaires du projet utilisent la clé du projet et sont lisibles par ses lecteurs.

### Tableau et jalons

Le [parcours du tableau](../../portable/team/README.md#tableau-et-jalons) utilise des opérations v8 du projet signées et chiffrées. Les déplacements passent par `moveTask`. La configuration des colonnes et les jalons utilisent [board.mjs](../../portable/team/board.mjs). Ces opérations vérifient la révision du projet entier. Exécuter `node --test tests/team/board.test.mjs tests/team/project-board.test.mjs` puis `node tests/browser/team-board.mjs`.

### Lien vers les notes

Le [lien personnel](../../portable/team/README.md#note-liée-à-une-tâche) est une opération v8 du journal du projet. L’association exige la révision attendue de la tâche. Le relais contrôle le rôle et la frontière du journal sans lire la référence. Tester avec `node --test tests/team/project-links.test.mjs` puis `node tests/browser/team-links.mjs`.

### Secours des journaux structurés

Préparer le [secours indépendant](#préparer-un-secours-indépendant) avant la perte des kits. Sur un poste privé disposant des dépendances verrouillées, utiliser le secours et son mot de passe, ou remplacer `$secours` par le dossier de confiance original. Le relais peut rester hors ligne. L’archive reste en quarantaine.

```bash
travail=$(mktemp -d)
node tests/team/browser-history.mjs "$secours" "$archive" --list
node tests/team/browser-history.mjs "$secours" "$archive" "$travail/etat.json"
node tests/team/browser-history.mjs "$secours" "$archive" "$travail/premiere.json" 1
```

La liste indique le type, les révisions disponibles et l’empreinte de l’image. La première révision structurée correspond à l’initialisation. Toute demande relit et vérifie le journal entier avant de retenir la révision choisie. Une lacune, une signature non valide ou une opération incompatible après cette révision bloque aussi l’export.

Le [JSON de consultation](history-state.mjs) contient `revision`, `total`, `digest`, `kind` et l’état suivant selon le type.

- **rich** conserve les blocs et textes du modèle riche.
- **pdf** conserve l’empreinte, les rectangles des pages, les annotations et les appareils auteurs dans le même ordre. Le PDF original doit être sauvegardé séparément.
- **project** conserve le projet, le tableau, les jalons et l’agenda. Dans `details`, chaque identifiant de tâche donne accès à sa description, ses discussions avec auteurs et son éventuelle référence documentaire. Les notes personnelles, leurs droits et les rappels locaux restent séparés.

**Le fichier exporté est en clair.** Utiliser un nouveau nom JSON dans un dossier privé 0700 sur un système acceptant les liens physiques. La sortie est limitée à 128 Mio et créée en mode 0600 sans écrasement. Les identifiants de tâches, d’appareils et de participants sont sensibles. Le fichier seul ne prouve ni l’origine ni la fraîcheur du contenu. Conserver l’archive signée et protéger le secours sur un support distinct. La sortie TXT est réservée au journal texte. La reconstruction structurée utilise la sauvegarde signée, jamais le JSON exporté.

Valider avec `node --test tests/team/history-state.test.mjs tests/team/browser-structured.test.mjs` et `node tests/browser/team-structured.mjs`.

### Reconstruction structurée

Utiliser la [commande de reconstruction](#reconstruire-après-perte-du-relais) avec la révision souhaitée ou `latest`. On peut remplacer `$kits` par `$secours`. Choisir deux destinations vierges. Vérifier ensuite la copie dans un profil vierge avec le nouveau kit administrateur. Conserver le PDF source séparément et rouvrir exactement les mêmes octets pour modifier ses annotations.

Chaque opération retenue est chiffrée avec la nouvelle clé et signée par le nouvel administrateur. Les attributions historiques indiquent l’appareil déclaré dans l’archive vérifiée. Les signatures originales restent dans cette archive. Un nom d’appareil identique dans le nouvel espace ne prouve aucune continuité d’identité. Revoir les affectations, les participants et les liens avant de remettre les kits. Une association à une note n’accorde aucun accès à son espace personnel.

Avant publication, la commande relit le nouveau journal et compare son état à la projection vérifiée. Les deux dossiers complets sont publiés séparément sans écrasement. Le relais ne devient utilisable qu’au dernier renommage de l’image SQLite. En cas d’interruption, suivre la [reprise contrôlée](#reprendre-une-reconstruction-interrompue).

Le client vérifie le préfixe reconstruit entier avant de l’afficher, dans la limite de 32 Mio chiffrés. Les instantanés riches reconstruits sont revérifiés avec le journal sans accélération par preuve locale. La reconstruction conserve les limites de taille et de nombre d’opérations du laboratoire. L’ajout de la provenance peut faire dépasser une limite et entraîner un refus. Une archive proche de la limite peut laisser peu de place aux modifications. Ne jamais utiliser un dossier incomplet après interruption.

Tester avec `node --test tests/team/recovery.test.mjs tests/team/browser-structured.test.mjs`, `node tests/browser/team-structured.mjs` et `node tests/browser/team-rebuild-media.mjs`.

Lors d’une nouvelle reconstruction, la provenance renvoie à la dernière archive utilisée. Les attributions déjà historiques restent indicatives. Pour remonter la chaîne des signatures, conserver chaque archive et son secours séparément. Les profils Chromium de `team-structured.mjs` vérifient une seconde perte après édition.

### Reprendre une reconstruction interrompue

La publication nécessite Linux, Python 3 avec ctypes et une libc exposant `renameat2`. Sur le poste privé, conserver les deux dossiers, les fichiers temporaires et le plan chiffré `.<nom-des-kits>.rebuild-plan` placé à côté du dossier des kits. Ne déplacer, modifier ou distribuer aucun fichier. La procédure est la même pour une note texte, un document riche, des annotations PDF ou un projet.

Si la commande initiale a été interrompue pendant la publication et que `team.sqlite` est absent, reprendre avec la même source, les mêmes chemins absolus, la même révision et le même port. Utiliser le secours à la place de `$kits` si nécessaire. Le mot de passe est redemandé en privé.

```bash
node tests/team/browser-rebuild.mjs --resume "$kits" "$archive" "$revision" "$nouveaux_kits" "$nouvel_etat" 18773
node tests/team/browser-server.mjs --resume "$nouvel_etat"
```

Le [module de publication](rebuild-publish.mjs) contrôle le plan, les destinations et les empreintes avant de poursuivre. Un chemin occupé par un tiers, une substitution ou un plan altéré entraîne un refus. Le fichier de provisionnement des nouveaux kits ne permet pas d’initialiser un autre serveur. Seule l’image finale est utilisable par le serveur.

Une panne avant l’enregistrement du plan ne laisse aucune destination publiée. Les répertoires privés temporaires `.guuu-rebuild-*` peuvent subsister et ne sont jamais repris sans plan. Recommencer depuis la sauvegarde avec des chemins vierges. Si `team.sqlite` existe déjà, la reconstruction ne doit pas être relancée. Utiliser la commande du serveur avec `--resume`, vérifier l’empreinte d’origine et le contenu avec le nouveau kit administrateur avant toute remise de kit. En cas de doute sur les fichiers présents, préserver les deux dossiers pour diagnostic hors ligne.

Les tests `node --test tests/team/rebuild-resume.test.mjs` provoquent des arrêts forcés sur données fictives. Le protocole suppose un poste de confiance et un système de fichiers local assurant le renommage exclusif et la synchronisation sur disque. Il ne protège pas contre une restauration simultanée de tout le poste à un état antérieur.
