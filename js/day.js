/* ---------------------------------------------------------------------------
   Tage und Einheiten: ein Tag fuer jedes Datum (dayFor), abhaken, Uhrzeit, verschieben,
   Vorschlaege fuer einen anderen Tag, Tagesablauf (Abfahrt, Schicht, Einheiten), Gewicht.

   Grundsatz: "heute" ist immer das Datum des Geraets, nie das Datum des letzten Syncs.
   --------------------------------------------------------------------------- */

const WD_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

function hmToMin(hm) { const [h, m] = hm.split(":").map(Number); return h * 60 + m; }
function minToHm(min) { return `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min) % 60).padStart(2, "0")}`; }
function nowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

/* ---------- Eingaben aendern, mit "Rueckgaengig" ---------- */

/** Aenderung an den eigenen Eingaben: sofort auf dem Geraet, gleich darauf auf dem Server (js/store.js).
    opts: {title, text, plan: true = danach rechnet der Planer neu, undo: false = ohne Rueckgaengig, quiet: true = ohne Meldung} */
function editOverrides(opts, mutate) {
  if (!canEdit()) return false;
  const o = loadOverrides();
  const before = fxClone(storeStrip(o));
  mutate(o);
  const after = fxClone(storeStrip(o));
  if (fxDeepEqual(before, after)) return false;
  if (opts.plan) PLAN_LOCAL_CHANGE_AT = Date.now();
  saveOverrides(o);
  renderAll();
  const undo = opts.undo === false ? null : () => undoChange(before, after, opts);
  if (opts.plan) queuePlanSync(opts.title, { text: opts.text, undo });
  else if (opts.title && !opts.quiet) toast({ kind: "ok", key: opts.key, title: opts.title, text: opts.text, undo });
  return true;
}

/** Nur die eigene Aenderung zuruecknehmen; alles, was danach dazukam, bleibt. */
function undoChange(before, after, opts = {}) {
  if (opts.plan) PLAN_LOCAL_CHANGE_AT = Date.now();
  saveOverrides(fxMerge3(after, fxClone(storeStrip(loadOverrides())), before) || {});
  renderAll();
  if (opts.plan) queuePlanSync("Rückgängig gemacht");
  else toast({ kind: "info", title: "Rückgängig gemacht", ms: 2500 });
}

/** Leere Tageseintraege nicht aufheben */
function tidyDay(o, date) {
  const d = o[date];
  if (!d) return;
  ["units", "sessions"].forEach(k => { if (d[k] && !Object.keys(d[k]).length) delete d[k]; });
  if (!d.note) delete d.note;
  if (!Object.keys(d).length) delete o[date];
}

/* ---------- Schluessel einer Einheit ----------
   Status und Uhrzeit haengen am Namen. Eine verschobene Einheit heisst "Name@Heimattag", damit sie sich nicht mit einer
   gleichnamigen am Zieltag vermischt. Alte Eintraege ohne "@" gelten weiter, wenn es dort keine eigene mit dem Namen gibt. */

function unitKey(u) { return u.movedFromWeekday ? `${u.name}@${u.movedFromWeekday}` : u.name; }

function unitKeysFor(u, units) {
  const k = unitKey(u);
  if (k === u.name) return [k];
  return (units || []).some(x => x !== u && x.name === u.name && !x.movedFromWeekday) ? [k] : [k, u.name];
}
function readUnitEntry(map, u, units, prefix = "") {
  if (!map) return undefined;
  const hit = unitKeysFor(u, units).find(k => Object.prototype.hasOwnProperty.call(map, prefix + k));
  return hit === undefined ? undefined : map[prefix + hit];
}

function findUnit(date, key) {
  const day = dayFor(date);
  return day.units.find(u => unitKey(u) === key) || null;
}

/* ---------- Status: offen, erledigt, ausgefallen ---------- */

const STATUS_TEXT = { planned: "offen", done: "erledigt", skipped: "fällt aus" };

/** Naechster Status beim Antippen. Sagt der Sync an einem vergangenen Tag "ausgefallen", gibt es kein "offen" mehr. */
function nextStatus(u) {
  const cur = u.status || "planned";
  if (cur === "planned") return "done";
  if (cur === "done") return "skipped";
  return u.syncStatus === "skipped" ? "done" : "planned";
}

function setUnitOverride(date, key, status, opts = { quiet: true }) {
  const day = dayFor(date), u = day.units.find(x => unitKey(x) === key);
  return editOverrides(opts, o => {
    const d = o[date] = o[date] || {};
    d.units = d.units || {};
    if (u) unitKeysFor(u, day.units).forEach(k => delete d.units[k]);
    // Kein Eintrag = es gilt, was der Sync (Garmin) sagt. Nur wenn der "erledigt" meldet, muss "offen" ausdruecklich drinstehen.
    if (status !== "planned" || (u && u.syncStatus === "done")) d.units[key] = status; else delete d.units[key];
    tidyDay(o, date);
  });
}

