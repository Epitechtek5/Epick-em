# Pronostics et Pick'em

Les spectateurs pronostiquent les matchs et répondent au Pick'em d'un tournoi ; la résolution
leur attribue des points, additionnés dans les classements. Routes et règles :
`docs/api-public.md` (« Pronostics et Pick'em »).

## Où vit quoi

| Élément | Emplacement |
|---|---|
| Notation pure (issues, points, égalités, barème `MatchScoring`) | `domain::pickem` |
| Tables `prediction`, `pickem_question`, `pickem_answer`, `pickem_resolution` | `db/changelog/0019-predictions-pickem.yaml` |
| Tables `prediction_config`, `pickem_cancellation` | `db/changelog/0025-prediction-config-and-cancellations.yaml` |
| Portée de tableau `prediction.bracket_step_id` | `db/changelog/0026-bracket-predictions.yaml` |
| Persistance | `api-public/src/store/pickem*.rs` (trait `PickemStore`, en mémoire et PostgreSQL) |
| Routes | `api-public/src/predictions.rs`, `api-public/src/bracket_predictions.rs`, `api-public/src/pickem.rs`, `api-public/src/prediction_config.rs` |
| Résolution | `api-public/src/resolution.rs`, lancée par api-internal (`RESOLVE_INTERVAL_SECS`) |

Les pronostics sont des données d'Epick'em : ils sont en base même pour un tournoi importé,
dont les matchs et les inscrits vivent dans Redis (`docs/connecteurs.md`). `match_id` et les
inscrits choisis n'ont donc pas de clé étrangère ; leurs identifiants importés sont stables
(UUID v5), si bien qu'un pronostic reste valable après une resynchronisation ou une
reconstruction de Redis.

## Journal des questions

Depuis la migration 0030, PostgreSQL conserve dans `pickem_audit` une ligne par création et
par changement de décision, même si personne n'a répondu. La création enregistre l'identifiant
de l'administrateur authentifié et les paramètres de la question dans la même instruction SQL.
Le moteur enregistre la réponse de référence (`known`), le motif d'annulation (`void`) ou le
retour en attente après correction (`pending`) dans la transaction des points. Son identifiant
d'acteur est nul. La révision de la compétition est disponible pour les tournois locaux.

Un recalcul identique ne crée pas de ligne. L'ordre des ex æquo est sans effet, contrairement
à l'ordre d'une réponse de classement. Supprimer une question n'efface pas son historique.
Les créations antérieures à la migration ne sont pas reconstituées. Le journal est réservé à
l'exploitation en base, car il peut contenir la réponse avant la clôture.

```sql
SELECT id, created_at, event, actor_id, payload, revision
FROM pickem_audit
WHERE question_id = $1
ORDER BY id;
```

## Résolution

`resolve_tournament` relit l'état (matchs et participants de chaque étape, inscrits et rangs
finaux des étapes, points du tournoi), recalcule l'issue et les points de **chaque** pronostic
et de **chaque** réponse, puis n'écrit que ce qui change. C'est ce qui la rend idempotente
(ADR-002, règle 2) et qui reprend toute correction de résultat au passage suivant, sans événement
explicite. api-internal repasse sur tous les tournois qui ont des pronostics ou des questions, terminés
compris, en commençant par le moins récemment résolu. `settled` décrit les résultats actuels et n'exclut
jamais une correction ultérieure.

## Contrats de résolution

`resolution::resolve_question` renvoie, pour chaque question, un état à **trois valeurs** :

| `Resolution` | Sens | Côté API |
|---|---|---|
| `Pending` | la donnée n'est pas encore arrivée (étape en cours, tournoi pas terminé) | `status: pending` |
| `Void(motif)` | la donnée n'arrivera plus : réponses `void`, sans point, annulation enregistrée | `status: cancelled` + `cancellation_reason` |
| `Known(Truth)` | la vérité est établie | `status: resolved` + `correct_answer` |

`Truth` : `Participants` (égalités permises), `Choices`, `Number`, `Order`, `Boolean`. Un **zéro réel** est une
valeur (`Number(0.0)`, `Boolean(false)`) et rapporte ses points ; une donnée jamais enregistrée est `Void`. Les motifs :
`tournament_cancelled`, `subject_removed` (étape ou réglage disparu), `data_unavailable` (tournoi terminé sans la donnée).
Tant que le tournoi se joue, une donnée manquante reste `Pending`.

