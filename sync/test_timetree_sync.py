"""Tests fuer die automatische TimeTree-Eintragung (mit einer Attrappe statt der echten Schnittstelle)."""
import unittest
from datetime import datetime

import timetree_sync as tt

NOW = datetime(2026, 12, 2, 8, 0)
INPUTS = {
    "shifts": {"2026-12-07": [{"start": "15:00", "end": "21:00", "label": "Arbeit"}], "2026-11-30": [{"start": "07:00", "end": "13:00"}]},
    "events": [
        {"id": "a", "date": "2026-12-14", "title": "Seminar Fitnesstraining", "kind": "schule", "start": "09:00", "end": "17:00"},
        {"id": "b", "date": "2026-12-12", "title": "Weihnachtsfeier", "kind": "termin", "start": "16:00", "end": "22:00"},
        {"id": "c", "date": "2026-12-09", "title": "Indoor Cup", "kind": "termin", "start": None, "end": None},
    ],
}


class FakeApi:
    def __init__(self, existing=None, fail=False):
        self.existing = list(existing or [])
        self.fail = fail
        self.created, self.deleted = [], []

    def _get_events(self, cal):
        if self.fail:
            raise RuntimeError("login kaputt")
        return list(self.existing)

    def _create_event(self, cal, payload):
        self.created.append(payload)
        return {"event": {"uuid": f"new{len(self.created)}"}}

    def _delete_event(self, cal, eid):
        self.deleted.append(eid)
        return {}


def ev(date, hhmm, eid, title=None):
    e = {"uuid": eid, "start_at": tt.to_ms(date, hhmm), "end_at": tt.to_ms(date, hhmm) + 3600000, "all_day": False}
    if title is not None:
        e["title"] = title
    return e


ENV = {"TIMETREE_EMAIL": "a@b.c", "TIMETREE_PASSWORD": "x"}


class Wanted(unittest.TestCase):
    def test_only_future_shifts_and_schulungen(self):
        w = tt.wanted_events(INPUTS, NOW)
        self.assertEqual([x["key"] for x in w], ["2026-12-07|15:00", "2026-12-14|09:00"])
        self.assertEqual(w[0]["title"], "Willi (15:00-21:00)")
        self.assertEqual(w[1]["title"], "Seminar Fitnesstraining")

    def test_other_workplace_goes_into_the_note(self):
        inputs = {"shifts": {"2026-12-07": [{"start": "16:00", "end": "19:00", "label": "Arbeit (Studio Nord)"}], "2026-12-08": [{"start": "15:00", "end": "21:00", "label": "Arbeit"}]}}
        w = tt.wanted_events(inputs, NOW)
        self.assertEqual([x["title"] for x in w], ["Willi (16:00-19:00)", "Willi (15:00-21:00)"])
        api = FakeApi()
        tt.run(env=ENV, now=NOW, inputs=inputs, state={}, api_factory=lambda: api)
        self.assertEqual([x["note"] for x in api.created], ["Studio Nord · Dienstplan (automatisch)", "Dienstplan (automatisch)"])

    def test_fingerprint_changes_with_plan(self):
        a = tt.fingerprint(tt.wanted_events(INPUTS, NOW))
        other = {**INPUTS, "shifts": {"2026-12-07": [{"start": "16:00", "end": "22:00"}]}}
        self.assertNotEqual(a, tt.fingerprint(tt.wanted_events(other, NOW)))
        self.assertEqual(a, tt.fingerprint(tt.wanted_events(INPUTS, NOW)))


class PlanChanges(unittest.TestCase):
    def test_existing_events_at_same_time_are_not_duplicated(self):
        wanted = tt.wanted_events(INPUTS, NOW)
        create, delete = tt.plan_changes(wanted, [ev("2026-12-07", "15:00", "m1", "Willi (15:00-21:00)")], {})
        self.assertEqual([c["key"] for c in create], ["2026-12-14|09:00"])
        self.assertEqual(delete, [])

    def test_only_self_created_events_are_deleted(self):
        wanted = tt.wanted_events(INPUTS, NOW)
        existing = [ev("2026-12-08", "15:00", "mine"), ev("2026-12-09", "15:00", "manual")]
        create, delete = tt.plan_changes(wanted, existing, {"mine": "2026-12-08|15:00"})
        self.assertEqual(delete, ["mine"])                 # "manual" bleibt, weil nicht von uns


