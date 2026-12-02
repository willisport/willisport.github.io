/* ---------------------------------------------------------------------------
   Ernährung: Tagesziele für Kalorien und Makros, passend zum Training des Tages.
   Keine Rezepte, nur Zahlen (Gramm): Eiweiß fest nach Körpergewicht, Fett als Basis,
   Kohlenhydrate füllen den Energiebedarf des Tages auf (mehr Training = mehr Kohlenhydrate).
   Alles sind Richtwerte, die du anhand deiner Gewichtskurve nachstellst.
   --------------------------------------------------------------------------- */

const NUT_VIEW = { date: null };

/** Netto-MET (Aktivität minus Ruhe) je Gruppe für den Trainingsverbrauch. */
const NUT_MET = { "Laufen": 9.5, "Rad": 7, "Ergo": 8, "Kraft": 4.5, "Core/Geräte": 4, "Mobility": 2.5 };
const NUT_BASE_KCAL_PER_KG = 31;      // Grundumsatz + Alltag/Arbeit ohne Training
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

function nutSettings() {
  const s = ((planInputs().settings || {}).nutrition) || {};
  const bodyKg = (typeof APP_DATA !== "undefined" && APP_DATA && APP_DATA.today && APP_DATA.today.body) ? APP_DATA.today.body.weightKg : null;
  return {
    weightKg: Number(s.weightKg) > 0 ? Number(s.weightKg) : (bodyKg || 85),
    proteinPerKg: Number(s.proteinPerKg) > 0 ? Number(s.proteinPerKg) : 1.9,
    goal: ["halten", "abnehmen", "aufbauen"].includes(s.goal) ? s.goal : "halten",
    kcalAdjust: Number.isFinite(Number(s.kcalAdjust)) ? Number(s.kcalAdjust) : 0,
    estimated: !!s.estimated,
  };
}

function nutUnitsFor(dateIso, data) {
  const monday = isoMondayOf(dateIso);
  let days = null;
  if (monday === data.week.startDate) days = data.week.days;
  else if (typeof futureWeekDays === "function") days = futureWeekDays(monday, data);
  if (!days) return null;
  const d = days.find(x => x.date === dateIso);
  return d ? d.units : null;
}

function nutCompute(units, st) {
  const kg = st.weightKg;
  const mins = {};
  let net = 0, hard = false, longest = 0;
  (units || []).filter(u => u.status !== "skipped").forEach(u => {
    const g = unitHourGroup(u), m = Number(u.plannedDurationMin || 0);
    if (!g || m <= 0) return;
    mins[g] = (mins[g] || 0) + m;
    net += (NUT_MET[g] - 1) * kg * m / 60;
    if (g !== "Mobility" && g !== "Core/Geräte") longest = Math.max(longest, m);
    if (NUT_HARD_RE.test(`${u.name || ""} ${u.title || ""}`)) hard = true;
  });
  const trainMin = Object.entries(mins).filter(([g]) => g !== "Mobility").reduce((s, [, m]) => s + m, 0);
  let load = "Ruhetag";
  if (trainMin > 0) load = "leicht";
  if (trainMin >= 45) load = "mittel";
  if (hard || trainMin >= 120) load = "hart";
  if (trainMin >= 180 || longest >= 120) load = "sehr hart";
  const base = NUT_BASE_KCAL_PER_KG * kg;
  let delta = 0;
  if (st.goal === "abnehmen") delta = (load === "hart" || load === "sehr hart") ? 0 : -300;       // nie ein Defizit an harten Tagen
  if (st.goal === "aufbauen") delta = 250;
  const protein = Math.round(st.proteinPerKg * kg);
  const fat = Math.round(1.0 * kg);
  const target = base + net + delta + st.kcalAdjust;
  const carbs = Math.max(Math.round(3 * kg), Math.min(Math.round(8 * kg), Math.round((target - protein * 4 - fat * 9) / 4)));
  const kcal = Math.round((protein * 4 + fat * 9 + carbs * 4) / 10) * 10;
  return { mins, trainMin, load, hard, longest, burn: Math.round((base + net) / 10) * 10, kcal, protein, fat, carbs, delta };
}