/* ---------- Uhrzeit einer Einheit ---------- */

const TIME_ANNOTATION_RE = / · \d{2}:\d{2} Uhr(, [^·(]*)?( \(angepasst\))?$/;

function setTimeOverride(date, key, time) {
  const day = dayFor(date), u = day.units.find(x => unitKey(x) === key);
  return editOverrides({ title: time ? `Neue Uhrzeit: ${time}` : "Uhrzeit wieder wie geplant", text: u ? u.title || u.name : "" }, o => {
    o.__times = o.__times || {};
    (u ? unitKeysFor(u, day.units) : [key]).forEach(k => delete o.__times[`${date}|${k}`]);
    if (time) o.__times[`${date}|${key}`] = time;
  });
}

/* ---------- Extra-Einheiten (aus der Uebungsbibliothek eingefuegt) ---------- */

function extraUnitsFor(dateStr, lib) {
  const ex = (loadOverrides().__extras || {})[dateStr] || [];
  return ex.map((x, i) => {
    const e = lib[x.key];
    if (!e) return null;
    return {
      name: `${e.name} (extra${i ? " " + (i + 1) : ""})`, title: e.name, type: /emom/i.test(x.key) ? "emom" : /^(core|mobility)/.test(x.key) ? "core" : /^ergo/.test(x.key) ? "rad" : "kraft", tag: "extra", status: "planned",
      detail: `${e.detail || ""}${x.time ? ` · ${x.time} Uhr` : ""}`, plannedDurationMin: e.durationMin || 15,
      exercises: fxClone(e.exercises || []), isExtra: true, extraNo: i, libKey: x.key,
    };
  }).filter(Boolean);
}

/* ---------- Tage fertig machen: Verschiebungen, Extras, Status, Uhrzeiten ---------- */

function prepareDays(days, monday) {
  const o = loadOverrides(), lib = typeof currentLibrary === "function" ? currentLibrary(PRISTINE_DATA) : {};
  days.forEach(d => { d.units = d.units || []; d.units.forEach(u => { u.homeWeekday = d.weekday; }); });
  Object.entries(o.__moves || {}).forEach(([key, target]) => {
    const [wk, home, name] = key.split("|");
    if (wk !== monday) return;
    const from = days.find(d => d.weekday === home), to = days.find(d => d.date === target);
    if (!from || !to || from === to) return;
    const i = from.units.findIndex(u => u.name === name && !u.movedFromWeekday);
    if (i < 0) return;
    const [u] = from.units.splice(i, 1);
    u.movedFromWeekday = home;
    to.units.push(u);
  });
  days.forEach(d => { if (!d.units.some(u => u.isExtra)) extraUnitsFor(d.date, lib).forEach(u => { u.homeWeekday = d.weekday; d.units.push(u); }); });
  days.forEach(d => {
    const st = (o[d.date] || {}).units, times = o.__times;
    d.units.forEach(u => {
      u.syncStatus = u.status || "planned";
      // Auf heute oder spaeter verschoben: "ausgefallen" stammt noch vom alten Tag (der Sync rechnet erst beim naechsten Mal damit)
      if (u.movedFromWeekday && u.syncStatus === "skipped" && d.date >= isoToday()) u.syncStatus = "planned";
      u.status = readUnitEntry(st, u, d.units) || u.syncStatus;
      const time = readUnitEntry(times, u, d.units, `${d.date}|`);
      if (time) { u.detail = `${String(u.detail || "").replace(TIME_ANNOTATION_RE, "")} · ${time} Uhr (angepasst)`; u.timeOverride = time; }
    });
  });
  return days;
}

const dayExtraFields = (d) => Object.fromEntries(["fallbackNote", "depart", "travelMin"].filter(k => d && d[k]).map(k => [k, d[k]]));

/** Woche aus dem Langzeitplan (fuer jede Woche ausser der, die der Sync mitliefert) */
function planWeekDays(monday) {
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday];
  if (!wk) return null;
  return WD_NAMES.map((weekday, i) => {
    const src = (wk.days || {})[weekday] || {};
    return { date: isoAddDays(monday, i), weekday, focus: src.focus || "", units: fxClone(src.units || []), ...dayExtraFields(src) };
  });
}

let WEEK_CACHE = {};               // fertige Wochen; wird bei jedem Neuzeichnen geleert

function weekDays(monday) {
  if (APP_DATA && APP_DATA.week && APP_DATA.week.startDate === monday) return APP_DATA.week.days;
  if (!(monday in WEEK_CACHE)) {
    // Montagfrueh, der letzte Sync war gestern: die alte Woche steht mit "erledigt" nur in seinen Daten, noch nicht im Langzeitplan
    const synced = PRISTINE_DATA && PRISTINE_DATA.week && PRISTINE_DATA.week.startDate === monday ? PRISTINE_DATA.week.days : null;
    const days = synced ? structuredClone(synced) : planWeekDays(monday);
    WEEK_CACHE[monday] = days ? prepareDays(days, monday) : null;
  }
  return WEEK_CACHE[monday];
}
function futureWeekDays(monday) { return weekDays(monday); }

