"""Tests fuer uhr.py: Termine, Wartezeiten, nur eine Uhr gleichzeitig, eine ganze Woche im Zeitraffer - offline."""
import contextlib
import io
import os
import random
import re
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
import telegram_agenda as ta  # noqa: E402
import uhr  # noqa: E402

B = ZoneInfo("Europe/Berlin")
CFG = ta.load_config({})
UTC = timezone.utc


def at(y, mo, d, h, mi, s=0):
    return datetime(y, mo, d, h, mi, s, tzinfo=B)


def run(id_, status, minutes_ago, now):
    return {"id": id_, "status": status, "created_at": (now - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")}


class Waits(unittest.TestCase):
    def test_never_sleeps_past_the_next_stop(self):
        for now, want in ((at(2026, 12, 23, 22, 5), 60), (at(2026, 12, 24, 5, 0), 30), (at(2026, 12, 24, 5, 0, 30), 15),
                          (at(2026, 12, 24, 5, 21), 5), (at(2026, 12, 24, 5, 27), 5), (at(2026, 12, 24, 9, 1), 60)):
            self.assertEqual(uhr.wait_for(now, CFG, {}), want, now)

    def test_after_a_message_it_looks_again_soon(self):
        self.assertEqual(uhr.wait_for(at(2026, 12, 23, 20, 1), CFG, {}, True), 15)

    def test_reminder_and_changed_times_are_stops(self):
        ov = {"__plan": {"reminders": [{"id": "x", "date": "2026-12-24", "time": "03:20", "text": "a"}, {"id": "kaputt"}]}}
        self.assertEqual(uhr.wait_for(at(2026, 12, 24, 3, 0), CFG, ov), 15)
        cfg = ta.load_config({"__plan": {"settings": {"telegram": {"morning": {"time": "04:40"}}}}})
        self.assertEqual(uhr.wait_for(at(2026, 12, 24, 4, 5), cfg, {}), 30)

    def test_sync_is_due_about_hourly_and_only_by_day(self):
        now = at(2026, 12, 23, 10, 3)
        self.assertTrue(uhr.sync_due(now, at(2026, 12, 23, 9, 2)))
        self.assertFalse(uhr.sync_due(now, at(2026, 12, 23, 9, 31)))
        self.assertTrue(uhr.sync_due(now, None))
        self.assertFalse(uhr.sync_due(at(2026, 12, 24, 3, 0), at(2026, 12, 23, 21, 2)))
        self.assertTrue(uhr.sync_due(at(2027, 3, 28, 6, 5), at(2027, 3, 28, 1, 30)))


class OnlyOneClock(unittest.TestCase):
    now = datetime(2026, 12, 23, 9, 0, tzinfo=UTC)

    def test_safety_net_steps_back_for_any_living_clock(self):
        for status in ("waiting", "queued", "in_progress"):
            self.assertTrue(uhr.other_clock([run(5, status, 40, self.now), run(9, "in_progress", 0, self.now)], 9, "", self.now))
        self.assertFalse(uhr.other_clock([run(5, "completed", 40, self.now), run(9, "in_progress", 0, self.now)], 9, "", self.now))

    def test_successor_ignores_its_predecessor_and_unfinished_checks(self):
        runs = [run(5, "in_progress", 60, self.now), run(8, "in_progress", 0, self.now), run(9, "in_progress", 0, self.now)]
        self.assertFalse(uhr.other_clock(runs, 9, "5", self.now))
        self.assertTrue(uhr.other_clock(runs + [run(7, "waiting", 10, self.now)], 9, "5", self.now))

    def test_a_stuck_run_does_not_block_forever(self):
        self.assertFalse(uhr.other_clock([run(5, "waiting", 200, self.now)], 9, "", self.now))


class Tick(unittest.TestCase):
    def tick(self, now, runs=(), last=None, state=None, before="1", overrides=None):
        out, started = io.StringIO(), []
        env = {"GITHUB_RUN_ID": "9", "VORHER": before}
        with mock.patch.dict(os.environ, env), mock.patch.object(uhr, "clock_runs", lambda: list(runs)), \
                mock.patch.object(uhr, "last_sync_start", lambda: last), mock.patch.object(uhr, "start_sync", lambda: started.append(1)), \
                mock.patch.object(ta, "load_overrides", lambda: overrides or {}), mock.patch.object(ta, "load_state", lambda: state or {}), \
                contextlib.redirect_stdout(out):
            res = uhr.tick(now)
        self.assertIsNone(re.search(r"\d\d:\d\d", out.getvalue()), "keine Uhrzeiten im oeffentlichen Protokoll")
        return res, len(started)

    def test_message_due_starts_the_sync(self):
        self.assertEqual(self.tick(at(2026, 12, 24, 5, 31), last=at(2026, 12, 24, 5, 0)), (15, 1))

    def test_nothing_due(self):
        self.assertEqual(self.tick(at(2026, 12, 24, 6, 31), last=at(2026, 12, 24, 6, 1), state={"morning": "2026-12-24"}), (60, 0))

    def test_second_clock_stops(self):
        now = at(2026, 12, 24, 6, 31)
        self.assertEqual(self.tick(now, runs=[run(3, "waiting", 5, now.astimezone(UTC))], before=""), (None, 0))

    def test_github_down_keeps_the_clock_running(self):
        def boom():
            raise OSError
        with mock.patch.dict(os.environ, {"GITHUB_RUN_ID": "9", "VORHER": "1"}), mock.patch.object(uhr, "clock_runs", boom), \
                mock.patch.object(uhr, "last_sync_start", boom), mock.patch.object(uhr, "start_sync", boom), \
                mock.patch.object(ta, "load_overrides", boom), contextlib.redirect_stdout(io.StringIO()):
            self.assertIn(uhr.tick(at(2026, 12, 24, 5, 31)), uhr.WAITS)


class WholeWeek(unittest.TestCase):
    """Zeitraffer: jeder Lauf braucht 20 bis 100 Sekunden extra. Jede Nachricht muss kurz nach der eingestellten Zeit starten."""

    def simulate(self, start, days, seed):
        rnd, now, end = random.Random(seed), start.astimezone(UTC), (start + timedelta(days=days)).astimezone(UTC)
        state, last_sync, runs, sent, syncs = {}, None, 0, {}, []
        while now < end:
            runs += 1
            local = now.astimezone(B)
            due = ta.due_slots(CFG, local, state)
            if due or uhr.sync_due(local, last_sync):
                last_sync = local
                syncs.append(local)
                for s in due:                        # der Abgleich schickt am Ende die Nachricht
                    state[s] = local.date().isoformat()
                    sent[(s, state[s])] = local
            now += timedelta(minutes=uhr.wait_for(local, CFG, {}, bool(due)), seconds=rnd.randint(20, 100))
        return runs, sent, syncs

    def test_week_including_both_clock_changes(self):
        for start in (at(2026, 12, 21, 0, 10), at(2027, 3, 25, 0, 10), at(2027, 10, 28, 0, 10)):
            for seed in range(25):
                runs, sent, syncs = self.simulate(start, 7, seed)
                self.assertLess(runs / 7, 42)
                for i in range(7):
                    day = start.date() + timedelta(days=i)
                    for slot in ("morning", "evening") + (("weekly",) if day.weekday() == 6 else ()):
                        t = sent.get((slot, day.isoformat()))
                        self.assertIsNotNone(t, (slot, day))
                        late = uhr.minutes_to(uhr._at(day, CFG[slot]["time"]), t)
                        self.assertTrue(0 <= late < 7.5, (slot, day, late))
                    times = [s for s in syncs if s.date() == day and s.hour in uhr.SYNC_HOURS]
                    self.assertGreaterEqual(len(times), 14, day)
                    self.assertTrue(all(uhr.minutes_to(a, b) <= 95 for a, b in zip(times, times[1:])), day)


if __name__ == "__main__":
    unittest.main()
