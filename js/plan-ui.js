/* Tab Dienstplan: Kalender-Bild, neuer Dienstplan (PDF) mit "Was ist neu?", Einstellungen, Telegram, Kalender-Datei, Sicherung.
   Alle Eingaben landen in den Overrides unter "__plan"; danach rechnet der Planer im Sync den Trainingsplan neu (js/plan.js).
   Klicks laufen ueber data-dp="…" am Dokument, damit sie nach jedem Neuzeichnen und in Blaettern funktionieren. */

const DPUI = { review: null, reading: false, status: "", statusTone: "", ics: null, dirty: false, errors: {}, month: null };
const DP_KIND_LABEL = { arbeit: "Arbeit", schule: "Schule", termin: "Termin", uni: "Uni", frei: "Frei", urlaub: "Urlaub", krank: "Krank" };
const DP_WD2 = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function dpFmtDate(iso) { return `${DP_WD2[new Date(iso + "T12:00:00").getDay()]} ${fmtDateShort(iso)}`; }

function dpSettings() {
  const p = planInputs();
  return {
    travelMin: 75, kuerzel: "WL", raceDate: "2027-09-26", raceName: "Marathon", raceDistanceKm: 42.195,
    runScalePct: 100, longRunMaxKm: 32, ftpW: null, ref5kSec: null, includeLongRide: false, includeLegStabi: false, includeLegSupersets: false,
    planMode: "allrounder", gymOnLateShift: false, coreSessions: 2, ...(p.settings || {}),
  };
}

function dpGuessKind(title) {
  return /schul|seminar|ausbildung|unterricht|prüfung|klausur|uni\b|vorlesung|lehrgang|schulung/i.test(title) ? "schule" : "termin";
}

/** Text fuer die Seite; Zeitspannen wie "15–21" brechen nicht um */
const dpNb = (t) => escapeHtml(t).replace(/\d[\d:]*–\d[\d:]*/g, '<span class="dp-nb">$&</span>');

/* ---------------------------------------------------------------------------
   Kalender-Bild
   --------------------------------------------------------------------------- */

function dpShiftKind(start) {
  const m = hmToMin(start || "12:00");
  return m < 10 * 60 ? { key: "frueh", label: "Früh" } : m < 13 * 60 ? { key: "mittel", label: "Mittel" } : { key: "spaet", label: "Spät" };
}

/** Alles, was an einem Tag eingetragen ist: [{type: shift|event|status|rest|sick, key, label, title, start, end, ref}] */
function dpDayItems(iso, p = planInputs()) {
  const st = p.settings || {}, status = ((p.dayStatus || {})[iso] || {}).kind, out = [];
  if (isSickOn(iso)) out.push({ type: "sick", key: "krank", label: "Krank", title: "Krank" });
  ((p.shifts || {})[iso] || []).slice().sort(dpByStart).forEach(s => {
    const k = dpShiftKind(s.start);
    out.push({ type: "shift", key: k.key, label: k.label, title: s.label || "Arbeit", start: s.start, end: s.end, ref: `${s.start}|${s.end}` });
  });
  (p.events || []).filter(e => e.date === iso).sort(dpByStart).forEach(e => {
    const kind = DP_KIND_LABEL[e.kind] ? e.kind : "termin";
    out.push({ type: "event", key: kind, label: DP_KIND_LABEL[kind], title: e.title, start: e.start, end: e.end, ref: String(e.id) });
  });
  if (status && status !== "krank") out.push({ type: "status", key: status, label: DP_KIND_LABEL[status] || status, title: { frei: "Frei laut Dienstplan", uni: "Uni laut Dienstplan", urlaub: "Urlaub" }[status] || status });
  if ((st.restDays || []).includes(iso)) out.push({ type: "rest", key: "frei", label: "Ruhe", title: "Kein Training" });
  return out;
}

function dpCellPill(x) {
  const time = !x.start ? "" : x.type === "event" ? x.start : /:00$/.test(x.start) && /:00$/.test(x.end || "") ? dpSpan(x.start, x.end) : `${x.start} –${x.end || ""}`;
  return `<span class="dpc-pill k-${x.key}">${time ? `<b>${time.split(" ").map(escapeHtml).join("<br>")}</b>` : ""}<i>${escapeHtml(x.label)}</i></span>`;
}

function dpCalendarHtml() {
  const today = isoToday(), month = DPUI.month || today.slice(0, 7), first = `${month}-01`;
  const [y, m] = month.split("-").map(Number), count = new Date(y, m, 0).getDate(), lead = daysBetweenIso(isoMondayOf(first), first);
  const p = planInputs(), until = p.rosterUntil;
  const cells = [];
  for (let d = 1; d <= count; d++) {
    const iso = `${month}-${dpPad(d)}`, items = dpDayItems(iso, p);
    const show = items.filter(x => !(x.key === "frei" && items.length > 1)).slice(0, 2), more = items.filter(x => x.key !== "frei").length - 2;
    const open = until && iso > until && !items.length;
    const say = items.length ? items.map(x => `${x.title}${x.start ? ` ${x.start} bis ${x.end || ""}` : ""}`).join(", ") : open ? "noch kein Dienstplan" : "nichts eingetragen";
    cells.push(`<button type="button" class="dpc-day${iso === today ? " is-today" : ""}${iso < today ? " is-past" : ""}${open ? " is-open" : ""}" data-dp="day" data-date="${iso}" aria-label="${dpFmtDate(iso)} ${escapeHtml(say)}"${d === 1 && lead ? ` style="grid-column-start:${lead + 1}"` : ""}>
        <span class="dpc-num">${d}</span>${show.map(dpCellPill).join("")}${more > 0 ? `<i class="dpc-more">+${more}</i>` : ""}</button>`);
  }
  const note = until ? (month > until.slice(0, 7) ? "Für diesen Monat gibt es noch keinen Dienstplan." : until < `${month}-${dpPad(count)}` ? `Dienstplan bekannt bis ${dpFmtDate(until)}` : "") : "";
  return `
    <section class="card dpc" id="dp-cal">
      <div class="dpc-head">
        <button type="button" class="icon-btn" data-dp="month" data-n="-1" aria-label="Monat zurück">${icon("back", 22)}</button>
        <h2 class="dpc-title">${MONTH_NAMES[m - 1]} ${y}</h2>
        <button type="button" class="icon-btn" data-dp="month" data-n="1" aria-label="Monat vor">${icon("chevron", 22)}</button>
      </div>
      <div class="dpc-grid dpc-wd" aria-hidden="true">${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map(w => `<span>${w}</span>`).join("")}</div>
      <div class="dpc-grid">${cells.join("")}</div>
      <p class="dpc-note">${note ? `${escapeHtml(note)} · ` : ""}Tag antippen zum Ändern${month !== today.slice(0, 7) ? ` · <button type="button" class="link-btn" data-dp="month" data-n="0">Heute</button>` : ""}</p>
    </section>`;
}

/** Naechste Schicht als Unterzeile: "Nächste Arbeit: morgen, 16–22 Uhr" */
function dpNextShiftText() {
  const p = planInputs(), today = isoToday(), now = minToHm(nowMin());
  const date = Object.keys(p.shifts || {}).filter(d => d >= today && p.shifts[d].some(s => d > today || (s.end || "") > now)).sort()[0];
  if (!date) return "Keine Arbeit eingetragen.";
  const s = p.shifts[date].slice().sort(dpByStart).find(x => date > today || (x.end || "") > now), n = daysBetweenIso(today, date);
  return `Nächste Arbeit: ${n === 0 ? "heute" : n === 1 ? "morgen" : dpFmtDate(date)}, ${dpSpan(s.start, s.end)} Uhr`;
}

