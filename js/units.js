/* Einheiten: aufklappbare Zeile mit Kreis zum Abhaken, Uebungen, Knoepfe "Erledigt" und "Geht nicht"; Boots-Empfehlung */

/* ---------- Angaben zu einer Einheit ---------- */

const OPEN_UNITS = new Set();          // aufgeklappte Einheiten bleiben beim Neuzeichnen offen
const UNIT_TIME_RE = / · (\d{2}):(\d{2}) Uhr(, [^·(]*)?( \(angepasst\))?/g;
const UNIT_LIB_KEY = { "Push": "push", "Pull": "pull", "Schweres Beintraining": "heavyLegsHybrid", "Core (zu Hause)": "core", "Core (Studio)": "coreGym",
  "Bein-Stabi": "legStabi", "Bein-Supersätze": "legSupersets", "Arme/Schultern": "armShoulders",
  "Bein-Ausdauer-Tag": "legEndurance", "Schulter/Arme": "armsHybrid", "Oberkörper-EMOM": "upperEmom1", "Core": "coreHybrid",
  "Ergo-Blöcke (Rudern/SkiErg)": "ergoBlocks", "Mobility Beine (12 min)": "mobilityLegs", "Plyometrie": "plyoHybrid" };

/** Uhrzeit, Zusatz ("nüchtern") und Text ohne Uhrzeit. Eine verschobene Einheit ohne neue Zeit hat keine - die alte galt fuer den anderen Tag. */
function unitTimeInfo(u) {
  const detail = u.detail || "";
  let last = null;
  for (const m of detail.matchAll(UNIT_TIME_RE)) last = m;
  const time = u.timeOverride || (last && !u.movedFromWeekday ? `${last[1]}:${last[2]}` : null);
  const note = last && last[3] && !u.timeOverride && !u.movedFromWeekday ? last[3].replace(/^,\s*/, "").trim() : "";
  const body = last ? detail.replace(last[0], "") : detail;
  return { time, note, body: body.replace(/^ · |^· /, "").trim() };
}

/** Anzeigename ohne die Dauer in Klammern ("Mobility Beine (12 min)" -> "Mobility Beine"); der Name selbst bleibt der Schluessel. */
function unitTitle(u) { return String(u.title || u.name || "").replace(/\s*\(\d+ min\)\s*$/, ""); }

/** Gelaufene bzw. gefahrene Kilometer laut Plan (oder null) */
function unitKm(u) {
  if (Number.isFinite(u.plannedKm)) return u.plannedKm;
  const m = /(\d+(?:[.,]\d+)?)\s*km(?!\/h)\b/.exec(String(u.detail || ""));
  return m ? parseFloat(m[1].replace(",", ".")) : null;
}

function sortUnitsByTime(units) {
  const order = { rad: 0, lauf: 1, kraft: 2, core: 3, emom: 4 };
  const key = (u) => { const t = unitTimeInfo(u).time; return t ? hmToMin(t) : isMorningUnit(u) ? 0 : 100000; };      // Mobility: direkt nach dem Aufstehen
  return units.map((u, i) => ({ u, i })).sort((a, b) => key(a.u) - key(b.u) || (order[a.u.type] ?? 9) - (order[b.u.type] ?? 9) || a.i - b.i).map(x => x.u);
}

/* ---------- Uebungen mit dem zuletzt benutzten Gewicht ---------- */

const exName = (name) => String(name || "").replace(/\s*\(Gewicht eintragen\)/i, "").trim();

/** Letzter Eintrag im Gewichts-Tagebuch: {date, kg, reps, sets} oder null */
function lastWeight(name) {
  const want = exName(name).toLowerCase();
  let best = null;
  Object.entries(planInputs().weightLog || {}).forEach(([k, list]) => {
    if (exName(k).toLowerCase() !== want) return;
    (Array.isArray(list) ? list : []).forEach(r => { if (r && r.date && Number(r.kg) > 0 && (!best || r.date >= best.date)) best = r; });
  });
  return best;
}

/** Uebungen einer Einheit: aus dem Plan, sonst aus der Bibliothek; Gewicht = zuletzt benutztes */
function unitExercises(u) {
  const key = u.libKey || UNIT_LIB_KEY[u.name];
  const entry = key && PRISTINE_DATA && typeof currentLibrary === "function" ? currentLibrary(PRISTINE_DATA)[key] : null;
  const lib = (entry && entry.exercises) || [], list = u.exercises && u.exercises.length ? u.exercises : lib;
  return list.filter(e => e && e.name).map(e => {
    const name = exName(e.name), own = lib.find(x => exName(x.name) === name), log = lastWeight(name);
    const kg = (log && log.kg) || (own && own.weightKg) || e.weightKg;
    const { weightKg, ...rest } = e;
    return { ...rest, name, ...(kg ? { weightKg: kg } : {}) };
  });
}

/* ---------- Zeile einer Einheit ---------- */

function statusDotHtml(dateStr, u) {
  const status = u.status || "planned", mark = status === "done" ? icon("check", 14) : status === "skipped" ? icon("close", 13) : "";
  if (!canEdit()) return `<span class="status-dot ${status}" role="img" aria-label="${STATUS_TEXT[status]}">${mark}</span>`;
  const next = { done: "erledigt", skipped: "ausgefallen", planned: "offen" }[nextStatus(u)];
  return `<button type="button" class="status-dot clickable ${status}" data-toggle-date="${dateStr}" data-toggle-unit="${escapeHtml(unitKey(u))}" aria-label="${escapeHtml(unitTitle(u))}: ${STATUS_TEXT[status]}. Antippen für ${next}">${mark}</button>`;
}

function unitChipsHtml(u, info) {
  return `${u.keySession ? '<span class="unit-key-badge">wichtig</span>' : ""}${u.planLabel ? `<span class="unit-key-badge is-label">${escapeHtml(u.planLabel)}</span>` : ""}${info.note ? `<span class="uacc-chip">${escapeHtml(info.note)}</span>` : ""}${u.tag === "bonus" ? '<span class="uacc-chip">optional</span>' : ""}${u.isExtra ? '<span class="uacc-chip">extra</span>' : ""}${u.movedFromWeekday ? `<span class="uacc-chip">von ${WEEKDAYS_SHORT[u.movedFromWeekday] || u.movedFromWeekday}</span>` : ""}${u.status === "skipped" ? '<span class="uacc-chip is-skip">fällt aus</span>' : ""}`;
}

/** Beschreibung als kurze Punkte statt als lange Zeile */
function unitDetailHtml(body) {
  const parts = String(body || "").split(" · ").map(s => s.trim()).filter(s => s && !/^optional$/i.test(s));
  if (!parts.length) return "";
  return parts.length === 1 ? `<div class="unit-detail">${escapeHtml(parts[0])}</div>` : `<ul class="unit-detail detail-list">${parts.map(p => `<li>${escapeHtml(p)}</li>`).join("")}</ul>`;
}

/** Knoepfe unter der Beschreibung: Starten, Erledigt, Verschieben */
function unitActionsHtml(u, dateStr) {
  if (!canEdit()) return "";
  const key = escapeHtml(unitKey(u)), attrs = `data-date="${dateStr}" data-key="${key}"`;
  const start = window.Workout && dateStr === isoToday() && u.status !== "done" && window.Workout.canStart(u)
    ? `<button type="button" class="btn-act is-primary" data-workout="${dateStr}|${key}">${icon("play", 18)}Starten</button>` : "";
  // Lauf mit Anhang: "Wandsitzen + Waden" allein starten, auch wenn die Uhr den Lauf schon abgehakt hat
  const part = window.Workout && window.Workout.partLabel && dateStr === isoToday() ? window.Workout.partLabel(u) : "";
  const partBtn = part ? `<button type="button" class="btn-act" data-workout="${dateStr}|${key}">${icon("play", 18)}${escapeHtml(part)}</button>` : "";
  const done = u.status === "done"
    ? `<button type="button" class="btn-act" data-unit-act="open" ${attrs}>${icon("undo", 18)}Doch nicht</button>`
    : u.status === "skipped"
      ? `<button type="button" class="btn-act" data-unit-act="${u.syncStatus === "skipped" ? "done" : "open"}" ${attrs}>${icon(u.syncStatus === "skipped" ? "check" : "undo", 18)}${u.syncStatus === "skipped" ? "Doch gemacht" : "Doch machen"}</button>`
      : `<button type="button" class="btn-act ${start ? "" : "is-primary"}" data-unit-act="done" ${attrs}>${icon("check", 18)}Erledigt</button>`;
  const move = u.status !== "done" ? `<button type="button" class="btn-act" data-unit-act="move" ${attrs}>${icon("calendar", 18)}Verschieben</button>` : "";
  return `<div class="uacc-actions">${start}${partBtn}${done}${move}</div>`;
}

/** opts: {controls: false = ohne Knoepfe, statusDot: false = ohne Kreis, time: false = Uhrzeit steht schon daneben, weekDays/weekStart (nicht mehr noetig)} */
function unitAccordionHtml(u, dateStr, opts = {}) {
  const info = unitTimeInfo(u), key = `${dateStr}|${unitKey(u)}`;
  const showTime = opts.time !== false, time = info.time || (isMorningUnit(u) ? "früh" : "");
  return `
    <details class="unit-acc ${u.status || "planned"} t-${escapeHtml(u.type || "x")}" data-ukey="${escapeHtml(key)}" ${OPEN_UNITS.has(key) ? "open" : ""}>
      <summary>
        ${opts.statusDot === false ? "" : statusDotHtml(dateStr, u)}
        <span class="uacc-main">
          <span class="uacc-name">${escapeHtml(unitTitle(u))}</span>
          <span class="uacc-meta">${showTime && time ? `<span class="uacc-time">${escapeHtml(time)}</span>` : ""}${u.plannedDurationMin ? `<span class="uacc-dur">${fmtMin(u.plannedDurationMin)}</span>` : ""}${unitChipsHtml(u, info)}</span>
        </span>
        <span class="uacc-arrow">${icon("down", 18)}</span>
      </summary>
      <div class="uacc-body">
        ${unitDetailHtml(info.body)}
        ${exerciseListHtml(unitExercises(u), { note: u.setsNote })}
        ${opts.controls === false ? "" : unitActionsHtml(u, dateStr)}
        ${u.why ? `<details class="uacc-why"><summary>Warum diese Einheit?</summary><p>${escapeHtml(u.why)}</p></details>` : ""}
      </div>
    </details>`;
}

document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (d && d.classList && d.classList.contains("unit-acc") && d.dataset.ukey) {
    if (d.open) OPEN_UNITS.add(d.dataset.ukey); else OPEN_UNITS.delete(d.dataset.ukey);
  }
}, true);

