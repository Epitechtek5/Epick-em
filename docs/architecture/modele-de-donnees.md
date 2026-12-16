# Modèle de données

Champs : [dictionnaire](dictionnaire-donnees.md). Migrations : `db/changelog/` ([ADR-006](../adr/006-migrations-liquibase.md)).

## Compétition

```mermaid
erDiagram
  games ||--o{ tournaments : ""
  games ||--o{ stat_game : ""
  stats ||--o{ stat_game : ""
  stat_game ||--o{ stat_option : "choix"
  tournaments ||--o{ scoring_rule : "barème"
  tournaments ||--o{ tournament_participant : "inscrits"
  tournaments ||--o{ tournament_teams : ""
  tournaments ||--o{ tournament_role : ""
  tournaments |o--o| external_sources : "importé de"
  tournament_teams ||--o{ tournament_team_member : ""
  tournament_teams |o--o{ tournament_participant : "équipe inscrite"
  tournaments ||--o{ step : "étapes"
  step ||--o{ step_group : ""
  step_group ||--o{ step_participant : ""
  tournament_participant ||--o{ step_participant : ""
  step ||--o{ match : ""
  step_group |o--o{ match : ""
  match |o--o{ match : "vainqueur / perdant vers"
  match ||--o{ match_participant : ""
  tournament_participant ||--o{ match_participant : ""
  match ||--o{ match_game : "parties"
  match_game ||--o{ match_game_participant : ""
  match ||--o| match_workflow : "planning, litiges"
  match ||--o{ match_evidence : "preuves"
```

## Comptes, équipes et pronostics

```mermaid
erDiagram
  users ||--o| user_settings : ""
  users ||--o| user_totp : ""
  users ||--o{ oauth_accounts : ""
  users ||--o{ refresh_tokens : ""
  users ||--o{ push_tokens : ""
  users ||--o{ teams : "possède"
  teams ||--o{ team_member : ""
  teams |o--o{ tournament_teams : "copiée en"
  users ||--o{ invitations : "invite"
  invitations ||--o{ invitation_events : ""
  users ||--o{ prediction : ""
  tournaments ||--o{ prediction : ""
  tournaments ||--o{ pickem_question : ""
  pickem_question ||--o{ pickem_answer : ""
  users ||--o{ pickem_answer : ""
  tournaments ||--o| pickem_resolution : ""
  tournaments ||--o{ prediction_config : ""
  pickem_question ||--o| pickem_cancellation : ""
  season ||--o{ season_tournament : ""
  tournaments ||--o| season_tournament : ""
  users ||--o{ spectator_group : "possède"
  spectator_group ||--o{ spectator_group_member : ""
  users ||--o{ spectator_group_member : ""
  users ||--o{ score_ledger : ""
  tournaments ||--o{ score_ledger : ""
  users ||--o{ spectator_award : ""
  tournaments ||--o{ spectator_award : ""
  users ||--o{ spectator_follow : ""
  tournaments ||--o{ spectator_follow : ""
  match |o--o{ spectator_follow : ""
  users ||--o{ notification_inbox : ""
```

## À savoir

- Une équipe de tournoi est une **copie** indépendante de l'équipe globale.
- Un inscrit est un joueur **ou** une équipe de tournoi ; un inscrit importé n'a ni l'un ni l'autre.
- `prediction.match_id` et `invitations.resource_id` n'ont pas de clé étrangère (match importé, ressource
  polymorphe) ; ils sont revalidés à l'usage.
- Les matchs remplacés par une correction restent en base, `archived` et `cancelled`.
- Statut d'un tournoi importé, ses inscrits, étapes et matchs : dans Redis, pas dans ces tables.
- Le total d'étape (`step_participant.points`) est recalculé depuis les matchs terminés, jamais incrémenté.
