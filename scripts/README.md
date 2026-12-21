# Recette des publications

Depuis la racine du dépôt, lancer `python3 -B scripts/test_permanent_sharing.py` avec Python 3.11+, Node 22 et le Chromium Playwright de [tests/browser](../tests/browser/README.md). Installer les dépendances depuis le verrou npm de ce dossier. L’historique Git doit contenir le commit RC55 utilisé par [la comparaison des profils](../tests/pub-compat.mjs).

Chaque étape de `pub-http.mjs` utilise un nouveau processus Chromium. Playwright intercepte les origines fictives et transmet les POST à la passerelle Python sur la boucle locale. Le registre SQLite est rouvert avec une horloge simulée à chaque étape. La destination est un dossier temporaire en création exclusive. Le test vérifie les octets à cheval sur deux blocs, puis le refus après révocation. Le programme affiche les résultats JSON par étape et sort en erreur dès un échec. Le dossier temporaire privé est supprimé à la sortie.

La suite contrôle aussi la destination simulée, le kit, les profils et les tests de passerelle. Elle ne qualifie ni les droits du fournisseur, ni TLS, ni les paquets natifs.

Prévoir aussi FFmpeg avec l’encodeur libvpx. La phase propriétaire fabrique un clip WebM VP8 de trois secondes. À J+8, J+30 et J+365, le client invité charge les blocs via l’adaptateur de lecture, les transmet à MediaSource dans Chromium, décode la vidéo, suspend, avance à 1,5 seconde et reprend la lecture. La date simulée porte sur le registre. Le test ne change pas l’horloge du poste.
`pub-ui.mjs` ouvre un coffre synthétique dans Chromium, configure la destination par le panneau propriétaire, confirme la sélection et vérifie la remise du lien après lecture de contrôle. Toute requête source autre que GET fait échouer le scénario.
Le test ferme ensuite le profil propriétaire et ouvre le lien dans index.html sur un profil vierge. Il vérifie le retrait du fragment, la navigation dans le dossier et les octets du téléchargement, en refusant tout accès invité hors client et routes de lecture du relais.
