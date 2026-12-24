"""Telegram-Nachrichten fuer Willi - laeuft in GitHub Actions (kostenlos, kein PC, kein Claude):

  * morgens (Standard 05:30): was heute ansteht
  * abends  (Standard 20:00): was morgen ansteht
  * Wochenrueckblick (Standard Sonntag 20:00): Soll/Ist, naechste Woche, Vorschlag, Wettkampf-Countdown, Schuhe

Die Uhrzeiten stellt Willi auf der Website ein (Dienstplan -> Einstellungen -> Telegram); sie stehen
verschluesselt in den Overrides (__plan.settings.telegram). telegram_auto.yml und sync.yml rufen mehrmals pro
Stunde `python telegram_agenda.py auto` auf: gesendet wird, sobald die Uhrzeit (Berliner Zeit, Sommer-/
Winterzeit automatisch) erreicht ist und fuer diesen Tag noch nichts ging (data/telegram-state.json).
Verspaetet sich GitHub, wird bis zu 2 Stunden nachgeholt (LATE_WINDOW).

Liest den vom Planer erzeugten Langzeitplan (data/plan.enc.json) bzw. die Tagesdaten
(data/training-data.enc.json), entschluesselt mit DATA_ENCRYPTION_KEY.
Manuell: python telegram_agenda.py morning|evening|weekly (sendet sofort, ohne Statusdatei).
"""

import copy
import json
import os
import re
import sys
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

import mail_check
from plan_match import (
    add_days, count_pflicht, is_sick, manual_status, manual_time, open_sick_from, place_units, planned_detail, planned_km, sick_ranges, split_rope,
)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLAN_PATH = os.path.join(ROOT, "data", "plan-template.json")
GENERATED_PLAN_PATH = os.path.join(ROOT, "data", "plan.enc.json")
DATA_PATH = os.path.join(ROOT, "data", "training-data.enc.json")
OVERRIDES_PATH = os.path.join(ROOT, "data", "overrides.enc.json")
STATE_PATH = os.path.join(ROOT, "data", "telegram-state.json")
WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
BERLIN = ZoneInfo("Europe/Berlin")
LATE_WINDOW_MIN = 180   # Standard: so lange nach der Wunschzeit wird noch nachgeholt
# Willi will die Nachrichten nur zur richtigen Zeit (10.12.2026: "um 11:44 kann nicht sein"):
# Morgen 05:30-07:30, Abend/Wochenrueckblick 20:00-22:00. Lieber gar nicht als zu spaet.
LATE_WINDOW = {"morning": 120, "evening": 120, "weekly": 120}

DEFAULT_CFG = {
    "morning": {"on": True, "time": "05:30"},
    "evening": {"on": True, "time": "20:00"},
    "weekly": {"on": True, "day": 6, "time": "20:00"},   # day: 0 = Montag ... 6 = Sonntag
}

# Berlin-Adlershof - kein API-Key noetig (Open-Meteo ist komplett kostenlos).
WEATHER_LAT, WEATHER_LON = 52.435, 13.541
WEATHER_CODES = {
    0: "Klar", 1: "Meist klar", 2: "Teils bewölkt", 3: "Bewölkt",
    45: "Nebel", 48: "Nebel (Reif)", 51: "Leichter Nieselregen", 53: "Nieselregen", 55: "Starker Nieselregen",
    61: "Leichter Regen", 63: "Regen", 65: "Starker Regen", 71: "Leichter Schnee", 73: "Schnee", 75: "Starker Schnee",
    80: "Regenschauer", 81: "Regenschauer", 82: "Heftige Regenschauer",
    95: "Gewitter", 96: "Gewitter mit Hagel", 99: "Starkes Gewitter mit Hagel",
}


