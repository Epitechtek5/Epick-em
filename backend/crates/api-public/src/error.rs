//! Erreurs renvoyées par l'API, au format `{ "error", "message", "errors"? }`.

use actix_web::http::StatusCode;
use actix_web::{HttpResponse, ResponseError, error};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fmt;
use utoipa::ToSchema;

/// Corps de toute réponse d'erreur. Documentation uniquement : `ApiError` construit le JSON.
#[derive(Serialize, ToSchema)]
pub struct ErrorResponse {
    /// Code stable, lisible par une machine.
    #[schema(example = "invalid_request")]
    pub error: String,
    pub message: String,
    /// Message par champ invalide.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub errors: Option<BTreeMap<String, String>>,
}

#[derive(Debug)]
pub enum ApiError {
    /// Corps illisible ou champs invalides, avec le détail par champ.
    Validation(Vec<(&'static str, String)>),
    /// Identifiants ou jeton refusés.
    Unauthorized,
    /// Authentifié, mais sans le rôle exigé ou sans droit sur cette ressource.
    Forbidden,
    /// Compte ou jeu introuvable.
    NotFound,
    /// Nom d'utilisateur déjà pris.
    Conflict,
    /// Nom de jeu déjà pris.
    GameNameTaken,
    /// Clé de statistique déjà prise.
    StatKeyTaken,
    /// Statistique utilisée par un tournoi en cours.
    StatInUse,
    /// Nom d'équipe déjà pris pour ce jeu.
    TeamNameTaken,
    /// Le compte est déjà membre de l'équipe.
    AlreadyTeamMember,
    /// Le compte est déjà membre du groupe d'amis.
    AlreadyGroupMember,
    /// Le propriétaire d'un groupe ne le quitte pas : il le supprime.
    GroupOwnerCannotLeave,
    /// Équipe globale déjà inscrite à ce tournoi.
    TeamAlreadyRegistered,
    /// Joueur déjà dans une équipe de ce tournoi.
    PlayerAlreadyRegistered,
    /// Nom de tournoi déjà pris pour ce jeu.
    TournamentNameTaken,
    /// Le barème contient déjà une règle pour cette statistique.
    ScoringRuleTaken,
    /// Joueur ou équipe déjà inscrit à ce tournoi.
    AlreadyRegistered,
    /// Le tournoi a atteint son nombre maximum de participants.
    TournamentFull,
    /// Barème ou paramètres verrouillés : le tournoi est en cours ou terminé.
    TournamentLocked,
    /// Une étape occupe déjà cette position dans le tournoi.
    StepPositionTaken,
    /// Les inscriptions ne sont pas ouvertes.
    RegistrationClosed,
    /// La fenêtre de pointage n'est pas ouverte.
    CheckInClosed,
    /// L'inscrit n'est pas dans le statut attendu pour cette opération.
    InvalidParticipantState,
    /// Le propriétaire du tournoi a changé entre-temps.
    OwnershipChanged,
    /// Changement de statut impossible depuis le statut actuel.
    InvalidTransition,
    /// Adresse e-mail déjà utilisée par un autre compte.
    EmailTaken,
    /// Invitation déjà en attente pour ce compte et cette ressource.
    InvitationDuplicate,
    /// Invitation acceptée, refusée ou révoquée.
    InvitationNotPending,
    /// Invitation expirée.
    InvitationExpired,
    /// Ressource de l'invitation disparue ou fermée.
    InvitationUnavailable,
    /// Lien de réinitialisation du mot de passe inconnu, expiré ou déjà utilisé.
    InvalidResetToken,
    EmailUnverified,
    VerificationLimited,
    /// Action sensible : l'authentification date de plus de dix minutes.
    ReauthenticationRequired,
    /// Code TOTP ou de récupération refusé.
    InvalidSecondFactor,
    /// Trop de tentatives (connexion Google, codes de double authentification).
    TooManyAttempts,
    /// Connexion Google ou double authentification non configurée sur ce serveur.
    NotConfigured,
    /// Le fournisseur d'identité est injoignable ou a refusé l'échange.
    ProviderUnavailable,
    /// `state` OAuth inconnu, expiré, déjà utilisé ou d'un autre usage.
    InvalidOAuthState,
    /// Un compte utilise déjà l'adresse du compte Google : se connecter puis lier Google.
    AccountExists,
    /// Le compte Google n'a pas d'adresse e-mail vérifiée.
    ProviderEmailUnverified,
    /// Le compte Google est lié à un autre compte, ou ce compte est déjà lié à Google.
    IdentityTaken,
    /// Refus de retirer la dernière méthode de connexion du compte.
    LastLoginMethod,
    TwoFactorAlreadyEnabled,
    TwoFactorNotEnabled,
    /// Aucun enrôlement TOTP en attente de confirmation.
    TwoFactorNotPending,
    /// Aperçu d'import inconnu, expiré ou déjà appliqué.
    ImportPreviewExpired,
    /// L'état de la base a changé depuis l'aperçu : il ne s'applique plus.
    ImportPreviewStale,
    /// L'aperçu contient des opérations destructives qui exigent une confirmation explicite.
    ImportConfirmationRequired,
    /// Le tournoi est géré par une source externe : il ne se modifie pas par l'API.
    ExternallyManaged,
    /// Le match a commencé (ou est terminé, annulé) : son pronostic ne change plus.
    PredictionLocked,
    /// Les réponses à cette question de Pick'em sont fermées.
    PickemLocked,
    /// Ce tournoi externe est déjà importé.
    AlreadyImported,
    /// Une synchronisation de ce tournoi externe est déjà en cours.
    SyncInProgress,
    /// La source externe ne répond pas, refuse la requête ou limite le débit.
    ExternalUnavailable,
    /// Panne côté serveur ; le détail est journalisé, jamais renvoyé.
    Internal(String),
}

impl ApiError {
    pub fn internal(err: impl fmt::Display) -> Self {
        ApiError::Internal(err.to_string())
    }

    fn parts(&self) -> (StatusCode, &'static str, &'static str) {
        match self {
            ApiError::Validation(_) => (
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "Requête invalide",
            ),
            ApiError::VerificationLimited => (
                StatusCode::TOO_MANY_REQUESTS,
                "verification_limited",
                "Too many requests. Try again later.",
            ),
            ApiError::EmailUnverified => (
                StatusCode::FORBIDDEN,
                "email_unverified",
                "Email verification required",
            ),
            ApiError::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "Identifiants ou jeton invalides",
            ),
            ApiError::Forbidden => (StatusCode::FORBIDDEN, "forbidden", "Action non autorisée"),
            ApiError::PredictionLocked => (
                StatusCode::CONFLICT,
                "prediction_locked",
                "Le match a commencé : le pronostic est verrouillé",
            ),
            ApiError::PickemLocked => (
                StatusCode::CONFLICT,
                "pickem_locked",
                "Les réponses à cette question sont fermées",
            ),
            ApiError::NotFound => (StatusCode::NOT_FOUND, "not_found", "Ressource introuvable"),
            ApiError::Conflict => (
                StatusCode::CONFLICT,
                "username_taken",
                "Ce nom d'utilisateur est déjà pris",
            ),
            ApiError::GameNameTaken => (
                StatusCode::CONFLICT,
                "game_name_taken",
                "Ce nom de jeu est déjà pris",
            ),
            ApiError::StatKeyTaken => (
                StatusCode::CONFLICT,
                "stat_key_taken",
                "Cette clé de statistique est déjà prise",
            ),
            ApiError::StatInUse => (
                StatusCode::CONFLICT,
                "stat_in_use",
                "Cette statistique est utilisée par un tournoi en cours",
            ),
            ApiError::TeamNameTaken => (
                StatusCode::CONFLICT,
                "team_name_taken",
                "Ce nom d'équipe est déjà pris pour ce jeu",
            ),
            ApiError::AlreadyTeamMember => (
                StatusCode::CONFLICT,
                "already_team_member",
                "Ce compte est déjà membre de l'équipe",
            ),
            ApiError::AlreadyGroupMember => (
                StatusCode::CONFLICT,
                "already_group_member",
                "Ce compte est déjà membre du groupe",
            ),
            ApiError::GroupOwnerCannotLeave => (
                StatusCode::CONFLICT,
                "group_owner_cannot_leave",
                "Le propriétaire ne quitte pas son groupe : il le supprime",
            ),
            ApiError::TeamAlreadyRegistered => (
                StatusCode::CONFLICT,
                "team_already_registered",
                "Cette équipe est déjà inscrite à ce tournoi",
            ),
            ApiError::PlayerAlreadyRegistered => (
                StatusCode::CONFLICT,
                "player_already_registered",
                "Ce joueur est déjà dans une équipe de ce tournoi",
            ),
            ApiError::TournamentNameTaken => (
                StatusCode::CONFLICT,
                "tournament_name_taken",
                "Ce nom de tournoi est déjà pris pour ce jeu",
            ),
            ApiError::ScoringRuleTaken => (
                StatusCode::CONFLICT,
                "scoring_rule_taken",
                "Le barème de ce tournoi définit déjà cette statistique",
            ),
            ApiError::AlreadyRegistered => (
                StatusCode::CONFLICT,
                "already_registered",
                "Ce participant est déjà inscrit à ce tournoi",
            ),
            ApiError::TournamentFull => (
                StatusCode::CONFLICT,
                "tournament_full",
                "Ce tournoi a atteint son nombre maximum de participants",
            ),
            ApiError::TournamentLocked => (
                StatusCode::CONFLICT,
                "tournament_locked",
                "Le tournoi est en cours ou terminé : cette modification est verrouillée",
            ),
            ApiError::StepPositionTaken => (
                StatusCode::CONFLICT,
                "step_position_taken",
                "Une étape occupe déjà cette position dans le tournoi",
            ),
            ApiError::RegistrationClosed => (
                StatusCode::CONFLICT,
                "registration_closed",
                "Les inscriptions à ce tournoi ne sont pas ouvertes",
            ),
            ApiError::CheckInClosed => (
                StatusCode::CONFLICT,
                "check_in_closed",
                "La fenêtre de pointage de ce tournoi n'est pas ouverte",
            ),
            ApiError::InvalidParticipantState => (
                StatusCode::CONFLICT,
                "invalid_participant_state",
                "Cet inscrit n'est pas dans le statut attendu pour cette opération",
            ),
            ApiError::OwnershipChanged => (
                StatusCode::CONFLICT,
                "ownership_changed",
                "Le propriétaire du tournoi a changé : réessayez",
            ),
            ApiError::InvalidTransition => (
                StatusCode::CONFLICT,
                "invalid_status_transition",
                "Ce changement de statut n'est pas possible depuis le statut actuel",
            ),
            ApiError::EmailTaken => (
                StatusCode::CONFLICT,
                "email_taken",
                "Cette adresse e-mail est déjà utilisée",
            ),
            ApiError::InvitationDuplicate => (
                StatusCode::CONFLICT,
                "invitation_already_pending",
                "Une invitation est déjà en attente pour ce compte et cette ressource",
            ),
            ApiError::InvitationNotPending => (
                StatusCode::CONFLICT,
                "invitation_not_pending",
                "Cette invitation n'est plus en attente",
            ),
            ApiError::InvitationExpired => (
                StatusCode::GONE,
                "invitation_expired",
                "Cette invitation a expiré",
            ),
            ApiError::InvitationUnavailable => (
                StatusCode::CONFLICT,
                "invitation_unavailable",
                "La ressource de cette invitation n'accepte plus de nouveau membre ou participant",
            ),
            ApiError::InvalidResetToken => (
                StatusCode::BAD_REQUEST,
                "invalid_reset_token",
                "Lien de réinitialisation invalide ou expiré",
            ),
            ApiError::ReauthenticationRequired => (
                StatusCode::FORBIDDEN,
                "reauthentication_required",
                "Reconnectez-vous pour effectuer cette action",
            ),
            ApiError::InvalidSecondFactor => (
                StatusCode::UNAUTHORIZED,
                "invalid_second_factor",
                "Code de vérification invalide",
            ),
            ApiError::TooManyAttempts => (
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_attempts",
                "Trop de tentatives, réessayez plus tard",
            ),
            ApiError::NotConfigured => (
                StatusCode::SERVICE_UNAVAILABLE,
                "not_configured",
                "Fonctionnalité non configurée sur ce serveur",
            ),
            ApiError::ProviderUnavailable => (
                StatusCode::BAD_GATEWAY,
                "provider_unavailable",
                "Le fournisseur d'identité n'a pas pu être contacté",
            ),
            ApiError::InvalidOAuthState => (
                StatusCode::BAD_REQUEST,
                "invalid_oauth_state",
                "Demande de connexion inconnue ou expirée, recommencez",
            ),
            ApiError::AccountExists => (
                StatusCode::CONFLICT,
                "account_exists",
                "Un compte utilise déjà cette adresse : connectez-vous puis liez Google depuis les paramètres",
            ),
            ApiError::ProviderEmailUnverified => (
                StatusCode::FORBIDDEN,
                "provider_email_unverified",
                "L'adresse e-mail de ce compte Google n'est pas vérifiée",
            ),
            ApiError::IdentityTaken => (
                StatusCode::CONFLICT,
                "identity_taken",
                "Ce compte Google est déjà lié à un compte, ou ce compte est déjà lié à Google",
            ),
            ApiError::LastLoginMethod => (
                StatusCode::CONFLICT,
                "last_login_method",
                "Définissez d'abord un mot de passe : c'est la dernière méthode de connexion du compte",
            ),
            ApiError::TwoFactorAlreadyEnabled => (
                StatusCode::CONFLICT,
                "two_factor_enabled",
                "La double authentification est déjà activée",
            ),
            ApiError::TwoFactorNotEnabled => (
                StatusCode::CONFLICT,
                "two_factor_not_enabled",
                "La double authentification n'est pas activée",
            ),
            ApiError::TwoFactorNotPending => (
                StatusCode::CONFLICT,
                "two_factor_not_pending",
                "Aucune activation de double authentification en cours",
            ),
            ApiError::ImportPreviewExpired => (
                StatusCode::GONE,
                "import_preview_expired",
                "Aperçu d'import inconnu, expiré ou déjà appliqué",
            ),
            ApiError::ImportPreviewStale => (
                StatusCode::CONFLICT,
                "import_preview_stale",
                "Les données ont changé depuis l'aperçu : refaites l'aperçu",
            ),
            ApiError::ImportConfirmationRequired => (
                StatusCode::CONFLICT,
                "import_confirmation_required",
                "Cet import remplace des données existantes : confirmez explicitement",
            ),
            ApiError::ExternallyManaged => (
                StatusCode::CONFLICT,
                "externally_managed",
                "Ce tournoi est géré par une source externe : il se modifie chez la source",
            ),
            ApiError::AlreadyImported => (
                StatusCode::CONFLICT,
                "already_imported",
                "Ce tournoi externe est déjà importé",
            ),
            ApiError::SyncInProgress => (
                StatusCode::CONFLICT,
                "sync_in_progress",
                "Une synchronisation de ce tournoi est déjà en cours",
            ),
            ApiError::ExternalUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "external_unavailable",
                "La source externe est momentanément indisponible",
            ),
            ApiError::Internal(_) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "Erreur interne",
            ),
        }
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.parts().2)
    }
}

/// Corps JSON illisible : même format d'erreur que les handlers, sans détail par champ.
impl From<error::JsonPayloadError> for ApiError {
    fn from(_: error::JsonPayloadError) -> Self {
        ApiError::Validation(Vec::new())
    }
}

impl ResponseError for ApiError {
    fn status_code(&self) -> StatusCode {
        self.parts().0
    }

    fn error_response(&self) -> HttpResponse {
        let (status, code, message) = self.parts();
        if let ApiError::Internal(detail) = self {
            eprintln!("api-public : erreur interne : {detail}");
        }
        let mut body = json!({ "error": code, "message": message });
        if let ApiError::Validation(fields) = self
            && !fields.is_empty()
        {
            let errors: Map<String, Value> = fields
                .iter()
                .map(|(field, msg)| ((*field).to_string(), Value::String(msg.clone())))
                .collect();
            body["errors"] = Value::Object(errors);
        }
        if matches!(self, ApiError::EmailTaken) {
            body["errors"] = json!({"email":message});
        }
        HttpResponse::build(status).json(body)
    }
}
