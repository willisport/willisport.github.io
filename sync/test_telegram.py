"""Tests fuer telegram_agenda.py: Zeitsteuerung (Sommer-/Winterzeit), Statusdatei, Wochenrueckblick - offline."""
import json
import os
import sys
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
import telegram_agenda as ta  # noqa: E402

B = ZoneInfo("Europe/Berlin")
CFG = ta.load_config({})


def at(y, mo, d, h, mi):
    return datetime(y, mo, d, h, mi, tzinfo=B)


class Config(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(CFG["morning"]["time"], "05:30")
        self.assertEqual(CFG["evening"]["time"], "20:00")
        self.assertEqual((CFG["weekly"]["day"], CFG["weekly"]["time"]), (6, "20:00"))

    def test_user_settings_override_and_bad_values_fall_back(self):
        ov = {"__plan": {"settings": {"telegram": {"morning": {"time": "06:15"}, "evening": {"on": False},
                                                   "weekly": {"day": 9, "time": "99:99"}}}}}
        cfg = ta.load_config(ov)
        self.assertEqual(cfg["morning"]["time"], "06:15")
        self.assertFalse(cfg["evening"]["on"])
        self.assertEqual((cfg["weekly"]["day"], cfg["weekly"]["time"]), (6, "20:00"))


class Sound(unittest.TestCase):
    def test_only_the_morning_message_is_silent(self):
        for hour, silent in ((5, "true"), (20, "false")):
            posts = []
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(ta, "STATE_PATH", os.path.join(tmp, "s.json")), \
                    mock.patch.object(ta, "load_overrides", lambda: {}), mock.patch.object(ta, "build_daily", lambda *a, **k: "Text"), \
                    mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": "t", "TELEGRAM_CHAT_ID": "1"}), \
                    mock.patch.object(ta.requests, "post", lambda url, data, timeout: posts.append(data) or mock.Mock()):
                ta.run_auto(at(2026, 10, 6, hour, 40), None, CFG)
            self.assertEqual([p["disable_notification"] for p in posts], [silent])


class DueSlots(unittest.TestCase):
    def test_not_due_before_time(self):
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 5, 20), {}), [])

    def test_morning_due_from_0530_and_only_once(self):
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 5, 40), {}), ["morning"])
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 5, 50), {"morning": "2026-10-06"}), [])

    def test_late_runs_are_caught_up_generously(self):
        # nur zur richtigen Zeit: Morgen bis 07:30, Abend bis 22:00, nie mittags
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 7, 29), {}), ["morning"])
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 7, 31), {}), [])
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 6, 11, 44), {}), [])
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 7, 21, 59), {}), ["evening"])
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 7, 22, 1), {}), [])

    def test_boots_line_levels(self):
        self.assertIn("Stufe 2", ta.boots_line([]))
        self.assertIn("Stufe 3", ta.boots_line([{"name": "Oberkörper-EMOM", "type": "emom", "detail": "10 min"}]))
        self.assertIn("Blau, Stufe 4", ta.boots_line([{"name": "Schweres Beintraining", "type": "kraft", "detail": ""}]))
        self.assertIn("Stufe 5", ta.boots_line([{"name": "Backyard-Simulation", "type": "lauf", "detail": ""}]))
        self.assertIn("Blau, Stufe 4", ta.boots_line([{"name": "Ergo-Blöcke (Rudern/SkiErg)", "type": "rad", "detail": ""}]))
        self.assertIn("Gelb", ta.boots_line([{"name": "Ergo-Blöcke (leicht)", "type": "rad", "detail": ""}]))

    def test_evening_and_weekly_on_sunday_only(self):
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 7, 20, 5), {}), ["evening"])          # Mittwoch
        self.assertEqual(ta.due_slots(CFG, at(2026, 10, 11, 20, 5), {}), ["evening", "weekly"])   # Sonntag

    def test_works_in_winter_time_too(self):
        # 05:30 lokal ist im Winter 04:30 UTC - die Steuerung rechnet in Berliner Zeit, nicht UTC
        self.assertEqual(ta.due_slots(CFG, at(2026, 12, 8, 5, 31), {}), ["morning"])
        self.assertEqual(ta.due_slots(CFG, at(2026, 12, 8, 4, 31), {}), [])

    def test_disabled_slot_never_sent(self):
        cfg = ta.load_config({"__plan": {"settings": {"telegram": {"morning": {"on": False}}}}})
        self.assertEqual(ta.due_slots(cfg, at(2026, 10, 6, 5, 40), {}), [])