def get_weather(target_date):
    try:
        resp = requests.get(
            "https://api.open-meteo.com/v1/forecast",
            params={
                "latitude": WEATHER_LAT, "longitude": WEATHER_LON,
                "daily": "temperature_2m_min,temperature_2m_max,precipitation_probability_max,weathercode",
                "timezone": "Europe/Berlin",
            },
            timeout=10,
        )
        resp.raise_for_status()
        d = resp.json()["daily"]
        idx = d["time"].index(target_date.strftime("%Y-%m-%d"))
        code = d["weathercode"][idx]
        lo, hi = round(d["temperature_2m_min"][idx]), round(d["temperature_2m_max"][idx])
        rain = d["precipitation_probability_max"][idx]
        return f"🌤️ {WEATHER_CODES.get(code, 'Wetter')}, {lo}–{hi}°C, Regenwahrscheinlichkeit {rain} %"
    except Exception as e:
        print("Wetter nicht abrufbar:", type(e).__name__)
        return ""


def load_plan():
    with open(PLAN_PATH, encoding="utf-8") as f:
        return json.load(f)


def monday_of(d):
    return d - timedelta(days=d.weekday())


def _decrypt_file(path):
    key = os.environ.get("DATA_ENCRYPTION_KEY")
    if not key or not os.path.exists(path):
        return None
    try:
        import crypto_utils
        with open(path, encoding="utf-8") as f:
            return crypto_utils.decrypt_json(crypto_utils.unb64(key), json.load(f))
    except Exception as e:
        print(f"{os.path.basename(path)} nicht lesbar:", e)
        return None


def load_generated_plan():
    """Entschluesselter Langzeitplan oder None (kein Key / Datei fehlt / kaputt)."""
    return _decrypt_file(GENERATED_PLAN_PATH)


class InputsUnreadable(RuntimeError):
    pass


def load_overrides():
    """Eingaben der Website; {} wenn es keine gibt. Unlesbar trotz Schluessel = lieber nichts senden als etwas Falsches
    (z. B. Training ankuendigen, obwohl er krank gemeldet ist)."""
    out = _decrypt_file(OVERRIDES_PATH)
    if out is None and os.environ.get("DATA_ENCRYPTION_KEY") and os.path.exists(OVERRIDES_PATH):
        raise InputsUnreadable("Eingaben der Website nicht lesbar - es wird nichts gesendet")
    return out or {}


def load_training_data():
    return _decrypt_file(DATA_PATH)


def load_config(overrides=None):
    """Telegram-Zeiten aus den Overrides (Website-Einstellungen), mit Standardwerten aufgefuellt."""
    if overrides is None:
        overrides = load_overrides()
    raw = (((overrides.get("__plan") or {}).get("settings") or {}).get("telegram")) or {}
    cfg = {}
    for slot, default in DEFAULT_CFG.items():
        merged = {**default, **(raw.get(slot) or {})}
        if not _valid_time(merged.get("time")):
            merged["time"] = default["time"]
        if slot == "weekly" and merged.get("day") not in range(7):
            merged["day"] = default["day"]
        cfg[slot] = merged
    return cfg


def _valid_time(t):
    try:
        h, m = str(t).split(":")
        return 0 <= int(h) < 24 and 0 <= int(m) < 60
    except Exception:
        return False


def day_for_date(plan, d, generated=None):
    wd = WEEKDAYS[d.weekday()]
    if generated:
        week = generated.get("weeks", {}).get(monday_of(d).strftime("%Y-%m-%d"))
        if week and wd in week.get("days", {}):
            return week["days"][wd]
    mon = monday_of(d).strftime("%Y-%m-%d")
    override = plan.get("weekOverrides", {}).get(mon, {}).get("days", {}).get(wd)
    if override:
        return override
    return next((day for day in plan["weekPattern"] if day["weekday"] == wd), {})


TIME_ANNOTATION_RE = re.compile(r" · (\d{2}:\d{2}) Uhr(?:, ([^·(]*?))?(?: \(angepasst\))?$")