class LegacyShifts(unittest.TestCase):
    def ev_t(self, date, hhmm, eid, title):
        e = ev(date, hhmm, eid)
        e["title"] = title
        return e

    def test_old_shift_entries_are_replaced_but_family_events_stay(self):
        wanted = tt.wanted_events(INPUTS, NOW)            # Plan: 07.12. 15:00-21:00, 14.12. Seminar
        existing = [
            self.ev_t("2026-12-07", "08:00", "old", "Willi (08:00-14:00)"),         # alter Schichteintrag, Plan kennt ihn nicht mehr
            self.ev_t("2026-12-07", "08:00", "fam", "Fäden ziehen"),                  # Familie/Termin: nie anfassen
            self.ev_t("2026-12-07", "15:00", "ok", "Willi (15:00-21:00)"),          # steht noch im Plan
            self.ev_t("2026-11-30", "07:00", "past", "Willi (07:00-13:00)"),        # Vergangenheit: nie anfassen
            self.ev_t("2027-02-01", "08:00", "future", "Willi (08:00-14:00)"),      # hinter dem bekannten Plan: nie anfassen
        ]
        create, delete = tt.plan_changes(wanted, existing, {}, "2026-12-02", "2026-12-14")
        self.assertEqual(delete, ["old"])
        self.assertEqual([c["key"] for c in create], ["2026-12-14|09:00"])

    def test_without_known_plan_range_nothing_legacy_is_deleted(self):
        existing = [self.ev_t("2026-12-07", "08:00", "old", "Willi (08:00-14:00)")]
        self.assertEqual(tt.plan_changes([], existing, {}, "2026-12-02", None)[1], [])


class EndAndSameStart(unittest.TestCase):
    def test_changed_end_time_replaces_entry(self):
        inputs = {"shifts": {"2026-12-07": [{"start": "15:00", "end": "22:00"}]}}
        wanted = tt.wanted_events(inputs, NOW)
        existing = [ev("2026-12-07", "15:00", "old", "Willi (15:00-21:00)")]
        create, delete = tt.plan_changes(wanted, existing, {}, "2026-12-02", "2026-12-07")
        self.assertEqual([c["title"] for c in create], ["Willi (15:00-22:00)"])
        self.assertEqual(delete, ["old"])

    def test_shift_and_schulung_at_same_start_both_kept(self):
        inputs = {"shifts": {"2026-12-14": [{"start": "09:00", "end": "15:00"}]},
                  "events": [{"date": "2026-12-14", "title": "Seminar", "kind": "schule", "start": "09:00", "end": "17:00"}]}
        wanted = tt.wanted_events(inputs, NOW)
        self.assertEqual(sorted(w["title"] for w in wanted), ["Seminar", "Willi (09:00-15:00)"])
        create, _ = tt.plan_changes(wanted, [ev("2026-12-14", "09:00", "s", "Seminar")], {}, "2026-12-02", "2026-12-14")
        self.assertEqual([c["title"] for c in create], ["Willi (09:00-15:00)"])

    def test_manual_schulung_entry_counts(self):
        inputs = {"events": [{"date": "2026-12-22", "title": "Geräteschulung", "kind": "schule", "start": "14:00", "end": "17:30"}]}
        create, _ = tt.plan_changes(tt.wanted_events(inputs, NOW), [ev("2026-12-22", "14:00", "x", "Geräteschulung 14-17:30")], {})
        self.assertEqual(create, [])


