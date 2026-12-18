//! Inscription, connexion, rafraîchissement et déconnexion.
//!
//! - Le jeton d'accès est un JWT HS256 de courte durée, sans état côté serveur ;
//! - le jeton de rafraîchissement est une chaîne aléatoire opaque, dont seule l'empreinte
//!   SHA-256 est stockée. Il est à usage unique : chaque rafraîchissement le remplace ;
//! - toutes les routes exigent un jeton d'accès `Authorization: Bearer` valide, sauf celles de
//!   `guard::route_policy` ; `/refresh` accepte un jeton expiré ;
//! - la déconnexion révoque le jeton de rafraîchissement. Le jeton d'accès reste valable
//!   jusqu'à son expiration (`ACCESS_TOKEN_TTL_SECS`) ;
//! - si la double authentification est active, `/login` (comme la connexion Google) ne renvoie
//!   qu'un défi de courte durée : les jetons ne sont émis qu'après `/login/2fa`
//!   ([`crate::security`]).

use crate::config::{AuthConfig, IpNetwork, SecurityConfig};
use crate::error::{ApiError, ErrorResponse};
use crate::game_io::GameStats;
use crate::google::GoogleAuth;
use crate::invitations::{InvitationNotifier, InvitationTtl, NoopInvitationNotifier};
use crate::mail::{Mailer, NoopMailer};
use crate::match_io::InSteps;
use crate::notifications::{Catalog, DEFAULT_RETRY_DELAY};
use crate::password_reset::{email_error, normalize_email};
use crate::push::{NoopPush, PushSender};
use crate::stat_io::StoreStats;
use crate::step_io::StoreSteps;
use crate::store::{AuthStore, Role, StoreError, UserRecord};
use crate::totp::TotpKey;
use crate::tournament_io::TournamentChild;
use crate::tournament_team_io::StoreTournamentTeams;
use actix_web::{HttpResponse, post, web};
use argon2::Argon2;
use argon2::password_hash::rand_core::{OsRng, RngCore};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use connectors::ConnectorRegistry;
use connectors::sync::{MemorySyncStore, SyncPolicy, SyncService};
use infra::{Cache, EventBus, LiveBus, MemoryBus, MemoryCache, MemoryLive};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

pub const USERNAME_MIN: usize = 3;
pub const USERNAME_MAX: usize = 32;
pub const PASSWORD_MIN: usize = 8;
pub const PASSWORD_MAX: usize = 128;
use crate::events::{EventSink, NoopEvents};

const DEFAULT_PUBLIC_URL: &str = "http://localhost:3000";
/// Durée d'un défi de second facteur émis par `/login`.
pub const MFA_CHALLENGE_TTL: std::time::Duration = std::time::Duration::from_secs(5 * 60);