def day_with_overrides(plan, d, generated, overrides):
    """Tagesplan inkl. Willis Aenderungen auf der Website: verschobene Einheiten (__moves), angepasste Uhrzeiten
    (__times) und Haken - sonst wuerde Telegram etwas anderes sagen als die Seite."""
    day = copy.deepcopy(day_for_date(plan, d, generated))
    if not overrides:
        return day
    mon, iso = monday_of(d), d.strftime("%Y-%m-%d")
    week = {wd: day_for_date(plan, mon + timedelta(days=i), generated) for i, wd in enumerate(WEEKDAYS)}
    today = [e for e in place_units(week, mon.strftime("%Y-%m-%d"), overrides.get("__moves")) if e["date"] == iso]
    units = []
    for e in sorted(today, key=lambda e: e["home"] != WEEKDAYS[d.weekday()]):       # eigene zuerst, dann die hierher verschobenen
        u, time = copy.deepcopy(e["unit"]), manual_time(overrides, e)
        if time or e["home"] != WEEKDAYS[d.weekday()]:                              # die alte Uhrzeit galt fuer den anderen Tag
            u["detail"] = TIME_ANNOTATION_RE.sub("", u.get("detail") or "") + (f" · {time} Uhr (angepasst)" if time else "")
        st = manual_status(overrides, e)
        if st:
            u["status"] = st
        units.append(u)
    day["units"] = units
    return day


# ---------------------------------------------------------------------------
# Texte: kurz, das Wichtigste zuerst
# ---------------------------------------------------------------------------

ICONS = {"lauf": "🏃", "rad": "🚴", "kraft": "🏋️", "core": "🧘", "emom": "🔥"}


def day_name(iso):
    d = date.fromisoformat(iso)
    return f"{WEEKDAYS[d.weekday()][:2]} {d.strftime('%d.%m.')}"


def unit_title(u):
    """Anzeigename ohne Zusatz in Klammern ("Mobility Beine (12 min)" -> "Mobility Beine"); nur "leicht"/"locker" bleibt."""
    return re.sub(r"\s*\((?!leicht|locker)[^)]*\)\s*$", "", str(u.get("title") or u.get("name") or ""))


def unit_time(u):
    """(Uhrzeit oder None, Zusatz wie "nüchtern")"""
    m = TIME_ANNOTATION_RE.search(str(u.get("detail") or ""))
    return (m.group(1), (m.group(2) or "").strip()) if m else (None, "")


def unit_facts(u):
    """Das Wesentliche einer Einheit in ein paar Worten: "10 km", "5×3 min hart", "60 min, 165 W"."""
    text = split_rope(TIME_ANNOTATION_RE.sub("", planned_detail(u)))[1]
    mins = u.get("plannedDurationMin")
    dur = f"{mins} min" if mins else ""
    if u.get("type") == "lauf":
        for pattern, fmt in ((r"(\d+×\d+) min\b", "{} min hart"), (r"(\d+)× bergauf", "{}× bergauf"), (r"(\d+ Runden à [\d.,]+) km", "{} km")):
            m = re.search(pattern, text)
            if m:
                return fmt.format(m.group(1).replace(".", ","))
        km = planned_km(u)
        if km:
            return f"{de_num(km)} km"
        if str(u.get("name") or "").startswith("Wettkampf"):
            return ""
    elif u.get("type") == "rad" and "Ergo" not in str(u.get("name") or ""):
        m = re.search(r"(\d+) min\b", text)
        watt, cap = re.search(r"(\d+) W\b", text), re.search(r"Puls max\. (\d+)", text)
        load = f"{watt.group(1)} W" if watt else f"Puls höchstens {cap.group(1)}" if cap else ""
        return ", ".join(x for x in (f"{m.group(1)} min" if m else dur, load) if x)
    if dur:
        return dur
    first = re.sub(r"\s*\([^)]*\)", "", text.split(" · ")[0]).strip()
    return first if len(first) <= 60 else first[:60].rsplit(" ", 1)[0] + " …"


