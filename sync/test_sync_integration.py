"""Integrationstest: sync.main() mit gefaelschten Garmin-Daten, in einem
temporaeren Datenordner - prueft, dass Plan-Eingaben (verschluesselte
Overrides) wirklich bis in training-data.enc.json und plan.enc.json durchkommen.
Laeuft komplett offline: python -m unittest test_sync_integration -v"""

import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import calendar_source  # noqa: E402
import crypto_utils  # noqa: E402
import sync  # noqa: E402

REPO = Path(__file__).parent.parent
DEK = os.urandom(32)
DEK_B64 = crypto_utils.b64(DEK)

PLAN_INPUTS = {
    "shifts": {
        "2026-10-05": [{"start": "16:00", "end": "22:00"}],
        "2026-10-19": [{"start": "07:00", "end": "13:00"}],
    },
    "events": [{"date": "2026-10-06", "title": "Schulung Steglitz", "kind": "schule", "start": "09:00", "end": "13:00"}],
    "progression": {"offsetWeeks": 0},
    "library": {"core": {"exercises": [{"name": "Hollow Hold", "sets": 3, "reps": "30 s", "rest": "30 s"}]}},
}


class FakeDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        base = datetime(2026, 10, 7, 9, 0)
        return base.replace(tzinfo=tz) if tz else base


