# Vérification du client portable

Depuis la racine avec Node 22.23.4, lancer `node --test portable/tests/pure.mjs`. Le test vérifie les enveloppes de compte et de récupération, le refus des données altérées ou déplacées entre contextes, un vecteur SigV4 synthétique et la convergence du journal. Aucun fournisseur contacté.

Pour le presse-papiers, `node --test portable/tests/{selection,transfers}.mjs` vérifie les racines imbriquées, les collisions de noms, les cycles, les déplacements concurrents, le rechiffrement des copies par blocs, l’annulation partielle, la réouverture et les mises à jour concurrentes des favoris ou de la position de lecture.

Pour la sélection, lancer `node --test portable/tests/selection.mjs`. La file conserve l’ordre et exclut les doublons, les fichiers incompatibles et les cycles. Python 3 relit le ZIP UTF-8 et vérifie chemins, CRC et contenu. Les tests exercent également les plafonds de 128 Mio et de 10 000 entrées, les collisions et l’annulation.

Pour les transferts, lancer `node --test portable/tests/transfers.mjs`. Deux fichiers virtuels de 2 Tio contrôlent le total, la lecture bornée à un bloc de 4 Mio, la pause et le verrouillage. Un fichier de 4 Mio et 37 octets traverse les reprises en import et en export, avec vérification des altérations et des collisions. Les doubles en mémoire remplacent S3, le stockage local et les handles de fichiers. Ces tests ne mesurent ni le débit ni la capacité réelle du disque.

Avec le client servi sur `http://127.0.0.1:1420/portable/`, lancer `node portable/tests/s3-drive.mjs`. Deux contextes Chromium indépendants partagent un stockage simulé en mémoire. Le premier crée le coffre, importe un texte et utilise les raccourcis de copie, déplacement et collage. Le second se reconnecte à 320 pixels, vérifie le téléchargement octet par octet, retrouve la copie dans le sous-dossier et la déplace vers la racine sans écraser le fichier d’origine. Le scénario vérifie aussi le menu mobile, la sélection multiple et le nettoyage du presse-papiers au verrouillage. Le test bloque les sorties réseau et ne qualifie ni CORS ni IAM.

Avec le même serveur local, `node portable/tests/login-mobile.mjs` utilise Chromium à 320 pixels et un journal chiffré synthétique de 1 001 événements. Le test vérifie les attributs de saisie automatique, la construction de l’adresse IDrive, les espaces significatifs du mot de passe, le brouillon de session sans secrets, la correction après erreur, l’annulation, la progression et le plafond de huit lectures simultanées. Le navigateur bloque les sorties réseau. Le remplissage par le gestionnaire de mots de passe Android reste à vérifier sur appareil.

Pour GUUU Links, `node --test portable/tests/links.mjs` vérifie la sélection récursive, la signature SigV4 recalculée indépendamment, la phrase, la corruption, l’expiration, les origines interdites, la confirmation des fournisseurs tiers et la révocation. `node portable/tests/links-browser.mjs` intercepte toutes les requêtes HTTPS dans deux profils Chromium jetables. Le propriétaire crée un partage à 1440 pixels. L’invité corrige sa phrase à 320 pixels, lit le document, ferme puis rouvre le partage et vérifie le refus après révocation. Le scénario transmet directement le fragment à `/portable/` et ne teste pas le routage public de `/s/`. Aucune adresse privée n’est journalisée. La révocation ne rappelle pas un manifeste déjà récupéré.

`node --test portable/tests/handoff.mjs` couvre les kits et invitations à usage unique et l’appairage ECDH sur relais simulé, y compris les refus, le rejeu, la substitution et l’expiration. Le scénario Chromium `links-browser.mjs` contrôle également le retrait explicite à 320 pixels et le blocage avant tout accès S3 si l’origine reste à confirmer ou si le rôle annoncé diffère de l’invitation chiffrée.

Pour le kit de connexion, lancer `node --test portable/tests/account.mjs`. Des clés synthétiques éphémères servent à vérifier hors réseau la réouverture, l’absence des valeurs en clair, la confirmation de l’origine et le refus des champs inattendus, phrases incorrectes et données altérées. Le contrôle de la politique IAM porte sur le préfixe et la création conditionnelle, sans appel au fournisseur.

Pour les invitations, lancer `node --test portable/tests/invitation.mjs`. Deux clés éphémères distinctes permettent de vérifier hors réseau les rôles lecteur, déposant et contributeur. Les tests contrôlent la séparation entre enveloppes de compte et de membre et le refus des données altérées ou des champs secrets supplémentaires.

