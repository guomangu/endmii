# Option DOCX · inspection locale

**Décision de qualification.** Garder l’édition DOCX désactivée. Ce banc reconnaît certains conteneurs et compare des copies locales en lecture seule. Il ne lance aucun logiciel bureautique, ne résout aucun lien et ne fait aucune conversion. Ne lui confier que des copies de test. Aucun document utilisateur ni binaire de corpus n’est livré.

Depuis la racine du dépôt sous Linux, avec Python 3 et sa bibliothèque standard, lancer les tests. Les deux dernières commandes illustrent le tri et la comparaison de copies disponibles localement.

```bash
python3 -B -m unittest discover -s tests/docx
python3 -B tests/docx/check.py exemple.docs
python3 -B tests/docx/check.py original.docx copie.docx
```

[check.py](check.py) limite les entrées à deux fichiers réguliers de 16 Mio chacun. Le nom ne détermine pas le format. Un objet OLE peut correspondre à un ancien DOC, à un autre fichier Office ou à une enveloppe chiffrée. Un raccourci Google Docs exige un export réel fourni par son propriétaire. Ne pas l’ouvrir automatiquement. Le préfixe PDF ou la détection de texte UTF-8 sont des indications de tri.

| Code | Interprétation |
|---|---|
| 0 | Un document passe le profil DOCX ou deux archives valides sont identiques octet par octet. |
| 1 | Les deux archives passent le profil mais diffèrent. Conserver les deux copies. |
| 2 | Format différent, fichier absent, lien final, limite dépassée ou contrôle refusé. Ne pas engager de conversion. |

Pour deux copies valides, `added`, `removed` et `modified` comptent les parties ajoutées, supprimées et modifiées selon leurs octets décompressés. `elements` dénombre les parties dont les fréquences de balises qualifiées diffèrent. `relationships` dénombre les inventaires de relations différents. Un simple réassemblage du ZIP peut changer `identical` sans toucher aux parties. Un changement de texte ou d’attribut peut modifier les empreintes tout en préservant le nombre de balises. Une référence cassée entraîne un refus avant comparaison. Ces indicateurs ne prouvent ni la conformité exhaustive au standard ni la fidélité visuelle.

## Profil de refus

[preflight.py](preflight.py) inspecte un sous-ensemble OOXML transitionnel. ZIP sans commentaire, 512 parties maximum, répertoire central de 512 Kio, au plus 8 Mio décompressés par partie et 32 Mio cumulés. Le rapport de compression maximal est de 200 pour 1. Les chemins ambigus, doublons, entrées chiffrées, macros, objets incorporés et relations externes sont exclus. XML UTF-8, sans DTD ni instructions de traitement, limite de 128 niveaux et 250 000 éléments et attributs cumulés. Les images PNG et JPEG sont reconnues par signature uniquement. Certains DOCX légitimes, notamment ceux avec champs actifs ou liens externes, sont donc refusés. Le prévol ne garantit pas l’innocuité d’un fichier.

## Recette avant toute activation

1. [Les tests](test_docx.py) construisent en mémoire 32 ZIP synthétiques via [corpus.py](corpus.py). Ils comparent l’original, une copie identique et une modification générée d’un paragraphe. Le changement est injecté par le générateur. Aucun cycle réel d’ouverture et réenregistrement n’a lieu.
2. Pour une qualification distincte, constituer au moins 30 documents représentatifs autorisés. Inventorier l’application d’origine, sa version, les polices et les cas à préserver. Inclure tableaux fusionnés, images flottantes, listes multiniveaux, en-têtes et pieds de page, notes, sections, commentaires et suivi des modifications.
3. Travailler sur des copies dans un environnement isolé. Conserver les originaux et les empreintes de référence. Exporter sous un nouveau nom sans modification, puis sous un autre nom après édition d’un paragraphe identifié. Comparer chaque copie à sa source. Attribuer chaque écart à une modification attendue et documenter les cas non pris en charge.
4. Avec les mêmes polices, comparer dans Word et LibreOffice la pagination, le placement des images, les champs, les changements suivis, les tableaux, les notes et les relations. Toute perte ou divergence non expliquée bloque le remplacement. Préserver le téléchargement de l’original.
5. Réévaluer séparément licence, traitement en local, absence de télémétrie, confidentialité du transport collaboratif et reprise. Pour un ancien DOC, une éventuelle conversion exige un processus jetable isolé avec réseau et macros désactivés. Ce banc n’en propose aucune.

## Périmètre et références

Aucun composant SuperDoc ajouté, aucun changement aux [notices](../../THIRD_PARTY_NOTICES.md), aux inventaires de distribution ou à la [licence](../../LICENSE). Les conditions du fournisseur et la compatibilité de distribution nécessitent un arbitrage avant intégration. Les tests automatisés ne constituent pas une validation juridique.

Références consultées le 30 décembre 2026 [structure WordprocessingML](https://learn.microsoft.com/en-us/office/open-xml/word/structure-of-a-wordprocessingml-document), [ZIP Python](https://docs.python.org/3/library/zipfile.html), [XML Python](https://docs.python.org/3/library/xml.html), [licence de SuperDoc](https://docs.superdoc.dev/resources/license/) et [connexion du fournisseur](https://docs.superdoc.dev/editor/collaboration/use-your-own-provider/).