#[derive(Clone)]
pub struct AppState {
    pub(crate) store: Arc<dyn AuthStore>,
    pub(crate) config: Arc<AuthConfig>,
    /// Empreinte factice, vérifiée quand le compte n'existe pas pour que « compte inconnu »
    /// et « mauvais mot de passe » prennent le même temps.
    pub(crate) dummy_hash: Arc<str>,
    /// Statistiques des jeux, importées et exportées avec eux (opaques pour les jeux). Par défaut
    /// celles de la base ([`StoreStats`]).
    pub(crate) stats: Arc<dyn GameStats>,
    /// Équipes, étapes et matchs des tournois, importés et exportés avec eux (opaques pour les
    /// tournois). Par défaut les équipes et les étapes sont celles de la base
    /// ([`StoreTournamentTeams`], [`StoreSteps`]) ; les matchs voyagent avec leur étape
    /// ([`StoreMatches`](crate::match_io::StoreMatches)), le niveau des tournois n'en accepte pas.
    pub(crate) tournament_teams: Arc<dyn TournamentChild>,
    pub(crate) steps: Arc<dyn TournamentChild>,
    pub(crate) matches: Arc<dyn TournamentChild>,
    /// Cache des fichiers d'export ([`export_cache`](crate::export_cache)). Par défaut en mémoire.
    pub(crate) cache: Arc<dyn Cache>,
    /// Envoi des e-mails ; par défaut [`NoopMailer`] (Resend n'est pas branché).
    pub(crate) mailer: Arc<dyn Mailer>,
    /// Origine publique du site, début des liens envoyés par e-mail.
    pub(crate) public_url: Arc<str>,
    /// Connexion Google, si configurée.
    pub(crate) google: Option<Arc<GoogleAuth>>,
    /// Clé de chiffrement des secrets TOTP, si configurée.
    pub(crate) totp_key: Option<TotpKey>,
    /// Proxys de confiance : derrière eux, le client est lu dans `X-Forwarded-For`.
    pub(crate) trusted_proxies: Arc<[IpNetwork]>,
    /// Destinataire des événements d'invitation ; par défaut [`NoopInvitationNotifier`].
    pub(crate) invitation_notifier: Arc<dyn InvitationNotifier>,
    /// Validité par défaut et maximale des invitations.
    pub(crate) invitation_ttl: InvitationTtl,
    /// Envoi des notifications push ; par défaut [`NoopPush`] (canal ignoré).
    pub(crate) push: Arc<dyn PushSender>,
    /// Types d'événements du moteur de notifications.
    pub(crate) catalog: Arc<Catalog>,
    /// Attente entre deux essais d'une livraison de notification.
    pub(crate) retry_delay: std::time::Duration,
    /// Événements d'inscription et de pointage ; par défaut ignorés (voir [`crate::events`]).
    pub(crate) events: Arc<dyn EventSink>,
    pub(crate) event_bus: Arc<dyn EventBus>,
    pub(crate) live: Arc<dyn LiveBus>,
    /// Sources externes et synchronisation ([`external`](crate::external)). Par défaut aucune
    /// source et un état en mémoire.
    pub(crate) sync: Arc<SyncService>,
}

impl AppState {
    pub fn new(
        store: Arc<dyn AuthStore>,
        config: AuthConfig,
    ) -> Result<Self, argon2::password_hash::Error> {
        let dummy_hash = hash_password("mot de passe factice")?;
        Ok(AppState {
            stats: Arc::new(StoreStats(store.clone())),
            tournament_teams: Arc::new(StoreTournamentTeams(store.clone())),
            steps: Arc::new(StoreSteps::new(store.clone())),
            matches: Arc::new(InSteps),
            cache: Arc::new(MemoryCache::new()),
            store,
            config: Arc::new(config),
            dummy_hash: dummy_hash.into(),
            mailer: Arc::new(NoopMailer),
            public_url: DEFAULT_PUBLIC_URL.into(),
            google: None,
            totp_key: None,
            trusted_proxies: Arc::from([]),
            invitation_notifier: Arc::new(NoopInvitationNotifier),
            invitation_ttl: InvitationTtl::default(),
            push: Arc::new(NoopPush),
            catalog: Arc::new(Catalog::builtin()),
            retry_delay: DEFAULT_RETRY_DELAY,
            events: Arc::new(NoopEvents),
            event_bus: Arc::new(MemoryBus::new()),
            live: Arc::new(MemoryLive::new()),
            sync: Arc::new(SyncService::new(
                ConnectorRegistry::new(),
                Arc::new(MemorySyncStore::new()),
                SyncPolicy::default(),
            )),
        })
    }

    /// Branche l'envoi des notifications push (Expo en production).
    pub fn with_push(mut self, push: Arc<dyn PushSender>) -> Self {
        self.push = push;
        self
    }

    /// Remplace le catalogue des événements, pour y enregistrer ceux d'une nouvelle fonction.
    pub fn with_catalog(mut self, catalog: Catalog) -> Self {
        self.catalog = Arc::new(catalog);
        self
    }

