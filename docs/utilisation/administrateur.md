# Guide de l'administrateur

Deux niveaux de droits :

| Rôle | Portée | Peut |
|---|---|---|
| Administrateur de la plateforme (`admin`) | tout | gérer comptes, jeux, statistiques, imports, et tous les tournois |
| Propriétaire ou administrateur **d'un tournoi** | ce tournoi | configurer, gérer inscriptions, étapes et matchs ; le propriétaire désigne les rôles, transfère ou supprime |
| Arbitre **d'un tournoi** | ce tournoi | pointer les inscrits et saisir les résultats |
| Observateur (`watcher`) | tout, en lecture | voir aussi les tournois sur invitation, sans droit de gestion |

Les chemins ci-dessous correspondent au web. La plupart de ces actions sont aussi disponibles sur mobile. **Profil** regroupe l’administration des utilisateurs, des jeux et des statistiques pour les administrateurs de la plateforme. Ouvrez **Tournois → un tournoi → Aperçu** pour retrouver la gestion autorisée de cette compétition. Depuis la fiche d’un match, **Suivi** donne accès aux déclarations, aux litiges et aux corrections selon vos droits.

## Préparer

1. **Jeux** : *Jeux → Créer*. Liez ensuite les **statistiques** du jeu (valeur, pourcentage, choix,
   MVP). Le barème d'un tournoi ne peut utiliser que les statistiques numériques de son jeu.
2. **Tournoi** : *Tournois → Créer*. Dates, participants solo ou équipes, capacité, mode (en
   ligne, sur place, hybride), visibilité (public ou sur invitation), politique d'inscription
   (ouverte ou sur approbation), liste d'attente, pointage, champs du formulaire. Un tournoi se
   duplique ou s'enregistre comme **modèle**.
3. **Barème** : points par statistique, linéaires ou par table.
4. **Étapes** : format, groupes, qualifiés, têtes de série, séries BO1/BO3/BO5, départages
   ([détail des formats](../architecture/competition.md)). L'aperçu signale un chaînage invalide : la
   première étape accueille la capacité du tournoi, chaque étape les qualifiés de la précédente, la
   dernière ne garde qu'un vainqueur.

## Ouvrir et lancer

`Brouillon → Inscriptions → En cours → Terminé` (annulation possible avant la fin). Pendant les
inscriptions : approuver ou refuser, gérer la liste d'attente, pointer. Le lancement exige au moins
deux inscrits actifs, des équipes complètes et un chaînage valide ; barème et étapes sont alors figés.

## Faire jouer

1. **Lancer l'étape** : les groupes sont remplis selon les têtes de série.
2. **Générer les matchs** après aperçu. En suisse, la ronde suivante se crée seule après
   une saisie directe, sinon demandez-la ; si une revanche est inévitable, il faut l'accepter.
3. **Planifier** une ronde, appeler les joueurs, noter retards et absences.
4. **Résultats** : soit vous les saisissez, soit les participants les déclarent et l'adversaire confirme.
   En cas de désaccord, un **litige** s'ouvre, avec preuves (PNG, JPEG, PDF, 5 Mio) ; vous tranchez avec
   un motif.
5. Le vainqueur avance, les points et classements se recalculent, l'étape se clôture et la suivante
   s'ouvre seule quand c'est possible.

## Corriger

Un match terminé ne se modifie pas : utilisez **Corriger le résultat**. L'aperçu liste les matchs en
aval affectés ; confirmer les réinitialise ou les archive et garde l'historique. Les pronostics déjà
fermés ne rouvrent jamais.

## Importer

- **Fichiers** JSON ou CSV (jeux, statistiques, équipes, tournois) : les tournois passent par un aperçu
  complet et une confirmation ([formats](../api-public.md)).
- **start.gg** : *Imports externes*, coller l'adresse, choisir les épreuves. Le tournoi importé est en
  lecture seule et se synchronise seul. Nécessite `STARTGG_TOKEN`.

## Pick'em

Sur le web, ouvrez le Pick’em du tournoi pour créer une question sur le vainqueur, le meilleur marqueur ou les qualifiés d’une étape. L’écran propose les modèles compatibles avec les données du tournoi. Vous pouvez modifier ou supprimer une question avant son heure d’ouverture.
