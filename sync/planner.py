"""
Trainingsplaner: erzeugt aus Dienstplan-Schichten, Terminen, Krankheit und
Fortschrittsstand einen kompletten Wochenplan (bis Zielmonat) - deterministisch,
ohne KI, laeuft in GitHub Actions (sync.py) und braucht kein Claude-Abo.

Regeln (Willis "Master", siehe Memory/Notizen):
  * Rad Zone 2 fast jeden Morgen, moeglichst nuechtern (Start 45 min, wird Schritt fuer
    Schritt laenger bis max. 60 min - gesteigert wird vor allem beim Laufen)
      Rad-Start = Abfahrt - Raddauer - 30 min, nie vor 06:00; passt es nicht in
      den Morgen, wandert es nach Feierabend (dann nicht mehr nuechtern)
  * 2 Ruhetage (nur lockeres Rad + EMOM) - gewaehlt nach dem Dienstplan
  * 1x VO2max-Intervalle (Lauf), 1x Schwellentraining auf dem Rad (2 x 20 min am Ende),
    1x schweres Beintraining, 1x langer Lauf, 1-2x lockerer Zone-2-Lauf
    (3 Lauftage am Anfang, danach 4), 2x Core, 1x Arme/Schultern, EMOM als Bonus
  * Langes Rad ist standardmaessig AUS (Einstellung includeLongRide, per Coach/Einstellungen)
  * Aufbau: 3 Aufbauwochen + 1 Recovery-Woche, jede Aufbauwoche etwas mehr
    (Raddauer, langer Lauf, Intervalle, Schwelle), vor dem Wettkampf Taper
  * Krankheit: Pause, danach sanfter Wiedereinstieg, Fortschritt pausiert

Planmodi (Einstellung planMode):
  * "allrounder" (Standard): Marathon-Aufbau + Kraft - Push 2x, Pull 2x, Beine 1x pro Woche, Rad und Lauf im
    Wechsel, VO2max-Laeufe, Schwelle auf dem Rad (siehe planner_allrounder.py)
  * "classic": der fruehere Ultra-Plan (taegliches Rad, EMOM, Arme/Schultern) - bleibt zur Auswahl erhalten

Alle Zeiten sind lokale Minuten seit Mitternacht. Keine Netzwerk-/IO-Zugriffe.
"""

from __future__ import annotations

import copy
import math
from datetime import date, datetime, timedelta

WEEKDAYS_DE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]

PROGRAM_START_MONDAY = date(2026, 10, 5)   # erste Ausbildungs-Trainingswoche = Fortschritts-Schritt 0
ROTATION_ANCHOR_MONDAY = date(2026, 8, 24)  # gleicher Anker wie rotation.cycleStartMonday im Plan
BLOCK = 4                                    # 3 Aufbau + 1 Recovery

DEFAULT_SETTINGS = {
    "travelMin": 75,            # Fahrzeit je Strecke
    "departBufferMin": 15,      # Puffer vor Schichtbeginn
    "prepBufferMin": 30,        # Zeit zwischen Rad-Ende und Abfahrt
    "afterBufferMin": 30,       # Zeit zwischen Rueckkehr und erster Einheit
    "dayStartMin": 6 * 60,
    "dayEndMin": 21 * 60 + 30,
    "offdayBikeStartMin": 7 * 60,
    "longSessionStartMin": 9 * 60,
    "afternoonStartMin": 16 * 60 + 30,
    "planMode": "allrounder",   # allrounder (Marathon + Push/Pull/Beine) | classic (alter Ultra-Plan)
    "raceDate": "2027-09-26",   # Platzhalter (Marathon Ende September 2027) - in der Website aenderbar
    "raceName": "Marathon",
    "raceDistanceKm": 42.195,
    "gymOnLateShift": False,    # Studio-Einheiten (Push/Pull/Beine) auch an Spaetschicht-Tagen?
    "extraRaces": [],           # weitere Wettkaempfe, z. B. eine Generalprobe: [{"date": "2027-05-08", "name": "Probe-Backyard", "start": "13:00", "laps": 8, "lapKm": 6.7, "detail": "..."}]
    "bRace": None,              # Zwischenziel: {"date": "2026-11-28", "name": "Backyard-Lauf", "detail": "...", "km": 30} - Tapering davor, Erholung danach
    "runDays": None,            # Laufeinheiten pro Woche fest vorgeben (sonst 3, ab Fortschrittsstufe 4 dann 4)
    "hardFrom": None,           # "2026-11-09": davor keine harten Einheiten (VO2max, Schwelle, langer Lauf, schwere Beine)
    "returnRamp": "normal",     # Wiedereinstieg nach Krankheit: "normal" (vorsichtig) | "fast" (Rueckkehr schon nach ca. 2 Wochen bei 100 %)
    "garminWorkouts": True,     # besondere Laeufe (Intervalle, Backyard-Simulation, langer Lauf) als Workout in Garmin Connect anlegen
    "miniStart": "2026-10-26",  # ab dieser Woche steigern sich Laufband-Steigung und Wandsitzen-Dauer
    "miniSessions": True,       # kleine Zusatzreize (Wandsitzen/Waden nach dem Lauf, Rueckwaertsgehen, Stairmaster, Spruenge) - je Woche begrenzt
    "gymForce": {},             # ausdruecklich gewuenschte Studio-Tage {"2026-10-27": "Push"} - gelten auch an Spaetschicht-/Wiedereinstiegstagen
    "runKmDay": {},             # Lauflaenge eines bestimmten Tages in km, z. B. {"2026-11-02": 6}
    "preMini": {},              # Mini-Einheiten VOR dem Krafttraining an diesem Studio-Tag, z. B. {"2026-11-02": ["Rückwärtsgehen am Berg", "Stairmaster (15 min)"]}
    "legAccessory": False,      # zusaetzliche knieschonende Beinkraft (Beine ergaenzend) an bis zu 2 Push-/Pull-Tagen pro Woche
    "bikeFixedMin": None,       # feste Dauer fuer Rad Zone 2 in Minuten (sonst automatisch 45-60)
    "noRunDays": [],            # Tage ohne Lauf (z. B. Tag war schon Rad/Studio, Lauf bewusst ausgelassen)
    "hybridFrom": None,         # ab diesem Montag (YYYY-MM-DD) Hybrid-Wochenmuster: Ergo-Bloecke/Schwelle im Wechsel, schwere Beine/Bein-Ausdauer im Wechsel, Oberkoerper-EMOM statt Push/Pull
    "miniForce": {},            # {"2026-12-03": {"after": "17:30", "units": ["Core (Studio)", "Rückwärtsgehen am Berg"]}}: Zusatzeinheiten an bestimmten Tagen (z. B. Studio bei einem Seminar)
    "ergoForce": [],            # Tage mit leichten Ergo-Bloecken (Rudern/SkiErg), auch in ruhigen Wochen
    "hardPlan": {},             # {"2026-12-28": ["long", "legs"]}: in dieser Woche nur diese harten Einheiten (long, vo2, ergo, legs, endu) - Wiedereinstieg nach Pause
    "returnWeeks": {},          # {"2026-12-14": 0.5, ...}: Faktor fuer Umfang/Kilometer in einzelnen Wochen (Wiedereinstieg nach Pause)
    "sleepAfterLateMin": 570,   # Hybrid: nach spaeter Heimkehr (Spaetschicht) erste Einheit fruehestens Heimkehr + 9,5 h (8,5 h Bettzeit + Aufstehen); 0 = aus
    "restAuto": False,          # Hybrid: freien Tag der Woche automatisch waehlen (bevorzugt ein Spaetschicht-Tag, sonst Sonntag)
    "restWeekdays": [],         # feste freie Wochentage im Hybrid-Modus (0 = Montag ... 6 = Sonntag)
    "indoor": False,            # Laufband-Vorgaben (km/h) in Lauf-Einheiten
    "z2Kmh": 9.0,               # Laufband Zone 2 (Startwert, der Puls entscheidet)
    "vo2Kmh": 13.5,             # Laufband-Intervalle (Startwert, wird nach Puls angepasst)
    "longForce": [],            # ausdruecklicher Tag fuer den langen Lauf, z. B. ["2026-11-14"]
    "noThrDays": [],            # an diesen Tagen keine Schwellen-Einheit (alles andere bleibt moeglich)
    "noHardDays": [],           # Tage ohne harte Einheiten (langer Lauf, VO2max, Schwelle, schwere Beine)
    "vo2Track": {},             # Datum -> Anzahl 400-m-Wiederholungen auf der Bahn statt Zeit-Intervalle (Tag der VO2max-Einheit)
    "legsForce": [],            # Tage, an denen schwere Beine ausdruecklich stattfinden sollen (auch in Wochen mit noLegsWeeks)
    "longKmWeek": {},           # abgesprochene Laenge des langen Laufs in einer Woche (Montag -> km), z. B. {"2026-11-02": 6}; gilt auch im Wiedereinstieg
    "runForceDays": [],         # Tage, an denen ausdruecklich gelaufen werden soll (Laenge automatisch; mit Laenge siehe runKmDay)
    "noGymDays": [],            # Tage ohne Studio-Kraft (Push/Pull/Beine)
    "bikeHrCap": {},            # {"2026-12-07": 130}: Rad an diesem Tag nur nach Puls (max. bpm), z. B. nach Zahn-OP
    "coreStudioOffWeeks": [],   # Montage von Wochen ohne Core im Studio (Core zu Hause bleibt), z. B. ["2026-11-09"]
    "noRecoveryWeeks": [],      # Montage von Wochen, die trotz Wochenrhythmus KEINE Recovery-Woche sein sollen, z. B. ["2026-11-09"]
    "bSimDate": None,           # fester Tag der Backyard-Simulation (z. B. mit Freunden), z. B. "2026-11-20"; nur in dieser Woche, sonst keine Simulation
    "bSims": {},                # mehrere Backyard-Simulationen: {"2027-03-27": 4, "2027-05-15": 8}
    "bSimLaps": 3,              # Runden der Backyard-Simulation an diesem Tag
    "plyoMinis": True,          # Sprungübungen (Pogo/Skippings) nach lockeren Läufen
    "plyoFrom": None,           # ab diesem Montag: Plyometrie (Seil, Boxjumps, Sprung-Ausfallschritte) auf EMOM-/Arbeitstagen, stufenweise aufgebaut
    "plyoPerWeek": 2,
    "ropeFrom": None,           # ab diesem Tag: Seilspringen als Aufwaermen vor der ersten Einheit (Lauf > Studio > Rad), stufenweise 3x40 bis 3x100
    "equipWorkDays": False,     # Geraete (Ergo, Stairmaster, Laufband rueckwaerts) nur an Arbeitstagen (Studio = Arbeitsplatz) bzw. EMOM-Tagen
    "backIncline": None,        # feste Steigung beim Rückwärtsgehen in % (sonst steigend 6 -> 12)
    "wallSitSec": None,         # feste Dauer beim Wandsitzen in Sekunden (sonst steigend 45 -> 60 -> 75)
    "backSpeed": None,          # feste Geschwindigkeit beim Rückwärtsgehen in km/h als Text, z. B. "4"
    "noLegsWeeks": [],          # Montage von Wochen ohne schweres Beintraining (z. B. weil Kurse die Beine schon belasten), z. B. ["2026-11-02"]
    "restDays": [],             # ausdruecklich gewuenschte Ruhetage, z. B. ["2026-10-31"]: an dem Tag ist nichts geplant, der Rest der Woche wird neu verteilt
    "wallSitAfterBike": [],     # Tage ohne Lauf, an denen Wandsitzen + Waden stattdessen direkt nach dem Rad kommen, z. B. ["2026-10-29"]
    "coreSessions": 2,          # Core pro Woche (eine im Studio an Maschinen, eine zu Hause) - optional
    "runScalePct": 100,         # Regler fuer den Laufumfang (Z2- und langer Lauf), 50-130 %
    "longRunMaxKm": 32,         # Obergrenze fuer den langen Lauf (Marathon-Aufbau)
    "lateShiftFromMin": 12 * 60,  # Schichtbeginn ab hier = Spaetschicht: dann kein Studio-/Beintraining
    "ftpW": None,               # leer = automatisch von Garmin; sonst eigener FTP-Wert (Watt)
    "ref5kSec": None,           # leer = Garmin-Prognose; sonst eigene 5-km-Zeit in Sekunden
    "includeLongRide": False,   # langes Rad: zum Start aus, per Coach wieder einschaltbar
    "bikeMaxMin": 60,           # taegliches Rad Zone 2 maximal (Laufen hat Prioritaet)
    "includeLegStabi": False,   # aktuell wegen Knie raus, per Schalter wieder reinholbar
    "includeLegSupersets": False,
}

