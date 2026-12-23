"""
Baut data/training-data.enc.json und data/plan.enc.json aus Garmin, Gewicht und den Plan-Eingaben der Website.

Aufruf:
    python sync.py

Laeuft in GitHub Actions (sync.yml). Faellt eine Quelle aus (auch Garmin ganz),
wird der Plan trotzdem mit den neuen Eingaben gerechnet und fuer die Messwerte
gilt der letzte gute Stand (data/garmin-cache.enc.json). Nur wenn sich die
Eingaben selbst nicht lesen lassen, bricht der Lauf ab und schreibt nichts.
"""

import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

ROOT = Path(__file__).parent.parent
load_dotenv(Path(__file__).parent / ".env")

import garmin_source
import renpho_source
import health_bridge_source
import crypto_utils
import planner
import calendar_source
import plan_match
from plan_match import EXTRA, activities_on_date, count_pflicht, is_extra, is_sick, match_day, place_units, planned_detail, sick_ranges
from common import WEEKDAYS_DE, map_garmin_type, weekday_de, monday_of, iso_date, fmt_short, month_name_de

PLAN_PATH = ROOT / "data" / "plan-template.json"
OUTPUT_PATH = ROOT / "data" / "training-data.json"
ENCRYPTED_OUTPUT_PATH = ROOT / "data" / "training-data.enc.json"
OVERRIDES_PATH = ROOT / "data" / "overrides.enc.json"
PLAN_OUT_PATH = ROOT / "data" / "plan.enc.json"
GARMIN_WORKOUTS_STATE = ROOT / "data" / "garmin-workouts.enc.json"

LOCAL_TZ = ZoneInfo("Europe/Berlin")  # GitHub-Actions-Runner laufen in UTC - ohne das
# faellt "heute" naeher an Mitternacht (v.a. 22-24 Uhr deutscher Zeit) faelschlich noch
# auf gestern, weil UTC dann noch den Vortag zeigt.
WINDOW_WEEKS = 9  # 8 Wochen Performance-Verlauf + aktuelle Woche
MACRO_GOAL_DATE = datetime(2027, 9, 30)  # Plan laeuft bis September 2027 (Wettkampf im August + Erholung danach)
GITHUB_REPO_FULL = "willisport/willisport.github.io"
NEXT_WEEK_PATTERN = re.compile(r"n[aä]chste[nrm]?\s*woche", re.IGNORECASE)


def cleanup_stale_requests(this_monday: datetime) -> None:
    """Schliesst automatisch alte offene 'anfrage'-Issues aus vergangenen Wochen.
    Erwaehnt eine Anfrage "naechste Woche", bekommt sie eine Gnadenwoche (bleibt
    offen, bis diese naechste Woche selbst zur aktuellen wird) und wird erst danach
    mit aufgeraeumt - so verschwindet z. B. "naechste Woche Dienstag laufen?" nicht,
    bevor diese Woche ueberhaupt angefangen hat."""
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        return
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "User-Agent": "willis-dashboard-sync",
    }
    # this_monday traegt noch die aktuelle Uhrzeit von datetime.now() in sich - auf
    # Mitternacht kappen, sonst wirkt ein Issue von heute frueh faelschlich "aelter"
    # als der Vergleichswert und wird sofort zugemacht (realer Vorfall, siehe git log).
    monday_date = datetime(this_monday.year, this_monday.month, this_monday.day)

    list_url = f"https://api.github.com/repos/{GITHUB_REPO_FULL}/issues?labels=anfrage&state=open&per_page=100"
    try:
        with urllib.request.urlopen(urllib.request.Request(list_url, headers=headers), timeout=15) as resp:
            issues = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print(f"  [warn] Anfragen-Aufraeumen: Issues konnten nicht geladen werden: {e}")
        return

    for issue in issues:
        created_at = issue.get("created_at")
        if not created_at:
            continue
        created_date = datetime.strptime(created_at[:10], "%Y-%m-%d")
        if created_date >= monday_date:
            continue  # gehoert zur aktuellen Woche, nicht anfassen

        text = f"{issue.get('title', '')} {issue.get('body', '') or ''}"
        created_last_week = created_date >= monday_date - timedelta(days=7)
        if created_last_week and NEXT_WEEK_PATTERN.search(text):
            continue  # Gnadenwoche

        number = issue.get("number")
        close_url = f"https://api.github.com/repos/{GITHUB_REPO_FULL}/issues/{number}"
        try:
            close_req = urllib.request.Request(
                close_url, method="PATCH", headers=headers,
                data=json.dumps({"state": "closed"}).encode("utf-8"),
            )
            urllib.request.urlopen(close_req, timeout=15)
            print(f"  Anfrage #{number} automatisch geschlossen (alte Woche)")
        except Exception as e:
            print(f"  [warn] Anfrage #{number} konnte nicht geschlossen werden: {e}")


def load_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path: Path, data: dict):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def week_type_and_label(plan: dict, monday: datetime):
    meta = (plan.get("weekOverrides", {}).get(iso_date(monday)) or {}).get("meta")
    if meta:
        return meta["weekType"], meta["label"]
    rotation = plan["rotation"]
    cycle_start = datetime.strptime(rotation["cycleStartMonday"], "%Y-%m-%d")
    pattern = rotation["pattern"]
    weeks_since = (monday - cycle_start).days // 7
    idx = weeks_since % len(pattern)
    week_type = pattern[idx]
    if week_type == "aufbau":
        aufbau_count = pattern.count("aufbau")
        label = f"Woche {idx + 1} von {aufbau_count} · Aufbau"
    else:
        label = "Recovery-Woche"
    return week_type, label


def parse_pace_to_sec(pace_str: str) -> float:
    m, s = pace_str.split(":")
    return int(m) * 60 + int(s)


def estimate_week_hours(plan: dict, week_type: str):
    """Grobe Stunden-Schaetzung je Sportart aus den km-Zielen (fuer das
    Wochenplan-Balkendiagramm) - Kraft/EMOM/Core-Zeit ist im Wochenmuster
    ohnehin fix, unabhaengig vom Aufbau/Recovery-Typ."""
    targets = plan["targetsByType"][week_type]
    profile = plan["profile"]
    zone2_avg_sec = (parse_pace_to_sec(profile["zone2PaceFastMinKm"]) + parse_pace_to_sec(profile["zone2PaceSlowMinKm"])) / 2
    run_hours = targets["runVolumeKm"] * zone2_avg_sec / 3600
    bike_avg_kmh = (profile["bikeAvgSpeedLowKmh"] + profile["bikeAvgSpeedHighKmh"]) / 2
    bike_hours = targets["bikeVolumeKm"] / bike_avg_kmh if bike_avg_kmh > 0 else 0
    strength_min = sum(
        u.get("plannedDurationMin", 0)
        for day in plan["weekPattern"]
        for u in day["units"]
        if u["type"] in ("kraft", "emom", "core")
    )
    return round(run_hours, 1), round(bike_hours, 1), round(strength_min / 60, 1)


