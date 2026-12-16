//! Saisons, groupes d'amis, historique des points et récompenses des spectateurs.
//!
//! Les points restent ceux des pronostics et du Pick'em ([`pickem`](super::pickem)) : une saison
//! ou un groupe n'est qu'un filtre sur ces totaux. L'historique (`score_ledger`) est écrit par
//! la résolution, une ligne par issue qui change ; les récompenses sont recalculées depuis l'état
//! à chaque résolution puis alignées ([`SpectatorStore::sync_awards`]).

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use utoipa::ToSchema;
use uuid::Uuid;

use super::StoreError;
use super::pickem::PickOutcome;
use super::tournaments::text_enum;

/// Saison : un classement commun à plusieurs tournois.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Season {
    pub id: Uuid,
    pub name: String,
    /// Horodatages RFC 3339 en UTC.
    pub starts_at: String,
    pub ends_at: String,
    /// Tournois de la saison.
    pub tournament_ids: Vec<Uuid>,
    pub created_at: String,
    pub updated_at: String,
}

/// Saison à créer ou à modifier (les dates sont déjà validées).
#[derive(Debug, Clone)]
pub struct SeasonInput {
    pub name: String,
    pub starts_at: String,
    pub ends_at: String,
}

/// Groupe privé d'amis spectateurs.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Group {
    pub id: Uuid,
    pub name: String,
    pub owner_id: Uuid,
    /// Membres, du plus ancien au plus récent ; le propriétaire en fait partie.
    pub member_ids: Vec<Uuid>,
    pub created_at: String,
    pub updated_at: String,
}

text_enum! {
    /// Ce qui a été noté : un pronostic de match ou une réponse de Pick'em.
    LedgerSource, "source d'historique", {
        Prediction => "prediction",
        Answer => "answer",
    }
}

text_enum! {
    /// Pourquoi les points ont changé : `result` (un pronostic en attente est tranché),
    /// `correction` (un pronostic déjà tranché change) ou `cancelled` (il ne compte plus).
    LedgerReason, "raison d'historique", {
        Result => "result",
        Correction => "correction",
        Cancelled => "cancelled",
    }
}

impl LedgerReason {
    /// Raison déduite des issues avant et après le changement.
    pub fn between(old: PickOutcome, new: PickOutcome) -> Self {
        if new == PickOutcome::Void {
            Self::Cancelled
        } else if old == PickOutcome::Pending {
            Self::Result
        } else {
            Self::Correction
        }
    }
}

/// Une ligne de l'historique des points d'un spectateur.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct LedgerEntry {
    /// Rang croissant : curseur de reprise après une reconnexion.
    pub id: i64,
    pub user_id: Uuid,
    pub tournament_id: Uuid,
    pub source: LedgerSource,
    /// Pronostic ou réponse noté.
    pub source_id: Uuid,
    /// Match (pronostic) ou question (réponse).
    pub subject_id: Uuid,
    pub old_outcome: PickOutcome,
    pub new_outcome: PickOutcome,
    pub old_points: f64,
    pub new_points: f64,
    pub reason: LedgerReason,
    /// Révision des données de compétition qui a produit le changement, quand elle est connue.
    pub revision: Option<String>,
    pub created_at: String,
}

/// Filtre de l'historique.
#[derive(Debug, Clone, Default)]
pub struct LedgerQuery {
    pub user_id: Option<Uuid>,
    pub tournament_id: Option<Uuid>,
    /// Lignes d'`id` strictement supérieur.
    pub after: i64,
    pub limit: i64,
}

text_enum! {
    /// Nature d'une récompense : `best_predictor` (meilleur pronostiqueur d'un tournoi terminé,
    /// titre partagé par les ex æquo) ou `streak` (série de pronostics justes d'affilée, `level`
    /// est le palier atteint).
    AwardKind, "récompense", {
        BestPredictor => "best_predictor",
        Streak => "streak",
    }
}

/// Récompense méritée d'après l'état courant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct NewAward {
    pub user_id: Uuid,
    pub tournament_id: Uuid,
    pub kind: AwardKind,
    pub level: i32,
}

impl PartialOrd for AwardKind {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for AwardKind {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.as_str().cmp(other.as_str())
    }
}