class Run(unittest.TestCase):
    def test_creates_missing_and_remembers_ids(self):
        api = FakeApi([ev("2026-12-07", "15:00", "m1", "Willi (15:00-21:00)")])
        out = tt.run(ENV, NOW, INPUTS, {}, lambda: api)
        self.assertEqual(out["created"], 1)
        self.assertEqual(api.created[0]["title"], "Seminar Fitnesstraining")
        self.assertEqual(out["state"]["created"], {"new1": "2026-12-14|09:00"})
        self.assertEqual(api.created[0]["label_id"], 3)
        self.assertIsNone(out["error"])

    def test_unchanged_plan_does_not_log_in(self):
        wanted = tt.wanted_events(INPUTS, NOW)
        state = {"fingerprint": tt.fingerprint(wanted)}

        def boom():
            raise AssertionError("darf nicht angemeldet werden")
        out = tt.run(ENV, NOW, INPUTS, state, boom)
        self.assertEqual(out["skipped"], "Plan unveraendert")

    def test_no_credentials_does_nothing(self):
        out = tt.run({}, NOW, INPUTS, {}, lambda: FakeApi())
        self.assertEqual(out["skipped"], "keine Zugangsdaten")

    def test_failure_is_recorded_and_not_retried_immediately(self):
        out = tt.run(ENV, NOW, INPUTS, {}, lambda: FakeApi(fail=True))
        self.assertIn("login kaputt", out["error"])
        again = tt.run(ENV, datetime(2026, 12, 2, 9, 0), INPUTS, out["state"], lambda: FakeApi(fail=True))
        self.assertIn("spaeterer", again["skipped"])
        later = tt.run(ENV, datetime(2026, 12, 2, 15, 0), INPUTS, out["state"], lambda: FakeApi())
        self.assertIsNone(later["error"])
        self.assertNotIn("failedAt", later["state"])

    def test_removed_shift_that_we_created_is_deleted(self):
        state = {"fingerprint": "alt", "created": {"mine": "2026-12-08|15:00"}}
        api = FakeApi([ev("2026-12-08", "15:00", "mine"), ev("2026-12-07", "15:00", "m1", "Willi (15:00-21:00)"), ev("2026-12-14", "09:00", "m2", "Seminar")])
        out = tt.run(ENV, NOW, INPUTS, state, lambda: api)
        self.assertEqual(api.deleted, ["mine"])
        self.assertEqual(out["state"]["created"], {})

    def test_past_shift_stays_in_the_calendar(self):
        state = {"fingerprint": "alt", "created": {"gestern": "2026-12-01|15:00", "abgesagt": "2026-12-08|15:00"}}
        api = FakeApi([ev("2026-12-01", "15:00", "gestern", "Willi (15:00-21:00)"), ev("2026-12-08", "15:00", "abgesagt", "Willi (15:00-21:00)")])
        out = tt.run(ENV, NOW, INPUTS, state, lambda: api)
        self.assertEqual(api.deleted, ["abgesagt"])
        self.assertNotIn("gestern", out["state"]["created"])

    def test_restore_adds_missing_past_shifts_exactly_once(self):
        first = tt.run(ENV, NOW, INPUTS, {}, FakeApi)["state"]               # Plan ist schon eingetragen
        state = {**first, "restore": [{"date": "2026-11-30", "start": "07:00", "end": "13:00", "title": "Willi (07:00-13:00)"},
                                      {"date": "2026-11-29", "start": "07:00", "end": "13:00", "title": "Willi (07:00-13:00)"}, {"date": "2026-11-28"}]}
        api = FakeApi([{**ev("2026-11-30", "07:00", "weg", "Willi (07:00-13:00)"), "deactivated_at": 1}, ev("2026-11-29", "07:00", "da", "Willi (07:00-13:00)"), ev("2026-12-07", "15:00", "s", "Willi (15:00-21:00)"), ev("2026-12-14", "09:00", "k", "Seminar Fitnesstraining")])
        out = tt.run(ENV, NOW, INPUTS, state, lambda: api)
        self.assertEqual([(c["title"], c["start_at"]) for c in api.created], [("Willi (07:00-13:00)", tt.to_ms("2026-11-30", "07:00"))])
        self.assertEqual((api.deleted, out["present"], out["created"]), ([], 2, 1))
        self.assertNotIn("restore", out["state"])
        self.assertFalse([k for k in out["state"]["created"].values() if k < "2026-12-02"])      # Vergangenes wird nicht verfolgt, also nie geloescht
        self.assertEqual(tt.run(ENV, NOW, INPUTS, out["state"], lambda: api)["skipped"], "Plan unveraendert")
        kaputt = tt.run(ENV, NOW, INPUTS, state, lambda: FakeApi(fail=True))
        self.assertEqual(len(kaputt["state"]["restore"]), 3)                 # beim naechsten Versuch nochmal

    def test_missing_roster_or_empty_calendar_changes_nothing(self):
        state = {"fingerprint": "alt", "created": {"mine": "2026-12-07|15:00"}}
        api = FakeApi([ev("2026-12-07", "15:00", "mine", "Willi (15:00-21:00)")])
        out = tt.run(ENV, NOW, {"events": INPUTS["events"]}, state, lambda: api)
        self.assertIn("kein Dienstplan", out["skipped"])
        leer = FakeApi()
        out = tt.run(ENV, NOW, INPUTS, state, lambda: leer)
        self.assertIn("leeren Kalender", out["error"])
        self.assertEqual((api.created, api.deleted, leer.created, leer.deleted), ([], [], [], []))
        self.assertEqual(out["state"]["created"], {"mine": "2026-12-07|15:00"})

    def test_dry_run_changes_nothing_and_is_not_repeated(self):
        api = FakeApi()
        out = tt.run(ENV, NOW, INPUTS, {}, lambda: api, dry_run=True)
        self.assertEqual(api.created, [])
        self.assertEqual(out["created"], 2)
        self.assertNotIn("fingerprint", out["state"])          # echter Stand bleibt leer
        again = tt.run(ENV, NOW, INPUTS, out["state"], lambda: FakeApi(fail=True), dry_run=True)
        self.assertIn("schon gemacht", again["skipped"])
        live = tt.run(ENV, NOW, INPUTS, out["state"], lambda: api)       # live laeuft trotz Probelauf
        self.assertEqual(live["created"], 2)


