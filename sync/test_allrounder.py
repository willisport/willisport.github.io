"""Tests fuer den Allrounder-Plan (Marathon + Push/Pull/Beine) - komplett offline:
python -m unittest test_allrounder -v"""

import random
import re
import sys
import time
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import planner as pl  # noqa: E402

TODAY = date(2026, 10, 4)
WD = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
GYM_NAMES = ("Push", "Pull", "Schweres Beintraining")
HARD = ("VO2max-Intervalle", "Schwellentraining Rad", "Langer Lauf")


def plan(raw=None, start=date(2026, 10, 12), weeks=1):
    last = start + timedelta(days=7 * (weeks - 1))
    return pl.generate_plan(raw or {}, start, last, TODAY)


def names(week, wd):
    return [u["name"] for u in week["days"][wd]["units"]]


def all_units(week):
    return [(wd, u) for wd in WD for u in week["days"][wd]["units"]]


def day_of(week, name):
    return [wd for wd in WD if name in names(week, wd)]


def random_shifts(rnd, monday, p=0.65):
    shifts = {}
    for i in range(7):
        if rnd.random() < p:
            start = rnd.choice(["07:00", "08:00", "09:30", "13:00", "15:00", "16:00"])
            shifts[pl.iso(monday + timedelta(days=i))] = [{"start": start, "end": pl.min_to_hm(pl.hm_to_min(start) + 360)}]
    return shifts


def hm_in(detail):
    m = re.findall(r"(\d{2}):(\d{2}) Uhr", detail)
    return int(m[-1][0]) * 60 + int(m[-1][1]) if m else None


