//! Persistance des comptes et des jetons de rafraîchissement.
//!
//! Le trait [`AuthStore`] isole les handlers de PostgreSQL : [`PgStore`] sert en production,
//! [`MemoryStore`] sert aux tests sans base.

mod agenda;
mod alerts;
mod alerts_memory;
mod alerts_postgres;
mod competition;
mod games;
mod imported;
mod imports;
mod invitations;
mod match_workflows;
mod matches;
mod memory;
mod pickem;
mod pickem_memory;
mod pickem_postgres;
mod pictures;
mod postgres;
pub use pictures::{PictureKey, PictureKind, PictureStore};
mod projection;
mod security;
mod settings;
mod spectator;
mod spectator_memory;
mod spectator_postgres;
mod stats;
mod steps;
mod teams;
mod tournaments;

pub use self::agenda::{AgendaFilter, AgendaMatch, AgendaParticipant};
pub use self::alerts::{AlertStore, DueMatch, DueQuestion, Follow, InboxItem, NewInboxItem};
pub use self::competition::*;
pub use self::games::{Game, GameInput, GameUpdate};
pub(crate) use self::imported::local_id as imported_id;
pub use self::imported::{ImportedSummary, ImportedTournament, Imports};
pub use self::imports::{
    Entrant, EntryPlan, GamePlan, ImportPlan, MatchPlan, MemberPlan, ParticipantPlan, StepPlan,
    TeamPlan, TournamentPlan,
};
pub use self::invitations::{
    Invitation, InvitationAction, InvitationEvent, InvitationEventKind, InvitationFilter,
    InvitationInput, InvitationStatus, InvitationType,
};
pub(crate) use self::invitations::{registration_open, role_of};
pub use self::match_workflows::*;
pub use self::matches::{
    Bracket, GameFinish, GameImport, GameScores, GeneratedMatch, Generation, Match, MatchFinish,
    MatchGame, MatchGameParticipant, MatchImport, MatchInput, MatchParticipant, MatchResult,
    MatchScore, MatchStatus, MatchUpdate, Placement,
};
pub use self::memory::MemoryStore;
pub use self::pickem::{
    Answer, AnswerInput, BracketPredictionInput, Cancellation, CancellationReason, DuelScore,
    LeaderboardEntry, LeaderboardFilter, NewCancellation, PickOutcome, PickemStore, Prediction,
    PredictionConfig, PredictionConfigInput, PredictionInput, PredictionMode, Question,
    QuestionInput, QuestionKind, QuestionResults, QuestionUpdate, Resolution, Resolved, Truth,
};
pub use self::postgres::PgStore;
pub use self::projection::{
    ProjectedEntry, ProjectedGroup, ProjectedMatch, ProjectedMember, ProjectedParticipant,
    ProjectedStep, Projection,
};
pub use self::security::{
    GOOGLE, OAuthPurpose, OAuthState, SecurityStatus, SecurityStore, TotpRecord, Unlink,
};
pub use self::settings::{
    Category, Channel, ChannelPreferences, Language, MAX_PUSH_TOKENS, Platform, PushToken,
    SettingsUpdate as UserSettingsUpdate, Theme, UserSettings, override_key,
};
pub use self::spectator::{
    Award, AwardChanges, AwardKind, Group, LedgerEntry, LedgerQuery, LedgerReason, LedgerSource,
    NewAward, Season, SeasonInput, SpectatorStore,
};
pub use self::stats::{Stat, StatInput, StatOption, StatScope, StatType, StatUpdate};
pub use self::steps::{
    MatchType, QualificationPlacement, SeedingStrategy, Step, StepClosing, StepDefinition,
    StepFormat, StepGroup, StepInput, StepOutcome, StepParticipant, StepParticipantStatus,
    StepRules, StepScoring, StepStart, StepStatus,
};
pub(crate) use self::teams::now_rfc3339;
pub use self::teams::unix_to_rfc3339;
pub use self::teams::{
    MemberImport, Team, TeamImport, TeamInput, TeamMember, TeamRole, TeamUpdate, TournamentTeam,
    TournamentTeamInput, TournamentTeamMember,
};
pub use self::tournaments::{
    CheckInSettlement, FieldType, NamedParticipant, ParticipantChange, ParticipantImport,
    ParticipantInput, ParticipantStatus, ParticipantType, RegistrationField, RegistrationPolicy,
    RoleAssignment, RoleAuditAction, RoleAuditEntry, ScoringMode, ScoringRule,
    ScoringRuleDefinition, ScoringRuleImport, ScoringRuleInput,
    SettingsUpdate as TournamentSettingsUpdate, TeamScoringMode, Tournament, TournamentImport,
    TournamentInput, TournamentInvitation, TournamentMode, TournamentParticipant, TournamentRole,
    TournamentSettings, TournamentStatus, TournamentUpdate, Visibility, no_responses,
};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;
use std::str::FromStr;
use std::time::Duration;
use uuid::Uuid;

/// Rôle d'un compte. Toute inscription crée un `User` ; un administrateur peut changer le rôle
/// d'un compte (`PATCH /user/{id}/update`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Admin,
    Watcher,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Admin => "admin",
            Role::Watcher => "watcher",
        }
    }
}

impl FromStr for Role {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "user" => Ok(Role::User),
            "admin" => Ok(Role::Admin),
            "watcher" => Ok(Role::Watcher),
            other => Err(StoreError::Other(format!("rôle inconnu : {other}"))),
        }
    }
}

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: Uuid,
    pub username: String,
    pub password_hash: String,
    pub role: Role,
    /// Adresse e-mail en minuscules, si le compte en a une.
    pub email: Option<String>,
    pub pending_email: Option<String>,
    pub email_verified_at: Option<String>,
    pub picture_url: Option<String>,
}

/// Vue publique d'un compte : jamais l'empreinte du mot de passe. C'est aussi la valeur mise en
/// cache (voir [`PgStore`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
pub struct UserProfile {
    pub id: Uuid,
    pub username: String,
    pub role: Role,
    /// Référence locale de l’image de profil ou ancienne URL.
    #[serde(default)]
    pub picture_url: Option<String>,
}

impl From<&UserRecord> for UserProfile {
    fn from(user: &UserRecord) -> Self {
        UserProfile {
            id: user.id,
            username: user.username.clone(),
            role: user.role,
            picture_url: user.picture_url.clone(),
        }
    }
}

/// Modification partielle d'un compte : seuls les champs renseignés changent.
#[derive(Debug, Default, Clone)]
pub struct UserUpdate {
    pub username: Option<String>,
    pub password_hash: Option<String>,
    pub role: Option<Role>,
    /// Adresse e-mail, en minuscules.
    pub email: Option<String>,
    /// `Some(None)` efface la photo de profil.
    pub picture_url: Option<Option<String>>,
}

