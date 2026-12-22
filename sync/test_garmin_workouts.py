"""Tests fuer die Garmin-Workouts (komplett offline mit einer Fake-Schnittstelle):
python -m unittest test_garmin_workouts -v"""

import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import garmin_workouts as gw  # noqa: E402

VO2 = {"name": "VO2max-Intervalle", "detail": "6×2 min ALL OUT · auf jeden Fall schneller als 4:42 min/km (deiner Garmin-5-km-Prognose) – so schnell, wie du es alle Wiederholungen halten kannst · je 2 min locker traben · "
                                               "davor einlaufen (mind. 10 min, bis du am Platz bist), danach auslaufen · 10:30 Uhr, nicht nüchtern"}
SIM = {"name": "Backyard-Simulation", "detail": "18 km · 3 Runden à 6 km, jede volle Stunde ein Start, locker (Zone 2, 130–140 bpm) · in den Pausen essen/trinken · 09:00 Uhr"}
LONG = {"name": "Langer Lauf", "detail": "12 km · Zone 2 (130–140 bpm) · 06:30 Uhr, nach dem Frühstück"}


class FakeApi:
    def __init__(self):
        self.n = 100
        self.workouts, self.scheduled, self.log = {}, {}, []

    def upload_workout(self, w):
        self.n += 1
        self.workouts[self.n] = w
        self.log.append(("upload", w["workoutName"]))
        return {"workoutId": self.n}

    def schedule_workout(self, wid, day):
        self.n += 1
        self.scheduled[self.n] = (wid, day)
        return {"workoutScheduleId": self.n}

    def unschedule_workout(self, sid):
        self.scheduled.pop(sid, None)
        self.log.append(("unschedule", sid))

    def delete_workout(self, wid):
        self.workouts.pop(wid, None)
        self.log.append(("delete", wid))


class Builder(unittest.TestCase):
    def test_vo2_has_warmup_repeat_cooldown_and_pace_target(self):
        w = gw.build_workout(VO2)
        self.assertEqual(w["workoutName"], "Intervalle 6×2 min ALL OUT")
        steps = w["workoutSegments"][0]["workoutSteps"]
        self.assertEqual([s["stepType"]["stepTypeKey"] for s in steps], ["warmup", "repeat", "cooldown"])
        rep = steps[1]
        self.assertEqual(rep["numberOfIterations"], 6)
        work, rest = rep["workoutSteps"]
        self.assertEqual((work["endConditionValue"], rest["endConditionValue"]), (120.0, 120.0))
        self.assertEqual(work["targetType"]["workoutTargetTypeKey"], "pace.zone")
        self.assertAlmostEqual(work["targetValueOne"], 1000 / 282, places=3)      # nur Untergrenze: schneller als 4:42 min/km
        self.assertGreater(work["targetValueTwo"], 4.5)                           # nach oben praktisch offen (kein Piepen bei Vollgas)
        self.assertEqual(steps[0]["endCondition"]["conditionTypeKey"], "lap.button")      # Einlaufen: bis du die Lap-Taste drueckst
        self.assertEqual(steps[2]["endCondition"]["conditionTypeKey"], "lap.button")      # Auslaufen: ebenso
        self.assertEqual(w["estimatedDurationInSecs"], (15 + 6 * 4 + 10) * 60)

    def test_backyard_simulation_laps_with_lap_button_rests(self):
        w = gw.build_workout(SIM)
        self.assertEqual(w["workoutName"], "Backyard-Simulation 3×6 km")
        steps = w["workoutSegments"][0]["workoutSteps"]
        self.assertEqual([s["stepType"]["stepTypeKey"] for s in steps], ["interval", "rest", "interval", "rest", "interval"])
        self.assertEqual(steps[0]["endCondition"]["conditionTypeKey"], "distance")
        self.assertEqual(steps[0]["endConditionValue"], 6000.0)
        self.assertEqual(steps[1]["endCondition"]["conditionTypeKey"], "lap.button")
        self.assertEqual((steps[0]["targetValueOne"], steps[0]["targetValueTwo"]), (130.0, 140.0))
        self.assertEqual([s["stepOrder"] for s in steps], [1, 2, 3, 4, 5])

    def test_long_run_and_unknown_units(self):
        self.assertEqual(gw.build_workout(LONG)["workoutName"], "Langer Lauf 12 km")
        self.assertIsNone(gw.build_workout({"name": "Push", "detail": "x"}))
        self.assertIsNone(gw.build_workout({"name": "VO2max-Intervalle", "detail": "kaputt"}))