    /// Règle l'attente entre deux essais d'une livraison de notification.
    pub fn with_retry_delay(mut self, delay: std::time::Duration) -> Self {
        self.retry_delay = delay;
        self
    }

    /// Branche la destination des événements d'inscription et de pointage.
    pub fn with_events(mut self, events: Arc<dyn EventSink>) -> Self {
        self.events = events;
        self
    }

    pub fn with_bus(mut self, events: Arc<dyn EventBus>, live: Arc<dyn LiveBus>) -> Self {
        self.event_bus = events;
        self.live = live;
        self
    }

    /// Branche le sous-niveau qui importe et exporte les équipes des tournois.
    pub fn with_tournament_teams(mut self, teams: Arc<dyn TournamentChild>) -> Self {
        self.tournament_teams = teams;
        self
    }

    /// Branche le sous-niveau qui importe et exporte les étapes des tournois.
    pub fn with_steps(mut self, steps: Arc<dyn TournamentChild>) -> Self {
        self.steps = steps;
        self
    }

    /// Branche le sous-niveau qui importe et exporte les matchs des tournois.
    pub fn with_matches(mut self, matches: Arc<dyn TournamentChild>) -> Self {
        self.matches = matches;
        self
    }

    /// Branche le cache des exports (Redis en production).
    pub fn with_cache(mut self, cache: Arc<dyn Cache>) -> Self {
        self.cache = cache;
        self
    }

    /// Branche le sous-niveau qui importe et exporte les statistiques des jeux.
    pub fn with_stats(mut self, stats: Arc<dyn GameStats>) -> Self {
        self.stats = stats;
        self
    }

    /// Branche la connexion Google (réseau réel) et la clé TOTP de `config`.
    pub fn with_security(self, config: SecurityConfig) -> Result<Self, reqwest::Error> {
        let google = config.google.map(GoogleAuth::connect).transpose()?;
        Ok(self
            .with_google(google.map(Arc::new))
            .with_totp_key(config.totp_key)
            .with_trusted_proxies(config.trusted_proxies))
    }

    /// Proxys de confiance (le reverse proxy du déploiement) : derrière eux, l'adresse du client
    /// est lue dans `X-Forwarded-For` pour les limites par client.
    pub fn with_trusted_proxies(mut self, proxies: Vec<IpNetwork>) -> Self {
        self.trusted_proxies = proxies.into();
        self
    }

    /// Branche une connexion Google (un fournisseur simulé dans les tests).
    pub fn with_google(mut self, google: Option<Arc<GoogleAuth>>) -> Self {
        self.google = google;
        self
    }

    pub fn with_totp_key(mut self, key: Option<TotpKey>) -> Self {
        self.totp_key = key;
        self
    }

    /// Branche le destinataire des événements d'invitation (moteur de notifications).
    pub fn with_invitation_notifier(mut self, notifier: Arc<dyn InvitationNotifier>) -> Self {
        self.invitation_notifier = notifier;
        self
    }

    /// Règle la validité par défaut et maximale des invitations.
    pub fn with_invitation_ttl(mut self, ttl: InvitationTtl) -> Self {
        self.invitation_ttl = ttl;
        self
    }

    /// Branche les sources externes et leur synchronisation (PostgreSQL en production).
    pub fn with_sync(mut self, sync: Arc<SyncService>) -> Self {
        self.sync = sync;
        self
    }

    /// Branche l'envoi des e-mails ; `public_url` est l'origine publique du site (ex.
    /// `https://epickem.app`) : le lien de réinitialisation du mot de passe en est déduit.
    pub fn with_mailer(mut self, mailer: Arc<dyn Mailer>, public_url: &str) -> Self {
        self.mailer = mailer;
        self.public_url = public_url.into();
        self
    }

    /// Règle l'origine publique indépendamment de la configuration du transport e-mail.
    pub fn with_public_url(mut self, public_url: &str) -> Self {
        self.public_url = public_url.into();
        self
    }
}

