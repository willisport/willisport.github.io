"""Garmin-Workouts aus dem Trainingsplan.

Fuer die besonderen Laeufe (VO2max-Intervalle, Backyard-Simulation, langer Lauf) werden strukturierte
Workouts in Garmin Connect angelegt und im Garmin-Kalender auf den Tag gelegt. Die Uhr zeigt sie nach dem
naechsten Sync unter "Training" an und fuehrt durch die Intervalle (Pace-/Pulsziel, Pausen).

Der Workout-Name wird beim Ausfuehren zum Namen der Aktivitaet - bei Garmin und damit auch bei Strava,
wenn Garmin die Einheit dorthin weiterleitet ("Intervalle 6x2 min ALL OUT" statt "Berlin Laufen").

Die Bausteine werden automatisch mit dem Plan abgeglichen: aendert sich eine Einheit, wird das Workout
ersetzt; faellt sie weg, wird es aus dem Kalender genommen. Nichts davon darf den Sync abbrechen.
"""

import hashlib
import json
import re
from datetime import date, timedelta

from plan_match import manual_status, open_sick_from, place_units, planned_detail, planned_km, split_rope

KEY_UNITS = ("VO2max-Intervalle", "Backyard-Simulation", "Langer Lauf", "Zone-2-Lauf", "Rad Zone 2", "Ergo-Blöcke (Rudern/SkiErg)", "Stairmaster (15 min)")
DAYS_AHEAD = 21

SPORT_RUN = {"sportTypeId": 1, "sportTypeKey": "running", "displayOrder": 1}
SPORT_BIKE = {"sportTypeId": 2, "sportTypeKey": "cycling", "displayOrder": 2}
SPORT_CARDIO = {"sportTypeId": 6, "sportTypeKey": "cardio_training", "displayOrder": 6}
NO_TARGET = {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1}
COND = {
    "lap": {"conditionTypeId": 1, "conditionTypeKey": "lap.button", "displayOrder": 1, "displayable": True},
    "time": {"conditionTypeId": 2, "conditionTypeKey": "time", "displayOrder": 2, "displayable": True},
    "distance": {"conditionTypeId": 3, "conditionTypeKey": "distance", "displayOrder": 3, "displayable": True},
    "iterations": {"conditionTypeId": 7, "conditionTypeKey": "iterations", "displayOrder": 7, "displayable": False},
}
STEP = {
    "warmup": {"stepTypeId": 1, "stepTypeKey": "warmup", "displayOrder": 1},
    "cooldown": {"stepTypeId": 2, "stepTypeKey": "cooldown", "displayOrder": 2},
    "interval": {"stepTypeId": 3, "stepTypeKey": "interval", "displayOrder": 3},
    "recovery": {"stepTypeId": 4, "stepTypeKey": "recovery", "displayOrder": 4},
    "rest": {"stepTypeId": 5, "stepTypeKey": "rest", "displayOrder": 5},
    "repeat": {"stepTypeId": 6, "stepTypeKey": "repeat", "displayOrder": 6},
}


def pace_target(pace_lo_sec, pace_hi_sec):
    """Pace-Bereich in s/km -> Garmin-Ziel (Garmin rechnet in m/s, aufsteigend)."""
    slow, fast = max(pace_lo_sec, pace_hi_sec), min(pace_lo_sec, pace_hi_sec)
    return {"targetType": {"workoutTargetTypeId": 6, "workoutTargetTypeKey": "pace.zone", "displayOrder": 6},
            "targetValueOne": round(1000.0 / slow, 4), "targetValueTwo": round(1000.0 / fast, 4)}


def hr_target(lo, hi):
    return {"targetType": {"workoutTargetTypeId": 4, "workoutTargetTypeKey": "heart.rate.zone", "displayOrder": 4},
            "targetValueOne": float(lo), "targetValueTwo": float(hi)}