/// Refus d'un import qui remplacerait des matchs ayant un historique d'audit.
pub(crate) const AUDITED_MATCHES: &str =
    "Matches with an audit history cannot be replaced by an import; use a result correction.";

#[derive(Debug)]
pub enum StoreError {
    /// Le nom d'utilisateur existe déjà (sans tenir compte de la casse).
    UsernameTaken,
    PredictionLocked,
    PickemLocked,
    /// Le nom de jeu existe déjà (sans tenir compte de la casse).
    GameNameTaken,
    /// La clé de statistique existe déjà.
    StatKeyTaken,
    /// La statistique est utilisée par le barème d'un tournoi en cours.
    StatInUse,
    /// Le nom d'équipe existe déjà pour ce jeu (sans tenir compte de la casse).
    TeamNameTaken,
    /// Le compte est déjà membre actif de l'équipe.
    AlreadyTeamMember,
    /// Le compte est déjà membre du groupe d'amis.
    AlreadyGroupMember,
    /// L'équipe globale est déjà inscrite à ce tournoi.
    TeamAlreadyRegistered,
    /// Le joueur est déjà dans une équipe de ce tournoi.
    PlayerAlreadyRegistered,
    /// Le nom de tournoi existe déjà pour ce jeu (sans tenir compte de la casse).
    TournamentNameTaken,
    /// Une règle de barème existe déjà pour cette statistique dans ce tournoi.
    ScoringRuleTaken,
    /// Le joueur ou l'équipe est déjà inscrit à ce tournoi.
    AlreadyParticipant,
    /// Le tournoi a atteint son nombre maximum de participants.
    TournamentFull,
    /// L'inscrit n'est pas dans le statut attendu pour cette opération.
    ParticipantState,
    /// Une étape occupe déjà cette position dans le tournoi.
    StepPositionTaken,
    /// Le tournoi est `ongoing` ou `finished` : ses résultats sont verrouillés.
    TournamentLocked,
    /// Le contenu d'un fichier d'import est incohérent : détecté en planifiant l'import, pas une
    /// panne.
    InvalidPlan(String),
    /// Le tournoi a changé depuis l'aperçu de l'import : rien n'est écrit.
    ImportStale,
    /// L'étape n'est pas dans l'état attendu pour cette opération.
    StepState,
    /// Le match n'est pas dans l'état attendu pour cette opération.
    MatchState,
    /// L'adresse e-mail est déjà utilisée par un autre compte.
    EmailTaken,
    /// L'identité externe est déjà liée à un compte, ou le compte déjà lié à ce fournisseur.
    IdentityTaken,
    /// L'import changerait une statistique numérique (`flat`, `percent`) en `select` ou `mvp`,
    /// ou l'inverse (clé de la statistique).
    StatKindChanged(String),
    /// Une invitation en attente existe déjà pour ce compte et cette ressource.
    InvitationDuplicate,
    /// L'invitation n'est plus en attente (acceptée, refusée ou révoquée).
    InvitationNotPending,
    /// L'invitation a expiré ; son statut `expired` est enregistré.
    InvitationExpired,
    /// La ressource visée n'existe plus ou n'accepte plus de nouveau membre ou participant.
    InvitationUnavailable,
    /// L'équipe de tournoi a atteint la limite de titulaires ou de remplaçants (la valeur).
    TeamRosterFull(i32),
    Other(String),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::PredictionLocked => f.write_str("prediction locked"),
            StoreError::PickemLocked => f.write_str("question locked"),
            StoreError::UsernameTaken => f.write_str("nom d'utilisateur déjà pris"),
            StoreError::GameNameTaken => f.write_str("nom de jeu déjà pris"),
            StoreError::StatKeyTaken => f.write_str("clé de statistique déjà prise"),
            StoreError::StatInUse => f.write_str("statistique utilisée par un tournoi en cours"),
            StoreError::TeamNameTaken => f.write_str("nom d'équipe déjà pris"),
            StoreError::AlreadyTeamMember => f.write_str("compte déjà membre de l'équipe"),
            StoreError::AlreadyGroupMember => f.write_str("compte déjà membre du groupe"),
            StoreError::TeamAlreadyRegistered => f.write_str("équipe déjà inscrite au tournoi"),
            StoreError::PlayerAlreadyRegistered => {
                f.write_str("joueur déjà dans une équipe du tournoi")
            }
            StoreError::TournamentNameTaken => f.write_str("nom de tournoi déjà pris"),
            StoreError::ScoringRuleTaken => {
                f.write_str("règle de barème déjà définie pour cette statistique")
            }
            StoreError::AlreadyParticipant => f.write_str("participant déjà inscrit au tournoi"),
            StoreError::TournamentFull => f.write_str("tournoi complet"),
            StoreError::ParticipantState => f.write_str("l'inscrit n'est pas dans l'état attendu"),
            StoreError::StepPositionTaken => f.write_str("position d'étape déjà prise"),
            StoreError::InvalidPlan(detail) => f.write_str(detail),
            StoreError::ImportStale => f.write_str("le tournoi a changé depuis l'aperçu"),
            StoreError::TournamentLocked => {
                f.write_str("tournoi en cours ou terminé : résultats verrouillés")
            }
            StoreError::StepState => f.write_str("l'étape n'est pas dans l'état attendu"),
            StoreError::MatchState => f.write_str("le match n'est pas dans l'état attendu"),
            StoreError::EmailTaken => f.write_str("adresse e-mail déjà utilisée"),
            StoreError::IdentityTaken => f.write_str("identité externe déjà liée"),
            StoreError::StatKindChanged(key) => write!(
                f,
                "la statistique {key} ne peut pas passer de numérique à `select`/`mvp`, ni l'inverse"
            ),
            StoreError::InvitationDuplicate => f.write_str("invitation déjà en attente"),
            StoreError::InvitationNotPending => f.write_str("invitation plus en attente"),
            StoreError::InvitationExpired => f.write_str("invitation expirée"),
            StoreError::InvitationUnavailable => {
                f.write_str("ressource de l'invitation indisponible")
            }
            StoreError::TeamRosterFull(limit) => write!(f, "équipe limitée à {limit} joueurs"),
            StoreError::Other(detail) => f.write_str(detail),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<sqlx::Error> for StoreError {
    fn from(err: sqlx::Error) -> Self {
        match err.as_database_error().and_then(|e| e.code()).as_deref() {
            Some("P2001") => StoreError::PredictionLocked,
            Some("P2002") => StoreError::PickemLocked,
            _ => StoreError::Other(err.to_string()),
        }
    }
}

#[async_trait]
pub trait AuthStore: SecurityStore + PictureStore + Send + Sync {
    async fn agenda(
        &self,
        user: &UserRecord,
        filter: &AgendaFilter,
    ) -> Result<Vec<AgendaMatch>, StoreError>;