/// Routes d'authentification, avec leur documentation OpenAPI.
pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(register)
        .service(login)
        .service(refresh)
        .service(logout);
}

#[derive(Deserialize, ToSchema)]
struct Credentials {
    #[serde(default)]
    #[schema(required = true, format = Email)]
    email: String,
    #[serde(default)]
    #[schema(required = true, min_length = 8, max_length = 128, format = Password)]
    password: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
struct RegisterRequest {
    picture: Option<crate::pictures::PictureInput>,
    #[serde(default)]
    #[schema(required = true, min_length = 3, max_length = 32, example = "alice")]
    username: String,
    #[serde(default)]
    #[schema(required = true, min_length = 8, max_length = 128, format = Password)]
    password: String,
    #[serde(default)]
    #[schema(required = true, max_length = 254, format = Email, example = "alice@example.com")]
    email: String,
    /// Preferred language for account emails; defaults to French.
    language: Option<crate::store::Language>,
}

#[derive(Deserialize, ToSchema)]
struct RefreshRequest {
    refresh_token: String,
}

#[derive(Serialize, ToSchema)]
struct RegisterResponse {
    id: Uuid,
    username: String,
}

#[derive(Serialize, ToSchema)]
pub(crate) struct TokenResponse {
    access_token: String,
    refresh_token: String,
    #[schema(example = "Bearer")]
    token_type: &'static str,
    /// Durée de validité du jeton d'accès, en secondes.
    expires_in: u64,
}

/// Second facteur exigé : présenter `mfa_token` et un code à `POST /login/2fa`.
#[derive(Serialize, ToSchema)]
pub(crate) struct MfaChallengeResponse {
    /// Toujours `true`.
    mfa_required: bool,
    mfa_token: String,
    /// Durée de validité du défi, en secondes.
    expires_in: u64,
}

/// Réponse d'une connexion : les jetons, ou un défi de second facteur.
#[derive(Serialize, ToSchema)]
#[serde(untagged)]
pub(crate) enum LoginResponse {
    Tokens(TokenResponse),
    MfaRequired(MfaChallengeResponse),
}

/// Contenu du jeton d'accès.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    /// Identifiant du compte.
    pub sub: Uuid,
    pub username: String,
    pub role: Role,
    pub iat: u64,
    pub exp: u64,
    /// Instant de la dernière authentification complète (mot de passe ou Google, et second
    /// facteur) : conservé par `/refresh`, il sert aux actions qui exigent une authentification
    /// récente. Absent des anciens jetons (`0`).
    #[serde(default)]
    pub auth_time: u64,
}

/// Vérifie la signature et l'expiration d'un jeton d'accès.
pub fn decode_access_token(token: &str, secret: &str) -> Option<Claims> {
    decode_claims(token, secret, true)
}

/// Vérifie seulement la signature : un jeton expiré est accepté (route `/refresh`).
pub fn decode_access_token_ignoring_expiry(token: &str, secret: &str) -> Option<Claims> {
    decode_claims(token, secret, false)
}

fn decode_claims(token: &str, secret: &str, check_expiry: bool) -> Option<Claims> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.leeway = 0;
    validation.validate_exp = check_expiry;
    let key = DecodingKey::from_secret(secret.as_bytes()).ok()?;
    jsonwebtoken::decode::<Claims>(token, &key, &validation)
        .ok()
        .map(|data| data.claims)
}