def plan_days(plan: dict, wk_monday: datetime) -> list:
    """Die 7 geplanten Tage einer Woche. Der Planer liefert fallbackNote nur, wenn sie zum Tag passt - der Hinweis der
    alten Wochenvorlage darf dann nicht stehenbleiben."""
    day_overrides = (plan.get("weekOverrides", {}).get(iso_date(wk_monday)) or {}).get("days") or {}
    out = []
    for pd in plan["weekPattern"]:
        own = day_overrides.get(pd["weekday"])
        out.append({**pd, "fallbackNote": None, **own, "weekday": pd["weekday"]} if own else pd)
    return out


def build_week_days(plan: dict, wk_monday: datetime, activities: list, today: datetime, steps_by_date: dict, moves: dict = None,
                    known: str = None) -> list:
    return build_days(plan_days(plan, wk_monday), iso_date(wk_monday), activities, today, steps_by_date, moves, known)


def build_upcoming_plan(
    plan: dict, this_monday: datetime, activities: list, today: datetime, steps_by_date: dict,
    weeks_ahead: int = 6, detail_weeks: int = 8, moves: dict = None, known: str = None,
) -> list:
    """detail_weeks: fuer die ersten paar Wochen wird zusaetzlich die volle
    Tag-fuer-Tag-Aufschluesselung mitgeliefert (Vorschau zum Vorausplanen im
    Frontend) - weiter in der Zukunft waere das nur unnoetig viel Datenvolumen
    fuer eine ohnehin repetitive, noch nicht relevante Wochenstruktur."""
    week_overrides = plan.get("weekOverrides", {})
    out = []
    for i in range(weeks_ahead):
        wk_monday = this_monday + timedelta(weeks=i)
        week_type, week_label = week_type_and_label(plan, wk_monday)
        override = week_overrides.get(iso_date(wk_monday))
        hours = ((override or {}).get("meta") or {}).get("hours")
        if hours:
            run_h, bike_h, strength_h = hours["run"], hours["bike"], hours["strength"]
        else:
            run_h, bike_h, strength_h = estimate_week_hours(plan, week_type)
        out.append({
            "label": fmt_short(iso_date(wk_monday)),
            "weekType": week_type,
            "phaseLabel": week_label,
            "isCurrent": i == 0,
            "runHours": run_h,
            "bikeHours": bike_h,
            "strengthHours": strength_h,
            **({"note": override["note"]} if override and override.get("note") else {}),
            **({"days": build_week_days(plan, wk_monday, activities, today, steps_by_date, moves, known)} if i < detail_weeks else {}),
        })
    return out


def fmt_dist(km: float) -> str:
    return f"{km:.1f}".rstrip("0").rstrip(".") + " km"


def actual_text(acts: list) -> str:
    """"6.2 km · 42 min · Ø 141 bpm" aus einer oder mehreren Aktivitaeten derselben Einheit."""
    km, mins = sum(a.get("distanceKm") or 0 for a in acts), sum(a.get("durationMin") or 0 for a in acts)
    hr = [(a["avgHr"], a.get("durationMin") or 1) for a in acts if a.get("avgHr")]
    parts = [fmt_dist(km)] if km else []
    if mins:
        parts.append(f"{round(mins)} min")
    if hr:
        parts.append(f"Ø {round(sum(h * d for h, d in hr) / sum(d for _, d in hr))} bpm")
    return " · ".join(parts)


def extra_unit(a: dict):
    """Aktivitaet, die zu keiner geplanten Einheit passt (z. B. spontaner Lauf statt Rad), als erledigte Zusatzeinheit - oder None."""
    if (a.get("durationMin") or 0) < 10 or (a.get("type") == "lauf" and (a.get("distanceKm") or 0) < 1.0):
        return None
    if a.get("kind") == "ergo":
        name, typ = "Rudern", "core"                      # kein "rad": Rudern sind keine Rad-Kilometer
    elif a.get("type") in ("lauf", "rad", "kraft", "core"):
        typ = a["type"]
        name = {"lauf": "Lauf", "rad": "Rad", "kraft": "Krafttraining", "core": "Cardio/Mobility"}[typ]
    else:
        return None                                       # Gehen, Treppe und anderes: keine eigene Einheit
    return {
        "name": name + EXTRA, "type": typ, "tag": "extra", "status": "done",
        "detail": f"{actual_text([a])} · nicht im Plan, von Garmin erkannt",
        "why": "Hast du zusätzlich oder statt einer geplanten Einheit gemacht; zählt für die Wochensumme.",
    }


UNIT_FIELDS = ("keySession", "plannedDurationMin", "plannedKm", "planLabel", "title", "why", "setsNote", "exercises")


def build_days(days: list, monday: str, activities: list, today: datetime, steps_by_date: dict, moves: dict = None, known: str = None) -> list:
    """Geplante Tage einer Woche mit Status aus Garmin. Jede Einheit bleibt an ihrem Heimattag stehen (das Verschieben
    macht die Seite); verglichen und als "ausgefallen" gewertet wird sie aber an dem Tag, auf den sie verschoben ist. known: Tag, bis zu dem Garmin Daten geliefert hat
    (sonst heute) - was danach nicht erkannt wurde, bleibt offen statt "ausgefallen"."""
    today_str = iso_date(today)
    done, extras = {}, {}
    entries = place_units(days, monday, moves)
    for day in {e["date"] for e in entries} | {plan_match.add_days(monday, i) for i in range(7)}:
        todo = [e for e in entries if e["date"] == day]
        found, rest = match_day([e["unit"] for e in todo], activities_on_date(activities, day))
        for i, acts in found.items():
            done[(todo[i]["home"], todo[i]["pos"])] = acts
        if day <= today_str:
            extras[day] = [x for x in map(extra_unit, rest) if x]

    results = {}
    for e in entries:
        pu, acts = e["unit"], done.get((e["home"], e["pos"]))
        detail = pu.get("detail", "")
        if acts and pu["type"] in ("lauf", "rad") and sum(a.get("distanceKm") or 0 for a in acts):
            # die tatsaechliche Strecke zeigen statt der geplanten - sonst steht nach einem spontanen Halbmarathon weiter "12 km" da
            detail = f"{actual_text(acts)} (geplant: {detail})"
        status = "done" if acts is not None else "skipped" if e["date"] < (known or today_str) else "planned"
        results.setdefault(e["home"], []).append({
            "name": pu["name"], "type": pu["type"], "tag": pu["tag"], "status": status, "detail": detail,
            **{k: pu[k] for k in UNIT_FIELDS if pu.get(k)},
        })

    out = []
    for d in days:
        iso = plan_match.add_days(monday, WEEKDAYS_DE.index(d["weekday"]))
        row = {"date": iso, "weekday": d["weekday"], "focus": d["focus"], "units": results.get(d["weekday"], []) + extras.get(iso, [])}
        for k in ("fallbackNote", "depart", "travelMin"):
            if d.get(k):
                row[k] = d[k]
        steps = steps_by_date.get(iso)
        if steps:
            row["steps"], row["stepGoal"] = steps.get("steps"), steps.get("stepGoal")
        out.append(row)
    return out