class MovedSchoolEvent(unittest.TestCase):
    def test_moved_schulung_old_entry_is_deleted_from_today_on(self):
        import timetree_sync as ts
        title = "Seminar Fitnesstraining in der Praxis (SFK)"
        wanted = [{"key": "2027-01-25|09:00", "date": "2027-01-25", "start": "09:00", "end": "17:00", "title": title, "kind": "schule"}]
        def ev(eid, d, t):
            return {"id": eid, "title": t, "all_day": False, "start_at": ts.to_ms(d, "09:00")}
        existing = [ev("old-past", "2026-12-14", title), ev("old", "2026-12-16", title), ev("new", "2027-01-25", title),
                    ev("family", "2026-12-16", "Oma Geburtstag")]
        to_create, to_delete = ts.plan_changes(wanted, existing, {}, "2026-12-15", "2027-01-31")
        self.assertEqual(to_create, [])
        self.assertEqual(to_delete, ["old"])


class CancelledSchoolEvent(unittest.TestCase):
    def test_cancel_list_deletes_only_school_titles(self):
        import timetree_sync as ts
        def ev(eid, d, t, hm="09:00"):
            return {"id": eid, "title": t, "all_day": False, "start_at": ts.to_ms(d, hm)}
        existing = [ev("a", "2026-12-16", "SFK Seminar Tag 3"), ev("b", "2026-12-18", "Lernzielprüfung B-Lizenz"),
                    ev("c", "2026-12-16", "Oma Geburtstag"), ev("d", "2026-12-17", "Seminar X")]
        _, to_delete = ts.plan_changes([], existing, {}, "2026-12-15", "2027-01-31", ["2026-12-16|09:00", "2026-12-18|09:00"])
        self.assertEqual(sorted(to_delete), ["a", "b"])


if __name__ == "__main__":
    unittest.main()
