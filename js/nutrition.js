/* ---------------------------------------------------------------------------
   Ernährung: Tagesziel (Ring), Mahlzeiten nach Uhrzeit zum Abhaken, Essen beim Laufen.
   Eiweiß fest nach Körpergewicht, Fett als Basis, Kohlenhydrate füllen den Energiebedarf des Tages auf
   (mehr Training = mehr Kohlenhydrate). Alles sind Richtwerte. nutDay(datum) rechnet alles für einen Tag;
   Heute-Karte, Tab und Coach benutzen dieselben Zahlen.
   --------------------------------------------------------------------------- */

/* Gewählter Tag; gilt nur an dem Tag, an dem getippt wurde (sonst steht am nächsten Morgen noch gestern da) */
const NUT_VIEW = { date: null, on: null, food: "carb" };

/** Netto-MET (Aktivität minus Ruhe) je Gruppe für den Trainingsverbrauch. */
const NUT_MET = { "Laufen": 9.5, "Rad": 7, "Ergo": 8, "Kraft": 4.5, "Core/Geräte": 4, "Mobility": 2.5 };
const NUT_BASE_KCAL_PER_KG = 31;      // Grundumsatz + Alltag/Arbeit ohne Training
const NUT_CARB_MAX = 8;                // g pro kg an einem Tag: mehr schafft der Magen kaum
const NUT_HARD_RE = /Langer Lauf|VO2|Hügel|Intervall|Schwelle|Backyard|Wettkampf|Beintraining|Ergo-Blöcke|Bein-Ausdauer/i;

const NUT_FAT_FOODS = [
  { name: "Olivenöl oder Rapsöl", portion: "1 EL (10 g)", fat: 10, kcal: 90 },
  { name: "Walnüsse", portion: "30 g (eine Handvoll)", fat: 20, kcal: 195 },
  { name: "Mandeln", portion: "30 g", fat: 15, kcal: 175 },
  { name: "Erdnuss- oder Mandelmus", portion: "1 EL (15 g)", fat: 8, kcal: 90 },
  { name: "Avocado", portion: "½ (70 g Fruchtfleisch)", fat: 10, kcal: 110 },
  { name: "Lachs oder Makrele", portion: "120 g", fat: 15, kcal: 235 },
  { name: "Ei", portion: "1 Stück", fat: 6, kcal: 75 },
  { name: "Käse (Gouda o. ä.)", portion: "30 g (1 Scheibe)", fat: 8, kcal: 105 },
  { name: "Chia- oder Leinsamen", portion: "15 g (1 EL)", fat: 5, kcal: 70 },
  { name: "Dunkle Schokolade (70 %)", portion: "20 g", fat: 8, kcal: 115 },
];

/* ---------- Rechnen ---------- */

function nutSettings() {
  const s = ((planInputs().settings || {}).nutrition) || {}, now = latestWeight(APP_DATA), auto = s.autoWeight !== false && !!now, own = Number(s.weightKg);
  return {
    auto, weightKg: auto ? now.kg : own > 0 ? own : now ? now.kg : 80,
    weightDate: auto ? now.date : null, known: auto || own > 0,
    proteinPerKg: Number(s.proteinPerKg) > 0 ? Number(s.proteinPerKg) : 1.9,
    goal: ["halten", "abnehmen", "aufbauen"].includes(s.goal) ? s.goal : "halten",
    kcalAdjust: Number.isFinite(Number(s.kcalAdjust)) ? Number(s.kcalAdjust) : 0,
  };
}