/* Doppeltippen: der zweite Tipp traefe schon die naechste Einheit (oder machte aus "erledigt" gleich "faellt aus") */
let LAST_UNIT_TAP = 0;
function isDoubleTap() {
  const again = Date.now() - LAST_UNIT_TAP < 220;
  LAST_UNIT_TAP = Date.now();
  return again;
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const dot = e.target.closest(".status-dot.clickable");
  if (dot) {                                                          // der Kreis hakt ab, klappt aber nicht auf
    e.preventDefault();
    if (isDoubleTap()) return;
    const u = findUnit(dot.dataset.toggleDate, dot.dataset.toggleUnit);
    if (u) setUnitOverride(dot.dataset.toggleDate, dot.dataset.toggleUnit, nextStatus(u));
    return;
  }
  const b = e.target.closest("[data-unit-act]");
  if (!b || isDoubleTap()) return;
  const { date, key, unitAct } = b.dataset;
  if (unitAct === "move") { openMoveSheet(date, key); return; }
  const u = findUnit(date, key), done = unitAct !== "open";
  if (unitAct === "skip") { setUnitOverride(date, key, "skipped", { key: "einheit", title: "Fällt aus", text: u ? unitTitle(u) : "" }); return; }
  setUnitOverride(date, key, done ? "done" : "planned", { key: "einheit", title: done ? "Erledigt" : "Wieder offen", text: u ? unitTitle(u) : "" });
});