/// Crée un compte et renvoie directement les jetons, comme `/login`.
#[utoipa::path(
    post,
    path = "/register",
    tag = "auth",
    request_body = RegisterRequest,
    responses(
        (status = 201, description = "Compte créé", body = RegisterResponse),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 409, description = "Nom d'utilisateur ou adresse e-mail déjà pris", body = ErrorResponse),
    ),
)]
#[post("/register")]
async fn register(
    state: web::Data<AppState>,
    http: actix_web::HttpRequest,
    request: web::Json<RegisterRequest>,
) -> Result<HttpResponse, ApiError> {
    let request = request.into_inner();
    validate_registration(&request)?;
    if !crate::verification::within_peer_limit(&state, &http).await? {
        return Err(ApiError::VerificationLimited);
    }
    let email = normalize_email(&request.email);

    let picture = match request.picture {
        Some(p) => Some(p.decode().await?),
        None => None,
    };
    let password_hash = hash_password_blocking(request.password).await?;
    let token = new_token();
    let user = state
        .store
        .create_user_with_picture(
            &request.username,
            Some(&email),
            &password_hash,
            Some(&hash_token(&token)),
            picture,
        )
        .await
        .map_err(|err| match err {
            StoreError::UsernameTaken => ApiError::Conflict,
            StoreError::EmailTaken => ApiError::EmailTaken,
            other => ApiError::internal(other),
        })?;
    if let Some(language) = request.language {
        state
            .store
            .update_user_settings(
                user.id,
                crate::store::UserSettingsUpdate {
                    language: Some(language),
                    ..Default::default()
                },
            )
            .await
            .map_err(ApiError::internal)?;
    }
    crate::verification::send(&state, email, token, Some(user.username.clone()));
    Ok(HttpResponse::Created().json(RegisterResponse {
        id: user.id,
        username: user.username,
    }))
}

/// Échange des identifiants contre un jeton d'accès et un jeton de rafraîchissement.
#[utoipa::path(
    post,
    path = "/login",
    tag = "auth",
    request_body = Credentials,
    responses(
        (status = 200, description = "Jetons émis, ou défi de second facteur si la double authentification est active", body = LoginResponse),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Identifiants refusés", body = ErrorResponse),
        (status = 403, description = "Adresse e-mail non vérifiée", body = ErrorResponse),
    ),
)]
#[post("/login")]
async fn login(
    state: web::Data<AppState>,
    credentials: web::Json<Credentials>,
) -> Result<HttpResponse, ApiError> {
    let credentials = credentials.into_inner();
    let mut missing = Vec::new();
    let email = normalize_email(&credentials.email);
    if let Some(message) = email_error(&email) {
        missing.push(("email", message));
    }
    if credentials.password.is_empty() {
        missing.push(("password", "Saisissez votre mot de passe.".to_string()));
    }
    if !missing.is_empty() {
        return Err(ApiError::Validation(missing));
    }
    // Aucun compte n'a un mot de passe aussi long : inutile de payer un hachage.
    if credentials.password.chars().count() > PASSWORD_MAX {
        return Err(ApiError::Unauthorized);
    }

    let user = state
        .store
        .find_user_by_email(&email)
        .await
        .map_err(ApiError::internal)?;
    let hash = user
        .as_ref()
        .map_or_else(|| state.dummy_hash.to_string(), |u| u.password_hash.clone());
    let password = credentials.password;
    let verified = web::block(move || verify_password(&password, &hash))
        .await
        .map_err(ApiError::internal)?;
    match user {
        Some(user) if verified && user.email_verified_at.is_none() => {
            Err(ApiError::EmailUnverified)
        }
        Some(user) if verified => Ok(HttpResponse::Ok().json(begin_session(&state, &user).await?)),
        _ => Err(ApiError::Unauthorized),
    }
}

/// Le jeton de rafraîchissement doit appartenir au compte du jeton d'accès (éventuellement
/// expiré), vérifié par le middleware.
#[utoipa::path(
    post,
    path = "/refresh",
    tag = "auth",
    security(("bearer" = [])),
    request_body = RefreshRequest,
    responses(
        (status = 200, description = "Nouveaux jetons ; l'ancien jeton de rafraîchissement est invalidé", body = TokenResponse),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès ou de rafraîchissement refusé", body = ErrorResponse),
    ),
)]
#[post("/refresh")]
async fn refresh(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    request: web::Json<RefreshRequest>,
) -> Result<HttpResponse, ApiError> {
    let new_token = new_token();
    let rotated = state
        .store
        .rotate_refresh_token(
            claims.sub,
            &hash_token(&request.refresh_token),
            &hash_token(&new_token),
            state.config.refresh_token_ttl,
        )
        .await
        .map_err(ApiError::internal)?;
    if !rotated {
        return Err(ApiError::Unauthorized);
    }
    let user = state
        .store
        .find_user_by_id(claims.sub)
        .await
        .map_err(ApiError::internal)?
        .ok_or(ApiError::Unauthorized)?;
    Ok(HttpResponse::Ok().json(token_response(
        &state.config,
        &user,
        new_token,
        claims.auth_time,
    )?))
}

