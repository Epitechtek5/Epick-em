use super::super::agenda::{AgendaWindow, Competition, Entrant};
use super::super::{AgendaFilter, AgendaMatch, Visibility};
use super::*;

impl MemoryStore {
    pub(super) async fn agenda_page(
        &self,
        user: &UserRecord,
        f: &AgendaFilter,
    ) -> Vec<AgendaMatch> {
        let (tournaments, active_games, directory_logos) = {
            let state = self.state();
            let tournaments: Vec<_> = state
                .tournaments
                .iter()
                .filter(|t| {
                    f.tournament_id.is_none_or(|id| id == t.id)
                        && f.game_id.is_none_or(|id| id == t.game_id)
                })
                .cloned()
                .collect();
            let mut active_games = std::collections::HashMap::<_, i32>::new();
            for game in &state.match_games {
                if game.status == MatchStatus::Ongoing {
                    let number = active_games.entry(game.match_id).or_insert(game.number);
                    *number = (*number).max(game.number);
                }
            }
            let directory_logos = if f.tournament_id.is_none() {
                state
                    .teams
                    .iter()
                    .map(|t| (t.id, t.picture_url.clone()))
                    .collect()
            } else {
                HashMap::new()
            };
            (tournaments, active_games, directory_logos)
        };
        let now = now_rfc3339();
        let mut window = AgendaWindow::new(f);
        for tournament in tournaments {
            let model = self.imports.tournament(tournament.id).await;
            let state = self.state();
            let id = tournament.id;
            let is_team_member = |team: Option<Uuid>| {
                state
                    .tournament_team_members
                    .iter()
                    .any(|(t, m)| Some(*t) == team && m.user_id == user.id)
            };
            let privileged = user.role == Role::Admin
                || tournament.owner_id == Some(user.id)
                || state
                    .roles
                    .iter()
                    .any(|(t, r)| *t == id && r.user_id == user.id);
            let invited = state
                .tournament_invitations
                .iter()
                .any(|(t, i)| *t == id && i.user_id == user.id);
            let participants = model
                .as_ref()
                .map_or(state.participants.as_slice(), |m| m.participants.as_slice());
            let involved = participants.iter().any(|p| {
                p.tournament_id == id
                    && (p.user_id == Some(user.id) || is_team_member(p.tournament_team_id))
            });
            if !privileged
                && (tournament.is_template
                    || (tournament.settings.visibility != Visibility::Public
                        && user.role != Role::Watcher
                        && !invited
                        && !involved))
            {
                continue;
            }
            let Some(game) = state.games.iter().find(|g| g.id == tournament.game_id) else {
                continue;
            };
            if let Some(model) = model.as_ref() {
                window.add_import(model, &tournament.name, &game.name, &now);
                continue;
            }
            let entrants = participants
                .iter()
                .filter(|p| p.tournament_id == id)
                .map(|p| {
                    let (name, image_url) = state
                        .users
                        .iter()
                        .find(|u| Some(u.id) == p.user_id)
                        .map(|u| (u.username.clone(), u.picture_url.clone()))
                        .or_else(|| {
                            state
                                .tournament_teams
                                .iter()
                                .find(|t| Some(t.id) == p.tournament_team_id)
                                .map(|t| {
                                    let logo = t
                                        .team_id
                                        .and_then(|id| directory_logos.get(&id))
                                        .unwrap_or(&t.picture_url);
                                    (t.name.clone(), logo.clone())
                                })
                        })
                        .unwrap_or_else(|| (p.id.to_string(), None));
                    (
                        p.id,
                        Entrant {
                            name,
                            image_url,
                            team_id: p.tournament_team_id,
                            mine: p.user_id == Some(user.id)
                                || (p.user_id.is_none() && is_team_member(p.tournament_team_id)),
                        },
                    )
                })
                .collect();
            let matches = state
                .matches
                .iter()
                .filter(|m| !state.archived_matches.contains(&m.id));
            window.add_competition(
                Competition {
                    id,
                    name: &tournament.name,
                    game_name: &game.name,
                    status: tournament.status,
                    steps: &state.steps,
                    members: &state.match_participants,
                    entrants: &entrants,
                    locked: &state.prediction_locks,
                    active_games: &active_games,
                },
                matches,
                &now,
            );
        }
        window.finish()
    }
}