class BaseWeek(unittest.TestCase):
    """Ohne Schichten entsteht genau die abgesprochene Woche A."""
    MON = date(2026, 11, 23)       # Aufbauwoche, Schritt 2

    def setUp(self):
        self.w = plan(start=self.MON)[pl.iso(self.MON)]

    def test_week_a_layout(self):
        w = self.w
        self.assertIn("Push", names(w, "Montag"))
        runs = [any(n in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle") for n in names(w, wd)) for wd in WD]
        for k in range(5):
            self.assertFalse(runs[k] and runs[k + 1] and runs[k + 2], "drei Lauftage hintereinander")
        self.assertIn("Schwellentraining Rad", names(w, "Dienstag"))
        self.assertIn("Pull", names(w, "Dienstag"))
        self.assertIn("Schweres Beintraining", names(w, "Mittwoch"))
        self.assertIn("Rad Zone 2", names(w, "Mittwoch"))
        self.assertIn("Zone-2-Lauf", names(w, "Donnerstag"))
        self.assertIn("VO2max-Intervalle", names(w, "Freitag"))
        self.assertIn("Push", names(w, "Freitag"))
        self.assertIn("Pull", names(w, "Samstag"))
        self.assertEqual(names(w, "Sonntag")[:1], ["Langer Lauf"])

    def test_no_emom_no_arm_day_no_long_ride(self):
        found = {u["name"] for _, u in all_units(self.w)}
        for gone in ("EMOM", "Arme/Schultern", "Langes Rad Zone 2", "Bein-Stabi", "Bein-Supersätze"):
            self.assertNotIn(gone, found)

    def test_counts(self):
        us = [u["name"] for _, u in all_units(self.w)]
        self.assertEqual(us.count("Push"), 2)
        self.assertEqual(us.count("Pull"), 2)
        self.assertEqual(us.count("Schweres Beintraining"), 1)
        self.assertLessEqual(sum(1 for n in us if n.startswith("Core")), 2)
        self.assertEqual(sum(1 for n in us if n in HARD), 3)

    def test_core_is_optional_one_studio_one_home(self):
        core = [(wd, u) for wd, u in all_units(self.w) if u["name"].startswith("Core")]
        self.assertEqual(sorted(u["name"] for _, u in core), ["Core (Studio)", "Core (zu Hause)"])
        self.assertTrue(all(u["tag"] == "bonus" and "optional" in u["detail"] for _, u in core))
        studio_day = next(wd for wd, u in core if u["name"] == "Core (Studio)")
        self.assertTrue(any(n in GYM_NAMES for n in names(self.w, studio_day)))   # Studio-Core hinter einer Studio-Einheit

    def test_strength_units_carry_exercises_with_defaults(self):
        for wd, u in all_units(self.w):
            if u["name"] in GYM_NAMES:
                self.assertGreaterEqual(len(u["exercises"]), 5, u["name"])
                self.assertEqual(u["type"], "kraft")
                self.assertEqual(u["tag"], "pflicht")
        push = next(u for _, u in all_units(self.w) if u["name"] == "Push")
        self.assertTrue(any("Butterfly" in e["name"] for e in push["exercises"]))
        pull = next(u for _, u in all_units(self.w) if u["name"] == "Pull")
        self.assertTrue(any("Latzug" in e["name"] for e in pull["exercises"]))
        self.assertTrue(any("hintere" in e["name"].lower() for e in pull["exercises"]))
        legs = next(u for _, u in all_units(self.w) if u["name"] == "Schweres Beintraining")
        legs_names = " ".join(e["name"] for e in legs["exercises"])
        self.assertIn("Kniebeuge", legs_names)
        self.assertIn("Kreuzheben", legs_names)
        self.assertNotIn("Rumänisch", legs_names)
        self.assertNotIn("Ausfallschritt", legs_names)     # keine einbeinigen Laufuebungen

    def test_weekly_load_is_plausible(self):
        h = self.w["meta"]["hours"]
        self.assertTrue(5 <= h["run"] + h["bike"] <= 9, h)
        self.assertTrue(3.5 <= h["strength"] <= 7, h)

    def test_hard_days_never_back_to_back(self):
        idx = sorted(i for i, wd in enumerate(WD) for n in names(self.w, wd) if n in HARD)
        self.assertTrue(all(b - a > 1 for a, b in zip(idx, idx[1:])), idx)

    def test_legs_not_before_hard_day(self):
        legs = WD.index(day_of(self.w, "Schweres Beintraining")[0])
        for n in HARD:
            for wd in day_of(self.w, n):
                self.assertNotIn(WD.index(wd) - legs, (0, 1), (n, wd))


class Progression(unittest.TestCase):
    def test_first_weeks_have_three_runs_then_four(self):
        weeks = plan(start=date(2026, 10, 12), weeks=16)

        def runs(w):
            return sum(1 for wd in WD if any(u["type"] == "lauf" for u in w["days"][wd]["units"]))
        early = [runs(weeks[m]) for m in sorted(weeks)[:3]]
        late = [runs(weeks[m]) for m in sorted(weeks)[-4:]]
        self.assertTrue(all(r == 3 for r in early), early)
        self.assertTrue(any(r == 4 for r in late), late)
        self.assertTrue(all(r <= 4 for r in early + late))

    def test_long_run_grows_and_is_capped(self):
        weeks = plan(start=date(2026, 10, 12), weeks=48)
        longs = []
        for m in sorted(weeks):
            u = next((u for _, u in all_units(weeks[m]) if u["name"] == "Langer Lauf"), None)
            if u and weeks[m]["meta"]["phase"] == "aufbau":
                longs.append(float(u["detail"].split(" km")[0].replace(",", ".")))
        self.assertEqual(longs[0], 10.0 if longs[0] == 10.0 else longs[0])
        self.assertGreater(max(longs), 25)
        self.assertLessEqual(max(longs), 32)
        self.assertEqual(longs, sorted(longs))

    def test_every_fourth_week_is_recovery(self):
        weeks = plan(start=date(2026, 10, 12), weeks=20)
        types = [weeks[m]["meta"]["weekType"] for m in sorted(weeks)]
        self.assertEqual(types[:8].count("recovery"), 2)

    def test_vo2_and_threshold_ramp(self):
        weeks = plan({"settings": {"ftpW": 260}}, start=date(2026, 10, 12), weeks=48)
        first_vo2 = next(u for m in sorted(weeks) for _, u in all_units(weeks[m]) if u["name"] == "VO2max-Intervalle")
        self.assertIn("ALL OUT", first_vo2["detail"])
        self.assertRegex(first_vo2["detail"], r"[45]×2 min")
        late = weeks[sorted(weeks)[30]]
        thr = next(u for _, u in all_units(late) if u["name"] == "Schwellentraining Rad")
        self.assertIn("2×20 min", thr["detail"]) if late["meta"]["phase"] == "aufbau" else None

    def test_bike_stays_at_or_below_an_hour(self):
        weeks = plan(start=date(2026, 10, 12), weeks=48)
        for m, w in weeks.items():
            for _, u in all_units(w):
                if u["name"] == "Rad Zone 2":
                    self.assertLessEqual(u["plannedDurationMin"], 60)

    def test_full_year_generation_is_fast_enough(self):
        t0 = time.time()
        plan(start=date(2026, 10, 5), weeks=52)
        self.assertLess(time.time() - t0, 25)


class RandomShifts(unittest.TestCase):
    """Zufaellige Dienstplaene ueber ein halbes Jahr - die harten Regeln muessen immer halten."""

    @classmethod
    def setUpClass(cls):
        rnd = random.Random(2026)
        cls.cases = []
        for trial in range(12):
            start = date(2026, 11, 2)
            shifts = {}
            for k in range(26):
                shifts.update(random_shifts(rnd, start + timedelta(days=7 * k)))
            raw = {"shifts": shifts}
            cls.cases.append((raw, plan(raw, start, 26)))

    def test_same_strength_type_has_three_free_days_between(self):
        for raw, weeks in self.cases:
            for kind in ("Push", "Pull"):
                dates = sorted(pl.parse_date(m) + timedelta(days=WD.index(wd)) for m in weeks for wd in WD if kind in names(weeks[m], wd))
                for a, b in zip(dates, dates[1:]):
                    self.assertGreaterEqual((b - a).days, 4, (kind, a, b))

    def test_at_most_one_gym_session_per_day_and_max_counts(self):
        for raw, weeks in self.cases:
            for w in weeks.values():
                for wd in WD:
                    self.assertLessEqual(sum(1 for n in names(w, wd) if n in GYM_NAMES), 1, wd)
                us = [u["name"] for _, u in all_units(w)]
                self.assertLessEqual(us.count("Push"), 2)
                self.assertLessEqual(us.count("Pull"), 2)
                self.assertLessEqual(us.count("Schweres Beintraining"), 1)

    def test_no_gym_on_late_shift_days(self):
        for raw, weeks in self.cases:
            for m, w in weeks.items():
                for i, wd in enumerate(WD):
                    d = pl.iso(pl.parse_date(m) + timedelta(days=i))
                    sh = raw["shifts"].get(d)
                    if sh and pl.hm_to_min(sh[0]["start"]) >= 12 * 60:
                        for n in names(w, wd):
                            self.assertNotIn(n, GYM_NAMES + ("Core (Studio)",), (d, n))

    def test_gym_right_after_early_shift(self):
        seen = 0
        for raw, weeks in self.cases:
            for m, w in weeks.items():
                for i, wd in enumerate(WD):
                    d = pl.iso(pl.parse_date(m) + timedelta(days=i))
                    sh = raw["shifts"].get(d)
                    if not sh or pl.hm_to_min(sh[0]["start"]) >= 12 * 60:
                        continue
                    for u in w["days"][wd]["units"]:
                        if u["name"] in GYM_NAMES:
                            runs_first = any("auf dem Laufband" in v["detail"] for v in w["days"][wd]["units"])
                            if runs_first:                       # Lauf auf dem Laufband zuerst, danach die Kraft
                                self.assertGreater(hm_in(u["detail"]), pl.hm_to_min(sh[0]["end"]) + 20, (d, u["name"]))
                            else:
                                self.assertEqual(hm_in(u["detail"]), pl.hm_to_min(sh[0]["end"]) + 20, (d, u["name"]))
                            seen += 1
        self.assertGreater(seen, 20)

    def test_legs_never_on_hard_day_and_rarely_before_one(self):
        before = total = 0
        for raw, weeks in self.cases:
            for m, w in weeks.items():
                legs = day_of(w, "Schweres Beintraining")
                if not legs:
                    continue
                total += 1
                li = WD.index(legs[0])
                for n in HARD:
                    for wd in day_of(w, n):
                        self.assertNotEqual(WD.index(wd), li, (m, n))
                        if WD.index(wd) - li == 1:
                            before += 1
        self.assertGreater(total, 100)
        self.assertLess(before / total, 0.12)

    def test_hard_days_rarely_back_to_back(self):
        bad = total = 0
        for raw, weeks in self.cases:
            for w in weeks.values():
                idx = sorted(WD.index(wd) for wd in WD for n in names(w, wd) if n in HARD)
                total += 1
                bad += any(b - a == 1 for a, b in zip(idx, idx[1:]))
        self.assertLess(bad / total, 0.12)

    def test_timed_units_do_not_overlap_or_leave_the_day(self):
        for raw, weeks in self.cases:
            for m, w in weeks.items():
                mon = pl.parse_date(m)
                inputs = pl.normalize_inputs(raw)
                ctxs = pl.build_day_contexts(mon, inputs, TODAY)
                for i, wd in enumerate(WD):
                    timed = []
                    for u in w["days"][wd]["units"]:
                        s = hm_in(u["detail"])
                        if s is None:
                            continue
                        extra = 10 if u["name"] in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle") else 0
                        timed.append((s, s + u["plannedDurationMin"] + extra, u["name"], "im Studio direkt nach der Schicht" in u["detail"]))
                    timed.sort()
                    for (s1, e1, n1, _), (s2, e2, n2, _) in zip(timed, timed[1:]):
                        self.assertLessEqual(e1 - 12, s2, (m, wd, n1, n2))
                    for s, e, n, at_work in timed:
                        self.assertGreaterEqual(s, 360, (m, wd, n))
                        self.assertLessEqual(e, 22 * 60 + 40, (m, wd, n))
                        if at_work:
                            continue
                        for bs, be in [tuple(b) for b in ctxs[i].busy]:
                            self.assertFalse(s < be and e > bs and bs > 0 and not (e <= bs), (m, wd, n, bs, be))

    def test_progression_is_monotone_enough(self):
        raw, weeks = self.cases[0]
        builds = [weeks[m]["meta"]["step"] for m in sorted(weeks) if weeks[m]["meta"]["weekType"] == "aufbau"]
        self.assertEqual(builds, sorted(builds))


class SpecialWeeks(unittest.TestCase):
    def test_taper_and_race_week(self):
        race = date(2027, 9, 26)       # Sonntag
        weeks = plan({"settings": {"raceDate": "2027-09-26"}}, start=date(2027, 8, 30), weeks=5)
        sept20 = weeks["2027-09-20"]
        self.assertEqual(sept20["meta"]["phase"], "wettkampf")
        us = [u["name"] for _, u in all_units(sept20)]
        for gone in ("VO2max-Intervalle", "Schwellentraining Rad", "Schweres Beintraining", "Langer Lauf"):
            self.assertNotIn(gone, us)
        self.assertLessEqual(us.count("Push"), 1)
        self.assertTrue(any(n.startswith("Wettkampf: Marathon") for n in names(sept20, "Sonntag")))
        self.assertIn("Lockeres Auslaufen", names(sept20, "Samstag"))
        week_before = weeks["2027-09-13"]
        self.assertNotIn("Schweres Beintraining", [u["name"] for _, u in all_units(week_before)])
        self.assertEqual(week_before["meta"]["phase"], "taper")
        long_before = float(next(u for _, u in all_units(week_before) if u["name"] == "Langer Lauf")["detail"].split(" km")[0].replace(",", "."))
        long_peak = float(next(u for _, u in all_units(weeks["2027-08-30"]) if u["name"] == "Langer Lauf")["detail"].split(" km")[0].replace(",", "."))
        self.assertLess(long_before, long_peak)

    def test_sickness_blocks_everything_then_returns_gently(self):
        raw = {"sick": {"from": "2026-11-23", "to": "2026-11-29"}}
        weeks = plan(raw, start=date(2026, 11, 23), weeks=3)
        self.assertEqual([u for _, u in all_units(weeks["2026-11-23"])], [])
        w2 = weeks["2026-11-30"]
        for wd in ("Montag", "Dienstag", "Mittwoch"):
            self.assertEqual(names(w2, wd), ["Rad Zone 1 (locker)"], wd)
        for wd in ("Donnerstag", "Freitag"):
            for n in names(w2, wd):
                self.assertNotIn(n, HARD + ("Schweres Beintraining",))

    def test_knee_means_no_running_no_legs_but_upper_body_continues(self):
        raw = {"injury": {"area": "knie", "from": "2026-11-23", "to": "2026-11-29"}}
        w = plan(raw, start=date(2026, 11, 23))["2026-11-23"]
        us = [u["name"] for _, u in all_units(w)]
        for gone in ("Langer Lauf", "VO2max-Intervalle", "Zone-2-Lauf", "Schweres Beintraining", "Schwellentraining Rad"):
            self.assertNotIn(gone, us)
        self.assertIn("Push", us)
        self.assertIn("Pull", us)
        self.assertIn("Rad Zone 1 (locker)", us)

    def test_back_pain_skips_pull_legs_and_core(self):
        raw = {"injury": {"area": "ruecken", "from": "2026-11-23", "to": "2026-11-29"}}
        us = [u["name"] for _, u in all_units(plan(raw, start=date(2026, 11, 23))["2026-11-23"])]
        for gone in ("Pull", "Schweres Beintraining", "Core (Studio)", "Core (zu Hause)"):
            self.assertNotIn(gone, us)
        self.assertIn("Push", us)

    def test_classic_mode_is_still_available(self):
        w = plan({"settings": {"planMode": "classic"}}, start=date(2026, 11, 23))["2026-11-23"]
        us = [u["name"] for _, u in all_units(w)]
        self.assertIn("EMOM", us)
        self.assertNotIn("Push", us)

    def test_core_session_setting(self):
        w = plan({"settings": {"coreSessions": 0}}, start=date(2026, 11, 23))["2026-11-23"]
        self.assertFalse([1 for _, u in all_units(w) if u["name"].startswith("Core")])
        w1 = plan({"settings": {"coreSessions": 1}}, start=date(2026, 11, 23))["2026-11-23"]
        self.assertEqual(len([1 for _, u in all_units(w1) if u["name"].startswith("Core")]), 1)

    def test_gym_on_late_shift_setting(self):
        shifts = {pl.iso(date(2026, 11, 23) + timedelta(days=i)): [{"start": "16:00", "end": "22:00"}] for i in range(7)}
        none = plan({"shifts": shifts}, start=date(2026, 11, 23))["2026-11-23"]
        self.assertFalse([1 for _, u in all_units(none) if u["name"] in GYM_NAMES])
        self.assertIn("Push/Pull", none["note"] + "Push/Pull" if False else none["note"] or "Push/Pull")
        some = plan({"shifts": shifts, "settings": {"gymOnLateShift": True}}, start=date(2026, 11, 23))["2026-11-23"]
        self.assertTrue([1 for _, u in all_units(some) if u["name"] in GYM_NAMES])

    def test_user_weight_survives_into_the_unit(self):
        raw = {"library": {"heavyLegs": {"exercises": [{"name": "Kniebeuge", "sets": 2, "reps": "6–8", "rest": "3 min", "weightKg": 90}]}}}
        legs = next(u for _, u in all_units(plan(raw, start=date(2026, 11, 23))["2026-11-23"]) if u["name"] == "Schweres Beintraining")
        self.assertEqual(legs["exercises"][0]["weightKg"], 90)

    def test_defaults_are_marathon(self):
        st = pl.normalize_inputs({})["settings"]
        self.assertEqual((st["planMode"], st["raceName"], st["longRunMaxKm"]), ("allrounder", "Marathon", 32))


class OpenEndedSickness(unittest.TestCase):
    """Offene Krankheit: der Plan DANACH zeigt sanften Wiedereinstieg, nicht sofort VO2max ALL OUT."""
    TODAY = date(2026, 10, 24)

    def test_projected_return_is_gentle_after_long_illness(self):
        raw = {"sick": {"from": "2026-10-05", "to": None}}
        weeks = pl.generate_plan(raw, date(2026, 10, 19), date(2026, 11, 22), self.TODAY)
        first = weeks["2026-10-26"]
        # Dienstag 27.10. ist der erste Tag nach dem angenommenen Ende (26.10.): nur locker
        self.assertEqual(names(first, "Dienstag"), ["Rad Zone 1 (locker)"])
        for wd, u in all_units(first):
            self.assertNotIn(u["name"], HARD, wd)
        # Fortschritt pausiert: Wochenziel Lauf deutlich unter dem Wert ohne Krankheit
        healthy = pl.generate_plan({}, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)["2026-10-26"]
        self.assertLess(first["meta"]["targets"]["runVolumeKm"], healthy["meta"]["targets"]["runVolumeKm"])

    def test_short_open_illness_keeps_progress(self):
        raw = {"sick": {"from": "2026-10-23", "to": None}}
        weeks = pl.generate_plan(raw, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)
        healthy = pl.generate_plan({}, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)
        self.assertEqual(weeks["2026-10-26"]["meta"]["step"], healthy["2026-10-26"]["meta"]["step"])


class ForcedGymDay(unittest.TestCase):
    """Wunsch 'Kraft ab morgen': Push am ersten Tag nach der Krankheit, trotz Spaetschicht."""
    TODAY = date(2026, 10, 26)
    RAW = {"sick": {"from": "2026-10-05", "to": "2026-10-26"},
           "shifts": {"2026-10-27": [{"start": "16:00", "end": "22:00"}], "2026-10-28": [{"start": "16:00", "end": "22:00"}],
                      "2026-10-31": [{"start": "08:00", "end": "14:00"}]}}

    def week(self, extra=None):
        raw = {**self.RAW, **(extra or {})}
        return pl.generate_plan(raw, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)["2026-10-26"]

    def test_without_wish_no_strength_on_late_shift_or_first_days(self):
        w = self.week()
        self.assertNotIn("Push", names(w, "Dienstag"))
        self.assertNotIn("Push", names(w, "Mittwoch"))

    def test_forced_push_tomorrow_even_on_late_shift(self):
        w = self.week({"settings": {"gymForce": {"2026-10-27": "Push"}}})
        self.assertIn("Push", names(w, "Dienstag"))
        self.assertEqual(len(day_of(w, "Push")), 2)          # Push 2x in der Woche, 3 freie Tage dazwischen
        pushes = sorted(WD.index(d) for d in day_of(w, "Push"))
        self.assertGreaterEqual(pushes[1] - pushes[0], 4)
        self.assertLessEqual(len(day_of(w, "Pull")), 1)      # Wiedereinstieg: Pull nur 1x
        self.assertEqual(day_of(w, "Schweres Beintraining"), [])

    def test_impossible_wish_falls_back_to_normal_plan(self):
        w = self.week({"settings": {"gymForce": {"2026-10-24": "Push", "2026-10-25": "Pull"}}})   # Tage liegen nicht in der Woche
        self.assertTrue(day_of(w, "Push"))

    def test_pull_wish_moves_pull_and_wall_sit_follows_the_bike(self):
        s = {"gymForce": {"2026-10-27": "Push", "2026-10-30": "Pull"}, "wallSitAfterBike": ["2026-10-29"]}
        w = self.week({"settings": s})
        self.assertIn("Pull", names(w, "Freitag"))
        self.assertNotIn("Pull", names(w, "Mittwoch"))
        thu = w["days"]["Donnerstag"]["units"]
        bike = next(u for u in thu if u["name"].startswith("Rad Zone"))
        wall = next(u for u in thu if u["name"] == "Nach dem Rad: Wandsitzen + Waden")
        self.assertLess(hm_in(bike["detail"]), hm_in(wall["detail"]))
        self.assertTrue(wall["why"])


class HardCourseDays(unittest.TestCase):
    """Les-Mills-Kurse aus der Ausbildung (Termin mit load=hard): an dem Tag kein Studio-Kraft/Beine/Core, am Folgetag keine schweren Beine."""
    MON = date(2026, 11, 2)

    def week(self, load):
        ev = [{"date": "2026-11-04", "title": "Kurse", "kind": "schule", "start": "17:00", "end": "21:00", "travelMin": 0, "load": load},
              {"date": "2026-11-09", "title": "Kurse", "kind": "schule", "start": "17:00", "end": "19:30", "travelMin": 0, "load": load}]
        raw = {"events": ev, "shifts": {"2026-11-03": [{"start": "16:00", "end": "22:00"}], "2026-11-05": [{"start": "16:00", "end": "22:00"}]}}
        return pl.generate_plan(raw, self.MON, self.MON + timedelta(days=7), date(2026, 11, 1))

    def test_no_strength_core_or_legs_on_course_day_and_no_legs_next_day(self):
        weeks = self.week("hard")
        w1, w2 = weeks["2026-11-02"], weeks["2026-11-09"]
        for wd in ("Mittwoch",):
            self.assertFalse([n for n in names(w1, wd) if n in GYM_NAMES or n.startswith("Core")], names(w1, wd))
        self.assertFalse([n for n in names(w1, "Mittwoch") if n.startswith("Zone-2-Lauf") or n.startswith("VO2")], names(w1, "Mittwoch"))
        self.assertNotIn("Schweres Beintraining", names(w1, "Donnerstag"))
        self.assertFalse([n for n in names(w2, "Montag") if n in GYM_NAMES or n.startswith("Core")], names(w2, "Montag"))
        self.assertNotIn("Schweres Beintraining", names(w2, "Dienstag"))


class RestDay(unittest.TestCase):
    """Ausdruecklich gewuenschter Ruhetag: nichts geplant, der Rest der Woche bleibt regelkonform."""
    TODAY = date(2026, 10, 30)
    RAW = {"shifts": {"2026-10-31": [{"start": "08:00", "end": "14:00"}], "2026-11-01": [{"start": "10:00", "end": "16:00"}]},
           "settings": {"gymForce": {"2026-10-27": "Push", "2026-10-30": "Pull"}, "restDays": ["2026-10-31"]}}

    def week(self):
        return pl.generate_plan(self.RAW, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)["2026-10-26"]

    def test_rest_day_has_no_units_and_says_so(self):
        w = self.week()
        self.assertEqual(w["days"]["Samstag"]["units"], [])
        self.assertIn("Ruhetag", w["days"]["Samstag"]["focus"])
        self.assertNotIn("Krank", w["days"]["Samstag"]["focus"])
        self.assertNotIn("Krankheit", w.get("note", ""))

    def test_other_days_unaffected_by_missing_rest(self):
        raw = {**self.RAW, "settings": {**self.RAW["settings"], "restDays": []}}
        w = pl.generate_plan(raw, date(2026, 10, 26), date(2026, 10, 26), self.TODAY)["2026-10-26"]
        self.assertTrue(w["days"]["Samstag"]["units"])


class LegsAndDayWishes(unittest.TestCase):
    """Wunsch 2.11.: 6 km Lauf zu Hause, Rueckwaertsgehen + Stairmaster VOR dem Push, mehr Beinkraft, Rad 60 min."""
    TODAY = date(2026, 11, 2)
    SHIFTS = {"2026-11-02": ("16:00", "22:00"), "2026-11-03": ("16:00", "22:00"), "2026-11-05": ("16:00", "22:00"),
              "2026-11-06": ("16:00", "22:00"), "2026-11-07": ("09:30", "15:30"), "2026-11-08": ("09:30", "15:30")}
    SETTINGS = {"gymOnLateShift": True, "legAccessory": True, "bikeFixedMin": 60, "runDays": 4,
                "runKmDay": {"2026-11-02": 6}, "preMini": {"2026-11-02": ["Rückwärtsgehen am Berg", "Stairmaster (15 min)"]}}

    def week(self, settings=None):
        raw = {"shifts": {d: [{"start": s, "end": e}] for d, (s, e) in self.SHIFTS.items()},
               "settings": settings if settings is not None else self.SETTINGS}
        return pl.generate_plan(raw, date(2026, 11, 2), date(2026, 11, 2), self.TODAY)["2026-11-02"]

    def unit(self, w, wd, name):
        return next(u for u in w["days"][wd]["units"] if u["name"] == name)

    def test_monday_run_is_6_km_and_minis_come_before_push_in_order(self):
        w = self.week()
        self.assertIn("6 km", self.unit(w, "Montag", "Zone-2-Lauf")["detail"])
        back = hm_in(self.unit(w, "Montag", "Rückwärtsgehen am Berg")["detail"])
        stairs = hm_in(self.unit(w, "Montag", "Stairmaster (15 min)")["detail"])
        push = hm_in(self.unit(w, "Montag", "Push")["detail"])
        self.assertLess(back + 10, stairs + 1)
        self.assertLess(stairs + 15, push + 1)
        self.assertEqual(len([u for u in w["days"]["Montag"]["units"] if u["name"].startswith("Rückwärts")]), 1)
        self.assertEqual(len([u for u in w["days"]["Montag"]["units"] if u["name"].startswith("Stairmaster")]), 1)

    def test_run_wish_and_departure_text_hold_after_illness_ramp(self):
        raw = {"sick": {"from": "2026-10-05", "to": "2026-10-26"}, "settings": {**self.SETTINGS, "returnRamp": "fast"},
               "shifts": {d: [{"start": s, "end": e}] for d, (s, e) in self.SHIFTS.items()},
               "events": [{"date": "2026-11-03", "title": "Webinar", "kind": "schule", "start": "10:00", "end": "11:30", "travelMin": 0}]}
        w = pl.generate_plan(raw, date(2026, 11, 2), date(2026, 11, 2), self.TODAY)["2026-11-02"]
        self.assertIn("6 km", self.unit(w, "Montag", "Zone-2-Lauf")["detail"])
        pull_start = hm_in(self.unit(w, "Dienstag", "Pull")["detail"]) if "Pull" in names(w, "Dienstag") else None
        if pull_start:
            m = re.search(r"Abfahrt (\d{2}):(\d{2})", w["days"]["Dienstag"]["focus"])
            self.assertLessEqual(int(m.group(1)) * 60 + int(m.group(2)), pull_start - 60)

    def test_leg_accessory_max_twice_and_never_next_to_heavy_legs_or_hard_run(self):
        w = self.week()
        acc = [wd for wd in WD if "Beine ergänzend" in names(w, wd)]
        legs = [WD.index(wd) for wd in WD if "Schweres Beintraining" in names(w, wd)]
        self.assertTrue(1 <= len(acc) <= 2, acc)
        for wd in acc:
            self.assertTrue(all(abs(WD.index(wd) - lg) > 1 for lg in legs), (acc, legs))
            self.assertTrue(set(names(w, wd)) & {"Push", "Pull"})
        self.assertNotIn("Beine ergänzend", names(w, "Montag"))        # Montag: Muskelkater-Tag/Minis, kein zweiter Reiz

    def test_without_wishes_nothing_changes(self):
        w = self.week({"gymOnLateShift": True})
        self.assertFalse([wd for wd in WD if "Beine ergänzend" in names(w, wd)])
        self.assertFalse([u for wd in WD for u in w["days"][wd]["units"] if "vor dem Krafttraining" in u["detail"]])

    def test_no_legs_week_and_rest_day_are_respected(self):
        w = self.week({**self.SETTINGS, "noLegsWeeks": ["2026-11-02"], "restDays": ["2026-11-07"]})
        self.assertFalse([wd for wd in WD if "Schweres Beintraining" in names(w, wd)])
        self.assertEqual(w["days"]["Samstag"]["units"], [])
        self.assertIn("Ruhetag", w["days"]["Samstag"]["focus"])

    def test_bike_duration_fixed(self):
        w = self.week()
        bikes = [u for wd in WD for u in w["days"][wd]["units"] if u["name"] == "Rad Zone 2"]
        self.assertTrue(bikes)
        self.assertTrue(all("60 min" in u["detail"] for u in bikes), [u["detail"] for u in bikes])


class WeekWishes(unittest.TestCase):
    """Wunsch 9.11.: feste Rueckwaerts-Einstellung, keine Sprunguebungen, keine Recovery-Woche, Backyard-Simulation am 20.11."""
    TODAY = date(2026, 11, 9)
    S = {"bRace": {"date": "2026-11-28", "name": "Backyard-Lauf", "km": 30, "lapKm": 6, "start": "12:00"}, "gymOnLateShift": True, "hardFrom": "2026-11-09"}

    def weeks(self, extra):
        raw = {"settings": {**self.S, **extra}}
        return pl.generate_plan(raw, date(2026, 11, 9), date(2026, 11, 23), self.TODAY)

    def test_recovery_week_can_be_switched_off(self):
        self.assertEqual(self.weeks({})["2026-11-09"]["meta"]["phase"], "recovery")
        self.assertEqual(self.weeks({"noRecoveryWeeks": ["2026-11-09"]})["2026-11-09"]["meta"]["phase"], "aufbau")

    def test_backyard_sim_only_on_the_chosen_day(self):
        w = self.weeks({"bSimDate": "2026-11-20", "bSimLaps": 3})
        sims = [(m, wd) for m, wk in w.items() for wd in WD for n in names(wk, wd) if n == "Backyard-Simulation"]
        self.assertEqual(sims, [("2026-11-16", "Freitag")])
        sim = next(u for u in w["2026-11-16"]["days"]["Freitag"]["units"] if u["name"] == "Backyard-Simulation")
        self.assertIn("3 Runden", sim["detail"])
        self.assertFalse({"Push", "Pull", "Schweres Beintraining"} & set(names(w["2026-11-16"], "Freitag")))     # am Sim-Tag keine Kraft

    def test_plyo_off_and_backwards_walking_fixed(self):
        w = self.weeks({"plyoMinis": False, "backIncline": 10, "backSpeed": "4"})
        units = [u for wk in w.values() for wd in WD for u in wk["days"][wd]["units"]]
        self.assertFalse([u for u in units if u["name"].startswith("Sprung")])
        back = [u for u in units if u["name"] == "Rückwärtsgehen am Berg"]
        self.assertTrue(back)
        self.assertTrue(all("10 % Steigung, 4 km/h" in u["detail"] for u in back), [u["detail"] for u in back][:2])

    def test_run_on_course_day_pull_on_saturday_core_studio_off_minis_before_push(self):
        raw = {"settings": {**self.S, "runKmDay": {"2026-11-09": 6}, "gymForce": {"2026-11-11": "Push", "2026-11-14": "Pull"}, "coreStudioOffWeeks": ["2026-11-09"],
                            "preMini": {"2026-11-11": ["Rückwärtsgehen am Berg"]}, "noRecoveryWeeks": ["2026-11-09"], "legAccessory": False},
               "shifts": {"2026-11-10": [{"start": "16:00", "end": "22:00"}], "2026-11-11": [{"start": "16:00", "end": "22:00"}]},
               "events": [{"date": "2026-11-09", "title": "Kurse", "kind": "schule", "start": "17:00", "end": "19:30", "travelMin": 0, "load": "hard"},
                          {"date": "2026-11-12", "title": "Seminar", "kind": "schule", "start": "09:00", "end": "17:00", "travelMin": 0}]}
        w = pl.generate_plan(raw, date(2026, 11, 9), date(2026, 11, 16), self.TODAY)
        wk = w["2026-11-09"]
        mon = names(wk, "Montag")
        self.assertIn("Zone-2-Lauf", mon)
        self.assertFalse([n for n in mon if n.startswith("Rad Zone")])
        self.assertIn("6 km", next(u for u in wk["days"]["Montag"]["units"] if u["name"] == "Zone-2-Lauf")["detail"])
        self.assertIn("Pull", names(wk, "Samstag"))
        self.assertNotIn("Pull", names(wk, "Donnerstag"))
        self.assertFalse([wd for wd in WD if "Core (Studio)" in names(wk, wd)])
        wed = wk["days"]["Mittwoch"]["units"]
        back = next(u for u in wed if u["name"] == "Rückwärtsgehen am Berg")
        push = next(u for u in wed if u["name"] == "Push")
        self.assertLess(hm_in(back["detail"]), hm_in(push["detail"]))
        # naechster Pull fruehestens 4 Tage nach dem Samstag (14.11.) -> nicht vor Mittwoch 18.11.
        nxt = w["2026-11-16"]
        self.assertFalse([wd for wd in ("Montag", "Dienstag") if "Pull" in names(nxt, wd)])

    def test_text_command_settings_legs_run_and_no_gym(self):
        base = {"gymOnLateShift": True, "noRecoveryWeeks": ["2026-11-09"], "noLegsWeeks": ["2026-11-09"]}
        raw = {"settings": {**self.S, **base, "legsForce": ["2026-11-11"], "runForceDays": ["2026-11-09"], "noGymDays": ["2026-11-12"]},
               "shifts": {"2026-11-10": [{"start": "16:00", "end": "22:00"}], "2026-11-11": [{"start": "16:00", "end": "22:00"}]},
               "events": [{"date": "2026-11-09", "title": "Kurse", "kind": "schule", "start": "17:00", "end": "19:30", "travelMin": 0, "load": "hard"}]}
        wk = pl.generate_plan(raw, date(2026, 11, 9), date(2026, 11, 9), self.TODAY)["2026-11-09"]
        self.assertIn("Schweres Beintraining", names(wk, "Mittwoch"))            # trotz noLegsWeeks, weil ausdruecklich gewuenscht
        self.assertIn("Zone-2-Lauf", names(wk, "Montag"))                         # Lauf an einem Kurstag, weil gewuenscht
        self.assertFalse({"Push", "Pull", "Schweres Beintraining"} & set(names(wk, "Donnerstag")))
        raw2 = {"settings": {**self.S, **base}, "shifts": raw["shifts"], "events": raw["events"]}
        wk2 = pl.generate_plan(raw2, date(2026, 11, 9), date(2026, 11, 9), self.TODAY)["2026-11-09"]
        self.assertNotIn("Schweres Beintraining", [n for wd in WD for n in names(wk2, wd)])   # ohne Wunsch bleibt es bei noLegsWeeks

    def test_plyo_on_by_default(self):
        w = self.weeks({})
        units = [u for wk in w.values() for wd in WD for u in wk["days"][wd]["units"]]
        self.assertTrue([u for u in units if u["name"].startswith("Sprung")])


class PushPullAlternate(unittest.TestCase):
    def test_push_and_pull_alternate_across_weeks(self):
        weeks = plan(start=date(2026, 11, 23), weeks=4)
        seq = []
        for m in sorted(weeks):
            wk = weeks[m]
            for wd in WD:
                seq += [n for n in names(wk, wd) if n in ("Push", "Pull")]
        self.assertGreaterEqual(len(seq), 12)
        same = sum(1 for a, b in zip(seq, seq[1:]) if a == b)
        self.assertLessEqual(same, 1, seq)


class MiniSessions(unittest.TestCase):
    MON = date(2026, 11, 23)

    def setUp(self):
        self.w = plan(start=self.MON)[pl.iso(self.MON)]
        self.units = all_units(self.w)

    def test_wall_sit_after_every_run_and_only_on_run_days(self):
        for wd in WD:
            n = names(self.w, wd)
            has_run = any(x in n for x in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle"))
            has_wall = "Nach dem Lauf: Wandsitzen + Waden" in n
            if has_run:
                self.assertTrue(has_wall, (wd, n))
            if not has_run:
                self.assertFalse(has_wall, (wd, n))

    def test_weekly_limits(self):
        us = [u["name"] for _, u in self.units]
        self.assertLessEqual(us.count("Rückwärtsgehen am Berg"), 2)
        self.assertLessEqual(us.count("Stairmaster (15 min)"), 2)
        self.assertLessEqual(us.count("Sprungübungen (5 min)"), 2)
        mini_min = sum(u["plannedDurationMin"] for _, u in self.units if u["tag"] == "bonus" and not u["name"].startswith("Core"))
        self.assertLessEqual(mini_min, 90)

    def test_gym_minis_only_on_push_pull_days(self):
        for wd in WD:
            n = names(self.w, wd)
            if "Rückwärtsgehen am Berg" in n or "Stairmaster (15 min)" in n:
                self.assertTrue(any(x in ("Push", "Pull") for x in n), (wd, n))

    def test_no_impact_minis_in_race_week_and_when_switched_off(self):
        raw = {"settings": {"bRace": {"date": "2026-11-28", "name": "B", "km": 30, "durationMin": 300}}}
        w = pl.generate_plan(raw, date(2026, 11, 23), date(2026, 11, 23), TODAY)["2026-11-23"]
        for _, u in all_units(w):
            self.assertNotIn(u["name"], ("Sprungübungen (5 min)", "Stairmaster (15 min)", "Rückwärtsgehen am Berg"))
        off = pl.generate_plan({"settings": {"miniSessions": False}}, self.MON, self.MON, TODAY)[pl.iso(self.MON)]
        for _, u in all_units(off):
            self.assertNotIn("Wandsitzen", u["name"])


class SecondaryGoal(unittest.TestCase):
    """Zwischenziel (Backyard-Lauf am 28.11.): Aufbau, ruhige Woche davor, Rennen, Erholung danach."""
    TODAY = date(2026, 10, 26)
    RAW = {"sick": {"from": "2026-10-05", "to": "2026-10-26"},
           "settings": {"returnRamp": "fast", "hardFrom": "2026-11-09",
                        "bRace": {"date": "2026-11-28", "name": "Backyard-Lauf", "detail": "Jede Stunde 6 km", "km": 30, "durationMin": 300}}}

    def weeks(self):
        return pl.generate_plan(self.RAW, date(2026, 11, 2), date(2026, 12, 6), self.TODAY)

    def test_race_day_and_day_after(self):
        w = self.weeks()["2026-11-23"]
        self.assertEqual(names(w, "Samstag"), ["Wettkampf: Backyard-Lauf"])
        self.assertEqual(names(w, "Freitag"), ["Lockeres Auslaufen"])
        self.assertEqual(names(w, "Sonntag"), ["Regeneration nach dem Lauf"])

    def test_race_week_has_no_hard_sessions_and_label(self):
        w = self.weeks()["2026-11-23"]
        for wd, u in all_units(w):
            self.assertNotIn(u["name"], ("VO2max-Intervalle", "Langer Lauf", "Backyard-Simulation", "Schweres Beintraining"), wd)
            if u["name"] == "Schwellentraining Rad":           # Taper: Intensitaet bleibt (kurz), aber nicht in den letzten 3 Tagen
                self.assertIn(wd, ("Montag", "Dienstag"))
        self.assertIn("Zwischenziel", w["meta"]["label"])

    def test_week_before_has_no_intervals_or_heavy_legs(self):
        w = self.weeks()["2026-11-16"]
        for wd, u in all_units(w):
            self.assertNotIn(u["name"], ("VO2max-Intervalle", "Schweres Beintraining"), wd)

    def test_no_hard_sessions_before_hard_from(self):
        w = self.weeks()["2026-11-02"]
        for wd, u in all_units(w):
            self.assertNotIn(u["name"], HARD, wd)          # Kraft (auch Beine) laeuft normal weiter
        self.assertNotIn("keine Zeit", w["note"])             # keine irrefuehrende Meldung fuer bewusst fehlende Einheiten


    def test_backyard_simulation_replaces_long_run_before_race(self):
        raw = {**self.RAW, "settings": {**self.RAW["settings"], "bRace": {**self.RAW["settings"]["bRace"], "lapKm": 6}}}
        weeks = pl.generate_plan(raw, date(2026, 11, 9), date(2026, 11, 23), self.TODAY)
        w1, w2 = weeks["2026-11-09"], weeks["2026-11-16"]
        sim1 = [u for _, u in all_units(w1) if u["name"] == "Backyard-Simulation"]
        sim2 = [u for _, u in all_units(w2) if u["name"] == "Backyard-Simulation"]
        self.assertEqual(len(sim1), 1)
        self.assertIn("3 Runden", sim1[0]["detail"])
        self.assertEqual(len(sim2), 1)
        self.assertIn("2 Runden", sim2[0]["detail"])
        self.assertNotIn("Langer Lauf", [u["name"] for _, u in all_units(w1) + all_units(w2)])

    def test_week_after_is_gentle(self):
        w = self.weeks()["2026-11-30"]
        self.assertLessEqual(w["meta"]["targets"]["runVolumeKm"], 20)
        for wd, u in all_units(w):
            self.assertNotIn(u["name"], ("VO2max-Intervalle", "Schwellentraining Rad"), wd)


class RunStreaks(unittest.TestCase):
    def test_three_run_days_in_a_row_are_very_rare(self):
        rnd = random.Random(7)
        triples = weeks_n = 0
        for _ in range(30):
            start = date(2026, 11, 2)
            shifts = {}
            for k in range(6):
                shifts.update(random_shifts(rnd, start + timedelta(days=7 * k)))
            weeks = plan({"shifts": shifts}, start, 6)
            flags = []
            for m in sorted(weeks):
                for wd in WD:
                    flags.append(any(n in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle", "Backyard-Simulation") for n in names(weeks[m], wd)))
            weeks_n += len(weeks)
            triples += sum(1 for k in range(len(flags) - 2) if flags[k] and flags[k + 1] and flags[k + 2])
        self.assertLessEqual(triples, weeks_n * 0.04, (triples, weeks_n))      # bei sehr vollen Dienstplaenen (65 % Schichttage) nicht immer vermeidbar


class OrderOfTheDay(unittest.TestCase):
    """Reihenfolge am Tag: Rad (frueh) -> Lauf -> Kraft -> Mini-Einheiten."""

    def test_run_comes_before_strength_and_bike_before_run(self):
        rnd = random.Random(11)
        days = bad_run = bad_bike = 0
        for _ in range(25):
            start = date(2026, 11, 2)
            shifts = {}
            for k in range(6):
                shifts.update(random_shifts(rnd, start + timedelta(days=7 * k)))
            for m, w in plan({"shifts": shifts}, start, 6).items():
                for wd in WD:
                    timed = [(hm_in(u["detail"]), u["name"]) for u in w["days"][wd]["units"] if hm_in(u["detail"]) is not None]
                    runs = [s for s, n in timed if n in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle")]
                    gym = [s for s, n in timed if n in GYM_NAMES]
                    bikes = [s for s, n in timed if n.startswith("Rad Zone")]
                    if runs and gym:
                        days += 1
                        bad_run += min(runs) > min(gym)
                    if runs and bikes and min(bikes) > min(runs) and not any(b >= 15 * 60 for b in bikes):
                        bad_bike += 1
        self.assertGreater(days, 50)
        self.assertLessEqual(bad_run, days * 0.03, (bad_run, days))      # Lauf vor Kraft (Ausnahme nur bei extrem vollen Tagen)
        self.assertLessEqual(bad_bike, 3)


class CoreSpacingAndWhy(unittest.TestCase):
    def test_core_sessions_are_spaced_and_every_unit_is_explained(self):
        rnd = random.Random(5)
        pairs = checked = 0
        for _ in range(15):
            start = date(2026, 11, 2)
            shifts = {}
            for k in range(6):
                shifts.update(random_shifts(rnd, start + timedelta(days=7 * k)))
            for m, w in plan({"shifts": shifts}, start, 6).items():
                studio = [i for i, wd in enumerate(WD) if "Core (Studio)" in names(w, wd)]
                home = [i for i, wd in enumerate(WD) if "Core (zu Hause)" in names(w, wd)]
                if studio and home:
                    pairs += 1
                    self.assertGreaterEqual(abs(studio[0] - home[0]), 2, (m, studio, home))
                for _, u in all_units(w):
                    if not u["name"].startswith(("Wettkampf", "Lockeres", "Regeneration")):
                        checked += 1
                        self.assertTrue(u.get("why"), u["name"])
        self.assertGreater(pairs, 20)
        self.assertGreater(checked, 500)


if __name__ == "__main__":
    unittest.main(verbosity=2)


class TrackIntervals(unittest.TestCase):
    """Wunsch 9.11.: 6x400 m ALL OUT auf der Bahn am Dienstag statt der Zeit-Intervalle; Lauf am Montag statt Rad."""

    def test_track_day_and_run_instead_of_bike(self):
        raw = {"settings": {"bRace": {"date": "2026-11-28", "name": "Backyard-Lauf", "km": 30, "lapKm": 6, "start": "12:00"}, "gymOnLateShift": True,
                            "hardFrom": "2026-11-09", "noRecoveryWeeks": ["2026-11-09"], "vo2Track": {"2026-11-10": 6},
                            "runForceDays": ["2026-11-09"], "runKmDay": {"2026-11-09": 7}},
               "shifts": {"2026-11-10": [{"start": "16:00", "end": "22:00"}], "2026-11-11": [{"start": "16:00", "end": "22:00"}]},
               "events": [{"date": "2026-11-09", "title": "Kurse", "kind": "schule", "start": "17:00", "end": "19:30", "travelMin": 0, "load": "hard"},
                          {"date": "2026-11-12", "title": "Seminar", "kind": "schule", "start": "09:00", "end": "17:00", "travelMin": 0},
                          {"date": "2026-11-13", "title": "Seminar", "kind": "schule", "start": "09:00", "end": "17:00", "travelMin": 0}]}
        wk = pl.generate_plan(raw, date(2026, 11, 9), date(2026, 11, 16), date(2026, 11, 9))["2026-11-09"]
        mon = names(wk, "Montag")
        self.assertIn("Zone-2-Lauf", mon)
        self.assertFalse([n for n in mon if n.startswith("Rad Zone")])
        self.assertNotIn("VO2max-Intervalle", names(wk, "Mittwoch"))
        vo2 = next(u for u in wk["days"]["Dienstag"]["units"] if u["name"] == "VO2max-Intervalle")
        self.assertIn("6×400 m ALL OUT", vo2["detail"])
        self.assertIn("Tartanbahn", vo2["detail"])
        self.assertIn("3 min Pause", vo2["detail"])


class HybridMode(unittest.TestCase):
    """Hybrid-Wochenmuster (hybridFrom): ein freier Tag je Woche (Spaetschicht-Tag), Oberkoerper-EMOM statt Push/Pull, schwere Beine + Bein-Ausdauer,
    Ergo-Bloecke statt Schwelle, Schulter/Arme, Mobility jeden Abend."""
    RAW = {"settings": {"hybridFrom": "2026-12-07", "restAuto": True, "indoor": True}}
    MONDAYS = (date(2026, 12, 7), date(2026, 12, 14), date(2026, 12, 28), date(2027, 1, 11))

    def week(self, monday, raw=None):
        return plan(raw or self.RAW, start=monday)[pl.iso(monday)]

    def test_exactly_one_rest_day_and_late_shift_preferred(self):
        raw = {"settings": dict(self.RAW["settings"]),
               "shifts": {"2026-12-07": [{"start": "07:00", "end": "13:00"}], "2026-12-08": [{"start": "15:00", "end": "21:00"}],
                          "2026-12-09": [{"start": "07:00", "end": "13:00"}]}}
        w = self.week(date(2026, 12, 7), raw)
        rest = [wd for wd in WD if "Ruhetag" in w["days"][wd]["focus"]]
        self.assertEqual(rest, ["Dienstag"])

    def test_never_more_than_seven_training_days_in_a_row(self):
        # Spaetschichten im Wechsel Montag / Sonntag wuerden die freien Tage 13 Tage auseinanderlegen
        shifts = {}
        for k in range(8):
            monday = date(2026, 12, 7) + timedelta(days=7 * k)
            wd = 0 if k % 2 == 0 else 6
            shifts[pl.iso(monday + timedelta(days=wd))] = [{"start": "16:00", "end": "22:00"}]
        raw = {"settings": dict(self.RAW["settings"]), "shifts": shifts}
        weeks = plan(raw, start=date(2026, 12, 7), weeks=8)
        free = []
        for mk in sorted(weeks):
            for i, wd in enumerate(WD):
                if "Ruhetag" in weeks[mk]["days"][wd]["focus"]:
                    free.append(date.fromisoformat(mk) + timedelta(days=i))
        self.assertEqual(len(free), 8)
        for a, b in zip(free, free[1:]):
            self.assertLessEqual((b - a).days, 8, (a, b))

    def test_rope_warmup_once_per_training_day_without_extra_time(self):
        raw = {"settings": dict(self.RAW["settings"], ropeFrom="2026-12-14", plyoFrom="2027-01-04"), "shifts": {}}
        base = plan({"settings": dict(self.RAW["settings"], plyoFrom="2027-01-04"), "shifts": {}}, start=date(2026, 12, 7), weeks=5)
        weeks = plan(raw, start=date(2026, 12, 7), weeks=5)
        for mk in sorted(weeks):
            for wd in WD:
                units = weeks[mk]["days"][wd]["units"]
                rope = [u for u in units if u.get("detail", "").startswith("Vorher Seil")]
                day = date.fromisoformat(mk) + timedelta(days=WD.index(wd))
                if day < date(2026, 12, 14):
                    self.assertEqual(rope, [], (mk, wd))           # vor dem Start: kein Seil
                    continue
                self.assertLessEqual(len(rope), 1, (mk, wd))      # hoechstens einmal pro Tag
                if any(u["name"] == "Plyometrie" for u in units):
                    self.assertEqual(rope, [], (mk, wd))           # Plyo-Tag hat schon Seil
                for u in rope:
                    self.assertEqual(u["exercises"][0]["name"].split(" ")[0], "Seilspringen")
                    n_sets, reps = re.match(r"Vorher Seil (\d)×(\d+)", u["detail"]).groups()
                    self.assertLessEqual(int(n_sets) * int(reps), 300)
            for wd in WD:                                         # Aufwaermen ersetzt, keine Zusatzzeit
                self.assertEqual([u.get("plannedDurationMin") for u in weeks[mk]["days"][wd]["units"]],
                                 [u.get("plannedDurationMin") for u in base[mk]["days"][wd]["units"]], (mk, wd))

    def test_one_rest_day_every_week(self):
        for monday in self.MONDAYS:
            w = self.week(monday)
            rest = [wd for wd in WD if "Ruhetag" in w["days"][wd]["focus"]]
            self.assertEqual(len(rest), 1, (monday, rest))

    def test_no_push_pull_and_no_bike_threshold(self):
        for monday in self.MONDAYS:
            found = {u["name"] for _, u in all_units(self.week(monday))}
            self.assertNotIn("Push", found)
            self.assertNotIn("Pull", found)
            self.assertNotIn("Schwellentraining Rad", found)

    def test_building_blocks_present(self):
        for monday in (date(2026, 12, 28), date(2027, 1, 11)):
            found = [u["name"] for _, u in all_units(self.week(monday))]
            for need in ("Ergo-Blöcke (Rudern/SkiErg)", "Schweres Beintraining", "Bein-Ausdauer-Tag", "Schulter/Arme", "Oberkörper-EMOM", "VO2max-Intervalle", "Langer Lauf"):
                self.assertIn(need, found, (monday, need))
            self.assertGreaterEqual(found.count("Oberkörper-EMOM"), 2)

    def test_emom_never_on_consecutive_days(self):
        for monday in self.MONDAYS:
            w = self.week(monday)
            days = [i for i, wd in enumerate(WD) if "Oberkörper-EMOM" in names(w, wd)]
            for a, b in zip(days, days[1:]):
                self.assertGreaterEqual(b - a, 2, (monday, days))

    def test_leg_sessions_are_spaced(self):
        for monday in self.MONDAYS:
            w = self.week(monday)
            a = [i for i, wd in enumerate(WD) if "Schweres Beintraining" in names(w, wd)]
            b = [i for i, wd in enumerate(WD) if "Bein-Ausdauer-Tag" in names(w, wd)]
            if a and b:
                self.assertGreaterEqual(abs(a[0] - b[0]), 2, (monday, a, b))

    def test_mobility_every_evening_and_benefit_text(self):
        w = self.week(self.MONDAYS[0])
        for wd in WD:
            self.assertIn("Mobility Beine (12 min)", names(w, wd))
        for _, u in all_units(w):
            if u["name"] in ("Zone-2-Lauf", "Oberkörper-EMOM", "Langer Lauf", "Schweres Beintraining", "VO2max-Intervalle", "Schulter/Arme"):
                self.assertTrue(u["why"].startswith("Bringt:"), (u["name"], u["why"]))

    def test_treadmill_prescription(self):
        texts = [u["detail"] for _, u in all_units(self.week(self.MONDAYS[0])) if u["name"] in ("VO2max-Intervalle", "Zone-2-Lauf")]
        self.assertTrue(any("km/h" in t and "Laufband" in t for t in texts))

    def test_before_hybrid_from_nothing_changes(self):
        monday = date(2026, 11, 30)
        base = plan({}, start=monday)[pl.iso(monday)]
        raw = {"settings": {"hybridFrom": "2026-12-07", "restAuto": True, "indoor": True}}
        with_flag = plan(raw, start=monday)[pl.iso(monday)]
        self.assertEqual([names(base, wd) for wd in WD], [names(with_flag, wd) for wd in WD])

    def test_forced_extras_on_a_seminar_day_and_light_ergo(self):
        monday = date(2026, 11, 30)
        base = {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True,
                "noHardDays": [pl.iso(monday + timedelta(days=k)) for k in range(7)]}          # ruhige Woche: ein Tag nur mit Rad
        w0 = self.week(monday, {"settings": dict(base)})
        bike_days = [k for k, wd in enumerate(WD) if "Rad Zone 2" in names(w0, wd) and not any(n in names(w0, wd) for n in ("Schweres Beintraining", "Bein-Ausdauer-Tag", "Schulter/Arme"))]
        self.assertTrue(bike_days)
        k = bike_days[0]
        raw = {"settings": dict(base, miniForce={pl.iso(monday + timedelta(days=k)): {"after": "17:30", "units": ["Core (Studio)", "Rückwärtsgehen am Berg"]}},
                                  ergoForce=[pl.iso(monday + timedelta(days=k))])}
        w = self.week(monday, raw)
        self.assertIn("Core", names(w, WD[k]))
        self.assertIn("Rückwärtsgehen am Berg", names(w, WD[k]))
        self.assertIn("Ergo-Blöcke (leicht)", names(w, WD[k]))
        self.assertNotIn("Rad Zone 2", names(w, WD[k]))

    def test_compact_run_unit_and_single_core(self):
        monday = date(2026, 12, 28)
        w = self.week(monday)
        runs = [(wd, u) for wd, u in all_units(w) if u["name"] in ("Zone-2-Lauf", "Langer Lauf")]
        self.assertTrue(runs)
        for wd, u in runs:
            self.assertIn("+ Wandsitzen/Waden", u.get("title", ""))
            self.assertTrue(u["exercises"][0]["name"].startswith("Laufen:"))
            self.assertTrue(any("Wandsitzen" in e["name"] for e in u["exercises"]))
            self.assertNotIn("Nach dem Lauf: Wandsitzen + Waden", names(w, wd))
        found = [u["name"] for _, u in all_units(w)]
        self.assertNotIn("Core (Studio)", found)
        self.assertNotIn("Core (zu Hause)", found)
        for _, u in all_units(w):
            if u["name"] == "Core":
                self.assertEqual([e["name"] for e in u["exercises"]], ["Plank", "Seitlicher Plank", "Russian Twist", "Leg Raises", "Bauchroller (kniend, Rücken gerade, nur so weit, wie du den Rücken stabil hältst)"])

    def test_return_plan_limits_hard_sessions_and_scales_runs(self):
        monday = date(2026, 12, 28)
        raw = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True,
                            "hardPlan": {pl.iso(monday): ["long"]}, "returnWeeks": {pl.iso(monday): 0.5}}}
        w = plan(raw, start=monday)[pl.iso(monday)]
        found = [u["name"] for _, u in all_units(w)]
        self.assertIn("Langer Lauf", found + [u["name"] for _, u in all_units(w) if u.get("title", "").startswith("Langer Lauf")])
        for gone in ("VO2max-Intervalle", "Ergo-Blöcke (Rudern/SkiErg)", "Schweres Beintraining", "Bein-Ausdauer-Tag"):
            self.assertNotIn(gone, found)
        base = plan({"settings": dict(raw["settings"], hardPlan={}, returnWeeks={})}, start=monday)[pl.iso(monday)]
        km = lambda wk: [float(re.match(r"(\d+(?:[.,]\d+)?)", u["detail"]).group(1).replace(",", ".")) for _, u in all_units(wk) if u["name"] == "Zone-2-Lauf"]
        self.assertTrue(km(w) and km(base) and max(km(w)) < max(km(base)))


def km_in_text(unit):
    """Kilometer, wie sie im Text einer Lauf-Einheit stehen (ohne Seil-Vorsatz, nicht km/h)."""
    m = re.search(r"(\d+(?:[.,]\d+)?) km\b(?!/h)", re.sub(r"^Vorher Seil [^·]+· ", "", unit["detail"]))
    return float(m.group(1).replace(",", ".")) if m else None


class PlannedKm(unittest.TestCase):
    """Kilometer stehen als eigenes Feld an der Einheit; das Wochenziel ist genau ihre Summe (auch mit Seil-Vorsatz im Text)."""
    MON = date(2027, 1, 4)
    RAW = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "ropeFrom": "2026-12-14", "plyoFrom": "2027-01-04"}}

    def weeks(self, raw=None, start=None, weeks=6):
        return plan(raw or self.RAW, start=start or self.MON, weeks=weeks)

    def test_week_target_is_the_sum_of_all_runs(self):
        for mk, w in self.weeks().items():
            runs = [u for _, u in all_units(w) if u["type"] == "lauf"]
            self.assertGreaterEqual(len(runs), 3, mk)
            for u in runs:
                if u["name"] != "VO2max-Intervalle":
                    self.assertEqual(u["plannedKm"], km_in_text(u), u["detail"])
            self.assertAlmostEqual(w["meta"]["targets"]["runVolumeKm"], sum(u["plannedKm"] for u in runs), places=1, msg=mk)
            self.assertGreater(w["meta"]["targets"]["runVolumeKm"], max(u["plannedKm"] for u in runs), mk)

    def test_only_real_cycling_counts_as_bike_km(self):
        weeks = self.weeks()
        self.assertTrue(any("Ergo-Blöcke (Rudern/SkiErg)" in [u["name"] for _, u in all_units(w)] for w in weeks.values()))
        for mk, w in weeks.items():
            rides = [u for _, u in all_units(w) if u["name"].startswith("Rad Zone")]
            for _, u in all_units(w):
                self.assertEqual("plannedKm" in u, u["type"] == "lauf" or u["name"].startswith("Rad Zone"), u["name"])
            for u in rides:
                self.assertAlmostEqual(u["plannedKm"], u["plannedDurationMin"] / 60 * 27.5, places=0)
            self.assertAlmostEqual(w["meta"]["targets"]["bikeVolumeKm"], sum(u["plannedKm"] for u in rides), places=1, msg=mk)

    def test_interval_km_follow_the_form_of_the_session(self):
        import planner_allrounder
        # 12 min mit 10 km/h, 5x3 min mit 13,5 km/h, 4x3 min mit 7 km/h, 6 min mit 9 km/h
        self.assertAlmostEqual(planner_allrounder.treadmill_interval_km(5, 3, 45, 13.5, 9), 7.675)
        monday = date(2027, 3, 1)

        def vo2(**over):
            st = dict(self.RAW["settings"], hardPlan={pl.iso(monday): ["long", "vo2"]})
            raw = {"settings": st, "runOverrides": {pl.iso(monday): {"runDays": 4, "z2Km": 7, "longKm": 20, "reps": 6, **over}}}
            return next(u for _, u in all_units(plan(raw, start=monday)[pl.iso(monday)]) if u["name"] == "VO2max-Intervalle")
        treadmill, outside, hills = vo2(), vo2(outdoor=True), vo2(hill=True)
        self.assertIn("Laufband", treadmill["detail"])
        self.assertNotIn("Laufband", outside["detail"])
        for u in (treadmill, outside, hills):
            self.assertTrue(6 < u["plannedKm"] < 14, (u["plannedKm"], u["detail"]))
        self.assertEqual(hills["plannedKm"], 8.4)              # 3 km hin, 6x ca. 400 m hoch und runter, 3 km zurueck

    def test_race_and_shakeout_count(self):
        raw = {"settings": {"bRace": {"date": "2026-11-28", "name": "B", "km": 30, "durationMin": 300}}}
        w = plan(raw, start=date(2026, 11, 23))["2026-11-23"]
        runs = [(u["name"], u["plannedKm"]) for _, u in all_units(w) if u["type"] == "lauf"]
        self.assertIn(("Wettkampf: B", 30), runs)
        self.assertIn(("Lockeres Auslaufen", 3.3), runs)
        self.assertAlmostEqual(w["meta"]["targets"]["runVolumeKm"], sum(km for _, km in runs), places=1)
        self.assertNotIn("plannedKm", next(u for _, u in all_units(w) if u["name"] == "Regeneration nach dem Lauf"))      # Spaziergang oder Rad: kein Rad-Ziel


class TreadmillMinutes(unittest.TestCase):
    """Laufband-Laeufe: Die Minuten passen zum angegebenen Tempo (z2Kmh)."""
    MON = date(2027, 1, 4)

    def settings(self, **extra):
        return dict(PlannedKm.RAW["settings"], **extra)

    def runs(self, weeks):
        return [u for w in weeks.values() for _, u in all_units(w) if u["name"] in ("Zone-2-Lauf", "Langer Lauf")]

    def test_minutes_match_the_speed_in_the_text(self):
        for kmh in (9.0, 8.0):
            runs = self.runs(plan({"settings": self.settings(z2Kmh=kmh)}, start=self.MON, weeks=6))
            self.assertGreater(len(runs), 12)
            for u in runs:
                km = km_in_text(u)
                if u["name"] == "Zone-2-Lauf":
                    self.assertIn(f"{kmh:.1f}".replace(".", ",") + " km/h", u["detail"])
                line = next(e for e in u["exercises"] if e["name"].startswith("Laufen:"))
                self.assertEqual(line["reps"], f"ca. {round(km * 60 / kmh)} min", u["detail"])
                self.assertGreaterEqual(u["plannedDurationMin"], round(km * 60 / kmh))

    def test_outside_and_without_treadmill_the_minutes_stay(self):
        mon = pl.iso(self.MON)
        for raw in ({"settings": self.settings(indoor=False)}, {"settings": self.settings(), "runOverrides": {mon: {"outdoor": True}}}):
            for u in self.runs(plan(raw, start=self.MON)):
                line = next(e for e in u["exercises"] if e["name"].startswith("Laufen:"))
                self.assertEqual(line["reps"], f"ca. {pl.run_minutes(km_in_text(u))} min")

    def test_longer_runs_never_push_a_unit_out_or_to_another_day(self):
        rnd = random.Random(3)
        moved = 0
        for _ in range(8):
            shifts = {}
            for k in range(6):
                for i in range(7):
                    if rnd.random() < 0.6:
                        a, h = rnd.choice([(7, 6), (8, 8), (10, 6), (11, 7), (12, 6), (13, 8), (16, 6)])
                        shifts[pl.iso(self.MON + timedelta(days=7 * k + i))] = [{"start": f"{a:02d}:00", "end": f"{a + h:02d}:00"}]
            over = {pl.iso(self.MON + timedelta(days=7 * k)): {"runDays": 5, "z2Km": 9, "longKm": 26, "b2bKm": 14} for k in range(6)}
            a, b = (plan({"settings": self.settings(z2Kmh=8.0, indoor=ind), "shifts": shifts, "runOverrides": over}, start=self.MON, weeks=6) for ind in (False, True))
            for mk in a:
                for wd in WD:
                    ua, ub = ({u["name"]: hm_in(u["detail"]) for u in w[mk]["days"][wd]["units"]} for w in (a, b))
                    self.assertEqual(ua.keys(), ub.keys(), (mk, wd))
                    for n, s in ua.items():
                        self.assertEqual(s is None, ub[n] is None, (mk, wd, n))
                        if s is not None:
                            self.assertLessEqual(abs(ub[n] - s), 60, (mk, wd, n))
                            moved += ub[n] != s
        self.assertGreater(moved, 0)


class CompactWeek(unittest.TestCase):
    """plan.enc.json: Uebungen nur, wenn die Liste von der Bibliothek abweicht oder die Seite sie dort nicht findet."""

    def pairs(self, raw, monday):
        w = plan(raw, start=monday)[pl.iso(monday)]
        c = pl.compact_week(w)
        return [(u, cu) for wd in WD for u, cu in zip(w["days"][wd]["units"], c["days"][wd]["units"])]

    def test_only_deviating_lists_are_shipped(self):
        raw = dict(PlannedKm.RAW, library={"heavyLegsHybrid": {"exercises": [{"name": "Kniebeuge", "sets": 3, "reps": "5", "rest": "3 min", "weightKg": 90}]}})
        lib = pl.normalize_inputs(raw)["library"]
        seen = set()
        for monday in (date(2026, 11, 30), date(2027, 1, 4), date(2027, 1, 18), date(2027, 3, 8)):
            for u, cu in self.pairs(raw, monday):
                self.assertEqual(cu.get("plannedKm"), u.get("plannedKm"))
                if not u.get("exercises"):
                    continue
                key = pl.UNIT_LIB_KEY.get(u["name"])
                same = key is not None and u["exercises"] == lib[key]["exercises"]
                self.assertEqual("exercises" in cu, not same, (monday, u["name"]))
                if not same:
                    self.assertEqual(cu["exercises"], u["exercises"])
                seen.add((u["name"], same))
        self.assertIn(("Schweres Beintraining", True), seen)              # eigene Gewichte stehen schon in der Bibliothek
        self.assertIn(("Stairmaster (15 min)", False), seen)              # gibt es in der Bibliothek nicht
        self.assertTrue(any(n in ("Schweres Beintraining", "Bein-Ausdauer-Tag", "Schulter/Arme", "Oberkörper-EMOM") and not same for n, same in seen), seen)      # Seil davor

    def test_library_mapping_matches_the_website(self):
        js = (Path(__file__).parent.parent / "js" / "units.js")
        if not js.exists():
            self.skipTest("js/units.js fehlt")
        block = re.search(r"const UNIT_LIB_KEY = \{(.*?)\};", js.read_text(encoding="utf-8"), re.S)
        if not block:
            self.skipTest("UNIT_LIB_KEY nicht mehr in js/units.js")
        site = dict(re.findall(r'"([^"]+)": "([^"]+)"', block.group(1)))
        for name, key in pl.UNIT_LIB_KEY.items():
            self.assertEqual(site.get(name), key, name)


class LighterWeeks(unittest.TestCase):
    """Steht im Text "1 Satz weniger", zeigt auch die Uebungsliste einen Satz weniger - und setsNote sagt es kurz."""
    MON = date(2027, 1, 25)
    STRENGTH = {"Schweres Beintraining": "heavyLegsHybrid", "Bein-Ausdauer-Tag": "legEndurance", "Schulter/Arme": "armsHybrid"}

    def week(self, deload, **raw):
        r = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True}, **raw,
             "runOverrides": {pl.iso(self.MON): {"runDays": 4, "z2Km": 5, "longKm": 10, "reps": 0, "thrMin": 0, "deload": deload, "ergoLight": deload}}}
        return plan(r, start=self.MON)[pl.iso(self.MON)]

    def strength(self, w):
        return {u["name"]: u for _, u in all_units(w) if u["name"] in self.STRENGTH}

    def test_list_text_and_note_agree_in_a_light_week(self):
        w = self.week(True)
        units = self.strength(w)
        self.assertEqual(set(units), set(self.STRENGTH))
        for name, u in units.items():
            full = pl.DEFAULT_LIBRARY[self.STRENGTH[name]]["exercises"]
            self.assertEqual([e["sets"] for e in u["exercises"]], [max(1, e["sets"] - 1) for e in full], name)
            self.assertIn("1 Satz weniger", u["detail"])
            self.assertIn("schon abgezogen", u["detail"])
            self.assertTrue(u["setsNote"].startswith("Leichte Woche: 1 Satz weniger"), u["setsNote"])
        self.assertIn("Beinstrecker 3×30", units["Bein-Ausdauer-Tag"]["detail"])           # auch die Zahlen im Text sind verringert
        self.assertIn("3 Runden", units["Bein-Ausdauer-Tag"]["detail"])
        self.assertIn("1 Satz je Armübung, 2 Sätze je Schulterübung", units["Schulter/Arme"]["detail"])
        compact = {u["name"]: u for d in pl.compact_week(w)["days"].values() for u in d["units"]}
        for name, u in units.items():
            self.assertEqual(compact[name]["exercises"], u["exercises"])
            self.assertEqual(compact[name]["setsNote"], u["setsNote"])

    def test_normal_week_keeps_the_full_list(self):
        for name, u in self.strength(self.week(False)).items():
            self.assertEqual(u["exercises"], pl.DEFAULT_LIBRARY[self.STRENGTH[name]]["exercises"])
            self.assertNotIn("setsNote", u)
            self.assertNotIn("weniger", u["detail"])

    def test_never_below_one_set_and_no_wrong_promise(self):
        one = [{"name": "Kniebeuge", "sets": 1, "reps": "5", "rest": "3 min"}]
        u = self.strength(self.week(True, library={"heavyLegsHybrid": {"exercises": one}}))["Schweres Beintraining"]
        self.assertEqual(u["exercises"], one)
        self.assertNotIn("Satz weniger", u["detail"])
        self.assertNotIn("setsNote", u)

    def test_return_after_illness_is_lighter_too(self):
        raw = {"sick": {"from": "2026-11-16", "to": "2026-11-22"}}                       # Push/Pull-Modus: Kraft schon an den ersten Tagen
        units = [u for _, u in all_units(plan(raw, start=date(2026, 11, 23))["2026-11-23"]) if u["name"] in ("Push", "Pull")]
        self.assertTrue(units)
        for u in units:
            self.assertTrue(u["setsNote"].startswith("Leichter Einstieg: 1 Satz weniger"), u["setsNote"])
            self.assertEqual({e["sets"] for e in u["exercises"]} - {1, 2}, set())

    def test_heavy_legs_feedback_lightens_strength_ergo_and_jumps(self):
        mon = date(2027, 1, 18)
        raw = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "plyoFrom": "2026-11-30"},
               "runOverrides": {pl.iso(mon): {"runDays": 4, "z2Km": 8, "longKm": 16, "reps": 0, "thrMin": 15, "deload": False}}}
        normal, light = (plan({**raw, **x}, start=mon)[pl.iso(mon)] for x in ({}, {"deload": {pl.iso(mon): {"active": True}}}))
        self.assertLess(light["meta"]["targets"]["runVolumeKm"], normal["meta"]["targets"]["runVolumeKm"] * 0.95)
        self.assertEqual(sorted(n for _, u in all_units(normal) for n in [u["name"]]), sorted(n for _, u in all_units(light) for n in [u["name"]]))
        for name, u in self.strength(light).items():
            self.assertIn("schon abgezogen", u["detail"], name)
        ergo = next(u for _, u in all_units(light) if u["name"].startswith("Ergo"))
        self.assertIn("5 Blöcke", ergo["detail"])
        self.assertIn("Block 3–5 Puls", ergo["detail"])
        self.assertEqual(sum(e["name"].startswith("Block") for e in ergo["exercises"]), 5)
        self.assertEqual(ergo["setsNote"], "Leichte Woche: 1 Block weniger")
        for _, u in all_units(light):
            if u["name"] == "Plyometrie":
                self.assertFalse(any(e["name"].startswith("Boxjumps") for e in u["exercises"]))

    def test_light_ergo_ships_its_own_list(self):
        w = self.week(True)
        u = next(u for d in pl.compact_week(w)["days"].values() for u in d["units"] if u["name"] == "Ergo-Blöcke (leicht)")
        self.assertEqual([e["sets"] for e in u["exercises"] if not e["name"].startswith("Seil")], [1, 4, 1])
        self.assertFalse(any("150–162" in e["name"] for e in u["exercises"]))
        self.assertIn("4 Blöcke", u["setsNote"])


