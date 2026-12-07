# Modèles d'e-mails Resend

Importer les fichiers HTML, leur donner les alias ci-dessous, déclarer les variables comme chaînes, régler
l'objet et **publier** : un brouillon ne s'envoie pas. Chaque fichier porte le nom de son alias, sauf la
confirmation espagnole (`email-address-confirmation-es.html`, alias `email-confirmation-es`). Les modèles
HTML ne sont pas tous versionnés : seuls `welcome.html` et `email-verification.html` sont à la racine.

| Alias | Objet | Variables du HTML |
| --- | --- | --- |
| `notification-fr` | `{{{TITLE}}}` | `TITLE`, `BODY` |
| `notification-en` | `{{{TITLE}}}` | `TITLE`, `BODY` |
| `notification-es` | `{{{TITLE}}}` | `TITLE`, `BODY` |
| `welcome-account-fr` | `Bienvenue sur Epick'em !` | `USERNAME` |
| `welcome-account-en` | `Welcome to Epick'em!` | `USERNAME` |
| `welcome-account-es` | `¡Te damos la bienvenida a Epick'em!` | `USERNAME` |
| `email-address-confirmation-fr` | `Confirmez votre adresse e-mail` | `VERIFICATION_URL` |
| `email-address-confirmation-en` | `Confirm your email address` | `VERIFICATION_URL` |
| `email-confirmation-es` | `Confirma tu dirección de correo` | `VERIFICATION_URL` |
| `password-reset-fr` | `Réinitialisez votre mot de passe` | `RESET_URL` |
| `password-reset-en` | `Reset your password` | `RESET_URL` |
| `password-reset-es` | `Restablece tu contraseña` | `RESET_URL` |

## Configuration

Les variables `RESEND_*_TEMPLATE_{FR,EN,ES}` et leurs alias sont dans [`.env.example`](../.env.example).
Garder `RESEND_API_KEY` et un expéditeur vérifié (`MAIL_FROM`), puis recréer le conteneur de l'API. L'alias
espagnol de confirmation est plus court car l'autre est déjà pris dans ce compte Resend.

Les boutons de bienvenue et de notification ouvrent une adresse fixe (`http://localhost:3000`) : un
événement d'équipe n'a pas d'`ACTION_URL`. Changer d'origine demande de les modifier et de republier.
Réinitialisation et vérification utilisent le lien construit par le backend depuis `PUBLIC_URL` ; ne jamais
écrire de jeton dans le HTML. Sur un téléphone, `localhost` désigne le téléphone.

## Langue

Les quatre familles suivent la langue du compte ; l'inscription accepte `language` (`fr`, `en`, `es`) et
l'enregistre avant l'envoi. Sans langue ni réglage : français. Renvois, adresse en attente et mot de passe
oublié suivent les réglages. Les e-mails de sécurité ignorent les préférences de notification. Les variables
par langue priment sur les anciennes, sans suffixe, gardées par compatibilité.

Le backend envoie aussi `CATEGORY`, `LANGUAGE` et `ACTION_URL` (chaînes, inutilisées dans le HTML) et
**`HAS_ACTION`, un booléen** (`notification_variables`, `mail.rs`). Resend ne documente que des variables
chaînes ou nombres : la livraison réelle des notifications reste donc à vérifier, et ce champ à retirer.

## Aperçu et essais

Prévisualiser avec `USERNAME=Alice`, un titre et un corps localisés, et un lien
`http://localhost:3000/reset-password?token=preview` ou `/verify-email?token=preview` (jetons sans effet).
Vérifier largeurs bureau et mobile, titres longs, accents et liens de secours. Essai réel : s'inscrire avec
une adresse à soi, suivre le lien, puis demander un nouveau mot de passe ; pour une notification, un compte
vérifié avec la préférence active, ajouté à une équipe ou inscrit à un tournoi qui change de statut.

Références : [modèles](https://resend.com/docs/dashboard/templates/introduction),
[API](https://resend.com/docs/api-reference/templates/create-template).