/** Alles zu einem Datum: Einheiten mit Status, Uhrzeit und Verschiebungen, Kalender, krank/Ruhetag. known=false: noch kein Plan. */
function dayFor(iso) {
  const weekStart = isoMondayOf(iso), days = weekDays(weekStart) || [];
  const d = days.find(x => x.date === iso);
  return {
    date: iso, weekday: weekdayNameOf(iso), focus: d ? d.focus || "" : "", units: d ? d.units : [], agenda: agendaItemsFor(iso),
    sick: isSickOn(iso), maybe: isAssumedHealthy(iso), isRest: !!d && isRestLikeDay(d), fallbackNote: "", ...dayExtraFields(d), weekStart, days, known: !!d && !d.missing,
  };
}

/* ---------- "Heute" aus dem Geraetedatum ----------
   Morgens liegt oft noch der Stand von gestern Abend vor. Dann kommt der heutige Tag (und montags die Woche) aus dem Langzeitplan,
   bis der Sync frische Messwerte bringt. */

function rollToToday(data) {
  const now = isoToday();
  if (!data.today || !data.today.date || data.today.date >= now) return data;
  const monday = isoMondayOf(now), old = data.today;
  if (data.week.startDate !== monday) {
    // Kein Langzeitplan da: leere Tage mit richtigem Datum, nie den alten Tag als "heute" (js/boot.js holt den Plan nach und sagt Bescheid)
    const missing = !planWeekDays(monday);
    const days = missing ? WD_NAMES.map((weekday, i) => ({ date: isoAddDays(monday, i), weekday, focus: "", units: [], missing })) : planWeekDays(monday);
    const wk = missing ? {} : PLAN_DATA.weeks[monday], meta = wk.meta || {};
    data.week = {
      label: meta.label || "", type: meta.weekType || "", startDate: monday, endDate: isoAddDays(monday, 6), days, meta, note: wk.note || "",
      targets: { runVolumeKm: 0, bikeVolumeKm: 0, timeMin: 0, zone2SharePct: 80, ...(meta.targets || {}) },
      actuals: { runVolumeKm: 0, bikeVolumeKm: 0, timeMin: 0, zone2SharePct: 0, elevationGainM: 0, loadVsAvgPct: 0, loadTrendNote: null },
      selfCoaching: [],
    };
  }
  const d = data.week.days.find(x => x.date === now);
  if (!d) return data;
  data.today = {
    date: now, weekday: d.weekday, dayFocus: d.focus || "", units: d.units, sleep: {}, body: old.body || {}, steps: null, stepGoal: old.stepGoal,
    overloadWarning: null, waiting: true, dataFrom: old.date, ...(d.missing ? { planMissing: true } : {}),
  };
  return data;
}

/* ---------- krank, Ruhetag ---------- */

function sickPeriods() {
  const p = planInputs();
  return [...(p.sickHistory || []), ...(p.sick && p.sick.from ? [p.sick] : [])].filter(s => s && s.from);
}
function openSickness() { const s = planInputs().sick; return s && s.from && !s.to && s.from <= isoToday() ? s : null; }
function isSickOn(iso) {
  if ((planInputs().dayStatus || {})[iso] && planInputs().dayStatus[iso].kind === "krank") return true;
  return sickPeriods().some(s => s.from <= iso && (s.to ? iso <= s.to : iso <= isoToday()));
}
function isSickToday() { return isSickOn(isoToday()); }
/** Er ist noch krank, der Planer nimmt fuer spaetere Tage aber schon "gesund" an: das ist nur eine Annahme. */
function isAssumedHealthy(iso) { return !!openSickness() && iso > isoToday(); }

/** Krank melden. Eine fruehere Krankheit wandert in die Liste (sickHistory), damit der Aufbau danach richtig gerechnet wird. */
function reportSick(from = isoToday()) {
  if (openSickness()) return false;                               // schon krank gemeldet: der Beginn wird nie veraendert
  return applyPlanChange("Krank gemeldet", p => {
    const old = p.sick;
    // gleich am naechsten Tag wieder krank = dieselbe Krankheit, sonst zaehlt der Wiedereinstieg zu wenig Tage
    if (old && old.from && old.to && from <= isoAddDays(old.to, 1)) { p.sick = { from: old.from, to: null }; return; }
    if (old && old.from && old.to) p.sickHistory = [...(p.sickHistory || []), { from: old.from, to: old.to }].slice(-10);
    p.sick = { from, to: null };
  }, { text: "Training ist pausiert, bis du dich gesund meldest. Gute Besserung!" });
}
/** Gesund melden. Heute zaehlt noch als Pause, ab morgen geht es locker los. Am selben Tag gemeldet und zurueckgenommen = nie krank gewesen. */
function reportHealthy() {
  const open = openSickness(), today = isoToday();
  if (!open) return false;
  return applyPlanChange("Wieder gesund", p => {
    if (open.from >= today) {
      const hist = p.sickHistory || [], last = hist[hist.length - 1];
      if (last) { p.sick = { ...last }; p.sickHistory = hist.slice(0, -1); } else delete p.sick;
    } else p.sick = { ...p.sick, to: today };
  }, { text: "Heute noch Pause, ab morgen geht es locker los." });
}

