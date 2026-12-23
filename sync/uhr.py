"""Uhr: Abgleich und Telegram-Nachrichten laufen puenktlich (Aufruf aus .github/workflows/uhr.yml).

GitHub startet Zeitplaene (`schedule`) in diesem Repo nur alle 3 bis 8 Stunden: Vom 11. bis 23.12.2026 kam die Morgen-Nachricht
an einem von 13 Tagen an. Die Wartezeit einer Umgebung (`environment: warte-60`) laeuft dagegen puenktlich ab, und solange
gewartet wird, ist kein Rechner belegt. Jeder Lauf der Uhr
  1. startet den Abgleich (sync.yml), wenn etwas faellig ist. Der schickt zum Schluss auch die faelligen Telegram-Nachrichten.
  2. rechnet aus, wie lange er bis zum naechsten Termin warten darf: hoechstens eine Stunde, damit neue Uhrzeiten von der
     Seite bald gelten, und nie so lange, dass er einen Termin verpasst.
  3. startet nach dem Warten seinen Nachfolger.
Der Zeitplan in uhr.yml ist nur das Sicherheitsnetz: Er stellt die Uhr neu, falls sie stehen geblieben ist.
Das Repo ist oeffentlich: Im Protokoll stehen nie eingestellte Uhrzeiten oder Texte.
"""
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import telegram_agenda as ta

WAITS = (60, 30, 15, 5)          # Minuten; zu jeder Zahl gehoert die Umgebung "warte-<Zahl>" (docs/AUFBAU.md, "Die Uhr")
SYNC_HOURS = range(6, 23)        # in diesen Stunden (Berlin) wird abgeglichen, auch wenn die Seite nicht offen ist
SYNC_AGE_MIN = 50                # so alt darf der letzte Abgleich dann hoechstens sein (die Uhr sieht stuendlich nach)
RETRY_MIN = 15                   # war gerade eine Nachricht faellig, wird bald nachgesehen, ob sie wirklich draussen ist
STUCK_H = 3                      # ein so alter Lauf der Uhr haengt fest und zaehlt nicht mehr
API = "https://api.github.com/repos/"


def _at(day, hhmm):
    h, m = (int(x) for x in str(hhmm).split(":"))
    return datetime(day.year, day.month, day.day, h, m, tzinfo=ta.BERLIN)


def stops(now, cfg, overrides):
    """Alle Termine von heute bis uebermorgen: Telegram-Zeiten und einmalige Erinnerungen."""
    out = []
    for i in range(3):
        day = now.date() + timedelta(days=i)
        for slot in ("morning", "evening", "weekly"):
            c = cfg[slot]
            if c.get("on") and (slot != "weekly" or day.weekday() == c["day"]):
                out.append(_at(day, c["time"]))
    for r in ((overrides.get("__plan") or {}).get("reminders") or []):
        try:
            out.append(_at(datetime.fromisoformat(r["date"]), r.get("time") or "08:00"))
        except Exception:
            continue
    return out


def minutes_to(now, when):
    return (when.timestamp() - now.timestamp()) / 60      # ueber Sekunden seit 1970: stimmt auch bei der Zeitumstellung


def wait_for(now, cfg, overrides, message_due=False):
    """Groesste erlaubte Wartezeit, die nicht ueber den naechsten Termin hinausgeht (Restminuten: die kleinste)."""
    left = min((m for m in (minutes_to(now, s) for s in stops(now, cfg, overrides)) if m > 0), default=WAITS[0])
    if message_due:
        left = min(left, RETRY_MIN)
    return next((w for w in WAITS if w <= left), WAITS[-1])


def sync_due(now, last_sync):
    """Tagsueber etwa stuendlich (last_sync: Startzeit des letzten Laufs, egal wer ihn gestartet hat, oder None)."""
    return now.hour in SYNC_HOURS and (last_sync is None or minutes_to(last_sync, now) >= SYNC_AGE_MIN)


# --- GitHub -----------------------------------------------------------------

def _api(method, path, **kw):
    import requests
    r = requests.request(method, API + os.environ["GITHUB_REPOSITORY"] + path, timeout=20, headers={
        "Authorization": "Bearer " + os.environ["GITHUB_TOKEN"], "Accept": "application/vnd.github+json"}, **kw)
    r.raise_for_status()
    return r.json() if r.content else None


def _time(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def other_clock(runs, me, before, now):
    """Geht schon eine andere Uhr? Ein Nachfolger (`before` = Lauf davor) weicht nur einer Uhr, die bereits wartet:
    Sonst koennten zwei Laeufe, die sich gegenseitig sehen, beide aufhoeren."""
    alive = [r for r in runs if r["status"] != "completed" and str(r["id"]) not in (str(me), str(before))
             and now - _time(r["created_at"]) < timedelta(hours=STUCK_H)]
    return any(r["status"] == "waiting" for r in alive) if before else bool(alive)


def clock_runs():
    return _api("GET", f"/actions/workflows/uhr.yml/runs?per_page=30&cb={int(time.time())}")["workflow_runs"]


def last_sync_start():
    runs = _api("GET", f"/actions/workflows/sync.yml/runs?per_page=1&cb={int(time.time())}")["workflow_runs"]
    return _time(runs[0]["created_at"]) if runs else None


def start_sync():
    _api("POST", "/actions/workflows/sync.yml/dispatches", json={"ref": "main"})


def _try(fn, fallback, what):
    try:
        return fn()
    except Exception as e:      # die Uhr geht weiter, auch wenn GitHub gerade streikt
        print(f"Uhr: {what} ging nicht ({type(e).__name__})")
        return fallback


def tick(now=None):
    """Ein Schritt der Uhr. Liefert die Wartezeit in Minuten, oder None, wenn schon eine andere Uhr geht."""
    now = now or datetime.now(ta.BERLIN)
    me, before = os.environ.get("GITHUB_RUN_ID", "0"), os.environ.get("VORHER", "").strip()
    if other_clock(_try(clock_runs, [], "Nachsehen"), me, before, now.astimezone(timezone.utc)):
        print("Uhr: Es geht schon eine.")
        return None
    overrides = _try(ta.load_overrides, {}, "Einstellungen lesen") or {}
    cfg = ta.load_config(overrides)
    state = ta.load_state()
    message_due = bool(ta.due_slots(cfg, now, state) or ta.due_reminders(overrides, now, state))
    if message_due or sync_due(now, _try(last_sync_start, now, "Nachsehen beim Abgleich")):
        _try(start_sync, None, "Abgleich starten")
        print("Uhr: Abgleich gestartet.")
    return wait_for(now, cfg, overrides, message_due)


def main():
    minutes = _try(tick, RETRY_MIN, "Rechnen")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"minuten={minutes or ''}\nseit={int(time.time())}\n")


if __name__ == "__main__":
    sys.exit(main())
