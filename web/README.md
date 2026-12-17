# web

Front web d'Epick'em : React 19 + TypeScript, [Vite](https://vite.dev), [Tailwind CSS v4](https://tailwindcss.com) et [shadcn/ui](https://ui.shadcn.com) (preset `b5vnF8h2A` : base Radix UI, style nova, thème violet, icônes Hugeicons, police Inter).

## Commandes

Prérequis : Node.js 22+.

```sh
npm ci            # installe les dépendances (lockfile)
npm run dev       # serveur de dev sur http://localhost:5173
npm run lint      # oxlint
npm test          # vitest (une seule exécution)
npm run test:coverage  # couverture des lignes, seuil global de 95 %, rapports dans coverage/
npm run build     # typecheck + build de production dans dist/
```

## Structure

| Dossier | Contenu |
|---|---|
| `src/pages/` | Écrans : `LoginPage`, `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`, `EnrollEmailPage`, `AccountPage` (« Mon compte »), `HomePage` (zone authentifiée), `GamesPage`, `GameDetailsPage`, `GameEditorPage`, `GameTransferPage`, `StatsPage`, `StatEditorPage`, `StatTransferPage`, `TeamsPage`, `TeamDetailsPage`, `TeamEditorPage`, `TeamTransferPage`, `TournamentTeamsPage`, `TournamentTeamDetailsPage`, `TournamentTeamEditorPage`, `TournamentTeamCopyPage`, `TournamentsPage`, `TournamentDetailsPage`, `TournamentEditorPage`, `TournamentTransferPage`, `ExternalImportPage`, `ExternalImportsPage`, `StepDetailsPage`, `StepEditorPage`, `StepBracketPage`, `MatchDetailsPage`, `MatchEditorPage`, `MyPredictionsPage`, `PickemPage`, `TournamentLeaderboardPage`, `LeaderboardPage` (général, saison, groupe), `GroupsPage`, `GroupDetailsPage` (groupe privé : membres, invitations, classement), `RewardsPage` (badges, titres, historique des points), `NotFoundPage` |
| `src/components/` | `ui/` (shadcn, liste filtrable `searchable-select`), `form/` (champ accessible, résumé d'erreurs, `use-form-errors` : erreurs traduites et focus sur le résumé), `layout/` (shell, en-tête), `home/` (blocs du tableau de bord), `auth/` (routes protégée, invité, admin ; renvoi du lien de confirmation), `games/` (carte, image, formulaire), `stats/` (formulaire, section « statistiques » d'un jeu), `teams/` (carte, photo avec repli, formulaire, en-tête de fiche, section membres partagée entre équipes globales et de tournoi), `tournaments/` (carte, statut en texte, formulaire, cycle de vie, inscrits, barème, classements), `steps/` (section de la fiche du tournoi, statuts en texte, formulaire, critères de départage réordonnables, aperçu et vérification du chaînage, déroulement, groupes), `matches/` (section des matchs d'une étape, vues par format, carte de match, tableau graphique, formulaires de match et de résultats, statuts et résultats en texte), `predictions/` (panneau de pronostic d'un match, cartes et tableau, questions et constructeur du Pick'em, classements, blocs du tableau de bord), `common/` (confirmations de suppression et d'action, écran d'import/export partagé avec confirmation facultative, aperçu détaillé d'un import avant confirmation) |
| `src/lib/api/` | Client HTTP (`client.ts`), appels d'authentification et de récupération de compte (`auth.ts`), lecture des erreurs serveur |
| `src/lib/auth/` | `AuthProvider`, `useAuth` (rôle, `isAdmin`), stockage observable des tokens avec cookie de session (`token-store.ts`), surveillance de l'expiration (`session-expiry.ts`), renouvellement de session (`session.ts`), lecture des claims JWT (`jwt.ts`), lecture du jeton de réinitialisation (`reset-token.ts`) |
| `src/features/account/` | Profil du compte connecté (`GET /me`), changement d'adresse e-mail (`PATCH /me/update`), photo de profil (`/pictures/users/{id}`) |
| `src/features/games/` | Types, appels API, validation, import/export de fichiers, messages d'erreur |
| `src/features/stats/` | Types, appels API (définitions et associations jeu/statistique), validation, messages d'erreur |
| `src/features/teams/` | Types, appels API (équipes globales, membres, équipes de tournoi, import/export), validation, messages d'erreur, libellés de rôles |
| `src/features/tournaments/` | Types, appels API (tournois, statut, barème, inscriptions, classements, import/export, aperçu et confirmation d'un import), validation et conversion des dates, règles du cycle de vie et des droits d'interface, messages d'erreur, libellés |
| `src/features/external/` | Tournois externes : types du modèle neutre, appels API (connecteurs, import, synchronisation, source d'un tournoi), contexte de la source, messages d'erreur, libellés |
| `src/features/steps/` | Types, appels API (étapes, classement par groupe, lancement avec ordre des têtes de série, aperçu et génération des matchs, ronde suisse suivante, clôture), validation alignée sur le serveur, règles de chaînage et de cycle de vie, messages d'erreur, libellés |
| `src/features/matches/` | Types, appels API (matchs, résultats, statut), validation alignée sur le serveur (formulaire, résultats, droits et transitions), organisation pour l'affichage (groupes, tours, tableaux, disposition du tableau graphique), messages d'erreur, libellés |
| `src/features/predictions/` | Types, appels API (pronostics de match, Pick'em, classements des spectateurs), états affichés, validation d'une question, messages d'erreur, libellés. Identique pour un tournoi local ou importé |
| `src/features/dashboard/` | Écran en direct d'un tournoi (`GET /tournaments/{id}/dashboard`) : types, lecture de l'instantané, événements qui le relisent, contexte partagé par les panneaux d'audience (classement choisi, répartitions, réussite au Pick'em) |
| `src/lib/live/` | Client WebSocket partagé (`GET /ws`) : authentification par le premier message, abonnements, reconnexion, renouvellement du jeton ; s'utilise avec le hook `use-live-updates` |
| `src/features/users/` | Lecture des comptes (`GET /users`, `GET /user/{id}`) pour afficher les noms et proposer des membres |
| `src/i18n/` | Traductions FR/EN/ES (`fr.ts`, `en.ts`, `es.ts`), `I18nProvider`, `LanguageSwitcher` |
| `src/features/settings/` | Réglages du compte (`GET/PATCH /me/settings`) : `SettingsProvider` (chargement à l'ouverture de session, application immédiate, enregistrement) et `useSettings` |
| `src/lib/theme/` | Thème choisi (`system`, `light`, `dark`), appliqué à `<html>` et mémorisé localement |
| `src/lib/validation/` | Règles de validation alignées sur le backend (nom d'utilisateur, adresse e-mail, mot de passe) ; renvoient des clés de traduction |
| `src/hooks/` | Titre de page, politique `no-referrer` des pages à jeton, import/export de fichiers (`use-transfer` : aperçu du serveur puis confirmation unique) |

Routes : `/login`, `/register`, `/forgot-password`, `/enroll-email`, `/second-factor` (visiteurs), `/auth/google/web-callback` (retour de Google, connecté ou non), `/reset-password`, `/verify-email` (liens reçus par e-mail, connecté ou non), `/app`, `/account`, `/invitations` (protégées, redirigent vers `/login`), `/invite/:token`, `/invitations/:id` (liens d'invitation, connecté ou non), `/predictions`, `/leaderboard`, `/tournaments/:tournamentId/pickem`, `/tournaments/:tournamentId/leaderboard` (tout compte connecté ; construction du Pick'em réservée aux administrateurs), `/live` (tout compte connecté ; `?tournament=`, `?step=`, et pour le classement projeté `?ranking=overall` ou `?group=`), `/games`, `/games/:id` (tous les rôles), `/games/new`, `/games/:id/edit`, `/games/transfer` (administrateurs), `/stats` (tous les rôles), `/stats/new`, `/stats/:id/edit`, `/stats/transfer` (administrateurs), `/teams`, `/teams/new`, `/teams/:id`, `/teams/:id/edit` (tout compte connecté ; modification réservée au propriétaire), `/teams/transfer` (administrateurs), `/tournaments`, `/tournaments/:id` (tout compte connecté), `/tournaments/new` (utilisateurs et administrateurs), `/tournaments/:id/edit` (organisateurs), `/tournaments/transfer`, `/tournaments/external-import`, `/tournaments/external-imports` (administrateurs), `/tournaments/:tournamentId/steps/:stepId`, `/tournaments/:tournamentId/steps/:stepId/bracket`, `/tournaments/:tournamentId/steps/:stepId/matches/:matchId` (tout compte connecté), `/tournaments/:tournamentId/steps/new`, `/tournaments/:tournamentId/steps/:stepId/edit`, `/tournaments/:tournamentId/steps/:stepId/matches/new`, `/tournaments/:tournamentId/steps/:stepId/matches/:matchId/edit` (administrateurs), `/tournaments/:tournamentId/teams`, `/tournaments/:tournamentId/teams/new`, `/tournaments/:tournamentId/teams/copy`, `/tournament-teams/:id`, `/tournament-teams/:id/edit`.

`/app` est la page principale, atteinte après connexion : en-tête avec navigation principale, nom du compte et déconnexion, puis un tableau de bord en quatre blocs (tournois en direct, mes pronostics, classement général, mes groupes). « Mes pronostics » et « classement général » montrent les données réelles ; les deux autres blocs affichent « Bientôt disponible » ; pour en brancher un, passer le contenu réel en `children` de `DashboardSection` (`src/components/home/`). Pour ajouter une entrée de navigation, compléter `NAV_ITEMS` dans `src/components/layout/AppHeader.tsx`.

## Authentification

Contrat de l'API publique (voir `backend/crates/api-public`). La **connexion se fait par adresse e-mail** ; le nom d'utilisateur reste le nom affiché (lu dans le JWT). Une adresse doit être **confirmée** par lien avant la première connexion.

| Appel | Succès | Erreurs gérées |
|---|---|---|
| `POST /register` `{ username, email, password }` | 201 (corps ignoré) ; le serveur envoie le lien de confirmation | 400 (`errors` par champ), 409 `username_taken` / `email_taken` (sur le champ concerné), 429 `verification_limited` |
| `POST /login` `{ email, password }` | 200 `{ access_token, refresh_token, token_type, expires_in }` | 400, 401, 403 `email_unverified` (propose de renvoyer le lien) |
| `POST /resend-verification-email` `{ email }` | 204 dans tous les cas (réponse neutre) | 400, réseau |
| `POST /verify-email` `{ token }` | 204 | 400 (lien invalide ou expiré) |
| `POST /enroll-email` `{ username, password, email }` | 204 : rattache une adresse à un compte créé sans e-mail, puis envoie le lien | 400, 401, 409 `email_taken`, 429 |
| `GET /me`, `PATCH /me/update` `{ email }` (Bearer) | 200 `{ id, username, role, email, pending_email, email_verified_at }` | 400, 401, 409 `email_taken`, réseau |
| `POST /logout` (Bearer JWT + `{ refresh_token }`) | 204 (révoque le refresh token) | ignorées : la session locale est fermée quoi qu'il arrive |

- `register` n'accepte que le **201** : un autre 2xx (proxy mal ciblé, squelette) est traité comme une erreur inattendue plutôt qu'un faux « Compte créé ». Après l'inscription, la page de connexion annonce l'envoi du lien, pré-remplit l'adresse et propose de renvoyer le lien.
- **Adresse e-mail** : validée côté client avec la règle du serveur (`local@domaine.tld`, sans espace, 254 caractères max, comparée après trim et minuscules) mais **envoyée telle que saisie** : le serveur la normalise et compare sans tenir compte de la casse.
- **Anciens comptes sans adresse** : la connexion par e-mail leur est impossible ; le lien « Ajouter une adresse » de la page de connexion mène à `/enroll-email` (nom d'utilisateur + mot de passe + adresse), puis à la confirmation habituelle.
- **Mon compte** (`/account`, lien dans l'en-tête) : affiche le nom d'utilisateur, l'adresse du compte et son état (confirmée, en attente, nouvelle adresse en attente) via `GET /me`, qui ne renvoie que le compte connecté. Le champ « Nouvelle adresse » n'est jamais pré-rempli ; `PATCH /me/update { email }` envoie un lien de confirmation à la nouvelle adresse, l'ancienne restant utilisée jusqu'à la confirmation. Les adresses des autres comptes ne sont jamais affichées.
- **Profil et sécurité** (« Mon compte ») : nom d'utilisateur (`PATCH /me/update { username }`, puis renouvellement de session pour mettre à jour le nom du jeton), mot de passe (l'actuel est vérifié par `POST /login`, puis `PATCH /me/update { password }` ; le serveur fermant toutes les sessions, une nouvelle est ouverte avec le nouveau mot de passe), renvoi du lien de confirmation d'adresse et suppression du compte (`DELETE /me/delete`, après confirmation).
- **Images**. À l’inscription ou depuis « Mon compte », ainsi que dans les formulaires des équipes, équipes de tournoi, tournois et jeux, choisir un modèle proposé par `GET /pictures/defaults` ou un fichier PNG, JPEG ou WebP fixe de 2 Mio et 4096 × 4096 px maximum. Les images sont transférées dans un champ JSON `data_url` ou par identifiant de modèle `preset`. L’inscription inclut directement le champ `picture`. Les autres créations enregistrent d’abord la ressource, puis l’image via `PUT /pictures/{kind}/{id}`. En cas d’échec de ce second envoi, ouvrir la modification depuis la fiche pour réessayer. `DELETE` retire l’image. Les pages publiques utilisent uniquement `GET /public/pictures/tournaments/{id}` pour les couvertures. Les anciennes images externes restent visibles jusqu’au remplacement. Pour les jeux, la première modification de la galerie remplace toutes les anciennes images externes.
- **Réglages** (« Mon compte ») : thème (système, clair, sombre), langue (français, anglais, espagnol) et notifications par catégorie (tournois, équipes, matchs, pronostics, pick'em, classements, compte) et par canal (e-mail, push), comme sur mobile. `SettingsProvider` lit `GET /me/settings` à l'ouverture de session et applique langue et thème ; chaque choix s'applique immédiatement puis part en `PATCH /me/settings` partiel (une seule clé), les écritures étant sérialisées. En cas d'échec, un message s'affiche et les préférences de notification reviennent au dernier état confirmé. Le sélecteur de langue et la bascule de thème de l'en-tête enregistrent aussi le choix quand une session est ouverte.
- Après connexion, `GuestRoute` envoie vers la page visée avant la connexion, sinon vers `/app` ; un utilisateur déjà connecté qui ouvre `/login`, `/register`, `/forgot-password` ou `/enroll-email` est renvoyé vers `/app`. `/reset-password` et `/verify-email` ne sont pas derrière `GuestRoute` : un lien reçu par e-mail s'ouvre connecté ou non.
- Seul mécanisme d'authentification : `Authorization: Bearer <JWT>`. Jamais d'en-tête `X-User-Id`. Les routes de récupération (`/forgot-password`, `/reset-password`, `/verify-email`, `/resend-verification-email`, `/enroll-email`) partent sans jeton.
- **Session persistante** : les jetons sont gardés en mémoire et dans le cookie `epickem_session` (`SameSite=Strict`, `Secure` en HTTPS, `Path=/`), qui expire avec le refresh token (30 jours par défaut, `VITE_SESSION_MAX_AGE_SECS` pour suivre `REFRESH_TOKEN_TTL_SECS`) et repart à chaque rotation. Fermer l'onglet ou recharger la page garde donc la session ; la déconnexion efface le cookie. Ce cookie est posé par le navigateur, donc lisible par un script de la page en cas de XSS : la protection complète demanderait un cookie `httpOnly` posé par le serveur.
- **Expiration** (`session-expiry.ts`) : 30 s avant l'expiration du jeton d'accès (claim `exp`), la session est renouvelée (`POST /refresh`), y compris pour une session restaurée depuis le cookie ; l'échéance est revérifiée au retour sur l'onglet. Si le serveur refuse le refresh token (expiré ou révoqué), la session est fermée et l'écran de connexion explique que la session a expiré. Une panne réseau laisse la session ouverte et le renouvellement est retenté.
- **Renouvellement automatique** (`apiRequest`) : sur 401, `POST /refresh` (Bearer expiré toléré + `{ refresh_token }`, à usage unique) est appelé **une seule fois à la fois**, puis la requête est rejouée une fois. Si le serveur refuse le refresh token, ou si le rejeu est encore en 401, la session locale est fermée et l'utilisateur revient à `/login`. Une panne réseau pendant le renouvellement laisse la session intacte.
- **Rôle** : lu dans les claims du JWT (`role` : `user`, `admin`, `watcher`) pour adapter l'interface uniquement, sans vérifier la signature. Le serveur reste l'autorité (il relit le rôle en base et répond 403). Sur un 403 inattendu, la session est renouvelée pour relire le rôle ; l'écran d'administration disparaît si le rôle n'est plus `admin`.

## Connexion Google et double authentification

Contrat : [ADR-011](../docs/adr/011-connexion-google-et-double-authentification.md), même déroulement que l'application mobile.

- **Google** : « Continuer avec Google » (connexion, inscription) et « Associer Google » (Mon compte) demandent une URL d'autorisation au serveur (`state`, `nonce` et PKCE y sont créés), la vérifient (`accounts.google.com`, `state`, `S256`, retour sur cette origine) puis redirigent. Le retour `/auth/google/web-callback` (`GoogleCallbackPage`) consomme la demande **une seule fois**, retire `code` et `state` de l'URL, puis appelle `/auth/google/callback` ou `/account/google/link`. Seuls le `state`, le compte qui lie, la page visée et l'échéance (10 minutes) sont gardés, dans `sessionStorage` ; aucun jeton n'y est écrit ni ne passe dans une URL (`src/lib/auth/google-flow.ts`).
- **Second facteur** : `/login` et `/auth/google/callback` peuvent répondre un défi, gardé en mémoire par `AuthProvider` ; `/second-factor` l'échange contre les jetons (`POST /login/2fa`) avec un code TOTP ou de récupération. Le défi est perdu au rechargement de la page.
- **Sécurité** (Mon compte) : liaison et déliaison Google, configuration TOTP (QR code dessiné localement et clé manuelle), désactivation, codes de récupération affichés une seule fois (copie, téléchargement). Délier, désactiver et remplacer les codes révoquent les sessions : une reconnexion est demandée. Un 401 `invalid_second_factor` ne renouvelle pas la session.
- **Compte créé avec Google** : sans mot de passe, Mon compte propose d'envoyer le lien de réinitialisation habituel ; la déliaison reste bloquée tant qu'aucun mot de passe n'est choisi. Avec la double authentification, changer de mot de passe impose une reconnexion.
- **Configuration** : côté API seulement (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_WEB_REDIRECT_URI`, `TOTP_ENCRYPTION_KEY`). `GOOGLE_WEB_REDIRECT_URI` doit être `<origine du front>/auth/google/web-callback` et être déclarée dans la console Google : `/auth/google/callback` est un App Link qui ouvrirait l'application mobile au milieu du parcours web. Sans elle, le serveur renvoie le web vers `GOOGLE_REDIRECT_URI`, que le web n'accepte sur `/auth/google/callback` qu'en local. nginx ne journalise aucune des deux routes.

## Mot de passe oublié

| Appel | Succès | Erreurs gérées |
|---|---|---|
| `POST /forgot-password` `{ email }` | 204, que l'adresse corresponde à un compte ou non | 400 (adresse mal formée, sur le champ), réseau |
| `POST /reset-password` `{ token, password }` | 204 ; le serveur révoque **tous** les refresh tokens du compte | 400 `invalid_reset_token` (inconnu, expiré ou déjà utilisé), 400 `errors.password`, réseau |

- **Demande** (`/forgot-password`, lien « Mot de passe oublié ? » de la connexion) : le format est vérifié avant l'envoi ; la confirmation est **toujours le même message neutre**, sans l'adresse et sans jamais dire si un compte existe. Bouton désactivé pendant l'envoi, erreur réseau annoncée, nouvelle demande possible.
- **Lien** : le serveur envoie `<PUBLIC_URL>/reset-password?token=…`, valable **15 minutes**, à usage unique (une nouvelle demande invalide les précédents).
- **Jeton** : lu une seule fois dans l'URL, **retiré aussitôt de la barre d'adresse** (remplacement de l'entrée d'historique, aucune entrée ajoutée) et gardé uniquement dans l'état de la page. Il n'est jamais écrit dans `localStorage`/`sessionStorage`, journalisé ni transmis ailleurs qu'à `POST /reset-password`. La page pose `<meta name="referrer" content="no-referrer">` (et nginx l'en-tête `Referrer-Policy: no-referrer`, sans journal d'accès). Après un rechargement, le jeton n'est donc plus là : la page explique de rouvrir le lien ou d'en demander un nouveau, comme pour un lien sans jeton.
- **Nouveau mot de passe** : mêmes règles qu'à l'inscription (8 à 128 caractères Unicode, confirmation identique), `autocomplete="new-password"`.
- **Succès** : la session locale éventuelle est fermée (le serveur a révoqué les refresh tokens : une ancienne session ne peut pas être restaurée, et un 401 renvoie à la connexion), puis l'utilisateur arrive sur `/login` avec un message de confirmation, **sans connexion automatique**.
- **Jeton invalide, expiré ou réutilisé** : message clair et bouton « Demander un nouveau lien » vers `/forgot-password`.
- Aucune clé Resend ni aucun secret dans le front : l'envoi des e-mails reste côté backend.

### Déploiement

- `PUBLIC_URL` (backend, voir [`.env.example`](../.env.example)) doit être **l'origine publique du front web**, sans chemin ni `/` final (ex. `https://epickem.eu`, ou `http://localhost:3000` avec Compose, `http://localhost:5173` avec `npm run dev`) : les liens `…/reset-password?token=…` et `…/verify-email?token=…` doivent ouvrir cette application.
- nginx (`nginx.conf.template`) sert `/reset-password`, `/forgot-password` et `/verify-email` avec le fallback SPA (`index.html`), `Referrer-Policy: no-referrer`, `Cache-Control: no-store` et sans journal d'accès (l'URL contient le jeton). Toute autre route garde le fallback SPA habituel. Le proxy `/api` est inchangé.
- Envoi des e-mails (backend uniquement) : `RESEND_API_KEY` (secret, jamais dans le front ni dans le dépôt), `MAIL_FROM` (adresse d'un domaine vérifié chez Resend), `PUBLIC_URL`, et les modèles `RESEND_PASSWORD_RESET_TEMPLATE`, `RESEND_EMAIL_VERIFICATION_TEMPLATE`, `RESEND_WELCOME_TEMPLATE`.

### Développement local et test de bout en bout

Sans `RESEND_API_KEY`, l'API démarre normalement mais **n'envoie aucun e-mail** (message `RESEND_API_KEY absente` au démarrage) : `/forgot-password` répond 204 sans lien, et un compte fraîchement inscrit ne peut pas confirmer son adresse. Seule l'empreinte SHA-256 des jetons est stockée en base ; pour obtenir un lien utilisable en local, on crée un jeton connu et on n'écrit que son empreinte (jamais de vrai jeton dans un ticket, un journal ou l'historique partagé) :

```sh
# Comptes de démonstration déjà confirmés (inscription + confirmation via la base) :
python3 seed_demo.py --bootstrap-admin

# Lien de réinitialisation local pour alice@example.com (valable 15 minutes) :
TOKEN=$(openssl rand -hex 32)
HASH=$(printf %s "$TOKEN" | sha256sum | cut -d' ' -f1)
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL
INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
SELECT id, '$HASH', now() + interval '15 minutes' FROM users WHERE email = 'alice@example.com';
SQL
echo "http://localhost:5173/reset-password?token=$TOKEN"
```

Parcours à vérifier (dev : `npm run dev`, API sur `VITE_DEV_API_TARGET`) :

1. `/login` → « Mot de passe oublié ? » → saisir une adresse connue puis une inconnue : même message neutre.
2. Ouvrir le lien (Resend configuré, ou lien généré ci-dessus) : l'adresse devient `/reset-password` sans `?token=`.
3. Choisir un mot de passe → arrivée sur `/login` avec « Mot de passe modifié », non connecté ; la connexion fonctionne avec le nouveau mot de passe, plus avec l'ancien.
4. Rouvrir le même lien : « Lien invalide ou expiré » et lien vers une nouvelle demande.
5. Ouvrir un lien pendant qu'une session est ouverte dans l'onglet : le formulaire s'affiche ; après le changement, la session est fermée.

Avec Resend : définir `RESEND_API_KEY`, `MAIL_FROM` et `PUBLIC_URL` dans `.env`, relancer `make up`, puis suivre le parcours avec une vraie boîte de réception. Les tests automatisés (`npm test`) couvrent appels API, validation, navigation, manipulation du jeton, message neutre et cas d'erreur.

## Jeux

Contrat : `GET /games?limit=&offset=` (ordre alphabétique du serveur), `GET /games/{id}`, `POST /games` (201), `PATCH /games/{id}` (champs modifiés uniquement), `DELETE /games/{id}` (204), `GET /games/export?format=json|csv`, `POST /games/import?format=json|csv` (corps brut, 256 Kio max). Tous les rôles consultent ; seuls les administrateurs créent, modifient, suppriment, importent et exportent (contrôles masqués aux autres, accès direct aux URL d'administration refusé, 401/403/404/409 traités).

- **Pagination** : taille de page 12 ; le front demande une entrée de plus (`limit=13`) pour savoir s'il existe une page suivante (l'API ne renvoie pas de total). La page est dans l'URL (`?page=`).
- **Validation** (`features/games/validation.ts`), identique au serveur : nom 1–64 caractères après trim, description ≤ 2000 caractères, ≤ 10 images enregistrées séparément via `/pictures/games/{id}?slot=0` à `9`. Un nom déjà pris (409 `game_name_taken`, insensible à la casse) est affiché sur le champ.
- **Export** : le fichier du serveur est téléchargé tel quel (`Content-Disposition` pour le nom, repli `games.<format>`).
- **Import** : contrôles locaux (extension `.json`/`.csv`, 1 octet–256 Kio, UTF-8, JSON syntaxiquement valide) puis envoi du corps brut ; le résultat `{ created, updated }` et `errors.file` du serveur sont affichés.
- **Statistiques des jeux** : l'export et l'import de jeux transportent la liste `stats` (`name`, `key`, `type`) de chaque jeu ; importer un jeu remplace les statistiques qui lui sont liées (voir la section suivante).
- Les types de `/games` sont écrits à la main : l'OpenAPI du dépôt ne décrit pas encore cette ressource.

## Statistiques

Définitions de statistiques (`flat` ou `percent`) et leurs associations aux jeux. Contrat : `GET /stats?limit=&offset=` (alphabétique), `GET /stats/{id}`, `POST /stats` (201), `PATCH /stats/{id}` (champs modifiés uniquement), `DELETE /stats/{id}` (204 ; **409 `stat_in_use`** si un tournoi en cours s'en sert), `GET /games/{id}/stats`, `PUT /games/{id}/stats/{stat_id}` (204, sans effet si déjà liée), `DELETE /games/{id}/stats/{stat_id}` (204, 404 si la liaison n'existe pas), `GET /stats/export?format=json|csv`, `POST /stats/import?format=json|csv` (corps brut, 256 Kio max). Tous les rôles consultent ; seuls les administrateurs créent, modifient, suppriment, associent, importent et exportent.

- **Catalogue** (`/stats`) : même pagination que les jeux (taille 12, `limit=13`, `?page=`), lecture seule pour `user` et `watcher`.
- **Fiche d'un jeu** : section « Statistiques du jeu » (`GameStatsSection`). Un administrateur associe une statistique existante (liste des statistiques pas encore liées) ou la retire ; la liste est relue après chaque modification, et un 404 sur une liaison déjà supprimée relit aussi la liste.
- **Validation** (`features/stats/validation.ts`), identique au serveur : nom 1–64 caractères après trim ; clé de 64 caractères maximum au format `^[a-z0-9]+(_[a-z0-9]+)*$` (unicité contrôlée par le serveur : **409 `stat_key_taken`** affiché sur le champ) ; type `flat` ou `percent`.
- **Import / export** : écran partagé avec les jeux (`components/common/TransferView.tsx`), fichiers `stats.json` / `stats.csv`. JSON `{ "version": 1, "stats": [{ "name", "key", "type", "games": [] }] }`, CSV `name,key,type,games`. Importer une statistique dont la clé existe la met à jour et **remplace** ses jeux liés ; un fichier invalide renvoie `errors.file`, affiché tel quel.
- Hors périmètre : saisie de valeurs de statistiques par match. Les types de `/stats` sont écrits à la main (l'OpenAPI du dépôt ne les décrit pas encore).

## Équipes

Équipes globales (liées à un jeu) et équipes de tournoi, séparées dans le code (`features/teams/api.ts` en deux blocs), les routes (`/teams/*` et `/tournaments/:id/teams`, `/tournament-teams/*`) et les libellés (`teams.*`, `tournamentTeams.*`). Contrat (PR #84) :

| Ressource | Appels |
|---|---|
| Équipes globales | `GET /teams?game_id=&limit=&offset=` (alphabétique), `GET /teams/{id}`, `POST /teams` (201), `PATCH /teams/{id}` (champs modifiés ; `""` efface le tag), `DELETE /teams/{id}` (204) |
| Membres | `GET /teams/{id}/members` (actifs et anciens, `left_at`), `POST /teams/{id}/members` (201, `{ user_id, role }`), `PATCH /teams/{id}/members/{user_id}` (`{ role }`), `DELETE /teams/{id}/members/{user_id}` (204) |
| Équipes de tournoi | `GET /tournaments/{tournament_id}/teams?limit=&offset=`, `POST /tournaments/{tournament_id}/teams` (de zéro, ou `{ team_id, member_ids }`), `GET`/`PATCH`/`DELETE /tournament-teams/{id}`, mêmes routes de membres sous `/tournament-teams/{id}/members` |
| Comptes | `GET /users` (comptes proposés à l'ajout), `GET /user/{id}` (noms affichés) |
| Fichiers | `GET /teams/export?format=json\|csv`, `POST /teams/import?format=json\|csv` (corps brut, 256 Kio max) |

- **Droits** : tout compte connecté consulte et crée une équipe (il en devient propriétaire et premier membre). Seul le propriétaire (claim `sub` du JWT = `owner_id`) voit les contrôles de modification, suppression et gestion des membres ; un administrateur n'a aucun droit particulier sur une équipe qui n'est pas la sienne. Le serveur reste l'autorité (403). L'import/export est réservé aux administrateurs.
- **Liste** : filtre par jeu (`?game=`) et pagination (`?page=`, taille 12, `limit=13`) dans l'URL ; nom, tag, photo (tuile de repli si absente ou cassée), jeu et propriétaire.
- **Membres** : le propriétaire invite des joueurs (voir [Invitations](#invitations)), change le rôle d'un membre ou le retire après confirmation ; l'ajout direct d'un compte existant (`member` ou `substitute`) est réservé aux administrateurs globaux, comme côté serveur. Le propriétaire n'est jamais modifiable et le rôle `owner` n'est jamais proposé. La liste est relue après chaque opération (succès ou échec). Les anciens membres (équipes globales uniquement) sont affichés à part, avec leur période.
- **Équipes de tournoi** : l'UUID du tournoi vient de l'URL (aucun tournoi fictif ; la fiche d'un tournoi y mène, et les pages d'équipes de tournoi renvoient à la fiche du tournoi). Création de zéro, ou copie d'une équipe globale possédée avec choix des membres actifs (`member_ids`, propriétaire toujours copié). La copie reste indépendante de l'équipe globale.
- **Validation** (`features/teams/validation.ts`), identique au serveur : nom 1–64 caractères après trim (unique par jeu sans tenir compte de la casse : **409 `team_name_taken`** affiché sur le champ), tag facultatif 1–8 caractères, photo facultative enregistrée séparément, identifiants UUID (un identifiant invalide ne déclenche aucune requête).
- **Erreurs** : 400 (détail par champ), 401 (retour à la connexion), 403, 404, 409 `already_team_member`, `team_already_registered`, `player_already_registered` ont chacun leur message.
- **Import / export** : écran partagé (`TransferView`), fichiers `teams.json` / `teams.csv`. JSON `{ "version": 1, "teams": [{ "game", "name", "tag", "picture_url", "owner", "members": [{ "username", "role", "joined_at", "left_at" }] }] }`, CSV `game,name,tag,picture_url,owner,members` (membres en JSON). Importer une équipe existante (même jeu et nom) **remplace** ses membres ; l'historique est conservé. Les équipes de tournoi ne sont pas exportées.

## Invitations

Invitations à une équipe, une équipe de tournoi ou un tournoi solo, via le moteur générique du serveur (`features/invitations/`, `components/invitations/`, libellés `invitations.*` et `invitation.*`). Contrat (`api-public/invitations.rs`) :

| Ressource | Appels |
|---|---|
| Liste | `GET /invitations?direction=incoming\|outgoing&status=&type=&limit=&offset=` (`{ items, total, limit, offset }`, les plus récentes d'abord) |
| Invitation | `GET /invitations/{id}`, `POST /invitations` (201, `{ type, resource_id, recipient_id?, role?, max_uses?, expires_in_hours? }`), `POST /invitations/{id}/accept\|decline\|revoke\|resend` |
| Liens | `GET /invitation-links/{jeton}` (aperçu sans donnée privée), `POST /invitation-links/{jeton}/accept` |

- **Boîte** (`/invitations`, lien « Invitations » de l'en-tête) : onglets reçues / envoyées, filtres par statut et par type, page dans l'URL (`?direction=`, `?status=`, `?type=`, `?page=`, taille 10, pagination d'après `total`). Chaque carte affiche la ressource (lien), le statut **en texte**, l'invitant ou l'invité (ou « Lien partageable »), le rôle, l'échéance et les usages d'un lien. L'invité accepte ou refuse (refus confirmé) ; l'invitant relance une invitation à un compte (429 expliqué, l'échéance ne change pas) ou révoque après confirmation.
- **Création** : section « Invitations » sur la fiche d'une équipe ou d'une équipe de tournoi (propriétaire) et d'un tournoi solo en `draft` ou `registration` (administrateurs globaux). Inviter un compte existant (membres, inscrits et invités en attente ne sont pas proposés) ou générer un lien (1 à 1000 utilisations), avec le rôle proposé pour une équipe et une validité (durée par défaut du serveur, 24 h, 3 jours, 7 jours). Le lien n'est renvoyé qu'à la création : il est affiché une seule fois, copiable et partageable (`navigator.share`), puis seul son suivi reste (usages, échéance, révocation). La section liste les invitations envoyées par le compte pour cette ressource (en cours, historique repliable).
- **Page d'une invitation** (`/invitations/:id`, `/invite/:jeton`) : sans session, aucun appel au serveur ; connexion et inscription ramènent sur la page (`state.from`). Un lien invalide, expiré, révoqué ou épuisé (404 uniforme) est « indisponible », sans réessai ; le jeton n'est jamais envoyé à un tiers (pas de référent). Après acceptation, lien vers la ressource rejointe ; « Ouvrir dans l'application » ouvre `epickem://`.
- **Erreurs** : 403, 404, 409 (`invitation_already_pending`, `invitation_not_pending`, `invitation_unavailable`, `already_team_member`, `already_registered`, `tournament_full`, `registration_closed`), 410 (expirée) et 429 ont chacun leur message.

## Tournois

Catalogue, fiche, administration, inscriptions, barème et classements des tournois (`features/tournaments/`, `components/tournaments/`, libellés `tournaments.*`). Contrat (PR #88, `api-public/tournaments.rs`, `tournament_io.rs`) :

| Ressource | Appels |
|---|---|
| Tournois | `GET /tournaments?game_id=&status=&limit=&offset=` (par date de début), `GET /tournaments/{id}`, `POST /tournaments` (201, créé en `draft`), `PATCH /tournaments/{id}` (champs modifiés ; `null` efface une valeur facultative), `DELETE /tournaments/{id}` (204) |
| Statut | `POST /tournaments/{id}/status` (`{ status }`) |
| Barème | `GET`/`POST /tournaments/{id}/scoring-rules`, `PATCH`/`DELETE /tournaments/{id}/scoring-rules/{rule_id}` |
| Inscrits | `GET /tournaments/{id}/participants?limit=&offset=`, `POST /tournaments/{id}/participants` (`{ user_id?, tournament_team_id? }`), `PATCH`/`DELETE /tournaments/{id}/participants/{participant_id}`, `POST …/check-in` |
| Classements | `GET /tournaments/{id}/ranking`, `GET /tournaments/{id}/team-ranking` |
| Fichiers | `GET /tournaments/export?format=json\|csv`, `POST /tournaments/import?format=json\|csv` (corps brut, 256 Kio max) |

- **Catalogue** : filtres par jeu (liste filtrable) et par statut, page dans l'URL (`?game=`, `?status=`, `?page=`, taille 12, `limit=13`). Chaque carte affiche nom, statut **en texte** (jamais par la couleur seule), jeu, dates, type de participants et capacité.
- **Fiche** : jeu, description, dates, fenêtre d'inscription, type, taille d'équipe, capacité, score d'équipe ; lien vers les équipes du tournoi (`/tournaments/{id}/teams`, vrai UUID). Puis inscrits, étapes (voir [Étapes](#étapes)), barème et classements.
- **Création et gestion**. Les rôles `user` et `admin` peuvent créer un tournoi. Le créateur en devient propriétaire. Les spectateurs `watcher` ne peuvent pas créer de tournoi. Le serveur vérifie les droits de gestion de chaque tournoi. Le type de participants et le jeu sont fixés à la création ; `team_size` est obligatoire en équipe, `team_scoring_n` avec `top_n`. Pour un tournoi `ongoing` ou `finished`, la capacité, la taille d'équipe et le score d'équipe sont désactivés et jamais envoyés (409 `tournament_locked`).
- **Cycle de vie** : `draft → registration → ongoing → finished`, `cancelled` depuis `draft`, `registration` ou `ongoing`. Seules les transitions valides sont proposées, chacune après confirmation ; un 400 au démarrage affiche le détail du serveur (`errors.status` : trop peu d'inscrits, équipes incomplètes), un 409 la transition impossible.
- **Inscriptions** : formulaire affiché seulement au statut `registration` et dans la fenêtre d'inscription. Solo : le joueur s'inscrit, éventuellement pour une équipe du tournoi dont il est membre ; un administrateur peut choisir un autre compte (`GET /users`). Par équipes : le propriétaire inscrit une de ses équipes du tournoi (toutes pour un administrateur). Pointage (`registration`, inscrit `registered`), retrait (suppression avant le début, statut `withdrawn` pendant le tournoi) pour l'inscrit ou le propriétaire de l'équipe ; tout changement de statut (disqualification…) pour un administrateur, après confirmation. 409 `registration_closed`, `already_registered`, `tournament_full`, `player_already_registered` ont chacun leur message.
- **Barème** : une règle par statistique, `linear` (coefficient) ou `table` (valeur → points). Seules les statistiques liées au jeu du tournoi (`GET /games/{id}/stats`) et sans règle sont proposées. Modifiable en `draft` et `registration` uniquement ; 400 (statistique non liée), 409 `scoring_rule_taken` et `tournament_locked` expliqués.
- **Classements** : affichés tels que renvoyés par le serveur (rang, points), jamais recalculés ; classement des joueurs en solo, classement des équipes en tournoi par équipes ou en solo avec un mode de score autre que `none`.
- **Dates** : saisies en heure locale (`datetime-local`), envoyées en UTC RFC 3339 ; la fin ne précède pas le début, ni la clôture des inscriptions leur ouverture.
- **Import / export** : écran partagé (`TransferView`), fichiers `tournaments.json` / `tournaments.csv`. Avertissement permanent et **confirmation explicite** avant l'envoi : un tournoi existant (même jeu et nom) est mis à jour et son barème, ses inscrits, ses équipes, ses étapes et ses matchs sont **remplacés** (tous les matchs des étapes importées, `steps[].matches`) ; un tournoi `ongoing` ou `finished` est refusé (`errors.file` affiché tel quel). L'avertissement rappelle aussi que le serveur met les exports en cache une heure.
- Hors périmètre : génération des matchs et calcul des scores côté client (voir [Matchs](#matchs)).

### Vérification manuelle des images et de la création

1. Créer un compte avec une image prédéfinie. Après confirmation du compte et connexion, vérifier la même image dans « Mon compte » et dans l’en-tête. Importer une autre photo, enregistrer, recharger puis retirer la photo. Vérifier le retour des initiales et le refus d’un fichier de plus de 2 Mio.
2. Avec un compte `user`, ouvrir « Tournois », choisir « Créer un tournoi », remplir les champs requis et sélectionner une image. Comparer l’aperçu au brouillon enregistré. Modifier uniquement l’image et vérifier la fiche puis la carte après rechargement. Les options d’import et d’export restent réservées aux administrateurs.
3. Vérifier que la couverture d’un tournoi public sorti du brouillon est visible depuis `/public/tournaments` en navigation privée. Un compte `watcher` ne doit pas voir l’action de création, ni accéder au formulaire en ouvrant directement `/tournaments/new`.
4. Créer une équipe et une équipe de tournoi avec des logos différents. Les remplacer depuis chaque fiche et contrôler les listes. Sur un tournoi importé de start.gg sans couverture, vérifier le visuel start.gg et la lecture seule.
5. Avec un compte administrateur, créer un jeu avec plusieurs images. Modifier leur ordre, enregistrer, recharger la galerie puis retirer une image. Vérifier que la première sert de couverture du jeu.

## Tournois externes

Import et consultation de tournois d'une source externe (`features/external/`, `components/external/`, libellés `external.*`). Contrat : `api-public/external.rs`. L'interface ne connaît que les connecteurs (`GET /connectors`) et leurs `capabilities` : une nouvelle source n'y demande aucun changement.

| Ressource | Appels |
|---|---|
| Découverte (administrateurs) | `GET /connectors`, `GET /connectors/{provider}/tournaments?q=`, `POST /connectors/resolve` (`{ url }`) |
| Imports (administrateurs) | `POST /external-tournaments?background=true` (202), `GET /external-tournaments`, `POST /external-tournaments/{id}/sync`, `DELETE /external-tournaments/{id}` (204) |
| Source d'un tournoi (tout compte) | `GET /tournaments/{id}/source` (`?details=true` : instantané ; 404 : tournoi local) |

- **Import** : recherche par nom ou adresse, choix de 1 à 20 épreuves et du jeu local, aperçu (valeurs « Non fourni », données prises en charge ou non par la source), confirmation. Sans réponse en 45 s, l'import n'est pas annoncé comme échoué : il a pu commencer.
- **Lecture seule** : `TournamentSourceLayout` entoure les pages d'un tournoi, lit sa source et affiche le bandeau (source, original, fraîcheur, état). `useTournamentAccess` ne donne alors aucun droit, `SourceWriteGuard` ferme les écrans d'écriture ; le serveur reste juge (409 `externally_managed`). Si l'origine ne peut pas être lue, la page reste consultable sans action.
- **Synchronisation** : un tournoi importé est relu toutes les 30 s (5 s pendant le premier import, en pause si l'onglet est masqué) ; l'instantané n'est retéléchargé que s'il a changé, et les ressources de la page sont alors relues sans vider l'écran (`ResourceRevisionContext`). Source en panne : les données en cache restent affichées et annoncées.
- **Données** : phases, inscrits, têtes de série, classement, matchs et parties viennent de l'instantané ; étapes, tableaux et matchs réutilisent les pages locales (projection du serveur), avec les scores de la source au lieu des points.

## Étapes

Étapes d'un tournoi (`features/steps/`, `components/steps/`, libellés `steps.*`). Contrat (PR #92, `api-public/steps.rs`) :

| Ressource | Appels |
|---|---|
| Étapes | `GET /tournaments/{id}/steps` (par position), `GET /tournaments/{id}/steps/{step_id}`, `POST /tournaments/{id}/steps` (201, créée en `pending`), `PATCH /tournaments/{id}/steps/{step_id}` (champs modifiés), `DELETE /tournaments/{id}/steps/{step_id}` (204) |
| Groupes | `GET /tournaments/{id}/steps/{step_id}/ranking` (groupes, participants, points, rang, statut) |
| Déroulement | `POST /tournaments/{id}/steps/{step_id}/start`, `POST /tournaments/{id}/steps/{step_id}/close` (`{ step, next_step }`) |

- **Fiche du tournoi** : section « Étapes » avec les étapes dans leur ordre (position, format, type de match, statut **en texte**, groupes, participants accueillis → qualifiés) et un lien vers chaque étape. Tant que le tournoi est en `draft` ou `registration`, la vérification du chaînage est affichée (mêmes règles que le serveur) ; les administrateurs y ajoutent et modifient les étapes.
- **Page d'une étape** (`/tournaments/{id}/steps/{step_id}`) : réglages (format, type de match, groupes, manches, qualifiés, critères de départage par priorité), déroulement, groupes et classements, puis matchs (voir [Matchs](#matchs)).
- **Administration** (rôle `admin`, `AdminRoute` ; le serveur reste juge) : création, modification (seuls les champs modifiés sont envoyés) et suppression après confirmation. Champs : `position`, `format` (`pool`, `swiss`, `single_elim`, `double_elim`), `match_type` (`duel`, `ffa`), `group_count`, `group_size`, `matches_per_group` (1 par défaut), `advance_per_group` et `tiebreak`. Validation alignée sur le serveur : position de 1 à 100 et unique ; 1 à 1000 groupes (un seul hors `pool`, champ alors forcé à 1) ; groupes de 2 à 10 000 participants, 10 000 au total ; 1 à 1000 manches ; 1 à `group_size` qualifiés ; 8 critères distincts au plus en `[a-z0-9_]{1,32}`, ajoutés, retirés et réordonnés au clavier (Monter / Descendre, changement annoncé, focus conservé).
- **Chaînage** : expliqué dans le formulaire avec un aperçu en direct (participants accueillis et qualifiés face à ce qu'attendent le tournoi et les étapes voisines) et vérifié par le serveur au démarrage du tournoi : positions de 1 à n, l'étape 1 accueille `max_participants` (`group_count × group_size`), l'étape n les qualifiés de l'étape n−1 (`group_count × advance_per_group`), la dernière qualifie un seul participant.
- **Verrouillage** : dès que le tournoi est `ongoing` (ou `finished`, `cancelled`), ajout, modification et suppression sont retirés et expliqués ; un 409 `tournament_locked` survenu entre-temps est expliqué, comme un 409 `step_position_taken` (affiché sur le champ position).
- **Déroulement** (administrateurs) : lancement d'une étape `pending` quand le tournoi est `ongoing` et les étapes précédentes `finished` (sinon le bouton est désactivé avec la raison) ; clôture d'une étape `ongoing`. Les deux demandent une confirmation explicite. Un 400 affiche le détail du serveur (`errors.steps` : chaînage invalide, `errors.participants` : trop ou trop peu de participants), un 409 la transition impossible. Après chaque opération, l'étape, les groupes, les qualifications et l'étape suivante (ouverte automatiquement ou restée en attente, avec un lien) sont relus. Le tournoi lui-même se termine par son propre cycle de vie.
- **Groupes et classements** : affichés exactement comme renvoyés par le serveur (index, rang, points, statut) ; aucun tirage, classement ni départage n'est refait côté client. Statuts `in` (« En lice »), `qualified` (« Qualifié »), `eliminated` (« Éliminé ») écrits en toutes lettres. Identité tirée des inscrits du tournoi : le joueur (et l'équipe pour laquelle il marque) en solo, l'équipe en tournoi par équipes.
- **Import / export** : pas d'appel dédié. Les étapes (avec groupes, participants et statuts) font partie de l'import / export des tournois, dont l'avertissement précise qu'elles sont remplacées.
- **Réglages avancés** (`rules`, #159) : têtes de série (`random`, `ranking` : étape précédente ou points du tournoi, `manual` : ordre donné au lancement), placement des qualifiés dans l'étape suivante (`random`, `rank`, `group_rank`), série par défaut BO1/BO3/BO5 et par ronde (`best_of_by_round`, duels seulement), barème propre à l'étape (victoire, égalité, défaite ; points par place en mêlée générale) qui remplace celui du tournoi pour l'étape. Une étape historique sans `rules` prend les valeurs par défaut du serveur. Validation alignée sur `check_rules` (mêlée générale seulement en poule, rondes distinctes de 1 à 1000, points finis) ; `PATCH` n'envoie `rules` que s'ils changent.
- **Critères de départage** : choisis dans une liste parmi ceux que le serveur évalue (`head_to_head`, `game_differential`, `buchholz`), ordonnés au clavier. Une clé historique (ex. `wins`) reste affichée, signalée comme non évaluée, et peut être retirée.
- **Lancement en seeding manuel** : la page de l'étape propose l'ordre des têtes de série (inscrits actifs par ordre d'inscription pour l'étape 1, qualifiés de l'étape précédente ensuite), réordonnable au clavier, envoyé dans `seed_order`. La colonne « Tête de série » apparaît dans les groupes une fois l'étape lancée.
- **Génération** (organisateurs, étape `ongoing`) : `GET …/generation-preview` affiche les matchs prévus par groupe, tableau et ronde (participants avec leur tête de série, byes et leurs points, BO, liens vainqueur/perdant, manche de reset) sans rien enregistrer ; la confirmation envoie `POST …/generate` avec la `revision` de l'aperçu. Un 409 (plan changé entre-temps) l'explique et recalcule l'aperçu. En suisse, `POST …/rounds` génère la ronde suivante une fois la ronde en cours jouée ; un échec d'appariement (`errors.pairing`) propose, après confirmation, d'autoriser les revanches. Aucun appariement n'est calculé côté client. Les matchs restent créables à la main.

## Matchs

Matchs d'une étape (`features/matches/`, `components/matches/`, libellés `matches.*`). Contrat (PR #96, `api-public/matches.rs`) :

| Ressource | Appels |
|---|---|
| Matchs | `GET /tournaments/{id}/steps/{step_id}/matches?group_id=&status=` (par groupe puis par tour), `GET …/matches/{match_id}`, `POST …/matches` (201, créé en `scheduled`), `PATCH …/matches/{match_id}` (champs modifiés ; `null` efface), `DELETE …/matches/{match_id}` (204) |
| Résultats | `PUT …/matches/{match_id}/results` (`{ results: [{ participant_id, stats, rank?, result? }] }`) |
| Statut | `POST …/matches/{match_id}/status` (`ongoing`, `finished`, `cancelled` ; réponse avec `step_closed: { step, next_step }` quand l'étape se clôture) |

- **Origine des matchs** : générés par le serveur depuis la page de l'étape (voir [Étapes](#étapes)) ou créés à la main. L'interface n'affiche que les matchs existants : aucun match, participant, appariement ni lien n'est inventé, et aucune propagation du vainqueur, élimination, score ou départage n'est calculé côté client.
- **Page d'une étape** : section « Matchs » avec filtres du serveur (groupe, statut), compte annoncé, états de chargement, vide, erreur et « Réessayer ». Vue propre au format : poules par groupe puis par manche, système suisse par ronde (classements de l'étape juste au-dessus), élimination par tableau (gagnants, perdants, grande finale) puis par tour. Chaque match montre son numéro (place dans la liste complète de l'étape), statut **en texte** (`scheduled` Programmé, `ongoing` En cours, `finished` Terminé, `cancelled` Annulé), tour, tableau, date, participants (joueurs ou équipes selon le tournoi) avec rang, points et résultat renvoyés par le serveur.
- **Tableau** (`/tournaments/{id}/steps/{step_id}/bracket`, lien depuis la page de l'étape et la liste des étapes du tournoi) : en simple et double élimination, colonnes par tour, bandes par tableau, liens tracés d'après `next_match_id` et, en double élimination, `loser_next_match_id` (pointillés, avec légende), matchs rangés par `number`. Places libres : « Vainqueur du match N » ou « Perdant du match N » pour un match précédent encore à jouer, dans l'ordre des emplacements (`next_slot`, `loser_next_slot`), « À déterminer » sinon ; byes et manche de reset de la grande finale signalés ; un tableau incomplet (lien manquant, match vide) est montré tel quel. Zone défilable au clavier (focalisable), zoom (−, 100 %, +, ajuster à la largeur), chaque match est un lien vers son détail avec une description complète. Alternative accessible : la liste par tour, avec les mêmes informations et actions. Les autres formats affichent leur vue propre.
- **Détail d'un match** (`…/matches/{match_id}`) : groupe, tour, tableau, dates prévue / début / fin, matchs qui l'alimentent et match suivant, participants avec rang, points, résultat (`win` Victoire, `loss` Défaite, `draw` Égalité) et statistiques (détail par joueur d'une équipe si présent).
- **Administration** (rôle `admin`, `AdminRoute` ; les autres rôles sont en lecture seule) : création, modification et suppression (confirmation). Formulaire : groupe (parmi les groupes tirés de l'étape, fixe ensuite), participants choisis parmi les membres réels du groupe, tour (1 à 1000), tableau (double élimination seulement), match suivant (élimination seulement, autre match de l'étape, sans boucle), date prévue. Un duel compte 2 participants au plus, une mêlée générale `group_size` ; un match d'élimination peut être créé vide.
- **Cycle de vie** : `scheduled → ongoing → finished`, `scheduled → finished`, `cancelled` tant que le match n'est pas terminé. Lancer et terminer exigent 2 participants en duel, de 2 à `group_size` en mêlée (boutons désactivés avec la raison) ; terminer et annuler demandent une confirmation explicite, comme la suppression. Écritures possibles seulement pendant l'étape (`ongoing`) ; un match terminé ne se modifie ni ne se supprime ; les participants ne changent que tant que le match est `scheduled`.
- **Résultats** : saisie avec les statistiques liées au jeu du tournoi (barème signalé), validées avant l'envoi comme par le serveur (nombres finis de ±1 milliard, pourcentages de 0 à 100, rang de 1 au nombre de participants) puis par le serveur (400 affiché tel quel). Rang et résultat facultatifs : sans rang, le serveur les déduit des points ; sans résultat, la première place gagne (égalité si partagée). Le détail par joueur d'une équipe déjà enregistré est conservé. Points, rangs et vainqueurs viennent uniquement des réponses du serveur.
- **Progression** : à la fin d'un match, le serveur place le vainqueur dans le match suivant. Quand la réponse contient `step_closed`, la clôture automatique est annoncée avec des liens vers les classements de l'étape et l'étape suivante ; l'interface ne redemande jamais la clôture. Les pages se relisent en y revenant (match, groupes et classements, classements du tournoi, étape suivante).
- **Erreurs et concurrence** : 400, 401, 403, 404 et 409 ont chacun leur message ; contrôles désactivés pendant chaque requête ; un 409 recharge les données pour montrer l'état réel.
- **Import / export** : pas d'appel dédié. Les matchs (participants et statistiques) voyagent dans le tableau `matches` de leur étape, dans le fichier des tournois (`GET /tournaments/export`, `POST /tournaments/import`). L'avertissement de l'écran d'import précise que tous les matchs des étapes importées sont remplacés et que les exports sont mis en cache une heure.

## Langues

Les écrans de jeux, de statistiques, d'équipes, de tournois, de connexion, d'inscription, de récupération du mot de passe, de confirmation d'adresse et « Mon compte », l'en-tête et le sélecteur de langue sont disponibles en **français** (défaut), en **anglais** et en **espagnol** (`src/i18n/`, choix mémorisé dans `localStorage` sous `epickem-lang` et, connecté, dans les réglages du compte ; attribut `lang` du document mis à jour). L'écran d'accueil reste en français pour l'instant. Toute nouvelle clé doit exister dans `fr.ts`, `en.ts` et `es.ts` : le type `Messages` le vérifie, et `dictionaries.test.ts` contrôle aussi les variables `{…}`.

## API

Le navigateur appelle `/api/*`, proxifié vers `api-public` en retirant le préfixe `/api` :

- en dev, par Vite (`VITE_DEV_API_TARGET`, défaut `http://localhost:8080`) ;
- en Docker, par nginx (`API_UPSTREAM`, défaut `api-public:8080`).

Pour changer la cible du proxy de développement, définissez `VITE_DEV_API_TARGET` dans `web/.env.local`. Les variables de Docker Compose figurent dans [`.env.example`](../.env.example).

## Accessibilité

Formulaires : libellés reliés, aide et erreurs liées aux champs (`aria-describedby`, `aria-invalid`), résumé d'erreurs annoncé (`role="alert"`) qui reçoit le focus, `autocomplete` adaptés, titre de page par écran, lien d'évitement, focus ramené sur le contenu à chaque navigation. Listes filtrables (`components/ui/searchable-select.tsx`) au motif « combobox » WAI-ARIA 1.2 : saisie pour filtrer, flèches, Entrée, Échap. Actions irréversibles toujours confirmées dans une boîte de dialogue (focus piégé, Échap annule). Déclaration publique sur `/accessibility` (lien en pied de page), à mettre à jour avec [l'audit](../docs/accessibilite/audit.md). Cible : WCAG 2.2 AA.

## Ajouter un composant shadcn/ui

```sh
npx shadcn@latest add <composant>   # ex. dialog, card, table
```

La configuration est dans [`components.json`](components.json) ; alias `@/` → `src/`.

## Docker

```sh
docker build -t epickem-web web/
docker run --rm -p 3000:8080 epickem-web   # http://localhost:3000
```

Image en deux étapes (build Node, puis nginx non-root sur le port 8080 avec fallback SPA et `/healthz`). Via Compose : `make up` expose le front sur `WEB_PORT` (3000 par défaut).

## CI

[`.github/workflows/web.yml`](../.github/workflows/web.yml) exécute `npm ci`, `npm run lint`, `npm test` et `npm run build` à chaque PR touchant `web/`.

## Apparence

Toutes les pages de l'espace connecté suivent la présentation des tournois : bandeau en dégradé (`PageHero`), sections en carte (`SectionCard`), tuiles de chiffres clés et états vides illustrés, regroupés dans `src/components/common/page-blocks.tsx`. L'en-tête affiche la navigation en icônes (libellés visibles sur grand écran) et des boutons-icônes pour la langue, le thème, le compte (avatar) et la déconnexion, chacun avec un nom accessible et une infobulle.

Configuration shadcn : `npx shadcn@latest init --preset b5vnF8h2A --base radix --template vite`. Les composants existants utilisent ce preset.
Le logo partagé est servi depuis `public/brand/epickem-logo.svg`. Le bouton de l’en-tête bascule entre les thèmes clair et sombre ; « Mon compte » propose aussi « Système », qui suit `prefers-color-scheme`. Sans choix, le thème suit le système (sombre si le navigateur n'indique rien). Le choix est mémorisé localement (`epickem-theme`, lu avant le rendu par `index.html`) et, connecté, dans les réglages du compte.

## Déclarations, litiges et planning des matchs (#163)

La page d'un match contient son suivi. Les participants déclarent les résultats partie par partie, puis les confirment ou les contestent chacun de leur côté. L'organisation planifie une ronde en gardant les réglages individuels, convoque, note retards et présence, tranche et corrige un résultat définitif avec un motif. L'aperçu d'une correction liste les matchs affectés, à accepter avant réinitialisation.

Les preuves PNG, JPEG et PDF passent par des routes authentifiées. Visibilité, validation, points, qualification et progression viennent du backend. Une reprise réseau garde l'identifiant et la révision de l'opération ; toute modification annule l'aperçu de correction déjà relu. L'écran est traduit (fr, en, es) avec les composants, thèmes et icônes communs.

Si un ancien build de conteneur possède `dist`, choisir une autre sortie : `npm run build -- --outDir /tmp/epickem-web-check`.

Vérification locale du 2026-11-17, dans deux navigateurs : déclaration d'un BO3, confirmation, litige avec preuve, correction motivée et historique, planning d'une ronde. Elle utilisait une API et une base locales et ne prouve pas la livraison push.

## Aperçu des imports de tournois

L'écran `/tournaments/transfer` n'envoie d'abord le fichier qu'à `POST /tournaments/import/preview` : rien n'est écrit. L'aperçu du serveur montre, par tournoi, les créations, mises à jour, remplacements et suppressions par ressource (avec effectifs avant/après), les conséquences en aval, les têtes de série, placements et résultats planifiés (paginés pour les gros fichiers), les avertissements et les erreurs de validation. Le client n'en recalcule rien. Un import destructif exige une case de consentement explicite.

Confirmer envoie seulement `preview_id` et `confirm_destructive` à `POST /tournaments/import/apply`, une seule fois (verrou contre les doubles clics). Un aperçu expiré ou déjà utilisé (410) ou périmé (409) n'importe rien et se refait sur le même fichier ; une panne réseau pendant la confirmation laisse l'issue inconnue : rien n'est renvoyé automatiquement et l'écran invite à vérifier les tournois. Annuler n'envoie aucune requête. Les messages libres du serveur sont affichés tels quels et signalés comme tels ; tout le reste est traduit (fr, en, es).

Seuls les tournois ont une API d'aperçu côté serveur : les imports de jeux, statistiques et équipes gardent leur confirmation actuelle.
