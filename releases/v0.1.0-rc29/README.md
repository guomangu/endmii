# GUUU RC29 · Sources du Media Center

Préversion Linux x86-64, révision 33, et Web. Windows reste sur la RC22 et Android sur la RC17.

## Activer les sources

Dans **Médias → Plan et suivi**, ouvrez **Gérer les sources**. Le mode local reste activé par défaut. Choisissez **Proposer les recherches en ligne** pour autoriser TVmaze et Wikidata. Dans **Fiches et illustrations en ligne**, cochez les autres services souhaités puis choisissez **Appliquer les limites et autorisations**.

Le bilan distingue une source non autorisée d’une source indisponible sur cet appareil. MusicBrainz requiert le Drive GTK identifié. AniList reste indisponible. Le client Web affiche désormais la version RC29.

## Compatibilité et installation

Le format des objets S3 et le chiffrement sont inchangés depuis la RC28. Conservez votre kit de récupération et ouvrez votre espace existant. La RC17 ne peut pas rouvrir le profil local après migration de son repère de journal. Utilisez le client récent pour ce profil.

Les ZIP RC28 et RC29 ont rouvert les mêmes profils de test v1 et v2 dans les deux sens. Les téléchargements correspondent octet par octet. Les essais utilisent un stockage simulé. Le catalogue de 2,5 To repose sur les métadonnées de 2 500 fichiers.

Téléchargez le RPM Fedora 44, le DEB Debian 13, l’archive Linux générique ou le ZIP Web à héberger sur HTTPS. Placez SHA256SUMS dans le même dossier et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Les fichiers sont non signés. La publication sur GitHub ne modifie pas le site public.

[Guide utilisateur](https://github.com/guomangu/endmii/blob/v0.1.0-rc29/README.md) · [Contrôles du Media Center](https://github.com/guomangu/endmii/blob/v0.1.0-rc29/MEDIA_API_QUALIFICATION.md)