def step(order, kind, cond, value=None, target=None, desc=None):
    s = {"type": "ExecutableStepDTO", "stepOrder": order, "stepType": STEP[kind], "endCondition": COND[cond]}
    if value is not None:
        s["endConditionValue"] = float(value)
    s.update(target or {"targetType": NO_TARGET})
    if desc:
        s["description"] = desc
    return s


def repeat(order, iterations, children):
    for k, c in enumerate(children):
        c["childStepId"] = 1
    return {"type": "RepeatGroupDTO", "stepOrder": order, "stepType": STEP["repeat"], "numberOfIterations": iterations,
            "workoutSteps": children, "endCondition": COND["iterations"], "endConditionValue": float(iterations),
            "smartRepeat": False, "childStepId": 1}


def power_target(lo, hi):
    return {"targetType": {"workoutTargetTypeId": 2, "workoutTargetTypeKey": "power.zone", "displayOrder": 2},
            "targetValueOne": float(lo), "targetValueTwo": float(hi)}


def workout(name, steps, seconds, description="", sport=None):
    sport = sport or SPORT_RUN
    return {"workoutName": name[:80], "description": description[:500], "sportType": sport, "estimatedDurationInSecs": int(seconds),
            "workoutSegments": [{"segmentOrder": 1, "sportType": sport, "workoutSteps": steps}]}


def _num(txt):
    return float(str(txt).replace(",", "."))


def _km_txt(km):
    return f"{km:g}".replace(".", ",")


def _hill_workout(text, detail):
    """Huegeltraining: Strecke und Dauer gibt der Huegel vor, deshalb schaltet ueberall die Lap-Taste weiter."""
    m = re.search(r"(\d+)× bergauf", text)
    if not m:
        return None
    reps, way = int(m.group(1)), re.search(r"^(\d+(?:[.,]\d+)?) km", text)
    up = re.search(r"je ([\d–-]+ s)", text)
    steps = [
        step(1, "warmup", "lap", desc=f"{way.group(1) + ' km ' if way else ''}locker zum Hügel – dann Lap-Taste"),
        repeat(2, reps, [
            step(3, "interval", "lap", desc=f"bergauf, zügig{', ' + up.group(1) if up else ''} – oben Lap-Taste"),
            step(4, "recovery", "lap", desc="locker runter – unten Lap-Taste"),
        ]),
        step(5, "cooldown", "lap", desc="locker zurück"),
    ]
    return workout(f"Hügeltraining {reps}×", steps, (40 + reps * 3.5) * 60, detail)


