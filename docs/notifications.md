# Réglages utilisateur et moteur de notifications

Ce document décrit les réglages persistants d'un compte, le moteur de notifications de
`api-public` (e-mail via Resend, push via Expo), le catalogue des événements et la marche à suivre
pour en ajouter.

## Réglages (`user_settings`)

Un compte a au plus une ligne `user_settings` (relation 1-1 avec `users`, supprimée avec lui) :

| Champ | Valeurs | Défaut |
|---|---|---|
| `language` | `fr`, `en`, `es` | `fr` |
| `theme` | `system`, `light`, `dark` | `system` |
| `notifications` | par catégorie, `{ email, push }` | tout activé |

Catégories : `tournaments`, `teams`, `matches`, `predictions`, `pickem`, `rankings`, `account`.
En base, les préférences sont des surcharges à clés plates `<catégorie>_<canal>` (`teams_email`) :
une clé absente vaut « activé », et un `PATCH` ne remplace que les clés envoyées (fusion JSONB
atomique, sans lecture préalable). La migration `0016` crée une ligne par compte existant ; les
comptes créés ensuite n'en ont pas tant qu'ils n'ont rien modifié, et la lecture renvoie les défauts.

| Route | Effet |
|---|---|
| `GET /me/settings` | réglages complets du compte du jeton |
| `PATCH /me/settings` | mise à jour partielle (`language?`, `theme?`, `notifications?`) ; au moins un champ, champs inconnus refusés |
| `POST /me/push-tokens` | `{ token, platform: ios\|android }` → `201 { id, platform }` |
| `DELETE /me/push-tokens` | `{ token }` → `204`, ou `404` si le jeton n'est pas celui d'un appareil du compte |

Aucune de ces routes ne prend d'identifiant de compte : elles agissent sur le compte du jeton
d'accès, et les réglages n'apparaissent dans aucune vue publique (`UserProfile` n'expose que
`picture_url`).

### Photo de profil

`users.picture_url` (2048 caractères au plus) suit la convention des équipes : URL `http(s)` sans
espace, validée par `is_image_url` ; `PATCH /me/update` et `PATCH /user/{id}/update` acceptent
`picture_url`, et une chaîne vide l'efface. Elle est renvoyée par `/me`, `/users` et `/user/{id}`.

### Appareils push

`push_tokens` stocke un jeton Expo (`ExponentPushToken[...]`, format validé) par appareil. Le jeton
est unique : l'enregistrer depuis un autre compte le déplace (l'appareil a changé de compte). Un
compte garde 10 appareils au plus (les plus anciens sont retirés). Les jetons ne sont jamais
renvoyés par l'API ; ceux que le service de push déclare inconnus (`DeviceNotRegistered`) sont
supprimés au premier envoi.

## Moteur de notifications

Module `notifications`. Un handler, une fois son opération réussie, appelle
`notifications::emit(&state, event)` :

1. `emit` rend la main aussitôt ; la livraison se déroule dans une tâche à part. Une erreur de
   livraison est journalisée et n'annule jamais l'opération métier.
2. Les destinataires sont résolus (`Audience`) : des comptes, les inscrits actifs d'un tournoi
   (joueurs, ou membres des équipes inscrites, hors `withdrawn` et `disqualified`) ou des
   inscriptions précises.
3. Pour chaque destinataire et chaque canal de l'événement, le moteur lit les réglages, ignore le
   canal si la catégorie y est désactivée, puis réserve la livraison `(clé, compte, canal)` dans
   `notification_log` : un événement émis deux fois ne prévient qu'une fois.
4. Il rédige titre et corps dans la langue du compte à partir des textes `fr`/`en`/`es` du
   catalogue, puis envoie.
5. Un envoi est tenté 3 fois (attente 0,5 s puis 1 s). En cas d'échec définitif, la réservation est
   levée : ré-émettre l'événement relivre. Un jeton refusé (`DeviceNotRegistered`) est supprimé sans
   nouvel essai ; un refus définitif n'est pas repris.

Conditions par canal : l'e-mail exige un `Mailer` configuré et une adresse **vérifiée** ; le push
exige `PUSH_ENABLED=true` et au moins un appareil enregistré.

### E-mails de sécurité

La vérification d'adresse, le mot de passe oublié et l'e-mail de bienvenue ne passent **pas** par le
moteur : ils ignorent les préférences et ne peuvent pas être désactivés.

### Catalogue des événements

