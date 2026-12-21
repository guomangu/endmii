# Endmii · GUUU RC53 — Recherche de métadonnées

## Pauses et budget

Sous **Gérer la bibliothèque**, ouvrez **Fiches et illustrations en ligne** ou **Identifier mes médias**. Le champ **Budget local sur 24 h** vide active le mode automatique. Un nombre fixe votre plafond, zéro suspend les recherches réseau. Validez avec **Appliquer le budget**. Le compteur est commun aux comptes sur ce client. La synchronisation des fiches reste disponible même à zéro.

La RC53 retire le plafond quotidien automatique de 1 000 requêtes de la RC47. Le rythme de chaque service et les limites par œuvre et analyse restent actifs. Une limitation HTTP 429 ou un signal MediaWiki de surcharge suspend les requêtes concernées. Le client respecte le délai reçu ou ralentit progressivement si le délai manque. Les autres fournisseurs autorisés peuvent poursuivre leurs recherches. Une attente enregistrée en RC47 peut conserver son échéance initiale car son motif est inconnu.

Les affiches locales et en cache sont réutilisées sans relancer une recherche Wikidata pour chaque carte dépourvue de référence d’image.

## Installation

- **Fedora 44 x86-64** — RPM révision 53 non signé. Lancez `sudo dnf install ./guuu-0.1.0-53.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 53) par-dessus la RC47. Le certificat de distribution est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les essais utilisent des réponses simulées et des catalogues de test sous Chromium, WebKitGTK et Android 15 émulé. Ils ne qualifient ni un coffre réel ni un téléphone physique.
