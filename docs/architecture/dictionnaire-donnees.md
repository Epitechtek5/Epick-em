# Dictionnaire des données

Toutes les tables de PostgreSQL, relevées le 30 novembre 2026 sur une base créée par les migrations
Liquibase de `db/changelog/` (types, contraintes et clés étrangères réels ; « → » indique la table
référencée). La source de vérité reste `db/changelog/` : toute migration met ce fichier à jour. Vue
d'ensemble : [modele-de-donnees.md](modele-de-donnees.md).

## Comptes

### `users`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `username` | varchar(32) | non | Nom d'utilisateur, unique sans tenir compte de la casse |
| `password_hash` | text | non | Empreinte Argon2id du mot de passe (format PHC) |
| `created_at` | timestamptz | non | Création |
| `role` | varchar(16) | non | user, admin ou watcher |
| `email` | varchar(254) | oui | Adresse e-mail (facultative), en minuscules ; sert à réinitialiser le mot de passe |
| `email_verified_at` | timestamptz | oui | Vérification de l’adresse |
| `pending_email` | varchar(254) | oui | Nouvelle adresse en attente de vérification |
| `picture_url` | varchar(2048) | oui | URL de l'image |
| `password_set` | boolean | non | false tant que le compte n'a que le mot de passe aléatoire créé à l'inscription Google |

### `user_settings`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `user_id` | uuid | non | Clé. Compte → `users` |
| `language` | varchar(2) | non | fr, en ou es |
| `theme` | varchar(6) | non | system, light ou dark |
| `notifications` | jsonb | non | Surcharges des préférences, clés plates "<catégorie>_<canal>" (ex. "teams_email") ; une clé absente vaut true |
| `updated_at` | timestamptz | non | Dernière modification |

### `user_totp`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `user_id` | uuid | non | Clé. Compte → `users` |
| `secret_ciphertext` | bytea | non | Secret TOTP chiffré (AES-256-GCM, nonce en tête, TOTP_ENCRYPTION_KEY) |
| `enabled_at` | timestamptz | oui | Activation |
| `last_used_step` | bigint | non | Dernier pas TOTP utilisé (anti-rejeu) |
| `created_at` | timestamptz | non | Création |

### `totp_recovery_codes`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `code_hash` | char(64) | non | Clé. Empreinte du code de récupération |
| `user_id` | uuid | non | Compte → `users` |
| `used_at` | timestamptz | oui | Utilisation |
| `created_at` | timestamptz | non | Création |

### `mfa_challenges`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `token_hash` | char(64) | non | Clé. Empreinte SHA-256 du jeton |
| `user_id` | uuid | non | Compte → `users` |
| `attempts` | integer | non | Nombre de tentatives |
| `expires_at` | timestamptz | non | Échéance |
| `consumed_at` | timestamptz | oui | Utilisation |

### `oauth_accounts`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `user_id` | uuid | non | Compte → `users` |
| `provider` | varchar(32) | non | Fournisseur d'identité |
| `subject` | varchar(255) | non | Identifiant stable (claim sub) |
| `email` | varchar(254) | oui | Adresse chez le fournisseur |
| `created_at` | timestamptz | non | Création |

### `oauth_states`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `state_hash` | char(64) | non | Clé. Empreinte du paramètre state |
| `purpose` | varchar(8) | non | login ou link |
| `user_id` | uuid | oui | Compte → `users` |
| `code_verifier` | varchar(128) | non | Vérificateur PKCE |
| `nonce` | varchar(128) | non | Nonce OpenID Connect |
| `expires_at` | timestamptz | non | Échéance |

### `refresh_tokens`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `user_id` | uuid | non | Compte → `users` |
| `token_hash` | char(64) | non | SHA-256 du jeton, en hexadécimal |
| `expires_at` | timestamptz | non | Échéance |
| `revoked_at` | timestamptz | oui | Renseigné quand le jeton est utilisé (rotation) ou révoqué (déconnexion) |
| `created_at` | timestamptz | non | Création |

### `password_reset_tokens`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `user_id` | uuid | non | Compte → `users` |
| `token_hash` | char(64) | non | SHA-256 du jeton, en hexadécimal |
| `expires_at` | timestamptz | non | Échéance |
| `used_at` | timestamptz | oui | Renseigné quand le jeton est utilisé, ou remplacé par une nouvelle demande |
| `created_at` | timestamptz | non | Création |

