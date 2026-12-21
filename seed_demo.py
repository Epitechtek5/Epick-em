#!/usr/bin/env python3
"""Populate a disposable Epick-em development database through the public API.

Uses real API authorization, Argon2 password hashing, registration, scoring and
match lifecycle logic. Requires a backend containing Tournament, Step and Match.

Run against a fresh local database with all migrations applied, RESEND_API_KEY unset and
PUSH_ENABLED=false. Fixture addresses use example.test and cannot receive real email. Register
real push tokens by signing in on a physical device. The manifest records settings and profile
pictures for manual verification.
Example: python3 seed_demo.py --bootstrap-admin   (or simply: make demo)

Re-running leaves a complete seed intact, adds prediction fixtures to a complete older seed,
and reports interrupted seeds. Use a disposable database when resetting fixtures.

Account bootstrap (e-mail verification, admin role) runs SQL through a command prefix:
`docker exec -i <container>` by default, or any prefix given with --exec, e.g.
`--exec "kubectl exec -i -n epickem-demo statefulset/epickem-postgres --"` for an online demo.
A non-localhost API is refused unless --demo-environment is given: never seed production.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import secrets
import shlex
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any
from uuid import UUID

PASSWORD = "Password1234!"
NOTIFICATION_CATEGORIES = (
    "tournaments", "teams", "matches", "predictions", "pickem", "rankings", "account",
)
USERS = [
    "alice_test", "bob_test", "charlie_test", "david_test",
    "emma_test", "felix_test", "grace_test", "henry_test",
    "ivan_test", "jane_test", "karl_test", "luna_test",
    "mike_test", "nina_test", "oliver_test", "paul_test",
]

TEAMS = [
    ("Alpha", "ALP", "alice_test", "bob_test", "ivan_test"),
    ("Bravo", "BRV", "charlie_test", "david_test", "jane_test"),
    ("Charlie", "CHR", "emma_test", "felix_test", "karl_test"),
    ("Delta", "DLT", "grace_test", "henry_test", "luna_test"),
]


class ApiFailure(RuntimeError):
    pass


class Api:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        token: str | None = None,
        expected: tuple[int, ...] = (200, 201, 204),
    ) -> Any:
        headers: dict[str, str] = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        data = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}{path}", data=data, method=method, headers=headers
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as response:
                body = response.read().decode("utf-8")
                status = response.status
        except urllib.error.HTTPError as exc:
            status = exc.code
            body = exc.read().decode("utf-8", errors="replace")
        except urllib.error.URLError as exc:
            raise ApiFailure(f"{method} {path}: connection failed: {exc.reason}") from exc
        if status not in expected:
            # No tokens or passwords in diagnostic output.
            raise ApiFailure(f"{method} {path}: HTTP {status}: {body[:1200]}")
        if not body:
            return None
        if path == "/health" and body.strip() == "ok":
            return "ok"
        try:
            return json.loads(body)
        except json.JSONDecodeError as exc:
            raise ApiFailure(f"{method} {path}: expected JSON, got {body[:100]!r}") from exc

    def post(self, path: str, body: dict[str, Any], token: str) -> Any:
        return self.request("POST", path, body, token)

    def get(self, path: str, token: str) -> Any:
        return self.request("GET", path, token=token)

    def login(self, email: str) -> str:
        return self.request("POST", "/login", {
            "email": email, "password": PASSWORD
        })["access_token"]


@dataclass
class TournamentData:
    id: str
    step_ids: list[str]
    registrations: list[str]
    game_id: str


def bootstrap_account(api: Api, exec_prefix: list[str], user_id: str, email: str, admin: bool) -> None:
    """Claim only the registration token of this newly created local fixture."""
    token = secrets.token_hex(32)
    digest = hashlib.sha256(token.encode("ascii")).hexdigest()
    # psql quotes its variables as SQL literals. Only the hash reaches PostgreSQL.
    sql = """
        UPDATE email_verification_tokens AS t
        SET token_hash = :'digest'
        FROM users AS u
        WHERE u.id = :'id'::uuid AND u.email = :'email'
          AND u.email_verified_at IS NULL AND u.pending_email IS NULL
          AND t.user_id = u.id AND t.email = u.email
          AND t.status = 'active' AND t.expires_at > now()
        RETURNING t.user_id;
    """
    def run_sql(statement: str) -> None:
        result = subprocess.run(
            [*exec_prefix, "sh", "-c",
             'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"',
             "psql", "-v", f"id={UUID(user_id)}", "-v", f"email={email}", "-v", f"digest={digest}"],
            input=statement, text=True, capture_output=True, check=False,
        )
        if result.returncode or result.stdout.strip() != user_id:
            raise RuntimeError(f"Local seed bootstrap failed for {email}. Check the database mapping and migrations through 0016.")

    run_sql(sql)
    api.request("POST", "/verify-email", {"token": token}, expected=(204,))
    if admin:
        run_sql("UPDATE users SET role = 'admin' WHERE id = :'id'::uuid AND email = :'email' AND email_verified_at IS NOT NULL RETURNING id;")


def iso(hours: int = 0) -> str:
    value = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=hours)
    return value.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def create_users(api: Api, admin_name: str, exec_prefix: list[str]) -> dict[str, dict[str, str]]:
    created: dict[str, dict[str, str]] = {}
    for username in [admin_name, *USERS]:
        email = f"{username.lower()}@example.test"
        data = api.request("POST", "/register", {
            "username": username, "email": email, "password": PASSWORD
        }, expected=(201,))
        bootstrap_account(api, exec_prefix, data["id"], email, admin=username == admin_name)
        created[username] = {"id": data["id"], "email": email, "token": api.login(email)}
        print(f"  user: {username} ({email})")
    return created


def picture_presets(api: Api) -> list[str]:
    presets = [item["id"] for item in api.request("GET", "/pictures/defaults")]
    if not presets:
        raise RuntimeError("The API returned no default pictures")
    return presets


def configure_accounts(api: Api, users: dict[str, dict[str, str]], presets: list[str]) -> dict[str, Any]:
    """Persist varied settings through the same endpoints as the mobile app."""
    profiles: dict[str, Any] = {}
    for index, (username, user) in enumerate(users.items()):
        # Vary languages, themes and channels across accounts for session-switch tests.
        mode = ("all", "email_only", "push_only", "muted")[index % 4]
        settings = {
            "language": ("fr", "en", "es")[index % 3],
            "theme": ("system", "light", "dark")[(index // 3) % 3],
            "notifications": {
                category: {
                    "email": mode in ("all", "email_only"),
                    "push": mode in ("all", "push_only"),
                }
                for category in NOTIFICATION_CATEGORIES
            },
        }
        # Include category-specific opt-outs as well as whole-channel preferences.
        if index % 4 == 0:
            settings["notifications"]["rankings"] = {"email": False, "push": False}
        api.request("PATCH", "/me/settings", settings, user["token"], expected=(200,))
        stored = api.get("/me/settings", user["token"])
        if stored != settings:
            raise RuntimeError(f"Settings did not persist for {username}")

        # Keep some accounts without a picture to exercise the avatar fallback.
        picture_url = None
        if index % 3:
            picture_url = f"/pictures/users/{user['id']}"
            api.request("PUT", picture_url, {"preset": presets[index % len(presets)]},
                        user["token"], expected=(204,))
        profile = api.get("/me", user["token"])
        if profile.get("picture_url") != picture_url:
            raise RuntimeError(f"Profile picture did not persist for {username}")
        profiles[username] = {
            "settings": stored,
            "picture_url": profile.get("picture_url"),
            "notification_mode": mode,
        }
        print(f"  preferences: {username}: {stored['language']}, {stored['theme']}, {mode}")
    return profiles


def create_game(api: Api, admin: str, name: str, description: str) -> dict[str, Any]:
    game = api.post("/games", {"name": name, "description": description}, admin)
    print(f"  game: {name}")
    return game


def create_stat(api: Api, admin: str, game_id: str, name: str, key: str, kind: str) -> dict[str, Any]:
    stat = api.post("/stats", {"name": name, "key": key, "type": kind}, admin)
    api.request("PUT", f"/games/{game_id}/stats/{stat['id']}", token=admin, expected=(204,))
    return stat


def create_global_teams(
    api: Api, users: dict[str, dict[str, str]], game_id: str, admin_token: str, presets: list[str]
) -> dict[str, dict[str, str]]:
    result: dict[str, dict[str, str]] = {}
    for index, (name, tag, owner, second, substitute) in enumerate(TEAMS):
        token = users[owner]["token"]
        team = api.post("/teams", {
            "game_id": game_id, "name": name, "tag": tag,
        }, token)
        api.request("PUT", f"/pictures/teams/{team['id']}", {"preset": presets[index % len(presets)]},
                    token, expected=(204,))
        # L'ajout de membres est réservé aux administrateurs (require_admin côté API).
        api.post(f"/teams/{team['id']}/members", {
            "user_id": users[second]["id"], "role": "member"
        }, admin_token)
        api.post(f"/teams/{team['id']}/members", {
            "user_id": users[substitute]["id"], "role": "substitute"
        }, admin_token)
        result[name] = {"id": team["id"], "owner": owner}
        print(f"  team: {name} (2 starters, 1 substitute)")
    return result


def create_tournament(
    api: Api, admin: str, name: str, game_id: str,
    count: int, kind: str = "solo", size: int | None = None,
    scoring: str = "none", top_n: int | None = None,
    settings: dict[str, Any] | None = None,
) -> str:
    payload = {
        "game_id": game_id,
        "name": name,
        "description": f"Reproducible demo tournament: {name}",
        "start_date": iso(48),
        "end_date": iso(96),
        "registration_open_at": iso(-24),
        "registration_close_at": iso(24),
        "participant_type": kind,
        "max_participants": count,
        "team_scoring_mode": scoring,
        "team_scoring_n": top_n,
        "mode": "online",
        "visibility": "public",
        "rules": "Respectez les adversaires, les décisions des organisateurs et les horaires annoncés.",
        "registration_policy": "open",
        "waiting_list_enabled": False,
    }
    if kind == "team":
        payload.update({
            "team_min_starters": size,
            "team_max_starters": size,
            "team_max_substitutes": None,
        })
    if settings:
        payload.update(settings)
    tournament = api.post("/tournaments", payload, admin)
    print(f"  tournament: {name}")
    return tournament["id"]


def set_tournament_status(api: Api, admin: str, tournament_id: str, status: str) -> None:
    api.post(f"/tournaments/{tournament_id}/status", {"status": status}, admin)


def create_step(
    api: Api, admin: str, tournament_id: str,
    position: int, fmt: str, match_type: str,
    groups: int, group_size: int, advance: int,
    matches_per_group: int = 1, *, rules: dict[str, Any] | None = None,
) -> str:
    data = api.post(f"/tournaments/{tournament_id}/steps", {
        "position": position,
        "format": fmt,
        "match_type": match_type,
        "group_count": groups,
        "group_size": group_size,
        "matches_per_group": matches_per_group,
        "advance_per_group": advance,
        "tiebreak": [],
        **({"rules": rules} if rules is not None else {}),
    }, admin)
    return data["id"]


def register_solo(api: Api, users: dict[str, dict[str, str]], tournament_id: str, names: list[str]) -> list[str]:
    registrations: list[str] = []
    for username in names:
        participant = api.post(f"/tournaments/{tournament_id}/participants", {}, users[username]["token"])
        registrations.append(participant["id"])
        api.post(
            f"/tournaments/{tournament_id}/participants/{participant['id']}/check-in",
            {}, users[username]["token"],
        )
    return registrations


def register_teams(
    api: Api, users: dict[str, dict[str, str]], tournament_id: str,
    global_teams: dict[str, dict[str, str]],
) -> list[str]:
    registrations = []
    for name in [t[0] for t in TEAMS]:
        global_team = global_teams[name]
        token = users[global_team["owner"]]["token"]
        tournament_team = api.post(f"/tournaments/{tournament_id}/teams", {
            "team_id": global_team["id"],
        }, token)
        participant = api.post(f"/tournaments/{tournament_id}/participants", {
            "tournament_team_id": tournament_team["id"],
        }, token)
        api.post(
            f"/tournaments/{tournament_id}/participants/{participant['id']}/check-in",
            {}, token,
        )
        registrations.append(participant["id"])
    return registrations


def groups_for_step(api: Api, admin: str, tournament_id: str, step_id: str) -> list[dict[str, Any]]:
    response = api.get(f"/tournaments/{tournament_id}/steps/{step_id}/ranking", admin)
    # Backend response is a list of groups; always use the returned group IDs.
    if not isinstance(response, list):
        raise ApiFailure(f"Unexpected step ranking representation: {type(response).__name__}")
    return response


def start_step(api: Api, admin: str, tournament_id: str, step_id: str) -> list[dict[str, Any]]:
    api.post(f"/tournaments/{tournament_id}/steps/{step_id}/start", {}, admin)
    return groups_for_step(api, admin, tournament_id, step_id)


def create_match(
    api: Api, admin: str, tournament_id: str, step_id: str,
    group_id: str, participants: list[str], round_number: int,
    bracket: str | None = None, next_match_id: str | None = None,
) -> dict[str, Any]:
    return api.post(f"/tournaments/{tournament_id}/steps/{step_id}/matches", {
        "group_id": group_id,
        "round": round_number,
        "bracket": bracket,
        "next_match_id": next_match_id,
        "scheduled_at": iso(48 + round_number),
        "participant_ids": participants,
    }, admin)


def update_result(api: Api, admin: str, tournament_id: str, step_id: str,
                  match: dict[str, Any], winners: list[str], stat_key: str = "kills") -> None:
    """Save one-winner match results with ranks within the participant count."""
    participant_ids = [participant["participant_id"] for participant in match["participants"]]
    if len(participant_ids) < 2 or len(set(participant_ids)) != len(participant_ids):
        raise ApiFailure("Match result seed requires at least two distinct participants")
    if len(winners) != 1 or winners[0] not in participant_ids:
        raise ApiFailure("Match result seed requires exactly one matching winner")

    winner_id = winners[0]
    ranked_ids = [winner_id, *(pid for pid in participant_ids if pid != winner_id)]
    rank_by_id = {participant_id: rank for rank, participant_id in enumerate(ranked_ids, 1)}
    scores = [
        {
            "participant_id": participant_id,
            "stats": {stat_key: 12 if participant_id == winner_id else 4},
            "rank": rank_by_id[participant_id],
            "result": "win" if participant_id == winner_id else "loss",
        }
        for participant_id in participant_ids
    ]
    prefix = f"/tournaments/{tournament_id}/steps/{step_id}/matches/{match['id']}"
    api.request("PUT", prefix + "/results", {"results": scores}, admin)
    api.post(prefix + "/status", {"status": "finished"}, admin)


def seed_solo_pools(api: Api, admin: str, users: dict[str, dict[str, str]],
                    game_id: str, stat_id: str, *, finish_some: bool) -> TournamentData:
    name = "DEMO - TFT FFA (live)" if finish_some else "DEMO - TFT FFA (registration)"
    tid = create_tournament(api, admin, name, game_id, 8)
    steps = [
        create_step(api, admin, tid, 1, "pool", "ffa", 2, 4, 2),
        create_step(api, admin, tid, 2, "pool", "ffa", 1, 4, 1),
    ]
    api.post(f"/tournaments/{tid}/scoring-rules", {
        "stat_id": stat_id,
        "mode": "table",
        "points_table": {"1": 8, "2": 6, "3": 4, "4": 2},
    }, admin)
    set_tournament_status(api, admin, tid, "registration")
    names = USERS[:8]
    registrations = register_solo(api, users, tid, names)
    if finish_some:
        set_tournament_status(api, admin, tid, "ongoing")
        groups = start_step(api, admin, tid, steps[0])
        for index, group in enumerate(groups):
            participant_ids = [p["participant_id"] for p in group["participants"]]
            match = create_match(api, admin, tid, steps[0], group["group_id"], participant_ids, 1)
            if index == 0:
                # Deliberately keep the other group scheduled so the step stays ongoing.
                results = [
                    {"participant_id": pid, "stats": {"placement": i + 1}, "rank": i + 1,
                     "result": "win" if i == 0 else "loss"}
                    for i, pid in enumerate(participant_ids)
                ]
                path = f"/tournaments/{tid}/steps/{steps[0]}/matches/{match['id']}"
                api.request("PUT", path + "/results", {"results": results}, admin)
                api.post(path + "/status", {"status": "finished"}, admin)
    return TournamentData(tid, steps, registrations, game_id)


def seed_team_pool(api: Api, admin: str, users: dict[str, dict[str, str]],
                   global_teams: dict[str, dict[str, str]], game_id: str,
                   kills_stat_id: str) -> TournamentData:
    tid = create_tournament(api, admin, "DEMO - CS2 Teams (active)", game_id, 4, "team", 2)
    steps = [
        create_step(api, admin, tid, 1, "pool", "duel", 2, 2, 1),
        create_step(api, admin, tid, 2, "single_elim", "duel", 1, 2, 1),
    ]
    api.post(f"/tournaments/{tid}/scoring-rules", {
        "stat_id": kills_stat_id, "mode": "linear", "coefficient": 1.0,
    }, admin)
    set_tournament_status(api, admin, tid, "registration")
    regs = register_teams(api, users, tid, global_teams)
    set_tournament_status(api, admin, tid, "ongoing")
    groups = start_step(api, admin, tid, steps[0])
    for index, group in enumerate(groups):
        ids = [p["participant_id"] for p in group["participants"]]
        match = create_match(api, admin, tid, steps[0], group["group_id"], ids, 1)
        if index == 0:
            # Only the first match is completed, leaving the step active for testing.
            scores = [{"participant_id": pid, "stats": {"total": {"kills": 11 if n == 0 else 5},
                       "players": {}}, "rank": n + 1,
                       "result": "win" if n == 0 else "loss"} for n, pid in enumerate(ids)]
            path = f"/tournaments/{tid}/steps/{steps[0]}/matches/{match['id']}"
            api.request("PUT", path + "/results", {"results": scores}, admin)
            api.post(path + "/status", {"status": "finished"}, admin)
    return TournamentData(tid, steps, regs, game_id)


def seed_elimination(api: Api, admin: str, users: dict[str, dict[str, str]],
                     game_id: str, stat_id: str, fmt: str, *, complete_first: bool) -> TournamentData:
    title = "DEMO - Single elimination" if fmt == "single_elim" else "DEMO - Double elimination"
    tid = create_tournament(api, admin, title, game_id, 4)
    steps = [create_step(api, admin, tid, 1, fmt, "duel", 1, 4, 1)]
    api.post(f"/tournaments/{tid}/scoring-rules", {
        "stat_id": stat_id, "mode": "linear", "coefficient": 1.0,
    }, admin)
    set_tournament_status(api, admin, tid, "registration")
    regs = register_solo(api, users, tid, USERS[4:8])
    set_tournament_status(api, admin, tid, "ongoing")
    groups = start_step(api, admin, tid, steps[0])
    group = groups[0]
    gid = group["group_id"]
    ids = [p["participant_id"] for p in group["participants"]]
    bracket = "winners" if fmt == "double_elim" else None
    # Create the destination match first so next_match_id references a real match.
    final = create_match(
        api, admin, tid, steps[0], gid, [], 2,
        "grand_final" if fmt == "double_elim" else None,
    )
    semifinal_a = create_match(api, admin, tid, steps[0], gid, ids[:2], 1, bracket, final["id"])
    create_match(api, admin, tid, steps[0], gid, ids[2:], 1, bracket, final["id"])
    if complete_first:
        update_result(api, admin, tid, steps[0], semifinal_a, [ids[0]], "wins")
    if fmt == "double_elim":
        # A separate losers match is present as an illustrative bracket region.
        # It is not connected by invented loss propagation: backend only propagates winners.
        create_match(api, admin, tid, steps[0], gid, [], 2, "losers")
    return TournamentData(tid, steps, regs, game_id)


def seed_swiss(api: Api, admin: str, users: dict[str, dict[str, str]], game_id: str) -> TournamentData:
    tid = create_tournament(api, admin, "DEMO - Swiss tournament", game_id, 8)
    steps = [create_step(api, admin, tid, 1, "swiss", "duel", 1, 8, 1, 3)]
    set_tournament_status(api, admin, tid, "registration")
    regs = register_solo(api, users, tid, USERS[8:16])
    set_tournament_status(api, admin, tid, "ongoing")
    group = start_step(api, admin, tid, steps[0])[0]
    ids = [p["participant_id"] for p in group["participants"]]
    for n in range(0, len(ids), 2):
        match = create_match(api, admin, tid, steps[0], group["group_id"], ids[n:n+2], 1)
        if n == 0:
            api.post(
                f"/tournaments/{tid}/steps/{steps[0]}/matches/{match['id']}/status",
                {"status": "ongoing"}, admin,
            )
        elif n == 2:
            api.post(
                f"/tournaments/{tid}/steps/{steps[0]}/matches/{match['id']}/status",
                {"status": "cancelled"}, admin,
            )
    return TournamentData(tid, steps, regs, game_id)



def seed_completed_duel(api: Api, admin: str, users: dict[str, dict[str, str]],
                        game_id: str, stat_id: str) -> TournamentData:
    tid = create_tournament(api, admin, "DEMO - Completed duel", game_id, 2)
    step = create_step(api, admin, tid, 1, "pool", "duel", 1, 2, 1)
    api.post(f"/tournaments/{tid}/scoring-rules", {
        "stat_id": stat_id, "mode": "linear", "coefficient": 3.0,
    }, admin)
    set_tournament_status(api, admin, tid, "registration")
    registrations = register_solo(api, users, tid, USERS[-2:])
    set_tournament_status(api, admin, tid, "ongoing")
    group = start_step(api, admin, tid, step)[0]
    ids = [p["participant_id"] for p in group["participants"]]
    match = create_match(api, admin, tid, step, group["group_id"], ids, 1)
    update_result(api, admin, tid, step, match, [ids[0]], "wins")
    # The server closes the only step when the only match is finished.
    api.post(f"/tournaments/{tid}/status", {"status": "finished"}, admin)
    return TournamentData(tid, [step], registrations, game_id)


PREDICTION_TOURNAMENTS = (
    "DEMO - Pick’em cancelled",
    "DEMO - Mobile predictions",
)
DEMO_MAPS = (
    {"key": "mirage", "label": "Mirage"},
    {"key": "inferno", "label": "Inferno"},
    {"key": "nuke", "label": "Nuke"},
)


def seed_prediction_questions(
    api: Api, admin: str, tournament_id: str, step_id: str, locks_at: str,
) -> dict[str, str]:
    """Use the same templates and payloads as the web admin."""
    questions = (
        ("tournament_winner", {}, 10),
        ("step_qualifiers", {"step_id": step_id}, 15),
        ("top_scorer", {"stat": "kills"}, 15),
        ("most_picked", {"stat": "demo_arena"}, 10),
        ("total", {"metric": "stat", "stat": "kills"}, 10),
        ("ranking", {"size": 3}, 20),
        ("yes_no", {"predicate": "decider_game"}, 10),
    )
    path = f"/tournaments/{tournament_id}/pickem/questions"
    return {
        kind: api.post(path, {
            "kind": kind, "params": params, "points": points, "locks_at": locks_at,
        }, admin)["id"]
        for kind, params, points in questions
    }


def seed_mobile_predictions(
    api: Api, admin: str, users: dict[str, dict[str, str]],
    game_id: str, kills_id: str, teams: dict[str, dict[str, str]], lock_minutes: int,
) -> dict[str, Any]:
    spectator = users["nina_test"]["token"]
    deadline = dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=lock_minutes)
    locks_at = deadline.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    map_stat = api.post("/stats", {
        "name": "Demo arena", "key": "demo_arena", "type": "select", "scope": "match",
    }, admin)
    stat_path = f"/games/{game_id}/stats/{map_stat['id']}"
    api.request("PUT", stat_path, token=admin, expected=(204,))
    api.request("PUT", stat_path + "/options", {"options": list(DEMO_MAPS)}, admin)

    cancelled_id = create_tournament(api, admin, PREDICTION_TOURNAMENTS[0], game_id, 4)
    cancelled_question = api.post(f"/tournaments/{cancelled_id}/pickem/questions", {
        "kind": "total", "params": {"metric": "matches"}, "points": 10, "locks_at": locks_at,
    }, admin)
    api.request("PUT", f"/tournaments/{cancelled_id}/pickem/questions/{cancelled_question['id']}/answer",
                {"count": 0}, spectator)
    set_tournament_status(api, admin, cancelled_id, "cancelled")

    tournament_id = create_tournament(api, admin, PREDICTION_TOURNAMENTS[1], game_id, 4, "team", 2)
    step_id = create_step(
        api, admin, tournament_id, 1, "single_elim", "duel", 1, 4, 1,
        rules={"best_of": 3, "seeding": "manual"},
    )
    step_path = f"/tournaments/{tournament_id}/steps/{step_id}"
    api.request("PUT", step_path + "/prediction-config", {
        "mode": "combined", "winner_points": 10, "exact_score_bonus": 5,
        "round_weights": [1, 2], "locks_at": locks_at,
    }, admin)
    api.post(f"/tournaments/{tournament_id}/scoring-rules", {
        "stat_id": kills_id, "mode": "linear", "coefficient": 1.0,
    }, admin)
    set_tournament_status(api, admin, tournament_id, "registration")
    participants = register_teams(api, users, tournament_id, teams)
    set_tournament_status(api, admin, tournament_id, "ongoing")
    api.post(step_path + "/start", {"seed_order": participants}, admin)
    matches = api.post(step_path + "/generate", {}, admin)["matches"]
    semifinals = [match for match in matches if match["round"] == 1]
    finals = [match for match in matches if match["round"] == 2]
    if (len(semifinals) != 2 or len(finals) != 1
            or any(match["next_match_id"] != finals[0]["id"] for match in semifinals)
            or any(match["best_of"] != 3 for match in matches)):
        raise ApiFailure("Mobile demo requires two BO3 semifinals linked to a BO3 final")

    for match in matches:
        api.request("PATCH", f"{step_path}/matches/{match['id']}", {
            "scheduled_at": iso(47 + match["round"]),
        }, admin)

    question_ids = seed_prediction_questions(api, admin, tournament_id, step_id, locks_at)
    return {
        "mobile_predictions": {
            "id": tournament_id, "steps": [step_id], "registrations": participants,
            "semifinals": [match["id"] for match in semifinals], "final": finals[0]["id"],
            "questions": question_ids, "locks_at": locks_at,
        },
        "pickem_cancelled": {
            "id": cancelled_id, "steps": [], "registrations": [],
            "questions": {"total": cancelled_question["id"]},
        },
    }


def finish_manifest(filename: str, manifest: dict[str, Any]) -> None:
    os.makedirs(os.path.dirname(filename) or ".", exist_ok=True)
    with open(filename, "w", encoding="utf-8") as output:
        json.dump(manifest, output, indent=2, ensure_ascii=False)
        output.write("\n")
    print(f"Seed complete. Manifest (no passwords or tokens): {filename}")


def extend_prediction_demo(api: Api, args: argparse.Namespace) -> None:
    """Add the new fixtures to a complete older seed without touching existing tournaments."""
    admin = api.login(f"{args.admin}@example.test")
    games = api.get("/games?limit=100", admin)
    game_id = next(game["id"] for game in games if game["name"].casefold() == "counter-strike 2")
    stats = api.get(f"/games/{game_id}/stats", admin)
    kills_id = next(stat["id"] for stat in stats if stat["key"] == "kills")
    available_teams = api.get(f"/teams?game_id={game_id}&limit=100", admin)
    team_ids = {team["name"]: team["id"] for team in available_teams}
    demo_accounts = {owner for _, _, owner, _, _ in TEAMS} | {"nina_test"}
    users = {name: {"token": api.login(f"{name}@example.test")} for name in sorted(demo_accounts)}
    teams = {name: {"id": team_ids[name], "owner": owner} for name, _, owner, _, _ in TEAMS}
    fixtures = seed_mobile_predictions(api, admin, users, game_id, kills_id, teams,
                                       args.prediction_lock_minutes)
    manifest: dict[str, Any] = {"api": args.url, "tournaments": {}}
    if os.path.isfile(args.output):
        with open(args.output, encoding="utf-8") as saved:
            existing = json.load(saved)
        if existing.get("api") == args.url:
            manifest = existing
    manifest["tournaments"].update(fixtures)
    finish_manifest(args.output, manifest)


# Tournaments installed before the mobile predictions fixtures.
DEMO_TOURNAMENTS = (
    "DEMO - CS2 Teams (active)",
    "DEMO - TFT FFA (live)",
    "DEMO - TFT FFA (registration)",
    "DEMO - Single elimination",
    "DEMO - Double elimination",
    "DEMO - Swiss tournament",
    "DEMO - Completed duel",
    "DEMO - Registration management",
    "DEMO - Cancelled tournament",
    "DEMO - Draft tournament",
)


DEMO_SEASON = "DEMO - Saison hiver 2026"
# Groupes privés : (nom, propriétaire, membres invités). Le compte admin de test est membre de
# l'un et propriétaire de l'autre, pour tout voir depuis une seule session.
DEMO_GROUPS = (
    ("DEMO - Les potes", "alice_test", ("ADMIN", "bob_test", "charlie_test", "nina_test")),
    ("DEMO - Bureau", "ADMIN", ("emma_test", "felix_test", "grace_test")),
)


def seed_spectators(api: Api, admin_name: str) -> dict[str, Any]:
    """Season over the DEMO tournaments and private groups; safe to run again (idempotent)."""
    admin = api.login(f"{admin_name.lower()}@example.test")
    tournaments = [
        t for t in api.get("/tournaments?limit=100&offset=0", admin)
        if t["name"].startswith("DEMO - ") and t.get("status") not in ("draft", "cancelled")
    ]
    season = next((s for s in api.get("/seasons", admin) if s["name"] == DEMO_SEASON), None)
    if season is None:
        season = api.post("/seasons", {
            "name": DEMO_SEASON, "starts_at": iso(-24 * 30), "ends_at": iso(24 * 90),
        }, admin)
        print(f"  season: {DEMO_SEASON}")
    for tournament in tournaments:
        if tournament["id"] not in season["tournament_ids"]:
            season = api.request("PUT", f"/seasons/{season['id']}/tournaments/{tournament['id']}",
                                 token=admin, expected=(200,))

    tokens: dict[str, str] = {}
    ids: dict[str, str] = {}

    def account(name: str) -> str:
        name = admin_name if name == "ADMIN" else name
        if name not in tokens:
            tokens[name] = api.login(f"{name.lower()}@example.test")
            ids[name] = api.get("/me", tokens[name])["id"]
        return name

    groups: dict[str, str] = {}
    for group_name, owner, members in DEMO_GROUPS:
        owner = account(owner)
        group = next((g for g in api.get("/groups", tokens[owner]) if g["name"] == group_name), None)
        if group is None:
            group = api.post("/groups", {"name": group_name}, tokens[owner])
            print(f"  group: {group_name} (owner {owner})")
        present = {member["user_id"] for member in group["members"]}
        # Même chemin que l'interface : invitation du propriétaire, acceptée par l'invité.
        for member in members:
            member = account(member)
            if ids[member] in present:
                continue
            try:
                invitation = api.post("/invitations", {
                    "type": "group", "resource_id": group["id"], "recipient_id": ids[member],
                }, tokens[owner])
            except ApiFailure as exc:
                # Seed interrompu entre l'invitation et l'acceptation : l'invitation en attente sert.
                if "invitation_already_pending" not in str(exc):
                    raise
                pending = api.get("/invitations?direction=incoming&type=group&status=pending&limit=100",
                                  tokens[member])["items"]
                invitation = next(item for item in pending if item["resource_id"] == group["id"])
            api.request("POST", f"/invitations/{invitation['id']}/accept", token=tokens[member],
                        expected=(200,))
        groups[group_name] = group["id"]
    return {"season": {"id": season["id"], "tournaments": season["tournament_ids"]}, "groups": groups}


def seed_state(api: Api, admin_name: str) -> str:
    """Classify a fresh, complete, older complete, or interrupted local seed."""
    try:
        token = api.login(f"{admin_name.lower()}@example.test")
    except ApiFailure as exc:
        # 401 : compte inconnu. Tout autre refus (compte non vérifié…) trahit un seed interrompu.
        return "fresh" if "HTTP 401" in str(exc) else "partial"
    tournaments = api.get("/tournaments?limit=100&offset=0", token)
    names = {t.get("name", "") for t in tournaments}
    if not set(DEMO_TOURNAMENTS) <= names:
        return "partial"
    if names.isdisjoint(PREDICTION_TOURNAMENTS):
        return "needs_predictions"
    if set(PREDICTION_TOURNAMENTS) <= names:
        demo = next(t for t in tournaments if t["name"] == PREDICTION_TOURNAMENTS[1])
        questions = api.get(f"/tournaments/{demo['id']}/pickem", token)
        if len(questions) >= 7:
            return "seeded"
    return "partial"


def seed_registration_management(
    api: Api,
    admin: str,
    users: dict[str, dict[str, str]],
    game_id: str,
) -> TournamentData:
    """Create every registration state for one-account mobile testing."""
    tid = create_tournament(
        api,
        admin,
        "DEMO - Registration management",
        game_id,
        2,
        settings={
            "description": "Public advanced tournament ready for mobile registration management tests.",
            "mode": "hybrid",
            "location": "Epick'em Arena · Paris",
            "registration_policy": "approval_required",
            "waiting_list_enabled": True,
            "registration_fields": [
                {
                    "key": "ingame_name",
                    "label": "Pseudo en jeu",
                    "field_type": "text",
                    "required": True,
                    "options": [],
                },
                {
                    "key": "platform",
                    "label": "Plateforme",
                    "field_type": "select",
                    "required": True,
                    "options": ["PC", "PlayStation", "Xbox"],
                },
            ],
            "check_in_open_at": iso(-1),
            "check_in_close_at": iso(20),
        },
    )
    set_tournament_status(api, admin, tid, "registration")

    registrations: list[str] = []
    candidates = USERS[:4]
    for index, username in enumerate(candidates):
        participant = api.post(
            f"/tournaments/{tid}/participants",
            {
                "responses": {
                    "ingame_name": f"{username}_ign",
                    "platform": "PC" if index < 3 else "PlayStation",
                },
            },
            users[username]["token"],
        )
        registrations.append(participant["id"])

    for participant_id in registrations[:3]:
        api.post(
            f"/tournaments/{tid}/participants/{participant_id}/approve",
            {},
            admin,
        )
    api.post(
        f"/tournaments/{tid}/participants/{registrations[3]}/reject",
        {},
        admin,
    )

    # Populate the management screen without requiring another interactive login.
    api.request(
        "PUT",
        f"/tournaments/{tid}/roles/{users['alice_test']['id']}",
        {"role": "referee"},
        admin,
    )
    api.post(
        f"/tournaments/{tid}/templates",
        {"name": "DEMO TEMPLATE - Advanced registration"},
        admin,
    )
    return TournamentData(tid, [], registrations, game_id)


def seed_private_access(
    api: Api,
    admin: str,
    users: dict[str, dict[str, str]],
    game_id: str,
) -> TournamentData:
    tid = create_tournament(
        api,
        admin,
        "DEMO - Invitation only",
        game_id,
        8,
        settings={
            "visibility": "invitation_only",
            "description": "Visible to the owner when signed in, never in the public catalog.",
        },
    )
    api.request(
        "PUT",
        f"/tournaments/{tid}/invitations/{users['bob_test']['id']}",
        token=admin,
        expected=(200, 201),
    )
    return TournamentData(tid, [], [], game_id)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("API_URL", "http://127.0.0.1:8080"))
    parser.add_argument("--admin", default="seed_admin")
    parser.add_argument("--bootstrap-admin", action="store_true", required=True,
                        help="Allow local fixture email verification and admin promotion via docker exec")
    parser.add_argument("--postgres-container", default="epickem-postgres-1")
    parser.add_argument("--exec", dest="exec_prefix",
                        help="Command prefix that runs `sh -c` next to PostgreSQL (default: docker exec -i <container>)")
    parser.add_argument("--demo-environment", action="store_true",
                        help="Allow a non-localhost API: only for a designated demo environment, never production")
    parser.add_argument("--output", default="epickem-seed-manifest.json")
    parser.add_argument("--prediction-lock-minutes", type=int, default=1440,
                        help="Minutes before the mobile demo bracket and Pick’em close (1–1440)")
    parser.add_argument("--refresh-demo-labels", action="store_true",
                        help="Translate existing demo rules and field labels without resetting registrations")
    args = parser.parse_args()

    if not 1 <= args.prediction_lock_minutes <= 1440:
        parser.error("--prediction-lock-minutes must be between 1 and 1440")
    if args.admin in USERS:
        parser.error("--admin must differ from the fixture usernames")
    local = urllib.parse.urlsplit(args.url).hostname in ("localhost", "127.0.0.1", "::1")
    if not local and not args.demo_environment:
        parser.error("Non-local API: pass --demo-environment, and only for a designated demo environment")
    exec_prefix = shlex.split(args.exec_prefix) if args.exec_prefix else ["docker", "exec", "-i", args.postgres_container]
    api = Api(args.url)
    api.request("GET", "/health")
    if args.refresh_demo_labels:
        admin_token = api.login(f"{args.admin}@example.test")
        tournaments = api.get("/tournaments?limit=100", admin_token)
        for tournament in tournaments:
            if not tournament["name"].startswith("DEMO - "):
                continue
            changes: dict[str, Any] = {}
            if tournament.get("rules") == "Respect opponents, staff decisions and the published schedule.":
                changes["rules"] = "Respectez les adversaires, les décisions des organisateurs et les horaires annoncés."
            fields = tournament.get("registration_fields", [])
            labels = {"In-game name": "Pseudo en jeu", "Platform": "Plateforme"}
            translated = [
                {**field, "label": labels.get(field["label"], field["label"])}
                for field in fields
            ]
            if translated != fields:
                changes["registration_fields"] = translated
            if changes:
                api.request("PATCH", f"/tournaments/{tournament['id']}", changes, admin_token)
                print(f"  updated demo labels: {tournament['name']}")
        return 0
    spec = api.request("GET", "/openapi.json")
    required_routes = {
        "/tournaments/{id}/steps/{step_id}/matches": ("post",),
        "/tournaments/{id}/steps/{step_id}/generate": ("post",),
        "/tournaments/{id}/steps/{step_id}/prediction-config": ("put",),
        "/tournaments/{id}/pickem": ("get",),
        "/tournaments/{id}/pickem/questions": ("post",),
        "/tournaments/{id}/pickem/questions/{question_id}/answer": ("put",),
        "/games/{game_id}/stats/{stat_id}/options": ("put",),
        "/tournaments/{id}/steps": ("post",),
        "/verify-email": ("post",),
        "/me/settings": ("get", "patch"),
        "/me/push-tokens": ("post", "delete"),
        "/pictures/defaults": ("get",),
        "/pictures/{kind}/{id}": ("put",),
        "/seasons": ("get", "post"),
        "/groups": ("get", "post"),
    }
    for path, methods in required_routes.items():
        for method in methods:
            if method not in spec.get("paths", {}).get(path, {}):
                raise RuntimeError(f"Running backend is missing required route {method.upper()} {path}")

    # Re-runs leave a complete seed intact and extend older complete seeds in place.
    state = seed_state(api, args.admin)
    if state == "needs_predictions":
        extend_prediction_demo(api, args)
        print("Adding the spectator season and private groups...")
        seed_spectators(api, args.admin)
        return 0
    if state == "seeded":
        # Seed complet plus ancien : saison et groupes sont ajoutés s'ils manquent.
        print("Demo data already present: checking the spectator season and private groups...")
        seed_spectators(api, args.admin)
        return 0
    if state == "partial":
        raise RuntimeError(
            f"Account {args.admin} exists but some DEMO tournaments are missing: partial seed. "
            "Reset the local database (`make reset`) and seed again."
        )

    presets = picture_presets(api)
    print("Creating accounts via /register (backend hashes passwords)...")
    users = create_users(api, args.admin, exec_prefix)
    admin = users[args.admin]["token"]

    print("Configuring account settings and profile pictures...")
    profiles = configure_accounts(api, users, presets)

    print("Creating games and statistics...")
    # Migrations may preseed Counter-Strike 2, so reuse games by name when found.
    available_games = api.get("/games?limit=100&offset=0", admin)
    def ensure_game(name: str, description: str) -> dict[str, Any]:
        found = next((g for g in available_games if g["name"].casefold() == name.casefold()), None)
        return found or create_game(api, admin, name, description)

    cs2 = ensure_game("Counter-Strike 2", "Competitive team duels")
    tft = ensure_game("Teamfight Tactics", "Free-for-all placement")
    chess = ensure_game("Chess", "Swiss and elimination tournaments")
    known_stats = api.get("/stats?limit=100&offset=0", admin)
    def ensure_stat(game_id: str, name: str, key: str, kind: str) -> dict[str, Any]:
        found = next((s for s in known_stats if s["key"] == key), None)
        stat = found or create_stat(api, admin, game_id, name, key, kind)
        if found:
            linked_stats = api.get(f"/games/{game_id}/stats", admin)
            if not any(item["id"] == stat["id"] for item in linked_stats):
                api.request("PUT", f"/games/{game_id}/stats/{stat['id']}", token=admin, expected=(204,))
        return stat

    kills = ensure_stat(cs2["id"], "Kills", "kills", "flat")
    ensure_stat(cs2["id"], "Deaths", "deaths", "flat")
    ensure_stat(cs2["id"], "Win rate", "win_rate", "percent")
    placement = ensure_stat(tft["id"], "Placement", "placement", "flat")
    ensure_stat(tft["id"], "Damage", "damage", "flat")
    wins = ensure_stat(chess["id"], "Wins", "wins", "flat")

    print("Creating global teams...")
    global_teams = create_global_teams(api, users, cs2["id"], admin, presets)

    print("Creating tournaments, steps and real matches...")
    created: dict[str, TournamentData] = {}
    created["cs2"] = seed_team_pool(api, admin, users, global_teams, cs2["id"], kills["id"])
    created["tft_live"] = seed_solo_pools(api, admin, users, tft["id"], placement["id"], finish_some=True)
    created["tft_registration"] = seed_solo_pools(api, admin, users, tft["id"], placement["id"], finish_some=False)
    created["single_elimination"] = seed_elimination(api, admin, users, chess["id"], wins["id"], "single_elim", complete_first=True)
    created["double_elimination"] = seed_elimination(api, admin, users, chess["id"], wins["id"], "double_elim", complete_first=False)
    created["swiss"] = seed_swiss(api, admin, users, chess["id"])
    created["completed"] = seed_completed_duel(api, admin, users, chess["id"], wins["id"])
    created["registration_management"] = seed_registration_management(
        api, admin, users, tft["id"]
    )
    created["invitation_only"] = seed_private_access(
        api, admin, users, chess["id"]
    )

    cancelled = create_tournament(api, admin, "DEMO - Cancelled tournament", chess["id"], 4)
    set_tournament_status(api, admin, cancelled, "cancelled")
    created["cancelled"] = TournamentData(cancelled, [], [], chess["id"])
    draft = create_tournament(api, admin, "DEMO - Draft tournament", tft["id"], 8)
    created["draft"] = TournamentData(draft, [], [], tft["id"])

    prediction_fixtures = seed_mobile_predictions(
        api, admin, users, cs2["id"], kills["id"], global_teams, args.prediction_lock_minutes,
    )

    print("Creating the spectator season and private groups...")
    spectators = seed_spectators(api, args.admin)

    manifest = {
        "api": args.url,
        "users": {username: info["id"] for username, info in users.items()},
        "login_emails": {username: info["email"] for username, info in users.items()},
        "profiles": profiles,
        "global_teams": {name: team["id"] for name, team in global_teams.items()},
        "tournaments": {
            key: {"id": value.id, "steps": value.step_ids, "registrations": value.registrations}
            for key, value in created.items()
        } | prediction_fixtures,
        "spectators": spectators,
    }
    finish_manifest(args.output, manifest)
    print(f"All {len(users)} accounts use the requested development password.")
    print("Email fixtures use example.test: replace and verify an address before testing Resend.")
    print("No push tokens are seeded: sign in on a physical device to register one.")
    print("Use this single account for the complete mobile test session:")
    print(f"  email: {users[args.admin]['email']}")
    print(f"  password: {PASSWORD}")
    print("All other accounts are fixtures; you do not need to sign in as them.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ApiFailure, RuntimeError) as exc:
        print(f"Seed failed: {exc}", file=sys.stderr)
        sys.exit(1)