/** Tagesziel aus den Einheiten. opts: {sick: krank (kein Training, kein Abnehmen), fuel: Essen beim Lauf (nutFuel)} */
function nutCompute(units, st, opts = {}) {
  const kg = st.weightKg, mins = {}, sick = !!opts.sick, list = sick ? [] : (units || []).filter(u => u.status !== "skipped"), fuel = sick ? null : opts.fuel !== undefined ? opts.fuel : nutFuel(list);
  let net = 0, hard = !!(fuel && fuel.race), longest = 0;
  list.forEach(u => {
    const g = unitHourGroup(u), m = Number(u.plannedDurationMin || 0);
    if (!g || m <= 0 || /Wettkampf/i.test(u.name || "")) return;      // wie viele Runden es werden, weiss niemand
    mins[g] = (mins[g] || 0) + m;
    net += u.type === "lauf" && m >= 240 && unitKm(u) > 0 ? 0.9 * kg * unitKm(u) : (NUT_MET[g] - 1) * kg * m / 60;      // Runden mit Pausen: nach Kilometern statt nach Zeit
    if (g !== "Mobility" && g !== "Core/Geräte") longest = Math.max(longest, m);
    if (NUT_HARD_RE.test(`${u.name || ""} ${u.title || ""}`)) hard = true;
  });
  const trainMin = Object.entries(mins).filter(([g]) => g !== "Mobility").reduce((s, [, m]) => s + m, 0);
  let load = "Ruhetag";
  if (trainMin > 0) load = "leicht";
  if (trainMin >= 45) load = "mittel";
  if (hard || trainMin >= 120) load = "hart";
  if (trainMin >= 180 || longest >= 120 || (fuel && fuel.race)) load = "sehr hart";
  const base = NUT_BASE_KCAL_PER_KG * kg;
  let delta = 0;
  if (st.goal === "abnehmen") delta = sick || load === "hart" || load === "sehr hart" ? 0 : -300;       // nie ein Defizit, wenn er krank ist oder hart trainiert
  if (st.goal === "aufbauen") delta = sick ? 0 : 250;
  const protein = Math.round(st.proteinPerKg * kg), fat = Math.round(kg), target = base + net + delta + (sick ? 0 : st.kcalAdjust);
  const fuelCarbs = fuel ? fuel.carbs : 0, need = Math.round((target - protein * 4 - fat * 9) / 4);
  const carbs = Math.max(Math.round(3 * kg), Math.min(Math.round(NUT_CARB_MAX * kg) + fuelCarbs, need), fuel && fuel.race ? Math.round(NUT_CARB_MAX * kg) : 0);
  const kcal = Math.round((protein * 4 + fat * 9 + carbs * 4) / 10) * 10, burn = Math.round((base + net) / 10) * 10;
  return { mins, trainMin, load: sick ? "krank" : load, hard, longest, burn, kcal, protein, fat, carbs, fuelCarbs, delta, short: Math.max(0, Math.round((target - kcal) / 10) * 10) };
}

/** Alles zum Essen an einem Tag: Ziel, Mahlzeiten mit Uhrzeit, Essen beim Lauf, abgehakt, was noch fehlt */
function nutDay(iso) {
  const st = nutSettings(), day = dayFor(iso), sick = day.sick, units = sick ? [] : day.units.filter(u => u.status !== "skipped");
  const race = !sick && units.concat(day.agenda.map(it => ({ name: it.kind === "termin" ? it.title : "" }))).some(x => /Wettkampf|Last Light|Backyard Ultra/i.test(x.name || ""));
  const fuel = sick ? null : nutFuel(units, race), c = nutCompute(units, st, { sick, fuel }), sessions = nutSessions(units), ev = race ? day.agenda.find(it => it.kind === "termin" && it.start) : null;
  const slots = nutSlots(day, sessions, c, ev ? hmToMin(ev.start) : null);
  const items = slots.map(s => ({ ...s, kcal: s.carbs * 4 + s.protein * 4 + s.fat * 9 }));
  if (fuel) {
    const s = sessions.find(x => x.unit === fuel.unit), min = s ? s.start : ev ? hmToMin(ev.start) : 9 * 60;
    items.push({ key: "fuel", name: fuel.title, min, time: minToHm(min), end: s ? s.end : null, fuel, carbs: fuel.carbs, protein: 0, fat: 0, kcal: fuel.carbs * 4 });
    items.sort((a, b) => a.min - b.min);
  }
  const eaten = ((loadOverrides()[iso] || {}).meals) || {}, got = { kcal: 0, carbs: 0, protein: 0, fat: 0 };
  items.forEach(s => { s.eaten = !!eaten[s.key]; if (s.eaten) Object.keys(got).forEach(k => { got[k] += s[k]; }); });
  const now = iso === isoToday() ? nowMin() : iso < isoToday() ? 9999 : -1, open = items.filter(s => !s.eaten);
  const next = open.find(s => (s.end || s.min) >= now - 60) || null;
  return { iso, st, day, sick, race, c, fuel, items, got, open, next, allEaten: !open.length };
}

