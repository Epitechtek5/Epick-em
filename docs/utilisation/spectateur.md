# Guide du spectateur

## Sans compte

Les tournois **publics** et lancés se consultent sans connexion (*Tournois publics*, web et mobile) :
informations, inscrits, étapes, matchs, tableau et classements. Les tournois sur invitation n'y
figurent pas.

![Page publique d'un tournoi, sans connexion](../captures/tournoi-public-light.png)

## Suivre un tableau

La vue graphique défile dans sa zone (flèches du clavier), se zoome et s'ajuste à la largeur ; trait
plein : le vainqueur avance, pointillés : le perdant descend. **Liste par tour** donne la même
information en texte.

![Tableau d'élimination : vue graphique et bascule vers la liste par tour](../captures/tableau-elimination-light.png)

## Avec un compte

Tous les tournois visibles, vos préférences et vos notifications. Un tournoi importé affiche sa source
et la date de la dernière synchronisation ; si la source ne répond pas, les dernières données restent
affichées, signalées comme anciennes.

## Pronostics et Pick'em

Les règles sont en service **dans l'API** ; les écrans web et mobile ne sont **pas encore livrés**
(#202, #203) et l'accueil les annonce comme « bientôt disponibles ».

| | Règle |
|---|---|
| Pronostic de match | le vainqueur d'un duel (10 points) ou le classement d'une mêlée (5 par rang exact, 2 à un rang près) |
| Pick'em | vainqueur du tournoi (30 par défaut), meilleur marqueur ou qualifiés d'une étape (20 par défaut) |
| Fermeture | à l'heure du serveur : début prévu ou réel du match, ou échéance de la question |
| Visibilité | les choix des autres n'apparaissent qu'après la fermeture |
| Résultat | points recalculés toutes les 30 s, et après une correction ; match annulé : aucun point |
| Classements | par tournoi et général |

## Temps réel

Les pages se relisent à l'ouverture et avec **Actualiser** : il n'y a pas encore de mise à jour
poussée au navigateur ([état du temps réel](../architecture/temps-reel.md)).
