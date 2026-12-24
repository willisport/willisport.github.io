/* Tab Woche: Kopf zum Blaettern, eine Zeile Fortschritt, sieben kompakte Tage, darunter alles Seltene zugeklappt.
   Vergangene, aktuelle und kommende Wochen benutzen dieselbe Ansicht (weekDays aus js/day.js, Verschiebungen sind schon drin). */

const WOCHE_VIEW = { monday: null, allOpen: window.innerWidth >= 1180, allScroll: null };       // monday null = die laufende Woche

function currentMonday() { return APP_DATA && APP_DATA.week ? APP_DATA.week.startDate : isoMondayOf(isoToday()); }
function weekKeys() {
  const keys = Object.keys((PLAN_DATA && PLAN_DATA.weeks) || {}), now = currentMonday();
  return (keys.includes(now) ? keys : [...keys, now]).sort();
}
function shownMonday() { return WOCHE_VIEW.monday && weekKeys().includes(WOCHE_VIEW.monday) ? WOCHE_VIEW.monday : currentMonday(); }

/** Woche zeigen (jedes Datum darin geht). opts.day = diesen Tag aufklappen und hinscrollen */
function openWeek(iso, opts = {}) {
  const m = isoMondayOf(iso);
  if (!weekKeys().includes(m)) return false;
  WOCHE_VIEW.monday = m === currentMonday() ? null : m;
  if (ACTIVE_TAB !== "woche") { STALE_TABS.add("woche"); openTab("woche"); } else renderTab("woche");
  const el = opts.day && document.getElementById("wk-" + opts.day);
  if (el) { el.open = true; el.scrollIntoView({ block: "nearest" }); } else if (opts.top) window.scrollTo({ top: 0 });
  return true;
}

/* ---------- Texte ---------- */

/** "04.–10. Januar", ueber den Monat hinaus "28.12.–03.01." */
function weekRangeText(monday) {
  const end = isoAddDays(monday, 6), a = monday.split("-"), b = end.split("-");
  return a[1] === b[1] ? `${a[2]}.–${b[2]}. ${MONTH_NAMES[+b[1] - 1]}` : `${fmtDateShort(monday)}–${fmtDateShort(end)}`;
}

/** Kurze Stundenangabe: 190 -> "3 h 10", 45 -> "45 min" */
function hoursText(min) {
  const t = Math.round(min), h = Math.floor(t / 60), m = t % 60;
  return h ? `${h} h${m ? " " + String(m).padStart(2, "0") : ""}` : `${m} min`;
}

/** Uhrzeit-Spanne ohne unnoetige Nullen: 15:00–21:30 -> "15–21:30" */
function spanText(start, end) {
  const s = (hm) => hm.replace(/^0(\d)/, "$1").replace(/:00$/, "");
  return end ? `${s(start)}–${s(end)} Uhr` : `${s(start)} Uhr`;
}

/** Trainingsphase in einfachem Deutsch, aus dem Text des Planers */
function phaseText(monday) {
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday];
  const label = String((wk && wk.meta && wk.meta.label) || (APP_DATA && APP_DATA.week.startDate === monday && APP_DATA.week.label) || "");
  const sickDays = WD_NAMES.filter((_, i) => isSickOn(isoAddDays(monday, i))).length;
  if (monday === currentMonday() ? openSickness() : sickDays >= 4) return "Krank – Pause";      // laufende Woche: gesund gemeldet = es zaehlt wieder der Plan
  let m = /^Woche (\d+) von (\d+) · Aufbau/.exec(label);
  if (m) return `Aufbau, Woche ${m[1]} von ${m[2]}`;
  m = /^Taper \(noch (\d+) Wo/.exec(label);
  if (m) return `Wettkampf in ${m[1]} ${m[1] === "1" ? "Woche" : "Wochen"}`;
  if (/^Recovery/i.test(label)) return "Leichte Woche";
  if (/^Wettkampfwoche/.test(label)) return "Wettkampfwoche";
  return label.replace(/ · /g, ", ");
}

