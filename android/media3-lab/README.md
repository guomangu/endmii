# Laboratoire de lecture Android Media3

Le paquet de test `app.guuu.media3lab` isole une piste synthétique de sept minutes. Aucun compte, réseau ou secret de production. `LabService.java` héberge un unique lecteur Media3 dans un MediaSessionService. `LabActivity.java` commande le service. `LabSource.java` adapte les plages de `LabTrack.java` au lecteur. Fermer une plage permet de chercher une autre position. Fermer la piste interdit toute nouvelle lecture. `LabLease.java` décide si la reprise reste autorisée.

## Vérification locale

Depuis la racine du projet, avec Node 22 et Java disposant du module jdk.compiler et de la cible 17, lancer `bash android/media3-lab/test.sh`. Le script compile les classes pures dans un dossier temporaire supprimé à la sortie. Aucun SDK Android requis.

- `LabTrackTest.java` déchiffre les vecteurs produits à chaque lancement par [seal](../../portable/crypto.js) pour les chemins v1 et v2. Il refuse les altérations de version, nonce, contenu, tag, chemin et clé. Il vérifie le WAV PCM mono 8 kHz 16 bits, les lectures décalées, le franchissement de bloc, le retour arrière, la fin de piste et la fermeture.
- `LabLeaseTest.java` utilise une horloge simulée. La lecture active peut dépasser six minutes sans signal de page. La pause permet la reprise après 59 999 ms. Dès 60 000 ms, le lecteur abandonné doit être arrêté. Répéter Pause ne prolonge pas le délai. Un arrêt est définitif pour cette instance.

Ces essais ne déclenchent ni l’adaptateur Android ni un décodeur. Ils ne mesurent pas la sortie sonore ni le délai réel de libération des ressources.

## Construction isolée

Consulter les [dépendances, versions et licences](DEPENDANCES.md). Avec un dossier de destination inexistant et un parent existant hors de tout dépôt Git, lancer `bash android/media3-lab/build.sh /chemin/dossier-neuf`. Le script prépare un projet temporaire, exclut les tests, génère la signature de débogage éphémère, appelle `verify.sh` puis laisse `guuu-media3-lab-debug.apk` et `SHA256SUMS`. Garder ces fichiers hors Git. Une nouvelle signature peut exiger un profil Android de test vierge. Le laboratoire reste exclu des distributions GUUU.

## Comparaison à effectuer sur Android

1. Relever révision, empreinte APK, appareil ou émulateur, Android, WebView et réglages d’énergie. Comparer sur le même appareil, en essais séparés, le [correctif du lecteur WebView](../README.md) et le laboratoire natif. Arrêter le premier moteur avant de démarrer le second. Utiliser un WAV synthétique équivalent dans un compte de test pour la WebView. Consigner séparément les différences de stockage et de réseau.
2. Choisir **Lire**, revenir à l’accueil puis éteindre l’écran. Relever la progression avant et après 240 s, au passage des 4 Mio à 262,141 s environ, à 310 s, à 390 s et en fin de piste à 420 s. Calcul du passage de bloc en secondes, `(4194304 - 44) / 16000`. Comparer les positions et la continuité audible si disponible. Distinguer une progression déclarée d’une sortie sonore constatée.
3. Répéter avec pause brève et reprise, puis pause abandonnée de plus de 60 s. Pour le laboratoire, vérifier que les anciennes commandes ne relancent rien et que **Lire** ouvre un nouvel essai. Mesurer séparément le délai observé pour la WebView. Contrôler aussi **Arrêter**, le retrait de la tâche, **Verrouiller le compte** et **Simuler un refus**. Ces deux derniers boutons simulent la fin de l’autorisation locale.
4. Vérifier avec les relevés ciblés de `dumpsys media_session`, `activity services` et `power` qu’une seule session joue, puis que le service, la notification et les verrous de lecture disparaissent après arrêt. Ne conserver que les résultats du paquet de test. Documenter les anomalies, sans conclure à une migration avant qualification du stockage distant, du renouvellement des droits et de l’autonomie réelle.
