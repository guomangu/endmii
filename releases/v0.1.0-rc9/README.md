# GUUU 0.1.0 RC9

[Installation](../../README.md) · [SHA256SUMS](SHA256SUMS) · [RC8](../v0.1.0-rc8/)

- Partager une sélection de fichiers, des dossiers ou une liste de lecture sans transmettre les clés du coffre. Une phrase facultative protège le lien.
- Actualiser les dossiers avec confirmation sans modifier l’adresse ni prolonger la durée. Renouveler crée une nouvelle adresse.
- Créer un lien de remise de kit ou d’invitation à usage unique. Chaque kit est associé à un seul identifiant GUUU. Les clés dédiées et leur isolation relèvent du gestionnaire S3.
- Associer son appareil personnel par QR code avec double confirmation. Les clés S3 sont transmises à cet appareil. Le mot de passe du coffre reste nécessaire.
- Choisir une adresse publique pour son propre service de liens.
- Lire les films par plages, parcourir une liste mixte en plein écran, télécharger, copier et déplacer plusieurs éléments.

## Avant installation

**Android** utilise un certificat durable différent de celui de la RC8. Vérifiez vos accès et sauvegardez kits et clés de récupération avant de remplacer une ancienne APK. Une désinstallation peut effacer les réglages locaux.

**Fedora 44 et Debian 13** disposent de paquets révision 4. Le bouton de connexion S3 ouvre une fenêtre GUUU dédiée. Le mode de transfert indépendant nécessite Node.js 22 ou supérieur. Sur Windows, l’association du protocole est facultative et documentée dans l’archive.

## Limites de cette préversion

Commencez sur un espace de test. Vérifiez les permissions S3 avant de confier des clés à un tiers. Un lien de lecture expire après sept jours au plus. Une révocation arrête les nouvelles ouvertures, les URL de lecture déjà obtenues restent utilisables jusqu’à échéance. Protégez le lien complet. La mise à jour des dossiers exige l’accord du propriétaire. La gestion des liens est locale et limitée à la session sur le bureau éphémère. Le débit réel sur plusieurs téraoctets, les appareils physiques, Windows natif et la diffusion sur un récepteur réel restent à qualifier.