function setMealEaten(iso, key, on) {
  const item = nutDay(iso).items.find(x => x.key === key);
  return editOverrides({ key: "essen", title: on ? "Gegessen" : "Wieder offen", text: item ? item.name : "" }, o => {
    const d = o[iso] = o[iso] || {}, meals = { ...(d.meals || {}) };
    if (on) meals[key] = true; else delete meals[key];
    if (Object.keys(meals).length) d.meals = meals; else delete d.meals;
    tidyDay(o, iso);
  });
}

/* ---------- Ziel des Tages ---------- */

const NUT_MACROS = [["carbs", "Kohlenhydrate", "var(--c-rad)"], ["protein", "Eiweiß", "var(--c-kraft)"], ["fat", "Fett", "var(--c-core)"]];
const NUT_LOAD_TEXT = { krank: "Krank", Ruhetag: "Ruhetag", leicht: "Leichter Tag", mittel: "Mittlerer Tag", hart: "Harter Tag", "sehr hart": "Sehr harter Tag" };

/** Ring mit kcal, daneben die drei Naehrstoffe; ist etwas abgehakt, fuellt sich beides. */
function nutGoalHtml(n, size) {
  const { c, got } = n, any = got.kcal > 0;
  return `
    <div class="nu-goal">
      ${fxRingSVG(got.kcal / c.kcal * 100, { size, stroke: Math.round(size * 0.095), color: "var(--teal)", big: fmtNum(c.kcal, 0), small: "kcal", label: `Tagesziel ${fmtNum(c.kcal, 0)} kcal${any ? `, davon ${fmtNum(got.kcal, 0)} gegessen` : ""}` })}
      <ul class="nu-macros">${NUT_MACROS.map(([k, label, color]) => `<li style="--mc:${color}"><span>${label}</span><b>${fmtNum(c[k], 0)} g</b><i><em style="width:${Math.min(100, got[k] / c[k] * 100).toFixed(0)}%"></em></i></li>`).join("")}</ul>
    </div>`;
}
/** "Noch 180 g Kohlenhydrate, 60 g Eiweiß" - erst, wenn etwas abgehakt ist */
function nutLeftText(n) {
  if (!n.got.kcal) return "";
  if (n.allEaten) return "Alles gegessen.";
  return `Noch ${fmtNum(Math.max(0, n.c.carbs - n.got.carbs), 0)} g Kohlenhydrate, ${fmtNum(Math.max(0, n.c.protein - n.got.protein), 0)} g Eiweiß.`;
}

function nutGoalCardHtml(n) {
  const { c, st } = n, today = n.iso === isoToday(), left = nutLeftText(n);
  const notes = [
    n.sick ? "Iss normal, trink 2 bis 3 Liter und nimm jetzt nicht ab." : "",
    n.race ? "Im Wettkampf verbrauchst du mehr, als du essen kannst. Das ist normal." : c.short > 90 ? `Du verbrauchst etwa ${fmtNum(c.burn, 0)} kcal. Mehr schafft der Magen kaum: Iss an den zwei Tagen danach etwas mehr.` : "",
    n.day.maybe ? "Gilt nur, wenn du bis dahin gesund bist." : "",
    st.known ? "" : "Dein Gewicht fehlt noch. Trag es unten ein, dann stimmen die Zahlen.",
  ].filter(Boolean);
  return `
    <section class="card" id="nut-goal">
      <div class="card-head"><h2 class="card-title">${today ? "Heute" : escapeHtml(dayShort(n.iso))}</h2><span class="card-note">${n.sick && !openSickness() ? "Pause" : NUT_LOAD_TEXT[c.load]}</span></div>
      ${nutGoalHtml(n, 132)}
      ${left ? `<p class="nu-left">${left}</p>` : ""}
      ${notes.map(t => `<p class="card-note nu-note">${t}</p>`).join("")}
    </section>`;
}

/* ---------- Tage zur Auswahl ---------- */

