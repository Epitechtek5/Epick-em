//! Implémentation PostgreSQL de [`AuthStore`] (tables `users` et `refresh_tokens`,
//! voir `db/changelog`).

use super::{
    CompetitionCorrection, CompetitionSnapshot, MatchEvidence, MatchWorkflow, WorkflowCommit,
};
#[path = "postgres_competition.rs"]
mod competition;
use super::{
    AUDITED_MATCHES, AuthStore, CheckInSettlement, Entrant, Game, GameFinish, GameInput,
    GameScores, GameUpdate, Generation, ImportPlan, Imports, Invitation, InvitationAction,
    InvitationEvent, InvitationEventKind, InvitationFilter, InvitationInput, InvitationStatus,
    InvitationType, Match, MatchFinish, MatchGame, MatchGameParticipant, MatchImport, MatchInput,
    MatchParticipant, MatchScore, MatchStatus, MatchUpdate, NamedParticipant, ParticipantChange,
    ParticipantImport, ParticipantInput, ParticipantStatus, RegistrationField, Role,
    RoleAssignment, RoleAuditEntry, ScoringRule, ScoringRuleDefinition, ScoringRuleInput, Stat,
    StatInput, StatOption, StatUpdate, Step, StepClosing, StepDefinition, StepGroup, StepInput,
    StepParticipant, StepStart, StepStatus, StoreError, Team, TeamImport, TeamInput, TeamMember,
    TeamRole, TeamUpdate, Tournament, TournamentImport, TournamentInput, TournamentInvitation,
    TournamentParticipant, TournamentPlan, TournamentRole, TournamentSettings, TournamentStatus,
    TournamentTeam, TournamentTeamInput, TournamentTeamMember, TournamentUpdate, UserProfile,
    UserRecord, UserUpdate,
};
use super::{
    Channel, Language, MAX_PUSH_TOKENS, Platform, PushToken, Theme, UserSettings,
    UserSettingsUpdate,
};
use async_trait::async_trait;
use infra::{CachedDb, Ttl};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use std::collections::BTreeMap;
use std::collections::HashMap;
use std::time::Duration;
use uuid::Uuid;

mod agenda;
mod security;

/// Code SQLSTATE d'une violation de contrainte d'unicité.
const UNIQUE_VIOLATION: &str = "23505";
/// Code SQLSTATE d'une violation de clé étrangère.
const FOREIGN_KEY_VIOLATION: &str = "23503";
/// Code SQLSTATE d'un verrou indisponible avec NOWAIT.
const LOCK_NOT_AVAILABLE: &str = "55P03";
const IMPORT_LOCK_TIMEOUT: Duration = Duration::from_secs(5);
const IMPORT_LOCK_RETRY_DELAY: Duration = Duration::from_millis(50);

/// Durée de vie d'un profil en cache. Les modifications et suppressions invalident l'entrée ;
/// le TTL ne borne que la durée d'une valeur périmée si l'invalidation échoue.
const PROFILE_TTL: Ttl = Ttl::from_mins(5);

/// Seuls les profils (sans empreinte de mot de passe) passent par le cache ; la connexion et le
/// rafraîchissement lisent toujours la base.
///
/// Un tournoi importé (start.gg…) n'a en base que sa ligne : ses inscrits, étapes et matchs
/// sont lus dans le cache ([`Imports`]).
pub struct PgStore {
    db: CachedDb,
    pub(super) pool: PgPool,
    imports: Imports,
}

impl PgStore {
    pub fn new(db: CachedDb) -> Self {
        let pool = db.pool().clone();
        let imports = Imports::new(db.cache().clone());
        PgStore { db, pool, imports }
    }

    pub(super) async fn invalidate_profile(&self, id: Uuid) {
        self.db.invalidate(&[&profile_key(id)]).await;
    }

    /// Applique le statut et la taille des tournois importés, lus dans le cache.
    async fn with_imports(&self, tournaments: &mut [Tournament]) {
        for tournament in tournaments {
            if let Some(summary) = self.imports.summary(tournament.id).await {
                summary.apply(tournament);
            }
        }
    }
}

fn profile_key(id: Uuid) -> String {
    format!("user:{id}")
}

type ProfileRow = (Uuid, String, String, Option<String>);

fn profile(row: ProfileRow) -> Result<UserProfile, StoreError> {
    Ok(UserProfile {
        id: row.0,
        username: row.1,
        role: row.2.parse::<Role>()?,
        picture_url: row.3,
    })
}

/// Un rôle illisible en base remonte comme une erreur de décodage sqlx.
fn decode(err: StoreError) -> sqlx::Error {
    sqlx::Error::Decode(Box::new(err))
}

/// Violation d'unicité sur le nom d'utilisateur ou sur l'adresse e-mail.
fn username_taken(err: sqlx::Error) -> StoreError {
    match &err {
        sqlx::Error::Database(db) if db.code().as_deref() == Some(UNIQUE_VIOLATION) => {
            if matches!(
                db.constraint(),
                Some("users_email_key" | "users_pending_email_key")
            ) {
                StoreError::EmailTaken
            } else {
                StoreError::UsernameTaken
            }
        }
        _ => err.into(),
    }
}

type GameRow = (Uuid, String, String, Vec<String>);

fn game(row: GameRow) -> Game {
    Game {
        id: row.0,
        name: row.1,
        description: row.2,
        images: row.3,
    }
}

fn game_name_taken(err: sqlx::Error) -> StoreError {
    match &err {
        sqlx::Error::Database(db) if db.code().as_deref() == Some(UNIQUE_VIOLATION) => {
            StoreError::GameNameTaken
        }
        _ => err.into(),
    }
}

type StatRow = (Uuid, String, String, String, String);

fn stat(row: StatRow) -> Result<Stat, StoreError> {
    Ok(Stat {
        id: row.0,
        name: row.1,
        key: row.2,
        kind: row.3.parse()?,
        scope: row.4.parse()?,
        options: Vec::new(),
    })
}

fn stat_key_taken(err: sqlx::Error) -> StoreError {
    match &err {
        sqlx::Error::Database(db) if db.code().as_deref() == Some(UNIQUE_VIOLATION) => {
            StoreError::StatKeyTaken
        }
        _ => err.into(),
    }
}

/// Horodatage RFC 3339 en UTC, avec les microsecondes de PostgreSQL : sans perte à l'aller-retour.
pub(super) fn ts(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
}

/// Colonnes de `teams`, dans l'ordre de [`TeamRow`].
fn team_columns() -> String {
    format!(
        "id, game_id, name, tag, picture_url, owner_id, {} AS created_at, {} AS updated_at",
        ts("created_at"),
        ts("updated_at")
    )
}

/// Colonnes de `tournament_teams`, dans l'ordre de [`TournamentTeamRow`].
fn tournament_team_columns() -> String {
    format!(
        "id, tournament_id, team_id, name, tag, picture_url, owner_id, {} AS created_at",
        ts("created_at")
    )
}

fn member_columns() -> String {
    format!(
        "user_id, role, {} AS joined_at, {} AS left_at",
        ts("joined_at"),
        ts("left_at")
    )
}

type TeamRow = (
    Uuid,
    Uuid,
    String,
    Option<String>,
    Option<String>,
    Uuid,
    String,
    String,
);

fn team(row: TeamRow) -> Team {
    Team {
        id: row.0,
        game_id: row.1,
        name: row.2,
        tag: row.3,
        picture_url: row.4,
        owner_id: row.5,
        created_at: row.6,
        updated_at: row.7,
    }
}

type TeamMemberRow = (Uuid, String, String, Option<String>);

fn team_member(row: TeamMemberRow) -> Result<TeamMember, StoreError> {
    Ok(TeamMember {
        user_id: row.0,
        role: row.1.parse::<TeamRole>()?,
        joined_at: row.2,
        left_at: row.3,
    })
}

type TournamentTeamRow = (
    Uuid,
    Uuid,
    Option<Uuid>,
    String,
    Option<String>,
    Option<String>,
    Uuid,
    String,
);

fn tournament_team(row: TournamentTeamRow) -> TournamentTeam {
    TournamentTeam {
        id: row.0,
        tournament_id: row.1,
        team_id: row.2,
        name: row.3,
        tag: row.4,
        picture_url: row.5,
        owner_id: row.6,
        created_at: row.7,
    }
}

fn tournament_member(row: (Uuid, String)) -> Result<TournamentTeamMember, StoreError> {
    Ok(TournamentTeamMember {
        user_id: row.0,
        role: row.1.parse::<TeamRole>()?,
    })
}

/// Traduit la violation d'une contrainte d'unicité des équipes (reconnue à son nom) ; les autres
/// erreurs restent des pannes.
fn team_conflict(err: sqlx::Error) -> StoreError {
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
    {
        match db.constraint() {
            Some("teams_game_name_lower_key") => return StoreError::TeamNameTaken,
            Some("team_member_active_key") => return StoreError::AlreadyTeamMember,
            Some("tournament_teams_team_key") => return StoreError::TeamAlreadyRegistered,
            Some("tournament_team_member_user_key") => {
                return StoreError::PlayerAlreadyRegistered;
            }
            _ => {}
        }
    }
    err.into()
}

fn is_foreign_key_violation(err: &sqlx::Error) -> bool {
    matches!(err, sqlx::Error::Database(db) if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION))
}

/// Colonnes de `invitations`, dans l'ordre de [`InvitationRow`].
fn invitation_columns() -> String {
    format!(
        "id, type, resource_id, inviter_id, recipient_id, status, token_hash IS NOT NULL, \
         max_uses, uses, metadata::text, {} AS expires_at, {} AS created_at, \
         {} AS updated_at, {} AS responded_at",
        ts("expires_at"),
        ts("created_at"),
        ts("updated_at"),
        ts("responded_at")
    )
}

type InvitationRow = (
    Uuid,
    String,
    Uuid,
    Uuid,
    Option<Uuid>,
    String,
    bool,
    Option<i32>,
    i32,
    String,
    String,
    String,
    String,
    Option<String>,
);

fn invitation(row: InvitationRow) -> Result<Invitation, StoreError> {
    let metadata: serde_json::Value =
        serde_json::from_str(&row.9).map_err(|err| StoreError::Other(err.to_string()))?;
    Ok(Invitation {
        id: row.0,
        kind: row.1.parse()?,
        resource_id: row.2,
        inviter_id: row.3,
        recipient_id: row.4,
        role: super::role_of(&metadata)?,
        status: row.5.parse()?,
        is_link: row.6,
        max_uses: row.7,
        uses: row.8,
        expires_at: row.10,
        created_at: row.11,
        updated_at: row.12,
        responded_at: row.13,
    })
}

async fn insert_invitation_event(
    conn: &mut sqlx::PgConnection,
    invitation_id: Uuid,
    kind: InvitationEventKind,
    actor: Option<Uuid>,
) -> Result<(), StoreError> {
    sqlx::query(
        "INSERT INTO invitation_events (invitation_id, kind, actor_id) VALUES ($1, $2, $3)",
    )
    .bind(invitation_id)
    .bind(kind.as_str())
    .bind(actor)
    .execute(conn)
    .await?;
    Ok(())
}

/// Crée l'adhésion ou l'inscription de `actor` dans la transaction de l'acceptation, en
/// verrouillant la ressource et en revalidant ses règles.
async fn apply_invitation(
    conn: &mut sqlx::PgConnection,
    invitation: &Invitation,
    actor: Uuid,
) -> Result<(), StoreError> {
    // Une invitation à un compte ne s'accepte que par ce compte.
    if invitation
        .recipient_id
        .is_some_and(|recipient| recipient != actor)
    {
        return Err(StoreError::InvitationUnavailable);
    }
    let role = invitation.role.filter(|role| *role != TeamRole::Owner);
    match invitation.kind {
        InvitationType::Team => {
            let Some(role) = role else {
                return Err(StoreError::InvitationUnavailable);
            };
            let owner =
                sqlx::query_scalar::<_, Uuid>("SELECT owner_id FROM teams WHERE id = $1 FOR SHARE")
                    .bind(invitation.resource_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            if owner != Some(invitation.inviter_id) {
                return Err(StoreError::InvitationUnavailable);
            }
            sqlx::query("INSERT INTO team_member (team_id, user_id, role) VALUES ($1, $2, $3)")
                .bind(invitation.resource_id)
                .bind(actor)
                .bind(role.as_str())
                .execute(conn)
                .await
                .map_err(invitation_conflict)?;
        }
        InvitationType::TournamentTeam => {
            let Some(role) = role else {
                return Err(StoreError::InvitationUnavailable);
            };
            if !lock_roster_room(conn, invitation.resource_id, actor, role).await? {
                return Err(StoreError::InvitationUnavailable);
            }
            let team = sqlx::query_as::<_, (Uuid, String)>(
                "SELECT tt.owner_id, t.status FROM tournament_teams tt \
                 JOIN tournaments t ON t.id = tt.tournament_id \
                 WHERE tt.id = $1 FOR SHARE OF tt, t",
            )
            .bind(invitation.resource_id)
            .fetch_optional(&mut *conn)
            .await?;
            if !matches!(team, Some((owner, ref status)) if owner == invitation.inviter_id && matches!(status.as_str(), "draft" | "registration"))
            {
                return Err(StoreError::InvitationUnavailable);
            }
            sqlx::query(
                "INSERT INTO tournament_team_member (tournament_team_id, tournament_id, user_id, role) \
                 SELECT id, tournament_id, $2, $3 FROM tournament_teams WHERE id = $1",
            )
            .bind(invitation.resource_id)
            .bind(actor)
            .bind(role.as_str())
            .execute(conn)
            .await
            .map_err(invitation_conflict)?;
        }
        InvitationType::Tournament => {
            // Le verrou sur le tournoi sérialise les inscriptions : le plafond ne se dépasse pas.
            let row = sqlx::query_as::<
                _,
                (
                    String,
                    String,
                    i32,
                    Option<String>,
                    Option<String>,
                    String,
                    String,
                    bool,
                    bool,
                ),
            >(sqlx::AssertSqlSafe(format!(
                "SELECT participant_type, status, max_participants, {}, {}, {}, \
                        registration_policy, waiting_list_enabled, \
                        EXISTS (SELECT 1 FROM users WHERE id = $2 AND role = 'admin') \
                 FROM tournaments WHERE id = $1 FOR UPDATE",
                ts("registration_open_at"),
                ts("registration_close_at"),
                ts("now()")
            )))
            .bind(invitation.resource_id)
            .bind(invitation.inviter_id)
            .fetch_optional(&mut *conn)
            .await?;
            let Some((
                kind,
                status,
                max,
                open_at,
                close_at,
                now,
                policy,
                waiting_list,
                inviter_is_admin,
            )) = row
            else {
                return Err(StoreError::InvitationUnavailable);
            };
            let open = super::registration_open(
                status.parse()?,
                open_at.as_deref(),
                close_at.as_deref(),
                &now,
            );
            if kind != "solo" || !open || !inviter_is_admin {
                return Err(StoreError::InvitationUnavailable);
            }
            let participant_status = if policy == "approval_required" {
                ParticipantStatus::Pending
            } else if sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM tournament_participant \
                 WHERE tournament_id = $1 \
                   AND status IN ('registered', 'checked_in', 'disqualified')",
            )
            .bind(invitation.resource_id)
            .fetch_one(&mut *conn)
            .await?
                >= i64::from(max)
            {
                if waiting_list {
                    ParticipantStatus::Waitlisted
                } else {
                    return Err(StoreError::TournamentFull);
                }
            } else {
                ParticipantStatus::Registered
            };
            sqlx::query(
                "INSERT INTO tournament_participant \
                 (tournament_id, user_id, status, responses) VALUES ($1, $2, $3, '{}'::jsonb)",
            )
            .bind(invitation.resource_id)
            .bind(actor)
            .bind(participant_status.as_str())
            .execute(conn)
            .await
            .map_err(invitation_conflict)?;
        }
        InvitationType::Group => {
            // Le groupe doit encore exister et appartenir à l'invitant.
            let joined = sqlx::query(
                "INSERT INTO spectator_group_member (group_id, user_id) \
                 SELECT id, $2 FROM spectator_group WHERE id = $1 AND owner_id = $3 FOR SHARE",
            )
            .bind(invitation.resource_id)
            .bind(actor)
            .bind(invitation.inviter_id)
            .execute(conn)
            .await
            .map_err(|err| {
                if let sqlx::Error::Database(db) = &err
                    && db.code().as_deref() == Some(UNIQUE_VIOLATION)
                {
                    StoreError::AlreadyGroupMember
                } else {
                    invitation_conflict(err)
                }
            })?;
            if joined.rows_affected() == 0 {
                return Err(StoreError::InvitationUnavailable);
            }
        }
    }
    Ok(())
}

/// Conflit d'adhésion ou d'inscription ; un compte ou une ressource disparus rendent
/// l'invitation indisponible.
fn invitation_conflict(err: sqlx::Error) -> StoreError {
    if is_foreign_key_violation(&err) {
        return StoreError::InvitationUnavailable;
    }
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
        && matches!(
            db.constraint(),
            Some("tournament_participant_user_key" | "tournament_participant_team_key")
        )
    {
        return StoreError::AlreadyParticipant;
    }
    // Déjà dans cette même équipe de tournoi : la clé primaire se déclenche avant l'unicité par
    // tournoi.
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
        && db.constraint() == Some("tournament_team_member_pkey")
    {
        return StoreError::PlayerAlreadyRegistered;
    }
    team_conflict(err)
}

/// Colonnes de `tournaments`, dans l'ordre lu par [`TournamentRow`].
fn tournament_columns() -> String {
    format!(
        "id, game_id, name, description, {} AS start_date, {} AS end_date, \
         {} AS registration_open_at, {} AS registration_close_at, participant_type, \
         max_participants, team_scoring_mode, team_scoring_n, status, {} AS created_at, \
         {} AS updated_at, mode, location, visibility, rules, team_min_starters, \
         team_max_starters, team_max_substitutes, registration_policy, waiting_list_enabled, \
         registration_fields::text AS registration_fields, {} AS check_in_open_at, \
         {} AS check_in_close_at, {} AS check_in_settled_at, owner_id, is_template, \
         CASE WHEN picture IS NOT NULL THEN '/pictures/tournaments/' || id::text END AS picture_url",
        ts("start_date"),
        ts("end_date"),
        ts("registration_open_at"),
        ts("registration_close_at"),
        ts("created_at"),
        ts("updated_at"),
        ts("check_in_open_at"),
        ts("check_in_close_at"),
        ts("check_in_settled_at")
    )
}

/// Ligne de `tournaments` lue avec [`tournament_columns`].
struct TournamentRow(Tournament);

fn decode_error(err: StoreError) -> sqlx::Error {
    sqlx::Error::Decode(Box::new(err))
}

impl<'r> sqlx::FromRow<'r, PgRow> for TournamentRow {
    fn from_row(row: &'r PgRow) -> Result<Self, sqlx::Error> {
        let fields: String = row.try_get(24)?;
        let registration_fields: Vec<RegistrationField> = serde_json::from_str(&fields)
            .map_err(|err| decode_error(StoreError::Other(err.to_string())))?;
        let text = |index: usize| -> Result<String, sqlx::Error> { row.try_get(index) };
        Ok(TournamentRow(Tournament {
            id: row.try_get(0)?,
            game_id: row.try_get(1)?,
            name: row.try_get(2)?,
            description: row.try_get(3)?,
            start_date: row.try_get(4)?,
            end_date: row.try_get(5)?,
            participant_type: text(8)?.parse().map_err(decode_error)?,
            max_participants: row.try_get(9)?,
            team_scoring_mode: text(10)?.parse().map_err(decode_error)?,
            team_scoring_n: row.try_get(11)?,
            settings: TournamentSettings {
                mode: text(15)?.parse().map_err(decode_error)?,
                location: row.try_get(16)?,
                visibility: text(17)?.parse().map_err(decode_error)?,
                rules: row.try_get(18)?,
                team_min_starters: row.try_get(19)?,
                team_max_starters: row.try_get(20)?,
                team_max_substitutes: row.try_get(21)?,
                registration_policy: text(22)?.parse().map_err(decode_error)?,
                waiting_list_enabled: row.try_get(23)?,
                registration_fields,
                check_in_open_at: row.try_get(25)?,
                check_in_close_at: row.try_get(26)?,
            },
            registration_open_at: row.try_get(6)?,
            registration_close_at: row.try_get(7)?,
            status: text(12)?.parse().map_err(decode_error)?,
            check_in_settled_at: row.try_get(27)?,
            owner_id: row.try_get(28)?,
            is_template: row.try_get(29)?,
            picture_url: row.try_get(30)?,
            created_at: row.try_get(13)?,
            updated_at: row.try_get(14)?,
        }))
    }
}

fn tournament(row: TournamentRow) -> Result<Tournament, StoreError> {
    Ok(row.0)
}

/// JSON des champs d'inscription, pour une colonne `jsonb`.
fn fields_json(fields: &[RegistrationField]) -> String {
    serde_json::to_string(fields).unwrap_or_else(|_| "[]".to_string())
}

const SCORING_RULE_COLUMNS: &str =
    "id, tournament_id, stat_id, mode, coefficient::float8, points_table::text";

type ScoringRuleRow = (Uuid, Uuid, Uuid, String, Option<f64>, Option<String>);

fn scoring_rule(row: ScoringRuleRow) -> Result<ScoringRule, StoreError> {
    Ok(ScoringRule {
        id: row.0,
        tournament_id: row.1,
        stat_id: row.2,
        mode: row.3.parse()?,
        coefficient: row.4,
        points_table: row
            .5
            .map(|text| serde_json::from_str(&text))
            .transpose()
            .map_err(|err| StoreError::Other(err.to_string()))?,
    })
}

