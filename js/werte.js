/* Tabs Performance und Verlauf: ein Bild je Frage, alles Seltene zugeklappt. Diagramme: chartHtml (js/charts-fx.js). */

const perfWeeks = (data) => ((data.performance && data.performance.weeks) || []).filter(w => w && w.monday);
/** "Di 05.01." */
const dayShort = (iso) => `${WEEKDAYS_SHORT[weekdayNameOf(iso)]} ${fmtDateShort(iso)}`;
const kmText = (km) => `${fmtNum(km, km >= 20 ? 0 : 1)} km`;

/* ---------- Auf Kurs fuer den Wettkampf? ---------- */

/** Laengster Lauf einer vergangenen Woche: vom Sync, sonst aus den letzten Einheiten (nur wenn die Liste die Woche ganz abdeckt; Gehen zaehlt nicht). */
function longestRunDone(data, monday, perf) {
  if (perf && Number(perf.longestRunKm) > 0) return perf.longestRunKm;
  const log = (data.history && data.history.log) || [], end = isoAddDays(monday, 6);
  if (!log.length || (log[log.length - 1].date >= monday && log.length >= 20)) return null;
  const runs = log.filter(l => l.type === "lauf" && l.date >= monday && l.date <= end && l.distanceKm > 0 && l.durationMin / l.distanceKm < 11);
  return runs.length ? Math.max(...runs.map(l => l.distanceKm)) : null;
}

/** Wochen bis zum Wettkampf: [{monday, ran, plan, long, race, sick}] */
function courseWeeks(data, race) {
  const perf = perfWeeks(data), cur = isoMondayOf(isoToday()), keys = Object.keys((PLAN_DATA && PLAN_DATA.weeks) || {}).sort();
  const first = perf.length ? perf[0].monday : cur, last = race ? isoMondayOf(race.date) : keys.filter(k => k <= isoAddDays(cur, 26 * 7)).pop() || cur;
  const out = [];
  for (let m = first; m <= last && out.length < 80; m = isoAddDays(m, 7)) {
    const p = perf.find(w => w.monday === m), past = m < cur, days = past ? [] : weekDays(m) || [], wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[m];
    const isRace = !!race && m === last, runs = days.flatMap(d => d.units.filter(u => u.type === "lauf" && u.status !== "skipped" && !/Wettkampf/i.test(u.name || "")));
    const week = m === cur && data.week.startDate === m ? data.week : null;
    const plan = past ? (p ? p.plannedRunKm : null) : weekRunKm(days, (week ? week.targets : wk && wk.meta && wk.meta.targets) || {});
    out.push({
      monday: m, past, cur: m === cur, race: isRace, plan: isRace ? null : plan,
      ran: week ? week.actuals.runVolumeKm : p ? p.runVolumeKm : null,
      long: past || (m === cur && !runs.length) ? longestRunDone(data, m, p) : runs.reduce((a, u) => Math.max(a, unitKm(u) || 0), 0) || null,
      sick: WD_NAMES.filter((_, i) => isSickOn(isoAddDays(m, i))).length,
    });
  }
  return out;
}