function nutTimingLines(units, c, st) {
  const kg = st.weightKg;
  const lines = [];
  const active = (units || []).filter(u => u.status !== "skipped" && unitHourGroup(u) && unitHourGroup(u) !== "Mobility" && Number(u.plannedDurationMin) > 0);
  if (!active.length) {
    lines.push("Ruhetag: Kohlenhydrate moderat, Eiweiß gleichmäßig über den Tag verteilen, bei den Fetten darfst du heute ruhig mehr nehmen.");
    return lines;
  }
  const sess = typeof nutSessions === "function" ? nutSessions(units) : [];
  if (sess.length) {
    const t = nutFmtHm;
    sess.forEach(s => {
      const u = active.find(x => (x.title || x.name) === s.name) || {};
      const g = unitHourGroup(u);
      const hard = NUT_HARD_RE.test(s.name);
      const head = `${s.name} (${t(s.start)}–${t(s.end)} Uhr)`;
      if (s.start <= 8 * 60 + 30 && s.mins <= 75 && (g === "Rad" || g === "Laufen") && !hard) {
        lines.push(`${head}: nüchtern ist ok, vorher nur Wasser oder Kaffee. Frühstück bis spätestens ${t(s.end + 60)} Uhr mit ca. ${Math.round(0.35 * kg)} g Eiweiß und ${Math.round(0.8 * kg)} g Kohlenhydraten.`);
      } else if (s.mins >= 75 || hard || g === "Ergo") {
        lines.push(`${head}: große Mahlzeit zwischen ${t(s.start - 180)} und ${t(s.start - 120)} Uhr (ca. ${Math.round(1.5 * kg)} g Kohlenhydrate, wenig Fett und Ballaststoffe), kleiner Snack bis ${t(s.start - 45)} Uhr. Währenddessen ab 60 min 40–60 g Kohlenhydrate pro Stunde, im Training schrittweise mehr (Magen-Training für den Backyard). Danach bis ${t(s.end + 90)} Uhr ca. ${Math.round(1.0 * kg)} g Kohlenhydrate und ${Math.round(0.35 * kg)} g Eiweiß.`);
      } else if (g === "Kraft") {
        lines.push(`${head}: zwischen ${t(s.start - 120)} und ${t(s.start - 60)} Uhr eine normale Mahlzeit mit Kohlenhydraten und Eiweiß, danach bis ${t(s.end + 60)} Uhr 30–40 g Eiweiß.`);
      } else {
        lines.push(`${head}: eine normale Mahlzeit bis ${t(s.start - 90)} Uhr, danach bis ${t(s.end + 60)} Uhr Eiweiß und Kohlenhydrate.`);
      }
    });
    if (c.load === "hart" || c.load === "sehr hart") lines.push("Harter Tag: Das Fett lieber in die Mahlzeiten legen, die weit vom Training entfernt sind. Direkt vorher und währenddessen verlangsamt Fett die Verdauung.");
    return lines;
  }
  const long = active.filter(u => unitHourGroup(u) === "Laufen" && Number(u.plannedDurationMin) >= 75);
  const ergo = active.filter(u => unitHourGroup(u) === "Ergo" || (unitHourGroup(u) === "Rad" && Number(u.plannedDurationMin) >= 90));
  const strength = active.filter(u => unitHourGroup(u) === "Kraft");
  const easy = active.filter(u => (unitHourGroup(u) === "Rad" || unitHourGroup(u) === "Laufen") && Number(u.plannedDurationMin) < 75);
  if (easy.length) lines.push("Lockere Einheit unter 75 Minuten (Rad/Lauf Zone 2): nüchtern ist ok, vorher nur Wasser oder Kaffee. Danach innerhalb von 1 Stunde essen: ca. " + Math.round(0.35 * kg) + " g Eiweiß und " + Math.round(0.8 * kg) + " g Kohlenhydrate.");
  if (long.length || ergo.length) {
    const mins = Math.max(...[...long, ...ergo].map(u => Number(u.plannedDurationMin)));
    lines.push(`Lange oder harte Einheit (${mins} min): 2–3 Stunden vorher essen (ca. ${Math.round(1.5 * kg)} g Kohlenhydrate, wenig Fett und Ballaststoffe). Währenddessen ab 60 min 40–60 g Kohlenhydrate pro Stunde, im Training schrittweise mehr (Magen-Training für den Backyard). Danach in 1–2 Stunden ca. ${Math.round(1.0 * kg)} g Kohlenhydrate und ${Math.round(0.35 * kg)} g Eiweiß.`);
  }
  if (strength.length) lines.push("Krafttraining: 1–2 Stunden vorher eine normale Mahlzeit mit Kohlenhydraten und Eiweiß, danach 30–40 g Eiweiß.");
  if (c.load === "hart" || c.load === "sehr hart") lines.push("Harter Tag: Das Fett lieber in die Mahlzeiten legen, die weit vom Training entfernt sind. Direkt vorher und währenddessen verlangsamt Fett die Verdauung.");
  return lines;
}