/// Idempotent : répond 204 même si le jeton est inconnu, déjà révoqué ou appartient à un
/// autre compte (dans ce cas il n'est pas révoqué).
#[utoipa::path(
    post,
    path = "/logout",
    tag = "auth",
    security(("bearer" = [])),
    request_body = RefreshRequest,
    responses(
        (status = 204, description = "Jeton de rafraîchissement révoqué"),
        (status = 400, description = "Requête invalide", body = ErrorResponse),
        (status = 401, description = "Jeton d'accès refusé", body = ErrorResponse),
    ),
)]
#[post("/logout")]
async fn logout(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    request: web::Json<RefreshRequest>,
) -> Result<HttpResponse, ApiError> {
    state
        .store
        .revoke_refresh_token(claims.sub, &hash_token(&request.refresh_token))
        .await
        .map_err(ApiError::internal)?;
    Ok(HttpResponse::NoContent().finish())
}

fn validate_registration(request: &RegisterRequest) -> Result<(), ApiError> {
    let mut errors = Vec::new();
    if let Some(message) = username_error(&request.username) {
        errors.push(("username", message));
    }
    if let Some(message) = password_error(&request.password) {
        errors.push(("password", message));
    }
    if let Some(message) = email_error(&normalize_email(&request.email)) {
        errors.push(("email", message));
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(ApiError::Validation(errors))
    }
}

/// Message d'erreur si `username` n'est pas un nom d'utilisateur valide.
pub(crate) fn username_error(username: &str) -> Option<String> {
    let len = username.chars().count();
    if !(USERNAME_MIN..=USERNAME_MAX).contains(&len) {
        Some(format!(
            "Le nom d'utilisateur doit contenir entre {USERNAME_MIN} et {USERNAME_MAX} caractères."
        ))
    } else if !username
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
    {
        Some("Utilisez uniquement des lettres, des chiffres, « _ », « . » ou « - ».".to_string())
    } else {
        None
    }
}

/// Message d'erreur si `password` n'est pas un mot de passe valide.
pub(crate) fn password_error(password: &str) -> Option<String> {
    let len = password.chars().count();
    (!(PASSWORD_MIN..=PASSWORD_MAX).contains(&len)).then(|| {
        format!("Le mot de passe doit contenir entre {PASSWORD_MIN} et {PASSWORD_MAX} caractères.")
    })
}

/// Hache un mot de passe sans bloquer un worker HTTP (Argon2 est volontairement coûteux).
pub(crate) async fn hash_password_blocking(password: String) -> Result<String, ApiError> {
    web::block(move || hash_password(&password))
        .await
        .map_err(ApiError::internal)?
        .map_err(ApiError::internal)
}

/// Secondes écoulées depuis l'époque Unix.
pub(crate) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Fin d'une authentification par mot de passe ou par Google : jetons, ou défi de second facteur
/// si le compte a activé la double authentification.
pub(crate) async fn begin_session(
    state: &AppState,
    user: &UserRecord,
) -> Result<LoginResponse, ApiError> {
    let security = state
        .store
        .security_status(user.id)
        .await
        .map_err(ApiError::internal)?;
    if security.totp_enabled {
        let mfa_token = new_token();
        state
            .store
            .create_mfa_challenge(user.id, &hash_token(&mfa_token), MFA_CHALLENGE_TTL)
            .await
            .map_err(ApiError::internal)?;
        return Ok(LoginResponse::MfaRequired(MfaChallengeResponse {
            mfa_required: true,
            mfa_token,
            expires_in: MFA_CHALLENGE_TTL.as_secs(),
        }));
    }
    Ok(LoginResponse::Tokens(issue_tokens(state, user).await?))
}

