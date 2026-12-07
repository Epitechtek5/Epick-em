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

Sur mobile, ouvrez **Tournois → un tournoi → Tableau**. Pour une phase à élimination en duel, touchez un match dans l’arbre ou choisissez **Afficher la liste des matchs**. Si plusieurs étapes sont compatibles, choisissez celle à consulter au-dessus de l’arbre. Une poule, un tournoi suisse ou une mêlée se consulte dans **Matchs** et **Classement**.

## Avec un compte

Tous les tournois visibles, vos préférences et vos notifications. Un tournoi importé affiche sa source
et la date de la dernière synchronisation ; si la source ne répond pas, les dernières données restent
affichées, signalées comme anciennes.

## Pronostics et Pick'em

Sur mobile, **Pronos → À jouer** ouvre les matchs encore disponibles. Vous pouvez également ouvrir un match depuis **Accueil** ou **Matchs**. Sur le web, ouvrez la fiche du match pour le pronostiquer. Depuis la fiche du tournoi, ouvrez le Pick’em pour répondre aux questions et consultez le classement pour retrouver vos points.

| | Règle |
|---|---|
| Pronostic de match | le vainqueur d'un duel (10 points, plus 5 pour un score exact en BO3 ou BO5) ou le classement d'une mêlée (5 par rang exact, 2 à un rang près) |
| Pick'em | vainqueur du tournoi (30 par défaut), meilleur marqueur ou qualifiés d'une étape (20 par défaut) |
| Fermeture | à l'heure du serveur : début prévu ou réel du match, ou échéance de la question |
| Visibilité | les choix des autres n'apparaissent qu'après la fermeture |
| Résultat | points recalculés après un résultat ou une correction, avec rattrapage périodique (30 s par défaut). Un match annulé rapporte zéro point |
| Classements | par tournoi et général |

## Temps réel

Les écrans abonnés relisent les données du tournoi après une notification WebSocket. Après une reconnexion, ils les récupèrent à nouveau pour tenir compte des changements survenus pendant la coupure. [Fonctionnement du temps réel](../architecture/temps-reel.md)
