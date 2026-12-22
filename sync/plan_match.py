"""Gemeinsame Regeln fuer Sync, Garmin-Workouts und Telegram: Was ist wann dran, und was davon ist erledigt?
Nur Standardbibliothek (telegram_agenda.yml installiert nichts weiter).

  * verschobene Einheiten (overrides.__moves) und die Schluessel fuer Haken und Uhrzeiten
  * Krankheitstage (sick + sickHistory) und Erledigungsquote der Pflichteinheiten
  * geplante Kilometer einer Einheit
  * Garmin-Aktivitaeten den geplanten Einheiten eines Tages zuordnen
"""

import re
from datetime import date, timedelta

from common import WEEKDAYS_DE

STATUS = ("done", "skipped", "planned")
EXTRA = " (zusätzlich)"      # so heissen Einheiten, die Garmin erkannt hat, die aber nicht im Plan standen
SICK_OPEN_DAYS = 2         # noch krank gemeldet (kein Ende): der Planer pausiert bis uebermorgen


# ----------------------------------------------------------------------------
# Verschiebungen, Haken, Uhrzeiten
# ----------------------------------------------------------------------------

def add_days(iso: str, n: int) -> str:
    return (date.fromisoformat(iso) + timedelta(days=n)).isoformat()


def is_extra(unit: dict) -> bool:
    return str(unit.get("name") or "").endswith(EXTRA)


def move_target(moves: dict, monday: str, home: str, name: str):
    """Zieldatum einer verschobenen Einheit oder None. Wie auf der Seite gilt nur ein Ziel in derselben Woche."""
    ziel = (moves or {}).get(f"{monday}|{home}|{name}")
    try:
        abstand = (date.fromisoformat(ziel) - date.fromisoformat(monday)).days
    except (TypeError, ValueError):
        return None
    return ziel if 0 <= abstand < 7 and abstand != WEEKDAYS_DE.index(home) else None


def place_units(days, monday: str, moves: dict = None) -> list:
    """Alle Einheiten einer Woche mit dem Tag, an dem sie wirklich dran sind:
    [{"unit", "home" (Heimat-Wochentag), "pos" (Stelle dort), "date" (Zieldatum), "key" (Status-Schluessel), "oldKey"}].

    days: {Wochentag: {"units": [...]}} oder eine Liste von Tagen mit "weekday". Schluessel = Name, bei einer
    verschobenen Einheit Name@Heimat-Wochentag. oldKey = alter Schluessel (nur der Name), der ersatzweise gilt,
    wenn es am Zieltag keine eigene Einheit mit diesem Namen gibt."""
    by_wd = days if isinstance(days, dict) else {d.get("weekday"): d for d in days or []}
    out = []
    for i, wd in enumerate(WEEKDAYS_DE):
        heim, gesehen = add_days(monday, i), set()
        for pos, u in enumerate((by_wd.get(wd) or {}).get("units") or []):
            name = str(u.get("name") or "")
            ziel = None if name in gesehen else move_target(moves, monday, wd, name)     # wie auf der Seite: die erste mit dem Namen
            gesehen.add(name)
            out.append({"unit": u, "home": wd, "pos": pos, "date": ziel or heim, "key": f"{name}@{wd}" if ziel else name})
    eigene = {(e["date"], e["key"]) for e in out}
    for e in out:
        name = str(e["unit"].get("name") or "")
        e["oldKey"] = name if e["key"] != name and (e["date"], name) not in eigene else None
    return out


def _manual(werte: dict, e: dict, prefix: str = ""):
    for key in (e["key"], e["oldKey"]):
        if key is not None and werte.get(prefix + key):
            return werte[prefix + key]
    return None


def manual_status(overrides: dict, e: dict):
    """Von Hand gesetzter Status einer Einheit aus place_units ("done", "skipped", "planned") oder None."""
    st = _manual(((overrides or {}).get(e["date"]) or {}).get("units") or {}, e)
    return st if st in STATUS else None


def manual_time(overrides: dict, e: dict):
    """Von Hand gesetzte Uhrzeit ("HH:MM") oder None."""
    return _manual((overrides or {}).get("__times") or {}, e, f"{e['date']}|")


# ----------------------------------------------------------------------------
# Krankheit, Erledigungsquote
# ----------------------------------------------------------------------------

