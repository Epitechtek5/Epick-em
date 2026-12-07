use super::super::agenda::AgendaWindow;
use super::super::{AgendaFilter, AgendaMatch, StoreError, now_rfc3339};
use super::PgStore;
use uuid::Uuid;

// The same authorization predicate scopes both native rows and external projection lookups.
const SCOPE: &str = include_str!("agenda_scope.sql");
const PAGE: &str = include_str!("agenda_page.sql");

impl PgStore {
    pub(super) async fn agenda_page(
        &self,
        user: Uuid,
        f: &AgendaFilter,
    ) -> Result<Vec<AgendaMatch>, StoreError> {
        let mut window = AgendaWindow::new(f);
        let rows = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!("{SCOPE}{PAGE}")))
            .bind(user)
            .bind(f.tournament_id)
            .bind(f.game_id)
            .bind(f.status.map(|s| s.as_str()))
            .bind(&f.from)
            .bind(&f.until)
            .bind(f.after.as_ref().map(|(_, id)| *id))
            .bind(f.after.as_ref().and_then(|(at, _)| at.as_deref()))
            .bind(f.mine)
            .bind(f.predictable)
            .bind((f.limit + 1) as i64)
            .fetch_all(&self.pool)
            .await?;
        for row in rows {
            window
                .insert(serde_json::from_str(&row).map_err(|e| StoreError::Other(e.to_string()))?);
        }
        // External entrants do not have a local account or team.
        if !f.mine {
            let sources = sqlx::query_as::<_, (Uuid, String, String)>(sqlx::AssertSqlSafe(
                format!("{SCOPE} SELECT id, name, game_name FROM visible WHERE imported"),
            ))
            .bind(user)
            .bind(f.tournament_id)
            .bind(f.game_id)
            .fetch_all(&self.pool)
            .await?;
            let now = now_rfc3339();
            for (id, name, game) in sources {
                if let Some(model) = self.imports.tournament(id).await {
                    window.add_import(&model, &name, &game, &now);
                }
            }
        }
        Ok(window.finish())
    }
}
