use super::{
    ImportedTournament, Match, MatchParticipant, MatchResult, MatchStatus, MatchType, Step,
    StepFormat, TournamentStatus,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use utoipa::ToSchema;
use uuid::Uuid;

pub struct AgendaFilter {
    pub tournament_id: Option<Uuid>,
    pub game_id: Option<Uuid>,
    pub status: Option<MatchStatus>,
    pub from: Option<String>,
    pub until: Option<String>,
    pub mine: bool,
    pub predictable: bool,
    pub after: Option<(Option<String>, Uuid)>,
    pub limit: usize,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct AgendaParticipant {
    pub participant_id: Uuid,
    pub name: String,
    pub image_url: Option<String>,
    pub team_id: Option<Uuid>,
    pub points: f64,
    pub games_won: Option<i32>,
    pub rank: Option<i32>,
    pub result: Option<MatchResult>,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct AgendaMatch {
    pub id: Uuid,
    pub tournament_id: Uuid,
    pub tournament_name: String,
    pub step_id: Uuid,
    pub step_format: StepFormat,
    pub step_position: i32,
    pub match_type: MatchType,
    pub game_id: Uuid,
    pub game_name: String,
    pub status: MatchStatus,
    pub round: Option<i32>,
    pub number: Option<i32>,
    pub best_of: i32,
    pub current_game_number: Option<i32>,
    pub predictable: bool,
    pub scheduled_at: Option<String>,
    pub started_at: Option<String>,
    pub participants: Vec<AgendaParticipant>,
}

impl AgendaMatch {
    pub fn time(&self) -> Option<&str> {
        self.scheduled_at.as_deref().or(self.started_at.as_deref())
    }
}

// NULLS LAST matches PostgreSQL ordering; UUID breaks ties between simultaneous matches.
fn key(time: Option<&str>, id: Uuid) -> (bool, &str, Uuid) {
    (time.is_none(), time.unwrap_or_default(), id)
}

pub(super) struct AgendaWindow<'a> {
    filter: &'a AgendaFilter,
    entries: BTreeMap<(bool, String, Uuid), AgendaMatch>,
}

impl<'a> AgendaWindow<'a> {
    pub(super) fn new(filter: &'a AgendaFilter) -> Self {
        Self {
            filter,
            entries: BTreeMap::new(),
        }
    }

    pub(super) fn insert(&mut self, row: AgendaMatch) {
        let (undated, time, id) = key(row.time(), row.id);
        self.entries.insert((undated, time.to_owned(), id), row);
        if self.entries.len() > self.filter.limit + 1 {
            self.entries.pop_last();
        }
    }

    pub(super) fn finish(self) -> Vec<AgendaMatch> {
        self.entries.into_values().collect()
    }

    pub(super) fn add_import(
        &mut self,
        model: &ImportedTournament,
        tournament_name: &str,
        game_name: &str,
        now: &str,
    ) {
        if self.filter.mine {
            return;
        }
        let names = model
            .participants
            .iter()
            .filter_map(|p| {
                Some((
                    p.id,
                    Entrant {
                        name: p.display_name.as_ref()?.clone(),
                        image_url: None,
                        team_id: None,
                        mine: false,
                    },
                ))
            })
            .collect();
        self.add_competition(
            Competition {
                id: model.tournament_id,
                name: tournament_name,
                game_name,
                status: model.status,
                steps: &model.steps,
                members: &model.match_participants,
                entrants: &names,
                locked: &HashSet::new(),
                active_games: &HashMap::new(),
            },
            model.matches.iter(),
            now,
        );
    }

    pub(super) fn add_competition<'m>(
        &mut self,
        competition: Competition<'_>,
        matches: impl Iterator<Item = &'m Match>,
        now: &str,
    ) {
        let steps: HashMap<_, _> = competition
            .steps
            .iter()
            .filter(|s| s.tournament_id == competition.id)
            .map(|s| (s.id, s))
            .collect();
        let mut members = HashMap::<_, Vec<_>>::new();
        for p in competition.members {
            if let Some(entrant) = competition.entrants.get(&p.participant_id) {
                members.entry(p.match_id).or_default().push((p, entrant));
            }
        }
        for m in matches {
            let Some(step) = steps.get(&m.step_id) else {
                continue;
            };
            let time = m.scheduled_at.as_deref().or(m.started_at.as_deref());
            let f = self.filter;
            if f.status.is_some_and(|s| s != m.status)
                || f.from
                    .as_deref()
                    .is_some_and(|start| time.is_none_or(|t| t < start))
                || f.until
                    .as_deref()
                    .is_some_and(|end| time.is_none_or(|t| t >= end))
                || f.after
                    .as_ref()
                    .is_some_and(|(at, id)| key(time, m.id) <= key(at.as_deref(), *id))
            {
                continue;
            }
            let mut rows = members.remove(&m.id).unwrap_or_default();
            let predictable = rows.len() >= 2
                && !competition.locked.contains(&m.id)
                && !crate::predictions::match_is_locked(m, competition.status, now);
            if (f.mine && !rows.iter().any(|(_, p)| p.mine)) || (f.predictable && !predictable) {
                continue;
            }
            rows.sort_by_key(|(p, _)| (p.slot.is_none(), p.slot, p.participant_id));
            self.insert(AgendaMatch {
                id: m.id,
                tournament_id: competition.id,
                tournament_name: competition.name.into(),
                game_id: m.game_id,
                game_name: competition.game_name.into(),
                step_id: step.id,
                step_position: step.position,
                step_format: step.format,
                match_type: step.match_type,
                status: m.status,
                round: m.round,
                number: m.number,
                best_of: m.best_of,
                current_game_number: if m.status == MatchStatus::Ongoing {
                    competition.active_games.get(&m.id).copied()
                } else {
                    None
                },
                predictable,
                scheduled_at: m.scheduled_at.clone(),
                started_at: m.started_at.clone(),
                participants: rows
                    .into_iter()
                    .map(|(p, entrant)| AgendaParticipant {
                        participant_id: p.participant_id,
                        name: entrant.name.clone(),
                        image_url: entrant.image_url.clone(),
                        team_id: entrant.team_id,
                        points: p.points,
                        games_won: p.games_won,
                        rank: p.rank,
                        result: p.result,
                    })
                    .collect(),
            });
        }
    }
}

pub(super) struct Competition<'a> {
    pub id: Uuid,
    pub name: &'a str,
    pub game_name: &'a str,
    pub status: TournamentStatus,
    pub steps: &'a [Step],
    pub members: &'a [MatchParticipant],
    pub entrants: &'a HashMap<Uuid, Entrant>,
    pub locked: &'a HashSet<Uuid>,
    pub active_games: &'a HashMap<Uuid, i32>,
}

pub(super) struct Entrant {
    pub name: String,
    pub image_url: Option<String>,
    pub team_id: Option<Uuid>,
    pub mine: bool,
}