function isRestLikeDay(day) {
  return /Ruhetag|kein Training|Prüfung|Pause|Krank|pausiert/i.test(day.focus || "");
}

/* ---------- Kalender und Tagesablauf ---------- */

function agendaItemsFor(dateStr) {
  const pool = (PLAN_DATA && PLAN_DATA.agenda) || (APP_DATA && APP_DATA.agenda) || [];
  const hit = pool.find(a => a.date === dateStr);
  return hit ? hit.items : [];
}

const isOnlineEvent = (it) => /webinar|online|zoom|digital/i.test(`${it.title || ""} ${it.note || ""}`);
/** Wege zu einem Kalendereintrag: Fahrzeit je Strecke und 15 min Puffer vor der Abfahrt (wie im Planer). Am Termin eingetragene Fahrzeit zuerst. */
function travelFor(it, dateStr) {
  const own = ["schule", "termin"].includes(it.kind) && (planInputs().events || []).find(e => e.date === dateStr && e.start === it.start && e.title === it.title);
  if (own && own.travelMin != null) return Number(own.travelMin) || 0;
  const travel = Number((planInputs().settings || {}).travelMin ?? 75) || 0;
  if (isOnlineEvent(it)) return 0;
  return it.kind === "arbeit" || it.kind === "schule" ? travel : 30;
}

/** Ende eines Termins in Minuten; ohne Ende eine Stunde, ueber Mitternacht zaehlt es weiter (25:00) */
function endMin(it) {
  const start = hmToMin(it.start), end = it.end ? hmToMin(it.end) : start + 60;
  return end < start ? end + 1440 : end;
}

/** Zeiten, in denen er unterwegs ist: [{from, to, start, end, it}] in Minuten */
function awayBlocks(dateStr) {
  return agendaItemsFor(dateStr).filter(it => it.start && ["arbeit", "schule", "termin"].includes(it.kind)).map(it => {
    const start = hmToMin(it.start), end = endMin(it), tr = travelFor(it, dateStr);
    return { it, start, end, from: start - (tr ? tr + 15 : 0), to: end + tr };
  }).sort((a, b) => a.from - b.from);
}

/** Abfahrt und Rueckkehr stehen im Text des Tages ("Abfahrt 14:30 … zurück ca. 23:15"); sonst selbst gerechnet. */
function wayTimes(day) {
  const dep = /Abfahrt (\d{2}:\d{2})( \(Studio vor der Schicht\))?/.exec(day.focus || ""), back = /zurück ca\. (\d{2}:\d{2})/.exec(day.focus || "");
  const away = awayBlocks(day.date).filter(b => b.from < b.start && b.it.kind !== "termin");
  return {
    depart: dep ? dep[1] : day.depart || (away.length ? minToHm(Math.max(0, away[0].from)) : null),
    gymFirst: !!(dep && dep[2]),
    back: back ? back[1] : away.length ? minToHm(away[away.length - 1].to) : null,
  };
}

/** Der Tag als eine Liste nach Uhrzeit: {min, time, kind: unit|depart|event|back, ...}. Einheiten ohne Uhrzeit: min = null (Mobility = frueh). */
function dayTimeline(day) {
  const rows = [], way = wayTimes(day);
  day.units.forEach(u => {
    const t = unitTimeInfo(u).time, dur = Number(u.plannedDurationMin) || 0;
    rows.push({ kind: "unit", unit: u, time: t, min: t ? hmToMin(t) : isMorningUnit(u) ? 0 : null, end: t ? hmToMin(t) + dur : null });
  });
  agendaItemsFor(day.date).forEach(it => {
    if (!["arbeit", "schule", "termin"].includes(it.kind)) return;
    if (it.start) rows.push({ kind: "event", it, time: it.start, min: hmToMin(it.start), end: endMin(it) });
    else rows.push({ kind: "event", it, time: null, min: -1, end: null });
  });
  if (way.depart) rows.push({ kind: "depart", time: way.depart, min: hmToMin(way.depart), end: hmToMin(way.depart), gymFirst: way.gymFirst });
  if (way.back) {
    const min = hmToMin(way.back) + (way.depart && hmToMin(way.back) < hmToMin(way.depart) ? 1440 : 0);      // erst nach Mitternacht zurueck
    rows.push({ kind: "back", time: way.back, min, end: min });
  }
  const rank = { depart: 0, unit: 1, event: 2, back: 3 };
  return rows.sort((a, b) => (a.min ?? 5000) - (b.min ?? 5000) || rank[a.kind] - rank[b.kind]);
}

