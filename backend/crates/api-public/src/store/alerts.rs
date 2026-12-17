//! Alertes des spectateurs : tournois et matchs suivis, boîte de réception (lu / non lu) et
//! échéances des rappels.

use async_trait::async_trait;
use serde::Serialize;
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use super::StoreError;
use super::pickem::Question;

/// Tournoi (`match_id` nul) ou match suivi par un spectateur.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Follow {
    pub tournament_id: Uuid,
    /// Match suivi ; absent quand c'est tout le tournoi qui est suivi.
    pub match_id: Option<Uuid>,
    pub created_at: String,
    #[serde(skip)]
    pub user_id: Uuid,
}

/// Fait à inscrire dans la boîte de réception d'un compte.
#[derive(Debug, Clone)]
pub struct NewInboxItem {
    pub user_id: Uuid,
    pub kind: String,
    pub category: String,
    /// Clé du fait : un même fait n'entre qu'une fois.
    pub key: String,
    pub payload: Value,
    pub path: Option<String>,
}

/// Élément de la boîte de réception.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct InboxItem {
    pub id: Uuid,
    /// Type d'événement du catalogue (`prediction.points`, `award.granted`, …).
    pub kind: String,
    pub category: String,
    /// Identifiants et valeurs du fait (match, question, ligne d'historique, raison…).
    #[schema(value_type = Object)]
    pub payload: Value,
    /// Page à ouvrir.
    pub path: Option<String>,
    pub created_at: String,
    /// `null` tant que l'élément n'est pas lu.
    pub read_at: Option<String>,
    #[serde(skip)]
    pub key: String,
}

/// Match dont le pronostic se ferme bientôt.
#[derive(Debug, Clone, PartialEq)]
pub struct DueMatch {
    pub match_id: Uuid,
    pub tournament_id: Uuid,
    pub tournament_name: String,
    pub step_id: Uuid,
    /// Heure de fermeture (heure prévue du match).
    pub locks_at: String,
}

/// Question de Pick'em dont les réponses se ferment bientôt.
#[derive(Debug, Clone, PartialEq)]
pub struct DueQuestion {
    pub question: Question,
    pub tournament_name: String,
}

/// Persistance des alertes des spectateurs.
#[async_trait]
pub trait AlertStore: Send + Sync {
    /// Suit le tournoi ou l'un de ses matchs ; `false` s'il l'était déjà.
    async fn follow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError>;

    /// Ne suit plus ; `false` s'il ne suivait pas.
    async fn unfollow(
        &self,
        user_id: Uuid,
        tournament_id: Uuid,
        match_id: Option<Uuid>,
    ) -> Result<bool, StoreError>;

    /// Suivis du compte, du plus récent au plus ancien.
    async fn list_follows(&self, user_id: Uuid) -> Result<Vec<Follow>, StoreError>;

    /// Tous les suivis d'un tournoi : le tournoi lui-même et chacun de ses matchs.
    async fn tournament_follows(&self, tournament_id: Uuid) -> Result<Vec<Follow>, StoreError>;

    /// Inscrit le fait ; `false` s'il y était déjà (même compte, même clé).
    async fn record_inbox(&self, item: NewInboxItem) -> Result<bool, StoreError>;

    /// Boîte du compte, du plus récent au plus ancien.
    async fn list_inbox(
        &self,
        user_id: Uuid,
        unread_only: bool,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<InboxItem>, StoreError>;

    /// Non-lus du compte par catégorie (les catégories sans non-lu sont absentes).
    async fn unread_counts(&self, user_id: Uuid) -> Result<Vec<(String, i64)>, StoreError>;

    /// Marque lu (sans changer une date de lecture déjà posée) ; `false` si l'élément n'est pas
    /// au compte.
    async fn mark_inbox_read(&self, user_id: Uuid, id: Uuid) -> Result<bool, StoreError>;

    /// Marque lus tous les non-lus du compte ; renvoie leur nombre.
    async fn mark_all_inbox_read(&self, user_id: Uuid) -> Result<u64, StoreError>;

    /// Marque lu l'élément de clé `key`, s'il existe et n'est pas lu.
    async fn mark_inbox_key_read(&self, user_id: Uuid, key: &str) -> Result<bool, StoreError>;

    /// Matchs programmés dont l'heure prévue tombe dans `]from, to]`, hors tournois terminés ou
    /// annulés et matchs archivés.
    async fn due_match_reminders(&self, from: &str, to: &str) -> Result<Vec<DueMatch>, StoreError>;

    /// Questions ouvertes (`opens_at <= from`) dont la fermeture tombe dans `]from, to]`, hors
    /// tournois terminés ou annulés et Pick'em déjà verrouillés.
    async fn due_question_reminders(
        &self,
        from: &str,
        to: &str,
    ) -> Result<Vec<DueQuestion>, StoreError>;
}
