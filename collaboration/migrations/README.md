# Schéma du journal

Appliquer [001.sql](001.sql) une fois sur une base PostgreSQL 18 vierge dédiée au pilote avec `psql -X -v ON_ERROR_STOP=1 -f collaboration/migrations/001.sql` depuis la racine du dépôt. La migration crée six tables dans le schéma public, dans sa propre transaction. Une table déjà présente provoque un refus sans remplacement. Utiliser la recette isolée du [module Rust](../README.md) pour tester.

Les clés étrangères composites isolent les organisations et lient chaque contribution à la clé publique de son appareil. Garder les lignes des appareils révoqués pour préserver le journal. Une nouvelle clé nécessite un nouvel identifiant d’appareil. Hors opérations, les identifiants opaques utilisent 1 à 96 caractères ASCII alphanumériques, tirets ou traits de soulignement.

Chaque génération du document possède deux séquences indépendantes, `head` pour le texte et `comment_head` pour les commentaires. Une rotation d’époque conserve les séquences. Chaque opération utilise 64 caractères hexadécimaux minuscules, uniques par document, génération, canal, époque et appareil. La charge brute accepte de 29 à 675 000 octets. La transaction Rust contrôle les droits, la génération, l’époque et la continuité de séquence. Les contraintes de taille et d’unicité ne vérifient ni la signature ni le chiffrement. Réserver l’accès SQL direct au service de confiance.