def build_day(plan_day: dict, date: datetime, activities: list, today: datetime, steps_by_date: dict) -> dict:
    """Ein einzelner Tag (ohne Verschiebungen)."""
    plan_day = {**plan_day, "weekday": weekday_de(date)}
    return build_days([plan_day], iso_date(monday_of(date)), activities, today, steps_by_date)[0]


def keep_past_days(generated: dict, stored_weeks: dict, today_iso: str, sick: list) -> None:
    """Vergangene Tage behalten den Plan, der damals galt (aus dem zuletzt gespeicherten plan.enc.json).

    Sonst schreibt jeder Sync die Vergangenheit mit den heutigen Einstellungen neu: Einheiten verschwinden, sobald ihr Tag
    vorbei ist, Haken haengen in der Luft und die Quote einer alten Woche aendert sich noch Wochen spaeter."""
    for monday, week in generated.items():
        old_days = ((stored_weeks or {}).get(monday) or {}).get("days") or {}
        for i, wd in enumerate(WEEKDAYS_DE):
            iso, old = plan_match.add_days(monday, i), old_days.get(wd)
            if iso >= today_iso or not old or "units" not in old:
                continue
            if is_sick(sick, iso) and "Krank" not in str(old.get("focus") or ""):
                continue                                  # nachtraeglich krank gemeldet: der neue Plan zeigt die Pause
            fresh = {u["name"]: u for u in reversed((week["days"].get(wd) or {}).get("units") or [])}
            units = []
            for u in old["units"]:
                if is_extra(u):
                    continue                              # erkennt der Abgleich mit Garmin gleich wieder
                own = {k: v for k, v in u.items() if k != "status"}
                units.append({**{k: v for k, v in fresh.get(u["name"], {}).items() if k in ("matchHint", "exercises", "title", "plannedKm", "setsNote")},
                              **own, "detail": planned_detail(u), **({"ownList": True} if u.get("exercises") else {})})
            week["days"][wd] = {**(week["days"].get(wd) or {}), "fallbackNote": old.get("fallbackNote"), "focus": old.get("focus") or "", "units": units}


def hr_weighted_share(acts: list, low: float, high: float) -> float:
    total, in_zone = 0.0, 0.0
    for a in acts:
        if a["type"] not in ("lauf", "rad") or not a.get("avgHr"):
            continue
        dur = a.get("durationMin") or 0
        total += dur
        if low <= a["avgHr"] <= high:
            in_zone += dur
    return round((in_zone / total) * 100, 0) if total > 0 else 0


def hr_hard_share(acts: list, high: float) -> float:
    total, hard = 0.0, 0.0
    for a in acts:
        if a["type"] not in ("lauf", "rad") or not a.get("avgHr"):
            continue
        dur = a.get("durationMin") or 0
        total += dur
        if a["avgHr"] > high + 5:
            hard += dur
    return round((hard / total) * 100, 0) if total > 0 else 0


def weight_on_or_before(weights: list, date_str: str, fallback=None):
    candidates = [w for w in weights if w["date"] <= date_str]
    return candidates[-1]["weightKg"] if candidates else fallback


def value_on_or_before(series: list, date_str: str, fallback=None):
    """series: [{date, value}] - liefert den letzten Wert an/vor date_str."""
    candidates = [e for e in series if e["date"] <= date_str]
    return candidates[-1]["value"] if candidates else fallback


def detect_overload(trend: list):
    """Einfache Regel-Erkennung: schlaegt an, wenn mindestens zwei von drei
    Warnsignalen (schlechter Schlaf, unausgeglichenes HRV, erhoehter
    Ruhepuls) an mehreren der letzten Tage gleichzeitig auftreten - soll
    bewusst nicht bei jeder einzelnen schlechten Nacht schon anschlagen."""
    recent = [r for r in trend[-3:] if r]
    if len(recent) < 2:
        return None

    poor_sleep_days = sum(1 for r in recent if r.get("sleepScore") is not None and r["sleepScore"] < 55)
    unbalanced_hrv_days = sum(1 for r in recent if r.get("hrvStatus") in ("UNBALANCED", "LOW"))

    rhr_values = [r["restingHr"] for r in trend if r.get("restingHr") is not None]
    rhr_elevated = False
    if len(rhr_values) >= 4:
        baseline = sum(rhr_values[:-2]) / len(rhr_values[:-2])
        recent_avg = sum(rhr_values[-2:]) / 2
        rhr_elevated = recent_avg > baseline + 3

    reasons = []
    if poor_sleep_days >= 2:
        reasons.append(f"Schlaf-Score an {poor_sleep_days} der letzten {len(recent)} Tage niedrig")
    if unbalanced_hrv_days >= 2:
        reasons.append("HRV mehrere Tage unausgeglichen")
    if rhr_elevated:
        reasons.append("Ruhepuls zuletzt erhöht")

    if len(reasons) >= 2:
        return {"reasons": reasons}
    return None


def load_trend_note(load_vs_avg_pct: int):
    """Kurzer Hinweis, wenn die Wochenbelastung deutlich schneller steigt als der
    4-Wochen-Schnitt - haeufigste Ursache fuer Ueberlastungsverletzungen ist ein
    zu schneller Umfangssprung, nicht der absolute Umfang."""
    if load_vs_avg_pct >= 100:
        return {"level": "high", "text": f"Belastung {load_vs_avg_pct}% über dem 4-Wochen-Schnitt – großer Sprung, lieber im Auge behalten und bei Bedarf einen Gang runterschalten."}
    if load_vs_avg_pct >= 50:
        return {"level": "medium", "text": f"Belastung {load_vs_avg_pct}% über dem 4-Wochen-Schnitt – Umfang steigt zügig, auf Beine/Erholung achten."}
    return None


def weight_avg_in_week(weights: list, monday_str: str, sunday_str: str, fallback=None):
    vals = [w["weightKg"] for w in weights if monday_str <= w["date"] <= sunday_str]
    return round(sum(vals) / len(vals), 1) if vals else fallback


def merge_weight_lists(*lists) -> list:
    """Mehrere Gewichtslisten ([{date, weightKg}]) zusammenfuehren: ein Wert pro Tag,
    spaetere Listen gewinnen, Ergebnis nach Datum aufsteigend."""
    by_day = {}
    for lst in lists:
        for w in lst or []:
            if w.get("date") and w.get("weightKg"):
                by_day[w["date"]] = {"date": w["date"], "weightKg": w["weightKg"]}
    return [by_day[d] for d in sorted(by_day)]


