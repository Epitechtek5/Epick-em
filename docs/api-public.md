# API publique — authentification, comptes, jeux, statistiques, équipes et tournois

Référence des routes de `api-public` (décisions : [ADR-009](adr/009-authentification-jwt-et-roles.md)). Les routes sont exposées sans préfixe ; le front les appelle en `/api/*` et nginx (ou le proxy Vite) retire le préfixe.

## Documentation OpenAPI

Swagger UI est servi sur `/docs` (`/api/docs/` via nginx ou Vite) et la spécification sur `/openapi.json`, sans authentification. Pour ajouter un endpoint : annoter le handler avec `#[utoipa::path]`, puis l'enregistrer avec `routes!(handler)` dans le `routes()` de son module (détails en tête de `openapi.rs`). Les types TS du web et du mobile en sont générés, voir [`openapi/README.md`](../openapi/README.md).

## Images

Les profils, équipes, équipes de tournoi et tournois exposent une référence locale dans `picture_url` lorsqu'une image est disponible. Les jeux exposent la liste ordonnée de ces références dans `images`. Les fichiers sont stockés dans PostgreSQL en `bytea`. Le préfixe `data:` et la représentation base64 servent uniquement au transport JSON. Les anciennes URL peuvent encore apparaître sur les enregistrements existants. L’API ne télécharge aucun fichier distant.

- `GET /pictures/defaults` renvoie les huit images proposées à l’inscription et dans les formulaires, sous forme de tableau de `{ id, data_url }`, sans authentification.
- `PUT /pictures/{kind}/{id}` reçoit soit `{"preset":"1"}`, soit `{"data_url":"data:image/png;base64,…"}`. Les formats statiques PNG, JPEG et WebP sont acceptés jusqu’à 2 Mio et 4096 pixels par côté. Le serveur vérifie le contenu et le format déclaré. À l’inscription, le champ facultatif `picture` accepte le même objet dans la transaction de création du compte.
- `GET /pictures/{kind}/{id}` renvoie `200` et `{ data_url }`, ou `204` en l’absence de fichier. `DELETE` retire l’image. Les écritures réussies renvoient `204`.
- Les opérations demandent un JWT et respectent la visibilité du tournoi. L’écriture est réservée au compte concerné ou à un administrateur pour `users`, au propriétaire pour `teams` et `tournament-teams`, aux gestionnaires pour `tournaments` et aux administrateurs pour `games`. Les tournois externes sont en lecture seule. La route anonyme `GET /public/pictures/tournaments/{id}` vérifie la même visibilité que le détail public.
- Pour `games`, le paramètre `?slot=0` à `?slot=9` sélectionne une position fixe. La position par défaut est 0. La première écriture remplace toute galerie historique d’URL. Supprimer une position ne renumérote pas les autres.
- Les exports JSON et CSV de métadonnées conservent leurs colonnes de compatibilité vides. Ils ne transportent ni les fichiers ni leurs références locales. Les champs d’image doivent rester vides à l’import.

## Routes