/// Colonnes de `step`, dans l'ordre de [`StepRow`].
fn step_columns() -> String {
    format!(
        "id, tournament_id, position, format, match_type, group_count, group_size, \
         matches_per_group, advance_per_group, tiebreak::text, rules::text, status, \
         {} AS created_at, \
         {} AS updated_at",
        ts("created_at"),
        ts("updated_at")
    )
}

type StepRow = (
    Uuid,
    Uuid,
    i32,
    String,
    String,
    i32,
    i32,
    i32,
    i32,
    String,
    String,
    String,
    String,
    String,
);

fn step(row: StepRow) -> Result<Step, StoreError> {
    Ok(Step {
        id: row.0,
        tournament_id: row.1,
        position: row.2,
        format: row.3.parse()?,
        match_type: row.4.parse()?,
        group_count: row.5,
        group_size: row.6,
        matches_per_group: row.7,
        advance_per_group: row.8,
        tiebreak: serde_json::from_str(&row.9).map_err(|err| StoreError::Other(err.to_string()))?,
        rules: serde_json::from_str(&row.10).map_err(|err| StoreError::Other(err.to_string()))?,
        status: row.11.parse()?,
        created_at: row.12,
        updated_at: row.13,
    })
}

type StepParticipantRow = (Uuid, Uuid, Uuid, f64, Option<i32>, String, Option<i32>);

fn step_participant(row: StepParticipantRow) -> Result<StepParticipant, StoreError> {
    Ok(StepParticipant {
        step_id: row.0,
        participant_id: row.1,
        group_id: row.2,
        points: row.3,
        final_rank: row.4,
        status: row.5.parse()?,
        seed: row.6,
    })
}

fn rules_json(rules: &super::StepRules) -> String {
    serde_json::to_string(rules).unwrap_or_else(|_| "{}".to_string())
}

fn step_conflict(err: sqlx::Error) -> StoreError {
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
        && db.constraint() == Some("step_tournament_position_key")
    {
        return StoreError::StepPositionTaken;
    }
    err.into()
}

/// Passe l'étape `pending` en `ongoing` et crée ses groupes et ses participants.
async fn start_step_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    start: StepStart,
) -> Result<Option<Step>, StoreError> {
    let updated = sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
        "UPDATE step SET status = 'ongoing', updated_at = now() \
         WHERE id = $1 AND status = 'pending' RETURNING {}",
        step_columns()
    )))
    .bind(start.step_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(updated) = updated else {
        let exists =
            sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM step WHERE id = $1)")
                .bind(start.step_id)
                .fetch_one(&mut **tx)
                .await?;
        return if exists {
            Err(StoreError::StepState)
        } else {
            Ok(None)
        };
    };
    let step = step(updated)?;
    let seed_of = |id: &Uuid| {
        start
            .seeds
            .iter()
            .position(|s| s == id)
            .and_then(|p| i32::try_from(p + 1).ok())
    };
    for (index, ids) in start.groups.iter().enumerate() {
        let group_id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO step_group (step_id, index) VALUES ($1, $2) RETURNING id",
        )
        .bind(step.id)
        .bind(i32::try_from(index + 1).unwrap_or(i32::MAX))
        .fetch_one(&mut **tx)
        .await?;
        for participant_id in ids {
            sqlx::query(
                "INSERT INTO step_participant (step_id, tournament_id, participant_id, group_id, seed) \
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(step.id)
            .bind(step.tournament_id)
            .bind(participant_id)
            .bind(group_id)
            .bind(seed_of(participant_id))
            .execute(&mut **tx)
            .await?;
        }
    }
    Ok(Some(step))
}

/// Crée ou met à jour (par jeu et nom) un tournoi et **remplace** son barème. Le propriétaire
/// d'un tournoi existant ne change pas.
async fn upsert_tournament_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    import: TournamentImport,
) -> Result<(Tournament, bool), StoreError> {
    let TournamentImport {
        input,
        status,
        rules,
    } = import;
    // `xmax = 0` distingue une ligne insérée d'une ligne mise à jour.
    let settings = input.settings;
    let (id, created) = sqlx::query_as::<_, (Uuid, bool)>(
        "INSERT INTO tournaments (game_id, name, description, start_date, end_date, \
                 registration_open_at, registration_close_at, participant_type, \
                 max_participants, team_scoring_mode, team_scoring_n, status, mode, \
                 location, visibility, rules, team_min_starters, team_max_starters, \
                 team_max_substitutes, registration_policy, waiting_list_enabled, \
                 registration_fields, check_in_open_at, check_in_close_at, owner_id) \
             VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::timestamptz, \
                 $7::timestamptz, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, \
                 $20, $21, $22::jsonb, $23::timestamptz, $24::timestamptz, $25) \
             ON CONFLICT (game_id, lower(name)) DO UPDATE SET \
                 name = EXCLUDED.name, description = EXCLUDED.description, \
                 start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, \
                 registration_open_at = EXCLUDED.registration_open_at, \
                 registration_close_at = EXCLUDED.registration_close_at, \
                 participant_type = EXCLUDED.participant_type, \
                 max_participants = EXCLUDED.max_participants, \
                 team_scoring_mode = EXCLUDED.team_scoring_mode, \
                 team_scoring_n = EXCLUDED.team_scoring_n, status = EXCLUDED.status, \
                 mode = EXCLUDED.mode, location = EXCLUDED.location, \
                 visibility = EXCLUDED.visibility, rules = EXCLUDED.rules, \
                 team_min_starters = EXCLUDED.team_min_starters, \
                 team_max_starters = EXCLUDED.team_max_starters, \
                 team_max_substitutes = EXCLUDED.team_max_substitutes, \
                 registration_policy = EXCLUDED.registration_policy, \
                 waiting_list_enabled = EXCLUDED.waiting_list_enabled, \
                 registration_fields = EXCLUDED.registration_fields, \
                 check_in_open_at = EXCLUDED.check_in_open_at, \
                 check_in_close_at = EXCLUDED.check_in_close_at, \
                 updated_at = now() \
             RETURNING id, (xmax = 0)",
    )
    .bind(input.game_id)
    .bind(input.name)
    .bind(input.description)
    .bind(input.start_date)
    .bind(input.end_date)
    .bind(input.registration_open_at)
    .bind(input.registration_close_at)
    .bind(input.participant_type.as_str())
    .bind(input.max_participants)
    .bind(input.team_scoring_mode.as_str())
    .bind(input.team_scoring_n)
    .bind(status.as_str())
    .bind(settings.mode.as_str())
    .bind(settings.location)
    .bind(settings.visibility.as_str())
    .bind(settings.rules)
    .bind(settings.team_min_starters)
    .bind(settings.team_max_starters)
    .bind(settings.team_max_substitutes)
    .bind(settings.registration_policy.as_str())
    .bind(settings.waiting_list_enabled)
    .bind(fields_json(&settings.registration_fields))
    .bind(settings.check_in_open_at)
    .bind(settings.check_in_close_at)
    .bind(input.owner_id)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query("DELETE FROM scoring_rule WHERE tournament_id = $1")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    for rule in rules {
        sqlx::query(
                "INSERT INTO scoring_rule (tournament_id, game_id, stat_id, mode, coefficient, points_table) \
                 VALUES ($1, $2, $3, $4, $5::float8::numeric, $6::jsonb)",
            )
            .bind(id)
            .bind(input.game_id)
            .bind(rule.stat_id)
            .bind(rule.definition.mode.as_str())
            .bind(rule.definition.coefficient)
            .bind(rule.definition.points_table.map(|table| table.to_string()))
            .execute(&mut **tx)
            .await?;
    }
    let row = sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {} FROM tournaments WHERE id = $1",
        tournament_columns()
    )))
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    Ok((tournament(row)?, created))
}

/// Inscrit `participants` au tournoi ; renvoie leurs identifiants, dans l'ordre donné.
async fn insert_participants_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tournament_id: Uuid,
    participants: Vec<ParticipantImport>,
) -> Result<Vec<Uuid>, StoreError> {
    let mut ids = Vec::with_capacity(participants.len());
    for participant in participants {
        ids.push(
            sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO tournament_participant \
                     (tournament_id, user_id, tournament_team_id, status, registered_at, responses) \
                 VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now()), $6::jsonb) RETURNING id",
            )
            .bind(tournament_id)
            .bind(participant.user_id)
            .bind(participant.tournament_team_id)
            .bind(participant.status.as_str())
            .bind(participant.registered_at)
            .bind(participant.responses.to_string())
            .fetch_one(&mut **tx)
            .await?,
        );
    }
    Ok(ids)
}

/// Remplace les matchs de l'étape `step_id` (qui existe) par `matches`. Des matchs qui ont un
/// historique d'audit ne se remplacent pas.
async fn replace_step_matches_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    step_id: Uuid,
    game_id: Uuid,
    matches: Vec<MatchImport>,
) -> Result<(), StoreError> {
    let has_history = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM match_workflow w JOIN match m ON m.id = w.match_id WHERE m.step_id = $1 AND jsonb_array_length(COALESCE(w.document->'history', '[]'::jsonb)) > 0)",
    ).bind(step_id).fetch_one(&mut **tx).await?;
    if has_history {
        return Err(StoreError::Other(AUDITED_MATCHES.into()));
    }
    sqlx::query("DELETE FROM match WHERE step_id = $1")
        .bind(step_id)
        .execute(&mut **tx)
        .await?;
    let mut ids = Vec::with_capacity(matches.len());
    for import in &matches {
        let id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO match (game_id, step_id, group_id, round, bracket, scheduled_at, \
                 started_at, ended_at, status, number, next_slot, loser_next_slot, best_of) \
             VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, \
                 $8::timestamptz, $9, $10, $11::int4::smallint, $12::int4::smallint, $13) \
             RETURNING id",
        )
        .bind(game_id)
        .bind(step_id)
        .bind(import.group_id)
        .bind(import.round)
        .bind(import.bracket.map(|b| b.as_str()))
        .bind(&import.scheduled_at)
        .bind(&import.started_at)
        .bind(&import.ended_at)
        .bind(import.status.as_str())
        .bind(import.number)
        .bind(import.next_slot)
        .bind(import.loser_next_slot)
        .bind(import.best_of)
        .fetch_one(&mut **tx)
        .await?;
        ids.push(id);
    }
    for (import, id) in matches.into_iter().zip(&ids) {
        if let Some(schedule) = import.schedule {
            let workflow = MatchWorkflow {
                revision: 1,
                schedule,
                ..Default::default()
            };
            sqlx::query("INSERT INTO match_workflow (match_id, document) VALUES ($1, $2)")
                .bind(id)
                .bind(serde_json::to_value(workflow).map_err(|e| StoreError::Other(e.to_string()))?)
                .execute(&mut **tx)
                .await?;
        }
        let next = import.next.and_then(|next| ids.get(next));
        let loser_next = import.loser_next.and_then(|next| ids.get(next));
        if next.is_some() || loser_next.is_some() {
            sqlx::query(
                "UPDATE match SET next_match_id = $2, loser_next_match_id = $3 WHERE id = $1",
            )
            .bind(id)
            .bind(next)
            .bind(loser_next)
            .execute(&mut **tx)
            .await?;
        }
        for score in import.participants {
            insert_match_participant(tx, *id, score.participant_id, score.slot).await?;
            save_match_scores_in(tx, *id, vec![score]).await?;
        }
        for (index, game) in import.games.into_iter().enumerate() {
            let game_id = sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO match_game (match_id, number, status, attributes, started_at, \
                     ended_at) \
                 VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, $6::timestamptz) \
                 RETURNING id",
            )
            .bind(id)
            .bind(i32::try_from(index + 1).unwrap_or(i32::MAX))
            .bind(game.status.as_str())
            .bind(game.attributes.to_string())
            .bind(&game.started_at)
            .bind(&game.ended_at)
            .fetch_one(&mut **tx)
            .await?;
            for score in game.participants {
                insert_game_participant(tx, game_id, score.participant_id).await?;
                save_game_scores_in(tx, game_id, vec![score]).await?;
            }
        }
    }
    Ok(())
}

/// Une génération concurrente a déjà créé cette ronde : l'index d'unicité la refuse.
fn generation_conflict(err: sqlx::Error) -> StoreError {
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
        && db.constraint() == Some("match_generated_slot_key")
    {
        return StoreError::StepState;
    }
    err.into()
}

/// Colonnes de `match`, lues par [`MatchRow`].
fn match_columns() -> String {
    format!(
        "id, game_id, step_id, group_id, round, bracket, next_match_id, number, next_slot::int4, \
         loser_next_match_id, loser_next_slot::int4, best_of, {} AS scheduled_at, \
         {} AS started_at, {} AS ended_at, status, {} AS created_at, {} AS updated_at",
        ts("scheduled_at"),
        ts("started_at"),
        ts("ended_at"),
        ts("created_at"),
        ts("updated_at")
    )
}

/// Ligne de `match` (trop large pour un tuple).
struct MatchRow {
    id: Uuid,
    game_id: Uuid,
    step_id: Uuid,
    group_id: Option<Uuid>,
    round: Option<i32>,
    bracket: Option<String>,
    next_match_id: Option<Uuid>,
    number: Option<i32>,
    next_slot: Option<i32>,
    loser_next_match_id: Option<Uuid>,
    loser_next_slot: Option<i32>,
    best_of: i32,
    scheduled_at: Option<String>,
    started_at: Option<String>,
    ended_at: Option<String>,
    status: String,
    created_at: String,
    updated_at: String,
}

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for MatchRow {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        Ok(Self {
            id: row.try_get(0)?,
            game_id: row.try_get(1)?,
            step_id: row.try_get(2)?,
            group_id: row.try_get(3)?,
            round: row.try_get(4)?,
            bracket: row.try_get(5)?,
            next_match_id: row.try_get(6)?,
            number: row.try_get(7)?,
            next_slot: row.try_get(8)?,
            loser_next_match_id: row.try_get(9)?,
            loser_next_slot: row.try_get(10)?,
            best_of: row.try_get(11)?,
            scheduled_at: row.try_get(12)?,
            started_at: row.try_get(13)?,
            ended_at: row.try_get(14)?,
            status: row.try_get(15)?,
            created_at: row.try_get(16)?,
            updated_at: row.try_get(17)?,
        })
    }
}