/** Ab welchem Tag ist kein Dienstplan mehr da? (letzter bekannter Tag oder null) */
function rosterEnd() {
  const p = planInputs();
  return p.rosterUntil || Object.keys(p.shifts || {}).sort().pop() || null;
}
function isRosterOpen(iso, meta) {
  if (iso <= isoToday()) return false;
  const end = rosterEnd();
  return end ? iso > end : !!meta && meta.scheduleKnown === false;
}

/* ---------- Kopf ---------- */

function weekHeadHtml(monday, keys) {
  const i = keys.indexOf(monday), now = currentMonday();
  const btn = (id, m, ic, label) => `<button type="button" class="icon-btn wk-arrow" id="${id}" ${m ? `data-week="${m}"` : "disabled"} aria-label="${label}">${icon(ic, 26)}</button>`;
  return `
    <div class="wk-head" id="wk-head" data-anchor="wk-head">
      ${btn("wp-prev", keys[i - 1], "back", "Woche davor")}
      <div class="wk-title">
        <h2 class="page-title">KW ${isoWeekNumber(monday)} · <span>${escapeHtml(weekRangeText(monday))}</span></h2>
        <div class="wk-sub"><span class="wk-phase">${escapeHtml(phaseText(monday))}</span>${monday === now ? "" : `<button type="button" class="wk-now" data-week="${now}">${icon("undo", 15)}Diese Woche</button>`}</div>
      </div>
      ${btn("wp-next", keys[i + 1], "chevron", "Woche danach")}
    </div>`;
}

function weekNotesHtml(monday, days) {
  const out = [], wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday], today = isoToday();
  const maybe = days.some(d => isAssumedHealthy(d.date) && d.units.some(u => !isMorningUnit(u)));
  if (maybe) out.push(["sick", `Vorläufig: Das Training gilt nur, wenn du bis dahin gesund bist.`]);
  const open = days.filter(d => isRosterOpen(d.date, wk && wk.meta));
  if (open.length) out.push(["clipboard", open.length === days.length ? "Dienstplan fehlt noch. Tage und Uhrzeiten können sich ändern." : `Dienstplan fehlt noch ab ${WEEKDAYS_SHORT[open[0].weekday]} ${fmtDateShort(open[0].date)}`]);
  const m = String((wk && wk.note) || "").split(" · ").map(b => /^(keine Zeit für|im Wiedereinstieg noch nicht eingeplant): (.+)$/i.exec(b)).find(Boolean);
  if (m && days[6].date >= today) out.push(["info", /^im Wiedereinstieg/i.test(m[1]) ? `Kommt im Wiedereinstieg erst später: ${m[2]}` : `Passt nicht mehr rein: ${m[2]}`]);
  return out.map(([ic, t]) => `<p class="wk-note">${icon(ic, 18)}<span>${escapeHtml(t)}</span></p>`).join("");
}

/* ---------- eine Zeile Fortschritt, Einzelheiten auf Tipp ---------- */

function weekProgressHtml(monday, days) {
  const st = weekStats(days), past = monday < currentMonday(), future = monday > currentMonday();
  const list = HOUR_GROUPS.filter(g => st.byGroup[g.key]);
  const paused = monday === currentMonday() && openSickness() && !st.done && !days.some(d => isAssumedHealthy(d.date) && d.units.some(u => !isMorningUnit(u)));      // krank und nur noch Mobility uebrig
  const line = !st.plan || paused ? (st.sickDays ? "Kein Training" : days.every(d => d.missing) ? "Der Plan fehlt noch" : "Nichts geplant")
    : future ? `<b>${hoursText(st.plan)}</b> geplant` : `<b>${hoursText(st.done)}</b> von ${hoursText(st.plan)}`;
  const side = future || !st.plan ? "" : past ? `${Math.round(st.done / st.plan * 100)} %` : "";
  const bar = st.plan && !paused ? `<div class="wk-bar" aria-hidden="true">${list.filter(g => st.byGroup[g.key].plan).map(g => {
    const p = st.byGroup[g.key];
    return `<span style="flex:${p.plan} 1 0; --gc:${g.color}"><i style="width:${(future ? 100 : p.done / p.plan * 100).toFixed(1)}%"></i></span>`;
  }).join("")}</div>` : "";
  return `
    <details class="card wk-fold wk-progress" data-dkey="woche-zahlen" id="wk-progress">
      <summary><div class="wk-pline"><span class="wk-ptext">${line}</span><span class="card-note">${side}</span>${icon("down", 18)}</div>${bar}</summary>
      ${weekNumbersHtml(monday, days, st, list, { past, future })}
    </details>`;
}

