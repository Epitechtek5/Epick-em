//! Spécification OpenAPI et Swagger UI.
//!
//! Pour ajouter un endpoint :
//! 1. annoter le handler avec `#[utoipa::path(...)]` (méthode, chemin, tag, réponses) ;
//! 2. les types de requête/réponse dérivent `utoipa::ToSchema` ;
//! 3. l'enregistrer avec `cfg.service(handler)` dans le `routes()` de son module, qui doit
//!    porter aussi l'attribut actix (`#[get("/chemin")]`, …) ; un nouveau module est ajouté
//!    à `router::api_routes`.
//!
//! Le chemin et le tag sont déduits de l'annotation : rien d'autre à déclarer ici. Un endpoint
//! protégé ajoute `security(("bearer" = []))` ; le test `spec_matches_route_policy` vérifie
//! qu'il est cohérent avec `guard::route_policy`.

use utoipa::openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi};

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Epick'em API publique",
        description = "API consommée par le web et le mobile. Servie sous `/api` derrière nginx.",
    ),
    servers((url = "/api", description = "Via nginx / proxy Vite")),
    // Query and path parameters alone do not automatically register their enum schemas.
    components(schemas(crate::game_io::Format, crate::invitations::Direction, crate::store::PictureKind)),
    tags(
        (name = "auth", description = "Inscription, connexion et jetons"),
        (name = "users", description = "Consultation et gestion des comptes"),
        (name = "settings", description = "Réglages du compte et appareils push"),
        (name = "games", description = "Consultation et administration des jeux"),
        (name = "stats", description = "Statistiques et leur liaison aux jeux"),
        (name = "pictures", description = "Images et galerie de jeux"),
        (name = "teams", description = "Équipes globales et leurs membres"),
        (name = "tournament-teams", description = "Équipes de tournoi, copies indépendantes des équipes globales"),
        (name = "public", description = "Consultation publique en lecture seule des tournois publics, sans jeton"),
        (name = "tournament-roles", description = "Propriétaire, administrateurs et arbitres d'un tournoi, invitations et audit"),
        (name = "tournament-templates", description = "Duplication de tournois et modèles réutilisables"),
        (name = "tournaments", description = "Tournois, barème, inscriptions, statuts et classements"),
        (name = "steps", description = "Étapes d'un tournoi : réglages, lancement, clôture et classements par groupe"),
        (name = "matches", description = "Matchs d'une étape : résultats, points et propagation du vainqueur"),
        (name = "match-games", description = "Parties d'un match (BO1, BO3, BO5) : résultats par partie et agrégation dans le match"),
        (name = "invitations", description = "Invitations à une équipe, une équipe de tournoi, un tournoi ou un groupe d'amis : à un compte ou par lien partageable"),
        (name = "external-tournaments", description = "Sources externes (start.gg…) : recherche, import en lecture seule et synchronisation"),
        (name = "predictions", description = "Pronostics des matchs et classements des spectateurs"),
        (name = "pickem", description = "Pick'em d'un tournoi : questions tirées de modèles et réponses des spectateurs"),
        (name = "seasons", description = "Saisons des spectateurs : tournois regroupés dans un classement commun"),
        (name = "groups", description = "Groupes privés d'amis : classement entre membres et pronostics nommés après fermeture"),
        (name = "notifications", description = "Boîte de réception de l'activité des spectateurs : non-lus et lecture"),
        (name = "system", description = "Santé du service"),
    ),
    modifiers(&BearerAuth),
)]
pub struct ApiDoc;

struct BearerAuth;

impl Modify for BearerAuth {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            "bearer",
            SecurityScheme::Http(
                HttpBuilder::new()
                    .scheme(HttpAuthScheme::Bearer)
                    .bearer_format("JWT")
                    .build(),
            ),
        );
    }
}