def build_workout(unit):
    """Strukturiertes Garmin-Workout aus einer geplanten Einheit (oder None, wenn nichts Sinnvolles herauszulesen ist)."""
    name, detail = unit.get("name"), planned_detail(unit)
    plan_text = split_rope(detail)[1]            # ohne "Vorher Seil 3×100 · " davor
    if name == "VO2max-Intervalle":
        m = re.search(r"(\d+)×(\d+) min (?:ALL OUT|bei [\d,]+ km/h)", plan_text)
        if not m:
            return _hill_workout(plan_text, detail)
        reps, mins = int(m.group(1)), int(m.group(2))
        rest = re.search(r"je (\d+) min (?:locker traben|mit 7 km/h)", detail)
        rest_min = int(rest.group(1)) if rest else min(mins, 3)
        # ALL OUT: nur eine Untergrenze ("schneller als ..."), nach oben keine Grenze - sonst piept die Uhr, sobald du wirklich Gas gibst
        pace = re.search(r"schneller als (\d+):(\d+) min/km", detail)
        target = pace_target(int(pace.group(1)) * 60 + int(pace.group(2)), 200) if pace else None
        steps = [
            step(1, "warmup", "lap", desc="Einlaufen, bis du am Platz bist (mind. 10 min) – dann Lap-Taste"),
            repeat(2, reps, [
                step(3, "interval", "time", mins * 60, target, desc=(f"{mins} min hart (Laufband)" if "km/h" in detail else f"{mins} min ALL OUT")),
                step(4, "recovery", "time", rest_min * 60, desc="locker traben"),
            ]),
            step(5, "cooldown", "lap", desc="Auslaufen, so lange du magst – dann Lap-Taste"),
        ]
        seconds = (15 + reps * (mins + rest_min) + 10) * 60
        return workout(f"Intervalle {reps}×{mins} min " + ("hart" if "km/h" in detail else "ALL OUT"), steps, seconds, detail)
    if name == "Backyard-Simulation":
        m = re.search(r"(\d+) Runden à (\d+(?:[.,]\d+)?) km", detail)
        if not m:
            return None
        laps, km = int(m.group(1)), _num(m.group(2))
        steps, order = [], 1
        for lap in range(laps):
            steps.append(step(order, "interval", "distance", km * 1000, hr_target(130, 140), desc=f"Runde {lap + 1} von {laps}: locker, Zone 2"))
            order += 1
            if lap < laps - 1:
                steps.append(step(order, "rest", "lap", None, desc="Pause: essen und trinken – Lap-Taste zur vollen Stunde"))
                order += 1
        seconds = laps * km * 6.2 * 60 + (laps - 1) * 20 * 60
        return workout(f"Backyard-Simulation {laps}×{_km_txt(km)} km", steps, seconds, detail)
    if name in ("Langer Lauf", "Zone-2-Lauf"):
        km = planned_km(unit)
        if not km:
            return None
        desc, tempo = ("locker, Zone 2", 6.2) if name == "Langer Lauf" else ("ganz locker, Puls 130–140", 6.5)
        return workout(f"{name} {_km_txt(km)} km", [step(1, "interval", "distance", km * 1000, hr_target(130, 140), desc=desc)], km * tempo * 60, detail)
    if name == "Rad Zone 2":
        m = re.search(r"(\d+) min", plan_text)
        if not m:
            return None
        mins = int(m.group(1))
        watt, cap = re.search(r"(\d+) W\b", plan_text), re.search(r"Puls max\. (\d+)", plan_text)
        if watt:
            w = int(watt.group(1))
            target, desc = power_target(max(100, w - 20), w + 30), f"locker, ca. {w} W"
        elif cap:
            target, desc = hr_target(100, int(cap.group(1))), f"locker, Puls höchstens {cap.group(1)}"
        else:
            return None
        return workout(f"Rad Zone 2 {mins} min", [step(1, "interval", "time", mins * 60, target, desc=desc)], mins * 60, detail, SPORT_BIKE)
    if name == "Stairmaster (15 min)":
        return workout("Stairmaster 15 min", [step(1, "interval", "time", 15 * 60, hr_target(125, 140), desc="gleichmäßig, du kannst noch sprechen")],
                       15 * 60, detail, SPORT_CARDIO)
    if name.startswith("Ergo-Blöcke"):
        m = re.search(r"(\d+) Blöcke à 5 min", detail)
        n = max(3, min(8, int(m.group(1)))) if m else 6            # leichte Woche: 5 statt 6 Bloecke
        steps = [
            step(1, "warmup", "time", 10 * 60, desc="locker einrollen (Rudern/SkiErg/Rad)"),
            repeat(2, 2, [step(3, "interval", "time", 5 * 60, hr_target(140, 150), desc="Block 1–2: Rudern bzw. SkiErg, Puls 140–150"),
                          step(4, "recovery", "time", 60, desc="1 min Pause, Gerät wechseln")]),
            repeat(5, n - 2, [step(6, "interval", "time", 5 * 60, hr_target(150, 162), desc=f"Block 3–{n}: Rudern/SkiErg im Wechsel, Puls 150–162"),
                          step(7, "recovery", "time", 60, desc="1 min Pause, Gerät wechseln")]),
            step(8, "cooldown", "time", 5 * 60, desc="locker ausrollen"),
        ]
        return workout(f"Ergo-Blöcke {n}×5 min", steps, (55 - 6 * (6 - n)) * 60, detail, SPORT_CARDIO)
    return None