def unit_lines(u):
    time, extra = unit_time(u)
    rope = split_rope(planned_detail(u))[0]
    facts = [unit_facts(u)] + (["nüchtern"] if extra.startswith("nüchtern") else []) + (["freiwillig"] if u.get("tag") == "bonus" else [])
    head = " ".join(x for x in (ICONS.get(u.get("type"), "•"), time, unit_title(u)) if x)
    line = head + ": " + ", ".join(f for f in facts if f) if any(facts) else head
    if u.get("status") == "done":
        line += " ✅"
    return [line] + ([f"      vorher Seilspringen {rope}"] if rope else [])


FOCUS_KEEP = re.compile(r"^(Arbeit|Abfahrt|zurück|Schule|Uni|Termin|Harter Kurstag|Ruhetag|Wiedereinstieg|Pause|Ausschlafen|Nur wenn du gesund bist|.*-Beschwerden)")


def day_info(focus, sick=False):
    """Schicht, Abfahrt, Termine und Besonderheiten aus der Tageszeile. Die Liste der Einheiten am Ende steht ohnehin darunter."""
    text = re.sub(r"\s*\(Fahrt je [^)]*\)", "", str(focus or ""))
    parts = [re.sub(r"^(Ruhetag[^(]*?)\s*\(.*\)$", r"\1", p) for p in text.split(" · ")
             if FOCUS_KEEP.match(p) and not (sick and re.match(r"Ruhetag|Wiedereinstieg|Pause|Ausschlafen", p))]
    return " · ".join(parts)


def boots_line(units):
    """Boots-Empfehlung (Blackroll Compression Boots 2.0, Druckstufe 2-5) - gleiche Regel wie js/units.js recoveryForDay."""
    items = [u for u in (units or []) if u and u.get("status") != "skipped"]
    load = 0.0
    hardest = False
    for u in items:
        n = str(u.get("name") or "")
        if re.search(r"Backyard|Simulation", n, re.I):
            hardest = True
        if re.search(r"Langer Lauf|VO2|Intervall|Schwelle|Backyard|schwere?s? Bein|Beintraining", n, re.I):
            load += 4
        elif re.match(r"Ergo", n, re.I):                                  # harte Bloecke, auch wenn sie als Rad zaehlen
            load += 1.5 if re.search(r"leicht", n, re.I) else 4
        elif u.get("type") == "lauf":
            load += 4 if (planned_km(u) or 0) >= 10 else 1.5
        elif u.get("type") in ("kraft", "emom"):
            load += 1.5
        elif u.get("type") == "rad":
            load += 1
        else:
            load += 0.25
    if load >= 4:
        return f"🥾 Boots: Blau, Stufe {5 if hardest or load >= 5.5 else 4}, 45–60 min"
    if load >= 1.5:
        return "🥾 Boots: Gelb, Stufe 3, 30–45 min"
    return "🥾 Boots: Grün, Stufe 2, 30 min"


def sick_text(plan_inputs, iso):
    """Zwei Zeilen fuer einen Krankheitstag: kein Training, und wie es weitergeht."""
    ranges, healthy = sick_ranges(plan_inputs, iso), add_days(iso, 1)
    while is_sick(ranges, healthy):                       # mehrere Meldungen direkt hintereinander: erst nach dem letzten Tag geht es weiter
        healthy = add_days(healthy, 1)
    open_from = open_sick_from(plan_inputs)
    if open_from and open_from <= iso:
        nxt = "Wenn du wieder fit bist: melde dich auf der Website gesund, dann geht es locker weiter."
    else:
        nxt = f"Ab {day_name(healthy)} geht es locker weiter."
    return "🤒 Kein Training. Gute Besserung!\n" + nxt


