/* Tab Kraft: die naechste Krafteinheit, die Woche in Kurzform, Gewichte eintragen, Uebungslisten aendern (js/plan-views.js) */

/** Krafteinheit? Core zaehlt mit, wenn es eine Uebungsliste hat; Mobility und Geraete-Ausdauer nicht. */
function isStrengthUnit(u) {
  return u.type === "kraft" || u.type === "emom" || (u.type === "core" && !isMorningUnit(u) && !/Stairmaster|Rückwärtsgehen/i.test(u.name || "") && unitExercises(u).length > 0);
}

/** Naechster Tag mit einer offenen Krafteinheit (hoechstens drei Wochen voraus) */
function nextStrengthDay() {
  for (let i = 0; i <= 21; i++) {
    const day = dayFor(isoAddDays(isoToday(), i));
    if (day.sick) continue;
    const units = sortUnitsByTime(day.units.filter(u => isStrengthUnit(u) && isOpenUnit(u)));
    if (units.length) return { day, units };
  }
  return null;
}

function strengthTodayHtml() {
  const today = isoToday(), next = nextStrengthDay();
  const done = dayFor(today).units.filter(u => isStrengthUnit(u) && u.status === "done");
  const doneHtml = done.length ? `<p class="wk-note is-ok">${icon("check", 18)}<span>Heute geschafft: ${escapeHtml(done.map(unitTitle).join(", "))}</span></p>` : "";
  if (!next) return `${doneHtml}<section class="card" id="kraft-next"><div class="card-title">Nächstes Krafttraining</div><p class="card-note" style="margin:6px 0 0;">In den nächsten drei Wochen steht keins im Plan.</p></section>`;
  const { day, units } = next, u = units[0], info = unitTimeInfo(u), isToday = day.date === today, key = escapeHtml(unitKey(u)), attrs = `data-date="${day.date}" data-key="${key}"`;
  const when = isToday ? "Heute" : `${daysBetweenIso(today, day.date) === 1 ? "Morgen" : day.weekday}, ${fmtDateShort(day.date)}`;
  const start = isToday && window.Workout && window.Workout.canStart && window.Workout.canStart(u);
  const actions = canEdit() ? `<div class="next-actions">
        ${start ? `<button type="button" class="btn-big is-primary" data-workout="${day.date}|${key}">${icon("play", 20)}Starten</button>` : ""}
        ${isToday ? `<button type="button" class="btn-big ${start ? "" : "is-primary"}" data-unit-act="done" ${attrs}>${icon("check", 20)}Erledigt</button>` : ""}
        <button type="button" class="btn-big" data-unit-act="move" ${attrs}>${icon("calendar", 20)}Verschieben</button>
      </div>` : "";
  const list = exerciseListHtml(unitExercises(u), { note: u.setsNote });
  return `
    ${doneHtml}
    <section class="card next-card t-kraft ${day.maybe ? "is-maybe-card" : ""}" id="kraft-next">
      <div class="next-head"><span>${escapeHtml(when)}${info.time ? ` · ${info.time} Uhr` : ""}</span><span>${u.plannedDurationMin ? fmtMin(u.plannedDurationMin) : ""}</span></div>
      <div class="next-main"><span class="next-ic">${unitIcon(u, 26)}</span><div><div class="next-title">${escapeHtml(unitTitle(u))}</div>${u.tag === "bonus" ? '<div class="next-sub">optional</div>' : ""}</div></div>
      ${day.maybe ? '<p class="maybe-note" style="margin-top:10px;">Vorläufig: nur, wenn du bis dahin gesund bist.</p>' : ""}
      ${isToday ? actions : ""}
      <div class="kr-list">${list || unitDetailHtml(info.body)}</div>
      ${isToday ? "" : actions}
      ${units.length > 1 ? `<div class="sheet-label">Danach am selben Tag</div><div class="stack" style="gap:6px;">${units.slice(1).map(x => unitAccordionHtml(x, day.date)).join("")}</div>` : ""}
    </section>`;
}

/* ---------- diese Woche ---------- */