def wanted_workouts(weeks, today, days_ahead=DAYS_AHEAD, overrides=None):
    """{ 'YYYY-MM-DD|Name': (workout_json, hash) } fuer die naechsten Tage aus dem vollen Wochenplan.

    Verschobene Einheiten stehen am neuen Tag (Schluessel dann 'Name@Heimat-Wochentag'), abgesagte bekommen keins. Ist Willi
    noch krank gemeldet, sind die kommenden Tage nur geraten: dann gibt es ab Krankheitsbeginn gar keine Workouts."""
    overrides = overrides or {}
    out, first, last = {}, today.isoformat(), (today + timedelta(days=days_ahead)).isoformat()
    sick_from = open_sick_from(overrides.get("__plan"))
    if sick_from:
        last = min(last, (date.fromisoformat(sick_from) - timedelta(days=1)).isoformat())
    for monday, wk in weeks.items():
        for e in place_units(wk.get("days") or {}, monday, overrides.get("__moves")):
            u = e["unit"]
            if not first <= e["date"] <= last or u.get("name") not in KEY_UNITS or manual_status(overrides, e) == "skipped":
                continue
            w = build_workout(u)
            if w:
                out[f"{e['date']}|{e['key']}"] = (w, hashlib.sha1(json.dumps(w, sort_keys=True).encode("utf-8")).hexdigest()[:12])
    return out


def _first(d, *keys):
    for k in keys:
        if isinstance(d, dict) and d.get(k) is not None:
            return d[k]
    return None


def sync_workouts(api, wanted, state, log=print, today=None):
    """Gleicht Garmin Connect mit dem Plan ab. state: {'items': {key: {hash, workoutId, scheduleId}}}. Gibt den neuen state zurueck.
    Was fehlgeschlagen ist, wird erst am naechsten Tag wieder versucht (nicht bei jedem Sync)."""
    day_str = today.isoformat() if today else None
    items = dict((state or {}).get("items") or {})
    for key in list(items):
        if key not in wanted:                                   # Einheit entfaellt -> aus dem Kalender nehmen
            info = items[key]
            if day_str and info.get("removeTried") == day_str:
                continue
            if _remove(api, info, log) or not day_str or key.split("|")[0] < day_str:
                items.pop(key)
            else:                                               # klappt es nicht, morgen nochmal - vergessen hiesse: spaeter steht es doppelt da
                items[key] = {**info, "hash": "", "removeTried": day_str}
    for key, (w, h) in wanted.items():
        cur = items.get(key)
        if cur and cur.get("hash") == h and not (cur.get("failed") and day_str and cur.get("tried") != day_str):
            continue
        if cur:                                                  # Einheit hat sich geaendert -> neu anlegen
            _remove(api, cur, log)
            items.pop(key, None)
        day, wid = key.split("|")[0], None
        try:
            res = api.upload_workout(w)
            wid = _first(res, "workoutId", "workout_id")
            sched = api.schedule_workout(wid, day)
            items[key] = {"hash": h, "workoutId": wid, "scheduleId": _first(sched, "workoutScheduleId", "scheduledWorkoutId", "id")}
            log("  Garmin-Workout angelegt")
        except Exception as e:  # noqa: BLE001 - darf den Sync nie abbrechen
            log(f"  [warn] Garmin-Workout fehlgeschlagen: {type(e).__name__}")
            items[key] = {"hash": h, "failed": True, **({"tried": day_str} if day_str else {}), **({"workoutId": wid} if wid else {})}
    return {"items": items}


def _remove(api, info, log):
    ok = True
    try:
        if info.get("scheduleId") is not None:
            api.unschedule_workout(info["scheduleId"])
    except Exception as e:  # noqa: BLE001
        log(f"  [warn] Workout konnte nicht aus dem Kalender genommen werden: {type(e).__name__}")
        ok = False
    try:
        if info.get("workoutId") is not None:
            api.delete_workout(info["workoutId"])
    except Exception as e:  # noqa: BLE001
        log(f"  [warn] Workout konnte nicht geloescht werden: {type(e).__name__}")
        ok = False
    return ok
