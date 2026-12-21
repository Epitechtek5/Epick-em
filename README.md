# Epick'em

[![CI](https://github.com/Epitechtek5/Epick-em/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Epitechtek5/Epick-em/actions/workflows/ci.yml)
[![CD](https://github.com/Epitechtek5/Epick-em/actions/workflows/cd.yml/badge.svg?branch=main)](https://github.com/Epitechtek5/Epick-em/actions/workflows/cd.yml)

Plateforme de tournois et de pronostics (Pick'em) : web, mobile et API.

| | |
|---|---|
| ![Liste des tournois](docs/captures/tournois-light.png) | ![Tableau d'élimination](docs/captures/tableau-elimination-light.png) |
| ![Page publique d'un tournoi, sans connexion](docs/captures/tournoi-public-light.png) | ![Match en thème sombre](docs/captures/match-double-dark.png) |

*Captures réelles du site, prises le 30 novembre 2026 sur `make demo`.*

**En ligne :** **[https://epickem.eu](https://epickem.eu)**, mis à jour automatiquement à chaque merge sur `main` dont la CI est verte (HTTPS, retour arrière testé le 7 décembre 2026). Une seule instance, la production, sans données de démonstration ([déploiement](docs/exploitation/deploiement.md#un-seul-environnement)) : les comptes de démo ci-dessous ne valent qu'en local.

Sur le web et sur mobile, les spectateurs peuvent pronostiquer un match, répondre au Pick’em d’un tournoi et consulter les classements mis à jour en direct. Le [simulateur](docs/simulateur.md) joue des tournois complets (ronde suisse, double élimination, FFA, imports) et mesure la charge de pronostics.

**Documentation :** [sommaire](docs/README.md) · guides [administrateur](docs/utilisation/administrateur.md), [joueur](docs/utilisation/joueur.md), [spectateur](docs/utilisation/spectateur.md) · [architecture](docs/architecture/README.md) · [design](docs/guide-design.md) · [accessibilité](docs/accessibilite/audit.md)

## Démarrage rapide

Prérequis : Docker (avec Compose v2), `make`, `curl` et `python3` ; Rust stable et Node.js 24 pour lancer les tests.

```sh
git clone <url-du-dépôt> epickem && cd epickem
make demo    # crée .env, lance toute la plateforme et la remplit de données de démonstration
make test    # lance tous les tests (backend, web, mobile)
```

Le site répond ensuite sur http://localhost:3000 et l'API publique sur http://localhost:8080 (routes et authentification : [`docs/api-public.md`](docs/api-public.md)). Comptes de démonstration : `seed_admin@example.test` (administrateur), `alice_test@example.test`…, mot de passe `Password1234!`. Détails, autres commandes (`make reset`, `make logs`…) et dépannage : [`docs/demarrage.md`](docs/demarrage.md).

## Organisation du dépôt

Monorepo unique (voir [ADR-001](docs/adr/001-monorepo.md)) :

| Dossier | Contenu |
|---|---|
| `backend/` | Cargo workspace : `domain`, `connectors`, `api-public`, `api-internal`, `simulator` |
| `db/` | Changelogs Liquibase + Dockerfile de l'image de migration |
| `web/` | Front web |
| `mobile/` | Application mobile |
| `loadtest/` | Scénarios k6 et lanceur isolé du simulateur ([résultats mesurés](docs/exploitation/tests-de-charge.md)) |
| `deploy/helm/epickem/` | Chart Helm |
| `deploy/ansible/` | Provisioning VM, k3s, déploiement |
| `docs/` | Documentation et [ADR](docs/adr/README.md) |

Chaque service est publié comme image Docker indépendante sur GHCR, taguée avec le SHA du commit et, pour une release `vX.Y.Z`, avec sa version semver.

## Tests, accessibilité et performance

Commandes de test, couverture du moteur de compétition, contrôles d'accessibilité et limites : [`docs/qualite-et-performance.md`](docs/qualite-et-performance.md). Tests de charge k6 (seuils, environnement, latences p50/p95/p99 mesurées) : [`docs/exploitation/tests-de-charge.md`](docs/exploitation/tests-de-charge.md).

## CI

Le workflow [`ci.yml`](.github/workflows/ci.yml) détecte les composants modifiés et ne lance que leurs workflows. Le job **`ci-ok`** agrège le résultat : c'est le seul check obligatoire pour merger dans `main`. Le job **`gitleaks`** analyse tout l'historique à chaque PR et bloque le merge si un secret est détecté.

## Déploiement

Chaque merge sur `main` dont la CI est verte est déployé automatiquement en production (k3s + Helm, workflow [`cd.yml`](.github/workflows/cd.yml)). Mise en place du serveur, secrets, retour arrière : [`docs/exploitation/deploiement.md`](docs/exploitation/deploiement.md).

## Versions

Les versions sont calculées automatiquement par [semantic-release](https://semantic-release.gitbook.io) à partir des messages de commit ([Conventional Commits](https://www.conventionalcommits.org/fr/)) : `fix:` → patch, `feat:` → minor, `feat!:` ou `BREAKING CHANGE:` → major. Une release se lance **manuellement** (*Actions → Release → Run workflow*, ou `gh workflow run release.yml`) : le workflow [`release.yml`](.github/workflows/release.yml) met à jour [`CHANGELOG.md`](CHANGELOG.md) et les versions de `backend/Cargo.toml` et du chart Helm (commit `chore(release)` signé `semantic-release-bot`), crée le tag `vX.Y.Z` et la [GitHub Release](https://github.com/Epitechtek5/Epick-em/releases) correspondante, puis publie les images avec la version. Sans release, chaque push sur `main` publie les images taguées avec le SHA du commit et `latest`.

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Les échanges suivent le [code de conduite](CODE_OF_CONDUCT.md). Ajouter un format ou un modèle de Pick'em : [docs/developpement/etendre.md](docs/developpement/etendre.md).

## Mobile

L'application Expo SDK 58 / React Native 0.88 est dans [`mobile/`](mobile/README.md) (documentation en anglais) : installation, tests, Docker, builds natifs, CI/CD et sécurité des dépendances. Elle se développe sans l'environnement Compose du backend.

## Outils d'IA

Le projet a été développé avec l'aide de **Claude / Claude Code** et de **ChatGPT / Codex**. Tout changement passe par une pull request relue par l'équipe et une CI verte. Usages, traces et validation : [docs/ia.md](docs/ia.md).

## Licence

[MIT](LICENSE). Code repris et dépendances : [docs/licences.md](docs/licences.md).
