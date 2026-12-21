"""Offline checks for demo fixtures; never access the API or database."""
import contextlib
import copy
import io
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from seed_demo import (
    DEMO_TOURNAMENTS, NOTIFICATION_CATEGORIES, PREDICTION_TOURNAMENTS, TEAMS, USERS,
    DEMO_GROUPS, DEMO_SEASON, configure_accounts, create_global_teams, picture_presets,
    seed_mobile_predictions, seed_prediction_questions,
    seed_spectators, seed_state,
)


class FakeApi:
    def __init__(self):
        self.settings = {}
        self.profiles = {}

    def request(self, method, path, payload, token, expected):
        if path == "/me/settings":
            assert (method, expected) == ("PATCH", (200,))
            self.settings[token] = copy.deepcopy(payload)
        elif path == "/pictures/users/" + token.removeprefix("token-"):
            assert (method, expected) == ("PUT", (204,))
            assert payload == {"preset": "sample"}
            self.profiles[token] = {"picture_url": path}
        else:
            raise AssertionError(path)

    def get(self, path, token):
        if path == "/me/settings":
            return copy.deepcopy(self.settings[token])
        if path == "/me":
            return self.profiles.get(token, {"picture_url": None}).copy()
        raise AssertionError(path)


class AccountFixtureTests(unittest.TestCase):
    def setUp(self):
        self.users = {name: {"id": name, "token": f"token-{name}"} for name in ["seed_admin", *USERS]}

    def configure(self, api):
        with contextlib.redirect_stdout(io.StringIO()):
            return configure_accounts(api, self.users, ["sample"])

    def test_requires_available_pictures_before_creating_accounts(self):
        class EmptyApi:
            def request(self, method, path):
                assert (method, path) == ("GET", "/pictures/defaults")
                return []

        with self.assertRaisesRegex(RuntimeError, "no default pictures"):
            picture_presets(EmptyApi())

    def test_team_pictures_use_the_owner_after_creation(self):
        uploads = []

        class TeamApi:
            def post(self, path, payload, token):
                if path == "/teams":
                    assert "picture_url" not in payload
                    return {"id": payload["name"]}
                assert path.endswith("/members") and token == "admin"

            def request(self, method, path, payload, token, expected):
                uploads.append((method, path, payload, token, expected))

        with contextlib.redirect_stdout(io.StringIO()):
            create_global_teams(TeamApi(), self.users, "game", "admin", ["sample"])
        self.assertEqual(uploads, [
            ("PUT", f"/pictures/teams/{name}", {"preset": "sample"}, f"token-{owner}", (204,))
            for name, _, owner, _, _ in TEAMS
        ])

    def test_profiles_cover_languages_themes_channels_and_avatar_fallback(self):
        profiles = self.configure(FakeApi())
        settings = [profile["settings"] for profile in profiles.values()]
        self.assertEqual({item["language"] for item in settings}, {"fr", "en", "es"})
        self.assertEqual({item["theme"] for item in settings}, {"system", "light", "dark"})
        self.assertEqual(
            {(item["notifications"]["teams"]["email"], item["notifications"]["teams"]["push"]) for item in settings},
            {(True, True), (True, False), (False, True), (False, False)},
        )
        for item in settings:
            self.assertEqual(set(item["notifications"]), set(NOTIFICATION_CATEGORIES))
        pictures = [profile["picture_url"] for profile in profiles.values()]
        self.assertIn(None, pictures)
        self.assertTrue(any(pictures))
        self.assertNotIn("token-", str(profiles))

    def test_rejects_settings_that_were_not_persisted(self):
        class StaleApi(FakeApi):
            def get(self, path, token):
                result = super().get(path, token)
                if path == "/me/settings":
                    result["language"] = "es"
                return result

        with self.assertRaisesRegex(RuntimeError, "Settings did not persist"):
            self.configure(StaleApi())

    def test_rejects_picture_that_was_not_persisted(self):
        class StaleApi(FakeApi):
            def get(self, path, token):
                result = super().get(path, token)
                if path == "/me":
                    result["picture_url"] = "https://example.test/stale.png"
                return result

        with self.assertRaisesRegex(RuntimeError, "Profile picture did not persist"):
            self.configure(StaleApi())