/** Antwort in einem Satz: {tone, head, text} */
function courseAnswer(weeks, race) {
  const today = isoToday(), n = race ? Math.floor(daysBetweenIso(today, race.date) / 7) : 0;
  const left = race ? `Bis ${race.label} ${n === 1 ? "ist es noch 1 Woche" : n < 1 ? "sind es nur noch Tage" : `sind es noch ${n} Wochen`}.` : "";
  if (openSickness()) return { tone: "info", head: "Pause", text: `Werde erst gesund. ${left}` };
  const done = weeks.filter(w => w.past && w.ran != null && w.plan > 0 && w.sick < 4 && w.monday >= isoAddDays(today, -42)).slice(-4), next = weeks.find(w => w.cur) || {};
  const peak = weeks.filter(w => !w.past && !w.race && w.plan > 0).sort((a, b) => b.plan - a.plan)[0];
  if (done.length < 2 || done.reduce((s, w) => s + w.plan, 0) < 20) {                      // zu wenig fuer ein Urteil
    if (!(next.plan > 0)) return { tone: "info", head: "Noch offen", text: left };
    const rise = peak && !peak.cur && peak.plan > next.plan ? ` Bis ${MONTH_NAMES[+peak.monday.slice(5, 7) - 1]} werden es Schritt für Schritt etwa ${fmtNum(peak.plan, 0)} km.` : "";
    return { tone: "info", head: "Noch offen", text: `${next.ran > 0 ? `Diese Woche bist du ${kmText(next.ran).replace(" km", "")} von ${kmText(next.plan)} gelaufen.` : `Diese Woche stehen ${kmText(next.plan)} an.`}${rise}` };
  }
  const ran = done.reduce((s, w) => s + (w.ran || 0), 0), plan = done.reduce((s, w) => s + w.plan, 0), q = ran / plan;
  const fact = `In den letzten ${done.length} Trainingswochen bist du ${fmtNum(ran, 0)} von ${fmtNum(plan, 0)} geplanten Kilometern gelaufen.`;
  if (q >= 0.85) return { tone: "ok", head: "Ja", text: fact };
  return { tone: "watch", head: q >= 0.6 ? "Fast" : "Gerade nicht", text: `${fact} Nichts nachholen, einfach nach Plan weiter.` };
}

function courseRace(all = seasonMilestones()) {
  const last = all[all.length - 1], today = isoToday();
  return last && last.big && last.date >= today && daysBetweenIso(today, last.date) < 540 ? last : null;
}
const courseTitle = (race) => (race ? `Auf Kurs für ${race.label}?` : "Laufkilometer je Woche");      // Karte und Kachel beim Anpassen heissen gleich

function courseCardHtml(data) {
  const all = seasonMilestones(), today = isoToday(), race = courseRace(all);      // aus derselben Liste: unten steht m === race
  const weeks = courseWeeks(data, race);
  if (!weeks.some(w => w.ran > 0 || w.plan > 0)) return `<section class="card" id="perf-course"><div class="card-head"><span class="card-title">Laufkilometer</span></div><p class="card-note">Noch keine Daten.</p></section>`;
  const first = weeks[0].monday, end = isoAddDays(weeks[weeks.length - 1].monday, 6), a = courseAnswer(weeks, race);
  const at = (iso) => daysBetweenIso(first, iso) / 7;
  const marks = race ? all.filter(m => m.date >= first && m.date <= end && /Simulation|Last Light|Taper/i.test(m.label) || m === race) : [];
  let month = "";
  const x = weeks.map(w => {
    const mon = MONTH_NAMES[+w.monday.slice(5, 7) - 1].slice(0, 3), tick = mon !== month ? (month = mon) : "";
    return { tick, name: w.cur ? "Diese Woche" : `Woche ab ${fmtDateShort(w.monday)}` };
  });
  const read = (i) => {
    const w = weeks[i];
    if (w.race) return `${x[i].name}: ${race.label}`;
    const km = w.past || w.cur ? `${kmText(w.ran || 0)} gelaufen${w.plan > 0 ? `, ${kmText(w.plan)} geplant` : ""}` : w.plan > 0 ? `${kmText(w.plan)} geplant` : "kein Lauf geplant";
    return `${x[i].name}: ${km}${w.long ? ` · längster ${kmText(w.long)}` : ""}${w.sick >= 4 ? ` · ${w.sick} Tage krank` : ""}`;
  };
  return `
    <section class="card" id="perf-course">
      <div class="card-head"><h2 class="card-title">${escapeHtml(courseTitle(race))}</h2></div>
      <p class="wv-answer"><b class="is-${a.tone}">${escapeHtml(a.head)}</b> ${escapeHtml(a.text)}</p>
      ${chartHtml({
        label: "Laufkilometer je Woche", h: 210, x, now: at(today), read, start: read(Math.max(0, weeks.findIndex(w => w.cur))),
        marks: marks.map(m => ({ at: at(m.date) })), tickFmt: v => `${fmtNum(v, 0)}`,
        series: [
          { kind: "bar", name: "geplant", soft: true, color: "var(--c-lauf)", values: weeks.map(w => w.plan) },
          { kind: "bar", name: "gelaufen", color: "var(--c-lauf)", values: weeks.map(w => (w.past || w.cur ? w.ran : null)) },
          { kind: "dot", name: "längster Lauf", color: "var(--text)", values: weeks.map(w => (w.race ? null : w.long)) },
        ],
      })}
      ${marks.length ? `<ol class="wv-marks">${marks.map((m, i) => `<li><b>${i + 1}</b><span>${escapeHtml(m.label)}</span><small>${fmtDateShort(m.date)}</small></li>`).join("")}</ol>` : ""}
    </section>`;
}

