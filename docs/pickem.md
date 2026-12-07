# Pronostics et Pick'em

Les spectateurs pronostiquent les matchs et répondent au Pick'em d'un tournoi ; la résolution
leur attribue des points, additionnés dans les classements. Routes et règles :
`docs/api-public.md` (« Pronostics et Pick'em »).

## Où vit quoi

| Élément | Emplacement |
|---|---|
| Notation pure (issues, points, égalités) | `domain::pickem` |
| Tables `prediction`, `pickem_question`, `pickem_answer`, `pickem_resolution` | `db/changelog/0019-predictions-pickem.yaml` |
| Persistance | `api-public/src/store/pickem*.rs` (trait `PickemStore`, en mémoire et PostgreSQL) |
| Routes | `api-public/src/predictions.rs`, `api-public/src/pickem.rs` |
| Résolution | `api-public/src/resolution.rs`, lancée par api-internal (`RESOLVE_INTERVAL_SECS`) |

Les pronostics sont des données d'Epick'em : ils sont en base même pour un tournoi importé,
dont les matchs et les inscrits vivent dans Redis (`docs/connecteurs.md`). `match_id` et les
inscrits choisis n'ont donc pas de clé étrangère ; leurs identifiants importés sont stables
(UUID v5), si bien qu'un pronostic reste valable après une resynchronisation ou une
reconstruction de Redis.

## Résolution

`resolve_tournament` relit l'état (matchs et participants de chaque étape, inscrits et rangs
finaux des étapes, points du tournoi), recalcule l'issue et les points de **chaque** pronostic
et de **chaque** réponse, puis n'écrit que ce qui change. C'est ce qui la rend idempotente
(ADR-002, règle 2) et qui reprend toute correction de résultat au passage suivant, sans événement
explicite. api-internal repasse sur tous les tournois qui ont des pronostics ou des questions, terminés
compris, en commençant par le moins récemment résolu. `settled` décrit les résultats actuels et n'exclut
jamais une correction ultérieure.

## Ajouter un modèle de question

1. **Nom :** ajouter la variante à `QuestionKind` (`store/pickem.rs`) et au test
   `enums_round_trip_through_their_database_text`. La colonne `kind` est un `varchar(32)` :
   aucune migration.
2. **Disponibilité :** dans `pickem::templates`, dire quand le modèle est proposé et pourquoi il
   ne l'est pas (`reason`). Ne proposer que ce qui est **résoluble** avec les données du tournoi :
   un tournoi importé n'a ni barème ni statistiques, et ses capacités dépendent de la source
   (`Capabilities`, ADR-003).
3. **Réglages :** si le modèle en a (comme `step_id`), les valider dans `create_question` et les
   ranger dans `params`.
4. **Réponse attendue :** choix unique (`participant_id`) ou multiple (`participant_ids`, borné
   par `expected_of`) dans `answer_question`.
5. **Bonne réponse :** dans `resolution::question_answers`, renvoyer `None` tant que la question
   n'est pas tranchée, `Some(vec![])` si elle ne pourra pas l'être (elle devient `void`), sinon les
   bonnes réponses (plusieurs en cas d'égalité) et le nombre attendu.
6. **Notation :** `resolution::score_answer` choisit `score_pick` ou `score_set` ; une notation
   nouvelle s'ajoute à `domain::pickem`, avec ses tests.
7. **Points par défaut :** `pickem::default_points`.
8. **Tests :** un cas dans `tests/predictions.rs` (création refusée quand le modèle n'est pas
   résoluble, réponse, résolution, classement).

## Mise à jour et barème

- Les abonnés reçoivent par WebSocket une invitation à relire les pronostics et les classements. Un événement de résultat déclenche le recalcul. Le passage périodique le reprend si un événement a été manqué. [Fonctionnement du temps réel](architecture/temps-reel.md)
- Un duel rapporte 10 points pour le bon vainqueur. En BO3 ou BO5, le spectateur peut aussi pronostiquer le nombre de parties gagnées par chaque côté. Le score officiel exact ajoute 5 points. Un choix de vainqueur seul reste valable et une correction officielle entraîne un nouveau calcul.
- Le classement général additionne tous les tournois, sans saison ni groupe privé.

## Protection des écritures et annonces

La migration `0020-pickem-write-guards.yaml` sérialise les pronostics locaux avec les changements de
statut du match et du tournoi, et relit `clock_timestamp()` après l'attente des verrous. Le store en
mémoire garde son mutex d'état pendant l'écriture. L'état d'un match externe reste celui du dernier
instantané de la source.

Une question accepte `opens_at` (par défaut : l'heure du serveur). Les réponses sont admises dans
`[opens_at, locks_at)`. Points et échéance ne se modifient, et une question ne se supprime, qu'avant
`opens_at`, même sans réponse. Les questions existantes gardent leur date de création comme ouverture.
PostgreSQL vérifie ces bornes à l'écriture ; la résolution peut encore changer les issues ensuite.

api-internal publie `predictions.updated` quand un verrouillage change et `pickem.resolved` quand une issue ou des points changent. Il annonce les changements de classement sur le sujet du tournoi et sur le sujet général avec `leaderboard.updated`. Au démarrage, il invalide une première fois l’état des verrous. Le passage périodique (`RESOLVE_INTERVAL_SECS`, 30 s par défaut) détecte aussi les échéances atteintes par le seul écoulement du temps. Les messages ne contiennent que des identifiants.
