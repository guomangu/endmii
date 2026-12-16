# Adaptateur natif

`main.rs` démarre verrouillé. Les commandes asynchrones unlock, list, mkdir, import_file et lock accèdent à une seule instance de `Drive` protégée par mutex. Seul Zenity fournit le chemin d’import. `drive.rs` gère les dossiers, les objets chiffrés et l’index sous le répertoire local de l’application.

Sous Linux, `convertFileSrc(id, 'guuu-media')` produit `guuu-media://localhost/<id>`. Le protocole sert MP4, M4V, WebM et OGV selon l’extension, sous réserve des codecs locaux. HEAD annonce la longueur claire. GET demande une plage unique, plafonnée à 2 Mio. Une requête sans plage au-delà de cette taille, une plage multiple ou un suffixe trop grand reçoit 416. Les réponses interdisent la mise en cache. Le verrouillage refuse les nouvelles lectures sans effacer les octets déjà livrés au décodeur.

Exécuter `cargo test --locked single_range` depuis le parent. Vérifier également l’import, les sauts vidéo et le verrouillage dans la fenêtre native avec des données synthétiques.

Pour les vidéos de 1 octet à 8 Mio inclus, `preview_video` renvoie les octets déchiffrés en une réponse IPC binaire. Ce repli évite de dépendre de la prise en charge du protocole personnalisé par WebKit. L’interface doit révoquer son URL Blob dès la fermeture ou le verrouillage. La CSP autorise Blob uniquement pour les médias. La liste d’extensions ne garantit ni la validité du conteneur ni la disponibilité du codec. Les vidéos plus grandes restent tributaires du support des plages par le moteur natif.