function nutDayButtonsHtml(days, selected) {
  return days.map(d => `
      <button type="button" class="nut-day ${d.date === selected ? "is-active" : ""}" data-nut-date="${d.date}">
        <span>${escapeHtml(d.weekday.slice(0, 2))}</span><b>${escapeHtml(fmtDateShort(d.date))}</b>
      </button>`).join("");
}

function nutMacroBar(label, grams, perKg, kcalShare, color) {
  return `
    <div class="nut-macro">
      <div class="nut-macro-top"><span>${escapeHtml(label)}</span><b>${grams} g</b></div>
      <div class="nut-macro-track"><div style="width:${Math.min(100, Math.round(kcalShare * 100))}%; background:${color};"></div></div>
      <div class="nut-macro-sub">${perKg} g pro kg · ${Math.round(kcalShare * 100)} % der Kalorien</div>
    </div>`;
}

function nutSettingsCardHtml(st) {
  const edit = canEdit();
  return `
    <div class="card" id="nut-settings">
      <div class="card-head"><span class="card-title">Deine Werte</span><span class="card-note">damit rechnet der Plan</span></div>
      <div style="display:flex; gap:12px; flex-wrap:wrap; align-items:flex-end;">
        <label class="card-note">Gewicht morgens (kg)<input type="number" step="0.1" min="40" max="200" id="nut-kg" class="text-input" value="${st.weightKg}" style="max-width:110px;" ${edit ? "" : "disabled"}/></label>
        <label class="card-note">Eiweiß (g pro kg)<input type="number" step="0.1" min="1.4" max="2.4" id="nut-prot" class="text-input" value="${st.proteinPerKg}" style="max-width:100px;" ${edit ? "" : "disabled"}/></label>
        <label class="card-note">Ziel
          <select id="nut-goal" class="text-input" style="max-width:190px;" ${edit ? "" : "disabled"}>
            <option value="halten" ${st.goal === "halten" ? "selected" : ""}>Gewicht halten</option>
            <option value="abnehmen" ${st.goal === "abnehmen" ? "selected" : ""}>Langsam abnehmen (−300 kcal an leichten Tagen)</option>
            <option value="aufbauen" ${st.goal === "aufbauen" ? "selected" : ""}>Aufbauen (+250 kcal)</option>
          </select>
        </label>
        <label class="card-note">Korrektur (kcal pro Tag)<input type="number" step="50" min="-600" max="600" id="nut-adj" class="text-input" value="${st.kcalAdjust}" style="max-width:110px;" ${edit ? "" : "disabled"}/></label>
        ${edit ? '<button class="btn-small" type="button" id="nut-save">Speichern</button>' : ""}
      </div>
      ${st.estimated ? '<div class="card-note" style="margin-top:10px; color:var(--amber);">Das Gewicht ist noch eine Schätzung. Trag deinen echten Morgenwert ein, dann stimmen alle Zahlen.</div>' : ""}
      <div class="card-note" style="margin-top:10px;">So stellst du nach: Wiege dich zwei Wochen jeden Morgen. Sinkt oder steigt das Gewicht stärker als gewollt, ändere die Korrektur um 150 kcal.</div>
    </div>`;
}