| Route | Authentification | Corps | Réponse |
|---|---|---|---|
| `GET /health` | aucune | — | `200` `ok` |
| `GET /hello` | aucune | — | `200` `Hello, world!` |
| `POST /register` | aucune | `{ username, password, email, language?, picture? }` | `201` `{ id, username }` |
| `POST /login` | aucune | `{ username, password }` | `200` jetons (voir ci-dessous) |
| `POST /refresh` | JWT, **expiré toléré** | `{ refresh_token }` | `200` nouveaux jetons |
| `POST /logout` | JWT valide | `{ refresh_token }` | `204` |
| `POST /forgot-password` | aucune | `{ email }` | `204` (toujours, voir ci-dessous) |
| `POST /reset-password` | aucune | `{ token, password }` | `204` |
| `POST /login/2fa` | aucune | `{ mfa_token, code }` (TOTP ou code de récupération) | `200` jetons |
| `POST /auth/google/authorize` | aucune | `?client` (`mobile` par défaut, ou `web`) | `200` `{ authorization_url, state }` |
| `POST /auth/google/callback` | aucune | `{ code, state }` | `200` jetons ou défi de second facteur |
| `GET /account/security` | JWT valide | — | `200` `{ password_set, google_linked, two_factor_enabled, recovery_codes_remaining, google_available, two_factor_available }` |
| `POST /account/google/authorize` | JWT valide | `?client` (`mobile` par défaut, ou `web`) | `200` `{ authorization_url, state }` |
| `POST /account/google/link` | JWT valide | `{ code, state, second_factor? }` | `204` |
| `POST /account/google/unlink` | JWT valide | `{ code? }` (second facteur) | `204` |
| `POST /2fa/setup` | JWT valide | — | `200` `{ secret, otpauth_uri }` |
| `POST /2fa/enable` | JWT valide | `{ code }` | `200` `{ recovery_codes }` |
| `POST /2fa/disable` | JWT valide | `{ code }` | `204` |
| `POST /2fa/recovery-codes` | JWT valide | `{ code }` | `200` `{ recovery_codes }` ; les anciens codes ne valent plus rien et les jetons de rafraîchissement du compte sont révoqués |
| `GET /users` | JWT valide | `?limit` (1 à 100, 50 par défaut), `?offset` | `200` `[{ id, username, role }]` |
| `GET /user/{id}` | JWT valide | — | `200` `{ id, username, role }` |
| `GET /me/mobile-tour/v1` | JWT valide | — | `200` `{ step }` pour le compte connecté. 0 propose la visite, 1 à 3 permettent de la reprendre, 4 indique une visite terminée et 5 une visite passée. Les comptes antérieurs à la migration reçoivent 4. |
| `PATCH /me/mobile-tour/v1` | JWT valide | `{ step }` de 1 à 5 | `200` progression courante. Une requête répétée ou reçue en retard conserve la progression la plus avancée et le premier choix terminal. |
| `GET /me/settings` | JWT valide | — | `200` `{ language, theme, notifications }` (voir [notifications](notifications.md)) |
| `PATCH /me/settings` | JWT valide | `{ language?, theme?, notifications? }` | `200` réglages complets |
| `POST /me/push-tokens` | JWT valide | `{ token, platform }` | `201` `{ id, platform }` |
| `DELETE /me/push-tokens` | JWT valide | `{ token }` | `204` |
| `GET /me` | JWT valide | — | `200` `{ id, username, role, email, picture_url }` (compte courant uniquement) |
| `PATCH /user/{id}/update` | JWT valide, **administrateur** | `{ username?, password?, role?, email? }` | `200` `{ id, username, role }` |
| `DELETE /user/{id}/delete` | JWT valide, **administrateur** | — | `204` |
| `PATCH /me/update` | JWT valide | `{ username?, password?, email? }` (`role` refusé) | `200` `{ id, username, role, email }` |
| `DELETE /me/delete` | JWT valide | — | `204` |
| `GET /games` | JWT valide | `?limit` (1 à 100, 50 par défaut), `?offset` | `200` `[{ id, name, description, images }]`, par ordre alphabétique |
| `GET /games/{id}` | JWT valide | — | `200` `{ id, name, description, images }` |
| `POST /games` | JWT valide, **administrateur** | `{ name, description? }` | `201` `{ id, name, description, images }` |
| `PATCH /games/{id}` | JWT valide, **administrateur** | `{ name?, description? }` | `200` `{ id, name, description, images }` |
| `DELETE /games/{id}` | JWT valide, **administrateur** | — | `204` |
| `GET /games/export` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` | `200` fichier `games.json` / `games.csv` |
| `POST /games/import` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` ; contenu du fichier en corps (256 Kio max) | `200` `{ created, updated }` |
| `GET /stats` | JWT valide | `?limit` (1 à 100, 50 par défaut), `?offset` | `200` `[{ id, name, key, type, scope }]`, par ordre alphabétique |
| `GET /stats/{id}` | JWT valide | — | `200` `{ id, name, key, type, scope }` |
| `POST /stats` | JWT valide, **administrateur** | `{ name, key, type, scope? }` (`key` : slug unique, `type` : `flat`, `percent`, `select` ou `mvp`, `scope` : `participant` ou `match`) | `201` `{ id, name, key, type, scope }` ; `400` si la portée ne convient pas au type |
| `PATCH /stats/{id}` | JWT valide, **administrateur** | `{ name?, key?, type?, scope? }` | `200` `{ id, name, key, type, scope }` ; `400` si une statistique numérique devient `select`/`mvp` (ou l'inverse) |
| `DELETE /stats/{id}` | JWT valide, **administrateur** | — | `204` ; `409` si le barème d'un tournoi `ongoing` s'en sert |
| `GET /games/{id}/stats` | JWT valide | — | `200` `[{ id, name, key, type, scope, options? }]`, statistiques du jeu ; `options` (`[{ key, label }]`) pour une statistique `select` |
| `GET /games/{id}/stats/{stat_id}/options` | JWT valide | — | `200` `[{ key, label }]` dans l'ordre d'affichage ; `404` si la statistique n'est pas liée au jeu |
| `PUT /games/{id}/stats/{stat_id}/options` | JWT valide, **administrateur** | `{ options: [{ key, label }] }` (remplace la liste) | `200` les options ; `400` si la statistique n'est pas `select`, si une clé n'est pas un slug ou apparaît deux fois |
| `PUT /games/{id}/stats/{stat_id}` | JWT valide, **administrateur** | — | `204` (sans effet si déjà liée) |
| `DELETE /games/{id}/stats/{stat_id}` | JWT valide, **administrateur** | — | `204`, `404` si la liaison n'existe pas |
| `GET /stats/export` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` | `200` fichier `stats.json` / `stats.csv` |
| `POST /stats/import` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` ; contenu du fichier en corps (256 Kio max) | `200` `{ created, updated }` |
| `GET /teams` | JWT valide | `?mine=true` pour les équipes possédées ou rejointes comme membre actif, `?game_id`, `?limit` (1 à 100, 50 par défaut), `?offset` | `200` `[{ id, game_id, name, tag, picture_url, owner_id, created_at, updated_at }]`, par ordre alphabétique |
| `GET /teams/export` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` | `200` fichier `teams.json` / `teams.csv` |
| `POST /teams/import` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` ; contenu du fichier en corps (256 Kio max) | `200` `{ created, updated }` |
| `GET /teams/{id}` | JWT valide | — | `200` l'équipe |
| `POST /teams` | JWT valide | `{ game_id, name, tag? }` | `201` l'équipe ; l'appelant en est le propriétaire et le premier membre |
| `PATCH /teams/{id}` | JWT valide, **propriétaire** | `{ name?, tag? }` (chaîne vide : efface `tag`) | `200` l'équipe |
| `DELETE /teams/{id}` | JWT valide, **propriétaire** | — | `204` ; supprime les membres, garde les équipes de tournoi copiées |
| `GET /teams/{id}/members` | JWT valide | — | `200` `[{ user_id, role, joined_at, left_at }]`, anciens membres compris |
| `POST /teams/{id}/members` | JWT valide, **administrateur** | `{ user_id, role }` (`member` ou `substitute`) | `201` le membre ; `409` s'il est déjà membre actif |
| `PATCH /teams/{id}/members/{user_id}` | JWT valide, **propriétaire** | `{ role }` (`member` ou `substitute`) | `200` le membre |
| `DELETE /teams/{id}/members/{user_id}` | JWT valide, **propriétaire** | — | `204` ; la ligne est gardée avec `left_at` |
| `GET /tournaments/{tournament_id}/teams` | JWT valide | `?limit`, `?offset` | `200` `[{ id, tournament_id, team_id, name, tag, picture_url, owner_id, created_at }]` |
| `POST /tournaments/{tournament_id}/teams` | JWT valide | `{ team_id, member_ids? }` (copie d'une équipe globale dont l'appelant est propriétaire) ou `{ name, tag? }` (de zéro) | `201` l'équipe de tournoi ; `409` si l'équipe globale est déjà inscrite ou si un joueur est déjà dans une équipe du tournoi |
| `GET /tournament-teams/{id}` | JWT valide | — | `200` l'équipe de tournoi |
| `PATCH /tournament-teams/{id}` | JWT valide, **propriétaire** | `{ name?, tag? }` | `200` l'équipe de tournoi |
| `DELETE /tournament-teams/{id}` | JWT valide, **propriétaire** | — | `204` |
| `GET /tournament-teams/{id}/members` | JWT valide | — | `200` `[{ user_id, role }]` |
| `POST /tournament-teams/{id}/members` | JWT valide, **administrateur** | `{ user_id, role }` (`member` ou `substitute`) | `201` le membre ; `409` s'il est déjà dans une équipe du tournoi |
| `PATCH /tournament-teams/{id}/members/{user_id}` | JWT valide, **propriétaire** | `{ role }` | `200` le membre |
| `DELETE /tournament-teams/{id}/members/{user_id}` | JWT valide, **propriétaire** | — | `204` |
| `GET /tournaments/export` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` | `200` fichier en pièce jointe |
| `POST /tournaments/import` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` ; contenu du fichier en corps (256 Kio max) | `200` `{ created, updated }` |
| `POST /tournaments/import/preview` | JWT valide, **administrateur** | `?format=json` (défaut) ou `csv` ; contenu du fichier en corps (256 Kio max) | `200` aperçu (rien n'est écrit) : `valid`, `preview_id`, `expires_in`, `requires_confirmation`, `tournaments[]` (`changes`, `downstream`), `warnings`, `errors` |
| `POST /tournaments/import/apply` | JWT valide, **administrateur** | `{ preview_id, confirm_destructive? }` | `200` `{ created, updated }` ; `409` `import_preview_stale` ou `import_confirmation_required` ; `410` `import_preview_expired` |
| `GET /tournaments` | JWT valide | `?game_id`, `?status`, `?mine`, `?limit`, `?offset` | `200` `[Tournament]`, avec `game_name`, `source_provider` et, pour `mine=true`, `viewer_registered`. Les inscriptions actives du joueur et de ses équipes sont filtrées avant pagination |
| `GET /tournaments/{id}` | JWT valide | — | `200` le tournoi |
| `POST /tournaments` | JWT valide, **utilisateur ou administrateur** (le créateur devient propriétaire) | `{ game_id, name, description?, start_date, end_date, registration_open_at?, registration_close_at?, participant_type, team_size?, max_participants, team_scoring_mode?, team_scoring_n? }` | `201` le tournoi, au statut `draft` |
| `PATCH /tournaments/{id}` | JWT valide, **administrateur** | champs de la création sauf `game_id` et `participant_type` ; `null` efface une valeur facultative | `200` le tournoi ; `409` si la capacité ou le score d'équipe change alors que le tournoi est `ongoing` ou `finished` |
| `DELETE /tournaments/{id}` | JWT valide, **administrateur** | — | `204` ; supprime équipes, barème et inscrits ; `409` si le tournoi est `ongoing` |
| `POST /tournaments/{id}/status` | JWT valide, **administrateur** | `{ status }` | `200` le tournoi ; `409` si la transition est impossible, `400` si le démarrage est impossible |
| `GET /tournaments/{id}/scoring-rules` | JWT valide | — | `200` `[{ id, tournament_id, stat_id, mode, coefficient, points_table }]` |
| `POST /tournaments/{id}/scoring-rules` | JWT valide, **administrateur** | `{ stat_id, mode, coefficient? }` (`linear`) ou `{ stat_id, mode, points_table }` (`table`) | `201` la règle ; `400` si la statistique n'est pas liée au jeu ; `409` si elle a déjà une règle ou si le barème est verrouillé |
| `PATCH /tournaments/{id}/scoring-rules/{rule_id}` | JWT valide, **administrateur** | `{ mode, coefficient? }` ou `{ mode, points_table }` | `200` la règle ; `409` si le barème est verrouillé |
| `DELETE /tournaments/{id}/scoring-rules/{rule_id}` | JWT valide, **administrateur** | — | `204` ; `409` si le barème est verrouillé |
| `GET /tournaments/{id}/participants` | JWT valide | `?limit`, `?offset`, `?include_team_membership=true` (ajoute `viewer_team_role` et masque les réponses privées) | `200` `[{ id, tournament_id, user_id, tournament_team_id, status, registered_at, external_id, display_name }]` (`external_id` et `display_name` : inscrit importé d'une source externe, sans compte) |
| `POST /tournaments/{id}/participants` | JWT valide | `{ user_id?, tournament_team_id? }` | `201` l'inscription ; `409` si les inscriptions sont fermées, si le participant est déjà inscrit ou si le tournoi est complet |
| `PATCH /tournaments/{id}/participants/{participant_id}` | JWT valide, **administrateur**, ou l'inscrit pour `withdrawn` | `{ status }` | `200` l'inscription |
| `DELETE /tournaments/{id}/participants/{participant_id}` | JWT valide, l'inscrit, le propriétaire de son équipe ou un **administrateur** | — | `204` ; `409` une fois le tournoi `ongoing` |
| `POST /tournaments/{id}/participants/{participant_id}/check-in` | JWT valide, l'inscrit, le propriétaire de son équipe ou un **administrateur** | — | `200` l'inscription au statut `checked_in` |
| `GET /tournaments/{id}/ranking` | JWT valide | — | `200` `[{ rank, participant_id, user_id, display_name, tournament_team_id, points }]` (inscrit importé : `user_id` nul, nommé par `display_name`) |
| `GET /tournaments/{id}/team-ranking` | JWT valide | — | `200` `[{ rank, tournament_team_id, name, points }]` |
| `GET /tournaments/{id}/steps` | JWT valide | — | `200` `[{ id, tournament_id, position, format, match_type, group_count, group_size, matches_per_group, advance_per_group, tiebreak, rules, status, created_at, updated_at }]` par position |
| `GET /tournaments/{id}/steps/{step_id}` | JWT valide | — | `200` l'étape |
| `POST /tournaments/{id}/steps` | JWT valide, **administrateur** | `{ position, format, match_type, group_count, group_size, matches_per_group?, advance_per_group, tiebreak?, rules? }` | `201` l'étape `pending` ; `400` si les réglages ou la combinaison format/type ne conviennent pas (`ffa` hors poule) ; `409` si la position est prise ou si le tournoi est `ongoing` ou terminé |
| `PATCH /tournaments/{id}/steps/{step_id}` | JWT valide, **administrateur** | champs de la création, tous facultatifs | `200` l'étape ; `409` comme à la création |
| `DELETE /tournaments/{id}/steps/{step_id}` | JWT valide, **administrateur** | — | `204` ; `409` une fois le tournoi `ongoing` |
| `GET /tournaments/{id}/steps/{step_id}/ranking` | JWT valide | — | `200` `[{ group_id, index, participants: [{ participant_id, points, rank, status, seed }] }]` |
| `POST /tournaments/{id}/steps/{step_id}/start` | JWT valide, **administrateur** | `{ seed_order? }` (facultatif) | `200` l'étape `ongoing`, têtes de série fixées ; `400` si le chaînage, le nombre de participants ou le `seed_order` ne conviennent pas, ou s'il n'y a pas de classement fiable pour un seeding `ranking` ; `409` si le tournoi n'est pas `ongoing`, si l'étape n'est pas `pending` ou si les précédentes ne sont pas `finished` |
| `POST /tournaments/{id}/steps/{step_id}/generate` | JWT valide, **administrateur** | — | `201` `{ matches }` : les matchs de départ de l'étape `ongoing` ; `400` si un groupe a moins de 2 participants ; `409` si l'étape n'est pas `ongoing` ou a déjà des matchs (générés ou manuels) |
| `POST /tournaments/{id}/steps/{step_id}/rounds` | JWT valide, **administrateur** | `{ allow_rematches? }` (facultatif) | `201` `{ matches }` : la ronde suivante d'une étape suisse ; `400` si le format n'est pas `swiss` ou si aucun appariement sans revanche n'existe ; `409` si la ronde en cours n'est pas terminée, si les `matches_per_group` rondes sont jouées ou si la ronde existe déjà |
| `POST /tournaments/{id}/steps/{step_id}/close` | JWT valide, **administrateur** | — | `200` `{ step, next_step }` ; `409` si l'étape n'est pas `ongoing` |
| `GET /tournaments/{id}/steps/{step_id}/matches` | JWT valide | `?group_id`, `?status` | `200` `[{ id, game_id, step_id, group_id, round, number, bracket, best_of, next_match_id, next_slot, loser_next_match_id, loser_next_slot, scheduled_at, started_at, ended_at, status, created_at, updated_at, participants: [{ match_id, participant_id, stats, points, rank, result, slot, games_won }], games: [...] }]` par groupe, ronde, tableau puis rang |
| `GET /tournaments/{id}/steps/{step_id}/matches/{match_id}` | JWT valide | `?include_context=true` | `200` le match et ses participants, avec sur demande le nom du tournoi, l’étape, l’index du groupe, les numéros et les noms utiles à la fiche |
| `POST /tournaments/{id}/steps/{step_id}/matches` | JWT valide, **administrateur** | `{ group_id, round?, bracket?, next_match_id?, best_of?, scheduled_at?, participant_ids? }` (`best_of` : 1, 3 ou 5) | `201` le match `scheduled` ; `400` si le groupe, les participants, le tableau ou le match suivant ne conviennent pas ; `409` si l'étape n'est pas `ongoing` |
| `PATCH /tournaments/{id}/steps/{step_id}/matches/{match_id}` | JWT valide, **administrateur** | `{ round?, bracket?, next_match_id?, best_of?, scheduled_at?, participant_ids? }` (`null` efface) | `200` le match ; `409` s'il est `finished` ou `cancelled`, ou pour `participant_ids` une fois lancé |
| `DELETE /tournaments/{id}/steps/{step_id}/matches/{match_id}` | JWT valide, **administrateur** | — | `204` ; `409` si le match est `finished` |
| `PUT /tournaments/{id}/steps/{step_id}/matches/{match_id}/results` | JWT valide, **administrateur** | `{ results: [{ participant_id, stats, rank?, games_won?, result? }] }` | `200` le match avec les points calculés ; `400` si une statistique est inconnue ou invalide, ou si des parties du match ont déjà été saisies ; `409` si le match est `finished` ou `cancelled` |
| `POST /tournaments/{id}/steps/{step_id}/matches/{match_id}/status` | JWT valide, **administrateur** | `{ status }` (`ongoing`, `finished` ou `cancelled`) | `200` le match, et `step_closed` (`{ step, next_step }`) quand c'était le dernier de l'étape ; `400` si les participants ou les résultats ne conviennent pas (ou, pour `finished`, si des parties du match ont déjà été saisies) ; `409` pour une transition impossible |
| `GET /tournaments/{id}/steps/{step_id}/matches/{match_id}/games` | JWT valide | — | `200` `[{ id, match_id, number, status, attributes, started_at, ended_at, created_at, updated_at, participants: [{ participant_id, stats, points, rank, result }] }]` par numéro |
| `GET .../matches/{match_id}/games/{number}` | JWT valide | — | `200` la partie ; `404` si elle n'existe pas |
| `POST .../matches/{match_id}/games` | JWT valide, **administrateur** | `{ attributes? }` | `201` la partie `ongoing` (numéro suivant, participants du match) ; `400` si les attributs ou les participants ne conviennent pas ; `409` si le match est `finished`/`cancelled`, si la partie précédente n'est pas terminée ou si la série est complète |
| `PUT .../matches/{match_id}/games/{number}/results` | JWT valide, **administrateur** | `{ attributes?, results: [{ participant_id, stats, rank?, result? }] }` | `200` la partie avec les points calculés ; `400` si une statistique, une option ou un attribut est invalide ; `409` si la partie ou le match est terminé |
| `POST .../matches/{match_id}/games/{number}/finish` | JWT valide, **administrateur** | — | `200` `{ game, match, series_finished, step_closed }` : la partie qui décide la série termine le match (manches gagnées `games_won` comptées sur les parties, vainqueur et perdant placés dans les matchs suivants comme pour un match saisi directement) ; `400` si les résultats sont incomplets ; `409` si la partie ou le match est terminé |
| `DELETE .../matches/{match_id}/games/{number}` | JWT valide, **administrateur** | — | `204` ; `409` si la partie est terminée |
| `POST /invitations` | JWT valide ; propriétaire de l'équipe ou de l'équipe de tournoi, **administrateur** pour un tournoi | `{ type, resource_id, recipient_id?, role?, max_uses?, expires_in_hours? }` | `201` l'invitation ; sans `recipient_id`, c'est un lien et `token` et `link` ne sont renvoyés qu'ici ; `409` si une invitation est déjà en attente, si l'invité est déjà membre ou inscrit ou si la ressource est verrouillée |
| `GET /invitations` | JWT valide | `?direction` (`incoming` par défaut ou `outgoing`), `?status`, `?type`, `?limit`, `?offset` | `200` `{ items: [Invitation], total, limit, offset }`, les plus récentes d'abord |
| `GET /invitations/{id}` | JWT valide, invitant, invité ou **administrateur** | — | `200` l'invitation ; `404` pour tout autre compte |
| `GET /invitations/{id}/events` | idem | — | `200` `[{ kind, actor_id, created_at }]` : historique `created`, `accepted`, `declined`, `revoked`, `expired` |
| `POST /invitations/{id}/accept` | JWT valide, **invité** | — | `200` l'invitation `accepted`, adhésion ou inscription créée dans la même transaction ; `409` si elle n'est plus en attente, si la ressource est indisponible, si le compte est déjà membre ou inscrit, si le tournoi est complet ; `410` si elle a expiré |
| `POST /invitations/{id}/decline` | JWT valide, **invité** | — | `200` l'invitation `declined` |
| `POST /invitations/{id}/revoke` | JWT valide, **invitant** ou **administrateur** | — | `200` l'invitation `revoked` ; son lien cesse de fonctionner |
| `GET /invitation-links/{token}` | JWT valide | — | `200` `{ type, resource_name, inviter_username, role, expires_at }` ; `404` uniforme pour un lien inconnu, expiré, révoqué ou épuisé |
| `POST /invitation-links/{token}/accept` | JWT valide | — | `200` `{ invitation_id, type, resource_id, role }` ; `404` comme ci-dessus ; `409` comme `accept` |

| `GET /connectors` | JWT valide, **administrateur** | — | `200` `[{ id, display_name, capabilities }]` : sources configurées (start.gg si `STARTGG_TOKEN`, fichiers JSON si `EXTERNAL_JSON_DIR`) |
| `GET /connectors/{provider}/tournaments` | JWT valide, **administrateur** | `?q=` (2 à 100 caractères) | `200` `[{ provider, external_id, slug, name, url, starts_at, ends_at }]` ; `404` source inconnue ; `503` source indisponible |
| `POST /connectors/resolve` | JWT valide, **administrateur** | `{ url }` | `200` `{ tournament, events: [{ external_id, name, game, url, starts_at, state, entrant_count }], already_imported }` ; `400` URL non reconnue ; `404` tournoi introuvable chez la source ; `503` |
| `POST /external-tournaments` | JWT valide, **administrateur** | `{ url, event_ids, game_id, name? }` ; `?background=true` facultatif | Par défaut : `201` avec le premier instantané, ou annulation complète en cas d'échec. En arrière-plan : `202` avec une source durable et l'identifiant du tournoi local, sans attendre l'instantané ; relire `/tournaments/{id}/source?details=true` jusqu'à `last_success_at` (`stale` signale un échec, gardé pour reprise automatique ou manuelle). `400` entrée invalide ; `409` source ou nom en double ; `503` source indisponible à la validation. |
| `GET /external-tournaments` | JWT valide, **administrateur** | — | `200` état de synchronisation de chaque tournoi externe (sans instantané) |
| `GET /external-tournaments/{id}` | JWT valide, **administrateur** | — | `200` `{ id, provider, external_id, name, url, tournament_id, event_ids, state, capabilities, last_attempt_at, last_success_at, next_sync_at, last_error, consecutive_failures, stale, snapshot }` |
| `POST /external-tournaments/{id}/sync` | JWT valide, **administrateur** | — | `200` l'état après synchronisation (`stale: true` et `last_error` si la source a échoué : l'instantané précédent reste servi) ; `409` `sync_in_progress` |
| `DELETE /external-tournaments/{id}` | JWT valide, **administrateur** | — | `204` : la source, ses événements et le tournoi local |
| `GET /tournaments/{id}/source` | JWT valide | `?details=true` (facultatif) | `200` avec `id`, `provider`, `provider_name`, `url`, `last_success_at`, `stale`, `capabilities` et `snapshot`. En mode détaillé, `snapshot` contient les données de compétition et `match_routes` associe les épreuves et matchs externes aux `step_id` et `match_id` locaux. Sinon, `snapshot` vaut `null`. Les diagnostics de synchronisation sont réservés aux administrateurs. `404` pour un tournoi local. |
| `GET /tournaments/{id}/matches/{match_id}/prediction` | JWT valide | — | `200` mon pronostic et `locked` ; `404` si je n'en ai pas ou si le match n'est pas de ce tournoi |
| `PUT /tournaments/{id}/matches/{match_id}/prediction` | JWT valide | `{ winner_id, score? }` (duel) ou `{ ranking }` (FFA, inscrits dans l’ordre pronostiqué). Le `score` facultatif des BO3/BO5 contient `winner_games` et `loser_games`. | `200` le pronostic (issue `pending`), `400` choix ou score invalide, `409 prediction_locked` |
| `DELETE /tournaments/{id}/matches/{match_id}/prediction` | JWT valide | — | `204` ; `404` sans pronostic ; `409` `prediction_locked` |
| `GET /tournaments/{id}/matches/{match_id}/predictions` | JWT valide | — | `200` `{ locked, count, score_wins_required, mode, winner_points, exact_score_bonus, locks_at, distribution, predictions }`. Les choix des autres restent masqués avant la fermeture. Les points affichés tiennent compte du coefficient effectif de la ronde. |
| `GET /tournaments/{id}/bracket-predictions` | JWT valide | — | `200` `[{ step_id, step_position, locked, locks_at, picked, total, rounds: [{ bracket, round, points }] }]` |
| `GET /tournaments/{id}/steps/{step_id}/bracket-prediction` | JWT valide | — | `200` `{ step_id, step_position, locked, locks_at, matches }`. Par match : `id`, `round`, `number`, `bracket`, `slots`, `conditional`, `points`, `winner_id`, `outcome`, `awarded_points`. `404` si le tableau est indisponible. |
| `PUT /tournaments/{id}/steps/{step_id}/bracket-prediction` | JWT valide | `{ picks: [{ match_id, winner_id }] }`, un choix par match compétitif | `200` tableau enregistré en une fois, `400` choix incomplets ou incohérents, `409 prediction_locked` à la fermeture |
| `GET /predictions` | JWT valide | `?tournament_id`, `?include_context=true` | `200` mes pronostics, du plus récent au plus ancien. L’option `include_context` ajoute le nom du tournoi, les noms des participants choisis, le verrou et les données de navigation. |
| `GET /tournaments/{id}/leaderboard` | JWT valide | `?limit` (1 à 100, 50), `?offset` | `200` `[{ rank, user_id, username, points, correct, resolved }]` : spectateurs du tournoi par points |
| `GET /leaderboard` | JWT valide | `?limit`, `?offset` | `200` classement général, tous tournois confondus |
| `GET /tournaments/{id}/prediction-config` | JWT valide | — | `200` `[{ step_id, configured, mode, winner_points, exact_score_bonus, round_weights, locks_at, phase_locks_at }]` : le défaut du tournoi (`step_id` nul), puis chaque étape avec sa valeur effective |
| `PUT /tournaments/{id}/prediction-config` | JWT valide, **administrateur** | `{ mode, winner_points?, exact_score_bonus?, round_weights? }` | `200` ; `400` valeurs invalides ; `409` `pickem_locked` si le tournoi est terminé ou annulé |
| `PUT /tournaments/{id}/steps/{step_id}/prediction-config` | JWT valide, **administrateur** | idem, plus `locks_at?` (futur) | `200` ; `409` `pickem_locked` une fois l'étape commencée |
| `DELETE /tournaments/{id}/steps/{step_id}/prediction-config` | JWT valide, **administrateur** | — | `204` ; l'étape reprend le défaut du tournoi |
| `GET /tournaments/{id}/pickem` | JWT valide | — | `200` `[{ …question, locked, upcoming, expected, my_answer, correct_participant_ids, status, cancellation_reason, correct_answer, options, stat_label, supported }]`. `status` vaut `pending` (donnée pas encore arrivée), `resolved` ou `cancelled` (donnée définitivement absente, motif dans `cancellation_reason` : `tournament_cancelled`, `subject_removed`, `data_unavailable`). `correct_answer` contient `participant_ids`, `choices` ou `value` selon le type. Les réponses enregistrées de type nombre et booléen portent leur `value`, y compris `0` et `false`. Les bonnes réponses apparaissent après verrouillage et résolution. |
| `GET /tournaments/{id}/pickem/templates` | JWT valide, **administrateur** | — | `200` `[{ kind, default_points, available, reason, steps, param_options, max_size }]` : modèles résolubles avec les données du tournoi. `param_options` liste les valeurs permises des `params` (`{ param, key, label }`) ; `max_size` borne un `ranking`. |
| `POST /tournaments/{id}/pickem/questions` | JWT valide, **administrateur** | `{ kind, params?, points?, opens_at?, locks_at? }` | `201` la question ; `400` modèle indisponible, `params` ou `locks_at` invalides. `params` par modèle : voir `docs/pickem.md`. |
| `PATCH /tournaments/{id}/pickem/questions/{question_id}` | JWT valide, **administrateur** | `{ points?, locks_at? }` | `200` ; `409` `pickem_locked` |
| `DELETE /tournaments/{id}/pickem/questions/{question_id}` | JWT valide, **administrateur** | — | `204` la question et ses réponses ; `409` `pickem_locked` |
| `PUT /tournaments/{id}/pickem/questions/{question_id}/answer` | JWT valide | `{ participant_id }`, `{ participant_ids }` (`step_qualifiers`, `ranking` dans l'ordre), `{ choice }` (`most_picked`), `{ count }` (`total`, zéro permis) ou `{ yes }` (`yes_no`) | `200` ma réponse (issue `pending`) ; `400` si les inscrits ne conviennent pas ; `409` `pickem_locked` |
| toute autre route | JWT valide | — | — |

L'authentification se fait par `Authorization: Bearer <access_token>`.

### Réponse de `/register`, `/login` et `/refresh`

```json
{
  "access_token": "<JWT>",
  "refresh_token": "<64 caractères hexadécimaux>",
  "token_type": "Bearer",
  "expires_in": 900
}
```

Le jeton d'accès est un JWT HS256 dont les claims sont `sub` (id du compte), `username`, `role` (`user`, `admin` ou `watcher`), `iat`, `exp` et `auth_time` (instant de la dernière authentification complète, conservé par `/refresh`).

Si la double authentification est active, `/login` et `/auth/google/callback` répondent à la place :

```json
{ "mfa_required": true, "mfa_token": "<64 caractères hexadécimaux>", "expires_in": 300 }
```

et les jetons s'obtiennent avec `POST /login/2fa`.

### Connexion Google et double authentification

Décisions : [ADR-011](adr/011-connexion-google-et-double-authentification.md).

- **Google :** le front appelle `/auth/google/authorize`, redirige vers `authorization_url`, puis renvoie `code` et `state` à `/auth/google/callback`. Le mobile reçoit le retour sur `GOOGLE_REDIRECT_URI`. Le web utilise `?client=web` pour recevoir le retour sur `GOOGLE_WEB_REDIRECT_URI` quand cette URL est configurée. Le `state` est valable 10 minutes et une seule fois. Une identité Google inconnue crée un compte (adresse vérifiée par Google, nom d'utilisateur déduit de l'adresse, mot de passe aléatoire inutilisable : `/forgot-password` permet d'en choisir un). Si l'adresse appartient déjà à un compte, la réponse est `409 account_exists` : rien n'est fusionné, l'utilisateur se connecte puis lie Google avec `/account/google/authorize` et `/account/google/link`.
- **Changements de sécurité :** une session valide suffit, sans limite d'ancienneté. Avec la double authentification, lier, délier, désactiver ou régénérer les codes exige aussi un second facteur valide (`second_factor` ou `code`).
- **Déliaison :** refusée (`409 last_login_method`) si le compte n'a pas de mot de passe choisi ; révoque les jetons de rafraîchissement.
- **TOTP :** `/2fa/setup` renvoie un secret (base32) et une URI `otpauth://` à afficher en QR code ; la double authentification n'est active qu'après `/2fa/enable` avec un code valide, qui renvoie dix codes de récupération (affichés une seule fois, usage unique). `/2fa/disable` révoque les jetons de rafraîchissement.
- **Limites :** défi de 5 minutes et 5 essais ; 10 codes par compte par quart d'heure ; 30 demandes Google par client et par étape (autorisation, retour, et pour la liaison d'un compte autorisation et liaison, aussi limitées par compte) par quart d'heure (`429 too_many_attempts`). Le client est l'adresse de la connexion, sauf derrière un proxy de confiance (`TRUSTED_PROXIES`, adresses ou réseaux CIDR) : c'est alors la première adresse non fiable de `X-Forwarded-For` en partant de la droite ; un code TOTP ne sert qu'une fois.

### Règles

- **Inscription :** nom de 3 à 32 caractères (lettres, chiffres, `_`, `.`, `-`), unique sans tenir compte de la casse ; mot de passe de 8 à 128 caractères. Le compte créé a le rôle `user`.
- **`/refresh`** : le jeton de rafraîchissement est à usage unique (il est remplacé à chaque appel) et doit appartenir au compte du JWT. Le rôle est relu en base.
- **`/logout`** : révoque le jeton de rafraîchissement, s'il appartient au compte du JWT. Idempotent : `204` même si le jeton est inconnu, déjà révoqué ou d'un autre compte (dans ce dernier cas il n'est pas révoqué). Le jeton d'accès reste valable jusqu'à son expiration.

- **Mot de passe oublié :** l'adresse e-mail est facultative, unique sans tenir compte de la casse, et stockée en minuscules ; elle se renseigne à l'inscription ou avec `PATCH /me/update`. `/forgot-password` envoie par Resend un lien `<PUBLIC_URL>/reset-password?token=<jeton>` et répond `204` que l'adresse corresponde à un compte ou non (pas d'énumération des comptes ; seule une adresse mal formée donne `400`). Le jeton (256 bits d'aléa, empreinte SHA-256 en base) est à usage unique et valable 15 minutes ; une nouvelle demande invalide les précédentes. `/reset-password` change le mot de passe (mêmes règles qu'à l'inscription) et révoque tous les jetons de rafraîchissement du compte ; un jeton inconnu, expiré ou déjà utilisé donne `400 invalid_reset_token`. Une panne de Resend est journalisée sans changer la réponse.

- **Jeux :** nom de 1 à 64 caractères (espaces autour retirés), unique sans tenir compte de la casse ; description de 2000 caractères au maximum ; 10 images au maximum, gérées via `/pictures/games/{id}`.

### Import et export des jeux

Un seul format pour les deux sens : un fichier exporté se réimporte sans perte.

- **JSON :** `{ "version": 1, "games": [{ "name", "description", "images": [], "stats": [] }] }` ; `description`, `images` et `stats` sont facultatifs à l'import, les autres clés sont refusées.
- **CSV :** en-tête `name,description,images,stats` ; `images` reste vide ; `stats` contient le tableau JSON des statistiques (vide accepté).
- **Import :** un jeu dont le nom (sans tenir compte de la casse) existe déjà met à jour ce jeu, sinon il est créé. Le fichier est validé en entier (mêmes règles que `POST /games`, noms distincts dans le fichier) avant toute écriture, puis les jeux sont écrits en une transaction ; un fichier invalide renvoie `400` avec `errors.file` (dix problèmes au plus).
- **Statistiques :** ce niveau les traite comme des valeurs opaques. Leur validation, leur export et leur import sont délégués au trait `game_io::GameStats`, branché par défaut sur `stat_io::StoreStats` (`AppState::with_stats` permet d'en changer). Chaque jeu embarque `[{ "name", "key", "type", "scope"?, "options"? }]` (`scope` absent = `participant`, `options` : `[{ "key", "label" }]`) ; importer un jeu crée ou met à jour (par clé) ces statistiques et **remplace** celles qui lui sont liées.

### Import et export des statistiques

Même principe, portée `stat` et `stat - game` uniquement.

- **JSON :** `{ "version": 1, "stats": [{ "name", "key", "type", "scope", "games": [], "options": { "<jeu>": [{ "key", "label" }] } }] }` ; `games` liste les noms des jeux liés, `scope` (`participant` par défaut) et `options` (options d'une statistique `select`, par jeu lié) sont facultatifs à l'import, les autres clés sont refusées. Le CSV ajoute les colonnes `scope` et `options` (l'ancien en-tête `name,key,type,games` reste accepté).
- **CSV :** en-tête `name,key,type,games` ; `games` contient le tableau JSON des noms de jeux (vide accepté).
- **Import :** une statistique dont la clé existe déjà met à jour cette statistique (nom, type) et **remplace** ses jeux liés, sinon elle est créée. Le fichier est validé en entier avant toute écriture (mêmes règles que `POST /stats`, clés distinctes, jeux existants et distincts, et comme pour `PATCH /stats/{id}` une statistique numérique ne devient pas `select`/`mvp` ni l'inverse — règle appliquée aussi aux statistiques embarquées dans l'import des jeux) ; un fichier invalide renvoie `400` avec `errors.file` (dix problèmes au plus).

- **Équipes :** nom de 1 à 64 caractères, unique par jeu sans tenir compte de la casse ; tag de 1 à 8 caractères ; photo gérée via `/pictures/teams/{id}`. Seul le **propriétaire** (l'appelant de `POST /teams`) modifie ou supprime l'équipe et gère ses membres, les administrateurs n'ont pas ce droit. Le propriétaire est membre `owner` : son rôle est fixe, il ne peut pas être retiré et `owner` n'est pas attribuable.
- **Équipes de tournoi :** créées de zéro ou par **copie** d'une équipe globale (nom, tag, photo, propriétaire et membres actifs, éventuellement restreints par `member_ids`, qui doivent être membres actifs). La copie est indépendante : aucune modification ne se propage de l'une à l'autre, et supprimer l'équipe globale garde la copie (`team_id` devient `null`). Une équipe globale s'inscrit une seule fois par tournoi, un joueur n'est que dans une équipe par tournoi. Le tournoi doit exister et être en `draft` ou `registration`, et l'équipe globale copiée doit être du jeu du tournoi.

### Tournois

- **Champs :** `name` de 1 à 128 caractères, unique par jeu sans tenir compte de la casse ; `start_date`, `end_date`, `registration_open_at` et `registration_close_at` en RFC 3339 UTC (`2026-11-14T18:00:00Z`), la fin ne précède pas le début ni la clôture l'ouverture ; `max_participants` de 1 à 10 000 ; `participant_type` vaut `solo` ou `team` et ne se change pas ; `team_size` (1 à 100) est renseigné si et seulement si le tournoi est `team` ; `team_scoring_mode` vaut `none` (défaut), `sum`, `best` ou `top_n`, et `team_scoring_n` (1 à 100) est renseigné si et seulement si le mode est `top_n`.
- **Statuts :** `draft` → `registration` → `ongoing` → `finished`, et `draft`, `registration` ou `ongoing` → `cancelled`. Le passage en `ongoing` exige au moins deux inscrits actifs (ni `withdrawn` ni `disqualified`) et, pour un tournoi par équipes, exactement `team_size` titulaires (propriétaire et membres, remplaçants exclus) dans chaque équipe inscrite ; s'il a des étapes, leur chaînage doit être valide (voir *Étapes*).
- **Barème :** une règle par statistique, qui doit être liée au jeu du tournoi. `linear` : points = valeur × `coefficient` ; `table` : `points_table` associe une valeur à des points (`{"1": 8, "2": 7}`). Le barème est modifiable en `draft` et `registration` seulement. Dès qu'un tournoi est `ongoing`, ses statistiques ne peuvent plus être supprimées ni déliées du jeu (`409 stat_in_use`).
- **Inscriptions :** seulement au statut `registration` et dans la fenêtre d'inscription, si elle est définie. En **solo**, l'appelant s'inscrit lui-même (un administrateur peut désigner `user_id`), seul ou pour une équipe du tournoi dont il est membre (`tournament_team_id`) : les joueurs d'une même équipe s'affrontent mais marquent pour elle. Dans un tournoi **par équipes**, le propriétaire (ou un administrateur) inscrit son équipe (`tournament_team_id` seul), qui doit compter exactement `team_size` titulaires. Un joueur ou une équipe ne s'inscrit qu'une fois ; un inscrit `withdrawn` libère sa place mais garde sa ligne. Le check-in n'est possible qu'au statut `registration`.
- **Classements :** les points d'un inscrit sont la somme de ses points dans les étapes du tournoi (renseignés par la fin des matchs, voir *Matchs*) : tant qu'aucun match n'est terminé, tous les inscrits sont à 0. Les ex æquo partagent le même rang (1, 2, 2, 4) et les inscrits `withdrawn` ou `disqualified` n'y figurent pas. `ranking` classe les joueurs d'un tournoi solo (vide pour un tournoi par équipes) : le gagnant est le rang 1. `team-ranking` classe les équipes : dans un tournoi par équipes, chaque équipe marque ses propres points ; en solo, les points des joueurs d'une même équipe sont agrégés selon `team_scoring_mode` (`sum`, `best`, `top_n` des `team_scoring_n` meilleurs), et le classement est vide avec `none`.

### Étapes

- **Réglages :** `position` de 1 à 100, unique par tournoi ; `format` vaut `pool`, `swiss`, `single_elim` ou `double_elim`, et `match_type` `duel` ou `ffa` (TFT = `pool` + `ffa` + `advance_per_group = group_size / 2`) ; `group_count` de 1 à 1 000 (un seul pour `swiss` et l'élimination, qui classent globalement), `group_size` de 2 à 10 000, `matches_per_group` de 1 à 1 000 (1 par défaut), `advance_per_group` de 1 à `group_size` ; `tiebreak` liste jusqu'à 8 critères distincts en minuscules, chiffres et underscores. Les réglages ne se modifient plus dès que le tournoi est `ongoing` (`409 tournament_locked`).
- **Chaînage :** vérifié au passage du tournoi en `ongoing`, pour un tournoi qui a des étapes. Les positions se suivent à partir de 1 ; l'étape 1 accueille `max_participants` (`group_count × group_size`) ; l'étape n accueille les qualifiés de l'étape n−1 (`group_count × advance_per_group`) ; la dernière étape ne qualifie qu'un participant.
- **Lancement :** le tournoi est `ongoing`, les étapes précédentes sont `finished`. L'étape 1 réunit les inscrits actifs, les suivantes les qualifiés de l'étape précédente. Les têtes de série suivent `rules.seeding` et les groupes se remplissent en serpentin (voir *Génération, têtes de série et progression*), sans règle sur les équipesil en faut au moins 2 par groupe et au plus `group_count × group_size`. L'étape passe `ongoing`.
- **Clôture :** chaque groupe est classé aux points puis aux critères `tiebreak` (à égalité, l'ordre d'inscription départage), les `advance_per_group` premiers passent `qualified`, les autres `eliminated`, et l'étape suivante s'ouvre toute seule si elle est `pending`, pas en seeding `manual` et si le nombre de qualifiés lui convient (placés selon `rules.qualification`) ; sinon elle se lance à la main. Le tournoi reste `ongoing` : il se termine par `POST /tournaments/{id}/status`.
### Génération, têtes de série et progression

La logique de génération, d'appariement et de départage est centralisée côté serveur (crate `domain` pour le calcul pur, modules `generation` et `standing` de l'API) ; le client n'a rien à calculer.

- **Réglages (`rules`) :** `{ seeding, qualification, best_of, best_of_by_round, scoring }`, tous facultatifs. `seeding` : `random` (défaut), `manual` (le lancement exige `seed_order`, la liste de tous les participants par tête de série) ou `ranking` (ordre de qualification de l'étape précédente, ou points du tournoi s'ils départagent les inscrits, refusé sinon). `qualification` place les qualifiés dans l'étape suivante : `random` (défaut), `rank` (par rang dans le groupe puis points) ou `group_rank` (par rang puis groupe : A1, B1, A2, B2…) ; sans effet si l'étape suivante est en seeding `manual`, qui reste à lancer à la main. `best_of` (1, 3 ou 5) est la série par défaut, `best_of_by_round` (`{"3": 5}`) celle d'une ronde ; les séries ne concernent que les duels. `scoring` (`{ win, draw, loss, placement: [...] }`) est le barème de l'étape.
- **Têtes de série :** fixées au lancement (`step_participant.seed`, visibles dans le classement) ; les groupes d'une poule se remplissent en serpentin (1, 2… n, n… 2, 1) pour équilibrer leur force.
- **Formats compatibles :** `pool` en `duel` (round-robin complet, `matches_per_group` aller-retour) ou en `ffa` (`matches_per_group` manches réunissant tout le groupe) ; `swiss`, `single_elim` et `double_elim` en `duel` seulement.
- **Élimination simple :** tableau complet ; si le nombre de participants n'est pas une puissance de 2, les meilleures têtes de série passent le premier tour (bye) et sont placées directement au tour suivant. Le vainqueur est placé dans `next_match_id`, à l'emplacement `next_slot`.
- **Double élimination :** tableau des vainqueurs, des perdants, grande finale et manche de « reset » (toujours créée). Le perdant d'un match des vainqueurs descend dans `loser_next_match_id` (`loser_next_slot`). Si le vainqueur du tableau des perdants gagne la grande finale, les deux finalistes jouent le reset ; sinon le reset est `cancelled` et l'étape se clôture.
- **Suisse :** une ronde à la fois d'après le classement (points puis départages) : on joue dans son groupe de points, sans revanche tant que c'est possible. Un nombre impair donne un bye (match `finished`, victoire, points de `scoring.win` s'il existe) au dernier du classement qui n'en a pas encore eu. La ronde suivante se génère seule quand la ronde en cours se termine ; si aucun appariement sans revanche n'existe, l'étape attend `POST .../rounds` avec `allow_rematches`. L'étape ne se clôture qu'après sa dernière ronde.
- **Séries (BO) :** `round` est la ronde de compétition, `best_of` la série du match, `games_won` les manches gagnées par chaque participant (en attendant les résultats par manche détaillés). Pour terminer un duel au meilleur de 3 ou 5, chaque participant déclare `games_won` : le vainqueur atteint la majorité (2 ou 3), l'autre reste en dessous ; ce score remplace le classement déduit des points, et suffit à terminer le match (ni statistiques ni rang requis).
- **Barème d'étape :** s'il existe, il **remplace** les points issus des statistiques pour les matchs de cette étape (jamais additionnés : pas de double comptage dans l'étape ni dans le classement du tournoi). Un duel vaut `win`, `draw` ou `loss` ; un `ffa` vaut `placement[rang - 1]` (0 au-delà de la liste).
- **Départages :** après les points, les critères `tiebreak` de l'étape s'appliquent dans l'ordre : `head_to_head` (mini-classement entre les ex æquo), `game_differential` (manches gagnées moins perdues, ou victoires moins défaites sans manches) et `buchholz` (somme des points des adversaires), puis l'ordre d'inscription. Les autres clés sont ignorées. Le même calcul sert au classement en direct, au classement définitif de la clôture et à la qualification. En élimination, le classement vient du tableau : vainqueur de la dernière manche, son adversaire, puis tour d'élimination (le plus tardif d'abord ; un joueur encore en lice passe avant les éliminés), puis nombre de victoires, et enfin les critères de départage.
- **Atomicité :** une génération (ou une ronde) se fait en une transaction qui verrouille l'étape ; un index d'unicité (`groupe, tableau, ronde, rang`) la protège aussi des appels concurrents. Une étape qui a déjà des matchs (générés ou créés à la main) n'est jamais régénérée, et un match terminé n'est jamais écrasé.

### Agenda des matchs

`GET /agenda` renvoie les matchs des tournois accessibles au compte, y compris les tournois importés. Chaque entrée contient les identifiants nécessaires pour ouvrir le match, le nom du tournoi et du jeu, le format et la position de l’étape, les participants et leurs résultats.

Le nom d’une équipe est toujours celui de son inscription. La source de `participants[].image_url` dépend de la vue. L’accueil et l’agenda transversal (sans `tournament_id`) utilisent le logo actuel de l’annuaire pour toute équipe encore liée à une équipe globale. Retirer le logo de l’annuaire l’efface donc de ces cartes. Dans l’agenda d’un tournoi (`tournament_id` renseigné), l’image est celle enregistrée dans sa copie, y compris si son propriétaire l’a personnalisée ou retirée. Une équipe créée dans le tournoi ou dont l’équipe globale a été supprimée utilise son logo local dans les deux vues. Un joueur solo utilise son avatar public. Un participant de source externe sans image renvoie `null`.

Chaque match expose `predictable`, calculé avec la même règle que le filtre, et `current_game_number`, numéro de la manche effectivement en cours. Ce numéro vaut `null` entre deux manches et pour les sources dépourvues de détail par manche.

Les filtres `game_id`, `tournament_id` et `status` se combinent. `mine=true` conserve les matchs disputés par le joueur ou par son équipe inscrite. `predictable=true` conserve les matchs dont au moins deux participants sont connus et dont le pronostic reste ouvert selon l’horloge du serveur.

La plage UTC commence à `from` inclus et se termine à `until` exclu. L’agenda utilise l’heure prévue, puis l’heure de début effective lorsqu’aucune heure n’était prévue. Sans borne de date, les matchs sans horaire apparaissent en dernier. Pour continuer, reprendre le `next_cursor` de la réponse dans le paramètre `cursor` avec les mêmes filtres. Un curseur nul indique la fin. La taille de page `limit` est comprise entre 1 et 100 et vaut 30 par défaut.

### Matchs

Un match appartient toujours à une étape, donc à un tournoi : il n'existe pas de match hors tournoi (`match.step_id` est obligatoire en base). Les matchs se jouent dans les groupes d'une étape `ongoing` (leurs groupes n'existent qu'à son lancement) ; la consultation est ouverte à tout compte, le reste est réservé aux administrateurs. Les matchs se génèrent par `POST .../generate` (voir *Génération, têtes de série et progression*) ou un administrateur les crée à la main.

- **Participants :** inscrits du groupe du match, distincts. Un `duel` oppose exactement 2 participants, un `ffa` de 2 à `group_size` ; ce nombre est exigé pour lancer ou terminer le match. Un match d'élimination peut être créé vide et se remplit par la propagation du vainqueur.
- **Élimination :** `next_match_id` désigne le match de la même étape où va le vainqueur (formats `single_elim` et `double_elim`, sans boucle) ; `bracket` (`winners`, `losers`, `grand_final`) ne se précise qu'en `double_elim`.
- **Statistiques :** `stats` est un objet dont les clés sont les statistiques liées au jeu du tournoi (`stat.key`) et les valeurs des nombres (0 à 100 pour un pourcentage) ; une statistique `select` de portée `participant` (ex. le personnage) porte la clé d'une option du jeu et ne compte jamais dans le barème. Pour une équipe, `{ "total": {...}, "players": { "<user_id>": {...} } }` détaille chaque joueur et le barème porte sur `total`.
- **Points :** somme, pour chaque règle du barème du tournoi dont la statistique est renseignée, des points qu'elle rapporte ; une statistique sans règle ne rapporte rien. `PUT .../results` les calcule et remplace le résultat de chaque participant listé.
- **Cycle de vie :** `scheduled` → `ongoing` → `finished`, `cancelled` tant que le match n'est pas terminé, et `scheduled` → `finished` directement. Pour terminer un match, chaque participant a des statistiques ou un rang. Sans aucun rang, ils sont déduits des points (les ex æquo le partagent) ; sans `result`, la première place vaut `win` (`draw` si elle est partagée), les autres `loss`.
- **Fin d'un match :** les points du match s'ajoutent aux points de chaque participant dans l'étape (seuls les matchs `finished` comptent), et, s'il a un `next_match_id`, le vainqueur y est ajouté (à `next_slot`), le perdant allant dans `loser_next_match_id` en double élimination. Le match a alors un seul `win`, le match suivant est `scheduled` et pas complet (`409` sinon). Tout se fait en une opération.
- **Clôture automatique :** quand chaque groupe a au moins un match `finished` et qu'il n'en reste aucun à jouer (les `cancelled` ne comptent pas), l'étape est clôturée comme par `POST .../close` et la réponse porte `step_closed`. Si cette clôture échoue, le match reste terminé et l'étape se clôture à la main.
- **Verrouillage :** un match `finished` ne se modifie ni ne se supprime ; aucune écriture n'est possible une fois l'étape `finished`.

### Statistiques à choix, MVP et parties

- **Types et portées :** une statistique est `flat` ou `percent` (numérique, de portée `participant`, seule à entrer dans un barème : une règle de barème sur un `select` ou un `mvp` est refusée), `select` (choix parmi les options du jeu, de portée `participant` pour un choix du joueur comme son personnage, ou `match` pour un attribut de la partie comme la carte) ou `mvp` (toujours de portée `match`). Une statistique numérique ne devient pas `select`/`mvp`, ni l'inverse.
- **Options :** propres à chaque jeu (table `stat_option`, clé `key` stable en slug, `label` affiché, ordre conservé) ; délier la statistique du jeu retire ses options. Les résultats déjà saisis gardent leur clé ; une clé retirée n'est plus acceptée pour de nouveaux résultats.
- **Séries :** `match.best_of` vaut 1 (par défaut), 3 ou 5 ; `round` reste la ronde du tournoi, jamais le numéro de partie. Une partie (`match_game`) a un numéro séquentiel à partir de 1, un statut (`ongoing` puis `finished`), des `attributes` (statistiques de portée `match` : option pour un `select`, participant ou joueur pour un `mvp`) et, par participant, `stats`, `points`, `rank` et `result` dans la même structure que `match_participant` (`total`/`players` pour une équipe). Une seule partie est ouverte à la fois, jamais plus de `best_of`.
- **MVP :** une valeur d'identifiant qui désigne un participant du match (`participant_id`) ou un joueur détaillé dans `players` des statistiques de la partie, à condition qu'il soit membre de l'équipe de tournoi de ce participant.
- **Résultat du match :** un match avec `best_of` > 1 ou au moins une partie ne se saisit plus directement (`PUT .../results` et `status: finished` renvoient `400`). Terminer une partie (`POST .../finish`) déduit ses rangs et résultats comme pour un match (un `result` fourni doit correspondre au rang : premier `win`, ou `draw` si la première place est partagée, `loss` sinon ; sinon `400`) ; dès qu'un participant a gagné la majorité des parties (2 en BO3, 3 en BO5), ou que toutes les parties sont jouées, le match se termine tout seul avec : statistiques numériques cumulées (moyenne pour un pourcentage), points cumulés, rang d'après les parties gagnées (`win`, `loss` ou `draw` en cas d'égalité). Les mécanismes existants s'appliquent ensuite en une seule opération avec la dernière partie : points de l'étape, vainqueur placé dans le match suivant, clôture automatique de l'étape. Une partie terminée ne change plus ni ne se supprime.
- **Compatibilité :** les matchs existants ont `best_of` = 1 et aucune partie ; ils gardent leurs résultats saisis directement dans `match_participant` et le même parcours (aucune donnée n'est réécrite par la migration `0018-match-games`).

### Import et export des matchs

Les matchs (`match` et `match_participant`, `stats` JSON compris) s'exportent et s'importent dans le tableau `matches` de leur étape, donc dans le fichier des tournois (`GET /tournaments/export`, `POST /tournaments/import`, JSON ou CSV), avec le même format dans les deux sens. Le niveau des étapes traite `matches` comme une valeur opaque et délègue à `match_io`.

- **Match :** `{ group, round, number, bracket, best_of, next, next_slot, loser_next, loser_next_slot, scheduled_at, started_at, ended_at, status, participants: [{ user | team, stats, points, rank, result, slot, games_won }], games: [{ status, attributes, started_at, ended_at, participants: [...] }] }`, toutes les clés étant facultatives (`status` vaut `scheduled`, `best_of` vaut 1, `stats` vaut `{}`). `group` est le rang du groupe dans l'étape, `next` et `loser_next` le rang (à partir de 0) du match du vainqueur et du perdant dans le tableau `matches` de la même étape, `slot` l'emplacement (1 ou 2) dans le match, et un participant désigne un inscrit comme dans les étapes : `user` ou `team`.
- **Validation :** avant toute écriture, les règles de l'API s'appliquent. L'étape n'est pas `pending` ; le groupe existe ; les participants sont distincts et du groupe du match ; `bracket` seulement en `double_elim` et `next` seulement en élimination, vers un autre match et sans boucle ; `round` de 1 à 1000, `number` à partir de 1, `best_of` valant 1, 3 ou 5, les emplacements 1 ou 2 ; un match `finished` d'un seul participant qui gagne est un bye ; une série terminée a ses parties, ou les `games_won` de chaque participant ; un match ne peut être `ongoing` ou `finished` avant la fin des matchs qui le précèdent (`next`), un match d'élimination terminé a un seul vainqueur, qui doit figurer dans le match suivant s'il est lancé ou y tenir ; horodatages RFC 3339 en UTC, `ended_at` après `started_at`, un match `scheduled` sans début ni fin et un match `ongoing` sans fin ; un `duel` compte au plus 2 participants et exactement 2 s'il est `ongoing` ou `finished`, un `ffa` de 2 à `group_size` dans ce cas ; les clés de `stats` sont des statistiques liées au jeu, de valeur numérique ; les rangs vont de 1 au nombre de participants ; un match `finished` donne à chaque participant des statistiques ou un rang, les rangs étant donnés à tous ou à aucun, et un `result` fourni correspond au rang.
- **Import :** remplace tous les matchs de l'étape, une fois l'étape reconstituée. Les résultats sont **traités comme par l'API** (`matches::settle`, `points_of` et le barème de l'étape) et non restaurés : dès qu'un participant a des `stats`, ses `points` sont recalculés d'après le barème du tournoi (ceux du fichier sont ignorés et un avertissement signale l'écart) ; sans `stats`, les `points` du fichier servent de repli. Les parties suivent la même règle ; un match `finished` qui a des parties terminées reçoit, comme à la fin d'une série par l'API, la somme de leurs points et ses parties gagnées (`games_won`), et une série sans rang se classe aux parties gagnées. Les `rank` et `result` absents d'un match `finished` sont déduits, puis le barème de l'étape (`rules.scoring`), s'il existe, remplace les points. En élimination, le vainqueur d'un match terminé est placé une seule fois dans le match suivant (`next`, à l'emplacement `next_slot`) s'il n'y est pas déjà. Des matchs qui ont un historique d'audit ne sont jamais remplacés : la correction de résultat est la voie prévue. Un fichier exporté par l'API se réimporte sans perte (hors horodatages de création).
- **Parties :** `best_of` (1 s'il est absent) et `games` (dans l'ordre, la n-ième est la partie n° n) sont facultatifs : un fichier antérieur aux parties s'importe tel quel. Validation : au plus `best_of` parties, seule la dernière peut être `ongoing`, pas de partie `ongoing` dans un match `finished` ni de partie dans un match `scheduled`, un match `finished` en BO3/BO5 a ses parties ; les participants d'une partie sont ceux du match, et une partie `finished` les réunit tous ; les parties terminées décident la série d'un match `finished` (majorité des parties ou série complète), pas celle d'un match encore `ongoing`, et le `result` de chaque participant d'un match `finished` est celui que donnent ses parties gagnées ; `stats` suit les options du jeu ; `attributes` ne porte que des statistiques de portée `match`. Un MVP désignant un participant du match s'écrit `{ "user": "<nom>" }` ou `{ "team": <rang> }` (pas d'identifiant, qui ne survit pas à un autre environnement) ; un joueur d'une équipe garde son identifiant et doit être propriétaire ou membre de cette équipe dans `teams`.

### Import et export des équipes

Les équipes de tournoi sont hors périmètre : seuls `teams` et `team_member` sont exportés. Un fichier exporté se réimporte sans perte (l'export d'une base réimportée est identique). Un jeu est désigné par son nom et un compte par son nom d'utilisateur.

- **JSON :** `{ "version": 1, "teams": [{ "game", "name", "tag", "picture_url", "owner", "members": [{ "username", "role", "joined_at", "left_at" }] }] }` ; `tag`, `picture_url`, `joined_at` et `left_at` sont facultatifs à l'import, les autres clés sont refusées.
- **CSV :** en-tête `game,name,tag,picture_url,owner,members` ; `members` contient le tableau JSON des membres.
- **Membres :** le tableau décrit l'état complet de l'équipe, anciens membres compris (`left_at` renseigné). Le propriétaire y figure comme unique membre `owner` actif ; un compte n'est membre actif qu'une fois. Les horodatages sont en RFC 3339 UTC (`2026-10-26T14:03:09Z`, six décimales au plus) ; `joined_at` vaut l'instant de l'import s'il est absent, et `left_at` exige `joined_at`.
- **Import :** une équipe dont le jeu et le nom (sans tenir compte de la casse) existent déjà met à jour cette équipe (tag, photo, propriétaire) et **remplace** ses membres, sinon elle est créée. Les jeux et les comptes doivent exister. Le fichier est validé en entier avant toute écriture (mêmes règles que `POST /teams`, équipes distinctes) ; un fichier invalide renvoie `400` avec `errors.file` (dix problèmes au plus).

### Import et export des tournois

Un fichier exporté se réimporte sans perte (hors horodatages de création et de modification). Un jeu est désigné par son nom, une statistique par sa clé et un compte par son nom d'utilisateur.

- **JSON :** `{ "version": 1, "tournaments": [{ "game", "name", "description", "start_date", "end_date", "registration_open_at", "registration_close_at", "participant_type", "team_size", "max_participants", "team_scoring_mode", "team_scoring_n", "status", "scoring_rules": [{ "stat", "mode", "coefficient", "points_table" }], "participants": [{ "user", "team", "status", "registered_at" }], "teams": [], "steps": [], "matches": [] }] }` ; seuls `game`, `name`, `start_date`, `end_date`, `participant_type` et `max_participants` sont obligatoires, les autres clés inconnues sont refusées.
- **CSV :** en-tête `game,name,description,start_date,end_date,registration_open_at,registration_close_at,participant_type,team_size,max_participants,team_scoring_mode,team_scoring_n,status,scoring_rules,participants,teams,steps,matches` ; les cinq dernières colonnes contiennent le tableau JSON correspondant.
- **Inscrits :** `user` désigne un joueur (obligatoire en solo, interdit dans un tournoi par équipes) et `team` le rang, à partir de 0, d'une équipe du tableau `teams` (obligatoire dans un tournoi par équipes, facultatif en solo où le joueur marque pour cette équipe).
- **Composition :** `teams`, `steps` et `matches` sont des valeurs opaques pour ce niveau : leur validation, leur export et leur import sont délégués à leur propre sous-niveau (`TournamentChild`, branché sur `AppState`). Les équipes de tournoi sont gérées par `tournament_team_io` : `{ name, tag, picture_url, owner, origin, members: [{ username, role }] }`, `origin` étant le nom de l'équipe globale copiée dans le jeu du tournoi. Les étapes sont gérées par `step_io` (voir ci-dessous), et les matchs voyagent avec leur étape : le tableau `matches` du tournoi doit rester vide, un fichier qui en contient est refusé (`steps[].matches`).
- **Import :** un tournoi dont le jeu et le nom (sans tenir compte de la casse) existent déjà met à jour ce tournoi et **remplace** son barème, ses inscrits, ses équipes, ses étapes et ses matchs, sinon il est créé avec le `status` du fichier (`draft` par défaut). Un tournoi existant `ongoing` ou `finished` est refusé, ses résultats étant verrouillés. Le fichier est validé en entier avant toute écriture (champs comme `POST /tournaments`, statistiques liées au jeu, barème, inscrits, plafond `max_participants`, sous-niveaux) ; un fichier invalide renvoie `400` avec `errors.file` (dix problèmes au plus). Le fichier est ensuite **planifié** (`store::ImportPlan` : équipes, inscrits avec leurs réponses d'inscription, étapes et leurs réglages, groupes, matchs, parties, planification, tout ce qui se déduit des résultats étant calculé) puis écrit en **une seule transaction** (`AuthStore::apply_import`, tournois, barèmes, équipes, inscrits, étapes et matchs de tous les tournois du fichier) : en cas d'erreur, rien n'est modifié. Un sous-niveau branché sur `AppState` qui ne sait pas se planifier (`TournamentChild::plan_in` renvoie `None`) retombe sur l'écriture niveau par niveau, sans atomicité entre les niveaux. `POST /tournaments/import` garde son contrat (il remplace sans confirmation) ; l'aperçu et la confirmation sont décrits plus bas.
- **Étapes :** `steps` est un tableau de `{ position, format, match_type, group_count, group_size, matches_per_group, advance_per_group, tiebreak, rules, status, groups: [{ index, participants: [{ user | team, seed, points, final_rank, status }] }], matches }` ; `rules` (voir *Génération*) vaut ses valeurs par défaut s'il est absent ; seuls `position`, `format`, `match_type`, `group_count`, `group_size` et `advance_per_group` sont obligatoires (`matches_per_group` vaut 1, `tiebreak` est vide, `status` vaut `pending`). Un participant d'étape désigne un inscrit comme le fichier du tournoi : `user` pour un joueur, `team` (rang dans `teams`) pour une équipe inscrite seule ; il doit figurer dans `participants`. Les réglages suivent les règles de `POST /tournaments/{id}/steps`. Une étape `pending` n'a pas de groupes ; une étape `ongoing` ou `finished` en a exactement `group_count`, numérotés de 1, d'au plus `group_size` participants chacun ; une étape `finished` donne à chaque participant un `final_rank` (de 1 à la taille du groupe, sans doublon) et un statut `qualified` pour les `advance_per_group` premiers, `eliminated` pour les autres ; une étape lancée suppose les précédentes `finished` et ses participants qualifiés à la précédente. `matches` est opaque pour ce niveau, qui délègue sa validation, son export et son import à `StepMatches` (voir *Import et export des matchs*). L'import remplace toutes les étapes du tournoi. **Têtes de série :** `seed` (facultatif, absent des fichiers exportés quand l'étape n'est pas semée) place un participant dans l'étape ; tous les participants de l'étape en ont une, de 1 à leur nombre sans doublon, ou aucun ; elle est stockée dans `step_participant.seed` (index unique par étape) et exportée. Le groupe d'un participant est son placement. Quand l'étape a au moins un match `finished`, les totaux de points, le classement final (`final_rank`) et les qualifications (`qualified` / `eliminated`) sont **recalculés** d'après ces matchs avec les règles de la clôture par l'API, et un avertissement signale les écarts avec le fichier ; sans match terminé, les valeurs du fichier sont conservées. Le classement suit le moteur de l'API (`standing::rank_group` : points, critères de départage `tiebreak`, ordre du tableau en élimination, puis inscription la plus ancienne).

#### Aperçu et confirmation

`POST /tournaments/import/preview` lit, valide et planifie le fichier **sans rien écrire** et renvoie, par tournoi, les changements (`tournament` créé ou mis à jour avec les champs modifiés, puis `scoring_rules`, `participants`, `teams`, `steps` et `matches` : `create`, `replace` ou `delete`, avec les effectifs avant et après), les conséquences en aval (résultats existants écrasés, étapes lancées remplacées, résultats traités, têtes de série, classements recalculés), les `warnings` et les `errors` de validation (un fichier invalide donne `valid: false` et pas de `preview_id`). Un fichier valide reçoit un `preview_id` valable dix minutes, gardé dans le cache avec le fichier, son auteur et une empreinte (fichier, ce qu'il désigne dans la base, état des tournois qu'il remplace). `POST /tournaments/import/apply` refait l'analyse et refuse l'aperçu **inconnu, expiré, déjà appliqué ou d'un autre administrateur** (`410`), **périmé** si l'empreinte a changé (`409`, `import_preview_stale`, l'aperçu est alors consommé), et l'import **destructif** (il remplace un barème, des inscrits, équipes, étapes ou matchs existants, `requires_confirmation`) sans `confirm_destructive: true` (`409`, `import_confirmation_required`, l'aperçu reste valable). L'aperçu est à usage unique : il est lu et retiré du cache en une seule opération atomique, si bien que de deux confirmations concurrentes une seule l'applique (il est remis en cache, intact, quand la confirmation destructive manque) ; le plan étant recalculé en entier depuis le fichier, une confirmation répétée ne peut ni dupliquer d'opérations ni cumuler des points. Dans la transaction d'écriture, le statut du tournoi (`ongoing` ou `finished` : refus) et l'empreinte de tout son contenu sont revérifiés sous verrou : une modification concurrente depuis l'aperçu donne `409` `import_preview_stale` sans rien écrire. Un tournoi dont des matchs ont un historique d'audit (signalements, décisions, corrections) est refusé à la confirmation (`400`, `errors.file`), sans rien écrire. L'aperçu ne couvre que les tournois (les imports de jeux, statistiques et équipes gardent leur contrat).

### Invitations

Un moteur unique invite à une équipe globale (`team`), une équipe de tournoi (`tournament_team`), un tournoi solo (`tournament`) ou un groupe d'amis spectateurs (`group`), un compte précis ou, par lien, n'importe quel compte connecté. Table `invitations` (migration `0017`), historique dans `invitation_events`.

- **Cycle de vie :** `pending` → `accepted`, `declined`, `revoked` ou `expired`, vérifié côté serveur. Une invitation à un compte n'a qu'une réponse. Un lien reste `pending` jusqu'à `max_uses` acceptations (1 par défaut, 1000 au plus) ; passée l'échéance, la première lecture, réponse ou purge périodique (toutes les 5 minutes) l'enregistre `expired`. Une seule invitation `pending` existe par invité et ressource (index unique partiel).
- **Droits :** le propriétaire invite dans son équipe ou son groupe (administrateur compris : il n'a pas de droit particulier sur eux), seul un administrateur invite à un tournoi (solo, `draft` ou `registration`). Le rôle attribué est `member` (par défaut) ou `substitute`, jamais `owner`. Seul l'invité répond ; seuls l'invitant et les administrateurs révoquent ; une invitation étrangère est un `404`, sans fuite.
- **Liens :** jeton aléatoire de 256 bits, montré à la création seulement ; seule son empreinte SHA-256 est stockée. `GET /invitation-links/{token}` ne révèle que le type, le nom de la ressource, le nom de l'invitant, le rôle et l'échéance.
- **Acceptation :** dans une seule transaction qui verrouille l'invitation (et le tournoi pour sa capacité), elle revalide le statut, l'échéance, les droits actuels de l'invitant, l'existence et l'état de la ressource (équipe de tournoi : `draft` ou `registration` ; tournoi : `registration` et fenêtre d'inscription), les doublons, puis crée l'adhésion (`team_member`, `tournament_team_member`, `spectator_group_member`) ou l'inscription (`tournament_participant`). Une invitation à un tournoi respecte `registration_policy`, `waiting_list_enabled` et `max_participants`. Deux acceptations simultanées d'un lien à usage unique n'admettent qu'un compte.
- **Durées :** `INVITATION_DEFAULT_TTL_HOURS` (168) et `INVITATION_MAX_TTL_HOURS` (720) ; `expires_in_hours` les respecte.
- **Notifications :** chaque événement (création, acceptation, refus, révocation, expiration) est publié, après validation de la transaction et en tâche de fond, vers l'`InvitationNotifier` de l'`AppState`. Au démarrage, l'adaptateur `EngineInvitationNotifier` le relie au moteur de notifications (e-mail Resend et push, selon les préférences). Son échec est journalisé et n'affecte jamais l'invitation.
- **Ajout direct :** `POST /teams/{id}/members` et `POST /tournament-teams/{id}/members` sont réservées aux administrateurs. Les propriétaires ordinaires passent par une invitation, afin que le destinataire puisse accepter ou refuser.

### Cache des exports

Les quatre exports (`/games`, `/stats`, `/teams` et `/tournaments`, en JSON et en CSV) sont gardés **une heure** dans le cache (Redis en production), un fichier par ressource et par format (`export:<ressource>:<json|csv>`) : l'export suivant est servi sans relire la base. Toute requête qui écrit (ni `GET`, `HEAD` ni `OPTIONS`) et qui ne finit pas en erreur du client (`4xx`) vide **tous** les exports : création, modification, suppression, import, changement de statut, résultat de match… Un export dépend de plusieurs tables et une suppression emporte ses dépendances (supprimer un jeu supprime ses équipes), alors invalider ressource par ressource laisserait des fichiers périmés. Les routes `/register`, `/login`, `/login/2fa`, `/refresh`, `/logout`, `/auth/*`, `/account/*` et `/2fa/*` ne vident rien. Le cache n'est qu'une optimisation : s'il est indisponible, l'export est calculé depuis la base. Un export commencé juste avant une écriture peut remettre en cache un fichier périmé jusqu'à la prochaine écriture ou l'expiration de l'heure.

### Tournois externes

Un administrateur importe un tournoi d'une source externe (start.gg, voir ADR-003 et `docs/connecteurs.md`) : `POST /connectors/resolve` reconnaît l'URL et liste les épreuves, puis `POST /external-tournaments` crée un tournoi local (`draft`, solo, dates et capacité reprises de la source, lien vers l'original dans la description) lié à la source, et prend un premier instantané. Le même tournoi externe n'est importé qu'une fois. Seuls les hôtes des sources configurées sont acceptés et l'URL fournie n'est jamais appelée : la requête part vers l'API fixe de la source.

- **Lecture seule :** toute écriture sur un tournoi importé (`/tournaments/{id}/…`, ses équipes `/tournament-teams/{id}/…`, l'import de fichier qui le viserait) renvoie `409 externally_managed` ; il se supprime avec `DELETE /external-tournaments/{id}`.
- **Synchronisation :** api-internal resynchronise les sources dues (toutes les 2 min pendant le tournoi, 30 min avant, 6 h après), en incrémental quand la source le permet. Si la source ne répond pas, le dernier instantané reste servi avec `stale: true`, l'erreur et la prochaine tentative (backoff de 1 min doublé jusqu'à 1 h) ; la reprise est automatique.
- **Changements de résultats :** chaque match terminé, corrigé ou rouvert chez la source est enregistré dans la boîte d'envoi (Redis), en même temps que l'instantané, pour les recalculs en aval.
- **Stockage :** les données de la source n'atteignent jamais la base. PostgreSQL garde la ligne du tournoi et son lien vers la source (`external_sources`) ; l'instantané, l'état de synchronisation et le tournoi importé (inscrits, étapes, matchs, résultats) vivent dans Redis, et les routes du tournoi les y lisent (détails dans `docs/connecteurs.md`).

### Pronostics et Pick'em

Données des spectateurs, en base, y compris pour un tournoi importé : `protect_external` les laisse passer et elles ne vident pas le cache des exports. Guide des modèles de question : `docs/pickem.md`.

- **Pronostic :** un par compte et par match. Un duel se pronostique avec `winner_id` et un `score` facultatif en BO3/BO5. Un FFA se pronostique avec `ranking` (au moins un inscrit, sans doublon, tous du match). Les participants doivent être connus.
- **Verrouillage :** par l'horloge du serveur seule (ADR-002) : le match n'est plus `scheduled`, a commencé (`started_at`), son heure prévue (`scheduled_at`) est passée, ou le tournoi est terminé ou annulé. Après le verrouillage, la vue publique d'un match ne montre que la répartition agrégée des choix (`distribution`) ; les choix nommés ne se voient qu'entre membres d'un groupe d'amis.
- **Pick'em :** un administrateur ajoute des questions tirées d'un modèle (`tournament_winner`, `top_scorer`, `step_qualifiers`, `most_picked`, `total`, `ranking`, `yes_no`) ; seuls les modèles résolubles avec les données du tournoi sont acceptés (`top_scorer` exige un barème, donc un tournoi local ; `most_picked` et les totaux ou seuils de statistique exigent les parties d'un tournoi local, qu'un tournoi importé ne porte pas). Chaque question ferme à `locks_at` (par défaut le début du tournoi, qui doit être dans le futur) ; `opens_at` vaut par défaut l'heure du serveur. Une question ne se modifie ou ne se supprime qu'avant `opens_at` ; les réponses sont admises dans `[opens_at, locks_at)`.
- **Résolution :** api-internal recalcule les issues et les points à partir des matchs, des étapes et du classement. Un événement de résultat déclenche le recalcul. Un passage périodique (`RESOLVE_INTERVAL_SECS`, 30 s par défaut) le rattrape si nécessaire et vérifie aussi les tournois terminés. Le calcul est idempotent et reprend les corrections locales ou importées. Les issues possibles sont `pending`, `correct`, `partial`, `incorrect` et `void`. Un match annulé ou disparu rend son pronostic `void`. Les clients abonnés reçoivent les changements par WebSocket. Voir `docs/temps-reel.md`.
- **Mode et barème des pronostics :** par tournoi puis par étape (`prediction-config`). `match` ferme match par match ; `bracket` ferme toute l'étape à son échéance (`locks_at`, sinon le premier match prévu) ou dès qu'elle a commencé ; `combined` garde l’échéance de chaque match pour les pronostics individuels. Le tableau complet possède son échéance de phase, définie par `locks_at` ou le premier match prévu, et se ferme aussi au premier match compétitif. Les points du vainqueur, le bonus de score exact et le coefficient de chaque ronde sont réglables ; sans réglage : 10, 5 et aucune pondération.
- **Barème par défaut :** duel juste 10, plus 5 pour un score exact pronostiqué en BO3 ou BO5 ; FFA 5 par inscrit au rang exact et 2 à un rang près ; une question rapporte ses `points` (30 par défaut pour `tournament_winner`, 20 sinon), partagés entre les qualifiés attendus pour `step_qualifiers`. En cas d'égalité, toutes les réponses ex æquo sont justes.
- **Annulation :** une question dont la donnée n'arrivera jamais (tournoi annulé ou terminé sans la donnée, étape disparue) passe `cancelled` avec son motif ; ses réponses sont `void`, sans point. L'annulation est enregistrée une seule fois (`pickem_cancellation`) et annoncée une seule fois par `pickem.question_cancelled`, rejouer la résolution ne la répète pas ; si la question redevient résoluble après une correction, l'annulation est retirée.
- **Historique des points :** `GET /me/score-history` (`tournament_id`, `after`, `limit` de 1 à 500) liste chaque changement de points du compte : match ou question, anciennes et nouvelles issues et points, raison (`result`, `correction`, `cancelled`) et révision. L'`id` croissant sert de curseur de reprise après une reconnexion ; il ne sert qu'à rattraper l'historique, les classements et pronostics restent la référence (deux écritures simultanées peuvent valider leurs lignes dans le désordre).
- **Saisons :** un administrateur crée, modifie et supprime les saisons (`/seasons`) et y rattache des tournois (`PUT|DELETE /seasons/{id}/tournaments/{tournament_id}`, une saison au plus par tournoi). `GET /seasons/{id}/leaderboard` classe les spectateurs sur ses tournois.
- **Groupes d'amis :** `POST /groups` (le créateur en est propriétaire et premier membre), `GET /groups`, `GET|PATCH|DELETE /groups/{id}`, `DELETE /groups/{id}/members/{user_id}` (le propriétaire retire un membre, un membre se retire ; le propriétaire supprime le groupe au lieu de le quitter, `409 group_owner_cannot_leave`). `GET /groups/{id}/leaderboard` (`tournament_id` ou `season_id`) classe les membres. `GET /groups/{id}/tournaments/{tid}/matches/{mid}/predictions` et `…/pickem/questions/{qid}/answers` montrent les choix nommés des membres une fois fermés, rien avant. Un groupe est un `404` pour qui n'en est pas membre.
- **Récompenses :** `GET /tournaments/{id}/awards` et `GET /me/awards` (`include_revoked`) listent les badges de série (`streak`, paliers 3, 5 et 10) et le titre de meilleur pronostiqueur (`best_predictor`, partagé par les ex æquo) ; une correction révoque ce qui n'est plus mérité. Règles dans `docs/pickem.md`.
- **Suivis et activité :** `PUT|DELETE /tournaments/{id}/follow` et `PUT|DELETE /tournaments/{id}/matches/{match_id}/follow` (`204`, idempotents ; `404` pour un tournoi invisible ou un match d'un autre tournoi), `GET /me/follows`. Les suiveurs reçoivent les résultats et un rappel avant la fermeture ; chaque compte reçoit ses points, l'annulation d'une question à laquelle il a répondu et ses récompenses. Boîte de réception : `GET /me/notifications`, `GET /me/notifications/unread`, `POST /me/notifications/{id}/read`, `POST /me/notifications/read-all`. Détail et clés de dédoublonnage dans `docs/notifications.md`.
- **Tableau de bord en direct :** `GET /tournaments/{id}/dashboard` (`group_id`, `limit` de 1 à 100, 10 par défaut) renvoie en une lecture l'instantané qui fait autorité pour l'écran plein écran d'une LAN : étapes avec leurs classements par groupe et tous leurs matchs, sans limite (de quoi reconstruire le tableau par `next_match_id` ou la liste par ronde) ; fil du direct borné par `limit` : matchs en cours, prochains (par heure prévue, puis étape, ronde et numéro) et derniers résultats (du plus récent) ; répartition agrégée des pronostics de chaque match fermé (`pick_splits`, sans aucun nom) ; classements des spectateurs général, du tournoi et, avec `group_id`, du groupe privé (`404` pour un non-membre) ; statistiques de chaque question de Pick'em. Le client le relit à chaque `tournament.updated`, `predictions.updated`, `pickem.*`, `leaderboard.updated` ou `award.*` du sujet `tournament:<id>`, ainsi qu'après un `resync` ou une reconnexion : l'instantané suffit à rétablir l'état, sans rejouer les événements.
  - **Statistiques d'une question :** `state` (`upcoming` avant l'ouverture, `open`, puis une fois fermée l'état tranché comme dans `/pickem/questions` : `pending`, `resolved` même sans réponse, `cancelled` avec `cancellation_reason`) ; `answers` compte toutes les réponses, réparties en `pending`, `correct`, `partial`, `incorrect` et `void`. `success_rate` = `correct / (correct + partial + incorrect)` : une réponse partielle compte au dénominateur et non au numérateur, `pending` et `void` n'y entrent pas. Sans réponse tranchée il vaut `null`, ce qui distingue « aucune réponse » (`answers = 0`) de « aucune réponse juste » (`0`). `split` compte les réponses par choix une fois la question fermée (vide avant ; une réponse à plusieurs inscrits compte pour chacun).

### Erreurs

Format `{ "error", "message", "errors"? }` :

| Statut | `error` | Cas |
|---|---|---|
| `400` | `invalid_request` | corps illisible ou champs invalides (`errors` donne le détail par champ) |
| `401` | `unauthorized` | jeton absent, invalide ou expiré ; identifiants ou jeton de rafraîchissement refusés |
| `403` | `forbidden` | action réservée aux administrateurs ou au propriétaire de l'équipe, ou changement de son propre rôle |
| `404` | `not_found` | compte, jeu, statistique, équipe, tournoi ou inscription introuvable (ou identifiant qui n'est pas un UUID) |
| `400` | `invalid_reset_token` | lien de réinitialisation inconnu, expiré ou déjà utilisé |
| `409` | `username_taken` | nom d'utilisateur déjà pris |
| `409` | `email_taken` | adresse e-mail déjà utilisée |
| `409` | `game_name_taken` | nom de jeu déjà pris |
| `409` | `stat_key_taken` | clé de statistique déjà prise |
| `409` | `stat_in_use` | statistique utilisée par un tournoi en cours |
| `409` | `team_name_taken` | nom d'équipe déjà pris pour ce jeu |
| `409` | `already_team_member` | compte déjà membre actif de l'équipe |
| `409` | `already_group_member` | compte déjà membre du groupe d'amis |
| `409` | `group_owner_cannot_leave` | le propriétaire d'un groupe le supprime au lieu de le quitter |
| `409` | `team_already_registered` | équipe globale déjà inscrite à ce tournoi |
| `409` | `player_already_registered` | joueur déjà dans une équipe de ce tournoi |
| `409` | `tournament_name_taken` | nom de tournoi déjà pris pour ce jeu |
| `409` | `scoring_rule_taken` | le barème définit déjà cette statistique |
| `409` | `already_registered` | joueur ou équipe déjà inscrit au tournoi |
| `409` | `tournament_full` | `max_participants` atteint |
| `409` | `tournament_locked` | tournoi en cours ou terminé : barème, capacité, suppression ou équipes verrouillés |
| `409` | `step_position_taken` | une étape occupe déjà cette position dans le tournoi |
| `409` | `registration_closed` | tournoi hors `registration` ou hors de la fenêtre d'inscription |
| `409` | `invitation_already_pending` | invitation déjà en attente pour cet invité et cette ressource |
| `409` | `invitation_not_pending` | invitation déjà acceptée, refusée ou révoquée |
| `409` | `invitation_unavailable` | ressource de l'invitation disparue ou fermée |
| `410` | `invitation_expired` | invitation expirée |
| `409` | `invalid_status_transition` | changement de statut impossible depuis le statut actuel |
| `400` | `invalid_oauth_state` | `state` Google inconnu, expiré, déjà utilisé ou d'un autre usage |
| `401` | `invalid_second_factor` | code TOTP ou de récupération refusé (ou absent alors que la double authentification est active) |
| `403` | `provider_email_unverified` | le compte Google n'a pas d'adresse vérifiée |
| `409` | `account_exists` | l'adresse du compte Google appartient déjà à un compte : se connecter puis lier Google |
| `409` | `identity_taken` | compte Google déjà lié à un compte, ou compte déjà lié à Google |
| `409` | `last_login_method` | délier Google retirerait la dernière méthode de connexion |
| `409` | `two_factor_enabled` / `two_factor_not_enabled` / `two_factor_not_pending` | état de la double authentification incompatible |
| `429` | `too_many_attempts` | trop de demandes Google ou de codes |
| `502` | `provider_unavailable` | Google injoignable ou échange du code refusé |
| `503` | `not_configured` | connexion Google ou double authentification non configurée |
| `409` | `prediction_locked` | le match a commencé, est terminé ou annulé : son pronostic ne change plus |
| `409` | `pickem_locked` | la question de Pick'em est fermée (`locks_at` passé ou tournoi terminé) |
| `409` | `externally_managed` | tournoi importé d'une source externe : il se modifie chez la source |
| `409` | `already_imported` | ce tournoi externe est déjà importé |
| `409` | `sync_in_progress` | une synchronisation de ce tournoi externe est déjà en cours |
| `503` | `external_unavailable` | la source externe ne répond pas, refuse la requête ou limite le débit (détail journalisé) |
| `500` | `internal` | erreur serveur (détail journalisé, jamais renvoyé) |

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `JWT_SECRET` | — (obligatoire, 32 caractères minimum) | clé de signature des jetons d'accès |
| `ACCESS_TOKEN_TTL_SECS` | `900` | durée du jeton d'accès |
| `REFRESH_TOKEN_TTL_SECS` | `2592000` | durée du jeton de rafraîchissement |
| `RESEND_API_KEY` | — (facultative) | clé d'API [Resend](https://resend.com) ; sans elle, aucun e-mail n'est envoyé (un avertissement est journalisé au démarrage) |
| `MAIL_FROM` | `Epick'em <onboarding@resend.dev>` | expéditeur, sur un domaine vérifié chez Resend en production |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | — (facultatives, toutes ou aucune) | connexion Google ; l'URL de retour (HTTPS, ou HTTP vers `localhost`) est la page du front enregistrée dans la console Google |
| `GOOGLE_WEB_REDIRECT_URI` | `GOOGLE_REDIRECT_URI` | URL de retour des demandes `?client=web` (`/auth/google/authorize` et `/account/google/authorize`), `<origine du front>/auth/google/web-callback` ; requise dès que l'application mobile est associée au domaine, car elle intercepte `/auth/google/callback` (App Link) |
| `TOTP_ENCRYPTION_KEY` | — (facultative) | 64 caractères hexadécimaux (`openssl rand -hex 32`) chiffrant les secrets TOTP ; sans elle, la double authentification est indisponible. Secret critique : la perdre bloque les comptes protégés |
| `INVITATION_DEFAULT_TTL_HOURS` | `168` | validité par défaut d'une invitation |
| `INVITATION_MAX_TTL_HOURS` | `720` | validité maximale demandable |

| `STARTGG_TOKEN` | — (facultative) | jeton d'API start.gg ; sans lui, la source start.gg n'est pas proposée. Lu aussi par api-internal |
| `EXTERNAL_JSON_DIR` | — (facultative) | répertoire de la source de démonstration « fichiers JSON » (`jsonfile://<nom>`) |
| `PUBLIC_URL` | `http://localhost:3000` | origine publique du site, sans chemin ; la route `/reset-password` est fixe (page web, ou app mobile via les liens universels) |

## Rôles

Les inscriptions créent des `user`. Les rôles sont `user`, `admin` et `watcher`. Un administrateur change le rôle d'un compte avec `PATCH /user/{id}/update` ; le premier administrateur se désigne en base :

```sql
UPDATE users SET role = 'admin' WHERE lower(username) = lower('<nom>');
```

Le changement apparaît dans le jeton d'accès au prochain `/refresh` ou `/login`. Les routes réservées aux administrateurs ne se fient pas au claim `role` (qui peut dater de `ACCESS_TOKEN_TTL_SECS`) : elles relisent le rôle courant en base (hors cache), si bien qu'un administrateur rétrogradé ou supprimé perd ses droits immédiatement. Le framework est actix-web ([ADR-010](adr/010-api-publique-actix-web.md)).

Concurrence des imports : PostgreSQL pose des verrous SHARE ROW EXCLUSIVE sur les tables importées (parties et suivis de match compris) avant de vérifier l'empreinte complète de l'aperçu. Ces courtes transactions d'administration se suivent une à une et bloquent les écritures simultanées (lignes enfants comprises), pas les lectures. La même empreinte fait partie de celle de l'aperçu.

### Détails de l'aperçu d'import (mobile)

L'aperçu d'un tournoi expose aussi `tournaments[].steps` (facultatif), tiré du plan d'import atomique. Chaque étape a `position`, `status`, `groups` (`index` à partir de 1, participants avec `name`, `seed`, `points` calculés, `rank` final et `status`) et `matches` (`index`, `status`, destination `next` du vainqueur, participants avec `name`, `points`, `rank` et `result`). Les valeurs sans placement ni résultat prévu restent `null`. Le champ est absent si un adaptateur ne sait pas produire de plan atomique. Cet ajout en lecture seule ne change ni la confirmation, ni l'appartenance, l'échéance, l'empreinte ou l'application atomique de l'aperçu. Les clients affichent ces valeurs sans les reconstruire depuis le fichier.

### Aperçu de la génération des matchs

`GET /tournaments/{id}/steps/{step_id}/generation-preview`, réservé à la gestion du tournoi, ne change rien. Il renvoie `matches` (matchs prévus par le serveur, progression et exempts compris) et `revision`. L'étape doit être en cours et sans match. On confirme avec `POST .../generate` et `{ "revision": "..." }` ; une révision périmée renvoie 409 sans rien créer. Les anciens clients peuvent encore générer sans révision. La création reste protégée contre les doublons.

### Déclarations, planning et corrections de match

Chemin de base, authentifié : `/tournaments/{id}/steps/{step_id}/matches/{match_id}`.

- `GET /workflow` : planning, présence, déclarations, confirmations indépendantes, litiges, historique privé, identités affichables et droits de l'appelant.
- `POST /workflow` avec `{ operation_id, revision, action }` : planning, convocations, retards, présence, déclarations, confirmations, litiges et décisions. La même opération répétée renvoie son résultat enregistré ; réutiliser son identifiant pour un autre contenu est refusé. Une révision périmée renvoie 409.
- `POST /tournaments/{id}/steps/{step_id}/rounds/{round}/schedule` : durée, lieu, poste et heure par défaut d'une ronde, appliqués en une fois aux matchs programmés, en gardant les réglages individuels.
- `PUT /evidence/{evidence_id}` : contenu brut PNG, JPEG ou PDF (5 Mio au plus) ; `GET` sur le même chemin pour télécharger, selon les droits sur le match. Un fichier non joint reste privé (son auteur et l'organisation). Les fichiers sont servis en pièce jointe, `private/no-store` et `nosniff`.
- `POST /correction-preview` : un résultat complet et un motif obligatoire donnent une révision de la compétition et les matchs affectés en aval. `POST /corrections` ajoute `operation_id`, cette révision et `reset_downstream`. Les matchs affectés doivent être explicitement acceptés. La correction passe par les moteurs habituels (fin, classement, qualification) dans une projection isolée, puis compare et applique l'état en une fois. Les matchs remplacés sont archivés ; anciens résultats et décisions restent dans l'historique. Une déclaration périmée ne fait plus autorité après une réinitialisation.

Une déclaration n'écrase jamais le score officiel. Un joueur solo ou le propriétaire d'une équipe déclare ses propres matchs ; un même compte ne confirme pas les deux côtés. Un duel exige les deux participants, une mêlée tous, sauf décision de l'organisation. Des déclarations contradictoires bloquent la fin directe du match et la clôture manuelle de l'étape. Toute décision administrative est motivée. Un match terminé peut être contesté ; son résultat officiel ne change que par une correction.

Les exports contiennent les métadonnées `schedule` (facultatives) ; les anciens fichiers restent valides. Déclarations, identités d'audit et preuves privées ne s'importent pas. Les notifications suivent le catalogue localisé et les préférences ; la livraison réelle exige la configuration des fournisseurs.

Un forfait administratif archive les parties entamées dans l'historique avant de remplacer la série ; le store vérifie qu'elles n'ont pas changé. Un import peut copier des résultats exportés, pas remplacer un match qui a un historique : on passe par une correction. Chaque entrée d'impact porte la position de l'étape, le groupe, la ronde, le numéro et le tableau du match.