function nutDaysHtml(sel) {
  const today = isoToday(), list = Array.from({ length: 14 }, (_, i) => isoAddDays(today, i));
  if (!list.includes(sel)) list.push(sel);
  const name = (d) => (d === today ? "Heute" : d === isoAddDays(today, 1) ? "Morgen" : WEEKDAYS_SHORT[weekdayNameOf(d)]);
  return `<div class="nu-days" id="nu-days">${list.map(d => `<button type="button" class="day-chip ${d === sel ? "is-on" : ""}" data-nut-date="${d}" aria-pressed="${d === sel}"><b>${name(d)}</b><small>${fmtDateShort(d)}</small></button>`).join("")}<button type="button" class="day-chip" data-nut-date="other"><b>${icon("calendar", 18)}</b><small>Datum</small></button></div>`;
}

/* ---------- Mahlzeiten als Zeitleiste ---------- */

function nutCheckHtml(n, s, cls = "") {
  if (!canEdit() || n.iso > isoToday()) return `<span class="nu-dot"></span>`;
  return `<button type="button" class="status-dot clickable-meal ${s.eaten ? "done" : ""} ${cls}" data-meal="${s.key}" data-meal-date="${n.iso}" aria-pressed="${s.eaten}" aria-label="${escapeHtml(s.name)}: ${s.eaten ? "gegessen" : "noch nicht gegessen"}">${s.eaten ? icon("check", 14) : ""}</button>`;
}

function nutFuelTableHtml(f) {
  return `<table class="nu-fuel"><tbody>${f.rows.map(r => `<tr><th scope="row">${r.label}</th><td>${r.text}</td><td class="nu-g">${r.carbs} g</td></tr>`).join("")}</tbody></table><p class="card-note">Gramm = Kohlenhydrate. ${f.note}</p>`;
}

function nutMealHtml(n, s) {
  const isNext = n.next && n.next.key === s.key && n.iso >= isoToday(), chips = `${s.togo ? '<span class="uacc-chip">zum Mitnehmen</span>' : ""}${s.tag ? `<span class="uacc-chip">${s.tag === "pre" ? "vor" : "nach"} dem ${s.session.race ? "Start" : "Training"}</span>` : ""}`;
  const body = s.fuel ? nutFuelTableHtml(s.fuel) : `
        ${s.hint ? `<p class="nu-hint">${escapeHtml(s.hint)}</p>` : ""}
        <div class="nu-exs">${nutExamples(s, n.iso).map(m => `<div class="nu-ex"><b>${escapeHtml(m.name)}</b><p>${m.items.map(it => escapeHtml(nutItemText(it))).join(", ")}</p></div>`).join("")}</div>`;
  return `
    <li class="nu-meal ${s.eaten ? "is-eaten" : ""} ${isNext ? "is-next" : ""}">
      ${nutCheckHtml(n, s)}
      <details data-dkey="meal-${n.iso}-${s.key}-${isNext ? "next" : "zu"}" ${isNext || (s.fuel && !s.eaten) ? "open" : ""}>
        <summary><span class="nu-time">${s.time}</span><span class="uacc-main"><span class="uacc-name">${escapeHtml(s.name)}</span><span class="uacc-meta">${s.carbs ? `<span>${s.carbs} g Kohlenhydrate</span>` : ""}${s.protein ? `<span>${s.protein} g Eiweiß</span>` : ""}${chips}</span></span><span class="uacc-arrow">${icon("down", 18)}</span></summary>
        <div class="nu-body">${body}</div>
      </details>
    </li>`;
}

function nutMealsCardHtml(n) {
  const tick = canEdit() && n.iso <= isoToday();
  return `
    <section class="card" id="nut-meals">
      <div class="card-head"><h2 class="card-title">Mahlzeiten</h2>${tick ? '<span class="card-note">Kreis antippen = gegessen</span>' : ""}</div>
      <ol class="nu-meals">${n.items.map(s => nutMealHtml(n, s)).join("")}</ol>
    </section>`;
}

/* ---------- zugeklappt: Nährwerte, Einstellungen ---------- */

