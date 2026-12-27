"""Einzelne private Termine in Willis eigenen TimeTree-Kalender eintragen (nicht in den Familienkalender).

Das Repo ist oeffentlich: Die Termine stehen verschluesselt in data/timetree-termin.enc.json,
im Protokoll stehen nur Zahlen. Schon vorhandene Termine werden nicht doppelt angelegt, geloescht wird nie etwas.
"""
import json
import logging
import os
import sys

import crypto_utils
from timetree_api import TimeTreeApi
from timetree_sync import LABEL_ID, ROOT, _event_key, load_state, to_ms

logging.disable(logging.CRITICAL)      # Fehlertexte der Schnittstelle koennten Privates enthalten


def find(api, cal, t):
    return [e for e in api._get_events(cal) or [] if not e.get("deactivated_at")
            and _event_key(e) == f"{t['date']}|{t['start']}" and e.get("title") == t["title"]]


def main():
    dek = crypto_utils.unb64(os.environ["DATA_ENCRYPTION_KEY"])
    req = crypto_utils.decrypt_json(dek, json.loads((ROOT / "data" / "timetree-termin.enc.json").read_text(encoding="utf-8")))
    api = TimeTreeApi(None, os.environ["TIMETREE_EMAIL"], os.environ["TIMETREE_PASSWORD"], device_uuid=load_state(dek).get("device"))
    cal = req["calendar"]
    raw = [c for c in api._request("GET", "/calendars?since=0").get("calendars", []) if str(c.get("id")) == str(cal) and not c.get("deactivated_at")]
    if not raw or raw[0].get("name") != req["name"]:
        print("Kalender nicht gefunden oder anderer Name - nichts eingetragen")
        return 1
    users = [u for u in raw[0].get("calendar_users") or [] if not u.get("deactivated_at")]
    ids = [u["user_id"] for u in users if u.get("user_id")]
    print(f"Kalender gefunden, Mitglieder laut Schnittstelle: {len(users) or 'unbekannt'}")
    if len(users) > 2:
        print("Mehr als zwei Mitglieder - nichts eingetragen")
        return 1
    ok = True
    for t in req["events"]:
        new = not find(api, cal, t)
        if new:
            data = {"title": t["title"], "all_day": False, "start_at": to_ms(t["date"], t["start"]), "end_at": to_ms(t["date"], t["end"]),
                    "start_timezone": "Europe/Berlin", "end_timezone": "Europe/Berlin", "label_id": LABEL_ID,
                    "note": t.get("note", ""), "alerts": t.get("alerts", [])}
            if ids:
                data["attendees"] = ids
            api._create_event(cal, data)
        hits = find(api, cal, t)          # neu aus TimeTree gelesen
        good = len(hits) == 1 and hits[0].get("end_at") == to_ms(t["date"], t["end"])
        ok = ok and good
        print(f"{'angelegt' if new else 'war schon da'}; nachgelesen: {len(hits)}x, Zeiten richtig: {good}, "
              f"Erinnerungen: {len(hits[0].get('alerts') or []) if hits else 0}, Teilnehmer: {len(hits[0].get('attendees') or []) if hits else 0}")
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"Fehler: {type(e).__name__} {str(e)[:13] if str(e).startswith('API Error') else ''}")
        sys.exit(1)