/* ---------- Tempo bei gleichem Puls ---------- */

const PACE_MIN_RUNS = 4, PACE_JUDGE_RUNS = 6;      // Bild ab 4 Laeufen, ein Urteil erst ab 6 (drei gegen drei), sonst entscheidet ein einziger Lauf

/** Passende Laeufe: ab 3 km, echtes Laufen (4:30 bis 8:30 min/km), ruhiger Puls. Was nicht belegt ist, zaehlt nicht. */
function steadyRuns(data) {
  const p = data.profile || {}, lo = (p.zone2HrLow || 130) - 5, hi = (p.zone2HrHigh || 140) + 8, log = ((data.history || {}).log || []).filter(l => l.type === "lauf" && l.distanceKm > 0);
  return ((data.performance || {}).runPace || []).map(r => {
    const l = log.find(e => e.date === r.date && Math.abs(e.durationMin * 60 / e.distanceKm - r.paceSecPerKm) < 45);
    const hr = r.avgHr || (l && Number((/(\d+) bpm/.exec(l.note || "") || [])[1])) || null;
    return { date: r.date, pace: r.paceSecPerKm, km: r.distanceKm ?? (l ? l.distanceKm : null), hr };
  }).filter(r => r.km >= 3 && r.pace >= 270 && r.pace <= 510 && (r.hr == null || (r.hr >= lo && r.hr <= hi)));
}

function paceCardHtml(data) {
  const runs = steadyRuns(data), hi = ((data.profile || {}).zone2HrHigh || 140) + 8;
  const head = `<div class="card-head"><h2 class="card-title">Tempo bei gleichem Puls</h2></div>`;
  if (runs.length < PACE_MIN_RUNS) {
    return `<section class="card" id="perf-pace">${head}<p class="card-note wv-text">Dafür fehlen noch Läufe: ${runs.length} von ${PACE_MIN_RUNS}. Es zählen lockere Läufe ab 3 km mit Puls bis ${hi}.</p></section>`;
  }
  const half = Math.floor(runs.length / 2), avg = (l) => l.reduce((s, r) => s + r.pace, 0) / l.length, diff = Math.round(avg(runs.slice(0, half)) - avg(runs.slice(-half)));
  const text = runs.length < PACE_JUDGE_RUNS ? `Erst ${runs.length} passende Läufe. Ab ${PACE_JUDGE_RUNS} steht hier, ob du schneller wirst.` : Math.abs(diff) < 8 ? "Etwa gleich geblieben." : diff > 0 ? `Du läufst etwa ${diff} Sekunden pro Kilometer schneller als in den ersten Läufen hier.` : `Gerade etwa ${-diff} Sekunden pro Kilometer langsamer als in den ersten Läufen hier.`;
  return `
    <section class="card" id="perf-pace">
      ${head}
      <p class="wv-answer">${text}</p>
      ${chartHtml({
        label: "Tempo lockerer Läufe", h: 170, invert: true, tickSteps: [5, 10, 15, 30, 60, 120], fmt: v => `${fmtPace(v)} min pro km`, tickFmt: fmtPace,
        x: runs.map(r => ({ tick: fmtDateShort(r.date), name: dayShort(r.date) })), pos: runs.map(r => daysBetweenIso(runs[0].date, r.date)),
        read: i => `${dayShort(runs[i].date)}: ${fmtPace(runs[i].pace)} min pro km · ${kmText(runs[i].km)}${runs[i].hr ? ` · Puls ${runs[i].hr}` : ""}`,
        series: [{ kind: "line", name: "Tempo", color: "var(--c-lauf)", values: runs.map(r => r.pace) }],
      })}
      <p class="card-note">Lockere Läufe ab 3 km, Puls bis ${hi}. Weiter oben = schneller.</p>
    </section>`;
}

