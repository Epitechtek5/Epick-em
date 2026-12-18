# Démonstration web des cinq tournois

Fiche de l'opérateur : présenter sur le web une ronde suisse, une double élimination, une FFA et
deux tournois importés, puis projeter le classement pendant que 2 000 spectateurs pronostiquent.
Les données viennent du [simulateur](simulateur.md), par l'API publique.

## Lancer

Il faut Docker, Rust, Node.js (versions de [demarrage.md](demarrage.md)) et un jeton start.gg dans
`STARTGG_TOKEN` (environnement ou `.env`).

```bash
loadtest/demo-web.sh              # graine 42, vitesse x60
SPEED=x8 loadtest/demo-web.sh     # plus lent : 15 s de pronostics par ronde
```

Le lanceur monte un environnement **isolé et vide** (ports à part : il cohabite avec `make demo`),
sert le web sur <http://127.0.0.1:3100>, joue les cinq tournois puis affiche l'adresse de chacun.
Le simulateur joue aussi sa ligue fictive hors ligne (*Ligue simulée demo*) : l'ignorer. Le compte
rendu est écrit dans `.demo/`, hors du dépôt. Ensuite :

- `c` lance la charge de 2 000 spectateurs (`LOAD_SPECTATORS` pour un autre nombre) ;
- `q` supprime tout : conteneurs, base, processus.

Faire un lancement à blanc avant le jury : le premier compile tout et prend plusieurs minutes.

| Compte | Adresse | Sert à |
|---|---|---|
| Organisateur (admin) | `demo.organizer@example.test` | écrans d'administration, projection |
| Spectateurs | `<pseudo>@example.test`, pseudo lu dans un classement | réponses et points personnels |

Mot de passe commun : `Simulated-Pass-2026`. Ces comptes n'existent que dans cette base jetable.

## Dérouler

Deux fenêtres : l'organisateur pour la projection, un spectateur en navigation privée.

1. **Ronde suisse** — *Direct → Ronde suisse demo*. Montrer le classement de l'étape, puis
   *Liste par ronde* : trois rondes, chacune apparie des joueurs au bilan proche.
2. **Double élimination** — *Direct → Double élimination demo*. Tableau principal, repêchage et
   grande finale ; *Voir dans le tableau* mène du dernier résultat à sa case.
3. **FFA** — *Direct → FFA demo*. Trois matchs à classement complet, points cumulés. La *Page
   publique* du tournoi montre le même résultat sans connexion.
4. **Pixel Smash #346** — *Tournois → Pixel Smash #346*.
   - *La compétition → Page d'origine* ouvre l'épreuve sur start.gg : comparer le vainqueur.
   - *Pick'em* : la question résolue et sa bonne réponse.
   - En navigation privée, se connecter avec le premier du *Classement des pronostics* : *Pick'em*
     montre sa réponse, la bonne réponse et ses points.
5. **Sunday Knight Battle! #1** — mêmes écrans.
6. **Projection sous charge** — touche `c`, puis ouvrir aussitôt l'« écran à projeter » affiché : les
   pronostics ne durent que quelques secondes. Passer en *Plein écran*, descendre au *Classement
   des spectateurs*. À la fin du match, il change sans recharger la page.

Pour montrer l'arrivée d'un résultat importé en direct, lancer avec `SPEED=x8` et garder *Tournois*
ouvert : l'import apparaît avec ses matchs à venir, puis son résultat au bout de 15 s environ.

## Résultats attendus

