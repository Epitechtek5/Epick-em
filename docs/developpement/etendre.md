# Ajouter un format de tournoi ou un modèle de Pick'em

Prise en main : [demarrage.md](../demarrage.md), puis [`CONTRIBUTING.md`](../../CONTRIBUTING.md) et
l'[architecture](../architecture/README.md). Principe : **le calcul est pur et dans `domain`**, les
droits et la persistance dans `api-public`, rien dans les clients.

## Un format d'étape

Exemple : un format `gauntlet`. Suivre l'ordre ; le compilateur signale les `match` non exhaustifs, pas
les `matches!` ni les `_ =>` (marqués ⚠).

1. **Moteur pur** — `backend/crates/domain/src/` : une fonction qui reçoit un nombre d'inscrits (rangs de
   tête de série, 0 = meilleur) et renvoie des matchs planifiés. Réutiliser `PlannedMatch` (`bracket.rs`)
   s'il y a progression. Tests : chaque taille de 2 à 33, un seul vainqueur, chaque inscrit placé une fois,
   exempts.
2. **Valeur** — `StepFormat` dans `api-public/src/store/steps.rs` (macro `text_enum!`).
3. **Base** — nouvelle migration `db/changelog/NNNN-….yaml`, incluse dans `db.changelog-master.yaml`, qui
   remplace `step_format_check` et prévoit son `rollback`. Ne jamais modifier une migration publiée.
4. **Réglages** — `api-public/src/steps.rs` : ⚠ `group_count` vaut 1 hors `pool` ; capacités et qualifiés.
5. **Génération** — `generation.rs` : ⚠ `support_problem` (types de match acceptés) et `plan_group` ; si les
   rondes dépendent des résultats, suivre le suisse (`generate_next_round`).
6. **Fin et progression** — `matches.rs` : ⚠ ronde suivante dans `set_status` (absente de
   `match_games.rs` et `match_workflows.rs`), `is_complete`, validation de `bracket` et de `next_match_id`.
7. **Classement** — `standing.rs` : ⚠ ordre par le tableau réservé à l'élimination ; un nouveau départage va
   dans `domain::standings::Tiebreak`.
8. **Corrections** — `match_corrections.rs` : ⚠ matchs à archiver (aujourd'hui les rondes suisses suivantes).
9. **Import, export, sources** — `match_io.rs` et `step_io.rs` ⚠ ; `projection.rs` ⚠ pour start.gg.
10. **Contrat** — régénérer OpenAPI et les types ([`openapi/README.md`](../../openapi/README.md)) ; documenter
    dans `api-public.md` et [`competition.md`](../architecture/competition.md).
11. **Web** — `features/steps/{types,labels,validation}.ts`, `features/matches/validation.ts` (`isElimination`),
    `components/steps/{StepRulesFields,StepGeneration}.tsx`, `components/matches/MatchBoard.tsx`,
    `i18n/{fr,en,es}.ts` (un test compare les clés).
12. **Mobile** — `features/steps/{types,validation}.ts`, `features/matches/validation.ts`,
    `screens/steps/StepEditorScreen.tsx`, `screens/tournaments/PublicTournamentsScreen.tsx`,
    `i18n/locales/{fr,en,es}.json`.
13. **Tests** — `tests/generation.rs` (parcours jusqu'au vainqueur, double appel, correction),
    `tests/steps.rs`, aller-retour d'import, `tests/postgres.rs` (contrainte) ; accessibilité si une nouvelle
    vue apparaît, avec son équivalent en texte.

## Un modèle de question de Pick'em

Étapes détaillées : [pickem.md](../pickem.md#ajouter-un-modèle-de-question). En bref : variante de
`QuestionKind` → disponibilité dans `pickem::templates` → `params` → réponse attendue → bonnes réponses dans
`resolution::question_answers` → notation pure dans `domain::pickem` → points par défaut → tests.

Trois règles à ne pas casser : proposer seulement ce qui est **résoluble** ; recalculer depuis l'état,
**jamais** incrémenter ; distinguer « pas encore tranché » (`None`) de « impossible à trancher »
(`Some(vec![])`, qui devient `void`).

## Vérifier

```sh
make lint && make test
DATABASE_URL=… REDIS_URL=… cargo test --workspace -- --ignored --test-threads=1   # PostgreSQL et Redis jetables
make demo
```

`--test-threads=1` : l'import verrouille plusieurs tables et peut entrer en interblocage avec d'autres
tests lancés en parallèle sur la même base.