/* ---------- Deine Werte ---------- */

function vo2Trend(weeks) {
  const v = weeks.map(w => w.vo2max).filter(x => !isEmpty(x));
  if (v.length < 2) return "";
  const d = Math.round((v[v.length - 1] - v[0]) * 10) / 10;
  return Math.abs(d) < 0.5 ? "stabil" : `${d > 0 ? "+" : "−"}${fmtNum(Math.abs(d))} in ${v.length - 1} Wochen`;
}

function perfValuesHtml(data) {
  const pred = (data.performance || {}).racePredictions || {}, weeks = perfWeeks(data), vo2 = data.today.body && data.today.body.vo2max, ftp = ftpNow(data), w = latestWeight(data);
  const stat = (value, unit, label, sub) => (value === "–" ? "" : `<div class="stat"><span class="stat-value">${value}${unit ? `<span class="unit">${unit}</span>` : ""}</span><span class="stat-label">${label}</span>${sub ? `<small>${sub}</small>` : ""}</div>`);
  const stats = [
    stat(fmtVal(vo2), "", "VO₂max", vo2Trend(weeks)),
    stat(ftp ? fmtNum(ftp, 0) : "–", "W", "FTP (Rad)", ftp && w ? `${fmtNum(ftp / w.kg, 2)} W pro kg` : ""),
    stat(fmtDuration(pred.time5kSec), "", "5 km", "geschätzt"),
    stat(fmtDuration(pred.time10kSec), "", "10 km", "geschätzt"),
    stat(fmtDuration(pred.timeHalfMarathonSec), "", "Halbmarathon", "geschätzt"),
    stat(fmtDuration(pred.timeMarathonSec), "", "Marathon", "geschätzt"),
  ].filter(Boolean);
  return `
    <section class="card" id="perf-values">
      <div class="card-head"><h2 class="card-title">Deine Werte</h2></div>
      ${stats.length ? `<div class="wv-stats">${stats.join("")}</div>` : '<p class="card-note">Noch keine Werte von Garmin.</p>'}
    </section>`;
}

/* ---------- Performance zeichnen ---------- */

function renderPerformance(data) {
  document.getElementById("tab-performance").innerHTML = `
    ${widgetCols("performance", "wv-cols", [["course", courseTitle(courseRace()), courseCardHtml(data)], ["pace", "Tempo bei gleichem Puls", paceCardHtml(data)]],
      [["values", "Deine Werte", perfValuesHtml(data)], ["shoes", "Laufschuhe", shoesCardHtml(data)], ["ftp", "FTP und Zonen", perfFtpCardHtml(data)], ["weeks", "Zahlen je Woche", perfExtrasHtml(data)]])}`;
}

/* ---------- Verlauf: letzte Woche ---------- */

/** Welche Woche der Rueckblick zeigt: Sonntag ab 17 Uhr schon die laufende, sonst die letzte. */
function reviewWeek(today = isoToday(), min = nowMin()) {
  const cur = isoMondayOf(today), sundayEvening = today === isoAddDays(cur, 6) && min >= 17 * 60;
  return { monday: sundayEvening ? cur : isoAddDays(cur, -7), sundayEvening };
}

