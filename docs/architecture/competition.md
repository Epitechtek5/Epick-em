# Formats et résolution des résultats

Règles complètes côté API : [api-public.md](../api-public.md), sections *Étapes* à *Statistiques à choix*.

## Formats

| Format | Type de match | Groupes | Génération | Fin de l'étape |
|---|---|---|---|---|
| Poules `pool` | `duel` | 1 ou plus | toutes contre toutes, `matches_per_group` fois (emplacements inversés une fois sur deux) | tous les matchs joués |
| Poules `pool` | `ffa` | 1 ou plus | `matches_per_group` manches de tout le groupe | idem |
| Suisse `swiss` | `duel` | 1 | une ronde à la fois selon le classement, sans revanche si possible, exempt si impair | dernière ronde jouée |
| Élimination simple `single_elim` | `duel` | 1 | tableau complet ; hors puissance de 2, les meilleures têtes de série sont exemptes du premier tour | finale jouée |
| Double élimination `double_elim` | `duel` | 1 | vainqueurs, perdants, grande finale et manche de *reset* | grande finale, ou reset s'il a lieu |

Chaque étape fixe aussi : têtes de série (`random`, `manual`, `ranking`), placement des qualifiés
(`random`, `rank`, `group_rank`), série BO1/BO3/BO5 (par ronde au besoin), barème propre facultatif.

## Du score au classement

1. **Points du match** : barème du tournoi (linéaire ou par table) appliqué aux statistiques, **ou**
   barème de l'étape s'il existe (victoire/nul/défaite, ou points par place) : jamais les deux.
2. **Rangs et issues** : donnés, sinon déduits des points ; première place partagée = nul. En BO3/BO5, ils
   viennent des parties gagnées, et le match se termine dès la majorité.
3. **Progression** : le vainqueur (et le perdant en double élimination) est placé ; le reset est annulé si
   le finaliste invaincu gagne.
4. **Total d'étape** : recalculé en base depuis les matchs terminés, sous le verrou de l'étape : deux fins
   simultanées ne perdent rien.
5. **Classement** : points, puis départages dans l'ordre choisi, puis ordre d'inscription.
   En élimination : le tour atteint passe avant.
6. **Ronde suisse** : la suivante se génère seule après une fin saisie par l'organisation ; après une série par
   parties ou une déclaration confirmée, la demander.
7. **Clôture** : les `advance_per_group` premiers sont qualifiés ; l'étape suivante s'ouvre si elle le peut.

| Départage | Calcul |
|---|---|
| `head_to_head` | mini-classement entre les ex æquo |
| `game_differential` | parties gagnées moins perdues (ou victoires moins défaites) |
| `buchholz` | somme des points des adversaires |

## Déclaration, litige, correction

```mermaid
stateDiagram-v2
  [*] --> Programmé
  Programmé --> EnCours
  EnCours --> Déclaré : un participant déclare
  Déclaré --> Terminé : confirmations
  Déclaré --> Litige : désaccord
  Litige --> Terminé : décision motivée
  EnCours --> Terminé : saisie par l'organisation
  Terminé --> Terminé : correction (aperçu, motif)
```

Tant qu'une déclaration ou un litige attend, le match ne peut pas être terminé autrement. Une correction
rejoue la suite dans une projection isolée, puis l'applique en une fois si rien n'a changé entre-temps.

## Pronostics et Pick'em

`resolution::resolve_tournament` relit tout l'état et recalcule chaque issue
(`pending`, `correct`, `partial`, `incorrect`, `void`) : rejouer ne compte rien deux fois, une correction
est reprise au passage suivant. Barème : [guide du spectateur](../utilisation/spectateur.md) ; modèles :
[pickem.md](../pickem.md).