def sick_ranges(plan_inputs: dict, today: str) -> list:
    """Krankheitstage als [(von, bis)]: aktuelle Meldung (sick), fruehere (sickHistory) und einzelne Tage im Kalender."""
    p = plan_inputs or {}
    out = [(d, d) for d, st in (p.get("dayStatus") or {}).items() if isinstance(st, dict) and st.get("kind") == "krank"]
    for s, offen in [(p.get("sick"), True)] + [(h, False) for h in p.get("sickHistory") or []]:
        if not isinstance(s, dict) or not s.get("from") or not (s.get("to") or offen):
            continue
        out.append((s["from"], s.get("to") or add_days(max(today, s["from"]), SICK_OPEN_DAYS)))
    return out


def is_sick(ranges: list, iso: str) -> bool:
    return any(von <= iso <= bis for von, bis in ranges)


def open_sick_from(plan_inputs: dict):
    """Beginn einer Krankheit ohne Ende oder None. Alles ab dann ist krank oder nur geraten: der Planer nimmt
    "uebermorgen wieder gesund" an und rueckt den Wiedereinstieg jeden Tag weiter."""
    s = (plan_inputs or {}).get("sick")
    return s["from"] if isinstance(s, dict) and s.get("from") and not s.get("to") else None


def count_pflicht(days, monday: str, overrides: dict, today: str, known: str = None):
    """(erledigte, verpasste) Pflichteinheiten einer Woche, jeweils als Eintraege aus place_units.

    Handeintrag schlaegt Garmin, eine verschobene Einheit zaehlt an ihrem Zieltag. Nicht mitgezaehlt werden
    Krankheitstage, kommende Tage und was heute noch offen ist. known: Tag, bis zu dem Garmin Daten geliefert hat (sonst
    heute) - was danach offen ist, weiss noch niemand."""
    krank = sick_ranges((overrides or {}).get("__plan"), today)
    done, missed = [], []
    for e in place_units(days, monday, (overrides or {}).get("__moves")):
        if e["unit"].get("tag") != "pflicht" or is_sick(krank, e["date"]):
            continue
        st = manual_status(overrides, e) or e["unit"].get("status")
        if st == "done":
            done.append(e)
        elif e["date"] < (known or today) or (e["date"] <= today and st == "skipped"):
            missed.append(e)
    return done, missed


# ----------------------------------------------------------------------------
# Texte und geplante Kilometer
# ----------------------------------------------------------------------------

ROPE_RE = re.compile(r"^Vorher Seil ([^·]*\S)\s*· ")
GEPLANT_RE = re.compile(r"^.*? \(geplant: (.*)\)$", re.S)
KM_RE = re.compile(r"(?<![\d.,])(\d+(?:[.,]\d+)?)\s*km\b(?!/h)")


def planned_detail(unit: dict) -> str:
    """Der geplante Text, auch wenn vorne schon Garmin-Werte stehen ("6.2 km · 42 min (geplant: 6 km · …)")."""
    text = str(unit.get("detail") or "")
    m = GEPLANT_RE.match(text)
    return m.group(1) if m else text


def split_rope(text: str):
    """"Vorher Seil 3×100 · 6 km locker" -> ("3×100", "6 km locker"); ohne Seil -> (None, text)."""
    m = ROPE_RE.match(text)
    return (m.group(1), text[m.end():]) if m else (None, text)


def planned_km(unit: dict):
    """Geplante Kilometer: Feld plannedKm vom Planer, sonst bei Laeufen aus dem Text. None = unbekannt."""
    km = unit.get("plannedKm")
    if isinstance(km, (int, float)) and km > 0:
        return float(km)
    if unit.get("type", "lauf") != "lauf" or re.search(r"Intervall|VO2|Wettkampf", str(unit.get("name") or ""), re.I):
        return None                       # bei Intervallen steht im Text nur ein Teil der Strecke
    m = KM_RE.search(split_rope(planned_detail(unit))[1])
    return float(m.group(1).replace(",", ".")) if m else None


# ----------------------------------------------------------------------------
# Garmin-Aktivitaeten den Einheiten zuordnen
# ----------------------------------------------------------------------------