def format_message(d, day, sick=None):
    lines = [f"📋 {WEEKDAYS[d.weekday()]}, {d.strftime('%d.%m.%Y')}"]
    info = day_info(day.get("focus"), bool(sick))
    if info:
        lines.append(info)
    lines.append("")
    if sick:
        return "\n".join(lines + [sick])
    units = [u for u in day.get("units") or [] if u.get("status") != "skipped"]
    morning = [u for u in units if "Mobility" in str(u.get("name") or "")]             # macht er gleich nach dem Aufstehen
    rest = sorted((u for u in units if u not in morning), key=lambda u: unit_time(u)[0] or "99")
    for u in morning + rest:
        lines += unit_lines(u)
    if not units:
        lines.append("Kein Training geplant.")
    lines += ["", boots_line(units)]
    return "\n".join(lines).strip()


ROSTER_WARN_DAYS = 7


def roster_line(overrides, today):
    """Eine Zeile, wenn der Dienstplan in hoechstens 7 Tagen endet (oder gerade geendet hat)."""
    until = ((overrides or {}).get("__plan") or {}).get("rosterUntil")
    try:
        left = (date.fromisoformat(until) - today).days
    except (TypeError, ValueError):
        return ""
    if not -ROSTER_WARN_DAYS <= left <= ROSTER_WARN_DAYS:
        return ""
    return f"📅 Dein Dienstplan {'endet am' if left >= 0 else 'endete am'} {day_name(until)} Lade den neuen auf der Website hoch."


def get_mail_summary():
    lines = []
    for account, label in (("gmx", "GMX"), ("icloud", "iCloud")):
        try:
            rows = mail_check.scan_unread_important(account)
        except Exception:
            rows = None
        if rows is None:
            continue  # keine Zugangsdaten hinterlegt - Abschnitt einfach weglassen
        if rows:
            top = rows[0]
            extra = f" (u.a. {top['addr']}: {top['subject'][:60]})" if len(rows) else ""
            lines.append(f"📬 {label}: {len(rows)} wichtige ungelesen{extra}")
        else:
            lines.append(f"📬 {label}: nichts Wichtiges offen")
    return "\n".join(lines)


def send(text, silent=False):
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    chat_id = os.environ["TELEGRAM_CHAT_ID"]
    resp = requests.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data={"chat_id": chat_id, "text": text, "disable_notification": "true" if silent else "false"},
        timeout=15,
    )
    resp.raise_for_status()


# ---------------------------------------------------------------------------
# Tages-Nachrichten
# ---------------------------------------------------------------------------

def build_daily(mode, now, plan, generated, with_extras=True, overrides=None):
    """mode: 'morning' (heute) oder 'evening' (morgen). now: Berliner Datum/Zeit."""
    target = now + (timedelta(days=1) if mode == "evening" else timedelta(days=0))
    day = day_with_overrides(plan, target, generated, overrides)
    inputs, iso = (overrides or {}).get("__plan"), target.strftime("%Y-%m-%d")
    sick = sick_text(inputs, iso) if is_sick(sick_ranges(inputs, now.strftime("%Y-%m-%d")), iso) else None
    prefix = "🌙 Für morgen:" if mode == "evening" else "☀️ Guten Morgen!" if sick else "☀️ Guten Morgen! Heute steht an:"
    parts = [prefix + "\n\n" + format_message(target, day, sick)]
    if mode == "evening":
        parts.append(roster_line(overrides, now.date() if isinstance(now, datetime) else now))
    if with_extras:
        parts.append(get_weather(target))
        mail = get_mail_summary()
        if mail:
            parts.append(mail)
    return "\n\n".join(p for p in parts if p)


# ---------------------------------------------------------------------------
# Wochenrueckblick
# ---------------------------------------------------------------------------

def de_num(x, digits=1):
    s = f"{x:.{digits}f}".rstrip("0").rstrip(".") if digits else f"{x:.0f}"
    return s.replace(".", ",")


def fmt_h(min_):
    return f"{int(min_) // 60} h {int(min_) % 60:02d} min"