def manual_body_weights(plan_inputs: dict) -> list:
    """Von Hand eingetragene Gewichte ({"YYYY-MM-DD": kg}) als [{date, weightKg}] (nur plausible Werte)."""
    out = []
    for d, kg in ((plan_inputs or {}).get("bodyWeights") or {}).items():
        try:
            kg = round(float(str(kg).replace(",", ".")), 1)
        except (TypeError, ValueError):
            continue
        if isinstance(d, str) and len(d) == 10 and 30 <= kg <= 250:
            out.append({"date": d, "weightKg": kg})
    return sorted(out, key=lambda w: w["date"])


class InputsUnreadable(RuntimeError):
    """Die Eingaben der Website sind da, lassen sich aber nicht lesen."""


def load_overrides(dek: bytes) -> tuple:
    """(Eingaben der Website, Kennung ihrer Datei) oder ({}, None), wenn es sie nicht gibt.
    Unlesbar trotz Schluessel = Abbruch: mit leeren Eingaben wuerde der ganze Plan ueberschrieben."""
    if not (dek and OVERRIDES_PATH.exists()):
        return {}, None
    try:
        enc = load_json(OVERRIDES_PATH)
        overrides = crypto_utils.decrypt_json(dek, enc)
        if not isinstance(overrides, dict):
            raise ValueError("kein Objekt")
    except Exception as e:
        raise InputsUnreadable(f"overrides.enc.json nicht lesbar ({type(e).__name__})") from e
    return overrides, enc.get("iv")


def plan_inputs_of(overrides: dict) -> dict:
    """Plan-Eingaben (Dienstplan, Termine, Krankheit, Fortschritt, Uebungen) fuer den Planer."""
    return {**(overrides.get("__plan") or {}), "deload": overrides.get("__deload") or {}}


def load_encrypted(path: Path, dek: bytes) -> dict:
    """Entschluesselte Datei oder {} (fehlt / kein Schluessel / unlesbar)."""
    if not (dek and path.exists()):
        return {}
    try:
        data = crypto_utils.decrypt_json(dek, load_json(path))
        return data if isinstance(data, dict) else {}
    except Exception as e:
        print(f"  [warn] {path.name} nicht lesbar: {type(e).__name__}")
        return {}


def garmin_error_text(e: Exception) -> str:
    """Kurzer Text fuer die Seite, warum es keine neuen Werte gibt (ohne technische Einzelheiten)."""
    raw = f"{type(e).__name__} {e}".lower()
    if "mfa" in raw or "eof" in raw:
        return "Garmin will einen Bestätigungscode"
    if any(w in raw for w in ("auth", "login", "token", "401", "403")):
        return "Garmin-Anmeldung klappt gerade nicht"
    if "429" in raw or "too many" in raw:
        return "Garmin bremst gerade (zu viele Anfragen)"
    return "Garmin ist gerade nicht erreichbar"


def activities_since(cache: dict, start_iso: str) -> list:
    return [a for a in cache.get("activities") or [] if (a.get("startTime") or "")[:10] >= start_iso]


def fetch_garmin(start: datetime, today: datetime, cache: dict) -> tuple:
    """(Schnittstelle, Messwerte). Wirft einen Fehler, wenn Anmeldung oder Aktivitaeten scheitern. Liefert nur eine
    einzelne Abfrage nichts, gilt dafuer der letzte gute Wert."""
    api = garmin_source.get_client()
    got = {"activities": garmin_source.fetch_activities(api, start, today)}
    if not got["activities"] and activities_since(cache, iso_date(start)):
        raise RuntimeError("Garmin lieferte keine einzige Aktivitaet")      # leere Antwort: sonst gaelte alles als ausgefallen
    got["sleepDate"], got["sleep"] = iso_date(today), garmin_source.fetch_daily_metrics(api, today)
    got["hrv"] = garmin_source.fetch_hrv_history(api, today)
    got["vo2max"] = garmin_source.fetch_vo2max_history(api, today, days=WINDOW_WEEKS * 7 + 60)
    got["steps"] = garmin_source.fetch_steps_history(api, start, today)
    got["recovery"] = garmin_source.fetch_recovery_trend(api, today)
    got["race"] = garmin_source.fetch_race_predictions(api)
    for k in ("hrv", "vo2max", "steps", "recovery", "race"):
        if not got[k]:
            got[k] = cache.get(k) or got[k]
    return api, got


def compute_shoes(raw_shoes, activities, previous_shoes, window_start_iso):
    """Laufkilometer je Schuhpaar (ab Starttag). Jeder Tageswert wird gemerkt: was aus dem Zeitfenster gefallen ist oder
    Garmin gerade nicht liefert, zaehlt weiter mit. Gehen auf dem Laufband nutzt den Schuh auch ab und zaehlt hier mit."""
    prev = {sh.get("id"): sh for sh in (previous_shoes or [])}
    out = []
    for sh in raw_shoes or []:
        sid, start = sh.get("id"), sh.get("startDate")
        if not sid or not start:
            continue
        end = sh.get("endDate") or "9999"
        fresh = {}
        for a in activities:
            d = (a.get("startTime") or "")[:10]
            in_shoe = a.get("type") == "lauf" or map_garmin_type(a.get("rawType")) == "lauf"
            if in_shoe and d >= window_start_iso and start <= d <= end:
                fresh[d] = round(fresh.get(d, 0) + (a.get("distanceKm") or 0), 2)
        old = {d: km for d, km in ((prev.get(sid) or {}).get("daily") or {}).items() if start <= d <= end}
        daily = {**old, **fresh}                   # an einem Tag mit frischen Laeufen gilt der frische Stand
        km = round(float(sh.get("startKm") or 0) + sum(daily.values()), 1)
        out.append({"id": sid, "name": sh.get("name") or "Laufschuh", "startDate": start, "retireKm": sh.get("retireKm") or 700,
                    "startKm": sh.get("startKm") or 0, "retired": bool(sh.get("retired")), "km": km, "daily": daily})
    return out


def write_encrypted_if_changed(path: Path, obj, dek: bytes, compress: bool = False) -> bool:
    """Schreibt nur, wenn sich der Klartext geaendert hat - sonst wuerde jeder Lauf
    (zufaelliger IV) einen neuen, nutzlosen Commit erzeugen und das Repo aufblaehen."""
    new_json = json.dumps(obj, ensure_ascii=False, sort_keys=True)
    if path.exists():
        try:
            prev = crypto_utils.decrypt_json(dek, load_json(path))
            if json.dumps(prev, ensure_ascii=False, sort_keys=True) == new_json:
                return False
        except Exception:
            pass
    save_json(path, crypto_utils.encrypt_json_bytes(dek, new_json.encode("utf-8"), compress=compress))
    return True