### `email_verification_tokens`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `token_hash` | char(64) | non | Clé. Empreinte SHA-256 du jeton |
| `user_id` | uuid | non | Compte → `users` |
| `email` | varchar(254) | non | Adresse à vérifier |
| `created_at` | timestamptz | non | Création |
| `expires_at` | timestamptz | non | Échéance |
| `status` | varchar(8) | non | staged, active ou retired |

### `auth_attempt_limits`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `key_hash` | char(64) | non | Clé. Empreinte de la clé limitée (compte ou client) |
| `window_start` | timestamptz | non | Début de la fenêtre de comptage |
| `attempts` | integer | non | Nombre de tentatives |

### `verification_request_limits`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `peer_hash` | char(64) | non | Clé. Empreinte du client |
| `window_start` | timestamptz | non | Début de la fenêtre de comptage |
| `requests` | integer | non | Nombre de demandes |

## Notifications

### `push_tokens`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `user_id` | uuid | non | Compte → `users` |
| `token` | varchar(256) | non | Jeton Expo |
| `platform` | varchar(7) | non | ios ou android |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `notification_log`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `event_key` | varchar(256) | non | Clé. Clé de dédoublonnage de l'événement |
| `user_id` | uuid | non | Clé. Compte → `users` |
| `channel` | varchar(5) | non | Clé. email ou push |
| `created_at` | timestamptz | non | Création |

## Catalogue

### `games`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `name` | varchar(64) | non | Nom du jeu, unique sans tenir compte de la casse |
| `description` | text | non | Description |
| `images` | text[] | non | URLs des images du jeu, la première sert de visuel principal |
| `created_at` | timestamptz | non | Création |

### `stats`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `name` | varchar(64) | non | Libellé affiché |
| `key` | varchar(64) | non | Slug unique, clé dans le JSON match_participant.stats |
| `type` | varchar(8) | non | flat : valeur brute, percent : pourcentage, select : choix parmi stat_option, mvp : participant ou joueur désigné |
| `created_at` | timestamptz | non | Création |
| `scope` | varchar(12) | non | participant : valeur par participant, match : attribut de la partie (carte, MVP...) |

### `stat_game`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `stat_id` | uuid | non | Clé. Statistique → `stats` |
| `game_id` | uuid | non | Clé. Jeu → `games` |

### `stat_option`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `stat_id` | uuid | non | Clé. Statistique → `stat_game` |
| `game_id` | uuid | non | Clé. Jeu |
| `key` | varchar(64) | non | Clé. Clé stable de l'option |
| `label` | varchar(64) | non | Libellé affiché |
| `position` | integer | non | Ordre |

## Équipes et invitations

### `teams`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `game_id` | uuid | non | Jeu → `games` |
| `name` | varchar(64) | non | Nom de l'équipe, unique par jeu sans tenir compte de la casse |
| `tag` | varchar(8) | oui | Abréviation affichée à côté du nom |
| `picture_url` | text | oui | URL de la photo de profil |
| `owner_id` | uuid | non | Seul compte autorisé à modifier ou supprimer l'équipe → `users` |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `team_member`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `team_id` | uuid | non | Clé. Équipe globale → `teams` |
| `user_id` | uuid | non | Clé. Compte → `users` |
| `role` | varchar(16) | non | owner, member ou substitute |
| `joined_at` | timestamptz | non | Clé. Arrivée dans l'équipe |
| `left_at` | timestamptz | oui | Renseigné quand le membre a quitté l'équipe |