def pct(a, b):
    return f" ({round(a / b * 100)} %)" if b else ""


def unit_category(u):
    """Gruppe fuer die Stundenuebersicht: Laufen, Rad, Ergo, Kraft, Core/Geraete, Mobility."""
    name = f"{u.get('name') or ''} {u.get('title') or ''}"
    typ = u.get("type")
    if typ == "rad":
        return "Ergo" if "Ergo" in name else "Rad"
    if typ == "lauf":
        return "Laufen"
    if typ in ("kraft", "emom"):
        return "Kraft"
    if typ == "core":
        return "Mobility" if "Mobility" in name else "Core/Geräte"
    return None


def week_hours(week):
    """Geplante Minuten je Gruppe fuer eine Woche aus dem generierten Plan."""
    out = {}
    for wd in WEEKDAYS:
        for u in ((week.get("days") or {}).get(wd) or {}).get("units") or []:
            cat = unit_category(u)
            mins = u.get("plannedDurationMin") or u.get("durationMin") or 0
            if cat and mins:
                out[cat] = out.get(cat, 0) + int(mins)
    return out


def fmt_hm(min_):
    h, m = divmod(int(round(min_)), 60)
    return f"{h} h {m:02d}" if h else f"{m} min"


def hours_line(week):
    hrs = week_hours(week)
    if not hrs:
        return None
    order = ["Laufen", "Rad", "Ergo", "Kraft", "Core/Geräte", "Mobility"]
    parts = [f"{c} {fmt_hm(hrs[c])}" for c in order if hrs.get(c)]
    return f"   Stunden gesamt {fmt_hm(sum(hrs.values()))}: " + " · ".join(parts)