EMOM_MAX_DURATION_MIN = 15   # Garmin nennt jede Kraft-Aufzeichnung "Krafttraining": kurz = EMOM/Core, lang = die grosse Kraft-Einheit
STUDIO_TOLERANZ = 1.1        # eine lange Kraft-Aufzeichnung darf etwas kuerzer sein als alles, was sie abdeckt
RAD = {"cycling", "indoor_cycling", "virtual_ride"}
ERGO = {"rowing", "indoor_rowing", "cardio", "fitness_equipment", "other"}
DEHNEN = {"yoga", "pilates", "mobility", "stretching", "flexibility_training", "breathwork"}
CARDIO = {"cardio", "indoor_cardio", "hiit", "jump_rope"}
SPAZIEREN = {"walking", "casual_walking", "speed_walking", "hiking"}      # draussen: ist kein Rueckwaertsgehen auf dem Laufband
ALLGEMEIN = {"strength_training", "cardio", "other", "walking", "fitness_equipment"}      # sagt wenig ueber die Einheit: nur mit passender Dauer
OHNE_HINT = {"lauf": {"running"}, "rad": RAD, "kraft": {"strength_training"}, "emom": {"strength_training"},
             "core": {"cardio", "yoga", "flexibility", "stretching"}}
NAMEN = ("intervalle", "backyard", "langer lauf", "zone-2-lauf", "rad zone", "schwelle", "ergo", "stairmaster", "mobility")


def activities_on_date(activities: list, date_str: str) -> list:
    return [a for a in activities if (a.get("startTime") or "").startswith(date_str)]


def _activity_hints(a: dict) -> set:
    """Garmin-Aktivitaet -> passende Namen aus matchHint.activityTypes des Planers."""
    typ, kind, raw = a.get("type"), a.get("kind"), a.get("rawType") or ""
    out = {raw} - {"", "running"}
    if typ == "lauf":
        out.add("running")
    elif typ == "rad":
        out |= RAD
    elif typ == "kraft":
        out.add("strength_training")
    elif typ == "core" and raw not in DEHNEN:
        out.add("cardio")
    if raw in CARDIO:
        out.add("cardio")
    if raw in DEHNEN or (typ == "core" and not raw):
        out |= {"yoga", "flexibility", "stretching"}
    return out | {"gehen": {"walking"}, "ergo": {"rowing", "indoor_rowing"}, "treppe": {"stair_climbing"}}.get(kind, set())


def _is_ergo(unit: dict) -> bool:
    return unit.get("type") == "rad" and "Ergo" in str(unit.get("name") or "")


def _unit_hints(unit: dict) -> set:
    typ, name = unit.get("type"), str(unit.get("name") or "")
    want = set((unit.get("matchHint") or {}).get("activityTypes") or (ERGO if _is_ergo(unit) else OHNE_HINT.get(typ, ())))
    if typ == "core":
        want.discard("running")                       # ein echter Lauf hakt keine Core- oder Mobility-Einheit ab
        if "gehen" not in name:
            want.discard("walking")
        if name.startswith("Stairmaster"):
            want.add("stair_climbing")
    return want


def _minutes(acts: list) -> float:
    return sum(a.get("durationMin") or 0 for a in acts)


def _kilometers(acts: list) -> float:
    return sum(a.get("distanceKm") or 0 for a in acts)


def _min_km(unit: dict) -> float:
    """Mindeststrecke, damit ein Lauf als diese Einheit zaehlt (3 km geplant, 2,95 km gelaufen = geschafft)."""
    soll, mind = planned_km(unit), (unit.get("matchHint") or {}).get("minDistanceKm")
    if not soll:
        return mind or 0
    return min(mind, 0.8 * soll) if mind and soll >= mind else mind or 0.7 * soll


