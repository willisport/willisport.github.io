"""Schichten und Schulungen automatisch in den TimeTree-Kalender "Laurisch Arbeit" eintragen.

Warum so vorsichtig: Der Kalender gehoert der Familie, und TimeTree hat keine offizielle Schnittstelle mehr.
  * Es wird nur angemeldet, wenn sich der Plan geaendert hat (Fingerabdruck) - nicht bei jedem Sync-Lauf.
  * Vorhandene Eintraege (auch von Hand angelegte) werden nie veraendert oder geloescht: es wird nur hinzugefuegt,
    was am selben Tag zur selben Startzeit noch fehlt.
  * Geloescht werden ausschliesslich Eintraege, die dieses Programm selbst angelegt hat (IDs im verschluesselten State)
    und die nicht mehr im Plan stehen - nur ab heute: was vorbei ist, bleibt im Kalender stehen.
  * Einmalige Nachtraege (auch fuer vergangene Tage) stehen im State unter "restore": [{date, start, end, title, note?}].
  * Scheitert die Anmeldung, laeuft der Rest weiter; ein neuer Versuch fruehestens nach 6 Stunden oder bei neuem Plan.

Zugangsdaten: TIMETREE_EMAIL / TIMETREE_PASSWORD (GitHub-Secrets). Ohne sie passiert nichts.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import crypto_utils

ROOT = Path(__file__).resolve().parent.parent
OVERRIDES_PATH = ROOT / "data" / "overrides.enc.json"
STATE_PATH = ROOT / "data" / "timetree-state.enc.json"
TZ = ZoneInfo("Europe/Berlin")
CALENDAR_ID = os.environ.get("TIMETREE_CALENDAR_ID", "1083213717")      # "Laurisch Arbeit"
LABEL_ID = 3                                                            # blau
HORIZON_DAYS = 120
LOGIC_VERSION = 5          # bei Aenderung der Regeln erhoehen: dann wird der Plan einmal neu abgeglichen
CANCEL_TITLE = re.compile(r"seminar|prüfung|pruefung|lernziel|schulung|webinar", re.I)
SHIFT_TITLE = re.compile(r"^Willi \((\d{2}:\d{2})-(\d{2}:\d{2})\)$")      # so heissen die Schicht-Eintraege (von uns angelegt)
NOTE = "Dienstplan (automatisch)"
PLACE = re.compile(r"\(([^()]{2,40})\)\s*$")      # anderer Arbeitsort steht in Klammern in der Bezeichnung: "Arbeit (Ort)" -> kommt in die Notiz
RETRY_AFTER_HOURS = 6


def _hm_ok(v) -> bool:
    try:
        datetime.strptime(str(v), "%H:%M")
        return True
    except ValueError:
        return False


def wanted_events(inputs: dict, today: datetime, horizon_days: int = HORIZON_DAYS) -> list[dict]:
    """Schichten (Titel "Willi (HH:MM-HH:MM)") und Schulungen aus den Plan-Eingaben, ab heute."""
    first = today.date().isoformat()
    last = (today.date() + timedelta(days=horizon_days)).isoformat()
    out = {}
    for d, shifts in (inputs.get("shifts") or {}).items():
        if not (first <= d <= last):
            continue
        for sh in shifts or []:
            if _hm_ok(sh.get("start")) and _hm_ok(sh.get("end")):
                place = PLACE.search(str(sh.get("label") or ""))
                out[f"{d}|{sh['start']}|shift"] = {"key": f"{d}|{sh['start']}", "date": d, "start": sh["start"], "end": sh["end"],
                                             "title": f"Willi ({sh['start']}-{sh['end']})", "kind": "shift", "note": f"{place[1]} · {NOTE}" if place else NOTE}
    for ev in inputs.get("events") or []:
        d = ev.get("date") or ""
        if ev.get("kind") != "schule" or not (first <= d <= last):
            continue
        if _hm_ok(ev.get("start")) and _hm_ok(ev.get("end")):
            out[f"{d}|{ev['start']}|schule"] = {"key": f"{d}|{ev['start']}", "date": d, "start": ev["start"], "end": ev["end"],
                                         "title": str(ev.get("title") or "Schulung")[:120], "kind": "schule"}
    return [out[k] for k in sorted(out)]


def fingerprint(wanted: list[dict]) -> str:
    raw = json.dumps([LOGIC_VERSION] + [[w["key"], w["end"], w["title"]] for w in wanted], ensure_ascii=False, sort_keys=True)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def to_ms(date_str: str, hhmm: str) -> int:
    dt = datetime.strptime(f"{date_str} {hhmm}", "%Y-%m-%d %H:%M").replace(tzinfo=TZ)
    return int(dt.timestamp() * 1000)


def _event_id(ev: dict):
    return ev.get("uuid") or ev.get("id")


def _event_key(ev: dict):
    """(Datum, Startzeit) in Berliner Zeit; ganztaegige Eintraege zaehlen nicht."""
    if ev.get("all_day") or not isinstance(ev.get("start_at"), (int, float)):
        return None
    dt = datetime.fromtimestamp(ev["start_at"] / 1000, TZ)
    return f"{dt.strftime('%Y-%m-%d')}|{dt.strftime('%H:%M')}"


def restore_events(state: dict) -> list[dict]:
    """Einmalige Nachtraege aus dem State, in derselben Form wie wanted_events."""
    return [{**r, "key": f"{r['date']}|{r['start']}", "kind": "shift"} for r in (state or {}).get("restore") or []
            if isinstance(r, dict) and r.get("date") and r.get("title") and _hm_ok(r.get("start")) and _hm_ok(r.get("end"))]


def plan_changes(wanted: list[dict], existing: list[dict], created: dict, today: str | None = None, last_date: str | None = None, cancel_keys=()) -> tuple[list[dict], list[str]]:
    """Was fehlt (anlegen) und was wir selbst angelegt haben, aber nicht mehr im Plan steht (loeschen).

    Als "von uns" gelten (1) Eintraege aus dem State und (2) Schicht-Eintraege im Format "Willi (HH:MM-HH:MM)"
    ab heute und nur bis zum letzten Tag, den der Plan kennt (so bleibt alles dahinter unangetastet).
    Alles andere (Familie, Termine von Hand, Schulungen) wird nie geloescht."""
    wanted_keys = {w["key"] for w in wanted}
    wanted_shifts = {(w["key"], w["title"]) for w in wanted if w["kind"] == "shift"}
    by_key = {}
    for e in existing:
        k = _event_key(e)
        if k:
            by_key.setdefault(k, []).append(str(e.get("title") or ""))

    def satisfied(w):
        titles = by_key.get(w["key"], [])
        if w["kind"] == "shift":                        # Schicht nur mit genau passender Zeit im Titel (auch das Ende)
            return w["title"] in titles
        return any(not SHIFT_TITLE.match(t) for t in titles)   # Schulung: irgendein Nicht-Schicht-Eintrag zur selben Zeit

    to_create = [w for w in wanted if not satisfied(w)]
    existing_ids = {str(_event_id(e)) for e in existing if _event_id(e)}
    # "wanted" beginnt heute: ein vergangener Tag fehlt dort immer und ist deshalb kein Grund zum Loeschen
    to_delete = [eid for eid, key in (created or {}).items() if key not in wanted_keys and eid in existing_ids and (not today or key >= today)]
    if today and last_date:
        for e in existing:
            key, eid = _event_key(e), _event_id(e)
            if not key or not eid or str(eid) in to_delete:
                continue
            title = str(e.get("title") or "")
            day = key.split("|")[0]
            if today <= day <= last_date and SHIFT_TITLE.match(title) and (key, title) not in wanted_shifts:
                to_delete.append(str(eid))
    if today:
        # Verschobene Schulung: gleicher Titel steht im Plan an einem anderen Termin -> alten Eintrag ab heute loeschen
        # (15.12.2026: Seminare/Pruefung vom Dezember auf Januar verschoben, die Dezember-Eintraege blieben sonst stehen).
        school_titles = {w["title"] for w in wanted if w["kind"] == "schule"}
        for e in existing:
            key, eid = _event_key(e), _event_id(e)
            if not key or not eid or str(eid) in to_delete or key in wanted_keys:
                continue
            title = str(e.get("title") or "")
            if key.split("|")[0] >= today and title in school_titles and not SHIFT_TITLE.match(title):
                to_delete.append(str(eid))
    # Ausdruecklich abgesagte Schulungstermine (__plan.timetreeCancel: ["YYYY-MM-DD|HH:MM", ...]) - nur Seminar/Pruefung/Schulung
    cancel = set(cancel_keys or ())
    for e in existing:
        key, eid = _event_key(e), _event_id(e)
        if key in cancel and eid and str(eid) not in to_delete and key not in wanted_keys and CANCEL_TITLE.search(str(e.get("title") or "")):
            to_delete.append(str(eid))
    return to_create, to_delete


# ---------------------------------------------------------------------- State (verschluesselt)

def load_state(dek: bytes) -> dict:
    if not (dek and STATE_PATH.exists()):
        return {}
    try:
        return crypto_utils.decrypt_json(dek, json.loads(STATE_PATH.read_text(encoding="utf-8")))
    except Exception:
        return {}


def save_state(dek: bytes, state: dict) -> None:
    new = json.dumps(state, ensure_ascii=False, sort_keys=True)
    if STATE_PATH.exists():
        try:
            if json.dumps(crypto_utils.decrypt_json(dek, json.loads(STATE_PATH.read_text(encoding="utf-8"))), ensure_ascii=False, sort_keys=True) == new:
                return
        except Exception:
            pass
    STATE_PATH.write_text(json.dumps(crypto_utils.encrypt_json_bytes(dek, new.encode("utf-8"), compress=False)), encoding="utf-8")


# ---------------------------------------------------------------------- Lauf

def run(env=None, now: datetime | None = None, inputs: dict | None = None, state: dict | None = None, api_factory=None, dry_run: bool = False) -> dict:
    """Gibt {"state": ..., "created": n, "deleted": n, "skipped": grund|None, "error": text|None} zurueck."""
    env = os.environ if env is None else env
    now = now or datetime.now(TZ).replace(tzinfo=None)
    state = dict(state or {})
    summary = {"state": state, "created": 0, "deleted": 0, "skipped": None, "error": None}
    email, password = env.get("TIMETREE_EMAIL"), env.get("TIMETREE_PASSWORD")
    if not email or not password:
        summary["skipped"] = "keine Zugangsdaten"
        return summary
    wanted = wanted_events(inputs or {}, now)
    cancel_keys = sorted(str(x) for x in ((inputs or {}).get("timetreeCancel") or []))
    fp = fingerprint(wanted) + ("|cancel:" + ",".join(cancel_keys) if cancel_keys else "") + ("|until:" + str((inputs or {}).get("rosterUntil")) if (inputs or {}).get("rosterUntil") else "")
    restore = restore_events(state)
    if fp == state.get("fingerprint") and not restore:
        summary["skipped"] = "Plan unveraendert"
        return summary
    if dry_run and state.get("dryFingerprint") == fp:
        summary["skipped"] = "Probelauf fuer diesen Plan schon gemacht"
        return summary
    if state.get("failedFingerprint") == fp and state.get("failedAt"):
        try:
            if now - datetime.fromisoformat(state["failedAt"]) < timedelta(hours=RETRY_AFTER_HOURS):
                summary["skipped"] = "letzter Versuch fehlgeschlagen, spaeterer neuer Versuch"
                return summary
        except ValueError:
            pass
    created = {eid: key for eid, key in (state.get("created") or {}).items() if key >= now.date().isoformat()}      # Vergangenes nicht mehr verfolgen
    if created and not (inputs or {}).get("shifts"):
        summary["skipped"] = "kein Dienstplan in den Eingaben - Kalender bleibt, wie er ist"
        return summary
    if not state.get("device"):
        state["device"] = uuid.uuid4().hex
    try:
        if api_factory is None:
            from timetree_api import TimeTreeApi
            api_factory = lambda: TimeTreeApi(None, email, password, device_uuid=state["device"])   # noqa: E731
        api = api_factory()
        existing = [e for e in api._get_events(CALENDAR_ID) or [] if not e.get("deactivated_at")]      # geloeschte Eintraege zaehlen nicht als vorhanden
        if created and not existing:                                 # unsere Eintraege muessten dabei sein: sonst wuerde alles doppelt angelegt
            raise RuntimeError("TimeTree lieferte einen leeren Kalender")
        last_date = max([d for d, sh in (inputs or {}).get("shifts", {}).items() if sh] or [None]) if (inputs or {}).get("shifts") else None
        roster_until = str((inputs or {}).get("rosterUntil") or "")      # Dienstplan reicht bis hier (auch wenn die letzten Tage frei sind)
        if roster_until and (last_date is None or roster_until > last_date):
            last_date = roster_until
        to_create, to_delete = plan_changes(wanted, existing, created, now.date().isoformat(), last_date, cancel_keys)
        there = {(_event_key(e), str(e.get("title") or "")) for e in existing}
        to_create += [r for r in restore if (r["key"], r["title"]) not in there and r not in to_create]
        summary["checked"] = len(wanted)
        summary["present"] = len(wanted) - sum(w in wanted for w in to_create)
        if dry_run:
            summary["created"], summary["deleted"] = len(to_create), len(to_delete)
            summary["skipped"] = "Probelauf"
            names = {str(_event_id(e)): f"{_event_key(e)} {e.get('title')}" for e in existing}
            summary["plan"] = {"create": [w["key"] + " " + w["title"] for w in to_create], "delete": [names.get(str(d), str(d)) for d in to_delete]}
            state["dryFingerprint"] = fp                       # damit nicht bei jedem Sync-Lauf erneut angemeldet wird
            state["dryAt"] = now.isoformat(timespec="seconds")
            summary["state"] = state
            return summary
        for w in to_create:
            resp = api._create_event(CALENDAR_ID, {
                "title": w["title"], "all_day": False,
                "start_at": to_ms(w["date"], w["start"]), "end_at": to_ms(w["date"], w["end"]),
                "start_timezone": "Europe/Berlin", "end_timezone": "Europe/Berlin",
                "label_id": LABEL_ID, "note": w.get("note") or NOTE,
            })
            ev = (resp or {}).get("event", resp) if isinstance(resp, dict) else {}
            eid = _event_id(ev) if isinstance(ev, dict) else None
            if eid and w["key"] >= now.date().isoformat():
                created[str(eid)] = w["key"]
            summary["created"] += 1
        for eid in to_delete:
            api._delete_event(CALENDAR_ID, eid)
            created.pop(eid, None)
            summary["deleted"] += 1
        state.update({"fingerprint": fp, "created": created, "lastRun": now.isoformat(timespec="seconds")})
        state.pop("restore", None)
        state.pop("failedAt", None)
        state.pop("failedFingerprint", None)
    except Exception as e:                                           # Anmeldung/Netz/Schnittstelle: nie den Sync kippen
        summary["error"] = f"{type(e).__name__}: {e}"[:300]
        state["failedAt"] = now.isoformat(timespec="seconds")
        state["failedFingerprint"] = fp
        state["created"] = created
    summary["state"] = state
    return summary


def main() -> int:
    dek_b64 = os.environ.get("DATA_ENCRYPTION_KEY")
    if not dek_b64 or not OVERRIDES_PATH.exists():
        print("TimeTree: keine Daten/kein Schluessel - uebersprungen")
        return 0
    dek = crypto_utils.unb64(dek_b64)
    try:
        inputs = (crypto_utils.decrypt_json(dek, json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))) or {}).get("__plan") or {}
    except Exception as e:
        print(f"TimeTree: Overrides nicht lesbar ({e}) - uebersprungen")
        return 0
    dry = "--dry" in sys.argv or os.environ.get("TIMETREE_DRY") == "1"
    result = run(inputs=inputs, state=load_state(dek), dry_run=dry)
    if result["error"]:
        print(f"TimeTree: Fehler, neuer Versuch spaeter: {result['error']}")
    elif result["skipped"] and result["skipped"] != "Probelauf":
        print(f"TimeTree: uebersprungen ({result['skipped']})")
    else:
        print(f"TimeTree: {result.get('checked', 0)} Schichten/Schulungen geprueft, {result.get('present', 0)} waren schon da, "
              f"{result['created']} angelegt, {result['deleted']} entfernt" + (f" · {result.get('plan')}" if result.get("plan") else ""))
    save_state(dek, result["state"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