class Matching(unittest.TestCase):
    WEEKS = {"2026-11-09": {"days": {"Mittwoch": {"units": [VO2]}, "Samstag": {"units": [SIM, {"name": "Push", "detail": "x"}]}}},
             "2026-12-07": {"days": {"Montag": {"units": [LONG]}}}}

    def test_only_key_units_in_the_next_days(self):
        w = gw.wanted_workouts(self.WEEKS, date(2026, 11, 10), days_ahead=14)
        self.assertEqual(sorted(w), ["2026-11-11|VO2max-Intervalle", "2026-11-14|Backyard-Simulation"])
        none_yet = gw.wanted_workouts(self.WEEKS, date(2026, 11, 10), days_ahead=2)
        self.assertEqual(sorted(none_yet), ["2026-11-11|VO2max-Intervalle"])

    def test_sync_is_idempotent_replaces_changes_and_removes_dropped_units(self):
        api = FakeApi()
        wanted = gw.wanted_workouts(self.WEEKS, date(2026, 11, 10), days_ahead=14)
        state = gw.sync_workouts(api, wanted, {}, log=lambda *_: None)
        self.assertEqual(len(api.workouts), 2)
        self.assertEqual(len(api.scheduled), 2)
        # zweiter Lauf ohne Aenderung: nichts passiert
        before = list(api.log)
        state2 = gw.sync_workouts(api, wanted, state, log=lambda *_: None)
        self.assertEqual(api.log, before)
        self.assertEqual(state2, state)
        # Einheit aendert sich -> altes Workout raus, neues rein
        changed = {"2026-11-09": {"days": {"Mittwoch": {"units": [{**VO2, "detail": VO2["detail"].replace("6×2", "5×3")}]}, "Samstag": {"units": [SIM]}}}}
        state3 = gw.sync_workouts(api, gw.wanted_workouts(changed, date(2026, 11, 10)), state2, log=lambda *_: None)
        names = sorted(w["workoutName"] for w in api.workouts.values())
        self.assertEqual(names, ["Backyard-Simulation 3×6 km", "Intervalle 5×3 min ALL OUT"])
        self.assertEqual(len(api.scheduled), 2)
        # Einheit faellt weg -> aus Kalender und Bibliothek entfernt
        state4 = gw.sync_workouts(api, {}, state3, log=lambda *_: None)
        self.assertEqual((len(api.workouts), len(api.scheduled), state4), (0, 0, {"items": {}}))

    def test_api_errors_never_raise(self):
        class Broken(FakeApi):
            def upload_workout(self, w):
                raise OSError("garmin down")
        wanted = gw.wanted_workouts(self.WEEKS, date(2026, 11, 10))
        msgs = []
        state = gw.sync_workouts(Broken(), wanted, {}, log=msgs.append)
        self.assertTrue(state["items"] and all(v.get("failed") for v in state["items"].values()))
        self.assertTrue(any("fehlgeschlagen" in m for m in msgs))
        msgs2 = []
        gw.sync_workouts(Broken(), wanted, state, log=msgs2.append)           # derselbe Inhalt wird nicht bei jedem Sync neu versucht
        self.assertEqual(msgs2, [])

    def test_failed_removal_is_tried_again_the_next_day(self):
        class Stuck(FakeApi):
            stuck = True

            def unschedule_workout(self, sid):
                if self.stuck:
                    raise OSError("garmin down")
                super().unschedule_workout(sid)
        api, day = Stuck(), date(2026, 11, 10)
        state = gw.sync_workouts(api, gw.wanted_workouts(self.WEEKS, day), {}, log=lambda *_: None, today=day)
        n = len(state["items"])
        state = gw.sync_workouts(api, {}, state, log=lambda *_: None, today=day)
        self.assertEqual(len(state["items"]), n)                              # noch nicht vergessen, sonst stuende es spaeter doppelt im Kalender
        api.stuck = False
        self.assertEqual(gw.sync_workouts(api, {}, state, log=lambda *_: None, today=day), state)
        state = gw.sync_workouts(api, {}, state, log=lambda *_: None, today=date(2026, 11, 11))
        self.assertEqual((state["items"], api.scheduled), ({}, {}))


class NewUnits(unittest.TestCase):
    def test_easy_run_bike_stairs_and_ergo(self):
        z2 = gw.build_workout({"name": "Zone-2-Lauf", "detail": "6 km · ganz locker, 130–140 bpm · Laufband: ca. 9,0 km/h"})
        self.assertEqual(z2["workoutName"], "Zone-2-Lauf 6 km")
        self.assertEqual(z2["sportType"]["sportTypeKey"], "running")
        bike = gw.build_workout({"name": "Rad Zone 2", "detail": "165 W · 60 min · 07:00 Uhr, nüchtern"})
        self.assertEqual(bike["sportType"]["sportTypeKey"], "cycling")
        self.assertEqual(bike["workoutSegments"][0]["workoutSteps"][0]["endConditionValue"], 3600.0)
        stairs = gw.build_workout({"name": "Stairmaster (15 min)", "detail": "15 min gleichmäßig"})
        self.assertEqual(stairs["estimatedDurationInSecs"], 900)
        ergo = gw.build_workout({"name": "Ergo-Blöcke (Rudern/SkiErg)", "detail": "6 × 5 min"})
        steps = ergo["workoutSegments"][0]["workoutSteps"]
        self.assertEqual([x.get("numberOfIterations") for x in steps if x["type"] == "RepeatGroupDTO"], [2, 4])

    def test_treadmill_intervals_are_understood(self):
        w = gw.build_workout({"name": "VO2max-Intervalle", "detail": "5×3 min bei 13,5 km/h auf dem Laufband (1 % Steigung) · dazwischen je 3 min mit 7 km/h gehen/traben"})
        self.assertEqual(w["workoutName"], "Intervalle 5×3 min hart")