function bestSession(data, monday, days) {
  const end = isoAddDays(monday, 6), log = ((data.history || {}).log || []).filter(l => l.date >= monday && l.date <= end && l.durationMin > 0);
  const day = (iso) => WEEKDAYS_SHORT[weekdayNameOf(iso)], run = log.filter(l => l.type === "lauf" && l.distanceKm >= 3 && l.durationMin / l.distanceKm < 11).sort((a, b) => b.distanceKm - a.distanceKm)[0];
  const l = run || log.sort((a, b) => b.durationMin - a.durationMin)[0];
  if (l) return { unit: l, text: `${{ lauf: "Lauf", rad: "Rad" }[l.type] || escapeHtml(l.name)}${l.distanceKm ? ` ${kmText(l.distanceKm)}` : ""} in ${fmtMin(l.durationMin)}, ${day(l.date)}` };
  const u = days.flatMap(d => d.units.filter(x => x.status === "done" && !isMorningUnit(x)).map(x => ({ u: x, d }))).sort((a, b) => (b.u.plannedDurationMin || 0) - (a.u.plannedDurationMin || 0))[0];
  return u ? { unit: u.u, text: `${escapeHtml(unitTitle(u.u))}, ${day(u.d.date)}` } : null;
}

/** Ein Satz zur Woche nach dem Rueckblick */
function comingWeekText(monday, prefix) {
  if (openSickness()) return `${prefix}: Pause, bis du wieder gesund bist.`;
  const days = weekDays(monday);
  if (!days) return "";
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday], km = weekRunKm(days, (wk && wk.meta && wk.meta.targets) || {});
  const all = days.flatMap(d => d.units.filter(u => u.status !== "skipped").map(u => ({ u, d })));
  const long = all.filter(x => x.u.type === "lauf" && unitKm(x.u) > 0).sort((a, b) => unitKm(b.u) - unitKm(a.u))[0], legs = all.find(x => isLegStrength(x.u) && /Schwer/i.test(x.u.name));
  const bits = [km > 0 ? `${kmText(km)} Laufen` : "kein Lauf", long && unitKm(long.u) < km ? `der längste mit ${kmText(unitKm(long.u))} am ${long.d.weekday}` : "", legs ? `schwere Beine am ${legs.d.weekday}` : ""].filter(Boolean);
  return `${prefix}: ${bits.join(", ")}.`;
}

function weekReviewHtml(data) {
  const { monday, sundayEvening } = reviewWeek(), days = weekDays(monday) || [], st = weekStats(days), perf = perfWeeks(data).find(w => w.monday === monday) || {};
  const g = (...keys) => keys.reduce((s, k) => { const p = st.byGroup[k]; return p ? { plan: s.plan + p.plan, done: s.done + p.done } : s; }, { plan: 0, done: 0 });
  const ergo = st.byGroup.Ergo, rings = [["Laufen", "var(--c-lauf)", g("Laufen")], [ergo ? "Rad, Ergo" : "Rad", "var(--c-rad)", g("Rad", "Ergo")], ["Kraft", "var(--c-kraft)", g("Kraft")]].filter(([, , p]) => p.plan > 0);
  const ring = ([name, color, p]) => {
    const pct = Math.round(p.done / p.plan * 100);
    return `<div class="wv-ring">${fxRingSVG(pct, { size: 88, stroke: 9, color, label: `${name}: ${pct} Prozent geschafft` })}<b>${name}</b><small>${fmtMin(p.done)}<br>von ${fmtMin(p.plan)}</small></div>`;
  };
  const best = bestSession(data, monday, days), sick = st.sickDays;
  const run = sundayEvening && data.week.startDate === monday ? data.week.actuals.runVolumeKm : perf.runVolumeKm, bike = sundayEvening && data.week.startDate === monday ? data.week.actuals.bikeVolumeKm : perf.bikeVolumeKm;
  const km = [run > 0 ? `${kmText(run)} gelaufen` : "", bike > 0 ? `${kmText(bike)} Rad` : ""].filter(Boolean).join(" · ");
  const row = (ic, html) => `<li>${icon(ic, 20)}<span>${html}</span></li>`;
  const rows = [
    sick ? row("sick", sick === 7 ? "Die ganze Woche krank. Das zählt nicht als verpasst." : `${sick} ${sick === 1 ? "Tag" : "Tage"} krank. Das zählt nicht als verpasst.`) : "",
    km ? row("chart", km) : "",
    best ? row("flag", `Beste Einheit: <b>${best.text}</b>`) : "",
  ].filter(Boolean).join("");
  const next = comingWeekText(isoAddDays(monday, 7), sundayEvening ? "Nächste Woche" : "Diese Woche");
  return `
    <section class="card" id="verlauf-week">
      <div class="card-head"><h2 class="card-title">${sundayEvening ? "Deine Woche" : "Letzte Woche"}</h2><span class="card-note">${escapeHtml(weekRangeText(monday))}</span></div>
      ${rings.length ? `<div class="wv-rings">${rings.map(ring).join("")}</div>` : sick ? "" : `<p class="card-note wv-text">In dieser Woche stand kein Training im Plan.</p>`}
      ${rows ? `<ul class="wv-list">${rows}</ul>` : ""}
      ${next ? `<p class="wv-next">${escapeHtml(next)}</p>` : ""}
    </section>`;
}