/* ---------- freie Zeiten und Vorschlaege fuer einen anderen Tag ---------- */

const GYM_UNIT_RE = /Studio|Stairmaster|Rückwärtsgehen|Ergo|Rudern|Sprung/i;
function isGymUnit(u) {
  if (!u || /Mobility/i.test(u.name || "") || u.type === "lauf") return false;       // Laufen geht ueberall, auch wenn "Laufband" dabeisteht
  if (u.type === "kraft" || u.type === "emom" || u.type === "core") return true;
  return GYM_UNIT_RE.test(`${u.name || ""} ${u.detail || ""}`);
}
const isMorningUnit = (u) => /Mobility/i.test(u.name || "");
const isLegStrength = (u) => /Beintraining|Bein-Ausdauer/i.test(u.name || "");
const isHardUnit = (u) => !!u.keySession || isLegStrength(u) || /VO2|Intervall|Schwelle|Hügel|Langer Lauf|Backyard|Simulation/i.test(u.name || "");
const isKeyRun = (u) => /VO2|Intervall|Hügel|Langer Lauf|Backyard|Simulation/i.test(u.name || "");       // Laeufe, die frische Beine brauchen

function unitStartMin(u) {
  const t = unitTimeInfo(u).time;
  return t ? hmToMin(t) : null;
}

/** Beste freie Startzeit an einem Tag: {min, why} oder null. opts.after = fruehestens (Minuten) */
function bestSlot(day, unit, opts = {}) {
  const dur = Number(unit.plannedDurationMin) || 30, DAY_START = 6 * 60, DAY_END = 22 * 60, after = opts.after || 0;
  const away = awayBlocks(day.date), gym = isGymUnit(unit);
  const shift = away.find(b => b.it.kind === "arbeit");
  const others = day.units.filter(u => u !== unit && u.name !== unit.name && u.status !== "skipped" && unitStartMin(u) != null)
    .map(u => ({ u, from: unitStartMin(u), to: unitStartMin(u) + (Number(u.plannedDurationMin) || 15) }));
  const clash = (s, list, gap = 0) => list.some(b => s < b.to + gap && s + dur + gap > b.from);
  const round5 = (m) => Math.ceil(m / 5) * 5;
  const inDay = (s) => s >= DAY_START && s >= after && s + dur <= DAY_END;

  if (gym && shift) {                                              // Studio = Arbeitsplatz: direkt neben Schicht oder anderer Studio-Einheit
    const shifts = away.map(b => ({ from: b.start, to: b.end }));
    const blocked = [...shifts, ...away.filter(b => b !== shift).map(b => ({ from: b.from, to: b.to }))];
    const atGym = others.filter(o => isGymUnit(o.u) && o.from >= shift.from - 240 && o.to <= shift.to + 240).sort((a, b) => a.from - b.from);
    const cand = [];
    if (atGym.length) {
      const last = atGym[atGym.length - 1], first = atGym[0];
      cand.push({ min: round5(last.to), why: `direkt nach „${last.u.title || last.u.name}“ im Studio` });
      cand.push({ min: Math.floor((first.from - dur) / 5) * 5, why: `direkt vor „${first.u.title || first.u.name}“ im Studio` });
    }
    cand.push({ min: round5(shift.end + 5), why: "direkt nach der Schicht im Studio" });
    cand.push({ min: Math.floor((shift.start - 15 - dur) / 5) * 5, why: "vor der Schicht im Studio (früher losfahren)" });
    const travel = shift.start - 15 - shift.from;
    // Vor der Schicht muss auch die Anfahrt noch passen (nicht vor 6 Uhr los, nicht mitten in einer anderen Einheit)
    const hit = cand.find(c => inDay(c.min) && !clash(c.min, blocked) && !clash(c.min, others) &&
      (c.min >= shift.end || (c.min - travel >= Math.max(DAY_START, after) && !others.some(o => !isGymUnit(o.u) && o.to > c.min - travel && o.from < c.min))));
    if (hit) return hit;
    return null;
  }

  const blocked = away.map(b => ({ from: b.from - 10, to: b.to + 30 }));
  const planned = unitStartMin(unit);
  const wish = unit.type === "rad" ? 7 * 60 : gym ? 16 * 60 : planned != null && !unit.movedFromWeekday ? planned : 10 * 60;
  let best = null;
  for (let s = DAY_START; s + dur <= DAY_END; s += 15) {
    const at = s < after ? null : s;
    if (at == null || clash(at, blocked) || clash(at, others, 15)) continue;
    const d = Math.abs(at - wish) + (at < 7 * 60 ? 60 : 0) + (at + dur > 21 * 60 ? 90 : 0);
    if (!best || d < best.d) best = { min: at, d };
  }
  if (!best) return null;
  const first = away[0];
  return { min: best.min, why: !first ? "freier Tag" : best.min < first.from ? "vor der Arbeit" : "nach der Arbeit" };
}

