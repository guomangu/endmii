# Streaming Chromecast depuis Chrome Android et la PWA

La diffusion exige un Chromecast ou une TV Google Cast et un navigateur compatible. Le téléphone et la TV doivent pouvoir communiquer. Le lecteur envoie le MP4 H.264/AAC à la demande. Aucun film ni identifiant S3 n’est publié. Le coffre doit rester ouvert au premier plan. La suspension de Chrome par Android peut interrompre la diffusion.

## Préparation par l’hébergeur

1. Réserver trois origines HTTPS de confiance, une pour le coffre, une pour l’émetteur, une pour le récepteur. Enregistrer l’URL complète de `receiver.html` dans la [console Cast](https://cast.google.com/publish/) comme récepteur Web personnalisé. Pour un essai avant publication, enregistrer le Chromecast de test. Utiliser l’identifiant d’application attribué par Google.
2. Depuis la racine du dépôt avec les dépendances UI installées, exécuter les commandes ci-dessous avec les deux origines réelles sans barre finale et l’ID attribué. Le chemin du coffre peut être un sous-dossier, par exemple /portable/. Le répertoire de sortie doit être neuf.

```bash
python3 packaging/static-zip.py /tmp/client-guuu.zip
python3 web/cast/prepare.py /tmp/client-guuu.zip /tmp/guuu-tv \
  --vault https://coffre.example --sender https://emetteur.example --app-id ABCD1234
```

3. Servir les contenus de vault, sender et receiver sur leurs origines respectives. L’émetteur doit servir /sender.html à la racine. Servir les .mjs et .js en JavaScript. Autoriser uniquement le coffre dans frame-ancestors de l’émetteur et autoriser la présentation dans le cadre. Le SDK distant est limité aux origines de diffusion. Le ZIP Web ordinaire ne contient aucune inscription Cast et n’active pas le bouton.
4. Dans Chrome Android puis la PWA, ouvrir un MP4, toucher **Diffuser**, **Chromecast · lecture en streaming** puis **Sélectionner un Chromecast**. Vérifier la progression sur TV, la pause, la reprise et le saut temporel. Fermer le panneau Web ou verrouiller pour arrêter. Les données déjà reçues par la TV ne peuvent pas être effacées à distance.

## Fonctionnement et limites

Le récepteur demande les plages de son démultiplexeur MediaBunny 1.66.8. Chaque réponse de 256 Kio au plus est protégée par AES-GCM et fractionnée en messages de 24 Kio. Une seule plage est en transit. La clé de session est enveloppée pour la clé RSA temporaire du récepteur. L’émetteur relaie cette clé publique et doit être de confiance. Il n’y a pas d’authentification indépendante de la TV. Les tampons MediaSource sont purgés au fil de la lecture. Aucun délai absolu. Une demande sans réponse pendant 45 secondes ou une perte de contact de 60 secondes interrompt la lecture.

Lancer `node --test web/cast/test.mjs` depuis la racine avec FFmpeg et Chromium. Le test utilise un MP4 réel avec un espace virtuel de 5 Gio avant son index et un SDK simulé. Le débit du canal Cast, la compatibilité MSE et la lecture prolongée sont à mesurer sur le modèle de TV visé.

Références Google consultées le 20 décembre 2026, [Web Sender](https://developers.google.com/cast/docs/web_sender), [messages du récepteur CAF v3](https://developers.google.com/cast/docs/reference/web_receiver/cast.framework.CastReceiverOptions) et [session émettrice](https://developers.google.com/cast/docs/reference/web_sender/cast.framework.CastSession).
