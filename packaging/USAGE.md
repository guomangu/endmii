# GUUU pour Linux x86_64

Le menu des applications ouvre **GUUU · Mon Drive** directement avec `/usr/bin/guuu-desktop --drive`. Indiquer les coordonnées du bucket puis ouvrir ou créer un compte portable. Réduire la fenêtre pour conserver la session pendant la lecture. La fermer termine la session du Drive intégré.

Pour le coffre historique ou les transferts autonomes, choisir **Bureau complet** dans le menu contextuel de GUUU ou lancer `/usr/bin/guuu-desktop`. Choisir ensuite **Déverrouiller** pour ouvrir le coffre. Pour migrer un profil existant, déverrouiller le bureau, activer le web local, ouvrir le lien de copie et confirmer la destination. Ne supprimer ni le profil ni le trousseau.

Pour transférer un dossier ou télécharger tout le Drive après fermeture de la fenêtre, choisir **Transferts en arrière-plan** à l’accueil. Installer au préalable Node.js 22 ou plus récent sous /usr/bin/node. Garder la session Linux ouverte et le disque connecté. Rouvrir le même panneau pour suspendre ou arrêter le lot. Un export écrit en clair dans le dossier sélectionné.

Dans l’archive extraite, utiliser `./usr/bin/guuu-desktop` depuis le dossier guuu-0.1.0.
La commande `guuu 1048576` ou `./usr/bin/guuu 1048576` teste le chiffrement
et la lecture d’un corpus local synthétique.

L’archive nécessite les bibliothèques système GTK 3 et WebKitGTK 4.1, une
session D-Bus avec Secret Service, secret-tool, Zenity, Poppler, Python 3,
prlimit, FFmpeg et FFprobe avec le protocole fd, GStreamer et les codecs
adaptés. Les exécutables auxiliaires sont recherchés sous /usr/bin.
Conserver le trousseau et la sauvegarde du profil. Lancer `guuu-desktop backup`
avec le chemin absolu d’un nouveau dossier hors ligne après fermeture du bureau.
Pour restaurer sur un profil vierge, utiliser `guuu-desktop restore` et le
chemin absolu du dossier sauvegardé.

Dans Réglages, ajouter une connexion S3 uniquement si nécessaire.
Le web complet et le compagnon se lancent depuis le coffre déverrouillé.
Leurs liens privés doivent rester sur ce poste. Choisir Quitter après usage.
Pour la diffusion facultative, définir GUUU_CAST_PYTHON avant le démarrage
avec le chemin absolu d’un interpréteur dédié disposant de PyChromecast 14.1.1,
async-upnp-client 0.49.2 et pyatv 0.18.0. Aucun environnement Python n’est fourni.

Paquet local d’essai, non signé. Les sommes SHA-256 permettent de comparer
les fichiers, sans authentifier leur provenance. Licence de distribution non précisée.

Depuis le site, la demande d’ouverture de `guuu://open` lance le Drive dans une nouvelle fenêtre privée si le bureau reconnaît le protocole GUUU. Coller ensuite le lien dans l’application et vider le presse-papiers si nécessaire. Si le protocole est indisponible, ouvrir le Drive manuellement.
