# Audit d'accessibilité

Référentiel visé : WCAG 2.2 niveau AA. **Aucune conformité n'est revendiquée** : les essais humains avec
technologies d'assistance restent à faire. Déclaration publique : page `/accessibility` du site.

## Web — mesures du 30 novembre 2026

| | |
|---|---|
| Plateforme | `make demo` local, données de démonstration, commit `1158322` plus les corrections ci-dessous |
| Navigateur | Chromium 153.0.8010.12 sans interface, 1280 × 900, interface en français |
| Outil | axe-core 4.14.0, étiquettes WCAG 2.0, 2.1 et 2.2 A et AA |
| Étendue | 28 écrans × 2 thèmes = 56 rendus : connexion, inscription, mot de passe, compte, jeux, statistiques, équipes, invitations, tournois (liste, création, import, détail, public), étapes, tableaux, matchs |
| Script | [`audit-web.mjs`](../../scripts/accessibilite/audit-web.mjs) (reproductible) |
| Résultats bruts | [avant](resultats/web-2026-11-30-avant.json), [après](resultats/web-2026-11-30-apres.json) |

| Mesure | Avant | Après |
|---|---|---|
| Violations axe (règle × rendu) | **92** | **0** |
| Contraste insuffisant (éléments) | 100 | 0 |
| Nom accessible sans le texte visible (éléments) | 136 | 0 |
| Écrans où le lien d'évitement est masqué | 28 | 0 |
| Dialogues qui rendent le focus (sur 2) | 0 | 2 |
| Écrans qui débordent à 320 px | 2 | 0 |
| Arrêts de tabulation sans nom, invisibles ou sans changement visuel | 0 | 0 |
| Piège clavier | 0¹ | 0 |

¹ Le premier script en signalait deux à tort : champs date à plusieurs arrêts internes.

### Constats

| # | Constat | Critère | Gravité | État |
|---|---|---|---|---|
| W1 | Lien d'évitement peint **sous** l'en-tête collant : invisible au focus | 2.4.1, 2.4.11 | élevée | corrigé (`AppShell`) |
| W2 | Anneau de focus à 1,5:1 (clair) et 1,9:1 (sombre) ² | 1.4.11, 2.4.7 | élevée | corrigé : contour de 2 px, 9,2:1 et 10,7:1 (`index.css`) |
| W3 | Violet de marque en texte à 1,6–2:1 en thème sombre (liens, onglet actif) | 1.4.3 | élevée | corrigé : jeton `primary-text`, 8,2:1 au moins sur les fonds mesurés |
| W4 | Focus perdu à la fermeture des dialogues | 2.4.3 | élevée | corrigé (`alert-dialog`) et testé |
| W5 | Rouge sur fond rosé à 4,0:1 | 1.4.3 | moyenne | corrigé : `destructive-text`, 5,4:1 |
| W6 | Texte secondaire à 4,3:1 sur fonds teintés | 1.4.3 | moyenne | corrigé : 5,0:1 |
| W7 | Matchs annulés estompés (3,2:1) | 1.4.3 | moyenne | corrigé : bord pointillé, texte plein |
| W8 | Nom accessible différent du libellé : langue, statistiques, statut d'un inscrit, invitation | 2.5.3 | moyenne | corrigé en fr, en, es |
| W9 | Cartes du tableau : nom très différent du contenu | 2.5.3 | moyenne | corrigé : description complète, visuel masqué aux lecteurs |
| W10 | Bascule de vue du tableau plus large que 320 px | 1.4.10 | faible | corrigé |
| W11 | 285 éléments « incomplets » : contraste sur dégradé, indécidable par l'outil | 1.4.3 | à surveiller | calculé sur les extrêmes du bandeau : 5,0:1 au minimum ; autres superpositions à vérifier à l'œil |
| W12 | Bordure des champs à 1,3:1 en thème clair ² | 1.4.11 | moyenne | **ouvert** : champs identifiés par leur libellé ; assombrir `input` demande un accord de design |
| W13 | Images d'utilisateurs sans description possible | 1.1.1 | moyenne | **ouvert** |
| W14 | Annonces groupées des mises à jour en direct | 4.1.3 | — | WebSocket absent de la version auditée. Vérifier les annonces au lecteur d’écran sur la version intégrée. |

² Calculé depuis les jetons, non mesuré dans le rendu.

### Couverture demandée

| Sujet | Vérifié | Reste |
|---|---|---|
| Formulaires, libellés, erreurs | axe, tests par rôle et libellé | annonces réelles |
| Navigation, focus, clavier | script : tous les arrêts, lien d'évitement, changement de page, dialogues | parcours humain complet |
| Contraste | axe, deux thèmes | dégradés, états survol et désactivé |
| Annonces de statut | présence des rôles `status` et `alert` (tests) | annonce réelle |
| Tableau dynamique | nom de chaque match, zone défilante au clavier, liste équivalente, 320 px | compréhension au lecteur d'écran |

Le parcours clavier est **scripté** : il vérifie des propriétés, pas l'expérience d'une personne.

## Mobile — mesures du 30 novembre 2026

| Vérification | Résultat |
|---|---|
| `__tests__/accessibility.test.tsx` : rôles, noms, libellés et erreurs de 4 écrans d'authentification | 5 tests sur 5 |
| Suite Jest complète | 464 sur 464 |
| Contraste des jetons (calcul) | M1 et M2 corrigés |

| # | Constat | Gravité | État |
|---|---|---|---|
| M1 | Texte violet à 2,2:1 en thème sombre (`text-primary`) | élevée | corrigé : `primary-text`, 10,7:1 sur le fond |
| M2 | Texte secondaire à 4,35:1 sur `muted` | moyenne | corrigé : 5,0:1 |
| M3 | Écrans hors authentification sans assertion dédiée | moyenne | **ouvert** |
| M4 | Aucun essai sur appareil ou émulateur | élevée | **ouvert** |

## Essais manuels

Aucun n'est consigné. « À faire » ne devient « Conforme » qu'après usage réel de la technologie citée.

| Essai | État | À consigner |
|---|---|---|
| Parcours web au clavier seul, par une personne | à faire | commit, navigateur, ordre, pièges, échecs |
| NVDA + Firefox | à faire | versions, annonces réelles, titres, repères, tableaux, erreurs |
| VoiceOver + Safari | à faire | idem |
| TalkBack (Android) | à faire | APK, appareil, versions, ordre, rôles, cibles, texte à 200 % |
| VoiceOver (iOS) | à faire | build, appareil, versions, idem |
| Contraste à l'œil (dégradés, états) | à faire | couples mesurés |

Parcours à suivre : connexion → liste → tournoi → inscription → étape → tableau (graphique, puis liste) →
match → déclaration d'un résultat → compte (langue, thème) ; provoquer une erreur de formulaire, ouvrir et
fermer un dialogue. Noter : date, testeur, révision, attendu, observé, gravité, issue liée.

## Refaire l'audit

`make demo`, puis suivre l'en-tête du script. Mettre à jour ce fichier, les résultats **et** la déclaration
(`web/src/pages/AccessibilityPage.tsx`, textes `accessibility.*` en trois langues).
