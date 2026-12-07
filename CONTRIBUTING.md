# Contribuer

0. Une seule fois après le clone : `pipx install pre-commit && make hooks` (bloque les commits contenant un secret).
1. Créer ou choisir une issue sur le tableau GitHub Projects.
2. Créer une branche depuis `main` : `<type>/<numéro>-description` (ex. `feat/12-pickem-resolution`).
3. Commits au format [Conventional Commits](https://www.conventionalcommits.org/fr/) (`feat:`, `fix:`, `chore:`…) : ils déterminent la prochaine version (semantic-release). En cas de squash merge, c'est le titre de la PR qui compte : il doit donc respecter ce format.
4. Ouvrir une pull request qui référence l'issue (`Closes #12`). Le check `ci-ok` doit être vert avant le merge.

Avant de pousser :

```sh
make lint
make test
```

Les jobs web, mobile et backend exigent chacun **95 % des lignes exécutables couvertes** pour le composant modifié. Les rapports LCOV sont disponibles dans les artefacts GitHub Actions, y compris si le seuil échoue. Pour reproduire le contrôle web ou mobile, exécuter `npm ci` puis `npm run test:coverage` depuis le dossier concerné. Depuis `backend/`, le contrôle Rust se reproduit avec `cargo llvm-cov --workspace --locked --fail-under-lines 95 -- --include-ignored`. Il nécessite le composant Rust `llvm-tools-preview`, PostgreSQL migré et Redis accessibles via `DATABASE_URL` et `REDIS_URL`.

Une décision d'architecture se documente par un ADR dans [`docs/adr/`](docs/adr/README.md).