/** Zahlen der Woche: jede nur einmal. Ist-Werte kommen von Garmin (laufende Woche: week.actuals, frueher: performance.weeks). */
function weekNumbersHtml(monday, days, st, groups, { past, future }) {
  const cur = monday === currentMonday(), w = APP_DATA.week, wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday];
  const targets = (cur ? w.targets : wk && wk.meta && wk.meta.targets) || {};
  const perf = ((APP_DATA.performance && APP_DATA.performance.weeks) || []).find(x => x.monday === monday);
  const is = cur ? w.actuals : past ? perf : null;
  const rows = groups.map(g => {
    const p = st.byGroup[g.key];
    return `<li style="--gc:${g.color}"><i></i><span>${g.key}</span><b>${future ? hoursText(p.plan) : `${hoursText(p.done)}<small> von ${hoursText(p.plan)}</small>`}</b></li>`;
  }).join("");
  const kmRow = (name, type, value, target) => {
    const has = !future && !isEmpty(value);
    if (!(target > 0) && !(value > 0)) return "";
    const pct = target > 0 && has ? clamp(value / target * 100, 0, 100) : 0;
    return `<div class="wk-km" style="--gc:var(--c-${type})"><span>${name}</span><b>${has ? `${fmtNum(value)}${target > 0 ? `<small> von ${fmtNum(target, 0)} km</small>` : "<small> km</small>"}` : `${fmtNum(target, 0)}<small> km</small>`}</b>${has && target > 0 ? `<div class="wk-km-bar"><i style="width:${pct.toFixed(0)}%"></i></div>` : ""}</div>`;
  };
  const facts = [];
  if (cur && !isEmpty(is.zone2SharePct) && is.timeMin > 0) facts.push(["Mit ruhigem Puls (Zone 2)", `${fmtNum(is.zone2SharePct, 0)} %<small> · Ziel ${fmtNum(targets.zone2SharePct, 0)} %</small>`]);
  else if (!past && targets.zone2SharePct) facts.push(["Mit ruhigem Puls (Zone 2)", `<small>Ziel </small>${fmtNum(targets.zone2SharePct, 0)} %`]);
  if (cur && !isEmpty(is.loadVsAvgPct) && is.timeMin > 0) facts.push(["Belastung zu deinem Schnitt", is.loadVsAvgPct === 0 ? "gleich" : `${fmtNum(Math.abs(is.loadVsAvgPct), 0)} % ${is.loadVsAvgPct > 0 ? "mehr" : "weniger"}`]);
  if (is && is.elevationGainM > 0) facts.push(["Höhenmeter", `${fmtNum(is.elevationGainM, 0)} m`]);
  const stepDays = days.filter(d => d.steps != null), full = stepDays.filter(d => d.date < isoToday()), forAvg = full.length ? full : stepDays;       // der heutige Tag ist noch nicht zu Ende
  const avg = forAvg.length ? forAvg.reduce((s, d) => s + d.steps, 0) / forAvg.length : past && perf ? perf.avgSteps : null;
  if (avg) facts.push(["Schritte am Tag", `${fmtNum(avg, 0)}`]);
  if (st.sickDays && !future) facts.push(["Krank", `${st.sickDays} ${st.sickDays === 1 ? "Tag" : "Tage"}`]);
  const trend = cur && is.loadTrendNote ? `<p class="wk-trend ${is.loadTrendNote.level === "high" ? "is-high" : ""}">${escapeHtml(is.loadTrendNote.text)}</p>` : "";
  const max = Math.max(1, ...stepDays.map(d => d.steps));
  const steps = stepDays.length > 1 ? `<div class="wk-steps" role="img" aria-label="Schritte je Tag">${days.map(d => `<div><b>${d.steps != null ? fmtNum(d.steps / 1000) : ""}</b><span><i class="${d.stepGoal && d.steps >= d.stepGoal ? "is-goal" : ""}" style="height:${d.steps ? clamp(d.steps / max * 100, 4, 100).toFixed(0) : 0}%"></i></span><small>${WEEKDAYS_SHORT[d.weekday]}</small></div>`).join("")}</div>` : "";
  return `
    <div class="wk-numbers">
      ${rows ? `<ul class="wk-types">${rows}</ul>` : ""}
      ${kmRow("Laufen", "lauf", is && is.runVolumeKm, weekRunKm(days, targets))}
      ${kmRow("Radfahren", "rad", is && is.bikeVolumeKm, targets.bikeVolumeKm)}
      ${facts.length ? `<dl class="wk-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""}
      ${trend}${steps ? `<div class="card-note wk-steps-label">Schritte in Tausend</div>${steps}` : ""}
    </div>`;
}

/* ---------- sieben Tage ---------- */

const AXIS_FROM = 5 * 60, AXIS_TO = 24 * 60;
const axisPct = (min) => clamp((min - AXIS_FROM) / (AXIS_TO - AXIS_FROM) * 100, 0, 100);

/** Kleiner Balken von 5 bis 24 Uhr: Schicht/Termin als Block, Einheiten als farbige Stuecke */
function dayAxisHtml(day) {
  const seg = (cls, a, b, type = "") => `<i class="${cls}${type ? " t-" + escapeHtml(type) : ""}" style="left:${axisPct(a).toFixed(1)}%; width:${Math.max(4, axisPct(b) - axisPct(a)).toFixed(1)}%"></i>`;
  const ev = day.agenda.filter(it => it.start && EVENT_KINDS.includes(it.kind)).map(it => seg("is-event", hmToMin(it.start), it.end ? hmToMin(it.end) : hmToMin(it.start) + 60));
  const un = dayIconUnits(day).filter(u => unitStartMin(u) != null).map(u => seg("is-unit", unitStartMin(u), unitStartMin(u) + (Number(u.plannedDurationMin) || 15), u.type));
  return ev.length + un.length ? `<span class="wk-axis" aria-hidden="true">${ev.join("")}${un.join("")}</span>` : "";
}
const EVENT_KINDS = ["arbeit", "schule", "termin"];

/** Einheiten, die in der Zeile als Symbol stehen (die taegliche Mobility nicht, an kranken Tagen nur Erledigtes) */
function dayIconUnits(day) {
  return sortUnitsByTime(day.units.filter(u => !isMorningUnit(u) && (!day.sick || u.status === "done")));
}

function dayWhatHtml(day, open) {
  const items = day.agenda.filter(it => EVENT_KINDS.includes(it.kind)), first = items[0];
  if (day.sick) return `<span class="wk-what is-sick">${icon("sick", 16)}<span>${dayIconUnits(day).length ? "Krank" : "Krank – Pause"}</span></span>`;
  if (first) {
    const time = first.start ? spanText(first.start, first.end) : "";
    const text = first.kind === "arbeit" && time ? time : `${eventTitle(first)}${time ? ` ${time.replace(/–.*$/, "")}${/ Uhr$/.test(time) ? "" : " Uhr"}` : ""}`;
    return `<span class="wk-what">${icon(EVENT_ICON[first.kind] || "calendar", 16)}<span class="wk-ev">${escapeHtml(text)}</span>${items.length > 1 ? `<em>+${items.length - 1}</em>` : ""}</span>`;
  }
  if (open) return '<span class="wk-what is-dim"><span>Dienst offen</span></span>';
  const holiday = day.agenda.find(it => it.kind === "urlaub");
  return `<span class="wk-what is-dim"><span>${holiday ? "Urlaub" : "frei"}</span></span>`;
}

function dayRowHtml(d, meta) {
  const day = dayFor(d.date), today = isoToday(), isToday = d.date === today, units = dayIconUnits(day);
  const chips = units.map(u => {
    const st = u.status || "planned", mark = st === "done" ? icon("check", 10) : "";
    return `<span class="wk-u t-${escapeHtml(u.type || "x")} is-${st} ${u.tag === "pflicht" ? "" : "is-opt"}" role="img" aria-label="${escapeHtml(unitTitle(u))}, ${STATUS_TEXT[st]}">${unitIcon(u, 17)}${mark ? `<b>${mark}</b>` : ""}</span>`;
  }).join("");
  const maybe = day.maybe && units.length;
  const boots = recoveryForDay(day.units), train = units.some(u => u.status !== "skipped");
  const list = dayTimelineHtml(day);
  return `
    <details class="wk-day ${isToday ? "is-today" : ""} ${d.date < today ? "is-past" : ""} ${maybe ? "is-maybe" : ""}" id="wk-${d.date}" data-anchor="wk-${d.date}" data-dkey="wk-${d.date}${isToday ? "-heute" : ""}" ${isToday ? "open" : ""}>
      <summary>
        <span class="wk-date"><b>${WEEKDAYS_SHORT[d.weekday]}</b><small>${d.date.slice(8)}.</small></span>
        <span class="wk-mid">${dayWhatHtml(day, isRosterOpen(d.date, meta))}${dayAxisHtml(day)}</span>
        <span class="wk-units">${chips || (day.sick ? "" : `<span class="wk-rest" role="img" aria-label="Ruhetag">${icon("rest", 18)}</span>`)}</span>
        <span class="wk-chev">${icon("down", 16)}</span>
      </summary>
      <div class="wk-body">
        ${maybe ? '<p class="maybe-note">Vorläufig: nur, wenn du bis dahin gesund bist.</p>' : ""}
        ${list || `<p class="card-note">${day.known ? "Frei, kein Training und kein Termin." : "Der Plan für diesen Tag fehlt noch."}</p>`}
        ${day.fallbackNote ? `<p class="card-note">${escapeHtml(day.fallbackNote)}</p>` : ""}
        ${train && !day.sick && d.date >= today ? `<p class="wk-boots"><i class="rec-dot rec-${boots.color}"></i>Abends Boots: <b>${boots.name}, Stufe ${boots.level}</b> · ${boots.min}</p>` : ""}
      </div>
    </details>`;
}

/* ---------- zugeklappt: Saison, alle Wochen ---------- */

function foldCardHtml(key, title, note, body, open = false) {
  return `<details class="card wk-fold" data-dkey="${key}" data-anchor="${key}" ${open ? "open" : ""}><summary><div class="wk-pline"><span class="card-title">${title}</span><span class="card-note">${note}</span>${icon("down", 18)}</div></summary>${body}</details>`;
}

function seasonFoldHtml() {
  const card = seasonCardHtml();
  if (!card) return "";
  const race = seasonMilestones().pop();
  return foldCardHtml("woche-saison", `Saison bis ${escapeHtml(race.label)}`, inDaysText(race.date), card, window.innerWidth >= 1180);
}

/** Balken je Woche, antippen springt hin. Gerechnet wird erst, wenn der Bereich offen ist. */
function allWeeksHtml(shown) {
  const keys = weekKeys(), now = currentMonday(), wks = (PLAN_DATA && PLAN_DATA.weeks) || {};
  const list = keys.map(m => ({ m, st: weekStats(weekDays(m) || []), meta: (wks[m] || {}).meta || {} }));
  const max = Math.max(60, ...list.map(x => x.st.plan));
  let month = "";
  return `
    <div class="wk-all" id="wk-all" tabindex="-1">${list.map(({ m, st, meta }) => {
      const mon = MONTH_NAMES[+m.slice(5, 7) - 1].slice(0, 3), head = mon !== month ? (month = mon) : "";
      const flag = /^Wettkampfwoche/.test(meta.label || "");
      const segs = HOUR_GROUPS.filter(g => (st.byGroup[g.key] || {}).plan).map(g => `<i style="height:${(st.byGroup[g.key].plan / max * 100).toFixed(1)}%; --gc:${g.color}"></i>`).join("");
      return `<button type="button" class="wk-col ${m === shown ? "is-on" : ""} ${m === now ? "is-now" : ""} ${m < now ? "is-past" : ""}" data-week="${m}" data-top="1" aria-label="KW ${isoWeekNumber(m)}, ${escapeHtml(weekRangeText(m))}, ${hoursText(st.plan)}, ${escapeHtml(phaseText(m))}">
        <span class="wk-col-h">${flag ? icon("flag", 14) : st.plan ? fmtNum(st.plan / 60, 0) : ""}</span><span class="wk-col-bar">${segs}</span><span class="wk-col-kw">${isoWeekNumber(m)}</span><small>${head}</small></button>`;
    }).join("")}</div>
    <div class="wk-legend">${HOUR_GROUPS.filter(g => list.some(x => (x.st.byGroup[g.key] || {}).plan)).map(g => `<span style="--gc:${g.color}"><i></i>${g.key}</span>`).join("")}</div>`;
}
function allWeeksFoldHtml(shown) {
  const keys = weekKeys();
  if (keys.length < 3) return "";
  const last = MONTH_NAMES[+keys[keys.length - 1].slice(5, 7) - 1];
  return foldCardHtml("woche-alle", `Alle Wochen bis ${last}`, "", `<div id="wk-all-body">${WOCHE_VIEW.allOpen ? allWeeksHtml(shown) : ""}</div>`, WOCHE_VIEW.allOpen);
}
function placeAllWeeks(center) {
  const box = document.getElementById("wk-all");
  if (!box) return;
  const on = box.querySelector(".is-on");
  if (!center && WOCHE_VIEW.allScroll != null) box.scrollLeft = WOCHE_VIEW.allScroll;
  else if (on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  box.addEventListener("scroll", () => { WOCHE_VIEW.allScroll = box.scrollLeft; }, { passive: true });
}
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d || !d.dataset || d.dataset.dkey !== "woche-alle") return;
  WOCHE_VIEW.allOpen = d.open;
  const body = document.getElementById("wk-all-body");
  if (d.open && body && !body.children.length) { body.innerHTML = allWeeksHtml(shownMonday()); placeAllWeeks(true); }
}, true);

/* ---------- Zeichnen ---------- */

function renderWoche() {
  const keys = weekKeys(), monday = shownMonday(), days = weekDays(monday) || [];
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday];
  document.getElementById("tab-woche").innerHTML = `
    ${weekHeadHtml(monday, keys)}
    ${widgetCols("woche", "wk-cols", [
      ["progress", "Fortschritt der Woche", weekProgressHtml(monday, days) + weekNotesHtml(monday, days)],
      ["days", "Die sieben Tage", `<section class="card wk-days" id="wk-days">${days.map(d => dayRowHtml(d, wk && wk.meta)).join("")}</section>`],
    ], [["km", "Laufkilometer ändern", weekRunControlHtml(monday)], ["season", "Saison", seasonFoldHtml()], ["all", "Alle Wochen", allWeeksFoldHtml(monday)]])}`;
  if (WOCHE_VIEW.allOpen) placeAllWeeks(false);
}

/* ---------- Blaettern: Pfeile, Balken, Wischen ---------- */

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-week]");
  if (!b || b.disabled) return;
  if (!b.dataset.top) { openWeek(b.dataset.week); return; }
  openWeek(b.dataset.week, { top: true });
});

let WK_TOUCH = null;
document.addEventListener("touchstart", (e) => {
  const t = e.touches[0], ok = e.touches.length === 1 && ACTIVE_TAB === "woche" && e.target.closest && e.target.closest("#wk-head, #wk-days, #wk-progress > summary");
  WK_TOUCH = ok && t.clientX > 28 && t.clientX < innerWidth - 28 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;      // der Bildschirmrand gehoert dem Handy ("zurueck")
}, { passive: true });
document.addEventListener("touchend", (e) => {
  const s = WK_TOUCH, t = e.changedTouches[0];
  WK_TOUCH = null;
  if (!s || !t) return;
  const dx = t.clientX - s.x, dy = t.clientY - s.y;
  if (Math.abs(dx) < 80 || Math.abs(dy) > 40 || Math.abs(dx) < 3 * Math.abs(dy) || Date.now() - s.at > 600) return;
  const btn = document.getElementById(dx < 0 ? "wp-next" : "wp-prev");
  if (btn && !btn.disabled) btn.click();
}, { passive: true });