Pour le coffre V2, lancer `node --test portable/tests/vault.mjs` avec 300 Mio libres. Le test écrit sous `portable/tests/.vault-*` et supprime son dossier en fin de parcours. Il interrompt puis reprend 5 001 entrées avec un fichier de 256 Mio et 37 octets, compare les SHA-256 et contrôle le refus d’un bloc altéré ou du marqueur final absent.

Pour le repère de confiance, lancer `node --test portable/tests/trust.mjs`. Le test hors réseau accepte les ajouts et refuse les retraits, substitutions, doublons authentifiés, mauvais comptes ou clés et dépassements de 100 000 événements.

Pour T12, lancer `node --test portable/tests/archive.mjs`. Un corpus synthétique en mémoire traverse deux blocs chiffrés. Le test compare les SHA-256, le fichier vide et le manifeste avec ses tags, puis vérifie le refus des chemins et références invalides, des dépassements, du mauvais mot de passe, des modifications, des troncatures et des octets ajoutés.
Les tests de profils contrôlent les quatre champs publics, refusent les secrets et les accesseurs, puis vérifient la convergence des suppressions et réajouts entre deux comptes synthétiques.


Avec Playwright et Chromium installés selon `tests/browser/README.md`, servir les fichiers statiques de `portable/` sous `http://127.0.0.1:1420/portable/`. Exécuter `node portable/tests/form.mjs`. Le test vérifie les trois modes du formulaire à 320, 390 et 1440 pixels, le kit replié et le focus sur la clé d’accès. Une session de présentation injectée uniquement dans la page jetable exerce Nouveau, la fermeture sans création, les dossiers, la recherche, la sélection dans plusieurs vues, la lecture de la sélection, le téléchargement ZIP et les favoris sans émuler S3. Il bloque les requêtes autres que les ressources locales du client et ne soumet aucun identifiant. Le préremplissage des deux formulaires doit vider les champs secrets, réinitialiser les choix de mémorisation et laisser le navigateur sur la même page sans soumission.
Lancer aussi `node portable/tests/account-browser.mjs` sur cette même page. Le test télécharge la politique, vérifie le préfixe et les refus avant requête pour un mot de passe identique à la phrase, une origine invalide ou différente et un autre identifiant.

À 390 pixels, Playwright vérifie aussi la dérivation Argon2id et le déchiffrement WebCrypto dans Chromium avec une enveloppe éphémère.

Le journal est relu dans les deux sens pour vérifier les listes concurrentes, les préférences et l’historique, y compris les reprises anciennes sans date. À chaque largeur, Chromium génère un PNG en mémoire puis décode sa miniature JPEG de 256 × 128 pixels. Un type incohérent et un SVG doivent rester sans miniature.
La détection MediaSource est vérifiée avec les codecs WebM VP8 et Opus explicites, sans téléchargement de média.

Les tests Node vérifient aussi les pistes SRT et WebVTT voisines, le retrait des balises, le rejet des directives et les plafonds de taille UTF-8, de lignes et de répliques. Ils contrôlent les durées et dimensions à la création et à la mise à jour des fichiers, le refus sur dossier et la résolution des écritures concurrentes.

Avec le serveur local et FFmpeg incluant libvpx-vp9, lancer `node portable/tests/media-range.mjs`. Un profil Chromium jetable active le service worker de `/portable/`. Le test déplace les données d’un MP4 classique après un espace logique de 5 Gio avec des offsets `co64`. Seules les extrémités et les blocs demandés sont matérialisés. Vérifications réalisées hors S3 : HEAD sans lecture, plages ouvertes, suffixes, chevauchement de blocs, erreurs 416, refus depuis une autre fenêtre, révocation, démarrage, recherche et reprise à 63 secondes. Un second profil sans service worker vérifie le repli MediaSource avec le début d’un WebM. Les clips temporaires sont supprimés à la fin.

Avec le même serveur local et FFmpeg incluant libvpx, lancer `node portable/tests/media.mjs`. Un clip WebM temporaire de trois secondes est généré sous ce dossier puis effacé. Chromium en mesure la durée et les dimensions, rejette une liste déguisée et vérifie à une seconde le texte français, le passage à l’anglais et la désactivation. À 320 et 1440 pixels, des fichiers locaux synthétiques exercent la lecture audio et vidéo, J K L, les sauts au clavier, la vitesse, le plein écran si disponible, le filtrage de la file mixte, les commandes Précédent et Suivant, l’enchaînement automatique sans boucle, le mini-lecteur non modal et sa restauration, le nettoyage des commandes et métadonnées Media Session au verrouillage ou sur `pagehide`, le zoom et la navigation entre images ou documents. Pour le PDF, le test vérifie l’isolation du cadre, sans présumer de la disponibilité du moteur de rendu. Un port WebView simulé vérifie les seuls indicateurs d’activité, le refus d’une origine tierce et les commandes pause et arrêt. Le service Android et sa durée de vie nécessitent un essai sur appareil. Aucun compte requis.

