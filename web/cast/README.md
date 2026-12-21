# Diffusion locale chiffrée vers une TV Google Cast

Le client actif lit les blocs du coffre et les rechiffre avant leur sortie vers la TV. Fedora utilise directement PyChromecast et l’adresse IPv4 privée du récepteur. Chrome Android et la PWA utilisent le canal de messages Google Cast du navigateur, sans ordinateur auxiliaire. Aucun serveur GUUU ne reçoit le film. Le stockage S3 peut rester distant. Le lancement dépend du service Cast et du téléchargement du logiciel du récepteur. Il ne s’agit pas d’un mode hors connexion.

## Installer le récepteur

1. Dans le kit, servir le contenu de receiver sur une origine HTTPS dédiée de confiance. Servir aussi les .mjs avec un type JavaScript. Enregistrer l’URL complète de receiver.html comme récepteur Web personnalisé dans la [console Cast](https://cast.google.com/publish/). En test, enregistrer le Chromecast auprès de Google. Conserver l’ID attribué, formé de huit caractères hexadécimaux.
2. Sur Fedora 44, utiliser le RPM de test révision 37 avec PyChromecast 13.1. Renseigner l’ID dans /etc/guuu/cast-app-id (texte seul) ou définir GUUU_CAST_APP_ID avant le lancement de GUUU. Ouvrir Mon Drive. Aucune page de l’émetteur Web n’est nécessaire sur ce parcours.
3. Pour Chrome Android et la PWA, utiliser deux autres origines HTTPS de confiance distinctes pour le coffre et l’émetteur. Dans le fichier source `web/cast/sender.js` avant assemblage manuel, remplacer REPLACE_ME par l’ID attribué et https://vault.invalid par l’origine du coffre sans chemin. Servir sender.html à la racine de l’origine émettrice. Dans le ZIP Web extrait, insérer dans le head de index.html la balise `<meta name="guuu-cast-origin" content="https://emetteur.example">` avec la véritable origine. Limiter frame-ancestors de l’émetteur au coffre et autoriser la présentation dans le cadre. Le SDK distant ne doit pas être chargé dans le coffre. Déployer l’ensemble des modules de la même génération.

Depuis le dépôt avec les dépendances UI installées, les commandes suivantes préparent les trois répertoires. Remplacer les valeurs d’exemple et choisir des destinations neuves.

```bash
python3 packaging/static-zip.py /tmp/client-guuu.zip
python3 web/cast/prepare.py /tmp/client-guuu.zip /tmp/guuu-tv \
  --vault https://coffre.example --sender https://emetteur.example --app-id ABCD1234
```

Le script applique lui-même les paramètres de l’émetteur. Les pages HTML restent à la racine de chaque origine et doivent être revalidées à chaque ouverture (`Cache-Control: no-cache`). Publier les répertoires de scripts versionnés avant les pages et conserver la génération précédente pendant les séances en cours. Tester les changements de dépendances avec `python3 -B -m unittest discover -s web/cast`.

## Associer et lire

Sur le même réseau local, ouvrir la vidéo MP4, MKV, WebM ou AVI puis **Diffuser**. Sélectionner la TV. Saisir dans le coffre les huit groupes affichés sur la TV ou scanner le QR depuis GUUU si le navigateur le permet. Ne jamais communiquer ce secret à un tiers ou le saisir sur le site d’un autre service. L’association est renouvelée à chaque séance. Garder le coffre et le panneau ouverts au premier plan. La mise en veille du téléphone peut interrompre la connexion.

Le code aléatoire de 128 bits est créé uniquement par la TV. Le QR inclut l’identifiant public de séance et ce secret. HKDF-SHA-256 produit une clé AES-GCM par sens. Les messages chiffrés portent un numéro strictement croissant. Les demandes de plage, commandes, positions et données sont authentifiées. Le client refuse toute lecture avant la confirmation chiffrée de la TV. Le canal Cast transporte l’identifiant de séance, les signaux d’association et de fermeture, puis les trames chiffrées. La taille et la cadence des trames restent observables.

Chaque demande porte sur 256 Kio au maximum, transmis par trames de 24 Kio. MediaBunny et MediaSource travaillent dans le récepteur. Aucune limite de durée du film. Le code expire après trois minutes. Une lecture sans réponse pendant 45 secondes ou une perte de contact de 60 secondes interrompt le récepteur. Arrêter, fermer ou verrouiller coupe les nouveaux envois. Le client ne peut pas effacer les données déjà reçues par une TV. Le coffre et le logiciel servi à la TV doivent être de confiance. Un navigateur compromis, une TV compromise ou la photographie du code sortent de ce modèle.

Le protocole v2 annonce les conteneurs après authentification. Quand les deux extrémités prennent en charge les plages numérotées, chaque trame de données contient le numéro de demande sur quatre octets dans le canal chiffré. Un saut annule la lecture obsolète. Le récepteur propose les codecs, les dimensions et le mode de lecture au coffre avant la lecture. Le coffre inspecte jusqu’à 4 Kio avant de communiquer uniquement le type détecté. Un ancien récepteur reste limité au MP4. Le récepteur valide les pistes et remultiplexe progressivement les flux compatibles, en privilégiant une piste audio directe. La conversion audio et le décodage AVI avec réencodage VP8/Opus dépendent des capacités de la TV. Les modules avi.js, play-queue.js et decoders.js doivent accompagner remux.js. Aucune conversion vidéo côté émetteur. Revenir au lecteur local si le codec est refusé.

## Validation

Depuis la racine, lancer `node --test web/cast/test.mjs portable/tests/cast.mjs` avec Chromium et FFmpeg. Les transports sont simulés. Chromium vérifie la progression, les octets audio et vidéo décodés et le saut à 36 s sur 45 s en MP4 et MKV H.264/AAC, WebM VP9/Opus et AVI MPEG-4/MP3. Cette vérification ne qualifie aucune TV physique. Pour la recette réelle, vérifier le SDK sur Chrome Android et en PWA, la lecture continue d’un film, la charge réseau, le saut, les coupures et la révocation. Aucun repli DLNA, AirPlay ou HTTP en clair.

Références du 20 décembre 2026, [Web Sender](https://developers.google.com/cast/docs/web_sender), [Receiver CAF](https://developers.google.com/cast/docs/web_receiver/core_features), [Web Crypto](https://www.w3.org/TR/WebCryptoAPI/) et [PyChromecast 13.1](https://github.com/home-assistant-libs/pychromecast/tree/13.1.0).
