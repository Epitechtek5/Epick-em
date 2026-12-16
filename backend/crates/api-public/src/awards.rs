//! Récompenses des spectateurs, recalculées depuis l'état à chaque résolution.
//!
//! - **Série** (`streak`) : pronostics et réponses justes d'affilée dans un tournoi, dans l'ordre
//!   où ils se jouent (heure prévue du match, sinon sa création, puis étape, ronde et numéro ;
//!   fermeture de la question ; puis identifiant) : une correction ne déplace donc pas un
//!   match. Un
//!   pronostic juste (`correct`) prolonge la série ; une issue partielle ou fausse la casse ; un
//!   pronostic en attente ou sans objet (`void`) ne compte pas. Chaque palier de
//!   [`STREAK_LEVELS`] atteint par la meilleure série donne un badge.
//! - **Meilleur pronostiqueur** (`best_predictor`) : une fois le tournoi terminé et chaque
//!   pronostic tranché, le ou les spectateurs au plus haut total (strictement positif) du
//!   tournoi. Les ex æquo partagent le titre.
//!
//! Comme tout est recalculé, une correction qui casse une série ou change le premier révoque ce
//! qui n'est plus mérité et attribue ce qui l'est devenu ; rejouer ne change rien.

use crate::store::{AwardKind, NewAward, PickOutcome};
use std::collections::HashMap;
use uuid::Uuid;

/// Paliers des badges de série.
pub const STREAK_LEVELS: [i32; 3] = [3, 5, 10];

/// Un pronostic ou une réponse, avec son issue courante.
#[derive(Debug, Clone, PartialEq)]
pub struct Pick {
    pub user_id: Uuid,
    /// Ordre dans lequel les pronostics se jouent : horodatage RFC 3339, puis identifiant.
    pub order: (String, Uuid),
    pub outcome: PickOutcome,
    pub points: f64,
}

/// Plus longue série de pronostics justes, dans l'ordre donné.
pub fn longest_streak(outcomes: impl IntoIterator<Item = PickOutcome>) -> i32 {
    let (mut current, mut best) = (0, 0);
    for outcome in outcomes {
        match outcome {
            PickOutcome::Correct => {
                current += 1;
                best = best.max(current);
            }
            PickOutcome::Partial | PickOutcome::Incorrect => current = 0,
            PickOutcome::Pending | PickOutcome::Void => {}
        }
    }
    best
}

/// Récompenses méritées dans le tournoi ; `complete` : tournoi terminé et tout tranché.
pub fn earned(tournament_id: Uuid, picks: &[Pick], complete: bool) -> Vec<NewAward> {
    let mut by_user: HashMap<Uuid, Vec<&Pick>> = HashMap::new();
    for pick in picks {
        by_user.entry(pick.user_id).or_default().push(pick);
    }
    let mut awards = Vec::new();
    for (user_id, mut own) in by_user {
        own.sort_by(|a, b| a.order.cmp(&b.order));
        let streak = longest_streak(own.iter().map(|p| p.outcome));
        awards.extend(
            STREAK_LEVELS
                .iter()
                .filter(|level| streak >= **level)
                .map(|level| NewAward {
                    user_id,
                    tournament_id,
                    kind: AwardKind::Streak,
                    level: *level,
                }),
        );
    }
    if complete {
        let mut totals: HashMap<Uuid, f64> = HashMap::new();
        for pick in picks {
            *totals.entry(pick.user_id).or_default() += pick.points;
        }
        let best = totals.values().copied().fold(0.0, f64::max);
        if best > 0.0 {
            awards.extend(
                totals
                    .into_iter()
                    .filter(|(_, points)| *points == best)
                    .map(|(user_id, _)| NewAward {
                        user_id,
                        tournament_id,
                        kind: AwardKind::BestPredictor,
                        level: 0,
                    }),
            );
        }
    }
    awards.sort();
    awards
}

#[cfg(test)]
mod tests {
    use super::*;
    use PickOutcome::*;

    fn pick(user_id: Uuid, at: &str, outcome: PickOutcome, points: f64) -> Pick {
        Pick {
            user_id,
            order: (at.into(), Uuid::nil()),
            outcome,
            points,
        }
    }

    #[test]
    fn a_streak_counts_correct_picks_in_a_row() {
        assert_eq!(longest_streak([]), 0);
        assert_eq!(
            longest_streak([Correct, Pending, Correct, Void, Correct, Partial, Correct]),
            3
        );
        assert_eq!(longest_streak([Correct, Incorrect, Correct, Correct]), 2);
    }

    #[test]
    fn streak_badges_follow_the_resolution_order() {
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        // Out of order on purpose: sorted, a's picks are 3 correct in a row then a miss.
        let picks = vec![
            pick(a, "4", Incorrect, 0.0),
            pick(a, "2", Correct, 10.0),
            pick(a, "1", Correct, 10.0),
            pick(a, "3", Correct, 10.0),
            pick(b, "1", Correct, 10.0),
            pick(b, "2", Incorrect, 0.0),
        ];
        let tid = Uuid::new_v4();
        assert_eq!(
            earned(tid, &picks, false),
            vec![NewAward {
                user_id: a,
                tournament_id: tid,
                kind: AwardKind::Streak,
                level: 3
            }]
        );
    }

    #[test]
    fn the_best_predictor_is_shared_by_ties_once_complete() {
        let (a, b, c) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let tid = Uuid::new_v4();
        let picks = vec![
            pick(a, "1", Correct, 10.0),
            pick(b, "1", Partial, 5.0),
            pick(b, "2", Partial, 5.0),
            pick(c, "1", Incorrect, 0.0),
        ];
        let mut titled: Vec<Uuid> = earned(tid, &picks, true)
            .into_iter()
            .filter(|award| award.kind == AwardKind::BestPredictor)
            .map(|award| award.user_id)
            .collect();
        titled.sort();
        let mut expected = vec![a, b];
        expected.sort();
        assert_eq!(titled, expected);
        // No title while the tournament is open, nor when nobody scored.
        assert!(earned(tid, &picks, false).is_empty());
        assert!(earned(tid, &[pick(c, "1", Incorrect, 0.0)], true).is_empty());
    }
}
