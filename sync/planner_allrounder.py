"""Allrounder-Wochenplan: Marathon-Aufbau + Kraft (Push / Pull / Beine).

Grundmuster (ohne Schichten, "Woche A"):

    Mo  Rad Z2 locker            + Push
    Di  Rad Schwelle (hart)      + Pull
    Mi  Rad Z2                   + Beine (schwer, alle Ketten)
    Do  Lauf Z2 ganz locker      + Core zu Hause (optional)
    Fr  Lauf VO2max (hart)       + Push
    Sa  Rad Z2 (ab Schritt 4: kurzer lockerer Lauf)  + Pull + Core im Studio (optional)
    So  Langer Lauf

Regeln, nach denen der Plan jede Woche neu zugeschnitten wird (Dienstplan, Termine, Krankheit, Verletzung):
  * hoechstens 2 harte Ausdauer-Einheiten (VO2max, Schwelle) + der lange Lauf, nie zwei harte Tage hintereinander
  * Push 2x, Pull 2x, Beine 1x pro Woche; gleiche Einheit mindestens 3 Tage Abstand (auch ueber den Wochenwechsel)
  * Beine nie am Tag einer harten Einheit und moeglichst nicht am Tag davor
  * Studio-Einheiten nach der Fruehschicht direkt am Arbeitsort, an Spaetschicht-Tagen nie (Einstellung gymOnLateShift)
  * eine Studio-Einheit pro Tag; Core optional (eine im Studio, eine zu Hause)
Gleiche Slot-Logik wie der klassische Planer (Rad nuechtern vor der Schicht, Laeufe nachmittags, ...).
"""

from __future__ import annotations

import copy
import itertools
import re
from datetime import timedelta

import planner as pl
from planner import (bike_km, exercises_for, fmt_km, hint_bike, interval_km, interval_total_min, min_to_hm, mk_unit, run_minutes,
                     threshold_total_min, vo2_pace_text, vo2_rest_min)

# Wunschtage (0 = Montag) je Einheit, in Reihenfolge der Vorliebe
PREF = {
    "long":   [6, 5, 3, 2, 0, 1, 4],
    "vo2":    [4, 3, 1, 2, 0, 5, 6],
    "thr":    [1, 0, 2, 3, 4, 5, 6],
    "legs":   [2, 3, 1, 0, 4, 5, 6],
    "ezrun":  [3, 5, 0, 1, 2, 4, 6],
    "push":   [0, 4],
    "pull":   [1, 5],
    "core_home": [3, 6, 0, 2, 4, 1, 5],
}
MIN_GAP = 4        # gleiche Kraft-Einheit: 3 volle Tage Pause dazwischen (Push Di -> fruehestens Sa)


def pref_bonus(key: str, i: int) -> int:
    order = PREF[key]
    return 25 * (len(order) - order.index(i)) if i in order else 0


HYBRID_BENEFIT = {
    "Zone-2-Lauf": "verbessert die Grundlagenausdauer – mehr Mitochondrien, bessere Fettverbrennung, Sehnen und Gelenke gewöhnen sich an die Belastung.",
    "Langer Lauf": "baut Ausdauer und Marathon-Basis auf und trainiert Sehnen, Fettstoffwechsel und den Kopf.",
    "Backyard-Simulation": "testet Tempo, Essen und Technik unter Rennbedingungen.",
    "VO2max-Intervalle": "hebt deine Obergrenze (VO2max): mehr Sauerstoff pro Herzschlag, schnelleres Tempo bei gleichem Puls.",
    "Hügeltraining": "stärkt Beine, Hüfte und Laufökonomie am Berg, hebt wie Intervalle deine Fitness und ist direkt nützlich für die Hügel im Tharandter Wald – mit weniger Verletzungsrisiko als schnelle Intervalle.",
    "Schwellentraining Rad": "verschiebt deine Schwelle nach oben – du kannst länger schnell bleiben, ohne zu übersäuern, und das ohne Aufprall für die Gelenke.",
    "Ergo-Blöcke": "hebt die Schwelle und trainiert Rücken, Arme und Rumpf mit – hohe Ausdauer ohne Aufprall für die Knie.",
    "Schweres Beintraining": "mehr Maximalkraft in Beinen und Gesäß – bessere Laufökonomie, stabilere Sehnen und Knie, Schutz vor Verletzungen.",
    "Bein-Ausdauer-Tag": "Muskelausdauer in den Beinen – du hältst das Tempo länger, wenn es schwer wird, und Vorder- und Rückseite werden gleich stark.",
    "Schulter/Arme": "baut Schulter und Arme gezielt auf – Kraft für Klimmzüge, Liegestütze und stabile Haltung beim Laufen.",
    "Mobility Beine": "hält Hüfte, Oberschenkel und Waden beweglich und beugt Verspannungen und Überlastung vor.",
    "Oberkörper-EMOM": "durchblutet Schulter und Arme und hält die Athletik – in nur {min} Minuten, ohne die Beine zu belasten.",
    "Rad Zone 2": "Ausdauer-Grundlage ohne Aufprall; fördert Erholung und Fettstoffwechsel.",
    "Rad Zone 1": "locker bewegen, damit die Beine durchblutet und erholt werden.",
    "Stairmaster": "stärkt Gelenke und Muskulatur schonend – Ausdauerreiz ohne Aufprall, kräftigt Gesäß und Waden.",
    "Rückwärtsgehen am Berg": "kräftigt die Oberschenkel und schont dabei das Knie.",
    "Nach dem Lauf": "stabilisiert Knie und Achillessehne gegen Überlastung.",
    "Core": "stabiler Rumpf für saubere Technik beim Laufen und Heben.",
    "Sprungübungen": "federnde Beine – verbessert die Laufökonomie.",
    "Plyometrie": "steifere, federnde Sehnen und mehr Schnellkraft – das senkt den Energieverbrauch pro Schritt (bessere Laufökonomie) und macht die Beine robuster. Kleine Dosis, dafür regelmäßig.",
}


def treadmill_interval_km(reps: int, rep_min: int, total_min: int, vo2_kmh: float, z2_kmh: float) -> float:
    """Gelaufene km der Laufband-Intervalle: 12 min einlaufen (9 -> 11 km/h), Intervalle, Pausen mit 7 km/h, den Rest auslaufen."""
    rest = (reps - 1) * vo2_rest_min(rep_min)
    cool = max(0, total_min - 12 - reps * rep_min - rest)
    return (12 * 10 + reps * rep_min * vo2_kmh + rest * 7 + cool * z2_kmh) / 60


def one_set_less(detail: str, exercises: list, why: str):
    """Leichtere Einheit: je Uebung ein Satz weniger (nie unter 1) - in der Liste UND in den Zahlen der Beschreibung (4×30 -> 3×30,
    4 Runden -> 3 Runden), damit nichts doppelt abgezogen wird. Ergebnis: (Beschreibung, Liste, Zusatzfelder der Einheit)."""
    def less(m):
        k, what = max(1, int(m.group(1)) - 1), m.group(2)
        return str(k) + ({" Sätze": " Satz", " Runden": " Runde"}.get(what, what) if k == 1 else what)
    exs = [{**e, "sets": max(1, int(e["sets"]) - 1)} if str(e.get("sets", "")).isdigit() else e for e in exercises]
    intro = why[0].lower() + why[1:]
    if exs == exercises:                                     # nichts abzuziehen (alles 1 Satz)
        return f"{detail} · {intro}: Gewicht etwas runter", exercises, {}
    detail = re.sub(r"(?<![\d–-])(\d+)(×(?=\d)| Sätze\b| Runden\b)", less, detail)
    return (f"{detail} · {intro}: 1 Satz weniger je Übung (schon abgezogen), Gewicht etwas runter", exs,
            {"setsNote": f"{why}: 1 Satz weniger, Gewicht etwas runter"})


def one_block_less(detail: str, exercises: list):
    """Ergo-Bloecke nach der Rueckmeldung "Beine schwer": ein harter Block weniger, in der Liste und in der Beschreibung."""
    blocks = [k for k, e in enumerate(exercises) if re.match(r"Block \d+", e["name"])]
    if len(blocks) < 3:
        return detail, exercises, {}
    n_ = len(blocks)
    exs = [dict(e) for k, e in enumerate(exercises) if k != blocks[-1]]
    exs[blocks[-2]]["rest"] = "-"
    detail = (detail or "").replace(f"{n_} Blöcke", f"{n_ - 1} Blöcke").replace(f"–{n_} Puls", f"–{n_ - 1} Puls")
    return detail, exs, {"setsNote": "Leichte Woche: 1 Block weniger"}