/* ---------- Verlauf: Schlaf, Erholung, Gewicht ---------- */

/** Letzte Naechte vom Sync (history.recovery: [{date, sleepMin, sleepScore, restingHr, hrv}]), aeltere zuerst */
function recoveryDays(data) {
  const from = isoAddDays(isoToday(), -30);
  return ((data.history && data.history.recovery) || []).filter(r => r && r.date >= from).sort((a, b) => a.date.localeCompare(b.date));
}

/** Eine ruhige Linie ueber die Zeit; letzter Punkt = der neueste Wert. rows [{date, value}] */
function trendCardHtml(id, title, rows, opts) {
  const list = rows.filter(r => !isEmpty(r.value));
  if (list.length < 3) return "";
  const last = list[list.length - 1], note = `${last.date === isoToday() ? "heute" : `zuletzt ${dayShort(last.date)}`}`;
  return `
    <section class="card" id="${id}">
      <div class="card-head"><h2 class="card-title">${title}</h2><span class="card-note">${note}</span></div>
      ${opts.text ? `<p class="wv-answer">${opts.text}</p>` : ""}
      ${chartHtml({
        label: title, h: 150, fmt: opts.fmt, tickFmt: opts.tickFmt, min: opts.min, max: opts.max, tickSteps: opts.tickSteps,
        x: list.map(r => ({ tick: r.date === isoToday() ? "heute" : fmtDateShort(r.date), name: r.date === isoToday() ? "Heute" : dayShort(r.date) })), pos: list.map(r => daysBetweenIso(list[0].date, r.date)),
        series: [{ kind: "line", name: title, color: opts.color || "var(--sky-400)", values: list.map(r => r.value) }],
      })}
    </section>`;
}

/** Gewicht: von Hand eingetragen, dazu der Wochenschnitt der Waage (nur, wenn er sich aendert; der Sync fuellt Luecken mit dem alten Wert) */
function weightRows(data) {
  const from = isoAddDays(isoToday(), -120), out = {};
  let prev = null;
  perfWeeks(data).forEach(w => { if (!isEmpty(w.weightKg) && w.weightKg !== prev) out[isoAddDays(w.monday, 3)] = w.weightKg; prev = isEmpty(w.weightKg) ? prev : w.weightKg; });
  const body = data.today.body || {};
  if (body.weightKg && body.weightDate) out[body.weightDate] = body.weightKg;
  ((data.history || {}).weights || []).forEach(w => { if (w && w.date && w.weightKg) out[w.date] = w.weightKg; });
  Object.keys(manualWeights()).forEach(d => { if (manualWeightToday(d) != null) out[d] = manualWeightToday(d); });
  return Object.keys(out).filter(d => d >= from && d <= isoToday()).sort().map(d => ({ date: d, value: out[d] }));
}