def main():
    print(f"[{datetime.now().isoformat(timespec='seconds')}] Sync startet...")
    plan = load_json(PLAN_PATH)
    today = datetime.now(LOCAL_TZ).replace(tzinfo=None)
    this_monday = monday_of(today)
    window_start = this_monday - timedelta(weeks=WINDOW_WEEKS - 1)
    last_month_end = today.replace(day=1) - timedelta(days=1)
    last_month_start = last_month_end.replace(day=1)
    fetch_start = min(window_start, last_month_start)      # der ganze Vormonat gehoert zum Monatsvergleich, auch wenn er laenger her ist

    dek_b64 = os.environ.get("DATA_ENCRYPTION_KEY")
    dek = crypto_utils.unb64(dek_b64) if dek_b64 else None
    try:
        overrides, inputs_rev = load_overrides(dek)
    except InputsUnreadable as e:
        print(f"[FEHLER] {e} - breche ab, es wird nichts geschrieben.")
        sys.exit(1)
    plan_inputs = plan_inputs_of(overrides)
    moves = overrides.get("__moves") or {}
    # Letzter Stand: im Workflow gibt es nur die verschluesselte Datei, die unverschluesselte nur am PC
    previous = load_encrypted(ENCRYPTED_OUTPUT_PATH, dek) or (load_json(OUTPUT_PATH) if OUTPUT_PATH.exists() else {})
    prev_body = (previous.get("today") or {}).get("body") or {}
    cache_path = ENCRYPTED_OUTPUT_PATH.with_name("garmin-cache.enc.json")      # letzter guter Garmin-Stand, nur fuer den Sync (die Seite laedt ihn nicht)
    cache = load_encrypted(cache_path, dek)
    today_d = today.date()
    ics_added = calendar_source.merge_into_inputs(
        plan_inputs, calendar_source.load_events(os.environ.get("CALENDAR_ICS_URL"), this_monday.date()))
    if ics_added:
        print(f"  Kalender: {ics_added} Termine aus dem Google-Kalender uebernommen")
    try:
        cleanup_stale_requests(this_monday)
    except Exception as e:
        print(f"  [warn] Anfragen-Aufraeumen uebersprungen: {e}")

    # --- Garmin (einzige Aktivitaetsquelle + Gesundheitsdaten). Streikt Garmin, gilt der letzte gute Stand: ein neuer
    # Dienstplan oder eine Krankmeldung muss trotzdem in den Plan. ---
    api, garmin_error = None, None
    try:
        api, garmin = fetch_garmin(fetch_start, today, cache)
        print(f"  Garmin: {len(garmin['activities'])} Aktivitaeten geladen")
    except (Exception, SystemExit) as e:
        if not cache:
            print(f"[FEHLER] Garmin-Sync fehlgeschlagen und kein letzter Stand vorhanden, breche ab: {type(e).__name__}")
            sys.exit(1)
        garmin, garmin_error = cache, garmin_error_text(e)
        print(f"  [warn] {garmin_error} ({type(e).__name__}) - rechne mit dem letzten guten Stand")
    now_iso = datetime.now(timezone.utc).isoformat(timespec="minutes")
    garmin_at = now_iso if not garmin_error else previous.get("garminAt") or previous.get("syncedAt")      # letzter guter Garmin-Stand
    known = min(iso_date(today), garmin_at[:10]) if garmin_error and garmin_at else None
    activities = sorted(garmin.get("activities") or [], key=lambda a: a.get("startTime") or "", reverse=True)
    sleep_today = garmin.get("sleep") or {}
    if garmin.get("sleepDate") != iso_date(today):
        sleep_today = {k: None for k in sleep_today}       # Schlaf von gestern nicht als heutigen zeigen
    hrv_history, steps_history = garmin.get("hrv") or {}, garmin.get("steps") or {}
    last_nights = [v for d, v in hrv_history.items() if d >= iso_date(today - timedelta(days=14))]
    hrv_baseline = round(sum(last_nights) / len(last_nights)) if last_nights else None
    vo2max_history, recovery_trend, race_predictions = garmin.get("vo2max") or [], garmin.get("recovery") or [], garmin.get("race") or {}
    vo2max = vo2max_history[-1]["value"] if vo2max_history else prev_body.get("vo2max")

    # --- Gewicht: bevorzugt Apple Health (per Kurzbefehl -> health-weight-bridge),
    # sonst Renpho direkt als Rueckfallebene. Messungen der Geraete werden gemerkt (die Bridge liefert immer nur die letzte). ---
    device_weights = cache.get("weights") or []
    if api:
        garmin_weights = garmin_source.fetch_weight_history(api, window_start, today)
        if garmin_weights:
            print(f"  Gewicht: {len(garmin_weights)} Werte aus Garmin Connect")
        device_weights = merge_weight_lists(device_weights, garmin_weights)
    try:
        latest = health_bridge_source.fetch_latest_weight()
        if latest:
            print("  Gewicht: Wert aus Apple Health")
            device_weights = merge_weight_lists(device_weights, [latest])
    except Exception as e:
        print(f"  [warn] health-weight-bridge nicht erreichbar: {type(e).__name__}")

    # Von Hand auf der Website eingetragenes Gewicht (overrides __plan.bodyWeights = {"YYYY-MM-DD": kg}).
    # Gewinnt am selben Tag gegen Waage/Garmin; mit Wert von heute wird Renpho gar nicht erst gefragt.
    manual_weights = manual_body_weights(plan_inputs)
    weights = merge_weight_lists(device_weights, manual_weights)

    # Renpho direkt: abgeschaltet seit dem 23.12.2026. Jeder Login (auch ein wiederverwendeter, abgelaufener Token) meldet ihn in der
    # Renpho-App auf dem Handy ab (nur eine Sitzung pro Konto), und seit die Uhr puenktlich laeuft (uhr.py), waere das jeden Morgen.
    # Das Gewicht traegt er auf der Seite ein. Wieder einschalten: RENPHO_DIRECT: "1" beim Schritt "Sync ausfuehren" in sync.yml,
    # dann einmal am Tag und nur, wenn von heute noch kein Wert da ist.
    RENPHO_HOUR_UTC = 4  # ~6 Uhr Berlin (Sommerzeit) - kurz nach dem ueblichen Morgen-Wiegen
    if os.environ.get("RENPHO_DIRECT") == "1" and (not weights or weights[-1]["date"] != iso_date(today)):
        if datetime.now(timezone.utc).hour == RENPHO_HOUR_UTC:
            try:
                renpho_weights = renpho_source.fetch_weight_history()
                print(f"  Renpho: {len(renpho_weights)} Gewichtsmessungen geladen")
                device_weights = merge_weight_lists(renpho_weights, device_weights)
                weights = merge_weight_lists(device_weights, manual_weights)
            except Exception as e:
                print(f"  [warn] Renpho-Sync uebersprungen: {type(e).__name__}")
        else:
            print(f"  Renpho: ausserhalb des taeglichen Zeitfensters ({RENPHO_HOUR_UTC} Uhr UTC) uebersprungen, letzter Stand behalten")
    if not weights and prev_body.get("weightKg"):
        weights = [{"date": prev_body.get("weightDate") or (previous.get("today") or {}).get("date") or iso_date(today), "weightKg": prev_body["weightKg"]}]

    # --- Zielwerte (FTP, Pace) aus Garmin; bei Ausfall letzter bekannter Stand ---
    metrics = {}
    try:
        metrics = garmin_source.fetch_training_metrics(api) if api else {}
    except Exception as e:
        print(f"  [warn] Trainingskennzahlen nicht verfuegbar: {type(e).__name__}")
    prev_metrics = ((previous.get("planState") or {}).get("metrics")) or {}
    for k in ("ftpW", "ftpDate", "ftpStale", "ltHr"):
        if metrics.get(k) is None and prev_metrics.get(k) is not None:
            metrics[k] = prev_metrics[k]
    if (race_predictions or {}).get("time5kSec"):
        metrics["pace5kSec"] = race_predictions["time5kSec"] / 5.0
    elif prev_metrics.get("pace5kSec"):
        metrics["pace5kSec"] = prev_metrics["pace5kSec"]
    plan_inputs["metrics"] = metrics

    # Immer ab Programmstart rechnen: jede Woche haengt an der davor (Beintage, Ruhetag, Lauffolgen). Mit wanderndem Anfang wuerde der Plan
    # an manchen Montagen umspringen. Behalten werden 4 Wochen zurueck, damit die Website zurueckblaettern kann.
    gen_from = max(this_monday.date() - timedelta(days=28), planner.PROGRAM_START_MONDAY)
    stored_weeks = load_encrypted(PLAN_OUT_PATH, dek).get("weeks") or {}
    this_week = (stored_weeks.get(iso_date(this_monday)) or {}).get("days") or {}
    planned_before = {iso_date(this_monday + timedelta(days=i)): [u["name"] for u in (this_week.get(wd) or {}).get("units") or [] if not is_extra(u)]
                      for i, wd in enumerate(WEEKDAYS_DE) if i < today.weekday()}
    generated = planner.generate_plan(plan_inputs, planner.PROGRAM_START_MONDAY, MACRO_GOAL_DATE.date(), today_d, plan.get("library"), planned_before)
    generated = {m: w for m, w in generated.items() if m >= gen_from.isoformat()}
    sick = sick_ranges(plan_inputs, iso_date(today))
    keep_past_days(generated, stored_weeks, iso_date(today), sick)
    plan["weekOverrides"] = {**plan.get("weekOverrides", {}), **generated}
    print(f"  Plan: {len(generated)} Wochen generiert ab {gen_from} "
          f"({len(plan_inputs.get('shifts') or {})} Schichten, {len(plan_inputs.get('events') or [])} Termine)")

    # Garmin-Workouts: besondere Laeufe als strukturiertes Workout im Garmin-Kalender (Name = spaeterer Aktivitaetsname)
    try:
        if api and planner.normalize_inputs(plan_inputs)["settings"].get("garminWorkouts", True):
            import garmin_workouts
            old_state = load_encrypted(GARMIN_WORKOUTS_STATE, dek)
            if not old_state and GARMIN_WORKOUTS_STATE.exists():
                raise RuntimeError("gemerkter Stand nicht lesbar")          # sonst legte er jedes Workout ein zweites Mal an
            new_state = garmin_workouts.sync_workouts(api, garmin_workouts.wanted_workouts(generated, today_d, overrides=overrides), old_state, today=today_d)
            if new_state != (old_state or {"items": {}}):
                write_encrypted_if_changed(GARMIN_WORKOUTS_STATE, new_state, dek)
    except Exception as e:  # noqa: BLE001 - Workouts sind ein Extra und duerfen den Sync nie abbrechen
        print(f"  [warn] Garmin-Workouts uebersprungen: {type(e).__name__}")

    # --- Woche bauen ---
    week_type, week_label = week_type_and_label(plan, this_monday)
    this_meta = (plan["weekOverrides"].get(iso_date(this_monday)) or {}).get("meta")
    targets = (this_meta or {}).get("targets") or plan["targetsByType"][week_type]
    weeks_to_goal = max(1, (MACRO_GOAL_DATE - this_monday).days // 7)
    upcoming_plan = build_upcoming_plan(plan, this_monday, activities, today, steps_history, weeks_ahead=weeks_to_goal, moves=moves, known=known)

    week_override = plan.get("weekOverrides", {}).get(iso_date(this_monday), {})
    if week_override.get("note"):
        week_label = f"{week_label} · {week_override['note']}"
    week_days = build_week_days(plan, this_monday, activities, today, steps_history, moves, known)
    week_start_str, week_end_str = iso_date(this_monday), iso_date(this_monday + timedelta(days=6))
    week_acts = [a for a in activities if week_start_str <= (a["startTime"] or "")[:10] <= week_end_str]

    run_volume_km = round(sum(a["distanceKm"] for a in week_acts if a["type"] == "lauf"), 1)
    bike_volume_km = round(sum(a["distanceKm"] for a in week_acts if a["type"] == "rad"), 1)
    volume_km = round(run_volume_km + bike_volume_km, 1)
    time_min = round(sum(a["durationMin"] for a in week_acts), 0)
    elevation_gain_m = round(sum(a.get("elevationGainM") or 0 for a in week_acts))

    prev_weeks_acts = [
        a for a in activities
        if iso_date(this_monday - timedelta(weeks=4)) <= (a["startTime"] or "")[:10] < week_start_str
    ]
    prev_time_min = sum(a["durationMin"] for a in prev_weeks_acts)
    prev_avg_time_min = prev_time_min / 4 if prev_weeks_acts else 0
    load_vs_avg = round(((time_min - prev_avg_time_min) / prev_avg_time_min) * 100) if prev_avg_time_min > 0 else (
        -100 if time_min == 0 else 0
    )

    week = {
        "label": week_label, "type": week_type,
        "startDate": week_start_str, "endDate": week_end_str,
        "targets": targets,
        "actuals": {
            "runVolumeKm": run_volume_km, "bikeVolumeKm": bike_volume_km, "timeMin": time_min,
            "zone2SharePct": hr_weighted_share(week_acts, plan["profile"]["zone2HrLow"], plan["profile"]["zone2HrHigh"]),
            "hardSharePct": hr_hard_share(week_acts, plan["profile"]["zone2HrHigh"]),
            "loadVsAvgPct": load_vs_avg,
            "loadTrendNote": load_trend_note(load_vs_avg),
            "elevationGainM": elevation_gain_m,
        },
        "days": week_days,
        "selfCoaching": plan["selfCoaching"],
    }

    # --- Heute ---
    today_idx = today.weekday()
    today_plan_units = week_days[today_idx]["units"]
    today_obj = {
        "date": iso_date(today), "weekday": weekday_de(today),
        "dayFocus": week_days[today_idx]["focus"],
        "units": today_plan_units,
        "sleep": {**sleep_today, "hrvBaseline": hrv_baseline},
        "body": {
            "weightKg": weight_on_or_before(weights, iso_date(today), fallback=prev_body.get("weightKg")),
            "weightDate": next((w["date"] for w in reversed(weights) if w["date"] <= iso_date(today)), prev_body.get("weightDate")),
            "vo2max": vo2max,
        },
        "steps": week_days[today_idx].get("steps"),
        "stepGoal": week_days[today_idx].get("stepGoal"),
        "overloadWarning": detect_overload([r for r in recovery_trend if (r.get("date") or "") >= iso_date(today - timedelta(days=4))]),
    }

    # --- Verlauf: Wochen-/Monatsvergleich + Log ---
    last_monday = this_monday - timedelta(weeks=1)
    last_week_acts = [
        a for a in activities
        if iso_date(last_monday) <= (a["startTime"] or "")[:10] <= iso_date(last_monday + timedelta(days=6))
    ]
    this_month_str = today.strftime("%Y-%m")
    this_month_acts = [a for a in activities if (a["startTime"] or "").startswith(this_month_str)]
    last_month_acts = [
        a for a in activities
        if iso_date(last_month_start) <= (a["startTime"] or "")[:10] <= iso_date(last_month_end)
    ]

    def km_of(acts):
        return round(sum(a.get("distanceKm") or 0 for a in acts if a["type"] in ("lauf", "rad")), 1)

    def until(acts, last_iso):
        """Vergleich auf gleicher Hoehe: nur bis zum gleichen Wochentag bzw. Tag im Monat."""
        part = [a for a in acts if (a["startTime"] or "")[:10] <= last_iso]
        return {"sameDayKm": km_of(part), "sameDaySessions": len(part)}

    same_day_last_week = iso_date(today - timedelta(weeks=1))
    same_day_last_month = iso_date(last_month_start.replace(day=min(today.day, last_month_end.day)))
    history = {
        "weekCompare": {
            "thisWeek": {"label": f"{fmt_short(week_start_str)}–{fmt_short(week_end_str)}",
                         "distanceKm": volume_km, "sessions": len(week_acts)},
            "lastWeek": {"label": f"{fmt_short(iso_date(last_monday))}–{fmt_short(iso_date(last_monday + timedelta(days=6)))}",
                         "distanceKm": km_of(last_week_acts), "sessions": len(last_week_acts), **until(last_week_acts, same_day_last_week)},
        },
        "monthCompare": {
            "thisMonth": {"label": month_name_de(today), "distanceKm": km_of(this_month_acts), "sessions": len(this_month_acts)},
            "lastMonth": {"label": month_name_de(last_month_end), "distanceKm": km_of(last_month_acts), "sessions": len(last_month_acts), **until(last_month_acts, same_day_last_month)},
        },
        "log": [
            {
                "date": (a["startTime"] or "")[:10], "weekday": weekday_de(datetime.strptime((a["startTime"] or iso_date(today))[:10], "%Y-%m-%d")),
                "name": a["name"], "type": a["type"], **({"kind": a["kind"]} if a.get("kind") else {}),
                "distanceKm": a["distanceKm"], "durationMin": round(a["durationMin"]),
                "note": f"Ø {round(a['avgHr'])} bpm" if a.get("avgHr") else "",
            }
            for a in activities[:20]
        ],
        # Naechte der letzten 4 Wochen fuer die Bilder im Verlauf; fehlende Werte werden weggelassen
        "recovery": [{"date": r["date"], **{k: v for k, v in (("sleepMin", r.get("sleepMin")), ("sleepScore", r.get("sleepScore")),
                                                              ("restingHr", r.get("restingHr")), ("hrv", hrv_history.get(r["date"]))) if v is not None}}
                     for r in recovery_trend if r.get("date")],
    }

    # --- Performance: letzte 8 Wochen + Session-Verlaeufe ---
    profile = plan["profile"]

    def steady_run(a, hr_low, hr_high):
        """Nur echte lockere Laeufe zaehlen fuers Tempo: ab 2 km, 4:30 bis 8:30 min/km, Puls im Bereich."""
        return (a["type"] == "lauf" and (a.get("distanceKm") or 0) >= 2 and 270 <= (a.get("paceSecPerKm") or 0) <= 510
                and hr_low <= (a.get("avgHr") or 0) <= hr_high)

    prev_perf = {w.get("monday"): w for w in ((previous.get("performance") or {}).get("weeks") or [])}
    perf_weeks = []
    for w in range(WINDOW_WEEKS - 1, -1, -1):
        wk_monday = this_monday - timedelta(weeks=w)
        wk_sunday = wk_monday + timedelta(days=6)
        wk_acts = [a for a in activities if iso_date(wk_monday) <= (a["startTime"] or "")[:10] <= iso_date(wk_sunday)]
        z2_runs = [a for a in wk_acts if steady_run(a, profile["zone2HrLow"] - 5, profile["zone2HrHigh"] + 5)]
        pace = round(sum(a["paceSecPerKm"] for a in z2_runs) / len(z2_runs)) if z2_runs else None
        wk_steps = [
            steps_history[d]["steps"]
            for i in range(7)
            for d in [iso_date(wk_monday + timedelta(days=i))]
            if d < iso_date(today) and (steps_history.get(d) or {}).get("steps") is not None       # der angebrochene Tag drueckt sonst den Schnitt
        ]
        # Quote: aus dem Plan der Woche, solange er da ist; danach bleibt der letzte Wert stehen. Wochen ganz ohne Plan haben keine.
        meta = (generated.get(iso_date(wk_monday)) or {}).get("meta")
        if meta:
            done, missed = count_pflicht(build_week_days(plan, wk_monday, activities, today, steps_history, moves, known), iso_date(wk_monday),
                                         overrides, iso_date(today), known)
            quote = {"pflichtDone": len(done), "pflichtTotal": len(done) + len(missed)}
        else:
            old = prev_perf.get(iso_date(wk_monday)) or {}
            quote = {k: old.get(k) for k in ("pflichtDone", "pflichtTotal")}
        targets_wk = (meta or {}).get("targets") or {}
        perf_weeks.append({
            "monday": iso_date(wk_monday),
            **({"current": True} if w == 0 else {}),
            "sickDays": sum(is_sick(sick, iso_date(wk_monday + timedelta(days=i))) for i in range(7) if iso_date(wk_monday + timedelta(days=i)) <= iso_date(today)),
            "label": fmt_short(iso_date(wk_monday)),
            "vo2max": value_on_or_before(vo2max_history, iso_date(wk_sunday)),
            "zone2PaceSecPerKm": pace,
            "runVolumeKm": round(sum(a["distanceKm"] for a in wk_acts if a["type"] == "lauf"), 1),
            "longestRunKm": round(max((a["distanceKm"] or 0 for a in wk_acts if a["type"] == "lauf"), default=0), 1),
            "bikeVolumeKm": round(sum(a["distanceKm"] for a in wk_acts if a["type"] == "rad"), 1),
            "weightKg": weight_avg_in_week(weights, iso_date(wk_monday), iso_date(wk_sunday)),
            "avgSteps": round(sum(wk_steps) / len(wk_steps)) if wk_steps else None,
            "completionPct": round(quote["pflichtDone"] / quote["pflichtTotal"] * 100) if quote["pflichtTotal"] else None, **quote,
            "timeMin": round(sum(a["durationMin"] for a in wk_acts)),
            "sessions": len(wk_acts),
            "elevationGainM": round(sum(a.get("elevationGainM") or 0 for a in wk_acts)),
            "plannedRunKm": targets_wk.get("runVolumeKm"),
            "plannedBikeKm": targets_wk.get("bikeVolumeKm"),
        })
    # Luecken bei vo2max/weightKg mit letztem bekannten Wert auffuellen
    last_v, last_w = None, None
    for pw in perf_weeks:
        if pw["vo2max"] is None:
            pw["vo2max"] = last_v
        else:
            last_v = pw["vo2max"]
        if pw["weightKg"] is None:
            pw["weightKg"] = last_w
        else:
            last_w = pw["weightKg"]

    run_pace_points = [
        {"date": (a["startTime"] or "")[:10], "paceSecPerKm": round(a["paceSecPerKm"]), "distanceKm": a["distanceKm"],
         **({"avgHr": round(a["avgHr"])} if a.get("avgHr") else {})}
        for a in sorted(activities, key=lambda a: a["startTime"] or "")
        if steady_run(a, 0, profile["zone2HrHigh"] + 8)
        and (a["startTime"] or "")[:10] >= iso_date(window_start)
    ]
    bike_speed_points = [
        {"date": (a["startTime"] or "")[:10], "avgSpeedKmh": a["avgSpeedKmh"]}
        for a in sorted(activities, key=lambda a: a["startTime"] or "")
        if a["type"] == "rad" and a.get("avgSpeedKmh") and (a.get("durationMin") or 0) >= 10 and (a["startTime"] or "")[:10] >= iso_date(window_start)
    ]

    performance = {
        "weeks": perf_weeks, "runPace": run_pace_points, "bikeSpeed": bike_speed_points,
        "racePredictions": race_predictions,
    }

    inputs_norm = planner.normalize_inputs(plan_inputs)
    agenda = planner.build_agenda(plan_inputs, today_d, days_ahead=60)
    hint = planner.progression_hint(
        [None if pw["sickDays"] else pw["completionPct"] for pw in perf_weeks[-4:-1] if pw["monday"] >= iso_date(datetime.combine(planner.PROGRAM_START_MONDAY, datetime.min.time()))],
        bool(today_obj["overloadWarning"]),
    )
    # Waehrend / kurz nach einer Krankheit keine Vorschlaege zum Fortschritt (der Planer pausiert den Fortschritt selbst)
    sick_in = inputs_norm["sick"]
    if sick_in.get("from") and (not sick_in.get("to") or sick_in["to"] >= (today_d - timedelta(days=14)).isoformat()):
        hint = None
    plan_state = {
        "progression": {"offsetWeeks": inputs_norm["progression"]["offsetWeeks"],
                        "step": (this_meta or {}).get("step"), "phase": (this_meta or {}).get("phase")},
        "sick": inputs_norm["sick"], "hint": hint,
        "settings": {k: inputs_norm["settings"][k] for k in ("travelMin", "raceDate", "raceName", "raceDistanceKm", "runScalePct", "longRunMaxKm", "ftpW", "ref5kSec", "includeLongRide", "includeLegStabi", "includeLegSupersets", "planMode", "gymOnLateShift", "coreSessions", "bRace", "hardFrom", "returnRamp", "miniSessions")},
        "counts": {"shifts": len(inputs_norm["shifts"]), "events": len(inputs_norm["events"])},
        "externalEvents": ics_added,
        "shoes": compute_shoes(plan_inputs.get("shoes"), activities, (previous.get("planState") or {}).get("shoes"), iso_date(fetch_start)),
        "metrics": {**metrics, "targets": planner.training_targets(inputs_norm)},
    }

    output = {
        "syncedAt": now_iso,
        "inputsRev": inputs_rev,             # Kennung der Eingaben, mit denen gerechnet wurde: daran erkennt die Seite, ob ihre Aenderung schon drin ist
        "garminError": garmin_error,         # kurzer Text oder None
        "garminAt": garmin_at,
        "profile": {**plan["profile"], "vo2max": today_obj["body"]["vo2max"]},
        "today": today_obj,
        "week": week,
        "history": history,
        "performance": performance,
        "upcomingPlan": upcoming_plan,
        "agenda": agenda,
        "library": inputs_norm["library"],
        "planState": plan_state,
    }

    save_json(OUTPUT_PATH, output)
    print(f"[{datetime.now().isoformat(timespec='seconds')}] Fertig -> {OUTPUT_PATH}")

    if dek:
        plaintext_bytes = json.dumps(output, ensure_ascii=False).encode("utf-8")
        encrypted = crypto_utils.encrypt_json_bytes(dek, plaintext_bytes, compress=True)
        save_json(ENCRYPTED_OUTPUT_PATH, encrypted)
        print(f"  Verschluesselte Fassung -> {ENCRYPTED_OUTPUT_PATH}")

        # Beim Garmin-Ausfall ist "garmin" der gemerkte Stand selbst: dann kommen nur neue Gewichte dazu
        keep_from = iso_date(fetch_start - timedelta(weeks=8))
        write_encrypted_if_changed(cache_path, {**garmin, "weights": [w for w in device_weights if w["date"] >= keep_from]}, dek, compress=True)

        plan_weeks = {m: planner.compact_week(w) for m, w in generated.items()}
        # Vergangene Wochen (zum Zurueckblaettern): erledigt/ausgefallen/zusaetzlich aus den Garmin-Aktivitaeten
        for m in plan_weeks:
            if m >= iso_date(this_monday):
                continue
            for d in build_week_days(plan, datetime.strptime(m, "%Y-%m-%d"), activities, today, steps_history, moves, known):
                day = plan_weeks[m]["days"].setdefault(d["weekday"], {**{k: d[k] for k in ("depart", "travelMin") if d.get(k)}, "focus": d["focus"], "units": []})
                planned = day["units"]
                day["units"] = [{**cu, "status": u["status"], "detail": u["detail"]} for cu, u in zip(planned, d["units"])] + d["units"][len(planned):]
        plan_out = {
            "weeks": plan_weeks,
            "agenda": planner.build_agenda_all(plan_inputs),
        }
        if write_encrypted_if_changed(PLAN_OUT_PATH, plan_out, dek, compress=True):
            print(f"  Langzeitplan aktualisiert -> {PLAN_OUT_PATH}")


if __name__ == "__main__":
    main()
