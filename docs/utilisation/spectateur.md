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

Sur mobile, ouvrez **Pronos → À jouer**. Vous pouvez aussi ouvrir un match depuis **Accueil**
ou **Matchs**. La carte affiche le barème et l’échéance. Pour un duel, choisissez le vainqueur.
Si le tournoi le permet, ajoutez le score exact de la série dans l’ordre vainqueur–adversaire,
par exemple **2–1** en BO3. En mêlée, choisissez les participants dans l’ordre prévu.

Depuis **Tournois → fiche du tournoi**, ouvrez le **Pronostic du tableau** quand une phase
d’élimination le propose. Choisissez un vainqueur pour chaque match, tour par tour. Les choix
du tour suivant dépendent de ceux des tours précédents. Si vous modifiez un vainqueur,
complétez à nouveau les choix devenus invalides. Le bouton **Enregistrer le tableau** est
disponible quand tous les matchs nécessaires sont renseignés. Rouvrez le tableau pour voir
vos choix, le détail par tour et les points attribués. Les photos et logos disponibles
accompagnent les noms. En l’absence d’image, un emblème identifie le participant.

Dans le **Pick’em**, chaque carte indique la portée de la question, les points et l’échéance.
Répondez selon le format demandé :

- choisir un participant pour le vainqueur ou le meilleur marqueur, ou plusieurs qualifiés
- choisir une option du jeu, par exemple une carte
- saisir un nombre entier positif ou nul
- attribuer une place à chaque participant du classement, sans doublon
- sélectionner **Oui** ou **Non**

Une compétition importée propose les questions que sa source permet de résoudre. Après
l’échéance d’un match, d’une phase ou d’une question, le serveur conserve votre dernier
choix enregistré. Le détail affiche les résultats, les points recalculés après une correction
et le motif des questions annulées. Les classements sont accessibles par tournoi et au général.

## Temps réel

Les écrans abonnés relisent les données du tournoi après une notification WebSocket. Après une reconnexion, ils les récupèrent à nouveau pour tenir compte des changements survenus pendant la coupure. [Fonctionnement du temps réel](../architecture/temps-reel.md)
