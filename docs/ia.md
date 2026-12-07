# Outils d'intelligence artificielle

| Outil | Usage | Trace |
|---|---|---|
| Claude / Claude Code (Sonnet 5.5, Opus 5.5) | code, tests, migrations, déploiement, documentation, revue et audit d'accessibilité | lignes `Co-Authored-By: Claude …` des commits |
| ChatGPT / Codex | déclaré par l'équipe ; usages précis à compléter par les personnes concernées | aucune dans l'historique |

Les consignes données aux agents sont versionnées : [`AGENTS.md`](../AGENTS.md),
[`mobile/AGENTS.md`](../mobile/AGENTS.md) et `mobile/.agents/skills/`.

## Comment le travail généré est relu et validé

- Une personne de l'équipe répond de chaque pull request, générée ou non ; `CODEOWNERS` désigne les
  relecteurs. Les corrections demandées en revue sont décrites dans les messages de commit.
- `ci-ok` doit être vert avant fusion : formatage, lint, tests backend (dont PostgreSQL et Redis
  réels), web et mobile, rendu du chart, recherche de secrets dans l'historique.
- Aucune mesure n'est rédigée sans avoir été exécutée : les résumés k6 (`loadtest/results/`) et les
  résultats d'audit (`docs/accessibilite/resultats/`) sont versionnés.
- Les commits et les pushs restent à la main des développeurs (`AGENTS.md`).
- Aucune fonction d'Epick'em n'appelle d'IA : aucune donnée d'utilisateur n'est transmise à ces outils
  par l'application.
