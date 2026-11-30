# Temps réel

Cible : [ADR-002](../adr/002-api-publique-interne-bus-redis.md). État au 30 novembre 2026 :

| Brique | État |
|---|---|
| Schéma des événements et messages (`domain::events`) | fait |
| Bus Redis (`infra::bus`) : flux `epickem:events` avec acquittement, diffusion `live.<sujet>` | fait et testé |
| Publication `predictions.updated` et `leaderboard.updated` par api-internal (`pickem_live`) | fait |
| Publication des événements métier par api-public, consommation par api-internal | **absente** : api-internal travaille à intervalle fixe |
| Serveur WebSocket d'api-public, abonnement des clients | **absent** |

Aujourd'hui, les clients **relisent** l'API. Délai maximal pour les pronostics : `RESOLVE_INTERVAL_SECS`
(30 s) plus la relecture ; pour les matchs et classements : immédiat à la relecture.

```mermaid
flowchart LR
  I["api-internal"] -- "PUBLISH live.*" --> R[("Redis Pub/Sub")]
  R -. "à faire : abonnement et WebSocket" .-> P["api-public"]
  P -. "à faire" .-> C["Web, mobile, projection"]
  C -- "aujourd'hui : relecture HTTP" --> P
```

Contrat : un message ne contient que de quoi savoir **quoi relire** ; il est éphémère, donc un client qui
se reconnecte relit tout. Sujets : `tournament:<uuid>` et `leaderboard`. Un champ JSON s'ajoute, ne se
renomme pas. L'heure qui verrouille un pronostic est toujours celle du serveur, vérifiée à l'écriture.
Les annonces aux lecteurs d'écran devront être groupées (ADR-002, règle 5).
