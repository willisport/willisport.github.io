"""Zuordnung Garmin -> Plan, Verschiebungen, Krankheit, Quote (erfundene Daten): python -m unittest test_plan_match -v"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import plan_match as pm  # noqa: E402
from common import is_walking_pace, map_garmin_type  # noqa: E402

MON = "2027-01-11"
STR, CARDIO = ["strength_training"], ["strength_training", "cardio"]
WALK = CARDIO + ["walking", "running"]
ERGO = ["rowing", "indoor_rowing", "cardio", "fitness_equipment", "other"]


def unit(name, typ, dur, detail="", hints=None, tag="pflicht", **extra):
    return {"name": name, "type": typ, "tag": tag, "plannedDurationMin": dur, "detail": detail, **({"matchHint": {"activityTypes": hints}} if hints else {}), **extra}


def act(raw, mins, km=0, kind=None, name=""):
    typ = "sonstiges" if kind == "gehen" else map_garmin_type(raw)
    return {"type": typ, "rawType": raw, "durationMin": mins, "distanceKm": km, "name": name, **({"kind": kind} if kind else {})}


CORE = unit("Core", "core", 16, hints=CARDIO, tag="bonus")
MOBILITY = unit("Mobility Beine (12 min)", "core", 12, hints=["yoga", "flexibility", "stretching", "other", "cardio"], tag="bonus")
EMOM = unit("Oberkörper-EMOM", "emom", 10, hints=STR, tag="bonus")
LEGS = unit("Schweres Beintraining", "kraft", 65, hints=STR)
ERGO_UNIT = unit("Ergo-Blöcke (Rudern/SkiErg)", "rad", 55, "10 min locker · 6 Blöcke à 5 min", hints=ERGO)
BIKE = unit("Rad Zone 2", "rad", 60, "165 W · 60 min", hints=["cycling", "indoor_cycling", "virtual_ride"])
STAIRS = unit("Stairmaster (15 min)", "core", 15, hints=WALK, tag="bonus")
BACKWARDS = unit("Rückwärtsgehen am Berg", "core", 10, hints=WALK, tag="bonus")
LONG = unit("Langer Lauf", "lauf", 61, "Vorher Seil 3×100 · 10 km · Zone 2", hints=["running"])


def hit(units, *acts):
    found, rest = pm.match_day(units, list(acts))
    return sorted(units[i]["name"] for i in found), len(rest)


class Matching(unittest.TestCase):
    def test_core_recorded_as_cardio(self):
        self.assertEqual(hit([CORE], act("indoor_cardio", 14)), (["Core"], 0))
        self.assertEqual(hit([CORE, MOBILITY], act("indoor_cardio", 14)), (["Core"], 0))
        self.assertEqual(hit([CORE, MOBILITY], act("yoga", 12)), (["Mobility Beine (12 min)"], 0))

    def test_ergo_by_rowing_or_long_cardio_never_by_bike(self):
        self.assertEqual(hit([ERGO_UNIT], act("indoor_rowing", 50, kind="ergo")), ([ERGO_UNIT["name"]], 0))
        self.assertEqual(hit([ERGO_UNIT], act("indoor_cardio", 52)), ([ERGO_UNIT["name"]], 0))
        self.assertEqual(hit([ERGO_UNIT], act("indoor_cardio", 12)), ([], 1))
        self.assertEqual(hit([ERGO_UNIT], act("indoor_cycling", 55, 25)), ([], 1))
        self.assertEqual(hit([BIKE, ERGO_UNIT], act("indoor_cycling", 55, 25), act("rowing", 30, kind="ergo"), act("rowing", 20, kind="ergo")),
                         (sorted([BIKE["name"], ERGO_UNIT["name"]]), 0))

    def test_stairs_and_backwards_walking(self):
        self.assertEqual(hit([STAIRS, CORE], act("stair_climbing", 15, kind="treppe")), (["Stairmaster (15 min)"], 0))
        self.assertEqual(hit([BACKWARDS, CORE], act("treadmill_running", 10, 0.6, kind="gehen")), (["Rückwärtsgehen am Berg"], 0))
        self.assertEqual(hit([BACKWARDS], act("walking", 45, 3.8, kind="gehen")), ([], 1))      # Spaziergang

    def test_runs_need_most_of_the_distance_even_without_a_hint(self):
        self.assertEqual(hit([LONG], act("running", 63, 10.1)), (["Langer Lauf"], 0))
        self.assertEqual(hit([LONG], act("running", 18, 3)), ([], 1))
        self.assertEqual(hit([LONG], act("running", 30, 4.9), act("running", 31, 5.1)), (["Langer Lauf"], 0))      # in zwei Stuecken

    def test_one_activity_ticks_one_unit_unless_it_is_a_long_gym_session(self):
        self.assertEqual(hit([LEGS, EMOM], act("strength_training", 60)), (["Schweres Beintraining"], 0))
        self.assertEqual(hit([LEGS, EMOM, CORE], act("strength_training", 95)), (sorted(["Schweres Beintraining", "Oberkörper-EMOM", "Core"]), 0))
        self.assertEqual(hit([LEGS, EMOM], act("strength_training", 10)), (["Oberkörper-EMOM"], 0))

    def test_walking_pace(self):
        self.assertTrue(is_walking_pace(0.8, 10))
        self.assertTrue(is_walking_pace(2, 25))
        self.assertFalse(is_walking_pace(5, 36))
        self.assertFalse(is_walking_pace(20, 180))            # Backyard mit Pausen


class Moves(unittest.TestCase):
    DAYS = {"Dienstag": {"units": [unit("Zone-2-Lauf", "lauf", 30)]}, "Mittwoch": {"units": [unit("Zone-2-Lauf", "lauf", 40)]}}
    MOVES = {f"{MON}|Dienstag|Zone-2-Lauf": "2027-01-13", f"{MON}|Mittwoch|Unbekannt": "2027-01-14", "kaputt": "x"}

    def test_two_units_with_the_same_name_stay_apart(self):
        a, b = pm.place_units(self.DAYS, MON, self.MOVES)
        self.assertEqual((a["date"], a["key"], a["oldKey"]), ("2027-01-13", "Zone-2-Lauf@Dienstag", None))
        self.assertEqual((b["date"], b["key"]), ("2027-01-13", "Zone-2-Lauf"))
        ov = {"2027-01-13": {"units": {"Zone-2-Lauf": "done"}}, "__times": {"2027-01-13|Zone-2-Lauf@Dienstag": "08:00"}}
        self.assertEqual((pm.manual_status(ov, a), pm.manual_status(ov, b)), (None, "done"))
        self.assertEqual((pm.manual_time(ov, a), pm.manual_time(ov, b)), ("08:00", None))

    def test_old_key_still_counts_when_unambiguous(self):
        a, _ = pm.place_units(self.DAYS, MON, {f"{MON}|Dienstag|Zone-2-Lauf": "2027-01-15"})
        self.assertEqual(pm.manual_status({"2027-01-15": {"units": {"Zone-2-Lauf": "done"}}}, a), "done")

    def test_target_outside_the_week_is_ignored(self):
        a, _ = pm.place_units(self.DAYS, MON, {f"{MON}|Dienstag|Zone-2-Lauf": "2027-01-20"})
        self.assertEqual((a["date"], a["key"]), ("2027-01-12", "Zone-2-Lauf"))


class Sick(unittest.TestCase):
    def test_ranges(self):
        plan = {"sick": {"from": "2027-01-10", "to": None}, "sickHistory": [{"from": "2026-11-01", "to": "2026-11-03"}, {"from": "2026-10-01"}],
                "dayStatus": {"2026-12-01": {"kind": "krank"}, "2026-12-02": {"kind": "frei"}}}
        r = pm.sick_ranges(plan, "2027-01-12")
        self.assertEqual([d for d in ("2026-10-01", "2026-11-02", "2026-12-01", "2026-12-02", "2027-01-12", "2027-01-14", "2027-01-15") if pm.is_sick(r, d)],
                         ["2026-11-02", "2026-12-01", "2027-01-12", "2027-01-14"])
        self.assertEqual(pm.open_sick_from(plan), "2027-01-10")
        self.assertIsNone(pm.open_sick_from({"sick": {"from": "2027-01-10", "to": "2027-01-11"}}))


class Km(unittest.TestCase):
    def test_planned_km(self):
        self.assertEqual(pm.planned_km(LONG), 10)
        self.assertEqual(pm.planned_km({**LONG, "plannedKm": 11.5}), 11.5)
        self.assertEqual(pm.planned_km({"type": "lauf", "name": "x", "detail": "5.8 km · 39 min (geplant: Vorher Seil 2×60 · 6 km · locker)"}), 6)
        self.assertIsNone(pm.planned_km({"type": "lauf", "name": "VO2max-Intervalle", "detail": "3 km locker zum Hügel"}))
        self.assertIsNone(pm.planned_km(BIKE))


if __name__ == "__main__":
    unittest.main(verbosity=2)