function bodyTrendsHtml(data) {
  const rec = recoveryDays(data), col = (k, f = (x) => x) => rec.map(r => ({ date: r.date, value: isEmpty(r[k]) ? null : f(r[k]) }));
  const avg = (l) => { const v = l.map(r => r.value).filter(x => !isEmpty(x)).slice(-7); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const sleep = col("sleepMin", m => m / 60), s7 = avg(sleep), hr = col("restingHr"), h7 = avg(hr), w = weightRows(data), wLast = w[w.length - 1];
  const wText = w.length >= 3 ? `${fmtNum(wLast.value)} kg. ${Math.abs(wLast.value - w[0].value) < 0.5 ? "Stabil" : `${fmtNum(Math.abs(wLast.value - w[0].value))} kg ${wLast.value > w[0].value ? "mehr" : "weniger"}`} seit ${fmtDateShort(w[0].date)}` : "";
  const cards = [
    trendCardHtml("verlauf-sleep", "Schlaf", sleep, { fmt: h => fmtMin(h * 60), tickFmt: h => `${fmtNum(h)} h`, tickSteps: [1, 2, 3], text: s7 ? `Im Schnitt ${fmtMin(s7 * 60)} pro Nacht` : "" }),
    trendCardHtml("verlauf-hr", "Ruhepuls", hr, { fmt: v => `${fmtNum(v, 0)} Schläge`, tickFmt: v => fmtNum(v, 0), tickSteps: [2, 5, 10, 20], color: "var(--c-core)", text: h7 ? `Im Schnitt ${fmtNum(h7, 0)}. Niedriger heißt meist besser erholt.` : "" }),
    trendCardHtml("verlauf-hrv", "Herzfrequenz-Variabilität (HRV)", col("hrv"), { fmt: v => `${fmtNum(v, 0)} ms`, tickFmt: v => fmtNum(v, 0), tickSteps: [5, 10, 20, 40], color: "var(--c-kraft)", text: "Höher heißt meist besser erholt." }),
    trendCardHtml("verlauf-weight", "Gewicht", w, { fmt: v => `${fmtNum(v)} kg`, tickFmt: v => `${fmtNum(v)}`, tickSteps: [0.2, 0.5, 1, 2, 5, 10], color: "var(--c-rad)", text: wText }),
  ].join("");
  const missing = [rec.length < 3 ? "Schlaf und Erholung" : "", w.length < 3 ? "Gewicht" : ""].filter(Boolean).join(" und ");
  return `${cards}${missing ? `<p class="card-note wv-missing">${missing}: Es sind noch zu wenige Werte für ein Bild da.</p>` : ""}`;
}

/* ---------- Verlauf: letzte Einheiten ---------- */

function sessionLogHtml(data) {
  const log = (data.history && data.history.log) || [];
  if (!log.length) return "";
  const row = (l) => `<div class="log-row"><span class="type-chip">${unitIcon(l, 18)}</span><div><div class="log-name">${escapeHtml(l.name)}</div><div class="log-note">${dayShort(l.date)}${l.note ? ` · ${escapeHtml(String(l.note).replace(/(\d+) bpm/, "Puls $1").replace("Ø ", ""))}` : ""}</div></div><span class="log-metric">${l.distanceKm ? kmText(l.distanceKm) : ""}<small>${fmtMin(l.durationMin)}</small></span></div>`;
  return foldCardHtml("verlauf-log", "Letzte Einheiten", `${log.length}`, `<div class="log-list">${log.map(row).join("")}</div>`);
}

function renderVerlauf(data) {
  document.getElementById("tab-verlauf").innerHTML = `
    ${widgetCols("verlauf", "wv-cols", [["review", "Rückblick auf die Woche", weekReviewHtml(data)], ["log", "Letzte Einheiten", sessionLogHtml(data)]], [["body", "Schlaf, Puls und Gewicht", bodyTrendsHtml(data)], ["wellbeing", "Knie, letzte 30 Tage", wellbeingCardHtml()]])}`;
}
