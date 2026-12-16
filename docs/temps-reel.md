# Temps réel : bus Redis et WebSocket

Mise en œuvre d'ADR-002 (`docs/adr/002-api-publique-interne-bus-redis.md`).

## Vue d'ensemble

```text
écriture API ─┐                                ┌─► api-internal : résolution des pronostics
              ├─► Redis Stream epickem:events ─┤      └─► leaderboard.updated
sync externe ─┘   (groupe api-internal, ack)   │
              └─► Redis Pub/Sub live.<sujet> ──┴─► chaque api-public ─► clients WebSocket
```

| Élément | Emplacement |
|---|---|
| Événements, messages temps réel, sujets | `domain::events` |
| Bus (traits, Redis, mémoire) | `infra::bus` |
| Publication après écriture, consommation du flux | `api-public/src/realtime.rs` |
| Changements venus d'une source externe | `api-public/src/projection.rs` (`StoreProjector::with_bus`) |
| WebSocket `GET /ws` | `api-public/src/ws.rs` |
| Consommateur | `api-internal/src/main.rs` |

## Événements métier (Redis Streams)

- Flux `epickem:events` (plafonné à ~100 000 entrées), champ `event` en JSON :
  `{"id", "occurred_at" (ms), "type": "tournament_changed" | "tournament_deleted" | "score.corrected", "tournament_id", …}`.
- Publiés par api-public après toute écriture **réussie** sous `/tournaments/{id}/…` (hors
  pronostics et Pick'em, qui ne changent pas les données du tournoi), et par la
  synchronisation quand un instantané **change** le tournoi importé.
- Une correction ou réouverture détectée dans le journal de synchronisation produit
  `score.corrected` après enregistrement de l'instantané. Le consommateur recalcule les
  pronostics et réponses du tournoi, même s'il était déjà réglé.
- Consommés par api-internal dans le groupe `api-internal` (nom du consommateur : `HOSTNAME`).
  Un événement n'est acquitté qu'après traitement ; un événement livré mais non acquitté depuis
  60 s (instance tombée) est repris par un autre consommateur (`XAUTOCLAIM`). Rejouer un
  événement est sans effet : la résolution recalcule tout à partir de l'état.
- Une panne de Redis ne fait jamais échouer une requête : l'erreur est journalisée et la
  résolution périodique (`RESOLVE_INTERVAL_SECS`) rattrape le retard.

## Temps réel (Redis Pub/Sub)

Chaque instance d'api-public s'abonne à `live.*` et redistribue à ses clients WebSocket ; un
message publié par une instance (ou par api-internal) atteint donc tous les clients.

| Sujet | Événement | Quand |
|---|---|---|
| `tournament:<id>` | `tournament.updated` | données du tournoi modifiées (`data.cause` : `api` ou `external_sync`) |
| `tournament:<id>` | `tournament.deleted` | tournoi supprimé |
| `tournament:<id>` | `predictions.updated` | un spectateur a changé un pronostic (`data.match_id`) ou une fenêtre de pronostic ou de réponse s'est verrouillée |
| `tournament:<id>` | `pickem.resolved` | une issue ou un score de pronostic ou de réponse a changé, y compris une réponse résolue à zéro point |
| `tournament:<id>` | `pickem.question_cancelled` | une question de Pick'em vient d'être annulée : `tournament_id`, `question_id`, `reason`. Envoyé une seule fois par annulation. |
| `tournament:<id>`, `leaderboard` | `leaderboard.updated` | une résolution a changé des données du classement ; les classements de saison et de groupe en dérivent et se relisent aussi, comme l'instantané `GET /tournaments/{id}/dashboard` |
| `tournament:<id>` | `award.granted`, `award.revoked` | une récompense de spectateur est attribuée (ou rétablie) ou retirée par une correction : `tournament_id`, `user_id`, `kind`, `level`. Une seule fois par changement. |

Les messages ne portent que des identifiants : le client relit l'API (les droits restent ceux
de l'API REST). Le serveur vérifie la visibilité du tournoi à l'abonnement puis avant de délivrer
chaque lot. Si le tournoi est devenu inaccessible ou a été supprimé, il retire l'abonnement et
demande au client de relire ses données avec un message `resync`. Les invalidations du classement
général sont sans identifiant de tournoi.

## WebSocket `GET /ws`

Depuis le web, le proxy expose le même WebSocket sur `/api/ws`.

Le jeton d'accès est envoyé dans le **premier message** (pas d'en-tête possible depuis un
navigateur, et un jeton dans l'URL finirait dans les journaux).

```text
→ {"type":"auth","token":"<access_token>"}          dans les 10 s, sinon fermeture 4001
← {"type":"ready","user_id":"…"}
→ {"type":"subscribe","topic":"tournament:<id>"}     ou "leaderboard" ; 50 sujets au plus
← {"type":"subscribed","topic":"…"}
← {"type":"event","topic":"…","event":"tournament.updated","data":{…}}
→ {"type":"unsubscribe","topic":"…"}  ← {"type":"unsubscribed","topic":"…"}
→ {"type":"ping"}                     ← {"type":"pong"}
← {"type":"error","message":"…"}                    message refusé, la connexion reste ouverte
← {"type":"resync"}                                 messages perdus : tout relire
```

- Les messages sont regroupés toutes les 250 ms et les doublons fusionnés (une rafale de
  résultats ne produit qu'un message par sujet et par type).
- Le serveur envoie un ping WebSocket toutes les 30 s et ferme la connexion sans nouvelle du
  client depuis 90 s.
- À l'expiration du jeton, la connexion est fermée avec le code `4001` (`token_expired`) : le
  client rafraîchit son jeton et se reconnecte, puis se réabonne.
- Messages client : texte JSON de 4 Kio au plus.

## Tests

- Mémoire : `cargo test -p api-public --test realtime` (publication, consommation, WebSocket).
- Redis : `REDIS_URL=redis://localhost:6379 cargo test -p infra --test bus -- --ignored`.

## Recovery and invalidation guarantees

- Lock transitions are detected by the periodic Pick'em worker independently of point changes. A new worker emits a conservative initial invalidation.
- Tournament deletion invalidates the global leaderboard. A preceding update for the same tournament in one stream batch does not suppress the deletion.
- After Redis Pub/Sub resubscribes, existing WebSockets receive `{"type":"resync"}` before new events. Clients must refetch their subscribed data; Pub/Sub does not replay the gap.
- During the 250 ms batching window, messages are grouped by `(topic, event)`. Different match IDs broaden the invalidation to the tournament; only identifiers common to all grouped messages are retained.
- External projections remain committed atomically under the sync lease. Notifications run only after an accepted save, and never write the projection themselves.

Regression tests cover clock-only invalidations, deletion after an update in the same batch, coalescing different matches, a resync on the same WebSocket, and a real Redis Pub/Sub disconnect/reconnect. The ignored Redis tests require an isolated test Redis: the reconnect test terminates its Pub/Sub connections.