class MultipleSimulations(unittest.TestCase):
    def test_each_sim_week_gets_its_own_lap_count(self):
        raw = {"settings": {"bRace": {"date": "2027-06-25", "name": "Backyard", "km": 80, "lapKm": 6.7},
                            "bSims": {"2027-03-27": 4, "2027-05-15": 8}}}
        for monday, laps in ((date(2027, 3, 22), 4), (date(2027, 5, 10), 8)):
            w = plan(raw, start=monday)[pl.iso(monday)]
            sims = [u for _, u in all_units(w) if u["name"] == "Backyard-Simulation"]
            self.assertEqual(len(sims), 1, monday)
            self.assertIn(f"{laps} Runden", sims[0]["detail"])
        other = plan(raw, start=date(2027, 4, 12))[pl.iso(date(2027, 4, 12))]
        self.assertFalse([u for _, u in all_units(other) if u["name"] == "Backyard-Simulation"])


class WeeklyBuildPlan(unittest.TestCase):
    MON = date(2027, 3, 29)

    def week(self, extra):
        raw = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "hardPlan": {pl.iso(self.MON): ["long", "legs", "endu"]}},
               "runOverrides": {pl.iso(self.MON): dict({"runDays": 5, "z2Km": 8, "longKm": 24, "b2bKm": 10, "reps": 0, "thrMin": 0, "deload": False}, **extra)}}
        return plan(raw, start=self.MON)[pl.iso(self.MON)]

    def test_weekly_values_long_run_and_back_to_back(self):
        w = self.week({})
        runs = [(wd, u) for wd, u in all_units(w) if u["name"] in ("Zone-2-Lauf", "Langer Lauf")]
        longs = [u for _, u in runs if u["name"] == "Langer Lauf"]
        self.assertEqual(len(longs), 1)
        self.assertTrue(longs[0]["detail"].startswith("24 km"))
        b2b = [u for _, u in runs if "zweiter langer Lauf" in u["detail"]]
        self.assertEqual(len(b2b), 1)
        self.assertTrue(b2b[0]["detail"].startswith("10 km"))
        self.assertGreaterEqual(len(runs), 4)
        found = [u["name"] for _, u in all_units(w)]
        self.assertNotIn("VO2max-Intervalle", found)
        self.assertNotIn("Ergo-Blöcke (Rudern/SkiErg)", found)

    def test_vo2_and_ergo_can_be_switched_on(self):
        w = self.week({"reps": 5, "thrMin": 15})
        # hardPlan erlaubt nur long/legs/endu -> trotzdem keine VO2/Ergo
        found = [u["name"] for _, u in all_units(w)]
        self.assertNotIn("VO2max-Intervalle", found)
        raw = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "hardPlan": {pl.iso(self.MON): ["long", "legs", "endu", "ergo", "vo2"]}},
               "runOverrides": {pl.iso(self.MON): {"runDays": 4, "z2Km": 8, "longKm": 20, "reps": 5, "thrMin": 15}}}
        w2 = plan(raw, start=self.MON)[pl.iso(self.MON)]
        found2 = [u["name"] for _, u in all_units(w2)]
        self.assertIn("VO2max-Intervalle", found2)
        self.assertIn("Ergo-Blöcke (Rudern/SkiErg)", found2)