fn match_from(row: MatchRow) -> Result<Match, StoreError> {
    Ok(Match {
        id: row.id,
        game_id: row.game_id,
        step_id: row.step_id,
        group_id: row.group_id,
        round: row.round,
        bracket: row.bracket.map(|b| b.parse()).transpose()?,
        next_match_id: row.next_match_id,
        number: row.number,
        next_slot: row.next_slot,
        loser_next_match_id: row.loser_next_match_id,
        loser_next_slot: row.loser_next_slot,
        best_of: row.best_of,
        scheduled_at: row.scheduled_at,
        started_at: row.started_at,
        ended_at: row.ended_at,
        status: row.status.parse()?,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

type MatchParticipantRow = (
    Uuid,
    Uuid,
    String,
    f64,
    Option<i32>,
    Option<String>,
    Option<i32>,
    Option<i32>,
);

const MATCH_PARTICIPANT_COLUMNS: &str = "match_id, participant_id, stats::text, points::float8, \
     rank, result, slot::int4, games_won";

fn match_participant(row: MatchParticipantRow) -> Result<MatchParticipant, StoreError> {
    Ok(MatchParticipant {
        match_id: row.0,
        participant_id: row.1,
        stats: serde_json::from_str(&row.2).map_err(|err| StoreError::Other(err.to_string()))?,
        points: row.3,
        rank: row.4,
        result: row.5.map(|r| r.parse()).transpose()?,
        slot: row.6,
        games_won: row.7,
    })
}

/// Remplace les participants du match : ceux qui restent gardent leurs résultats.
async fn set_match_participants_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
    participants: &[Uuid],
) -> Result<(), StoreError> {
    sqlx::query("DELETE FROM match_participant WHERE match_id = $1 AND participant_id <> ALL($2)")
        .bind(match_id)
        .bind(participants)
        .execute(&mut **tx)
        .await?;
    for participant_id in participants {
        insert_match_participant(tx, match_id, *participant_id, None).await?;
    }
    Ok(())
}

async fn insert_match_participant(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
    participant_id: Uuid,
    slot: Option<i32>,
) -> Result<(), StoreError> {
    sqlx::query(
        "INSERT INTO match_participant (match_id, participant_id, slot) \
         VALUES ($1, $2, $3::int4::smallint) ON CONFLICT DO NOTHING",
    )
    .bind(match_id)
    .bind(participant_id)
    .bind(slot)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn save_match_scores_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
    scores: Vec<MatchScore>,
) -> Result<(), StoreError> {
    for score in scores {
        sqlx::query(
            "UPDATE match_participant SET stats = $3::jsonb, points = $4::float8::numeric, \
                 rank = $5, result = $6, games_won = $7, \
                 slot = COALESCE($8::int4::smallint, slot) \
             WHERE match_id = $1 AND participant_id = $2",
        )
        .bind(match_id)
        .bind(score.participant_id)
        .bind(score.stats.to_string())
        .bind(score.points)
        .bind(score.rank)
        .bind(score.result.map(|r| r.as_str()))
        .bind(score.games_won)
        .bind(score.slot)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn insert_game_participant(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    game_id: Uuid,
    participant_id: Uuid,
) -> Result<(), StoreError> {
    sqlx::query(
        "INSERT INTO match_game_participant (game_id, participant_id) VALUES ($1, $2) \
         ON CONFLICT DO NOTHING",
    )
    .bind(game_id)
    .bind(participant_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn save_game_scores_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    game_id: Uuid,
    scores: Vec<MatchScore>,
) -> Result<(), StoreError> {
    for score in scores {
        sqlx::query(
            "UPDATE match_game_participant SET stats = $3::jsonb, points = $4::float8::numeric, \
                 rank = $5, result = $6 \
             WHERE game_id = $1 AND participant_id = $2",
        )
        .bind(game_id)
        .bind(score.participant_id)
        .bind(score.stats.to_string())
        .bind(score.points)
        .bind(score.rank)
        .bind(score.result.map(|r| r.as_str()))
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Enregistre les résultats de la partie et la termine.
async fn finish_game_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    finish: GameFinish,
) -> Result<(), StoreError> {
    save_game_scores_in(tx, finish.game_id, finish.scores).await?;
    sqlx::query(
        "UPDATE match_game SET status = 'finished', ended_at = now(), updated_at = now() \
         WHERE id = $1 AND status = 'ongoing'",
    )
    .bind(finish.game_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Verrouille la partie (puis son match) : `false` si elle n'existe pas,
/// [`StoreError::MatchState`] si elle est terminée ou si son match n'accepte plus de résultats.
async fn lock_open_game(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    game_id: Uuid,
) -> Result<bool, StoreError> {
    let row = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT match_id, status FROM match_game WHERE id = $1",
    )
    .bind(game_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((match_id, status)) = row else {
        return Ok(false);
    };
    lock_open_match(tx, match_id).await?;
    let status =
        sqlx::query_scalar::<_, String>("SELECT status FROM match_game WHERE id = $1 FOR UPDATE")
            .bind(game_id)
            .fetch_optional(&mut **tx)
            .await?
            .unwrap_or(status);
    if status == "ongoing" {
        Ok(true)
    } else {
        Err(StoreError::MatchState)
    }
}

type MatchGameRow = (
    Uuid,
    Uuid,
    i32,
    String,
    String,
    Option<String>,
    Option<String>,
    String,
    String,
);

type GameParticipantRow = (Uuid, Uuid, String, f64, Option<i32>, Option<String>);

/// Parties (et leurs participants) filtrées par `condition`, qui porte le paramètre `$1`.
async fn load_games(
    pool: &PgPool,
    condition: &str,
    param: Uuid,
) -> Result<Vec<MatchGame>, StoreError> {
    let mut connection = pool.acquire().await?;
    load_games_in(&mut connection, condition, param).await
}

async fn load_games_in(
    connection: &mut sqlx::PgConnection,
    condition: &str,
    param: Uuid,
) -> Result<Vec<MatchGame>, StoreError> {
    let rows = sqlx::query_as::<_, MatchGameRow>(sqlx::AssertSqlSafe(format!(
        "SELECT g.id, g.match_id, g.number, g.status, g.attributes::text, {} AS started_at, \
         {} AS ended_at, {} AS created_at, {} AS updated_at \
         FROM match_game g WHERE {condition} ORDER BY g.match_id, g.number",
        ts("g.started_at"),
        ts("g.ended_at"),
        ts("g.created_at"),
        ts("g.updated_at"),
    )))
    .bind(param)
    .fetch_all(&mut *connection)
    .await?;
    let members = sqlx::query_as::<_, GameParticipantRow>(sqlx::AssertSqlSafe(format!(
        "SELECT p.game_id, p.participant_id, p.stats::text, p.points::float8, p.rank, p.result \
         FROM match_game_participant p JOIN match_game g ON g.id = p.game_id \
         WHERE {condition} ORDER BY p.game_id, p.participant_id"
    )))
    .bind(param)
    .fetch_all(&mut *connection)
    .await?;
    let json =
        |text: &str| serde_json::from_str(text).map_err(|err| StoreError::Other(err.to_string()));
    let mut games = Vec::with_capacity(rows.len());
    for row in rows {
        let mut participants = Vec::new();
        for member in members.iter().filter(|m| m.0 == row.0) {
            participants.push(MatchGameParticipant {
                participant_id: member.1,
                stats: json(&member.2)?,
                points: member.3,
                rank: member.4,
                result: member.5.as_deref().map(str::parse).transpose()?,
            });
        }
        games.push(MatchGame {
            id: row.0,
            match_id: row.1,
            number: row.2,
            status: row.3.parse()?,
            attributes: json(&row.4)?,
            started_at: row.5,
            ended_at: row.6,
            created_at: row.7,
            updated_at: row.8,
            participants,
        });
    }
    Ok(games)
}

/// Verrouille le match et vérifie qu'il accepte encore des résultats.
async fn finish_match_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    finish: MatchFinish,
) -> Result<Option<Match>, StoreError> {
    let Some(step_id) = lock_open_match_unchecked(tx, finish.match_id).await? else {
        return Ok(None);
    };
    if let Some(game) = finish.game {
        finish_game_in(tx, game).await?;
    }
    save_match_scores_in(tx, finish.match_id, finish.scores).await?;
    for placement in &finish.placements {
        insert_match_participant(
            tx,
            placement.match_id,
            placement.participant_id,
            placement.slot,
        )
        .await?;
    }
    if !finish.cancel.is_empty() {
        sqlx::query(
            "UPDATE match SET status = 'cancelled', ended_at = now(), updated_at = now() \
                 WHERE id = ANY($1) AND status = 'scheduled'",
        )
        .bind(&finish.cancel)
        .execute(&mut **tx)
        .await?;
    }
    let row = sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
        "UPDATE match SET status = 'finished', started_at = COALESCE(started_at, now()), \
                 ended_at = now(), updated_at = now() WHERE id = $1 RETURNING {}",
        match_columns()
    )))
    .bind(finish.match_id)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query(
        "UPDATE step_participant sp SET points = COALESCE(( \
             SELECT SUM(mp.points) FROM match_participant mp \
             JOIN match m ON m.id = mp.match_id \
             WHERE m.step_id = sp.step_id AND m.status = 'finished' \
               AND mp.participant_id = sp.participant_id), 0) \
         WHERE sp.step_id = $1 AND sp.participant_id IN \
             (SELECT participant_id FROM match_participant WHERE match_id = $2)",
    )
    .bind(step_id)
    .bind(finish.match_id)
    .execute(&mut **tx)
    .await?;
    Ok(Some(match_from(row)?))
}

/// Use a stable lock order for workflow finalization and existing match writes.
async fn lock_match_step(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
) -> Result<(), StoreError> {
    let step_id = sqlx::query_scalar::<_, Uuid>("SELECT step_id FROM match WHERE id = $1")
        .bind(match_id)
        .fetch_optional(&mut **tx)
        .await?;
    if let Some(step_id) = step_id {
        sqlx::query("SELECT id FROM step WHERE id = $1 FOR UPDATE")
            .bind(step_id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn lock_open_match(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
) -> Result<Option<Uuid>, StoreError> {
    let step = lock_open_match_unchecked(tx, match_id).await?;
    let document = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT document FROM match_workflow WHERE match_id = $1",
    )
    .bind(match_id)
    .fetch_optional(&mut **tx)
    .await?;
    let workflow: MatchWorkflow = document
        .map(serde_json::from_value)
        .transpose()
        .map_err(|e| StoreError::Other(e.to_string()))?
        .unwrap_or_default();
    if workflow.requires_decision() {
        return Err(StoreError::MatchState);
    }
    Ok(step)
}

async fn lock_open_match_unchecked(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    match_id: Uuid,
) -> Result<Option<Uuid>, StoreError> {
    lock_match_step(tx, match_id).await?;
    let row = sqlx::query_as::<_, (String, Uuid)>(
        "SELECT status, step_id FROM match WHERE id = $1 FOR UPDATE",
    )
    .bind(match_id)
    .fetch_optional(&mut **tx)
    .await?;
    match row {
        None => Ok(None),
        Some((status, _)) if status == "finished" || status == "cancelled" => {
            Err(StoreError::MatchState)
        }
        Some((_, step_id)) => Ok(Some(step_id)),
    }
}

/// Colonnes de `tournament_participant`, dans l'ordre de [`ParticipantRow`].
fn participant_columns() -> String {
    format!(
        "id, tournament_id, user_id, tournament_team_id, status, {} AS registered_at, \
         responses::text AS responses",
        ts("registered_at")
    )
}

type ParticipantRow = (
    Uuid,
    Uuid,
    Option<Uuid>,
    Option<Uuid>,
    String,
    String,
    String,
);

fn participant(row: ParticipantRow) -> Result<TournamentParticipant, StoreError> {
    Ok(TournamentParticipant {
        id: row.0,
        tournament_id: row.1,
        user_id: row.2,
        tournament_team_id: row.3,
        status: row.4.parse()?,
        registered_at: row.5,
        responses: serde_json::from_str(&row.6)
            .map_err(|err| StoreError::Other(err.to_string()))?,
        external_id: None,
        display_name: None,
    })
}

/// Places occupées dans le tournoi : `registered`, `checked_in` et `disqualified`.
async fn seats_used(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tournament_id: Uuid,
) -> Result<i64, StoreError> {
    Ok(sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM tournament_participant \
         WHERE tournament_id = $1 AND status IN ('registered', 'checked_in', 'disqualified')",
    )
    .bind(tournament_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// Verrouille le tournoi de l'inscrit puis l'inscrit lui-même (toujours dans cet ordre, comme
/// les inscriptions et la promotion) ; `None` si l'inscription n'existe pas.
async fn lock_participant(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
) -> Result<Option<LockedParticipant>, StoreError> {
    let Some(tournament_id) = sqlx::query_scalar::<_, Uuid>(
        "SELECT tournament_id FROM tournament_participant WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(None);
    };
    let (max_participants, waiting_list, tournament_status) =
        sqlx::query_as::<_, (i32, bool, String)>(
            "SELECT max_participants, waiting_list_enabled, status FROM tournaments \
             WHERE id = $1 FOR UPDATE",
        )
        .bind(tournament_id)
        .fetch_one(&mut **tx)
        .await?;
    let Some(status) = sqlx::query_scalar::<_, String>(
        "SELECT status FROM tournament_participant WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(None);
    };
    Ok(Some(LockedParticipant {
        tournament_id,
        max_participants,
        promotes: waiting_list && matches!(tournament_status.as_str(), "draft" | "registration"),
        status: status.parse()?,
    }))
}

/// Avant la suppression du compte `user_id`, donne chacun de ses tournois à un successeur : le
/// plus ancien administrateur du tournoi, sinon le plus ancien administrateur global. Le
/// successeur perd son rôle délégué (le propriétaire n'en a pas) et le transfert est consigné,
/// sans auteur puisque le compte disparaît.
async fn hand_over_tournaments(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
) -> Result<(), sqlx::Error> {
    let owned = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM tournaments WHERE owner_id = $1 ORDER BY id FOR UPDATE",
    )
    .bind(user_id)
    .fetch_all(&mut **tx)
    .await?;
    for tournament_id in owned {
        let successor = sqlx::query_scalar::<_, Uuid>(
            "SELECT successor FROM ( \
                 (SELECT r.user_id AS successor, 0 AS rank, r.granted_at AS since \
                  FROM tournament_role r \
                  WHERE r.tournament_id = $1 AND r.role = 'admin' AND r.user_id <> $2) \
                 UNION ALL \
                 (SELECT u.id, 1, u.created_at FROM users u \
                  WHERE u.role = 'admin' AND u.id <> $2) \
             ) candidates ORDER BY rank, since, successor LIMIT 1",
        )
        .bind(tournament_id)
        .bind(user_id)
        .fetch_optional(&mut **tx)
        .await?;
        let Some(successor) = successor else {
            continue;
        };
        sqlx::query("DELETE FROM tournament_role WHERE tournament_id = $1 AND user_id = $2")
            .bind(tournament_id)
            .bind(successor)
            .execute(&mut **tx)
            .await?;
        sqlx::query("UPDATE tournaments SET owner_id = $2, updated_at = now() WHERE id = $1")
            .bind(tournament_id)
            .bind(successor)
            .execute(&mut **tx)
            .await?;
        sqlx::query(
            "INSERT INTO tournament_role_audit (tournament_id, actor_id, action, target_user_id) \
             VALUES ($1, NULL, 'transfer', $2)",
        )
        .bind(tournament_id)
        .bind(successor)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Verrouille l'équipe de tournoi et vérifie qu'elle a encore de la place pour `user_id` au
/// rôle `role` (titulaires ou remplaçants, selon la composition du tournoi), sans compter
/// `user_id` lui-même ; `false` si l'équipe n'existe pas. Le verrou sérialise les ajouts et les
/// changements de rôle d'une même équipe jusqu'à la fin de la transaction.
async fn lock_roster_room(
    tx: &mut sqlx::PgConnection,
    team_id: Uuid,
    user_id: Uuid,
    role: TeamRole,
) -> Result<bool, StoreError> {
    let Some((max_starters, max_substitutes)) = sqlx::query_as::<_, (Option<i32>, Option<i32>)>(
        "SELECT t.team_max_starters, t.team_max_substitutes \
         FROM tournament_teams tt JOIN tournaments t ON t.id = tt.tournament_id \
         WHERE tt.id = $1 FOR UPDATE OF tt",
    )
    .bind(team_id)
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(false);
    };
    let substitute = role == TeamRole::Substitute;
    let Some(limit) = (if substitute {
        max_substitutes
    } else {
        max_starters
    }) else {
        return Ok(true);
    };
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM tournament_team_member \
         WHERE tournament_team_id = $1 AND user_id <> $2 AND (role = 'substitute') = $3",
    )
    .bind(team_id)
    .bind(user_id)
    .bind(substitute)
    .fetch_one(&mut *tx)
    .await?;
    if count >= i64::from(limit) {
        return Err(StoreError::TeamRosterFull(limit));
    }
    Ok(true)
}

struct LockedParticipant {
    tournament_id: Uuid,
    max_participants: i32,
    /// Une place libérée revient à la liste d'attente (activée, tournoi pas encore commencé).
    promotes: bool,
    status: ParticipantStatus,
}

/// Promeut la liste d'attente (verrou sur le tournoi), dans l'ordre d'inscription.
async fn promote_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tournament_id: Uuid,
) -> Result<Vec<TournamentParticipant>, StoreError> {
    let Some(max) = sqlx::query_scalar::<_, i32>(
        "SELECT max_participants FROM tournaments WHERE id = $1 FOR UPDATE",
    )
    .bind(tournament_id)
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(Vec::new());
    };
    let free = i64::from(max) - seats_used(tx, tournament_id).await?;
    if free <= 0 {
        return Ok(Vec::new());
    }
    sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
        "UPDATE tournament_participant SET status = 'registered' WHERE id IN ( \
             SELECT id FROM tournament_participant \
             WHERE tournament_id = $1 AND status = 'waitlisted' \
             ORDER BY registered_at, id LIMIT $2 FOR UPDATE) RETURNING {}",
        participant_columns()
    )))
    .bind(tournament_id)
    .bind(free)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(participant)
    .collect()
}

async fn audit_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tournament_id: Uuid,
    actor: Uuid,
    action: &str,
    target: Uuid,
    role: Option<TournamentRole>,
) -> Result<(), StoreError> {
    sqlx::query(
        "INSERT INTO tournament_role_audit (tournament_id, actor_id, action, target_user_id, role) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(tournament_id)
    .bind(actor)
    .bind(action)
    .bind(target)
    .bind(role.map(|role| role.as_str()))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Traduit la violation d'une contrainte d'unicité des inscriptions ou du barème.
fn tournament_conflict(err: sqlx::Error) -> StoreError {
    if let sqlx::Error::Database(db) = &err
        && db.code().as_deref() == Some(UNIQUE_VIOLATION)
    {
        match db.constraint() {
            Some("tournament_participant_user_key" | "tournament_participant_team_key") => {
                return StoreError::AlreadyParticipant;
            }
            Some("scoring_rule_tournament_stat_key") => return StoreError::ScoringRuleTaken,
            Some("tournaments_game_name_lower_key") => return StoreError::TournamentNameTaken,
            _ => {}
        }
    }
    err.into()
}

/// Le barème d'un tournoi `ongoing` s'appuie sur la statistique (pour ce jeu, si précisé).
async fn stat_locked(
    pool: &PgPool,
    stat_id: Option<Uuid>,
    game_id: Option<Uuid>,
) -> Result<bool, StoreError> {
    Ok(sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM scoring_rule r \
         JOIN tournaments t ON t.id = r.tournament_id \
         WHERE t.status = 'ongoing' \
           AND ($1::uuid IS NULL OR r.stat_id = $1) AND ($2::uuid IS NULL OR r.game_id = $2))",
    )
    .bind(stat_id)
    .bind(game_id)
    .fetch_one(pool)
    .await?)
}

type UserRow = (
    Uuid,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

fn user(row: UserRow) -> Result<UserRecord, StoreError> {
    Ok(UserRecord {
        id: row.0,
        username: row.1,
        password_hash: row.2,
        role: row.3.parse::<Role>()?,
        email: row.4,
        pending_email: row.5,
        email_verified_at: row.6,
        picture_url: row.7,
    })
}

type SettingsRow = (String, String, String);

fn settings(row: SettingsRow) -> Result<UserSettings, StoreError> {
    let language = row.0.parse::<Language>().map_err(StoreError::Other)?;
    let theme = row.1.parse::<Theme>().map_err(StoreError::Other)?;
    let overrides: BTreeMap<String, bool> =
        serde_json::from_str(&row.2).map_err(|err| StoreError::Other(err.to_string()))?;
    Ok(UserSettings::from_overrides(language, theme, &overrides))
}

fn push_token(row: (Uuid, Uuid, String, String)) -> Result<PushToken, StoreError> {
    Ok(PushToken {
        id: row.0,
        user_id: row.1,
        token: row.2,
        platform: row.3.parse::<Platform>().map_err(StoreError::Other)?,
    })
}

#[async_trait]
impl AuthStore for PgStore {
    async fn agenda(
        &self,
        user: &UserRecord,
        f: &super::AgendaFilter,
    ) -> Result<Vec<super::AgendaMatch>, StoreError> {
        self.agenda_page(user.id, f).await
    }

    fn imports(&self) -> &Imports {
        &self.imports
    }

    fn pickem(&self) -> &dyn super::PickemStore {
        self
    }

    fn spectator(&self) -> &dyn super::SpectatorStore {
        self
    }

    fn alerts(&self) -> &dyn super::AlertStore {
        self
    }

    async fn create_user_with_picture(
        &self,
        username: &str,
        email: Option<&str>,
        password_hash: &str,
        verification_hash: Option<&str>,
        picture: Option<Vec<u8>>,
    ) -> Result<UserRecord, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut user=sqlx::query_as::<_, UserRow>(
            "INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) \
             RETURNING id, username, password_hash, role, email, pending_email, email_verified_at::text, picture_url",
        )
        .bind(username)
        .bind(email)
        .bind(password_hash)
        .fetch_one(&mut *tx)
        .await
        .map_err(username_taken)
        .and_then(user)?;
        if let Some(bytes) = picture {
            user.picture_url = Some(super::PictureKey::user(user.id).path());
            sqlx::query("UPDATE users SET picture=$2,picture_url=$3 WHERE id=$1")
                .bind(user.id)
                .bind(bytes)
                .bind(&user.picture_url)
                .execute(&mut *tx)
                .await?;
        }
        if let Some(hash) = verification_hash {
            sqlx::query(
                "INSERT INTO email_verification_tokens(user_id,email,token_hash) VALUES ($1,$2,$3)",
            )
            .bind(user.id)
            .bind(email)
            .bind(hash)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(user)
    }

    async fn enroll_legacy(
        &self,
        id: Uuid,
        password_hash: &str,
        email: &str,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let changed = sqlx::query(
            "UPDATE users SET pending_email=$3 WHERE id=$1 AND email IS NULL AND password_hash=$2",
        )
        .bind(id)
        .bind(password_hash)
        .bind(email)
        .execute(&mut *tx)
        .await
        .map_err(username_taken)?
        .rows_affected();
        if changed == 1 {
            sqlx::query(
                "UPDATE email_verification_tokens SET status='retired' WHERE user_id=$1 AND email<>$2",
            )
            .bind(id)
            .bind(email)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(changed == 1)
    }

    async fn allow_verification_request(&self, peer_hash: &str) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "DELETE FROM verification_request_limits WHERE window_start <= now()-interval '1 hour'",
        )
        .execute(&mut *tx)
        .await?;
        let allowed = sqlx::query(
            "INSERT INTO verification_request_limits(peer_hash) VALUES($1)
            ON CONFLICT(peer_hash) DO UPDATE SET requests=verification_request_limits.requests+1
            WHERE verification_request_limits.requests<30",
        )
        .bind(peer_hash)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            == 1;
        tx.commit().await?;
        Ok(allowed)
    }

    async fn issue_verification(&self, email: &str, hash: &str) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users
             WHERE pending_email = $1 OR (pending_email IS NULL AND email = $1 AND email_verified_at IS NULL)
             FOR UPDATE")
            .bind(email).fetch_optional(&mut *tx).await?;
        let Some(id) = id else { return Ok(false) };
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 15))")
            .bind(email)
            .execute(&mut *tx)
            .await?;
        let limited: bool = sqlx::query_scalar(
            "SELECT count(*) >= 5 OR COALESCE(max(created_at) > now() - interval '1 minute', false)
             FROM email_verification_tokens
             WHERE (user_id = $1 OR email = $2) AND created_at > now() - interval '1 hour'",
        )
        .bind(id)
        .bind(email)
        .fetch_one(&mut *tx)
        .await?;
        if limited {
            return Ok(false);
        }
        sqlx::query(
            "DELETE FROM email_verification_tokens WHERE created_at < now()-interval '1 hour'",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE email_verification_tokens SET status='retired' WHERE user_id=$1 AND status='staged'",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO email_verification_tokens(user_id,email,token_hash,status) VALUES ($1,$2,$3,'staged')",
        )
        .bind(id)
        .bind(email)
        .bind(hash)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn activate_verification(&self, hash: &str) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await?;
        let owner: Option<Uuid> = sqlx::query_scalar(
            "SELECT u.id FROM users u JOIN email_verification_tokens t ON u.id=t.user_id
             WHERE t.token_hash=$1 AND t.status='staged' AND t.expires_at>clock_timestamp()
             AND t.email=COALESCE(u.pending_email,u.email)
             AND (u.pending_email IS NOT NULL OR u.email_verified_at IS NULL) FOR UPDATE OF u",
        )
        .bind(hash)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(id) = owner {
            let activated = sqlx::query(
                "UPDATE email_verification_tokens SET status='active'
                 WHERE user_id=$1 AND token_hash=$2 AND status='staged'",
            )
            .bind(id)
            .bind(hash)
            .execute(&mut *tx)
            .await?
            .rows_affected()
                == 1;
            if activated {
                sqlx::query(
                    "UPDATE email_verification_tokens SET status='retired'
                    WHERE user_id=$1 AND token_hash<>$2 AND status='active'",
                )
                .bind(id)
                .bind(hash)
                .execute(&mut *tx)
                .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    async fn consume_verification(&self, hash: &str) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Lock the account first, in the same order as issuance and address changes.
        let owner: Option<(Uuid, Option<String>)> = sqlx::query_as(
            "SELECT id, email FROM users
             WHERE id = (SELECT user_id FROM email_verification_tokens WHERE token_hash = $1)
             FOR UPDATE",
        )
        .bind(hash)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((id, previous_email)) = owner else {
            return Ok(false);
        };
        let address: Option<String> = sqlx::query_scalar(
            "UPDATE email_verification_tokens SET status = 'retired'
             WHERE token_hash = $1 AND status = 'active' AND expires_at > clock_timestamp()
             RETURNING email",
        )
        .bind(hash)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(email) = address else {
            return Ok(false);
        };
        let result = sqlx::query("UPDATE users SET email = $2, pending_email = NULL, email_verified_at = clock_timestamp()
             WHERE id = $1 AND COALESCE(pending_email, email) = $2
             AND (pending_email IS NOT NULL OR email_verified_at IS NULL)")
            .bind(id).bind(&email).execute(&mut *tx).await;
        let changed = match result {
            Ok(row) => row.rows_affected() == 1,
            Err(err)
                if err
                    .as_database_error()
                    .is_some_and(|db| db.constraint() == Some("users_email_key")) =>
            {
                return Ok(false);
            }
            Err(err) => return Err(err.into()),
        };
        if changed {
            sqlx::query("UPDATE email_verification_tokens SET status='retired' WHERE user_id=$1 AND status='staged'").bind(id).execute(&mut *tx).await?;
        }
        if changed && previous_email.as_deref() != Some(&email) {
            // A recovery link sent to the former mailbox must not survive an address change.
            sqlx::query("UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL").bind(id).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(changed)
    }

    async fn find_user_by_username(
        &self,
        username: &str,
    ) -> Result<Option<UserRecord>, StoreError> {
        Ok(sqlx::query_as::<_, UserRow>(
            "SELECT id, username, password_hash, role, email, pending_email, email_verified_at::text, picture_url FROM users \
             WHERE lower(username) = lower($1)",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?
        .map(user)
        .transpose()?)
    }

    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, StoreError> {
        Ok(sqlx::query_as::<_, UserRow>(
            "SELECT id, username, password_hash, role, email, pending_email, email_verified_at::text, picture_url FROM users WHERE email = $1",
        )
        .bind(email)
        .fetch_optional(&self.pool)
        .await?
        .map(user)
        .transpose()?)
    }

    async fn find_user_by_verification_email(
        &self,
        email: &str,
    ) -> Result<Option<UserRecord>, StoreError> {
        Ok(sqlx::query_as::<_, UserRow>(
            "SELECT id, username, password_hash, role, email, pending_email, email_verified_at::text, picture_url FROM users WHERE COALESCE(pending_email, email) = $1",
        )
        .bind(email)
        .fetch_optional(&self.pool)
        .await?
        .map(user)
        .transpose()?)
    }

    async fn find_user_by_id(&self, id: Uuid) -> Result<Option<UserRecord>, StoreError> {
        Ok(sqlx::query_as::<_, UserRow>(
            "SELECT id, username, password_hash, role, email, pending_email, email_verified_at::text, picture_url FROM users WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(user)
        .transpose()?)
    }

    async fn find_profile(&self, id: Uuid) -> Result<Option<UserProfile>, StoreError> {
        Ok(self
            .db
            .read_optional(&profile_key(id), PROFILE_TTL, |pool| async move {
                sqlx::query_as::<_, ProfileRow>(
                    "SELECT id, username, role, picture_url FROM users WHERE id = $1",
                )
                .bind(id)
                .fetch_optional(&pool)
                .await?
                .map(|row| profile(row).map_err(decode))
                .transpose()
            })
            .await?)
    }

    async fn list_profiles(&self, limit: i64, offset: i64) -> Result<Vec<UserProfile>, StoreError> {
        sqlx::query_as::<_, ProfileRow>(
            "SELECT id, username, role, picture_url FROM users ORDER BY created_at, id LIMIT $1 OFFSET $2",
        )
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(profile)
        .collect()
    }

    async fn update_user(
        &self,
        id: Uuid,
        update: UserUpdate,
    ) -> Result<Option<UserProfile>, StoreError> {
        let password_changed = update.password_hash.is_some();
        // L'entrée en cache est invalidée plutôt que réécrite : la prochaine lecture la recharge.
        self.db
            .delete(&[&profile_key(id)], |pool| async move {
                let mut tx = pool.begin().await?;
                let profile = sqlx::query_as::<_, ProfileRow>(
                    "UPDATE users SET \
                         username = COALESCE($2, username), \
                         password_hash = COALESCE($3, password_hash), \
                         password_set = password_set OR $3 IS NOT NULL, \
                         role = COALESCE($4, role), \
                         pending_email = CASE WHEN $5::text IS NULL THEN pending_email WHEN $5 = email THEN NULL ELSE $5 END, \
                         picture_url = CASE WHEN $6 THEN $7 ELSE picture_url END \
                     WHERE id = $1 RETURNING id, username, role, picture_url",
                )
                .bind(id)
                .bind(update.username)
                .bind(update.password_hash)
                .bind(update.role.map(Role::as_str))
                .bind(&update.email)
                .bind(update.picture_url.is_some())
                .bind(update.picture_url.flatten())
                .fetch_optional(&mut *tx)
                .await?;
                if let Some(email) = update.email.as_deref() {
                    sqlx::query("UPDATE email_verification_tokens SET status='retired' WHERE user_id=$1 AND email <> $2 AND status<>'retired'")
                        .bind(id).bind(email).execute(&mut *tx).await?;
                }
                if profile.is_some() && password_changed {
                    sqlx::query(
                        "UPDATE refresh_tokens SET revoked_at = now() \
                         WHERE user_id = $1 AND revoked_at IS NULL",
                    )
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                }
                tx.commit().await?;
                Ok(profile)
            })
            .await
            .map_err(username_taken)?
            .map(profile)
            .transpose()
    }

    async fn mobile_tour(
        &self,
        user: Uuid,
        advance: Option<i16>,
    ) -> Result<Option<i16>, StoreError> {
        let step = match advance {
            None => sqlx::query_scalar("SELECT COALESCE(mobile_tour_v1, 4::smallint) FROM users WHERE id = $1")
                .bind(user).fetch_optional(&self.pool).await?,
            Some(next) => sqlx::query_scalar(
                "UPDATE users SET mobile_tour_v1 = CASE WHEN mobile_tour_v1 < 4 THEN GREATEST(mobile_tour_v1, $2) ELSE mobile_tour_v1 END WHERE id = $1 RETURNING COALESCE(mobile_tour_v1, 4::smallint)"
            ).bind(user).bind(next).fetch_optional(&self.pool).await?,
        };
        Ok(step)
    }

    async fn user_settings(&self, user_id: Uuid) -> Result<Option<UserSettings>, StoreError> {
        sqlx::query_as::<_, SettingsRow>(
            "SELECT COALESCE(s.language, 'fr'), COALESCE(s.theme, 'system'), \
                    COALESCE(s.notifications, '{}'::jsonb)::text \
             FROM users u LEFT JOIN user_settings s ON s.user_id = u.id WHERE u.id = $1",
        )
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await?
        .map(settings)
        .transpose()
    }

    async fn update_user_settings(
        &self,
        user_id: Uuid,
        update: UserSettingsUpdate,
    ) -> Result<Option<UserSettings>, StoreError> {
        let overrides = serde_json::to_string(&update.overrides())
            .map_err(|err| StoreError::Other(err.to_string()))?;
        let row = sqlx::query_as::<_, SettingsRow>(
            "INSERT INTO user_settings (user_id, language, theme, notifications) \
             VALUES ($1, COALESCE($2, 'fr'), COALESCE($3, 'system'), $4::jsonb) \
             ON CONFLICT (user_id) DO UPDATE SET \
                 language = COALESCE($2, user_settings.language), \
                 theme = COALESCE($3, user_settings.theme), \
                 notifications = user_settings.notifications || $4::jsonb, \
                 updated_at = now() \
             RETURNING language, theme, notifications::text",
        )
        .bind(user_id)
        .bind(update.language.map(Language::as_str))
        .bind(update.theme.map(Theme::as_str))
        .bind(overrides)
        .fetch_one(&self.pool)
        .await;
        match row {
            Ok(row) => Ok(Some(settings(row)?)),
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                Ok(None)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn register_push_token(
        &self,
        user_id: Uuid,
        token: &str,
        platform: Platform,
    ) -> Result<Option<PushToken>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, (Uuid, Uuid, String, String)>(
            "INSERT INTO push_tokens (user_id, token, platform) VALUES ($1, $2, $3) \
             ON CONFLICT (token) DO UPDATE SET \
                 user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now() \
             RETURNING id, user_id, token, platform",
        )
        .bind(user_id)
        .bind(token)
        .bind(platform.as_str())
        .fetch_one(&mut *tx)
        .await;
        let row = match row {
            Ok(row) => row,
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                return Ok(None);
            }
            Err(err) => return Err(err.into()),
        };
        sqlx::query(
            "DELETE FROM push_tokens WHERE user_id = $1 AND id NOT IN \
             (SELECT id FROM push_tokens WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT $2)",
        )
        .bind(user_id)
        .bind(MAX_PUSH_TOKENS)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        push_token(row).map(Some)
    }

    async fn list_push_tokens(&self, user_id: Uuid) -> Result<Vec<PushToken>, StoreError> {
        sqlx::query_as::<_, (Uuid, Uuid, String, String)>(
            "SELECT id, user_id, token, platform FROM push_tokens WHERE user_id = $1 \
             ORDER BY updated_at DESC, id",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(push_token)
        .collect()
    }

    async fn revoke_push_token(&self, user_id: Uuid, token: &str) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM push_tokens WHERE user_id = $1 AND token = $2")
            .bind(user_id)
            .bind(token)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn remove_push_token(&self, token: &str) -> Result<(), StoreError> {
        sqlx::query("DELETE FROM push_tokens WHERE token = $1")
            .bind(token)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    async fn claim_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "INSERT INTO notification_log (event_key, user_id, channel) VALUES ($1, $2, $3) \
             ON CONFLICT DO NOTHING",
        )
        .bind(event_key)
        .bind(user_id)
        .bind(channel.as_str())
        .execute(&self.pool)
        .await;
        match result {
            Ok(result) => Ok(result.rows_affected() > 0),
            // Compte supprimé entre-temps : rien à livrer.
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                Ok(false)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn release_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<(), StoreError> {
        sqlx::query(
            "DELETE FROM notification_log WHERE event_key = $1 AND user_id = $2 AND channel = $3",
        )
        .bind(event_key)
        .bind(user_id)
        .bind(channel.as_str())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn delete_user(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = self
            .db
            .delete(&[&profile_key(id)], |pool| async move {
                let mut tx = pool.begin().await?;
                hand_over_tournaments(&mut tx, id).await?;
                let result = sqlx::query("DELETE FROM users WHERE id = $1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                Ok(result)
            })
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn insert_refresh_token(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<(), StoreError> {
        sqlx::query(
            "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) \
             VALUES ($1, $2, now() + $3::float8 * interval '1 second')",
        )
        .bind(user_id)
        .bind(token_hash)
        .bind(ttl.as_secs_f64())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn rotate_refresh_token(
        &self,
        user_id: Uuid,
        old_hash: &str,
        new_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        // L'UPDATE conditionnel verrouille la ligne : deux rafraîchissements simultanés
        // avec le même jeton ne peuvent pas réussir tous les deux.
        let rotated = sqlx::query(
            "UPDATE refresh_tokens SET revoked_at = now() \
             WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()",
        )
        .bind(old_hash)
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if rotated == 0 {
            return Ok(false);
        }
        sqlx::query(
            "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) \
             VALUES ($1, $2, now() + $3::float8 * interval '1 second')",
        )
        .bind(user_id)
        .bind(new_hash)
        .bind(ttl.as_secs_f64())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn revoke_refresh_token(
        &self,
        user_id: Uuid,
        token_hash: &str,
    ) -> Result<(), StoreError> {
        sqlx::query(
            "UPDATE refresh_tokens SET revoked_at = now() \
             WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL",
        )
        .bind(token_hash)
        .bind(user_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn list_games(&self, limit: i64, offset: i64) -> Result<Vec<Game>, StoreError> {
        Ok(sqlx::query_as::<_, GameRow>(
            "SELECT id, name, description, images FROM games \
             ORDER BY lower(name), id LIMIT $1 OFFSET $2",
        )
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(game)
        .collect())
    }

    async fn tournament_team_roles(
        &self,
        user: Uuid,
        teams: &[Uuid],
    ) -> Result<Vec<(Uuid, TeamRole)>, StoreError> {
        sqlx::query_as::<_, (Uuid, String)>(
            "SELECT team.id,
                    CASE WHEN team.owner_id = $1 THEN 'owner'
                         WHEN m.role = 'substitute' THEN 'substitute'
                         ELSE 'member' END
               FROM tournament_teams team
               LEFT JOIN tournament_team_member m ON m.tournament_team_id = team.id AND m.user_id = $1
              WHERE team.id = ANY($2) AND (team.owner_id = $1 OR m.user_id IS NOT NULL)",
        )
        .bind(user)
        .bind(teams)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(id, role)| Ok((id, role.parse()?)))
        .collect()
    }

    async fn registered_tournaments(&self, user: Uuid) -> Result<Vec<Uuid>, StoreError> {
        Ok(sqlx::query_scalar(
            "SELECT DISTINCT p.tournament_id FROM tournament_participant p
             JOIN tournaments t ON t.id = p.tournament_id
             LEFT JOIN tournament_teams team ON team.id = p.tournament_team_id
             WHERE p.status IN ('registered', 'checked_in') AND
                 (p.user_id = $1 OR (t.participant_type = 'team' AND (team.owner_id = $1 OR EXISTS (
                     SELECT 1 FROM tournament_team_member m WHERE m.tournament_team_id = team.id AND m.user_id = $1
                 ))))"
        ).bind(user).fetch_all(&self.pool).await?)
    }

    async fn game_names(&self, ids: &[Uuid]) -> Result<Vec<(Uuid, String)>, StoreError> {
        Ok(
            sqlx::query_as("SELECT id, name FROM games WHERE id = ANY($1)")
                .bind(ids)
                .fetch_all(&self.pool)
                .await?,
        )
    }

    async fn find_game(&self, id: Uuid) -> Result<Option<Game>, StoreError> {
        Ok(sqlx::query_as::<_, GameRow>(
            "SELECT id, name, description, images FROM games WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(game))
    }

    async fn create_game(&self, input: GameInput) -> Result<Game, StoreError> {
        sqlx::query_as::<_, GameRow>(
            "INSERT INTO games (name, description, images) VALUES ($1, $2, $3) \
             RETURNING id, name, description, images",
        )
        .bind(input.name)
        .bind(input.description)
        .bind(input.images)
        .fetch_one(&self.pool)
        .await
        .map(game)
        .map_err(game_name_taken)
    }

    async fn update_game(&self, id: Uuid, update: GameUpdate) -> Result<Option<Game>, StoreError> {
        sqlx::query_as::<_, GameRow>(
            "UPDATE games SET \
                 name = COALESCE($2, name), \
                 description = COALESCE($3, description), \
                 images = COALESCE($4, images) \
             WHERE id = $1 RETURNING id, name, description, images",
        )
        .bind(id)
        .bind(update.name)
        .bind(update.description)
        .bind(update.images)
        .fetch_optional(&self.pool)
        .await
        .map(|row| row.map(game))
        .map_err(game_name_taken)
    }

    async fn delete_game(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM games WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn upsert_games(&self, games: Vec<GameInput>) -> Result<Vec<(Game, bool)>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut result = Vec::with_capacity(games.len());
        for input in games {
            // `xmax = 0` distingue une ligne insérée d'une ligne mise à jour.
            let row = sqlx::query_as::<_, (Uuid, String, String, Vec<String>, bool)>(
                "INSERT INTO games (name, description, images) VALUES ($1, $2, $3) \
                 ON CONFLICT (lower(name)) DO UPDATE SET \
                     name = EXCLUDED.name, \
                     description = EXCLUDED.description, \
                     images = CASE WHEN games.images[1] LIKE '/pictures/%' THEN games.images ELSE EXCLUDED.images END \
                 RETURNING id, name, description, images, (xmax = 0)",
            )
            .bind(input.name)
            .bind(input.description)
            .bind(input.images)
            .fetch_one(&mut *tx)
            .await?;
            result.push((game((row.0, row.1, row.2, row.3)), row.4));
        }
        tx.commit().await?;
        Ok(result)
    }

    async fn list_stats(&self, limit: i64, offset: i64) -> Result<Vec<Stat>, StoreError> {
        sqlx::query_as::<_, StatRow>(
            "SELECT id, name, key, type, scope FROM stats \
             ORDER BY lower(name), id LIMIT $1 OFFSET $2",
        )
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(stat)
        .collect()
    }

    async fn find_stat(&self, id: Uuid) -> Result<Option<Stat>, StoreError> {
        sqlx::query_as::<_, StatRow>("SELECT id, name, key, type, scope FROM stats WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .map(stat)
            .transpose()
    }

    async fn create_stat(&self, input: StatInput) -> Result<Stat, StoreError> {
        sqlx::query_as::<_, StatRow>(
            "INSERT INTO stats (name, key, type, scope) VALUES ($1, $2, $3, $4) \
             RETURNING id, name, key, type, scope",
        )
        .bind(input.name)
        .bind(input.key)
        .bind(input.kind.as_str())
        .bind(input.scope.as_str())
        .fetch_one(&self.pool)
        .await
        .map_err(stat_key_taken)
        .and_then(stat)
    }

    async fn update_stat(&self, id: Uuid, update: StatUpdate) -> Result<Option<Stat>, StoreError> {
        sqlx::query_as::<_, StatRow>(
            "UPDATE stats SET \
                 name = COALESCE($2, name), \
                 key = COALESCE($3, key), \
                 type = COALESCE($4, type), \
                 scope = COALESCE($5, scope) \
             WHERE id = $1 RETURNING id, name, key, type, scope",
        )
        .bind(id)
        .bind(update.name)
        .bind(update.key)
        .bind(update.kind.map(|kind| kind.as_str()))
        .bind(update.scope.map(|scope| scope.as_str()))
        .fetch_optional(&self.pool)
        .await
        .map_err(stat_key_taken)?
        .map(stat)
        .transpose()
    }

    async fn delete_stat(&self, id: Uuid) -> Result<bool, StoreError> {
        if stat_locked(&self.pool, Some(id), None).await? {
            return Err(StoreError::StatInUse);
        }
        let result = sqlx::query("DELETE FROM stats WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_game_stats(&self, game_id: Uuid) -> Result<Option<Vec<Stat>>, StoreError> {
        let exists =
            sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM games WHERE id = $1)")
                .bind(game_id)
                .fetch_one(&self.pool)
                .await?;
        if !exists {
            return Ok(None);
        }
        let stats = sqlx::query_as::<_, StatRow>(
            "SELECT s.id, s.name, s.key, s.type, s.scope FROM stats s \
             JOIN stat_game sg ON sg.stat_id = s.id WHERE sg.game_id = $1 \
             ORDER BY lower(s.name), s.id",
        )
        .bind(game_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(stat)
        .collect::<Result<Vec<Stat>, _>>()?;
        let options = sqlx::query_as::<_, (Uuid, String, String)>(
            "SELECT stat_id, key, label FROM stat_option WHERE game_id = $1 \
             ORDER BY stat_id, position, key",
        )
        .bind(game_id)
        .fetch_all(&self.pool)
        .await?;
        let mut stats = stats;
        for (stat_id, key, label) in options {
            if let Some(stat) = stats.iter_mut().find(|s| s.id == stat_id) {
                stat.options.push(StatOption { key, label });
            }
        }
        Ok(Some(stats))
    }

    async fn link_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "INSERT INTO stat_game (stat_id, game_id) VALUES ($1, $2) \
             ON CONFLICT DO NOTHING",
        )
        .bind(stat_id)
        .bind(game_id)
        .execute(&self.pool)
        .await;
        match result {
            Ok(_) => Ok(true),
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                Ok(false)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn unlink_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError> {
        if stat_locked(&self.pool, Some(stat_id), Some(game_id)).await? {
            return Err(StoreError::StatInUse);
        }
        let result = sqlx::query("DELETE FROM stat_game WHERE stat_id = $1 AND game_id = $2")
            .bind(stat_id)
            .bind(game_id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn upsert_stats(&self, stats: Vec<StatInput>) -> Result<Vec<(Stat, bool)>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut result = Vec::with_capacity(stats.len());
        for input in stats {
            // `xmax = 0` distingue une ligne insérée d'une ligne mise à jour. La clause `WHERE`
            // laisse intacte (et ne renvoie pas) une statistique dont la nature changerait.
            let key = input.key.clone();
            let row = sqlx::query_as::<_, (Uuid, String, String, String, String, bool)>(
                "INSERT INTO stats (name, key, type, scope) VALUES ($1, $2, $3, $4) \
                 ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, type = EXCLUDED.type, \
                     scope = EXCLUDED.scope \
                 WHERE (stats.type IN ('flat', 'percent')) = (EXCLUDED.type IN ('flat', 'percent')) \
                 RETURNING id, name, key, type, scope, (xmax = 0)",
            )
            .bind(input.name)
            .bind(input.key)
            .bind(input.kind.as_str())
            .bind(input.scope.as_str())
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::StatKindChanged(key))?;
            result.push((stat((row.0, row.1, row.2, row.3, row.4))?, row.5));
        }
        tx.commit().await?;
        Ok(result)
    }

    async fn set_game_stats(&self, game_id: Uuid, stat_ids: Vec<Uuid>) -> Result<bool, StoreError> {
        // Retirer une liaison supprimerait en cascade la règle d'un tournoi `ongoing`.
        if sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM scoring_rule r \
             JOIN tournaments t ON t.id = r.tournament_id \
             WHERE t.status = 'ongoing' AND r.game_id = $1 AND NOT (r.stat_id = ANY($2)))",
        )
        .bind(game_id)
        .bind(&stat_ids)
        .fetch_one(&self.pool)
        .await?
        {
            return Err(StoreError::StatInUse);
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM stat_game WHERE game_id = $1")
            .bind(game_id)
            .execute(&mut *tx)
            .await?;
        let inserted = sqlx::query(
            "INSERT INTO stat_game (stat_id, game_id) SELECT unnest($1::uuid[]), $2 \
             ON CONFLICT DO NOTHING",
        )
        .bind(&stat_ids)
        .bind(game_id)
        .execute(&mut *tx)
        .await;
        match inserted {
            Ok(_) => {
                tx.commit().await?;
                Ok(true)
            }
            // Le jeu ou une statistique n'existe pas : la transaction est abandonnée.
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                Ok(false)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn set_stat_options(
        &self,
        game_id: Uuid,
        stat_id: Uuid,
        options: Vec<StatOption>,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let selectable = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM stats s JOIN stat_game sg ON sg.stat_id = s.id \
             WHERE s.id = $1 AND sg.game_id = $2 AND s.type = 'select')",
        )
        .bind(stat_id)
        .bind(game_id)
        .fetch_one(&mut *tx)
        .await?;
        if !selectable {
            return Ok(false);
        }
        sqlx::query("DELETE FROM stat_option WHERE stat_id = $1 AND game_id = $2")
            .bind(stat_id)
            .bind(game_id)
            .execute(&mut *tx)
            .await?;
        for (position, option) in options.into_iter().enumerate() {
            sqlx::query(
                "INSERT INTO stat_option (stat_id, game_id, key, label, position) \
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(stat_id)
            .bind(game_id)
            .bind(option.key)
            .bind(option.label)
            .bind(i32::try_from(position).unwrap_or(i32::MAX))
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(true)
    }

    async fn set_stat_games(&self, stat_id: Uuid, game_ids: Vec<Uuid>) -> Result<bool, StoreError> {
        if sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM scoring_rule r \
             JOIN tournaments t ON t.id = r.tournament_id \
             WHERE t.status = 'ongoing' AND r.stat_id = $1 AND NOT (r.game_id = ANY($2)))",
        )
        .bind(stat_id)
        .bind(&game_ids)
        .fetch_one(&self.pool)
        .await?
        {
            return Err(StoreError::StatInUse);
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM stat_game WHERE stat_id = $1")
            .bind(stat_id)
            .execute(&mut *tx)
            .await?;
        let inserted = sqlx::query(
            "INSERT INTO stat_game (stat_id, game_id) SELECT $1, unnest($2::uuid[]) \
             ON CONFLICT DO NOTHING",
        )
        .bind(stat_id)
        .bind(&game_ids)
        .execute(&mut *tx)
        .await;
        match inserted {
            Ok(_) => {
                tx.commit().await?;
                Ok(true)
            }
            Err(sqlx::Error::Database(db))
                if db.code().as_deref() == Some(FOREIGN_KEY_VIOLATION) =>
            {
                Ok(false)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn list_teams_for_member(
        &self,
        member: Option<Uuid>,
        game_id: Option<Uuid>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Team>, StoreError> {
        Ok(sqlx::query_as::<_, TeamRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM teams WHERE ($1::uuid IS NULL OR game_id = $1) \
             AND ($4::uuid IS NULL OR owner_id = $4 OR EXISTS (SELECT 1 FROM team_member m WHERE m.team_id = teams.id AND m.user_id = $4 AND m.left_at IS NULL)) \
             ORDER BY lower(name), id LIMIT $2 OFFSET $3",
            team_columns()
        )))
        .bind(game_id)
        .bind(limit)
        .bind(offset)
        .bind(member)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(team)
        .collect())
    }

    async fn find_team(&self, id: Uuid) -> Result<Option<Team>, StoreError> {
        Ok(sqlx::query_as::<_, TeamRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM teams WHERE id = $1",
            team_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(team))
    }

    async fn create_team(&self, input: TeamInput) -> Result<Team, StoreError> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, TeamRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO teams (game_id, name, tag, picture_url, owner_id) \
             VALUES ($1, $2, $3, $4, $5) RETURNING {}",
            team_columns()
        )))
        .bind(input.game_id)
        .bind(input.name)
        .bind(input.tag)
        .bind(input.picture_url)
        .bind(input.owner_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(team_conflict)?;
        sqlx::query("INSERT INTO team_member (team_id, user_id, role) VALUES ($1, $2, 'owner')")
            .bind(row.0)
            .bind(input.owner_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(team(row))
    }

    async fn update_team(&self, id: Uuid, update: TeamUpdate) -> Result<Option<Team>, StoreError> {
        Ok(sqlx::query_as::<_, TeamRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE teams SET \
                 name = COALESCE($2, name), \
                 tag = CASE WHEN $3 THEN $4 ELSE tag END, \
                 picture_url = CASE WHEN $5 THEN $6 ELSE picture_url END, \
                 updated_at = now() \
             WHERE id = $1 RETURNING {}",
            team_columns()
        )))
        .bind(id)
        .bind(update.name)
        .bind(update.tag.is_some())
        .bind(update.tag.flatten())
        .bind(update.picture_url.is_some())
        .bind(update.picture_url.flatten())
        .fetch_optional(&self.pool)
        .await
        .map_err(team_conflict)?
        .map(team))
    }

    async fn delete_team(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM teams WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_team_members(
        &self,
        team_id: Uuid,
    ) -> Result<Option<Vec<TeamMember>>, StoreError> {
        let exists =
            sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM teams WHERE id = $1)")
                .bind(team_id)
                .fetch_one(&self.pool)
                .await?;
        if !exists {
            return Ok(None);
        }
        sqlx::query_as::<_, TeamMemberRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM team_member WHERE team_id = $1 ORDER BY joined_at, user_id",
            member_columns()
        )))
        .bind(team_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(team_member)
        .collect::<Result<_, _>>()
        .map(Some)
    }

    async fn add_team_member(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError> {
        let row = sqlx::query_as::<_, TeamMemberRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO team_member (team_id, user_id, role) VALUES ($1, $2, $3) RETURNING {}",
            member_columns()
        )))
        .bind(team_id)
        .bind(user_id)
        .bind(role.as_str())
        .fetch_one(&self.pool)
        .await;
        match row {
            Ok(row) => team_member(row).map(Some),
            // L'équipe ou le compte n'existe pas.
            Err(err) if is_foreign_key_violation(&err) => Ok(None),
            Err(err) => Err(team_conflict(err)),
        }
    }

    async fn set_team_member_role(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError> {
        sqlx::query_as::<_, TeamMemberRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE team_member SET role = $3 \
             WHERE team_id = $1 AND user_id = $2 AND left_at IS NULL RETURNING {}",
            member_columns()
        )))
        .bind(team_id)
        .bind(user_id)
        .bind(role.as_str())
        .fetch_optional(&self.pool)
        .await?
        .map(team_member)
        .transpose()
    }

    async fn remove_team_member(&self, team_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "UPDATE team_member SET left_at = now() \
             WHERE team_id = $1 AND user_id = $2 AND left_at IS NULL",
        )
        .bind(team_id)
        .bind(user_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn import_teams(&self, teams: Vec<TeamImport>) -> Result<Vec<(Team, bool)>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut result = Vec::with_capacity(teams.len());
        for input in teams {
            // `xmax = 0` distingue une ligne insérée d'une ligne mise à jour.
            let row = sqlx::query_as::<
                _,
                (
                    Uuid,
                    Uuid,
                    String,
                    Option<String>,
                    Option<String>,
                    Uuid,
                    String,
                    String,
                    bool,
                ),
            >(sqlx::AssertSqlSafe(format!(
                "INSERT INTO teams (game_id, name, tag, picture_url, owner_id) \
                 VALUES ($1, $2, $3, $4, $5) \
                 ON CONFLICT (game_id, lower(name)) DO UPDATE SET \
                     name = EXCLUDED.name, \
                     tag = EXCLUDED.tag, \
                     picture_url = CASE WHEN teams.picture IS NULL THEN EXCLUDED.picture_url ELSE teams.picture_url END, \
                     owner_id = EXCLUDED.owner_id, \
                     updated_at = now() \
                 RETURNING {}, (xmax = 0)",
                team_columns()
            )))
            .bind(input.game_id)
            .bind(input.name)
            .bind(input.tag)
            .bind(input.picture_url)
            .bind(input.owner_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(team_conflict)?;
            // Le fichier décrit l'état complet de l'équipe : ses membres remplacent les anciens.
            sqlx::query("DELETE FROM team_member WHERE team_id = $1")
                .bind(row.0)
                .execute(&mut *tx)
                .await?;
            for member in input.members {
                sqlx::query(
                    "INSERT INTO team_member (team_id, user_id, role, joined_at, left_at) \
                     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), $5::timestamptz)",
                )
                .bind(row.0)
                .bind(member.user_id)
                .bind(member.role.as_str())
                .bind(member.joined_at)
                .bind(member.left_at)
                .execute(&mut *tx)
                .await
                .map_err(team_conflict)?;
            }
            result.push((
                team((row.0, row.1, row.2, row.3, row.4, row.5, row.6, row.7)),
                row.8,
            ));
        }
        tx.commit().await?;
        Ok(result)
    }

    async fn list_tournament_teams(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<TournamentTeam>, StoreError> {
        Ok(
            sqlx::query_as::<_, TournamentTeamRow>(sqlx::AssertSqlSafe(format!(
                "SELECT {} FROM tournament_teams WHERE tournament_id = $1 \
             ORDER BY lower(name), id LIMIT $2 OFFSET $3",
                tournament_team_columns()
            )))
            .bind(tournament_id)
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.pool)
            .await?
            .into_iter()
            .map(tournament_team)
            .collect(),
        )
    }

    async fn find_tournament_team(&self, id: Uuid) -> Result<Option<TournamentTeam>, StoreError> {
        Ok(
            sqlx::query_as::<_, TournamentTeamRow>(sqlx::AssertSqlSafe(format!(
                "SELECT {} FROM tournament_teams WHERE id = $1",
                tournament_team_columns()
            )))
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .map(tournament_team),
        )
    }

    async fn create_tournament_team(
        &self,
        input: TournamentTeamInput,
    ) -> Result<TournamentTeam, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut row = sqlx::query_as::<_, TournamentTeamRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO tournament_teams (tournament_id, team_id, name, tag, picture_url, owner_id) \
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING {}",
            tournament_team_columns()
        )))
        .bind(input.tournament_id)
        .bind(input.team_id)
        .bind(input.name)
        .bind(input.tag)
        .bind(input.picture_url)
        .bind(input.owner_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(team_conflict)?;
        if row
            .5
            .as_deref()
            .is_some_and(|url| url.starts_with("/pictures/teams/"))
        {
            row.5=sqlx::query_scalar("UPDATE tournament_teams target SET picture=source.picture, \
                picture_url=CASE WHEN source.picture IS NOT NULL THEN '/pictures/tournament-teams/'||target.id::text END \
                FROM teams source WHERE target.id=$1 AND source.id=target.team_id RETURNING target.picture_url")
                .bind(row.0).fetch_one(&mut *tx).await?;
        }
        for (user_id, role) in input.members {
            sqlx::query(
                "INSERT INTO tournament_team_member (tournament_team_id, tournament_id, user_id, role) \
                 VALUES ($1, $2, $3, $4)",
            )
            .bind(row.0)
            .bind(input.tournament_id)
            .bind(user_id)
            .bind(role.as_str())
            .execute(&mut *tx)
            .await
            .map_err(team_conflict)?;
        }
        tx.commit().await?;
        Ok(tournament_team(row))
    }

    async fn update_tournament_team(
        &self,
        id: Uuid,
        update: TeamUpdate,
    ) -> Result<Option<TournamentTeam>, StoreError> {
        Ok(
            sqlx::query_as::<_, TournamentTeamRow>(sqlx::AssertSqlSafe(format!(
                "UPDATE tournament_teams SET \
                 name = COALESCE($2, name), \
                 tag = CASE WHEN $3 THEN $4 ELSE tag END, \
                 picture_url = CASE WHEN $5 THEN $6 ELSE picture_url END \
             WHERE id = $1 RETURNING {}",
                tournament_team_columns()
            )))
            .bind(id)
            .bind(update.name)
            .bind(update.tag.is_some())
            .bind(update.tag.flatten())
            .bind(update.picture_url.is_some())
            .bind(update.picture_url.flatten())
            .fetch_optional(&self.pool)
            .await?
            .map(tournament_team),
        )
    }

    async fn delete_tournament_team(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM tournament_teams WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_tournament_team_members(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentTeamMember>>, StoreError> {
        let exists = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM tournament_teams WHERE id = $1)",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await?;
        if !exists {
            return Ok(None);
        }
        sqlx::query_as::<_, (Uuid, String)>(
            "SELECT user_id, role FROM tournament_team_member \
             WHERE tournament_team_id = $1 ORDER BY user_id",
        )
        .bind(id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(tournament_member)
        .collect::<Result<_, _>>()
        .map(Some)
    }

    async fn add_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if !lock_roster_room(&mut tx, id, user_id, role).await? {
            return Ok(None);
        }
        let row = sqlx::query_as::<_, (Uuid, String)>(
            "INSERT INTO tournament_team_member (tournament_team_id, tournament_id, user_id, role) \
             SELECT id, tournament_id, $2, $3 FROM tournament_teams WHERE id = $1 \
             RETURNING user_id, role",
        )
        .bind(id)
        .bind(user_id)
        .bind(role.as_str())
        .fetch_optional(&mut *tx)
        .await;
        let row = match row {
            Ok(row) => row,
            // Le compte n'existe pas.
            Err(err) if is_foreign_key_violation(&err) => return Ok(None),
            Err(err) => return Err(team_conflict(err)),
        };
        tx.commit().await?;
        row.map(tournament_member).transpose()
    }

    async fn set_tournament_team_member_role(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if !lock_roster_room(&mut tx, id, user_id, role).await? {
            return Ok(None);
        }
        let row = sqlx::query_as::<_, (Uuid, String)>(
            "UPDATE tournament_team_member SET role = $3 \
             WHERE tournament_team_id = $1 AND user_id = $2 RETURNING user_id, role",
        )
        .bind(id)
        .bind(user_id)
        .bind(role.as_str())
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        row.map(tournament_member).transpose()
    }

    async fn remove_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "DELETE FROM tournament_team_member WHERE tournament_team_id = $1 AND user_id = $2",
        )
        .bind(id)
        .bind(user_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_tournaments(
        &self,
        game_id: Option<Uuid>,
        status: Option<TournamentStatus>,
        templates: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Tournament>, StoreError> {
        // Le statut d'un tournoi importé n'est pas en base : ses lignes passent le filtre, puis
        // sont filtrées sur le statut lu dans le cache (une page peut alors être plus courte).
        let mut tournaments = sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM tournaments \
             WHERE is_template = $5 AND ($1::uuid IS NULL OR game_id = $1) AND ($2::text IS NULL OR status = $2 \
               OR id IN (SELECT tournament_id FROM external_sources WHERE tournament_id IS NOT NULL)) \
             ORDER BY start_date, id LIMIT $3 OFFSET $4",
            tournament_columns()
        )))
        .bind(game_id)
        .bind(status.map(|status| status.as_str()))
        .bind(limit)
        .bind(offset)
        .bind(templates)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(tournament)
        .collect::<Result<Vec<_>, _>>()?;
        self.with_imports(&mut tournaments).await;
        tournaments.retain(|t| status.is_none_or(|status| t.status == status));
        Ok(tournaments)
    }

    async fn find_tournament(&self, id: Uuid) -> Result<Option<Tournament>, StoreError> {
        let found = sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM tournaments WHERE id = $1",
            tournament_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(tournament)
        .transpose()?;
        let mut found: Vec<Tournament> = found.into_iter().collect();
        self.with_imports(&mut found).await;
        Ok(found.pop())
    }

    async fn create_tournament(&self, input: TournamentInput) -> Result<Tournament, StoreError> {
        let settings = input.settings;
        let row = sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO tournaments (game_id, name, description, start_date, end_date, \
                 registration_open_at, registration_close_at, participant_type, \
                 max_participants, team_scoring_mode, team_scoring_n, mode, location, \
                 visibility, rules, team_min_starters, team_max_starters, team_max_substitutes, \
                 registration_policy, waiting_list_enabled, registration_fields, \
                 check_in_open_at, check_in_close_at, owner_id, is_template) \
             VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6::timestamptz, \
                 $7::timestamptz, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, \
                 $21::jsonb, $22::timestamptz, $23::timestamptz, $24, $25) RETURNING {}",
            tournament_columns()
        )))
        .bind(input.game_id)
        .bind(input.name)
        .bind(input.description)
        .bind(input.start_date)
        .bind(input.end_date)
        .bind(input.registration_open_at)
        .bind(input.registration_close_at)
        .bind(input.participant_type.as_str())
        .bind(input.max_participants)
        .bind(input.team_scoring_mode.as_str())
        .bind(input.team_scoring_n)
        .bind(settings.mode.as_str())
        .bind(settings.location)
        .bind(settings.visibility.as_str())
        .bind(settings.rules)
        .bind(settings.team_min_starters)
        .bind(settings.team_max_starters)
        .bind(settings.team_max_substitutes)
        .bind(settings.registration_policy.as_str())
        .bind(settings.waiting_list_enabled)
        .bind(fields_json(&settings.registration_fields))
        .bind(settings.check_in_open_at)
        .bind(settings.check_in_close_at)
        .bind(input.owner_id)
        .bind(input.is_template)
        .fetch_one(&self.pool)
        .await
        .map_err(tournament_conflict)?;
        tournament(row)
    }

    async fn update_tournament(
        &self,
        id: Uuid,
        update: TournamentUpdate,
    ) -> Result<Option<Tournament>, StoreError> {
        // Chaque champ de configuration n'est écrit que s'il est fourni : deux modifications
        // concurrentes de champs différents ne s'écrasent pas.
        let settings = update.settings;
        sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournaments SET \
                 name = COALESCE($2, name), \
                 description = CASE WHEN $3 THEN $4 ELSE description END, \
                 start_date = COALESCE($5::timestamptz, start_date), \
                 end_date = COALESCE($6::timestamptz, end_date), \
                 registration_open_at = CASE WHEN $7 THEN $8::timestamptz ELSE registration_open_at END, \
                 registration_close_at = CASE WHEN $9 THEN $10::timestamptz ELSE registration_close_at END, \
                 max_participants = COALESCE($11, max_participants), \
                 team_scoring_mode = COALESCE($12, team_scoring_mode), \
                 team_scoring_n = CASE WHEN $13 THEN $14 ELSE team_scoring_n END, \
                 mode = COALESCE($15, mode), \
                 location = CASE WHEN $16 THEN $17 ELSE location END, \
                 visibility = COALESCE($18, visibility), \
                 rules = CASE WHEN $19 THEN $20 ELSE rules END, \
                 team_min_starters = COALESCE($21, team_min_starters), \
                 team_max_starters = COALESCE($22, team_max_starters), \
                 team_max_substitutes = CASE WHEN $23 THEN $24 ELSE team_max_substitutes END, \
                 registration_policy = COALESCE($25, registration_policy), \
                 waiting_list_enabled = COALESCE($26, waiting_list_enabled), \
                 registration_fields = COALESCE($27::jsonb, registration_fields), \
                 check_in_open_at = CASE WHEN $28 THEN $29::timestamptz ELSE check_in_open_at END, \
                 check_in_close_at = CASE WHEN $30 THEN $31::timestamptz ELSE check_in_close_at END, \
                 updated_at = now() \
             WHERE id = $1 RETURNING {}",
            tournament_columns()
        )))
        .bind(id)
        .bind(update.name)
        .bind(update.description.is_some())
        .bind(update.description.flatten())
        .bind(update.start_date)
        .bind(update.end_date)
        .bind(update.registration_open_at.is_some())
        .bind(update.registration_open_at.flatten())
        .bind(update.registration_close_at.is_some())
        .bind(update.registration_close_at.flatten())
        .bind(update.max_participants)
        .bind(update.team_scoring_mode.map(|mode| mode.as_str()))
        .bind(update.team_scoring_n.is_some())
        .bind(update.team_scoring_n.flatten())
        .bind(settings.mode.map(|mode| mode.as_str()))
        .bind(settings.location.is_some())
        .bind(settings.location.flatten())
        .bind(settings.visibility.map(|visibility| visibility.as_str()))
        .bind(settings.rules.is_some())
        .bind(settings.rules.flatten())
        .bind(settings.team_min_starters)
        .bind(settings.team_max_starters)
        .bind(settings.team_max_substitutes.is_some())
        .bind(settings.team_max_substitutes.flatten())
        .bind(settings.registration_policy.map(|policy| policy.as_str()))
        .bind(settings.waiting_list_enabled)
        .bind(settings.registration_fields.as_deref().map(fields_json))
        .bind(settings.check_in_open_at.is_some())
        .bind(settings.check_in_open_at.flatten())
        .bind(settings.check_in_close_at.is_some())
        .bind(settings.check_in_close_at.flatten())
        .fetch_optional(&self.pool)
        .await
        .map_err(tournament_conflict)?
        .map(tournament)
        .transpose()
    }

    async fn set_tournament_status(
        &self,
        id: Uuid,
        status: TournamentStatus,
    ) -> Result<Option<Tournament>, StoreError> {
        sqlx::query_as::<_, TournamentRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournaments SET status = $2, updated_at = now() WHERE id = $1 RETURNING {}",
            tournament_columns()
        )))
        .bind(id)
        .bind(status.as_str())
        .fetch_optional(&self.pool)
        .await?
        .map(tournament)
        .transpose()
    }

    async fn delete_tournament(&self, id: Uuid) -> Result<bool, StoreError> {
        self.imports.forget(id).await;
        let result = sqlx::query("DELETE FROM tournaments WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_scoring_rules(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<ScoringRule>, StoreError> {
        sqlx::query_as::<_, ScoringRuleRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {SCORING_RULE_COLUMNS} FROM scoring_rule r \
             WHERE tournament_id = $1 \
             ORDER BY (SELECT key FROM stats WHERE id = r.stat_id), id"
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(scoring_rule)
        .collect()
    }

    async fn find_scoring_rule(&self, id: Uuid) -> Result<Option<ScoringRule>, StoreError> {
        sqlx::query_as::<_, ScoringRuleRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {SCORING_RULE_COLUMNS} FROM scoring_rule WHERE id = $1"
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(scoring_rule)
        .transpose()
    }

    async fn create_scoring_rule(
        &self,
        input: ScoringRuleInput,
    ) -> Result<Option<ScoringRule>, StoreError> {
        // `game_id` vient du tournoi ; la liaison statistique / jeu est garantie par la clé
        // étrangère vers `stat_game`, qui rend aussi l'insertion impossible sinon.
        sqlx::query_as::<_, ScoringRuleRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO scoring_rule (tournament_id, game_id, stat_id, mode, coefficient, points_table) \
             SELECT t.id, t.game_id, $2, $3, $4::float8::numeric, $5::jsonb \
             FROM tournaments t \
             WHERE t.id = $1 \
               AND EXISTS (SELECT 1 FROM stat_game sg WHERE sg.stat_id = $2 AND sg.game_id = t.game_id) \
             RETURNING {SCORING_RULE_COLUMNS}"
        )))
        .bind(input.tournament_id)
        .bind(input.stat_id)
        .bind(input.definition.mode.as_str())
        .bind(input.definition.coefficient)
        .bind(input.definition.points_table.map(|table| table.to_string()))
        .fetch_optional(&self.pool)
        .await
        .map_err(tournament_conflict)?
        .map(scoring_rule)
        .transpose()
    }

    async fn replace_scoring_rule(
        &self,
        id: Uuid,
        definition: ScoringRuleDefinition,
    ) -> Result<Option<ScoringRule>, StoreError> {
        sqlx::query_as::<_, ScoringRuleRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE scoring_rule SET mode = $2, coefficient = $3::float8::numeric, \
                 points_table = $4::jsonb \
             WHERE id = $1 RETURNING {SCORING_RULE_COLUMNS}"
        )))
        .bind(id)
        .bind(definition.mode.as_str())
        .bind(definition.coefficient)
        .bind(definition.points_table.map(|table| table.to_string()))
        .fetch_optional(&self.pool)
        .await?
        .map(scoring_rule)
        .transpose()
    }

    async fn delete_scoring_rule(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM scoring_rule WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_participants(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<TournamentParticipant>, StoreError> {
        if let Some(model) = self.imports.tournament(tournament_id).await {
            return Ok(model.participants(limit, offset));
        }
        sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM tournament_participant WHERE tournament_id = $1 \
             ORDER BY registered_at, id LIMIT $2 OFFSET $3",
            participant_columns()
        )))
        .bind(tournament_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(participant)
        .collect()
    }

    async fn find_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.participant(id)) {
            return Ok(Some(found));
        }
        sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM tournament_participant WHERE id = $1",
            participant_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(participant)
        .transpose()
    }

    async fn add_participant(
        &self,
        input: ParticipantInput,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Le verrou sur le tournoi sérialise les inscriptions : le plafond ne se dépasse pas.
        let Some((max, policy, waiting_list)) = sqlx::query_as::<_, (i32, String, bool)>(
            "SELECT max_participants, registration_policy, waiting_list_enabled \
             FROM tournaments WHERE id = $1 FOR UPDATE",
        )
        .bind(input.tournament_id)
        .fetch_optional(&mut *tx)
        .await?
        else {
            return Ok(None);
        };
        let status = if policy == "approval_required" {
            ParticipantStatus::Pending
        } else if seats_used(&mut tx, input.tournament_id).await? >= i64::from(max) {
            if waiting_list {
                ParticipantStatus::Waitlisted
            } else {
                return Err(StoreError::TournamentFull);
            }
        } else {
            ParticipantStatus::Registered
        };
        let row = sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO tournament_participant \
                 (tournament_id, user_id, tournament_team_id, status, responses) \
             VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING {}",
            participant_columns()
        )))
        .bind(input.tournament_id)
        .bind(input.user_id)
        .bind(input.tournament_team_id)
        .bind(status.as_str())
        .bind(input.responses.to_string())
        .fetch_one(&mut *tx)
        .await
        .map_err(tournament_conflict)?;
        tx.commit().await?;
        participant(row).map(Some)
    }

    async fn set_participant_status(
        &self,
        id: Uuid,
        status: ParticipantStatus,
    ) -> Result<Option<ParticipantChange>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let Some(locked) = lock_participant(&mut tx, id).await? else {
            return Ok(None);
        };
        if status.holds_a_seat()
            && !locked.status.holds_a_seat()
            && seats_used(&mut tx, locked.tournament_id).await?
                >= i64::from(locked.max_participants)
        {
            return Err(StoreError::TournamentFull);
        }
        let row = sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournament_participant SET status = $2 WHERE id = $1 RETURNING {}",
            participant_columns()
        )))
        .bind(id)
        .bind(status.as_str())
        .fetch_one(&mut *tx)
        .await?;
        let promoted = if locked.promotes && locked.status.holds_a_seat() && !status.holds_a_seat()
        {
            promote_in(&mut tx, locked.tournament_id).await?
        } else {
            Vec::new()
        };
        tx.commit().await?;
        Ok(Some(ParticipantChange {
            participant: participant(row)?,
            promoted,
        }))
    }

    async fn delete_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentParticipant>>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let Some(locked) = lock_participant(&mut tx, id).await? else {
            return Ok(None);
        };
        sqlx::query("DELETE FROM tournament_participant WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        let promoted = if locked.promotes && locked.status.holds_a_seat() {
            promote_in(&mut tx, locked.tournament_id).await?
        } else {
            Vec::new()
        };
        tx.commit().await?;
        Ok(Some(promoted))
    }

    async fn list_named_participants(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<NamedParticipant>, StoreError> {
        type NamedRow = (
            Uuid,
            Uuid,
            Option<Uuid>,
            Option<Uuid>,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
        );
        sqlx::query_as::<_, NamedRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {}, \
                 (SELECT username FROM users u WHERE u.id = p.user_id), \
                 (SELECT name FROM tournament_teams tt WHERE tt.id = p.tournament_team_id) \
             FROM tournament_participant p \
             WHERE tournament_id = $1 AND status IN ('registered', 'checked_in') \
             ORDER BY registered_at, id LIMIT $2 OFFSET $3",
            participant_columns()
        )))
        .bind(tournament_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|row| {
            Ok(NamedParticipant {
                participant: participant((row.0, row.1, row.2, row.3, row.4, row.5, row.6))?,
                username: row.7,
                team_name: row.8,
            })
        })
        .collect()
    }

    async fn approve_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let Some(tournament_id) = sqlx::query_scalar::<_, Uuid>(
            "SELECT tournament_id FROM tournament_participant WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        else {
            return Ok(None);
        };
        let (max, waiting_list) = sqlx::query_as::<_, (i32, bool)>(
            "SELECT max_participants, waiting_list_enabled FROM tournaments \
             WHERE id = $1 FOR UPDATE",
        )
        .bind(tournament_id)
        .fetch_one(&mut *tx)
        .await?;
        let status: String = sqlx::query_scalar(
            "SELECT status FROM tournament_participant WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if status != "pending" {
            return Err(StoreError::ParticipantState);
        }
        let target = if seats_used(&mut tx, tournament_id).await? < i64::from(max) {
            ParticipantStatus::Registered
        } else if waiting_list {
            ParticipantStatus::Waitlisted
        } else {
            return Err(StoreError::TournamentFull);
        };
        let row = sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournament_participant SET status = $2 WHERE id = $1 RETURNING {}",
            participant_columns()
        )))
        .bind(id)
        .bind(target.as_str())
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        participant(row).map(Some)
    }

    async fn reject_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let Some(status) = sqlx::query_scalar::<_, String>(
            "SELECT status FROM tournament_participant WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        else {
            return Ok(None);
        };
        if status != "pending" && status != "waitlisted" {
            return Err(StoreError::ParticipantState);
        }
        let row = sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournament_participant SET status = 'rejected' WHERE id = $1 RETURNING {}",
            participant_columns()
        )))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        participant(row).map(Some)
    }

    async fn promote_waitlist(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentParticipant>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let promoted = promote_in(&mut tx, tournament_id).await?;
        tx.commit().await?;
        Ok(promoted)
    }

    async fn settle_check_in(
        &self,
        tournament_id: Uuid,
    ) -> Result<Option<CheckInSettlement>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let settled = sqlx::query_scalar::<_, bool>(
            "SELECT check_in_settled_at IS NOT NULL FROM tournaments WHERE id = $1 FOR UPDATE",
        )
        .bind(tournament_id)
        .fetch_optional(&mut *tx)
        .await?;
        if settled != Some(false) {
            return Ok(None);
        }
        sqlx::query("UPDATE tournaments SET check_in_settled_at = now() WHERE id = $1")
            .bind(tournament_id)
            .execute(&mut *tx)
            .await?;
        let absent = sqlx::query_as::<_, ParticipantRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE tournament_participant SET status = 'absent' \
             WHERE tournament_id = $1 AND status = 'registered' RETURNING {}",
            participant_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(participant)
        .collect::<Result<Vec<_>, _>>()?;
        let promoted = promote_in(&mut tx, tournament_id).await?;
        tx.commit().await?;
        Ok(Some(CheckInSettlement { absent, promoted }))
    }

    async fn find_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<TournamentRole>, StoreError> {
        sqlx::query_scalar::<_, String>(
            "SELECT role FROM tournament_role WHERE tournament_id = $1 AND user_id = $2",
        )
        .bind(tournament_id)
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await?
        .map(|role| role.parse())
        .transpose()
    }

    async fn list_tournament_roles(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<RoleAssignment>, StoreError> {
        sqlx::query_as::<_, (Uuid, String, Option<Uuid>, String)>(sqlx::AssertSqlSafe(format!(
            "SELECT user_id, role, granted_by, {} FROM tournament_role \
             WHERE tournament_id = $1 ORDER BY granted_at, user_id",
            ts("granted_at")
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(user_id, role, granted_by, granted_at)| {
            Ok(RoleAssignment {
                user_id,
                role: role.parse()?,
                granted_by,
                granted_at,
            })
        })
        .collect()
    }

    async fn assign_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        role: TournamentRole,
        actor: Uuid,
    ) -> Result<Option<RoleAssignment>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if sqlx::query("SELECT 1 FROM tournaments WHERE id = $1 FOR UPDATE")
            .bind(tournament_id)
            .fetch_optional(&mut *tx)
            .await?
            .is_none()
        {
            return Ok(None);
        }
        let row = sqlx::query_as::<_, (Uuid, String, Option<Uuid>, String)>(sqlx::AssertSqlSafe(
            format!(
                "INSERT INTO tournament_role (tournament_id, user_id, role, granted_by) \
             VALUES ($1, $2, $3, $4) \
             ON CONFLICT (tournament_id, user_id) DO UPDATE SET \
                 role = EXCLUDED.role, granted_by = EXCLUDED.granted_by, granted_at = now() \
             RETURNING user_id, role, granted_by, {}",
                ts("granted_at")
            ),
        ))
        .bind(tournament_id)
        .bind(user_id)
        .bind(role.as_str())
        .bind(actor)
        .fetch_one(&mut *tx)
        .await;
        let (user_id, role_text, granted_by, granted_at) = match row {
            Ok(row) => row,
            Err(err) if is_foreign_key_violation(&err) => return Ok(None),
            Err(err) => return Err(err.into()),
        };
        audit_in(&mut tx, tournament_id, actor, "assign", user_id, Some(role)).await?;
        tx.commit().await?;
        Ok(Some(RoleAssignment {
            user_id,
            role: role_text.parse()?,
            granted_by,
            granted_at,
        }))
    }

    async fn revoke_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let Some(role) = sqlx::query_scalar::<_, String>(
            "DELETE FROM tournament_role WHERE tournament_id = $1 AND user_id = $2 RETURNING role",
        )
        .bind(tournament_id)
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?
        else {
            return Ok(false);
        };
        audit_in(
            &mut tx,
            tournament_id,
            actor,
            "revoke",
            user_id,
            Some(role.parse()?),
        )
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn transfer_tournament_ownership(
        &self,
        tournament_id: Uuid,
        expected_owner: Option<Uuid>,
        new_owner: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let current = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT owner_id FROM tournaments WHERE id = $1 FOR UPDATE",
        )
        .bind(tournament_id)
        .fetch_optional(&mut *tx)
        .await?;
        if current != Some(expected_owner) {
            return Ok(false);
        }
        sqlx::query("DELETE FROM tournament_role WHERE tournament_id = $1 AND user_id = $2")
            .bind(tournament_id)
            .bind(new_owner)
            .execute(&mut *tx)
            .await?;
        let updated =
            sqlx::query("UPDATE tournaments SET owner_id = $2, updated_at = now() WHERE id = $1")
                .bind(tournament_id)
                .bind(new_owner)
                .execute(&mut *tx)
                .await;
        match updated {
            Ok(_) => {}
            Err(err) if is_foreign_key_violation(&err) => return Ok(false),
            Err(err) => return Err(err.into()),
        }
        if let Some(previous) = expected_owner {
            sqlx::query(
                "INSERT INTO tournament_role (tournament_id, user_id, role, granted_by) \
                 VALUES ($1, $2, 'admin', $3) \
                 ON CONFLICT (tournament_id, user_id) DO UPDATE SET role = 'admin'",
            )
            .bind(tournament_id)
            .bind(previous)
            .bind(actor)
            .execute(&mut *tx)
            .await?;
        }
        audit_in(&mut tx, tournament_id, actor, "transfer", new_owner, None).await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn list_role_audit(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<RoleAuditEntry>, StoreError> {
        sqlx::query_as::<
            _,
            (
                Uuid,
                Option<Uuid>,
                String,
                Option<Uuid>,
                Option<String>,
                String,
            ),
        >(sqlx::AssertSqlSafe(format!(
            "SELECT id, actor_id, action, target_user_id, role, {} \
                 FROM tournament_role_audit WHERE tournament_id = $1 ORDER BY created_at, id",
            ts("created_at")
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(id, actor_id, action, target_user_id, role, created_at)| {
            Ok(RoleAuditEntry {
                id,
                actor_id,
                action: action.parse()?,
                target_user_id,
                role: role.map(|role| role.parse()).transpose()?,
                created_at,
            })
        })
        .collect()
    }

    async fn list_tournament_invitations(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentInvitation>, StoreError> {
        Ok(
            sqlx::query_as::<_, (Uuid, Option<Uuid>, String)>(sqlx::AssertSqlSafe(format!(
                "SELECT user_id, invited_by, {} FROM tournament_invitation \
             WHERE tournament_id = $1 ORDER BY invited_at, user_id",
                ts("invited_at")
            )))
            .bind(tournament_id)
            .fetch_all(&self.pool)
            .await?
            .into_iter()
            .map(|(user_id, invited_by, invited_at)| TournamentInvitation {
                user_id,
                invited_by,
                invited_at,
            })
            .collect(),
        )
    }

    async fn add_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        invited_by: Uuid,
    ) -> Result<Option<TournamentInvitation>, StoreError> {
        let row = sqlx::query_as::<_, (Uuid, Option<Uuid>, String)>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO tournament_invitation (tournament_id, user_id, invited_by) \
             VALUES ($1, $2, $3) \
             ON CONFLICT (tournament_id, user_id) DO UPDATE SET user_id = EXCLUDED.user_id \
             RETURNING user_id, invited_by, {}",
            ts("invited_at")
        )))
        .bind(tournament_id)
        .bind(user_id)
        .bind(invited_by)
        .fetch_one(&self.pool)
        .await;
        match row {
            Ok((user_id, invited_by, invited_at)) => Ok(Some(TournamentInvitation {
                user_id,
                invited_by,
                invited_at,
            })),
            Err(err) if is_foreign_key_violation(&err) => Ok(None),
            Err(err) => Err(err.into()),
        }
    }

    async fn remove_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "DELETE FROM tournament_invitation WHERE tournament_id = $1 AND user_id = $2",
        )
        .bind(tournament_id)
        .bind(user_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn has_invitation(&self, tournament_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        Ok(sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM tournament_invitation \
             WHERE tournament_id = $1 AND user_id = $2)",
        )
        .bind(tournament_id)
        .bind(user_id)
        .fetch_one(&self.pool)
        .await?)
    }

    async fn participant_points(
        &self,
        tournament_id: Uuid,
    ) -> Result<HashMap<Uuid, f64>, StoreError> {
        if let Some(model) = self.imports.tournament(tournament_id).await {
            return Ok(model.points());
        }
        let rows = sqlx::query_as::<_, (Uuid, f64)>(
            "SELECT participant_id, sum(points)::float8 FROM step_participant \
             WHERE tournament_id = $1 GROUP BY participant_id",
        )
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().collect())
    }

    async fn list_steps(&self, tournament_id: Uuid) -> Result<Vec<Step>, StoreError> {
        if let Some(model) = self.imports.tournament(tournament_id).await {
            return Ok(model.steps);
        }
        sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM step WHERE tournament_id = $1 ORDER BY position",
            step_columns()
        )))
        .bind(tournament_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(step)
        .collect()
    }

    async fn find_step(&self, id: Uuid) -> Result<Option<Step>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.step(id)) {
            return Ok(Some(found));
        }
        sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM step WHERE id = $1",
            step_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(step)
        .transpose()
    }

    async fn create_step(&self, input: StepInput) -> Result<Option<Step>, StoreError> {
        let definition = input.definition;
        sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO step (tournament_id, position, format, match_type, group_count, \
                 group_size, matches_per_group, advance_per_group, tiebreak, rules) \
             SELECT t.id, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb \
             FROM tournaments t WHERE t.id = $1 \
             RETURNING {}",
            step_columns()
        )))
        .bind(input.tournament_id)
        .bind(definition.position)
        .bind(definition.format.as_str())
        .bind(definition.match_type.as_str())
        .bind(definition.group_count)
        .bind(definition.group_size)
        .bind(definition.matches_per_group)
        .bind(definition.advance_per_group)
        .bind(definition.tiebreak.to_string())
        .bind(rules_json(&definition.rules))
        .fetch_optional(&self.pool)
        .await
        .map_err(step_conflict)?
        .map(step)
        .transpose()
    }

    async fn replace_step(
        &self,
        id: Uuid,
        definition: StepDefinition,
    ) -> Result<Option<Step>, StoreError> {
        sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE step SET position = $2, format = $3, match_type = $4, group_count = $5, \
                 group_size = $6, matches_per_group = $7, advance_per_group = $8, \
                 tiebreak = $9::jsonb, rules = $10::jsonb, updated_at = now() \
             WHERE id = $1 RETURNING {}",
            step_columns()
        )))
        .bind(id)
        .bind(definition.position)
        .bind(definition.format.as_str())
        .bind(definition.match_type.as_str())
        .bind(definition.group_count)
        .bind(definition.group_size)
        .bind(definition.matches_per_group)
        .bind(definition.advance_per_group)
        .bind(definition.tiebreak.to_string())
        .bind(rules_json(&definition.rules))
        .fetch_optional(&self.pool)
        .await
        .map_err(step_conflict)?
        .map(step)
        .transpose()
    }

    async fn delete_step(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM step WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_step_groups(&self, step_id: Uuid) -> Result<Vec<StepGroup>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.groups(step_id));
        }
        Ok(sqlx::query_as::<_, (Uuid, Uuid, i32)>(
            "SELECT id, step_id, index FROM step_group WHERE step_id = $1 ORDER BY index",
        )
        .bind(step_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|row| StepGroup {
            id: row.0,
            step_id: row.1,
            index: row.2,
        })
        .collect())
    }

    async fn list_step_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<StepParticipant>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.step_participants(step_id));
        }
        sqlx::query_as::<_, StepParticipantRow>(
            "SELECT p.step_id, p.participant_id, p.group_id, p.points::float8, p.final_rank, \
                 p.status, p.seed \
             FROM step_participant p JOIN step_group g ON g.id = p.group_id \
             WHERE p.step_id = $1 ORDER BY g.index, p.participant_id",
        )
        .bind(step_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(step_participant)
        .collect()
    }

    async fn start_step(&self, start: StepStart) -> Result<Option<Step>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let started = start_step_in(&mut tx, start).await?;
        tx.commit().await?;
        Ok(started)
    }

    async fn close_step(&self, closing: StepClosing) -> Result<Option<Step>, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT id FROM step WHERE id = $1 FOR UPDATE")
            .bind(closing.step_id)
            .execute(&mut *tx)
            .await?;
        let documents = sqlx::query_scalar::<_, serde_json::Value>("SELECT w.document FROM match_workflow w JOIN match m ON m.id = w.match_id WHERE m.step_id = $1 AND NOT m.archived").bind(closing.step_id).fetch_all(&mut *tx).await?;
        for document in documents {
            let workflow: MatchWorkflow =
                serde_json::from_value(document).map_err(|e| StoreError::Other(e.to_string()))?;
            if workflow.requires_decision() {
                return Err(StoreError::StepState);
            }
        }

        if let Some(expected) = &closing.expected_competition_revision {
            let tid = sqlx::query_scalar::<_, Uuid>("SELECT tournament_id FROM step WHERE id = $1")
                .bind(closing.step_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(StoreError::StepState)?;
            if competition::snapshot(&mut tx, tid).await?.revision()? != *expected {
                return Err(StoreError::StepState);
            }
        }
        let updated = sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE step SET status = 'finished', updated_at = now() \
             WHERE id = $1 AND status = 'ongoing' RETURNING {}",
            step_columns()
        )))
        .bind(closing.step_id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(updated) = updated else {
            let exists =
                sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM step WHERE id = $1)")
                    .bind(closing.step_id)
                    .fetch_one(&mut *tx)
                    .await?;
            return if exists {
                Err(StoreError::StepState)
            } else {
                Ok(None)
            };
        };
        for outcome in &closing.outcomes {
            sqlx::query(
                "UPDATE step_participant SET final_rank = $3, status = $4 \
                 WHERE step_id = $1 AND participant_id = $2",
            )
            .bind(closing.step_id)
            .bind(outcome.participant_id)
            .bind(outcome.final_rank)
            .bind(outcome.status.as_str())
            .execute(&mut *tx)
            .await?;
        }
        if let Some(next) = closing.next {
            start_step_in(&mut tx, next).await?;
        }
        tx.commit().await?;
        Ok(Some(step(updated)?))
    }

    async fn set_step_points(
        &self,
        step_id: Uuid,
        participant_id: Uuid,
        points: f64,
    ) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "UPDATE step_participant SET points = $3::float8::numeric \
             WHERE step_id = $1 AND participant_id = $2",
        )
        .bind(step_id)
        .bind(participant_id)
        .bind(points)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn list_matches(
        &self,
        step_id: Uuid,
        group_id: Option<Uuid>,
        status: Option<MatchStatus>,
    ) -> Result<Vec<Match>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.matches(step_id, group_id, status));
        }
        sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM match \
             WHERE step_id = $1 AND NOT archived AND ($2::uuid IS NULL OR group_id = $2) \
                 AND ($3::text IS NULL OR status = $3) \
             ORDER BY (SELECT index FROM step_group WHERE id = match.group_id), round, \
                 CASE bracket WHEN 'losers' THEN 1 WHEN 'grand_final' THEN 2 ELSE 0 END, number, \
                 created_at, id",
            match_columns()
        )))
        .bind(step_id)
        .bind(group_id)
        .bind(status.map(|s| s.as_str()))
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(match_from)
        .collect()
    }

    async fn find_match(&self, id: Uuid) -> Result<Option<Match>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.find_match(id)) {
            return Ok(Some(found));
        }
        sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM match WHERE id = $1",
            match_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(match_from)
        .transpose()
    }

    async fn list_step_match_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<MatchParticipant>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.match_participants(step_id));
        }
        sqlx::query_as::<_, MatchParticipantRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {MATCH_PARTICIPANT_COLUMNS} FROM match_participant \
             WHERE match_id IN (SELECT id FROM match WHERE step_id = $1 AND NOT archived) \
             ORDER BY match_id, participant_id"
        )))
        .bind(step_id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(match_participant)
        .collect()
    }

    async fn create_match(&self, input: MatchInput) -> Result<Match, StoreError> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO match (game_id, step_id, group_id, round, bracket, next_match_id, \
                 best_of, scheduled_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $8, $7::timestamptz) RETURNING {}",
            match_columns()
        )))
        .bind(input.game_id)
        .bind(input.step_id)
        .bind(input.group_id)
        .bind(input.round)
        .bind(input.bracket.map(|b| b.as_str()))
        .bind(input.next_match_id)
        .bind(input.scheduled_at)
        .bind(input.best_of)
        .fetch_one(&mut *tx)
        .await?;
        let created = match_from(row)?;
        for participant_id in &input.participants {
            insert_match_participant(&mut tx, created.id, *participant_id, None).await?;
        }
        tx.commit().await?;
        Ok(created)
    }

    async fn update_match(
        &self,
        id: Uuid,
        update: MatchUpdate,
    ) -> Result<Option<Match>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE match SET \
                 round = CASE WHEN $2 THEN $3 ELSE round END, \
                 bracket = CASE WHEN $4 THEN $5 ELSE bracket END, \
                 next_match_id = CASE WHEN $6 THEN $7 ELSE next_match_id END, \
                 scheduled_at = CASE WHEN $8 THEN $9::timestamptz ELSE scheduled_at END, \
                 best_of = COALESCE($10, best_of), \
                 updated_at = now() \
             WHERE id = $1 RETURNING {}",
            match_columns()
        )))
        .bind(id)
        .bind(update.round.is_some())
        .bind(update.round.flatten())
        .bind(update.bracket.is_some())
        .bind(update.bracket.flatten().map(|b| b.as_str()))
        .bind(update.next_match_id.is_some())
        .bind(update.next_match_id.flatten())
        .bind(update.scheduled_at.is_some())
        .bind(update.scheduled_at.flatten())
        .bind(update.best_of)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        if let Some(participants) = &update.participants {
            set_match_participants_in(&mut tx, id, participants).await?;
        }
        tx.commit().await?;
        Ok(Some(match_from(row)?))
    }

    async fn set_match_status(
        &self,
        id: Uuid,
        status: MatchStatus,
    ) -> Result<Option<Match>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if lock_open_match(&mut tx, id).await?.is_none() {
            return Ok(None);
        }
        let sql = match status {
            MatchStatus::Ongoing => {
                "UPDATE match SET status = 'ongoing', started_at = COALESCE(started_at, now()), \
                     updated_at = now() WHERE id = $1 RETURNING "
            }
            MatchStatus::Cancelled => {
                "UPDATE match SET status = 'cancelled', ended_at = now(), updated_at = now() \
                 WHERE id = $1 RETURNING "
            }
            _ => return Err(StoreError::MatchState),
        };
        let row =
            sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!("{sql}{}", match_columns())))
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        tx.commit().await?;
        Ok(Some(match_from(row)?))
    }

    async fn delete_match(&self, id: Uuid) -> Result<bool, StoreError> {
        let result = sqlx::query("DELETE FROM match WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    async fn save_match_scores(
        &self,
        match_id: Uuid,
        scores: Vec<MatchScore>,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        if lock_open_match(&mut tx, match_id).await?.is_none() {
            return Ok(false);
        }
        save_match_scores_in(&mut tx, match_id, scores).await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn finish_match(&self, finish: MatchFinish) -> Result<Option<Match>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Les fins de match d'une même étape passent l'une après l'autre (verrou de l'étape,
        // pris avant celui du match) : chacune voit les précédentes et le total de l'étape,
        // recalculé dans `finish_match_in`, n'en perd aucune.
        lock_match_step(&mut tx, finish.match_id).await?;
        let document = sqlx::query_scalar::<_, serde_json::Value>(
            "SELECT document FROM match_workflow WHERE match_id = $1",
        )
        .bind(finish.match_id)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(document) = document {
            let workflow: MatchWorkflow = serde_json::from_value(document)
                .map_err(|error| StoreError::Other(error.to_string()))?;
            if workflow.requires_decision() {
                return Err(StoreError::MatchState);
            }
        }
        let result = finish_match_in(&mut tx, finish).await?;
        tx.commit().await?;
        Ok(result)
    }

    async fn match_prediction_locked(&self, match_id: Uuid) -> Result<bool, StoreError> {
        Ok(
            sqlx::query_scalar::<_, bool>("SELECT predictions_locked FROM match WHERE id = $1")
                .bind(match_id)
                .fetch_optional(&self.pool)
                .await?
                .unwrap_or(false),
        )
    }
    async fn tournament_pickem_locked(&self, tournament_id: Uuid) -> Result<bool, StoreError> {
        Ok(
            sqlx::query_scalar::<_, bool>("SELECT pickem_locked FROM tournaments WHERE id = $1")
                .bind(tournament_id)
                .fetch_optional(&self.pool)
                .await?
                .unwrap_or(false),
        )
    }

    async fn competition_snapshot(
        &self,
        tournament_id: Uuid,
    ) -> Result<CompetitionSnapshot, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let snapshot = competition::snapshot(&mut tx, tournament_id).await?;
        tx.commit().await?;
        Ok(snapshot)
    }

    async fn commit_competition_resolution(
        &self,
        tournament_id: Uuid,
        expected_revision: String,
        predictions: Vec<super::Resolved>,
        results: super::QuestionResults,
        settled: bool,
    ) -> Result<Vec<super::LedgerEntry>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Use the correction lock order. A resolver based on older results cannot
        // overwrite a resolution computed after a correction.
        sqlx::query("SELECT id FROM tournaments WHERE id = $1 FOR UPDATE")
            .bind(tournament_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT id FROM step WHERE tournament_id = $1 ORDER BY position FOR UPDATE")
            .bind(tournament_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT id FROM match WHERE step_id IN (SELECT id FROM step WHERE tournament_id = $1) ORDER BY id FOR UPDATE")
            .bind(tournament_id).execute(&mut *tx).await?;
        if competition::snapshot(&mut tx, tournament_id)
            .await?
            .revision()?
            != expected_revision
        {
            return Err(StoreError::MatchState);
        }
        let written = super::pickem_postgres::save_resolution_in(
            &mut tx,
            tournament_id,
            predictions,
            results,
            settled,
            Some(expected_revision),
        )
        .await?;
        tx.commit().await?;
        Ok(written)
    }

    async fn commit_competition_correction(
        &self,
        correction: CompetitionCorrection,
    ) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await?;
        let tid = correction.next.tournament.id;
        sqlx::query("SELECT id FROM tournaments WHERE id = $1 FOR UPDATE")
            .bind(tid)
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT id FROM step WHERE tournament_id = $1 ORDER BY position FOR UPDATE")
            .bind(tid)
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT id FROM match WHERE step_id IN (SELECT id FROM step WHERE tournament_id = $1) ORDER BY id FOR UPDATE").bind(tid).execute(&mut *tx).await?;
        let before = competition::snapshot(&mut tx, tid).await?;
        if before.revision()? != correction.expected_revision {
            return Err(StoreError::MatchState);
        }
        let previous = sqlx::query_scalar::<_, serde_json::Value>(
            "SELECT document FROM match_workflow WHERE match_id = $1",
        )
        .bind(correction.match_id)
        .fetch_optional(&mut *tx)
        .await?;
        let previous: MatchWorkflow = previous
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| StoreError::Other(e.to_string()))?
            .unwrap_or_default();
        if !previous.accepts(&correction.workflow, correction.expected_workflow_revision) {
            return Err(StoreError::MatchState);
        }
        for m in &before.matches {
            if correction.invalidates(m) {
                let document = sqlx::query_scalar::<_, serde_json::Value>(
                    "SELECT document FROM match_workflow WHERE match_id = $1",
                )
                .bind(m.id)
                .fetch_optional(&mut *tx)
                .await?;
                let previous = document
                    .map(serde_json::from_value)
                    .transpose()
                    .map_err(|e| StoreError::Other(e.to_string()))?
                    .unwrap_or_default();
                let updated = correction.invalidate_workflow(previous);
                sqlx::query("INSERT INTO match_workflow (match_id, document) VALUES ($1, $2) ON CONFLICT (match_id) DO UPDATE SET document = EXCLUDED.document").bind(m.id).bind(serde_json::to_value(updated).map_err(|e| StoreError::Other(e.to_string()))?).execute(&mut *tx).await?;
            }
        }
        let now = super::now_rfc3339();
        let locked: Vec<Uuid> = before
            .matches
            .iter()
            .filter(|m| crate::predictions::is_locked(m, &before.tournament, &now))
            .map(|m| m.id)
            .collect();
        sqlx::query("UPDATE match SET predictions_locked = true WHERE id = ANY($1)")
            .bind(locked)
            .execute(&mut *tx)
            .await?;
        if matches!(
            before.tournament.status,
            TournamentStatus::Finished | TournamentStatus::Cancelled
        ) {
            sqlx::query("UPDATE tournaments SET pickem_locked = true WHERE id = $1")
                .bind(tid)
                .execute(&mut *tx)
                .await?;
        }
        competition::apply(&mut tx, &before, &correction.next).await?;
        sqlx::query("INSERT INTO match_workflow (match_id, document) VALUES ($1, $2) ON CONFLICT (match_id) DO UPDATE SET document = EXCLUDED.document")
            .bind(correction.match_id).bind(serde_json::to_value(correction.workflow).map_err(|e| StoreError::Other(e.to_string()))?).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn match_workflow(&self, match_id: Uuid) -> Result<MatchWorkflow, StoreError> {
        let value = sqlx::query_scalar::<_, serde_json::Value>(
            "SELECT document FROM match_workflow WHERE match_id = $1",
        )
        .bind(match_id)
        .fetch_optional(&self.pool)
        .await?;
        value
            .map(serde_json::from_value)
            .transpose()
            .map(|value| value.unwrap_or_default())
            .map_err(|error| StoreError::Other(error.to_string()))
    }

    async fn commit_schedule_batch(
        &self,
        mut updates: Vec<WorkflowCommit>,
    ) -> Result<(), StoreError> {
        updates.sort_by_key(|u| u.match_id);
        let mut tx = self.pool.begin().await?;
        let mut ids = std::collections::HashSet::new();
        for update in updates {
            if !ids.insert(update.match_id) || update.finish.is_some() || update.games.is_some() {
                return Err(StoreError::MatchState);
            }
            lock_match_step(&mut tx, update.match_id).await?;
            let current = sqlx::query_as::<_, (String, String)>(sqlx::AssertSqlSafe(format!(
                "SELECT status, {} FROM match WHERE id = $1 FOR UPDATE",
                ts("updated_at")
            )))
            .bind(update.match_id)
            .fetch_optional(&mut *tx)
            .await?;
            if current != Some(("scheduled".into(), update.expected_updated_at)) {
                return Err(StoreError::MatchState);
            }
            let document = sqlx::query_scalar::<_, serde_json::Value>(
                "SELECT document FROM match_workflow WHERE match_id = $1",
            )
            .bind(update.match_id)
            .fetch_optional(&mut *tx)
            .await?;
            let previous: MatchWorkflow = document
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| StoreError::Other(e.to_string()))?
                .unwrap_or_default();
            if !previous.accepts(&update.workflow, update.expected_revision) {
                return Err(StoreError::MatchState);
            }
            sqlx::query("UPDATE match SET scheduled_at = $2::text::timestamptz, updated_at = now() WHERE id = $1").bind(update.match_id).bind(&update.workflow.schedule.scheduled_at).execute(&mut *tx).await?;
            sqlx::query("INSERT INTO match_workflow (match_id, document) VALUES ($1, $2) ON CONFLICT (match_id) DO UPDATE SET document = EXCLUDED.document").bind(update.match_id).bind(serde_json::to_value(update.workflow).map_err(|e| StoreError::Other(e.to_string()))?).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn commit_match_workflow(
        &self,
        update: WorkflowCommit,
    ) -> Result<MatchWorkflow, StoreError> {
        let mut tx = self.pool.begin().await?;
        lock_match_step(&mut tx, update.match_id).await?;
        let exists = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM match WHERE id = $1 FOR UPDATE",
            ts("updated_at")
        )))
        .bind(update.match_id)
        .fetch_optional(&mut *tx)
        .await?;
        if exists.as_deref() != Some(update.expected_updated_at.as_str()) {
            return Err(StoreError::MatchState);
        }
        let previous = sqlx::query_scalar::<_, serde_json::Value>(
            "SELECT document FROM match_workflow WHERE match_id = $1",
        )
        .bind(update.match_id)
        .fetch_optional(&mut *tx)
        .await?;
        let previous: MatchWorkflow = previous
            .map(serde_json::from_value)
            .transpose()
            .map_err(|error| StoreError::Other(error.to_string()))?
            .unwrap_or_default();
        if !previous.accepts(&update.workflow, update.expected_revision) {
            return Err(StoreError::MatchState);
        }
        if let Some(expected) = &update.archive_games {
            let actual = load_games_in(&mut tx, "g.match_id = $1", update.match_id).await?;
            if update.finish.is_none() || &actual != expected {
                return Err(StoreError::MatchState);
            }
            sqlx::query("DELETE FROM match_game WHERE match_id = $1")
                .bind(update.match_id)
                .execute(&mut *tx)
                .await?;
        }
        if update.games.is_some() {
            let exists = sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS (SELECT 1 FROM match_game WHERE match_id = $1)",
            )
            .bind(update.match_id)
            .fetch_one(&mut *tx)
            .await?;
            if exists {
                return Err(StoreError::MatchState);
            }
        }
        if let Some(finish) = update.finish {
            if finish.match_id != update.match_id {
                return Err(StoreError::MatchState);
            }
            let finished = finish_match_in(&mut tx, finish)
                .await?
                .ok_or(StoreError::MatchState)?;
            sqlx::query("UPDATE step_participant sp SET points = COALESCE((SELECT SUM(mp.points) FROM match_participant mp JOIN match m ON m.id = mp.match_id WHERE m.step_id = sp.step_id AND m.status = 'finished' AND mp.participant_id = sp.participant_id), 0) WHERE sp.step_id = $1")
                .bind(finished.step_id).execute(&mut *tx).await?;
        }
        if let Some(games) = update.games {
            for (index, game) in games.into_iter().enumerate() {
                let id = sqlx::query_scalar::<_, Uuid>("INSERT INTO match_game (match_id, number, status, attributes, started_at, ended_at) VALUES ($1, $2, $3, $4, $5::text::timestamptz, $6::text::timestamptz) RETURNING id")
                    .bind(update.match_id).bind(i32::try_from(index + 1).map_err(|_| StoreError::MatchState)?)
                    .bind(game.status.as_str()).bind(game.attributes).bind(game.started_at).bind(game.ended_at)
                    .fetch_one(&mut *tx).await?;
                for score in &game.participants {
                    insert_game_participant(&mut tx, id, score.participant_id).await?;
                }
                save_game_scores_in(&mut tx, id, game.participants).await?;
            }
        }
        let document = serde_json::to_value(&update.workflow)
            .map_err(|error| StoreError::Other(error.to_string()))?;
        sqlx::query("INSERT INTO match_workflow (match_id, document) VALUES ($1, $2) ON CONFLICT (match_id) DO UPDATE SET document = EXCLUDED.document")
            .bind(update.match_id).bind(document).execute(&mut *tx).await?;
        sqlx::query("UPDATE match SET scheduled_at = $2::text::timestamptz, updated_at = now() WHERE id = $1")
            .bind(update.match_id).bind(&update.workflow.schedule.scheduled_at).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(update.workflow)
    }

    async fn insert_match_evidence(&self, evidence: MatchEvidence) -> Result<(), StoreError> {
        sqlx::query("INSERT INTO match_evidence (id, match_id, actor_id, filename, media_type, content, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7::text::timestamptz) ON CONFLICT (id) DO NOTHING")
            .bind(evidence.id).bind(evidence.match_id).bind(evidence.actor_id).bind(&evidence.filename)
            .bind(&evidence.media_type).bind(&evidence.bytes).bind(&evidence.created_at).execute(&self.pool).await?;
        let previous = self
            .match_evidence(evidence.id)
            .await?
            .ok_or(StoreError::MatchState)?;
        if previous.match_id != evidence.match_id
            || previous.actor_id != evidence.actor_id
            || previous.filename != evidence.filename
            || previous.media_type != evidence.media_type
            || previous.bytes != evidence.bytes
        {
            return Err(StoreError::MatchState);
        }
        Ok(())
    }

    async fn match_evidence(&self, id: Uuid) -> Result<Option<MatchEvidence>, StoreError> {
        let row = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT id, match_id, actor_id, filename, media_type, content, {} AS created_at FROM match_evidence WHERE id = $1", ts("created_at"))))
            .bind(id).fetch_optional(&self.pool).await?;
        row.map(|row| {
            Ok(MatchEvidence {
                id: row.try_get("id")?,
                match_id: row.try_get("match_id")?,
                actor_id: row.try_get("actor_id")?,
                filename: row.try_get("filename")?,
                media_type: row.try_get("media_type")?,
                bytes: row.try_get("content")?,
                created_at: row.try_get("created_at")?,
            })
        })
        .transpose()
    }

    async fn generate_matches(&self, generation: Generation) -> Result<Vec<Match>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Le verrou de l'étape sérialise les générations concurrentes.
        let status =
            sqlx::query_scalar::<_, String>("SELECT status FROM step WHERE id = $1 FOR UPDATE")
                .bind(generation.step_id)
                .fetch_optional(&mut *tx)
                .await?;
        if status.as_deref() != Some("ongoing") {
            return Err(StoreError::StepState);
        }
        if generation.initial {
            let any = sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS (SELECT 1 FROM match WHERE step_id = $1 AND NOT archived)",
            )
            .bind(generation.step_id)
            .fetch_one(&mut *tx)
            .await?;
            if any {
                return Err(StoreError::StepState);
            }
        }
        let mut ids: Vec<Uuid> = Vec::with_capacity(generation.matches.len());
        for planned in &generation.matches {
            let bye = planned.bye_points.is_some();
            let id = sqlx::query_scalar::<_, Uuid>(
                "INSERT INTO match (game_id, step_id, group_id, round, bracket, number, best_of, \
                     status, started_at, ended_at) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, \
                     CASE WHEN $8 THEN 'finished' ELSE 'scheduled' END, \
                     CASE WHEN $8 THEN now() END, CASE WHEN $8 THEN now() END) \
                 RETURNING id",
            )
            .bind(generation.game_id)
            .bind(generation.step_id)
            .bind(planned.group_id)
            .bind(planned.round)
            .bind(planned.bracket.map(|b| b.as_str()))
            .bind(planned.number)
            .bind(planned.best_of)
            .bind(bye)
            .fetch_one(&mut *tx)
            .await
            .map_err(generation_conflict)?;
            ids.push(id);
        }
        for (planned, id) in generation.matches.iter().zip(&ids) {
            let next = planned
                .next
                .and_then(|(n, slot)| ids.get(n).map(|m| (*m, slot)));
            let loser = planned
                .loser_next
                .and_then(|(n, slot)| ids.get(n).map(|m| (*m, slot)));
            if next.is_some() || loser.is_some() {
                sqlx::query(
                    "UPDATE match SET next_match_id = $2, next_slot = $3::int4::smallint, \
                         loser_next_match_id = $4, loser_next_slot = $5::int4::smallint \
                     WHERE id = $1",
                )
                .bind(id)
                .bind(next.map(|(m, _)| m))
                .bind(next.map(|(_, slot)| slot))
                .bind(loser.map(|(m, _)| m))
                .bind(loser.map(|(_, slot)| slot))
                .execute(&mut *tx)
                .await?;
            }
            for (participant_id, slot) in &planned.participants {
                insert_match_participant(&mut tx, *id, *participant_id, *slot).await?;
                if let Some(points) = planned.bye_points {
                    sqlx::query(
                        "UPDATE match_participant SET points = $3::float8::numeric, rank = 1, \
                             result = 'win' WHERE match_id = $1 AND participant_id = $2",
                    )
                    .bind(id)
                    .bind(participant_id)
                    .bind(points)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        }
        for (participant_id, points) in &generation.step_points {
            sqlx::query(
                "UPDATE step_participant SET points = $3::float8::numeric \
                 WHERE step_id = $1 AND participant_id = $2",
            )
            .bind(generation.step_id)
            .bind(participant_id)
            .bind(points)
            .execute(&mut *tx)
            .await?;
        }
        let rows = sqlx::query_as::<_, MatchRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM match WHERE id = ANY($1)",
            match_columns()
        )))
        .bind(&ids)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let mut by_id: HashMap<Uuid, Match> = HashMap::new();
        for row in rows {
            let m = match_from(row)?;
            by_id.insert(m.id, m);
        }
        Ok(ids.iter().filter_map(|id| by_id.remove(id)).collect())
    }

    async fn replace_step_matches(
        &self,
        step_id: Uuid,
        game_id: Uuid,
        matches: Vec<MatchImport>,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        let exists =
            sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM step WHERE id = $1)")
                .bind(step_id)
                .fetch_one(&mut *tx)
                .await?;
        if !exists {
            return Ok(false);
        }
        sqlx::query("SELECT id FROM step WHERE id = $1 FOR UPDATE")
            .bind(step_id)
            .execute(&mut *tx)
            .await?;
        replace_step_matches_in(&mut tx, step_id, game_id, matches).await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn list_match_games(&self, match_id: Uuid) -> Result<Vec<MatchGame>, StoreError> {
        load_games(&self.pool, "g.match_id = $1", match_id).await
    }

    async fn list_step_match_games(&self, step_id: Uuid) -> Result<Vec<MatchGame>, StoreError> {
        load_games(
            &self.pool,
            "g.match_id IN (SELECT id FROM match WHERE step_id = $1 AND NOT archived)",
            step_id,
        )
        .await
    }

    async fn create_match_game(
        &self,
        match_id: Uuid,
        attributes: serde_json::Value,
    ) -> Result<Option<MatchGame>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if lock_open_match(&mut tx, match_id).await?.is_none() {
            return Ok(None);
        }
        let (count, open) = sqlx::query_as::<_, (i64, i64)>(
            "SELECT count(*), count(*) FILTER (WHERE status <> 'finished') \
             FROM match_game WHERE match_id = $1",
        )
        .bind(match_id)
        .fetch_one(&mut *tx)
        .await?;
        if open > 0 {
            return Err(StoreError::MatchState);
        }
        let game_id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO match_game (match_id, number, status, attributes, started_at) \
             VALUES ($1, $2, 'ongoing', $3::jsonb, now()) RETURNING id",
        )
        .bind(match_id)
        .bind(i32::try_from(count + 1).unwrap_or(i32::MAX))
        .bind(attributes.to_string())
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO match_game_participant (game_id, participant_id) \
             SELECT $1, participant_id FROM match_participant WHERE match_id = $2",
        )
        .bind(game_id)
        .bind(match_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE match SET status = 'ongoing', started_at = COALESCE(started_at, now()), \
                 updated_at = now() WHERE id = $1 AND status = 'scheduled'",
        )
        .bind(match_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(load_games(&self.pool, "g.id = $1", game_id).await?.pop())
    }

    async fn save_game_scores(&self, scores: GameScores) -> Result<Option<MatchGame>, StoreError> {
        let mut tx = self.pool.begin().await?;
        if !lock_open_game(&mut tx, scores.game_id).await? {
            return Ok(None);
        }
        if let Some(attributes) = &scores.attributes {
            sqlx::query(
                "UPDATE match_game SET attributes = $2::jsonb, updated_at = now() WHERE id = $1",
            )
            .bind(scores.game_id)
            .bind(attributes.to_string())
            .execute(&mut *tx)
            .await?;
        }
        save_game_scores_in(&mut tx, scores.game_id, scores.scores).await?;
        tx.commit().await?;
        Ok(load_games(&self.pool, "g.id = $1", scores.game_id)
            .await?
            .pop())
    }

    async fn finish_game(&self, finish: GameFinish) -> Result<Option<MatchGame>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let game_id = finish.game_id;
        if !lock_open_game(&mut tx, game_id).await? {
            return Ok(None);
        }
        finish_game_in(&mut tx, finish).await?;
        tx.commit().await?;
        Ok(load_games(&self.pool, "g.id = $1", game_id).await?.pop())
    }

    async fn delete_match_game(&self, game_id: Uuid) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        if !lock_open_game(&mut tx, game_id).await? {
            return Ok(false);
        }
        sqlx::query("DELETE FROM match_game WHERE id = $1")
            .bind(game_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn import_tournaments(
        &self,
        tournaments: Vec<TournamentImport>,
    ) -> Result<Vec<(Tournament, bool)>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let mut result = Vec::with_capacity(tournaments.len());
        for import in tournaments {
            result.push(upsert_tournament_in(&mut tx, import).await?);
        }
        tx.commit().await?;
        Ok(result)
    }

    async fn tournament_digest(&self, tournament_id: Uuid) -> Result<String, StoreError> {
        tournament_digest_in(&self.pool, tournament_id).await
    }

    async fn apply_import(&self, plan: ImportPlan) -> Result<Vec<(Tournament, bool)>, StoreError> {
        // Child updates do not necessarily lock their tournament. Freeze all imported tables
        // before reading the digest, including inserts into a previously empty tournament.
        // Release any partial locks before retrying so a concurrent writer can finish even
        // when it needs these tables in a different order.
        let deadline = tokio::time::Instant::now() + IMPORT_LOCK_TIMEOUT;
        let mut tx = loop {
            let mut tx = self.pool.begin().await?;
            let lock = sqlx::query(
                "LOCK TABLE tournaments, scoring_rule, tournament_participant, tournament_teams, \
                 tournament_team_member, step, step_group, step_participant, match, match_participant, \
                 match_game, match_game_participant, match_workflow IN SHARE ROW EXCLUSIVE MODE NOWAIT",
            )
            .execute(&mut *tx)
            .await;
            match lock {
                Ok(_) => break tx,
                Err(sqlx::Error::Database(error))
                    if error.code().as_deref() == Some(LOCK_NOT_AVAILABLE)
                        && tokio::time::Instant::now() < deadline =>
                {
                    tx.rollback().await?;
                    tokio::time::sleep(IMPORT_LOCK_RETRY_DELAY).await;
                }
                Err(error) => return Err(error.into()),
            }
        };
        let mut result = Vec::with_capacity(plan.tournaments.len());
        for tournament_plan in plan.tournaments {
            let TournamentPlan {
                import,
                teams,
                participants,
                steps,
                expected,
            } = tournament_plan;
            let game_id = import.input.game_id;
            // Le verrou d'un tournoi existant interdit toute modification concurrente pendant
            // l'import ; son statut et tout son contenu sont revérifiés sous ce verrou.
            let locked = sqlx::query_as::<_, (Uuid, String)>(
                "SELECT id, status FROM tournaments WHERE game_id = $1 AND lower(name) = lower($2) \
                 FOR UPDATE",
            )
            .bind(game_id)
            .bind(&import.input.name)
            .fetch_optional(&mut *tx)
            .await?;
            if matches!(
                locked.as_ref().map(|(_, s)| s.as_str()),
                Some("ongoing" | "finished")
            ) {
                return Err(StoreError::TournamentLocked);
            }
            let found = match &locked {
                Some((id, _)) => Some(tournament_digest_in(&mut *tx, *id).await?),
                None => None,
            };
            if found != expected {
                return Err(StoreError::ImportStale);
            }
            if let Some((id, _)) = &locked
                && sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS (SELECT 1 FROM match_workflow w JOIN match m ON m.id = w.match_id \
                     JOIN step s ON s.id = m.step_id WHERE s.tournament_id = $1 \
                     AND jsonb_array_length(COALESCE(w.document->'history', '[]'::jsonb)) > 0)",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await?
            {
                return Err(StoreError::InvalidPlan(AUDITED_MATCHES.into()));
            }
            let (saved, created) = upsert_tournament_in(&mut tx, import).await?;
            let id = saved.id;
            // Les enfants sont remplacés : étapes (et leurs matchs), puis inscrits, puis équipes.
            for table in ["step", "tournament_participant", "tournament_teams"] {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "DELETE FROM {table} WHERE tournament_id = $1"
                )))
                .bind(id)
                .execute(&mut *tx)
                .await?;
            }
            let mut team_ids = Vec::with_capacity(teams.len());
            for team in teams {
                let team_id = sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO tournament_teams (tournament_id, team_id, name, tag, picture_url, \
                         owner_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
                )
                .bind(id)
                .bind(team.origin)
                .bind(team.name)
                .bind(team.tag)
                .bind(team.picture_url)
                .bind(team.owner_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(team_conflict)?;
                for (user_id, role) in team.members {
                    sqlx::query(
                        "INSERT INTO tournament_team_member \
                             (tournament_team_id, tournament_id, user_id, role) \
                         VALUES ($1, $2, $3, $4)",
                    )
                    .bind(team_id)
                    .bind(id)
                    .bind(user_id)
                    .bind(role.as_str())
                    .execute(&mut *tx)
                    .await
                    .map_err(team_conflict)?;
                }
                team_ids.push(team_id);
            }
            let whos: Vec<Option<Entrant>> = participants.iter().map(|p| p.entrant()).collect();
            let ids = insert_participants_in(
                &mut tx,
                id,
                participants
                    .into_iter()
                    .map(|p| p.into_import(&team_ids))
                    .collect(),
            )
            .await?;
            let entrants: HashMap<Entrant, Uuid> = whos
                .into_iter()
                .zip(ids)
                .filter_map(|(who, id)| Some((who?, id)))
                .collect();
            let resolve = |who: &Entrant| -> Result<Uuid, StoreError> {
                entrants
                    .get(who)
                    .copied()
                    .ok_or_else(|| StoreError::Other(format!("inscrit {who:?} introuvable")))
            };
            for step_plan in steps {
                let definition = step_plan.definition;
                let created_step = sqlx::query_as::<_, StepRow>(sqlx::AssertSqlSafe(format!(
                    "INSERT INTO step (tournament_id, position, format, match_type, group_count, \
                         group_size, matches_per_group, advance_per_group, tiebreak, rules) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb) RETURNING {}",
                    step_columns()
                )))
                .bind(id)
                .bind(definition.position)
                .bind(definition.format.as_str())
                .bind(definition.match_type.as_str())
                .bind(definition.group_count)
                .bind(definition.group_size)
                .bind(definition.matches_per_group)
                .bind(definition.advance_per_group)
                .bind(definition.tiebreak.to_string())
                .bind(rules_json(&definition.rules))
                .fetch_one(&mut *tx)
                .await
                .map_err(step_conflict)?;
                let step_id = created_step.0;
                if step_plan.status == StepStatus::Pending {
                    continue;
                }
                let mut group_ids = HashMap::new();
                for (index, members) in step_plan.groups.iter().enumerate() {
                    let rank = i32::try_from(index + 1).unwrap_or(i32::MAX);
                    let group_id = sqlx::query_scalar::<_, Uuid>(
                        "INSERT INTO step_group (step_id, index) VALUES ($1, $2) RETURNING id",
                    )
                    .bind(step_id)
                    .bind(rank)
                    .fetch_one(&mut *tx)
                    .await?;
                    group_ids.insert(rank, group_id);
                    for member in members {
                        sqlx::query(
                            "INSERT INTO step_participant (step_id, tournament_id, participant_id, \
                                 group_id, points, final_rank, status, seed) \
                             VALUES ($1, $2, $3, $4, $5::float8::numeric, $6, $7, $8)",
                        )
                        .bind(step_id)
                        .bind(id)
                        .bind(resolve(&member.who)?)
                        .bind(group_id)
                        .bind(member.points)
                        .bind(member.final_rank)
                        .bind(member.status.as_str())
                        .bind(member.seed)
                        .execute(&mut *tx)
                        .await
                        .map_err(|err| match &err {
                            sqlx::Error::Database(db)
                                if db.constraint() == Some("step_participant_step_seed_key") =>
                            {
                                StoreError::Other("tête de série déjà prise dans l'étape".into())
                            }
                            _ => err.into(),
                        })?;
                    }
                }
                let imports = step_plan
                    .matches
                    .into_iter()
                    .map(|planned| {
                        let group_id = planned.group.and_then(|rank| group_ids.get(&rank).copied());
                        planned.into_import(group_id, &resolve)
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                replace_step_matches_in(&mut tx, step_id, game_id, imports).await?;
                sqlx::query("UPDATE step SET status = $2, updated_at = now() WHERE id = $1")
                    .bind(step_id)
                    .bind(step_plan.status.as_str())
                    .execute(&mut *tx)
                    .await?;
            }
            result.push((saved, created));
        }
        tx.commit().await?;
        Ok(result)
    }

    async fn replace_participants(
        &self,
        tournament_id: Uuid,
        participants: Vec<ParticipantImport>,
    ) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM tournament_participant WHERE tournament_id = $1")
            .bind(tournament_id)
            .execute(&mut *tx)
            .await?;
        insert_participants_in(&mut tx, tournament_id, participants).await?;
        tx.commit().await?;
        Ok(())
    }

    async fn insert_password_reset_token(
        &self,
        user_id: Uuid,
        expected_email: Option<&str>,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Serialize against address confirmation before issuing a link for this mailbox.
        let owner = sqlx::query(
            "SELECT id FROM users WHERE id=$1 AND email IS NOT DISTINCT FROM $2 FOR UPDATE",
        )
        .bind(user_id)
        .bind(expected_email)
        .fetch_optional(&mut *tx)
        .await?;
        if owner.is_none() {
            return Ok(false);
        }
        sqlx::query(
            "UPDATE password_reset_tokens SET used_at = now() \
             WHERE user_id = $1 AND used_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) \
             VALUES ($1, $2, now() + $3::float8 * interval '1 second')",
        )
        .bind(user_id)
        .bind(token_hash)
        .bind(ttl.as_secs_f64())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn consume_password_reset_token(
        &self,
        token_hash: &str,
        password_hash: &str,
    ) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT id FROM users WHERE id=(SELECT user_id FROM password_reset_tokens WHERE token_hash=$1) FOR UPDATE")
            .bind(token_hash).fetch_optional(&mut *tx).await?;
        // L'UPDATE conditionnel verrouille la ligne : deux utilisations simultanées du même
        // jeton ne peuvent pas réussir toutes les deux.
        let user_id = sqlx::query_scalar::<_, Uuid>(
            "UPDATE password_reset_tokens SET used_at = now() \
             WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() \
             RETURNING user_id",
        )
        .bind(token_hash)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(user_id) = user_id else {
            return Ok(false);
        };
        sqlx::query("UPDATE users SET password_hash = $2, password_set = true WHERE id = $1")
            .bind(user_id)
            .bind(password_hash)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE refresh_tokens SET revoked_at = now() \
             WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    async fn create_invitation(&self, input: InvitationInput) -> Result<Invitation, StoreError> {
        let metadata = match input.role {
            Some(role) => serde_json::json!({ "role": role.as_str() }),
            None => serde_json::json!({}),
        };
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "INSERT INTO invitations \
             (type, resource_id, inviter_id, recipient_id, token_hash, max_uses, metadata, expires_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7::text::jsonb, now() + make_interval(secs => $8)) \
             RETURNING {}",
            invitation_columns()
        )))
        .bind(input.kind.as_str())
        .bind(input.resource_id)
        .bind(input.inviter_id)
        .bind(input.recipient_id)
        .bind(input.token_hash)
        .bind(input.max_uses)
        .bind(metadata.to_string())
        .bind(input.ttl.as_secs_f64())
        .fetch_one(&mut *tx)
        .await
        .map_err(|err| match &err {
            sqlx::Error::Database(db)
                if db.code().as_deref() == Some(UNIQUE_VIOLATION)
                    && db.constraint() == Some("invitations_pending_recipient_key") =>
            {
                StoreError::InvitationDuplicate
            }
            _ => err.into(),
        })?;
        let invitation = invitation(row)?;
        insert_invitation_event(
            &mut tx,
            invitation.id,
            InvitationEventKind::Created,
            Some(input.inviter_id),
        )
        .await?;
        tx.commit().await?;
        Ok(invitation)
    }

    async fn find_invitation(&self, id: Uuid) -> Result<Option<Invitation>, StoreError> {
        sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM invitations WHERE id = $1",
            invitation_columns()
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(invitation)
        .transpose()
    }

    async fn find_invitation_by_token(
        &self,
        token_hash: &str,
    ) -> Result<Option<Invitation>, StoreError> {
        sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM invitations WHERE token_hash = $1",
            invitation_columns()
        )))
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await?
        .map(invitation)
        .transpose()
    }

    async fn list_invitations(
        &self,
        filter: InvitationFilter,
    ) -> Result<(Vec<Invitation>, i64), StoreError> {
        let condition = "($1::uuid IS NULL OR recipient_id = $1) \
             AND ($2::uuid IS NULL OR inviter_id = $2) \
             AND ($3::text IS NULL OR status = $3) \
             AND ($4::text IS NULL OR type = $4)";
        let status = filter.status.map(InvitationStatus::as_str);
        let kind = filter.kind.map(InvitationType::as_str);
        let total = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!(
            "SELECT count(*) FROM invitations WHERE {condition}"
        )))
        .bind(filter.recipient_id)
        .bind(filter.inviter_id)
        .bind(status)
        .bind(kind)
        .fetch_one(&self.pool)
        .await?;
        let rows = sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {} FROM invitations WHERE {condition} \
             ORDER BY created_at DESC, id LIMIT $5 OFFSET $6",
            invitation_columns()
        )))
        .bind(filter.recipient_id)
        .bind(filter.inviter_id)
        .bind(status)
        .bind(kind)
        .bind(filter.limit)
        .bind(filter.offset)
        .fetch_all(&self.pool)
        .await?;
        Ok((
            rows.into_iter().map(invitation).collect::<Result<_, _>>()?,
            total,
        ))
    }

    async fn list_invitation_events(&self, id: Uuid) -> Result<Vec<InvitationEvent>, StoreError> {
        sqlx::query_as::<_, (String, Option<Uuid>, String)>(sqlx::AssertSqlSafe(format!(
            "SELECT kind, actor_id, {} FROM invitation_events \
             WHERE invitation_id = $1 ORDER BY created_at, id",
            ts("created_at")
        )))
        .bind(id)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(kind, actor_id, created_at)| {
            Ok(InvitationEvent {
                kind: kind.parse()?,
                actor_id,
                created_at,
            })
        })
        .collect()
    }

    async fn respond_invitation(
        &self,
        id: Uuid,
        actor: Uuid,
        action: InvitationAction,
    ) -> Result<Option<Invitation>, StoreError> {
        let mut tx = self.pool.begin().await?;
        // Le verrou de la ligne sérialise les réponses simultanées à la même invitation.
        let row = sqlx::query_as::<_, (String, bool)>(
            "SELECT status, expires_at <= now() FROM invitations WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((status, expired)) = row else {
            return Ok(None);
        };
        if status != InvitationStatus::Pending.as_str() {
            return Err(StoreError::InvitationNotPending);
        }
        if expired {
            sqlx::query(
                "UPDATE invitations SET status = 'expired', updated_at = now(), \
                 responded_at = now() WHERE id = $1",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
            insert_invitation_event(&mut tx, id, InvitationEventKind::Expired, None).await?;
            tx.commit().await?;
            return Err(StoreError::InvitationExpired);
        }
        let (kind, update) = match action {
            InvitationAction::Decline => (
                InvitationEventKind::Declined,
                "status = 'declined', responded_at = now()",
            ),
            InvitationAction::Revoke => (
                InvitationEventKind::Revoked,
                "status = 'revoked', responded_at = now()",
            ),
            InvitationAction::Accept => {
                let current = sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
                    "SELECT {} FROM invitations WHERE id = $1",
                    invitation_columns()
                )))
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
                apply_invitation(&mut tx, &invitation(current)?, actor).await?;
                // Un lien reste `pending` jusqu'à `max_uses` acceptations.
                (
                    InvitationEventKind::Accepted,
                    "uses = uses + 1, \
                     status = CASE WHEN (recipient_id IS NOT NULL OR (max_uses IS NOT NULL AND uses + 1 >= max_uses)) THEN 'accepted' ELSE 'pending' END, \
                     responded_at = CASE WHEN (recipient_id IS NOT NULL OR (max_uses IS NOT NULL AND uses + 1 >= max_uses)) THEN now() ELSE responded_at END",
                )
            }
        };
        let row = sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE invitations SET {update}, updated_at = now() WHERE id = $1 RETURNING {}",
            invitation_columns()
        )))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        insert_invitation_event(&mut tx, id, kind, Some(actor)).await?;
        tx.commit().await?;
        invitation(row).map(Some)
    }

    async fn expire_invitations(&self) -> Result<Vec<Invitation>, StoreError> {
        let mut tx = self.pool.begin().await?;
        let rows = sqlx::query_as::<_, InvitationRow>(sqlx::AssertSqlSafe(format!(
            "UPDATE invitations SET status = 'expired', updated_at = now(), responded_at = now() \
             WHERE status = 'pending' AND expires_at <= now() RETURNING {}",
            invitation_columns()
        )))
        .fetch_all(&mut *tx)
        .await?;
        let expired: Vec<Invitation> =
            rows.into_iter().map(invitation).collect::<Result<_, _>>()?;
        for invitation in &expired {
            insert_invitation_event(&mut tx, invitation.id, InvitationEventKind::Expired, None)
                .await?;
        }
        tx.commit().await?;
        Ok(expired)
    }
}

