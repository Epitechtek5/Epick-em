//! Implémentation en mémoire de [`AuthStore`], pour les tests.

use super::ParticipantType;
use super::teams::{now_rfc3339, rfc3339_in};
use super::{
    AUDITED_MATCHES, CompetitionCorrection, CompetitionSnapshot, MatchEvidence, MatchWorkflow,
    WorkflowCommit,
};
use super::{
    AuthStore, CheckInSettlement, Entrant, Game, GameFinish, GameInput, GameScores, GameUpdate,
    Generation, ImportPlan, Imports, Invitation, InvitationAction, InvitationEvent,
    InvitationEventKind, InvitationFilter, InvitationInput, InvitationStatus, InvitationType,
    Match, MatchFinish, MatchGame, MatchGameParticipant, MatchImport, MatchInput, MatchParticipant,
    MatchResult, MatchScore, MatchStatus, MatchUpdate, NamedParticipant, ParticipantChange,
    ParticipantImport, ParticipantInput, ParticipantStatus, Placement, RegistrationPolicy, Role,
    RoleAssignment, RoleAuditAction, RoleAuditEntry, ScoringRule, ScoringRuleDefinition,
    ScoringRuleInput, Stat, StatInput, StatOption, StatType, StatUpdate, Step, StepClosing,
    StepDefinition, StepGroup, StepInput, StepParticipant, StepParticipantStatus, StepStart,
    StepStatus, StoreError, Team, TeamImport, TeamInput, TeamMember, TeamRole, TeamUpdate,
    Tournament, TournamentImport, TournamentInput, TournamentInvitation, TournamentParticipant,
    TournamentPlan, TournamentRole, TournamentStatus, TournamentTeam, TournamentTeamInput,
    TournamentTeamMember, TournamentUpdate, UserProfile, UserRecord, UserUpdate,
};
use super::{
    Channel, MAX_PUSH_TOKENS, Platform, PushToken, UserSettings, UserSettingsUpdate, override_key,
};
use async_trait::async_trait;
use std::collections::BTreeMap;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use uuid::Uuid;

mod agenda;
mod security;

#[derive(Clone)]
struct RefreshToken {
    user_id: Uuid,
    expires_at: Instant,
    revoked: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum VerificationStatus {
    Staged,
    Active,
    Retired,
}

#[derive(Clone)]
struct ResetToken {
    user_id: Uuid,
    expires_at: Instant,
    used: bool,
}

#[derive(Default, Clone)]
pub(super) struct State {
    pub(super) users: Vec<UserRecord>,
    pub(super) pictures: HashMap<super::PictureKey, Vec<u8>>,
    settings: HashMap<Uuid, UserSettings>,
    mobile_tour: HashMap<Uuid, i16>,
    /// Appareils push, du plus ancien au plus récent.
    push_tokens: Vec<PushToken>,
    notification_log: HashSet<(String, Uuid, Channel)>,
    pub(super) follows: Vec<super::Follow>,
    /// Boîte de réception : (compte, élément), dans l'ordre d'arrivée.
    pub(super) inbox: Vec<(Uuid, super::InboxItem)>,
    pub(super) games: Vec<Game>,
    stats: Vec<Stat>,
    stat_games: HashSet<(Uuid, Uuid)>,
    /// Options des statistiques `select`, par (statistique, jeu).
    stat_options: HashMap<(Uuid, Uuid), Vec<StatOption>>,
    /// Statistiques que le barème d'un tournoi en cours rend indélébiles.
    locked_stats: HashSet<Uuid>,
    tokens: HashMap<String, RefreshToken>,
    pub(super) teams: Vec<Team>,
    team_members: Vec<(Uuid, TeamMember)>,
    pub(super) tournament_teams: Vec<TournamentTeam>,
    tournament_team_members: Vec<(Uuid, TournamentTeamMember)>,
    pub(super) tournaments: Vec<Tournament>,
    scoring_rules: Vec<ScoringRule>,
    participants: Vec<TournamentParticipant>,
    roles: Vec<(Uuid, RoleAssignment)>,
    tournament_invitations: Vec<(Uuid, TournamentInvitation)>,
    role_audit: Vec<(Uuid, RoleAuditEntry)>,
    points: HashMap<Uuid, f64>,
    pub(super) steps: Vec<Step>,
    step_groups: Vec<StepGroup>,
    step_participants: Vec<StepParticipant>,
    pub(super) matches: Vec<Match>,
    match_participants: Vec<MatchParticipant>,
    match_games: Vec<MatchGame>,
    pub(super) archived_matches: HashSet<Uuid>,
    prediction_locks: HashSet<Uuid>,
    pub(super) pickem_locks: HashSet<Uuid>,
    match_workflows: HashMap<Uuid, MatchWorkflow>,
    match_evidence: HashMap<Uuid, MatchEvidence>,
    verification_limits: HashMap<String, (Instant, u32)>,
    verification: HashMap<String, (Uuid, String, Instant, VerificationStatus)>,
    reset_tokens: HashMap<String, ResetToken>,
    /// Liaisons `(compte, fournisseur, sub)`.
    identities: Vec<(Uuid, String, String)>,
    oauth_states: HashMap<String, (super::OAuthState, Instant)>,
    /// Secret chiffré, actif, dernier pas consommé.
    totp: HashMap<Uuid, (Vec<u8>, bool, i64)>,
    /// Empreinte -> (compte, utilisé).
    recovery_codes: HashMap<String, (Uuid, bool)>,
    /// Empreinte -> (compte, tentatives, expiration, consommé).
    mfa_challenges: HashMap<String, (Uuid, u32, Instant, bool)>,
    attempt_limits: HashMap<String, (Instant, u32)>,
    /// Comptes sans mot de passe choisi (inscription Google).
    passwordless: HashSet<Uuid>,
    /// Invitations avec l'empreinte du jeton de leur lien.
    invitations: Vec<(Invitation, Option<String>)>,
    invitation_events: Vec<(Uuid, InvitationEvent)>,
    /// Saisons des spectateurs, avec leurs tournois.
    pub(super) seasons: Vec<super::Season>,
    /// Groupes d'amis, avec leurs membres.
    pub(super) groups: Vec<super::Group>,
}

#[derive(Default)]
pub struct MemoryStore {
    state: Mutex<State>,
    /// Tournois importés, dans un cache en mémoire.
    imports: Imports,
    /// Pronostics et Pick'em.
    pub(super) pickem: super::pickem_memory::PickemMemory,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Isolated projection; no production writes or notifications are performed here.
    pub fn from_competition(snapshot: CompetitionSnapshot) -> Self {
        Self {
            state: Mutex::new(State {
                tournaments: vec![snapshot.tournament],
                steps: snapshot.steps,
                step_groups: snapshot.groups,
                step_participants: snapshot.step_members,
                participants: snapshot.participants,
                matches: snapshot.matches,
                match_participants: snapshot.members,
                match_games: snapshot.games,
                ..State::default()
            }),
            ..Self::default()
        }
    }

    pub fn reset_projected_matches(
        &self,
        root: Uuid,
        reset: &[Uuid],
        archive: &[Uuid],
        later_steps: &[Uuid],
    ) -> Result<(), StoreError> {
        let mut state = self.state();
        let current = state
            .matches
            .iter()
            .find(|m| m.id == root)
            .cloned()
            .ok_or(StoreError::MatchState)?;
        let mut reset_ids: HashSet<Uuid> = reset.iter().copied().collect();
        reset_ids.insert(root);
        let mut removed_slots = HashSet::new();
        for source in &state.matches {
            if reset_ids.contains(&source.id) {
                if let Some(id) = source.next_match_id {
                    removed_slots.insert((id, source.next_slot));
                    if source.loser_next_match_id == Some(id) {
                        removed_slots.insert((id, Some(1)));
                        removed_slots.insert((id, Some(2)));
                    }
                }
                if let Some(id) = source.loser_next_match_id {
                    removed_slots.insert((id, source.loser_next_slot));
                }
            }
        }
        state
            .match_participants
            .retain(|p| p.match_id == root || !removed_slots.contains(&(p.match_id, p.slot)));
        for member in &mut state.match_participants {
            if reset_ids.contains(&member.match_id) {
                member.stats = serde_json::json!({});
                member.points = 0.0;
                member.rank = None;
                member.result = None;
                member.games_won = None;
            }
        }
        state
            .match_games
            .retain(|game| !reset_ids.contains(&game.match_id));
        let now = now_rfc3339();
        for m in &mut state.matches {
            if reset_ids.contains(&m.id) {
                m.status = MatchStatus::Scheduled;
                m.started_at = None;
                m.ended_at = None;
                m.updated_at = now.clone();
            }
        }
        for id in archive {
            state.archived_matches.insert(*id);
        }
        state.matches.retain(|m| !archive.contains(&m.id));
        state
            .match_participants
            .retain(|m| !archive.contains(&m.match_id));
        state.match_games.retain(|g| !archive.contains(&g.match_id));
        state
            .step_groups
            .retain(|g| !later_steps.contains(&g.step_id));
        state
            .step_participants
            .retain(|p| !later_steps.contains(&p.step_id));
        for member in &mut state.step_participants {
            if member.step_id == current.step_id {
                member.status = StepParticipantStatus::In;
                member.final_rank = None;
            }
        }
        for step in &mut state.steps {
            if later_steps.contains(&step.id) {
                step.status = StepStatus::Pending;
                step.updated_at = now.clone();
            }
            if step.id == current.step_id {
                step.status = StepStatus::Ongoing;
                step.updated_at = now.clone();
            }
        }
        let tournament_id = state
            .steps
            .iter()
            .find(|s| s.id == current.step_id)
            .map(|s| s.tournament_id);
        if let Some(tournament) = state
            .tournaments
            .iter_mut()
            .find(|t| Some(t.id) == tournament_id)
        {
            tournament.status = TournamentStatus::Ongoing;
        }
        Ok(())
    }

    /// Marque l'adresse du compte comme vérifiée, sans passer par le lien envoyé par e-mail.
    pub fn verify_email(&self, username: &str) {
        let mut state = self.state();
        if let Some(user) = state
            .users
            .iter_mut()
            .find(|user| user.username.eq_ignore_ascii_case(username))
        {
            user.email_verified_at.get_or_insert_with(now_rfc3339);
        }
    }

    /// Change le rôle d'un compte existant (les inscriptions créent toujours un `User`).
    pub fn set_role(&self, username: &str, role: Role) {
        let mut state = self.state();
        if let Some(user) = state
            .users
            .iter_mut()
            .find(|user| user.username.eq_ignore_ascii_case(username))
        {
            user.role = role;
        }
    }

    /// Simule l'usage de la statistique par un tournoi `ongoing` : sa suppression est refusée.
    pub fn lock_stat(&self, id: Uuid) {
        self.state().locked_stats.insert(id);
    }

    /// Fixe les points d'un inscrit, que les étapes (#52) calculeront un jour.
    pub fn set_participant_points(&self, participant_id: Uuid, points: f64) {
        self.state().points.insert(participant_id, points);
    }

    /// Fait expirer l'invitation sans attendre son échéance (pour les tests).
    pub fn expire_invitation_now(&self, id: Uuid) {
        let mut state = self.state();
        if let Some((invitation, _)) = state.invitations.iter_mut().find(|(i, _)| i.id == id) {
            invitation.expires_at = "2000-01-01T00:00:00.000000Z".to_string();
        }
    }

    pub(super) fn with_prediction_gate<T>(
        &self,
        match_id: Uuid,
        write: impl FnOnce() -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let state = self.state();
        if state.prediction_locks.contains(&match_id) {
            return Err(StoreError::PredictionLocked);
        }
        if let Some(found) = state.matches.iter().find(|m| m.id == match_id) {
            let tournament = state
                .steps
                .iter()
                .find(|s| s.id == found.step_id)
                .and_then(|s| state.tournaments.iter().find(|t| t.id == s.tournament_id))
                .ok_or(StoreError::PredictionLocked)?;
            if crate::predictions::is_locked(found, tournament, &now_rfc3339()) {
                return Err(StoreError::PredictionLocked);
            }
        }
        write()
    }

    pub(super) fn with_bracket_prediction_gate<T>(
        &self,
        input: &super::BracketPredictionInput,
        write: impl FnOnce() -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let state = self.state();
        let now = now_rfc3339();
        if input.locks_at.as_ref().is_some_and(|at| at <= &now)
            || input
                .picks
                .iter()
                .any(|(id, _)| state.prediction_locks.contains(id))
        {
            return Err(StoreError::PredictionLocked);
        }
        let tournament = state
            .tournaments
            .iter()
            .find(|tournament| tournament.id == input.tournament_id)
            .ok_or(StoreError::PredictionLocked)?;
        if matches!(
            tournament.status,
            TournamentStatus::Finished | TournamentStatus::Cancelled
        ) {
            return Err(StoreError::PredictionLocked);
        }
        if !input.imported {
            let step = state
                .steps
                .iter()
                .find(|step| step.id == input.step_id && step.tournament_id == tournament.id)
                .ok_or(StoreError::PredictionLocked)?;
            if step.status == StepStatus::Finished {
                return Err(StoreError::PredictionLocked);
            }
            let current: HashMap<_, _> = state
                .matches
                .iter()
                .filter(|found| {
                    found.step_id == step.id && !state.archived_matches.contains(&found.id)
                })
                .map(|found| (found.id, found))
                .collect();
            if current.len() != input.match_revisions.len()
                || input.match_revisions.iter().any(|(id, updated)| {
                    current
                        .get(id)
                        .is_none_or(|found| &found.updated_at != updated)
                })
                || input.picks.iter().any(|(id, _)| {
                    current
                        .get(id)
                        .is_none_or(|found| crate::predictions::is_locked(found, tournament, &now))
                })
            {
                return Err(StoreError::PredictionLocked);
            }
        }
        let result = write();
        drop(state);
        result
    }

    pub(super) fn with_pickem_gate<T>(
        &self,
        tournament_id: Uuid,
        write: impl FnOnce() -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let state = self.state();
        if state.pickem_locks.contains(&tournament_id)
            || state.tournaments.iter().any(|t| {
                t.id == tournament_id
                    && matches!(
                        t.status,
                        TournamentStatus::Finished | TournamentStatus::Cancelled
                    )
            })
        {
            return Err(StoreError::PickemLocked);
        }
        let result = write();
        drop(state);
        result
    }

    pub(super) fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[async_trait]
impl AuthStore for MemoryStore {
    async fn agenda(
        &self,
        user: &UserRecord,
        f: &super::AgendaFilter,
    ) -> Result<Vec<super::AgendaMatch>, StoreError> {
        Ok(self.agenda_page(user, f).await)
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
        let mut state = self.state();
        if state
            .users
            .iter()
            .any(|user| user.username.eq_ignore_ascii_case(username))
        {
            return Err(StoreError::UsernameTaken);
        }
        if let Some(email) = email
            && state.users.iter().any(|user| {
                user.email.as_deref() == Some(email) || user.pending_email.as_deref() == Some(email)
            })
        {
            return Err(StoreError::EmailTaken);
        }
        let mut user = UserRecord {
            id: Uuid::new_v4(),
            username: username.to_string(),
            password_hash: password_hash.to_string(),
            role: Role::User,
            email: email.map(str::to_string),
            pending_email: None,
            email_verified_at: None,
            picture_url: None,
        };
        if let Some(bytes) = picture {
            let key = super::PictureKey::user(user.id);
            user.picture_url = Some(key.path());
            state.pictures.insert(key, bytes);
        }
        if let (Some(hash), Some(address)) = (verification_hash, email) {
            state.verification.insert(
                hash.into(),
                (
                    user.id,
                    address.into(),
                    Instant::now(),
                    VerificationStatus::Active,
                ),
            );
        }
        state.users.push(user.clone());
        Ok(user)
    }

    async fn enroll_legacy(
        &self,
        id: Uuid,
        password_hash: &str,
        email: &str,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if state.users.iter().any(|u| {
            u.id != id
                && (u.email.as_deref() == Some(email) || u.pending_email.as_deref() == Some(email))
        }) {
            return Err(StoreError::EmailTaken);
        }
        let Some(u) = state
            .users
            .iter_mut()
            .find(|u| u.id == id && u.email.is_none() && u.password_hash == password_hash)
        else {
            return Ok(false);
        };
        u.pending_email = Some(email.into());
        for (owner, address, _, active) in state.verification.values_mut() {
            if *owner == id && address != email {
                *active = VerificationStatus::Retired
            }
        }
        Ok(true)
    }

    async fn allow_verification_request(&self, peer_hash: &str) -> Result<bool, StoreError> {
        let mut state = self.state();
        state
            .verification_limits
            .retain(|_, (at, _)| at.elapsed() < Duration::from_secs(3600));
        let (_, count) = state
            .verification_limits
            .entry(peer_hash.into())
            .or_insert((Instant::now(), 0));
        if *count >= 30 {
            return Ok(false);
        }
        *count += 1;
        Ok(true)
    }

    async fn issue_verification(&self, email: &str, hash: &str) -> Result<bool, StoreError> {
        let mut state = self.state();
        let Some(user) = state.users.iter().find(|u| {
            u.pending_email.as_deref().or(u.email.as_deref()) == Some(email)
                && (u.pending_email.is_some() || u.email_verified_at.is_none())
        }) else {
            return Ok(false);
        };
        let id = user.id;
        state
            .verification
            .retain(|_, (_, _, at, _)| at.elapsed() < Duration::from_secs(3600));
        let recent: Vec<_> = state
            .verification
            .values()
            .filter(|(owner, address, _, _)| *owner == id || address == email)
            .collect();
        if recent.len() >= 5
            || recent
                .iter()
                .any(|(_, _, at, _)| at.elapsed() < Duration::from_secs(60))
        {
            return Ok(false);
        }
        for (owner, _, _, active) in state.verification.values_mut() {
            if *owner == id && *active == VerificationStatus::Staged {
                *active = VerificationStatus::Retired
            }
        }
        state.verification.insert(
            hash.into(),
            (id, email.into(), Instant::now(), VerificationStatus::Staged),
        );
        Ok(true)
    }

