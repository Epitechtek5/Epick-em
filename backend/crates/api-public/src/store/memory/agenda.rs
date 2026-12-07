use super::super::agenda::{AgendaWindow, Competition, Entrant};
use super::super::{AgendaFilter, AgendaMatch, Visibility};
use super::*;

impl MemoryStore {
    pub(super) async fn agenda_page(
        &self,
        user: &UserRecord,
        f: &AgendaFilter,
    ) -> Vec<AgendaMatch> {
        let tournaments: Vec<_> = {
            let state = self.state();
            state
                .tournaments
                .iter()
                .filter(|t| {
                    f.tournament_id.is_none_or(|id| id == t.id)
                        && f.game_id.is_none_or(|id| id == t.game_id)
                })
                .cloned()
                .collect()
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
                    let name = state
                        .users
                        .iter()
                        .find(|u| Some(u.id) == p.user_id)
                        .map(|u| u.username.clone())
                        .or_else(|| {
                            state
                                .tournament_teams
                                .iter()
                                .find(|t| Some(t.id) == p.tournament_team_id)
                                .map(|t| t.name.clone())
                        })
                        .unwrap_or_else(|| p.id.to_string());
                    (
                        p.id,
                        Entrant {
                            name,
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
                },
                matches,
                &now,
            );
        }
        window.finish()
    }
}