DEFAULT_LIBRARY = {
    "emom1": {"name": "EMOM Plan 1", "durationMin": 10,
              "detail": "10 min: jede Minute 10 Klimmzüge + 15 Liegestütze",
              "exercises": [{"name": "Klimmzüge", "sets": 10, "reps": "10 pro Minute", "rest": "Rest der Minute"},
                            {"name": "Liegestütze", "sets": 10, "reps": "15 pro Minute", "rest": "Rest der Minute"}]},
    "emom2": {"name": "EMOM Plan 2", "durationMin": 10,
              "detail": "10 min: jede Minute 10 Klimmzüge + 10 Dips",
              "exercises": [{"name": "Klimmzüge", "sets": 10, "reps": "10 pro Minute", "rest": "Rest der Minute"},
                            {"name": "Dips", "sets": 10, "reps": "10 pro Minute", "rest": "Rest der Minute"}]},
    "heavyLegs": {"name": "Schweres Beintraining", "durationMin": 65,
                  "detail": "Kniebeuge, Kreuzheben, Adduktoren (Innen-/Außenseite), Wadenheben, Beinbeuger · komplette Beinkette in einer Einheit",
                  "exercises": [{"name": "Kniebeuge", "sets": 2, "reps": "6–8", "rest": "3–4 min"},
                                {"name": "Kreuzheben", "sets": 2, "reps": "6–8", "rest": "3–4 min"},
                                {"name": "Adduktoren Innenseite", "sets": 2, "reps": "6–8", "rest": "3–4 min"},
                                {"name": "Adduktoren Außenseite", "sets": 2, "reps": "6–8", "rest": "3–4 min"},
                                {"name": "Wadenheben", "sets": 2, "reps": "6–8", "rest": "3–4 min"},
                                {"name": "Beinbeuger", "sets": 2, "reps": "6–8", "rest": "3–4 min"}]},
    "heavyLegsHybrid": {"name": "Schweres Beintraining", "durationMin": 65,
                        "detail": "Kniebeuge, Kreuzheben/RDL, Hip Thrust, Adduktoren, schwere Waden · 4–6 Wiederholungen, lange Pausen, nicht bis zum Versagen",
                        "exercises": [{"name": "Kniebeuge (Stange auf dem Nacken)", "sets": 3, "reps": "4–6", "rest": "3 min"},
                                      {"name": "Kreuzheben oder Rumänisches Kreuzheben", "sets": 3, "reps": "5–6", "rest": "3 min"},
                                      {"name": "Hip Thrust", "sets": 3, "reps": "6–8", "rest": "2 min"},
                                      {"name": "Adduktoren Innenseite", "sets": 3, "reps": "8–10", "rest": "90 s"},
                                      {"name": "Adduktoren Außenseite", "sets": 3, "reps": "8–10", "rest": "90 s"},
                                      {"name": "Wadenheben schwer (auf der Stufe, Gewicht im Nacken, 3 s hoch, 3 s runter, unten richtig dehnen)", "sets": 3, "reps": "6–8", "rest": "90 s"}]},
    "legEndurance": {"name": "Bein-Ausdauer-Tag", "durationMin": 60,
                     "detail": "Beinstrecker 4×30, danach Beinbeuger 4×20–30 (Gewicht eintragen), dann Hyrox-Zirkel: Wallballs, Kniebeuge und Ausfallschritte mit Zusatzgewicht, Schienbeinheber, Wadenheben · direkt weiter, 4 Runden",
                     "exercises": [{"name": "Aufwärmen: Rudern oder Rad locker", "sets": 1, "reps": "5–10 min", "rest": "-"},
                                   {"name": "Beinstrecker (Gewicht eintragen)", "sets": 4, "reps": "30", "rest": "30 s"},
                                   {"name": "Beinbeuger (Gewicht eintragen)", "sets": 4, "reps": "20–30", "rest": "30 s"},
                                   {"name": "Hyrox-Zirkel: Wallballs", "sets": 4, "reps": "20", "rest": "direkt weiter"},
                                   {"name": "Hyrox-Zirkel: Kniebeuge mit Zusatzgewicht", "sets": 4, "reps": "20", "rest": "direkt weiter"},
                                   {"name": "Hyrox-Zirkel: Ausfallschritte mit Zusatzgewicht", "sets": 4, "reps": "20 (10 pro Seite)", "rest": "direkt weiter"},
                                   {"name": "Hyrox-Zirkel: Schienbeinheber", "sets": 4, "reps": "20", "rest": "direkt weiter"},
                                   {"name": "Hyrox-Zirkel: Wadenheben (Stufe)", "sets": 4, "reps": "20", "rest": "2 min Pause nach der Runde"}]},
    "ergoBlocks": {"name": "Ergo-Blöcke (Rudern/SkiErg)", "durationMin": 55,
                   "detail": "10 min locker · 6 Blöcke à 5 min im Wechsel Rudern und SkiErg, je 1 min Pause · Block 1–2 Puls 140–150, Block 3–6 Puls 150–162, nie über 165 · 5 min ausrollen",
                   "exercises": [{"name": "Einrollen locker (Rudern, SkiErg oder Rad)", "sets": 1, "reps": "10 min", "rest": "-"},
                                 {"name": "Block 1: Rudern (Puls 140–150)", "sets": 1, "reps": "5 min", "rest": "1 min"},
                                 {"name": "Block 2: SkiErg (Puls 140–150)", "sets": 1, "reps": "5 min", "rest": "1 min"},
                                 {"name": "Block 3: Rudern (Puls 150–162)", "sets": 1, "reps": "5 min", "rest": "1 min"},
                                 {"name": "Block 4: SkiErg (Puls 150–162)", "sets": 1, "reps": "5 min", "rest": "1 min"},
                                 {"name": "Block 5: Rudern (Puls 150–162)", "sets": 1, "reps": "5 min", "rest": "1 min"},
                                 {"name": "Block 6: SkiErg (Puls 150–162)", "sets": 1, "reps": "5 min", "rest": "-"},
                                 {"name": "Ausrollen locker", "sets": 1, "reps": "5 min", "rest": "-"}]},
    "armsHybrid": {"name": "Schulter/Arme", "durationMin": 40,
                   "detail": "Bizeps (Strict Curls, Hammercurls), Trizeps (vor und hinter dem Körper), Schulter (seitlich, oben, hinten) · 2 Sätze je Armübung, 3 Sätze je Schulterübung",
                   "exercises": [{"name": "Strict Curls", "sets": 2, "reps": "8–10", "rest": "90 s"},
                                 {"name": "Hammercurls", "sets": 2, "reps": "10", "rest": "60 s"},
                                 {"name": "Trizeps vor dem Körper (Kabel/Trizepsdrücken)", "sets": 2, "reps": "10", "rest": "60 s"},
                                 {"name": "Trizeps hinter dem Körper (Überkopf-Strecken)", "sets": 2, "reps": "10", "rest": "60 s"},
                                 {"name": "Seitheben (seitliche Schulter)", "sets": 3, "reps": "12", "rest": "60 s"},
                                 {"name": "Schulterdrücken (obere Schulter)", "sets": 3, "reps": "8–10", "rest": "2 min"},
                                 {"name": "Hintere Schulter (Reverse Butterfly)", "sets": 3, "reps": "12", "rest": "60 s"}]},
    "coreHybrid": {"name": "Core", "durationMin": 16,
                   "detail": "16 min Rumpf als Zirkel, 2 Runden: Plank, seitlicher Plank, Russian Twist, Leg Raises, Bauchroller · zwischen den Übungen 30 s, nach dem Bauchroller 90 s Pause, dann nächste Runde · Bauchroller nur so weit, wie der Bauch sauber hält",
                   "exercises": [{"name": "Plank", "sets": 2, "reps": "60 s", "rest": "30 s"},
                                 {"name": "Seitlicher Plank", "sets": 2, "reps": "45 s pro Seite", "rest": "30 s"},
                                 {"name": "Russian Twist", "sets": 2, "reps": "20", "rest": "30 s"},
                                 {"name": "Leg Raises", "sets": 2, "reps": "20", "rest": "30 s"},
                                 {"name": "Bauchroller (kniend, Rücken gerade, nur so weit, wie du den Rücken stabil hältst)", "sets": 2, "reps": "6–8", "rest": "90 s, dann nächste Runde"}]},
    "mobilityLegs": {"name": "Mobility Beine", "durationMin": 12,
                     "detail": "12 min Dehnen für die Beine in dieser Reihenfolge: unterer Rücken und Beinrückseite, Hüfte, Gesäß, Adduktoren, Waden",
                     "exercises": [{"name": "Sitzende Vorbeuge (Beine gestreckt, mit den Händen zu den Füßen)", "sets": 1, "reps": "60 s", "rest": "-"},
                                   {"name": "Beinrückseite in Rückenlage (Bein senkrecht nach oben strecken)", "sets": 1, "reps": "45 s pro Seite", "rest": "-"},
                                   {"name": "Fersensitz mit Beckenheben (Hüfte und Oberschenkelvorderseite)", "sets": 1, "reps": "45 s", "rest": "-"},
                                   {"name": "90/90 Hüftrotation", "sets": 1, "reps": "8 pro Seite", "rest": "-"},
                                   {"name": "Taube (Knie waagerecht vor dir, nach vorn lehnen)", "sets": 1, "reps": "60 s pro Seite", "rest": "-"},
                                   {"name": "Schmetterling (Adduktoren)", "sets": 1, "reps": "60 s", "rest": "-"},
                                   {"name": "Wadendehnung an der Wand (Ferse unten, Knie erst gestreckt, dann gebeugt)", "sets": 1, "reps": "45 s + 30 s pro Seite", "rest": "-"}]},
    "plyoHybrid": {"name": "Plyometrie", "durationMin": 10,
                   "detail": "Sprünge für federnde, steife Sehnen: Seilspringen, Boxjumps, Sprung-Ausfallschritte · wird über die Wochen aufgebaut (erst nur Seil, dann Box, dann Ausfallschritte) · frisch vor dem Hauptteil, kurzer Bodenkontakt, von der Box immer RUNTERSTEIGEN",
                   "exercises": [{"name": "Seilspringen (kurzer Bodenkontakt, auf den Fußballen)", "sets": 3, "reps": "1 min", "rest": "30 s"},
                                 {"name": "Boxjumps (Box knie- bis oberschenkelhoch, hochspringen, runtersteigen)", "sets": 3, "reps": "8", "rest": "60 s"},
                                 {"name": "Sprung-Ausfallschritte (Bein hinten auf der Bank, vorderes Bein springt) – nur wenn das Knie ruhig ist", "sets": 2, "reps": "6 pro Seite", "rest": "60 s"}]},
    "upperEmom1": {"name": "EMOM", "durationMin": 10,
                   "detail": "10 min EMOM: jede Minute 10 Klimmzüge + 15 Liegestütze · erstmal mit Körpergewicht (Klimmzüge notfalls mit Gummiband), später mit Zusatzgewicht",
                   "exercises": [{"name": "Klimmzüge (Körpergewicht, notfalls Gummiband)", "sets": 10, "reps": "10 pro Minute", "rest": "Rest der Minute"},
                                 {"name": "Liegestütze (Körpergewicht, später Zusatzgewicht)", "sets": 10, "reps": "15 pro Minute", "rest": "Rest der Minute"}]},
    "legAccessory": {"name": "Beine ergänzend", "durationMin": 25,
                     "detail": "Rumänisches Kreuzheben, Beinpresse, Beinbeuger, Hip Thrust · knieschonend, 3 Sätze, kontrolliert absenken",
                     "exercises": [{"name": "Rumänisches Kreuzheben (Kurzhanteln)", "sets": 3, "reps": "10", "rest": "90 s"},
                                   {"name": "Beinpresse (Knie höchstens 90°, 3 s absenken)", "sets": 3, "reps": "12", "rest": "90 s"},
                                   {"name": "Beinbeuger (Maschine, 3 s absenken)", "sets": 3, "reps": "12", "rest": "60 s"},
                                   {"name": "Hip Thrust", "sets": 3, "reps": "12", "rest": "60 s"}]},
    "legStabi": {"name": "Bein-Stabi", "durationMin": 20,
                 "detail": "Einbeinstand, Copenhagen Plank, Ausfallschritte, seitliches Beinheben",
                 "exercises": [{"name": "Einbeinstand", "sets": 3, "reps": "30–45 s", "rest": "30 s"},
                               {"name": "Copenhagen Plank", "sets": 3, "reps": "20–30 s pro Seite", "rest": "30 s"},
                               {"name": "Ausfallschritte", "sets": 3, "reps": "10–12 pro Seite", "rest": "30 s"},
                               {"name": "Seitliches Beinheben", "sets": 3, "reps": "12–15 pro Seite", "rest": "30 s"}]},
    "legSupersets": {"name": "Bein-Supersätze", "durationMin": 15,
                     "detail": "Beinstrecker + Beinbeuger + Wadenheben als Superset, danach Schienbein + Core",
                     "exercises": [{"name": "Beinstrecker", "sets": 3, "reps": "20", "rest": "2 min"},
                                   {"name": "Beinbeuger", "sets": 3, "reps": "20", "rest": "2 min"},
                                   {"name": "Wadenheben", "sets": 3, "reps": "20", "rest": "2 min"},
                                   {"name": "Schienbein", "sets": 3, "reps": "20", "rest": "1 min"}]},
    "push": {"name": "Push", "durationMin": 60,
             "detail": "Brust, Schulter (oben/seitlich), Trizeps · Brustpresse, Schrägbank, Butterfly, Schulterdrücken, Seitheben, Trizepsdrücken",
             "exercises": [{"name": "Brustpresse / Bankdrücken", "sets": 3, "reps": "6–10", "rest": "2–3 min"},
                           {"name": "Schrägbankdrücken", "sets": 3, "reps": "8–10", "rest": "2 min"},
                           {"name": "Butterfly", "sets": 3, "reps": "12", "rest": "90 s"},
                           {"name": "Schulterdrücken (obere Schulter)", "sets": 3, "reps": "8–10", "rest": "2 min"},
                           {"name": "Seitheben (seitliche Schulter)", "sets": 3, "reps": "12–15", "rest": "60 s"},
                           {"name": "Trizepsdrücken", "sets": 3, "reps": "10–12", "rest": "60 s"}]},
    "pull": {"name": "Pull", "durationMin": 60,
             "detail": "Rücken, hintere Schulter, Bizeps · Latzug, Rudern, Überzüge, Reverse Butterfly, Bizepscurls",
             "exercises": [{"name": "Latzug (oder Klimmzüge)", "sets": 3, "reps": "8–10", "rest": "2 min"},
                           {"name": "Rudern (Kabel/Maschine)", "sets": 3, "reps": "8–10", "rest": "2 min"},
                           {"name": "Überzüge (Pullover)", "sets": 3, "reps": "10–12", "rest": "90 s"},
                           {"name": "Hintere Schulter (Reverse Butterfly)", "sets": 3, "reps": "12–15", "rest": "60 s"},
                           {"name": "Bizepscurls", "sets": 3, "reps": "10–12", "rest": "60 s"},
                           {"name": "Hammercurls", "sets": 2, "reps": "12", "rest": "60 s"}]},
    "core": {"name": "Core (zu Hause)", "durationMin": 12, "detail": "12 min Körpergewicht",
             "exercises": [{"name": "Plank", "sets": 3, "reps": "45 s", "rest": "30 s"},
                           {"name": "Seitstütz", "sets": 3, "reps": "30 s pro Seite", "rest": "30 s"},
                           {"name": "Dead Bug", "sets": 3, "reps": "10 pro Seite", "rest": "30 s"},
                           {"name": "Hollow Hold", "sets": 3, "reps": "20 s", "rest": "30 s"}]},
    "coreGym": {"name": "Core (Studio)", "durationMin": 15, "detail": "15 min an Maschinen/Kabel",
                "exercises": [{"name": "Bauchmaschine", "sets": 3, "reps": "12–15", "rest": "45 s"},
                              {"name": "Rotationsmaschine / Kabel-Holzfäller", "sets": 3, "reps": "12 pro Seite", "rest": "45 s"},
                              {"name": "Beinheben hängend", "sets": 3, "reps": "10", "rest": "45 s"},
                              {"name": "Rückenstrecker", "sets": 3, "reps": "12", "rest": "45 s"}]},
    "armShoulders": {"name": "Arme/Schultern", "durationMin": 25,
                     "detail": "Schulterdrücken, Seitheben, hintere Schulter, Bizeps-/Trizepsdrücken · 3×10–12 Wdh.",
                     "exercises": [{"name": "Schulterdrücken", "sets": 3, "reps": "10–12", "rest": "60 s"},
                                   {"name": "Seitheben", "sets": 3, "reps": "10–12", "rest": "60 s"},
                                   {"name": "Hintere Schulter (Reverse Flys)", "sets": 3, "reps": "10–12", "rest": "60 s"},
                                   {"name": "Bizepscurls", "sets": 3, "reps": "10–12", "rest": "60 s"},
                                   {"name": "Trizepsdrücken", "sets": 3, "reps": "10–12", "rest": "60 s"}]},
}

BIKE_TYPES = ["cycling", "indoor_cycling", "virtual_ride"]
BIKE_KMH = 27.5          # Schaetzwert: geplante Rad-Minuten -> Rad-km fuer das Wochenziel
JOG_KM = 3.3             # "Lockeres Auslaufen" vor dem Wettkampf: ca. 20 min in Zone 2

# Einheit -> Schluessel der Uebungsbibliothek. Gleich wie UNIT_LIB_KEY in js/units.js: nur diese Listen kann sich die Seite selbst holen,
# alle anderen (und jede abweichende Liste) muessen in der schlanken Wochenfassung mitkommen (siehe compact_week).
UNIT_LIB_KEY = {
    "Push": "push", "Pull": "pull", "Schweres Beintraining": "heavyLegsHybrid", "Core (zu Hause)": "core", "Core (Studio)": "coreGym",
    "Bein-Stabi": "legStabi", "Bein-Supersätze": "legSupersets", "Arme/Schultern": "armShoulders",
    "Bein-Ausdauer-Tag": "legEndurance", "Schulter/Arme": "armsHybrid", "Oberkörper-EMOM": "upperEmom1", "Core": "coreHybrid",
    "Ergo-Blöcke (Rudern/SkiErg)": "ergoBlocks", "Mobility Beine (12 min)": "mobilityLegs", "Plyometrie": "plyoHybrid",
}

# Verletzung / Beschwerden: was fuer den Tag wegfaellt. run = betrifft das Laufen (dann auch
# sanfter Wiedereinstieg und Fortschrittspause danach), auto_days = laeuft von selbst aus.
SHORT_ILLNESS_DAYS = 3   # bis hierhin: kurzer Wiedereinstieg statt einer ganzen Aufbauwoche Pause
LONG_ILLNESS_DAYS = 8    # Hybrid, ab hier: Wiedereinstieg in Stufen (erst Rad, dann kurze Laeufe, dann Kraft, harte Einheiten zuletzt)

INJURY = {
    "knie":        {"label": "Knie", "run": True},
    "fuss":        {"label": "Fuß/Achillessehne", "run": True},
    "wade":        {"label": "Wade/Schienbein", "run": True},
    "muskelkater": {"label": "Muskelkater", "run": False, "auto_days": 2},
    "ruecken":     {"label": "Rücken", "run": False},
    "sonstiges":   {"label": "Beschwerden", "run": False},
}


