# GUUU pour Linux x86_64

Depuis le dossier extrait `guuu-0.1.0`, lancer `./usr/bin/guuu-desktop --drive` pour ouvrir **GUUU · Mon Drive** dans une fenêtre dédiée. Le lanceur de cette archive utilise le PATH et peut viser une ancienne installation. La commande relative avec `./` cible le binaire extrait. Indiquer les coordonnées du bucket puis ouvrir ou créer un compte portable. Réduire la fenêtre pour conserver la session pendant la lecture. La fermer termine la session du Drive intégré.

Le coffre historique reste accessible depuis **Déverrouiller**. Pour migrer un profil existant, déverrouiller le bureau, activer le web local, ouvrir le lien de copie et confirmer la destination. Ne supprimer ni le profil ni le trousseau.

Pour transférer un dossier ou télécharger tout le Drive après fermeture de la fenêtre, choisir **Transferts en arrière-plan** à l’accueil. Installer au préalable Node.js 22 ou plus récent sous /usr/bin/node. Garder la session Linux ouverte et le disque connecté. Rouvrir le même panneau pour suspendre ou arrêter le lot. Un export écrit en clair dans le dossier sélectionné.

Pour rouvrir automatiquement un coffre sur un ordinateur personnel, cocher la sauvegarde des identifiants puis celle du mot de passe dans le Drive intégré. Le navigateur ne dispose pas du pont privé Linux. Le trousseau doit être persistant et accessible. Toute personne ayant accès à la session déverrouillée peut alors ouvrir les fichiers.

Pour le bureau complet, lancer `./usr/bin/guuu-desktop` sans argument.
La commande `guuu 1048576` ou `./usr/bin/guuu 1048576` teste le chiffrement
et la lecture d’un corpus local synthétique.

L’archive nécessite les bibliothèques système GTK 3 et WebKitGTK 4.1, une
session D-Bus avec Secret Service, secret-tool, Zenity, Poppler, Python 3,
prlimit, FFmpeg et FFprobe avec le protocole fd, GStreamer et les codecs
adaptés. Les exécutables auxiliaires sont recherchés sous /usr/bin.
Conserver le trousseau et la sauvegarde du profil. Lancer `./usr/bin/guuu-desktop backup`
avec le chemin absolu d’un nouveau dossier hors ligne après fermeture du bureau.
Pour restaurer sur un profil vierge, utiliser `./usr/bin/guuu-desktop restore` et le
chemin absolu du dossier sauvegardé.

Dans Réglages, ajouter une connexion S3 uniquement si nécessaire.
Le web complet et le compagnon se lancent depuis le coffre déverrouillé.
Leurs liens privés doivent rester sur ce poste. Choisir Quitter après usage.
Pour la diffusion chiffrée, utiliser Mon Drive et un récepteur GUUU Google Cast enregistré.
Configurer son identifiant dans GUUU_CAST_APP_ID avant le lancement ou dans /etc/guuu/cast-app-id.
Le contrôleur utilise PyChromecast 13.1. Ouvrir un MP4, choisir Diffuser, puis saisir le code secret de la TV.
Garder le panneau ouvert. Aucun mode HTTP de secours.

Paquet local d’essai, non signé. Les sommes SHA-256 permettent de comparer
les fichiers, sans authentifier leur provenance. La licence Endmii 1.0 est en vigueur depuis la publication de la RC57 et s’applique à la RC58. Elle ne couvre pas les éditions antérieures à la RC57. Voir le fichier LICENSE du tag correspondant sur https://github.com/guomangu/endmii et les avis propres aux composants tiers.

Depuis le site, `guuu://open` présente le Drive si le bureau reconnaît le protocole. Collez le code vous-même. Si nécessaire, choisissez **Ouvrir un code, un lien ou un fichier**. Le presse-papiers peut conserver la valeur.

**Importer un dossier** ouvre le sélecteur GTK de répertoire. Vérifiez le dossier de destination puis confirmez. Les liens symboliques sont refusés. Pour une sélection indépendante, choisissez **Importer des fichiers**.