    async fn activate_verification(&self, hash: &str) -> Result<(), StoreError> {
        let mut state = self.state();
        let Some((id, email, at, VerificationStatus::Staged)) =
            state.verification.get(hash).cloned()
        else {
            return Ok(());
        };
        if at.elapsed() >= Duration::from_secs(900)
            || !state.users.iter().any(|u| {
                u.id == id
                    && u.pending_email.as_ref().or(u.email.as_ref()) == Some(&email)
                    && (u.pending_email.is_some() || u.email_verified_at.is_none())
            })
        {
            return Ok(());
        }
        for (key, (owner, _, _, status)) in &mut state.verification {
            if *owner == id {
                *status = if key == hash {
                    VerificationStatus::Active
                } else {
                    VerificationStatus::Retired
                };
            }
        }
        Ok(())
    }

    async fn consume_verification(&self, hash: &str) -> Result<bool, StoreError> {
        let mut state = self.state();
        let Some((id, email, time, VerificationStatus::Active)) =
            state.verification.get(hash).cloned()
        else {
            return Ok(false);
        };
        if time.elapsed() >= Duration::from_secs(900)
            || state
                .users
                .iter()
                .any(|u| u.id != id && u.email.as_ref() == Some(&email))
        {
            return Ok(false);
        }
        let Some(user) = state
            .users
            .iter_mut()
            .find(|u| u.id == id && u.pending_email.as_ref().or(u.email.as_ref()) == Some(&email))
        else {
            return Ok(false);
        };
        let address_changed = user.email.as_ref() != Some(&email);
        user.email = Some(email);
        user.pending_email = None;
        user.email_verified_at = Some(now_rfc3339());
        for (owner, _, _, status) in state.verification.values_mut() {
            if *owner == id {
                *status = VerificationStatus::Retired;
            }
        }
        for token in state.reset_tokens.values_mut() {
            if address_changed && token.user_id == id {
                token.used = true
            }
        }
        Ok(true)
    }

    async fn find_user_by_username(
        &self,
        username: &str,
    ) -> Result<Option<UserRecord>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .find(|user| user.username.eq_ignore_ascii_case(username))
            .cloned())
    }