| Tournoi | À l'écran |
|---|---|
| Ronde suisse demo | étape terminée, 3 rondes, 12 matchs |
| Double élimination demo | étape terminée, un vainqueur en grande finale |
| FFA demo | étape terminée, 3 matchs ; en tête des spectateurs `demo.s2.zorxo51` (85), `demo.s12.lymsen60` (82), `demo.s13.briwunbri66` (80) |
| [Pixel Smash #346](https://www.start.gg/tournament/pixel-smash-346) | vainqueur identique à start.gg, question résolue |
| [Sunday Knight Battle! #1](https://www.start.gg/tournament/sunday-knight-battle-1) | vainqueur identique à start.gg, question résolue |
| Charge | 10 points par bon pronostic, 0 sinon |

Même à graine égale, seuls les scores de la FFA se répètent d'un lancement à l'autre : le serveur
tire au sort les têtes de série, et les réponses aux imports dépendent d'identifiants propres à
chaque exécution. Pour les autres, se fier au compte rendu : « 0 totaux de spectateurs faux » par
tournoi signifie que chaque score affiché est celui du barème.

## Import direct ou rejeu

| Démonstration | Mode | Ce qui est vrai |
|---|---|---|
| Pixel Smash #346, épreuve 1714660 (Super Smash Bros. Ultimate, 16 inscrits) | **rejeu** | inscrits, matchs et résultats lus sur start.gg au lancement |
| Sunday Knight Battle! #1, épreuve 1702783 (Street Fighter 6, 15 inscrits) | **rejeu** | idem |
| Import direct (facultatif) | **direct** | tournoi lu et affiché par le connecteur start.gg, sans réponse possible |

Un tournoi terminé s'importe verrouillé : personne ne peut plus y répondre. Le rejeu importe donc
d'abord la capture sans ses résultats, laisse les spectateurs répondre, puis rend la capture
complète à la synchronisation. C'est pourquoi le bandeau indique « Fichiers JSON » ; le nom
contient « rejeu » et *Page d'origine* mène à start.gg. **Le dire au jury.**

Pour montrer aussi un import direct : en organisateur, *Tournois → Imports externes*, coller l'une
des deux adresses, choisir l'épreuve et le jeu *Simulated Arena demo*. Le bandeau indique alors
« start.gg » et les questions sont indisponibles (« Le tournoi est terminé »).

## Au clavier

Tout le parcours se fait sans souris : `Tab` et `Maj+Tab` pour se déplacer, `Entrée` pour activer.

1. Sur *Direct*, `Tab` jusqu'à *Tournoi affiché*, puis `↑` `↓` pour changer de tournoi.
2. `Tab` jusqu'à *Plein écran*, `Entrée` : le bouton garde le focus. `Échap` en sort.
3. `Tab` jusqu'à *Voir dans le tableau*, `Entrée` : le focus va sur le match dans le tableau.
4. *Liste par ronde* donne le tableau sous forme de texte.

## Vérifier sans opérateur

[`verify-web.mjs`](../scripts/demo/verify-web.mjs) refait le parcours dans un vrai navigateur et
compare l'écran à l'API : cinq tournois, sources, Pick'em, clavier, puis convergence de la
projection (installation en tête du script).

```bash
node scripts/demo/verify-web.mjs walkthrough          # après les cinq tournois
node scripts/demo/verify-web.mjs projection charge1   # à lancer juste avant la touche « c »
```

### Relevé du 17 décembre 2026

Commit `f89fceb` plus les changements de cette page, graine 42. Machine : Intel Core i7-13620H,
WSL2 limité à 15 Gio, tout sur la même machine, navigateur compris (Chrome 159).

- **Parcours :** les 20 contrôles de `walkthrough` passent, clavier compris.
- **Charge :** 2 000 comptes, 2 591 écritures acceptées, 50 écritures tardives sur 50 refusées,
  aucun total faux, sur deux charges.
- **Projection :** entre la fin du match vue sur l'API et le même classement à l'écran, sans
  recharger : 1,4 s sur les deux charges. Ce ne sont pas des centiles.

Non vérifié ici : la sortie du plein écran par `Échap` dans un navigateur avec interface, et un
lecteur d'écran.

## Si quelque chose manque

| Situation | Conséquence, solution |
|---|---|
| Pas de jeton start.gg | un seul import, la ligue fictive hors ligne : **quatre** tournois, pas cinq |
| start.gg injoignable | le simulateur s'arrête à cet import et le dit ; les trois tournois internes restent consultables. Pour repartir sans réseau : `STARTGG_TOKEN= loadtest/demo-web.sh` |
| « pronostic tardif accepté » | l'horloge de la machine a reculé pendant l'attente (vu sous WSL2) : `q`, puis relancer |
| `401` en cours de route | le jeton des comptes simulés dure 15 min et n'est pas renouvelé : rester à `x8` ou plus vite, empêcher la mise en veille, relancer |
| Port occupé | `WEB_PORT`, `API_PORT`, `INTERNAL_PORT`, `PG_PORT`, `REDIS_PORT` |
| « classement non résolu » | api-internal ne tourne plus : `.demo/.api-internal.log`, puis `q` et relancer |
