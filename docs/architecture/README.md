# Architecture

Décisions : [ADR](../adr/README.md). Ce document décrit ce qui **existe** ; les écarts avec une décision
sont signalés.

## Composants

```mermaid
flowchart LR
  web["Web (React, nginx)"] <-->|HTTP et WebSocket| pub
  mob["Mobile (Expo)"] <-->|HTTP et WebSocket| pub
  pub["api-public (actix-web)"] --> pg[("PostgreSQL")]
  pub --> redis[("Redis")]
  int["api-internal (événements et tâches périodiques)"] --> pg
  int --> redis
  int -- "synchronise" --> sgg["start.gg"]
  pub -- "recherche, import" --> sgg
  pub -- "e-mails" --> resend["Resend"]
  pub -- "push" --> expo["Expo Push"]
  pub -- "connexion" --> google["Google OIDC"]
  lb["Liquibase (migrations)"] --> pg
```

| Élément | Rôle |
|---|---|
| `domain` | moteur pur : tableaux, suisse, têtes de série, départages, notation, schéma d'événements ; aucune I/O |
| `connectors` | sources externes : modèle commun, résilience, synchronisation ([guide](../connecteurs.md)) |
| `infra` | connexion PostgreSQL, cache Redis des requêtes, bus ([ADR-008](../adr/008-couche-infra-et-cache.md)) |
| `api-public` | toutes les routes HTTP : droits, règles, persistance, notifications |
| `api-internal` | synchronise les tournois importés et résout pronostics et Pick'em ; n'est pas exposé |
| `simulator` | joue des tournois et des imports par l'API publique, mesure la charge de pronostics ([simulateur](../simulateur.md)) ; `seed_demo.py` fournit les données de démonstration |
| `web`, `mobile` | clients ; n'appliquent aucune règle métier, affichent ce que renvoie l'API |

## Flux : du résultat au classement

```mermaid
sequenceDiagram
  actor A as Arbitre ou participants
  participant P as api-public
  participant D as PostgreSQL
  participant I as api-internal
  A->>P: résultat (saisi, ou déclaré puis confirmé)
  P->>P: validation, rangs, points du barème
  P->>D: transaction : verrou de l'étape, scores, places suivantes, total recalculé
  P->>P: ronde suisse suivante ou clôture de l'étape si tout est joué
  P-->>A: match terminé
  P-)A: notifications (e-mail, push)
  participant R as Redis
  P->>R: publie l’événement du tournoi
  R->>I: livre l’événement
  I->>D: recalcule les issues et écrit les changements
  I->>R: publie les invalidations
  R->>P: diffuse aux instances abonnées
  P-->>A: WebSocket, puis relecture HTTP
  Note over I,D: Un passage périodique rattrape les événements manqués
```

## Flux : tournoi importé

```mermaid
flowchart LR
  src["start.gg"] --> res["ResilientConnector<br/>débit, reprises, disjoncteur"] --> sync["SyncService<br/>bail, curseur"] --> proj["Projection en modèle local"] --> r[("Redis")]
  sync -- "lien source ↔ tournoi" --> pg[("PostgreSQL")]
  r --> api["Lectures d'api-public (lecture seule)"]
```

Les données de la source ne sont jamais écrites dans PostgreSQL.

## Sécurité

JWT d'accès court, jeton de rafraîchissement opaque à usage unique, Argon2id, TOTP, OIDC avec PKCE
([ADR-009](../adr/009-authentification-jwt-et-roles.md), [ADR-011](../adr/011-connexion-google-et-double-authentification.md)) ;
rôle relu en base pour chaque action protégée ; seules des empreintes de jetons sont stockées ; secrets
hors du dépôt ([ADR-007](../adr/007-gestion-des-secrets.md)).

## Voir aussi

[Modèle de données](modele-de-donnees.md) · [Dictionnaire](dictionnaire-donnees.md) ·
[Formats et résolution](competition.md) · [Temps réel](temps-reel.md) · [Exploitation](../exploitation/README.md)