function strengthWeekHtml() {
  const today = isoToday(), rows = weekDays(currentMonday()).flatMap(d => {
    const day = dayFor(d.date);
    return sortUnitsByTime(day.units.filter(u => isStrengthUnit(u) && (!day.sick || u.status === "done"))).map(u => ({ d, u, day }));
  });
  const n = rows.filter(r => r.u.status === "done").length;
  const row = ({ d, u, day }) => {
    const st = u.status || "planned", time = unitTimeInfo(u).time;
    const state = st === "skipped" ? "fällt aus" : day.maybe ? "vorläufig" : st === "done" ? "erledigt" : d.date < today ? "offen" : time || (u.tag === "bonus" ? "optional" : "");
    return `<li class="kr-row is-${st} ${d.date === today ? "is-today" : ""}">${statusDotHtml(d.date, u)}<button type="button" class="kr-go" data-go-day="${d.date}"><b>${WEEKDAYS_SHORT[d.weekday]}</b><span>${escapeHtml(unitTitle(u))}</span><small>${escapeHtml(state)}</small></button></li>`;
  };
  return `
    <section class="card" id="kraft-week">
      <div class="card-head"><span class="card-title">Diese Woche</span><span class="card-note">${rows.length ? `${n} von ${rows.length} erledigt` : ""}</span></div>
      ${rows.length ? `<ul class="kr-rows">${rows.map(row).join("")}</ul>` : `<p class="card-note" style="margin:0;">${openSickness() ? "Pause, solange du krank bist." : "Kein Krafttraining geplant."}</p>`}
    </section>`;
}

/* ---------- Gewichte ---------- */

/** Uebungen, bei denen ein Gewicht Sinn ergibt: kein Halten, Dehnen, Springen, Ausdauer-Geraet, reines Koerpergewicht */
const NO_WEIGHT_RE = /plank|seitst(ü|ue)tz|\bhold\b|wandsitz|dead bug|dehn|mobility|vorbeuge|fersensitz|hüftrotation|taube|schmetterling|rückenlage|beinrückseite|aufwärm|einrollen|ausrollen|locker|^block \d|\d+\s*bpm|skierg|seilspring|jump|sprung|stairmaster|rückwärtsgehen|einbeinstand|bauchroller|leg raises|beinheben|gummiband/i;
function takesWeight(name) {
  const n = String(name || ""), main = n.replace(/\s*\([^)]*\)/g, "");             // der Zusatz in Klammern zaehlt nicht ("Wadenheben schwer (… richtig dehnen)")
  return !!n && !NO_WEIGHT_RE.test(main) && (!/Körpergewicht/i.test(n) || /Zusatzgewicht/i.test(n)) && !/^(klimmzüge|liegestütze|dips)$/i.test(n.trim());
}
/** "Hyrox-Zirkel: Wadenheben (Stufe)" -> "Wadenheben" */
function shortExName(name) {
  return exName(name).replace(/^[^:(]{3,20}:\s*/, "").replace(/\s*\([^)]*\)/g, "").replace(/\s+–.*$/, "").trim() || exName(name);
}
/** Alle Eintraege einer Uebung, aelteste zuerst */
function weightEntries(name) {
  const want = exName(name).toLowerCase();
  return Object.entries(planInputs().weightLog || {}).filter(([k]) => exName(k).toLowerCase() === want)
    .flatMap(([, l]) => (Array.isArray(l) ? l : [])).filter(r => r && r.date && Number(r.kg) > 0).sort((a, b) => a.date.localeCompare(b.date));
}

/** Uebungen mit Gewicht nach Liste: [{key, title, list: [{name, ex, log}]}]; jede Uebung nur einmal */
function weightGroups() {
  const lib = currentLibrary(PRISTINE_DATA), seen = new Set(), out = [];
  const add = (key, title, names) => {
    const list = names.filter(e => { const k = exName(e.name).toLowerCase(); return !seen.has(k) && seen.add(k); }).map(e => ({ name: exName(e.name), ex: e, log: weightEntries(e.name) }));
    if (list.length) out.push({ key, title, list });
  };
  libKeys(lib).forEach(k => add(k, libName(lib[k], k), (lib[k].exercises || []).filter(e => e && takesWeight(exName(e.name)))));
  add("frueher", "Frühere Übungen", Object.keys(planInputs().weightLog || {}).filter(k => weightEntries(k).length).map(name => ({ name })));
  return out;
}

/** Kleine Verlaufslinie ab drei Eintraegen */
function sparkHtml(values, w = 64, h = 24) {
  if (values.length < 3) return "";
  const v = values.slice(-12), lo = Math.min(...v), hi = Math.max(...v), y = (x) => (hi === lo ? h / 2 : 3 + (h - 6) * (1 - (x - lo) / (hi - lo)));
  const pts = v.map((x, i) => [(3 + i * (w - 6) / (v.length - 1)).toFixed(1), y(x).toFixed(1)]), end = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts.map(p => p.join(",")).join(" ")}"/><circle cx="${end[0]}" cy="${end[1]}" r="2.6"/></svg>`;
}