function renderErnaehrung(data) {
  const root = document.getElementById("tab-ernaehrung");
  if (!root) return;
  const st = nutSettings();
  const week = data.week.days;
  const mondayOfView = NUT_VIEW.date ? isoMondayOf(NUT_VIEW.date) : data.week.startDate;
  let viewDate = NUT_VIEW.date || data.today.date;
  let days = mondayOfView === data.week.startDate ? week : (typeof futureWeekDays === "function" ? futureWeekDays(mondayOfView, data) : null);
  if (!days) { days = week; viewDate = data.today.date; }              // Woche noch nicht geplant -> zurück zur aktuellen Woche
  if (!days.some(d => d.date === viewDate)) viewDate = days[0].date;
  NUT_VIEW.date = viewDate;
  const units = nutUnitsFor(viewDate, data) || [];
  const c = nutCompute(units, st);
  const dayName = (days.find(d => d.date === viewDate) || {}).weekday || "";
  const kcalShare = (g, k) => (g * k) / c.kcal;
  const slots = nutSlots(units, c);
  const groups = HOUR_GROUPS.filter(g => c.mins[g.key] > 0);
  const trainChips = groups.length
    ? groups.map(g => `<span class="nut-chip"><i style="background:${g.color}"></i>${escapeHtml(g.key)} ${escapeHtml(fmtMin(c.mins[g.key]))}</span>`).join("")
    : '<span class="nut-chip">kein Training</span>';
  const timing = nutTimingLines(units, c, st).map(t => `<li>${escapeHtml(t)}</li>`).join("");
  const fatExample = 2 * 10 + 20 + 15 + 6 * 3;     // 2 EL Öl, Walnüsse, Lachs, 3 Eier

  root.innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Ernährung</div>
      <div class="page-title">Dein Tagesplan in Zahlen</div>
      <div class="page-sub">Kalorien und Makros passen sich dem Training des Tages an. Keine Rezepte, du entscheidest, was du isst.</div>
    </div>
    <div class="stack">
      <div class="card">
        <div class="nut-days">${nutDayButtonsHtml(days, viewDate)}</div>
        <div style="display:flex; justify-content:space-between; gap:8px; margin-top:10px;">
          <button class="btn-small" type="button" id="nut-prev">◀ Woche</button>
          <span class="card-note" style="align-self:center;">${escapeHtml(dayName)}, ${escapeHtml(fmtDateShort(viewDate))} · Belastung: <b>${escapeHtml(c.load)}</b></span>
          <button class="btn-small" type="button" id="nut-next">Woche ▶</button>
        </div>
      </div>

      <div class="card accent-teal">
        <div class="card-head"><span class="card-title">Ziel für ${escapeHtml(dayName)}</span><span class="card-note">Richtwert · Verbrauch ca. ${c.burn.toLocaleString("de-DE")} kcal${c.delta ? ` · ${c.delta > 0 ? "+" : "−"}${Math.abs(c.delta)} kcal Ziel` : ""}</span></div>
        <div class="stat-row" style="margin-bottom:14px;">
          <div class="stat"><span class="stat-value xl">${c.kcal.toLocaleString("de-DE")}<span class="unit">kcal</span></span><span class="stat-label">Tagesziel</span></div>
        </div>
        <div class="nut-chips">${trainChips}</div>
        <div class="nut-viz">
          ${typeof fxDonutSVG === "function" ? `<div class="nut-donut">${fxDonutSVG([
            { label: "Kohlenhydrate", value: c.carbs * 4, color: "var(--c-rad)", text: c.carbs + " g" },
            { label: "Eiweiß", value: c.protein * 4, color: "var(--c-kraft)", text: c.protein + " g" },
            { label: "Fett", value: c.fat * 9, color: "var(--c-core)", text: c.fat + " g" },
          ], { size: 150, stroke: 16, big: c.kcal.toLocaleString("de-DE"), small: "kcal", label: "Makros nach Kalorien" })}</div>` : ""}
          <div class="nut-macros">
            ${nutMacroBar("Kohlenhydrate", c.carbs, (c.carbs / st.weightKg).toFixed(1).replace(".", ","), kcalShare(c.carbs, 4), "var(--c-rad)")}
            ${nutMacroBar("Eiweiß", c.protein, (c.protein / st.weightKg).toFixed(1).replace(".", ","), kcalShare(c.protein, 4), "var(--c-kraft)")}
            ${nutMacroBar("Fett", c.fat, (c.fat / st.weightKg).toFixed(1).replace(".", ","), kcalShare(c.fat, 9), "var(--c-core)")}
          </div>
        </div>
      </div>

      ${nutSlotsCardHtml(slots, c)}

      <div class="card">
        <div class="card-head"><span class="card-title">Rund ums Training</span></div>
        <ul class="tips-list">${timing}</ul>
      </div>

      ${nutHelperCardHtml("Kohlenhydrat-Helfer", "So viele Gramm Kohlenhydrate liefert eine Portion. Addier die Portionen, bis du dein Ziel für heute erreichst (Richtwerte):", NUT_CARB_FOODS, { color: "var(--c-rad)" }, `dein Ziel heute: ${c.carbs} g`)}

      ${nutHelperCardHtml("Eiweiß-Helfer", `So viele Gramm Eiweiß liefert eine Portion. Pro Mahlzeit sind ${Math.round(c.protein / 4)} g ein guter Wert, mehr auf einmal bringt nichts extra (Richtwerte):`, NUT_PROTEIN_FOODS, { color: "var(--c-kraft)" }, `dein Ziel heute: ${c.protein} g`)}

      <div class="card">
        <div class="card-head"><span class="card-title">Fett-Helfer</span><span class="card-note">dein Ziel heute: ${c.fat} g Fett</span></div>
        <div class="card-note" style="margin-bottom:10px;">Viele Läufer essen zu wenig Fett. Unter etwa 20 % der Kalorien leiden Hormone und die Aufnahme der Vitamine A, D, E und K. Hier siehst du, wie du die Gramm schnell erreichst (Richtwerte, Fett pro Portion):</div>
        <div class="nut-fats">
          ${NUT_FAT_FOODS.map(f => `
            <div class="nut-fat">
              <div><b>${escapeHtml(f.name)}</b><div class="card-note">${escapeHtml(f.portion)} · ${f.kcal} kcal</div></div>
              <span class="nut-fat-g">${f.fat} g</span>
            </div>`).join("")}
        </div>
        <div class="card-note" style="margin-top:12px;"><b>Beispiel für ca. ${fatExample} g Fett zusätzlich:</b> 2 EL Olivenöl (20 g) + 30 g Walnüsse (20 g) + 120 g Lachs (15 g) + 3 Eier (18 g). Fisch zweimal pro Woche liefert Omega-3, Walnüsse und Chia ebenfalls.</div>
      </div>

      ${nutExamplesCardHtml(slots, viewDate)}

      ${nutSettingsCardHtml(st)}
    </div>`;
  bindErnaehrung(data);
}

function bindErnaehrung(data) {
  const root = document.getElementById("tab-ernaehrung");
  root.querySelectorAll("[data-nut-date]").forEach(b => b.addEventListener("click", () => { NUT_VIEW.date = b.dataset.nutDate; renderErnaehrung(data); }));
  const shift = (n) => { NUT_VIEW.date = isoAddDays(NUT_VIEW.date, 7 * n); renderErnaehrung(data); };
  const prev = document.getElementById("nut-prev"), next = document.getElementById("nut-next");
  if (prev) prev.addEventListener("click", () => shift(-1));
  if (next) next.addEventListener("click", () => shift(1));
  const save = document.getElementById("nut-save");
  if (save) save.addEventListener("click", () => {
    const kg = Number(document.getElementById("nut-kg").value), prot = Number(document.getElementById("nut-prot").value);
    const goal = document.getElementById("nut-goal").value, adj = Number(document.getElementById("nut-adj").value) || 0;
    if (!(kg >= 40 && kg <= 200) || !(prot >= 1.4 && prot <= 2.4)) { planToast("Bitte Gewicht (40–200 kg) und Eiweiß (1,4–2,4 g/kg) prüfen", "", 4000); return; }
    applyPlanChange("Ernährungswerte gespeichert", plan => {
      plan.settings = { ...(plan.settings || {}), nutrition: { weightKg: kg, proteinPerKg: prot, goal, kcalAdjust: adj, estimated: false } };
    });
  });
}


/** Kompakte Ernährungs-Karte für den Heute-Tab: Tagesziel, Makros und die nächste Mahlzeit. */
function todayNutritionCardHtml(data) {
  try {
    const st = nutSettings();
    const units = (data.today && data.today.units) || [];
    const c = nutCompute(units, st);
    const slots = typeof nutSlots === "function" ? nutSlots(units, c) : [];
    const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
    const next = slots.find(s => s.min >= nowMin - 20) || null;
    const ring = typeof fxDonutSVG === "function" ? fxDonutSVG([
      { label: "Kohlenhydrate", value: c.carbs * 4, color: "var(--c-rad)", text: c.carbs + " g" },
      { label: "Eiweiß", value: c.protein * 4, color: "var(--c-kraft)", text: c.protein + " g" },
      { label: "Fett", value: c.fat * 9, color: "var(--c-core)", text: c.fat + " g" },
    ], { size: 118, stroke: 13, big: c.kcal.toLocaleString("de-DE"), small: "kcal", label: "Ernährung heute" }) : "";
    const row = (label, g, color) => `<div class="tn-row"><i style="background:${color}"></i><span>${label}</span><b>${g} g</b></div>`;
    const tag = next && next.tag === "pre" ? " · vor der Einheit" : next && next.tag === "post" ? " · nach der Einheit" : "";
    return `
        <div class="card">
          <div class="card-head"><span class="card-title">Ernährung heute</span><span class="card-note">Richtwert · Details im Tab „Ernährung“</span></div>
          <div class="tn-wrap">
            <div class="tn-ring">${ring}</div>
            <div class="tn-list">
              ${row("Kohlenhydrate", c.carbs, "var(--c-rad)")}
              ${row("Eiweiß", c.protein, "var(--c-kraft)")}
              ${row("Fett", c.fat, "var(--c-core)")}
            </div>
          </div>
          ${next ? `<div class="tn-next">Als Nächstes: <b>${escapeHtml(next.name)}</b> ca. ${next.time} Uhr${escapeHtml(tag)} · ${next.carbs} g Kohlenhydrate, ${next.protein} g Eiweiß</div>` : '<div class="tn-next">Heute sind alle Mahlzeiten durch.</div>'}
        </div>`;
  } catch (e) { console.error("Ernährung heute:", e); return ""; }
}