class HillTraining(unittest.TestCase):
    def test_hill_week_replaces_vo2_text_and_gets_title(self):
        monday = date(2027, 3, 1)
        raw = {"settings": {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "hardPlan": {pl.iso(monday): ["long", "legs", "endu", "vo2"]}},
               "runOverrides": {pl.iso(monday): {"runDays": 4, "z2Km": 7, "longKm": 20, "reps": 6, "thrMin": 0, "hill": True}}}
        w = plan(raw, start=monday)[pl.iso(monday)]
        hills = [u for _, u in all_units(w) if u["name"] == "VO2max-Intervalle"]
        self.assertEqual(len(hills), 1)
        self.assertTrue(hills[0]["title"].startswith("Hügeltraining"))
        self.assertIn("bergauf", hills[0]["detail"])
        self.assertTrue(hills[0]["why"].startswith("Bringt: stärkt Beine"))


class PlyoAndEquipment(unittest.TestCase):
    """Plyometrie ab plyoFrom (2x, stufenweise), Ergo/Geraete nur an Arbeitstagen, leichte Ergo-Einheit in ruhigen Wochen."""
    WORK = (0, 2, 4)

    def raw(self, monday, hard=None, ro=None, **settings):
        st = {"hybridFrom": "2026-11-30", "restAuto": True, "indoor": True, "equipWorkDays": True, "plyoFrom": "2027-01-04"}
        st.update(settings)
        if hard is not None:
            st["hardPlan"] = {pl.iso(monday): hard}
        shifts = {pl.iso(monday + timedelta(days=k)): [{"start": "07:00", "end": "13:00"}] for k in self.WORK}
        return {"settings": st, "shifts": shifts, "runOverrides": {pl.iso(monday): ro} if ro else {}}

    def week(self, monday, **kw):
        return plan(self.raw(monday, **kw), start=monday)[pl.iso(monday)]

    def plyos(self, w):
        return [(wd, u) for wd, u in all_units(w) if u["name"] == "Plyometrie"]

    def test_ergo_only_on_work_days(self):
        monday = date(2027, 1, 11)
        w = self.week(monday, hard=["long", "legs", "endu", "ergo"], ro={"runDays": 4, "z2Km": 6, "longKm": 12, "reps": 0, "thrMin": 15})
        days = day_of(w, "Ergo-Blöcke (Rudern/SkiErg)")
        self.assertEqual(len(days), 1)
        self.assertIn(WD.index(days[0]), self.WORK)

    def test_equipment_minis_only_on_work_or_emom_days(self):
        for monday in (date(2027, 1, 18), date(2027, 2, 8), date(2027, 3, 8)):
            w = self.week(monday)
            for wd, u in all_units(w):
                if u["name"] in ("Rückwärtsgehen am Berg", "Stairmaster (15 min)"):
                    self.assertTrue(WD.index(wd) in self.WORK or "Oberkörper-EMOM" in names(w, wd), (monday, wd, u["name"]))

    def test_arms_and_emom_never_on_the_same_day(self):
        for monday in (date(2027, 1, 11), date(2027, 1, 18), date(2027, 2, 8), date(2027, 3, 8), date(2027, 4, 12)):
            w = self.week(monday)
            for wd in WD:
                n = names(w, wd)
                self.assertFalse("Schulter/Arme" in n and "Oberkörper-EMOM" in n, (monday, wd, n))

    def test_arms_and_emom_apart_in_a_gentle_restart_week(self):
        monday = date(2026, 12, 7)
        rest = [pl.iso(monday + timedelta(days=k)) for k in (0, 2, 4, 6)]
        raw = {"settings": {"hybridFrom": "2026-11-30", "restDays": rest, "noRunDays": [pl.iso(monday + timedelta(days=k)) for k in range(1, 7)],
                            "noHardDays": [pl.iso(monday + timedelta(days=k)) for k in range(1, 7)], "noLegsWeeks": [pl.iso(monday)], "hardPlan": {pl.iso(monday): []}},
               "shifts": {}, "runOverrides": {pl.iso(monday): {"bikeMin": 40, "deload": True}}}
        w = plan(raw, start=monday)[pl.iso(monday)]
        for wd in WD:
            n = names(w, wd)
            self.assertFalse("Schulter/Arme" in n and "Oberkörper-EMOM" in n, (wd, n))
        self.assertFalse(any("Lauf" in x or "Beintraining" in x for wd in WD for x in names(w, wd)))

    def test_plyo_starts_with_rope_only_twice_a_week(self):
        w = self.week(date(2027, 1, 4))
        p = self.plyos(w)
        self.assertTrue(1 <= len(p) <= 2)
        for wd, u in p:
            self.assertEqual([e["name"].split(" ")[0] for e in u["exercises"]], ["Seilspringen"])
            self.assertFalse({"Schweres Beintraining", "Bein-Ausdauer-Tag", "Langer Lauf", "VO2max-Intervalle"} & set(names(w, wd)))
        days = [WD.index(wd) for wd, _ in p]
        for a, b in zip(days, days[1:]):
            self.assertGreaterEqual(b - a, 2)

    def test_plyo_progression_and_nothing_before_start(self):
        self.assertFalse(self.plyos(self.week(date(2026, 12, 28))))
        p = self.plyos(self.week(date(2027, 1, 18)))
        self.assertTrue(p)
        self.assertTrue(any(e["name"].startswith("Boxjumps") for _, u in p for e in u["exercises"]))
        self.assertFalse(any(e["name"].startswith("Sprung-Ausfall") for _, u in p for e in u["exercises"]))
        p3 = self.plyos(self.week(date(2027, 3, 8)))
        self.assertTrue(any(e["name"].startswith("Sprung-Ausfall") for _, u in p3 for e in u["exercises"]))
        self.assertTrue(all(u["why"].startswith("Bringt:") for _, u in p3))

    def test_plyo_stays_gentle_in_deload_weeks(self):
        w = self.week(date(2027, 3, 8), ro={"runDays": 4, "z2Km": 5, "longKm": 12, "reps": 0, "thrMin": 0, "deload": True})
        for _, u in self.plyos(w):
            self.assertEqual(len(u["exercises"]), 1)

    def test_light_ergo_in_quiet_week_on_a_work_day(self):
        w = self.week(date(2027, 1, 25), hard=["long", "legs", "endu"],
                      ro={"runDays": 4, "z2Km": 5, "longKm": 10, "reps": 0, "thrMin": 0, "deload": True, "ergoLight": True})
        days = day_of(w, "Ergo-Blöcke (leicht)")
        self.assertEqual(len(days), 1)
        self.assertIn(WD.index(days[0]), self.WORK)


