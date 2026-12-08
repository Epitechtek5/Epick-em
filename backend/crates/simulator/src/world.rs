//! Monde d'une exécution : API, organisateur, joueurs, spectateurs, seed et vitesse.

use crate::actors::Session;
use crate::client::{Api, SimError, SimResult};
use crate::rng::Rng;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Vitesse de jeu : `1` pour le temps réel, `n` pour aller `n` fois plus vite.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Speed(pub u32);

/// Fenêtre de pronostic d'une vague de matchs, en temps réel.
const REALTIME_WINDOW: Duration = Duration::from_secs(120);
/// Plus courte fenêtre admise, quelle que soit la vitesse : le temps que les spectateurs écrivent.
const MIN_WINDOW: Duration = Duration::from_secs(2);

impl Speed {
    /// `realtime` ou `xN` (`x60`).
    pub fn parse(text: &str) -> SimResult<Self> {
        if text == "realtime" {
            return Ok(Speed(1));
        }
        text.strip_prefix('x')
            .and_then(|n| n.parse::<u32>().ok())
            .filter(|n| *n >= 1)
            .map(Speed)
            .ok_or_else(|| SimError(format!("vitesse « {text} » : realtime ou xN attendu")))
    }

    /// Fenêtre de pronostic avant la fermeture d'une vague.
    pub fn window(self) -> Duration {
        (REALTIME_WINDOW / self.0).max(MIN_WINDOW)
    }
}

/// Horodatage RFC 3339 (UTC, microsecondes) de `at`.
pub fn rfc3339(at: SystemTime) -> String {
    let since = at.duration_since(UNIX_EPOCH).unwrap_or_default();
    api_public::store::unix_to_rfc3339(
        i64::try_from(since.as_secs()).unwrap_or(i64::MAX),
        since.subsec_micros(),
    )
}

/// Tout ce qu'un scénario partage.
pub struct World {
    pub api: Api,
    pub tag: String,
    pub rng: Rng,
    pub speed: Speed,
    pub admin: Session,
    pub players: Vec<Session>,
    pub spectators: Vec<Session>,
    /// Écritures simultanées au plus pendant les vagues de pronostics.
    pub concurrency: usize,
    /// Attente maximale de la résolution des pronostics.
    pub settle_timeout: Duration,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speeds_parse_and_shrink_the_window() {
        assert_eq!(Speed::parse("realtime").unwrap(), Speed(1));
        assert_eq!(Speed::parse("x60").unwrap(), Speed(60));
        assert!(Speed::parse("x0").is_err() && Speed::parse("fast").is_err());
        assert_eq!(Speed(1).window(), Duration::from_secs(120));
        assert_eq!(Speed(30).window(), Duration::from_secs(4));
        assert_eq!(Speed(100_000).window(), MIN_WINDOW);
        assert_eq!(rfc3339(UNIX_EPOCH), "1970-01-01T00:00:00.000000Z");
    }
}