class PredictionSeedTests(unittest.TestCase):
    def test_questions_send_all_reply_shapes_and_scenario_parameters(self):
        class QuestionApi:
            def __init__(self):
                self.questions = []

            def post(self, path, payload, token):
                self.questions.append((path, payload, token))
                return {"id": payload["kind"]}

        api = QuestionApi()
        ids = seed_prediction_questions(api, "admin", "tournament", "phase", "deadline")
        questions = {payload["kind"]: payload for _, payload, _ in api.questions}
        self.assertEqual(set(ids), {
            "tournament_winner", "step_qualifiers", "top_scorer", "most_picked",
            "total", "ranking", "yes_no",
        })
        self.assertTrue(all(path == "/tournaments/tournament/pickem/questions"
                            and token == "admin" and payload["locks_at"] == "deadline"
                            for path, payload, token in api.questions))
        self.assertEqual(questions["step_qualifiers"]["params"], {"step_id": "phase"})
        self.assertEqual(questions["most_picked"]["params"], {"stat": "demo_arena"})
        self.assertEqual(questions["top_scorer"]["params"], {"stat": "kills"})
        self.assertEqual(questions["total"]["params"], {"metric": "stat", "stat": "kills"})
        self.assertEqual(questions["ranking"]["params"], {"size": 3})
        self.assertEqual(questions["yes_no"]["params"], {"predicate": "decider_game"})

    def test_additive_seed_only_extends_complete_older_fixtures(self):
        class ExistingApi:
            def __init__(self, names, count=7):
                self.names = names
                self.count = count

            def login(self, email):
                return "admin"

            def get(self, path, token):
                if path == "/tournaments?limit=100&offset=0":
                    return [{"id": name, "name": name} for name in self.names]
                if path == f"/tournaments/{PREDICTION_TOURNAMENTS[1]}/pickem":
                    return [{} for _ in range(self.count)]
                raise AssertionError(path)

        self.assertEqual(seed_state(ExistingApi(DEMO_TOURNAMENTS), "seed_admin"),
                         "needs_predictions")
        self.assertEqual(seed_state(ExistingApi(DEMO_TOURNAMENTS[:-1]), "seed_admin"),
                         "partial")
        self.assertEqual(seed_state(ExistingApi(DEMO_TOURNAMENTS + PREDICTION_TOURNAMENTS[:1]),
                                    "seed_admin"), "partial")
        all_names = DEMO_TOURNAMENTS + PREDICTION_TOURNAMENTS
        self.assertEqual(seed_state(ExistingApi(all_names, count=6), "seed_admin"), "partial")
        self.assertEqual(seed_state(ExistingApi(all_names), "seed_admin"), "seeded")
        self.assertEqual(seed_state(ExistingApi(all_names, count=8), "seed_admin"), "seeded")

    def test_mobile_fixture_configures_phase_before_start_and_schedules_generated_bracket(self):
        class ScenarioApi:
            def __init__(self):
                self.calls = []
                self.tournaments = iter(["cancelled", "playoffs"])

            def post(self, path, payload, token):
                return self.request("POST", path, payload, token)

            def request(self, method, path, payload=None, token=None, expected=(200,)):
                self.calls.append((method, path, payload, token))
                if path == "/stats":
                    return {"id": "maps"}
                if path == "/tournaments":
                    return {"id": next(self.tournaments)}
                if path == "/tournaments/playoffs/steps":
                    return {"id": "phase"}
                if path.endswith("/pickem/questions"):
                    return {"id": payload["kind"]}
                if path.endswith("/teams"):
                    return {"id": "team-" + payload["team_id"]}
                if path.endswith("/participants"):
                    return {"id": "reg-" + payload["tournament_team_id"]}
                if path.endswith("/generate"):
                    return {"matches": [
                        {"id": "semi-a", "round": 1, "best_of": 3, "next_match_id": "final"},
                        {"id": "semi-b", "round": 1, "best_of": 3, "next_match_id": "final"},
                        {"id": "final", "round": 2, "best_of": 3, "next_match_id": None},
                    ]}
                return None

        api = ScenarioApi()
        owners = {owner: {"token": owner} for _, _, owner, _, _ in TEAMS}
        users = owners | {"nina_test": {"token": "spectator"}}
        teams = {name: {"id": name, "owner": owner} for name, _, owner, _, _ in TEAMS}
        fixtures = seed_mobile_predictions(api, "admin", users, "cs2", "kills", teams, 15)
        mobile = fixtures["mobile_predictions"]
        self.assertEqual(mobile["semifinals"], ["semi-a", "semi-b"])
        self.assertEqual(mobile["final"], "final")
        self.assertEqual(len(mobile["questions"]), 7)
        phase_path = "/tournaments/playoffs/steps/phase"
        config = next(call for call in api.calls if call[1] == phase_path + "/prediction-config")
        start = next(call for call in api.calls if call[1] == phase_path + "/start")
        self.assertLess(api.calls.index(config), api.calls.index(start))
        self.assertEqual(config[2]["mode"], "combined")
        self.assertEqual(config[2]["round_weights"], [1, 2])
        self.assertEqual(config[2]["locks_at"], mobile["locks_at"])
        self.assertEqual(start[2]["seed_order"], mobile["registrations"])
        self.assertEqual(
            {path for method, path, payload, _ in api.calls
             if method == "PATCH" and payload.get("scheduled_at")},
            {phase_path + "/matches/" + match for match in ["semi-a", "semi-b", "final"]},
        )
        answer = ("PUT", "/tournaments/cancelled/pickem/questions/total/answer",
                  {"count": 0}, "spectator")
        cancellation = ("POST", "/tournaments/cancelled/status", {"status": "cancelled"}, "admin")
        self.assertLess(api.calls.index(answer), api.calls.index(cancellation))
        self.assertNotIn("spectator", str(fixtures))