/** Beste Startzeit ("HH:MM") an einem Tag oder null */
function suggestTimeForDay(dateStr, unit) {
  const slot = bestSlot(dayFor(dateStr), unit, { after: dateStr === isoToday() ? nowMin() + 20 : 0 });
  return slot ? minToHm(slot.min) : null;
}

/** Gute Tage in derselben Woche fuer eine Einheit, beste zuerst: [{date, weekday, time, why}] */
function suggestMoves(weekStart, unit, fromDate) {
  const today = isoToday(), days = weekDays(weekStart) || [], out = [];
  const has = (iso, test) => dayFor(iso).units.some(u => u !== unit && u.status !== "skipped" && test(u));
  days.forEach(d => {
    if (d.date < today || d.date === fromDate || isRestLikeDay(d) || isSickOn(d.date)) return;
    if (d.units.some(u => u.name === unit.name && u !== unit)) return;
    const active = d.units.filter(u => u !== unit && u.status !== "skipped");
    if (isHardUnit(unit) && active.some(isHardUnit)) return;
    if (unit.tag === "pflicht" && ["lauf", "rad"].includes(unit.type) && active.some(u => u.type === unit.type && u.tag === "pflicht")) return;
    let score = active.length;
    if (isLegStrength(unit)) {                                      // die Beine brauchen Abstand
      if ([-1, 1].some(n => has(isoAddDays(d.date, n), isLegStrength))) return;
      if ([-2, 2].some(n => has(isoAddDays(d.date, n), isLegStrength))) score += 6;
      if (has(isoAddDays(d.date, 1), isKeyRun)) score += 12;        // kein Beintag direkt vor dem langen Lauf oder den Intervallen
    }
    if (isKeyRun(unit) && has(isoAddDays(d.date, -1), isLegStrength)) score += 12;
    if (/Plyometrie/i.test(unit.name || "") && (has(isoAddDays(d.date, -1), isLegStrength) || active.some(u => /Bein-Ausdauer|Langer Lauf/i.test(u.name || "")))) score += 12;      // Spruenge nur mit frischen Beinen
    if (isHardUnit(unit) && [-1, 1].some(n => has(isoAddDays(d.date, n), isHardUnit))) score += 6;
    const slot = bestSlot(d, unit, { after: d.date === today ? nowMin() + 20 : 0 });
    if (!slot) return;
    const atGym = isGymUnit(unit) && /im Studio/.test(slot.why);
    if (atGym) score -= 10;
    score += Math.abs(daysBetweenIso(fromDate, d.date)) * 0.5;
    out.push({ date: d.date, weekday: d.weekday, time: minToHm(slot.min), why: slot.why, score });
  });
  return out.sort((a, b) => a.score - b.score || a.date.localeCompare(b.date)).slice(0, 3);
}
function daysBetweenIso(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000); }

/* ---------- verschieben ---------- */

/** Einheit auf ein anderes Datum derselben Woche legen; Status "erledigt" und Trainings-Protokoll wandern mit.
    time: "HH:MM", "" = ohne feste Zeit, nicht angegeben = passende Zeit suchen */
/** Verschiebungen und Uhrzeiten, die aelter als 8 Wochen (oder kaputt) sind, braucht niemand mehr */
function dropOldMoves(o) {
  const old = isoAddDays(isoToday(), -56);
  ["__moves", "__times"].forEach(part => Object.keys(o[part] || {}).forEach(k => {
    const d = k.split("|")[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < old) delete o[part][k];
  }));
}

function moveUnit({ weekStart, home, name, to, time }) {
  const days = weekDays(weekStart) || [];
  const isIt = (u) => u.name === name && u.homeWeekday === home && !u.isExtra;
  const from = days.find(d => d.units.some(isIt)), unit = from && from.units.find(isIt);
  if (!unit) { toast({ kind: "warn", title: "Nicht gefunden", text: `„${name}“ steht nicht mehr in dieser Woche.` }); return false; }
  const homeDate = isoAddDays(weekStart, WD_NAMES.indexOf(home)), target = to || from.date;
  const oldKeys = unitKeysFor(unit, from.units), newKey = target === homeDate ? name : `${name}@${home}`;
  const at = time !== undefined ? time : target === from.date ? unit.timeOverride || "" : target === homeDate ? "" : suggestTimeForDay(target, unit) || "";
  const label = target === from.date ? (at ? `Neue Uhrzeit: ${at}` : "Uhrzeit wieder wie geplant") : `Verschoben auf ${weekdayNameOf(target)}${at ? `, ${at} Uhr` : ""}`;
  return editOverrides({ title: label, text: unit.title || name }, o => {
    o.__moves = o.__moves || {};
    dropOldMoves(o);
    const mk = `${weekStart}|${home}|${name}`;
    if (target === homeDate) delete o.__moves[mk]; else o.__moves[mk] = target;
    if (target !== from.date) {
      ["units", "sessions"].forEach(part => {
        const src = (o[from.date] || {})[part] || {};
        const k = oldKeys.find(x => x in src);
        if (k === undefined) return;
        const val = src[k];
        delete src[k];
        if (part === "sessions" || val === "done") { const d = o[target] = o[target] || {}; (d[part] = d[part] || {})[newKey] = val; }
      });
      tidyDay(o, from.date);
    }
    o.__times = o.__times || {};
    oldKeys.forEach(k => delete o.__times[`${from.date}|${k}`]);
    delete o.__times[`${target}|${newKey}`];
    if (at) o.__times[`${target}|${newKey}`] = at;
  });
}