/* ---------------------------------------------------------------------------
   Tag antippen: Blatt mit allem an diesem Tag
   --------------------------------------------------------------------------- */

const DP_ITEM_ICON = { shift: "work", sick: "sick", rest: "rest" };
const dpItemIcon = (x) => DP_ITEM_ICON[x.type] || (x.key === "schule" || x.key === "uni" ? "school" : x.key === "frei" || x.key === "urlaub" ? "sun" : "calendar");

function dpDaySheetHtml(iso) {
  const past = iso < isoToday(), items = dpDayItems(iso), day = dayFor(iso), sick = items.some(x => x.type === "sick"), rest = items.some(x => x.type === "rest");
  const row = (x) => {
    const inner = `<span class="dp-dot k-${x.key}">${icon(dpItemIcon(x), 20)}</span><span class="opt-main"><b>${escapeHtml(x.title)}</b><small>${escapeHtml(x.type === "shift" ? `${x.label}schicht` : x.type === "rest" ? "Ruhetag" : x.type === "sick" ? "Kein Training" : x.type === "status" ? "Antippen zum Löschen" : x.start ? x.label : "ohne Uhrzeit")}</small></span>${x.start ? `<span class="opt-time">${escapeHtml(dpSpan(x.start, x.end))}</span>` : ""}`;
    if (past || x.type === "sick" || x.type === "rest") return `<div class="opt-row is-flat">${inner}</div>`;
    return `<button type="button" class="opt-row" data-dps="edit" data-type="${x.type}" data-ref="${escapeHtml(x.ref || x.key)}">${inner}${icon(x.type === "status" ? "trash" : "edit", 18)}</button>`;
  };
  const units = day.units.filter(u => u.status !== "skipped" && !isMorningUnit(u)).sort((a, b) => (unitStartMin(a) ?? 5000) - (unitStartMin(b) ?? 5000));
  return `
    <div class="opt-list">${items.map(row).join("") || `<p class="sheet-text">${planInputs().rosterUntil && iso > planInputs().rosterUntil ? "Noch kein Dienstplan für diesen Tag." : "Keine Arbeit, kein Termin."}</p>`}</div>
    ${past ? "" : `
    <div class="sheet-actions is-row dp-add">
      <button type="button" class="btn-big" data-dps="add-shift">${icon("plus", 18)}Arbeit</button>
      <button type="button" class="btn-big" data-dps="add-event">${icon("plus", 18)}Termin</button>
    </div>
    <div class="opt-list dp-more">
      ${rest ? `<button type="button" class="opt-row" data-dps="rest">${icon("run", 20)}<span class="opt-main"><b>Doch trainieren</b><small>Ruhetag wieder aufheben</small></span></button>`
        : sick ? "" : `<button type="button" class="opt-row" data-dps="rest">${icon("rest", 20)}<span class="opt-main"><b>Tag frei nehmen</b><small>Kein Training, die Woche wird neu verteilt</small></span></button>`}
      <button type="button" class="opt-row" data-dps="add-holiday">${icon("sun", 20)}<span class="opt-main"><b>Urlaub eintragen</b><small>Von diesem Tag an</small></span></button>
      ${iso !== isoToday() ? "" : openSickness() ? `<button type="button" class="opt-row" data-dps="healthy">${icon("heart", 20)}<span class="opt-main"><b>Ich bin wieder gesund</b></span></button>`
        : `<button type="button" class="opt-row" data-dps="sick">${icon("sick", 20)}<span class="opt-main"><b>Ich bin krank</b><small>Training pausiert</small></span></button>`}
    </div>`}
    ${units.length && !sick ? `<div class="sheet-label">Training</div><ul class="dp-train">${units.map(u => `<li><span>${escapeHtml(unitTimeInfo(u).time || "")}</span>${escapeHtml(unitTitle(u))}</li>`).join("")}</ul>` : ""}`;
}

function dpOpenDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  openSheet({
    title: `${weekdayNameOf(iso)}, ${d}. ${MONTH_NAMES[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ""}`,
    html: `<div class="dp-sheet">${dpDaySheetHtml(iso)}</div>`,
    onMount(el, close) {
      const box = el.querySelector(".dp-sheet");
      const back = () => { box.innerHTML = dpDaySheetHtml(iso); el.scrollTop = 0; };
      const form = (type, ref) => { dpMountForm(box, { iso, type, ref, close, back }); el.scrollTop = 0; };
      el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-dps]");
        if (!b) return;
        const act = b.dataset.dps;
        if (act === "back") back();
        else if (act === "edit" && b.dataset.type === "status") { close(); dpDeleteStatus(iso); }
        else if (act === "edit") form(b.dataset.type, b.dataset.ref);
        else if (act === "add-shift") form("shift", null);
        else if (act === "add-event") form("event", null);
        else if (act === "add-holiday") form("holiday", null);
        else if (act === "rest") { close(); dpToggleRest(iso); }
        else if (act === "sick") { close(); reportSick(iso); }
        else if (act === "healthy") { close(); reportHealthy(); }
      });
    },
  });
}

/* ---------- Formular im Blatt (Arbeit, Termin, Urlaub) ---------- */

/** Die Schichten, die er am haeufigsten hat: ["10:00|16:00", …] */
function dpUsualShifts() {
  const n = {};
  Object.values(planInputs().shifts || {}).flat().forEach(s => { if (s.start && s.end && s.label === "Arbeit") { const k = `${s.start}|${s.end}`; n[k] = (n[k] || 0) + 1; } });
  const list = Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 4);
  return (list.length ? list : ["10:00|16:00", "15:00|21:00", "16:00|22:00"]);
}
const dpField = (id, label, input, hint = "") => `<div class="dp-field" data-field="${id}"><label class="field-label" for="dpf-${id}">${escapeHtml(label)}</label>${input}${hint ? `<small class="dp-hint">${escapeHtml(hint)}</small>` : ""}<p class="dp-err" role="alert" hidden></p></div>`;
const dpInput = (id, type, value, extra = "") => `<input type="${type}" id="dpf-${id}" class="text-input" value="${escapeHtml(value ?? "")}" ${extra}>`;