| `kind` | Catégorie | Destinataires | Déclencheur | Clé de dédoublonnage |
|---|---|---|---|---|
| `tournament.started` | tournaments | inscrits actifs | `POST /tournaments/{id}/status` → `ongoing` | `kind:<tournoi>` |
| `tournament.finished` | tournaments | inscrits actifs | statut → `finished` | `kind:<tournoi>` |
| `tournament.cancelled` | tournaments | inscrits actifs | statut → `cancelled` | `kind:<tournoi>` |
| `tournament.disqualified` | tournaments | l'inscrit (ou son équipe) | `PATCH .../participants/{id}` → `disqualified` | `kind:<inscription>` |
| `team.member_added` | teams | le membre ajouté | `POST /teams/{id}/members`, `POST /tournament-teams/{id}/members` | `kind:<équipe>:<compte>:<horodatage>` |
| `team.member_removed` | teams | le membre retiré | `DELETE /teams/{id}/members/{user}`, `DELETE /tournament-teams/{id}/members/{user}` | idem |
| `match.started` | matches | participants du match | statut du match → `ongoing` | `kind:<match>` |
| `match.finished` | matches | participants du match | statut du match → `finished` | `kind:<match>` |
| `match.followed_result` | matches | suiveurs du match ou du tournoi | résultat d'un match terminé, après chaque changement du tournoi (résultat local, correction, synchronisation d'un import) | `kind:<match>:<empreinte des rangs et points>` |
| `prediction.reminder` | predictions | suiveurs du match ou du tournoi sans pronostic | heure prévue du match dans le délai de rappel | `kind:<match>:<heure de fermeture>` |
| `pickem.reminder` | pickem | suiveurs du tournoi sans réponse | fermeture de la question dans le délai de rappel | `kind:<question>:<heure de fermeture>` |
| `prediction.points` | predictions | auteur du pronostic | une résolution change les points d'un pronostic (gain ou correction) | `kind:<ligne d'historique>` |
| `pickem.points` | pickem | auteur de la réponse | idem pour une réponse de Pick'em | `kind:<ligne d'historique>` |
| `pickem.question_cancelled` | pickem | comptes qui avaient répondu | la résolution annule la question (`reason` dans la charge) | `kind:<question>:<date d'annulation>` |
| `award.granted` | rankings | le spectateur | récompense attribuée ou rétablie | `kind:<récompense>:<date d'attribution>` |
| `award.revoked` | rankings | le spectateur | récompense retirée par une correction | `kind:<récompense>:<date du retrait>` |

Autres événements du catalogue (`BUILTIN` et invitations, dans `notifications.rs`) : `match.called`,
`match.rescheduled`, `match.attendance`, `match.result_submitted`, `match.confirmation_requested`,
`match.confirmed`, `match.disputed`, `match.resolved`, `match.corrected`, `invitation.created`,
`invitation.accepted`, `invitation.declined`, `invitation.revoked`, `invitation.expired`.

Les catégories sans événement ci-dessus sont réservées aux futures fonctions et déjà réglables.

Variables des textes : `tournament_id`, `tournament_name` (tournois, matchs), `team_id`,
`team_name` (équipes), `step_id`, `match_id` (matchs).

### Ajouter un événement (contrat d'extension)

Le cœur du moteur n'a pas à changer :

1. Décrire l'événement avec une `EventDefinition` : `kind` (`domaine.action`, stable), `category`,
   `channels`, `texts` (titre et corps en `fr`, `en`, `es`, avec des `{variables}`), `path`
   (page ouverte, facultative) et `inbox` (`true` pour l'inscrire aussi dans la boîte de réception
   des spectateurs).
2. Le déclarer : soit dans `BUILTIN` (`notifications.rs`), soit à l'assemblage de l'application
   avec `let mut catalog = Catalog::builtin(); catalog.register(definition);` puis
   `AppState::with_catalog(catalog)`. `register` refuse un `kind` déjà pris.
