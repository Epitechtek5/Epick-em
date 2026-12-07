# Guide de design

Une identité, trois interfaces : web, mobile et tableau de bord. Les jetons sont dans
[`web/src/index.css`](../web/src/index.css) et [`mobile/src/theme/colors.ts`](../mobile/src/theme/colors.ts) ;
ne pas écrire de couleur en dur quand un jeton existe.

## Logo

<img src="../assets/Epickem-logo.svg" alt="Logo Epick'em : un trophée violet surmonté d'une couronne" width="96">

Un trophée couronné, en dégradé violet. Fichiers : `assets/Epickem-logo.svg` (source, copié dans
`web/public/brand/`) et `.png` (icône et écran de démarrage mobiles). Le garder entier, sans le
déformer ni le recolorer, sur fond clair ou sombre uni, à 24 px au moins, avec une marge d'un quart de
sa largeur. À côté du nom « Epick'em », il est décoratif (`alt=""`).

## Couleurs

| Jeton | Clair | Sombre | Usage |
|---|---|---|---|
| `background` / `foreground` | `#ffffff` / `#0a0a0a` | `#0a0a0a` / `#fafafa` | page et texte |
| `card` | `#ffffff` | `#171717` | sections, tuiles |
| `primary` / `primary-foreground` | `#7008e7` / `#f5f3ff` | `#5d0ec0` / `#f5f3ff` | **fond** des actions principales |
| `primary-text` | `#7008e7` | `#c4b4ff` | **texte** violet et liens (classe `text-primary`) |
| `muted-foreground` | `#696969` | `#a1a1a1` | texte secondaire |
| `destructive` (texte web : `destructive-text`) | `#e7000b` (`#c10007`) | `#ff6467` | suppression, erreur |
| `focus-ring` (web) | `#5d0ec0` | `#c4b4ff` (blanc sur un bandeau) | contour de focus |

Bandeau de page : dégradé `violet-600 → violet-700 → fuchsia-700`, texte blanc. États : violet (en
cours), émeraude (victoire, ouvert), ambre (attention), ciel (information), rouge (échec) — **toujours
avec un libellé**. Thèmes clair, sombre et système partout.

## Typographie, espacement, formes

| | Web | Mobile |
|---|---|---|
| Police | Inter Variable | police du système |
| Titre de page / section / texte / aide | 30–36 / 18 / 14–16 / 12–14 px | 24–36 / 18–20 / 16 / 12–14 |
| Pas d'espacement | 4 px (échelle Tailwind ; 24 px entre sections, 16–24 px dans une carte) | idem |
| Arrondi | base 7,2 px ; cartes 13 px, bandeau 16 px | base 7,2 |

Un seul `h1` par page, niveaux sans saut. Chiffres alignés (`tabular-nums`) pour scores et points.

## Icônes et composants

Icônes **Hugeicons** (libre, trait), 16–20 px, la même pour la même notion ; décoratives
(`aria-hidden`) à côté d'un texte, avec nom accessible quand elles sont seules. Composants partagés :
web `components/ui/` et `components/common/page-blocks.tsx` (`PageHero`, `SectionCard`, `FactTile`,
`EmptyState`, `FormSection`) ; mobile `src/components/ui/`.

## Principes d'accessibilité

1. Contraste 4,5:1 pour le texte, 3:1 pour les contours utiles et le focus, mesuré dans les deux thèmes.
2. Jamais la couleur seule : libellé, icône ou motif (le lien « perdant » du tableau est en pointillés).
3. Tout au clavier, focus visible et jamais masqué ; il revient à son origine après un dialogue.
4. Le nom accessible contient le texte visible. Erreurs liées au champ, résumées et annoncées.
5. Cibles d'au moins 24 px sur le web, 44 pt sur mobile. Animations réduites si le système le demande.
6. Toute vue graphique a un équivalent en texte (tableau d'élimination ↔ liste par tour).

## Exemples

**Web** — bandeau, cartes et filtres ; match en thème sombre.

![Liste des tournois, thème clair : bandeau violet, filtres, cartes de tournois](captures/tournois-light.png)
![Détail d'un match, thème sombre : tuiles d'informations et suivi du match](captures/match-double-dark.png)

**Tableau de bord** — l'accueil connecté (`HomePage`, `DashboardSection`) : raccourcis puis blocs
« En direct », « Pronostics », « Classement », « Groupes ». Les blocs Pronostics et Classement affichent les données du compte et se mettent à jour en direct. Les blocs En direct et Groupes affichent encore « Bientôt disponible ». Le tableau de bord plein écran pour projection
(#247) **n'existe pas encore** : il reprendra ces jetons, en thème sombre, texte d'au moins 24 px,
sans information portée par la seule animation.

![Accueil connecté, thème clair : raccourcis et blocs du tableau de bord](captures/accueil-light.png)

**Mobile** — mêmes jetons, composants `src/components/ui/`, onglets Jeux, Équipes, Tournois,
Invitations, Utilisateurs et Profil ; un écran = un titre, une action principale en bas ou en tête de
section. Aucune capture : l'application n'a pas pu être lancée sur un appareil ou un émulateur pour ce
guide, et nous n'en fabriquons pas.
