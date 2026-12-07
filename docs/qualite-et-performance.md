# Qualité, accessibilité et performance

Où sont les tests, ce qu'ils garantissent, comment les lancer, et ce qui n'est pas encore couvert.
Les mesures de charge sont dans [`exploitation/tests-de-charge.md`](exploitation/tests-de-charge.md).

## Lancer les tests

| Partie | Commande | Notes |
|---|---|---|
| Backend | `cd backend && cargo test --workspace` | store en mémoire, sans réseau |
| Backend sur PostgreSQL et Redis | `cd backend && cargo test --workspace --locked -- --ignored` | Définir `DATABASE_URL` et `REDIS_URL` pour des services de test isolés. Appliquer les migrations Liquibase (`db/`) avant le lancement. |
| Web | `cd web && npm test` | Vitest + Testing Library, axe-core |
| Mobile | `cd mobile && npm test` | Jest + React Native Testing Library |
| Charge | `loadtest/run-local.sh` | environnement isolé et jetable, voir *Tests de charge* |

La CI exige 90 % de couverture des lignes pour chaque composant modifié. Les commandes locales et les rapports LCOV sont décrits dans le [guide de contribution](../CONTRIBUTING.md).

## Moteur de compétition

Tests unitaires déterministes (`backend/crates/api-public/src/*.rs`, modules `tests`) et parcours
HTTP (`backend/crates/api-public/tests/`).

| Règle | Où |
|---|---|
| Chaînage des étapes (capacités, qualifiés, dernière étape à un qualifié), réglages invalides champ par champ | `steps.rs` (`a_chain_reports_every_break`, `step_settings_are_checked_field_by_field`), `tests/steps.rs` |
| Tirage des groupes équilibré, chaque participant une fois | `steps.rs` (`the_draw_deals_every_participant_once_in_balanced_groups`) |
| Barème (linéaire, table), points, rangs et issues déduits, ex æquo, classements par groupe et de tournoi, agrégation d'équipe | `ranking.rs`, `matches.rs`, `steps.rs`, `tests/tournaments.rs` |
| Cycle de vie : verrouillage du barème et des réglages, transitions de statut, match annulé définitif, clôture automatique de l'étape | `tests/tournaments.rs`, `tests/steps.rs`, `tests/matches.rs` |
| Élimination : le vainqueur passe au match suivant ; tableau à mi-parcours | `tests/matches.rs` (`the_winner_moves_on_in_an_elimination_bracket`) |
| Import ↔ saisie : un résultat importé avec ses seules statistiques reçoit les mêmes points, rangs et issues qu'une saisie, et la suite donne les mêmes totaux | `tests/matches.rs` (`imported_results_follow_the_same_rules_as_manual_ones`) |
| Export puis réimport sans perte (JSON et CSV) ; fichiers invalides refusés avant toute écriture | `tests/steps.rs`, `tests/matches.rs` |
| Tournois externes : correction de résultat détectée une seule fois, rejeu idempotent | crate `connectors` (`sync/tests.rs`, `tests/json_file.rs`) |
| Élimination simple : tableau d'une puissance de deux sans exempt, exempts aux meilleures têtes de série sinon, têtes de série qui se rencontrent le plus tard possible ; parcours jusqu'au champion | crate `domain` (`bracket.rs`, `seeding.rs`), `tests/generation.rs` (`single_elimination_with_byes_plays_to_a_champion`) |
| Double élimination : forme du tableau pour toute taille, perdants envoyés au tableau des perdants, grande finale et « reset » joué ou annulé | `bracket.rs`, `tests/generation.rs` (`double_elimination_sends_losers_down_and_plays_the_reset`, `the_reset_is_cancelled_when_the_winners_champion_wins_the_grand_final`) |
| Suisse : groupes de score, revanches évitées, exempt au dernier qui n'en a pas eu pour un nombre impair, appariement impossible signalé ou revanche acceptée sur demande | `swiss.rs`, `tests/generation.rs` (`swiss_rounds_follow_the_standings_without_rematches`, `swiss_reports_impossible_pairings_and_accepts_rematches_on_request`) |
| Têtes de série manuelles, aléatoires ou par classement ; tirage en serpent des groupes | `seeding.rs`, `tests/generation.rs` (`seeds_are_manual_random_or_ranking_based`, `a_manual_seed_order_places_the_bracket`) |
| Départages ordonnés : points, confrontation directe, différence de manches, Buchholz, ordre d'inscription en dernier ; élimination classée par tour atteint | `standings.rs`, `standing.rs`, `tests/generation.rs` (`a_round_robin_pool_plays_everyone_once_and_head_to_head_breaks_ties`) |
| Séries BO3/BO5 : majorité des manches, saisie directe (`games_won`) ou partie par partie, le vainqueur avance | `standings.rs`, `tests/generation.rs` (`series_need_a_decided_score_and_keep_rounds_apart_from_games`, `a_generated_series_played_game_by_game_advances_its_winner`), `tests/match_games.rs` |
| Forfait : l'absent perd sans statistique ni manche, son adversaire avance | `matches.rs` (`settle`), `tests/generation.rs` (`a_forfeit_sends_the_opponent_through`) |
| Génération idempotente, même sous appels concurrents ; export puis réimport d'un tableau généré | `tests/generation.rs` |

