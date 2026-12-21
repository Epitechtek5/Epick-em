# Simulateur

Le binaire `simulator` (crate `backend/crates/simulator`, voir [ADR-004](adr/004-simulateur.md))
joue des tournois complets **par l'API publique**, comme une application : un organisateur fictif
crée et arbitre, des joueurs fictifs s'inscrivent et jouent, des spectateurs fictifs pronostiquent
avant les échéances fixées **côté serveur**. Les points, les verrouillages et les classements
mesurés sont donc ceux du produit.

## Lancer

Le plus simple est l'environnement isolé et jetable, qui monte PostgreSQL et Redis en conteneurs,
applique les migrations et lance api-public et api-internal en release (la résolution des
pronostics tourne dans api-internal), puis supprime tout à la sortie :

```bash
loadtest/simulate-local.sh --scenario demo  --seed 42 --speed x60       # accéléré
loadtest/simulate-local.sh --scenario quick --seed 42 --speed realtime  # temps réel
loadtest/simulate-local.sh --scenario teams --seed 42 --players 8      # quatre duos
loadtest/simulate-local.sh --scenario load  --seed 42 --spectators 2000 --concurrency 64
```

Le compte rendu Markdown est écrit dans `loadtest/results/simulator-<date>.md`. Le code de sortie
est non nul si un total de spectateur est faux ou si un contrôle de la charge échoue.