    /// Crée le compte ; [`StoreError::UsernameTaken`] si le nom est déjà utilisé,
    /// [`StoreError::EmailTaken`] si l'adresse e-mail (en minuscules) l'est.
    async fn create_user(
        &self,
        username: &str,
        email: Option<&str>,
        password_hash: &str,
    ) -> Result<UserRecord, StoreError> {
        self.create_user_with_token(username, email, password_hash, None)
            .await
    }

    async fn create_user_with_token(
        &self,
        username: &str,
        email: Option<&str>,
        password_hash: &str,
        verification_hash: Option<&str>,
    ) -> Result<UserRecord, StoreError> {
        self.create_user_with_picture(username, email, password_hash, verification_hash, None)
            .await
    }

    async fn create_user_with_picture(
        &self,
        username: &str,
        email: Option<&str>,
        password_hash: &str,
        verification_hash: Option<&str>,
        picture: Option<Vec<u8>>,
    ) -> Result<UserRecord, StoreError>;

    async fn allow_verification_request(&self, peer_hash: &str) -> Result<bool, StoreError>;
    async fn issue_verification(&self, email: &str, hash: &str) -> Result<bool, StoreError>;
    async fn activate_verification(&self, hash: &str) -> Result<(), StoreError>;
    async fn consume_verification(&self, hash: &str) -> Result<bool, StoreError>;
    async fn enroll_legacy(
        &self,
        id: Uuid,
        password_hash: &str,
        email: &str,
    ) -> Result<bool, StoreError>;

    /// Cherche un compte par nom d'utilisateur, sans tenir compte de la casse.
    async fn find_user_by_username(&self, username: &str)
    -> Result<Option<UserRecord>, StoreError>;

    /// Cherche un compte par adresse e-mail (en minuscules).
    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, StoreError>;

    /// Find the account targeted by a verification email, including pending addresses.
    async fn find_user_by_verification_email(
        &self,
        email: &str,
    ) -> Result<Option<UserRecord>, StoreError>;

    async fn find_user_by_id(&self, id: Uuid) -> Result<Option<UserRecord>, StoreError>;

    /// Profil public d'un compte (sans empreinte de mot de passe), éventuellement mis en cache.
    async fn find_profile(&self, id: Uuid) -> Result<Option<UserProfile>, StoreError>;

    /// Comptes par ordre de création, `limit` à partir de `offset`.
    async fn list_profiles(&self, limit: i64, offset: i64) -> Result<Vec<UserProfile>, StoreError>;

    /// Applique `update` ; `None` si le compte n'existe pas, [`StoreError::UsernameTaken`] si le
    /// nouveau nom est déjà utilisé, [`StoreError::EmailTaken`] si la nouvelle adresse l'est.
    async fn update_user(
        &self,
        id: Uuid,
        update: UserUpdate,
    ) -> Result<Option<UserProfile>, StoreError>;

    /// Returns v1 tour progress, optionally acknowledging a step for this account.
    async fn mobile_tour(
        &self,
        user: Uuid,
        advance: Option<i16>,
    ) -> Result<Option<i16>, StoreError>;

    /// Réglages du compte, complétés par les valeurs par défaut ; `None` si le compte n'existe
    /// pas.
    async fn user_settings(&self, user_id: Uuid) -> Result<Option<UserSettings>, StoreError>;

    /// Applique `update` (les préférences de notification fusionnent avec les existantes) et
    /// renvoie les réglages complets ; `None` si le compte n'existe pas.
    async fn update_user_settings(
        &self,
        user_id: Uuid,
        update: UserSettingsUpdate,
    ) -> Result<Option<UserSettings>, StoreError>;

    /// Enregistre l'appareil ; un jeton déjà connu change de propriétaire (l'appareil a changé
    /// de compte). `None` si le compte n'existe pas. Au-delà de [`MAX_PUSH_TOKENS`] appareils,
    /// les plus anciens sont retirés.
    async fn register_push_token(
        &self,
        user_id: Uuid,
        token: &str,
        platform: Platform,
    ) -> Result<Option<PushToken>, StoreError>;

    async fn list_push_tokens(&self, user_id: Uuid) -> Result<Vec<PushToken>, StoreError>;

    /// Révoque l'appareil s'il appartient à `user_id` ; `false` sinon.
    async fn revoke_push_token(&self, user_id: Uuid, token: &str) -> Result<bool, StoreError>;

    /// Retire un jeton refusé par le service de push, quel que soit son propriétaire.
    async fn remove_push_token(&self, token: &str) -> Result<(), StoreError>;

    /// Réserve la livraison `(event_key, user_id, channel)` ; `false` si elle l'est déjà
    /// (événement en double).
    async fn claim_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<bool, StoreError>;

    /// Libère la réservation après un échec de livraison, pour qu'un nouvel envoi soit possible.
    async fn release_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<(), StoreError>;