class SyncIntegration(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "data").mkdir()
        shutil.copy(REPO / "data" / "plan-template.json", self.tmp / "data" / "plan-template.json")
        overrides = dict(PLAN_INPUTS)
        raw_overrides = {"__plan": overrides, "__deload": {}}
        enc = crypto_utils.encrypt_json_bytes(DEK, json.dumps(raw_overrides).encode("utf-8"))
        (self.tmp / "data" / "overrides.enc.json").write_text(json.dumps(enc), encoding="utf-8")

        d = self.tmp / "data"
        self.patches = [
            mock.patch.object(sync, "PLAN_PATH", d / "plan-template.json"),
            mock.patch.object(sync, "OUTPUT_PATH", d / "training-data.json"),
            mock.patch.object(sync, "ENCRYPTED_OUTPUT_PATH", d / "training-data.enc.json"),
            mock.patch.object(sync, "OVERRIDES_PATH", d / "overrides.enc.json"),
            mock.patch.object(sync, "PLAN_OUT_PATH", d / "plan.enc.json"),
            mock.patch.object(sync, "GARMIN_WORKOUTS_STATE", d / "garmin-workouts.enc.json"),
            mock.patch.object(sync, "datetime", FakeDatetime),
            mock.patch.dict(os.environ, {"DATA_ENCRYPTION_KEY": DEK_B64}, clear=False),
            mock.patch.object(sync, "cleanup_stale_requests", lambda *_: None),
            mock.patch.object(sync.garmin_source, "get_client", lambda: object()),
            mock.patch.object(sync.garmin_source, "fetch_activities", lambda *a, **k: []),
            mock.patch.object(sync.garmin_source, "fetch_daily_metrics", lambda *a, **k: {"totalMin": 480, "sleepScore": 80}),
            mock.patch.object(sync.garmin_source, "fetch_hrv_history", lambda api, end, **k: {end.strftime("%Y-%m-%d"): 60}),
            mock.patch.object(sync.garmin_source, "fetch_vo2max_history", lambda *a, **k: [{"date": "2026-10-01", "value": 53.0}]),
            mock.patch.object(sync.garmin_source, "fetch_steps_history", lambda *a, **k: {}),
            mock.patch.object(sync.garmin_source, "fetch_recovery_trend", lambda *a, **k: []),
            mock.patch.object(sync.garmin_source, "fetch_race_predictions", lambda *a, **k: {}),
            mock.patch.object(sync.health_bridge_source, "fetch_latest_weight", lambda *a, **k: {"date": "2026-10-07", "weightKg": 80.5}),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def read(self, name):
        return crypto_utils.decrypt_json(DEK, json.loads((self.tmp / "data" / name).read_text(encoding="utf-8")))

    def test_inputs_flow_into_plan_and_outputs(self):
        sync.main()
        data = self.read("training-data.enc.json")

        # Dienstag 06.10. (Schulung 9-13): Rad nuechtern um 06:00
        week_days = {d["weekday"]: d for d in data["week"]["days"]}
        self.assertIn("Schule/Seminar 09:00–13:00", week_days["Dienstag"]["focus"])
        self.assertEqual(data["today"]["dayFocus"], week_days["Mittwoch"]["focus"])
        rad = [u for d in data["week"]["days"] for u in d["units"] if u["type"] == "rad" and d["weekday"] == "Dienstag"]
        self.assertTrue(rad, [u["name"] for u in week_days["Dienstag"]["units"]])
        self.assertTrue(all(" Uhr" in u["detail"] for u in rad), [u["detail"] for u in rad])   # Dienstag: Schwelle nach der Schulung

        # Hinweise der alten Wochenvorlage (fallbackNote) duerfen nicht an Planer-Tagen haengenbleiben
        self.assertNotIn("Supersätze", json.dumps(data["week"]["days"], ensure_ascii=False))

        # Wochenziele + Label kommen aus dem Planer
        self.assertIn("Aufbau", data["week"]["label"])
        self.assertGreater(data["week"]["targets"]["runVolumeKm"], 20)

        # Agenda, Bibliothek, Plan-Zustand
        kinds = {(a["date"], i["kind"]) for a in data["agenda"] for i in a["items"]}
        self.assertIn(("2026-10-19", "arbeit"), kinds)
        self.assertNotIn(("2026-10-06", "schule"), kinds)   # vergangene Tage fehlen in der Heute-Agenda
        self.assertEqual(data["library"]["core"]["exercises"][0]["name"], "Hollow Hold")
        self.assertEqual(data["planState"]["counts"], {"shifts": 2, "events": 1})

        # Langzeitplan bis September 2027
        plan = self.read("plan.enc.json")
        self.assertIn("2026-10-12", plan["weeks"])
        self.assertGreaterEqual(max(plan["weeks"]), "2027-09-20")
        self.assertGreaterEqual(len(data["upcomingPlan"]), 50)
        all_kinds = {(a["date"], i["kind"]) for a in plan["agenda"] for i in a["items"]}
        self.assertIn(("2026-10-06", "schule"), all_kinds)   # Langzeit-Agenda enthaelt alle Eingaben

    def test_plan_file_only_rewritten_when_changed(self):
        sync.main()
        first = (self.tmp / "data" / "plan.enc.json").read_bytes()
        sync.main()
        self.assertEqual(first, (self.tmp / "data" / "plan.enc.json").read_bytes())

    def test_runs_without_any_inputs(self):
        (self.tmp / "data" / "overrides.enc.json").unlink()
        sync.main()
        data = self.read("training-data.enc.json")
        self.assertEqual(data["planState"]["counts"], {"shifts": 0, "events": 0})
        self.assertTrue(data["week"]["days"])

    def test_corrupt_overrides_stop_the_sync_before_anything_is_written(self):
        """Frueher lief der Planer dann mit leeren Eingaben weiter und ueberschrieb den ganzen Plan."""
        sync.main()
        data = self.tmp / "data"
        before = {f.name: f.read_bytes() for f in data.iterdir() if f.name != "overrides.enc.json"}
        other_key = crypto_utils.encrypt_json_bytes(os.urandom(32), b"{}")
        for broken in ("{kaputt", json.dumps(other_key), "[]"):
            (data / "overrides.enc.json").write_text(broken, encoding="utf-8")
            with self.assertRaises(SystemExit) as cm:
                sync.main()
            self.assertEqual(cm.exception.code, 1)
            self.assertEqual({f.name: f.read_bytes() for f in data.iterdir() if f.name != "overrides.enc.json"}, before)


    def test_google_calendar_events_flow_into_agenda(self):
        ics = chr(10).join(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:z1", "DTSTART;TZID=Europe/Berlin:20261015T081500",
                         "DTEND;TZID=Europe/Berlin:20261015T091500", "SUMMARY:Zahnarzt", "END:VEVENT", "END:VCALENDAR"])
        env = {"CALENDAR_ICS_URL": "http://example.invalid/cal.ics"}
        with mock.patch.dict(os.environ, env), mock.patch.object(calendar_source, "fetch_text", lambda url, timeout=20: ics):
            sync.main()
        data = self.read("training-data.enc.json")
        self.assertEqual(data["planState"]["externalEvents"], 1)
        items = {(a["date"], i["title"]) for a in data["agenda"] for i in a["items"]}
        self.assertIn(("2026-10-15", "Zahnarzt"), items)

    def test_calendar_failure_does_not_break_sync(self):
        def boom(url, timeout=20):
            raise OSError("offline")
        env = {"CALENDAR_ICS_URL": "http://example.invalid/cal.ics"}
        with mock.patch.dict(os.environ, env), mock.patch.object(calendar_source, "fetch_text", boom):
            sync.main()
        self.assertEqual(self.read("training-data.enc.json")["planState"]["externalEvents"], 0)


    def test_no_progression_hint_while_sick(self):
        inputs = dict(PLAN_INPUTS, sick={"from": "2026-10-05", "to": None})
        raw = {"__plan": inputs, "__deload": {}}
        enc = crypto_utils.encrypt_json_bytes(DEK, json.dumps(raw).encode("utf-8"))
        (self.tmp / "data" / "overrides.enc.json").write_text(json.dumps(enc), encoding="utf-8")
        sync.main()
        self.assertIsNone(self.read("training-data.enc.json")["planState"]["hint"])

    def test_shoe_km_are_counted(self):
        inputs = dict(PLAN_INPUTS, shoes=[{"id": "g18", "name": "Brooks Ghost 18", "startDate": "2026-10-06", "retireKm": 700}])
        raw = {"__plan": inputs, "__deload": {}}
        enc = crypto_utils.encrypt_json_bytes(DEK, json.dumps(raw).encode("utf-8"))
        (self.tmp / "data" / "overrides.enc.json").write_text(json.dumps(enc), encoding="utf-8")
        acts = [{"name": "L1", "startTime": "2026-10-05T07:00:00", "type": "lauf", "distanceKm": 9.0, "durationMin": 50},
                {"name": "L2", "startTime": "2026-10-06T16:00:00", "type": "lauf", "distanceKm": 6.2, "durationMin": 40},
                {"name": "R1", "startTime": "2026-10-07T07:00:00", "type": "rad", "distanceKm": 30.0, "durationMin": 60}]
        with mock.patch.object(sync.garmin_source, "fetch_activities", lambda *a, **k: acts):
            sync.main()
        shoe = self.read("training-data.enc.json")["planState"]["shoes"][0]
        self.assertEqual(shoe["km"], 6.2)
        self.assertEqual(shoe["retireKm"], 700)