const weightText = (r) => `${fmtNum(r.kg, 2)} kg${r.reps ? ` × ${escapeHtml(String(r.reps))}` : ""}`;

function weightsCardHtml() {
  const edit = canEdit(), groups = weightGroups().map(g => (edit ? g : { ...g, list: g.list.filter(x => x.log.length) })).filter(g => g.list.length);
  if (!groups.length) return "";
  const next = nextStrengthDay(), nextKey = next && next.units.map(u => u.libKey || UNIT_LIB_KEY[u.name]).find(k => groups.some(g => g.key === k));
  const row = ({ name, ex, log }) => {
    const last = log[log.length - 1], libKg = !last && Number(ex.weightKg) > 0 ? ex.weightKg : null;
    const body = `<span class="kw-name"><b>${escapeHtml(shortExName(name))}</b><small>${last ? `am ${fmtDateShort(last.date)}` : [fmtSets(ex)].filter(Boolean).map(escapeHtml).join("")}</small></span>${sparkHtml(log.map(r => Number(r.kg)))}<span class="kw-val ${last || libKg ? "" : "is-empty"}">${last ? weightText(last) : libKg ? `${fmtNum(libKg)} kg` : `${icon("plus", 16)}kg`}</span>`;
    return edit ? `<li><button type="button" class="kw-row" data-kw="${escapeHtml(name)}">${body}</button></li>` : `<li><div class="kw-row">${body}</div></li>`;
  };
  const filled = (g) => g.list.filter(x => x.log.length).length;
  return `
    <section class="card" id="kraft-weights">
      <div class="card-head"><span class="card-title">Gewichte</span>${edit ? '<span class="card-note">Antippen und eintragen</span>' : ""}</div>
      ${groups.map(g => `<details class="kw-group" data-dkey="kw-${escapeHtml(g.key)}" ${g.key === nextKey || !edit ? "open" : ""}><summary><span>${escapeHtml(g.title)}</span><small>${edit && filled(g) ? `${filled(g)} von ${g.list.length}` : ""}</small>${icon("down", 18)}</summary><ul>${g.list.map(row).join("")}</ul></details>`).join("")}
    </section>`;
}