/// Récompense enregistrée.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Award {
    pub id: Uuid,
    pub user_id: Uuid,
    pub tournament_id: Uuid,
    pub kind: AwardKind,
    /// Palier d'une série ; `0` pour un titre.
    pub level: i32,
    pub awarded_at: String,
    /// Instant de la révocation par une correction ; `null` tant qu'elle est acquise.
    pub revoked_at: Option<String>,
}

/// Récompenses qui ont changé lors d'un alignement.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AwardChanges {
    /// Créées ou rétablies.
    pub granted: Vec<Award>,
    /// Retirées par une correction.
    pub revoked: Vec<Award>,
}

/// Persistance des saisons, groupes, historique et récompenses.
#[async_trait]
pub trait SpectatorStore: Send + Sync {
    async fn create_season(&self, input: SeasonInput) -> Result<Season, StoreError>;

    async fn find_season(&self, id: Uuid) -> Result<Option<Season>, StoreError>;

    /// Saisons, de la plus récente à la plus ancienne.
    async fn list_seasons(&self) -> Result<Vec<Season>, StoreError>;

    async fn update_season(
        &self,
        id: Uuid,
        input: SeasonInput,
    ) -> Result<Option<Season>, StoreError>;

    async fn delete_season(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Rattache le tournoi à la saison (il quitte sa saison précédente).
    async fn add_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<Option<Season>, StoreError>;

    /// Retire le tournoi de la saison ; `false` s'il n'y était pas.
    async fn remove_season_tournament(
        &self,
        season_id: Uuid,
        tournament_id: Uuid,
    ) -> Result<bool, StoreError>;

    /// Crée le groupe ; son propriétaire en est le premier membre.
    async fn create_group(&self, owner_id: Uuid, name: String) -> Result<Group, StoreError>;

    async fn find_group(&self, id: Uuid) -> Result<Option<Group>, StoreError>;

    /// Groupes dont le compte est membre, par date de création.
    async fn list_user_groups(&self, user_id: Uuid) -> Result<Vec<Group>, StoreError>;

    async fn rename_group(&self, id: Uuid, name: String) -> Result<Option<Group>, StoreError>;

    async fn delete_group(&self, id: Uuid) -> Result<bool, StoreError>;

    /// Retire le membre ; `false` s'il n'y était pas.
    async fn remove_group_member(&self, group_id: Uuid, user_id: Uuid) -> Result<bool, StoreError>;

    /// Historique des points, par `id` croissant.
    async fn list_ledger(&self, query: LedgerQuery) -> Result<Vec<LedgerEntry>, StoreError>;

    /// Aligne les récompenses d'un tournoi sur `earned` : crée celles qui manquent, rétablit
    /// celles qui avaient été révoquées, révoque celles qui ne sont plus méritées. Ne renvoie que
    /// ce qui a changé : rejouer la résolution n'annonce rien deux fois.
    async fn sync_awards(
        &self,
        tournament_id: Uuid,
        earned: Vec<NewAward>,
    ) -> Result<AwardChanges, StoreError>;

    /// Récompenses d'un tournoi ou d'un compte (au moins l'un des deux), révoquées comprises si
    /// `include_revoked`.
    async fn list_awards(
        &self,
        tournament_id: Option<Uuid>,
        user_id: Option<Uuid>,
        include_revoked: bool,
    ) -> Result<Vec<Award>, StoreError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reasons_follow_the_outcomes() {
        use PickOutcome::*;
        assert_eq!(
            LedgerReason::between(Pending, Correct),
            LedgerReason::Result
        );
        assert_eq!(
            LedgerReason::between(Correct, Incorrect),
            LedgerReason::Correction
        );
        assert_eq!(
            LedgerReason::between(Correct, Pending),
            LedgerReason::Correction
        );
        assert_eq!(
            LedgerReason::between(Pending, Void),
            LedgerReason::Cancelled
        );
        for text in ["prediction", "answer"] {
            assert_eq!(text.parse::<LedgerSource>().unwrap().as_str(), text);
        }
        for text in ["result", "correction", "cancelled"] {
            assert_eq!(text.parse::<LedgerReason>().unwrap().as_str(), text);
        }
        for text in ["best_predictor", "streak"] {
            assert_eq!(text.parse::<AwardKind>().unwrap().as_str(), text);
        }
        assert!("trophy".parse::<AwardKind>().is_err());
        assert!(AwardKind::BestPredictor < AwardKind::Streak);
    }
}