const NUT_LISTS = {
  carb: { label: "Kohlenhydrate", macro: "carbs", foods: NUT_CARB_FOODS },
  prot: { label: "Eiweiß", macro: "protein", foods: NUT_PROTEIN_FOODS },
  fat: { label: "Fett", macro: "fat", foods: NUT_FAT_FOODS.map(f => ({ ...f, g: f.fat })) },
};
function nutFoodListHtml() {
  const cur = NUT_LISTS[NUT_VIEW.food];
  return `
      <div class="wv-pick" role="group" aria-label="Nährstoff">${Object.entries(NUT_LISTS).map(([k, l]) => `<button type="button" class="ck-chip ${l === cur ? "is-on" : ""}" data-nut-food="${k}" aria-pressed="${l === cur}">${l.label}</button>`).join("")}</div>
      <ul class="nu-foods">${cur.foods.map(f => `<li><span>${escapeHtml(f.name)}<small>${escapeHtml(f.portion)}</small></span><b>${f.g} g</b></li>`).join("")}</ul>
      ${NUT_VIEW.food === "fat" ? '<p class="card-note">Zu wenig Fett ist auch nicht gut: Der Körper braucht es für Hormone und Vitamine.</p>' : ""}`;
}

const NUT_GOALS = [["halten", "Gewicht halten"], ["abnehmen", "Langsam abnehmen"], ["aufbauen", "Aufbauen"]];
function nutSettingsHtml(st) {
  if (!canEdit()) return "";
  const now = latestWeight(APP_DATA), saved = Number((((planInputs().settings || {}).nutrition) || {}).weightKg);
  return foldCardHtml("nut-settings", "Einstellungen", `${fmtNum(st.weightKg)} kg`, `
      <form class="wv-form" id="nut-form">
        <label class="nu-switch"><input type="checkbox" id="nut-auto" ${st.auto ? "checked" : ""} ${now ? "" : "disabled"}><span>Immer mein neuestes Gewicht nehmen${now ? ` (${fmtNum(now.kg)} kg${now.date ? ` vom ${fmtDateShort(now.date)}` : ""})` : ""}</span></label>
        <label id="nut-kg-row">Gewicht (kg)<input type="text" inputmode="decimal" id="nut-kg" class="text-input" autocomplete="off" maxlength="5" value="${fmtNum(saved > 0 && !st.auto ? saved : st.weightKg)}"></label>
        <label>Ziel<select id="nut-goal-sel" class="text-input">${NUT_GOALS.map(([k, l]) => `<option value="${k}" ${st.goal === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Eiweiß (g pro kg)<input type="text" inputmode="decimal" id="nut-prot" class="text-input" autocomplete="off" maxlength="4" value="${fmtNum(st.proteinPerKg)}"></label>
        <label>Mehr oder weniger (kcal am Tag)<input type="text" inputmode="text" id="nut-adj" class="text-input" autocomplete="off" maxlength="5" value="${st.kcalAdjust}"></label>
        <button class="btn-big" type="submit">Speichern</button>
      </form>
      <p class="card-note">Abnehmen heißt 300 kcal weniger, aber nie an harten oder kranken Tagen. Ändert sich dein Gewicht zwei Wochen lang zu stark, passe die kcal um 150 an.</p>`);
}

/* ---------- Zeichnen ---------- */

function renderErnaehrung() {
  const root = document.getElementById("tab-ernaehrung"), today = isoToday();
  if (!root) return;
  if (NUT_VIEW.on !== today) { NUT_VIEW.date = null; NUT_VIEW.on = null; }
  const n = nutDay(NUT_VIEW.date || today);
  root.innerHTML = `
    ${nutDaysHtml(n.iso)}
    ${widgetCols("ernaehrung", "wv-cols", [
      ["goal", "Ziel für den Tag", nutGoalCardHtml(n) + (n.day.known || n.day.agenda.length ? "" : '<p class="card-note wv-missing">Für diesen Tag gibt es noch keinen Plan. Gerechnet ist ein Ruhetag.</p>')],
      ["meals", "Mahlzeiten", nutMealsCardHtml(n)],
    ], [["foods", "Wie viel steckt wo drin?", foldCardHtml("nut-foods", "Wie viel steckt wo drin?", "", `<div id="nut-foods">${nutFoodListHtml()}</div>`, window.innerWidth >= 1180)], ["settings", "Einstellungen", nutSettingsHtml(n.st)]])}`;
  const row = document.getElementById("nu-days"), on = row && row.querySelector(".is-on");
  if (on) row.scrollLeft = n.iso === today ? 0 : on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
}

function nutPickDay(iso) {
  NUT_VIEW.date = iso === isoToday() ? null : iso;
  NUT_VIEW.on = isoToday();
  renderTab("ernaehrung");
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const meal = e.target.closest("[data-meal]");
  if (meal) { e.preventDefault(); setMealEaten(meal.dataset.mealDate, meal.dataset.meal, meal.getAttribute("aria-pressed") !== "true"); return; }
  const food = e.target.closest("[data-nut-food]");
  if (food) {
    const box = document.getElementById("nut-foods");
    NUT_VIEW.food = food.dataset.nutFood;
    if (box) { box.innerHTML = nutFoodListHtml(); box.querySelector(".ck-chip.is-on").focus({ preventScroll: true }); }
    return;
  }
  const b = e.target.closest("[data-nut-date]");
  if (!b) return;
  if (b.dataset.nutDate !== "other") { nutPickDay(b.dataset.nutDate); return; }
  openSheet({
    title: "Anderer Tag",
    html: `<form class="sheet-row" id="nut-date-form"><input type="date" class="text-input" id="nut-date" aria-label="Datum" value="${NUT_VIEW.date || isoToday()}" min="${isoAddDays(isoToday(), -60)}" max="${isoAddDays(isoToday(), 400)}" required><button type="submit" class="btn-big is-primary">Zeigen</button></form>`,
    onMount(el, close) { el.querySelector("form").addEventListener("submit", (ev) => { ev.preventDefault(); const v = el.querySelector("#nut-date").value; close(); if (v) nutPickDay(v); }); },
  });
});
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (!form || form.id !== "nut-form") return;
  e.preventDefault();
  const val = (id) => form.querySelector(id).value.trim(), num = (id) => { const v = val(id).replace("−", "-").replace(",", "."); return v === "" ? 0 : Number(v); };
  const auto = form.querySelector("#nut-auto").checked, kg = Math.round(num("#nut-kg") * 10) / 10, prot = num("#nut-prot"), adj = Math.round(num("#nut-adj"));
  const bad = !auto && !(kg >= 40 && kg <= 200) ? "Gewicht bitte zwischen 40 und 200 kg." : !(prot >= 1.4 && prot <= 2.6) ? "Eiweiß bitte zwischen 1,4 und 2,6 g pro kg." : !(adj >= -600 && adj <= 600) ? "Bei den kcal gehen höchstens 600 mehr oder weniger." : "";
  if (bad) { toast({ kind: "warn", key: "nut", title: "Bitte prüfen", text: bad }); return; }
  fieldsDone(form);
  editOverrides({ title: "Einstellungen gespeichert", key: "nut" }, o => {
    const p = o.__plan = o.__plan || { version: 1 }, old = (p.settings || {}).nutrition || {};
    p.settings = { ...(p.settings || {}), nutrition: { ...old, autoWeight: auto, ...(auto ? {} : { weightKg: kg }), proteinPerKg: prot, goal: val("#nut-goal-sel"), kcalAdjust: adj, estimated: false } };
  });
});

/* ---------- kleine Karte auf Heute ---------- */

/** Dieselben Zahlen wie im Tab und die nächste passende Mahlzeit */
function todayNutritionCardHtml() {
  try {
    const n = nutDay(isoToday()), s = n.next;
    return `
        <section class="card" id="nut-today">
          <div class="card-head"><span class="card-title">Essen heute</span><button type="button" class="link-btn nu-all" data-tab="ernaehrung">Alle Mahlzeiten</button></div>
          ${nutGoalHtml(n, 104)}
          <div class="nu-next">${s ? `${nutCheckHtml(n, s)}<span><b>${s.time} ${escapeHtml(s.name)}${s.togo ? " zum Mitnehmen" : ""}</b><small>${s.fuel ? `${s.carbs ? s.carbs + " g Kohlenhydrate" : "in jeder Pause essen"}` : `${s.carbs} g Kohlenhydrate · ${s.protein} g Eiweiß`}</small></span>` : `<span>${n.allEaten ? "Alles gegessen" : "Für heute sind alle Mahlzeiten durch."}</span>`}</div>
        </section>`;
  } catch (e) { console.error("Ernährung heute:", e); return ""; }
}
