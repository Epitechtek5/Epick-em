# Licences

Le dépôt est sous [licence MIT](../LICENSE), choisie par l'équipe le 30 novembre 2026. La revue de la
pull request par les [mainteneurs](../.github/CODEOWNERS) vaut approbation.

## Code repris

| Emplacement | Licence | À conserver |
|---|---|---|
| `mobile/` (modèle Expo d'origine) | MIT, © 650 Industries (Expo) | [`mobile/LICENSE`](../mobile/LICENSE) ; nos modifications sont sous la licence du dépôt |
| `mobile/vendor/deepmerge/` | MIT | [`LICENSE`](../mobile/vendor/deepmerge/LICENSE) |
| `web/src/components/ui/` (générés par shadcn/ui) | MIT | — |

## Dépendances

Relevé du 30 novembre 2026 sur `cargo metadata --locked` et les deux `package-lock.json` (dépendances
de développement comprises) :

| Licence | Où | Compatibilité avec MIT |
|---|---|---|
| MIT, MIT-0, ISC, BSD-2/3-Clause, 0BSD, Zlib, Apache-2.0, BlueOak-1.0.0, BSL-1.0, Unlicense, CC0-1.0, Python-2.0 | partout (l'essentiel) | permissives ; garder les mentions de copyright |
| MPL-2.0 | npm (outillage et `axe-core` notamment) | copyleft **par fichier** : obligations seulement si on modifie ces fichiers, ce qui n'est pas le cas |
| OFL-1.1 | police Inter (`@fontsource-variable/inter`) | autorisée avec l'application ; ne pas vendre la police seule |
| CC-BY-4.0 | `caniuse-lite` (données de build) | attribution |
| CDLA-Permissive-2.0, Unicode-3.0 | crates de certificats racines et de données Unicode | permissives |
| doubles licences avec GPL/LGPL (`node-forge`, une crate « MIT OR Apache-2.0 OR LGPL-2.1-or-later ») | npm mobile, Cargo | nous retenons l'option permissive (BSD-3-Clause, MIT) |

Aucune dépendance n'est sous licence uniquement GPL, AGPL ou LGPL. Ce relevé n'est pas un avis
juridique ; le refaire à l'ajout d'une dépendance sous une autre licence.
