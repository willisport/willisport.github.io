# Aufbau der Seite

Kurzer Wegweiser für die nächste Änderung. Alles ist reines HTML, CSS, JavaScript und Python, ohne Baukasten und ohne bezahlte Dienste.

## So hängt es zusammen

```
Seite (GitHub Pages) ──speichern──> Worker ──> save-overrides.yml ──> data/overrides.enc.json
      ▲                                                                      │
      │                                                                      ▼
data/training-data.enc.json  <── sync.yml: sync/sync.py + sync/planner.py <── Garmin, Waage
data/plan.enc.json
```

- **Eingaben** (Haken, Notizen, Dienstplan, Einstellungen) stehen in `overrides`. Alles für den Planer liegt darin unter `__plan`.
- **Messwerte und Plan** schreibt nur der Sync. Die Seite ändert diese Dateien nie.
- Alle Daten sind verschlüsselt. Das Repo ist öffentlich: nichts Persönliches in Code, Tests, Kommentare oder Commits.

## So kommt der neueste Stand auf die Seite

Datendateien liest die Seite nur über `fetchFreshFile(...)` (`js/boot.js`). Direkt von `raw.githubusercontent.com/…/main/…` kommt bis zu 5 Minuten lang die alte Datei, auch mit `?cb=`. Darum fragt die Seite erst die GitHub-API nach dem letzten Commit und holt die Datei unter dessen Kennung.

- Auch die API gibt für dieselbe Adresse bis zu 60 Sekunden lang dieselbe Antwort heraus. Darum läuft jede Frage über `ghApi(...)`, das ein `cb=` anhängt. Hier hilft es, bei `raw…/main` nicht.
- Die API erlaubt 60 Fragen pro Stunde und Internet-Anschluss. Die letzten 25 sind für Speichern, Sync und Logins reserviert.
- Ist sie aufgebraucht oder nicht erreichbar, gilt wieder `main`. „Speichert …“ steht dann bis zu 5 Minuten da. Verloren geht nichts.
- Übliche Zeiten: Gespeichertes ist nach etwa 20 Sekunden bestätigt, ein Sync nach etwa 30 bis 60.

## Wo was steht

| Aufgabe | Datei |
|---|---|
| Laden, Aktualisieren, neue Version erkennen | `js/boot.js` |
| Sicher speichern, zusammenführen | `js/store.js`, `js/merge.js` |
| Ein Tag: Einheiten, Haken, Verschieben, Ablauf, krank | `js/day.js` |
| Eingaben für den Planer, PDF lesen | `js/plan.js` |
| Rahmen: Navigation, Meldungen, Blätter, Neuzeichnen | `js/shell.js` |
| Eine Einheit als Zeile | `js/units.js` |
| Diagramme | `js/charts-fx.js` (`chartHtml`) |
| Trainings-Modus | `js/workout.js` |
| Übungs-Animationen | `js/exercise-anim.js`, `js/exercise-anim-lib.js` |
| Sätze an den Coach verstehen | `js/plan-command.js` |
| Design, Farben, Schriftgröße | `js/theme.js`, `js/settings.js`, `css/plain.css` (schlicht), `css/glow.css` (klassisch) |
| Je Tab | `js/heute.js`, `woche.js`, `kraft.js`, `nutrition.js`, `werte.js`, `coach.js`, `plan-ui.js`, `anfragen.js`, `logins.js` |
| „Anpassen“: Karten selbst verschieben, auf allen zehn Seiten (Stift oben in der Leiste, Knopf unten) | `js/layout.js`, `css/layout.css`; die Seiten übergeben ihre Karten an `widgetCols(Seite, Klasse, links, rechts, Handy-Reihenfolge)`, je `[Kennung, Name, HTML]`. Kennungen nie umbenennen, sonst geht die gemerkte Stelle verloren. Gemerkt in `__plan.layout` (Gäste: im Browser), getrennt für Handy (`p`) und PC (`w`). Beim Anpassen bleibt die Seite unsichtbar stehen, damit halb Getipptes überlebt; Meldungen stehen dann oben, unten lägen sie auf „Speichern“. Karten, die von selbst wandern („Morgen“ abends, Freischalt-Code), stehen in `LAYOUT_FLOAT`: Ihre Stelle wird nur gemerkt, wenn man sie selbst bewegt |
| Planer | `sync/planner.py`, `sync/planner_allrounder.py`, Regeln in `docs/TRAININGSREGELN.md` |
| Was ist dran, was ist erledigt (Sync, Garmin, Telegram) | `sync/plan_match.py` |
| Wann laufen Abgleich und Telegram | `sync/uhr.py`, `.github/workflows/uhr.yml` |

