# Temps réel

Une saisie de résultat acceptée par api-public ou une synchronisation externe qui modifie un tournoi déclenche le recalcul des pronostics et du Pick’em. Les événements métier passent par le flux Redis `epickem:events`. api-internal les acquitte après traitement. Un passage périodique rattrape les événements manqués et les changements dus à l’horloge.

```mermaid
flowchart LR
  P["api-public"] -->|écriture acceptée| S[("Redis Stream")]
  S --> I["api-internal"]
  I -->|résolution et classements| R[("Redis Pub/Sub")]
  P -->|tournoi modifié| R
  R -->|live.*| P
  P -->|WebSocket| C["Web et mobile"]
  C -->|relecture HTTP| P
```

Les clients s’abonnent à `tournament:<uuid>` ou `leaderboard`. Les messages indiquent quelles données relire. api-public vérifie les droits à l’abonnement et avant la livraison. Les écrans relisent l’API après une invalidation, une reconnexion ou un message `resync`. Le serveur reste responsable du verrouillage des pronostics.

Le [protocole WebSocket et le catalogue des événements](../temps-reel.md) détaillent l’authentification, les sujets, le regroupement des notifications et les reprises. Les choix d’architecture sont décrits dans [ADR-002](../adr/002-api-publique-interne-bus-redis.md).