class SpectatorSeedTests(unittest.TestCase):
    class SpectatorApi:
        """In-memory season, groups and invitations, keyed by fake tokens (= usernames)."""

        def __init__(self):
            self.calls = []
            self.seasons = []
            self.groups = []
            self.invitations = {}

        def login(self, email):
            return email.split("@")[0]

        def get(self, path, token):
            return self.request("GET", path, token=token)

        def post(self, path, payload, token):
            return self.request("POST", path, payload, token)

        def request(self, method, path, payload=None, token=None, expected=(200,)):
            self.calls.append((method, path, token))
            if path == "/tournaments?limit=100&offset=0":
                return [
                    {"id": "live", "name": "DEMO - Live", "status": "ongoing"},
                    {"id": "draft", "name": "DEMO - Draft tournament", "status": "draft"},
                    {"id": "other", "name": "Not a demo", "status": "ongoing"},
                ]
            if path == "/me":
                return {"id": "id-" + token}
            if path == "/seasons" and method == "GET":
                return copy.deepcopy(self.seasons)
            if path == "/seasons":
                self.seasons.append({"id": "season", "name": payload["name"], "tournament_ids": []})
                return copy.deepcopy(self.seasons[-1])
            if path.startswith("/seasons/season/tournaments/"):
                self.seasons[0]["tournament_ids"].append(path.rsplit("/", 1)[1])
                return copy.deepcopy(self.seasons[0])
            if path == "/groups" and method == "GET":
                return [g for g in copy.deepcopy(self.groups)
                        if "id-" + token in {m["user_id"] for m in g["members"]}]
            if path == "/groups":
                group = {"id": "g%d" % len(self.groups), "name": payload["name"],
                         "members": [{"user_id": "id-" + token}]}
                self.groups.append(group)
                return copy.deepcopy(group)
            if path == "/invitations":
                invitation = {"id": "inv%d" % len(self.invitations), **payload}
                self.invitations[invitation["id"]] = invitation
                return invitation
            if path.endswith("/accept"):
                invitation = self.invitations[path.split("/")[2]]
                assert invitation["recipient_id"] == "id-" + token
                group = next(g for g in self.groups if g["id"] == invitation["resource_id"])
                group["members"].append({"user_id": invitation["recipient_id"]})
                return invitation
            raise AssertionError((method, path))

    def test_season_and_groups_are_created_once(self):
        api = self.SpectatorApi()
        with contextlib.redirect_stdout(io.StringIO()):
            first = seed_spectators(api, "seed_admin")
            second = seed_spectators(api, "seed_admin")
        self.assertEqual(first, second)
        self.assertEqual(api.seasons, [{"id": "season", "name": DEMO_SEASON, "tournament_ids": ["live"]}])
        self.assertEqual([g["name"] for g in api.groups], [name for name, _, _ in DEMO_GROUPS])
        for (_, owner, members), group in zip(DEMO_GROUPS, api.groups):
            expected = [owner, *members]
            self.assertEqual(
                [m["user_id"] for m in group["members"]],
                ["id-" + ("seed_admin" if name == "ADMIN" else name) for name in expected],
            )
        self.assertEqual(len(api.invitations), sum(len(members) for _, _, members in DEMO_GROUPS))
        self.assertTrue(all(name in USERS or name == "ADMIN"
                            for _, owner, members in DEMO_GROUPS for name in (owner, *members)))


if __name__ == "__main__":
    unittest.main()
