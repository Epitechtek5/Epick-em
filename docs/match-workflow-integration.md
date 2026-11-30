# Déroulement des matchs et points des spectateurs (#161, #162)

## Répartition

- #161 est l'issue principale ; #162 porte le backend et le contrat des corrections et notifications.
- #163 et #164 portent les écrans web et mobile, réalisés dans #210.
- #200 et #201 portent pronostics et Pick'em ; leur moteur vient de #204. Il n'y a qu'un moteur de
  pronostics : ne pas en ajouter un second.

## Corrections de résultat

api-internal recalcule pronostics, réponses de Pick'em et classements des spectateurs, tournois terminés
compris (`RESOLVE_INTERVAL_SECS`, 30 s par défaut). Les points sont remplacés, jamais incrémentés.

La résolution locale lit un instantané cohérent de la compétition. Sa publication prend les mêmes verrous
qu'une correction et vérifie la révision : une résolution périmée est refusée, le passage suivant
recommence. Elle ne peut donc pas écraser une résolution postérieure à une correction.

Corriger une demi-finale peut rouvrir une finale commencée ou terminée : ses points reviennent à zéro, en
attente d'un nouveau résultat officiel. Un match archivé donne `void`. Les questions sont recalculées
d'après les classements et qualifications corrigés. Le meilleur marqueur d'un tournoi rouvert reste en
attente jusqu'à sa nouvelle clôture.

Une correction ne rouvre jamais un pronostic déjà fermé : la migration `0021-preserve-spectator-locks.yaml`
garde ces verrous pour les matchs touchés, et pour le Pick'em quand un tournoi terminé est rouvert. Les
lectures exposent ce verrou ; déclencheurs SQL et store en mémoire refusent modifications et suppressions
quel que soit le client. La migration a un retour arrière et ne réécrit aucun changement antérieur.

## Notifications et limite de déploiement

Le moteur existant gère convocations, planning, déclarations, demandes de confirmation, litiges, décisions
et corrections : préférences respectées, destinataires résolus, textes fr/en/es, lien vers le match. Une
opération rejouée garde la même clé.

Les tests d'intégration passent par de vraies requêtes HTTP, avec `MemoryMailer` et `MemoryPush` : livraison
localisée, sans doublon. Ils ne prouvent pas la livraison par Expo, FCM, APNs ou un vrai fournisseur
d'e-mails : ces vérifications (fournisseurs, builds signés, réception au premier plan, en arrière-plan et
application fermée) sont suivies par #212 et ne sont pas acquises.

## Vérification d'origine

Formatage, clippy et tests du workspace (`--include-ignored`) sur PostgreSQL et Redis isolés ; migration,
retour arrière de 0021 et nouvelle migration ; typage, build et 556 tests web au moment de #162. Scénarios :
résultat confirmé, tournoi terminé, vainqueur corrigé, points recalculés, classement inversé, correction
rejouée, résolution périmée refusée, notifications, finale rouverte qui garde ses verrous et perd ses
anciens points, protections PostgreSQL.