### Concurrence et idempotence (PostgreSQL réel)

`backend/crates/api-public/tests/concurrency.rs`, ignoré par défaut :

- **matchs d'une étape terminés en même temps** : chaque participant garde les points de tous ses
  matchs. Ce test a révélé une perte de points (6 matchs terminés ensemble → 2 comptés) ; corrigé
  en verrouillant l'étape pendant la fin d'un match et en recalculant son total en base ;
- **le même match terminé plusieurs fois en même temps** : une seule fin compte, les autres
  reçoivent `409` ;
- **inscriptions simultanées au-delà de la capacité** : exactement `max_participants` réussissent.

### Résultats déclarés, litiges et corrections

Ces fonctions existent désormais ; leurs tests sont dans `tests/generation.rs`, `tests/postgres.rs` et
`web/src/components/matches/MatchWorkflowPanel.test.tsx` (voir
[match-workflow-integration.md](match-workflow-integration.md)).

### Limites connues

- En suisse, la ronde suivante n'est générée seule qu'après une fin saisie par l'organisation
  (`matches::set_status`) ; après une série jouée partie par partie ou une déclaration confirmée, il faut
  la demander (`POST …/rounds`).
- Les tests PostgreSQL lancés en parallèle sur une même base peuvent entrer en interblocage (verrous
  d'import) : utiliser `--test-threads=1` et une base neuve.

## Accessibilité

### Contrôles automatiques

- **Web** (`web/src/a11y.test.tsx`) : axe-core, règles WCAG 2.1 A et AA et bonnes pratiques, sur
  connexion, inscription, mot de passe oublié, accueil, liste et détail d'un tournoi, étape de
  poules, tableau d'élimination et détail d'un match. Ce test a révélé et fait corriger deux
  défauts : des listes de définitions mal formées (`FactTile`) sur les pages tournoi, étape et
  match, et deux régions homonymes « Groupe 1 » sur la page d'une étape.
- **Mobile** (`mobile/__tests__/accessibility.test.tsx`) : sur les écrans de connexion,
  inscription, mot de passe oublié et nouveau mot de passe, chaque élément actionnable expose un
  rôle et un nom accessibles, chaque champ un libellé, et l'erreur de validation est annoncée.
- Les tests d'écran existants interrogent l'interface par rôle et par nom accessible
  (`getByRole`, `getByLabelText`), ce qui casse dès qu'un libellé disparaît.

jsdom ne calcule ni la mise en page ni les couleurs : **contraste, taille des cibles tactiles,
ordre de focus visuel et rendu réel des lecteurs d'écran ne sont pas vérifiés par ces tests** ; le script
d'audit mesure contraste, focus et reflow dans Chromium, pas les lecteurs d'écran.

### Audit

Audit web dans un vrai navigateur, constats, gravités, corrections et essais manuels restant à faire :
[accessibilite/audit.md](accessibilite/audit.md). Ni #174 ni #175 ne peuvent se fermer sur ce point sans
les essais humains.

## Performance

Scénarios k6 dans `loadtest/`, résultats mesurés, seuils, environnement et limites dans
[`exploitation/tests-de-charge.md`](exploitation/tests-de-charge.md).