    async fn find_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .find(|user| user.email.as_deref() == Some(email))
            .cloned())
    }

    async fn find_user_by_verification_email(
        &self,
        email: &str,
    ) -> Result<Option<UserRecord>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .find(|user| user.pending_email.as_deref().or(user.email.as_deref()) == Some(email))
            .cloned())
    }

    async fn find_user_by_id(&self, id: Uuid) -> Result<Option<UserRecord>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .find(|user| user.id == id)
            .cloned())
    }

    async fn find_profile(&self, id: Uuid) -> Result<Option<UserProfile>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .find(|user| user.id == id)
            .map(UserProfile::from))
    }

    async fn list_profiles(&self, limit: i64, offset: i64) -> Result<Vec<UserProfile>, StoreError> {
        Ok(self
            .state()
            .users
            .iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .map(UserProfile::from)
            .collect())
    }

    async fn update_user(
        &self,
        id: Uuid,
        update: UserUpdate,
    ) -> Result<Option<UserProfile>, StoreError> {
        let mut state = self.state();
        if let Some(username) = &update.username
            && state
                .users
                .iter()
                .any(|u| u.id != id && u.username.eq_ignore_ascii_case(username))
        {
            return Err(StoreError::UsernameTaken);
        }
        if let Some(email) = &update.email
            && state.users.iter().any(|u| {
                u.id != id
                    && (u.email.as_deref() == Some(email)
                        || u.pending_email.as_deref() == Some(email))
            })
        {
            return Err(StoreError::EmailTaken);
        }
        let password_changed = update.password_hash.is_some();
        let Some(user) = state.users.iter_mut().find(|user| user.id == id) else {
            return Ok(None);
        };
        if let Some(username) = update.username {
            user.username = username;
        }
        if let Some(password_hash) = update.password_hash {
            user.password_hash = password_hash;
        }
        if let Some(role) = update.role {
            user.role = role;
        }
        if let Some(picture_url) = update.picture_url {
            user.picture_url = picture_url;
        }
        if let Some(email) = update.email {
            user.pending_email = (user.email.as_ref() != Some(&email)).then_some(email);
        }
        let target = user.pending_email.clone().or_else(|| user.email.clone());
        let profile = UserProfile::from(&*user);
        for (owner, email, _, active) in state.verification.values_mut() {
            if *owner == id && Some(&*email) != target.as_ref() {
                *active = VerificationStatus::Retired;
            }
        }
        if password_changed {
            state.passwordless.remove(&id);
            for token in state.tokens.values_mut() {
                if token.user_id == id {
                    token.revoked = true;
                }
            }
        }
        Ok(Some(profile))
    }

    async fn mobile_tour(
        &self,
        user: Uuid,
        advance: Option<i16>,
    ) -> Result<Option<i16>, StoreError> {
        let mut state = self.state();
        if !state.users.iter().any(|entry| entry.id == user) {
            return Ok(None);
        }
        let step = state.mobile_tour.entry(user).or_default();
        if *step < 4
            && let Some(next) = advance
        {
            *step = (*step).max(next);
        }
        Ok(Some(*step))
    }

    async fn user_settings(&self, user_id: Uuid) -> Result<Option<UserSettings>, StoreError> {
        let state = self.state();
        if !state.users.iter().any(|user| user.id == user_id) {
            return Ok(None);
        }
        Ok(Some(
            state
                .settings
                .get(&user_id)
                .cloned()
                .unwrap_or_else(UserSettings::defaults),
        ))
    }

    async fn update_user_settings(
        &self,
        user_id: Uuid,
        update: UserSettingsUpdate,
    ) -> Result<Option<UserSettings>, StoreError> {
        let mut state = self.state();
        if !state.users.iter().any(|user| user.id == user_id) {
            return Ok(None);
        }
        let current = state
            .settings
            .get(&user_id)
            .cloned()
            .unwrap_or_else(UserSettings::defaults);
        // Même fusion qu'en base : seules les clés fournies changent.
        let mut overrides: BTreeMap<String, bool> = BTreeMap::new();
        for (category, prefs) in &current.notifications {
            overrides.insert(override_key(*category, Channel::Email), prefs.email);
            overrides.insert(override_key(*category, Channel::Push), prefs.push);
        }
        overrides.extend(update.overrides());
        let settings = UserSettings::from_overrides(
            update.language.unwrap_or(current.language),
            update.theme.unwrap_or(current.theme),
            &overrides,
        );
        state.settings.insert(user_id, settings.clone());
        Ok(Some(settings))
    }

    async fn register_push_token(
        &self,
        user_id: Uuid,
        token: &str,
        platform: Platform,
    ) -> Result<Option<PushToken>, StoreError> {
        let mut state = self.state();
        if !state.users.iter().any(|user| user.id == user_id) {
            return Ok(None);
        }
        let id = state
            .push_tokens
            .iter()
            .find(|t| t.token == token)
            .map_or_else(Uuid::new_v4, |t| t.id);
        state.push_tokens.retain(|t| t.token != token);
        let entry = PushToken {
            id,
            user_id,
            token: token.to_string(),
            platform,
        };
        state.push_tokens.push(entry.clone());
        let owned = state
            .push_tokens
            .iter()
            .filter(|t| t.user_id == user_id)
            .count();
        let excess = owned.saturating_sub(usize::try_from(MAX_PUSH_TOKENS).unwrap_or(0));
        let mut dropped = 0;
        state.push_tokens.retain(|t| {
            if t.user_id == user_id && dropped < excess {
                dropped += 1;
                false
            } else {
                true
            }
        });
        Ok(Some(entry))
    }

    async fn list_push_tokens(&self, user_id: Uuid) -> Result<Vec<PushToken>, StoreError> {
        Ok(self
            .state()
            .push_tokens
            .iter()
            .rev()
            .filter(|t| t.user_id == user_id)
            .cloned()
            .collect())
    }

    async fn revoke_push_token(&self, user_id: Uuid, token: &str) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.push_tokens.len();
        state
            .push_tokens
            .retain(|t| !(t.user_id == user_id && t.token == token));
        Ok(state.push_tokens.len() != before)
    }

    async fn remove_push_token(&self, token: &str) -> Result<(), StoreError> {
        self.state().push_tokens.retain(|t| t.token != token);
        Ok(())
    }

    async fn claim_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.users.iter().any(|user| user.id == user_id) {
            return Ok(false);
        }
        Ok(state
            .notification_log
            .insert((event_key.to_string(), user_id, channel)))
    }

    async fn release_notification(
        &self,
        event_key: &str,
        user_id: Uuid,
        channel: Channel,
    ) -> Result<(), StoreError> {
        self.state()
            .notification_log
            .remove(&(event_key.to_string(), user_id, channel));
        Ok(())
    }

    async fn delete_user(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if state.users.iter().any(|user| user.id == id) {
            state.hand_over_tournaments(id);
            state.roles.retain(|(_, r)| r.user_id != id);
        }
        let before = state.users.len();
        state.users.retain(|user| user.id != id);
        state.settings.remove(&id);
        state.mobile_tour.remove(&id);
        state.push_tokens.retain(|t| t.user_id != id);
        state.notification_log.retain(|(_, user, _)| *user != id);
        state.tokens.retain(|_, token| token.user_id != id);
        state.reset_tokens.retain(|_, token| token.user_id != id);
        state.forget_security(id);
        Ok(state.users.len() != before)
    }

    async fn insert_refresh_token(
        &self,
        user_id: Uuid,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<(), StoreError> {
        self.state().tokens.insert(
            token_hash.to_string(),
            RefreshToken {
                user_id,
                expires_at: Instant::now() + ttl,
                revoked: false,
            },
        );
        Ok(())
    }

    async fn rotate_refresh_token(
        &self,
        user_id: Uuid,
        old_hash: &str,
        new_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        match state.tokens.get_mut(old_hash) {
            Some(token)
                if token.user_id == user_id
                    && !token.revoked
                    && token.expires_at > Instant::now() =>
            {
                token.revoked = true;
            }
            _ => return Ok(false),
        }
        state.tokens.insert(
            new_hash.to_string(),
            RefreshToken {
                user_id,
                expires_at: Instant::now() + ttl,
                revoked: false,
            },
        );
        Ok(true)
    }

    async fn revoke_refresh_token(
        &self,
        user_id: Uuid,
        token_hash: &str,
    ) -> Result<(), StoreError> {
        if let Some(token) = self.state().tokens.get_mut(token_hash)
            && token.user_id == user_id
        {
            token.revoked = true;
        }
        Ok(())
    }

    async fn list_games(&self, limit: i64, offset: i64) -> Result<Vec<Game>, StoreError> {
        let mut games = self.state().games.clone();
        games.sort_by_key(|game| (game.name.to_lowercase(), game.id));
        Ok(games
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn tournament_team_roles(
        &self,
        user: Uuid,
        teams: &[Uuid],
    ) -> Result<Vec<(Uuid, TeamRole)>, StoreError> {
        let state = self.state();
        let membership: HashMap<_, _> = state
            .tournament_team_members
            .iter()
            .filter(|(_, member)| member.user_id == user)
            .map(|(team, member)| (*team, member.role))
            .collect();
        Ok(state
            .tournament_teams
            .iter()
            .filter(|team| teams.contains(&team.id))
            .filter_map(|team| {
                let role = if team.owner_id == user {
                    TeamRole::Owner
                } else {
                    match membership.get(&team.id)? {
                        TeamRole::Substitute => TeamRole::Substitute,
                        _ => TeamRole::Member,
                    }
                };
                Some((team.id, role))
            })
            .collect())
    }

    async fn registered_tournaments(&self, user: Uuid) -> Result<Vec<Uuid>, StoreError> {
        let state = self.state();
        let teams: HashSet<_> = state
            .tournament_teams
            .iter()
            .filter(|team| {
                team.owner_id == user
                    || state
                        .tournament_team_members
                        .iter()
                        .any(|(id, member)| *id == team.id && member.user_id == user)
            })
            .map(|team| team.id)
            .collect();
        let team_events: HashSet<_> = state
            .tournaments
            .iter()
            .filter(|t| t.participant_type == ParticipantType::Team)
            .map(|t| t.id)
            .collect();
        Ok(state
            .participants
            .iter()
            .filter(|p| {
                matches!(
                    p.status,
                    ParticipantStatus::Registered | ParticipantStatus::CheckedIn
                ) && (p.user_id == Some(user)
                    || (team_events.contains(&p.tournament_id)
                        && p.tournament_team_id.is_some_and(|id| teams.contains(&id))))
            })
            .map(|p| p.tournament_id)
            .collect())
    }

    async fn game_names(&self, ids: &[Uuid]) -> Result<Vec<(Uuid, String)>, StoreError> {
        Ok(self
            .state()
            .games
            .iter()
            .filter(|game| ids.contains(&game.id))
            .map(|game| (game.id, game.name.clone()))
            .collect())
    }

    async fn find_game(&self, id: Uuid) -> Result<Option<Game>, StoreError> {
        Ok(self.state().games.iter().find(|g| g.id == id).cloned())
    }

    async fn create_game(&self, input: GameInput) -> Result<Game, StoreError> {
        let mut state = self.state();
        if state
            .games
            .iter()
            .any(|g| g.name.to_lowercase() == input.name.to_lowercase())
        {
            return Err(StoreError::GameNameTaken);
        }
        let game = Game {
            id: Uuid::new_v4(),
            name: input.name,
            description: input.description,
            images: input.images,
        };
        state.games.push(game.clone());
        Ok(game)
    }

    async fn update_game(&self, id: Uuid, update: GameUpdate) -> Result<Option<Game>, StoreError> {
        let mut state = self.state();
        if let Some(name) = &update.name
            && state
                .games
                .iter()
                .any(|g| g.id != id && g.name.to_lowercase() == name.to_lowercase())
        {
            return Err(StoreError::GameNameTaken);
        }
        let Some(game) = state.games.iter_mut().find(|g| g.id == id) else {
            return Ok(None);
        };
        if let Some(name) = update.name {
            game.name = name;
        }
        if let Some(description) = update.description {
            game.description = description;
        }
        if let Some(images) = update.images {
            game.images = images;
        }
        Ok(Some(game.clone()))
    }

    async fn delete_game(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.games.len();
        state.games.retain(|g| g.id != id);
        state.stat_games.retain(|(_, game_id)| *game_id != id);
        let doomed: Vec<Uuid> = state
            .teams
            .iter()
            .filter(|t| t.game_id == id)
            .map(|t| t.id)
            .collect();
        for team_id in doomed {
            state.remove_team(team_id);
        }
        let tournaments: Vec<Uuid> = state
            .tournaments
            .iter()
            .filter(|t| t.game_id == id)
            .map(|t| t.id)
            .collect();
        for tournament_id in tournaments {
            state.remove_tournament(tournament_id);
        }
        Ok(state.games.len() != before)
    }

    async fn upsert_games(&self, games: Vec<GameInput>) -> Result<Vec<(Game, bool)>, StoreError> {
        let mut state = self.state();
        let mut result = Vec::with_capacity(games.len());
        for input in games {
            let existing = state
                .games
                .iter_mut()
                .find(|g| g.name.to_lowercase() == input.name.to_lowercase());
            match existing {
                Some(game) => {
                    game.name = input.name;
                    game.description = input.description;
                    if !game.images.iter().any(|url| url.starts_with("/pictures/")) {
                        game.images = input.images;
                    }
                    result.push((game.clone(), false));
                }
                None => {
                    let game = Game {
                        id: Uuid::new_v4(),
                        name: input.name,
                        description: input.description,
                        images: input.images,
                    };
                    state.games.push(game.clone());
                    result.push((game, true));
                }
            }
        }
        Ok(result)
    }

    async fn list_stats(&self, limit: i64, offset: i64) -> Result<Vec<Stat>, StoreError> {
        let mut stats = self.state().stats.clone();
        sort_stats(&mut stats);
        Ok(stats
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn find_stat(&self, id: Uuid) -> Result<Option<Stat>, StoreError> {
        Ok(self.state().stats.iter().find(|s| s.id == id).cloned())
    }

    async fn create_stat(&self, input: StatInput) -> Result<Stat, StoreError> {
        let mut state = self.state();
        if state.stats.iter().any(|s| s.key == input.key) {
            return Err(StoreError::StatKeyTaken);
        }
        let stat = Stat {
            id: Uuid::new_v4(),
            name: input.name,
            key: input.key,
            kind: input.kind,
            scope: input.scope,
            options: Vec::new(),
        };
        state.stats.push(stat.clone());
        Ok(stat)
    }

    async fn update_stat(&self, id: Uuid, update: StatUpdate) -> Result<Option<Stat>, StoreError> {
        let mut state = self.state();
        if let Some(key) = &update.key
            && state.stats.iter().any(|s| s.id != id && s.key == *key)
        {
            return Err(StoreError::StatKeyTaken);
        }
        let Some(stat) = state.stats.iter_mut().find(|s| s.id == id) else {
            return Ok(None);
        };
        if let Some(name) = update.name {
            stat.name = name;
        }
        if let Some(key) = update.key {
            stat.key = key;
        }
        if let Some(kind) = update.kind {
            stat.kind = kind;
        }
        if let Some(scope) = update.scope {
            stat.scope = scope;
        }
        Ok(Some(stat.clone()))
    }

    async fn delete_stat(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.stats.iter().any(|s| s.id == id) {
            return Ok(false);
        }
        if state.locked_stats.contains(&id) || state.stat_locked(id, None) {
            return Err(StoreError::StatInUse);
        }
        state.stats.retain(|s| s.id != id);
        state.stat_games.retain(|(stat_id, _)| *stat_id != id);
        state.prune_options();
        Ok(true)
    }

    async fn list_game_stats(&self, game_id: Uuid) -> Result<Option<Vec<Stat>>, StoreError> {
        let state = self.state();
        if !state.games.iter().any(|g| g.id == game_id) {
            return Ok(None);
        }
        let mut stats: Vec<Stat> = state
            .stats
            .iter()
            .filter(|s| state.stat_games.contains(&(s.id, game_id)))
            .cloned()
            .collect();
        for stat in &mut stats {
            stat.options = state
                .stat_options
                .get(&(stat.id, game_id))
                .cloned()
                .unwrap_or_default();
        }
        sort_stats(&mut stats);
        Ok(Some(stats))
    }

    async fn link_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.games.iter().any(|g| g.id == game_id)
            || !state.stats.iter().any(|s| s.id == stat_id)
        {
            return Ok(false);
        }
        state.stat_games.insert((stat_id, game_id));
        Ok(true)
    }

    async fn upsert_stats(&self, stats: Vec<StatInput>) -> Result<Vec<(Stat, bool)>, StoreError> {
        let mut state = self.state();
        if let Some(input) = stats.iter().find(|input| {
            state
                .stats
                .iter()
                .any(|s| s.key == input.key && s.kind.is_numeric() != input.kind.is_numeric())
        }) {
            return Err(StoreError::StatKindChanged(input.key.clone()));
        }
        Ok(stats
            .into_iter()
            .map(|input| state.upsert_stat(input))
            .collect())
    }

    async fn set_game_stats(&self, game_id: Uuid, stat_ids: Vec<Uuid>) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.games.iter().any(|g| g.id == game_id)
            || !stat_ids
                .iter()
                .all(|id| state.stats.iter().any(|s| s.id == *id))
        {
            return Ok(false);
        }
        if state.stat_games.iter().any(|(stat, game)| {
            *game == game_id && !stat_ids.contains(stat) && state.stat_locked(*stat, Some(game_id))
        }) {
            return Err(StoreError::StatInUse);
        }
        state.stat_games.retain(|(_, game)| *game != game_id);
        state
            .stat_games
            .extend(stat_ids.into_iter().map(|stat_id| (stat_id, game_id)));
        state.prune_options();
        Ok(true)
    }

    async fn set_stat_games(&self, stat_id: Uuid, game_ids: Vec<Uuid>) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.stats.iter().any(|s| s.id == stat_id)
            || !game_ids
                .iter()
                .all(|id| state.games.iter().any(|g| g.id == *id))
        {
            return Ok(false);
        }
        if state.stat_games.iter().any(|(stat, game)| {
            *stat == stat_id && !game_ids.contains(game) && state.stat_locked(stat_id, Some(*game))
        }) {
            return Err(StoreError::StatInUse);
        }
        state.stat_games.retain(|(stat, _)| *stat != stat_id);
        state
            .stat_games
            .extend(game_ids.into_iter().map(|game_id| (stat_id, game_id)));
        state.prune_options();
        Ok(true)
    }

    async fn set_stat_options(
        &self,
        game_id: Uuid,
        stat_id: Uuid,
        options: Vec<StatOption>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let selectable = state
            .stats
            .iter()
            .any(|s| s.id == stat_id && s.kind == StatType::Select);
        if !selectable || !state.stat_games.contains(&(stat_id, game_id)) {
            return Ok(false);
        }
        state.stat_options.insert((stat_id, game_id), options);
        Ok(true)
    }

    async fn unlink_stat(&self, game_id: Uuid, stat_id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if state.stat_locked(stat_id, Some(game_id)) {
            return Err(StoreError::StatInUse);
        }
        let removed = state.stat_games.remove(&(stat_id, game_id));
        state.prune_options();
        Ok(removed)
    }

    async fn list_teams_for_member(
        &self,
        member: Option<Uuid>,
        game_id: Option<Uuid>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Team>, StoreError> {
        let state = self.state();
        let mut teams: Vec<Team> = state
            .teams
            .iter()
            .filter(|t| game_id.is_none_or(|game| t.game_id == game))
            .filter(|t| {
                member.is_none_or(|user| {
                    t.owner_id == user
                        || state.team_members.iter().any(|(team, entry)| {
                            *team == t.id && entry.user_id == user && entry.left_at.is_none()
                        })
                })
            })
            .cloned()
            .collect();
        teams.sort_by_key(|t| (t.name.to_lowercase(), t.id));
        Ok(teams
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn find_team(&self, id: Uuid) -> Result<Option<Team>, StoreError> {
        Ok(self.state().teams.iter().find(|t| t.id == id).cloned())
    }

    async fn create_team(&self, input: TeamInput) -> Result<Team, StoreError> {
        let mut state = self.state();
        if state.team_name_taken(input.game_id, &input.name, None) {
            return Err(StoreError::TeamNameTaken);
        }
        let now = now_rfc3339();
        let team = Team {
            id: Uuid::new_v4(),
            game_id: input.game_id,
            name: input.name,
            tag: input.tag,
            picture_url: input.picture_url,
            owner_id: input.owner_id,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        state.team_members.push((
            team.id,
            TeamMember {
                user_id: team.owner_id,
                role: TeamRole::Owner,
                joined_at: now,
                left_at: None,
            },
        ));
        state.teams.push(team.clone());
        Ok(team)
    }

    async fn update_team(&self, id: Uuid, update: TeamUpdate) -> Result<Option<Team>, StoreError> {
        let mut state = self.state();
        let Some(game_id) = state.teams.iter().find(|t| t.id == id).map(|t| t.game_id) else {
            return Ok(None);
        };
        if let Some(name) = &update.name
            && state.team_name_taken(game_id, name, Some(id))
        {
            return Err(StoreError::TeamNameTaken);
        }
        let Some(team) = state.teams.iter_mut().find(|t| t.id == id) else {
            return Ok(None);
        };
        if let Some(name) = update.name {
            team.name = name;
        }
        if let Some(tag) = update.tag {
            team.tag = tag;
        }
        if let Some(picture_url) = update.picture_url {
            team.picture_url = picture_url;
        }
        team.updated_at = now_rfc3339();
        Ok(Some(team.clone()))
    }

    async fn delete_team(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.teams.iter().any(|t| t.id == id) {
            return Ok(false);
        }
        state.remove_team(id);
        Ok(true)
    }

    async fn list_team_members(
        &self,
        team_id: Uuid,
    ) -> Result<Option<Vec<TeamMember>>, StoreError> {
        let state = self.state();
        if !state.teams.iter().any(|t| t.id == team_id) {
            return Ok(None);
        }
        let mut members: Vec<TeamMember> = state
            .team_members
            .iter()
            .filter(|(team, _)| *team == team_id)
            .map(|(_, member)| member.clone())
            .collect();
        members.sort_by_key(|m| (m.joined_at.clone(), m.user_id));
        Ok(Some(members))
    }

    async fn add_team_member(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError> {
        let mut state = self.state();
        if !state.teams.iter().any(|t| t.id == team_id)
            || !state.users.iter().any(|u| u.id == user_id)
        {
            return Ok(None);
        }
        if state.active_team_member(team_id, user_id).is_some() {
            return Err(StoreError::AlreadyTeamMember);
        }
        let member = TeamMember {
            user_id,
            role,
            joined_at: now_rfc3339(),
            left_at: None,
        };
        state.team_members.push((team_id, member.clone()));
        Ok(Some(member))
    }

    async fn set_team_member_role(
        &self,
        team_id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TeamMember>, StoreError> {
        let mut state = self.state();
        Ok(state.active_team_member(team_id, user_id).map(|member| {
            member.role = role;
            member.clone()
        }))
    }

    async fn remove_team_member(&self, team_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        Ok(state
            .active_team_member(team_id, user_id)
            .map(|member| member.left_at = Some(now_rfc3339()))
            .is_some())
    }

    async fn import_teams(&self, teams: Vec<TeamImport>) -> Result<Vec<(Team, bool)>, StoreError> {
        let mut state = self.state();
        let mut result = Vec::with_capacity(teams.len());
        for input in teams {
            let now = now_rfc3339();
            let existing = state.teams.iter_mut().find(|t| {
                t.game_id == input.game_id && t.name.to_lowercase() == input.name.to_lowercase()
            });
            let (team, created) = match existing {
                Some(team) => {
                    team.name = input.name;
                    team.tag = input.tag;
                    if !team
                        .picture_url
                        .as_deref()
                        .is_some_and(|url| url.starts_with("/pictures/"))
                    {
                        team.picture_url = input.picture_url;
                    }
                    team.owner_id = input.owner_id;
                    team.updated_at = now.clone();
                    (team.clone(), false)
                }
                None => {
                    let team = Team {
                        id: Uuid::new_v4(),
                        game_id: input.game_id,
                        name: input.name,
                        tag: input.tag,
                        picture_url: input.picture_url,
                        owner_id: input.owner_id,
                        created_at: now.clone(),
                        updated_at: now.clone(),
                    };
                    state.teams.push(team.clone());
                    (team, true)
                }
            };
            state.team_members.retain(|(id, _)| *id != team.id);
            state
                .team_members
                .extend(input.members.into_iter().map(|member| {
                    (
                        team.id,
                        TeamMember {
                            user_id: member.user_id,
                            role: member.role,
                            joined_at: member.joined_at.unwrap_or_else(|| now.clone()),
                            left_at: member.left_at,
                        },
                    )
                }));
            result.push((team, created));
        }
        Ok(result)
    }

    async fn list_tournament_teams(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<TournamentTeam>, StoreError> {
        let mut teams: Vec<TournamentTeam> = self
            .state()
            .tournament_teams
            .iter()
            .filter(|t| t.tournament_id == tournament_id)
            .cloned()
            .collect();
        teams.sort_by_key(|t| (t.name.to_lowercase(), t.id));
        Ok(teams
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn find_tournament_team(&self, id: Uuid) -> Result<Option<TournamentTeam>, StoreError> {
        Ok(self
            .state()
            .tournament_teams
            .iter()
            .find(|t| t.id == id)
            .cloned())
    }

    async fn create_tournament_team(
        &self,
        input: TournamentTeamInput,
    ) -> Result<TournamentTeam, StoreError> {
        let mut state = self.state();
        if let Some(team_id) = input.team_id
            && state
                .tournament_teams
                .iter()
                .any(|t| t.tournament_id == input.tournament_id && t.team_id == Some(team_id))
        {
            return Err(StoreError::TeamAlreadyRegistered);
        }
        if input
            .members
            .iter()
            .any(|(user_id, _)| state.player_registered(input.tournament_id, *user_id))
        {
            return Err(StoreError::PlayerAlreadyRegistered);
        }
        let mut team = TournamentTeam {
            id: Uuid::new_v4(),
            tournament_id: input.tournament_id,
            team_id: input.team_id,
            name: input.name,
            tag: input.tag,
            picture_url: input.picture_url,
            owner_id: input.owner_id,
            created_at: now_rfc3339(),
        };
        if let Some(id) = team.team_id
            && team
                .picture_url
                .as_deref()
                .is_some_and(|url| url.starts_with("/pictures/teams/"))
        {
            let source = super::PictureKey {
                kind: super::PictureKind::Teams,
                id,
                slot: 0,
            };
            let target = super::PictureKey {
                kind: super::PictureKind::TournamentTeams,
                id: team.id,
                slot: 0,
            };
            team.picture_url = state.pictures.get(&source).cloned().map(|bytes| {
                state.pictures.insert(target, bytes);
                target.path()
            });
        }
        state.tournament_team_members.extend(
            input
                .members
                .into_iter()
                .map(|(user_id, role)| (team.id, TournamentTeamMember { user_id, role })),
        );
        state.tournament_teams.push(team.clone());
        Ok(team)
    }

    async fn update_tournament_team(
        &self,
        id: Uuid,
        update: TeamUpdate,
    ) -> Result<Option<TournamentTeam>, StoreError> {
        let mut state = self.state();
        let Some(team) = state.tournament_teams.iter_mut().find(|t| t.id == id) else {
            return Ok(None);
        };
        if let Some(name) = update.name {
            team.name = name;
        }
        if let Some(tag) = update.tag {
            team.tag = tag;
        }
        if let Some(picture_url) = update.picture_url {
            team.picture_url = picture_url;
        }
        Ok(Some(team.clone()))
    }

    async fn delete_tournament_team(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.tournament_teams.len();
        state.tournament_teams.retain(|t| t.id != id);
        state
            .tournament_team_members
            .retain(|(team, _)| *team != id);
        Ok(state.tournament_teams.len() != before)
    }

    async fn list_tournament_team_members(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentTeamMember>>, StoreError> {
        let state = self.state();
        if !state.tournament_teams.iter().any(|t| t.id == id) {
            return Ok(None);
        }
        let mut members: Vec<TournamentTeamMember> = state
            .tournament_team_members
            .iter()
            .filter(|(team, _)| *team == id)
            .map(|(_, member)| member.clone())
            .collect();
        members.sort_by_key(|m| m.user_id);
        Ok(Some(members))
    }

    async fn add_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError> {
        let mut state = self.state();
        let Some(tournament_id) = state
            .tournament_teams
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.tournament_id)
        else {
            return Ok(None);
        };
        if !state.users.iter().any(|u| u.id == user_id) {
            return Ok(None);
        }
        if state.player_registered(tournament_id, user_id) {
            return Err(StoreError::PlayerAlreadyRegistered);
        }
        state.roster_room(id, user_id, role)?;
        let member = TournamentTeamMember { user_id, role };
        state.tournament_team_members.push((id, member.clone()));
        Ok(Some(member))
    }

    async fn set_tournament_team_member_role(
        &self,
        id: Uuid,
        user_id: Uuid,
        role: TeamRole,
    ) -> Result<Option<TournamentTeamMember>, StoreError> {
        let mut state = self.state();
        if !state.tournament_teams.iter().any(|t| t.id == id) {
            return Ok(None);
        }
        state.roster_room(id, user_id, role)?;
        Ok(state
            .tournament_team_members
            .iter_mut()
            .find(|(team, member)| *team == id && member.user_id == user_id)
            .map(|(_, member)| {
                member.role = role;
                member.clone()
            }))
    }

    async fn remove_tournament_team_member(
        &self,
        id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.tournament_team_members.len();
        state
            .tournament_team_members
            .retain(|(team, member)| !(*team == id && member.user_id == user_id));
        Ok(state.tournament_team_members.len() != before)
    }

    async fn list_tournaments(
        &self,
        game_id: Option<Uuid>,
        status: Option<TournamentStatus>,
        templates: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Tournament>, StoreError> {
        let mut tournaments: Vec<Tournament> = self
            .state()
            .tournaments
            .iter()
            .filter(|t| t.is_template == templates)
            .filter(|t| game_id.is_none_or(|id| t.game_id == id))
            .cloned()
            .collect();
        for tournament in &mut tournaments {
            if let Some(summary) = self.imports.summary(tournament.id).await {
                summary.apply(tournament);
            }
        }
        tournaments.retain(|t| status.is_none_or(|status| t.status == status));
        tournaments.sort_by_key(|t| (t.start_date.clone(), t.id));
        Ok(tournaments
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn find_tournament(&self, id: Uuid) -> Result<Option<Tournament>, StoreError> {
        let found = self
            .state()
            .tournaments
            .iter()
            .find(|t| t.id == id)
            .cloned();
        let Some(mut tournament) = found else {
            return Ok(None);
        };
        if let Some(summary) = self.imports.summary(id).await {
            summary.apply(&mut tournament);
        }
        Ok(Some(tournament))
    }

    async fn create_tournament(&self, input: TournamentInput) -> Result<Tournament, StoreError> {
        let mut state = self.state();
        if state.tournament_name_taken(input.game_id, &input.name, None) {
            return Err(StoreError::TournamentNameTaken);
        }
        let now = now_rfc3339();
        let tournament = Tournament {
            picture_url: None,
            id: Uuid::new_v4(),
            game_id: input.game_id,
            name: input.name,
            description: input.description,
            start_date: input.start_date,
            end_date: input.end_date,
            registration_open_at: input.registration_open_at,
            registration_close_at: input.registration_close_at,
            participant_type: input.participant_type,
            max_participants: input.max_participants,
            team_scoring_mode: input.team_scoring_mode,
            team_scoring_n: input.team_scoring_n,
            settings: input.settings,
            status: TournamentStatus::Draft,
            owner_id: input.owner_id,
            is_template: input.is_template,
            check_in_settled_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        state.tournaments.push(tournament.clone());
        Ok(tournament)
    }

    async fn update_tournament(
        &self,
        id: Uuid,
        update: TournamentUpdate,
    ) -> Result<Option<Tournament>, StoreError> {
        let mut state = self.state();
        let Some(game_id) = state
            .tournaments
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.game_id)
        else {
            return Ok(None);
        };
        if let Some(name) = &update.name
            && state.tournament_name_taken(game_id, name, Some(id))
        {
            return Err(StoreError::TournamentNameTaken);
        }
        let Some(t) = state.tournaments.iter_mut().find(|t| t.id == id) else {
            return Ok(None);
        };
        if let Some(name) = update.name {
            t.name = name;
        }
        if let Some(description) = update.description {
            t.description = description;
        }
        if let Some(start_date) = update.start_date {
            t.start_date = start_date;
        }
        if let Some(end_date) = update.end_date {
            t.end_date = end_date;
        }
        if let Some(open) = update.registration_open_at {
            t.registration_open_at = open;
        }
        if let Some(close) = update.registration_close_at {
            t.registration_close_at = close;
        }
        update.settings.apply(&mut t.settings);
        if let Some(max) = update.max_participants {
            t.max_participants = max;
        }
        if let Some(mode) = update.team_scoring_mode {
            t.team_scoring_mode = mode;
        }
        if let Some(n) = update.team_scoring_n {
            t.team_scoring_n = n;
        }
        t.updated_at = now_rfc3339();
        Ok(Some(t.clone()))
    }

    async fn set_tournament_status(
        &self,
        id: Uuid,
        status: TournamentStatus,
    ) -> Result<Option<Tournament>, StoreError> {
        let mut state = self.state();
        Ok(state.tournaments.iter_mut().find(|t| t.id == id).map(|t| {
            t.status = status;
            t.updated_at = now_rfc3339();
            t.clone()
        }))
    }

    async fn delete_tournament(&self, id: Uuid) -> Result<bool, StoreError> {
        self.imports.forget(id).await;
        let mut state = self.state();
        let before = state.tournaments.len();
        state.remove_tournament(id);
        Ok(state.tournaments.len() != before)
    }

    async fn list_scoring_rules(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<ScoringRule>, StoreError> {
        let state = self.state();
        let mut rules: Vec<ScoringRule> = state
            .scoring_rules
            .iter()
            .filter(|r| r.tournament_id == tournament_id)
            .cloned()
            .collect();
        rules.sort_by_key(|r| {
            let key = state
                .stats
                .iter()
                .find(|s| s.id == r.stat_id)
                .map(|s| s.key.clone());
            (key, r.id)
        });
        Ok(rules)
    }

    async fn find_scoring_rule(&self, id: Uuid) -> Result<Option<ScoringRule>, StoreError> {
        Ok(self
            .state()
            .scoring_rules
            .iter()
            .find(|r| r.id == id)
            .cloned())
    }

    async fn create_scoring_rule(
        &self,
        input: ScoringRuleInput,
    ) -> Result<Option<ScoringRule>, StoreError> {
        let mut state = self.state();
        let Some(game_id) = state
            .tournaments
            .iter()
            .find(|t| t.id == input.tournament_id)
            .map(|t| t.game_id)
        else {
            return Ok(None);
        };
        if !state.stat_games.contains(&(input.stat_id, game_id)) {
            return Ok(None);
        }
        if state
            .scoring_rules
            .iter()
            .any(|r| r.tournament_id == input.tournament_id && r.stat_id == input.stat_id)
        {
            return Err(StoreError::ScoringRuleTaken);
        }
        let rule = ScoringRule {
            id: Uuid::new_v4(),
            tournament_id: input.tournament_id,
            stat_id: input.stat_id,
            mode: input.definition.mode,
            coefficient: input.definition.coefficient,
            points_table: input.definition.points_table,
        };
        state.scoring_rules.push(rule.clone());
        Ok(Some(rule))
    }

    async fn replace_scoring_rule(
        &self,
        id: Uuid,
        definition: ScoringRuleDefinition,
    ) -> Result<Option<ScoringRule>, StoreError> {
        let mut state = self.state();
        Ok(state
            .scoring_rules
            .iter_mut()
            .find(|r| r.id == id)
            .map(|r| {
                r.mode = definition.mode;
                r.coefficient = definition.coefficient;
                r.points_table = definition.points_table;
                r.clone()
            }))
    }

    async fn delete_scoring_rule(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.scoring_rules.len();
        state.scoring_rules.retain(|r| r.id != id);
        Ok(state.scoring_rules.len() != before)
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
        let mut participants: Vec<TournamentParticipant> = self
            .state()
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .cloned()
            .collect();
        participants.sort_by_key(|p| (p.registered_at.clone(), p.id));
        Ok(participants
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(0))
            .take(usize::try_from(limit).unwrap_or(0))
            .collect())
    }

    async fn find_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.participant(id)) {
            return Ok(Some(found));
        }
        Ok(self
            .state()
            .participants
            .iter()
            .find(|p| p.id == id)
            .cloned())
    }

    async fn add_participant(
        &self,
        input: ParticipantInput,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut state = self.state();
        let Some((max, policy, waiting_list)) = state
            .tournaments
            .iter()
            .find(|t| t.id == input.tournament_id)
            .map(|t| {
                (
                    t.max_participants,
                    t.settings.registration_policy,
                    t.settings.waiting_list_enabled,
                )
            })
        else {
            return Ok(None);
        };
        let in_tournament = |p: &&TournamentParticipant| p.tournament_id == input.tournament_id;
        let duplicate =
            state
                .participants
                .iter()
                .filter(in_tournament)
                .any(|p| match input.user_id {
                    Some(user_id) => p.user_id == Some(user_id),
                    None => p.user_id.is_none() && p.tournament_team_id == input.tournament_team_id,
                });
        if duplicate {
            return Err(StoreError::AlreadyParticipant);
        }
        let status = if policy == RegistrationPolicy::ApprovalRequired {
            ParticipantStatus::Pending
        } else if state.seats_used(input.tournament_id) >= i64::from(max) {
            if waiting_list {
                ParticipantStatus::Waitlisted
            } else {
                return Err(StoreError::TournamentFull);
            }
        } else {
            ParticipantStatus::Registered
        };
        let participant = TournamentParticipant {
            id: Uuid::new_v4(),
            tournament_id: input.tournament_id,
            user_id: input.user_id,
            tournament_team_id: input.tournament_team_id,
            status,
            registered_at: now_rfc3339(),
            responses: input.responses,
            external_id: None,
            display_name: None,
        };
        state.participants.push(participant.clone());
        Ok(Some(participant))
    }

    async fn set_participant_status(
        &self,
        id: Uuid,
        status: ParticipantStatus,
    ) -> Result<Option<ParticipantChange>, StoreError> {
        let mut state = self.state();
        let Some(found) = state.participants.iter().find(|p| p.id == id).cloned() else {
            return Ok(None);
        };
        let (max, promotes) = state.seat_policy(found.tournament_id);
        if status.holds_a_seat()
            && !found.status.holds_a_seat()
            && state.seats_used(found.tournament_id) >= max
        {
            return Err(StoreError::TournamentFull);
        }
        let Some(participant) = state.participants.iter_mut().find(|p| p.id == id).map(|p| {
            p.status = status;
            p.clone()
        }) else {
            return Ok(None);
        };
        let promoted = if promotes && found.status.holds_a_seat() && !status.holds_a_seat() {
            state.promote(found.tournament_id)
        } else {
            Vec::new()
        };
        Ok(Some(ParticipantChange {
            participant,
            promoted,
        }))
    }

    async fn delete_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<Vec<TournamentParticipant>>, StoreError> {
        let mut state = self.state();
        let Some(found) = state.participants.iter().find(|p| p.id == id).cloned() else {
            return Ok(None);
        };
        state.participants.retain(|p| p.id != id);
        state.step_participants.retain(|p| p.participant_id != id);
        state.match_participants.retain(|p| p.participant_id != id);
        let (_, promotes) = state.seat_policy(found.tournament_id);
        Ok(Some(if promotes && found.status.holds_a_seat() {
            state.promote(found.tournament_id)
        } else {
            Vec::new()
        }))
    }

    async fn list_named_participants(
        &self,
        tournament_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<NamedParticipant>, StoreError> {
        let state = self.state();
        let mut active: Vec<&TournamentParticipant> = state
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .filter(|p| {
                matches!(
                    p.status,
                    ParticipantStatus::Registered | ParticipantStatus::CheckedIn
                )
            })
            .collect();
        active.sort_by(|a, b| (&a.registered_at, a.id).cmp(&(&b.registered_at, b.id)));
        Ok(active
            .into_iter()
            .skip(usize::try_from(offset).unwrap_or(usize::MAX))
            .take(usize::try_from(limit).unwrap_or(0))
            .map(|p| NamedParticipant {
                participant: p.clone(),
                username: p.user_id.and_then(|user_id| {
                    state
                        .users
                        .iter()
                        .find(|u| u.id == user_id)
                        .map(|u| u.username.clone())
                }),
                team_name: p.tournament_team_id.and_then(|team_id| {
                    state
                        .tournament_teams
                        .iter()
                        .find(|t| t.id == team_id)
                        .map(|t| t.name.clone())
                }),
            })
            .collect())
    }

    async fn approve_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut state = self.state();
        let Some(found) = state.participants.iter().find(|p| p.id == id).cloned() else {
            return Ok(None);
        };
        if found.status != ParticipantStatus::Pending {
            return Err(StoreError::ParticipantState);
        }
        let (max, waiting_list) = state
            .tournaments
            .iter()
            .find(|t| t.id == found.tournament_id)
            .map(|t| (t.max_participants, t.settings.waiting_list_enabled))
            .unwrap_or((0, false));
        let status = if state.seats_used(found.tournament_id) < i64::from(max) {
            ParticipantStatus::Registered
        } else if waiting_list {
            ParticipantStatus::Waitlisted
        } else {
            return Err(StoreError::TournamentFull);
        };
        Ok(state.participants.iter_mut().find(|p| p.id == id).map(|p| {
            p.status = status;
            p.clone()
        }))
    }

    async fn reject_participant(
        &self,
        id: Uuid,
    ) -> Result<Option<TournamentParticipant>, StoreError> {
        let mut state = self.state();
        let Some(p) = state.participants.iter_mut().find(|p| p.id == id) else {
            return Ok(None);
        };
        if !matches!(
            p.status,
            ParticipantStatus::Pending | ParticipantStatus::Waitlisted
        ) {
            return Err(StoreError::ParticipantState);
        }
        p.status = ParticipantStatus::Rejected;
        Ok(Some(p.clone()))
    }

    async fn promote_waitlist(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentParticipant>, StoreError> {
        Ok(self.state().promote(tournament_id))
    }

    async fn settle_check_in(
        &self,
        tournament_id: Uuid,
    ) -> Result<Option<CheckInSettlement>, StoreError> {
        let mut state = self.state();
        match state.tournaments.iter_mut().find(|t| t.id == tournament_id) {
            Some(t) if t.check_in_settled_at.is_none() => {
                t.check_in_settled_at = Some(now_rfc3339());
            }
            _ => return Ok(None),
        }
        let mut absent = Vec::new();
        for p in state
            .participants
            .iter_mut()
            .filter(|p| p.tournament_id == tournament_id)
            .filter(|p| p.status == ParticipantStatus::Registered)
        {
            p.status = ParticipantStatus::Absent;
            absent.push(p.clone());
        }
        let promoted = state.promote(tournament_id);
        Ok(Some(CheckInSettlement { absent, promoted }))
    }

    async fn find_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<Option<TournamentRole>, StoreError> {
        Ok(self
            .state()
            .roles
            .iter()
            .find(|(t, r)| *t == tournament_id && r.user_id == user_id)
            .map(|(_, r)| r.role))
    }

    async fn list_tournament_roles(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<RoleAssignment>, StoreError> {
        let mut roles: Vec<RoleAssignment> = self
            .state()
            .roles
            .iter()
            .filter(|(t, _)| *t == tournament_id)
            .map(|(_, r)| r.clone())
            .collect();
        roles.sort_by_key(|r| (r.granted_at.clone(), r.user_id));
        Ok(roles)
    }

    async fn assign_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        role: TournamentRole,
        actor: Uuid,
    ) -> Result<Option<RoleAssignment>, StoreError> {
        let mut state = self.state();
        if !state.tournaments.iter().any(|t| t.id == tournament_id)
            || !state.users.iter().any(|u| u.id == user_id)
        {
            return Ok(None);
        }
        state
            .roles
            .retain(|(t, r)| !(*t == tournament_id && r.user_id == user_id));
        let assignment = RoleAssignment {
            user_id,
            role,
            granted_by: Some(actor),
            granted_at: now_rfc3339(),
        };
        state.roles.push((tournament_id, assignment.clone()));
        state.audit(
            tournament_id,
            actor,
            RoleAuditAction::Assign,
            user_id,
            Some(role),
        );
        Ok(Some(assignment))
    }

    async fn revoke_tournament_role(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let Some(role) = state
            .roles
            .iter()
            .find(|(t, r)| *t == tournament_id && r.user_id == user_id)
            .map(|(_, r)| r.role)
        else {
            return Ok(false);
        };
        state
            .roles
            .retain(|(t, r)| !(*t == tournament_id && r.user_id == user_id));
        state.audit(
            tournament_id,
            actor,
            RoleAuditAction::Revoke,
            user_id,
            Some(role),
        );
        Ok(true)
    }

    async fn transfer_tournament_ownership(
        &self,
        tournament_id: Uuid,
        expected_owner: Option<Uuid>,
        new_owner: Uuid,
        actor: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.users.iter().any(|u| u.id == new_owner) {
            return Ok(false);
        }
        let Some(t) = state.tournaments.iter_mut().find(|t| t.id == tournament_id) else {
            return Ok(false);
        };
        if t.owner_id != expected_owner {
            return Ok(false);
        }
        t.owner_id = Some(new_owner);
        state
            .roles
            .retain(|(t, r)| !(*t == tournament_id && r.user_id == new_owner));
        if let Some(previous) = expected_owner {
            state
                .roles
                .retain(|(t, r)| !(*t == tournament_id && r.user_id == previous));
            state.roles.push((
                tournament_id,
                RoleAssignment {
                    user_id: previous,
                    role: TournamentRole::Admin,
                    granted_by: Some(actor),
                    granted_at: now_rfc3339(),
                },
            ));
        }
        state.audit(
            tournament_id,
            actor,
            RoleAuditAction::Transfer,
            new_owner,
            None,
        );
        Ok(true)
    }

    async fn list_role_audit(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<RoleAuditEntry>, StoreError> {
        Ok(self
            .state()
            .role_audit
            .iter()
            .filter(|(t, _)| *t == tournament_id)
            .map(|(_, entry)| entry.clone())
            .collect())
    }

    async fn list_tournament_invitations(
        &self,
        tournament_id: Uuid,
    ) -> Result<Vec<TournamentInvitation>, StoreError> {
        Ok(self
            .state()
            .tournament_invitations
            .iter()
            .filter(|(t, _)| *t == tournament_id)
            .map(|(_, i)| i.clone())
            .collect())
    }

    async fn add_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
        invited_by: Uuid,
    ) -> Result<Option<TournamentInvitation>, StoreError> {
        let mut state = self.state();
        if !state.tournaments.iter().any(|t| t.id == tournament_id)
            || !state.users.iter().any(|u| u.id == user_id)
        {
            return Ok(None);
        }
        if let Some((_, existing)) = state
            .tournament_invitations
            .iter()
            .find(|(t, i)| *t == tournament_id && i.user_id == user_id)
        {
            return Ok(Some(existing.clone()));
        }
        let invitation = TournamentInvitation {
            user_id,
            invited_by: Some(invited_by),
            invited_at: now_rfc3339(),
        };
        state
            .tournament_invitations
            .push((tournament_id, invitation.clone()));
        Ok(Some(invitation))
    }

    async fn remove_invitation(
        &self,
        tournament_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.tournament_invitations.len();
        state
            .tournament_invitations
            .retain(|(t, i)| !(*t == tournament_id && i.user_id == user_id));
        Ok(state.tournament_invitations.len() != before)
    }

    async fn has_invitation(&self, tournament_id: Uuid, user_id: Uuid) -> Result<bool, StoreError> {
        Ok(self
            .state()
            .tournament_invitations
            .iter()
            .any(|(t, i)| *t == tournament_id && i.user_id == user_id))
    }

    async fn participant_points(
        &self,
        tournament_id: Uuid,
    ) -> Result<HashMap<Uuid, f64>, StoreError> {
        if let Some(model) = self.imports.tournament(tournament_id).await {
            return Ok(model.points());
        }
        let state = self.state();
        let mut points: HashMap<Uuid, f64> = state
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .filter_map(|p| state.points.get(&p.id).map(|points| (p.id, *points)))
            .collect();
        for step in state
            .steps
            .iter()
            .filter(|s| s.tournament_id == tournament_id)
        {
            for member in state
                .step_participants
                .iter()
                .filter(|p| p.step_id == step.id)
            {
                *points.entry(member.participant_id).or_default() += member.points;
            }
        }
        Ok(points)
    }

    async fn list_steps(&self, tournament_id: Uuid) -> Result<Vec<Step>, StoreError> {
        if let Some(model) = self.imports.tournament(tournament_id).await {
            return Ok(model.steps);
        }
        let mut steps: Vec<Step> = self
            .state()
            .steps
            .iter()
            .filter(|s| s.tournament_id == tournament_id)
            .cloned()
            .collect();
        steps.sort_by_key(|s| s.position);
        Ok(steps)
    }

    async fn find_step(&self, id: Uuid) -> Result<Option<Step>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.step(id)) {
            return Ok(Some(found));
        }
        Ok(self.state().steps.iter().find(|s| s.id == id).cloned())
    }

    async fn create_step(&self, input: StepInput) -> Result<Option<Step>, StoreError> {
        let mut state = self.state();
        if !state
            .tournaments
            .iter()
            .any(|t| t.id == input.tournament_id)
        {
            return Ok(None);
        }
        let definition = input.definition;
        if state
            .steps
            .iter()
            .any(|s| s.tournament_id == input.tournament_id && s.position == definition.position)
        {
            return Err(StoreError::StepPositionTaken);
        }
        let now = now_rfc3339();
        let step = Step {
            id: Uuid::new_v4(),
            tournament_id: input.tournament_id,
            position: definition.position,
            format: definition.format,
            match_type: definition.match_type,
            group_count: definition.group_count,
            group_size: definition.group_size,
            matches_per_group: definition.matches_per_group,
            advance_per_group: definition.advance_per_group,
            tiebreak: definition.tiebreak,
            rules: definition.rules,
            status: StepStatus::Pending,
            created_at: now.clone(),
            updated_at: now,
        };
        state.steps.push(step.clone());
        Ok(Some(step))
    }

    async fn replace_step(
        &self,
        id: Uuid,
        definition: StepDefinition,
    ) -> Result<Option<Step>, StoreError> {
        let mut state = self.state();
        let Some(tournament_id) = state
            .steps
            .iter()
            .find(|s| s.id == id)
            .map(|s| s.tournament_id)
        else {
            return Ok(None);
        };
        if state.steps.iter().any(|s| {
            s.id != id && s.tournament_id == tournament_id && s.position == definition.position
        }) {
            return Err(StoreError::StepPositionTaken);
        }
        let Some(step) = state.steps.iter_mut().find(|s| s.id == id) else {
            return Ok(None);
        };
        step.position = definition.position;
        step.format = definition.format;
        step.match_type = definition.match_type;
        step.group_count = definition.group_count;
        step.group_size = definition.group_size;
        step.matches_per_group = definition.matches_per_group;
        step.advance_per_group = definition.advance_per_group;
        step.tiebreak = definition.tiebreak;
        step.rules = definition.rules;
        step.updated_at = now_rfc3339();
        Ok(Some(step.clone()))
    }

    async fn delete_step(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.steps.len();
        state.remove_step(id);
        Ok(state.steps.len() != before)
    }

    async fn list_step_groups(&self, step_id: Uuid) -> Result<Vec<StepGroup>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.groups(step_id));
        }
        let mut groups: Vec<StepGroup> = self
            .state()
            .step_groups
            .iter()
            .filter(|g| g.step_id == step_id)
            .cloned()
            .collect();
        groups.sort_by_key(|g| g.index);
        Ok(groups)
    }

    async fn list_step_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<StepParticipant>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.step_participants(step_id));
        }
        let state = self.state();
        let index_of = |group_id: Uuid| {
            state
                .step_groups
                .iter()
                .find(|g| g.id == group_id)
                .map_or(0, |g| g.index)
        };
        let mut members: Vec<StepParticipant> = state
            .step_participants
            .iter()
            .filter(|p| p.step_id == step_id)
            .cloned()
            .collect();
        members.sort_by_key(|p| (index_of(p.group_id), p.participant_id));
        Ok(members)
    }

    async fn start_step(&self, start: StepStart) -> Result<Option<Step>, StoreError> {
        self.state().start_step(start)
    }

    async fn close_step(&self, closing: StepClosing) -> Result<Option<Step>, StoreError> {
        let mut state = self.state();
        if state.matches.iter().any(|m| {
            m.step_id == closing.step_id
                && !state.archived_matches.contains(&m.id)
                && state
                    .match_workflows
                    .get(&m.id)
                    .is_some_and(MatchWorkflow::requires_decision)
        }) {
            return Err(StoreError::StepState);
        }

        let Some(step) = state.steps.iter().find(|s| s.id == closing.step_id) else {
            return Ok(None);
        };
        if step.status != StepStatus::Ongoing {
            return Err(StoreError::StepState);
        }
        if let Some(expected) = &closing.expected_competition_revision
            && state.competition_snapshot(step.tournament_id)?.revision()? != *expected
        {
            return Err(StoreError::StepState);
        }
        // L'étape suivante est lancée d'abord : si elle échoue, rien n'a changé.
        let mut scratch = State {
            steps: state.steps.clone(),
            step_groups: state.step_groups.clone(),
            step_participants: state.step_participants.clone(),
            participants: state.participants.clone(),
            ..State::default()
        };
        if let Some(next) = closing.next {
            scratch.start_step(next)?;
        }
        for outcome in &closing.outcomes {
            if let Some(member) = scratch.step_participants.iter_mut().find(|p| {
                p.step_id == closing.step_id && p.participant_id == outcome.participant_id
            }) {
                member.final_rank = Some(outcome.final_rank);
                member.status = outcome.status;
            }
        }
        let finished = scratch.set_step_status(closing.step_id, StepStatus::Finished);
        state.steps = scratch.steps;
        state.step_groups = scratch.step_groups;
        state.step_participants = scratch.step_participants;
        Ok(finished)
    }

    async fn set_step_points(
        &self,
        step_id: Uuid,
        participant_id: Uuid,
        points: f64,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        match state
            .step_participants
            .iter_mut()
            .find(|p| p.step_id == step_id && p.participant_id == participant_id)
        {
            Some(member) => {
                member.points = points;
                Ok(true)
            }
            None => Ok(false),
        }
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
        let state = self.state();
        let index_of = |group: Option<Uuid>| {
            state
                .step_groups
                .iter()
                .find(|g| Some(g.id) == group)
                .map_or(0, |g| g.index)
        };
        let mut matches: Vec<Match> = state
            .matches
            .iter()
            .filter(|m| m.step_id == step_id && !state.archived_matches.contains(&m.id))
            .filter(|m| group_id.is_none_or(|id| m.group_id == Some(id)))
            .filter(|m| status.is_none_or(|status| m.status == status))
            .cloned()
            .collect();
        // Tri stable : à groupe, ronde, tableau et rang égaux, l'ordre de création est conservé.
        let bracket_rank = |m: &Match| match m.bracket {
            None | Some(super::Bracket::Winners) => 0,
            Some(super::Bracket::Losers) => 1,
            Some(super::Bracket::GrandFinal) => 2,
        };
        matches.sort_by_key(|m| (index_of(m.group_id), m.round, bracket_rank(m), m.number));
        Ok(matches)
    }

    async fn find_match(&self, id: Uuid) -> Result<Option<Match>, StoreError> {
        if let Some(found) = self.imports.owner(id).await.and_then(|m| m.find_match(id)) {
            return Ok(Some(found));
        }
        Ok(self.state().matches.iter().find(|m| m.id == id).cloned())
    }

    async fn list_step_match_participants(
        &self,
        step_id: Uuid,
    ) -> Result<Vec<MatchParticipant>, StoreError> {
        if let Some(model) = self.imports.owner(step_id).await {
            return Ok(model.match_participants(step_id));
        }
        let state = self.state();
        let in_step = |match_id: Uuid| {
            state.matches.iter().any(|m| {
                m.id == match_id && m.step_id == step_id && !state.archived_matches.contains(&m.id)
            })
        };
        let mut participants: Vec<MatchParticipant> = state
            .match_participants
            .iter()
            .filter(|p| in_step(p.match_id))
            .cloned()
            .collect();
        participants.sort_by_key(|p| (p.match_id, p.participant_id));
        Ok(participants)
    }

    async fn create_match(&self, input: MatchInput) -> Result<Match, StoreError> {
        let mut state = self.state();
        let now = now_rfc3339();
        let created = Match {
            id: Uuid::new_v4(),
            game_id: input.game_id,
            step_id: input.step_id,
            group_id: Some(input.group_id),
            round: input.round,
            bracket: input.bracket,
            next_match_id: input.next_match_id,
            number: None,
            next_slot: None,
            loser_next_match_id: None,
            loser_next_slot: None,
            best_of: input.best_of,
            scheduled_at: input.scheduled_at,
            started_at: None,
            ended_at: None,
            status: MatchStatus::Scheduled,
            created_at: now.clone(),
            updated_at: now,
        };
        state.set_match_participants(created.id, &input.participants);
        state.matches.push(created.clone());
        Ok(created)
    }

    async fn update_match(
        &self,
        id: Uuid,
        update: MatchUpdate,
    ) -> Result<Option<Match>, StoreError> {
        let mut state = self.state();
        if let Some(participants) = &update.participants {
            state.set_match_participants(id, participants);
        }
        let Some(m) = state.matches.iter_mut().find(|m| m.id == id) else {
            return Ok(None);
        };
        if let Some(round) = update.round {
            m.round = round;
        }
        if let Some(bracket) = update.bracket {
            m.bracket = bracket;
        }
        if let Some(next) = update.next_match_id {
            m.next_match_id = next;
        }
        if let Some(scheduled_at) = update.scheduled_at {
            m.scheduled_at = scheduled_at;
        }
        if let Some(best_of) = update.best_of {
            m.best_of = best_of;
        }
        m.updated_at = now_rfc3339();
        Ok(Some(m.clone()))
    }

    async fn set_match_status(
        &self,
        id: Uuid,
        status: MatchStatus,
    ) -> Result<Option<Match>, StoreError> {
        let mut state = self.state();
        let Some(m) = state.matches.iter_mut().find(|m| m.id == id) else {
            return Ok(None);
        };
        if matches!(m.status, MatchStatus::Finished | MatchStatus::Cancelled) {
            return Err(StoreError::MatchState);
        }
        let now = now_rfc3339();
        match status {
            MatchStatus::Ongoing => {
                m.started_at.get_or_insert(now.clone());
            }
            MatchStatus::Cancelled => m.ended_at = Some(now.clone()),
            _ => return Err(StoreError::MatchState),
        }
        m.status = status;
        m.updated_at = now;
        Ok(Some(m.clone()))
    }

    async fn delete_match(&self, id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        let before = state.matches.len();
        state.remove_match(id);
        Ok(state.matches.len() != before)
    }

    async fn save_match_scores(
        &self,
        match_id: Uuid,
        scores: Vec<MatchScore>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if state
            .match_workflows
            .get(&match_id)
            .is_some_and(MatchWorkflow::requires_decision)
        {
            return Err(StoreError::MatchState);
        }
        let Some(m) = state.matches.iter().find(|m| m.id == match_id) else {
            return Ok(false);
        };
        if matches!(m.status, MatchStatus::Finished | MatchStatus::Cancelled) {
            return Err(StoreError::MatchState);
        }
        state.apply_match_scores(match_id, scores);
        Ok(true)
    }

    async fn finish_match(&self, finish: MatchFinish) -> Result<Option<Match>, StoreError> {
        let mut state = self.state();
        if state
            .match_workflows
            .get(&finish.match_id)
            .is_some_and(MatchWorkflow::requires_decision)
        {
            return Err(StoreError::MatchState);
        }
        state.finish_match_in(finish)
    }

    async fn match_prediction_locked(&self, match_id: Uuid) -> Result<bool, StoreError> {
        Ok(self.state().prediction_locks.contains(&match_id))
    }
    async fn tournament_pickem_locked(&self, tournament_id: Uuid) -> Result<bool, StoreError> {
        Ok(self.state().pickem_locks.contains(&tournament_id))
    }

    async fn competition_snapshot(
        &self,
        tournament_id: Uuid,
    ) -> Result<CompetitionSnapshot, StoreError> {
        self.state().competition_snapshot(tournament_id)
    }

    async fn commit_competition_resolution(
        &self,
        tournament_id: Uuid,
        expected_revision: String,
        predictions: Vec<super::Resolved>,
        results: super::QuestionResults,
        settled: bool,
    ) -> Result<Vec<super::LedgerEntry>, StoreError> {
        let state = self.state();
        if state.competition_snapshot(tournament_id)?.revision()? != expected_revision {
            return Err(StoreError::MatchState);
        }
        // Same lock order as prediction writes: competition, then spectator data.
        let result = self.save_resolution_now(
            tournament_id,
            predictions,
            results,
            settled,
            Some(expected_revision),
        );
        drop(state);
        result
    }

    async fn commit_competition_correction(
        &self,
        correction: CompetitionCorrection,
    ) -> Result<(), StoreError> {
        let mut state = self.state();
        let tid = correction.next.tournament.id;
        let before = state.competition_snapshot(tid)?;
        let workflow = state
            .match_workflows
            .get(&correction.match_id)
            .cloned()
            .unwrap_or_default();
        if before.revision()? != correction.expected_revision
            || !workflow.accepts(&correction.workflow, correction.expected_workflow_revision)
        {
            return Err(StoreError::MatchState);
        }
        for m in &before.matches {
            if correction.invalidates(m) {
                let previous = state
                    .match_workflows
                    .get(&m.id)
                    .cloned()
                    .unwrap_or_default();
                state
                    .match_workflows
                    .insert(m.id, correction.invalidate_workflow(previous));
            }
        }
        let now = now_rfc3339();
        for found in &before.matches {
            if crate::predictions::is_locked(found, &before.tournament, &now) {
                state.prediction_locks.insert(found.id);
            }
        }
        if matches!(
            before.tournament.status,
            TournamentStatus::Finished | TournamentStatus::Cancelled
        ) {
            state.pickem_locks.insert(tid);
        }
        state.apply_competition(correction.next);
        state
            .match_workflows
            .insert(correction.match_id, correction.workflow);
        Ok(())
    }

    async fn match_workflow(&self, match_id: Uuid) -> Result<MatchWorkflow, StoreError> {
        Ok(self
            .state()
            .match_workflows
            .get(&match_id)
            .cloned()
            .unwrap_or_default())
    }

    async fn commit_schedule_batch(&self, updates: Vec<WorkflowCommit>) -> Result<(), StoreError> {
        let mut state = self.state();
        let mut ids = HashSet::new();
        for update in &updates {
            let previous = state
                .match_workflows
                .get(&update.match_id)
                .cloned()
                .unwrap_or_default();
            if !ids.insert(update.match_id)
                || update.finish.is_some()
                || update.games.is_some()
                || !previous.accepts(&update.workflow, update.expected_revision)
                || !state.matches.iter().any(|m| {
                    m.id == update.match_id
                        && m.updated_at == update.expected_updated_at
                        && m.status == MatchStatus::Scheduled
                })
            {
                return Err(StoreError::MatchState);
            }
        }
        for update in updates {
            let m = state
                .matches
                .iter_mut()
                .find(|m| m.id == update.match_id)
                .ok_or(StoreError::MatchState)?;
            m.scheduled_at = update.workflow.schedule.scheduled_at.clone();
            m.updated_at = now_rfc3339();
            state
                .match_workflows
                .insert(update.match_id, update.workflow);
        }
        Ok(())
    }

    async fn commit_match_workflow(
        &self,
        update: WorkflowCommit,
    ) -> Result<MatchWorkflow, StoreError> {
        let mut state = self.state();
        let current = state
            .match_workflows
            .get(&update.match_id)
            .cloned()
            .unwrap_or_default();
        if !current.accepts(&update.workflow, update.expected_revision)
            || !state
                .matches
                .iter()
                .any(|m| m.id == update.match_id && m.updated_at == update.expected_updated_at)
        {
            return Err(StoreError::MatchState);
        }
        if let Some(finish) = &update.finish
            && (finish.match_id != update.match_id
                || !state.matches.iter().any(|m| {
                    m.id == update.match_id
                        && matches!(m.status, MatchStatus::Scheduled | MatchStatus::Ongoing)
                }))
        {
            return Err(StoreError::MatchState);
        }
        if let Some(expected) = &update.archive_games {
            let mut actual: Vec<_> = state
                .match_games
                .iter()
                .filter(|g| g.match_id == update.match_id)
                .cloned()
                .collect();
            actual.sort_by_key(|g| g.number);
            if update.finish.is_none() || &actual != expected {
                return Err(StoreError::MatchState);
            }
        }
        if update.games.as_ref().is_some_and(|games| games.len() > 5) {
            return Err(StoreError::MatchState);
        }
        if update.games.is_some()
            && state
                .match_games
                .iter()
                .any(|g| g.match_id == update.match_id)
        {
            return Err(StoreError::MatchState);
        }
        if let Some(finish) = update.finish {
            let step_id = state
                .finish_match_in(finish)?
                .ok_or(StoreError::MatchState)?
                .step_id;
            let finished: std::collections::HashSet<Uuid> = state
                .matches
                .iter()
                .filter(|m| m.step_id == step_id && m.status == MatchStatus::Finished)
                .map(|m| m.id)
                .collect();
            let mut totals: HashMap<Uuid, f64> = HashMap::new();
            for score in &state.match_participants {
                if finished.contains(&score.match_id) {
                    *totals.entry(score.participant_id).or_default() += score.points;
                }
            }
            for participant in &mut state.step_participants {
                if participant.step_id == step_id {
                    participant.points = totals
                        .get(&participant.participant_id)
                        .copied()
                        .unwrap_or(0.0);
                }
            }
        }
        if update.archive_games.is_some() {
            state.match_games.retain(|g| g.match_id != update.match_id);
        }
        let now = now_rfc3339();
        if let Some(games) = update.games {
            for (index, game) in games.into_iter().enumerate() {
                state.match_games.push(MatchGame {
                    id: Uuid::new_v4(),
                    match_id: update.match_id,
                    number: i32::try_from(index + 1).map_err(|_| StoreError::MatchState)?,
                    status: game.status,
                    attributes: game.attributes,
                    started_at: game.started_at,
                    ended_at: game.ended_at,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    participants: game
                        .participants
                        .into_iter()
                        .map(game_participant)
                        .collect(),
                });
            }
        }
        if let Some(m) = state.matches.iter_mut().find(|m| m.id == update.match_id) {
            m.scheduled_at = update.workflow.schedule.scheduled_at.clone();
            m.updated_at = now;
        }
        state
            .match_workflows
            .insert(update.match_id, update.workflow.clone());
        Ok(update.workflow)
    }

    async fn insert_match_evidence(&self, evidence: MatchEvidence) -> Result<(), StoreError> {
        let mut state = self.state();
        if !state.matches.iter().any(|m| m.id == evidence.match_id) {
            return Err(StoreError::MatchState);
        }
        if let Some(previous) = state.match_evidence.get(&evidence.id) {
            return if previous.match_id == evidence.match_id
                && previous.actor_id == evidence.actor_id
                && previous.filename == evidence.filename
                && previous.media_type == evidence.media_type
                && previous.bytes == evidence.bytes
            {
                Ok(())
            } else {
                Err(StoreError::MatchState)
            };
        }
        state.match_evidence.insert(evidence.id, evidence);
        Ok(())
    }

    async fn match_evidence(&self, id: Uuid) -> Result<Option<MatchEvidence>, StoreError> {
        Ok(self.state().match_evidence.get(&id).cloned())
    }

    async fn replace_step_matches(
        &self,
        step_id: Uuid,
        game_id: Uuid,
        matches: Vec<MatchImport>,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.steps.iter().any(|s| s.id == step_id) {
            return Ok(false);
        }
        state.replace_step_matches(step_id, game_id, matches)?;
        Ok(true)
    }

    async fn generate_matches(&self, generation: Generation) -> Result<Vec<Match>, StoreError> {
        let mut state = self.state();
        let Some(step) = state.steps.iter().find(|s| s.id == generation.step_id) else {
            return Err(StoreError::StepState);
        };
        if step.status != StepStatus::Ongoing {
            return Err(StoreError::StepState);
        }
        let existing: Vec<&Match> = state
            .matches
            .iter()
            .filter(|m| m.step_id == generation.step_id && !state.archived_matches.contains(&m.id))
            .collect();
        let clash = if generation.initial {
            !existing.is_empty()
        } else {
            generation.matches.iter().any(|g| {
                existing.iter().any(|m| {
                    m.number.is_some()
                        && m.group_id == Some(g.group_id)
                        && m.round == Some(g.round)
                        && m.bracket == g.bracket
                        && m.number == Some(g.number)
                })
            })
        };
        if clash {
            return Err(StoreError::StepState);
        }
        let ids: Vec<Uuid> = generation.matches.iter().map(|_| Uuid::new_v4()).collect();
        let now = now_rfc3339();
        let mut created = Vec::with_capacity(ids.len());
        for (index, planned) in generation.matches.iter().enumerate() {
            let bye = planned.bye_points.is_some();
            let m = Match {
                id: ids[index],
                game_id: generation.game_id,
                step_id: generation.step_id,
                group_id: Some(planned.group_id),
                round: Some(planned.round),
                bracket: planned.bracket,
                next_match_id: planned.next.and_then(|(n, _)| ids.get(n).copied()),
                number: Some(planned.number),
                next_slot: planned.next.map(|(_, slot)| slot),
                loser_next_match_id: planned.loser_next.and_then(|(n, _)| ids.get(n).copied()),
                loser_next_slot: planned.loser_next.map(|(_, slot)| slot),
                best_of: planned.best_of,
                scheduled_at: None,
                started_at: bye.then(|| now.clone()),
                ended_at: bye.then(|| now.clone()),
                status: if bye {
                    MatchStatus::Finished
                } else {
                    MatchStatus::Scheduled
                },
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            for (participant_id, slot) in &planned.participants {
                let mut member = empty_participant(m.id, *participant_id);
                member.slot = *slot;
                if let Some(points) = planned.bye_points {
                    member.points = points;
                    member.rank = Some(1);
                    member.result = Some(MatchResult::Win);
                }
                state.match_participants.push(member);
            }
            state.matches.push(m.clone());
            created.push(m);
        }
        for (participant_id, points) in generation.step_points {
            if let Some(member) = state
                .step_participants
                .iter_mut()
                .find(|p| p.step_id == generation.step_id && p.participant_id == participant_id)
            {
                member.points = points;
            }
        }
        Ok(created)
    }

    async fn list_match_games(&self, match_id: Uuid) -> Result<Vec<MatchGame>, StoreError> {
        let mut games: Vec<MatchGame> = self
            .state()
            .match_games
            .iter()
            .filter(|g| g.match_id == match_id)
            .cloned()
            .collect();
        games.sort_by_key(|g| g.number);
        Ok(games)
    }

    async fn list_step_match_games(&self, step_id: Uuid) -> Result<Vec<MatchGame>, StoreError> {
        let state = self.state();
        let mut games: Vec<MatchGame> = state
            .match_games
            .iter()
            .filter(|g| {
                state
                    .matches
                    .iter()
                    .any(|m| m.id == g.match_id && m.step_id == step_id)
            })
            .cloned()
            .collect();
        games.sort_by_key(|g| (g.match_id, g.number));
        Ok(games)
    }

    async fn create_match_game(
        &self,
        match_id: Uuid,
        attributes: serde_json::Value,
    ) -> Result<Option<MatchGame>, StoreError> {
        let mut state = self.state();
        if state
            .match_workflows
            .get(&match_id)
            .is_some_and(MatchWorkflow::requires_decision)
        {
            return Err(StoreError::MatchState);
        }
        let Some(m) = state.matches.iter().find(|m| m.id == match_id) else {
            return Ok(None);
        };
        if matches!(m.status, MatchStatus::Finished | MatchStatus::Cancelled) {
            return Err(StoreError::MatchState);
        }
        let previous: Vec<&MatchGame> = state
            .match_games
            .iter()
            .filter(|g| g.match_id == match_id)
            .collect();
        if previous.iter().any(|g| g.status != MatchStatus::Finished) {
            return Err(StoreError::MatchState);
        }
        let now = now_rfc3339();
        let number = i32::try_from(previous.len() + 1).unwrap_or(i32::MAX);
        let mut participants: Vec<MatchGameParticipant> = state
            .match_participants
            .iter()
            .filter(|p| p.match_id == match_id)
            .map(|p| game_participant(empty_score(p.participant_id)))
            .collect();
        participants.sort_by_key(|p| p.participant_id);
        let game = MatchGame {
            id: Uuid::new_v4(),
            match_id,
            number,
            status: MatchStatus::Ongoing,
            attributes,
            started_at: Some(now.clone()),
            ended_at: None,
            created_at: now.clone(),
            updated_at: now.clone(),
            participants,
        };
        state.match_games.push(game.clone());
        if let Some(m) = state.matches.iter_mut().find(|m| m.id == match_id) {
            if m.status == MatchStatus::Scheduled {
                m.status = MatchStatus::Ongoing;
                m.started_at.get_or_insert(now.clone());
            }
            m.updated_at = now;
        }
        Ok(Some(game))
    }

    async fn save_game_scores(&self, scores: GameScores) -> Result<Option<MatchGame>, StoreError> {
        let mut state = self.state();
        if !state.match_games.iter().any(|g| g.id == scores.game_id) {
            return Ok(None);
        }
        state.open_game(scores.game_id)?;
        let game = state
            .match_games
            .iter_mut()
            .find(|g| g.id == scores.game_id)
            .ok_or(StoreError::MatchState)?;
        if let Some(attributes) = scores.attributes {
            game.attributes = attributes;
        }
        apply_game_scores(game, scores.scores);
        game.updated_at = now_rfc3339();
        Ok(Some(game.clone()))
    }

    async fn finish_game(&self, finish: GameFinish) -> Result<Option<MatchGame>, StoreError> {
        let mut state = self.state();
        if !state.match_games.iter().any(|g| g.id == finish.game_id) {
            return Ok(None);
        }
        state.finish_game_in(finish).map(Some)
    }

    async fn delete_match_game(&self, game_id: Uuid) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state.match_games.iter().any(|g| g.id == game_id) {
            return Ok(false);
        }
        state.open_game(game_id)?;
        state.match_games.retain(|g| g.id != game_id);
        Ok(true)
    }

    async fn import_tournaments(
        &self,
        tournaments: Vec<TournamentImport>,
    ) -> Result<Vec<(Tournament, bool)>, StoreError> {
        let mut state = self.state();
        Ok(tournaments
            .into_iter()
            .map(|import| state.upsert_tournament(import))
            .collect())
    }

    async fn tournament_digest(&self, tournament_id: Uuid) -> Result<String, StoreError> {
        Ok(self.state().tournament_digest(tournament_id))
    }

    async fn apply_import(&self, plan: ImportPlan) -> Result<Vec<(Tournament, bool)>, StoreError> {
        let mut state = self.state();
        // Tout ou rien : l'état d'avant est restauré si une écriture échoue.
        let snapshot = state.clone();
        let outcome = state.apply_import(plan);
        if outcome.is_err() {
            *state = snapshot;
        }
        outcome
    }

    async fn replace_participants(
        &self,
        tournament_id: Uuid,
        participants: Vec<ParticipantImport>,
    ) -> Result<(), StoreError> {
        self.state()
            .replace_participants(tournament_id, participants);
        Ok(())
    }

    async fn insert_password_reset_token(
        &self,
        user_id: Uuid,
        expected_email: Option<&str>,
        token_hash: &str,
        ttl: Duration,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        if !state
            .users
            .iter()
            .any(|u| u.id == user_id && u.email.as_deref() == expected_email)
        {
            return Ok(false);
        }
        for token in state.reset_tokens.values_mut() {
            if token.user_id == user_id {
                token.used = true;
            }
        }
        state.reset_tokens.insert(
            token_hash.to_string(),
            ResetToken {
                user_id,
                expires_at: Instant::now() + ttl,
                used: false,
            },
        );
        Ok(true)
    }

    async fn consume_password_reset_token(
        &self,
        token_hash: &str,
        password_hash: &str,
    ) -> Result<bool, StoreError> {
        let mut state = self.state();
        let user_id = match state.reset_tokens.get_mut(token_hash) {
            Some(token) if !token.used && token.expires_at > Instant::now() => {
                token.used = true;
                token.user_id
            }
            _ => return Ok(false),
        };
        if let Some(user) = state.users.iter_mut().find(|user| user.id == user_id) {
            user.password_hash = password_hash.to_string();
        }
        state.passwordless.remove(&user_id);
        for token in state.tokens.values_mut() {
            if token.user_id == user_id {
                token.revoked = true;
            }
        }
        Ok(true)
    }

    async fn create_invitation(&self, input: InvitationInput) -> Result<Invitation, StoreError> {
        let mut state = self.state();
        if let Some(recipient) = input.recipient_id
            && state.invitations.iter().any(|(i, _)| {
                i.status == InvitationStatus::Pending
                    && i.kind == input.kind
                    && i.resource_id == input.resource_id
                    && i.recipient_id == Some(recipient)
            })
        {
            return Err(StoreError::InvitationDuplicate);
        }
        let now = now_rfc3339();
        let invitation = Invitation {
            id: Uuid::new_v4(),
            kind: input.kind,
            resource_id: input.resource_id,
            inviter_id: input.inviter_id,
            recipient_id: input.recipient_id,
            role: input.role,
            status: InvitationStatus::Pending,
            is_link: input.token_hash.is_some(),
            max_uses: input.max_uses,
            uses: 0,
            expires_at: rfc3339_in(input.ttl),
            created_at: now.clone(),
            updated_at: now,
            responded_at: None,
        };
        state
            .invitations
            .push((invitation.clone(), input.token_hash));
        state.record_invitation_event(
            invitation.id,
            InvitationEventKind::Created,
            Some(input.inviter_id),
        );
        Ok(invitation)
    }

    async fn find_invitation(&self, id: Uuid) -> Result<Option<Invitation>, StoreError> {
        let state = self.state();
        Ok(state
            .invitations
            .iter()
            .find(|(i, _)| i.id == id)
            .map(|(i, _)| i.clone()))
    }

    async fn find_invitation_by_token(
        &self,
        token_hash: &str,
    ) -> Result<Option<Invitation>, StoreError> {
        let state = self.state();
        Ok(state
            .invitations
            .iter()
            .find(|(_, hash)| hash.as_deref() == Some(token_hash))
            .map(|(i, _)| i.clone()))
    }

    async fn list_invitations(
        &self,
        filter: InvitationFilter,
    ) -> Result<(Vec<Invitation>, i64), StoreError> {
        let state = self.state();
        let mut found: Vec<Invitation> = state
            .invitations
            .iter()
            .map(|(i, _)| i)
            .filter(|i| {
                filter
                    .recipient_id
                    .is_none_or(|r| i.recipient_id == Some(r))
            })
            .filter(|i| filter.inviter_id.is_none_or(|r| i.inviter_id == r))
            .filter(|i| filter.status.is_none_or(|s| i.status == s))
            .filter(|i| filter.kind.is_none_or(|k| i.kind == k))
            .cloned()
            .collect();
        found.sort_by(|a, b| (&b.created_at, b.id).cmp(&(&a.created_at, a.id)));
        let total = i64::try_from(found.len()).unwrap_or(i64::MAX);
        let page = found
            .into_iter()
            .skip(usize::try_from(filter.offset).unwrap_or(0))
            .take(usize::try_from(filter.limit).unwrap_or(0))
            .collect();
        Ok((page, total))
    }

    async fn list_invitation_events(&self, id: Uuid) -> Result<Vec<InvitationEvent>, StoreError> {
        let state = self.state();
        Ok(state
            .invitation_events
            .iter()
            .filter(|(invitation, _)| *invitation == id)
            .map(|(_, event)| event.clone())
            .collect())
    }

    async fn respond_invitation(
        &self,
        id: Uuid,
        actor: Uuid,
        action: InvitationAction,
    ) -> Result<Option<Invitation>, StoreError> {
        let mut state = self.state();
        let Some(index) = state.invitations.iter().position(|(i, _)| i.id == id) else {
            return Ok(None);
        };
        let invitation = state.invitations[index].0.clone();
        if invitation.status != InvitationStatus::Pending {
            return Err(StoreError::InvitationNotPending);
        }
        let now = now_rfc3339();
        if invitation.expires_at <= now {
            state.close_invitation(index, InvitationStatus::Expired, None, &now);
            return Err(StoreError::InvitationExpired);
        }
        let (status, kind) = match action {
            InvitationAction::Decline => {
                (InvitationStatus::Declined, InvitationEventKind::Declined)
            }
            InvitationAction::Revoke => (InvitationStatus::Revoked, InvitationEventKind::Revoked),
            InvitationAction::Accept => {
                state.apply_invitation(&invitation, actor, &now)?;
                let entry = &mut state.invitations[index].0;
                entry.uses += 1;
                entry.updated_at = now.clone();
                let done = entry.recipient_id.is_some()
                    || entry.max_uses.is_some_and(|max| entry.uses >= max);
                if !done {
                    let result = entry.clone();
                    state.record_invitation_event(id, InvitationEventKind::Accepted, Some(actor));
                    return Ok(Some(result));
                }
                (InvitationStatus::Accepted, InvitationEventKind::Accepted)
            }
        };
        state.close_invitation(index, status, Some((kind, actor)), &now);
        Ok(Some(state.invitations[index].0.clone()))
    }

    async fn expire_invitations(&self) -> Result<Vec<Invitation>, StoreError> {
        let mut state = self.state();
        let now = now_rfc3339();
        let due: Vec<usize> = state
            .invitations
            .iter()
            .enumerate()
            .filter(|(_, (i, _))| i.status == InvitationStatus::Pending && i.expires_at <= now)
            .map(|(index, _)| index)
            .collect();
        for &index in &due {
            state.close_invitation(index, InvitationStatus::Expired, None, &now);
        }
        Ok(due
            .iter()
            .map(|&i| state.invitations[i].0.clone())
            .collect())
    }
}

impl State {
    fn competition_snapshot(&self, tid: Uuid) -> Result<CompetitionSnapshot, StoreError> {
        let tournament = self
            .tournaments
            .iter()
            .find(|t| t.id == tid)
            .cloned()
            .ok_or(StoreError::MatchState)?;
        let steps: Vec<Step> = self
            .steps
            .iter()
            .filter(|s| s.tournament_id == tid)
            .cloned()
            .collect();
        let ids: HashSet<Uuid> = steps.iter().map(|s| s.id).collect();
        let matches: Vec<Match> = self
            .matches
            .iter()
            .filter(|m| ids.contains(&m.step_id) && !self.archived_matches.contains(&m.id))
            .cloned()
            .collect();
        let match_ids: HashSet<Uuid> = matches.iter().map(|m| m.id).collect();
        let mut stats: Vec<Stat> = self
            .stats
            .iter()
            .filter(|s| self.stat_games.contains(&(s.id, tournament.game_id)))
            .cloned()
            .collect();
        stats.sort_by_key(|s| s.id);
        for stat in &mut stats {
            stat.options = self
                .stat_options
                .get(&(stat.id, tournament.game_id))
                .cloned()
                .unwrap_or_default();
        }
        let mut rules: Vec<ScoringRule> = self
            .scoring_rules
            .iter()
            .filter(|r| r.tournament_id == tid)
            .cloned()
            .collect();
        rules.sort_by_key(|r| r.id);
        let mut snapshot = CompetitionSnapshot {
            configuration: serde_json::json!({"stats":stats,"rules":rules}),
            tournament,
            steps,
            groups: self
                .step_groups
                .iter()
                .filter(|g| ids.contains(&g.step_id))
                .cloned()
                .collect(),
            step_members: self
                .step_participants
                .iter()
                .filter(|p| ids.contains(&p.step_id))
                .cloned()
                .collect(),
            participants: self
                .participants
                .iter()
                .filter(|p| p.tournament_id == tid)
                .cloned()
                .collect(),
            matches,
            members: self
                .match_participants
                .iter()
                .filter(|p| match_ids.contains(&p.match_id))
                .cloned()
                .collect(),
            games: self
                .match_games
                .iter()
                .filter(|g| match_ids.contains(&g.match_id))
                .cloned()
                .collect(),
        };
        snapshot.canonicalize();
        Ok(snapshot)
    }

    fn apply_competition(&mut self, next: CompetitionSnapshot) {
        let step_ids: HashSet<Uuid> = next.steps.iter().map(|s| s.id).collect();
        let active: HashSet<Uuid> = next.matches.iter().map(|m| m.id).collect();
        for m in &mut self.matches {
            if step_ids.contains(&m.step_id) && !active.contains(&m.id) {
                self.archived_matches.insert(m.id);
                m.status = MatchStatus::Cancelled;
                m.group_id = None;
            }
        }
        self.matches.retain(|m| !active.contains(&m.id));
        self.match_participants
            .retain(|p| !active.contains(&p.match_id));
        self.match_games.retain(|g| !active.contains(&g.match_id));
        self.steps.retain(|s| !step_ids.contains(&s.id));
        self.step_groups.retain(|g| !step_ids.contains(&g.step_id));
        self.step_participants
            .retain(|p| !step_ids.contains(&p.step_id));
        self.tournaments.retain(|t| t.id != next.tournament.id);
        self.tournaments.push(next.tournament);
        self.steps.extend(next.steps);
        self.step_groups.extend(next.groups);
        self.step_participants.extend(next.step_members);
        self.matches.extend(next.matches);
        self.match_participants.extend(next.members);
        self.match_games.extend(next.games);
    }

    fn finish_match_in(&mut self, finish: MatchFinish) -> Result<Option<Match>, StoreError> {
        let Some(m) = self.matches.iter().find(|m| m.id == finish.match_id) else {
            return Ok(None);
        };
        if matches!(m.status, MatchStatus::Finished | MatchStatus::Cancelled) {
            return Err(StoreError::MatchState);
        }
        let step_id = m.step_id;
        if let Some(game) = finish.game {
            self.finish_game_in(game)?;
        }
        self.apply_match_scores(finish.match_id, finish.scores);
        for placement in finish.placements {
            self.place(placement);
        }
        let now = now_rfc3339();
        for cancelled in finish.cancel {
            if let Some(m) = self
                .matches
                .iter_mut()
                .find(|m| m.id == cancelled && m.status == MatchStatus::Scheduled)
            {
                m.status = MatchStatus::Cancelled;
                m.ended_at = Some(now.clone());
                m.updated_at = now.clone();
            }
        }
        let m = self
            .matches
            .iter_mut()
            .find(|m| m.id == finish.match_id)
            .ok_or(StoreError::MatchState)?;
        m.status = MatchStatus::Finished;
        m.started_at.get_or_insert(now.clone());
        m.ended_at = Some(now.clone());
        m.updated_at = now;
        let finished = m.clone();
        // Total de l'étape recalculé depuis ses matchs terminés, comme PostgreSQL.
        let done: Vec<Uuid> = self
            .matches
            .iter()
            .filter(|m| m.step_id == step_id && m.status == MatchStatus::Finished)
            .map(|m| m.id)
            .collect();
        let players: Vec<Uuid> = self
            .match_participants
            .iter()
            .filter(|p| p.match_id == finish.match_id)
            .map(|p| p.participant_id)
            .collect();
        for participant_id in players {
            let total: f64 = self
                .match_participants
                .iter()
                .filter(|p| p.participant_id == participant_id && done.contains(&p.match_id))
                .map(|p| p.points)
                .sum();
            if let Some(member) = self
                .step_participants
                .iter_mut()
                .find(|p| p.step_id == step_id && p.participant_id == participant_id)
            {
                member.points = total;
            }
        }
        Ok(Some(finished))
    }

    fn record_invitation_event(
        &mut self,
        invitation: Uuid,
        kind: InvitationEventKind,
        actor: Option<Uuid>,
    ) {
        self.invitation_events.push((
            invitation,
            InvitationEvent {
                kind,
                actor_id: actor,
                created_at: now_rfc3339(),
            },
        ));
    }

    /// Places occupées dans le tournoi (voir [`ParticipantStatus::holds_a_seat`]).
    fn seats_used(&self, tournament_id: Uuid) -> i64 {
        let used = self
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id && p.status.holds_a_seat())
            .count();
        i64::try_from(used).unwrap_or(i64::MAX)
    }

    /// Capacité du tournoi et vrai si une place libérée revient à la liste d'attente (activée,
    /// tournoi `draft` ou `registration`).
    fn seat_policy(&self, tournament_id: Uuid) -> (i64, bool) {
        self.tournaments
            .iter()
            .find(|t| t.id == tournament_id)
            .map(|t| {
                (
                    i64::from(t.max_participants),
                    t.settings.waiting_list_enabled
                        && matches!(
                            t.status,
                            TournamentStatus::Draft | TournamentStatus::Registration
                        ),
                )
            })
            .unwrap_or((0, false))
    }

    /// Vérifie que l'équipe de tournoi a encore de la place pour `user_id` au rôle `role`.
    fn roster_room(&self, team_id: Uuid, user_id: Uuid, role: TeamRole) -> Result<(), StoreError> {
        let Some(settings) = self
            .tournament_teams
            .iter()
            .find(|t| t.id == team_id)
            .and_then(|team| self.tournaments.iter().find(|t| t.id == team.tournament_id))
            .map(|t| &t.settings)
        else {
            return Ok(());
        };
        let substitute = role == TeamRole::Substitute;
        let limit = if substitute {
            settings.team_max_substitutes
        } else {
            settings.team_max_starters
        };
        let Some(limit) = limit else {
            return Ok(());
        };
        let count = self
            .tournament_team_members
            .iter()
            .filter(|(team, m)| *team == team_id && m.user_id != user_id)
            .filter(|(_, m)| (m.role == TeamRole::Substitute) == substitute)
            .count();
        if i64::try_from(count).unwrap_or(i64::MAX) >= i64::from(limit) {
            return Err(StoreError::TeamRosterFull(limit));
        }
        Ok(())
    }

    /// Donne les tournois de `user_id` (supprimé) au plus ancien administrateur du tournoi,
    /// sinon au plus ancien administrateur global.
    fn hand_over_tournaments(&mut self, user_id: Uuid) {
        let owned: Vec<Uuid> = self
            .tournaments
            .iter()
            .filter(|t| t.owner_id == Some(user_id))
            .map(|t| t.id)
            .collect();
        for tournament_id in owned {
            let local = self
                .roles
                .iter()
                .filter(|(t, r)| {
                    *t == tournament_id && r.role == TournamentRole::Admin && r.user_id != user_id
                })
                .min_by(|(_, a), (_, b)| {
                    (&a.granted_at, a.user_id).cmp(&(&b.granted_at, b.user_id))
                })
                .map(|(_, r)| r.user_id);
            let successor = local.or_else(|| {
                self.users
                    .iter()
                    .find(|u| u.role == Role::Admin && u.id != user_id)
                    .map(|u| u.id)
            });
            let Some(successor) = successor else {
                // Comme `ON DELETE SET NULL` en base.
                if let Some(t) = self.tournaments.iter_mut().find(|t| t.id == tournament_id) {
                    t.owner_id = None;
                }
                continue;
            };
            self.roles
                .retain(|(t, r)| !(*t == tournament_id && r.user_id == successor));
            if let Some(t) = self.tournaments.iter_mut().find(|t| t.id == tournament_id) {
                t.owner_id = Some(successor);
            }
            self.role_audit.push((
                tournament_id,
                RoleAuditEntry {
                    id: Uuid::new_v4(),
                    actor_id: None,
                    action: RoleAuditAction::Transfer,
                    target_user_id: Some(successor),
                    role: None,
                    created_at: now_rfc3339(),
                },
            ));
        }
    }

    /// Promeut la liste d'attente dans l'ordre d'inscription, dans la limite de la capacité.
    fn promote(&mut self, tournament_id: Uuid) -> Vec<TournamentParticipant> {
        let Some(max) = self
            .tournaments
            .iter()
            .find(|t| t.id == tournament_id)
            .map(|t| i64::from(t.max_participants))
        else {
            return Vec::new();
        };
        let mut free = max - self.seats_used(tournament_id);
        let mut waiting: Vec<(String, Uuid)> = self
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .filter(|p| p.status == ParticipantStatus::Waitlisted)
            .map(|p| (p.registered_at.clone(), p.id))
            .collect();
        waiting.sort();
        let mut promoted = Vec::new();
        for (_, id) in waiting {
            if free <= 0 {
                break;
            }
            if let Some(p) = self.participants.iter_mut().find(|p| p.id == id) {
                p.status = ParticipantStatus::Registered;
                promoted.push(p.clone());
                free -= 1;
            }
        }
        promoted
    }

    fn audit(
        &mut self,
        tournament_id: Uuid,
        actor: Uuid,
        action: RoleAuditAction,
        target: Uuid,
        role: Option<TournamentRole>,
    ) {
        self.role_audit.push((
            tournament_id,
            RoleAuditEntry {
                id: Uuid::new_v4(),
                actor_id: Some(actor),
                action,
                target_user_id: Some(target),
                role,
                created_at: now_rfc3339(),
            },
        ));
    }

    /// Termine l'invitation ; sans `event`, c'est une expiration (sans auteur).
    fn close_invitation(
        &mut self,
        index: usize,
        status: InvitationStatus,
        event: Option<(InvitationEventKind, Uuid)>,
        now: &str,
    ) {
        let invitation = &mut self.invitations[index].0;
        invitation.status = status;
        invitation.updated_at = now.to_string();
        invitation.responded_at = Some(now.to_string());
        let id = invitation.id;
        match event {
            Some((kind, actor)) => self.record_invitation_event(id, kind, Some(actor)),
            None => self.record_invitation_event(id, InvitationEventKind::Expired, None),
        }
    }

    /// Crée l'adhésion ou l'inscription de `actor` en revalidant les règles de la ressource.
    fn apply_invitation(
        &mut self,
        invitation: &Invitation,
        actor: Uuid,
        now: &str,
    ) -> Result<(), StoreError> {
        // Une invitation à un compte ne s'accepte que par ce compte.
        if invitation
            .recipient_id
            .is_some_and(|recipient| recipient != actor)
            || !self.users.iter().any(|u| u.id == actor)
        {
            return Err(StoreError::InvitationUnavailable);
        }
        match invitation.kind {
            InvitationType::Team => {
                let role = invitation.role.filter(|r| *r != TeamRole::Owner);
                let Some(role) = role else {
                    return Err(StoreError::InvitationUnavailable);
                };
                if !self
                    .teams
                    .iter()
                    .any(|t| t.id == invitation.resource_id && t.owner_id == invitation.inviter_id)
                {
                    return Err(StoreError::InvitationUnavailable);
                }
                if self
                    .active_team_member(invitation.resource_id, actor)
                    .is_some()
                {
                    return Err(StoreError::AlreadyTeamMember);
                }
                self.team_members.push((
                    invitation.resource_id,
                    TeamMember {
                        user_id: actor,
                        role,
                        joined_at: now.to_string(),
                        left_at: None,
                    },
                ));
            }
            InvitationType::TournamentTeam => {
                let role = invitation.role.filter(|r| *r != TeamRole::Owner);
                let Some(role) = role else {
                    return Err(StoreError::InvitationUnavailable);
                };
                let Some((tournament_id, owner_id)) = self
                    .tournament_teams
                    .iter()
                    .find(|t| t.id == invitation.resource_id)
                    .map(|t| (t.tournament_id, t.owner_id))
                else {
                    return Err(StoreError::InvitationUnavailable);
                };
                if owner_id != invitation.inviter_id {
                    return Err(StoreError::InvitationUnavailable);
                }
                let editable = self.tournaments.iter().any(|t| {
                    t.id == tournament_id
                        && matches!(
                            t.status,
                            TournamentStatus::Draft | TournamentStatus::Registration
                        )
                });
                if !editable {
                    return Err(StoreError::InvitationUnavailable);
                }
                if self.player_registered(tournament_id, actor) {
                    return Err(StoreError::PlayerAlreadyRegistered);
                }
                self.roster_room(invitation.resource_id, actor, role)?;
                self.tournament_team_members.push((
                    invitation.resource_id,
                    TournamentTeamMember {
                        user_id: actor,
                        role,
                    },
                ));
            }
            InvitationType::Tournament => {
                let Some(tournament) = self
                    .tournaments
                    .iter()
                    .find(|t| t.id == invitation.resource_id)
                else {
                    return Err(StoreError::InvitationUnavailable);
                };
                let inviter_is_admin = self
                    .users
                    .iter()
                    .any(|user| user.id == invitation.inviter_id && user.role == Role::Admin);
                if tournament.participant_type != ParticipantType::Solo
                    || !inviter_is_admin
                    || !super::registration_open(
                        tournament.status,
                        tournament.registration_open_at.as_deref(),
                        tournament.registration_close_at.as_deref(),
                        now,
                    )
                {
                    return Err(StoreError::InvitationUnavailable);
                }
                let (tournament_id, max) = (tournament.id, tournament.max_participants);
                let policy = tournament.settings.registration_policy;
                let waiting_list = tournament.settings.waiting_list_enabled;
                let in_tournament = |p: &&TournamentParticipant| p.tournament_id == tournament_id;
                if self
                    .participants
                    .iter()
                    .filter(in_tournament)
                    .any(|p| p.user_id == Some(actor))
                {
                    return Err(StoreError::AlreadyParticipant);
                }
                let status = if policy == RegistrationPolicy::ApprovalRequired {
                    ParticipantStatus::Pending
                } else if self.seats_used(tournament_id) >= i64::from(max) {
                    if waiting_list {
                        ParticipantStatus::Waitlisted
                    } else {
                        return Err(StoreError::TournamentFull);
                    }
                } else {
                    ParticipantStatus::Registered
                };
                self.participants.push(TournamentParticipant {
                    id: Uuid::new_v4(),
                    tournament_id,
                    user_id: Some(actor),
                    tournament_team_id: None,
                    status,
                    registered_at: now.to_string(),
                    responses: super::no_responses(),
                    external_id: None,
                    display_name: None,
                });
            }
            InvitationType::Group => {
                let Some(group) = self.groups.iter_mut().find(|g| {
                    g.id == invitation.resource_id && g.owner_id == invitation.inviter_id
                }) else {
                    return Err(StoreError::InvitationUnavailable);
                };
                if group.member_ids.contains(&actor) {
                    return Err(StoreError::AlreadyGroupMember);
                }
                group.member_ids.push(actor);
            }
        }
        Ok(())
    }

    fn team_name_taken(&self, game_id: Uuid, name: &str, except: Option<Uuid>) -> bool {
        self.teams.iter().any(|t| {
            t.game_id == game_id
                && Some(t.id) != except
                && t.name.to_lowercase() == name.to_lowercase()
        })
    }

    fn active_team_member(&mut self, team_id: Uuid, user_id: Uuid) -> Option<&mut TeamMember> {
        self.team_members
            .iter_mut()
            .find(|(team, member)| {
                *team == team_id && member.user_id == user_id && member.left_at.is_none()
            })
            .map(|(_, member)| member)
    }

    /// Supprime l'équipe et ses membres ; ses copies de tournoi perdent leur origine.
    fn tournament_name_taken(&self, game_id: Uuid, name: &str, except: Option<Uuid>) -> bool {
        self.tournaments.iter().any(|t| {
            t.game_id == game_id
                && Some(t.id) != except
                && t.name.to_lowercase() == name.to_lowercase()
        })
    }

    /// Le barème d'un tournoi `ongoing` s'appuie sur la statistique (pour ce jeu, si précisé).
    fn stat_locked(&self, stat_id: Uuid, game_id: Option<Uuid>) -> bool {
        self.scoring_rules.iter().any(|rule| {
            rule.stat_id == stat_id
                && self.tournaments.iter().any(|t| {
                    t.id == rule.tournament_id
                        && t.status == TournamentStatus::Ongoing
                        && game_id.is_none_or(|id| t.game_id == id)
                })
        })
    }

    /// Remplace les participants du match ; ceux qui restent gardent leurs résultats.
    fn set_match_participants(&mut self, match_id: Uuid, participants: &[Uuid]) {
        self.match_participants
            .retain(|p| p.match_id != match_id || participants.contains(&p.participant_id));
        for id in participants {
            if !self
                .match_participants
                .iter()
                .any(|p| p.match_id == match_id && p.participant_id == *id)
            {
                self.match_participants
                    .push(empty_participant(match_id, *id));
            }
        }
    }

    fn apply_match_scores(&mut self, match_id: Uuid, scores: Vec<MatchScore>) {
        for score in scores {
            if let Some(p) = self
                .match_participants
                .iter_mut()
                .find(|p| p.match_id == match_id && p.participant_id == score.participant_id)
            {
                p.stats = score.stats;
                p.points = score.points;
                p.rank = score.rank;
                p.result = score.result;
                p.games_won = score.games_won;
                if score.slot.is_some() {
                    p.slot = score.slot;
                }
            }
        }
    }

    /// Place un participant dans un match, à l'emplacement demandé s'il est libre.
    fn place(&mut self, placement: Placement) {
        if self.match_participants.iter().any(|p| {
            p.match_id == placement.match_id && p.participant_id == placement.participant_id
        }) {
            return;
        }
        let mut member = empty_participant(placement.match_id, placement.participant_id);
        member.slot = placement.slot;
        self.match_participants.push(member);
    }

    fn remove_step(&mut self, id: Uuid) {
        self.steps.retain(|s| s.id != id);
        self.step_groups.retain(|g| g.step_id != id);
        self.step_participants.retain(|p| p.step_id != id);
        let doomed: Vec<Uuid> = self
            .matches
            .iter()
            .filter(|m| m.step_id == id)
            .map(|m| m.id)
            .collect();
        for match_id in doomed {
            self.remove_match(match_id);
        }
    }

    /// La partie est en cours et son match accepte encore des résultats.
    fn open_game(&self, game_id: Uuid) -> Result<(), StoreError> {
        let game = self.match_games.iter().find(|g| g.id == game_id);
        let open = game.is_some_and(|g| {
            g.status == MatchStatus::Ongoing
                && !self
                    .match_workflows
                    .get(&g.match_id)
                    .is_some_and(MatchWorkflow::requires_decision)
                && self.matches.iter().any(|m| {
                    m.id == g.match_id
                        && matches!(m.status, MatchStatus::Scheduled | MatchStatus::Ongoing)
                })
        });
        if open {
            Ok(())
        } else {
            Err(StoreError::MatchState)
        }
    }

    fn finish_game_in(&mut self, finish: GameFinish) -> Result<MatchGame, StoreError> {
        self.open_game(finish.game_id)?;
        let now = now_rfc3339();
        let game = self
            .match_games
            .iter_mut()
            .find(|g| g.id == finish.game_id)
            .ok_or(StoreError::MatchState)?;
        apply_game_scores(game, finish.scores);
        game.status = MatchStatus::Finished;
        game.ended_at = Some(now.clone());
        game.updated_at = now;
        Ok(game.clone())
    }

    fn remove_match(&mut self, id: Uuid) {
        self.match_workflows.remove(&id);
        self.match_evidence
            .retain(|_, evidence| evidence.match_id != id);
        self.match_games.retain(|g| g.match_id != id);
        self.matches.retain(|m| m.id != id);
        self.match_participants.retain(|p| p.match_id != id);
        for m in &mut self.matches {
            if m.next_match_id == Some(id) {
                m.next_match_id = None;
            }
            if m.loser_next_match_id == Some(id) {
                m.loser_next_match_id = None;
            }
        }
    }

    /// Empreinte de tout le contenu d'un tournoi (voir `AuthStore::tournament_digest`).
    fn tournament_digest(&self, id: Uuid) -> String {
        use sha2::{Digest, Sha256};
        let steps: HashSet<Uuid> = self
            .steps
            .iter()
            .filter(|s| s.tournament_id == id)
            .map(|s| s.id)
            .collect();
        let matches: Vec<&Match> = self
            .matches
            .iter()
            .filter(|m| steps.contains(&m.step_id))
            .collect();
        let match_ids: HashSet<Uuid> = matches.iter().map(|m| m.id).collect();
        let participants: Vec<_> = self
            .participants
            .iter()
            .filter(|p| p.tournament_id == id)
            .collect();
        let mut points: Vec<_> = participants
            .iter()
            .filter_map(|p| self.points.get(&p.id).map(|v| (p.id, *v)))
            .collect();
        points.sort_by_key(|(id, _)| *id);
        let mut workflows: Vec<_> = self
            .match_workflows
            .iter()
            .filter(|(m, _)| match_ids.contains(m))
            .collect();
        workflows.sort_by_key(|(m, _)| **m);
        let mut archived: Vec<_> = self
            .archived_matches
            .iter()
            .filter(|m| match_ids.contains(m))
            .collect();
        archived.sort();
        let content = format!(
            "{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}",
            self.tournaments.iter().find(|t| t.id == id),
            self.scoring_rules
                .iter()
                .filter(|r| r.tournament_id == id)
                .collect::<Vec<_>>(),
            participants,
            points,
            self.tournament_teams
                .iter()
                .filter(|t| t.tournament_id == id)
                .collect::<Vec<_>>(),
            self.tournament_team_members
                .iter()
                .filter(|(team, _)| {
                    self.tournament_teams
                        .iter()
                        .any(|t| t.id == *team && t.tournament_id == id)
                })
                .collect::<Vec<_>>(),
            self.steps
                .iter()
                .filter(|s| steps.contains(&s.id))
                .collect::<Vec<_>>(),
            self.step_groups
                .iter()
                .filter(|g| steps.contains(&g.step_id))
                .collect::<Vec<_>>(),
            self.step_participants
                .iter()
                .filter(|p| steps.contains(&p.step_id))
                .collect::<Vec<_>>(),
            matches,
            self.match_participants
                .iter()
                .filter(|p| match_ids.contains(&p.match_id))
                .collect::<Vec<_>>(),
            self.match_games
                .iter()
                .filter(|g| match_ids.contains(&g.match_id))
                .collect::<Vec<_>>(),
            workflows,
            archived,
        );
        format!("{:x}", Sha256::digest(content.as_bytes()))
    }

    /// Écrit tout le plan d'import ; l'appelant restaure l'état en cas d'erreur.
    fn apply_import(&mut self, plan: ImportPlan) -> Result<Vec<(Tournament, bool)>, StoreError> {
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
            let existing = self
                .tournaments
                .iter()
                .find(|t| {
                    t.game_id == game_id
                        && t.name.to_lowercase() == import.input.name.to_lowercase()
                })
                .cloned();
            if existing.as_ref().is_some_and(|t| {
                matches!(
                    t.status,
                    TournamentStatus::Ongoing | TournamentStatus::Finished
                )
            }) {
                return Err(StoreError::TournamentLocked);
            }
            if existing.as_ref().map(|t| self.tournament_digest(t.id)) != expected {
                return Err(StoreError::ImportStale);
            }
            let doomed_steps: Vec<Uuid> = existing
                .as_ref()
                .map(|t| {
                    self.steps
                        .iter()
                        .filter(|s| s.tournament_id == t.id)
                        .map(|s| s.id)
                        .collect()
                })
                .unwrap_or_default();
            if self.matches.iter().any(|m| {
                doomed_steps.contains(&m.step_id)
                    && self
                        .match_workflows
                        .get(&m.id)
                        .is_some_and(|w| !w.history.is_empty())
            }) {
                return Err(StoreError::InvalidPlan(AUDITED_MATCHES.into()));
            }
            let (saved, created) = self.upsert_tournament(import);
            let id = saved.id;
            for step_id in doomed_steps {
                self.remove_step(step_id);
            }
            let doomed_teams: Vec<Uuid> = self
                .tournament_teams
                .iter()
                .filter(|t| t.tournament_id == id)
                .map(|t| t.id)
                .collect();
            self.tournament_teams.retain(|t| t.tournament_id != id);
            self.tournament_team_members
                .retain(|(team, _)| !doomed_teams.contains(team));
            let now = now_rfc3339();
            let mut team_ids = Vec::with_capacity(teams.len());
            for team in teams {
                let team_id = Uuid::new_v4();
                if let Some(origin) = team.origin
                    && self
                        .tournament_teams
                        .iter()
                        .any(|t| t.tournament_id == id && t.team_id == Some(origin))
                {
                    return Err(StoreError::TeamAlreadyRegistered);
                }
                self.tournament_teams.push(TournamentTeam {
                    id: team_id,
                    tournament_id: id,
                    team_id: team.origin,
                    name: team.name,
                    tag: team.tag,
                    picture_url: team.picture_url,
                    owner_id: team.owner_id,
                    created_at: now.clone(),
                });
                self.tournament_team_members.extend(
                    team.members
                        .into_iter()
                        .map(|(user_id, role)| (team_id, TournamentTeamMember { user_id, role })),
                );
                team_ids.push(team_id);
            }
            let whos: Vec<Option<Entrant>> = participants.iter().map(|p| p.entrant()).collect();
            let ids = self.replace_participants(
                id,
                participants
                    .into_iter()
                    .map(|p| p.into_import(&team_ids))
                    .collect(),
            );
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
                if self
                    .steps
                    .iter()
                    .any(|s| s.tournament_id == id && s.position == step_plan.definition.position)
                {
                    return Err(StoreError::StepPositionTaken);
                }
                let step_id = Uuid::new_v4();
                let definition = step_plan.definition;
                self.steps.push(Step {
                    id: step_id,
                    tournament_id: id,
                    position: definition.position,
                    format: definition.format,
                    match_type: definition.match_type,
                    group_count: definition.group_count,
                    group_size: definition.group_size,
                    matches_per_group: definition.matches_per_group,
                    advance_per_group: definition.advance_per_group,
                    tiebreak: definition.tiebreak,
                    rules: definition.rules,
                    status: step_plan.status,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                });
                if step_plan.status == StepStatus::Pending {
                    continue;
                }
                let mut seeds = HashSet::new();
                let mut group_ids = HashMap::new();
                for (index, members) in step_plan.groups.iter().enumerate() {
                    let rank = i32::try_from(index + 1).unwrap_or(i32::MAX);
                    let group_id = Uuid::new_v4();
                    self.step_groups.push(StepGroup {
                        id: group_id,
                        step_id,
                        index: rank,
                    });
                    group_ids.insert(rank, group_id);
                    for member in members {
                        if let Some(seed) = member.seed
                            && !seeds.insert(seed)
                        {
                            return Err(StoreError::Other(
                                "tête de série déjà prise dans l'étape".into(),
                            ));
                        }
                        self.step_participants.push(StepParticipant {
                            step_id,
                            participant_id: resolve(&member.who)?,
                            group_id,
                            points: member.points,
                            final_rank: member.final_rank,
                            status: member.status,
                            seed: member.seed,
                        });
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
                self.replace_step_matches(step_id, game_id, imports)?;
            }
            result.push((saved, created));
        }
        Ok(result)
    }

    /// Crée ou met à jour (par jeu et nom) un tournoi et remplace son barème. Le propriétaire et
    /// le statut de modèle d'un tournoi existant ne changent pas.
    fn upsert_tournament(&mut self, import: TournamentImport) -> (Tournament, bool) {
        let TournamentImport {
            input,
            status,
            rules,
        } = import;
        let now = now_rfc3339();
        let existing = self.tournaments.iter().position(|t| {
            t.game_id == input.game_id && t.name.to_lowercase() == input.name.to_lowercase()
        });
        let (tournament, created) = match existing {
            Some(index) => {
                let t = &mut self.tournaments[index];
                t.name = input.name;
                t.description = input.description;
                t.start_date = input.start_date;
                t.end_date = input.end_date;
                t.registration_open_at = input.registration_open_at;
                t.registration_close_at = input.registration_close_at;
                t.participant_type = input.participant_type;
                t.max_participants = input.max_participants;
                t.team_scoring_mode = input.team_scoring_mode;
                t.team_scoring_n = input.team_scoring_n;
                t.settings = input.settings;
                t.status = status;
                t.updated_at = now;
                (t.clone(), false)
            }
            None => {
                let t = Tournament {
                    picture_url: None,
                    id: Uuid::new_v4(),
                    game_id: input.game_id,
                    name: input.name,
                    description: input.description,
                    start_date: input.start_date,
                    end_date: input.end_date,
                    registration_open_at: input.registration_open_at,
                    registration_close_at: input.registration_close_at,
                    participant_type: input.participant_type,
                    max_participants: input.max_participants,
                    team_scoring_mode: input.team_scoring_mode,
                    team_scoring_n: input.team_scoring_n,
                    settings: input.settings,
                    status,
                    owner_id: input.owner_id,
                    is_template: false,
                    check_in_settled_at: None,
                    created_at: now.clone(),
                    updated_at: now,
                };
                self.tournaments.push(t.clone());
                (t, true)
            }
        };
        self.scoring_rules
            .retain(|r| r.tournament_id != tournament.id);
        self.scoring_rules
            .extend(rules.into_iter().map(|rule| ScoringRule {
                id: Uuid::new_v4(),
                tournament_id: tournament.id,
                stat_id: rule.stat_id,
                mode: rule.definition.mode,
                coefficient: rule.definition.coefficient,
                points_table: rule.definition.points_table,
            }));
        (tournament, created)
    }

    /// Remplace les inscrits du tournoi ; renvoie leurs identifiants, dans l'ordre donné.
    fn replace_participants(
        &mut self,
        tournament_id: Uuid,
        participants: Vec<ParticipantImport>,
    ) -> Vec<Uuid> {
        let replaced: Vec<Uuid> = self
            .participants
            .iter()
            .filter(|p| p.tournament_id == tournament_id)
            .map(|p| p.id)
            .collect();
        self.step_participants
            .retain(|p| !replaced.contains(&p.participant_id));
        self.match_participants
            .retain(|p| !replaced.contains(&p.participant_id));
        self.participants
            .retain(|p| p.tournament_id != tournament_id);
        let now = now_rfc3339();
        let mut ids = Vec::with_capacity(participants.len());
        for p in participants {
            let id = Uuid::new_v4();
            ids.push(id);
            self.participants.push(TournamentParticipant {
                id,
                tournament_id,
                user_id: p.user_id,
                tournament_team_id: p.tournament_team_id,
                status: p.status,
                registered_at: p.registered_at.unwrap_or_else(|| now.clone()),
                responses: p.responses,
                external_id: None,
                display_name: None,
            });
        }
        ids
    }

    /// Remplace les matchs de l'étape `step_id` (qui existe) par `matches`. Des matchs qui ont un
    /// historique d'audit ne se remplacent pas.
    fn replace_step_matches(
        &mut self,
        step_id: Uuid,
        game_id: Uuid,
        matches: Vec<MatchImport>,
    ) -> Result<(), StoreError> {
        let doomed: Vec<Uuid> = self
            .matches
            .iter()
            .filter(|m| m.step_id == step_id)
            .map(|m| m.id)
            .collect();
        if doomed.iter().any(|id| {
            self.match_workflows
                .get(id)
                .is_some_and(|w| !w.history.is_empty())
        }) {
            return Err(StoreError::Other(AUDITED_MATCHES.into()));
        }
        for id in doomed {
            self.remove_match(id);
        }
        let ids: Vec<Uuid> = matches.iter().map(|_| Uuid::new_v4()).collect();
        let now = now_rfc3339();
        for (index, import) in matches.into_iter().enumerate() {
            if let Some(schedule) = import.schedule {
                self.match_workflows.insert(
                    ids[index],
                    MatchWorkflow {
                        revision: 1,
                        schedule,
                        ..Default::default()
                    },
                );
            }
            self.matches.push(Match {
                id: ids[index],
                game_id,
                step_id,
                group_id: import.group_id,
                round: import.round,
                bracket: import.bracket,
                next_match_id: import.next.and_then(|next| ids.get(next).copied()),
                number: import.number,
                next_slot: import.next_slot,
                loser_next_match_id: import.loser_next.and_then(|next| ids.get(next).copied()),
                loser_next_slot: import.loser_next_slot,
                best_of: import.best_of,
                scheduled_at: import.scheduled_at,
                started_at: import.started_at,
                ended_at: import.ended_at,
                status: import.status,
                created_at: now.clone(),
                updated_at: now.clone(),
            });
            for score in import.participants {
                self.match_participants.push(MatchParticipant {
                    match_id: ids[index],
                    participant_id: score.participant_id,
                    stats: score.stats,
                    points: score.points,
                    rank: score.rank,
                    result: score.result,
                    slot: score.slot,
                    games_won: score.games_won,
                });
            }
            for (number, game) in import.games.into_iter().enumerate() {
                self.match_games.push(MatchGame {
                    id: Uuid::new_v4(),
                    match_id: ids[index],
                    number: i32::try_from(number + 1).unwrap_or(i32::MAX),
                    status: game.status,
                    attributes: game.attributes,
                    started_at: game.started_at,
                    ended_at: game.ended_at,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    participants: game
                        .participants
                        .into_iter()
                        .map(game_participant)
                        .collect(),
                });
            }
        }
        Ok(())
    }

    /// Crée les groupes et les participants d'une étape `pending` et la passe en `ongoing`.
    fn start_step(&mut self, start: StepStart) -> Result<Option<Step>, StoreError> {
        let Some(step) = self.steps.iter().find(|s| s.id == start.step_id) else {
            return Ok(None);
        };
        if step.status != StepStatus::Pending {
            return Err(StoreError::StepState);
        }
        let tournament_id = step.tournament_id;
        for ids in &start.groups {
            for id in ids {
                let enrolled = self
                    .participants
                    .iter()
                    .any(|p| p.id == *id && p.tournament_id == tournament_id);
                if !enrolled {
                    return Err(StoreError::Other(format!("inscrit {id} hors du tournoi")));
                }
            }
        }
        let seed_of = |id: &Uuid| {
            start
                .seeds
                .iter()
                .position(|s| s == id)
                .and_then(|p| i32::try_from(p + 1).ok())
        };
        for (index, ids) in start.groups.iter().enumerate() {
            let group = StepGroup {
                id: Uuid::new_v4(),
                step_id: start.step_id,
                index: i32::try_from(index + 1).unwrap_or(i32::MAX),
            };
            for id in ids {
                self.step_participants.push(StepParticipant {
                    step_id: start.step_id,
                    participant_id: *id,
                    group_id: group.id,
                    points: 0.0,
                    final_rank: None,
                    status: StepParticipantStatus::In,
                    seed: seed_of(id),
                });
            }
            self.step_groups.push(group);
        }
        Ok(self.set_step_status(start.step_id, StepStatus::Ongoing))
    }

    fn set_step_status(&mut self, id: Uuid, status: StepStatus) -> Option<Step> {
        let step = self.steps.iter_mut().find(|s| s.id == id)?;
        step.status = status;
        step.updated_at = now_rfc3339();
        Some(step.clone())
    }

    fn remove_tournament(&mut self, id: Uuid) {
        self.tournaments.retain(|t| t.id != id);
        self.scoring_rules.retain(|r| r.tournament_id != id);
        self.participants.retain(|p| p.tournament_id != id);
        self.roles.retain(|(t, _)| *t != id);
        self.tournament_invitations.retain(|(t, _)| *t != id);
        self.role_audit.retain(|(t, _)| *t != id);
        let steps: Vec<Uuid> = self
            .steps
            .iter()
            .filter(|s| s.tournament_id == id)
            .map(|s| s.id)
            .collect();
        for step in steps {
            self.remove_step(step);
        }
        let doomed: Vec<Uuid> = self
            .tournament_teams
            .iter()
            .filter(|t| t.tournament_id == id)
            .map(|t| t.id)
            .collect();
        self.tournament_teams.retain(|t| t.tournament_id != id);
        self.tournament_team_members
            .retain(|(team, _)| !doomed.contains(team));
    }

    fn remove_team(&mut self, id: Uuid) {
        self.teams.retain(|t| t.id != id);
        self.team_members.retain(|(team, _)| *team != id);
        for copy in &mut self.tournament_teams {
            if copy.team_id == Some(id) {
                copy.team_id = None;
            }
        }
    }

    fn player_registered(&self, tournament_id: Uuid, user_id: Uuid) -> bool {
        self.tournament_team_members.iter().any(|(team, member)| {
            member.user_id == user_id
                && self
                    .tournament_teams
                    .iter()
                    .any(|t| t.id == *team && t.tournament_id == tournament_id)
        })
    }

    /// Oublie les options des liaisons (statistique, jeu) qui n'existent plus.
    fn prune_options(&mut self) {
        let links = &self.stat_games;
        self.stat_options.retain(|key, _| links.contains(key));
    }

    fn upsert_stat(&mut self, input: StatInput) -> (Stat, bool) {
        if let Some(stat) = self.stats.iter_mut().find(|s| s.key == input.key) {
            stat.name = input.name;
            stat.kind = input.kind;
            stat.scope = input.scope;
            return (stat.clone(), false);
        }
        let stat = Stat {
            id: Uuid::new_v4(),
            name: input.name,
            key: input.key,
            kind: input.kind,
            scope: input.scope,
            options: Vec::new(),
        };
        self.stats.push(stat.clone());
        (stat, true)
    }
}

fn empty_participant(match_id: Uuid, participant_id: Uuid) -> MatchParticipant {
    MatchParticipant {
        match_id,
        participant_id,
        stats: serde_json::json!({}),
        points: 0.0,
        rank: None,
        result: None,
        slot: None,
        games_won: None,
    }
}

fn empty_score(participant_id: Uuid) -> MatchScore {
    MatchScore {
        participant_id,
        stats: serde_json::json!({}),
        points: 0.0,
        rank: None,
        result: None,
        games_won: None,
        slot: None,
    }
}

fn game_participant(score: MatchScore) -> MatchGameParticipant {
    MatchGameParticipant {
        participant_id: score.participant_id,
        stats: score.stats,
        points: score.points,
        rank: score.rank,
        result: score.result,
    }
}

fn apply_game_scores(game: &mut MatchGame, scores: Vec<MatchScore>) {
    for score in scores {
        if let Some(p) = game
            .participants
            .iter_mut()
            .find(|p| p.participant_id == score.participant_id)
        {
            *p = game_participant(score);
        }
    }
}

fn sort_stats(stats: &mut [Stat]) {
    stats.sort_by_key(|s| (s.name.to_lowercase(), s.id));
}