class RunAuto(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.state = os.path.join(self.tmp, "state.json")
        self.p = [mock.patch.object(ta, "STATE_PATH", self.state),
                  mock.patch.object(ta, "get_weather", lambda d: "WETTER"),
                  mock.patch.object(ta, "get_mail_summary", lambda: ""),
                  mock.patch.object(ta, "load_generated_plan", lambda: None),
                  mock.patch.object(ta, "load_training_data", lambda: None)]
        for x in self.p:
            x.start()

    def tearDown(self):
        for x in self.p:
            x.stop()

    def test_sends_once_and_remembers(self):
        sent = []
        out = ta.run_auto(at(2026, 10, 6, 5, 35), sent.append, CFG)
        self.assertEqual(out, ["morning"])
        self.assertIn("Heute steht an", sent[0])
        again = ta.run_auto(at(2026, 10, 6, 5, 45), sent.append, CFG)
        self.assertEqual(again, [])
        self.assertEqual(len(sent), 1)
        self.assertEqual(json.load(open(self.state))["morning"], "2026-10-06")

    def test_failed_send_is_retried(self):
        def boom(_):
            raise OSError("telegram down")
        self.assertEqual(ta.run_auto(at(2026, 10, 6, 5, 35), boom, CFG), [])
        self.assertFalse(os.path.exists(self.state))
        ok = []
        self.assertEqual(ta.run_auto(at(2026, 10, 6, 5, 45), ok.append, CFG), ["morning"])

    def test_evening_talks_about_tomorrow(self):
        sent = []
        ta.run_auto(at(2026, 10, 6, 20, 2), sent.append, CFG)
        self.assertIn("Für morgen", sent[0])
        self.assertIn("07.10.2026", sent[0])


class UserOverrides(unittest.TestCase):
    GEN = {"weeks": {"2026-10-12": {"days": {
        "Montag": {"focus": "x", "units": [{"name": "Rad Zone 1 (locker)", "type": "rad", "detail": "30 min, ganz entspannt · 06:30 Uhr"}]},
        "Dienstag": {"focus": "y", "units": [{"name": "Core", "type": "core", "detail": "15 min · 17:00 Uhr"}]},
    }}}}
    PLAN = {"weekPattern": [], "weekOverrides": {}}

    def test_time_override_replaces_time(self):
        ov = {"__times": {"2026-10-12|Rad Zone 1 (locker)": "18:00"}}
        day = ta.day_with_overrides(self.PLAN, date(2026, 10, 12), self.GEN, ov)
        self.assertIn("18:00 Uhr (angepasst)", day["units"][0]["detail"])
        self.assertNotIn("06:30", day["units"][0]["detail"])

    def test_moved_unit_disappears_at_home_and_shows_at_target(self):
        ov = {"__moves": {"2026-10-12|Dienstag|Core": "2026-10-12"}}
        home = ta.day_with_overrides(self.PLAN, date(2026, 10, 13), self.GEN, ov)
        target = ta.day_with_overrides(self.PLAN, date(2026, 10, 12), self.GEN, ov)
        self.assertEqual([u["name"] for u in home["units"]], [])
        self.assertEqual([u["name"] for u in target["units"]], ["Rad Zone 1 (locker)", "Core"])

    def test_without_overrides_unchanged(self):
        day = ta.day_with_overrides(self.PLAN, date(2026, 10, 12), self.GEN, {})
        self.assertIn("06:30 Uhr", day["units"][0]["detail"])


DATA = {
    "week": {"startDate": "2026-10-05", "targets": {"runVolumeKm": 36, "bikeVolumeKm": 125, "timeMin": 630},
             "actuals": {"runVolumeKm": 31.2, "bikeVolumeKm": 118, "timeMin": 552},
             "days": [
                 {"weekday": "Dienstag", "units": [{"name": "VO2max-Intervalle", "tag": "pflicht", "status": "done"}]},
                 {"weekday": "Donnerstag", "units": [{"name": "Schwellentraining Rad", "tag": "pflicht", "status": "planned"},
                                                      {"name": "EMOM", "tag": "bonus", "status": "planned"}]},
             ]},
    "planState": {"hint": {"type": "advance", "text": "Vorschlag: eine Woche hochgehen."},
                  "settings": {"raceDate": "2027-08-28", "raceName": "Ultramarathon", "raceDistanceKm": 100},
                  "shoes": [{"name": "Ghost 18", "km": 640.5, "retireKm": 700}],
                  "metrics": {"targets": {"ftpStale": True}}},
}
GEN = {"weeks": {"2026-10-12": {"note": "", "meta": {"label": "Recovery-Woche", "targets": {"runVolumeKm": 25, "bikeVolumeKm": 100, "timeMin": 480}},
                                "days": {"Dienstag": {"units": [{"name": "VO2max-Intervalle", "detail": "4×2 min ALL OUT · Ziel", "keySession": True}]}}}}}


class Reminders(unittest.TestCase):
    OV = {"__plan": {"reminders": [{"id": "bf", "date": "2026-11-27", "time": "08:00", "text": "Black Friday!"}]}}

    def test_due_only_after_time_once_and_at_most_3h_late(self):
        self.assertEqual(ta.due_reminders(self.OV, at(2026, 11, 27, 7, 59), {}), [])
        self.assertEqual(ta.due_reminders(self.OV, at(2026, 11, 27, 8, 5), {}), [("bf", "Black Friday!")])
        self.assertEqual(ta.due_reminders(self.OV, at(2026, 11, 27, 10, 55), {}), [("bf", "Black Friday!")])   # verspaeteter Lauf
        self.assertEqual(ta.due_reminders(self.OV, at(2026, 11, 27, 11, 5), {}), [])                           # zu spaet
        self.assertEqual(ta.due_reminders(self.OV, at(2026, 11, 27, 9, 0), {"reminders": ["bf"]}), [])

    def test_broken_entries_are_ignored(self):
        ov = {"__plan": {"reminders": [{"id": "x"}, {"id": "y", "date": "kaputt", "text": "a"}, None]}}
        self.assertEqual(ta.due_reminders(ov, at(2026, 11, 27, 9, 0), {}), [])


class Weekly(unittest.TestCase):
    def setUp(self):
        self.txt = ta.format_weekly(DATA, GEN, date(2026, 10, 11))

    def test_sections(self):
        for needle in ("Wochenrückblick KW 41", "31,2 / 36 km (87 %)", "118 / 125 km", "9 h 12 min / 10 h 30 min",
                       "Pflichteinheiten: 1 von 2", "Do Schwellentraining Rad", "Nächste Woche (12.10.): Recovery-Woche",
                       "Di VO2max-Intervalle", "Vorschlag: eine Woche hochgehen", "Ultramarathon 100 km: noch 45 Wochen",
                       "Ghost 18: 640,5 / 700 km", "Richtwert fast erreicht", "FTP-Wert ist alt"):
            self.assertIn(needle, self.txt)

    def test_hours_per_category_for_next_week(self):
        gen = {"weeks": {"2026-10-12": {"meta": {"label": "x", "targets": {}}, "days": {
            "Montag": {"units": [{"name": "Rad Zone 2", "type": "rad", "plannedDurationMin": 60},
                                 {"name": "Mobility Beine (12 min)", "type": "core", "plannedDurationMin": 12}]},
            "Dienstag": {"units": [{"name": "Zone-2-Lauf", "type": "lauf", "plannedDurationMin": 45},
                                   {"name": "Oberkörper-EMOM", "type": "emom", "plannedDurationMin": 10},
                                   {"name": "Pull", "type": "kraft", "plannedDurationMin": 50}]},
            "Mittwoch": {"units": [{"name": "Ergo-Blöcke (Rudern/SkiErg)", "type": "rad", "plannedDurationMin": 50},
                                   {"name": "Core", "type": "core", "plannedDurationMin": 14}]}}}}}
        txt = ta.format_weekly(DATA, gen, date(2026, 10, 11))
        self.assertIn("Stunden gesamt 4 h 01: Laufen 45 min · Rad 1 h 00 · Ergo 50 min · Kraft 1 h 00 · Core/Geräte 14 min · Mobility 12 min", txt)

    def test_works_with_minimal_data(self):
        minimal = {"week": {"startDate": "2026-10-05", "targets": {}, "actuals": {}, "days": []}}
        self.assertIn("Wochenrückblick", ta.format_weekly(minimal, None, date(2026, 10, 11)))


LONG = {"name": "Langer Lauf", "title": "Langer Lauf + Wandsitzen/Waden", "type": "lauf", "tag": "pflicht", "keySession": True, "plannedDurationMin": 66,
        "detail": "Vorher Seil 3×100 · 10 km · Zone 2 (130–140 bpm) · 09:00 Uhr, nach dem Frühstück"}


class ShortTexts(unittest.TestCase):
    def line(self, **u):
        return "\n".join(ta.unit_lines({"tag": "pflicht", **u}))

    def test_facts_instead_of_long_sentences(self):
        self.assertEqual(self.line(**LONG), "🏃 09:00 Langer Lauf + Wandsitzen/Waden: 10 km\n      vorher Seilspringen 3×100")
        self.assertEqual(self.line(name="Rad Zone 2", type="rad", plannedDurationMin=60, detail="165 W · 60 min · 07:00 Uhr, nüchtern"), "🚴 07:00 Rad Zone 2: 60 min, 165 W, nüchtern")
        self.assertEqual(self.line(name="Rad Zone 2", type="rad", plannedDurationMin=40, detail="Puls max. 130, Watt egal · 40 min"), "🚴 Rad Zone 2: 40 min, Puls höchstens 130")
        self.assertEqual(self.line(name="VO2max-Intervalle", type="lauf", plannedDurationMin=45, detail="Vorher Seil 2×60 · 5×3 min bei 13,5 km/h · 16:00 Uhr, nicht nüchtern"),
                         "🏃 16:00 VO2max-Intervalle: 5×3 min hart\n      vorher Seilspringen 2×60")
        self.assertEqual(self.line(name="Mobility Beine (12 min)", type="core", plannedDurationMin=12, detail="12 min Dehnen in dieser Reihenfolge …", tag="bonus"), "🧘 Mobility Beine: 12 min, freiwillig")
        self.assertEqual(self.line(name="Zone-2-Lauf", type="lauf", plannedKm=4.5, detail="4.5 km · locker"), "🏃 Zone-2-Lauf: 4,5 km")

    def test_boots_see_the_distance_behind_the_rope_text(self):
        run = {"name": "Zone-2-Lauf", "type": "lauf", "detail": "Vorher Seil 3×100 · 12 km · locker"}
        self.assertIn("Blau, Stufe 4", ta.boots_line([run]))
        self.assertIn("Gelb", ta.boots_line([{**run, "detail": "Vorher Seil 3×100 · 6 km · locker"}]))

    def test_day_line_keeps_work_and_drops_the_unit_list(self):
        self.assertEqual(ta.day_info("Arbeit 16:00–22:00 · Abfahrt 14:30 · zurück ca. 23:15 (Fahrt je ca. 1 h 15) · Lauf + Core"), "Arbeit 16:00–22:00 · Abfahrt 14:30 · zurück ca. 23:15")
        self.assertEqual(ta.day_info("Ruhetag – Erholung, kein Training (Beispiel)"), "Ruhetag – Erholung, kein Training")
        self.assertEqual(ta.day_info("langer Lauf"), "")


class SameNameTwice(unittest.TestCase):
    RUN = {"name": "Zone-2-Lauf", "type": "lauf", "tag": "pflicht"}
    GEN = {"weeks": {"2026-10-12": {"days": {"Dienstag": {"focus": "", "units": [{**RUN, "detail": "5 km · 07:00 Uhr"}]},
                                              "Mittwoch": {"focus": "", "units": [{**RUN, "detail": "6 km · 16:00 Uhr"}]}}}}}
    PLAN = {"weekPattern": [], "weekOverrides": {}}

    def day(self, **ov):
        return ta.day_with_overrides(self.PLAN, date(2026, 10, 14), self.GEN, {"__moves": {"2026-10-12|Dienstag|Zone-2-Lauf": "2026-10-14"}, **ov})

    def test_both_runs_are_listed_and_the_old_time_is_gone(self):
        self.assertEqual([u["detail"] for u in self.day()["units"]], ["6 km · 16:00 Uhr", "5 km"])

    def test_time_and_status_of_the_moved_unit(self):
        day = self.day(__times={"2026-10-14|Zone-2-Lauf@Dienstag": "08:30"}, **{"2026-10-14": {"units": {"Zone-2-Lauf": "skipped"}}})
        self.assertEqual([(u["detail"], u.get("status")) for u in day["units"]], [("6 km · 16:00 Uhr", "skipped"), ("5 km · 08:30 Uhr (angepasst)", None)])
        text = ta.format_message(date(2026, 10, 14), day)
        self.assertIn("08:30 Zone-2-Lauf: 5 km", text)
        self.assertNotIn("6 km", text)


class Sickness(unittest.TestCase):
    GEN = {"weeks": {"2026-10-12": {"days": {wd: {"focus": "Arbeit 10:00–16:00 · langer Lauf", "units": [LONG]} for wd in ta.WEEKDAYS}}}}
    PLAN = {"weekPattern": [], "weekOverrides": {}}

    def text(self, mode, sick, now=at(2026, 10, 13, 6, 0)):
        return ta.build_daily(mode, now, self.PLAN, self.GEN, with_extras=False, overrides={"__plan": {"sick": sick}})

    def test_no_training_is_announced(self):
        for mode in ("morning", "evening"):
            txt = self.text(mode, {"from": "2026-10-12", "to": None})
            for bad in ("Langer Lauf", "Heute steht an", "Boots", "km"):
                self.assertNotIn(bad, txt)
            self.assertIn("Kein Training. Gute Besserung!", txt)
            self.assertIn("melde dich auf der Website gesund", txt)
            self.assertIn("Arbeit 10:00–16:00", txt)

    def test_known_end_tells_when_it_goes_on(self):
        self.assertIn("Ab Do 15.10. geht es locker weiter.", self.text("morning", {"from": "2026-10-12", "to": "2026-10-14"}))
        self.assertIn("Langer Lauf", self.text("evening", {"from": "2026-10-12", "to": "2026-10-13"}))

    def test_several_reports_in_a_row_name_the_last_sick_day(self):
        """Krank bis Mi, dazu Do und Fr einzeln im Kalender als krank markiert: erst ab Sa geht es weiter."""
        plan = {"sick": {"from": "2026-10-12", "to": "2026-10-14"}, "dayStatus": {d: {"kind": "krank"} for d in ("2026-10-15", "2026-10-16")}}
        for day in ("2026-10-13", "2026-10-15"):
            self.assertIn("Ab Sa 17.10. geht es locker weiter.", ta.sick_text(plan, day))

    def test_weekly_marks_the_guessed_week(self):
        ov = {"__plan": {"sick": {"from": "2026-10-10", "to": None}}}
        txt = ta.format_weekly(DATA, GEN, date(2026, 10, 11), ov)
        self.assertIn("Vorläufig, weil du noch krank gemeldet bist.", txt)
        self.assertIn("Gute Besserung!", txt)
        self.assertIn("2 Tage krank", txt)
        self.assertNotIn("Vorläufig", ta.format_weekly(DATA, GEN, date(2026, 10, 11), {}))


class Roster(unittest.TestCase):
    def line(self, until, today=date(2026, 10, 11)):
        return ta.roster_line({"__plan": {"rosterUntil": until}}, today)

    def test_only_in_the_last_week(self):
        self.assertEqual(self.line("2026-10-19"), "")
        self.assertEqual(self.line("2026-10-18"), "📅 Dein Dienstplan endet am So 18.10. Lade den neuen auf der Website hoch.")
        self.assertIn("endete am Sa 10.10.", self.line("2026-10-10"))
        self.assertEqual((self.line(None), self.line("kaputt"), self.line("2026-09-01")), ("", "", ""))

    def test_in_evening_and_weekly_message(self):
        ov = {"__plan": {"rosterUntil": "2026-10-15"}}
        gen = {"weeks": {"2026-10-12": {"days": {}}}}
        self.assertIn("Dein Dienstplan endet", ta.build_daily("evening", at(2026, 10, 12, 20, 0), {"weekPattern": []}, gen, False, ov))
        self.assertIn("Dein Dienstplan endet", ta.format_weekly(DATA, GEN, date(2026, 10, 11), ov))


class WeeklyDetails(unittest.TestCase):
    def test_manual_ticks_moves_and_key_sessions(self):
        ov = {"2026-10-10": {"units": {"Schwellentraining Rad@Donnerstag": "done"}}, "__moves": {"2026-10-05|Donnerstag|Schwellentraining Rad": "2026-10-10"}}
        gen = {"weeks": {"2026-10-12": {"meta": {"label": "x", "targets": {}}, "days": {"Sonntag": {"units": [LONG]}}}}}
        txt = ta.format_weekly(DATA, gen, date(2026, 10, 11), ov)
        self.assertIn("Pflichteinheiten: 2 von 2", txt)
        self.assertIn("Wichtig: So Langer Lauf + Wandsitzen/Waden 10 km", txt)
        self.assertNotIn("Seil", txt)

    def test_days_after_the_last_sync_are_not_called_missed(self):
        txt = ta.format_weekly({**DATA, "garminAt": "2026-10-07T18:00+00:00"}, GEN, date(2026, 10, 11))
        self.assertIn("Pflichteinheiten: 1 von 1", txt)

    def test_garmin_outage_is_mentioned(self):
        self.assertIn("Garmin ist gerade nicht erreichbar", ta.format_weekly({**DATA, "garminError": "Garmin ist gerade nicht erreichbar"}, GEN, date(2026, 10, 11)))


class UnreadableInputs(unittest.TestCase):
    def test_nothing_is_sent(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "overrides.enc.json")
            Path(path).write_text("{kaputt", encoding="utf-8")
            sent = []
            with mock.patch.object(ta, "OVERRIDES_PATH", path), mock.patch.dict(os.environ, {"DATA_ENCRYPTION_KEY": "AAAA"}):
                self.assertEqual(ta.run_auto(at(2026, 10, 6, 5, 35), sent.append), [])
            self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