def match_score(unit: dict, act: dict):
    """Wie gut passt die Aktivitaet zur Einheit? None = gar nicht, sonst: je hoeher, desto besser."""
    typ, name = unit.get("type"), f"{unit.get('name') or ''} {unit.get('title') or ''}"
    ist = _activity_hints(act)
    passend = _unit_hints(unit) & ist
    if not passend or (typ == "core" and act.get("rawType") in SPAZIEREN):
        return None
    dauer, plan = act.get("durationMin") or 0, unit.get("plannedDurationMin") or 0
    nah, punkte = (min(dauer, plan) / max(dauer, plan) if dauer and plan else 0.5), 0
    if typ == "lauf":
        km, soll = act.get("distanceKm") or 0, planned_km(unit)
        if km < _min_km(unit):
            return None
        if km and soll:
            nah = min(km, soll) / max(km, soll)
    elif typ == "rad":
        if _is_ergo(unit):
            if passend & {"rowing", "indoor_rowing"}:
                punkte = 1
            elif dauer < 0.5 * plan:
                return None                           # 12 min Cardio sind keine Ergo-Einheit
    elif typ == "emom":
        if dauer > EMOM_MAX_DURATION_MIN:
            return None
    elif typ == "kraft" and not 0 < plan < 25:
        if dauer <= 10 or dauer < 0.4 * plan:
            return None
    elif passend <= ALLGEMEIN and plan and not 0.4 * plan <= dauer <= 2.5 * plan:
        return None
    elif not passend <= ALLGEMEIN - {"walking"} or (name.startswith("Core") and "strength_training" not in ist):
        punkte = 1                                    # Yoga -> Mobility, Treppe -> Stairmaster, Gehen -> Rueckwaertsgehen, Cardio -> Core
    a_name = str(act.get("name") or "").lower()
    if any(n in a_name and n in name.lower() for n in NAMEN):
        punkte += 2                                   # Garmin-Workout: die Aktivitaet heisst wie die Einheit
    return punkte + nah


def _is_part(unit: dict, teile: list, act: dict) -> bool:
    """Gehoert die Aktivitaet als weiteres Stueck zur schon erkannten Einheit (Einlaufen extra, jede Backyard-Runde einzeln)?"""
    typ = unit.get("type")
    if _is_ergo(unit):
        gleich = bool(_unit_hints(unit) & _activity_hints(act))
    else:
        gleich = typ in ("lauf", "rad", "kraft") and act.get("type") == typ
    if not gleich:
        return False
    alle, soll = teile + [act], planned_km(unit) if typ == "lauf" else None
    if soll:
        return _kilometers(alle) <= 1.15 * soll
    return _minutes(alle) <= 1.2 * (unit.get("plannedDurationMin") or 0)


def match_day(units: list, acts: list):
    """Ordnet die Aktivitaeten eines Tages den Einheiten zu: ({Index der Einheit: [Aktivitaeten]}, [uebrige Aktivitaeten]).

    Eine Aktivitaet hakt nur eine Einheit ab. Ausnahme: eine lange Kraft-Aufzeichnung deckt auch EMOM, Core und Spruenge
    mit ab, wenn die Zeit dafuer reicht (dann mit leerer Liste, also ohne eigene Messwerte)."""
    paare = []
    for i, u in enumerate(units):
        for k, a in enumerate(acts):
            s = match_score(u, a)
            if s is not None:
                paare.append((-s, u.get("tag") != "pflicht", i, k))
    frei, treffer = list(range(len(acts))), {}
    for _, _, i, k in sorted(paare):
        if i not in treffer and k in frei:
            treffer[i] = [acts[k]]
            frei.remove(k)
    for i, u in enumerate(units):                     # Lauf in mehreren Stuecken, jedes fuer sich zu kurz: zusammen zaehlen
        teile = [k for k in frei if acts[k].get("type") == "lauf"] if u.get("type") == "lauf" and i not in treffer else []
        if len(teile) > 1 and _kilometers([acts[k] for k in teile]) >= _min_km(u):
            treffer[i] = [acts[k] for k in teile]
            frei = [k for k in frei if k not in teile]
    for k in list(frei):
        i = next((i for i in sorted(treffer) if _is_part(units[i], treffer[i], acts[k])), None)
        if i is not None:
            treffer[i].append(acts[k])
            frei.remove(k)
    for i in sorted(treffer):
        plan = units[i].get("plannedDurationMin") or 0
        if units[i].get("type") != "kraft" or plan < 25:
            continue
        rest = _minutes(treffer[i]) * STUDIO_TOLERANZ - plan
        for j, u in enumerate(units):
            dauer = u.get("plannedDurationMin") or 0
            studio = u.get("type") in ("kraft", "emom") or str(u.get("name") or "").startswith("Core")
            if j not in treffer and studio and "strength_training" in _unit_hints(u) and 0 < dauer <= rest:
                treffer[j] = []
                rest -= dauer
    return treffer, [acts[k] for k in frei]