class AllrounderPlanner(pl.Planner):
    def plan_week(self, monday, ctxs, params, today, carry=None):
        """Laufband-Laeufe dauern nach dem angegebenen Tempo ein paar Minuten laenger als mit 6:06 min/km (snug = Plaetze mit der kuerzeren Dauer
        suchen, die Minuten gehen dann vom Puffer nach dem Lauf ab). Kastenspruenge und EMOM an Arbeitstagen liegen wirklich im Studio (studio).
        Beides darf Uhrzeiten verschieben, aber keine Einheit verdraengen und keinen Lauf und kein Krafttraining um mehr als eine Stunde schieben:
        genommen wird der erste Versuch, in dem keine Einheit des Plans ohne beides fehlt (sonst der, dem am wenigsten fehlt)."""
        carry = carry if carry is not None else {}
        if not self.st.get("hybridFrom"):
            return self._plan_week(monday, ctxs, params, today, carry)

        def attempt(snug, studio, ways=True):
            c_, k_ = copy.deepcopy(ctxs), dict(carry)
            res = self._plan_week(monday, c_, params, today, k_, snug, studio, ways)
            return res, c_, k_, {(i, e["unit"]["name"]): (e["start"], e["unit"]["type"]) for i, items in res[0].items() for e in items}

        def fits(old, new):
            return old.keys() <= new.keys() and all(
                s is None or (new[k][0] is not None and (abs(s - new[k][0]) <= 60 or k[1] in ("Plyometrie", "Oberkörper-EMOM") or typ == "core"))
                for k, (s, typ) in old.items())
        base, seen = attempt(True, False, ways=False)[3], []
        for snug, studio in ((False, True), (True, True), (False, False), (True, False)):
            seen.append(attempt(snug, studio))
            if fits(base, seen[-1][3]):
                break
        else:
            seen.append(min(seen, key=lambda t: len(base.keys() - t[3].keys())))
        res, c_, k_, _ = seen[-1]
        for ctx, new in zip(ctxs, c_):
            ctx.__dict__.update(new.__dict__)
        carry.clear()
        carry.update(k_)
        return res

    def _plan_week(self, monday, ctxs, params, today, carry, snug=False, studio=False, ways=True):
        st, lib = self.st, self.lib
        n = 7
        hybrid = bool(st.get("hybridFrom")) and pl.iso(monday) >= str(st["hybridFrom"])          # Hybrid-Wochenmuster ab hybridFrom
        alt_week = hybrid and (monday.isocalendar()[1] % 2 == 1)                                 # ungerade Kalenderwoche: Ergo-Bloecke + Bein-Ausdauer
        indoor = hybrid and bool(st.get("indoor")) and not params.get("outdoor")
        z2_kmh, vo2_kmh = float(st.get("z2Kmh") or 9.0), float(st.get("vo2Kmh") or 13.5)         # Laufband-Tempo
        whole = (lambda x: float(int(x + 0.5))) if hybrid else (lambda x: x)           # Hybrid: nur ganze Kilometer, halbe werden aufgerundet

        def z2_minutes(km):
            """Dauer eines Zone-2-Laufs: auf dem Laufband nach dem angegebenen Tempo (z2Kmh), sonst mit 6:06 min/km."""
            return int(round(km * 60 / z2_kmh)) if indoor else run_minutes(km)
        dates = [c.date for c in ctxs]
        placed = {i: [] for i in range(n)}
        roles: list[set] = [set() for _ in range(n)]
        missing: list[str] = []

        streak_in = int(carry.get("runStreak") or 0) if carry.get("runLast") == pl.iso(dates[0] - timedelta(days=1)) else 0
        easy_only = [c.sick_return_level == "easy" for c in ctxs]
        level = [c.sick_return_level if isinstance(c.sick_return_level, float) else 1.0 for c in ctxs]
        pool = [i for i in range(n) if ctxs[i].kind != "krank" and not easy_only[i]]

        def open_day(i, name):
            """Ergaenzungen nie auf einen vergangenen Tag legen - ausser sie standen dort schon im Plan: dann sind sie damit vergeben."""
            return dates[i] >= today or any(str(x).startswith(name) for x in (self.inputs.get("plannedBefore") or {}).get(pl.iso(dates[i])) or [])
        key_pool = [i for i in pool if level[i] >= 0.85]
        any_injury = any(c.injury_label for c in ctxs)
        phase = params["phase"]
        last_end = {i: None for i in range(n)}

        def commit(i, unit, start, dur, follow=True):
            """follow=False: die naechsten Einheiten des Tages muessen nicht dahinter liegen (z. B. Spruenge kurz vor der Spaetschicht)."""
            placed[i].append({"unit": unit, "start": start, "dur": dur})
            if start is not None:
                ctxs[i].allocate(start, dur)
                if follow:
                    last_end[i] = max(last_end[i] or 0, start + dur)

        def tsuf(start, fasted=False):
            if start is None:
                return ""
            return f" · {min_to_hm(start)} Uhr" + (", nüchtern" if fasted else "")

        all_no_hard = all(c.no_hard for c in ctxs if c.kind != "krank")

        def note_missing(label):
            if label in ("langer Lauf", "VO2max-Intervalle", "Schwellentraining", "schweres Beintraining") and all_no_hard:
                return                                  # bewusst keine harten Einheiten (Einstellung hardFrom)
            if key_pool and not any_injury:
                missing.append(label)

        # ---------------------------------------------------------------- Studio-Regeln
        late_from = int(st.get("lateShiftFromMin", 12 * 60))
        gym_late_ok = bool(st.get("gymOnLateShift"))

        def is_late(i):
            return ctxs[i].shift_start is not None and ctxs[i].shift_start >= late_from

        def at_work(i):
            return ctxs[i].shift_end is not None and not is_late(i)

        def gym_slot(i, dur):
            """Startzeit einer Studio-Einheit: direkt nach der Fruehschicht am Arbeitsort, an Spaetschichten direkt davor, sonst nachmittags."""
            c = ctxs[i]
            if is_late(i) and c.shift_start is not None:
                start = c.shift_start - 20 - dur
                return start if start - c.travel - 15 >= max(st["dayStartMin"], 9 * 60) else None
            if at_work(i):
                start = c.shift_end + 20
                return start if start + dur + c.travel <= st["dayEndMin"] + 30 else None
            return self.slot_run(c, dur)

        def ensure_depart(i, begin):
            """Studio vor der Spaetschicht: so frueh losfahren, dass er zum Beginn da ist (Fahrzeit + 10 min, auf 5 min abgerundet)."""
            c = ctxs[i]
            leave = (begin - c.travel - 10) // 5 * 5
            if c.leave is None or leave >= c.leave:
                return
            c.allocate(leave, c.leave - leave)
            c.leave = leave
            c.depart = min(c.depart, leave) if c.depart is not None else leave
            c.focus_prefix = re.sub(r"Abfahrt \d{2}:\d{2}( \(Studio vor der Schicht\))?", f"Abfahrt {min_to_hm(leave)} (Studio vor der Schicht)", c.focus_prefix, count=1)

        home = {i: c.shift_end + c.travel for i, c in enumerate(ctxs) if at_work(i)}          # Rueckkehr nach der Schicht (mit Studio danach entsprechend spaeter)

        def ensure_return(i, end):
            """Studio nach der Fruehschicht: der Heimweg beginnt erst danach, die Zeit ist bis dahin belegt."""
            c, back = ctxs[i], end + ctxs[i].travel
            if back > home[i]:
                c.allocate(home[i], back - home[i])
                home[i] = back

        def in_studio(i, start):
            """Liegt dieser Beginn wirklich im Studio an der Arbeit? (vor der Spaetschicht nach der Ankunft, nach der Fruehschicht vor dem Heimweg)"""
            c = ctxs[i]
            if start is None:
                return False
            if is_late(i):
                return c.leave is not None and c.leave + c.travel <= start < c.shift_start
            return i in home and c.shift_end <= start < home[i]

        def place_text(i, start):
            return "" if not in_studio(i, start) else (" · im Studio direkt vor der Schicht" if is_late(i) else " · im Studio direkt nach der Schicht")

        def studio_end(i):
            """Wann die letzte Studio-Einheit nach der Fruehschicht fertig ist."""
            return max([e["start"] + e["dur"] for e in placed[i] if in_studio(i, e["start"])] or [0]) or None

        def after_shift_slot(i, dur):
            """Kleine Einheit im Studio nach der Fruehschicht, hinter dem, was dort schon liegt - None, wenn dafuer keine Zeit ist."""
            start = -(-max(ctxs[i].shift_end + 20, (studio_end(i) or 0) + 5) // 5) * 5
            back = start + dur + ctxs[i].travel
            if any(ctxs[i].shift_end <= b0 < start + dur for b0, _ in ctxs[i].busy):          # danach steht schon ein Termin an
                return None
            if back > st["dayEndMin"] + 30 or any(e["start"] is not None and start < e["start"] + e["dur"] and e["start"] < back and not in_studio(i, e["start"]) for e in placed[i]):
                return None
            ensure_return(i, start + dur)
            return start

        fast_ramp = st.get("returnRamp") == "fast"      # Kraft bleibt normal, nur die Ausdauer steigt langsam
        forced = {}
        for d_iso, kind in (st.get("gymForce") or {}).items():
            try:
                fd = pl.parse_date(d_iso)
            except Exception:
                continue
            if fd in dates and kind in ("Push", "Pull") and ctxs[dates.index(fd)].kind != "krank":
                forced[dates.index(fd)] = kind

        def gym_ok(i, dur=60, min_level=0.7, allow_easy=False):
            usable = i in pool or (allow_easy and (i in forced or fast_ramp) and ctxs[i].kind != "krank")
            lv = 1.0 if fast_ramp else level[i]
            return (usable and lv >= min_level and (gym_late_ok or not is_late(i) or i in forced)
                    and not ctxs[i].no_gym and gym_slot(i, dur) is not None)

        # ---------------------------------------------------------------- Auswahlhelfer
        def choose(key, cands, dur, slot_fn, penalty=None):
            best = None
            for i in cands:
                start = slot_fn(ctxs[i], dur)
                if start is None:
                    continue
                score = ctxs[i].largest_window() + pref_bonus(key, i) - (penalty(i) if penalty else 0)
                if start >= 18 * 60:
                    score -= 200
                if best is None or score > best[0]:
                    best = (score, i)
            return best[1] if best else None

        def carry_gap(kind, i):
            """Tage seit der letzten Einheit dieser Art in der Vorwoche (None = unbekannt)."""
            last = carry.get(kind)
            return None if not last else (dates[i] - pl.parse_date(last)).days

        def adj(i, others, w):
            return sum(w for o in others if o is not None and abs(i - o) == 1)

        def carry_hard_pen(i, w=2500):
            last = carry.get("hardLast")
            return w if last and (dates[i] - pl.parse_date(last)).days == 1 else 0

        # ---------------------------------------------------------------- Kraft: Soll je Phase
        want = {"Push": 2, "Pull": 2, "Legs": 1}
        if phase == "wettkampf":
            want = {"Push": 1, "Pull": 1, "Legs": 0}
        if params.get("skipHeavy") or pl.iso(monday) in (st.get("noLegsWeeks") or []):
            want["Legs"] = 0
        legs_force_idx = [i for i in range(n) if pl.iso(dates[i]) in (st.get("legsForce") or [])]
        if legs_force_idx and phase != "wettkampf":
            want["Legs"] = 1                          # ausdruecklich gewuenschte schwere Beine
        if any(c.sick_return_level is not None for c in ctxs) and st.get("returnRamp") != "fast":
            want["Pull"] = min(want["Pull"], 1)       # Wiedereinstieg: Push 2x, Pull nur 1x in dieser Woche
        light_week = params["recovery"] or params["factor"] < 0.85 or phase in ("taper", "erholung", "wettkampf")
        legs_libkey, legs_name = "heavyLegs", "Schweres Beintraining"
        if hybrid:
            want["Push"] = want["Pull"] = 0                  # Hybrid: statt Push/Pull Oberkoerper-EMOM
            legs_libkey, legs_name = "heavyLegsHybrid", "Schweres Beintraining"
        gym_dur = {"Push": int((lib.get("push") or {}).get("durationMin") or 60),
                   "Pull": int((lib.get("pull") or {}).get("durationMin") or 60),
                   "Legs": int((lib.get(legs_libkey) or {}).get("durationMin") or 65)}
        if light_week:
            gym_dur["Push"] = gym_dur["Pull"] = min(gym_dur["Push"], 45)

        # ---------------------------------------------------------------- 1.-4. harte Tage + Beine gemeinsam waehlen
        # Lange Einheit, VO2max, Schwelle und Beintag haengen voneinander ab (Abstand!). Statt nacheinander
        # zu raten, werden alle Kombinationen bewertet und die beste genommen.
        long_km = params["longKm"]
        long_dur = run_minutes(long_km) + 10
        reps = params["intervalReps"]
        thr = params["thresholdMin"]
        iv_dur = interval_total_min(reps, params["vo2Min"]) if reps >= 3 else 0
        want_long, want_vo2, want_thr = phase != "wettkampf" and not params.get("bWeek") == 1, reps >= 3, bool(thr)
        hp = (st.get("hardPlan") or {}).get(pl.iso(monday))          # Wiedereinstieg: nur die genannten harten Einheiten ("long", "vo2", "ergo", "legs", "endu")
        if hp is not None:
            want_long = want_long and "long" in hp
            want_vo2 = want_vo2 and "vo2" in hp
            want_thr = want_thr and "ergo" in hp
            if "legs" not in hp:
                want["Legs"] = 0
        endu_allowed = hp is None or "endu" in hp
        win = [c.largest_window() for c in ctxs]
        week_has_work = any(c.shift_end is not None for c in ctxs if c.kind != "krank")
        equip_work = hybrid and bool(st.get("equipWorkDays")) and week_has_work       # Geraete nur an Arbeitstagen (dort ist das Studio)

        def work_ok(c):
            return (not equip_work) or c.shift_end is not None
        MISSING = -6000
        endu_cands: list = []
        if hybrid and phase != "wettkampf" and endu_allowed and not params.get("skipHeavy") and want["Legs"] and not params.get("noEndu"):
            e_dur = int((lib.get("legEndurance") or {}).get("durationMin") or 70)
            endu_cands = [j for j in key_pool if not ctxs[j].no_legs and not ctxs[j].no_gym and level[j] >= 0.85 and gym_ok(j, e_dur, 0.85)]

        def best_endu(i, L, V, T):
            """Bester Tag fuer die Bein-Ausdauer zu gegebenen harten Tagen: Abstand zu den schweren Beinen, nicht vor VO2/Ergo, nicht neben dem Ergo-Tag."""
            out = None
            for j in endu_cands:
                if j in (L, V, T, i) or abs(j - i) < 2:
                    continue
                v = win[j] / 100
                if V is not None and j + 1 == V:
                    v -= 2500
                if T is not None and abs(j - T) == 1:
                    v -= 2500
                if L is not None and j + 1 == L:
                    v -= 60                             # Bein-Ausdauer am Tag vor dem langen Lauf: gewollt (muede Beine), aber nur zweite Wahl
                g_ = carry_gap("Legs", j)
                if g_ is not None and g_ < 3:
                    v -= 300
                if out is None or v > out[0]:
                    out = (v, j)
            return out

        def base_score(key, i, start, extra=0):
            sc = win[i] + pref_bonus(key, i) - extra
            return sc - 200 if start >= 18 * 60 else sc

        def opts(want_it, key, dur, slot_fn, extra_pen, ok):
            out = {}
            if not want_it:
                return out
            for i in key_pool:
                if not ok(ctxs[i]):
                    continue
                st_ = slot_fn(ctxs[i], dur)
                if st_ is not None:
                    out[i] = base_score(key, i, st_, extra_pen(i))
            return out

        def streak_pen(i):
            return 3000 if i == 0 and streak_in >= 2 else 0          # kein dritter Lauftag in Folge ueber den Wochenwechsel

        wished_run_days = set(st.get("runKmDay") or {}) | set(st.get("runForceDays") or [])        # ausdruecklich gewuenschte (kuerzere) Laeufe
        long_opts = opts(want_long, "long", long_dur, self.slot_long, lambda i: carry_hard_pen(i, 1500) + streak_pen(i),
                         lambda c: not c.no_run and not c.no_hard and pl.iso(c.date) not in wished_run_days)
        vo2_opts = opts(want_vo2, "vo2", iv_dur, self.slot_run, lambda i: carry_hard_pen(i) + streak_pen(i),
                        lambda c: not c.no_run and not c.no_hard and (pl.iso(c.date) not in wished_run_days or pl.iso(c.date) in (st.get("vo2Track") or {})))
        thr_opts = opts(want_thr, "thr", threshold_total_min(thr) if thr else 0, self.slot_bike_pm, lambda i: carry_hard_pen(i),
                        lambda c: not c.no_hard and work_ok(c) and pl.iso(c.date) not in wished_run_days and pl.iso(c.date) not in (st.get("noThrDays") or []))
        track_idx = [i for i in range(n) if pl.iso(dates[i]) in (st.get("vo2Track") or {})]
        for ti_ in track_idx:
            if ti_ in vo2_opts:
                vo2_opts = {ti_: vo2_opts[ti_]}               # ausdruecklich gewuenschter Tag fuer die 400-m-Intervalle auf der Bahn
                break
        long_force = [i for i in range(n) if pl.iso(dates[i]) in (st.get("longForce") or []) and i in long_opts]
        if long_force:
            long_opts = {long_force[0]: long_opts[long_force[0]]}        # ausdruecklich gewuenschter Tag fuer den langen Lauf
        sim_iso = params.get("bSimDate")
        if sim_iso and params.get("bLaps"):
            sim_i = next((i for i in range(n) if pl.iso(dates[i]) == sim_iso), None)
            if sim_i is not None and sim_i in long_opts:
                long_opts = {sim_i: long_opts[sim_i]}            # ausdruecklich gewuenschter Tag (z. B. mit Freunden)
        legs_opts = {}
        if want["Legs"]:
            for i in key_pool:
                if not ctxs[i].no_legs and i not in forced and (i in legs_force_idx or pl.iso(dates[i]) not in wished_run_days) and gym_ok(i, gym_dur["Legs"], 0.85):     # ausdruecklich gewuenschter Push/Pull-Tag geht vor
                    legs_opts[i] = base_score("legs", i, gym_slot(i, gym_dur["Legs"]))
            for fi in legs_force_idx:
                if fi in legs_opts:
                    legs_opts = {fi: legs_opts[fi]}               # der gewuenschte Tag, wenn er machbar ist
                    break

        def cyc_adj(a, b):
            return a is not None and b is not None and (a - b) % 7 in (1, 6)

        def legs_penalty(i, L, V, T):
            pen = 0
            hard = [h for h in (L, V, T) if h is not None]
            if any((h - i) % 7 == 1 for h in hard):
                pen += 3000                            # Beine am Tag vor einer harten Einheit
            if L is not None and (i - L) % 7 == 1:
                pen += 800                             # Tag nach dem langen Lauf
            if V is not None and (i - V) % 7 == 1:
                pen += 500
            if T is not None and (i - T) % 7 == 1:
                pen += 1200 if hybrid else 100              # Hybrid: nach dem Ergo-Tag keine schweren Beine direkt dahinter
            gap = carry_gap("Legs", i)
            if gap is not None and gap < 5:
                pen += 300
            return pen

        best = None
        for L in ([] if long_force else [None]) + sorted(long_opts):
            for V in [None] + sorted(vo2_opts):
                if V is not None and V == L:
                    continue
                for T in [None] + sorted(thr_opts):
                    if T is not None and T in (L, V):
                        continue
                    sc = 0
                    sc += long_opts[L] if L is not None else (MISSING if want_long and long_opts else 0)
                    sc += vo2_opts[V] if V is not None else (MISSING if want_vo2 and vo2_opts else 0)
                    sc += thr_opts[T] if T is not None else (MISSING if want_thr and thr_opts else 0)
                    if cyc_adj(V, L):
                        sc -= 3000
                    if cyc_adj(T, V):
                        sc -= 3000
                    if cyc_adj(T, L):
                        sc -= 2500
                    legs_best = None
                    if want["Legs"] and legs_opts:
                        for i, base_sc in legs_opts.items():
                            if i in (L, V, T):
                                continue
                            v = base_sc - legs_penalty(i, L, V, T)
                            e_pick = None
                            if endu_cands:
                                e_pick = best_endu(i, L, V, T)
                                v += e_pick[0] if e_pick else -1500
                            if legs_best is None or v > legs_best[0]:
                                legs_best = (v, i, e_pick[1] if e_pick else None)
                        sc += legs_best[0] if legs_best else MISSING
                    if best is None or sc > best[0]:
                        best = (sc, L, V, T, legs_best[1] if legs_best else None, legs_best[2] if legs_best else None)
        li, ii, ti, legs_day = (best[1], best[2], best[3], best[4]) if best else (None, None, None, None)
        endu_pre = best[5] if best and len(best) > 5 else None
        if li is not None:
            roles[li].add("long_run")
        elif want_long:
            note_missing("langer Lauf")
        if ii is not None:
            roles[ii].add("intervals")
        elif want_vo2:
            note_missing("VO2max-Intervalle")
        if ti is not None:
            roles[ti].add("threshold")
        elif want_thr:
            note_missing("Schwellentraining")
        if legs_day is not None:
            roles[legs_day].add("heavy_legs")
        elif want["Legs"]:
            note_missing("schweres Beintraining")
        hard_days = {d for d in (li, ii, ti) if d is not None}

        # ---------------------------------------------------------------- 5. Push / Pull
        # Ein Studio-Tag nach der Fruehschicht, an dem auch ein harter Lauf ansteht, wuerde den Lauf hinter die Kraft schieben (Lauf kommt zuerst)
        free_gym = [i for i in range(n) if i != legs_day and gym_ok(i, 45, 0.5, allow_easy=True)
                    and not (i in (li, ii) and at_work(i))
                    and not (i == li and params.get("bLaps"))]         # am Tag der Backyard-Simulation kein Krafttraining danach
        forced_push = {i for i, k in forced.items() if k == "Push" and i in free_gym}
        forced_pull = {i for i, k in forced.items() if k == "Pull" and i in free_gym}
        free_pull = [i for i in free_gym if not ctxs[i].no_pull]

        def spaced(days, kind):
            if len(days) == 2 and abs(days[0] - days[1]) < MIN_GAP:
                return False
            for d in days:
                g = carry_gap(kind, d)
                if g is not None and g < MIN_GAP:
                    return False
            return True

        def combos(pool_days, k, kind):
            if k == 0:
                yield ()
                return
            for c in itertools.combinations(pool_days, k):
                if spaced(list(c), kind):
                    yield c

        def pref_cost(days, key):
            targets = PREF[key]
            ds = sorted(days)
            ts = sorted(targets[:len(ds)])
            return sum(abs(a - b) for a, b in zip(ds, ts)) * 12

        best = None
        for attempt in (0, 1):
            if attempt == 1:
                if best is not None or not (forced_push or forced_pull):
                    break
                forced_push, forced_pull = set(), set()      # Wunschtage nicht machbar (Abstand/Belegung) -> normal planen
            for np_, nl in ((want["Push"], want["Pull"]), (want["Push"], max(0, want["Pull"] - 1)),
                            (max(0, want["Push"] - 1), want["Pull"]), (max(0, want["Push"] - 1), max(0, want["Pull"] - 1)),
                            (min(1, want["Push"]), 0), (0, min(1, want["Pull"]))):
                if np_ == 0 and nl == 0:
                    continue
                for pu in combos(free_gym, np_, "Push"):
                    if not forced_push <= set(pu):
                        continue
                    for pl_ in combos([d for d in free_pull if d not in pu], nl, "Pull"):
                        if not forced_pull <= set(pl_):
                            continue
                        cost = pref_cost(pu, "push") + pref_cost(pl_, "pull")
                        # Abwechselnd Push/Pull (auch ueber den Wochenwechsel): zwei gleiche Einheiten hintereinander kosten viel
                        seq = sorted([(d, "Push") for d in pu] + [(d, "Pull") for d in pl_])
                        last_kind = None
                        lp, lq = carry.get("Push"), carry.get("Pull")
                        if lp or lq:
                            last_kind = "Push" if (lp or "") >= (lq or "") else "Pull"
                        prev = last_kind
                        for _d, k in seq:
                            if prev is not None and prev == k:
                                cost += 120
                            prev = k
                        # harte Ausdauer am selben Tag ist ok (Oberkoerper), aber Beine-Tag und Folgetag leicht meiden
                        cost += sum(15 for d in pu + pl_ if legs_day is not None and d == legs_day + 1)
                        key = (-(np_ + nl), cost)
                        if best is None or key < best[0]:
                            best = (key, pu, pl_)
                if best is not None and -best[0][0] == want["Push"] + want["Pull"]:
                    break
        push_days, pull_days = (best[1], best[2]) if best else ((), ())
        for d in push_days:
            roles[d].add("push")
        for d in pull_days:
            roles[d].add("pull")
        if len(push_days) < want["Push"] or len(pull_days) < want["Pull"]:
            note_missing("Push/Pull (kein freier Studio-Tag)")

        # ---------------------------------------------------------------- 6. lockere Laeufe
        n_run_target = 1 if phase == "wettkampf" else params["runDays"]
        if any(easy_only) and n_run_target > 3:
            n_run_target = 3          # erste Woche nach der Krankheit: drei Laeufe, dazwischen Rad (abwechselnd statt Laufen am Stueck)
        n_easy = max(0, n_run_target - (1 if li is not None else 0) - (1 if ii is not None else 0))
        wished_run = set(st.get("runKmDay") or {}) | set(st.get("runForceDays") or [])
        forced_runs = {i for i in range(n) if pl.iso(dates[i]) in wished_run and i in pool
                       and i not in (li, ii, ti, legs_day) and not ctxs[i].no_run}
        n_easy = max(0, n_easy - len(forced_runs))          # ausdruecklich gewuenschte Lauftage zaehlen zu den Laeufen der Woche
        z2_km = params["z2Km"]
        try:
            rwf = float((st.get("returnWeeks") or {}).get(pl.iso(monday)) or 1.0)
        except (TypeError, ValueError):
            rwf = 1.0
        run_floor = 3.0 if rwf < 1 else 4.0                      # Wiedereinstieg nach einer Pause: auch kuerzere lockere Laeufe
        if rwf < 1:
            z2_km = max(3.0, round(z2_km * rwf * 2) / 2)
        easy_min = float(params.get("easyMin") or 0)
        if easy_min:
            run_floor = max(run_floor, easy_min)                  # Wochenplan: lockere Laeufe mindestens so lang
            z2_km = max(z2_km, easy_min)
        easy_days: list[int] = []

        def easy_pen(i):
            pen = 0
            if li is not None and (i - li) % 7 == 1:
                pen += 1500                            # Back-to-Back nach dem langen Lauf vermeiden (Gelenke)
            if li is not None and i + 1 == li:
                pen += 150                             # kurzer lockerer Lauf am Tag davor ist ok
            if ii is not None and i - 1 == ii:
                pen += 200
            if i == legs_day:
                pen += 400
            if ti is not None and i == ti:
                pen += 1000
            if i in push_days or i in pull_days:
                pen += 20
            return pen

        # Alle Kombinationen bewerten: Laufen und Rad moeglichst abwechselnd (keine Laufserien an Folgetagen)
        km_min = max(run_floor, round(z2_km * 0.7 * 2) / 2)
        hard_runs = {d for d in (li, ii) if d is not None} | forced_runs

        rdays = int(params.get("runDays") or 0)
        c_easy, c_len3 = (1200, 3000)
        if hybrid:                                              # mehr Lauftage (Backyard-Aufbau): Folgetage sind dann unvermeidlich
            c_easy, c_len3 = (300, 700) if rdays >= 5 else ((700, 2000) if rdays == 4 else (1200, 3000))

        def run_penalty(combo):
            """Laufserien: nie drei Lauftage hintereinander; zwei lockere Laeufe hintereinander vermeiden (auch ueber den Wochenwechsel)."""
            easy = set(combo)
            carried = {-1 - k for k in range(streak_in)}
            days = sorted(easy | hard_runs | carried)
            pen = 0
            run_len = 1
            for a, b in zip(days, days[1:]):
                if b - a == 1:
                    run_len += 1
                    pen += c_easy if (a in easy or a in carried) and b in easy else 150
                    if run_len >= 3:
                        pen += c_len3
                    if run_len >= 4 and hybrid:
                        pen += 4000
                else:
                    run_len = 1
            return pen
        cand_scores = {}
        for i in pool:
            if i in (li, ii, ti, legs_day) or i in forced_runs or ctxs[i].no_run or level[i] < 0.5:
                continue
            st_ = self.slot_run(ctxs[i], run_minutes(km_min) + 10)
            if st_ is None:
                continue
            sc = ctxs[i].largest_window() + pref_bonus("ezrun", i) - easy_pen(i)
            cand_scores[i] = sc - 200 if st_ >= 18 * 60 else sc
        if n_easy > 0:
            k_take = min(n_easy, len(cand_scores))
            best_combo = None
            # lieber einen lockeren Lauf weniger als drei Lauftage hintereinander (kostet 2500 je fehlendem Lauf)
            for k in range(k_take, max(-1, k_take - 2), -1):
                for combo in itertools.combinations(sorted(cand_scores), k):
                    total = sum(cand_scores[i] for i in combo) - run_penalty(combo) - 2500 * (k_take - k)
                    if best_combo is None or total > best_combo[0]:
                        best_combo = (total, combo)
            if best_combo is not None:
                easy_days = sorted(best_combo[1], key=lambda i: -cand_scores[i])
            if len(easy_days) < n_easy and key_pool and not any_injury:
                note_missing("lockerer Lauf")
            for ci in easy_days:
                roles[ci].add("easy_run")
        for i in range(n):                                   # Tage mit ausdruecklich gewuenschter Lauflaenge sind Lauftage
            if ((pl.iso(dates[i]) in (st.get("runKmDay") or {}) or pl.iso(dates[i]) in (st.get("runForceDays") or []))
                    and i in pool and i not in easy_days
                    and i not in (li, ii, ti, legs_day) and not ctxs[i].no_run):
                easy_days.append(i)
                roles[i].add("easy_run")
        easy_km = {easy_days[k]: (z2_km if k == 0 else max(run_floor, round(z2_km * 0.7 * 2) / 2)) for k in range(len(easy_days))}
        b2b_idx = None
        b2b_km = float(params.get("b2bKm") or 0)
        if b2b_km and li is not None:                         # zweiter langer Lauf direkt vor/nach dem langen Lauf (muede Beine)
            for d2 in (li + 1, li - 1):
                if 0 <= d2 < n and d2 in pool and not ctxs[d2].no_run and d2 not in (ii, ti, legs_day, li) and level[d2] >= 0.85:
                    if ii is not None and abs(d2 - ii) == 1:
                        continue                                   # nicht neben den Intervallen
                    run_set = set(easy_days) | {li} | ({ii} if ii is not None else set()) | {d2}
                    longest = cur = 0
                    for k_ in range(-3, n + 3):
                        cur = cur + 1 if k_ in run_set else 0
                        longest = max(longest, cur)
                    if longest >= 4:
                        continue                                   # nie vier Lauftage hintereinander
                    b2b_idx = d2
                    break
            if b2b_idx is not None:
                if b2b_idx not in easy_days:
                    if easy_days:
                        gone = easy_days.pop()                 # die Lauftage der Woche bleiben gleich: der schwaechste lockere Lauf entfaellt
                        roles[gone].discard("easy_run")
                        easy_km.pop(gone, None)
                    easy_days.append(b2b_idx)
                    roles[b2b_idx].add("easy_run")
                easy_km[b2b_idx] = b2b_km
        for ci in easy_days:
            try:
                want_km = (st.get("runKmDay") or {}).get(pl.iso(dates[ci]))
                if want_km:
                    easy_km[ci] = float(want_km)                    # ausdruecklich gewuenschte Lauflaenge fuer diesen Tag
            except Exception:
                pass

        # ---------------------------------------------------------------- 6b. Hybrid: Bein-Ausdauer, Schulter/Arme, Oberkoerper-EMOM (3x)
        upper_days: list[int] = []
        endu_day = None
        arms_day = None
        if hybrid and phase != "wettkampf":
            gym_dur["Endu"] = int((lib.get("legEndurance") or {}).get("durationMin") or 70)
            gym_dur["Arms"] = int((lib.get("armsHybrid") or {}).get("durationMin") or 40)
            hard_set = {d for d in (li, ii, ti) if d is not None}

            def endu_ok(i):
                return (i not in hard_set and i != legs_day and not ctxs[i].no_legs and not ctxs[i].no_gym and level[i] >= 0.85
                        and (legs_day is None or abs(i - legs_day) >= 2)
                        and gym_ok(i, gym_dur["Endu"], 0.85))

            def escore(i):
                g_ = carry_gap("Legs", i)
                return (ctxs[i].largest_window() / 100 - (30 if i in easy_days else 0) - (15 if (i - 1) in hard_set else 0)
                        - (60 if (i + 1) in hard_set else 0) - (60 if ti is not None and (i + 1) == ti else 0)
                        - (12 if legs_day is not None and abs(i - legs_day) == 2 else 0)
                        - (10 if g_ is not None and g_ < 3 else 0))
            ecands = [i for i in pool if endu_ok(i)] if (not params.get("skipHeavy") and endu_allowed) else []
            strict = [i for i in ecands if (ii is None or i + 1 != ii) and (ti is None or abs(i - ti) != 1)]
            ecands = strict or ecands                     # lieber keine Nachbarschaft zu VO2/Ergo; nur wenn es gar nicht anders geht
            if endu_pre is not None and endu_pre in ecands + [endu_pre]:
                ecands = [endu_pre]                       # gemeinsam mit den harten Tagen und den schweren Beinen gewaehlt
            if ecands:
                endu_day = max(ecands, key=escore)
                roles[endu_day].add("legs_endu")
            elif not params.get("skipHeavy") and endu_allowed:
                note_missing("Bein-Ausdauer-Tag")

            def arms_ok(i):
                return (i != ti and i not in (legs_day, endu_day) and not ctxs[i].no_gym and level[i] >= 0.85
                        and gym_ok(i, gym_dur["Arms"], 0.85))

            def ascore(i):
                return (ctxs[i].largest_window() / 100 + (8 if i in easy_days else 0) - (10 if i in (li, ii) else 0)
                        - (8 if endu_day is not None and abs(i - endu_day) == 1 else 0))
            acands = [i for i in pool if arms_ok(i)]
            if acands:
                arms_day = max(acands, key=ascore)
                roles[arms_day].add("arms")
            else:
                note_missing("Schulter/Arme")

            ucands = [i for i in pool if i != ii and not ctxs[i].no_gym and level[i] >= 0.85]
            if arms_day is not None:
                ucands = [i for i in ucands if i != arms_day] or ucands          # Schulter/Arme und Oberkoerper-EMOM nie am selben Tag (nur wenn es gar nicht anders geht)

            def uscore(i):
                return ((10 if i in (legs_day, endu_day) else 0) + (6 if i in easy_days else 0) - (8 if i == ti else 0) - (20 if i == arms_day else 0)
                        + ctxs[i].largest_window() / 100)
            best_u = None
            for k_ in (3, 2, 1):
                for combo in itertools.combinations(sorted(ucands), k_):
                    if all(b_ - a_ >= 2 for a_, b_ in zip(combo, combo[1:])):          # nie zwei EMOM-Tage hintereinander
                        v = sum(uscore(x) for x in combo)
                        if best_u is None or v > best_u[0]:
                            best_u = (v, list(combo))
                if best_u is not None:
                    break
            if best_u is not None:
                upper_days = best_u[1]
            for d_ in upper_days:
                roles[d_].add("upper_emom")

        easy_km = {k_: whole(v_) for k_, v_ in easy_km.items()}
        ergo_light_days = set()
        if hybrid:
            for i in range(n):
                if pl.iso(dates[i]) in (st.get("ergoForce") or []) and i in pool and i not in (li, ii, ti, legs_day, endu_day):
                    ergo_light_days.add(i)
                    roles[i].add("ergo_light")
            if params.get("ergoLight") and ti is None and not ergo_light_days and phase != "wettkampf" and params.get("bWeek") != 1:
                taken_ = {d for d in (li, ii, legs_day, endu_day) if d is not None}

                def el_score(i):
                    near_legs = any(abs(i - t_) == 1 for t_ in (legs_day, endu_day) if t_ is not None)
                    return ctxs[i].largest_window() / 100 - (30 if i in easy_days else 0) - (12 if i in upper_days else 0) - (40 if near_legs else 0)
                el_c = [i for i in pool if i not in taken_ and level[i] >= 0.85 and open_day(i, "Ergo-Blöcke (leicht)") and work_ok(ctxs[i])
                        and (i + 1) not in (li, ii) and (i - 1) != ii]
                if el_c:
                    el_day = max(el_c, key=el_score)
                    ergo_light_days.add(el_day)
                    roles[el_day].add("ergo_light")

        # ---------------------------------------------------------------- 7. Studio direkt nach der Schicht
        gym_start, gym_block = {}, {}
        # Beine ergaenzend: knieschonende Zusatz-Beinkraft nach Push/Pull, max. 2x pro Woche, nie direkt vor/nach schweren Beinen oder vor harten Laeufen
        acc_dur = int((lib.get("legAccessory") or {}).get("durationMin") or 25)
        acc_days: set = set()
        if st.get("legAccessory") and phase == "aufbau" and not light_week and not params.get("skipHeavy"):
            taken: list[int] = []
            for d in sorted(list(push_days) + list(pull_days)):
                ok = (not ctxs[d].no_legs and not ctxs[d].no_gym and open_day(d, "Beine ergänzend") and level[d] >= 0.85
                      and (legs_day is None or abs(d - legs_day) > 1)
                      and (d + 1) not in hard_days and all(abs(d - t) >= 2 for t in taken))
                gap = carry_gap("Legs", d)
                if ok and (gap is None or gap >= 2):
                    taken.append(d)
                    acc_days.add(d)
                    if len(taken) >= 2:
                        break
        pre_minis = {pl.parse_date(k): v for k, v in (st.get("preMini") or {}).items() if isinstance(v, list)}
        pre_durs = {"Rückwärtsgehen am Berg": 10, "Stairmaster (15 min)": 15}
        premini_total: dict[int, int] = {}
        for d in list(push_days) + list(pull_days) + ([legs_day] if legs_day is not None else []) + [x for x in (endu_day, arms_day) if x is not None]:
            kind = "Push" if d in push_days else ("Pull" if d in pull_days else ("Endu" if d == endu_day else ("Arms" if d == arms_day else "Legs")))
            block = gym_dur[kind] + (acc_dur + 5 if d in acc_days else 0)
            pre_total = 0
            if dates[d] in pre_minis and kind in ("Push", "Pull"):
                names_ = [n for n in pre_minis[dates[d]] if n in pre_durs]
                pre_total = sum(pre_durs[n] for n in names_) + 5 * len(names_)
            gym_block[d] = block
            gym_start[d] = gym_slot(d, block + pre_total)
            if gym_start[d] is not None and pre_total:
                gym_start[d] += pre_total                               # Krafttraining beginnt nach den Mini-Einheiten
                premini_total[d] = pre_total
            if gym_start[d] is not None and is_late(d):
                ensure_depart(d, gym_start[d] - premini_total.get(d, 0))
            if gym_start[d] is not None and at_work(d):
                ensure_return(d, gym_start[d] + block)

        # ---------------------------------------------------------------- Plyometrie: 2x pro Woche auf frischen Beinen (EMOM-/Arbeitstage ohne Beintag, ohne harte Einheit)
        plyo_days: list[int] = []
        if (hybrid and st.get("plyoFrom") and pl.iso(monday) >= str(st["plyoFrom"]) and phase != "wettkampf" and params.get("bWeek") != 1
                and not params.get("skipHeavy") and not params.get("outdoor")):
            banned_ = {d for d in (legs_day, endu_day, li, ii, ti) if d is not None}
            pc = [d for d in range(n) if d in pool and d not in banned_ and not ctxs[d].no_hard and level[d] >= 0.85 and open_day(d, "Plyometrie")]
            want_p = int(st.get("plyoPerWeek") or 2)
            best_p = None
            for k_ in range(min(want_p, len(pc)), 0, -1):
                for combo in itertools.combinations(pc, k_):
                    if any(b_ - a_ < 2 for a_, b_ in zip(combo, combo[1:])):
                        continue
                    v = sum((5 if d in upper_days or at_work(d) else 0) - (4 if d in easy_days else 0) + ctxs[d].largest_window() / 200 for d in combo) + sum(min(b_ - a_, 3) for a_, b_ in zip(combo, combo[1:]))
                    if best_p is None or v > best_p[0]:
                        best_p = (v, list(combo))
                if best_p is not None:
                    break
            plyo_days = best_p[1] if best_p else []

        # Spruenge der Woche: erst nur Seil, spaeter mit Kasten, dann Ausfallschritte
        wk_in = max(0, (monday - pl.parse_date(st["plyoFrom"])).days // 7) if plyo_days else 0
        gentle = params["deload"] or light_week or params.get("bWeek") == 2
        plyo_box = bool(plyo_days) and wk_in >= 2 and not gentle
        plyo_dur = 6 if not plyo_box else (9 if wk_in < 8 else 10)

        # ---------------------------------------------------------------- Einheiten je Tag
        core_home_day = None
        core_gym_day = None
        want_core = int(st.get("coreSessions", 2) or 0)
        forced_core = sum(1 for k_, spec_ in (st.get("miniForce") or {}).items()
                          if isinstance(spec_, dict) and "Core (Studio)" in (spec_.get("units") or []) and any(pl.iso(dt_) == k_ for dt_ in dates))
        want_core = max(0, want_core - forced_core)               # ausdruecklich gewuenschtes Core an einem Tag zaehlt zu den Core-Einheiten der Woche
        if want_core >= 1 and phase != "wettkampf":
            # Studio-Core: an einem Studio-Tag (Pull bevorzugt), direkt hinter der Einheit
            gym_days = [d for d in list(pull_days) + list(push_days) + ([arms_day] if arms_day is not None else []) if not ctxs[d].no_core and open_day(d, "Core")]
            # Core zu Hause: Tag ohne Studio und ohne harte Einheit
            cands = [i for i in pool if i not in gym_start and i not in hard_days and not ctxs[i].no_core and level[i] >= 0.7 and open_day(i, "Core")]
            # Regel: die beiden Core-Einheiten liegen mindestens 3 Tage auseinander (Bauch/Rumpf brauchen Erholung), sonst 2 Tage
            core_gym_day = None
            for min_gap in (3, 2, 0):
                for gd in gym_days:
                    near = [c for c in cands if abs(c - gd) >= min_gap]
                    if near:
                        core_gym_day, core_home_day = gd, choose("core_home", near, 12, self.slot_core)
                        break
                if core_gym_day is not None and core_home_day is not None:
                    break
            if core_gym_day is None and gym_days:
                core_gym_day = gym_days[0]
            if core_home_day is None:
                core_home_day = choose("core_home", cands, 12, self.slot_core)
            if want_core == 1 and core_home_day is not None:
                core_gym_day = None
            if pl.iso(monday) in (st.get("coreStudioOffWeeks") or []):
                core_gym_day = None                          # diese Woche kein Core im Studio (Core zu Hause bleibt)

        # ---------------------------------------------------------------- Abfahrt und Heimweg an Studio-Tagen (die Tage stehen jetzt fest)
        if ways and core_gym_day is not None and is_late(core_gym_day) and gym_start.get(core_gym_day) is not None:
            # Core direkt nach der Kraft: vor der Spaetschicht muss beides fertig sein (10 min vorher), sonst reicht das Core in die Schicht
            d, core_min = core_gym_day, int((lib.get("coreHybrid" if hybrid else "coreGym") or {}).get("durationMin") or 15)
            s_ = min(gym_start[d], (ctxs[d].shift_start - 10 - core_min - 5 - gym_block[d]) // 5 * 5)
            if s_ - premini_total.get(d, 0) - ctxs[d].travel - 15 >= max(st["dayStartMin"], 9 * 60):
                gym_start[d] = s_
                ensure_depart(d, s_ - premini_total.get(d, 0))
        ergo_start = {}
        ergo_dur = {i: 45 if i in ergo_light_days else int((lib.get("ergoBlocks") or {}).get("durationMin") or 55)
                    for i in ergo_light_days | ({ti} if ti is not None and hybrid else set())}
        for i, dur_ in ergo_dur.items():
            ergo_start[i] = gym_slot(i, dur_)
            if ways and ergo_start[i] is not None and gym_start.get(i) is not None and (is_late(i) or at_work(i)):      # zwei Studio-Einheiten am selben Tag: hintereinander statt gleichzeitig
                s_ = gym_start[i] - 5 - dur_ if is_late(i) else gym_start[i] + gym_block[i] + 5 + (20 if i == core_gym_day else 0)
                if (s_ - ctxs[i].travel - 15 >= max(st["dayStartMin"], 9 * 60)) if is_late(i) else (s_ + dur_ + ctxs[i].travel <= st["dayEndMin"] + 30):
                    ergo_start[i] = s_
            if ways and ergo_start[i] is not None and is_late(i):
                ensure_depart(i, ergo_start[i])
            if ways and ergo_start[i] is not None and at_work(i):
                ensure_return(i, ergo_start[i] + dur_)
        plyo_start = {}
        if studio:                                                   # Kasten gibt es nur im Studio: vor der Spaetschicht rechtzeitig losfahren, nach der Fruehschicht dort bleiben
            for d in plyo_days:
                if is_late(d) and plyo_box:
                    s_ = (min(gym_start.get(d) or ctxs[d].shift_start - 20, ctxs[d].shift_start - 20) - plyo_dur) // 5 * 5
                    if s_ - ctxs[d].travel - 15 >= max(st["dayStartMin"], 9 * 60):
                        plyo_start[d] = s_
                        ensure_depart(d, s_)
            for d in range(n):
                extra = (plyo_dur + 5 if d in plyo_days else 0) + (int((lib.get("upperEmom1") or {}).get("durationMin") or 15) + 5 if d in upper_days else 0)
                if extra and at_work(d):
                    ensure_return(d, max(ctxs[d].shift_end + 15, home[d] - ctxs[d].travel) + extra)
        for i in home if ways else ():
            ctxs[i].free_after_busy[home[i]] = True                  # nach dem Heimkommen erst durchatmen, wie nach jeder Schicht

        for i, ctx in enumerate(ctxs):
            if ctx.kind == "krank":
                continue
            lvl = level[i]
            if easy_only[i]:
                start = self.slot_fasted(ctx, 30) or self.slot_bike_pm(ctx, 30)
                commit(i, mk_unit("Rad Zone 1 (locker)", "rad", "pflicht",
                                  f"30 min, ganz entspannt – Wiedereinstieg nach der {ctx.back_from}{tsuf(start)}", 30,
                                  plannedKm=bike_km(30), matchHint=hint_bike()), start, 30)
            r = roles[i]          # Wiedereinstiegstag: nur Rad Zone 1 - plus Push/Pull, wenn ausdruecklich gewuenscht (gymForce)

            # ---- Ausdauer
            if "long_run" in r and params.get("bLaps"):
                laps, lap_km = int(params["bLaps"]), float(params.get("bLapKm") or 6)
                lap_min = run_minutes(lap_km)
                dur = (laps - 1) * 60 + lap_min + 10
                start = self.slot_long(ctx, dur)
                commit(i, mk_unit("Backyard-Simulation", "lauf", "pflicht",
                                  f"{fmt_km(laps * lap_km)} km · {laps} Runden à {fmt_km(lap_km)} km, jede volle Stunde ein Start, locker (Zone 2, 130–140 bpm) · "
                                  f"in den Pausen essen/trinken wie am Renntag, Schuhe und Verpflegung testen{tsuf(start)}", dur,
                                  keySession=True, plannedKm=round(laps * lap_km, 1),
                                  matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(4, round(lap_km * 0.8)))}),
                       start, dur)
            elif "long_run" in r:
                km = whole(long_km) if lvl >= 1 else max(6.0, whole(round(long_km * lvl * 2) / 2))
                run_min = z2_minutes(km)
                dur = (run_minutes(km) if snug else run_min) + 10
                start = self.slot_long(ctx, dur)
                commit(i, mk_unit("Langer Lauf", "lauf", "pflicht",
                                  f"{fmt_km(km)} km · Zone 2 (130–140 bpm){tsuf(start)}{pl.after_breakfast(start)}", run_min,
                                  keySession=True, plannedKm=km,
                                  matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(4, round(km * 0.8)))}),
                       start, dur)
            elif "threshold" in r and hybrid:
                eb = lib.get("ergoBlocks") or {}
                dur = int(eb.get("durationMin") or 55)
                start = ergo_start.get(i) or self.slot_run(ctx, dur)
                if start is None:
                    note_missing("Schwellentraining")
                else:
                    e_detail, e_exs, e_note = eb.get("detail"), exercises_for(lib, "ergoBlocks"), {}
                    if params["deload"]:
                        e_detail, e_exs, e_note = one_block_less(e_detail, e_exs)
                    commit(i, mk_unit("Ergo-Blöcke (Rudern/SkiErg)", "rad", "pflicht", f"{e_detail}{place_text(i, start) or ' · im Studio'}{tsuf(start)}", dur,
                                      keySession=True, exercises=e_exs, **e_note,
                                      matchHint={"activityTypes": ["rowing", "indoor_rowing", "cardio", "fitness_equipment", "other"]}), start, dur)
            elif "threshold" in r:
                w = thr if lvl >= 0.85 else max(8, int(round(thr * 0.7)))
                dur = threshold_total_min(w)
                start = self.slot_bike_pm(ctx, dur) or self.slot_fasted(ctx, dur)
                commit(i, mk_unit("Schwellentraining Rad", "rad", "pflicht",
                                  f"15 min einrollen · 2×{w} min Zone 4 (Schwelle): {self.tg['thrLo']}–{self.tg['thrHi']} W "
                                  f"({int(round(self.tg['thrLo'] / self.tg['ftpW'] * 100))}–100 % deiner FTP von {self.tg['ftpW']} W"
                                  + (f", HF ca. {self.tg['thrHr'][0]}–{self.tg['thrHr'][1]} bpm" if self.tg["thrHr"] else "")
                                  + f", „kontrolliert unbequem“) · 5 min locker dazwischen · 10 min ausrollen{tsuf(start)}, nicht nüchtern",
                                  dur, keySession=True, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
            elif "intervals" not in r and "easy_run" not in r and "ergo_light" not in r and not easy_only[i]:
                # taegliches Rad: nuechtern am Morgen, sonst nach Feierabend
                if ctx.bike_easy:
                    dur = 30 if ctx.kind != "free" else 40
                    start = self.slot_fasted(ctx, dur) or self.slot_bike_pm(ctx, dur)
                    commit(i, mk_unit("Rad Zone 1 (locker)", "rad", "ergaenzung",
                                      f"{dur} min, ganz entspannt (nur wenn schmerzfrei){tsuf(start, start is not None and start < 11 * 60)}", dur,
                                      plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
                else:
                    dur = params["bikeMin"] if lvl >= 0.7 else min(45, params["bikeMin"])
                    start = self.slot_fasted(ctx, dur)
                    fasted = start is not None
                    if start is None:
                        start = self.slot_bike_pm(ctx, dur)
                    if start is not None:
                        hr_cap = (self.st.get("bikeHrCap") or {}).get(ctx.date.isoformat())
                        load_txt = f"Puls max. {hr_cap}, Watt egal" if hr_cap else f"{self.tg['z2Watt']} W"
                        commit(i, mk_unit("Rad Zone 2", "rad", "pflicht",
                                          f"{load_txt} · {dur} min{tsuf(start, fasted)}", dur, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
            if "ergo_light" in r:
                edur = 45
                estart = ergo_start.get(i) or self.slot_run(ctx, edur)
                if estart is not None:
                    ewhere = place_text(i, estart) or " · im Studio"
                    commit(i, mk_unit("Ergo-Blöcke (leicht)", "rad", "pflicht",
                                      f"10 min locker · 4 × 5 min im Wechsel Rudern und SkiErg, je 1 min Pause · Puls 140–150, nichts erzwingen (ruhige Woche) · 5 min locker{ewhere}{tsuf(estart)}",
                                      edur, exercises=[{"name": "Einrollen locker", "sets": 1, "reps": "10 min", "rest": "-"},
                                                       {"name": "Rudern / SkiErg im Wechsel (Puls 140–150)", "sets": 4, "reps": "5 min", "rest": "1 min"},
                                                       {"name": "Ausrollen locker", "sets": 1, "reps": "5 min", "rest": "-"}],
                                      setsNote="Leichte Einheit: 4 Blöcke, Puls 140–150",
                                      matchHint={"activityTypes": ["rowing", "indoor_rowing", "cardio", "fitness_equipment", "other"]}), estart, edur)
            if "intervals" in r:
                rp = reps if lvl >= 0.85 else max(3, reps - 1)
                vm = params["vo2Min"]
                dur = interval_total_min(rp, vm)
                track_reps = (st.get("vo2Track") or {}).get(pl.iso(dates[i]))
                if track_reps:
                    rp, vm = int(track_reps), 2                  # 400 m ~ 1,5-2 min + 400 m Traben ~ 2,5 min
                    dur = 25 + rp * 5
                hill_n = max(5, rp) if params.get("hill") else 0
                if hill_n:
                    dur = 45 + hill_n * 4                         # 3 km hin (ca. 20 min), Wiederholungen, 3 km zurueck (ca. 20 min)
                start = self.slot_run(ctx, dur, after=(last_end[i] + 10) if last_end[i] else None)
                vkm = interval_km(rp, vm)                         # gelaufene km der ganzen Einheit (mit Ein-/Auslaufen und Trabpausen)
                if hill_n:
                    vkm = 6 + hill_n * 0.4                        # 3 km hin, 3 km zurueck, je Wiederholung ca. 200 m hoch und wieder runter
                    text = (f"3 km locker zum Hügel (Puls 130–140) · {hill_n}× bergauf, je 60–90 s zügig und kontrolliert (Puls 160–172, nicht sprinten) · "
                            f"runter locker traben oder gehen · danach 3 km locker zurück{tsuf(start)}, nicht nüchtern")
                elif track_reps:
                    vkm = 4.2 + rp * 0.4 + (rp - 1) * 0.3         # ein-/auslaufen, 400 m schnell, 3 min gehen/traben
                    p5 = self.tg.get("pace5kSec")
                    fast = f" (schneller als dein 5-km-Tempo von {pl.fmt_pace(p5)} min/km, also schneller als {pl.fmt_pace(p5 * 0.4)} pro Runde)" if p5 else ""
                    text = (f"{rp}×400 m ALL OUT auf der Tartanbahn{fast} – jede Runde so schnell, wie du alle {rp} halten kannst · "
                            f"dazwischen genau 3 min Pause (erst ca. 1 min gehen, dann locker traben, nicht stehen bleiben – so schaffst du alle {rp} gleich schnell) · davor einlaufen (mind. 10 min, bis du an der Bahn bist), danach auslaufen{tsuf(start)}, nicht nüchtern")
                elif indoor:
                    kmh = f"{vo2_kmh:.1f}".replace(".", ",")
                    vkm = treadmill_interval_km(rp, vm, dur - 10, vo2_kmh, z2_kmh)
                    text = (f"{rp}×{vm} min bei {kmh} km/h auf dem Laufband (1 % Steigung) · dazwischen je {vo2_rest_min(vm)} min mit 7 km/h gehen/traben · "
                            f"Ziel: Puls in der letzten Minute 170–178 (kommt er nicht hoch: 0,5 km/h langsamer, schaffst du alle locker: 0,5 km/h schneller) · "
                            f"davor 12 min einlaufen (9 → 11 km/h), danach auslaufen{tsuf(start)}, nicht nüchtern")
                else:
                    text = (f"{rp}×{vm} min ALL OUT" + (f" · {vo2_pace_text(self.tg, vm)}" if vo2_pace_text(self.tg, vm) else " (deutlich schneller als dein Schwellentempo)")
                            + f" · je {vo2_rest_min(vm)} min locker traben · davor einlaufen (mind. 10 min, bis du am Platz bist), danach auslaufen{tsuf(start)}, nicht nüchtern")
                commit(i, mk_unit("VO2max-Intervalle", "lauf", "pflicht", text,
                                  dur - 10, keySession=True, plannedKm=round(vkm, 1), matchHint={"activityTypes": ["running"]},
                                  **({"title": "Hügeltraining (bergauf-Intervalle)"} if hill_n else {})), start, dur)
            if "easy_run" in r:
                km = easy_km[i] if lvl >= 1 else max(4.0, whole(round(easy_km[i] * lvl * 2) / 2))
                try:
                    km = float((st.get("runKmDay") or {}).get(pl.iso(dates[i])) or km)        # ausdruecklich gewuenschte Laenge gilt auch im Wiedereinstieg
                except Exception:
                    pass
                run_min = z2_minutes(km)
                dur = (run_minutes(km) if snug else run_min) + 10
                start = self.slot_run(ctx, dur, after=(last_end[i] + 10) if last_end[i] else None)
                gs = gym_start.get(i)
                on_treadmill = False
                if gs is not None and (start is None or start >= gs):
                    # Reihenfolge: Lauf immer vor dem Krafttraining - frueh am Morgen vor der Schicht ...
                    early = self.slot_fasted(ctx, dur)
                    if early is not None and early + dur + 10 <= gs:
                        start = early
                    elif at_work(i) and ctx.shift_end is not None and start is not None and start >= gs:
                        # ... oder (Fruehschicht) auf dem Laufband im Studio direkt nach der Schicht, danach die Kraft
                        start = max(ctx.shift_end + 15, (studio_end(i) or 0) + 10 if ways else 0)
                        gym_start[i] = -(-(start + dur + 10) // 5) * 5
                        on_treadmill = True
                if start is None and ways:
                    start = self.slot_fasted(ctx, dur)               # abends ist kein Platz mehr: lieber frueh laufen als den Lauf streichen
                if start is not None:
                    commit(i, mk_unit("Zone-2-Lauf", "lauf", "pflicht",
                                      f"{fmt_km(km)} km · ganz locker, 130–140 bpm" + (" · auf dem Laufband im Studio direkt nach der Schicht" if on_treadmill else "")
                                      + (" · Laufband: ca. " + f"{z2_kmh:.1f}".replace(".", ",") + " km/h bei 1 % Steigung (der Puls entscheidet, nicht das Tempo)" if indoor else "")
                                      + (" · zweiter langer Lauf auf müden Beinen (langsam bleiben)" if i == b2b_idx else "") + f"{tsuf(start)}", run_min, plannedKm=km,
                                      matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(3, round(km * 0.7)))}),
                           start, dur)

            # ---- Kraft (Studio)
            for kind, libkey, name in (("Push", "push", "Push"), ("Pull", "pull", "Pull"), ("Legs", legs_libkey, legs_name),
                                       ("Endu", "legEndurance", "Bein-Ausdauer-Tag"), ("Arms", "armsHybrid", "Schulter/Arme")):
                is_mine = ((kind == "Push" and i in push_days) or (kind == "Pull" and i in pull_days) or (kind == "Legs" and i == legs_day)
                           or (kind == "Endu" and i == endu_day) or (kind == "Arms" and i == arms_day))
                if not is_mine:
                    continue
                dur = gym_dur[kind]
                if at_work(i) or (is_late(i) and gym_start.get(i) is not None):
                    start = gym_start.get(i)           # direkt nach (Fruehschicht) bzw. vor (Spaetschicht) der Schicht am Arbeitsort
                else:                                  # sonst hinter die schon geplanten Einheiten des Tages
                    start = self.slot_run(ctx, dur, after=(last_end[i] + 10) if last_end[i] else None)
                if start is None:
                    note_missing(name)
                    continue
                detail, exs, note = (lib.get(libkey) or {}).get("detail") or name, exercises_for(lib, libkey), {}
                lighter = ("Leichte Woche" if light_week or params["deload"] else "Leichter Einstieg") if light_week or params["deload"] or lvl < 0.85 or easy_only[i] else None
                if lighter:
                    detail, exs, note = one_set_less(detail, exs, lighter)
                if at_work(i):
                    ensure_return(i, start + dur)
                where = place_text(i, start)
                commit(i, mk_unit(name, "kraft", "pflicht", f"{detail}{where}{tsuf(start)}", dur,
                                  exercises=exs, **note, matchHint={"activityTypes": ["strength_training"]}),
                       start, dur)
                core_after = start + dur + 5
                if i in acc_days and kind in ("Push", "Pull") and start + dur + 5 + acc_dur <= st["dayEndMin"] + 30:
                    la_detail, la_exs, la_note = (lib.get("legAccessory") or {}).get("detail") or "Beine ergänzend", exercises_for(lib, "legAccessory"), {}
                    if lighter:
                        la_detail, la_exs, la_note = one_set_less(la_detail, la_exs, lighter)
                    commit(i, mk_unit("Beine ergänzend", "kraft", "pflicht", f"{la_detail}{where}{tsuf(start + dur + 5)}", acc_dur,
                                      exercises=la_exs, **la_note, matchHint={"activityTypes": ["strength_training"]}),
                           start + dur + 5, acc_dur)
                    core_after = start + dur + 5 + acc_dur + 5
                if i == core_gym_day:
                    cg = lib.get("coreGym") or {}
                    cdur = int(cg.get("durationMin") or 15)
                    if at_work(i):
                        ensure_return(i, core_after + cdur)
                    commit(i, mk_unit("Core (Studio)", "core", "bonus", f"{cg.get('detail') or '15 min'} · optional{' · im Studio direkt nach der Schicht' if at_work(i) else ''}{tsuf(core_after)}", cdur,
                                      exercises=exercises_for(lib, "coreGym"),
                                      matchHint={"activityTypes": ["strength_training", "cardio"]}), core_after, cdur)
            if i in plyo_days:
                px = [{"name": "Seilspringen (kurzer Bodenkontakt, auf den Fußballen)", "sets": 3, "reps": "1 min", "rest": "30 s"}]
                parts = ["Seilspringen 3×1 min (die letzte Minute darf ein Rekordversuch für die Rangliste sein)" if not gentle else "Seilspringen 3×1 min"]
                if i in plyo_start:
                    pstart = plyo_start[i]
                else:
                    pstart = (after_shift_slot(i, plyo_dur) if at_work(i) and studio else None) or self.slot_run(ctx, plyo_dur, after=(last_end[i] + 10) if last_end[i] else None)
                box = plyo_box and (in_studio(i, pstart) or (not is_late(i) and not at_work(i)))
                if box:
                    bx = 6 if wk_in < 6 else 8
                    px.append({"name": "Boxjumps (Box knie- bis oberschenkelhoch, hochspringen, runtersteigen)", "sets": 3, "reps": str(bx), "rest": "60 s"})
                    parts.append(f"Boxjumps 3×{bx}")
                    if wk_in >= 8:
                        px.append({"name": "Sprung-Ausfallschritte (Bein hinten auf der Bank, vorderes Bein springt) – nur wenn das Knie ruhig ist", "sets": 2, "reps": "6 pro Seite", "rest": "60 s"})
                        parts.append("Sprung-Ausfallschritte 2×6 pro Seite")
                if pstart is not None:
                    where = place_text(i, pstart) or (" · im Studio (Box)" if box else "")
                    how = "kurzer Bodenkontakt, von der Box runtersteigen" if box else "kurzer Bodenkontakt, geht überall"
                    note = {"setsNote": "Leichte Woche: nur Seilspringen"} if gentle and wk_in >= 2 else ({"setsNote": "Heute nur Seil: kein Kasten da"} if plyo_box and not box else {})
                    commit(i, mk_unit("Plyometrie", "kraft", "bonus",
                                      f"{' + '.join(parts)} · am Anfang, solange die Beine frisch sind, {how} · optional{where}{tsuf(pstart)}", plyo_dur if box or not plyo_box else 6,
                                      exercises=px, **note, matchHint={"activityTypes": ["strength_training", "cardio", "other"]}), pstart, plyo_dur, follow=i not in plyo_start)
            if i in upper_days:
                ukey = "upperEmom1"
                ue = lib.get(ukey) or {}
                udur = int(ue.get("durationMin") or 15)
                ustart = (after_shift_slot(i, udur) if at_work(i) and studio else None) or self.slot_run(ctx, udur, after=(last_end[i] + 10) if last_end[i] else None)
                if ustart is not None:
                    commit(i, mk_unit("Oberkörper-EMOM", "emom", "bonus", f"{ue.get('detail') or '15 min EMOM'}{place_text(i, ustart)}{tsuf(ustart)}", udur,
                                      exercises=exercises_for(lib, ukey),
                                      matchHint={"activityTypes": ["strength_training"]}), ustart, udur)
            if i == core_home_day:
                ch = lib.get("core") or {}
                cdur = int(ch.get("durationMin") or 12)
                start = self.slot_core(ctx, cdur, after=(last_end[i] + 10) if last_end[i] else None)
                commit(i, mk_unit("Core (zu Hause)", "core", "bonus", f"{ch.get('detail') or '12 min'} · optional{tsuf(start)}", cdur,
                                  exercises=exercises_for(lib, "core"),
                                  matchHint={"activityTypes": ["strength_training", "cardio"]}), start, cdur)

        # ---------------------------------------------------------------- Mini-Einheiten (klein, aber sinnvoll)
        if st.get("miniSessions", True):
            run_names = ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle", "Backyard-Simulation")
            gym_names = ("Push", "Pull", "Oberkörper-EMOM", "Schulter/Arme")
            b_race_week = params.get("bWeek") == 1
            limit_end = st["dayEndMin"]
            n_back = n_stairs = n_plyo = 0
            try:
                mini_week = max(0, (monday - pl.parse_date(st.get("miniStart") or pl.iso(monday))).days // 7)
            except Exception:
                mini_week = 0
            incline = min(12, 6 + 2 * (mini_week // 2))                 # Laufband-Steigung: 6 -> 8 -> 10 -> 12 %
            back_speed = "3" if mini_week < 2 else ("3,5" if mini_week < 4 else "4")
            wall_s = "45" if mini_week < 2 else ("60" if mini_week < 4 else "75")
            calf_reps = 15 if mini_week < 4 else 20
            if st.get("backIncline"):
                incline = int(st["backIncline"])                          # feste Steigung statt Steigerung
            if st.get("backSpeed"):
                back_speed = str(st["backSpeed"])

            def entry_end(i, names):
                ends = [p["start"] + p["dur"] for p in placed[i] if p["unit"]["name"] in names and p["start"] is not None]
                return max(ends) if ends else None

            def add_mini(i, name, detail, dur, exercises, after):
                start = -(-(after + 5) // 5) * 5 if at_work(i) else after + 5
                for _ in range(6):                                   # hinter bereits geplante Einheiten schieben, falls es sich ueberschneidet
                    clash = [q for q in placed[i] if q["start"] is not None and q["start"] < start + dur and q["start"] + q["dur"] > start]
                    if not clash:
                        break
                    start = max(q["start"] + q["dur"] for q in clash) + 5
                if (name.startswith("Nach dem Lauf") or name.startswith("Sprung")) and start > after + 25:
                    return False                                   # soll direkt nach dem Lauf stattfinden, nicht Stunden spaeter
                if start + dur > limit_end:
                    return False
                if is_late(i) and ctxs[i].shift_start is not None and start + dur > ctxs[i].shift_start - 10:
                    return False                                   # Spaetschicht: vor der Schicht muss alles fertig sein
                run_on_treadmill = any("auf dem Laufband im Studio" in p["unit"]["detail"] for p in placed[i] if p["unit"]["name"] == "Zone-2-Lauf")
                if at_work(i) and start <= (studio_end(i) or ctxs[i].shift_end) + 25:
                    ensure_return(i, start + dur)
                where = place_text(i, start) if ("Nach dem Lauf" not in name and name != "Sprungübungen (5 min)") or run_on_treadmill else ""
                commit(i, mk_unit(name, "core", "bonus", f"{detail} · optional{where}{tsuf(start)}", dur, exercises=exercises,
                                  matchHint={"activityTypes": ["strength_training", "cardio", "walking", "running"]}), start, dur)
                return True

            premini_done: set = set()
            for i, total in premini_total.items():
                if ctxs[i].kind == "krank" or i not in gym_start or gym_start[i] is None:
                    continue
                t = gym_start[i] - total
                for name_ in pre_minis[dates[i]]:
                    if name_ == "Rückwärtsgehen am Berg":
                        ex = [{"name": f"Rückwärtsgehen, Laufband {incline} % Steigung, {back_speed} km/h", "sets": 1, "reps": "10 min", "rest": "-"}]
                        commit(i, mk_unit(name_, "core", "bonus",
                                          f"10 min Laufband, {incline} % Steigung, {back_speed} km/h rückwärts (Handlauf nur leicht berühren) – schont das Knie und kräftigt die Oberschenkel · optional · im Studio vor dem Krafttraining{tsuf(t)}",
                                          10, exercises=ex, matchHint={"activityTypes": ["strength_training", "cardio", "walking", "running"]}), t, 10)
                        t += 15
                        n_back += 1
                    elif name_ == "Stairmaster (15 min)":
                        ex = [{"name": "Stairmaster, Puls ca. 125–140, du kannst noch sprechen", "sets": 1, "reps": "15 min", "rest": "-"}]
                        commit(i, mk_unit(name_, "core", "bonus",
                                          f"15 min gleichmäßig, Puls ca. 125–140 (du kannst noch sprechen), nicht am Geländer abstützen – gelenkschonendes Ausdauerplus · optional · im Studio vor dem Krafttraining{tsuf(t)}",
                                          15, exercises=ex, matchHint={"activityTypes": ["strength_training", "cardio", "walking", "running"]}), t, 15)
                        t += 20
                        n_stairs += 1
                premini_done.add(i)

            for i in range(n):
                if ctxs[i].kind == "krank" or roles[i] == {"race"} or "race" in roles[i]:
                    continue
                day_names = [p["unit"]["name"] for p in placed[i]]
                legs_today = "Schweres Beintraining" in day_names or "Bein-Ausdauer-Tag" in day_names
                near_race = b_race_week
                # 1) nach jedem Lauf: Wandsitzen + langsame Wadenheben (immer)
                run_end = entry_end(i, run_names)
                if run_end is not None:                              # an jedem Lauftag, auch wenn am selben Tag Beine anstehen
                    ex = [{"name": "Wandsitzen (Knie 90°, Rücken an der Wand)", "sets": 2, "reps": f"{wall_s} s", "rest": "30 s"},
                          {"name": "Wadenheben auf der Stufe, 3 s langsam absenken", "sets": 2, "reps": str(calf_reps), "rest": "30 s"}]
                    add_mini(i, "Nach dem Lauf: Wandsitzen + Waden",
                             f"2× {wall_s} s Wandsitzen + 2× {calf_reps} langsame Wadenheben – Knie und Achillessehne stabilisieren",
                             5, ex, run_end)
                elif pl.iso(dates[i]) in (st.get("wallSitAfterBike") or []):
                    bike_end = max([p["start"] + p["dur"] for p in placed[i] if p["unit"]["name"].startswith("Rad Zone") and p["start"] is not None] or [0]) or None
                    if bike_end:                                     # ausdruecklich gewuenscht: Wandsitzen/Waden statt nach dem Lauf direkt nach dem Rad
                        ex = [{"name": "Wandsitzen (Knie 90°, Rücken an der Wand)", "sets": 2, "reps": f"{wall_s} s", "rest": "30 s"},
                              {"name": "Wadenheben auf der Stufe, 3 s langsam absenken", "sets": 2, "reps": str(calf_reps), "rest": "30 s"}]
                        add_mini(i, "Nach dem Rad: Wandsitzen + Waden",
                                 f"2× {wall_s} s Wandsitzen + 2× {calf_reps} langsame Wadenheben – Knie und Achillessehne stabilisieren",
                                 5, ex, bike_end)
                # 2) Sprungübungen: nur wenn harte Einheiten erlaubt sind, nicht in der Rennwoche, max. 2x
                plyo_on = bool(st.get("plyoFrom")) and pl.iso(monday) >= str(st["plyoFrom"])            # neue Plyometrie ersetzt die kleinen Pogo-Spruenge nach dem Lauf
                if (st.get("plyoMinis", True) and not plyo_on and run_end is not None and not legs_today and not near_race and n_plyo < 2 and not ctxs[i].no_hard
                        and (level[i] >= 0.85) and "Zone-2-Lauf" in day_names):
                    ex = [{"name": "Pogo-Sprünge (kurzer Bodenkontakt)", "sets": 2, "reps": "15", "rest": "30 s"},
                          {"name": "Skippings", "sets": 2, "reps": "20 m", "rest": "30 s"}]
                    if add_mini(i, "Sprungübungen (5 min)", "2×15 Pogo-Sprünge + 2×20 m Skippings, locker und federnd – verbessert die Laufökonomie", 5, ex,
                                max(e for e in [entry_end(i, ("Nach dem Lauf: Wandsitzen + Waden",)), run_end] if e)):
                        n_plyo += 1
                # 3) Studio-Tage (Push/Pull): Rückwärtsgehen am Berg bzw. Stairmaster hinter der Kraft
                gym_end = entry_end(i, gym_names + ("Beine ergänzend", "Core (Studio)")) if entry_end(i, gym_names) is not None else None
                if i in premini_done:
                    gym_end = None                                   # Rückwärtsgehen/Stairmaster liegen heute schon vor dem Krafttraining
                if at_work(i) and i not in premini_done:
                    gym_end = studio_end(i) or ctxs[i].shift_end + 10            # Arbeitsplatz = Studio: direkt nach der Fruehschicht auf Laufband/Stairmaster
                if gym_end is not None and (ctxs[i].no_gym or ctxs[i].no_hard and ctxs[i].no_run):
                    gym_end = None                                   # Sportpause/kein Studio an diesem Tag: auch keine Laufband- oder Stairmaster-Minis
                if gym_end is not None and equip_work and ctxs[i].shift_end is None and "upper_emom" not in roles[i]:
                    gym_end = None                                   # Geraete (Laufband, Stairmaster) gibt es nur im Studio am Arbeitsplatz bzw. an EMOM-Tagen
                if gym_end is not None and not near_race:
                    if n_back < 2 and (n_stairs >= 2 or n_back <= n_stairs):
                        ex = [{"name": f"Rückwärtsgehen, Laufband {incline} % Steigung, {back_speed} km/h", "sets": 1, "reps": "10 min", "rest": "-"}]
                        if add_mini(i, "Rückwärtsgehen am Berg",
                                    f"10 min Laufband, {incline} % Steigung, {back_speed} km/h rückwärts (Handlauf nur leicht berühren) – schont das Knie und kräftigt die Oberschenkel",
                                    10, ex, gym_end):
                            n_back += 1
                            continue
                    if n_stairs < 2:
                        ex = [{"name": "Stairmaster, Puls ca. 125–140, du kannst noch sprechen", "sets": 1, "reps": "15 min", "rest": "-"}]
                        if add_mini(i, "Stairmaster (15 min)", "15 min gleichmäßig, Puls ca. 125–140 (du kannst noch sprechen), nicht am Geländer abstützen – gelenkschonendes Ausdauerplus", 15, ex, gym_end):
                            n_stairs += 1
                            continue
                    if n_back < 2:
                        ex = [{"name": f"Rückwärtsgehen, Laufband {incline} % Steigung, {back_speed} km/h", "sets": 1, "reps": "10 min", "rest": "-"}]
                        if add_mini(i, "Rückwärtsgehen am Berg",
                                    f"10 min Laufband, {incline} % Steigung, {back_speed} km/h rückwärts (Handlauf nur leicht berühren) – schont das Knie und kräftigt die Oberschenkel",
                                    10, ex, gym_end):
                            n_back += 1


        # ---------------------------------------------------------------- Zusatzeinheiten an bestimmten Tagen (miniForce)
        if st.get("miniSessions", True) and st.get("miniForce"):
            for iso_d, spec in (st.get("miniForce") or {}).items():
                idx = next((k for k in range(n) if pl.iso(dates[k]) == iso_d), None)
                if idx is None or ctxs[idx].kind == "krank" or not isinstance(spec, dict):
                    continue
                cur = pl.hm_to_min(spec.get("after") or "17:30")
                for nm in spec.get("units") or []:
                    if any(pp["unit"]["name"] == nm for pp in placed[idx]):
                        continue
                    if nm == "Core (Studio)":
                        cg = lib.get("coreGym") or {}
                        ok = add_mini(idx, nm, cg.get("detail") or "15 min an Maschinen/Kabel", int(cg.get("durationMin") or 15), exercises_for(lib, "coreGym"), cur)
                        dur_ = int(cg.get("durationMin") or 15)
                    elif nm == "Rückwärtsgehen am Berg":
                        ex = [{"name": f"Rückwärtsgehen, Laufband {incline} % Steigung, {back_speed} km/h", "sets": 1, "reps": "10 min", "rest": "-"}]
                        ok = add_mini(idx, nm, f"10 min Laufband, {incline} % Steigung, {back_speed} km/h rückwärts (Handlauf nur leicht berühren) – schont das Knie und kräftigt die Oberschenkel", 10, ex, cur)
                        dur_ = 10
                    elif nm == "Stairmaster (15 min)":
                        ex = [{"name": "Stairmaster, Puls ca. 125–140, du kannst noch sprechen", "sets": 1, "reps": "15 min", "rest": "-"}]
                        ok = add_mini(idx, nm, "15 min gleichmäßig, Puls ca. 125–140 (du kannst noch sprechen), nicht am Geländer abstützen – gelenkschonendes Ausdauerplus", 15, ex, cur)
                        dur_ = 15
                    else:
                        continue
                    if ok:
                        cur = (entry_end(idx, (nm,)) or cur + dur_) + 0

        # ---------------------------------------------------------------- Hybrid: Mobility jeden Abend (auch am freien Tag)
        if hybrid:
            mb = lib.get("mobilityLegs") or {}
            mdur = int(mb.get("durationMin") or 12)
            for i in range(n):
                if (ctxs[i].kind == "krank" and not ctxs[i].rest) or "race" in roles[i]:
                    continue
                commit(i, mk_unit("Mobility Beine (12 min)", "core", "bonus", f"{mb.get('detail') or '12 min Dehnen und Mobility'} · morgens direkt nach dem Aufstehen, bevor der Tag losgeht",
                                  mdur, exercises=exercises_for(lib, "mobilityLegs"),
                                  matchHint={"activityTypes": ["yoga", "flexibility", "stretching", "other", "cardio"]}), None, mdur)

        # ---------------------------------------------------------------- Begruendung je Einheit ("Warum heute?")
        def prev_date(kind, i):
            ds = [dates[k] for k in {"Push": push_days, "Pull": pull_days, "Legs": [legs_day] if legs_day is not None else []}[kind] if k < i]
            if carry.get(kind):
                try:
                    ds.append(pl.parse_date(carry[kind]))
                except Exception:
                    pass
            return max(ds) if ds else None

        def nth(kind, i):
            days_ = sorted({"Push": push_days, "Pull": pull_days}[kind])
            return days_.index(i) + 1 if i in days_ else 1

        def time_reason(i, name, start, detail):
            c = ctxs[i]
            if start is None:
                return ""
            if "auf dem Laufband im Studio" in detail:
                return "Zeit: direkt nach der Schicht auf dem Laufband im Studio, danach das Krafttraining."
            if name in ("Push", "Pull", "Schweres Beintraining", "Bein-Ausdauer-Tag"):
                if "direkt vor der Schicht" in detail:
                    return "Zeit: Spätschicht – deshalb das Studio direkt vor der Schicht."
                if "direkt nach der Schicht" in detail:
                    return "Zeit: direkt nach der Schicht im Studio (alles nach der Arbeit)."
                if c.kind == "school":
                    return "Zeit: nach dem Seminar." if start >= 12 * 60 else ""
                return "Zeit: freier Tag, passt hinter die anderen Einheiten." if c.shift_end is None else ""
            if name.startswith("Rad Zone") and c.shift_end is not None and start >= c.shift_end:
                return "Zeit: nach der Schicht, zu Hause."
            if name.startswith("Rad Zone") and start < 10 * 60 and c.shift_start is not None:
                return "Zeit: früh und nüchtern, bevor die Fahrt zur Schicht beginnt."
            if name.startswith("Rad Zone") and start < 10 * 60:
                return "Zeit: früh am Morgen, nüchtern."
            if name in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle") and c.shift_start is not None and start < c.shift_start - 60:
                return "Zeit: vor der Schicht – der Lauf kommt immer vor dem Krafttraining."
            if name in ("Zone-2-Lauf", "Langer Lauf", "VO2max-Intervalle") and c.shift_end is not None and start > c.shift_end:
                return "Zeit: nach der Schicht, weil der Morgen nicht reicht."
            return ""

        HARD_NAMES = {"Langer Lauf", "Backyard-Simulation", "VO2max-Intervalle", "Schwellentraining Rad", "Ergo-Blöcke (Rudern/SkiErg)"}
        LEG_NAMES = {"Schweres Beintraining", "Bein-Ausdauer-Tag"}

        def on(i):
            """Namen der Einheiten an diesem Tag; None = gehoert zur Vor-/Folgewoche, unbekannt."""
            return {e["unit"]["name"] for e in placed[i]} if 0 <= i < n else None

        def count(name):
            return sum(name in on(k) for k in range(n))

        def legs_distance(i):
            """Echter Abstand der Bein-Ausdauer zu den naechsten schweren Beinen (diese Woche oder die letzten der Vorwoche)."""
            days_ = [dates[k] for k in range(n) if "Schweres Beintraining" in on(k)]
            if carry.get("Legs"):
                days_.append(pl.parse_date(carry["Legs"]))
            near = min(days_, key=lambda d: abs((d - dates[i]).days), default=None)
            gap = abs((near - dates[i]).days) if near else 99
            if gap > 6:
                return ""
            return f", {gap} Tage {'nach' if near < dates[i] else 'vor'} den schweren Beinen ({pl.WEEKDAYS_DE[near.weekday()]})"

        for i in range(n):
            tomorrow = on(i + 1)
            for entry in placed[i]:
                u = entry["unit"]
                if u.get("why"):
                    continue
                name, reason = u["name"], ""
                if name == "Push" or name == "Pull":
                    prev = prev_date(name, i)
                    gap = (dates[i] - prev).days if prev else None
                    k = nth(name, i)
                    reason = (f"{k}. {name} dieser Woche" + (f", der letzte war vor {gap} Tagen (Regel: mindestens 3 freie Tage dazwischen)." if gap else ", ausgeruht."))
                elif name == "Schweres Beintraining":
                    reason = "1× pro Woche schwer." + (" Morgen nichts Hartes, damit sich die Beine erholen." if tomorrow is not None and not tomorrow & (HARD_NAMES | LEG_NAMES) else "")
                elif name == "Core (Studio)":
                    gap = abs(core_home_day - i) if core_home_day is not None else None
                    reason = "Direkt im Anschluss an die Kraft im Studio" + (f"; das zweite Core {'' if hybrid else '(zu Hause) '}liegt {gap} Tag{'e' if gap > 1 else ''} entfernt." if gap else ".")
                elif name == "Core (zu Hause)":
                    gap = abs(core_gym_day - i) if core_gym_day is not None else None
                    quiet = not on(i) & (HARD_NAMES | LEG_NAMES | {"Push", "Pull", "Schulter/Arme"})
                    reason = ("Tag ohne Krafttraining und ohne harte Einheit" if quiet else "Kurz und zu Hause machbar") + (f", {gap} Tage Abstand zum anderen Core." if gap and gap > 1 else ".")
                elif name == "Zone-2-Lauf":
                    reason = "Lockerer Lauf (Zone 2): Grundlage für Marathon und Backyard. Laufen und Rad wechseln sich ab, das schont Sehnen und Gelenke."
                elif name == "VO2max-Intervalle":
                    reason = "Die harte Laufeinheit der Woche (nur 1×): trainiert die maximale Sauerstoffaufnahme."
                    if 0 < i < n - 1 and not (on(i - 1) | tomorrow) & (HARD_NAMES | LEG_NAMES):
                        reason += " Vorher und nachher nur locker."
                elif name == "Schwellentraining Rad":
                    reason = "Zweite harte Einheit der Woche – auf dem Rad statt beim Laufen, das schont die Gelenke."
                elif name == "Langer Lauf":
                    reason = "Längster Lauf der Woche: baut die Ausdauer auf."
                elif name == "Backyard-Simulation":
                    reason = "Rennspezifisch: mehrere Runden mit Pausen wie am Renntag, statt eines einzigen sehr langen Laufs (schont die Sehnen)."
                elif name == "Rad Zone 2":
                    reason = "Ausdauer-Grundlage an einem Tag ohne Lauf – Laufen und Rad wechseln sich ab."
                elif name == "Rad Zone 1 (locker)":
                    reason = ("Wegen deiner Beschwerden nur locker und ohne Aufprall." if ctxs[i].bike_easy
                              else f"Wiedereinstieg nach der {ctxs[i].back_from}: erst nur locker bewegen, damit der Körper nicht überfordert wird.")
                elif name.startswith("Nach dem Lauf"):
                    reason = "Nach jedem Lauf: schützt Knie und Achillessehne."
                elif name.startswith("Nach dem Rad"):
                    reason = "Auf deinen Wunsch hierher gelegt, weil die Einheit nach dem Lauf diese Woche ausfällt: schützt Knie und Achillessehne."
                elif name == "Rückwärtsgehen am Berg":
                    reason = f"Knieschonend, kräftigt die Oberschenkel; {count(name)}× diese Woche."
                elif name == "Beine ergänzend":
                    reason = ("Mehr Beinkraft für das Backyard-Ziel: Der Lauf selbst ist locker, begrenzt ist die Muskulatur. Knieschonende Übungen (Beinrückseite, Gesäß, Beinpresse "
                              "mit begrenzter Beugung) direkt nach Push/Pull, höchstens 2× pro Woche und nie neben den schweren Beinen oder vor einem harten Lauf.")
                elif name.startswith("Stairmaster"):
                    reason = f"Gelenkschonender Ausdauerreiz, {count(name)}× diese Woche, locker."
                elif name.startswith("Sprungübungen"):
                    reason = "Federnde Beine für bessere Laufökonomie; 2× pro Woche, nur nach lockeren Läufen."
                elif name == "Ergo-Blöcke (leicht)":
                    raced = params.get("bWeek") == -1 or any(pl._race_event(monday - timedelta(days=7 * k), self.inputs) for k in (1, 2))
                    reason = "Auf deinen Wunsch auch in der ruhigen Woche: ohne Aufprall und locker" + (", damit sich die Beine nach dem Lauf weiter erholen." if raced else ".")
                elif name.startswith("Ergo-Blöcke"):
                    reason = "Ersetzt die Schwelle auf dem Rad: Dauer-Intensität mit Rudern und SkiErg, ohne Aufprall für Knie und Sehnen."
                elif name == "Bein-Ausdauer-Tag":
                    reason = ("Zweiter Beintag der Woche" if count("Schweres Beintraining") else "Beintag der Woche") + legs_distance(i) + "."
                    if tomorrow and tomorrow & {"Langer Lauf", "Backyard-Simulation"}:
                        reason += " Morgen der lange Lauf auf müden Beinen: so gewollt, das übt das Durchhalten."
                elif name == "Oberkörper-EMOM":
                    reason = f"{count(name)}× diese Woche – kurz genug, um auch an Beintagen zu passen."
                elif name == "Plyometrie":
                    reason = f"{count(name)}× diese Woche, nie an einem Beintag: frische Beine, wenig Sprünge, langsam aufgebaut (erst Seil, später Box)."
                elif name == "Schulter/Arme":
                    reason = "1× pro Woche, schwerer: wenige Wiederholungen mit Gewicht" + ("." if on(i) & HARD_NAMES else ", an einem Tag ohne harte Ausdauer.")
                elif name.startswith("Wettkampf") or name == "Lockeres Auslaufen" or name.startswith("Regeneration"):
                    reason = ""
                t = time_reason(i, name, entry.get("start"), u.get("detail", ""))
                body = (reason + (" " if reason and t else "") + t).strip()
                if hybrid:
                    ben = HYBRID_BENEFIT.get("Hügeltraining" if u.get("title", "").startswith("Hügel") else name) or next((v for k, v in HYBRID_BENEFIT.items() if name.startswith(k)), "")
                    if ben:
                        body = ("Bringt: " + ben.replace("{min}", str(u["plannedDurationMin"])) + (" " + body if body else "")).strip()
                u["why"] = body

        # ---------------------------------------------------------------- Hybrid: kompakte Anzeige
        if hybrid:
            core_lib = lib.get("coreHybrid") or {}
            for i in range(n):
                items = placed[i]
                if params.get("outdoor"):                             # Woche ohne Laufband/Studio: Geraete-Minis streichen
                    items[:] = [e_ for e_ in items if e_["unit"]["name"] not in ("Rückwärtsgehen am Berg", "Stairmaster (15 min)")]
                for e_ in items:                                     # Core immer unter dem Namen "Core" mit den vier festen Uebungen
                    u_ = e_["unit"]
                    if u_["name"] in ("Core (Studio)", "Core (zu Hause)"):
                        m_ = re.search(r" · (\d{2}:\d{2}) Uhr.*$", u_.get("detail", ""))
                        u_["name"] = "Core"
                        u_["detail"] = (core_lib.get("detail") or "10 min Rumpf") + place_text(i, e_.get("start")) + (m_.group(0) if m_ else "")
                        u_["exercises"] = exercises_for(lib, "coreHybrid")
                        u_["plannedDurationMin"] = int(core_lib.get("durationMin") or 10)
                run_e = next((e_ for e_ in items if e_["unit"]["name"] in ("Zone-2-Lauf", "Langer Lauf")), None)
                if run_e is None:
                    continue
                mini_e = next((e_ for e_ in items if e_["unit"]["name"] == "Nach dem Lauf: Wandsitzen + Waden"), None)
                back_e = next((e_ for e_ in items if e_["unit"]["name"] == "Rückwärtsgehen am Berg"), None)
                if mini_e is None and back_e is None:
                    continue
                ru = run_e["unit"]
                mk = re.match(r"(\d+(?:[.,]\d+)?) km", ru.get("detail", ""))
                km_txt = mk.group(1).replace(".", ",") if mk else ""
                run_line = f"Laufen: {km_txt} km, Puls 130–140" if ru["name"] == "Zone-2-Lauf" else f"Laufen: {km_txt} km, Zone 2 (Puls 130–140)"
                if indoor and ru["name"] == "Zone-2-Lauf":
                    run_line += ", Laufband " + f"{z2_kmh:.1f}".replace(".", ",") + " km/h bei 1 % Steigung"
                exs = [{"name": run_line, "sets": 1, "reps": f"ca. {ru.get('plannedDurationMin') or ''} min", "rest": "-"}]
                title, extra_min, why_add = ru["name"], 0, []
                if mini_e is not None:
                    exs += mini_e["unit"].get("exercises") or []
                    title += " + Wandsitzen/Waden"
                    extra_min += mini_e["unit"].get("plannedDurationMin") or 5
                    why_add.append("Wandsitzen und Waden direkt danach schützen Knie und Achillessehne.")
                    items.remove(mini_e)
                if back_e is not None:
                    exs += back_e["unit"].get("exercises") or []
                    title += " + Rückwärtsgehen"
                    extra_min += back_e["unit"].get("plannedDurationMin") or 10
                    why_add.append("Rückwärtsgehen am Berg kräftigt die Oberschenkel und schont das Knie.")
                    items.remove(back_e)
                ru["exercises"] = exs
                ru["title"] = title
                ru["plannedDurationMin"] = int(ru.get("plannedDurationMin") or 0) + extra_min
                ru["why"] = (ru.get("why", "") + " " + " ".join(why_add)).strip()

        # ---------------------------------------------------------------- Seilspringen als Aufwaermen
        # Ersetzt ca. 5 min des normalen Aufwaermens (keine Zusatzzeit). Studie: 10 Wochen Seilspringen im Aufwaermen,
        # 2-4x/Woche, verbesserte bei Hobbylaeufern die 3-km-Zeit ueber reaktivere Beine/Fussgewoelbe (Garcia-Pinillos 2020, IJSPP).
        # Start erst mit dem Laufen (Stoss-Belastung wie Laufen), dann stufenweise: 3x40 -> 3x60 -> 4x60 -> 3x100 Spruenge.
        rope_from = st.get("ropeFrom")
        if rope_from:
            rope_start = pl.parse_date(str(rope_from))
            for i in range(n):
                if pl.iso(dates[i]) < str(rope_from) or ctxs[i].kind == "krank" or "race" in roles[i] or i in plyo_days:
                    continue                                          # Plyo-Tage haben schon Seilspringen in der Plyometrie
                cands = [e_ for e_ in placed[i] if e_["unit"].get("type") in ("lauf", "kraft", "emom", "rad") and e_["unit"]["name"] != "Plyometrie"]
                if not cands:
                    continue                                          # Ruhetag / nur Mobility: kein Seil
                prio = {"lauf": 0, "kraft": 1, "emom": 1, "rad": 2}     # am liebsten vor dem Lauf, sonst vor dem Studio, sonst vor dem Rad
                target = min(cands, key=lambda e_: (prio.get(e_["unit"].get("type"), 3), e_["start"] if e_["start"] is not None else 9999))
                wk = max(0, (dates[i] - rope_start).days // 7)
                sets, reps = [(3, 40), (3, 60), (4, 60)][wk] if wk < 3 else (3, 100)
                in_return = pl.iso(monday) in (st.get("returnWeeks") or {})       # Wiedereinstieg nach Pause: Seil steigt trotzdem stufenweise weiter
                if wk >= 1 and ((params.get("recovery") and not in_return) or phase in ("taper", "wettkampf") or params.get("bWeek") in (1, 2)):
                    sets, reps = 2, min(reps, 60)                     # Erholungs-/Rennwoche: nur kurz
                u = target["unit"]
                u["detail"] = f"Vorher Seil {sets}×{reps} · {u.get('detail', '')}"
                ex = {"name": "Seilspringen zum Aufwärmen (locker, flach, auf den Fußballen)", "sets": sets, "reps": f"{reps} Sprünge", "rest": "30 s"}
                u["exercises"] = [ex] + list(u.get("exercises") or [])
                u["why"] = (u.get("why", "") + f" Seilspringen ({sets}×{reps}) ersetzt 5 min Aufwärmen und macht Waden und Füße reaktiver.").strip()

        for i in home:                                               # mit Studio nach der Schicht kommt er spaeter heim: auch im Tagestext
            back = (studio_end(i) or 0) + ctxs[i].travel
            if back > ctxs[i].shift_end + ctxs[i].travel:
                ctxs[i].focus_prefix = re.sub(r"zurück ca\. \d{2}:\d{2}", f"zurück ca. {min_to_hm(-(-back // 5) * 5)}", ctxs[i].focus_prefix, count=1)

        # Uebergabe an die naechste Woche
        run_idx = [i for i in range(n) if roles[i] & {"easy_run", "long_run", "intervals"}]
        if run_idx:
            carry["runLast"] = pl.iso(dates[max(run_idx)])
            streak = 0
            for k in range(max(run_idx), -1, -1):
                if k in run_idx:
                    streak += 1
                else:
                    break
            carry["runStreak"] = streak
        else:
            carry.pop("runLast", None)
            carry.pop("runStreak", None)
        for kind, days in (("Push", push_days), ("Pull", pull_days), ("Legs", [legs_day] if legs_day is not None else [])):
            if days:
                carry[kind] = pl.iso(dates[max(days)])
        if hard_days:
            carry["hardLast"] = pl.iso(dates[max(hard_days)])
        else:
            carry.pop("hardLast", None)
        return placed, roles, missing