`TournamentFacts` porte l'état lu par la résolution : étapes, rangs, points, **matchs avec leurs participants** et **parties**
(tournoi local seulement : un tournoi importé n'en conserve pas, ses questions de personnage, de carte ou de statistique ne
sont donc pas proposées).

### Familles de questions

| Famille | `kind` | `params` | Réponse | Résolution |
|---|---|---|---|---|
| Vainqueur, qualifiés | `tournament_winner`, `step_qualifiers` | `{}` / `{ step_id }` | `participant_id` / `participant_ids` | rang 1 de la dernière étape / qualifiés de l'étape |
| Meilleur participant ou équipe sur une statistique | `top_scorer` | `{}` (points du tournoi) ou `{ stat }` (statistique numérique) | `participant_id` | tournoi terminé : plus grand total, égalités permises ; aucun total positif → `Void` |
| Choix le plus fréquent (personnage, carte) | `most_picked` | `{ stat }` (statistique à choix du jeu) | `choice` (clé d'option) | tournoi terminé : option la plus choisie dans les parties, égalités permises |
| Total, nombre | `total` | `{ metric: matches \| games }` ou `{ metric: stat, stat }` | `count` (entier ≥ 0) | tournoi terminé : matchs terminés, parties terminées ou somme de la statistique |
| Classement | `ranking` | `{ size }` (2 à `max_size`) | `participant_ids` (ordre exact) | dernière étape terminée, places 1 à `size` toutes distinctes, sinon `Void` |
| Oui / non | `yes_no` | `{ predicate: decider_game }` ou `{ predicate: stat_threshold, stat, at_least }` | `yes` | tournoi terminé : une série est allée à sa dernière partie / une statistique a atteint le seuil |

`GET /tournaments/{id}/pickem/templates` n'offre que ce qui est résoluble : `param_options` énumère les valeurs permises
(statistiques du jeu, mesures, événements) et `reason` dit pourquoi un modèle manque. Pour un tournoi importé, la raison
tient compte des capacités observées chez la source (`Capabilities`). Les spectateurs lisent
`options`, `stat_label` et `supported` sur chaque question de `GET /tournaments/{id}/pickem`.
Ce contrat permet d’afficher les libellés de jeu et de masquer l’édition des questions que
les données actuelles ne permettent plus de résoudre.

### Pronostics de match : mode, points et rondes

`prediction_config` (tournoi, puis étape qui l'emporte) règle le `mode`, les points du vainqueur, le bonus de score
exact et le coefficient de chaque ronde (`domain::pickem::MatchScoring`, défaut 10, 5, aucune pondération : sans réglage les
points sont ceux d'avant). Les points d'un duel et le bonus sont multipliés par le coefficient de la ronde du match
(le dernier coefficient vaut pour les rondes suivantes) ; un classement FFA l'est aussi.

- `match` : le pronostic ferme avec son match (statut, début, heure prévue, tournoi terminé).
- `bracket` : toute l'étape ferme à `locks_at` (sinon le premier `scheduled_at` de l'étape) ou dès qu'elle a commencé,
  vérifié à l'écriture avec l'horloge du serveur (`predictions::phase_locked`) ; le verrou du match s'applique toujours.
- `combined` garde l’échéance de chaque match pour les pronostics individuels. Le tableau complet possède son échéance de phase, définie par `locks_at` ou le premier match prévu, et se ferme aussi au premier match compétitif.


Le réglage d'une étape ne change plus une fois l'étape commencée, ni celui du tournoi une fois le tournoi terminé. Le
déclencheur PostgreSQL `guard_prediction` ne vérifie que le verrou du match ; l'échéance de phase l'est dans l'API.

### Tableaux complets

L’API expose les phases proposées sur `GET /tournaments/{id}/bracket-predictions`. Le détail
et l’écriture utilisent `GET` et `PUT /tournaments/{id}/steps/{step_id}/bracket-prediction`.
Le client envoie `{"picks":[{"match_id":"…","winner_id":"…"}]}` avec un choix pour chaque
match compétitif. Les exemptions se propagent automatiquement. Les liens du tableau
déterminent quels participants peuvent être pronostiqués aux tours suivants. L’écriture
valide et enregistre la phase en une seule opération.

Le détail distingue les inscrits d’entrée (`{participant_id}`), un gagnant ou un perdant
issu d’un match précédent (`{match_id, result}`), et un emplacement vide (`null`). Un match
conditionnel de grande finale peut devenir sans objet selon le résultat de la série. Les
choix de tableau utilisent `bracket_step_id`, ce qui permet à un pronostic individuel et
un choix de tableau de coexister en mode `combined`. La résolution et les classements
prennent en compte les deux portées.

Dans une phase d’élimination, le tableau peut être pronostiqué après préparation des
appariements et avant son échéance ou le démarrage du premier match compétitif. Le statut
administratif d’une phase peut être `ongoing` dès que l’organisateur a créé ses matchs.
Le serveur vérifie que le graphe est complet et que les choix sont cohérents. Après une
correction, le client relit `outcome` et `awarded_points` pour chaque choix. Une phase
importée ne propose le tableau que si l’instantané contient les données nécessaires.

### Annulation durable

Après chaque résolution, `sync_cancellations` aligne `pickem_cancellation` sur les questions `Void` : une ligne par question
(clé primaire), créée une seule fois avec les spectateurs qui avaient répondu, retirée si la question redevient résoluble.
Le store ne renvoie **que** les annulations créées ; `ResolutionReport.cancelled` les porte et api-internal publie
`pickem.question_cancelled` (identifiants seulement). Rejouer une résolution ou un résultat ne l'annonce pas deux fois, et une
correction qui rend la question résoluble efface l'annulation et recrédite les points sans doublon (les points sont
recalculés à partir de l'état, jamais incrémentés). La livraison aux appareils mobiles est portée par #251/#252.

## Historique, classements et récompenses

- **Historique des points (`score_ledger`).** `save_resolution` écrit, dans la même transaction que les issues, une
  ligne par pronostic ou réponse dont l'issue ou les points changent : source (`prediction` ou `answer`), match ou
  question (`subject_id`), anciennes et nouvelles issues et points, raison et révision des données de compétition
  (connue pour un tournoi local). La raison se déduit des issues : `result` (en attente → tranché), `correction` (tranché
  → autre issue), `cancelled` (→ `void`). Une résolution rejouée ne change rien, donc n'écrit rien. L'`id` croissant
  sert de curseur : `GET /me/score-history?after=<id>` rattrape ce qu'un client a manqué pendant une déconnexion.
- **Classements.** Tous dérivent des points des pronostics et du Pick'em, filtrés par `LeaderboardFilter` : général
  (`/leaderboard`), tournoi (`/tournaments/{id}/leaderboard`), saison (`/seasons/{id}/leaderboard`, tournois de la
  saison) et groupe (`/groups/{id}/leaderboard`, membres seulement, éventuellement d'un tournoi ou d'une saison). Les
  ex æquo partagent le rang (1, 2, 2, 4), calculé dans le périmètre. Ce sont les classements des spectateurs, distincts
  des classements des compétiteurs (`/tournaments/{id}/ranking`, `/tournaments/{id}/steps/{step_id}/ranking`).
- **Groupes privés.** Le propriétaire crée le groupe et invite par le moteur d'invitations (`type: "group"`). Un groupe
  est un `404` pour qui n'en est pas membre. Les pronostics et réponses nommés des membres ne sont visibles qu'une fois
  le match ou la question fermé ; la vue publique d'un match reste celle de `/tournaments/{id}/matches/{match_id}/predictions`.
- **Récompenses (`spectator_award`).** Recalculées depuis l'état à chaque résolution (`awards::earned`) puis alignées
  par `sync_awards`, qui ne renvoie que ce qui change :
  - `streak` : plus longue série de pronostics justes d'affilée dans le tournoi, dans l'ordre où ils se jouent (heure
    prévue du match, sinon sa création, puis étape, ronde et numéro ; fermeture de la question ; puis identifiant),
    une clé qu'une correction ne change pas. `correct` prolonge la
    série, `partial` et `incorrect` la cassent, `pending` et `void` ne comptent pas. Un badge par palier atteint (3, 5,
    10).
  - `best_predictor` : une fois le tournoi terminé (ou annulé) et chaque pronostic tranché, le ou les spectateurs au
    plus haut total strictement positif du tournoi ; les ex æquo partagent le titre.
  - Une correction qui casse une série ou change le premier **révoque** la récompense (`revoked_at`) et attribue
    celle qui est devenue méritée ; si elle est de nouveau méritée, la même ligne est rétablie (clé unique compte,
    tournoi, nature, palier). Rejouer n'attribue jamais rien deux fois. api-internal annonce `award.granted` et
    `award.revoked` sur le sujet du tournoi.

## Ajouter un modèle de question

1. **Nom :** ajouter la variante à `QuestionKind` (`store/pickem.rs`) et au test
   `enums_round_trip_through_their_database_text`. La colonne `kind` est un `varchar(32)` :
   aucune migration.
2. **Disponibilité :** dans `pickem::templates`, dire quand le modèle est proposé et pourquoi il
   ne l'est pas (`reason`), et lister dans `param_options` les valeurs permises de ses `params`.
   Ne proposer que ce qui est **résoluble** avec les données du tournoi : un tournoi importé n'a ni
   barème, ni parties, ni statistiques, et ses capacités dépendent de la source (`Capabilities`, ADR-003).
3. **Réglages :** valider les `params` dans `pickem::build_params` contre `param_options`.
4. **Réponse attendue :** ajouter la forme de réponse à `AnswerRequest` et sa validation dans
   `answer_question` (choix, nombre, oui/non, un ou plusieurs inscrits) ; `expected_of` donne la taille
   attendue d'une liste.
5. **Vérité :** dans `resolution::resolve_question`, renvoyer `Pending` tant que la donnée peut arriver,
   `Void(motif)` quand elle n'arrivera plus (et **jamais** pour un zéro réel), sinon `Known(Truth)`. Ajouter
   une variante à `Truth` si aucune ne convient, et à `pickem::truth_json` pour `correct_answer`.
6. **Notation :** `resolution::score_resolved` rapproche la réponse de la vérité ; une notation nouvelle
   s'ajoute à `domain::pickem` avec ses tests.
7. **Points par défaut :** `pickem::default_points`.
8. **Tests :** un cas dans `tests/predictions.rs` (création refusée quand le modèle n'est pas résoluble,
   mauvaise forme de réponse, résolution, zéro réel, donnée manquante) et, pour une source importée,
   dans `tests/external.rs`.

## Mise à jour et barème

- Les abonnés reçoivent par WebSocket une invitation à relire les pronostics et les classements. Un événement de résultat déclenche le recalcul. Le passage périodique le reprend si un événement a été manqué. [Fonctionnement du temps réel](architecture/temps-reel.md)
- Par défaut, un duel rapporte 10 points pour le bon vainqueur (réglable, voir « Pronostics de match : mode, points et rondes »). En BO3 ou BO5, le spectateur peut aussi pronostiquer le nombre de parties gagnées par chaque côté. Le score officiel exact ajoute 5 points par défaut. Un choix de vainqueur seul reste valable et une correction officielle entraîne un nouveau calcul.
- Le classement général additionne tous les tournois ; les saisons et les groupes privés en sont des sous-ensembles (voir « Historique, classements et récompenses »).

## Protection des écritures et annonces

La migration `0020-pickem-write-guards.yaml` sérialise les pronostics locaux avec les changements de
statut du match et du tournoi, et relit `clock_timestamp()` après l'attente des verrous. Le store en
mémoire garde son mutex d'état pendant l'écriture. L'état d'un match externe reste celui du dernier
instantané de la source.

Une question accepte `opens_at` (par défaut : l'heure du serveur). Les réponses sont admises dans
`[opens_at, locks_at)`. Points et échéance ne se modifient, et une question ne se supprime, qu'avant
`opens_at`, même sans réponse. Les questions existantes gardent leur date de création comme ouverture.
PostgreSQL vérifie ces bornes à l'écriture ; la résolution peut encore changer les issues ensuite.

api-internal publie `predictions.updated` quand un verrouillage change, `pickem.resolved` quand une issue ou des points changent et `pickem.question_cancelled` à la première annulation d'une question. Il annonce les changements de classement sur le sujet du tournoi et sur le sujet général avec `leaderboard.updated`. Au démarrage, il invalide une première fois l’état des verrous. Le passage périodique (`RESOLVE_INTERVAL_SECS`, 30 s par défaut) détecte aussi les échéances atteintes par le seul écoulement du temps. Les messages ne contiennent que des identifiants.