class WeightSources(unittest.TestCase):
    def test_merge_one_value_per_day_later_lists_win_sorted(self):
        garmin = [{"date": "2026-12-01", "weightKg": 88.0}, {"date": "2026-12-02", "weightKg": 87.6}]
        bridge = [{"date": "2026-12-02", "weightKg": 87.9}]
        out = sync.merge_weight_lists(garmin, bridge)
        self.assertEqual(out, [{"date": "2026-12-01", "weightKg": 88.0}, {"date": "2026-12-02", "weightKg": 87.9}])
        self.assertEqual(sync.merge_weight_lists(None, []), [])

    def test_garmin_weigh_ins_are_parsed_from_grams(self):
        import garmin_source

        class FakeApi:
            def get_weigh_ins(self, a, b):
                return {"dailyWeightSummaries": [
                    {"summaryDate": "2026-12-02", "latestWeight": {"weight": 88400.0}},
                    {"summaryDate": "2026-12-03", "latestWeight": {"weight": 87.9}},
                    {"summaryDate": "2026-12-04", "latestWeight": {"weight": None}},
                    {"summaryDate": "2026-12-05", "latestWeight": {"weight": 5000.0}}]}

        out = garmin_source.fetch_weight_history(FakeApi(), datetime(2026, 12, 1), datetime(2026, 12, 6))
        self.assertEqual(out, [{"date": "2026-12-02", "weightKg": 88.4}, {"date": "2026-12-03", "weightKg": 87.9}])

    def test_garmin_weigh_in_failure_returns_empty(self):
        import garmin_source

        class Broken:
            def get_weigh_ins(self, a, b):
                raise RuntimeError("nope")

        self.assertEqual(garmin_source.fetch_weight_history(Broken(), datetime(2026, 12, 1), datetime(2026, 12, 6)), [])


class ShoeKm(unittest.TestCase):
    RAW = [{"id": "a", "name": "Ghost 18", "startDate": "2026-10-06", "retireKm": 700, "startKm": 20}]

    def acts(self, *rows):
        return [{"startTime": d + "T07:00:00", "type": t, "distanceKm": km} for d, t, km in rows]

    def test_only_runs_after_start_count_plus_start_km(self):
        out = sync.compute_shoes(self.RAW, self.acts(("2026-10-05", "lauf", 9), ("2026-10-06", "lauf", 5), ("2026-10-06", "lauf", 2.5),
                                                     ("2026-10-07", "rad", 40)), [], "2026-08-01")
        self.assertEqual(out[0]["km"], 27.5)

    def test_km_before_the_window_are_remembered(self):
        first = sync.compute_shoes(self.RAW, self.acts(("2026-10-06", "lauf", 6)), [], "2026-08-01")
        later = sync.compute_shoes(self.RAW, self.acts(("2026-12-20", "lauf", 10)), first, "2026-11-01")
        self.assertEqual(later[0]["km"], 36.0)          # 20 Start + 6 (alt, ausserhalb des Fensters) + 10

    def test_window_days_are_refreshed_not_double_counted(self):
        first = sync.compute_shoes(self.RAW, self.acts(("2026-10-10", "lauf", 8)), [], "2026-08-01")
        again = sync.compute_shoes(self.RAW, self.acts(("2026-10-10", "lauf", 8)), first, "2026-08-01")
        self.assertEqual(again[0]["km"], 28.0)

    def test_incomplete_shoes_are_skipped(self):
        self.assertEqual(sync.compute_shoes([{"name": "x"}], [], [], "2026-08-01"), [])

if __name__ == "__main__":
    unittest.main(verbosity=2)