/* ---------- Kopfzeile eines Tages ---------- */

/** Was heute trainiert wird, aus den echten Einheiten (stimmt auch nach dem Verschieben): "Zone-2-Lauf + Bein-Ausdauer-Tag" */
function dayHeadline(day) {
  if (day.sick) return "Krank – kein Training";
  const main = day.units.filter(u => u.tag === "pflicht" && u.status !== "skipped");
  if (main.length) return main.map(unitTitle).join(" + ");
  if (day.isRest || !day.units.some(u => u.status !== "skipped" && !isMorningUnit(u))) return "Ruhetag";
  return "Nur Kleines heute";
}

/* ---------- Boots-Empfehlung pro Tag (Blackroll: Blau = Standard-Regeneration, Gelb = Mix, Gruen = locker/pulsierend) ---------- */

function recoveryForDay(units) {
  const list = (units || []).filter(u => u && u.status !== "skipped");
  let load = 0;
  list.forEach(u => {
    const n = String(u.name || "");
    if (/Langer Lauf|VO2|Intervall|Schwelle|Backyard|schwere?s? Bein|Beintraining/i.test(n)) load += 4;
    else if (/^Ergo/i.test(n)) load += /leicht/i.test(n) ? 1.5 : 4;      // harte Bloecke, auch wenn sie als Rad zaehlen
    else if (u.type === "lauf") load += (unitKm(u) >= 10 ? 4 : 1.5);
    else if (u.type === "kraft") load += 1.5;
    else if (u.type === "rad") load += 1;
    else if (u.type === "emom") load += 1.5;
    else load += 0.25;
  });
  // Stufe 2–5 (die Boots haben fuenf Druckstufen, 20–120 mmHg; Stufe 1 bringt laut Willi nichts): je haerter der Tag, desto hoeher, Stufe 5 an den haertesten Tagen; Druck darf nie schmerzen
  const hardest = list.some(u => /Backyard|Simulation/i.test(String(u.name || ""))) || load >= 5.5;
  if (load >= 4) return { color: "blue", name: "Blau", level: hardest ? 5 : 4, min: "45–60 min", why: "Harter Tag: Standard-Regeneration nach der Einheit (Kammern von unten nach oben)." };
  if (load >= 1.5) return { color: "yellow", name: "Gelb", level: 3, min: "30–45 min", why: "Mittlerer Tag: Mix aus Regeneration und Durchblutung." };
  return { color: "green", name: "Grün", level: 2, min: "30 min", why: list.length ? "Lockerer Tag: leichte, pulsierende Durchblutung." : "Ruhetag: lockeres Durchbluten, Beine hoch." };
}