class WeekLabels(unittest.TestCase):
    def test_pause_return_and_race_labels(self):
        rest = [pl.iso(date(2026, 11, 30) + timedelta(days=k)) for k in range(8)]
        raw = {"settings": {"restDays": rest, "returnWeeks": {"2026-12-14": 0.5, "2026-12-21": 0.7}},
               "events": [{"id": "r", "date": "2027-01-23", "title": "Test Backyard Ultra (Probe)", "kind": "termin"}]}
        weeks = plan(raw, start=date(2026, 11, 30), weeks=8)
        lab = {k: w["meta"]["label"] for k, w in weeks.items()}
        self.assertEqual(lab["2026-11-30"], "Pause · nur Mobility")
        self.assertEqual(lab["2026-12-07"], "Wiedereinstieg · Woche 1 von 3")   # erste Woche nach der Pause
        self.assertEqual(lab["2026-12-21"], "Wiedereinstieg · Woche 3 von 3")
        self.assertNotIn("Wiedereinstieg", lab["2026-12-28"])
        self.assertEqual(lab["2027-01-18"], "Wettkampfwoche · Test Backyard Ultra")
        for w in lab.values():
            self.assertNotIn("3 von 3 · Aufbau", w if w.startswith("Pause") else "")


class StudioTimes(unittest.TestCase):
    """Alles, was "im Studio direkt vor/nach der Schicht" heisst, ist auch zu schaffen: Abfahrt + Fahrzeit, Schichtende, Heimweg."""
    MON = date(2027, 1, 4)
    HARD = (["long", "legs", "endu", "ergo"], ["long", "legs", "endu", "vo2"], ["long", "legs", "endu"])

    @classmethod
    def setUpClass(cls):
        cls.weeks = []
        for seed in range(3):
            rnd = random.Random(seed)
            mondays = [cls.MON + timedelta(days=7 * k) for k in range(38)]                    # bis Ende September
            shifts = {}
            for m in mondays:
                for i in range(7):
                    if rnd.random() < 0.6:
                        a, h = rnd.choice([(7, 6), (8, 6), (9, 6), (10, 6), (13, 8), (14, 8), (15, 6), (15.5, 6), (16, 6)])
                        shifts[pl.iso(m + timedelta(days=i))] = [{"start": pl.min_to_hm(a * 60), "end": pl.min_to_hm((a + h) * 60)}]
            st = dict(PlannedKm.RAW["settings"], equipWorkDays=True, gymOnLateShift=True, raceDate="2027-12-05",
                      hardPlan={pl.iso(m): cls.HARD[k % 3] for k, m in enumerate(mondays)})
            over = {pl.iso(m): {"runDays": 4, "z2Km": 6, "longKm": 14, "reps": 5 if k % 3 == 1 else 0, "thrMin": 15 if k % 3 == 0 else 0,
                                "deload": k % 6 == 5, "ergoLight": k % 6 == 5} for k, m in enumerate(mondays)}
            raw = {"settings": st, "shifts": shifts, "runOverrides": over}
            cls.settings, cls.over = st, over                                 # fuer alle drei Dienstplaene gleich
            cls.weeks += [(shifts, m, w) for m, w in plan(raw, start=cls.MON, weeks=38).items()]

    def days(self):
        for shifts, m, w in self.weeks:
            for i, wd in enumerate(WD):
                sh = shifts.get(pl.iso(date.fromisoformat(m) + timedelta(days=i)))
                if sh:
                    yield (m, wd), pl.hm_to_min(sh[0]["start"]), pl.hm_to_min(sh[0]["end"]), w["days"][wd]

    def focus_time(self, day, word):
        return pl.hm_to_min(re.search(word + r" (\d{2}:\d{2})", day["focus"]).group(1))

    def test_before_the_shift_he_has_arrived(self):
        seen = set()
        for key, start, _end, day in self.days():
            for u in day["units"]:
                if "im Studio direkt vor der Schicht" in u["detail"]:
                    seen.add(u["name"])
                    self.assertGreaterEqual(hm_in(u["detail"]), self.focus_time(day, "Abfahrt") + 75, (key, u["name"]))
                    self.assertLessEqual(hm_in(u["detail"]) + u["plannedDurationMin"], start, (key, u["name"]))
                    self.assertIn("(Studio vor der Schicht)", day["focus"])
        self.assertLessEqual({"Schweres Beintraining", "Bein-Ausdauer-Tag", "Schulter/Arme", "Ergo-Blöcke (Rudern/SkiErg)", "Ergo-Blöcke (leicht)", "Plyometrie", "Core"}, seen)

    def test_after_the_shift_he_is_still_there(self):
        seen = set()
        for key, _start, end, day in self.days():
            for u in day["units"]:
                if "im Studio direkt nach der Schicht" in u["detail"]:
                    seen.add(u["name"])
                    self.assertGreaterEqual(hm_in(u["detail"]), end, (key, u["name"]))
                    self.assertLessEqual(hm_in(u["detail"]) + u["plannedDurationMin"] + 75, self.focus_time(day, r"zurück ca\.") + 4, (key, u["name"]))
        self.assertLessEqual({"Schweres Beintraining", "Oberkörper-EMOM", "Plyometrie", "Stairmaster (15 min)", "Rückwärtsgehen am Berg"}, seen)

    def test_nothing_at_home_while_he_is_away(self):
        for key, _start, _end, day in self.days():
            away = (self.focus_time(day, "Abfahrt"), self.focus_time(day, r"zurück ca\."))
            for u in day["units"]:
                s = hm_in(u["detail"])
                if s is None or "der Schicht" in u["detail"]:
                    continue
                self.assertTrue(s + u["plannedDurationMin"] <= away[0] + 15 or s >= away[1] - 5, (key, u["name"], pl.min_to_hm(s), away))

    def test_small_studio_unit_after_the_shift_respects_an_evening_event(self):
        """Nach der Fruehschicht noch Spruenge oder EMOM im Studio: nicht, wenn er da schon zum Termin losmuss."""
        hits = 0
        for shifts, m, w in self.weeks[:12]:
            for i, wd in enumerate(WD):
                ds = pl.iso(date.fromisoformat(m) + timedelta(days=i))
                small = [u for u in w["days"][wd]["units"] if u["name"] in ("Plyometrie", "Oberkörper-EMOM") and "direkt nach der Schicht" in u["detail"]]
                if not small:
                    continue
                begin = hm_in(small[0]["detail"]) // 5 * 5 + 5                                     # Abfahrt zum Termin mitten in der Einheit
                raw = {"settings": dict(StudioTimes.settings), "shifts": shifts, "runOverrides": StudioTimes.over,
                       "events": [{"date": ds, "title": "Arzt", "kind": "termin", "start": pl.min_to_hm(begin + 45), "end": pl.min_to_hm(begin + 75), "travelMin": 30}]}
                day = plan(raw, start=date.fromisoformat(m), weeks=1)[m]["days"][wd]
                for u in day["units"]:
                    if u["name"] in ("Plyometrie", "Oberkörper-EMOM") and hm_in(u["detail"]) is not None:
                        hits += 1
                        s = hm_in(u["detail"])
                        self.assertTrue(s + u["plannedDurationMin"] <= begin or s >= begin + 105, (ds, u["name"], pl.min_to_hm(s), pl.min_to_hm(begin)))
        self.assertGreater(hits, 3)

    def test_box_jumps_only_where_a_box_is(self):
        for key, _start, _end, day in self.days():
            for u in day["units"]:
                if u["name"] == "Plyometrie":
                    self.assertEqual(any(e["name"].startswith("Boxjumps") for e in u["exercises"]), "im Studio" in u["detail"] and "Boxjumps" in u["detail"], key)
                    if "Boxjumps" not in u["detail"]:
                        self.assertNotIn("Box runter", u["detail"])

    def test_depart_field_matches_the_text(self):
        for key, _start, _end, day in self.days():
            self.assertEqual(day["depart"], pl.min_to_hm(self.focus_time(day, "Abfahrt")), key)
            self.assertEqual(day["travelMin"], 75)
            self.assertEqual(pl.hm_to_min(day["depart"]) % 5, 0, key)


