"""Mehrere Syncs hintereinander mit erfundenen Daten: was bleibt erhalten, was wird wie gezaehlt?
Laeuft komplett offline: python -m unittest test_sync_state -v"""

import contextlib
import io
import json
import os
import shutil
import socket
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import crypto_utils  # noqa: E402
import garmin_source  # noqa: E402
import garmin_workouts  # noqa: E402
import plan_match  # noqa: E402
import sync  # noqa: E402

REPO = Path(__file__).parent.parent
DEK = os.urandom(32)


def act(day, typ="lauf", km=5.0, mins=33, hr=138, raw=None, kind=None, name="Lauf", at="10:00"):
    raw = raw or {"lauf": "running", "rad": "indoor_cycling", "kraft": "strength_training", "core": "indoor_cardio"}.get(typ, "other")
    a = {"startTime": f"{day} {at}:00", "name": name, "type": typ, "rawType": raw, "distanceKm": km, "durationMin": mins, "avgHr": hr, "elevationGainM": 0}
    if typ == "lauf" and km:
        a["paceSecPerKm"] = mins * 60 / km
    if typ == "rad":
        a["avgSpeedKmh"] = round(km / mins * 60, 1)
    if kind:
        a["kind"] = kind
    return a


def no_network(*_a, **_k):
    raise AssertionError("Test darf nicht ins Netz")