## Regeln beim Ändern

1. **Eingaben nur über `editOverrides(...)`** ändern (`js/day.js`). Das speichert, zeichnet neu und bietet „Rückgängig“ an. Mit `plan: true` rechnet der Planer neu.
2. **Einen Tag nur über `dayFor(datum)`** lesen. Verschiebungen, Haken und Uhrzeiten sind dort schon eingerechnet.
3. **Krank und gesund nur über `reportSick()` und `reportHealthy()`.**
4. Meldungen mit `toast()`, Fenster mit `openSheet()` oder `confirmSheet()`, Symbole mit `icon()`.
5. Schlüssel einer Einheit ist `unitKey(u)`. Eine verschobene Einheit heißt `Name@Heimat-Wochentag`.
6. Text aus Eingaben, Dienstplan oder Anfragen immer durch `escapeHtml()`.
7. Farben nur aus den CSS-Variablen, Tippflächen mindestens 44 px, nichts blinkt endlos.

## Vereinbarter Plan

- `__plan.runOverrides[Montag]` legt eine Woche fest.
- Wer diesen Eintrag außerhalb der Seite neu setzt, löscht `__plan.agreedRuns[Montag]`. Sonst holt „Zurück zum vereinbarten Plan“ die alte Fassung zurück.
- Eingaben mit einem Skript ändern: vorher `git pull`, nachher sofort committen und den Sync starten. Die Seite führt beides zusammen.
- Eine ältere `overrides`-Datei aus git zurückholen: neu verschlüsseln (neue Kennung `iv`), dann hält sie jede offene Seite für neu.

## Die Uhr

GitHub startet Zeitpläne (`schedule`) hier nur alle 3 bis 8 Stunden. Deshalb gibt es `.github/workflows/uhr.yml` mit `sync/uhr.py`: Jeder Lauf startet den Abgleich, wenn etwas fällig ist (der verschickt auch die Telegram-Nachrichten), wartet bis zum nächsten Termin und startet dann seinen Nachfolger. Das Warten übernimmt die Wartezeit einer Umgebung, dabei ist kein Rechner belegt.

- Telegram kommt so meist in den ersten 5 Minuten nach der eingestellten Zeit, morgens lautlos. Tagsüber (6 bis 22 Uhr) wird etwa stündlich abgeglichen, auch ohne offene Seite.
- Die Waage (Renpho) wird nicht direkt gefragt: Jede Abfrage meldet die App auf dem Handy ab. Das Gewicht kommt von Hand, von Garmin oder über Apple Health.
- Steht die Uhr, stellt ihr eigener Zeitplan sie nach ein paar Stunden neu. Von Hand: `gh workflow run uhr.yml`. Eine zweite Uhr beendet sich selbst.
- Die vier Umgebungen müssen eine Wartezeit haben, sonst bleibt die Uhr mit einer Fehlermeldung stehen. Neu anlegen:

```bash
for m in 5 15 30 60; do gh api -X PUT "repos/willisport/willisport.github.io/environments/warte-$m" -F wait_timer=$m; done
```

## Veröffentlichen

1. In `index.html` **alle** `?v=`-Nummern erhöhen. Neue Dateien brauchen dort einen eigenen Eintrag.
2. Nach Änderungen an der Content-Security-Policy den PDF-Import ausprobieren.
3. Tests laufen lassen, in `sync/`: `python -m unittest`
4. Auf `main` pushen. Offene Seiten merken die neue Version selbst und laden sich neu, sobald nichts getippt wird.
5. Hilfe bei Problemen mit dem Speicher des Browsers: Seite mit `?nosw=1` öffnen.

## Neuer Datenschlüssel

`sync/rotate_key.py` tauscht den Schlüssel aller Dateien. Ohne `--apply` ist es ein Probelauf. Der Besitzer bereitet den Wechsel vorher im Tab „Logins“ vor.