def weeks_until(d_iso, today):
    try:
        return max(0, (date.fromisoformat(d_iso[:10]) - today).days // 7), max(0, (date.fromisoformat(d_iso[:10]) - today).days)
    except Exception:
        return None, None


def format_weekly(data, generated, today, overrides=None):
    """Wochenrueckblick (Soll/Ist), Vorschau naechste Woche, Vorschlag, Countdown, Schuhe."""
    wk = data["week"]
    t, a = wk.get("targets") or {}, wk.get("actuals") or {}
    mon = date.fromisoformat(wk["startDate"])
    kw = mon.isocalendar()[1]
    lines = [f"📊 Wochenrückblick KW {kw} ({mon.strftime('%d.%m.')}–{(mon + timedelta(days=6)).strftime('%d.%m.')})", ""]
    for icon, name, key, digits in (("🏃", "Laufen", "runVolumeKm", 1), ("🚴", "Rad", "bikeVolumeKm", 0)):
        if a.get(key) or t.get(key):
            lines.append(f"{icon} {name}: {de_num(a.get(key, 0), digits)} / {de_num(t.get(key, 0), digits)} km{pct(a.get(key, 0), t.get(key, 0))}")
    if a.get("timeMin") or t.get("timeMin"):                       # ganze Woche krank: "0 h von 0 h" sagt nichts
        lines.append(f"⏱ Zeit: {fmt_h(a.get('timeMin', 0))} / {fmt_h(t.get('timeMin', 0))}{pct(a.get('timeMin', 0), t.get('timeMin', 0))}")

    known = (data.get("garminAt") or data.get("syncedAt") or today.isoformat())[:10]        # neuere Tage kennt der letzte Stand noch nicht
    done, missed = count_pflicht(wk.get("days"), wk["startDate"], overrides or {}, today.isoformat(), known)
    if done or missed:
        lines.append(f"✅ Pflichteinheiten: {len(done)} von {len(done) + len(missed)} erledigt")
        if missed:
            names = [f"{day_name(e['date'])[:2]} {unit_title(e['unit'])}" for e in missed]
            lines.append("   nicht geschafft: " + ", ".join(names[:5]) + ("…" if len(names) > 5 else ""))
    inputs = (overrides or {}).get("__plan") or {}
    ranges = sick_ranges(inputs, today.isoformat())
    sick_days = sum(is_sick(ranges, add_days(wk["startDate"], i)) for i in range(7) if add_days(wk["startDate"], i) <= today.isoformat())
    if sick_days:
        lines.append(f"🤒 {sick_days} {'Tag' if sick_days == 1 else 'Tage'} krank, das zählt nicht mit")

    nxt_mon = add_days(wk["startDate"], 7)
    nxt = ((generated or {}).get("weeks") or {}).get(nxt_mon)
    if nxt:
        meta = nxt.get("meta") or {}
        tg = meta.get("targets") or {}
        lines += ["", f"➡️ Nächste Woche ({date.fromisoformat(nxt_mon).strftime('%d.%m.')}): {meta.get('label', '')}"]
        if open_sick_from(inputs):
            lines.append("   Vorläufig, weil du noch krank gemeldet bist.")
        lines.append(f"   Ziel: Lauf {de_num(tg.get('runVolumeKm', 0))} km · Rad {de_num(tg.get('bikeVolumeKm', 0), 0)} km · {fmt_h(tg.get('timeMin', 0))}")
        hl = hours_line(nxt)
        if hl:
            lines.append(hl)
        keys = [f"{day_name(e['date'])[:2]} {unit_title(e['unit'])} {unit_facts(e['unit'])}".strip()
                for e in sorted(place_units(nxt.get("days") or {}, nxt_mon, (overrides or {}).get("__moves")), key=lambda e: e["date"])
                if e["unit"].get("keySession")]
        if keys:
            lines.append("   Wichtig: " + ", ".join(keys))
        if nxt.get("note") and not (open_sick_from(inputs) and nxt["note"].startswith("Krankheit")):      # steht schon bei "Vorläufig"
            lines.append("   ⚠️ " + nxt["note"])

    ps = data.get("planState") or {}
    hint = ps.get("hint")
    if hint:
        lines += ["", "💡 " + hint.get("text", "")]
    if open_sick_from(inputs) or ((ps.get("sick") or {}).get("from") and not (ps.get("sick") or {}).get("to") and not inputs):
        lines += ["", "🤒 Gute Besserung! Das Training pausiert, bis du dich auf der Website gesund meldest."]
    if data.get("garminError"):
        lines += ["", f"⚠️ {data['garminError']}. Die Werte können älter sein."]
    roster = roster_line(overrides, today)
    if roster:
        lines += ["", roster]

    st = ps.get("settings") or {}
    if st.get("raceDate"):
        w_left, d_left = weeks_until(st["raceDate"], today)
        if d_left is not None:
            lines += ["", f"🏁 {st.get('raceName') or 'Wettkampf'}{' ' + de_num(st['raceDistanceKm'], 0) + ' km' if st.get('raceDistanceKm') else ''}: noch {w_left} Wochen ({d_left} Tage)"]

    for shoe in ps.get("shoes") or []:
        if shoe.get("retired"):
            continue
        warn = " ⚠️ Richtwert fast erreicht, achte auf die Sohle" if shoe.get("retireKm") and shoe["km"] >= 0.9 * shoe["retireKm"] else ""
        lines.append(f"👟 {shoe['name']}: {de_num(shoe['km'])} / {de_num(shoe.get('retireKm', 0), 0)} km{warn}")

    tg = (ps.get("metrics") or {}).get("targets") or {}
    if tg.get("ftpStale"):
        lines.append("🔧 Dein FTP-Wert ist alt – bald einen neuen Test fahren und auf der Website bei „Werte“ eintragen.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Zeitsteuerung (auto)
# ---------------------------------------------------------------------------

def load_state():
    try:
        with open(STATE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_state(state):
    with open(STATE_PATH, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1, sort_keys=True)


def due_slots(cfg, now, state):
    """Welche Nachrichten sind jetzt faellig? (Berliner Zeit `now`; je Slot einmal pro Tag.)"""
    out = []
    today = now.date().isoformat()
    for slot in ("morning", "evening", "weekly"):
        c = cfg[slot]
        if not c.get("on"):
            continue
        if slot == "weekly" and now.weekday() != c["day"]:
            continue
        h, m = (int(x) for x in c["time"].split(":"))
        sched = now.replace(hour=h, minute=m, second=0, microsecond=0)
        if sched <= now < sched + timedelta(minutes=LATE_WINDOW.get(slot, LATE_WINDOW_MIN)) and state.get(slot) != today:
            out.append(slot)
    return out


REMINDER_WINDOW_H = 3    # einmalige Erinnerungen hoechstens 3 h nach der Wunschzeit, danach waeren sie nutzlos


def due_reminders(overrides, now, state):
    """Einmalige Erinnerungen (overrides.__plan.reminders: id, date, time, text), die faellig und noch nicht gesendet sind."""
    done = set(state.get("reminders") or [])
    out = []
    for r in ((overrides.get("__plan") or {}).get("reminders") or []):
        try:
            rid, text = str(r["id"]), str(r["text"]).strip()
            h, m = (int(x) for x in str(r.get("time") or "08:00").split(":"))
            sched = datetime.fromisoformat(r["date"]).replace(hour=h, minute=m, tzinfo=BERLIN)
        except Exception:
            continue
        if text and rid not in done and sched <= now < sched + timedelta(hours=REMINDER_WINDOW_H):
            out.append((rid, text))
    return out


def run_auto(now=None, send_fn=None, cfg=None):
    now = now or datetime.now(BERLIN)
    quiet_fn = send_fn or (lambda text: send(text, silent=True))      # die Morgen-Nachricht soll da sein, aber niemanden wecken
    send_fn = send_fn or send
    try:
        overrides = load_overrides()
    except InputsUnreadable as e:
        print("Telegram:", e)
        return []
    cfg = cfg or load_config(overrides)
    state = load_state()
    slots = due_slots(cfg, now, state)
    reminders = due_reminders(overrides, now, state)
    if not slots and not reminders:
        print("Telegram: nichts faellig")
        return []
    plan, generated, data = load_plan(), load_generated_plan(), None
    sent = []
    for rid, text in reminders:
        try:
            send_fn(text)
            state["reminders"] = (state.get("reminders") or [])[-40:] + [rid]
            sent.append("reminder:" + rid)
            print("gesendet: Erinnerung", rid)
        except Exception as e:
            print(f"Telegram: Erinnerung {rid} fehlgeschlagen ({type(e).__name__}) - naechster Lauf versucht es erneut")
    for slot in slots:
        try:
            if slot == "weekly":
                data = data or load_training_data()
                if not data:
                    print("Telegram: Wochenrueckblick uebersprungen (keine Daten)")
                    continue
                text = format_weekly(data, generated, now.date(), overrides)
            else:
                text = build_daily(slot, now, plan, generated, overrides=overrides)
            (quiet_fn if slot == "morning" else send_fn)(text)
            state[slot] = now.date().isoformat()
            sent.append(slot)
            print("gesendet:", slot)
        except Exception as e:
            print(f"Telegram: {slot} fehlgeschlagen ({type(e).__name__}) - naechster Lauf versucht es erneut")
    if sent:
        save_state(state)
    return sent


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "auto"
    if mode == "auto":
        run_auto()
        return
    now = datetime.now(BERLIN)
    if mode == "weekly":
        data = load_training_data()
        if not data:
            print("keine Daten")
            return
        send(format_weekly(data, load_generated_plan(), now.date(), load_overrides()))
    else:
        send(build_daily(mode, now, load_plan(), load_generated_plan(), overrides=load_overrides()))
    print("gesendet:", mode)


if __name__ == "__main__":
    main()