## Qualification IDrive du 16 décembre 2026

Utiliser des identifiants de qualification aléatoires dans un bucket de test. Vérifier que les préfixes sont absents au départ. Ne jamais journaliser les clés, les URL de session ou les adresses de lecture. Après l’essai, nettoyer exclusivement les objets produits et vérifier que les préfixes sont vides.

- Sur un bucket physique IDrive, deux comptes simultanés ont présenté des bibliothèques distinctes. Un profil Chromium vierge a ouvert la fiche chiffrée via une passerelle isolée. Aucun accès S3 ni mot de passe en clair dans SQLite. Vidéo distante et sélection SRT/VTT confirmées après récupération.
- Deux sessions simultanées du même espace ont conservé deux imports, un favori, une miniature, une liste, l’historique et le thème après actualisation. Un verrouillage pendant un envoi a interrompu la publication.
- Le serveur local Linux a permis la copie de quatre fichiers, récupérés depuis un autre profil. Le lanceur Windows x64 sous Wine a servi son interface à Chromium pour créer deux comptes et relire une vidéo sur IDrive.
- Les contrôles ne qualifient ni un second fournisseur, ni des permissions physiques indépendantes, ni la résistance à la suppression ou à la restauration d’un ancien état par le fournisseur.

La dernière qualification IDrive a enregistré les coordonnées d’un compte dans le journal chiffré du second. Un nouveau profil navigateur a chargé la fiche sans renseigner les champs secrets. La suppression a ensuite retiré la fiche du carnet. Sur guuu.fr, un import JSON synthétique a survécu au rechargement. L’export a restitué exactement les trois champs attendus et l’oubli a persisté au rechargement suivant.

`retry.mjs` vérifie hors réseau les délais des requêtes S3, le budget de 30 minutes des relances par bloc avec horloge simulée, les refus définitifs et l’annulation pendant l’attente.

Après démarrage du serveur de test, lancer `node portable/tests/verify.mjs`. Node crée une archive synthétique. Chromium se déconnecte après le chargement de la page, vérifie cette archive puis refuse un mauvais mot de passe, une troncature et une altération. Le test exige zéro requête après déconnexion, la remise à zéro des champs et l’absence d’ouverture du coffre.

Pour T07 dans Chromium, exécuter `node portable/tests/trust-browser.mjs` avec le serveur local. WebCrypto produit un événement et un repère. Après rechargement, la même enveloppe permet de lire le repère. Le test vérifie l’acceptation d’un ajout et le refus d’un retrait, d’une substitution ou d’un autre compte. Les lectures intégrales et interruptions sur stockage réel doivent être qualifiées séparément.

Les bornes de 2 Tio par fichier et de 100 000 événements sont validées sur la structure du manifeste. Le transfert physique de qualification utilise 256 Mio et 37 octets.

Avec le serveur local, `node portable/tests/android-files.mjs` simule le port de fichiers Android dans Chromium. Il vérifie l’origine et le maintien du sélecteur Web, le refus d’autorisation, la reprise après interruption, le rejet d’un marqueur invalide et des collisions, le verrouillage et la libération des accès. Les tranches font au plus 128 Kio et les messages JSON au plus 256 Kio. Le fournisseur SAF et les autorisations du système restent à tester sur appareil.

directory.mjs utilise le disque privé du profil Chromium jetable et contrôle les accès en lecture seule, les refus de remplacement et de traversée, ainsi que l’annulation. Le bloc 262144 teste le chemin à 1 Tio sans écrire un téraoctet.

Exécuter `node --test portable/tests/iam.mjs` pour contrôler les préfixes et actions proposés par rôle. Avec le serveur local, `node portable/tests/invitation-browser.mjs` vérifie dans Chromium à 320 pixels qu’un accord absent, une origine différente ou une mauvaise phrase provoquent un refus sans requête externe. Après refus, les champs restent corrigibles et le consentement est retiré. La fermeture efface les secrets de l’invitation et du kit, également testé par `node portable/tests/account-browser.mjs`. Aucun test local ne prouve l’application effective de la politique IAM chez le fournisseur.

iam.mjs contrôle les ressources, les préfixes de liste, la condition de création exclusive et les entrées malformées. Aucun test local ne remplace la vérification des droits effectifs S3.