/// Empreinte du contenu complet d'un tournoi, lue par `executor` (le pool, ou la transaction
/// d'un import pour la revérifier sous verrou). Chaque table est réduite à ses lignes JSON triées.
async fn tournament_digest_in<'e, E>(executor: E, tournament_id: Uuid) -> Result<String, StoreError>
where
    E: sqlx::PgExecutor<'e>,
{
    let steps = "SELECT id FROM step WHERE tournament_id = $1";
    let rows = |table: &str, filter: &str| {
        format!(
            "(SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM \
               (SELECT row_to_json(r)::text AS x FROM {table} r WHERE {filter}) s)"
        )
    };
    let parts = [
        rows("tournaments", "r.id = $1"),
        rows("scoring_rule", "r.tournament_id = $1"),
        rows("tournament_participant", "r.tournament_id = $1"),
        rows("tournament_teams", "r.tournament_id = $1"),
        rows("tournament_team_member", "r.tournament_id = $1"),
        rows("step", "r.tournament_id = $1"),
        rows("step_group", &format!("r.step_id IN ({steps})")),
        rows("step_participant", &format!("r.step_id IN ({steps})")),
        rows("match", &format!("r.step_id IN ({steps})")),
        rows(
            "match_participant",
            &format!("r.match_id IN (SELECT id FROM match WHERE step_id IN ({steps}))"),
        ),
        rows(
            "match_game",
            &format!("r.match_id IN (SELECT id FROM match WHERE step_id IN ({steps}))"),
        ),
        rows(
            "match_game_participant",
            &format!(
                "r.game_id IN (SELECT g.id FROM match_game g JOIN match m ON m.id = g.match_id \
                 WHERE m.step_id IN ({steps}))"
            ),
        ),
        rows(
            "match_workflow",
            &format!("r.match_id IN (SELECT id FROM match WHERE step_id IN ({steps}))"),
        ),
    ];
    Ok(sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
        "SELECT md5(concat_ws('|', {}))",
        parts.join(", ")
    )))
    .bind(tournament_id)
    .fetch_one(executor)
    .await?)
}