### `invitations`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `type` | varchar(24) | non | team, tournament_team, tournament ou group |
| `resource_id` | uuid | non | Équipe, équipe de tournoi, tournoi ou groupe visé selon type ; sans clé étrangère (ressource polymorphe, revalidée à l'acceptation) |
| `inviter_id` | uuid | non | Compte invitant → `users` |
| `recipient_id` | uuid | oui | Compte invité ; vide pour un lien → `users` |
| `status` | varchar(16) | non | pending, accepted, declined, revoked ou expired |
| `token_hash` | char(64) | oui | Empreinte du jeton (invitation par lien) |
| `max_uses` | integer | oui | Nombre maximal d'acceptations d'un lien |
| `uses` | integer | non | Acceptations |
| `metadata` | jsonb | non | Données propres au type, ex. {"role": "member"} |
| `expires_at` | timestamptz | non | Échéance |
| `responded_at` | timestamptz | oui | Réponse |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `invitation_events`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `invitation_id` | uuid | non | Invitation → `invitations` |
| `kind` | varchar(16) | non | Événement de l'invitation (created, accepted, declined, revoked, expired…) |
| `actor_id` | uuid | oui | Auteur de l'action → `users` |
| `created_at` | timestamptz | non | Création |

## Tournois

### `tournaments`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `game_id` | uuid | non | Jeu → `games` |
| `name` | varchar(128) | non | Nom |
| `description` | text | oui | Description |
| `start_date` | timestamptz | non | Début |
| `end_date` | timestamptz | non | Fin |
| `registration_open_at` | timestamptz | oui | Ouverture des inscriptions |
| `registration_close_at` | timestamptz | oui | Clôture des inscriptions |
| `participant_type` | varchar(8) | non | solo : joueurs inscrits un par un ; team : équipes inscrites |
| `max_participants` | integer | non | Égal à group_count x group_size de l'étape 1 |
| `team_scoring_mode` | varchar(8) | non | Agrégation des participants d'une équipe : none, sum, best ou top_n |
| `team_scoring_n` | integer | oui | Nombre de meilleurs scores retenus, renseigné si et seulement si team_scoring_mode = top_n |
| `status` | varchar(16) | non | draft, registration, ongoing, finished ou cancelled |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |
| `mode` | varchar(16) | non | online, in_person ou hybrid |
| `location` | text | oui | Lieu |
| `visibility` | varchar(16) | non | public ou invitation_only |
| `rules` | text | oui | Règlement |
| `team_min_starters` | integer | oui | Titulaires, minimum |
| `team_max_starters` | integer | oui | Titulaires, maximum |
| `team_max_substitutes` | integer | oui | Remplaçants, maximum |
| `registration_policy` | varchar(20) | non | open ou approval_required |
| `waiting_list_enabled` | boolean | non | Liste d'attente active |
| `registration_fields` | jsonb | non | Champs du formulaire d'inscription |
| `check_in_open_at` | timestamptz | oui | Ouverture du pointage |
| `check_in_close_at` | timestamptz | oui | Clôture du pointage |
| `check_in_settled_at` | timestamptz | oui | Pointage soldé (absents marqués) |
| `owner_id` | uuid | oui | Propriétaire → `users` |
| `is_template` | boolean | non | Modèle de tournoi |
| `pickem_locked` | boolean | non | Pick'em définitivement fermé, même si le tournoi est rouvert |

### `tournament_role`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_id` | uuid | non | Clé. Tournoi → `tournaments` |
| `user_id` | uuid | non | Clé. Compte → `users` |
| `role` | varchar(8) | non | admin ou referee, sur ce tournoi |
| `granted_by` | uuid | oui | Compte qui a attribué le rôle → `users` |
| `granted_at` | timestamptz | non | Date d'attribution |

### `tournament_role_audit`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `actor_id` | uuid | oui | Auteur de l'action → `users` |
| `action` | varchar(16) | non | assign, revoke ou transfer |
| `target_user_id` | uuid | oui | Compte visé |
| `role` | varchar(8) | oui | Rôle |
| `created_at` | timestamptz | non | Création |

### `tournament_invitation`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_id` | uuid | non | Clé. Tournoi → `tournaments` |
| `user_id` | uuid | non | Clé. Compte → `users` |
| `invited_by` | uuid | oui | Compte invitant → `users` |
| `invited_at` | timestamptz | non | Date d'invitation |

### `tournament_teams`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi de l'équipe ; la clé étrangère vers tournaments est ajoutée avec cette table → `tournaments` |
| `team_id` | uuid | oui | Équipe globale dont celle-ci est une copie, null si créée de zéro ou si l'équipe globale a été supprimée → `teams` |
| `name` | varchar(64) | non | Nom |
| `tag` | varchar(8) | oui | Abréviation |
| `picture_url` | text | oui | URL de l'image |
| `owner_id` | uuid | non | Propriétaire → `users` |
| `created_at` | timestamptz | non | Création |

### `tournament_team_member`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_team_id` | uuid | non | Clé. Équipe de tournoi → `tournament_teams` |
| `tournament_id` | uuid | non | Recopie de tournament_teams.tournament_id, pour garantir une seule équipe par joueur et par tournoi |
| `user_id` | uuid | non | Clé. Compte → `users` |
| `role` | varchar(16) | non | owner, member ou substitute |

### `tournament_participant`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `user_id` | uuid | oui | Joueur ; vide pour une équipe → `users` |
| `tournament_team_id` | uuid | oui | Équipe de tournoi → `tournament_teams` |
| `status` | varchar(16) | non | pending, rejected, waitlisted, registered, checked_in, absent, disqualified ou withdrawn |
| `registered_at` | timestamptz | non | Date d'inscription |
| `responses` | jsonb | non | Réponses au formulaire d'inscription |

### `scoring_rule`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `game_id` | uuid | non | Recopie de tournaments.game_id, pour garantir que la statistique est liée au jeu du tournoi |
| `stat_id` | uuid | non | Statistique → `stat_game` |
| `mode` | varchar(8) | non | linear : points = valeur x coefficient ; table : valeur vers points via points_table |
| `coefficient` | numeric | oui | Renseigné si et seulement si mode = linear |
| `points_table` | jsonb | oui | Objet valeur vers points (ex. {"1": 8, "2": 7}), renseigné si et seulement si mode = table |

### `external_sources`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `provider` | varchar(32) | non | Connecteur (startgg, jsonfile…) |
| `external_id` | varchar(128) | non | Identifiant stable chez la source |
| `reference` | jsonb | non | Référence du tournoi chez la source |
| `event_ids` | text[] | non | Épreuves importées |
| `tournament_id` | uuid | oui | Tournoi → `tournaments` |
| `created_at` | timestamptz | non | Création |

## Étapes et matchs

### `step`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `position` | integer | non | Rang de l'étape dans le tournoi (1, 2, 3...) |
| `format` | varchar(16) | non | pool, swiss, single_elim ou double_elim |
| `match_type` | varchar(8) | non | duel : deux participants par match ; ffa : tous les participants du groupe |
| `group_count` | integer | non | Nombre de groupes |
| `group_size` | integer | non | Taille des groupes |
| `matches_per_group` | integer | non | Nombre de manches (pool) ou de rondes (swiss) par groupe |
| `advance_per_group` | integer | non | Nombre de participants qualifiés par groupe (ex. group_size / 2 pour garder la moitié haute) |
| `tiebreak` | jsonb | non | Liste ordonnée des critères de départage |
| `status` | varchar(16) | non | pending, ongoing ou finished |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |
| `rules` | jsonb | non | Réglages de génération : seeding (manual, random, ranking), qualification (random, rank, group_rank), best_of, best_of_by_round, scoring (win, draw, loss, placement) |

### `step_group`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `step_id` | uuid | non | Étape → `step` |
| `index` | integer | non | Rang du groupe dans l'étape (1, 2, 3...) |

### `step_participant`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `step_id` | uuid | non | Clé. Étape → `step` |
| `tournament_id` | uuid | non | Recopie de step.tournament_id, pour garantir que le participant est inscrit au tournoi de l'étape |
| `participant_id` | uuid | non | Clé. Inscrit → `tournament_participant` |
| `group_id` | uuid | non | Groupe → `step_group` |
| `points` | numeric | non | Total de points de l'étape |
| `final_rank` | integer | oui | Rang dans le groupe à la clôture de l'étape |
| `status` | varchar(16) | non | in, qualified ou eliminated |
| `seed` | integer | oui | Tête de série dans l'étape (1 = meilleure) |

### `match`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `game_id` | uuid | non | Jeu du match → `games` |
| `step_id` | uuid | non | Étape du match : un match appartient toujours à un tournoi → `step` |
| `group_id` | uuid | oui | Groupe de l'étape, qui doit être celui de step_id → `step_group` |
| `round` | integer | oui | N° de manche (pool), de ronde (swiss) ou de tour (élimination) |
| `bracket` | varchar(16) | oui | winners, losers ou grand_final (double élimination) |
| `next_match_id` | uuid | oui | Match où va le vainqueur en élimination → `match` |
| `scheduled_at` | timestamptz | oui | Début prévu |
| `started_at` | timestamptz | oui | Début réel |
| `ended_at` | timestamptz | oui | Fin réelle |
| `status` | varchar(16) | non | scheduled, ongoing, finished ou cancelled |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |
| `best_of` | integer | non | Longueur de la série : 1, 3 ou 5 parties (match_game), round reste la ronde du tournoi |
| `number` | integer | oui | Rang du match dans sa ronde (génération automatique) |
| `next_slot` | smallint | oui | Emplacement (1 ou 2) du vainqueur dans le match suivant |
| `loser_next_match_id` | uuid | oui | Match où va le perdant (double élimination) → `match` |
| `loser_next_slot` | smallint | oui | Emplacement (1 ou 2) du perdant dans ce match |
| `archived` | boolean | non | Remplacé par une correction : ignoré des lectures et des classements |
| `predictions_locked` | boolean | non | Pronostics définitivement fermés, même si le match est rouvert |

### `match_participant`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `match_id` | uuid | non | Clé. Match → `match` |
| `participant_id` | uuid | non | Clé. Inscrit au tournoi (tournament_participant.id) → `tournament_participant` |
| `stats` | jsonb | non | Valeurs par clé de statistique (stat.key), ex. {"placement": 2, "kills": 7} ; par joueur pour une équipe : {"total": {...}, "players": {"<user_id>": {...}}} |
| `points` | numeric | non | Calculé à partir de stats et du barème du tournoi (scoring_rule) |
| `rank` | integer | oui | Place dans le match |
| `result` | varchar(8) | oui | win, loss ou draw |
| `slot` | smallint | oui | Emplacement (1 ou 2) dans le match, pour les tableaux |
| `games_won` | integer | oui | Manches gagnées dans une série (BO3, BO5) |

### `match_game`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `match_id` | uuid | non | Match → `match` |
| `number` | integer | non | Numéro de la partie, de 1 à 5 |
| `status` | varchar(16) | non | État |
| `attributes` | jsonb | non | Attributs de la partie (carte, MVP…) |
| `started_at` | timestamptz | oui | Début réel |
| `ended_at` | timestamptz | oui | Fin réelle |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `match_game_participant`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `game_id` | uuid | non | Clé. Partie (match_game.id) → `match_game` |
| `participant_id` | uuid | non | Clé. Inscrit → `tournament_participant` |
| `stats` | jsonb | non | Valeurs par clé de statistique |
| `points` | numeric | non | Points |
| `rank` | integer | oui | Rang |
| `result` | varchar(8) | oui | win, loss ou draw |

### `match_workflow`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `match_id` | uuid | non | Clé. Match → `match` |
| `document` | jsonb | non | Planning, présence, déclarations, litiges, historique et révision |

### `match_evidence`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `match_id` | uuid | non | Match → `match` |
| `actor_id` | uuid | non | Auteur de l'action |
| `filename` | varchar(160) | non | Nom du fichier |
| `media_type` | varchar(40) | non | image/png, image/jpeg ou application/pdf |
| `content` | bytea | non | Contenu (5 Mio au plus) |
| `created_at` | timestamptz | non | Création |

## Pronostics

### `prediction`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `user_id` | uuid | non | Compte → `users` |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `match_id` | uuid | non | Match (sans clé étrangère : il peut être importé) |
| `winner_id` | uuid | oui | Vainqueur pronostiqué (duel) |
| `score` | jsonb | oui | Score exact pronostiqué en BO3 ou BO5 (`winner_games`, `loser_games`) |
| `ranking` | jsonb | oui | Classement pronostiqué (FFA) |
| `outcome` | varchar(16) | non | pending, correct, partial, incorrect ou void |
| `points` | double precision | non | Points |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `pickem_question`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `kind` | varchar(32) | non | Modèle : tournament_winner, top_scorer, step_qualifiers, most_picked, total, ranking ou yes_no |
| `params` | jsonb | non | Réglages du modèle (step_id, stat, metric, size, predicate… voir docs/pickem.md) |
| `points` | integer | non | Points de la question, de 1 à 100 |
| `locks_at` | timestamptz | non | Fermeture des réponses |
| `created_at` | timestamptz | non | Création |
| `opens_at` | timestamptz | non | Ouverture des réponses |

### `pickem_answer`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé. Identifiant |
| `question_id` | uuid | non | Question → `pickem_question` |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `user_id` | uuid | non | Compte → `users` |
| `answer` | jsonb | non | Réponse : un ou plusieurs inscrits, un choix, un nombre ou un oui/non |
| `outcome` | varchar(16) | non | pending, correct, partial, incorrect ou void |
| `points` | double precision | non | Points |
| `created_at` | timestamptz | non | Création |
| `updated_at` | timestamptz | non | Dernière modification |

### `prediction_config`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `step_id` | uuid | oui | Étape visée ; vide pour le défaut du tournoi. Pas de clé étrangère (étapes importées dans Redis). Unique avec `tournament_id` |
| `mode` | varchar(16) | non | match, bracket ou combined |
| `winner_points` | double precision | non | Points du bon vainqueur, de 0 (exclu) à 1000 |
| `exact_score_bonus` | double precision | non | Bonus de score exact, de 0 à 1000 |
| `round_weights` | jsonb | non | Coefficient de chaque ronde (tableau de 32 valeurs au plus) |
| `locks_at` | timestamptz | oui | Fermeture des pronostics de l'étape |
| `updated_at` | timestamptz | non | Dernière modification |

### `pickem_cancellation`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `question_id` | uuid | non | Clé. Question → `pickem_question` |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `reason` | varchar(32) | non | tournament_cancelled, subject_removed ou data_unavailable |
| `user_ids` | jsonb | non | Spectateurs qui avaient répondu |
| `created_at` | timestamptz | non | Création de l'annulation |

### `season`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé |
| `name` | varchar(100) | non | Nom |
| `starts_at`, `ends_at` | timestamptz | non | Début et fin (la fin suit le début) |
| `created_at`, `updated_at` | timestamptz | non | Création, dernière modification |

### `season_tournament`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_id` | uuid | non | Clé : une saison au plus par tournoi. Tournoi → `tournaments` |
| `season_id` | uuid | non | Saison → `season` |
| `added_at` | timestamptz | non | Rattachement |

### `spectator_group`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé |
| `name` | varchar(100) | non | Nom |
| `owner_id` | uuid | non | Propriétaire → `users` |
| `created_at`, `updated_at` | timestamptz | non | Création, dernière modification |

### `spectator_group_member`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `group_id` | uuid | non | Clé avec `user_id`. Groupe → `spectator_group` |
| `user_id` | uuid | non | Membre → `users` |
| `joined_at` | timestamptz | non | Arrivée |

### `score_ledger`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | bigserial | non | Clé croissante, curseur de reprise |
| `user_id` | uuid | non | Spectateur → `users` |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `source` | varchar(16) | non | prediction ou answer |
| `source_id` | uuid | non | Pronostic ou réponse (sans clé étrangère : l'historique survit à sa source) |
| `subject_id` | uuid | non | Match (pronostic) ou question (réponse) |
| `old_outcome`, `new_outcome` | varchar(16) | non | Issues avant et après |
| `old_points`, `new_points` | double precision | non | Points avant et après |
| `reason` | varchar(16) | non | result, correction ou cancelled |
| `revision` | text | oui | Révision des données de compétition, quand elle est connue |
| `created_at` | timestamptz | non | Écriture |

### `spectator_award`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé |
| `user_id` | uuid | non | Spectateur → `users` |
| `tournament_id` | uuid | non | Tournoi → `tournaments` |
| `kind` | varchar(32) | non | best_predictor ou streak |
| `level` | integer | non | Palier de série (3, 5, 10) ; 0 pour un titre. Unique avec compte, tournoi et nature |
| `awarded_at` | timestamptz | non | Attribution (ou rétablissement) |
| `revoked_at` | timestamptz | oui | Révocation par une correction |

### `spectator_follow`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `user_id` | uuid | non | Spectateur → `users` |
| `tournament_id` | uuid | non | Tournoi suivi → `tournaments` |
| `match_id` | uuid | oui | Match suivi → `match` ; vide quand c'est tout le tournoi. Unique avec compte et tournoi (vides comparés égaux) |
| `created_at` | timestamptz | non | Début du suivi |

### `notification_inbox`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `id` | uuid | non | Clé |
| `user_id` | uuid | non | Destinataire → `users` |
| `kind` | varchar(64) | non | Type d'événement du catalogue |
| `category` | varchar(32) | non | Catégorie de préférences (`matches`, `predictions`, `pickem`, `rankings`) |
| `key` | varchar(300) | non | Clé du fait ; unique avec le compte : un fait n'entre qu'une fois |
| `payload` | jsonb | non | Identifiants et valeurs du fait (match, question, ligne d'historique, raison) |
| `path` | varchar(500) | oui | Page à ouvrir |
| `created_at` | timestamptz | non | Arrivée |
| `read_at` | timestamptz | oui | Lecture ; vide tant que non lu |

### `pickem_resolution`

| Champ | Type | Vide | Rôle |
|---|---|---|---|
| `tournament_id` | uuid | non | Clé. Tournoi → `tournaments` |
| `resolved_at` | timestamptz | non | Dernière résolution |
| `settled` | boolean | non | Tous les résultats connus sont définitifs |
