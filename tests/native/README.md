# Import mixte sur Linux

`corpus.py` produit six fichiers synthétiques avec Python 3, Pycairo et FFmpeg doté de libvpx. Le dossier cible doit être absent. Le script ne lit aucun fichier utilisateur et ne contacte aucun serveur.

```sh
essai=$(mktemp -d)
python3 tests/native/corpus.py "$essai/corpus"
```

Utiliser le client compilé dans une session de test avec trousseau et profil jetables et une configuration S3 dédiée. L’import crée de vrais objets facturables. Conserver un inventaire préalable et nettoyer uniquement les objets créés pour cet essai après comparaison des empreintes SHA-256 des fichiers avec les chiffrés du profil et identification des dossiers par leurs identifiants opaques.

1. Déverrouiller, vérifier la destination, cliquer sur **Importer**. Avec Ctrl+L, saisir le chemin absolu de `corpus`, puis Entrée. Sélectionner les quatre éléments avec Ctrl+A et valider avec Entrée.
2. Attendre six fichiers, quatre dossiers et aucune erreur sans autre action. Vérifier `Notes/Vide`, les deux textes homonymes et la présence de dix nouveaux objets distants distincts. Attendre six fichiers `payload.age` et quatre objets `guuu-tests/<identifiant du dossier>/folder.age`. Dans **S3**, ouvrir le dossier vide puis remonter à la racine et retrouver les deux textes par recherche.
3. Verrouiller et rouvrir. Dans le profil jetable uniquement, rendre temporairement inaccessibles les six chiffrés locaux en conservant l’index. Vérifier la lecture depuis S3, puis rétablir les chiffrés avant nettoyage.