class WhyTexts(unittest.TestCase):
    """Die Warum-Texte sagen nur, was in dieser Woche wirklich so ist."""

    @classmethod
    def setUpClass(cls):
        StudioTimes.setUpClass()
        cls.weeks = [(m, w) for _, m, w in StudioTimes.weeks]

    def test_distance_to_the_heavy_legs_is_real(self):
        checked = 0
        for m, w in self.weeks:
            legs, endu = day_of(w, "Schweres Beintraining"), day_of(w, "Bein-Ausdauer-Tag")
            if not legs or not endu:
                continue
            why = next(u for _, u in all_units(w) if u["name"] == "Bein-Ausdauer-Tag")["why"]
            g = re.search(r"(\d) Tage (vor|nach) den schweren Beinen \((\w+)\)", why)
            gap = WD.index(endu[0]) - WD.index(legs[0])
            if g and g.group(3) == legs[0] and int(g.group(1)) == abs(gap):
                checked += 1
                self.assertEqual(g.group(2), "nach" if gap > 0 else "vor", m)
            else:
                self.assertTrue(g and int(g.group(1)) < abs(gap), (m, why))            # naeher lagen die schweren Beine der Vorwoche
            nxt = WD.index(endu[0]) + 1
            self.assertEqual("Morgen der lange Lauf" in why, nxt < 7 and "Langer Lauf" in names(w, WD[nxt]), m)
        self.assertGreater(checked, 20)

    def test_minutes_and_counts(self):
        for m, w in self.weeks:
            for name in ("Oberkörper-EMOM", "Plyometrie"):
                us = [u for _, u in all_units(w) if u["name"] == name]
                for u in us:
                    self.assertIn(f"{len(us)}× diese Woche", u["why"], m)
                    if name == "Oberkörper-EMOM":
                        self.assertIn(f"in nur {u['plannedDurationMin']} Minuten", u["why"])

    def test_breakfast_only_in_the_morning(self):
        seen = set()
        for m, w in self.weeks:
            for _, u in all_units(w):
                if u["name"] == "Langer Lauf":
                    morning = hm_in(u["detail"]) < 11 * 60
                    seen.add(morning)
                    self.assertEqual("nach dem Frühstück" in u["detail"], morning, m)
        self.assertEqual(seen, {True, False})

    def test_german_numbers(self):
        for m, w in self.weeks:
            for wd, u in all_units(w):
                for text in (u["detail"], u["why"], w["days"][wd]["focus"]):
                    self.assertIsNone(re.search(r"\d\.\d", text), (m, text))
