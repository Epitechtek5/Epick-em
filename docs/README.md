# Documentation d'Epick'em

| Vous voulez… | Lisez |
|---|---|
| lancer la plateforme | [demarrage.md](demarrage.md) |
| utiliser Epick'em | [administrateur](utilisation/administrateur.md), [joueur](utilisation/joueur.md), [spectateur](utilisation/spectateur.md) |
| comprendre l'architecture | [architecture/](architecture/README.md), [modèle de données](architecture/modele-de-donnees.md), [dictionnaire](architecture/dictionnaire-donnees.md), [formats et résolution](architecture/competition.md), [temps réel](architecture/temps-reel.md), [ADR](adr/README.md) |
| appeler l'API | [api-public.md](api-public.md) |
| ajouter un format de tournoi ou un modèle de Pick'em | [developpement/etendre.md](developpement/etendre.md) |
| ajouter une source de tournois | [connecteurs.md](connecteurs.md) |
| déployer et exploiter | [exploitation/](exploitation/README.md) |
| suivre l'identité visuelle | [guide-design.md](guide-design.md) |
| tester, connaître les limites | [qualite-et-performance.md](qualite-et-performance.md), [accessibilité](accessibilite/audit.md) |
| présenter la démonstration web des cinq tournois | [demonstration-web.md](demonstration-web.md) |
| simuler des tournois, mesurer la charge | [simulateur.md](simulateur.md), [tests de charge](exploitation/tests-de-charge.md) |
| notifications et e-mails | [notifications.md](notifications.md), [emails/](../emails/README.md) |
| matchs, litiges et corrections | [match-workflow-integration.md](match-workflow-integration.md) |
| licences et outils d'IA | [licences.md](licences.md), [ia.md](ia.md) |

## Langue et termes

La documentation est en **français** ; les identifiants de code, noms de routes, valeurs et termes
techniques établis (*webhook*, *bye*, *Pick'em*, *seed*…) restent tels quels. Exception : `mobile/`,
documenté en anglais ([`mobile/AGENTS.md`](../mobile/AGENTS.md)), choix confirmé par l'équipe le
30 novembre 2026. Les commentaires de code suivent la langue du fichier.

| Terme retenu | Sens | Dans le code |
|---|---|---|
| tournoi, étape, groupe, match, partie | du plus grand au plus petit ; une *partie* est une manche d'une série BO3/BO5 | `tournaments`, `step`, `step_group`, `match`, `match_game` |
| ronde ou tour | rang d'un match dans la compétition, jamais un numéro de partie | `round` |
| inscrit | joueur ou équipe dans un tournoi | `tournament_participant` |
| tête de série | rang de départ dans une étape | `seed` |
| exempt (*bye*) | passe sans jouer | `bye` |
| départage | ordre des ex æquo | `tiebreak` |
| pronostic / question de Pick'em | choix d'un spectateur sur un match / sur le tournoi | `prediction` / `pickem_question` |