Pour la démonstration web, avec le site et l'écran à projeter : `loadtest/demo-web.sh`
([guide de l'opérateur](demonstration-web.md)).

Contre une pile déjà lancée (api-public **et** api-internal) :

```bash
cargo run --release -p simulator -- --scenario quick --seed 42 \
  --target http://127.0.0.1:8080 --database-url postgres://…   # DATABASE_URL par défaut
```

Une cible qui n'est pas sur la machine (`localhost`, `127.0.0.1`, `::1`) est refusée sans
`--allow-remote`.

## Scénarios

| Scénario | Ce qui est joué |
|---|---|
| `swiss` | une ronde suisse (3 rondes, duels) |
| `double-elim` | une double élimination (duels, repêchage, grande finale) |
| `ffa` | une poule FFA (3 matchs à classement complet) |
| `teams` | une poule en duels entre équipes de deux joueurs fictifs |
| `quick` | une poule FFA à 4 joueurs : le tournoi simulé du nouvel arrivant |
| `demo` | les trois formats internes, puis, avec `--json-dir`, la ligue importée hors ligne et les rejeux start.gg demandés |
| `load` | des milliers de comptes qui pronostiquent le même match ouvert ([mesures](exploitation/tests-de-charge.md#charge-de-pronostics-sur-un-match-simulateur)) |

Avec `teams`, `--players` compte les joueurs, pas les équipes. Choisir un nombre pair de 4 à 128.
Chaque capitaine crée une équipe globale, l'administrateur ajoute son coéquipier, puis le capitaine
copie cet effectif dans le tournoi et l'inscrit. Chaque duo affronte les autres une fois.
Son niveau est la moyenne des niveaux de ses deux joueurs et les statistiques sont saisies par
équipe. Le compte rendu reprend le classement public des équipes. Pour huit joueurs, on obtient
quatre duos et six matchs en trois rondes. Les scénarios solo restent indépendants.

Chaque tournoi interne se joue **vague après vague** : les matchs prêts de la plus petite ronde
reçoivent une heure (`scheduled_at`) qui ferme leurs pronostics côté serveur ; les spectateurs
pronostiquent avant ; une écriture envoyée après l'heure doit être refusée (`409`) ; puis
l'organisateur saisit les résultats, avec des statistiques par joueur (kills, morts) cohérentes avec
le rang, et termine le match. Le niveau caché de chaque joueur décide, bruité par le tirage, de
l'issue des matchs ; les spectateurs pronostiquent avec le même biais.

## Options

| Option | Rôle | Défaut |
|---|---|---|
| `--target URL` | API publique | `http://127.0.0.1:8080` |
| `--database-url URL` | base d'api-public, pour créer les comptes | `DATABASE_URL` |
| `--seed N` | graine de tous les tirages | `1` |
| `--speed realtime\|xN` | vitesse : fenêtre de pronostic de 2 min par vague en temps réel, divisée par `N` (2 s au moins) | `x60` |
| `--tag TEXTE` | préfixe des comptes et des noms | unique par exécution |
| `--players N`, `--spectators N` | acteurs | 8 et 20 ; `quick` : 4 ; `load` : 2 000 spectateurs |
| `--concurrency N` | écritures simultanées au plus | `64` |
| `--json-dir CHEMIN` | `EXTERNAL_JSON_DIR` du serveur : ligue hors ligne et rejeux | — |
| `--startgg URL[#ÉPREUVE]` | tournoi start.gg terminé à rejouer (répétable) | — |
| `--report CHEMIN` | compte rendu Markdown | — |
| `--settle-timeout S` | attente maximale de la résolution | `60` |

## Comptes fictifs

Aucune donnée réelle : des pseudos tirés de syllabes (`r1a2b3.s12.kazor42`) et des adresses
`@example.test`, qui ne reçoivent aucun courrier. L'inscription par l'API est limitée à 30 par
adresse IP et par heure : les comptes sont donc créés **directement en base**, déjà vérifiés, avec
une même empreinte Argon2 (`Simulated-Pass-2026`), et l'organisateur est promu administrateur.
Ils se connectent ensuite par `POST /login`. Cette mise en place n'est jamais mesurée.

## Reproductibilité

Un même `--seed` rejoue les mêmes choix : niveaux des joueurs, issues et statistiques des matchs,
pronostics et réponses. Les tirages dépendent du nom de chaque acteur **sans** le préfixe de
l'exécution, et les participants sont ordonnés par nom avant chaque tirage : deux exécutions de
même graine, avec des préfixes différents, donnent les mêmes classements et les mêmes points
(test `a_seed_replays_the_same_tournament`).

## Tournois importés

Un import se joue en deux temps, comme une source qui avance :

1. un instantané **d'avant le verrouillage** (matchs à venir, sans score ni classement) est écrit
   dans `--json-dir` et importé par le connecteur jsonfile ;
2. les spectateurs pronostiquent les matchs dont les deux participants sont connus et répondent à
   la question Pick'em « vainqueur du tournoi », fermée à l'heure fixée ;
3. l'instantané **final** remplace le premier ; une synchronisation (`POST
   /external-tournaments/{id}/sync`) l'importe, la résolution règle les points.

Deux sources :

- **Ligue simulée hors ligne** : les fixtures `backend/crates/simulator/fixtures/league-ongoing.json`
  et `league-final.json` (quatre équipes fictives, demi-finales puis finale). Elle sert aux tests,
  sans réseau.
- **Rejeu d'un vrai tournoi start.gg terminé** (`--startgg`, `STARTGG_TOKEN` dans l'environnement du
  simulateur) : le simulateur lit le tournoi chez start.gg avec le connecteur du dépôt, puis en tire
  l'instantané d'avant le verrouillage en effaçant résultats, horaires et classement, et en ne
  gardant chaque inscrit qu'à son premier match de chaque groupe (rien ne dit qui a gagné). Un
  tournoi start.gg terminé importé tel quel arrive verrouillé (matchs joués, Pick'em fermé) : seul
  ce rejeu permet des réponses avant le verrouillage puis un résultat de la source qui les règle.
  Le nom importé et le compte rendu gardent l'URL, l'épreuve et le nom d'origine. Un rejeu est
  limité à une épreuve de 64 inscrits.

```bash
STARTGG_TOKEN=… loadtest/simulate-local.sh --scenario demo --seed 42 --speed x60 \
  --startgg https://www.start.gg/tournament/<slug-1> \
  --startgg https://www.start.gg/tournament/<slug-2>#<épreuve>
```

## Contrôles

À la fin de chaque tournoi et de chaque import, le simulateur relit le classement des spectateurs
et compare **chaque total** à celui qu'il attend : il connaît chaque pronostic, chaque réponse et
chaque résultat, et applique le barème lu sur le serveur (`GET
/tournaments/{id}/prediction-config`, points de la question). Le compte rendu donne le nombre de
totaux faux ; un seul fait échouer l'exécution. La charge vérifie aussi le nombre d'auteurs
distincts relu sur le serveur et le refus de toutes les écritures tardives.

## Tests

`cargo test -p simulator` joue `demo` (avec un rejeu au format start.gg servi hors ligne), `quick`
deux fois avec la même graine, et une charge de 150 comptes contre une vraie API publique en
mémoire servie en HTTP sur un port local, avec une boucle de résolution à la place d'api-internal.
Le test PostgreSQL de la création des comptes est ignoré sans `DATABASE_URL` (`--include-ignored`).
