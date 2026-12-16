# Assemblage Linux et clients web

Depuis la racine du dépôt, partir du build Vue dans `ui/dist` et des binaires Linux x86_64 optimisés dans `target/release/guuu` et `target/desktop/release/guuu-desktop`. Construire Vue avant le bureau. L’assembleur vérifie que le binaire contient les ressources exactes des deux clients. Il ne compile rien et n’installe aucun paquet.

Prévoir Bash, Git, GNU tar et coreutils, gzip, binutils, Python 3, desktop-file-utils, rpmbuild, rpm2cpio, cpio et dpkg-deb. Pour un outillage RPM extrait localement, définir RPM_CONFIGDIR sur ses macros et auxiliaires. Choisir deux répertoires neufs hors Git, sous un parent existant.

```bash
export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
bash packaging/build.sh ../guuu-lot-a
bash packaging/verify.sh ../guuu-lot-a
bash packaging/build.sh ../guuu-lot-b
cmp ../guuu-lot-{a,b}/SHA256SUMS
```

La reproductibilité concerne l’emballage à versions des outils, ressources, binaires et date identiques. Les sommes SHA-256 ne sont pas signées. Ne contrôler avec `verify.sh` que ses propres paquets locaux. Ce contrôle extrait les fichiers sous `target/`, vérifie l’inventaire et compare les octets aux entrées sans les exécuter. Il ne valide pas les dépendances sur les systèmes cibles.

- `build.sh` prépare les cinq fichiers communs. L’archive Linux se décompresse sans installation. Elle dépend des bibliothèques système et des programmes indiqués dans [USAGE.md](USAGE.md).
- `rpm.sh` et `deb.sh` ciblent Fedora 44 x86_64 et Debian 13 amd64. Les deux installent la CLI, le bureau, [le lanceur](guuu.desktop), son icône et la notice. La diffusion dépend d’un environnement Python optionnel. Le RPM signale une licence indéterminée et le DEB utilise une adresse de maintenance réservée en .invalid. Aucune autorisation de diffusion publique n’est présumée.
- `web.sh` assemble deux racines séparées, `ui/` et `companion/`. Elles nécessitent les serveurs locaux authentifiés du bureau. Le [site statique de téléchargement](../web/README.md) et son mécanisme de signature suivent une procédure distincte.