/** Blatt zum Eintragen: kg, Wiederholungen, Saetze; darunter die letzten Eintraege (loeschbar) */
function openWeightSheet(name) {
  if (!canEdit()) return;
  const g = weightGroups().flatMap(x => x.list).find(x => x.name === exName(name)), ex = (g && g.ex) || { name }, today = isoToday();
  const first = (v) => { const m = /\d+/.exec(String(v ?? "")); return m ? m[0] : ""; };
  const log = weightEntries(name), last = log[log.length - 1], cur = log.find(r => r.date === today) || last;
  const kg = cur ? cur.kg : ex.weightKg;
  openSheet({
    title: shortExName(name),
    html: `
      ${fmtSets(ex) ? `<p class="sheet-text">Im Plan: ${escapeHtml(fmtSets(ex))}</p>` : ""}
      <form class="kw-form" novalidate>
        <div class="kw-kg"><button type="button" class="icon-btn" data-kg="-2.5" aria-label="2,5 kg weniger">${icon("minus", 22)}</button>
          <label class="lx-f">Gewicht<span class="rk-field"><input type="text" inputmode="decimal" class="text-input" id="kw-kg" value="${kg ? fmtNum(kg, 2).replace(/\./g, "") : ""}" placeholder="z. B. 40" maxlength="6" autocomplete="off" enterkeyhint="done"><em>kg</em></span></label>
          <button type="button" class="icon-btn" data-kg="2.5" aria-label="2,5 kg mehr">${icon("plus", 22)}</button></div>
        <div class="lx-2"><label class="lx-f">Wiederholungen<input type="text" inputmode="numeric" class="text-input" id="kw-reps" value="${escapeHtml(first(cur ? cur.reps : ex.reps))}" maxlength="3" autocomplete="off" enterkeyhint="done"></label>
          <label class="lx-f">Sätze<input type="text" inputmode="numeric" class="text-input" id="kw-sets" value="${escapeHtml(first(cur ? cur.sets : ex.sets))}" maxlength="2" autocomplete="off" enterkeyhint="done"></label></div>
        <p class="lb-err" role="alert" hidden></p>
        <div class="sheet-actions"><button type="submit" class="btn-big is-primary">Für heute eintragen</button></div>
      </form>
      <div id="kw-hist"></div>`,
    onMount(el, close) {
      const err = el.querySelector(".lb-err"), num = (id) => Number(el.querySelector(id).value.trim().replace(",", "."));
      const hist = () => {
        const list = weightEntries(name), spark = sparkHtml(list.map(r => Number(r.kg)), 300, 56);
        el.querySelector("#kw-hist").innerHTML = list.length ? `<div class="sheet-label">Bisher</div>${spark ? `<div class="spark-big">${spark}</div>` : ""}<ul class="kw-hist">${list.slice(-8).reverse().map(r => `<li><span><b>${fmtDateShort(r.date)}</b> ${weightText(r)}${r.sets ? `, ${escapeHtml(String(r.sets))} ${Number(r.sets) === 1 ? "Satz" : "Sätze"}` : ""}</span><button type="button" class="icon-btn" data-kw-del="${escapeHtml(r.date)}" aria-label="Eintrag vom ${fmtDateShort(r.date)} löschen">${icon("trash", 20)}</button></li>`).join("")}</ul>` : "";
      };
      hist();
      el.addEventListener("click", (e) => {
        const step = e.target.closest("[data-kg]"), del = e.target.closest("[data-kw-del]");
        if (step) { const i = el.querySelector("#kw-kg"), v = num("#kw-kg"); i.value = fmtNum(clamp((v > 0 ? v : 0) + Number(step.dataset.kg), 0.5, 500), 2).replace(/\./g, ""); err.hidden = true; }
        if (del) { deleteWeightEntry(name, del.dataset.kwDel); hist(); }
      });
      el.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const v = Math.round(num("#kw-kg") * 100) / 100, reps = num("#kw-reps"), sets = num("#kw-sets");
        const bad = !(v >= 0.5 && v <= 500) ? ["#kw-kg", "Gewicht: bitte 0,5 bis 500 kg."] : !(Number.isInteger(reps) && reps >= 1 && reps <= 200) ? ["#kw-reps", "Wiederholungen: bitte 1 bis 200."] : !(Number.isInteger(sets) && sets >= 1 && sets <= 20) ? ["#kw-sets", "Sätze: bitte 1 bis 20."] : null;
        if (bad) { err.textContent = bad[1]; err.hidden = false; el.querySelector(bad[0]).focus(); return; }
        const before = weightEntries(name).filter(r => r.date !== today).pop();
        if (before && v > before.kg * 1.5 && v - before.kg > 10 && !await confirmSheet({ title: "Stimmt das?", text: `Letztes Mal ${fmtNum(before.kg, 2)} kg, jetzt ${fmtNum(v, 2)} kg.`, ok: "Ja, stimmt", cancel: "Nochmal ändern" })) return;
        close();
        editOverrides({ title: `${fmtNum(v, 2)} kg × ${reps} eingetragen`, text: shortExName(name), key: "gewicht" }, o => {
          o.__plan = o.__plan || { version: 1 };
          addWeightEntry(o.__plan, name, { date: today, kg: v, reps, sets });
        });
      });
    },
  });
}

function deleteWeightEntry(name, date) {
  return editOverrides({ title: "Eintrag gelöscht", text: `${shortExName(name)}, ${fmtDateShort(date)}`, key: "gewicht" }, o => {
    const log = (o.__plan || {}).weightLog || {}, want = exName(name).toLowerCase();
    Object.keys(log).filter(k => exName(k).toLowerCase() === want).forEach(k => { log[k] = (log[k] || []).filter(r => r.date !== date); if (!log[k].length) delete log[k]; });
  });
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const w = e.target.closest("[data-kw]"), go = e.target.closest("[data-go-day]");
  if (w) openWeightSheet(w.dataset.kw);
  else if (go) openWeek(go.dataset.goDay, { day: go.dataset.goDay });
});

/* ---------- Zeichnen ---------- */

function renderKraft(data) {
  const s = openSickness();
  document.getElementById("tab-kraft").innerHTML = `
    ${s ? `<p class="wk-note">${icon("sick", 18)}<span>Krank seit ${fmtDateShort(s.from)}: kein Krafttraining.</span></p>` : ""}
    ${widgetCols("kraft", "wk-cols", [["today", "Nächstes Krafttraining", strengthTodayHtml()]], [["week", "Diese Woche", strengthWeekHtml()], ["weights", "Gewichte", weightsCardHtml()], ["library", "Übungen ändern", kraftLibraryHtml(data)]])}`;
}