class SyncBox(unittest.TestCase):
    """Fuehrt sync.main() zu einer beliebigen Zeit in einem eigenen Datenordner aus."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        shutil.copy(REPO / "data" / "plan-template.json", self.data / "plan-template.json")
        self.acts, self.steps, self.bridge, self.garmin_fails, self.workouts = [], {}, None, None, {}
        self.overrides, self.nights = {"__plan": {}}, []
        for target, name, value in [
            (sync, "PLAN_PATH", self.data / "plan-template.json"), (sync, "OUTPUT_PATH", self.data / "training-data.json"),
            (sync, "ENCRYPTED_OUTPUT_PATH", self.data / "training-data.enc.json"), (sync, "OVERRIDES_PATH", self.data / "overrides.enc.json"),
            (sync, "PLAN_OUT_PATH", self.data / "plan.enc.json"), (sync, "GARMIN_WORKOUTS_STATE", self.data / "garmin-workouts.enc.json"),
            (sync, "cleanup_stale_requests", lambda *_: None), (sync.calendar_source, "load_events", lambda *_: []),
            (garmin_source, "get_client", self.client), (garmin_source, "fetch_activities", self.fetch_activities),
            (garmin_source, "fetch_daily_metrics", lambda api, day: {"totalMin": 450, "sleepScore": 77}),
            (garmin_source, "fetch_hrv_history", lambda api, end, **k: {end.strftime("%Y-%m-%d"): 60}), (garmin_source, "fetch_vo2max_history", lambda *a, **k: [{"date": "2026-10-01", "value": 50.0}]),
            (garmin_source, "fetch_steps_history", lambda *a, **k: dict(self.steps)), (garmin_source, "fetch_recovery_trend", lambda *a, **k: list(self.nights)),
            (garmin_source, "fetch_race_predictions", lambda *a, **k: {"time5kSec": 1410}), (garmin_source, "fetch_training_metrics", lambda *a: {"ftpW": 250}),
            (garmin_source, "fetch_weight_history", lambda *a: []), (sync.health_bridge_source, "fetch_latest_weight", lambda: self.bridge),
            (sync.renpho_source, "fetch_weight_history", lambda: []),
            (garmin_workouts, "sync_workouts", self.fake_workouts), (socket, "create_connection", no_network),
        ]:
            p = mock.patch.object(target, name, value)
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch.dict(os.environ, {"DATA_ENCRYPTION_KEY": crypto_utils.b64(DEK), "CALENDAR_ICS_URL": "", "GITHUB_TOKEN": ""})
        p.start()
        self.addCleanup(p.stop)

    def client(self):
        if self.garmin_fails:
            raise self.garmin_fails
        return object()

    def fetch_activities(self, _api, start, end):
        a, b = start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d")
        return sorted((x for x in self.acts if a <= x["startTime"][:10] <= b), key=lambda x: x["startTime"], reverse=True)

    def fake_workouts(self, _api, wanted, state, log=print, today=None):
        self.workouts, self.workouts_before = wanted, state
        return {"items": {k: {"hash": h} for k, (_w, h) in wanted.items()}}

    def sync(self, when, expect_exit=None):
        now = datetime.fromisoformat(when)

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return now.replace(tzinfo=tz) if tz else now

        self.write("overrides.enc.json", self.overrides)
        with mock.patch.object(sync, "datetime", Clock), contextlib.redirect_stdout(io.StringIO()) as out:
            if expect_exit is None:
                sync.main()
            else:
                with self.assertRaises(SystemExit) as cm:
                    sync.main()
                self.assertEqual(cm.exception.code, expect_exit)
        (self.data / "training-data.json").unlink(missing_ok=True)       # im Workflow gibt es die unverschluesselte Datei nie
        self.log = out.getvalue()
        return self.read("training-data.enc.json") if expect_exit is None else None

    def write(self, name, obj):
        enc = crypto_utils.encrypt_json_bytes(DEK, json.dumps(obj).encode("utf-8"))
        (self.data / name).write_text(json.dumps(enc), encoding="utf-8")

    def read(self, name):
        return crypto_utils.decrypt_json(DEK, json.loads((self.data / name).read_text(encoding="utf-8")))

    def units(self, days, wd):
        return {u["name"]: u for u in next(d for d in days if d["weekday"] == wd)["units"]}

    def first(self, data, typ, *, tag="pflicht", skip=()):
        """(Wochentag, Datum, Einheit) der ersten passenden Einheit der laufenden Woche."""
        for d in data["week"]["days"]:
            for u in d["units"]:
                if u["type"] == typ and u["tag"] == tag and d["weekday"] not in skip:
                    return d["weekday"], d["date"], u
        self.fail(f"keine Einheit {typ}")


class Shoes(SyncBox):
    RUNS = [("2026-10-27", 4.0), ("2026-10-31", 9.0), ("2026-11-13", 7.5), ("2026-11-21", 15.0), ("2026-12-09", 5.0), ("2026-12-29", 6.0), ("2027-02-10", 8.0)]

    def test_km_never_shrink_when_the_window_moves_on(self):
        self.overrides["__plan"]["shoes"] = [{"id": "s1", "name": "Testschuh", "startDate": "2026-10-27", "retireKm": 700, "startKm": 2}]
        self.acts = [act(d, km=km, mins=round(km * 6.5)) for d, km in self.RUNS]
        for when in ("2026-12-22 09:00", "2026-12-27 21:00", "2026-12-28 06:00", "2027-01-04 06:00", "2027-01-18 06:00", "2027-02-15 06:00", "2027-05-03 06:00"):
            shoe = self.sync(when)["planState"]["shoes"][0]
            self.assertEqual(shoe["km"], round(2 + sum(km for d, km in self.RUNS if d <= when[:10]), 1), when)
            self.assertEqual(shoe["daily"], {d: km for d, km in self.RUNS if d <= when[:10]})

    def test_a_day_garmin_forgets_is_kept_and_a_correction_wins(self):
        raw = [{"id": "s1", "startDate": "2026-10-27"}]
        prev = [{"id": "s1", "daily": {"2026-11-11": 7.5, "2026-11-12": 4.0}}]
        out = sync.compute_shoes(raw, [act("2026-11-12", km=3.8)], prev, "2026-11-01")
        self.assertEqual(out[0]["daily"], {"2026-11-11": 7.5, "2026-11-12": 3.8})

    def test_treadmill_walking_wears_the_shoe_but_is_no_run(self):
        raw = {"activityId": 1, "startTimeLocal": "2026-11-11 10:00:00", "duration": 720, "distance": 800, "activityType": {"typeKey": "treadmill_running"}}
        a = garmin_source._normalize_activity(raw)
        self.assertEqual((a["type"], a["kind"], a["rawType"]), ("sonstiges", "gehen", "treadmill_running"))
        self.assertNotIn("paceSecPerKm", a)
        self.assertEqual(sync.compute_shoes([{"id": "s", "startDate": "2026-11-01"}], [a], [], "2026-10-01")[0]["km"], 0.8)


class Moves(SyncBox):
    def setUp(self):
        super().setUp()
        self.base = self.sync("2026-10-12 06:00")
        self.home, self.home_iso, self.run = self.first(self.base, "lauf", skip=("Freitag", "Samstag", "Sonntag"))
        self.friday = "2026-10-16"
        self.overrides["__moves"] = {f"2026-10-12|{self.home}|{self.run['name']}": self.friday}
        self.km = plan_match.planned_km(self.run) or 8.0

    def status(self, data):
        return self.units(data["week"]["days"], self.home)[self.run["name"]]["status"]

    def test_unit_stays_at_home_but_is_only_missed_after_its_new_day(self):
        self.assertEqual(self.status(self.sync("2026-10-16 07:00")), "planned")          # heute noch offen
        self.assertEqual(self.status(self.sync("2026-10-17 07:00")), "skipped")

    def test_run_on_the_new_day_ticks_it_off_without_an_extra(self):
        self.acts = [act(self.friday, km=self.km, mins=round(self.km * 6.5))]
        data = self.sync("2026-10-16 20:00")
        self.assertEqual(self.status(data), "done")
        extras = [u["name"] for d in data["week"]["days"] for u in d["units"] if u["name"].endswith(plan_match.EXTRA)]
        self.assertEqual(extras, [])

    def test_quota_counts_moved_and_manual_units(self):
        def quote(data):
            w = data["performance"]["weeks"][-1]
            return w["pflichtDone"], w["pflichtTotal"]
        done, total = quote(self.sync("2026-10-16 07:00"))
        self.assertEqual(done, 0)
        self.assertEqual(quote(self.sync("2026-10-17 07:00"))[1] - total, 1 + sum(
            u["tag"] == "pflicht" for u in self.units(self.base["week"]["days"], "Freitag").values()))
        self.overrides[self.friday] = {"units": {f"{self.run['name']}@{self.home}": "done"}}
        self.assertEqual(quote(self.sync("2026-10-17 07:00"))[0], 1)

    def test_garmin_workout_is_on_the_new_day(self):
        self.sync("2026-10-13 07:00")
        keys = [k for k in self.workouts if k.split("|")[1].split("@")[0] == self.run["name"] and "2026-10-12" <= k[:10] <= "2026-10-18"]
        self.assertIn(f"{self.friday}|{self.run['name']}@{self.home}", keys)
        self.assertNotIn(f"{self.home_iso}|{self.run['name']}", keys)


class Quota(SyncBox):
    def test_past_week_keeps_its_plan_and_quota(self):
        """Frueher wurden alte Wochen gegen die uralte Vorlage gerechnet und aenderten ihre Quote noch Wochen spaeter."""
        first = self.sync("2026-10-12 06:00")
        for d in first["week"]["days"]:
            self.overrides[d["date"]] = {"units": {u["name"]: "done" for u in d["units"] if u["tag"] == "pflicht"}}
        for day in range(13, 19):
            data = self.sync(f"2026-10-{day} 21:00")
        want = {k: data["performance"]["weeks"][-1][k] for k in ("completionPct", "pflichtDone", "pflichtTotal")}
        self.assertEqual(want["completionPct"], 100)
        self.assertGreater(want["pflichtTotal"], 4)
        names = [[u["name"] for u in d["units"]] for d in data["week"]["days"]]
        self.overrides["__plan"]["settings"] = {"longRunMaxKm": 12, "runScalePct": 60}                   # neue Einstellungen aendern die Vergangenheit nicht
        for when in ("2026-10-19 06:00", "2026-11-02 06:00", "2026-11-16 06:00", "2026-11-23 06:00", "2026-12-07 06:00"):
            data = self.sync(when)
            got = next(w for w in data["performance"]["weeks"] if w["monday"] == "2026-10-12")
            self.assertEqual({k: got[k] for k in want}, want, when)
            plan = self.read("plan.enc.json")["weeks"].get("2026-10-12")
            if plan:
                self.assertEqual([[u["name"] for u in plan["days"][d["weekday"]]["units"]] for d in first["week"]["days"]], names, when)

    def test_the_week_does_not_grow_while_it_passes(self):
        """Core, Plyometrie und die leichte Ergo-Einheit stehen schon hinter ihm: sie duerfen spaeter in der Woche nicht noch einmal auftauchen."""
        spaet, frueh = [{"start": "16:00", "end": "22:00"}], [{"start": "08:00", "end": "14:00"}]
        self.overrides["__plan"] = {
            "settings": {"planMode": "allrounder", "hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "plyoFrom": "2026-11-30", "coreSessions": 2},
            "runOverrides": {"2026-12-14": {"runDays": 4, "reps": 0, "thrMin": 0, "deload": True, "z2Km": 5, "longKm": 10, "ergoLight": True}},
            "shifts": {"2026-12-14": frueh, "2026-12-15": frueh, "2026-12-17": spaet, "2026-12-18": spaet}}
        def week():
            days = self.read("plan.enc.json")["weeks"]["2026-12-14"]["days"]
            return [[wd for wd, d in days.items() for u in d["units"] if u["name"].startswith(name)] for name in ("Core", "Ergo", "Plyometrie")]
        self.sync("2026-12-14T05:00")
        first = week()
        self.assertEqual([len(x) for x in first[:2]], [2, 1])
        for day in range(15, 21):
            self.sync(f"2026-12-{day}T05:00")
            self.assertEqual(week()[:2], first[:2], day)
            self.assertLessEqual(len(week()[2]), 2, day)

    def test_plan_is_always_computed_from_the_same_start(self):
        """Jede Woche haengt an der davor: ein wandernder Anfang laesst den Plan an manchen Montagen umspringen."""
        starts, real = [], sync.planner.generate_plan
        with mock.patch.object(sync.planner, "generate_plan", lambda inp, von, *a, **k: (starts.append(von), real(inp, von, *a, **k))[1]):
            self.sync("2026-12-20T20:00")
            self.sync("2026-12-21T06:00")
        self.assertEqual(starts, [sync.planner.PROGRAM_START_MONDAY] * 2)
        self.assertEqual(min(self.read("plan.enc.json")["weeks"]), "2026-11-23")          # behalten werden 4 Wochen zurueck

    def test_weeks_without_a_plan_have_no_quota(self):
        weeks = self.sync("2026-10-12 06:00")["performance"]["weeks"]
        self.assertIsNone(weeks[0]["completionPct"])

    def test_sick_days_count_neither_way_and_give_no_hint(self):
        self.sync("2026-10-12 06:00")
        self.overrides["__plan"]["sick"] = {"from": "2026-10-13", "to": "2026-10-16"}
        self.overrides["__plan"]["sickHistory"] = [{"from": "2026-10-17", "to": "2026-10-18"}]
        data = self.sync("2026-10-18 22:00")
        week = data["performance"]["weeks"][-1]
        self.assertEqual(week["sickDays"], 6)
        monday = sum(u["tag"] == "pflicht" for u in self.units(data["week"]["days"], "Montag").values())
        self.assertEqual(week["pflichtTotal"], monday)
        self.assertIsNone(data["planState"]["hint"])

    def test_today_is_not_missed_yet(self):
        data = self.sync("2026-10-12 06:00")
        self.assertIsNone(data["performance"]["weeks"][-1]["completionPct"])


class GarminDown(SyncBox):
    def test_plan_is_computed_with_new_inputs_and_old_values_stay(self):
        self.overrides["__plan"]["shoes"] = [{"id": "s1", "startDate": "2026-10-01"}]
        self.acts = [act("2026-10-12", km=6, mins=39), act("2026-10-13", "rad", km=25, mins=60)]
        self.bridge = {"date": "2026-10-13", "weightKg": 80.0}
        good = self.sync("2026-10-13 20:00")
        self.assertIsNone(good["garminError"])
        self.assertEqual(good["garminAt"], good["syncedAt"])
        self.garmin_fails, self.bridge = RuntimeError("Garmin-Login fehlgeschlagen: jemand@example.org"), None
        self.overrides["__plan"]["shifts"] = {"2026-10-15": [{"start": "10:00", "end": "16:00"}]}
        bad = self.sync("2026-10-14 08:00")
        self.assertEqual(bad["garminError"], "Garmin-Anmeldung klappt gerade nicht")
        self.assertNotIn("example.org", self.log)
        self.assertEqual(bad["garminAt"], good["syncedAt"])
        self.assertNotEqual(bad["syncedAt"], good["syncedAt"])
        self.assertIn("Arbeit 10:00–16:00", next(d for d in bad["week"]["days"] if d["weekday"] == "Donnerstag")["focus"])
        self.assertEqual(bad["planState"]["shoes"], good["planState"]["shoes"])
        self.assertEqual(bad["history"]["log"], good["history"]["log"])
        self.assertEqual(bad["today"]["body"], good["today"]["body"])
        self.assertEqual(bad["planState"]["metrics"]["ftpW"], 250)
        self.assertEqual(bad["week"]["actuals"]["runVolumeKm"], 6)
        self.assertIsNone(bad["today"]["sleep"]["sleepScore"])            # Schlaf von gestern nicht als heutigen zeigen
        later = self.sync("2026-10-16 09:00")                             # was seit dem Ausfall war, weiss niemand: offen statt ausgefallen
        states = {u["status"] for d in later["week"]["days"] if d["date"] >= "2026-10-13" for u in d["units"] if u["tag"] != "extra"}
        self.assertNotIn("skipped", states)
        self.assertEqual(later["performance"]["weeks"][-1]["pflichtTotal"], good["performance"]["weeks"][-1]["pflichtTotal"])
        again = self.sync("2026-10-14 09:00")
        self.assertEqual(again["garminAt"], good["syncedAt"])
        self.garmin_fails = None
        self.assertIsNone(self.sync("2026-10-14 10:00")["garminError"])

    def test_weights_measured_during_the_outage_are_remembered(self):
        """Die Bridge kennt immer nur die letzte Messung: ohne Merken fehlten nach dem Ausfall die Tage dazwischen."""
        self.sync("2026-10-05 08:00")
        self.garmin_fails = OSError("offline")
        for day, kg in ((6, 80.0), (7, 82.0)):
            self.bridge = {"date": f"2026-10-0{day}", "weightKg": kg}
            self.sync(f"2026-10-0{day} 08:00")
        self.garmin_fails = self.bridge = None
        data = self.sync("2026-10-08 08:00")
        self.assertEqual(data["performance"]["weeks"][-1]["weightKg"], 81.0)
        self.assertIsNone(data["garminError"])

    def test_an_empty_answer_counts_as_an_outage(self):
        """Neun Wochen ohne eine einzige Aktivitaet, obwohl es gerade noch welche gab: Garmin liefert Unsinn."""
        self.acts = [act("2026-10-12", km=6, mins=39)]
        good = self.sync("2026-10-13 20:00")
        self.acts = []
        bad = self.sync("2026-10-14 08:00")
        self.assertEqual(bad["garminError"], "Garmin ist gerade nicht erreichbar")
        self.assertEqual(bad["history"]["log"], good["history"]["log"])

    def test_without_any_earlier_state_nothing_is_written(self):
        self.garmin_fails = OSError("offline")
        self.sync("2026-10-13 20:00", expect_exit=1)
        self.assertFalse((self.data / "training-data.enc.json").exists())
        self.assertFalse((self.data / "plan.enc.json").exists())

    def test_error_texts(self):
        self.assertEqual(sync.garmin_error_text(EOFError("EOF when reading a line")), "Garmin will einen Bestätigungscode")
        self.assertEqual(sync.garmin_error_text(OSError("timed out")), "Garmin ist gerade nicht erreichbar")
        self.assertEqual(sync.garmin_error_text(RuntimeError("429 Too Many Requests")), "Garmin bremst gerade (zu viele Anfragen)")


class GarminNights(unittest.TestCase):
    class Api:
        def get_sleep_daily(self, start, end):
            return [{"calendarDate": "2026-10-13", "values": {"deepTime": 4680, "lightTime": 15060, "remTime": 6060, "sleepScore": 88, "restingHeartRate": 49, "hrvStatus": "BALANCED"}},
                    {"calendarDate": "2026-10-12", "values": {"totalSleepTimeInSeconds": 25800, "sleepScore": None}}, {"calendarDate": "2026-10-11"}]

        def get_hrv_data_range(self, start, end):
            return {"hrvSummaries": [{"calendarDate": "2026-10-13", "lastNightAvg": 47}, {"calendarDate": "2026-10-12", "lastNightAvg": None}]}

    def test_nights_and_hrv(self):
        nights = garmin_source.fetch_recovery_trend(self.Api(), datetime(2026, 10, 13))
        self.assertEqual([(n["date"], n["sleepMin"], n["restingHr"]) for n in nights], [("2026-10-11", None, None), ("2026-10-12", 430, None), ("2026-10-13", 430, 49)])
        self.assertEqual(garmin_source.fetch_hrv_history(self.Api(), datetime(2026, 10, 13)), {"2026-10-13": 47})
        self.assertEqual(garmin_source.fetch_hrv_history(object(), datetime(2026, 10, 13)), {})


class DataTexts(SyncBox):
    def test_nights_reach_the_page_and_only_the_last_five_count_for_the_warning(self):
        days = [(datetime(2026, 10, 13) - timedelta(days=27 - i)).strftime("%Y-%m-%d") for i in range(28)]
        self.nights = [{"date": d, "sleepMin": 420 + i, "sleepScore": 80, "restingHr": 60 if i < 20 else 48, "hrvStatus": "BALANCED"} for i, d in enumerate(days)]
        self.acts = [act("2026-10-12", km=6, mins=39), act("2026-10-10", km=14, mins=90)]
        data = self.sync("2026-10-13 20:00")
        nights = data["history"]["recovery"]
        self.assertEqual((len(nights), nights[0]["date"], nights[-1]), (28, "2026-09-16", {"date": "2026-10-13", "sleepMin": 447, "sleepScore": 80, "restingHr": 48, "hrv": 60}))
        self.assertNotIn("hrv", nights[0])                              # fehlende Werte fehlen, statt null zu sein
        self.assertEqual(data["today"]["sleep"]["hrvBaseline"], 60)
        self.assertIsNone(data["today"]["overloadWarning"])
        weeks = {w["monday"]: w for w in data["performance"]["weeks"]}
        self.assertEqual((weeks["2026-10-05"]["longestRunKm"], weeks["2026-10-12"]["longestRunKm"]), (14, 6))
        self.assertTrue(all(p.get("avgHr") for p in data["performance"]["runPace"]))

    def test_inputs_rev_is_the_iv_of_the_used_file(self):
        data = self.sync("2026-10-13 20:00")
        self.assertEqual(data["inputsRev"], json.loads((self.data / "overrides.enc.json").read_text())["iv"])

    def test_walking_and_jogging_breaks_stay_out_of_the_pace_chart(self):
        self.acts = [act("2026-10-12", km=6, mins=39), act("2026-10-13", km=20, mins=180), act("2026-10-13", km=1.3, mins=9)]
        perf = self.sync("2026-10-13 20:00")["performance"]
        self.assertEqual([(p["date"], p["paceSecPerKm"]) for p in perf["runPace"]], [("2026-10-12", 390)])

    def test_compare_uses_the_same_day_and_today_does_not_drag_the_steps_down(self):
        self.acts = [act("2026-10-05", km=5), act("2026-10-10", km=10), act("2026-09-10", km=7), act("2026-09-28", km=9)]
        self.steps = {"2026-10-12": {"steps": 9000}, "2026-10-13": {"steps": 300}}
        data = self.sync("2026-10-13 08:00")
        self.assertEqual((data["history"]["weekCompare"]["lastWeek"]["distanceKm"], data["history"]["weekCompare"]["lastWeek"]["sameDayKm"]), (15, 5))
        self.assertEqual((data["history"]["monthCompare"]["lastMonth"]["distanceKm"], data["history"]["monthCompare"]["lastMonth"]["sameDayKm"]), (16, 7))
        self.assertEqual(data["performance"]["weeks"][-1]["avgSteps"], 9000)
        self.assertTrue(data["performance"]["weeks"][-1]["current"])

    def test_weights_from_the_bridge_are_remembered(self):
        self.bridge = {"date": "2026-10-06", "weightKg": 81.0}
        self.sync("2026-10-06 08:00")
        self.bridge = {"date": "2026-10-13", "weightKg": 80.0}
        data = self.sync("2026-10-13 08:00")
        self.assertEqual([w["weightKg"] for w in data["performance"]["weeks"][-2:]], [81.0, 80.0])
        self.assertEqual(data["today"]["body"]["weightDate"], "2026-10-13")

    def test_renpho_is_only_asked_when_switched_on(self):
        asked = []
        with mock.patch.object(sync.renpho_source, "fetch_weight_history", lambda: asked.append(1) or []):
            for hour in range(3, 7):
                self.sync(f"2026-12-24 {hour:02d}:30")
            self.assertEqual(asked, [])
            with mock.patch.dict(os.environ, {"RENPHO_DIRECT": "1"}):
                for hour in range(3, 7):
                    self.sync(f"2026-12-25 {hour:02d}:30")
            self.assertEqual(len(asked), 1)

    def test_workout_state_is_encrypted_and_never_lost(self):
        self.sync("2026-10-13 08:00")
        raw = (self.data / "garmin-workouts.enc.json").read_text(encoding="utf-8")
        self.assertTrue(self.workouts)
        self.assertNotIn("items", raw)
        self.assertEqual(set(self.read("garmin-workouts.enc.json")["items"]), set(self.workouts))
        self.sync("2026-10-13 09:00")
        self.assertEqual(set(self.workouts_before["items"]), set(self.workouts))
        (self.data / "garmin-workouts.enc.json").write_text("{}", encoding="utf-8")          # unlesbar: lieber nichts tun als jedes Workout doppelt anlegen
        self.workouts = "unberuehrt"
        self.sync("2026-10-13 10:00")
        self.assertEqual(self.workouts, "unberuehrt")

    def test_no_workouts_while_sick(self):
        self.sync("2026-10-13 08:00")
        self.assertTrue(self.workouts)
        self.overrides["__plan"]["sick"] = {"from": "2026-10-13", "to": None}
        self.sync("2026-10-13 09:00")
        self.assertEqual(self.workouts, {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
