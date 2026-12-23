# GUUU pour Linux x86_64

Le menu des applications ouvre **GUUU · Mon Drive** directement avec `/usr/bin/guuu-desktop --drive`. Indiquer les coordonnées du bucket puis ouvrir ou créer un compte portable. Réduire la fenêtre pour conserver la session pendant la lecture. La fermer termine la session du Drive intégré.

Pour le coffre historique ou les transferts autonomes, choisir **Bureau complet** dans le menu contextuel de GUUU ou lancer `/usr/bin/guuu-desktop`. Choisir ensuite **Déverrouiller** pour ouvrir le coffre. Pour migrer un profil existant, déverrouiller le bureau, activer le web local, ouvrir le lien de copie et confirmer la destination. Ne supprimer ni le profil ni le trousseau.

Pour transférer un dossier ou télécharger tout le Drive après fermeture de la fenêtre, choisir **Transferts en arrière-plan** à l’accueil. Installer au préalable Node.js 22 ou plus récent sous /usr/bin/node. Garder la session Linux ouverte et le disque connecté. Rouvrir le même panneau pour suspendre ou arrêter le lot. Un export écrit en clair dans le dossier sélectionné.

## Réouverture sur cet ordinateur

Pour vérifier le client installé par RPM ou DEB, fermer les anciennes fenêtres après les transferts, puis lancer `/usr/bin/guuu-desktop --drive`. Une ancienne entrée de menu personnelle peut ouvrir un autre programme. Les commandes `type -a guuu-desktop` et `grep '^Exec=' ~/.local/share/applications/guuu.desktop /usr/share/applications/guuu.desktop` permettent de comparer les chemins si ces fichiers existent.

Dans **GUUU · Mon Drive**, cocher la sauvegarde des identifiants avant celle du mot de passe. L’ouverture automatique est réservée au Drive Linux intégré avec un trousseau persistant. Le navigateur et la PWA peuvent solliciter leur propre gestionnaire de mots de passe, avec remplissage à la demande. Vérifier `/usr/bin/secret-tool` et le service Secret Service de la session graphique si l’option reste indisponible. Toute personne ayant accès à la session déverrouillée peut alors ouvrir les fichiers.

## Bureau et sauvegarde

Conserver le trousseau et la sauvegarde du profil. Lancer `/usr/bin/guuu-desktop backup`
avec le chemin absolu d’un nouveau dossier hors ligne après fermeture du bureau.
Pour restaurer sur un profil vierge, utiliser `/usr/bin/guuu-desktop restore` et le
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