/// Émet un jeton de rafraîchissement et un jeton d'accès authentifiés à l'instant présent.
pub(crate) async fn issue_tokens(
    state: &AppState,
    user: &UserRecord,
) -> Result<TokenResponse, ApiError> {
    let refresh_token = new_token();
    state
        .store
        .insert_refresh_token(
            user.id,
            &hash_token(&refresh_token),
            state.config.refresh_token_ttl,
        )
        .await
        .map_err(ApiError::internal)?;
    token_response(&state.config, user, refresh_token, now_secs())
}

fn token_response(
    config: &AuthConfig,
    user: &UserRecord,
    refresh_token: String,
    auth_time: u64,
) -> Result<TokenResponse, ApiError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(ApiError::internal)?
        .as_secs();
    let claims = Claims {
        sub: user.id,
        username: user.username.clone(),
        role: user.role,
        iat: now,
        exp: now + config.access_token_ttl.as_secs(),
        auth_time,
    };
    let access_token = jsonwebtoken::encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(config.jwt_secret.as_bytes()).map_err(ApiError::internal)?,
    )
    .map_err(ApiError::internal)?;
    Ok(TokenResponse {
        access_token,
        refresh_token,
        token_type: "Bearer",
        expires_in: config.access_token_ttl.as_secs(),
    })
}

/// Empreinte Argon2 d'un mot de passe, au format PHC (aussi utilisée par le simulateur pour
/// créer ses comptes en base).
pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
}

pub(crate) fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .and_then(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed))
        .is_ok()
}

/// 256 bits d'aléa, en hexadécimal.
pub(crate) fn new_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex(&bytes)
}

/// Empreinte stockée en base : une fuite de la table ne donne pas de jeton utilisable.
pub(crate) fn hash_token(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut out, b| {
            let _ = write!(out, "{b:02x}");
            out
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_hash_round_trip() {
        let hash = hash_password("secret123").unwrap();
        assert!(verify_password("secret123", &hash));
        assert!(!verify_password("secret124", &hash));
        assert!(!verify_password("secret123", "pas un hash"));
    }

    #[test]
    fn refresh_tokens_are_random_and_hashed_deterministically() {
        let (a, b) = (new_token(), new_token());
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert_eq!(hash_token(&a), hash_token(&a));
        assert_ne!(hash_token(&a), a);
        assert_eq!(hash_token("abc").len(), 64);
    }

    #[test]
    fn access_token_round_trip() {
        let secret = "s".repeat(32);
        let secret = secret.as_str();
        let config = AuthConfig {
            jwt_secret: secret.into(),
            access_token_ttl: std::time::Duration::from_secs(60),
            refresh_token_ttl: std::time::Duration::from_secs(120),
        };
        let id = Uuid::new_v4();
        let user = UserRecord {
            id,
            username: "alice".into(),
            password_hash: String::new(),
            role: Role::Admin,
            email: None,
            email_verified_at: None,
            pending_email: None,
            picture_url: None,
        };
        let response = token_response(&config, &user, "r".into(), 42).unwrap();
        let claims = decode_access_token(&response.access_token, secret).unwrap();
        assert_eq!(claims.sub, id);
        assert_eq!(claims.username, "alice");
        assert_eq!(claims.role, Role::Admin);
        assert_eq!(claims.exp - claims.iat, 60);
        assert_eq!(claims.auth_time, 42);
        assert!(
            decode_access_token(&response.access_token, "autre-secret-autre-secret-autre")
                .is_none()
        );
    }
}