/** Blatt "Verschieben": gepruefte Vorschlaege, selbst waehlen, faellt aus */
function openMoveSheet(date, key) {
  const day = dayFor(date), unit = day.units.find(u => unitKey(u) === key);
  if (!unit || !canEdit()) return;
  const today = isoToday(), info = unitTimeInfo(unit), name = unit.title || unit.name;
  const isToday = date === today;
  const later = isToday ? bestSlot(day, { ...unit }, { after: Math.max(nowMin() + 20, (unitStartMin(unit) ?? 0) + 30) }) : null;
  const list = unit.isExtra ? [] : suggestMoves(day.weekStart, unit, date);
  const homeDate = unit.isExtra ? date : isoAddDays(day.weekStart, WD_NAMES.indexOf(unit.homeWeekday));
  const opt = (d, time, title, why) => `<button type="button" class="opt-row" data-to="${d}" data-time="${time}"><span class="opt-main"><b>${escapeHtml(title)}</b><small>${escapeHtml(why)}</small></span><span class="opt-time">${escapeHtml(time)}</span></button>`;
  const dayBtn = (d) => `<button type="button" class="day-chip ${d.date === date ? "is-on" : ""}" data-day="${d.date}" ${d.date < today ? "disabled" : ""}><b>${WEEKDAYS_SHORT[d.weekday]}</b><small>${fmtDateShort(d.date)}</small></button>`;
  openSheet({
    title: name,
    html: `
      ${later || list.length ? `<div class="sheet-label">Passt gut</div>
      <div class="opt-list">
        ${later ? opt(date, minToHm(later.min), "Heute später", later.why) : ""}
        ${list.map(s => opt(s.date, s.time, `${s.weekday}, ${fmtDateShort(s.date)}`, s.why)).join("")}
      </div>` : unit.isExtra ? "" : `<p class="sheet-text">An den anderen Tagen dieser Woche passt es nicht gut rein. Du kannst trotzdem selbst einen Tag wählen.</p>`}
      <div class="sheet-label">Selbst wählen</div>
      ${unit.isExtra ? "" : `<div class="day-chips">${day.days.map(dayBtn).join("")}</div>`}
      <div class="sheet-row"><label class="field-label" for="mv-time">Uhrzeit</label><input type="time" id="mv-time" class="text-input" value="${escapeHtml(info.time || "")}"><button type="button" class="btn-big is-primary" id="mv-save">Übernehmen</button></div>
      <div class="sheet-actions is-row">
        ${unit.movedFromWeekday ? `<button type="button" class="btn-big" id="mv-home">Zurück auf ${escapeHtml(unit.movedFromWeekday)}</button>` : ""}
        ${unit.isExtra ? `<button type="button" class="btn-big is-danger" id="mv-del">${icon("trash", 18)} Entfernen</button>`
          : unit.status === "skipped" ? unit.syncStatus === "skipped" ? "" : `<button type="button" class="btn-big" id="mv-open">Findet doch statt</button>`
          : `<button type="button" class="btn-big is-danger" id="mv-skip">Fällt diese Woche aus</button>`}
      </div>`,
    onMount(el, close) {
      let chosen = date;
      const time = el.querySelector("#mv-time");
      const act = (to, at) => {
        close();
        if (unit.isExtra) setExtraTime(date, unit, at); else moveUnit({ weekStart: day.weekStart, home: unit.homeWeekday, name: unit.name, to, time: at });
      };
      el.addEventListener("click", (e) => {
        const o = e.target.closest("[data-to]");
        if (o) { act(o.dataset.to, o.dataset.time); return; }
        const d = e.target.closest("[data-day]");
        if (!d) return;
        chosen = d.dataset.day;
        el.querySelectorAll("[data-day]").forEach(x => x.classList.toggle("is-on", x === d));
        const t = chosen === date ? info.time : chosen === homeDate && !unit.timeOverride ? null : suggestTimeForDay(chosen, unit);
        if (t) time.value = t;
      });
      el.querySelector("#mv-save").addEventListener("click", () => act(chosen, time.value || ""));
      const on = (id, fn) => { const b = el.querySelector(id); if (b) b.addEventListener("click", () => { close(); fn(); }); };
      on("#mv-home", () => moveUnit({ weekStart: day.weekStart, home: unit.homeWeekday, name: unit.name, to: homeDate, time: "" }));
      on("#mv-skip", () => setUnitOverride(date, key, "skipped", { key: "einheit", title: "Fällt aus", text: name }));
      on("#mv-open", () => setUnitOverride(date, key, "planned", { key: "einheit", title: "Steht wieder im Plan", text: name }));
      on("#mv-del", () => removeExtraUnit(date, unit));
    },
  });
}