class RealTexts(unittest.TestCase):
    """Texte, wie der Planer sie heute schreibt - daran sind frueher lange und lockere Laeufe gescheitert."""

    def name(self, unit_name, detail, **extra):
        w = gw.build_workout({"name": unit_name, "detail": detail, **extra})
        return w and w["workoutName"]

    def test_rope_warmup_in_front_does_not_hide_the_run(self):
        self.assertEqual(self.name("Langer Lauf", "Vorher Seil 3×100 · 10 km · Zone 2 (130–140 bpm) · 09:00 Uhr, nach dem Frühstück"), "Langer Lauf 10 km")
        self.assertEqual(self.name("Zone-2-Lauf", "Vorher Seil 4×60 · 4 km · ganz locker"), "Zone-2-Lauf 4 km")
        self.assertEqual(self.name("Zone-2-Lauf", "Text ohne Strecke", type="lauf", plannedKm=4.5), "Zone-2-Lauf 4,5 km")
        self.assertEqual(self.name("VO2max-Intervalle", "Vorher Seil 3×100 · 5×4 min bei 13,5 km/h auf dem Laufband"), "Intervalle 5×4 min hart")
        self.assertEqual(self.name("Backyard-Simulation", "Vorher Seil 3×100 · 40.2 km · 6 Runden à 6.7 km, jede volle Stunde"), "Backyard-Simulation 6×6,7 km")

    def test_hill_training_uses_the_lap_button(self):
        w = gw.build_workout({"name": "VO2max-Intervalle", "detail": "Vorher Seil 3×100 · 3 km locker zum Hügel (Puls 130–140) · 6× bergauf, je 60–90 s zügig · runter locker traben · danach 3 km locker zurück"})
        self.assertEqual(w["workoutName"], "Hügeltraining 6×")
        self.assertEqual(w["workoutSegments"][0]["workoutSteps"][1]["numberOfIterations"], 6)

    def test_bike_with_a_pulse_limit(self):
        w = gw.build_workout({"name": "Rad Zone 2", "detail": "Vorher Seil 2×60 · Puls max. 130, Watt egal · 40 min · 07:00 Uhr, nüchtern"})
        self.assertEqual((w["workoutName"], w["workoutSegments"][0]["workoutSteps"][0]["targetValueTwo"]), ("Rad Zone 2 40 min", 130.0))

    def test_every_key_run_of_the_real_planner_gets_a_workout(self):
        import planner
        weeks = planner.generate_plan({"settings": {"planMode": "allrounder", "hybridFrom": "2026-11-30"}}, date(2026, 12, 28), date(2027, 9, 26), date(2026, 12, 28))
        runs = [u for w in weeks.values() for d in w["days"].values() for u in d["units"] if u["type"] == "lauf" and u["name"] in gw.KEY_UNITS]
        self.assertGreater(len(runs), 60)
        self.assertEqual([u["detail"] for u in runs if not gw.build_workout(u)], [])


class MovesAndSickness(unittest.TestCase):
    WEEKS = Matching.WEEKS

    def keys(self, **ov):
        return sorted(gw.wanted_workouts(self.WEEKS, date(2026, 11, 10), days_ahead=14, overrides=ov))

    def test_moved_unit_is_scheduled_on_its_new_day(self):
        self.assertEqual(self.keys(__moves={"2026-11-09|Mittwoch|VO2max-Intervalle": "2026-11-13"}), ["2026-11-13|VO2max-Intervalle@Mittwoch", "2026-11-14|Backyard-Simulation"])

    def test_cancelled_unit_gets_none(self):
        self.assertEqual(self.keys(**{"2026-11-11": {"units": {"VO2max-Intervalle": "skipped"}}}), ["2026-11-14|Backyard-Simulation"])

    def test_nothing_from_the_first_day_of_an_open_sickness(self):
        self.assertEqual(self.keys(__plan={"sick": {"from": "2026-11-12"}}), ["2026-11-11|VO2max-Intervalle"])
        self.assertEqual(self.keys(__plan={"sick": {"from": "2026-11-08", "to": None}}), [])
        self.assertEqual(len(self.keys(__plan={"sick": {"from": "2026-11-01", "to": "2026-11-08"}})), 2)

    def test_failed_upload_is_tried_again_the_next_day_only(self):
        class Broken(FakeApi):
            def upload_workout(self, w):
                raise OSError("garmin down")
        wanted, quiet = gw.wanted_workouts(self.WEEKS, date(2026, 11, 10)), lambda *_: None
        state = gw.sync_workouts(Broken(), wanted, {}, log=quiet, today=date(2026, 11, 10))
        api = FakeApi()
        self.assertEqual(gw.sync_workouts(api, wanted, state, log=quiet, today=date(2026, 11, 10)), state)
        gw.sync_workouts(api, wanted, state, log=quiet, today=date(2026, 11, 11))
        self.assertEqual(len(api.scheduled), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