    /// Supprime le compte (et ses jetons de rafraîchissement) ; `false` s'il n'existait pas.
    /// Dans la même transaction, chaque tournoi dont il est propriétaire passe à un successeur :
    /// le plus ancien administrateur du tournoi, sinon le plus ancien administrateur global
    /// (transfert consigné dans le journal des rôles). Un tournoi ne perd son propriétaire que
    /// s'il n'existe aucun autre administrateur.
    async fn delete_user(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Enregistre l'empreinte d'un jeton de rafraîchissement valable pendant `ttl`.
    async fn insert_refresh_token(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<(), StoreError>;

    /// Révoque `old_hash` s'il est valide (existant, non révoqué, non expiré) et appartient à
    /// `user_id`, et enregistre `new_hash` à sa place, en une seule opération. Renvoie `false`
    /// si `old_hash` est inutilisable (rien n'est alors enregistré ni révoqué).
    async fn rotate_refresh_token(
        &self,
        user_id: Uuid,
        old_hash: &str,
        new_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError>;

    /// Révoque le jeton s'il appartient à `user_id` ; un jeton inconnu, déjà révoqué ou
    /// appartenant à un autre compte n'est pas une erreur (et n'est pas modifié).
    async fn revoke_refresh_token(&self, user_id: Uuid, token_hash: &str)
    -> Result<(), StoreError>;

    /// Jeux par ordre de nom, `limit` à partir de `offset`.
    async fn list_games(&self, limit: i64, offset: i64) -> Result<Vec<Game>, StoreError>;

    async fn tournament_team_roles(
        &self,
        user: Uuid,
        teams: &[Uuid],
    ) -> Result<Vec<(Uuid, TeamRole)>, StoreError>;

    async fn registered_tournaments(&self, user: Uuid) -> Result<Vec<Uuid>, StoreError>;

    async fn game_names(&self, ids: &[Uuid]) -> Result<Vec<(Uuid, String)>, StoreError>;

    async fn find_game(&self, id: Uuid) -> Result<Option<Game>, StoreError>;

    /// Crée le jeu ; [`StoreError::GameNameTaken`] si le nom est déjà utilisé.
    async fn create_game(&self, game: GameInput) -> Result<Game, StoreError>;

    /// Applique `update` ; `None` si le jeu n'existe pas, [`StoreError::GameNameTaken`] si le
    /// nouveau nom est déjà utilisé.
    async fn update_game(&self, id: Uuid, update: GameUpdate) -> Result<Option<Game>, StoreError>;

    /// Supprime le jeu ; `false` s'il n'existait pas.
    async fn delete_game(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Crée ou met à jour (par nom, sans tenir compte de la casse) les jeux donnés, en une
    /// seule opération : en cas d'erreur, aucun n'est modifié. Chaque jeu est renvoyé avec
    /// `true` s'il vient d'être créé. Les noms de `games` sont distincts.
    async fn upsert_games(&self, games: Vec<GameInput>) -> Result<Vec<(Game, bool)>, StoreError>;

    /// Statistiques par ordre de nom, `limit` à partir de `offset`.
    async fn list_stats(&self, limit: i64, offset: i64) -> Result<Vec<Stat>, StoreError>;

    async fn find_stat(&self, id: Uuid) -> Result<Option<Stat>, StoreError>;

    /// Crée la statistique ; [`StoreError::StatKeyTaken`] si la clé est déjà utilisée.
    async fn create_stat(&self, stat: StatInput) -> Result<Stat, StoreError>;

    /// Applique `update` ; `None` si la statistique n'existe pas, [`StoreError::StatKeyTaken`]
    /// si la nouvelle clé est déjà utilisée.
    async fn update_stat(&self, id: Uuid, update: StatUpdate) -> Result<Option<Stat>, StoreError>;

    /// Supprime la statistique (et ses liaisons avec les jeux) ; `false` si elle n'existait pas,
    /// [`StoreError::StatInUse`] si le barème d'un tournoi `ongoing` s'en sert.
    async fn delete_stat(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Statistiques liées au jeu, par ordre de nom ; `None` si le jeu n'existe pas.
    async fn list_game_stats(&self, game_id: Uuid) -> Result<Option<Vec<Stat>>, StoreError>;

    /// Lie la statistique au jeu (sans effet si elle l'est déjà) ; `false` si le jeu ou la
    /// statistique n'existe pas.
    async fn link_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError>;

    /// Délie la statistique du jeu ; `false` si elle n'y était pas liée.
    async fn unlink_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError>;

    /// Crée ou met à jour (par clé) les statistiques données, en une seule opération : en cas
    /// d'erreur, aucune n'est modifiée. Chacune est renvoyée avec `true` si elle vient d'être
    /// créée. Les clés de `stats` sont distinctes. [`StoreError::StatKindChanged`] si une
    /// statistique existante passerait de numérique à `select`/`mvp` ou l'inverse, comme le
    /// refuse `PATCH /stats/{id}`.
    async fn upsert_stats(&self, stats: Vec<StatInput>) -> Result<Vec<(Stat, bool)>, StoreError>;

    /// Remplace les statistiques liées au jeu par `stat_ids`, en une seule opération. `false`
    /// si le jeu ou l'une des statistiques n'existe pas (rien n'est alors modifié).
    async fn set_game_stats(&self, game_id: Uuid, stat_ids: Vec<Uuid>) -> Result<bool, StoreError>;

    /// Remplace les options de la statistique `select` pour le jeu, en une seule opération ;
    /// `false` si la statistique n'est pas une statistique `select` liée à ce jeu. L'ordre de
    /// `options` est conservé.
    async fn set_stat_options(
        &self,
        game_id: Uuid,
        stat_id: Uuid,
        options: Vec<StatOption>,
    ) -> Result<bool, StoreError>;

    /// Remplace les jeux liés à la statistique par `game_ids`, en une seule opération. `false`
    /// si la statistique ou l'un des jeux n'existe pas (rien n'est alors modifié).
    async fn set_stat_games(&self, stat_id: Uuid, game_ids: Vec<Uuid>) -> Result<bool, StoreError>;

    /// Équipes globales par ordre de nom, éventuellement d'un seul jeu, `limit` à partir de
    /// `offset`.
    async fn list_teams(
        &self,
        game_id: Option<Uuid>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Team>, StoreError> {
        self.list_teams_for_member(None, game_id, limit, offset)
            .await
    }

    async fn list_teams_for_member(
        &self,
        member: Option<Uuid>,
        game_id: Option<Uuid>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Team>, StoreError>;

    async fn find_team(&self, id: Uuid) -> Result<Option<Team>, StoreError>;

    /// Crée l'équipe et y inscrit son propriétaire (rôle `owner`) ;
    /// [`StoreError::TeamNameTaken`] si le nom est déjà pris pour ce jeu. Le jeu et le
    /// propriétaire existent.
    async fn create_team(&self, team: TeamInput) -> Result<Team, StoreError>;

    /// Applique `update` ; `None` si l'équipe n'existe pas, [`StoreError::TeamNameTaken`] si le
    /// nouveau nom est déjà pris pour ce jeu.
    async fn update_team(&self, id: Uuid, update: TeamUpdate) -> Result<Option<Team>, StoreError>;

    /// Supprime l'équipe et ses membres ; les équipes de tournoi copiées sont conservées
    /// (`team_id` repasse à `null`). `false` si elle n'existait pas.
    async fn delete_team(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Membres de l'équipe, actuels et anciens, par date d'arrivée ; `None` si elle n'existe pas.
    async fn list_team_members(&self, team_id: Uuid)
    -> Result<Option<Vec<TeamMember>>, StoreError>;

    /// Ajoute le compte à l'équipe ; `None` si l'équipe ou le compte n'existe pas,
    /// [`StoreError::AlreadyTeamMember`] s'il en est déjà membre actif.
    async fn add_team_member(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError>;

    /// Change le rôle d'un membre actif ; `None` s'il n'en est pas un.
    async fn set_team_member_role(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError>;

    /// Fait quitter l'équipe à un membre actif (la ligne est conservée avec `left_at`) ;
    /// `false` s'il n'en était pas un.
    async fn remove_team_member(&self, team_id: Uuid, user_id: Uuid) -> Result<bool, StoreError>;

    /// Crée ou met à jour (par jeu et nom, sans tenir compte de la casse) les équipes données,
    /// en une seule opération : en cas d'erreur, aucune n'est modifiée. Les membres d'une équipe
    /// existante sont **remplacés** par ceux du fichier. Chaque équipe est renvoyée avec `true`
    /// si elle vient d'être créée. Les couples (jeu, nom) sont distincts, les jeux et les
    /// comptes existent, et les membres respectent les contraintes d'appartenance (un seul
    /// `owner` actif, un seul passage actif par compte).
    async fn import_teams(&self, teams: Vec<TeamImport>) -> Result<Vec<(Team, bool)>, StoreError>;

    /// Équipes d'un tournoi par ordre de nom, `limit` à partir de `offset`.
    async fn list_tournament_teams(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<TournamentTeam>, StoreError>;

    async fn find_tournament_team(&self, id: Uuid) -> Result<Option<TournamentTeam>, StoreError>;

    /// Crée l'équipe de tournoi et ses membres en une seule opération ;
    /// [`StoreError::TeamAlreadyRegistered`] si l'équipe globale d'origine est déjà inscrite à
    /// ce tournoi, [`StoreError::PlayerAlreadyRegistered`] si un membre est déjà dans une autre
    /// équipe du tournoi.
    async fn create_tournament_team(
        &self,
        team: TournamentTeamInput,
    ) -> Result<TournamentTeam, StoreError>;

    /// Applique `update` ; `None` si l'équipe de tournoi n'existe pas. Aucune propagation vers
    /// l'équipe globale d'origine.
    async fn update_tournament_team(
        &self,
        id: Uuid,
        update: TeamUpdate,
    ) -> Result<Option<TournamentTeam>, StoreError>;

    /// Supprime l'équipe de tournoi et ses membres ; `false` si elle n'existait pas.
    async fn delete_tournament_team(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Membres de l'équipe de tournoi ; `None` si elle n'existe pas.
    async fn list_tournament_team_members(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentTeamMember>>, StoreError>;

    /// Ajoute le compte à l'équipe de tournoi ; `None` si l'équipe ou le compte n'existe pas,
    /// [`StoreError::PlayerAlreadyRegistered`] s'il est déjà dans une équipe de ce tournoi,
    /// [`StoreError::TeamRosterFull`] si l'équipe a déjà le maximum de titulaires (ou de
    /// remplaçants) permis par le tournoi. Le contrôle et l'ajout sont sérialisés par équipe.
    async fn add_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError>;

    /// Change le rôle d'un membre ; `None` s'il n'est pas dans l'équipe,
    /// [`StoreError::TeamRosterFull`] si le nouveau rôle dépasse la limite du tournoi. Le
    /// contrôle et la modification sont sérialisés par équipe.
    async fn set_tournament_team_member_role(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError>;

    /// Retire un membre de l'équipe de tournoi ; `false` s'il n'y était pas.
    async fn remove_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError>;
    /// Tournois par date de début, éventuellement d'un seul jeu ou d'un seul statut, `limit` à
    /// partir de `offset`. `templates` choisit les modèles plutôt que les tournois.
    async fn list_tournaments(
        &self,
        game_id: Option<Uuid>,
        status: Option<TournamentStatus>,
        templates: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Tournament>, StoreError>;

    async fn find_tournament(&self, id: Uuid) -> Result<Option<Tournament>, StoreError>;

    /// Crée le tournoi au statut `draft`. Le jeu existe et les champs sont cohérents.
    async fn create_tournament(
        &self,
        tournament: TournamentInput,
    ) -> Result<Tournament, StoreError>;

    /// Applique `update` ; `None` si le tournoi n'existe pas.
    async fn update_tournament(
        &self,
        id: Uuid,
        update: TournamentUpdate,
    ) -> Result<Option<Tournament>, StoreError>;

    /// Change le statut ; `None` si le tournoi n'existe pas. Les transitions autorisées sont
    /// vérifiées par l'appelant.
    async fn set_tournament_status(
        &self,
        id: Uuid,
        status: TournamentStatus,
    ) -> Result<Option<Tournament>, StoreError>;

    /// Supprime le tournoi, ses équipes, son barème et ses inscriptions ; `false` s'il n'existait
    /// pas.
    async fn delete_tournament(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Barème du tournoi, par statistique.
    async fn list_scoring_rules(&self, tournament_id: Uuid)
    -> Result<Vec<ScoringRule>, StoreError>;

    async fn find_scoring_rule(&self, id: Uuid) -> Result<Option<ScoringRule>, StoreError>;

    /// Ajoute la règle ; `None` si le tournoi n'existe pas ou si la statistique n'est pas liée
    /// à son jeu, [`StoreError::ScoringRuleTaken`] si la statistique a déjà une règle.
    async fn create_scoring_rule(
        &self,
        rule: ScoringRuleInput,
    ) -> Result<Option<ScoringRule>, StoreError>;

    /// Remplace la façon de calculer les points ; `None` si la règle n'existe pas.
    async fn replace_scoring_rule(
        &self,
        id: Uuid,
        definition: ScoringRuleDefinition,
    ) -> Result<Option<ScoringRule>, StoreError>;

    /// Supprime la règle ; `false` si elle n'existait pas.
    async fn delete_scoring_rule(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Inscrits du tournoi par date d'inscription, `limit` à partir de `offset`.
    async fn list_participants(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<TournamentParticipant>, StoreError>;

    async fn find_participant(&self, id: Uuid)
    -> Result<Option<TournamentParticipant>, StoreError>;

    /// Inscrit ; `None` si le tournoi n'existe pas, [`StoreError::AlreadyParticipant`] si le
    /// joueur ou l'équipe est déjà inscrit. Le statut initial est `pending` si les inscriptions
    /// sont soumises à approbation, sinon `registered`, ou `waitlisted` quand la capacité est
    /// atteinte et que la liste d'attente est activée ; sans liste d'attente,
    /// [`StoreError::TournamentFull`]. Seuls `registered`, `checked_in` et `disqualified`
    /// occupent une place. La vérification de capacité est sérialisée par tournoi. Le compte et
    /// l'équipe existent, l'équipe appartient au tournoi.
    async fn add_participant(
        &self,
        participant: ParticipantInput,
    ) -> Result<Option<TournamentParticipant>, StoreError>;

    /// Change le statut d'un inscrit, sous le verrou du tournoi ; `None` s'il n'existe pas.
    /// Passer d'un statut sans place à un statut qui en occupe une exige une place libre
    /// ([`StoreError::TournamentFull`] sinon). Libérer une place promeut la liste d'attente dans
    /// la même transaction (liste d'attente activée, tournoi `draft` ou `registration`).
    async fn set_participant_status(
        &self,
        id: Uuid,
        status: ParticipantStatus,
    ) -> Result<Option<ParticipantChange>, StoreError>;

    /// Supprime l'inscription et, si elle occupait une place, promeut la liste d'attente dans la
    /// même transaction (mêmes conditions que [`AuthStore::set_participant_status`]) ; renvoie
    /// les promus, `None` si l'inscription n'existait pas.
    async fn delete_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentParticipant>>, StoreError>;

    /// Inscrits en lice (`registered`, `checked_in`) par date d'inscription, avec le nom du
    /// compte et de l'équipe ; filtrés et paginés en base.
    async fn list_named_participants(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<NamedParticipant>, StoreError>;

    /// Approuve un inscrit `pending` : `registered` s'il reste une place, sinon `waitlisted`
    /// (liste d'attente activée) ou [`StoreError::TournamentFull`]. `None` s'il n'existe pas,
    /// [`StoreError::ParticipantState`] s'il n'est pas `pending`.
    async fn approve_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError>;

    /// Refuse un inscrit `pending` ou `waitlisted` ; `None` s'il n'existe pas,
    /// [`StoreError::ParticipantState`] dans un autre statut.
    async fn reject_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError>;

    /// Promeut les inscrits `waitlisted`, dans l'ordre d'inscription, tant qu'il reste des
    /// places ; renvoie les promus (devenus `registered`). Sérialisé par tournoi.
    async fn promote_waitlist(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentParticipant>, StoreError>;

    /// Traite la clôture du pointage, une seule fois : les inscrits `registered` qui n'ont pas
    /// pointé deviennent `absent`, puis la liste d'attente est promue dans la limite de la
    /// capacité. `None` si le tournoi n'existe pas ou si la clôture est déjà traitée.
    async fn settle_check_in(
        &self,
        tournament_id: Uuid,
    ) -> Result<Option<CheckInSettlement>, StoreError>;

    /// Rôle délégué du compte sur le tournoi, hors propriétaire.
    async fn find_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<TournamentRole>, StoreError>;

    async fn list_tournament_roles(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<RoleAssignment>, StoreError>;

    /// Attribue (ou change) le rôle du compte et le consigne dans le journal d'audit ; `None`
    /// si le tournoi ou le compte n'existe pas.
    async fn assign_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        role: TournamentRole,
        actor: Uuid,
    ) -> Result<Option<RoleAssignment>, StoreError>;

    /// Retire le rôle du compte et le consigne ; `false` s'il n'en avait pas.
    async fn revoke_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError>;

    /// Transfère la propriété à `new_owner` si le propriétaire est toujours `expected_owner` ;
    /// `false` sinon (le propriétaire a changé entre-temps) ou si le tournoi ou le compte
    /// n'existe pas. L'ancien propriétaire devient administrateur du tournoi, le nouveau perd
    /// son rôle délégué. Consigné dans le journal d'audit, en une seule opération.
    async fn transfer_tournament_ownership(
        &self,
        tournament_id: Uuid,
        expected_owner: Option<Uuid>,
        new_owner: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError>;

    /// Journal des rôles du tournoi, du plus ancien au plus récent.
    async fn list_role_audit(&self, tournament_id: Uuid)
    -> Result<Vec<RoleAuditEntry>, StoreError>;

    async fn list_tournament_invitations(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentInvitation>, StoreError>;

    /// Invite le compte (sans effet s'il l'est déjà) ; `None` si le tournoi ou le compte
    /// n'existe pas.
    async fn add_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        invited_by: Uuid,
    ) -> Result<Option<TournamentInvitation>, StoreError>;

    /// Retire l'invitation ; `false` s'il n'y en avait pas.
    async fn remove_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError>;

    async fn has_invitation(&self, tournament_id: Uuid, user_id: Uuid) -> Result<bool, StoreError>;

    /// Points per participant, summed across tournament steps.
    async fn participant_points(
        &self,
        tournament_id: Uuid,
    ) -> Result<HashMap<Uuid, f64>, StoreError>;

    /// Étapes du tournoi par position.
    async fn list_steps(&self, tournament_id: Uuid) -> Result<Vec<Step>, StoreError>;

    async fn find_step(&self, id: Uuid) -> Result<Option<Step>, StoreError>;

    /// Crée l'étape au statut `pending` ; `None` si le tournoi n'existe pas,
    /// [`StoreError::StepPositionTaken`] si la position est prise.
    async fn create_step(&self, step: StepInput) -> Result<Option<Step>, StoreError>;

    /// Remplace les réglages de l'étape ; `None` si elle n'existe pas,
    /// [`StoreError::StepPositionTaken`] si la position est prise.
    async fn replace_step(
        &self,
        id: Uuid,
        definition: StepDefinition,
    ) -> Result<Option<Step>, StoreError>;

    /// Supprime l'étape, ses groupes et ses participants ; `false` si elle n'existait pas.
    async fn delete_step(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Groupes de l'étape par rang.
    async fn list_step_groups(&self, step_id: Uuid) -> Result<Vec<StepGroup>, StoreError>;

    /// Participants de l'étape, par groupe puis par inscrit.
    async fn list_step_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<StepParticipant>, StoreError>;

    /// Passe l'étape `pending` en `ongoing` et crée ses groupes et ses participants, en une
    /// seule opération ; `None` si elle n'existe pas, [`StoreError::StepState`] si elle n'est pas
    /// `pending`. Les inscrits appartiennent au tournoi de l'étape.
    async fn start_step(&self, start: StepStart) -> Result<Option<Step>, StoreError>;

    /// Passe l'étape `ongoing` en `finished`, enregistre l'issue de chaque participant et lance
    /// l'étape suivante si `next` est renseigné, en une seule opération ; `None` si elle n'existe
    /// pas, [`StoreError::StepState`] si elle n'est pas `ongoing`.
    async fn close_step(&self, closing: StepClosing) -> Result<Option<Step>, StoreError>;

    /// Fixe le total de points d'un participant dans l'étape (renseigné par la saisie des
    /// résultats des matchs) ; `false` s'il n'y participe pas.
    async fn set_step_points(
        &self,
        step_id: Uuid,
        participant_id: Uuid,
        points: f64,
    ) -> Result<bool, StoreError>;

    /// Matchs de l'étape par groupe, manche puis création, éventuellement d'un seul groupe ou
    /// d'un seul statut.
    async fn list_matches(
        &self,
        step_id: Uuid,
        group_id: Option<Uuid>,
        status: Option<MatchStatus>,
    ) -> Result<Vec<Match>, StoreError>;

    async fn find_match(&self, id: Uuid) -> Result<Option<Match>, StoreError>;

    /// Participants des matchs de l'étape, par match puis par inscrit.
    async fn list_step_match_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<MatchParticipant>, StoreError>;

    /// Crée le match `scheduled` et ses participants (sans statistiques) en une seule opération.
    /// L'étape, le groupe, le match suivant et les inscrits existent et sont cohérents.
    async fn create_match(&self, input: MatchInput) -> Result<Match, StoreError>;

    /// Applique `update` ; `None` si le match n'existe pas.
    async fn update_match(
        &self,
        id: Uuid,
        update: MatchUpdate,
    ) -> Result<Option<Match>, StoreError>;

    /// Passe le match en `ongoing` (`started_at` prend l'instant présent s'il est vide) ou
    /// `cancelled` (`ended_at` prend l'instant présent) ; `None` s'il n'existe pas,
    /// [`StoreError::MatchState`] s'il est `finished` ou `cancelled`.
    async fn set_match_status(
        &self,
        id: Uuid,
        status: MatchStatus,
    ) -> Result<Option<Match>, StoreError>;

    /// Supprime le match et ses participants ; `false` s'il n'existait pas.
    async fn delete_match(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Enregistre les statistiques, les points, le rang et le résultat de participants du match
    /// `scheduled` ou `ongoing` ; `false` si le match n'existe pas, [`StoreError::MatchState`]
    /// s'il est `finished` ou `cancelled`. Les participants sont ceux du match.
    async fn save_match_scores(
        &self,
        match_id: Uuid,
        scores: Vec<MatchScore>,
    ) -> Result<bool, StoreError>;

    /// Termine le match en une seule opération (voir [`MatchFinish`]) ; `None` s'il n'existe pas,
    /// [`StoreError::MatchState`] s'il est déjà `finished` ou `cancelled`.
    async fn finish_match(&self, finish: MatchFinish) -> Result<Option<Match>, StoreError>;

    async fn match_prediction_locked(&self, match_id: Uuid) -> Result<bool, StoreError>;
    async fn tournament_pickem_locked(&self, tournament_id: Uuid) -> Result<bool, StoreError>;

    async fn competition_snapshot(
        &self,
        tournament_id: Uuid,
    ) -> Result<CompetitionSnapshot, StoreError>;
    /// Publish a local competition resolution only if its source snapshot is still current;
    /// returns the score history rows it wrote.
    async fn commit_competition_resolution(
        &self,
        tournament_id: Uuid,
        expected_revision: String,
        predictions: Vec<Resolved>,
        results: QuestionResults,
        settled: bool,
    ) -> Result<Vec<LedgerEntry>, StoreError>;
    async fn commit_competition_correction(
        &self,
        correction: CompetitionCorrection,
    ) -> Result<(), StoreError>;

    async fn match_workflow(&self, match_id: Uuid) -> Result<MatchWorkflow, StoreError>;
    async fn commit_schedule_batch(&self, updates: Vec<WorkflowCommit>) -> Result<(), StoreError>;
    async fn commit_match_workflow(
        &self,
        update: WorkflowCommit,
    ) -> Result<MatchWorkflow, StoreError>;
    async fn insert_match_evidence(&self, evidence: MatchEvidence) -> Result<(), StoreError>;
    async fn match_evidence(&self, id: Uuid) -> Result<Option<MatchEvidence>, StoreError>;

    /// Génère des matchs dans l'étape `ongoing`, avec leurs liens et les points des byes, en une
    /// seule opération ; [`StoreError::StepState`] si l'étape n'est pas `ongoing` ou si la
    /// génération a déjà eu lieu (voir [`Generation::initial`]) — jamais de doublon, même en cas
    /// d'appels concurrents. Renvoie les matchs créés, dans l'ordre de `matches`.
    async fn generate_matches(&self, generation: Generation) -> Result<Vec<Match>, StoreError>;
    /// Parties du match, par numéro, avec leurs participants.
    async fn list_match_games(&self, match_id: Uuid) -> Result<Vec<MatchGame>, StoreError>;

    /// Parties des matchs de l'étape, par match puis par numéro.
    async fn list_step_match_games(&self, step_id: Uuid) -> Result<Vec<MatchGame>, StoreError>;

    /// Ouvre la partie suivante du match (numéro = nombre de parties + 1, statut `ongoing`) avec
    /// les participants du match et passe le match en `ongoing` s'il est `scheduled`, en une
    /// seule opération. `None` si le match n'existe pas, [`StoreError::MatchState`] s'il est
    /// `finished` ou `cancelled`, ou si la partie précédente n'est pas terminée.
    async fn create_match_game(
        &self,
        match_id: Uuid,
        attributes: serde_json::Value,
    ) -> Result<Option<MatchGame>, StoreError>;

    /// Enregistre les attributs et les résultats d'une partie `ongoing` ; `None` si elle n'existe
    /// pas, [`StoreError::MatchState`] si elle est terminée ou si son match n'est plus ouvert.
    async fn save_game_scores(&self, scores: GameScores) -> Result<Option<MatchGame>, StoreError>;

    /// Termine la partie en une seule opération ; mêmes erreurs que `save_game_scores`.
    async fn finish_game(&self, finish: GameFinish) -> Result<Option<MatchGame>, StoreError>;

    /// Supprime une partie `ongoing` ; `false` si elle n'existe pas, [`StoreError::MatchState`]
    /// si elle est terminée ou si son match n'est plus ouvert.
    async fn delete_match_game(&self, game_id: Uuid) -> Result<bool, StoreError>;

    /// Remplace les matchs de l'étape (et leurs participants) par `matches`, en une seule
    /// opération ; `false` si l'étape n'existe pas. Les groupes et les inscrits appartiennent à
    /// l'étape, et `next` désigne un autre match de la liste.
    async fn replace_step_matches(
        &self,
        step_id: Uuid,
        game_id: Uuid,
        matches: Vec<MatchImport>,
    ) -> Result<bool, StoreError>;

    /// Crée ou met à jour (par jeu et nom, sans tenir compte de la casse) les tournois donnés,
    /// en une seule opération : en cas d'erreur, aucun n'est modifié. Le barème d'un tournoi
    /// existant est **remplacé** ; ses inscrits, ses équipes, ses étapes et ses matchs sont
    /// laissés à leurs sous-niveaux. Chaque tournoi est renvoyé avec `true` s'il vient d'être
    /// créé. Les couples (jeu, nom) sont distincts, les jeux existent et les statistiques sont
    /// liées au jeu de leur tournoi.
    async fn import_tournaments(
        &self,
        tournaments: Vec<TournamentImport>,
    ) -> Result<Vec<(Tournament, bool)>, StoreError>;

    /// Écrit tout le plan d'import en **une seule transaction** : en cas d'erreur, rien n'est
    /// modifié. Un tournoi existant (même jeu et même nom) est mis à jour et ses barème, équipes,
    /// inscrits, étapes et matchs sont remplacés ; sinon il est créé. Un tournoi existant
    /// `ongoing` ou `finished` est refusé ([`StoreError::TournamentLocked`]). Sous le verrou du
    /// tournoi, son état doit être celui de l'aperçu (`expected`, ou absent s'il devait être créé),
    /// sinon [`StoreError::ImportStale`]. Renvoie chaque tournoi avec `true` s'il vient d'être
    /// créé, dans l'ordre du plan.
    async fn apply_import(&self, plan: ImportPlan) -> Result<Vec<(Tournament, bool)>, StoreError>;

    /// Empreinte de tout ce que contient le tournoi (lui-même, barème, inscrits, équipes, étapes,
    /// groupes, matchs et leurs participants) : elle change à la moindre modification.
    async fn tournament_digest(&self, tournament_id: Uuid) -> Result<String, StoreError>;
    /// Modèles des tournois importés, servis par les lectures à la place de la base.
    fn imports(&self) -> &Imports;

    /// Pronostics et Pick'em des spectateurs.
    fn pickem(&self) -> &dyn PickemStore;

    /// Saisons, groupes d'amis, historique des points et récompenses des spectateurs.
    fn spectator(&self) -> &dyn SpectatorStore;

    /// Suivis, boîte de réception et échéances des rappels des spectateurs.
    fn alerts(&self) -> &dyn AlertStore;

    /// Reporte un tournoi importé dans le modèle local : statut, inscrits importés, étapes,
    /// groupes, matchs et résultats, rangés dans le cache ([`Imports`]) et jamais en base. Les
    /// identifiants locaux restent stables d'une synchronisation à l'autre ; ce qui a disparu
    /// de la source disparaît du modèle. `false` si le tournoi n'existe pas.
    async fn prepare_external(
        &self,
        tournament_id: Uuid,
        projection: Projection,
    ) -> Result<Option<Vec<connectors::sync::ProjectionEntry>>, StoreError> {
        let previous = self.imports().tournament(tournament_id).await;
        // Le jeu ne change pas : seul le premier report lit la ligne du tournoi.
        let game_id = match &previous {
            Some(model) => model.game_id,
            None => match self.find_tournament(tournament_id).await? {
                Some(tournament) => tournament.game_id,
                None => return Ok(None),
            },
        };
        let model =
            ImportedTournament::build(tournament_id, game_id, previous.as_ref(), projection);
        Ok(Some(Imports::prepare(&model).map_err(StoreError::Other)?))
    }

    async fn project_external(
        &self,
        tournament_id: Uuid,
        projection: Projection,
    ) -> Result<bool, StoreError> {
        let Some(entries) = self.prepare_external(tournament_id, projection).await? else {
            return Ok(false);
        };
        for entry in entries {
            self.imports()
                .cache()
                .set(
                    &entry.key,
                    entry.value,
                    infra::Ttl::from_secs(entry.ttl_secs),
                )
                .await
                .map_err(|e| StoreError::Other(e.to_string()))?;
        }
        Ok(true)
    }

    /// Remplace les inscrits du tournoi par `participants`, en une seule opération. Les comptes
    /// et les équipes existent, et les équipes sont celles du tournoi.
    async fn replace_participants(
        &self,
        tournament_id: Uuid,
        participants: Vec<ParticipantImport>,
    ) -> Result<(), StoreError>;

    /// Enregistre l'empreinte d'un jeton de réinitialisation valable pendant `ttl`, et invalide
    /// les jetons de réinitialisation encore en attente du compte.
    async fn insert_password_reset_token(
        &self,
        user_id: Uuid,
        expected_email: Option<&str>,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError>;

    /// Consomme le jeton s'il est valide (existant, non utilisé, non expiré) : remplace le mot de
    /// passe du compte par `password_hash` et révoque tous ses jetons de rafraîchissement, en une
    /// seule opération. Renvoie `false` si le jeton est inutilisable (rien n'est alors modifié).
    async fn consume_password_reset_token(
        &self,
        token_hash: &str,
        password_hash: &str,
    ) -> Result<bool, StoreError>;

    /// Crée l'invitation `pending` et son événement `created`, en une seule opération ;
    /// [`StoreError::InvitationDuplicate`] si une invitation en attente existe déjà pour ce
    /// compte et cette ressource.
    async fn create_invitation(&self, input: InvitationInput) -> Result<Invitation, StoreError>;

    async fn find_invitation(&self, id: Uuid) -> Result<Option<Invitation>, StoreError>;

    /// Invitation dont le lien a cette empreinte.
    async fn find_invitation_by_token(
        &self,
        token_hash: &str,
    ) -> Result<Option<Invitation>, StoreError>;

    /// Invitations, les plus récentes d'abord, avec leur nombre total hors pagination.
    async fn list_invitations(
        &self,
        filter: InvitationFilter,
    ) -> Result<(Vec<Invitation>, i64), StoreError>;

    /// Historique de l'invitation, du plus ancien au plus récent.
    async fn list_invitation_events(&self, id: Uuid) -> Result<Vec<InvitationEvent>, StoreError>;

    /// Applique la réponse `action` de `actor` à l'invitation, en une seule opération atomique
    /// protégée contre les accès concurrents : revérifie le statut et l'expiration, puis, pour
    /// `Accept`, crée l'adhésion ou l'inscription en revalidant les règles de la ressource
    /// (droits actuels de l'invitant, existence, statut, fenêtre d'inscription, politique
    /// d'approbation, liste d'attente, capacité et doublons), change le statut et
    /// trace l'événement. `None` si l'invitation n'existe pas, [`StoreError::InvitationNotPending`]
    /// si elle n'est plus en attente, [`StoreError::InvitationExpired`] si elle a expiré (le
    /// statut `expired` est alors enregistré), [`StoreError::InvitationUnavailable`] si la
    /// ressource n'accepte plus l'invité, et les erreurs d'adhésion ou d'inscription
    /// (`AlreadyTeamMember`, `PlayerAlreadyRegistered`, `AlreadyParticipant`, `TournamentFull`).
    /// Une invitation par lien reste `pending` jusqu'à `max_uses` acceptations.
    async fn respond_invitation(
        &self,
        id: Uuid,
        actor: Uuid,
        action: InvitationAction,
    ) -> Result<Option<Invitation>, StoreError>;

    /// Passe en `expired` les invitations en attente dont l'échéance est dépassée, avec leur
    /// événement, et les renvoie.
    async fn expire_invitations(&self) -> Result<Vec<Invitation>, StoreError>;
}