/* Extra-Einheiten stehen als Liste je Tag in __extras (ohne eigenen Platz im Plan) */
function extraIndex(date, unit) {
  const hit = extraUnitsFor(date, currentLibrary(PRISTINE_DATA)).find(u => u.name === unit.name);
  return hit ? hit.extraNo : -1;                              // Platz in der gespeicherten Liste (auch wenn eine Uebungsliste davor fehlt)
}
function setExtraTime(date, unit, time) {
  const i = extraIndex(date, unit);
  editOverrides({ title: time ? `Neue Uhrzeit: ${time}` : "Ohne feste Uhrzeit", text: unit.title || unit.name }, o => {
    const list = (o.__extras || {})[date];
    if (list && list[i]) list[i] = { ...list[i], time: time || null };
    if (o.__times) delete o.__times[`${date}|${unit.name}`];
  });
}
function removeExtraUnit(date, unit) {
  const i = extraIndex(date, unit);
  editOverrides({ title: "Extra-Einheit entfernt", text: unit.title || unit.name }, o => {
    if (i >= 0 && (o.__extras || {})[date]) dropExtra(o, date, i, currentLibrary(PRISTINE_DATA));
  });
}

/* ---------- Tagesnotiz ---------- */

function noteFor(date) { return ((loadOverrides() || {})[date] || {}).note || ""; }
/** Wird bei jedem Tippen aufgerufen: sofort aufs Geraet, ohne die Seite neu zu zeichnen. */
function setNoteOverride(date, text) {
  if (!canEdit()) return;
  const o = loadOverrides();
  (o[date] = o[date] || {}).note = text;
  tidyDay(o, date);
  saveOverrides(o);
  if (APP_DATA && APP_DATA.today.date === date) APP_DATA.today.note = text;
}

/* ---------- Gewicht von Hand (die Waage meldet sich nicht zuverlaessig) ----------
   overrides.__plan.bodyWeights {"YYYY-MM-DD": kg}; der Sync uebernimmt es wie eine Messung. */

function manualWeights() { return planInputs().bodyWeights || {}; }
function manualWeightToday(dateStr) {
  const v = Number(manualWeights()[dateStr]);
  return Number.isFinite(v) && v > 0 ? v : null;
}
/** Neuestes bekanntes Gewicht: {kg, date|null, manual} (von Hand eingetragen oder von der Waage) */
function latestWeight(data) {
  const d = Object.keys(manualWeights()).filter(k => manualWeightToday(k) != null && k <= isoToday()).sort().pop();
  const body = (data && data.today && data.today.body) || {};
  if (d && !(body.weightKg && body.weightDate > d)) return { kg: manualWeightToday(d), date: d, manual: true };      // die Waage kann neuer sein
  return body.weightKg ? { kg: body.weightKg, date: body.weightDate || null, manual: false } : null;
}

function bodyWeightRowHtml(dateStr) {
  if (!canEdit() || CURRENT_ROLE !== "owner") return "";
  const cur = manualWeightToday(dateStr), last = latestWeight(PRISTINE_DATA);
  return `
    <form class="bw-row" id="bw-form" data-bw-date="${escapeHtml(dateStr)}">
      <label class="field-label" for="bw-input">Heute gewogen</label>
      <span class="bw-field"><input id="bw-input" class="text-input" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="${last ? fmtNum(last.kg) : "z. B. 80,5"}" value="${cur != null ? fmtNum(cur) : ""}"><span class="bw-unit">kg</span></span>
      <button class="btn-small" type="submit">${cur != null ? "Ändern" : "Eintragen"}</button>
    </form>`;
}

function saveBodyWeight(form) {
  const input = form.querySelector("#bw-input"), date = form.dataset.bwDate, raw = String(input.value).trim();
  if (!raw && manualWeightToday(date) != null) {
    fieldsDone(form);
    editOverrides({ title: "Gewicht gelöscht" }, o => { delete o.__plan.bodyWeights[date]; });
    return;
  }
  const kg = Math.round(parseFloat(raw.replace(",", ".")) * 10) / 10;
  if (!Number.isFinite(kg) || kg < 30 || kg > 250) {
    toast({ kind: "warn", title: "Gewicht prüfen", text: "Bitte eine Zahl in kg eingeben, z. B. 82,4." });
    return;
  }
  input.blur();
  fieldsDone(form);
  editOverrides({ title: `${fmtNum(kg)} kg eingetragen` }, o => {
    o.__plan = o.__plan || { version: 1 };
    (o.__plan.bodyWeights = o.__plan.bodyWeights || {})[date] = kg;
  });
}
document.addEventListener("submit", (e) => { if (e.target && e.target.id === "bw-form") { e.preventDefault(); saveBodyWeight(e.target); } });