# ----------------------------------------------------------------------------
# Hilfsfunktionen: Zeit
# ----------------------------------------------------------------------------

def hm_to_min(hm: str) -> int:
    h, m = hm.split(":")
    return int(h) * 60 + int(m)


def min_to_hm(minutes: int) -> str:
    minutes = int(round(minutes)) % 1440
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def round_up_15(minutes: float) -> int:
    return int(math.ceil(minutes / 15.0) * 15)


def parse_date(s) -> date:
    if isinstance(s, date):
        return s
    return datetime.strptime(s[:10], "%Y-%m-%d").date()


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


def iso(d: date) -> str:
    return d.strftime("%Y-%m-%d")


def merge_intervals(intervals):
    out = []
    for s, e in sorted(intervals):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


# ----------------------------------------------------------------------------
# Eingaben normalisieren
# ----------------------------------------------------------------------------

def normalize_inputs(raw: dict | None) -> dict:
    """Bringt die vom Browser gespeicherten Eingaben (overrides['__plan']) in eine
    feste Form und fuellt Standardwerte auf. Unbekannte/kaputte Teile werden
    ignoriert statt den ganzen Planlauf abzubrechen."""
    raw = raw or {}
    settings = {**DEFAULT_SETTINGS, **(raw.get("settings") or {})}

    shifts: dict[str, list] = {}
    for d, items in (raw.get("shifts") or {}).items():
        norm = []
        for it in items if isinstance(items, list) else [items]:
            try:
                hm_to_min(it["start"]); hm_to_min(it["end"])
                norm.append({"start": it["start"], "end": it["end"], "label": it.get("label") or "Arbeit"})
            except Exception:
                continue
        if norm:
            shifts[d] = norm

    events = []
    for ev in raw.get("events") or []:
        try:
            parse_date(ev["date"])
            e = {
                "id": ev.get("id") or f"{ev['date']}-{ev.get('title','')}",
                "date": ev["date"][:10],
                "title": ev.get("title") or "Termin",
                "kind": ev.get("kind") or "termin",
                "start": ev.get("start") or None,
                "end": ev.get("end") or None,
                "travelMin": ev.get("travelMin"),
                "note": ev.get("note") or "",
                "load": "hard" if ev.get("load") == "hard" else None,     # koerperlich harter Termin (z. B. Les-Mills-Kurse): kein Studio-Kraft/Beine/Core am Tag
            }
            if e["start"]:
                hm_to_min(e["start"])
            if e["end"]:
                hm_to_min(e["end"])
            events.append(e)
        except Exception:
            continue

    day_status = {}
    for d, st in (raw.get("dayStatus") or {}).items():
        if isinstance(st, dict) and st.get("kind") in ("uni", "frei", "urlaub", "krank"):
            day_status[d] = st

    run_over = {}
    for d, ov in (raw.get("runOverrides") or {}).items():
        if not isinstance(ov, dict):
            continue
        clean = {}
        for k in ("longKm", "z2Km", "b2bKm"):
            try:
                v = float(ov[k])
                if 0 < v < 100:
                    clean[k] = v
            except Exception:
                pass
        for k in ("runDays", "reps", "thrMin", "bikeMin", "vo2Min"):   # Wochenplan: Lauftage, VO2-Wiederholungen (0 = keine), Ergo/Schwelle-Minuten (0 = keine), Rad-Minuten
            try:
                v = int(ov[k])
                if 0 <= v <= 240:
                    clean[k] = v
            except Exception:
                pass
        if "deload" in ov:
            clean["deload"] = bool(ov["deload"])
        if "hill" in ov:
            clean["hill"] = bool(ov["hill"])                      # Hügeltraining statt VO2max-Intervalle
        if "outdoor" in ov:
            clean["outdoor"] = bool(ov["outdoor"])                # Woche ohne Laufband/Studio-Geräte (draußen laufen, kein Stairmaster/Rückwärtsgehen)
        if "ergoLight" in ov:
            clean["ergoLight"] = bool(ov["ergoLight"])            # ruhige Woche: eine lockere Ergo-Einheit an einem Arbeitstag
        try:
            if 0 < float(ov.get("easyMin")) <= 20:
                clean["easyMin"] = float(ov["easyMin"])          # Mindestlänge der lockeren Läufe in dieser Woche
        except (TypeError, ValueError):
            pass
        if clean:
            run_over[d[:10]] = clean

    inj = raw.get("injury") or {}
    injury = {"area": None, "from": None, "to": None}
    if inj.get("from"):
        injury = {"area": inj.get("area") if inj.get("area") in INJURY else "sonstiges", "from": inj["from"], "to": inj.get("to")}

    if injury["to"] and injury["to"] < injury["from"]:
        injury = {"area": None, "from": None, "to": None}       # Ende vor dem Anfang: am selben Tag wieder zurueckgenommen

    sick = raw.get("sick") or {}
    if sick.get("from") and sick.get("to") and sick["to"] < sick["from"]:
        sick = {}
    history = []
    for s in raw.get("sickHistory") or []:
        try:
            if parse_date(s["from"]) <= parse_date(s["to"]):
                history.append({"from": s["from"][:10], "to": s["to"][:10]})
        except Exception:
            continue
    prog = raw.get("progression") or {}
    return {
        "settings": settings,
        "shifts": shifts,
        "events": events,
        "dayStatus": day_status,
        "sick": {"from": sick.get("from"), "to": sick.get("to")},
        "sickHistory": history,                                  # fruehere Krankheiten: ihre Tage bleiben Krankheitstage, der Aufbau rechnet nur mit "sick"
        "injury": injury,
        "progression": {"offsetWeeks": int(prog.get("offsetWeeks") or 0)},
        "library": merge_library(raw.get("library")),
        "deload": raw.get("deload") or {},
        "metrics": raw.get("metrics") or {},
        "runOverrides": run_over,
        "longCapSet": bool((raw.get("settings") or {}).get("longRunMaxKm")),      # Obergrenze selbst eingetragen: gilt auch fuer fest vereinbarte Wochen
    }


def in_ranges(ds: str, ranges) -> bool:
    return any(r["from"] <= ds <= r["to"] for r in ranges)


def rest_dates(inputs: dict) -> set:
    """Tage ohne Training auf Wunsch: Einstellung restDays oder ein ganztaegiger Termin der Art "frei"."""
    return set(inputs["settings"].get("restDays") or []) | {e["date"] for e in inputs["events"] if e["kind"] == "frei" and not e["start"]}


def merge_library(user_lib: dict | None, template_lib: dict | None = None) -> dict:
    lib = copy.deepcopy(DEFAULT_LIBRARY)
    for src in (template_lib, user_lib):
        for key, entry in (src or {}).items():
            if not isinstance(entry, dict):
                continue
            base = lib.get(key, {"name": key, "durationMin": 15, "detail": "", "exercises": []})
            base.update({k: v for k, v in entry.items() if v is not None})
            lib[key] = base
    return lib


# ----------------------------------------------------------------------------
# Tageskontext: was ist an diesem Tag belegt, welche Fenster sind frei?
# ----------------------------------------------------------------------------

class DayCtx:
    def __init__(self, d: date):
        self.date = d
        self.idx = d.weekday()
        self.weekday = WEEKDAYS_DE[self.idx]
        self.kind = "free"          # free | work | school | urlaub | krank
        self.busy: list[list[int]] = []
        self.agenda: list[dict] = []
        self.depart: int | None = None
        self.leave: int | None = None      # Abfahrt fuer die Anzeige: zur Schicht, sonst zum ersten Termin mit Fahrzeit
        self.leave_travel = 0              # Fahrzeit je Strecke dazu
        self.return_: int | None = None
        self.focus_prefix = ""
        self.sick_return_level = None   # None | "rest" | "easy" | float Faktor
        self.sick_guess = False
        self.back_from = "Krankheit"    # wonach der Wiedereinstieg ist (Krankheit | Verletzung)
        self.ret_day = None             # Hybrid: Tag n nach einer Krankheit ab 4 Tagen (1 = erster Tag danach), solange der Wiedereinstieg laeuft
        self.ret_scale = None           # Faktor fuer die Lauflaenge im Stufen-Wiedereinstieg (None = der Stufenwert sick_return_level gilt)
        self.ret_light = False          # Krafttraining noch leicht (1 Satz weniger)
        self.ret_fed = False            # noch nichts nuechtern
        self.raced_fed = False          # Tage nach einem weiteren Wettkampf: Rad nicht nuechtern
        self.no_vo2 = False             # noch keine Intervall-Laeufe
        self.no_plyo = False            # noch keine Spruenge
        self.no_endu = False            # noch keine Bein-Ausdauer (kommt eine Woche nach den schweren Beinen zurueck)
        self.ret_long = False           # Stufen-Wiedereinstieg nach langer Krankheit laeuft (Tag 1-28)
        self.ret_since = None           # Tage seit dem Ende einer langen Krankheit (1-56): Bruecke zurueck zur Wochen-Tabelle, Seil-Stufen
        self.no_ergo = False            # noch kein Ergo, auch nicht leicht (kommt in der dritten Woche zurueck)
        self.earliest = None            # frueheste Trainingszeit in Minuten (Ausschlafen nach spaeter Heimkehr)
        self.no_run = self.no_hard = self.no_legs = self.no_core = self.no_pull = self.bike_easy = self.no_gym = False
        self.rest = False           # Ruhetag auf Wunsch (wird im Planer wie ein trainingsfreier Tag behandelt)
        self.injury_label = None
        self.shift_start: int | None = None
        self.shift_end: int | None = None
        self.travel = 0
        self.free: list[list[int]] = []

    # --- freie Fenster ---
    def compute_free(self, settings):
        ds, de = settings["dayStartMin"], settings["dayEndMin"]
        ds = max(ds, self.earliest or 0)                   # nach spaeter Heimkehr erst ausschlafen
        busy = merge_intervals([[max(s, 0), min(e, 24 * 60)] for s, e in self.busy])
        free, cursor = [], ds
        for s, e in busy:
            if s > cursor:
                free.append([cursor, min(s, de)])
            cursor = max(cursor, e)
        if cursor < de:
            free.append([cursor, de])
        self.free = [w for w in free if w[1] - w[0] >= 20]
        # Merke, ob ein Fenster direkt auf einen Block folgt (Rueckkehr) - dann Pufferzeit
        self.free_after_busy = {w[0]: any(abs(e - w[0]) <= 1 for _, e in busy) for w in self.free}

    def free_minutes(self):
        return sum(e - s for s, e in self.free)

    def largest_window(self):
        return max((e - s for s, e in self.free), default=0)

    # --- Belegung ---
    def allocate(self, start: int, dur: int):
        out = []
        end = start + dur
        for s, e in self.free:
            if end <= s or start >= e:
                out.append([s, e])
                continue
            if start - s >= 20:
                out.append([s, start])
            if e - end >= 20:
                out.append([end, e])
        self.free = out


def late_return_min(inputs: dict, d: date):
    """Spaeteste Heimkehr an diesem Tag in Minuten (Schicht bzw. Termin mit Uhrzeit, jeweils mit Fahrzeit) oder None."""
    travel_default = int(inputs["settings"]["travelMin"])
    ds, out = iso(d), None
    for sh in inputs["shifts"].get(ds, []):
        out = max(out or 0, hm_to_min(sh["end"]) + travel_default)
    for ev in inputs["events"]:
        if ev["date"] != ds or not ev["start"]:
            continue
        s = hm_to_min(ev["start"])
        e = hm_to_min(ev["end"]) if ev["end"] else s + 60
        tr = ev["travelMin"]
        if tr is None:
            tr = travel_default if ev["kind"] == "schule" else 30
        out = max(out or 0, e + tr)
    return out