function dpShowErr(root, field, text) {
  const f = root.querySelector(`[data-field="${field}"]`), p = f && f.querySelector(".dp-err");
  if (!p) return;
  p.textContent = text || "";
  p.hidden = !text;
  const inp = f.querySelector("input, select");
  if (inp) { if (text) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid"); }
}

function dpMountForm(box, { iso, type, ref, close, back }) {
  // Entwurf: Stand beim Oeffnen und Stand mit der Aenderung. Gespeichert wird nur der Unterschied.
  const base = fxClone(planInputs()), draft = fxClone(base);
  const list = (draft.shifts || {})[iso] || [];
  const cur = !ref ? null : type === "shift" ? list.find(s => `${s.start}|${s.end}` === ref) : (draft.events || []).find(e => String(e.id) === ref);
  if (ref && !cur) { back(); return; }
  const usual = dpUsualShifts(), isShift = type === "shift";
  let kind = cur && !isShift ? cur.kind : "termin", kindChosen = !!cur;
  const place = cur && isShift && /^Arbeit \((.+)\)$/.exec(cur.label || "");
  const start = cur ? cur.start || "" : isShift ? usual[0].split("|")[0] : type === "event" ? (iso === isoToday() ? minToHm(Math.min(21, Math.floor(nowMin() / 60) + 1) * 60) : "10:00") : "";
  const end = cur ? cur.end || "" : isShift ? usual[0].split("|")[1] : start ? minToHm(hmToMin(start) + 60) : "";
  const times = `<div class="dp-two">${dpField("start", "Von", dpInput("start", "time", start))}${dpField("end", "Bis", dpInput("end", "time", end))}</div>`;
  const kinds = kind === "frei" ? "" : `<div class="field-label">Art</div><div class="chip-row dp-kinds">${[["termin", "Termin"], ["schule", "Schule/Seminar"]].map(([k, l]) => `<button type="button" class="dp-chip" data-kind="${k}">${l}</button>`).join("")}</div>`;
  box.innerHTML = `
    <button type="button" class="link-btn dp-back" data-dps="back">${icon("back", 16)}Zurück</button>
    ${isShift ? `<div class="chip-row dp-kinds">${usual.map(u => { const [a, b] = u.split("|"); return `<button type="button" class="dp-chip" data-span="${u}">${dpSpan(a, b)}</button>`; }).join("")}</div>
      ${times}${dpField("place", "Anderer Ort (kann leer bleiben)", dpInput("place", "text", place ? place[1] : "", 'maxlength="40" autocomplete="off"'))}`
    : type === "event" ? `${dpField("title", "Was?", dpInput("title", "text", cur ? cur.title : "", `maxlength="90" autocomplete="off" placeholder="z. B. Zahnarzt"${cur ? "" : " data-autofocus"}`))}
      ${kinds}${times}
      <div class="dp-two">${dpField("date", "Tag", dpInput("date", "date", iso))}${dpField("travel", "Fahrzeit (Minuten)", dpInput("travel", "text", cur ? cur.travelMin ?? "" : "", 'inputmode="numeric" autocomplete="off" placeholder="normal"'), "eine Strecke, 0 = online")}</div>`
    : `<div class="dp-two">${dpField("from", "Erster Tag", dpInput("from", "date", iso))}${dpField("to", "Letzter Tag", dpInput("to", "date", iso))}</div>`}
    <p class="dp-warn" hidden></p>
    <div class="sheet-actions ${cur ? "is-row" : ""}">
      <button type="button" class="btn-big is-primary" data-dpf="save">Speichern</button>
      ${cur ? `<button type="button" class="btn-big is-danger" data-dpf="del">${icon("trash", 18)}Löschen</button>` : ""}
    </div>`;
  const $ = (id) => box.querySelector("#dpf-" + id), val = (id) => ($(id) ? $(id).value.trim() : "");
  const paint = () => {
    box.querySelectorAll("[data-kind]").forEach(b => { const on = b.dataset.kind === kind; b.classList.toggle("is-on", on); b.setAttribute("aria-pressed", String(on)); });
    box.querySelectorAll("[data-span]").forEach(b => b.classList.toggle("is-on", b.dataset.span === `${val("start")}|${val("end")}`));
    // Ueberschneidung nur sagen, nicht verbieten
    const w = box.querySelector(".dp-warn"), date = val("date") || iso, a = val("start"), z = val("end");
    const hit = a && z && z > a && dpDayItems(date).find(x => x.start && x.end && x.ref !== ref && x.start < z && x.end > a);
    w.hidden = !hit;
    w.textContent = hit ? `Überschneidet sich mit ${hit.title} (${dpSpan(hit.start, hit.end)}).` : "";
  };
  let len = start && end ? hmToMin(end) - hmToMin(start) : 60, lastStart = start;
  box.oninput = (e) => {
    const id = (e.target.id || "").replace("dpf-", "");
    dpShowErr(box, id, "");
    if (id === "title" && !kindChosen) kind = dpGuessKind(val("title"));
    if (id === "start" && val("start")) {                                                          // Ende wandert mit
      if (val("end") && lastStart) $("end").value = minToHm(Math.min(23 * 60 + 59, hmToMin(val("start")) + Math.max(15, len)));
      lastStart = val("start");
      dpShowErr(box, "end", "");
    }
    if (id === "end" && val("end") && val("start")) len = hmToMin(val("end")) - hmToMin(val("start"));
    if (id === "from" && val("from") > val("to")) $("to").value = val("from");
    paint();
  };
  box.onclick = (e) => {
    const k = e.target.closest("[data-kind]"), s = e.target.closest("[data-span]");
    if (k) { kind = k.dataset.kind; kindChosen = true; paint(); return; }
    if (s) { const [a, b] = s.dataset.span.split("|"); $("start").value = a; $("end").value = b; lastStart = a; len = hmToMin(b) - hmToMin(a); dpShowErr(box, "start", ""); dpShowErr(box, "end", ""); paint(); return; }
    if (e.target.closest("[data-dpf=save]")) save();
    if (e.target.closest("[data-dpf=del]")) remove();
  };
  paint();

  function done(label, text) { box.onclick = box.oninput = null; close(); dpCommit(label, base, draft, text); }
  function remove() {
    if (isShift) { dpRemember(draft, iso); dpSetShifts(draft, iso, list.filter(s => s !== cur)); done("Arbeit gelöscht", `${dpFmtDate(iso)}, ${dpSpan(cur.start, cur.end)}`); return; }
    if (dpIsRosterEvent(cur)) dpRemember(draft, iso);
    draft.events = draft.events.filter(x => x !== cur);
    done("Termin gelöscht", `${dpFmtDate(iso)}, ${cur.title}`);
  }
  function save() {
    const errs = [], bad = (f, t) => errs.push([f, t]), today = isoToday();
    const a = val("start"), z = val("end");
    box.querySelectorAll(".dp-field").forEach(f => dpShowErr(box, f.dataset.field, ""));
    if (type === "holiday") {
      const from = val("from"), to = val("to");
      if (!from || from < today) bad("from", "Bitte einen Tag ab heute wählen.");
      if (!to || to < from) bad("to", "Der letzte Tag liegt vor dem ersten.");
      else if (from && daysBetweenIso(from, to) > 60) bad("to", "Das sind mehr als 60 Tage. Bitte prüfen.");
      if (!errs.length) {
        draft.dayStatus = draft.dayStatus || {};
        for (let d = from; d <= to; d = isoAddDays(d, 1)) { dpRemember(draft, d); draft.dayStatus[d] = { kind: "urlaub" }; }
        done("Urlaub eingetragen", from === to ? dpFmtDate(from) : `${dpFmtDate(from)} bis ${dpFmtDate(to)}`);
        return;
      }
    } else {
      if (!a && (isShift || z || kind === "schule")) bad("start", "Bitte eine Uhrzeit eintragen.");
      if (isShift && !z) bad("end", "Bitte eine Uhrzeit eintragen.");
      if (a && z && z <= a) bad("end", "Das Ende liegt vor dem Beginn.");
      if (isShift && a && list.some(s => s !== cur && s.start === a && s.end === z)) bad("start", "Diese Schicht steht schon da.");
      if (!isShift) {
        const date = val("date"), tr = val("travel");
        if (!val("title")) bad("title", "Bitte kurz eintragen, was ansteht.");
        if (!date) bad("date", "Bitte einen Tag wählen.");
        else if (date < today) bad("date", "Dieser Tag ist schon vorbei.");
        if (tr && !(/^\d{1,3}$/.test(tr) && +tr <= 240)) bad("travel", "Bitte Minuten von 0 bis 240, oder leer lassen.");
      }
    }
    if (errs.length) {
      errs.forEach(([f, t]) => dpShowErr(box, f, t));
      $(errs[0][0]).focus();
      return;
    }
    if (isShift) {
      const s = { ...(cur || {}), start: a, end: z, label: val("place") ? `Arbeit (${val("place")})` : place || !cur ? "Arbeit" : cur.label || "Arbeit" };
      dpRemember(draft, iso);
      dpSetShifts(draft, iso, [...list.filter(x => x !== cur), s]);
      done(cur ? "Arbeit geändert" : "Arbeit eingetragen", `${dpFmtDate(iso)}, ${dpSpan(a, z)}`);
      return;
    }
    const date = val("date"), fresh = { date, title: val("title"), kind, start: a || null, end: z || null, travelMin: val("travel") === "" ? null : Number(val("travel")) };
    if (cur && dpIsRosterEvent(cur)) dpRemember(draft, iso);
    if (cur && cur.date === date) Object.assign(cur, fresh);
    else if (cur) { draft.events = draft.events.filter(x => x !== cur); draft.events.push({ ...cur, ...fresh, id: dpIsRosterEvent(cur) ? eventFromForm(fresh).id : cur.id }); }
    else (draft.events = draft.events || []).push(eventFromForm(fresh));
    done(cur ? "Termin geändert" : "Termin eingetragen", `${dpFmtDate(date)}, ${fresh.title}`);
  }
}

function dpSetShifts(plan, iso, list) {
  plan.shifts = plan.shifts || {};
  if (list.length) plan.shifts[iso] = list.slice().sort(dpByStart); else delete plan.shifts[iso];
}
/** Vor einer Aenderung von Hand merken, was der Dienstplan sagte: dann erkennt das naechste PDF den Tag als "von dir geändert". */
function dpRemember(plan, iso) {
  plan.rosterSeen = plan.rosterSeen || {};
  if (plan.rosterSeen[iso] === undefined) plan.rosterSeen[iso] = dpSig(dpStoredState(plan, iso));
}

/** Entwurf speichern; sobald der neue Plan da ist, sagt die Meldung, wie viele Einheiten gewandert sind. */
function dpCommit(label, base, draft, text) {
  const before = dpPlanSnapshot();
  PLAN_AFTER = () => { dpCheckMoved(true); return dpMovedText(dpMovedUnits(before, dpPlanSnapshot(before.today))); };
  return applyPlanDraft(label, base, draft, { text });
}
function dpDeleteStatus(iso) {
  const base = fxClone(planInputs()), draft = fxClone(base), kind = ((draft.dayStatus || {})[iso] || {}).kind;
  if (!kind) return;
  dpRemember(draft, iso);
  delete draft.dayStatus[iso];
  dpCommit(`${DP_KIND_LABEL[kind] || kind} gelöscht`, base, draft, dpFmtDate(iso));
}
function dpToggleRest(iso) {
  const base = fxClone(planInputs()), draft = fxClone(base), st = draft.settings = draft.settings || {}, on = !(st.restDays || []).includes(iso);
  st.restDays = on ? [...(st.restDays || []), iso].sort() : st.restDays.filter(d => d !== iso);
  dpCommit(on ? "Tag frei genommen" : "Wieder ein Trainingstag", base, draft, dpFmtDate(iso));
}
function dpMovedText(moved) {
  if (!moved.length) return "Dein Training bleibt, wie es war.";
  const m = moved[0], first = m.from && m.to && m.from !== m.to ? `${m.title}: ${dpFmtDate(m.from)} → ${dpFmtDate(m.to)}` : "";
  return first && moved.length === 1 ? first : `${moved.length === 1 ? "Eine Einheit ist" : `${moved.length} Einheiten sind`} gewandert${first ? `, z. B. ${first}` : ""}.`;
}

/* ---------------------------------------------------------------------------
   Neuer Dienstplan: PDFs lesen, "Was ist neu?", uebernehmen
   --------------------------------------------------------------------------- */

async function dpReadFiles(files) {
  if (!files.length || DPUI.reading) return;
  Object.assign(DPUI, { reading: true, status: files.length > 1 ? `${files.length} PDFs werden gelesen …` : "PDF wird gelesen …", statusTone: "" });
  renderTab("dienstplan");
  const kz = dpSettings().kuerzel || "WL", good = [], bad = [];
  for (const file of files) {
    try {
      const days = dpParseDienstplanItems(await dpExtractPdfPages(file), kz);
      if (days.length) good.push({ name: file.name, stamp: file.lastModified, days }); else bad.push(`„${file.name}“ ist kein Dienstplan, den ich lesen kann.`);
    } catch (err) {
      bad.push(/PDF-Bibliothek/.test(String(err && err.message)) ? "Zum Lesen brauche ich kurz Internet. Bitte gleich nochmal versuchen." : `„${file.name}“ lässt sich nicht öffnen.`);
    }
  }
  // Ein zweites PDF kommt dazu, solange das erste noch nicht uebernommen ist
  const prev = good.length && DPUI.review, all = [...(prev ? prev.files.filter(f => !good.some(g => g.name === f.name)) : []), ...good];
  const days = dpCombineFiles(all), fresh = new Set(good.flatMap(g => g.days.map(d => d.date)));
  DPUI.reading = false;
  if (days.length && !days.some(d => d.shifts.length || d.events.length || d.status)) bad.push(`Dein Kürzel ${kz} kommt in dem PDF nicht vor. Stimmt es? Du kannst es unter Einstellungen → Erweitert ändern.`);
  else if (days.length) DPUI.review = { days, files: all, take: Object.fromEntries(Object.entries(prev ? prev.take : {}).filter(([d]) => !fresh.has(d))) };
  DPUI.status = [...new Set(bad)].join(" ");
  DPUI.statusTone = bad.length ? "warn" : "";
  if (ACTIVE_TAB !== "dienstplan") { renderTab("dienstplan"); return; }
  renderTab("dienstplan");
  const el = document.getElementById(DPUI.review ? "dp-review" : "dp-import");
  if (el) el.scrollIntoView({ behavior: document.documentElement.classList.contains("th-calm") ? "auto" : "smooth", block: "start" });
}

function dpImportCardHtml() {
  return `
    <section class="card" id="dp-import">
      <div class="card-head"><span class="card-title">Neuer Dienstplan</span></div>
      <label class="btn-big ${DPUI.review ? "" : "is-primary"} dp-file${DPUI.reading ? " is-busy" : ""}">${DPUI.reading ? '<i class="spin"></i>Wird gelesen …' : `${icon("upload", 20)}PDF auswählen`}
        <input type="file" id="dp-upload" accept=".pdf,application/pdf" multiple ${DPUI.reading ? "disabled" : ""}></label>
      <p class="card-note dp-status ${DPUI.statusTone === "warn" ? "is-warn" : ""}" id="dp-upload-status" role="status">${escapeHtml(DPUI.status || "Auch mehrere auf einmal. Du siehst zuerst, was sich ändert.")}</p>
    </section>`;
}

const dpTake = (c) => (c.date in DPUI.review.take ? DPUI.review.take[c.date] : !c.mine);
const DP_GROUPS = [["geaendert", "Geändert"], ["neu", "Neu"], ["entfaellt", "Entfällt"]];

function dpReviewRowHtml(c) {
  const on = dpTake(c), from = dpStateText(c.from), to = dpStateText(c.to), both = c.type !== "neu" || c.mine;
  const note = [c.mine ? (on ? "Du hattest den Tag selbst geändert." : `Von dir geändert, bleibt so.${c.seenNew ? " Der Dienstplan ist aber auch neu." : ""}`) : on ? "" : "Wird nicht übernommen.", c.twice ? "Steht in zwei PDFs verschieden, die neuere Datei zählt." : ""].filter(Boolean).join(" ");
  return `<button type="button" class="dp-chg t-${c.type}${on ? " is-on" : ""}" role="switch" aria-checked="${on}" data-dp="take" data-date="${c.date}" data-anchor="chg-${c.date}">
      <span class="dp-chg-day">${dpFmtDate(c.date)}</span>
      <span class="dp-chg-what">${both ? `<span class="${on ? "is-old" : "is-win"}">${dpNb(from)}</span><span class="dp-arrow" aria-label="wird zu">→</span>` : ""}<span class="${on ? "is-win" : "is-old"}">${dpNb(c.type === "entfaellt" ? "frei" : to)}</span>${note ? `<small>${escapeHtml(note)}</small>` : ""}</span>
      <span class="dp-check">${on ? icon("check", 16) : ""}</span></button>`;
}

function dpReviewHtml() {
  if (!DPUI.review) return "";
  const diff = dpDiffDays(planInputs(), DPUI.review.days), own = diff.changes.filter(c => c.mine), rest = diff.changes.filter(c => !c.mine);
  const n = diff.changes.filter(dpTake).length;
  const group = (key, label, list) => (!list.length ? "" : `<details class="dp-grp" data-dkey="dp-grp-${key}" open><summary><b>${label}</b><span class="dp-count">${list.length}</span>${icon("down", 18)}</summary><div class="dp-chgs${key === "neu" && list.length > 6 ? " is-many" : ""}">${list.map(dpReviewRowHtml).join("")}</div></details>`);
  const hints = diff.hints.length ? `<details class="dp-grp" data-dkey="dp-grp-hints" ${diff.hints.length <= 4 ? "open" : ""}><summary><b>Notizen für alle</b><span class="dp-count">${diff.hints.length}</span>${icon("down", 18)}</summary><div class="dp-chgs">${diff.hints.map(h => `<div class="dp-chg is-hint"><span class="dp-chg-day">${dpFmtDate(h.date)}</span><span class="dp-chg-what"><span>${escapeHtml(h.title)}${h.start ? ` ${escapeHtml(dpSpan(h.start, h.end))}` : ""}</span></span>${h.start ? `<button type="button" class="btn-small" data-dp="hint" data-date="${h.date}" data-start="${h.start}">Als Termin</button>` : ""}</div>`).join("")}</div></details>` : "";
  const same = diff.same.length ? `<details class="dp-grp is-quiet" data-dkey="dp-grp-same"><summary><b>Bleibt gleich</b><span class="dp-count">${diff.same.length}</span>${icon("down", 18)}</summary><p class="dp-same">${diff.same.filter(s => s.state.shifts.length || s.state.events.length || s.state.status).map(s => `<span>${dpFmtDate(s.date)} ${escapeHtml(dpStateText(s.state))}</span>`).join("")}</p></details>` : "";
  const over = !diff.changes.length && !diff.same.length;
  return `
    <section class="card dp-review" id="dp-review">
      <div class="card-head"><span class="card-title">Was ist neu?</span>${diff.until ? `<span class="card-note">${DPUI.review.files.length > 1 ? `${DPUI.review.files.length} PDFs, ` : ""}bis ${dpFmtDate(diff.until)}</span>` : ""}</div>
      ${over ? `<p class="dp-none">Alle Tage in dieser PDF sind schon vorbei.</p>` : diff.changes.length ? "" : `<p class="dp-none">${icon("check", 20)}Nichts Neues. Alles ist schon eingetragen.</p>`}
      ${DP_GROUPS.map(([key, label]) => group(key, label, rest.filter(c => c.type === key))).join("")}
      ${group("mine", "Von dir geändert", own)}
      ${hints}${same}
      <div class="dp-bar">
        <button type="button" class="btn-big is-primary" data-dp="accept">${n ? `Übernehmen (${n})` : "Fertig"}</button>
        ${diff.changes.length ? `<button type="button" class="btn-big" data-dp="discard">Verwerfen</button>` : ""}
      </div>
    </section>`;
}

/** "2 neu, 1 geändert, 1 entfällt" */
function dpCountText(log) {
  return [[log.added, "neu"], [log.changed, "geändert"], [log.removed, log.removed && log.removed.length > 1 ? "entfallen" : "entfällt"]].filter(([l]) => l && l.length).map(([l, t]) => `${l.length} ${t}`).join(", ");
}

function dpAccept() {
  const r = DPUI.review;
  if (!r) return;
  const take = (c) => (c.date in r.take ? r.take[c.date] : !c.mine), now = new Date();
  const log = dpApplyDays(fxClone(planInputs()), r.days, take, { now }), text = dpCountText(log);
  Object.assign(DPUI, { review: null, status: "", statusTone: "" });
  if (!text) {                                                       // nichts Neues: nur merken, bis wann der Plan bekannt ist
    if (!editOverrides({ quiet: true }, o => { o.__plan = o.__plan || { version: 1 }; dpApplyDays(o.__plan, r.days, take, { now }); })) renderTab("dienstplan");
    toast({ kind: "ok", key: "plan", title: "Dienstplan ist aktuell" });
    return;
  }
  dpSnapWrite({ at: log.at, before: dpPlanSnapshot() });
  PLAN_AFTER = () => { const m = dpCheckMoved(true); return m ? dpMovedText(m) : ""; };
  applyPlanChange("Dienstplan übernommen", plan => { dpApplyDays(plan, r.days, take, { now }); }, { text: `${text}.` });
  const el = document.getElementById("dp-last");
  if (el && ACTIVE_TAB === "dienstplan") el.scrollIntoView({ block: "center" });
}

function dpHintToEvent(date, start) {
  const diff = DPUI.review && dpDiffDays(planInputs(), DPUI.review.days), h = diff && diff.hints.find(x => x.date === date && x.start === start);
  if (!h) return;
  const base = fxClone(planInputs()), draft = fxClone(base);
  // Fahrzeit wie zur Arbeit: der Termin ist dort (liegt er vor der Schicht, muss er frueher los)
  (draft.events = draft.events || []).push(eventFromForm({ date, title: h.title, kind: dpGuessKind(h.title), start, end: h.end || minToHm(Math.min(23 * 60 + 59, hmToMin(start) + 60)), travelMin: dpSettings().travelMin }));
  dpCommit("Termin eingetragen", base, draft, `${dpFmtDate(date)}, ${h.title}`);
}

/* ---------- Letzte Aenderung und was dadurch gewandert ist ---------- */

function dpSnapRead() { try { return JSON.parse(localStorage.getItem(DP_SNAP_KEY) || "null"); } catch { return null; } }
function dpSnapWrite(s) { try { if (s) localStorage.setItem(DP_SNAP_KEY, JSON.stringify(s)); else localStorage.removeItem(DP_SNAP_KEY); } catch { /* ohne Vergleich */ } }

/** Vergleicht den Plan von vor dem Einlesen mit dem jetzigen. sure = der neue Plan ist sicher da; sonst entscheidet das Alter der Daten. */
function dpCheckMoved(sure = false) {
  const s = dpSnapRead(), last = planInputs().lastImport;
  if (!s) return null;
  if (!last || last.at !== s.at || Date.now() - new Date(s.at).getTime() > 3 * 86400000) { dpSnapWrite(null); return null; }
  if (s.moved) return s.moved;
  if (!s.before) { dpSnapWrite(null); return null; }
  if (!PLAN_DATA || !(sure || (PRISTINE_DATA && PRISTINE_DATA.syncedAt && new Date(PRISTINE_DATA.syncedAt).getTime() > new Date(s.at).getTime() + 90000))) return null;
  const moved = dpMovedUnits(s.before, dpPlanSnapshot(s.before.today));
  dpSnapWrite({ at: s.at, moved });
  renderTab("dienstplan");
  return moved;
}

function dpLastChangeHtml() {
  const last = planInputs().lastImport, at = last && new Date(last.at);
  if (!last || Number.isNaN(at.getTime()) || Date.now() - at.getTime() > 21 * 86400000) return "";
  const s = dpSnapRead(), mine = s && s.at === last.at ? s : null, fresh = Date.now() - at.getTime() < 86400000;
  const rows = [...(last.changed || []), ...(last.added || []), ...(last.removed || [])];
  const line = (x) => (typeof x === "string" ? `<li><b>${dpFmtDate(x)}</b></li>` : `<li><b>${dpFmtDate(x.date)}</b><span>${x.from && x.from !== "frei" ? `<s>${dpNb(x.from)}</s> → ` : ""}${dpNb(x.to || "")}</span></li>`);
  const move = (m) => `<li><b>${escapeHtml(m.title)}</b><span>${m.from && m.to ? (m.from === m.to ? `${dpFmtDate(m.to)} ${m.fromTime} → ${m.toTime}` : `${dpFmtDate(m.from)} → ${dpFmtDate(m.to)}${m.toTime ? `, ${m.toTime}` : ""}`) : m.to ? `neu am ${dpFmtDate(m.to)}` : `entfällt am ${dpFmtDate(m.from)}`}</span></li>`;
  const more = (n) => (n > 6 ? `<li class="is-more">und ${n - 6} weitere</li>` : "");
  return `
    <details class="card fold-card" id="dp-last" data-dkey="dp-last-${escapeHtml(last.at)}" ${fresh ? "open" : ""}>
      <summary class="card-head"><span class="card-title">Letzte Änderung</span><span class="card-note">${at.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })}</span>${icon("down", 18)}</summary>
      <ul class="dp-list">${rows.slice(0, 6).map(line).join("")}${more(rows.length)}</ul>
      ${mine && mine.moved ? (mine.moved.length ? `<div class="sheet-label">Dadurch gewandert</div><ul class="dp-list">${mine.moved.slice(0, 6).map(move).join("")}${more(mine.moved.length)}</ul>` : `<p class="card-note">Dein Training bleibt, wie es war.</p>`)
        : mine && Date.now() - at.getTime() < 15 * 60000 ? `<p class="card-note dp-wait"><i class="spin"></i>Der Trainingsplan wird neu berechnet …</p>` : ""}
    </details>`;
}

/* ---------------------------------------------------------------------------
   Einstellungen: eine Liste, geprueft, gespeichert wird nur, was sich geaendert hat.
   Leeres Feld = der alte Wert bleibt; nur bei auto: true heisst leer "automatisch".
   --------------------------------------------------------------------------- */

const DP_SET = [
  { key: "travelMin", label: "Fahrzeit zur Arbeit", unit: "min", type: "int", min: 0, max: 240, hint: "eine Strecke" },
  { key: "longRunMaxKm", label: "Langer Lauf höchstens", unit: "km", type: "num", min: 10, max: 60 },
  { key: "runScalePct", label: "Laufumfang", unit: "%", type: "range", min: 50, max: 130, step: 5 },
  { head: "Wettkampf" },
  { key: "raceName", label: "Name", type: "text", max: 40, wide: true },
  { key: "raceDate", label: "Datum", type: "date" },
  { key: "raceDistanceKm", label: "Strecke", unit: "km", type: "num", min: 1, max: 500 },
  { head: "Zwischenziel" },
  { key: "bRace.name", label: "Name", type: "text", max: 60, wide: true },
  { key: "bRace.date", label: "Datum", type: "date" },
  { key: "bRace.start", label: "Start", type: "time" },
  { key: "bRace.km", label: "Strecke", unit: "km", type: "num", min: 1, max: 500 },
  { more: true },
  { key: "kuerzel", label: "Dein Kürzel im Dienstplan", type: "kuerzel" },
  { key: "ftpW", label: "FTP Rad", unit: "W", type: "int", min: 80, max: 500, auto: true, hint: "leer = von Garmin" },
  { key: "ref5kSec", label: "5-km-Zeit", type: "mmss", auto: true, hint: "z. B. 21:30, leer = von Garmin" },
  { key: "hardFrom", label: "Harte Einheiten erst ab", type: "date", auto: true, hint: "leer = sofort" },
  { key: "coreSessions", label: "Core pro Woche", type: "select", number: true, options: [["0", "gar nicht"], ["1", "1-mal"], ["2", "2-mal"]] },
  { key: "planMode", label: "Planart", type: "select", options: [["allrounder", "Laufen, Rad und Kraft"], ["classic", "Alter Ultra-Plan"]] },
  { key: "garminWorkouts", label: "Intervalle und lange Läufe auf die Uhr legen", type: "check", def: true },
  { key: "miniSessions", label: "Kleine Zusatz-Übungen (Wandsitzen, Waden, Stairmaster)", type: "check", def: true },
  { key: "gymOnLateShift", label: "Studio auch bei Spätschicht", type: "check" },
  { key: "returnRamp", label: "Nach Krankheit schneller steigern", type: "check", on: "fast", off: "normal" },
  { key: "includeLongRide", label: "Langes Rad einmal pro Woche", type: "check" },
  { key: "includeLegStabi", label: "Bein-Stabi einplanen", type: "check" },
  { key: "includeLegSupersets", label: "Bein-Supersätze einplanen", type: "check" },
];
const dpGet = (obj, key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
const dpMmss = (sec) => (sec ? `${Math.floor(sec / 60)}:${dpPad(Math.round(sec % 60))}` : "");

function dpSetFieldHtml(f, st) {
  const v = dpGet(st, f.key), id = `dp-set-${f.key.replace(".", "-")}`, attrs = `id="${id}" data-set="${f.key}"`;
  const err = DPUI.errors[f.key], tail = `${f.hint ? `<small class="dp-hint">${escapeHtml(f.hint)}</small>` : ""}<p class="dp-err" role="alert" ${err ? "" : "hidden"}>${escapeHtml(err || "")}</p>`;
  if (f.type === "check") {
    const on = f.on ? v === f.on : v === undefined || v === null ? !!f.def : !!v;
    return `<label class="dp-tick" data-field="${f.key}"><input type="checkbox" ${attrs} ${on ? "checked" : ""}><span>${escapeHtml(f.label)}</span></label>`;
  }
  let input;
  if (f.type === "select") input = `<select ${attrs} class="text-input">${f.options.map(([k, l]) => `<option value="${k}" ${String(v) === k ? "selected" : ""}>${escapeHtml(l)}</option>`).join("")}</select>`;
  else if (f.type === "range") input = `<div class="dp-range"><input type="range" ${attrs} min="${f.min}" max="${f.max}" step="${f.step}" value="${escapeHtml(v)}"><output for="${id}">${escapeHtml(v)} %</output></div>`;
  else {
    const value = v == null || v === "" ? "" : f.type === "mmss" ? dpMmss(v) : f.type === "num" ? String(v).replace(".", ",") : v;
    const type = f.type === "date" || f.type === "time" ? f.type : "text", mode = { int: "numeric", num: "decimal" }[f.type];
    input = `<span class="dp-unit" ${f.unit ? `data-unit="${f.unit}"` : ""}><input type="${type}" ${attrs} class="text-input" value="${escapeHtml(value)}" autocomplete="off" ${mode ? `inputmode="${mode}"` : ""} ${f.type === "text" ? `maxlength="${f.max}"` : f.type === "kuerzel" ? 'maxlength="4"' : ""} ${f.auto ? 'placeholder="automatisch"' : ""} ${err ? 'aria-invalid="true"' : ""}></span>`;
  }
  return `<div class="dp-field${f.wide || f.type === "range" ? " is-wide" : ""}" data-field="${f.key}"><label class="field-label" for="${id}">${escapeHtml(f.label)}</label>${input}${tail}</div>`;
}

/** Eingabe pruefen -> {skip} (leer: alter Wert bleibt) | {error} | {value} */
function dpReadField(f, el) {
  if (f.type === "check") return { value: f.on ? (el.checked ? f.on : f.off) : el.checked };
  const raw = String(el.value).trim();
  if (el.validity && el.validity.badInput) return { error: "Bitte vollständig ausfüllen." };
  if (!raw) return f.auto ? { value: null } : { skip: true };
  if (f.type === "int" || f.type === "num" || f.type === "range") {
    const n = /^\d+([.,]\d+)?$/.test(raw) ? Number(raw.replace(",", ".")) : NaN;
    if (!Number.isFinite(n) || n < f.min || n > f.max || (f.type === "int" && !Number.isInteger(n))) return { error: `Bitte eine Zahl von ${f.min} bis ${f.max}.` };
    return { value: n };
  }
  if (f.type === "mmss") {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(raw), sec = m ? +m[1] * 60 + +m[2] : 0;
    return m && +m[2] < 60 && sec >= 720 && sec <= 3000 ? { value: sec } : { error: "Bitte so eintragen: 21:30 (Minuten:Sekunden)." };
  }
  if (f.type === "kuerzel") return /^[A-ZÄÖÜ]{2,4}$/i.test(raw) ? { value: raw.toUpperCase() } : { error: "Bitte 2 bis 4 Buchstaben, z. B. WL." };
  if (f.type === "date" && raw < isoToday() && f.key !== "hardFrom") return { error: "Dieser Tag ist schon vorbei." };
  return { value: f.number ? Number(raw) : raw };
}

function dpSettingsHtml() {
  const st = dpSettings(), cut = DP_SET.findIndex(f => f.more);
  const list = (arr) => `<div class="dp-form">${arr.map(f => (f.head ? `<h3 class="dp-head">${escapeHtml(f.head)}${f.head === "Zwischenziel" && st.bRace && st.bRace.date && st.bRace.date === st.raceDate ? ' <small class="dp-hint">gerade derselbe Lauf</small>' : ""}</h3>` : dpSetFieldHtml(f, st))).join("")}</div>`;
  return `
    <details class="card fold-card" id="dp-settings" data-dkey="dp-settings">
      <summary class="card-head"><span class="card-title">Einstellungen</span><span class="card-note">Fahrzeit, Laufumfang, Wettkampf</span>${icon("down", 18)}</summary>
      ${list(DP_SET.slice(0, cut))}
      <details class="dp-adv" id="dp-advanced" data-dkey="dp-advanced"><summary>Erweitert${icon("down", 18)}</summary>${list(DP_SET.slice(cut + 1))}</details>
    </details>`;
}

/** Geaenderte Felder (Einstellungen und Telegram) */
function dpChangedFields() {
  return [...document.querySelectorAll("#tab-dienstplan [data-set]")].filter(el => !el.dataset.done && fieldValue(el) !== fieldDefault(el));
}
function dpUpdateDirty() {
  DPUI.dirty = dpChangedFields().length > 0;
  const bar = document.getElementById("dp-dirty-bar");
  if (bar) bar.hidden = !DPUI.dirty;
}

function dpSaveSettings() {
  const panel = document.getElementById("tab-dienstplan"), fields = dpChangedFields(), set = {}, errors = {};
  fields.forEach(el => {
    const f = DP_SET.find(x => x.key === el.dataset.set) || TG_SET.find(x => x.key === el.dataset.set);
    const r = dpReadField(f, el);
    if (r.error) errors[f.key] = r.error; else if (!r.skip) set[f.key] = r.value;
  });
  panel.querySelectorAll("[data-field]").forEach(x => dpShowErr(panel, x.dataset.field, errors[x.dataset.field] || ""));
  DPUI.errors = errors;
  const first = Object.keys(errors)[0];
  if (first) {
    const el = panel.querySelector(`[data-set="${first}"]`);
    for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
    el.focus();
    el.scrollIntoView({ block: "center" });
    return;
  }
  const base = fxClone(planInputs()), draft = fxClone(base), st = draft.settings = draft.settings || {}, b = {};
  Object.entries(set).forEach(([key, value]) => {
    const [a, c, d] = key.split(".");
    if (a === "bRace") b[c] = value;
    else if (a === "telegram") { const t = st.telegram = { ...tgSettings(), ...(st.telegram || {}) }; t[c] = { ...t[c], [d]: value }; }
    else st[a] = value;
  });
  if (Object.keys(b).length) {
    const old = st.bRace || {}, next = { ...old, ...b };
    // Anderes Rennen: Beschreibung, Rundenlaenge und Dauer des alten passen nicht mehr
    if (b.name && old.name && b.name !== old.name) ["detail", "lapKm", "durationMin"].forEach(k => delete next[k]);
    else if (b.date && old.date && b.date !== old.date) delete next.detail;
    if (!next.date) { dpShowErr(panel, "bRace.date", "Bitte auch das Datum eintragen."); DPUI.errors = { "bRace.date": "Bitte auch das Datum eintragen." }; return; }
    if (!next.name) next.name = "Zwischenziel";
    st.bRace = next;
  }
  fieldsDone(panel);
  DPUI.dirty = false;
  const n = Object.keys(set).length;
  if (!n || !dpCommit("Einstellungen gespeichert", base, draft, n === 1 ? "1 Änderung." : `${n} Änderungen.`)) renderTab("dienstplan");
}
function dpResetSettings() {
  fieldsDone(document.getElementById("tab-dienstplan"));
  DPUI.dirty = false;
  DPUI.errors = {};
  renderTab("dienstplan");
}

/* ---------------------------------------------------------------------------
   Kalender-Datei (.ics)
   --------------------------------------------------------------------------- */

function dpReadIcs(text) {
  const p = planInputs(), today = isoToday(), all = parseIcsEvents(text);
  const list = all.filter(x => x.start && x.date >= today).map(x => {
    const dup = (p.events || []).some(o => o.date === x.date && o.start === x.start && (o.title === x.title || o.end === x.end))
      || ((p.shifts || {})[x.date] || []).some(s => s.start === x.start && (s.end === x.end || /^arbeit/i.test(x.title)));
    return { ...x, dup, checked: !dup && !/^Training: /.test(x.title) };
  });
  DPUI.ics = { list, allDay: all.filter(x => x.allDay && x.date >= today).length, series: all.filter(x => x.recurring && x.date < today).map(x => x.title) };
}

function dpIcsHtml() {
  const r = DPUI.ics;
  if (!r) return "";
  const fresh = r.list.map((e, i) => ({ ...e, i })).filter(e => !e.dup), dups = r.list.length - fresh.length;
  const notes = [dups ? `${dups} stehen schon in deinem Plan.` : "", r.allDay ? `${r.allDay} ganztägige ohne Uhrzeit werden nicht gelesen.` : "",
    r.series.length ? `Serien kann ich nicht auflösen: ${r.series.slice(0, 3).map(t => `„${t}“`).join(", ")}. Trag die Tage bitte im Kalender oben ein.` : ""].filter(Boolean).join(" ");
  return `
    <div id="dp-ics-review" class="dp-ics" data-keep-scope="ics">
      ${notes ? `<p class="card-note">${escapeHtml(notes)}</p>` : ""}
      ${fresh.length ? `<div class="dp-chgs">${fresh.map(e => `<label class="dp-tick"><input type="checkbox" data-ics="${e.i}" ${e.checked ? "checked" : ""}><span><b>${dpFmtDate(e.date)} ${escapeHtml(dpSpan(e.start, e.end))}</b> ${escapeHtml(e.title)}${e.recurring ? " (Serie: nur dieser Tag)" : ""}</span></label>`).join("")}</div>
        <button type="button" class="btn-big is-primary" data-dp="ics-accept">Ausgewählte eintragen</button>` : `<p class="dp-none">Keine neuen Termine in der Datei.</p>`}
      <button type="button" class="link-btn" data-dp="ics-close">Schließen</button>
    </div>`;
}
function dpAcceptIcs() {
  const chosen = DPUI.ics.list.filter(x => x.checked);
  if (!chosen.length) { toast({ kind: "info", title: "Nichts ausgewählt" }); return; }
  const base = fxClone(planInputs()), draft = fxClone(base);
  draft.events = draft.events || [];
  chosen.forEach(x => draft.events.push({
    ...eventFromForm({ date: x.date, start: x.start, end: x.end, title: x.title, kind: dpGuessKind(x.title), travelMin: /online|digital|webinar|zoom|teams|video/i.test(`${x.location} ${x.title}`) ? 0 : null }),
    note: x.location || "",
  }));
  DPUI.ics = null;
  dpCommit(chosen.length === 1 ? "1 Termin eingetragen" : `${chosen.length} Termine eingetragen`, base, draft, "");
}

function dpCalendarFileHtml() {
  return `
    <details class="card fold-card" data-dkey="dp-ics">
      <summary class="card-head"><span class="card-title">Kalender-Datei</span><span class="card-note">für einen anderen Kalender</span>${icon("down", 18)}</summary>
      <div class="dp-btns">
        <button type="button" class="btn-big" data-dp="ics-export">${icon("download", 18)}Arbeit und Termine</button>
        <button type="button" class="btn-big" data-dp="ics-export-train">${icon("download", 18)}Auch mit Training</button>
        <label class="btn-big dp-file">${icon("upload", 18)}Datei einlesen (.ics)<input type="file" id="dp-ics-file" accept=".ics,text/calendar"></label>
      </div>
      <p class="card-note">TimeTree wird automatisch gefüllt, dafür brauchst du das nicht.</p>
      ${dpIcsHtml()}
    </details>`;
}

/* ---------------------------------------------------------------------------
   Tab
   --------------------------------------------------------------------------- */

function renderDienstplan() {
  const panel = document.getElementById("tab-dienstplan");
  if (!panel || typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE !== "owner") return;
  panel.innerHTML = `
    <div class="page-head"><h2 class="page-title">Arbeit und Termine</h2><div class="page-sub">${escapeHtml(dpNextShiftText())}</div></div>
    ${widgetCols("dienstplan", "today-cols dp-cols", [["calendar", "Kalender", dpCalendarHtml()]], [
      ["import", "Neuer Dienstplan", dpImportCardHtml() + dpReviewHtml()],
      ["change", "Letzte Änderung", dpLastChangeHtml()],
      ["settings", "Einstellungen", dpSettingsHtml()],
      ["telegram", "Telegram", telegramSettingsHtml()],
      ["file", "Kalender-Datei", dpCalendarFileHtml()],
      ["backup", "Sicherung", backupCardHtml()],
    ])}
    <div id="dp-dirty-bar" class="dp-dirty" ${DPUI.dirty ? "" : "hidden"}>
      <button type="button" class="btn-big" data-dp="set-reset">Verwerfen</button>
      <button type="button" class="btn-big is-primary" data-dp="set-save">Speichern</button>
    </div>`;
  setTimeout(() => {
    panel.querySelectorAll(".dp-range").forEach(r => { r.querySelector("output").textContent = `${r.querySelector("input").value} %`; });      // Regler nach dem Neuzeichnen
    dpCheckMoved();
  }, 0);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-dp]");
  if (!b) return;
  const d = b.dataset, act = {
    day: () => dpOpenDay(d.date),
    month: () => {
      const [y, m] = (DPUI.month || isoToday().slice(0, 7)).split("-").map(Number), t = new Date(y, m - 1 + Number(d.n), 1);
      DPUI.month = d.n === "0" ? null : `${t.getFullYear()}-${dpPad(t.getMonth() + 1)}`;
      renderTab("dienstplan");
    },
    take: () => { const c = dpDiffDays(planInputs(), DPUI.review.days).changes.find(x => x.date === d.date); if (c) { DPUI.review.take[d.date] = !dpTake(c); renderTab("dienstplan"); } },
    accept: dpAccept,
    discard: () => { Object.assign(DPUI, { review: null, status: "", statusTone: "" }); renderTab("dienstplan"); },
    hint: () => dpHintToEvent(d.date, d.start),
    "set-save": dpSaveSettings,
    "set-reset": dpResetSettings,
    "ics-export": () => downloadIcs(false),
    "ics-export-train": () => downloadIcs(true),
    "ics-accept": dpAcceptIcs,
    "ics-close": () => { DPUI.ics = null; renderTab("dienstplan"); },
    "backup-save": downloadBackup,
  }[d.dp];
  if (act) act();
});

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "dp-upload") { const files = [...t.files]; t.value = ""; await dpReadFiles(files); }
  else if (t.id === "dp-ics-file" && t.files[0]) {
    const file = t.files[0];
    try { dpReadIcs(await file.text()); } catch { toast({ kind: "warn", title: "Datei nicht lesbar" }); }
    renderTab("dienstplan");
  } else if (t.id === "bk-upload" && t.files[0]) { const file = t.files[0]; t.value = ""; restoreBackup(file); }
  else if (t.dataset && t.dataset.ics && DPUI.ics) DPUI.ics.list[+t.dataset.ics].checked = t.checked;
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (!el.dataset || !el.dataset.set || !el.closest("#tab-dienstplan")) return;
  if (el.type === "range") el.parentElement.querySelector("output").textContent = `${el.value} %`;
  if (DPUI.errors[el.dataset.set]) { delete DPUI.errors[el.dataset.set]; dpShowErr(document.getElementById("tab-dienstplan"), el.dataset.set, ""); }
  dpUpdateDirty();
});