3. Après l'opération métier réussie, émettre : `notifications::emit(&state, Event { kind, key,
   audience, payload })`. `key` doit être identique pour deux émissions du même fait (ex.
   `match.finished:<id>`) et distincte entre deux faits distincts ; `payload` est un objet JSON dont
   les valeurs texte ou numériques remplissent les `{variables}` et sont transmises au push.
4. Ajouter les tests : texte non vide dans les trois langues (le test du catalogue le vérifie pour
   les événements intégrés) et livraison via l'API.

Ne jamais appeler `emit` avant que l'opération ne soit validée, ni attendre sa livraison dans la
requête.

## Resend : modèles et variables

Un modèle publié par langue (alias configurables, voir `.env.example`) :

| Variable d'environnement | Défaut |
|---|---|
| `RESEND_NOTIFICATION_TEMPLATE_FR` | `notification-fr` |
| `RESEND_NOTIFICATION_TEMPLATE_EN` | `notification-en` |
| `RESEND_NOTIFICATION_TEMPLATE_ES` | `notification-es` |

Chaque envoi passe l'objet `subject` (= titre) et ces variables, à déclarer dans les trois modèles :

| Variable | Type | Contenu |
|---|---|---|
| `TITLE` | chaîne | titre localisé |
| `BODY` | chaîne | corps localisé |
| `CATEGORY` | chaîne | catégorie (`tournaments`, `teams`, …) |
| `LANGUAGE` | chaîne | `fr`, `en` ou `es` |
| `ACTION_URL` | chaîne | lien absolu (`PUBLIC_URL` + page), vide s'il n'y en a pas |
| `HAS_ACTION` | booléen | `true` si `ACTION_URL` est renseigné |

Les e-mails de compte utilisent également trois modèles par famille :
`RESEND_PASSWORD_RESET_TEMPLATE_FR/EN/ES`, `RESEND_EMAIL_VERIFICATION_TEMPLATE_FR/EN/ES`
et `RESEND_WELCOME_TEMPLATE_FR/EN/ES`. Les valeurs exactes sont dans `.env.example`
et `emails/README.md`. Les variables suffixées ont priorité sur les anciens alias
globaux. La langue du compte détermine le modèle ; l'inscription accepte `language`
(`fr`, `en`, `es`, français par défaut) et la persiste avant l'envoi des e-mails.
Les préférences de notification ne désactivent pas ces e-mails de compte.

## Activité des spectateurs : suivis et boîte de réception

Un spectateur suit un tournoi entier ou un match précis (`PUT|DELETE /tournaments/{id}/follow`,
`PUT|DELETE /tournaments/{id}/matches/{match_id}/follow`, `GET /me/follows`), seulement s'il voit
le tournoi et si le match lui appartient. Suivre est idempotent ; ne plus suivre aussi.

Les événements marqués `inbox` (les huit derniers du catalogue) sont inscrits dans
`notification_inbox` du destinataire avant l'envoi, une seule ligne par `(compte, clé)` : une
nouvelle émission du même fait, un passage de résolution rejoué ou une livraison reprise n'y ajoute
rien et ne gonfle pas les non-lus. L'inscription suit les préférences (la catégorie doit rester
active sur au moins un canal) mais pas la disponibilité des canaux : sans e-mail ni push
configurés, la boîte reste tenue. Les invitations n'y entrent pas : le badge de l'application
additionne les invitations en attente et ces non-lus.

| Route | Effet |
|---|---|
| `GET /me/notifications` | éléments du compte, du plus récent au plus ancien (`unread_only`, `limit` de 1 à 200, `offset`) ; chacun porte `kind`, `category`, `payload` (identifiants du match, de la question, de la ligne d'historique `ledger_id`, raison…), `path`, `read_at` |
| `GET /me/notifications/unread` | `{ total, categories }` |
| `POST /me/notifications/{id}/read` | `204` ; le refaire ne change rien, `404` pour l'élément d'un autre compte |
| `POST /me/notifications/read-all` | `{ marked }` |

Déclencheurs, dans `spectator_alerts` :

- **Après chaque passage de résolution** (api-internal : file d'événements et résolution
  périodique) : une alerte de points par ligne d'historique dont les points changent (une issue
  tranchée sans point n'en donne pas), l'annulation d'une question aux comptes qui y avaient
  répondu, les récompenses attribuées et retirées. Un retrait marque lue l'attribution
  correspondante : seul le retrait reste à lire. Le rapport de résolution ne contient que ce que le
  passage vient d'écrire ; un passage rejoué ne prévient donc de rien.
- **Après chaque changement d'un tournoi** : résultat des matchs terminés suivis, avec une clé tirée
  des rangs et des points ; une correction prévient de nouveau, un passage identique non.
- **Chaque minute** (api-public) : rappel des pronostics dont l'heure prévue et des questions dont
  la fermeture tombent dans le délai `SPECTATOR_REMINDER_LEAD_MINUTES`, aux suiveurs qui n'ont pas
  encore répondu. Un match déjà commencé ou une question déjà fermée n'est plus rappelé ; un match
  reprogrammé l'est de nouveau.

api-internal livre ces alertes avec la même configuration qu'api-public (`RESEND_API_KEY`,
`PUSH_ENABLED`, `PUBLIC_URL`). Un arrêt entre l'écriture d'une résolution et l'envoi perd
l'alerte, comme les événements temps réel ; l'historique des points (`/me/score-history`) reste la
référence.

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `SPECTATOR_REMINDER_LEAD_MINUTES` | `15` | délai entre le rappel et la fermeture d'un pronostic ou d'une question (au moins 2) |
| `PUSH_ENABLED` | `false` | active l'envoi push via Expo ; sinon le canal push est ignoré |
| `EXPO_ACCESS_TOKEN` | — | jeton d'accès Expo (facultatif) |