def build_day_contexts(monday: date, inputs: dict, today: date) -> list[DayCtx]:
    st = inputs["settings"]
    travel_default = int(st["travelMin"])
    depart_buf = int(st["departBufferMin"])
    sick_from = parse_date(inputs["sick"]["from"]) if inputs["sick"].get("from") else None
    sick_to = parse_date(inputs["sick"]["to"]) if inputs["sick"].get("to") else None
    ongoing_until = None
    if sick_from and not sick_to:
        ongoing_until = max(today, sick_from) + timedelta(days=2)

    inj = inputs["injury"]
    inj_spec = INJURY.get(inj.get("area")) if inj.get("from") else None
    inj_from = parse_date(inj["from"]) if inj_spec else None
    inj_to = parse_date(inj["to"]) if inj_spec and inj.get("to") else None
    if inj_spec and inj_to is None and inj_spec.get("auto_days"):
        inj_to = inj_from + timedelta(days=inj_spec["auto_days"] - 1)
    # ohne Enddatum: laufrelevante Beschwerden gelten rollierend 7 Tage ab heute (jeder Sync verlaengert), sonst 2 Tage
    inj_until = inj_to or ((max(today, inj_from) + timedelta(days=7 if inj_spec['run'] else 2)) if inj_from else None)
    ret_to, ret_len = recovery_info(inputs)
    sick_end = inputs["sick"].get("to") or inputs["sick"].get("_proj_to")
    back_from = "Krankheit" if ret_to is None or (inputs["sick"].get("from") and sick_end and parse_date(sick_end) == ret_to) else "Verletzung"

    load_dates = {ev["date"] for ev in inputs["events"] if ev.get("load") == "hard"}
    forced_run_dates = set((st.get("runKmDay") or {}).keys()) | set(st.get("runForceDays") or [])
    no_gym_dates = set(st.get("noGymDays") or [])

    free_wish = rest_dates(inputs)
    xr_dates = set(extra_races(inputs))                        # weitere Wettkaempfe: Renntag und Tag danach ohne anderes Training
    free_wish |= {iso(x_) for x_ in xr_dates} | {iso(x_ + timedelta(days=1)) for x_ in xr_dates}

    ctxs = []
    for i in range(7):
        d = monday + timedelta(days=i)
        ctx = DayCtx(d)

        def leaves(at, minutes):
            if minutes and (ctx.leave is None or at < ctx.leave):
                ctx.leave, ctx.leave_travel = at, minutes
        ctx.back_from = back_from
        ds = iso(d)
        if ds in load_dates:
            ctx.no_hard = ctx.no_legs = ctx.no_core = ctx.no_gym = True
            ctx.no_run = ds not in forced_run_dates     # die Kurse sind die Einheit des Tages; nur locker Rad davor (ausser Lauf ist ausdruecklich gewuenscht)
            ctx.focus_prefix += "Harter Kurstag (kein Kraft/Beine/Core/Lauf extra) · "
        elif iso(d - timedelta(days=1)) in load_dates:
            ctx.no_legs = True                      # Beine sind nach den Kursen noch muede
        if ds in no_gym_dates:
            ctx.no_gym = True                       # ausdruecklich kein Studio an diesem Tag

        for sh in inputs["shifts"].get(ds, []):
            s, e = hm_to_min(sh["start"]), hm_to_min(sh["end"])
            depart = s - travel_default - depart_buf
            ret = e + travel_default
            ctx.busy.append([depart, ret])
            ctx.shift_start = s if ctx.shift_start is None else min(ctx.shift_start, s)
            ctx.shift_end = e if ctx.shift_end is None else max(ctx.shift_end, e)
            ctx.travel = travel_default
            leaves(depart, travel_default)
            if ctx.depart is None or depart < ctx.depart:
                ctx.depart = depart
            if ctx.return_ is None or ret > ctx.return_:
                ctx.return_ = ret
            ctx.kind = "work"
            ctx.agenda.append({"kind": "arbeit", "title": sh.get("label") or "Arbeit", "start": sh["start"], "end": sh["end"]})
            ctx.focus_prefix += f"Arbeit {sh['start']}–{sh['end']} · Abfahrt {min_to_hm(depart)} · zurück ca. {min_to_hm(ret)} (Fahrt je ca. {fmt_travel(travel_default)}) · "

        day_events = [ev for ev in inputs["events"] if ev["date"] == ds]
        for ev in day_events:
            kind = ev["kind"] if ev["kind"] in ("schule", "termin", "sonstiges") or (ev["kind"] == "frei" and not ev["start"]) else "termin"
            if ev["start"]:
                s = hm_to_min(ev["start"])
                e = hm_to_min(ev["end"]) if ev["end"] else s + 60
                tr = ev["travelMin"]
                if tr is None:
                    tr = travel_default if kind == "schule" else 30
                pre = (tr + depart_buf) if tr else 0
                ctx.busy.append([s - pre, e + tr])
                if kind == "schule" and ctx.kind != "work":
                    ctx.kind = "school"
                if ctx.shift_start is None:
                    leaves(s - pre, tr)
                if ctx.depart is None or s - pre < ctx.depart:
                    ctx.depart = s - pre
                if ctx.return_ is None or e + tr > ctx.return_:
                    ctx.return_ = e + tr
                label = {"schule": "Schule/Seminar"}.get(kind, "Termin")
                ctx.focus_prefix += f"{label} {ev['start']}–{min_to_hm(e)} ({shorten(ev['title'].replace('(', '').replace(')', ''))}) · "
            ctx.agenda.append({"kind": kind, "title": ev["title"], "start": ev["start"], "end": ev["end"], "note": ev.get("note") or ""})

        status = inputs["dayStatus"].get(ds)
        if status:
            k = status["kind"]
            if k == "uni" and not day_events and ctx.shift_start is not None:
                # Uni UND Schicht am selben Tag: zuerst Uni (zu Hause/online, 3 h), dann zur Arbeit
                if ctx.shift_start >= 12 * 60:
                    u0, u1 = 9 * 60, min(13 * 60, ctx.shift_start - travel_default - depart_buf - 60)
                else:
                    u0 = (ctx.shift_end + travel_default + 30) if ctx.shift_end is not None else 16 * 60
                    u1 = u0 + 180
                if u1 > u0:
                    ctx.busy.append([u0, u1])
                ctx.agenda.append({"kind": "schule", "title": "Uni (zu Hause)", "start": None, "end": None,
                                   "note": f"ca. {min_to_hm(u0)}–{min_to_hm(max(u0, u1))} Uhr angenommen, dann Arbeit"})
                ctx.focus_prefix += f"Uni zu Hause (ca. {min_to_hm(u0)}–{min_to_hm(max(u0, u1))} Uhr) · "
            elif k == "uni" and not day_events:
                # Uni-/Schultag ohne genaue Zeit -> ganztaegig belegt (9-16 plus Fahrt)
                s, e = 9 * 60, 16 * 60
                ctx.busy.append([s - travel_default - depart_buf, e + travel_default])
                ctx.depart = s - travel_default - depart_buf if ctx.depart is None else min(ctx.depart, s - travel_default - depart_buf)
                ctx.return_ = e + travel_default if ctx.return_ is None else max(ctx.return_, e + travel_default)
                ctx.kind = "school"
                leaves(s - travel_default - depart_buf, travel_default)
                ctx.agenda.append({"kind": "schule", "title": "Uni/Schule (Zeit offen)", "start": None, "end": None, "note": "ca. 9–16 Uhr angenommen"})
                ctx.focus_prefix += "Uni/Schule (ca. 9–16 Uhr) · "
            elif k == "urlaub":
                ctx.kind = "urlaub"
                ctx.agenda.append({"kind": "urlaub", "title": "Urlaub", "start": None, "end": None})
            elif k == "frei" and not ctx.agenda:
                ctx.agenda.append({"kind": "frei", "title": "Frei", "start": None, "end": None})

        # Krankheit
        is_sick = False
        if sick_from:
            if sick_to is not None:
                is_sick = sick_from <= d <= sick_to
            else:
                is_sick = sick_from <= d <= ongoing_until
        ctx.sick_guess = bool(ongoing_until) and max(today, sick_from) < d <= ongoing_until + timedelta(days=3)      # noch krank gemeldet: die naechsten Trainingstage sind nur geschaetzt
        if is_sick or in_ranges(ds, inputs["sickHistory"]):
            is_sick = True
            ctx.kind = "krank"
            # Sport-Termine (load hard, z. B. Athletics/Teamtraining) fallen aus, solange er krank ist
            hard_titles = {ev["title"] for ev in day_events if ev.get("load") == "hard"}
            if hard_titles:
                ctx.agenda = [a for a in ctx.agenda if not (a.get("kind") == "termin" and a.get("title") in hard_titles)]
            ctx.agenda.append({"kind": "krank", "title": "Krank", "start": None, "end": None})
        elif ds in free_wish or (st.get("hybridFrom") and ds >= st["hybridFrom"] and d.weekday() in (st.get("restWeekdays") or [])):
            ctx.kind = "krank"                      # fuer den Planer: kein Training; angezeigt wird es als Ruhetag
            ctx.rest = True
            if d not in xr_dates and not any(a["kind"] == "frei" for a in ctx.agenda):         # ein eigener Termin "frei" behaelt seinen Titel; ein Wettkampftag heisst nicht "Ruhetag"
                ctx.agenda.append({"kind": "frei", "title": "Ruhetag", "start": None, "end": None})

        # Verletzung / Beschwerden
        if inj_from and inj_from <= d <= inj_until and not is_sick:
            ctx.injury_label = inj_spec["label"]
            if inj_spec["run"]:
                ctx.no_run = ctx.no_hard = ctx.no_legs = ctx.bike_easy = True
            elif inj["area"] == "muskelkater":
                ctx.no_hard = ctx.no_legs = True
            elif inj["area"] == "ruecken":
                ctx.no_legs = ctx.no_core = ctx.no_pull = True
            else:
                ctx.no_hard = ctx.no_legs = True
            hint = {"knie": "kein Lauf, nur lockeres Rad (wenn schmerzfrei)", "fuss": "kein Lauf, nur lockeres Rad (wenn schmerzfrei)",
                    "wade": "kein Lauf, nur lockeres Rad (wenn schmerzfrei)", "muskelkater": "keine harten Einheiten, kein Beintraining",
                    "ruecken": "kein Beintraining, kein Core"}.get(inj["area"], "keine harten Einheiten, kein Beintraining")
            if inj.get("to") and d == inj_to:
                hint = "heute noch schonen, ab morgen wieder Training"
            ctx.agenda.append({"kind": "verletzung", "title": f"Verletzung: {ctx.injury_label}", "start": None, "end": None, "note": hint})
            ctx.focus_prefix += f"{ctx.injury_label}-Beschwerden ({hint}) · "

        # Wiedereinstieg nach Krankheit bzw. laufrelevanter Verletzung
        hybrid_day = bool(st.get("hybridFrom")) and ds >= str(st["hybridFrom"])
        if ret_to is not None and d > ret_to and ret_len <= SHORT_ILLNESS_DAYS:
            delta = (d - ret_to).days
            if delta == 1:
                ctx.sick_return_level = "easy"        # leichte Erkaeltung: 1 Tag locker, dann schnell zurueck
            elif delta <= 3:
                ctx.sick_return_level = 0.7           # noch keine harten Einheiten (VO2max/Schwelle/langer Lauf)
        elif ret_to is not None and d > ret_to and ret_len >= LONG_ILLNESS_DAYS and hybrid_day:
            # Lange Krankheit: Rueckkehr in Stufen, unabhaengig von returnRamp - erst Dauer, dann Haeufigkeit, Haerte zuletzt
            # (Schwellnus 2022 IOC-Konsens, Elliott 2020). Tag 1-2 nur locker Rad · 3-4 kurze lockere Laeufe · 5-7 dazu Core und
            # Oberkoerper · 8-14 dazu Beine (leicht) · 15-21 dazu langer Lauf und Ergo · Spruenge nach 3, Intervall-Laeufe nach 4 Wochen.
            delta = (d - ret_to).days
            manual_week = iso(monday) in (st.get("returnWeeks") or {})       # die Kilometer dieser Woche sind schon von Hand dosiert
            if delta <= 56:
                ctx.ret_since = delta
            if delta <= 28:
                ctx.ret_day = delta
                ctx.no_vo2 = ctx.ret_long = True
            if delta <= 2:
                ctx.sick_return_level = "easy"
            elif delta <= 4:
                ctx.sick_return_level = 0.5
            elif delta <= 14:
                ctx.sick_return_level = 0.85
                ctx.no_hard = True
                ctx.no_legs = ctx.no_legs or delta <= 7
            if delta <= 21:
                ctx.no_plyo = ctx.ret_light = True
                ctx.no_endu = ctx.no_ergo = delta <= 14
                if delta > 2:
                    ctx.ret_scale = 1.0 if manual_week else (0.5 if delta <= 7 else 0.7 if delta <= 14 else 0.85)
            if delta <= 14:
                ctx.ret_fed = True
        elif ret_to is not None and d > ret_to:
            delta = (d - ret_to).days
            fast = st.get("returnRamp") == "fast"
            if delta <= (1 if fast else 3):
                ctx.sick_return_level = "easy"
            elif delta <= 7:
                ctx.sick_return_level = 0.7 if fast else 0.5
            elif delta <= 14:
                ctx.sick_return_level = 0.85 if fast else 0.7
            elif delta <= 21 and not fast:
                ctx.sick_return_level = 0.85
            if hybrid_day and delta <= 14:
                ctx.ret_day = delta
                ctx.no_vo2 = ctx.ret_light = True       # Intervall-Laeufe kommen zuletzt zurueck, die ersten Beintage sind leicht
                ctx.no_plyo = ctx.ret_fed = delta <= 7

        # Schlaf geht vor: nach spaeter Heimkehr beginnt der naechste Trainingstag spaeter (wer unter 6 h schlaeft, wird deutlich oefter krank: Prather 2015)
        sleep_min = int(st.get("sleepAfterLateMin") or 0)
        if sleep_min and hybrid_day:
            back = late_return_min(inputs, d - timedelta(days=1))
            if back is not None:
                first = -(-(back + sleep_min - 24 * 60) // 5) * 5
                if first > int(st["dayStartMin"]):
                    ctx.earliest = first
                    if ctx.kind != "krank":
                        prev_iso = iso(d - timedelta(days=1))
                        if inputs["shifts"].get(prev_iso):
                            late_why = "dem späten Dienst"
                        elif any(ev["date"] == prev_iso and any(w_ in str(ev.get("title") or "").lower() for w_ in RACE_WORDS) for ev in inputs["events"]):
                            late_why = "dem Wettkampf"
                        else:
                            late_why = "dem späten Termin"
                        ctx.focus_prefix += f"Ausschlafen nach {late_why} – Training frühestens {min_to_hm(first)} · "

        bd = (st.get("bRace") or {}).get("date")
        if bd:
            try:
                if 0 <= (parse_date(bd) - d).days <= 3:
                    ctx.no_hard = True                     # letzte Tage vor dem Zwischenziel: nur locker
            except Exception:
                pass
        for x_ in xr_dates:                                # weiterer Wettkampf: er ist der lange Lauf der Woche
            gap_ = (d - x_).days                               # > 0: Tage nach dem Wettkampf
            if -3 <= gap_ <= 9 or monday_of(x_) <= d <= x_:
                ctx.no_hard = True                         # Wettkampfwoche, die drei Tage davor und neun Tage danach: nichts Hartes, kein langer Lauf
            if gap_ in (-2, -1) or 1 <= gap_ <= 9:
                ctx.no_legs = True                         # kein Beintag direkt davor und in den neun Tagen danach
            if 2 <= gap_ <= 4:
                ctx.no_run = True                          # nach dem Ruhetag noch drei Tage ohne Lauf (Rad und Oberkoerper gehen)
            if 1 <= gap_ <= 9:
                ctx.raced_fed = True                       # erst erholen: so lange kein Rad auf nuechternen Magen
        hard_from = st.get("hardFrom")
        if hard_from:
            try:
                if d < parse_date(hard_from):
                    ctx.no_hard = True                     # bis dahin nur Umfang: keine Intervalle/Schwelle/langer Lauf (Kraft bleibt normal)
            except Exception:
                pass
        if iso(d) in (st.get("noHardDays") or []):
            ctx.no_hard = ctx.no_legs = True               # z. B. bereits vergangene Tage: keine Schluesseleinheit/schweren Beine neu dorthin planen
        if iso(d) in (st.get("noRunDays") or []):
            ctx.no_run = True                              # Tage ohne Lauf (ausser einem ausdruecklich gewuenschten Lauf ist hier keiner moeglich)
        ctx.compute_free(st)
        ctxs.append(ctx)
    return ctxs


def shorten(text: str, limit: int = 26) -> str:
    text = " ".join((text or "").split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0] or text[:limit]
    return cut.rstrip(" ,(-") + "…"


def after_breakfast(start) -> str:
    return ", nach dem Frühstück" if start is not None and start < 11 * 60 else ""


def fmt_travel(minutes: int) -> str:
    """Fahrzeit lesbar: 75 -> "1 h 15 min"."""
    h, m = divmod(int(round(minutes)), 60)
    return " ".join(([f"{h} h"] if h else []) + ([f"{m} min"] if m or not h else []))


# ----------------------------------------------------------------------------
# Fortschritt / Wochentyp
# ----------------------------------------------------------------------------

def week_index(monday: date) -> int:
    return (monday - ROTATION_ANCHOR_MONDAY).days // 7


def build_index(p: int) -> int:
    """Anzahl Aufbauwochen bis einschliesslich der letzten Aufbauwoche <= p (0-basiert)."""
    return 3 * (p // BLOCK) + min(p % BLOCK, 2)


def progression_step(p: int) -> int:
    base = build_index(week_index(PROGRAM_START_MONDAY))
    return max(0, build_index(p) - base)


def is_recovery(p: int) -> bool:
    return p % BLOCK == 3


def _range_weeks(frm, to) -> int:
    if not (frm and to):
        return 0
    days = (parse_date(to) - parse_date(frm)).days + 1
    if days <= SHORT_ILLNESS_DAYS:       # leichte Erkaeltung / 1-3 Tage Pause: Fortschritt laeuft weiter
        return 0
    return max(0, math.ceil(days / 7))


def sick_pause_weeks(inputs: dict) -> int:
    """Wochen, um die der Fortschritt nach Krankheit bzw. laufrelevanter Verletzung pausiert."""
    weeks = _range_weeks(inputs["sick"].get("from"), inputs["sick"].get("to") or inputs["sick"].get("_proj_to"))
    inj = inputs["injury"]
    if inj.get("from") and INJURY.get(inj.get("area"), {}).get("run"):
        weeks += _range_weeks(inj["from"], inj.get("to") or inj.get("_proj_to"))
    return weeks


def project_open_ranges(inputs: dict, today: date) -> None:
    """Krankheit / laufrelevante Beschwerden ohne Enddatum gelten rollierend ab heute (jeder Sync verlaengert).
    Fuer den Plan DANACH wird so getan, als endeten sie dann: sanfter Wiedereinstieg + Fortschrittspause,
    statt ab Tag 3 wieder volle Intensitaet zu zeigen."""
    sick = inputs["sick"]
    sick.pop("_proj_to", None)
    if sick.get("from") and not sick.get("to"):
        sick["_proj_to"] = iso(max(today, parse_date(sick["from"])) + timedelta(days=2))
    inj = inputs["injury"]
    inj.pop("_proj_to", None)
    spec = INJURY.get(inj.get("area"))
    if inj.get("from") and not inj.get("to") and spec and spec["run"] and not spec.get("auto_days"):
        inj["_proj_to"] = iso(max(today, parse_date(inj["from"])) + timedelta(days=7))


def recovery_info(inputs: dict):
    """(letzter Tag, Dauer in Tagen) der Krankheit / laufrelevanten Verletzung, die zuletzt endet - sonst (None, 0)."""
    ranges = []
    sick_end = inputs["sick"].get("to") or inputs["sick"].get("_proj_to")
    if inputs["sick"].get("from") and sick_end:
        ranges.append((parse_date(sick_end), inputs["sick"]["from"]))
    inj = inputs["injury"]
    inj_end = inj.get("to") or inj.get("_proj_to")
    if inj.get("from") and inj_end and INJURY.get(inj.get("area"), {}).get("run"):
        ranges.append((parse_date(inj_end), inj["from"]))
    if not ranges:
        return None, 0
    end, frm = max(ranges, key=lambda r: r[0])
    return end, (end - parse_date(frm)).days + 1


def recovery_end(inputs: dict):
    """Letzter Tag der Krankheit / laufrelevanten Verletzung (danach Wiedereinstieg) oder None."""
    return recovery_info(inputs)[0]


def week_params(monday: date, inputs: dict, factor_override: float | None = None) -> dict:
    st = inputs["settings"]
    p = week_index(monday) + inputs["progression"]["offsetWeeks"]
    rec_end = recovery_end(inputs)
    if rec_end and monday > rec_end:
        p -= sick_pause_weeks(inputs)
    recovery = is_recovery(p) and iso(monday) not in (st.get("noRecoveryWeeks") or [])
    _man = inputs["runOverrides"].get(iso(monday)) or {}
    if "deload" in _man:
        recovery = bool(_man["deload"])                       # Wochenplan bestimmt selbst, welche Woche eine Entlastungswoche ist
    s = progression_step(p)
    race_for_step = monday_of(parse_date(st["raceDate"]))
    if monday > race_for_step:
        s = min(s, 8)

    race = parse_date(st["raceDate"])
    race_monday = monday_of(race)
    weeks_to_race = (race_monday - monday).days // 7
    taper_factor, phase = 1.0, "aufbau"
    if weeks_to_race == 0:
        taper_factor, phase = 0.35, "wettkampf"
    elif weeks_to_race == 1:
        taper_factor, phase = 0.55, "taper"
    elif weeks_to_race == 2:
        taper_factor, phase = 0.75, "taper"
    elif weeks_to_race == 3:
        taper_factor, phase = 0.9, "taper"
    elif weeks_to_race < 0:
        k = -weeks_to_race   # 1 = erste Woche nach dem Wettkampf
        if k <= 4:
            taper_factor, phase = [0.3, 0.5, 0.7, 0.85][k - 1], "erholung"

    # Zwischenziel (z. B. Backyard-Lauf): eine Woche Tapering davor, eine ruhige Woche danach
    b_week = 0
    b_laps = 0
    b = st.get("bRace") or {}
    if b.get("date") and phase in ("aufbau",):
        try:
            wb = (monday_of(parse_date(b["date"])) - monday).days // 7
        except Exception:
            wb = None
        if wb == 1:
            b_week = 2                      # Woche davor: weiter aufbauen, aber keine Intervalle/schweren Beine mehr
            b_laps = 2
        elif wb == 2:
            b_laps = 3                      # Backyard-Simulation: 3 Runden (Rennspezifisch statt ein langer Dauerlauf)
        elif wb == 0:
            taper_factor, phase, b_week = 0.6, "taper", 1
        elif wb == -1:
            taper_factor, phase, b_week = 0.5, "erholung", -1

    b_sim_date = None
    sims = dict(st.get("bSims") or {})                  # {"2027-03-27": 4, ...}: mehrere Simulationstage mit eigener Rundenzahl
    if st.get("bSimDate"):
        sims.setdefault(st["bSimDate"], st.get("bSimLaps") or 3)
    if sims and phase in ("aufbau", "recovery"):
        try:
            hit = next(((d_, l_) for d_, l_ in sims.items() if monday == monday_of(parse_date(d_))), None)
            if hit:
                b_laps = max(1, int(hit[1] or 3))
                b_sim_date = iso(parse_date(hit[0]))
            else:
                b_laps = 0                      # nur die gewaehlten Tage haben die Simulation
        except Exception:
            pass

    base_factor = 1.0
    if recovery and phase == "aufbau":
        phase = "recovery"
    deload = inputs["deload"].get(iso(monday))
    deload = (bool(deload) and (deload is True or bool(deload.get("active")))          # Rueckmeldung "Beine schwer" - nie in der Wettkampfwoche
              and phase != "wettkampf" and b_week != 1 and not _race_event(monday, inputs))
    if deload:
        base_factor *= 0.85

    factor = base_factor * taper_factor * (0.7 if phase == "recovery" else 1.0)
    try:
        factor *= float((st.get("returnWeeks") or {}).get(iso(monday)) or 1.0)          # sanfter Wiedereinstieg nach einer Pause (z. B. {"2026-12-14": 0.5})
    except (TypeError, ValueError):
        pass
    if factor_override is not None:
        factor = factor_override

    def half(x):
        return round(x * 2) / 2

    def num(key, default, lo, hi):
        try:
            return max(lo, min(hi, float(st.get(key, default))))
        except Exception:
            return default

    scale = num("runScalePct", 100, 50, 130) / 100.0
    allround = st.get("planMode", "allrounder") == "allrounder"
    long_cap = num("longRunMaxKm", 32 if allround else 36, 10, 60)
    z2_km = min(10.0, 6.0 + 0.5 * (s // 3))
    long_km = half(min(long_cap, 10.0 + 1.0 * s))   # Laufen ist Prio 1: schnellerer Aufbau als beim Rad
    long_ride = int(round(min(240, 120 + 7.5 * s) / 5) * 5)
    # VO2max-Intervalle: (Wiederholungen, Minuten je Intervall) je Fortschrittsschritt
    vo2_table = [(0, 5, 2), (2, 6, 2), (4, 5, 3), (6, 6, 3), (8, 5, 4), (12, 6, 4)]
    reps, vo2_min = next((r, m) for st0, r, m in reversed(vo2_table) if s >= st0)
    # Schwelle auf dem Rad: 2 x N min, ab dem zweiten Aufbauschritt
    thr_min = 0 if s < 1 else (10 if s < 2 else 12 if s < 4 else 15 if s < 6 else 18 if s < 8 else 20)
    if allround and s < 1:
        thr_min = 8                      # Woche A: Schwelle von Anfang an, aber ganz sanft (2 x 8 min)
    bike_min = min(num("bikeMaxMin", 60, 30, 120), 45 + 5 * (s // 2))   # Rad bleibt Grundlage: max. 1 h, gesteigert wird beim Laufen
    run_days = (3 if s < 4 else 4) if allround else (3 if s < 3 else 4)
    try:
        if st.get("runDays"):
            run_days = max(2, min(6, int(st["runDays"])))
    except Exception:
        pass

    z2_km = max(4.0, half(z2_km * scale * (0.85 if phase == "recovery" else 1.0) * min(1.0, taper_factor + 0.1)))
    long_km = max(6.0, half(long_km * factor * scale))
    manual = inputs["runOverrides"].get(iso(monday)) or {}
    adjust = scale * (0.85 if deload else 1.0)            # Umfang-Regler und "Beine schwer" gelten auch fuer fest vereinbarte Kilometer

    def fixed_km(v, floor, cap=None):
        km = v
        if adjust != 1.0:
            km = max(min(floor, v), min(v * adjust, max(long_cap, v)))
        return half(min(km, cap) if cap else km)
    own_cap = long_cap if inputs.get("longCapSet") else None
    if "longKm" in manual:
        long_km = fixed_km(manual["longKm"], 6.0, own_cap)
    if "z2Km" in manual:
        z2_km = fixed_km(manual["z2Km"], 4.0)
    elif deload:
        z2_km = max(4.0, half(z2_km * 0.85))
    long_ride = max(60, int(round(long_ride * factor / 5) * 5))
    reps = max(3, int(round(reps * (0.7 if phase == "recovery" else 1.0) * min(1.0, taper_factor + 0.1))))
    thr_min = int(round(thr_min * (0.7 if phase == "recovery" else 1.0) * min(1.0, taper_factor + 0.1)))
    thr_min = thr_min if thr_min >= 8 else 0
    bike_min = int(round(bike_min * (0.85 if phase == "recovery" else 1.0) / 5) * 5)
    if st.get("bikeFixedMin"):
        bike_min = max(20, min(120, int(st["bikeFixedMin"])))
    if phase in ("taper", "wettkampf", "erholung"):
        bike_min = min(bike_min, 45)
    if phase == "wettkampf" or (phase == "erholung" and factor < 0.6):
        reps = 0
        thr_min = 0
    if b_week == 1:
        reps = 0
        thr_min = 8                      # Taper: Umfang runter, Intensitaet bleibt (ein kurzer Reiz, nicht in den letzten 3 Tagen)
    if b_week == 2:
        reps = 0
    b2b_km = 0.0
    if phase in ("aufbau", "recovery") and b_week == 0 and weeks_to_race >= 3:
        if "runDays" in manual:
            run_days = max(2, min(6, int(manual["runDays"])))
        if "reps" in manual:
            reps = int(manual["reps"])
        if manual.get("vo2Min") and st.get("hybridFrom") and iso(monday) >= str(st["hybridFrom"]):
            vo2_min = max(2, min(5, int(manual["vo2Min"])))          # Wochenplan: Laenge eines Intervalls in Minuten
        if "thrMin" in manual:
            thr_min = int(manual["thrMin"]) if int(manual["thrMin"]) >= 8 else 0
        if "bikeMin" in manual:
            bike_min = max(20, min(120, int(manual["bikeMin"])))
        b2b_km = fixed_km(float(manual.get("b2bKm") or 0), 6.0, own_cap) if manual.get("b2bKm") else 0.0
    if deload:
        reps = max(3, int(round(reps * 0.85))) if reps >= 3 else reps
        thr_min = max(8, int(round(thr_min * 0.85))) if thr_min else 0
    x_race = any(monday <= x_ <= monday + timedelta(days=6) for x_ in extra_races(inputs))
    if x_race:                                                 # weiterer Wettkampf in dieser Woche: sonst nichts Hartes, keine Simulation, kein zweiter langer Lauf
        reps, thr_min, b2b_km, b_laps, b_sim_date = 0, 0, 0.0, 0, None
        if "z2Km" not in manual:
            z2_km = max(4.0, half(z2_km * 0.6))                # ohne Wochenplan: nur kurze lockere Laeufe vor dem Wettkampf
        if "runDays" not in manual:
            run_days = min(run_days, 3)
    hill = bool(manual.get("hill")) and reps >= 3
    easy_min = float(manual.get("easyMin") or 0)
    outdoor = bool(manual.get("outdoor"))
    ergo_light = bool(manual.get("ergoLight"))

    return {
        "p": p, "step": s, "phase": phase, "recovery": phase == "recovery", "deload": deload,
        "factor": round(factor, 3), "z2Km": z2_km, "longKm": long_km, "longRideMin": long_ride,
        "intervalReps": reps, "vo2Min": vo2_min, "thresholdMin": thr_min, "bikeMin": bike_min, "runDays": run_days, "b2bKm": b2b_km, "hill": hill, "easyMin": easy_min, "outdoor": outdoor, "ergoLight": ergo_light,
        "skipHeavy": phase == "wettkampf" or (phase == "erholung" and factor < 0.6) or (allround and weeks_to_race == 1) or b_week in (1, 2) or x_race,
        "bWeek": b_week, "bLaps": b_laps, "bSimDate": b_sim_date, "bLapKm": float(b.get("lapKm") or 6) if b.get("date") else 0, "xRace": x_race,
        "weeksToRace": weeks_to_race, "taper": phase in ("taper", "wettkampf"),
    }


# ----------------------------------------------------------------------------
# Einheiten bauen
# ----------------------------------------------------------------------------

def mk_unit(name, utype, tag, detail, dur, **extra):
    u = {"name": name, "type": utype, "tag": tag, "detail": detail, "plannedDurationMin": int(dur)}
    u.update(extra)
    return u


RACE_ADVICE = (" · bewusst langsamer starten als es sich gut anfühlt (Zone 2), keine Zeit „sparen“ durch Tempo · direkt nach jeder Runde essen "
               "(ca. 30–60 g Kohlenhydrate pro Stunde, nur Bekanntes), 300–600 ml trinken nach Durst, Koffein erst später")


def extra_races(inputs: dict) -> dict:
    """Weitere Wettkaempfe neben Ziel und Zwischenziel (settings.extraRaces): {Datum: Angaben}.
    Uebersprungen werden kaputte Eintraege und Tage, die schon Ziel oder Zwischenziel sind oder direkt daneben liegen."""
    st = inputs.get("settings") or {}
    b = st.get("bRace")
    taken = set()
    for v in (st.get("raceDate"), (b if isinstance(b, dict) else {}).get("date")):
        try:
            t = parse_date(str(v)[:10])
            taken |= {t + timedelta(days=k) for k in (-1, 0, 1)}
        except Exception:
            pass
    out = {}
    xs = st.get("extraRaces")
    for x in xs if isinstance(xs, list) else []:
        try:
            d = parse_date(x["date"])
        except Exception:
            continue
        if date(2000, 1, 1) <= d <= date(2100, 1, 1) and d not in taken:
            out[d] = x
    return out


def _de(num) -> str:
    return f"{num:g}".replace(".", ",")


def _pos(v, cap: float) -> float:
    """Positive Zahl aus einer Einstellung (auch "8", 8.0 oder "6,7"), sonst 0. Werte ueber cap gelten als Tippfehler und zaehlen nicht."""
    if isinstance(v, bool):
        return 0.0
    try:
        f = float(v.replace(",", ".") if isinstance(v, str) else v)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    return f if 0 < f <= cap else 0.0


def extra_race_item(x: dict) -> dict:
    """Karte fuer einen weiteren Wettkampf. Mit "laps" ist die Rundenzahl fest: Danach ist Schluss, auch wenn es gut laeuft."""
    name = str(x.get("name") or "").strip()
    try:
        h_, m_ = (int(t) for t in str(x.get("start") or "").split(":"))
        start = h_ * 60 + m_ if 0 <= h_ < 24 and 0 <= m_ < 60 else None
    except Exception:
        start = None
    laps, lap_km, km = int(_pos(x.get("laps"), 200)), _pos(x.get("lapKm"), 100), _pos(x.get("km"), 1000)       # Runden zaehlen ganz: 8,9 bleibt 8
    fixed = laps > 0
    dur = int(_pos(x.get("durationMin"), 20000))
    bits = [f"Start {min_to_hm(start)} Uhr"] if start is not None else []
    if fixed:
        runden = "1 Runde" if laps == 1 else f"{laps} Runden"
        if lap_km:
            km = round(laps * lap_km, 1)
            bits.append(f"Plan: {runden} à {_de(lap_km)} km ({_de(km)} km), dann Stopp – auch wenn es gut läuft")
        else:
            bits.append(f"Plan: {runden}, dann Stopp – auch wenn es gut läuft")
        dur = dur or laps * 60                                  # Backyard: jede volle Stunde eine Runde
    if x.get("detail"):
        bits.append(str(x["detail"]).strip())
    why = str(x.get("why") or "").strip() or ("Das ist eine Probe für den Hauptwettkampf: Du übst das langsame Tempo, das Essen und die Pausen. "
                                              "Die Rundenzahl steht vorher fest, damit du danach schnell wieder trainieren kannst." if fixed else "")
    unit = mk_unit(f"Wettkampf: {name}" if name else "Wettkampf", "lauf", "pflicht", " · ".join(bits) + (RACE_ADVICE if fixed else ""), dur, keySession=True,
                   **({"plannedKm": km} if km else {}), **({"why": why} if why else {}),
                   matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(5, (km or 10) * 0.6))})
    return {"unit": unit, "start": start, "dur": dur}


def hint_bike():
    return {"activityTypes": BIKE_TYPES}


def exercises_for(lib, key):
    return copy.deepcopy((lib.get(key) or {}).get("exercises") or [])


def bike_km(minutes: float) -> float:
    """Geschaetzte Rad-km einer Einheit (plannedKm) - nur fuer echtes Radfahren, nie fuer Ergo/Rudern/SkiErg."""
    return round(minutes / 60 * BIKE_KMH, 1)


def run_minutes(km: float) -> int:
    return int(round(km * 6.1))


def vo2_rest_min(m: int) -> int:
    return min(m, 3)


def interval_total_min(reps: int, m: int = 3) -> int:
    return 25 + reps * (m + vo2_rest_min(m))   # 15 min Einlaufen + 10 min Auslaufen + Intervalle/Traben


def interval_km(reps: int, m: int = 3) -> float:
    return round(4.2 + reps * (m / 4.2 + vo2_rest_min(m) / 7.0), 1)


def threshold_total_min(w: int) -> int:
    return 15 + 2 * w + 5 + 10   # einrollen + 2 x Schwelle + Pause + ausrollen


PREF = {
    "long_run":   [5, 6, 2, 3, 4, 0, 1],
    "long_ride":  [6, 5, 3, 2, 4, 0, 1],
    "intervals":  [1, 3, 4, 2, 0, 5, 6],
    "threshold":  [2, 0, 4, 3, 1, 5, 6],
    "heavy_legs": [0, 2, 1, 3, 4, 5, 6],
    "z2_run":     [2, 0, 3, 4, 1, 5, 6],
    "rest":       [4, 0, 2, 1, 3, 6, 5],
}


def pref_bonus(key: str, i: int) -> int:
    order = PREF[key]
    return 25 * (len(order) - order.index(i)) if i in order else 0


def fmt_pace(sec: float) -> str:
    sec = int(round(sec))
    return f"{sec // 60}:{sec % 60:02d}"


def training_targets(inputs: dict) -> dict:
    """Konkrete Zielwerte (Watt, Pace, Puls) aus FTP und Laufprognose - automatisch aus den
    Garmin-Werten (inputs['metrics']), per Einstellung ueberschreibbar. Ohne Daten: Standardwerte."""
    st, met = inputs["settings"], inputs.get("metrics") or {}

    def pos(v):
        try:
            v = float(v)
            return v if v > 0 else None
        except (TypeError, ValueError):
            return None

    ftp = pos(st.get("ftpW"))
    ftp_src = "manuell eingetragen" if ftp else None
    if not ftp and pos(met.get("ftpW")):
        ftp = pos(met["ftpW"])
        ftp_src = "Garmin" + (" (Wert veraltet – Test empfohlen)" if met.get("ftpStale") else "")
    if not ftp:
        ftp, ftp_src = 260.0, "Standardwert (Zwift-Test)"
    ref5 = pos(st.get("ref5kSec"))
    pace5 = ref5 / 5 if ref5 else None
    pace_src = "deiner eingetragenen 5-km-Zeit" if ref5 else None
    if not pace5 and pos(met.get("pace5kSec")):
        pace5, pace_src = pos(met["pace5kSec"]), "deiner Garmin-5-km-Prognose"
    lthr = pos(met.get("ltHr"))

    def r5(x):
        return int(round(x / 5.0) * 5)

    out = {
        "ftpW": int(ftp), "ftpSource": ftp_src, "ftpStale": bool(met.get("ftpStale")) and not pos(st.get("ftpW")),
        "z2Watt": r5(ftp * 0.635), "thrLo": r5(ftp * 0.92), "thrHi": r5(ftp * 1.00),
        "thrHr": (int(lthr - 10), int(lthr - 3)) if lthr else None,
        "pace5kSec": pace5, "paceSource": pace_src, "lthr": int(lthr) if lthr else None,
    }
    return out


def vo2_pace_text(tg: dict, rep_min: int) -> str:
    """Zielpace fuer VO2max-Intervalle: je kuerzer das Intervall, desto schneller als die 5-km-Pace."""
    p5 = tg.get("pace5kSec")
    if not p5:
        return ""
    delta = {1: -14, 2: -10, 3: -5}.get(rep_min, 0)
    mid = p5 + delta
    return f"auf jeden Fall schneller als {fmt_pace(mid)} min/km ({tg['paceSource']}) – so schnell, wie du es alle Wiederholungen halten kannst"


class Planner:
    def __init__(self, inputs: dict, library: dict):
        self.inputs = inputs
        self.st = inputs["settings"]
        self.lib = library
        self.tg = training_targets(inputs)

    # ---------- Slot-Suche (keine Belegung, nur Vorschlag) ----------
    def _slot(self, ctx: DayCtx, dur: int, *, pref, min_start, window_ok=None, gap=None, after=None):
        st = self.st
        gap = st["afterBufferMin"] if gap is None else gap
        for s, e in ctx.free:
            if window_ok and not window_ok(s, e, ctx):
                continue
            pre_busy = e < st["dayEndMin"] - 1
            lo = max(s + (gap if ctx.free_after_busy.get(s) else 0), min_start)
            if after is not None:
                lo = max(lo, after)
            hi = e - (st["prepBufferMin"] if pre_busy else 0) - dur
            if hi < lo:
                continue
            want = pref(s, e, pre_busy) if callable(pref) else pref
            start = int(min(max(want, lo), hi))
            for cand in (int(round(start / 15.0) * 15), int(math.ceil(start / 15.0) * 15), int(start // 15 * 15)):
                if lo <= cand <= hi:
                    start = cand
                    break
            return int(start)
        return None

    def slot_fasted(self, ctx, dur):
        st = self.st
        return self._slot(ctx, dur, pref=st["offdayBikeStartMin"], min_start=st["dayStartMin"], gap=0,
                          window_ok=lambda s, e, c: s < 10 * 60)

    def slot_bike_pm(self, ctx, dur):
        return self._slot(ctx, dur, pref=0, min_start=9 * 60 + 30)

    def slot_long(self, ctx, dur):
        st = self.st
        return self._slot(ctx, dur, pref=st["longSessionStartMin"], min_start=6 * 60 + 30,
                          window_ok=lambda s, e, c: e - s >= dur + 20)

    def slot_run(self, ctx, dur, after=None):
        st = self.st
        return self._slot(ctx, dur, pref=lambda s, e, pre: 10 * 60 + 30 if pre else st["afternoonStartMin"] - 30,
                          min_start=9 * 60 + 30, after=after)

    def slot_core(self, ctx, dur, after=None):
        return self._slot(ctx, dur, pref=lambda s, e, pre: 10 * 60 if pre else 17 * 60, min_start=9 * 60 + 30,
                          gap=0 if after is not None else None, after=after)

    # ---------- Wochenplanung ----------
    def plan_week(self, monday: date, ctxs: list[DayCtx], params: dict, today: date):
        st, lib = self.st, self.lib
        n = 7
        recovery = params["recovery"]
        placed = {i: [] for i in range(n)}
        roles: list[set] = [set() for _ in range(n)]
        missing: list[str] = []

        easy_only = [c.sick_return_level == "easy" for c in ctxs]
        level = [c.sick_return_level if isinstance(c.sick_return_level, float) else 1.0 for c in ctxs]
        pool = [i for i in range(n) if ctxs[i].kind != "krank" and not easy_only[i]]
        key_pool = [i for i in pool if level[i] >= 0.85]   # Schluesseleinheiten erst wieder bei fast voller Belastbarkeit
        any_injury = any(c.injury_label for c in ctxs)
        run_pool = [i for i in key_pool if not ctxs[i].no_hard and not ctxs[i].no_run]      # harte/lange Einheiten
        leg_pool = [i for i in key_pool if not ctxs[i].no_legs]
        last_end = {i: None for i in range(n)}

        def commit(i, unit, start, dur):
            placed[i].append({"unit": unit, "start": start, "dur": dur})
            if start is not None:
                ctxs[i].allocate(start, dur)
                last_end[i] = max(last_end[i] or 0, start + dur)

        def tsuf(start, fasted=False):
            if start is None:
                return ""
            return f" · {min_to_hm(start)} Uhr" + (", nüchtern" if fasted else "")

        def choose(key, dur, slot_fn, candidates, penalty_fn=None):
            best = None
            for i in candidates:
                start = slot_fn(ctxs[i], dur)
                if start is None:
                    continue
                score = ctxs[i].largest_window() + pref_bonus(key, i) - (penalty_fn(i) if penalty_fn else 0)
                if start >= 18 * 60:
                    score -= 200  # sehr spaete Einheit nach einem langen Tag ungern
                if best is None or score > best[0]:
                    best = (score, i)
            return best[1] if best else None

        # --- 1. langer Lauf ---
        long_km = params["longKm"]
        long_dur = run_minutes(long_km) + 10
        li = None
        if params["phase"] != "wettkampf":
            li = choose("long_run", long_dur, self.slot_long, run_pool)
            if li is None and not any_injury:
                missing.append("langer Lauf")
        if li is not None:
            roles[li].add("long_run")

        # --- 2. langes Rad (nicht in der Wettkampfwoche) ---
        lr_dur = params["longRideMin"]
        ri = None
        if params["phase"] != "wettkampf" and st.get("includeLongRide"):
            ri = choose("long_ride", lr_dur, self.slot_long, [i for i in key_pool if i != li and not ctxs[i].no_hard])
            if ri is not None:
                roles[ri].add("long_ride")
            elif not any_injury:
                missing.append("langes Rad")

        # --- 3. Intervalle (nicht neben dem langen Lauf) ---
        reps = params["intervalReps"]
        ii = None
        if reps >= 3:
            iv_dur = interval_total_min(reps, params["vo2Min"])
            ii = choose("intervals", iv_dur, self.slot_run, [i for i in run_pool if i not in (li, ri)],
                        penalty_fn=lambda i: 600 if (li is not None and abs(i - li) == 1) else 0)
            if ii is not None:
                roles[ii].add("intervals")
            elif not any_injury:
                missing.append("VO2max-Intervalle")

        # --- 3b. Schwellentraining auf dem Rad (nicht neben Intervallen/Langlauf) ---
        ti = None
        thr = params["thresholdMin"]
        if thr:
            def thr_pen(i):
                pen = 0
                if ii is not None and abs(i - ii) == 1:
                    pen += 600
                if li is not None and abs(i - li) == 1:
                    pen += 400
                return pen
            ti = choose("threshold", threshold_total_min(thr), self.slot_bike_pm,
                        [i for i in key_pool if i not in (li, ri, ii) and not ctxs[i].no_hard], thr_pen)
            if ti is not None:
                roles[ti].add("threshold")
            elif not any_injury:
                missing.append("Schwellentraining")

        # --- 4. schweres Beintraining (nicht vor Intervallen/Langlauf) ---
        hl_dur = int((lib.get("heavyLegs") or {}).get("durationMin") or 65)
        taken = {d for d in (li, ri, ii, ti) if d is not None}

        def hl_penalty(i):
            pen = 0
            if li is not None and i + 1 == li:
                pen += 600
            if ii is not None and i + 1 == ii:
                pen += 600
            if ti is not None and i + 1 == ti:
                pen += 300
            if ii is not None and i == ii + 1:
                pen += 150
            if li is not None and abs(i - li) == 1:
                pen += 100
            return pen

        # Beintraining findet im Studio statt (Arbeitsort): nach der Fruehschicht direkt dort,
        # an Spaetschicht-Tagen nie (er will nicht extra frueh hinfahren) - alles andere laeuft zu Hause.
        late_from = int(st.get("lateShiftFromMin", 12 * 60))

        def is_late(i):
            return ctxs[i].shift_start is not None and ctxs[i].shift_start >= late_from

        def at_work(i):
            return ctxs[i].shift_end is not None and not is_late(i)

        def slot_hl(ctx, dur):
            if ctx.shift_end is not None and ctx.shift_start < late_from:
                start = ctx.shift_end + 20
                return start if start + dur + ctx.travel <= st["dayEndMin"] + 30 else None
            return self.slot_run(ctx, dur)

        hi = None
        gym_start = {}
        if not params.get("skipHeavy"):
            hi = choose("heavy_legs", hl_dur, slot_hl, [i for i in leg_pool if i not in taken and not is_late(i)],
                        lambda i: hl_penalty(i) - (250 if at_work(i) else 0))
            if hi is not None:
                roles[hi].add("heavy_legs")
                if at_work(hi):
                    c = ctxs[hi]
                    gym_start[hi] = c.shift_end + 20
                    # Heimweg verschiebt sich um die Studio-Zeit: das Fenster danach ist nicht mehr frei
                    extra = (gym_start[hi] + hl_dur + c.travel) - c.return_
                    if extra > 0:
                        c.allocate(c.return_, extra)
            elif not any_injury:
                missing.append("schweres Beintraining")

        # --- 5. Ruhetage: die zwei am staerksten belegten Tage ohne Key-Einheit ---
        keyed = {d for d in (li, ri, ii, ti, hi) if d is not None}
        rest_cands = [i for i in pool if i not in keyed]
        rest_cands.sort(key=lambda i: (ctxs[i].free_minutes() // 90, PREF["rest"].index(i)))
        rest_days = rest_cands[:2]
        for i in rest_days:
            roles[i].add("rest")
        for i in range(n):                  # Verletzung: nur lockeres Rad
            if ctxs[i].bike_easy:
                roles[i].add("rest")

        # --- 6. lockere Zone-2-Laeufe ---
        z2_km = params["z2Km"]
        z2_dur = run_minutes(z2_km) + 10
        run_target = 1 if params["phase"] == "wettkampf" else max(1, params["runDays"] - 2)
        z2_days = []
        for _ in range(run_target):
            def z2_pen(i):
                pen = 0
                if (i + 1) in [x for x in (li, ii) if x is not None]:
                    pen += 150
                if i in z2_days:
                    pen += 10_000
                if hi is not None and i == hi:
                    pen += 250
                if z2_days and abs(i - z2_days[0]) == 1:
                    pen += 80
                return pen
            cands = [i for i in pool if i not in (li, ri, ii, ti, hi) and i not in rest_days and i not in z2_days and not ctxs[i].no_run]
            ci = choose("z2_run", z2_dur, self.slot_run, cands, z2_pen)
            if ci is None and len(rest_days) >= 2:
                ci = choose("z2_run", z2_dur, self.slot_run, [i for i in rest_days if i not in z2_days and not ctxs[i].no_run and not ctxs[i].bike_easy], z2_pen)
                if ci is not None:
                    rest_days.remove(ci)
                    roles[ci].discard("rest")
            if ci is None:
                break
            z2_days.append(ci)
            roles[ci].add("z2_run")

        # ---------- Einheiten pro Tag platzieren ----------
        for i, ctx in enumerate(ctxs):
            if ctx.kind == "krank":
                continue
            lvl = level[i]
            if easy_only[i]:
                start = self.slot_fasted(ctx, 30) or self.slot_bike_pm(ctx, 30)
                commit(i, mk_unit("Rad Zone 1 (locker)", "rad", "pflicht",
                                  f"30 min, ganz entspannt – Wiedereinstieg nach der {ctx.back_from}{tsuf(start)}", 30,
                                  plannedKm=bike_km(30), matchHint=hint_bike()), start, 30)
                continue

            r = roles[i]
            # --- langes Rad ---
            if "long_ride" in r:
                dur = max(60, int(round(params["longRideMin"] * min(lvl, 1.0) / 5) * 5))
                start = self.slot_long(ctx, dur)
                h, mm = divmod(dur, 60)
                dur_txt = (f"{h} h" + (f" {mm} min" if mm else "")) if h else f"{mm} min"
                commit(i, mk_unit("Langes Rad Zone 2", "rad", "pflicht",
                                  f"{self.tg['z2Watt']} W · {dur_txt}{tsuf(start)}, mit Frühstück/Verpflegung", dur,
                                  keySession=True, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
            # --- langer Lauf ---
            if "long_run" in r:
                km = long_km if lvl >= 1 else max(6.0, round(long_km * lvl * 2) / 2)
                dur = run_minutes(km) + 10
                start = self.slot_long(ctx, dur)
                commit(i, mk_unit("Langer Lauf", "lauf", "pflicht",
                                  f"{fmt_km(km)} km · Zone 2 (130–140 bpm){tsuf(start)}{after_breakfast(start)}", run_minutes(km),
                                  keySession=True, plannedKm=km,
                                  matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(4, round(km * 0.8)))}), start, dur)
            # --- taegliches Rad (nicht am Langlauf-/Langrad-Tag) ---
            if "threshold" in r:
                w = thr if lvl >= 0.85 else max(8, int(round(thr * 0.7)))
                dur = threshold_total_min(w)
                start = self.slot_bike_pm(ctx, dur) or self.slot_fasted(ctx, dur)
                commit(i, mk_unit("Schwellentraining Rad", "rad", "pflicht",
f"15 min einrollen · 2×{w} min Zone 4 (Schwelle): {self.tg['thrLo']}–{self.tg['thrHi']} W "
                                  f"({int(round(self.tg['thrLo'] / self.tg['ftpW'] * 100))}–100 % deiner FTP von {self.tg['ftpW']} W"
                                  + (f", HF ca. {self.tg['thrHr'][0]}–{self.tg['thrHr'][1]} bpm" if self.tg["thrHr"] else "")
                                  + f", „kontrolliert unbequem“) · 5 min locker dazwischen · 10 min ausrollen{tsuf(start)}, nicht nüchtern",
                                  dur, keySession=True, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
            if "long_ride" not in r and "long_run" not in r and "threshold" not in r:
                if "rest" in r:
                    dur = 45 if ctx.kind == "free" else 30
                    start = self.slot_fasted(ctx, dur) or self.slot_bike_pm(ctx, dur)
                    fasted = start is not None and start < 11 * 60
                    commit(i, mk_unit("Rad Zone 1 (locker)", "rad", "ergaenzung",
                                      f"{dur} min, ganz entspannt{tsuf(start, fasted)}", dur, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
                else:
                    dur = params["bikeMin"] if lvl >= 0.7 else min(45, params["bikeMin"])
                    start = self.slot_fasted(ctx, dur)
                    fasted = start is not None
                    if start is None:
                        start = self.slot_bike_pm(ctx, dur)
                    if start is not None:
                        hr_cap = (self.st.get("bikeHrCap") or {}).get(iso(ctx.date))
                        load_txt = f"Puls max. {hr_cap}, Watt egal" if hr_cap else f"{self.tg['z2Watt']} W"
                        commit(i, mk_unit("Rad Zone 2", "rad", "pflicht",
                                          f"{load_txt} · {dur} min{tsuf(start, fasted)}", dur, plannedKm=bike_km(dur), matchHint=hint_bike()), start, dur)
            # --- Intervalle ---
            if "intervals" in r:
                rp = reps if lvl >= 0.85 else max(3, reps - 1)
                vm = params["vo2Min"]
                dur = interval_total_min(rp, vm)
                start = self.slot_run(ctx, dur, after=(last_end[i] + 10) if last_end[i] else None)
                commit(i, mk_unit("VO2max-Intervalle", "lauf", "pflicht",
                                  f"{rp}×{vm} min ALL OUT" + (f" · {vo2_pace_text(self.tg, vm)}" if vo2_pace_text(self.tg, vm) else " (deutlich schneller als dein Schwellentempo)")
                                  + f" · je {vo2_rest_min(vm)} min locker traben · davor einlaufen (mind. 10 min, bis du am Platz bist), danach auslaufen{tsuf(start)}, nicht nüchtern",
                                  dur - 10, keySession=True, plannedKm=interval_km(rp, vm), matchHint={"activityTypes": ["running"]}), start, dur)
            # --- Zone-2-Lauf ---
            if "z2_run" in r:
                km = z2_km if lvl >= 1 else max(4.0, round(z2_km * lvl * 2) / 2)
                dur = run_minutes(km) + 10
                start = self.slot_run(ctx, dur, after=(last_end[i] + 10) if last_end[i] else None)
                if start is not None:
                    commit(i, mk_unit("Zone-2-Lauf", "lauf", "pflicht",
                                      f"{fmt_km(km)} km · 130–140 bpm{tsuf(start)}", run_minutes(km), plannedKm=km,
                                      matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(3, round(km * 0.7)))}), start, dur)
            # --- Kraft ---
            if "heavy_legs" in r:
                detail = (lib.get("heavyLegs") or {}).get("detail") or ""
                if recovery or lvl < 0.85:
                    detail += " · leichter: 3–4 Wdh. im Tank"
                if i in gym_start:
                    start = gym_start[i]
                    detail += " · im Studio direkt nach der Schicht"
                else:
                    start = self.slot_run(ctx, hl_dur, after=(last_end[i] + 10) if last_end[i] else None)
                commit(i, mk_unit("Schweres Beintraining", "kraft", "pflicht", f"{detail}{tsuf(start)}", hl_dur,
                                  exercises=exercises_for(lib, "heavyLegs"),
                                  matchHint={"activityTypes": ["strength_training"]}), start, hl_dur)
            if st.get("includeLegStabi") and "long_run" in r:
                dur = int((lib.get("legStabi") or {}).get("durationMin") or 20)
                commit(i, mk_unit("Bein-Stabi", "kraft", "ergaenzung",
                                  f"{(lib.get('legStabi') or {}).get('detail', '')} · direkt im Anschluss", dur,
                                  exercises=exercises_for(lib, "legStabi"),
                                  matchHint={"activityTypes": ["strength_training"]}), None, dur)
            if st.get("includeLegSupersets") and "intervals" in r:
                dur = int((lib.get("legSupersets") or {}).get("durationMin") or 15)
                commit(i, mk_unit("Bein-Supersätze", "kraft", "ergaenzung",
                                  f"{(lib.get('legSupersets') or {}).get('detail', '')} · ≥6 h nach dem Lauf", dur,
                                  exercises=exercises_for(lib, "legSupersets"),
                                  matchHint={"activityTypes": ["strength_training"]}), None, dur)

        # --- Core x2 / Arme-Schultern x1 / EMOM ---
        core_dur = int((lib.get("core") or {}).get("durationMin") or 15)
        arm_dur = int((lib.get("armShoulders") or {}).get("durationMin") or 25)
        core_days = []
        for i in sorted(range(n), key=lambda i: (-ctxs[i].largest_window(), i)):
            if len(core_days) >= (1 if recovery else 2):
                break
            if ctxs[i].kind == "krank" or easy_only[i] or level[i] < 0.7 or ctxs[i].no_core:
                continue
            if roles[i] & {"intervals", "long_run", "long_ride", "rest", "threshold"}:
                continue
            if any(abs(i - c) < 2 for c in core_days):
                continue
            start = self.slot_core(ctxs[i], core_dur, after=(last_end[i] + 10) if last_end[i] else None)
            if start is None:
                continue
            core_days.append(i)
            commit(i, mk_unit("Core", "core", "ergaenzung", f"{core_dur} min{tsuf(start)}", core_dur,
                              exercises=exercises_for(lib, "core"),
                              matchHint={"activityTypes": ["strength_training", "cardio"]}), start, core_dur)

        arm_day = None
        if not recovery:
            for i in sorted(range(n), key=lambda i: (-ctxs[i].largest_window(), i)):
                if ctxs[i].kind == "krank" or easy_only[i] or level[i] < 0.85 or ctxs[i].no_core:
                    continue
                if roles[i] & {"heavy_legs", "long_run", "intervals", "rest", "threshold"} or i in core_days:
                    continue
                start = self.slot_core(ctxs[i], arm_dur, after=(last_end[i] + 10) if last_end[i] else None)
                if start is None:
                    continue
                arm_day = i
                commit(i, mk_unit("Arme/Schultern", "kraft", "ergaenzung",
                                  f"{(lib.get('armShoulders') or {}).get('detail', '')}{tsuf(start)} (statt EMOM)", arm_dur,
                                  exercises=exercises_for(lib, "armShoulders"),
                                  matchHint={"activityTypes": ["strength_training"]}), start, arm_dur)
                break

        for i, ctx in enumerate(ctxs):
            if ctx.kind == "krank" or easy_only[i] or i == arm_day or level[i] < 0.7:
                continue
            plan_no = 1 if (ctx.date.toordinal() % 2 == 0) else 2
            entry = lib.get(f"emom{plan_no}") or {}
            dur = int(entry.get("durationMin") or 10)
            commit(i, mk_unit("EMOM", "emom", "bonus", entry.get("detail") or "10 min EMOM", dur,
                              planLabel=f"Plan {plan_no}", exercises=exercises_for(lib, f"emom{plan_no}"),
                              matchHint={"activityTypes": ["strength_training", "cardio"]}), None, dur)

        return placed, roles, missing


def fmt_km(km: float) -> str:
    return str(int(km)) if float(km).is_integer() else f"{km:.1f}".replace(".", ",")


# ----------------------------------------------------------------------------
# Oeffentliche API
# ----------------------------------------------------------------------------

ORDER = {"rad": 0, "lauf": 1, "kraft": 2, "core": 3, "emom": 4}


def short_label(unit: dict) -> str:
    n = unit["name"]
    return {"Rad Zone 2": "Rad", "Rad Zone 1 (locker)": "lockeres Rad", "Langes Rad Zone 2": "langes Rad",
            "VO2max-Intervalle": "VO2max-Intervalle", "Schwellentraining Rad": "Schwelle (Rad)",
            "Zone-2-Lauf": "Lauf", "Langer Lauf": "langer Lauf", "Ergo-Blöcke (Rudern/SkiErg)": "Ergo-Blöcke", "Bein-Ausdauer-Tag": "Bein-Ausdauer", "Oberkörper-EMOM": "EMOM", "Backyard-Simulation": "Backyard-Simulation", "Schweres Beintraining": "schwere Beine",
            "Arme/Schultern": "Arme/Schultern", "Core (zu Hause)": "Core", "Core (Studio)": "Core"}.get(n, n)


def pick_rest_day(ctxs, prev_rest=None):
    """Hybrid (restAuto): ein freier Tag pro Woche, bevorzugt ein Spaetschicht-Tag (ausschlafen, entspannt zur Schicht), dann ein Seminartag, sonst Sonntag.
    prev_rest = Wochentag-Index des freien Tages der Vorwoche: der freie Tag darf hoechstens einen Tag spaeter liegen (sonst mehr als 7 Trainingstage in Folge)."""
    best = None
    for i, c in enumerate(ctxs):
        if c.kind in ("krank", "urlaub"):
            continue
        sc = 0
        if c.shift_start is not None and c.shift_start >= 12 * 60:
            sc += 20 + (4 if c.shift_start >= 15 * 60 else 0)
        elif c.kind == "school":
            sc += 8
        elif c.kind == "free":
            sc += 3
        if i == 6:
            sc += 3
        if prev_rest is not None and i > prev_rest + 1:
            sc -= 100 * (i - prev_rest - 1)          # nie mehr als 7 Trainingstage hintereinander
        if best is None or sc > best[0]:
            best = (sc, i)
    if best is not None:
        c = ctxs[best[1]]
        c.kind = "krank"
        c.rest = True
        c.agenda.append({"kind": "frei", "title": "Ruhetag", "start": None, "end": None})


def generate_week(monday: date, inputs: dict, today: date, template_library: dict | None = None,
                  carry: dict | None = None) -> dict:
    """carry: veraenderliche Uebergabe von der Vorwoche (letzte Push/Pull/Bein-/Hart-Tage), damit auch
    ueber den Wochenwechsel hinweg genug Abstand bleibt (nur Modus allrounder)."""
    lib = inputs["library"]
    project_open_ranges(inputs, today)
    params = week_params(monday, inputs)
    ctxs = build_day_contexts(monday, inputs, today)
    _st = inputs["settings"]
    if _st.get("hybridFrom") and _st.get("restAuto") and iso(monday) >= str(_st["hybridFrom"]):
        _prev, _rest = (carry or {}).get("rest_wd"), [i for i, c in enumerate(ctxs) if c.rest]
        _xr = {x_ + timedelta(days=k_) for x_ in extra_races(inputs) for k_ in (0, 1)}
        if not _rest:
            pick_rest_day(ctxs, _prev)
        elif _prev is not None and _rest[0] > _prev + 1 and all(ctxs[i].date in _xr for i in _rest):
            pick_rest_day(ctxs[:_rest[0]], _prev)              # frei ist nur rund um den weiteren Wettkampf: trotzdem hoechstens 7 Trainingstage bis dahin
    if carry is not None:
        _rest_idx = [i for i, c in enumerate(ctxs) if c.rest]
        carry["rest_wd"] = _rest_idx[-1] if _rest_idx else None
    if inputs["settings"].get("planMode", "allrounder") == "allrounder":
        import planner_allrounder
        planner = planner_allrounder.AllrounderPlanner(inputs, lib)
        placed, roles, missing = planner.plan_week(monday, ctxs, params, today, carry)
    else:
        planner = Planner(inputs, lib)
        placed, roles, missing = planner.plan_week(monday, ctxs, params, today)

    days = {}
    run_km = ride_km = total_min = 0.0
    race_date = parse_date(inputs["settings"]["raceDate"])
    b = inputs["settings"].get("bRace") or {}
    b_date = None
    if b.get("date"):
        try:
            b_date = parse_date(b["date"])
        except Exception:
            b_date = None
    xraces, cautious = extra_races(inputs), set()
    for i, ctx in enumerate(ctxs):
        if b_date is not None and ctx.date == b_date:
            bkm = b.get("km")
            try:
                b_start = hm_to_min(b["start"]) if b.get("start") else None
            except Exception:
                b_start = None
            placed[i] = [{"unit": mk_unit(f"Wettkampf: {(b.get('name') or 'Zwischenziel').strip()}", "lauf", "pflicht",
                                          (f"Start {b['start']} Uhr · " if b_start is not None else "") + (b.get("detail") or "") + RACE_ADVICE,
                                          int(b.get("durationMin") or 0), keySession=True, **({"plannedKm": float(bkm)} if bkm else {}),
                                          matchHint={"activityTypes": ["running"], "minDistanceKm": int(max(5, (bkm or 10) * 0.6))}),
                          "start": b_start, "dur": int(b.get("durationMin") or 0)}]
            roles[i] = {"race"}
        elif b_date is not None and ctx.date == b_date + timedelta(days=1):
            placed[i] = [{"unit": mk_unit("Regeneration nach dem Lauf", "rad", "ergaenzung",
                                          "30 min Spaziergang oder Rad Zone 1 – Beine ausschütteln, viel trinken und essen", 30,
                                          matchHint={"activityTypes": BIKE_TYPES}), "start": None, "dur": 30}]
            roles[i] = {"rest"}
        elif b_date is not None and ctx.date == b_date - timedelta(days=1):
            placed[i] = [{"unit": mk_unit("Lockeres Auslaufen", "lauf", "pflicht", "15–20 min locker traben + Material checken (Schuhe, Verpflegung, Lampe)", 20, plannedKm=JOG_KM,
                                          matchHint={"activityTypes": ["running"]}), "start": None, "dur": 20}]
        elif ctx.date == race_date:
            rname = (inputs["settings"].get("raceName") or "Wettkampf").strip()
            rdist = inputs["settings"].get("raceDistanceKm")
            placed[i] = [{"unit": mk_unit(f"Wettkampf: {rname}" + (f" {rdist:g} km" if isinstance(rdist, (int, float)) and rdist else ""), "lauf", "pflicht",
                                          "Zielwettkampf – Termin ist eine Annahme, im Dienstplan-Tab unter Einstellungen anpassbar",
                                          0, keySession=True, **({"plannedKm": float(rdist)} if isinstance(rdist, (int, float)) and rdist else {}),
                                          **({"title": f"Wettkampf: {rname} " + f"{rdist:g} km".replace(".", ",")} if isinstance(rdist, float) and rdist % 1 else {}),
                                          matchHint={"activityTypes": ["running"], "minDistanceKm": 20}),
                          "start": None, "dur": 0}]
            roles[i] = {"race"}
        elif ctx.date == race_date - timedelta(days=1):
            placed[i] = [{"unit": mk_unit("Lockeres Auslaufen", "lauf", "pflicht", "15–20 min locker traben + Material checken", 20, plannedKm=JOG_KM,
                                          matchHint={"activityTypes": ["running"]}), "start": None, "dur": 20}]
        elif ctx.kind == "krank" and not ctx.rest:
            pass                                               # krank gemeldet: keine Wettkampf-Karte, der Tag bleibt Pause
        elif ctx.date in xraces:                               # weiterer Wettkampf, z. B. die Generalprobe
            item = extra_race_item(xraces[ctx.date])
            caution = ("Du warst gerade krank" if ctx.sick_return_level is not None or ctx.ret_day
                       else "Du hast Beschwerden gemeldet" if ctx.injury_label and ctx.bike_easy else "")
            if caution:                                        # Wiedereinstieg oder Laufverbot: die Karte bleibt, sagt aber klar, wann er nicht startet
                item["unit"]["detail"] = " · ".join(t for t in (f"Achtung: {caution}. Nur starten, wenn du ganz gesund und schmerzfrei bist – sonst absagen",
                                                                 item["unit"]["detail"]) if t)
                cautious.add(i)
            placed[i] = [item]
            roles[i] = {"race"}
        elif (ctx.date + timedelta(days=1) in xraces and ctx.kind != "krank" and not ctx.no_run
              and ctx.sick_return_level not in ("rest", "easy")):      # Tag davor (kein Ruhetag, Laufen erlaubt, nicht frisch gesund): nur locker anlaufen und packen
            placed[i] = [{"unit": mk_unit("Lockeres Auslaufen", "lauf", "pflicht", "15–20 min locker traben + Material checken (Schuhe, Verpflegung, Lampe)", 20, plannedKm=JOG_KM,
                                          matchHint={"activityTypes": ["running"]}), "start": None, "dur": 20}]
        elif ctx.date - timedelta(days=1) in xraces:
            placed[i] = [{"unit": mk_unit("Regeneration nach dem Lauf", "rad", "ergaenzung",
                                          "30 min Spaziergang oder Rad Zone 1 – Beine ausschütteln, viel trinken und essen", 30,
                                          matchHint={"activityTypes": BIKE_TYPES}), "start": None, "dur": 30}]
            roles[i] = {"rest"}
    for i, ctx in enumerate(ctxs):
        items = placed[i]
        # nach Startzeit sortieren (unbestimmte Einheiten ans Ende)
        items.sort(key=lambda it: (it["start"] if it["start"] is not None else 10_000, ORDER.get(it["unit"]["type"], 9)))
        units = [it["unit"] for it in items]
        focus = ctx.focus_prefix
        if roles[i] == {"race"}:
            focus += "WETTKAMPFTAG" + (" – nur starten, wenn du gesund und schmerzfrei bist" if i in cautious else "")
        elif ctx.kind == "krank" and ctx.rest and ctx.date - timedelta(days=1) in xraces and "rest" in roles[i]:
            focus += "Ruhetag"                                 # Tag nach dem weiteren Wettkampf: nur die Regenerations-Karte
        elif ctx.kind == "krank" and ctx.rest:
            units = [u for u in units if u["name"].startswith("Mobility Beine")]          # Hybrid: nur die Abend-Mobility bleibt
            focus += "Ruhetag – Erholung, kein Training" + (" (nur Mobility direkt nach dem Aufstehen)" if units else "")
        elif ctx.kind == "krank":
            if ctx.date == today and iso(today) == (inputs["sick"].get("to") or "")[:10]:
                focus += "Krank – heute noch Pause, ab morgen locker"
            elif ctx.date >= today and inputs["sick"].get("from") and not inputs["sick"].get("to"):
                focus += "Krank – Training pausiert, bis du dich gesund meldest"
            else:
                focus += "Krank – Training pausiert"
            units = []
        elif ctx.sick_return_level == "easy":
            focus += ("Nur wenn du gesund bist: locker bewegen" if ctx.sick_guess else f"Wiedereinstieg nach {ctx.back_from} – nur locker bewegen")
        elif not units:
            focus += "Ruhetag"
        else:
            parts = [short_label(u) for u in units if u["tag"] in ("pflicht",) or u.get("keySession")]
            if "rest" in roles[i]:
                parts.insert(0, "Ruhetag")
            focus += ("Nur wenn du gesund bist: " if ctx.sick_guess and ctx.sick_return_level is not None else "") + (" + ".join(dict.fromkeys(parts)) if parts else "Training")
        day = {"focus": focus.rstrip(" ·").strip(), "units": units}
        if ctx.leave is not None:
            day["depart"], day["travelMin"] = min_to_hm(ctx.leave), ctx.leave_travel
        notes = [u for u in units if u.get("keySession")]
        if notes and any(u["name"] in ("Langer Lauf", "Backyard-Simulation", "VO2max-Intervalle", "Langes Rad Zone 2", "Schwellentraining Rad") for u in notes):
            run_key = any(u["name"] in ("Langer Lauf", "Backyard-Simulation", "VO2max-Intervalle") for u in notes)
            day["fallbackNote"] = "Schlüsseleinheit – nicht durchs Rad ersetzen." if run_key else None
        days[ctx.weekday] = day

        for u in units:
            total_min += u.get("plannedDurationMin", 0)
            if u["type"] == "lauf":
                run_km += u.get("plannedKm") or 0
            elif u["type"] == "rad":
                ride_km += u.get("plannedKm") or 0          # Ergo-Bloecke haben kein plannedKm und zaehlen nicht als Rad-km
            if u.get("exercises") and u["exercises"] != exercises_for(lib, UNIT_LIB_KEY.get(u["name"])):
                u["ownList"] = True                          # weicht von der Uebungsbibliothek ab: compact_week gibt die Liste mit

    targets = {
        "runVolumeKm": round(run_km, 1),
        "bikeVolumeKm": round(ride_km, 1),
        "timeMin": int(total_min),
        "zone2SharePct": 90 if params["phase"] in ("recovery", "taper", "erholung") else 82,
    }
    label = week_label(monday, inputs, params, any(c.ret_long for c in ctxs))
    note_bits = []
    if any(c.kind == "krank" and not c.rest for c in ctxs):
        note_bits.append("Krankheit – Plan pausiert" + (", die Tage danach sind geschätzt" if any(c.sick_guess and c.kind != "krank" for c in ctxs) else ""))
    inj_labels = sorted({c.injury_label for c in ctxs if c.injury_label})
    if inj_labels:
        note_bits.append("Beschwerden (" + ", ".join(inj_labels) + ") – Plan angepasst")
    if params["phase"] == "wettkampf":
        note_bits.append("Wettkampfwoche (Termin im Plan hinterlegt)")
    if missing and not any(c.kind == "krank" and not c.rest for c in ctxs):
        ret_wk = any(c.ret_long or c.ret_since for c in ctxs)          # lange Krankheit: Stufen bis Tag 28, Bruecke bis Tag 56
        note_bits.append(("im Wiedereinstieg noch nicht eingeplant: " if ret_wk else "keine Zeit für: ") + ", ".join(missing))
    known = any(c.agenda for c in ctxs)
    if not known:
        note_bits.append("Dienstplan noch offen – Zeiten vorläufig")
    run_h = bike_h = strength_h = 0.0
    for d in days.values():
        for u in d["units"]:
            mins = u.get("plannedDurationMin", 0)
            if u["type"] == "lauf":
                run_h += mins / 60
            elif u["type"] == "rad":
                bike_h += mins / 60
            else:
                strength_h += mins / 60
    return {
        "note": " · ".join(note_bits),
        "days": days,
        "meta": {
            "monday": iso(monday), "phase": params["phase"],
            "weekType": "recovery" if params["recovery"] else "aufbau",
            "p": params["p"], "step": params["step"], "factor": params["factor"],
            "targets": targets, "label": label, "scheduleKnown": known, **({"fixed": True} if iso(monday) in inputs["runOverrides"] else {}),
            "runKm": {"long": params["longKm"], "z2": params["z2Km"]},
            "hours": {"run": round(run_h, 1), "bike": round(bike_h, 1), "strength": round(strength_h, 1)},
        },
    }


def phase_label(params: dict) -> str:
    ph = params["phase"]
    if ph == "recovery":
        return "Recovery-Woche"
    if ph == "taper" and params.get("bWeek") == 1:
        return "Taper vor dem Zwischenziel"
    if ph == "erholung" and params.get("bWeek") == -1:
        return "Erholung nach dem Zwischenziel"
    if ph == "taper":
        return f"Taper (noch {params['weeksToRace']} Wo. bis zum Wettkampf)"
    if ph == "wettkampf":
        return "Wettkampfwoche"
    if ph == "erholung":
        return "Erholung nach dem Wettkampf"
    pos = params["p"] % BLOCK
    if pos >= 3:
        return "Aufbau (statt Recovery-Woche)"
    return f"Woche {pos + 1} von 3 · Aufbau"


def _pause_week(monday: date, inputs: dict) -> bool:
    """Ganze Woche ohne Training (alle 7 Tage Ruhetag oder krank), z. B. die OP-Pause."""
    rest = rest_dates(inputs)
    sick = inputs["sick"]
    s_from, s_to = sick.get("from"), sick.get("to") or sick.get("_proj_to")
    for k in range(7):
        ds = iso(monday + timedelta(days=k))
        if ds in rest or in_ranges(ds, inputs["sickHistory"]) or (s_from and s_to and s_from <= ds <= s_to):
            continue
        return False
    return True


def _return_week(monday: date, inputs: dict) -> bool:
    """Wiedereinstieg: erste Woche nach einer Pause-Woche oder eine Woche aus returnWeeks."""
    if _pause_week(monday, inputs):
        return False
    return iso(monday) in (inputs["settings"].get("returnWeeks") or {}) or _pause_week(monday - timedelta(days=7), inputs)


RACE_WORDS = ("backyard", "ultra", "marathon", "wettkampf", "rennen")


def _race_event(monday: date, inputs: dict) -> str | None:
    """Kurzname eines Laufwettkampfs (Termin) in dieser Woche, z. B. die Generalprobe Last Light."""
    end = iso(monday + timedelta(days=6))
    for e in inputs.get("events") or []:
        ds = str(e.get("date") or "")
        title = str(e.get("title") or "")
        if iso(monday) <= ds <= end and e.get("kind") in ("termin", "wettkampf") and any(w in title.lower() for w in RACE_WORDS):
            return title.split(" (")[0].strip()
    for x_date, x in extra_races(inputs).items():              # weitere Wettkaempfe aus den Einstellungen
        if iso(monday) <= iso(x_date) <= end:
            return str(x.get("name") or "").split(" (")[0].strip() or "Wettkampf"
    return None


def _block(monday: date, member) -> tuple[int, int]:
    """(Position ab 1, Laenge) des zusammenhaengenden Wochenblocks, zu dem monday gehoert."""
    before = 0
    while before < 8 and member(monday - timedelta(days=7 * (before + 1))):
        before += 1
    after = 0
    while after < 8 and member(monday + timedelta(days=7 * (after + 1))):
        after += 1
    return before + 1, before + after + 1


def week_label(monday: date, inputs: dict, params: dict, ret_stage: bool = False) -> str:
    """Ueberschrift der Woche, wie sie wirklich ist: Pause, Wiedereinstieg, Wettkampf, Recovery oder Aufbau-Woche n von m.
    Der Aufbau wird ab der letzten Pause/Recovery-Woche gezaehlt, nicht stur im 4-Wochen-Raster."""
    ph = params["phase"]
    if _pause_week(monday, inputs):
        return "Pause · nur Mobility"
    hyb_ = bool(inputs["settings"].get("hybridFrom")) and iso(monday) >= str(inputs["settings"]["hybridFrom"])
    if (ph == "taper" and params.get("weeksToRace") == 3 and hyb_ and not ret_stage and not _return_week(monday, inputs)
            and float((inputs["runOverrides"].get(iso(monday)) or {}).get("longKm") or 0) >= 20):
        return "Taper · letzter langer Lauf (noch 3 Wo. bis zum Wettkampf)"
    if ph in ("taper", "wettkampf", "erholung"):
        return phase_label(params)
    if _return_week(monday, inputs):
        pos, n = _block(monday, lambda m: _return_week(m, inputs))
        return f"Wiedereinstieg · Woche {pos} von {n}" if n > 1 else "Wiedereinstieg nach der Pause"
    race_ev = _race_event(monday, inputs)
    if race_ev:
        return "Wettkampfwoche · " + race_ev
    if ph == "recovery":
        if any(_race_event(monday - timedelta(days=7 * k), inputs) for k in (1, 2)):
            return "Erholung nach dem Wettkampf"
        return "Recovery-Woche"

    def aufbau(m):
        return (not _pause_week(m, inputs) and not _return_week(m, inputs)
                and week_params(m, inputs)["phase"] == "aufbau")
    pos, n = _block(monday, aufbau)
    return f"Woche {pos} von {n} · Aufbau" if n > 1 else "Aufbau"


def generate_plan(inputs_raw: dict | None, from_monday: date, to_date: date, today: date,
                  template_library: dict | None = None, planned_before: dict | None = None) -> dict:
    """planned_before {Datum: [Namen]}: was an den vergangenen Tagen dieser Woche im Plan stand (sonst kaeme Core & Co. ein zweites Mal)."""
    inputs = normalize_inputs(inputs_raw)
    inputs["plannedBefore"] = planned_before or {}
    if template_library:
        inputs["library"] = merge_library((inputs_raw or {}).get("library"), template_library)
    weeks = {}
    carry: dict = {}
    monday = monday_of(from_monday)
    while monday <= to_date:
        weeks[iso(monday)] = generate_week(monday, inputs, today, carry=carry)
        monday += timedelta(days=7)
    return weeks


def build_agenda(inputs_raw: dict | None, today: date, days_ahead: int = 60) -> list:
    """Tagesagenda aus Schichten/Terminen/Status (fuer Heute-Karte & Telegram)."""
    inputs = normalize_inputs(inputs_raw)
    out = []
    start_monday = monday_of(today)
    for w in range(math.ceil(days_ahead / 7) + 1):
        for ctx in build_day_contexts(start_monday + timedelta(days=7 * w), inputs, today):
            if ctx.date < today or not ctx.agenda:
                continue
            out.append({"date": iso(ctx.date), "weekday": ctx.weekday, "items": ctx.agenda})
    return out


def build_agenda_all(inputs_raw: dict | None) -> list:
    """Agenda fuer alle Tage mit Eintraegen (zeitunabhaengig, daher stabil -
    wird nur neu geschrieben, wenn sich Dienstplan/Termine aendern)."""
    inputs = normalize_inputs(inputs_raw)
    dates = set(inputs["shifts"]) | {e["date"] for e in inputs["events"]} | set(inputs["dayStatus"])
    if not dates:
        return []
    ds = sorted(parse_date(d) for d in dates)
    out = []
    monday = monday_of(ds[0])
    while monday <= ds[-1]:
        for ctx in build_day_contexts(monday, inputs, PROGRAM_START_MONDAY):
            if ctx.agenda:
                out.append({"date": iso(ctx.date), "weekday": ctx.weekday, "items": ctx.agenda})
        monday += timedelta(days=7)
    return out


def progression_hint(completions: list, overload: bool) -> dict | None:
    """Vorschlag fuer den Coach-Tab - nie automatisch angewendet. completions:
    Erledigungsquoten (%) der letzten abgeschlossenen Wochen, aelteste zuerst."""
    recent = [c for c in completions if c is not None][-2:]
    if len(recent) < 2:
        return None
    if all(c < 60 for c in recent):
        return {"type": "hold", "text": f"Die letzten zwei Wochen waren nur zu {recent[0]}% und {recent[1]}% geschafft – Vorschlag: Fortschritt eine Woche pausieren."}
    if all(c >= 90 for c in recent) and not overload:
        return {"type": "advance", "text": f"Die letzten zwei Wochen zu {recent[0]}% und {recent[1]}% geschafft, keine Überlastungs-Warnung – Vorschlag: eine Woche hochgehen."}
    return None


def compact_week(week: dict) -> dict:
    """Schlanke Fassung fuer die Wochenansicht in der Zukunft (ohne matchHint). Uebungen kommen nur mit, wenn die Liste von der
    Uebungsbibliothek abweicht (zusammengesetzt, gekuerzt, stufenweise) - sonst holt die Seite sie aus der Bibliothek."""
    days = {}
    for wd, d in week["days"].items():
        units = []
        for u in d["units"]:
            cu = {k: u[k] for k in ("name", "type", "tag", "detail", "plannedDurationMin") if k in u}
            for k in ("keySession", "planLabel", "why", "title", "plannedKm", "setsNote"):
                if u.get(k):
                    cu[k] = u[k]
            if u.get("ownList"):
                cu["exercises"] = u["exercises"]
            units.append(cu)
        days[wd] = {"focus": d["focus"], "units": units, **{k: d[k] for k in ("fallbackNote", "depart", "travelMin") if d.get(k)}}
    return {"note": week["note"], "meta": week["meta"], "days": days}
