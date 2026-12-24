/* Zusatzfunktionen rund um den Plan: Telegram-Zeiten, Verletzung, Schuhe, Backup,
   Gewichts-Tagebuch (Kraft), Wettkampf-Countdown. Ergänzt plan.js / plan-ui.js / plan-views.js. */

/* ---------------------------------------------------------------------------
   Telegram-Zeiten (werden vom Sync-Workflow ausgewertet, Berliner Zeit)
   --------------------------------------------------------------------------- */

const TG_DEFAULT = {
  morning: { on: true, time: "05:30" },
  evening: { on: true, time: "20:00" },
  weekly: { on: true, day: 6, time: "20:00" },
};
const TG_DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

function tgSettings() {
  const t = (dpSettings().telegram) || {};
  return {
    morning: { ...TG_DEFAULT.morning, ...(t.morning || {}) },
    evening: { ...TG_DEFAULT.evening, ...(t.evening || {}) },
    weekly: { ...TG_DEFAULT.weekly, ...(t.weekly || {}) },
  };
}

/** Felder wie bei den Einstellungen (js/plan-ui.js: gleiche Pruefung, gleicher Speichern-Knopf) */
const TG_SET = [
  { key: "telegram.morning.on", type: "check", label: "Morgens: was heute ansteht" },
  { key: "telegram.morning.time", type: "time", label: "Uhrzeit morgens" },
  { key: "telegram.evening.on", type: "check", label: "Abends: was morgen ansteht" },
  { key: "telegram.evening.time", type: "time", label: "Uhrzeit abends" },
  { key: "telegram.weekly.on", type: "check", label: "Rückblick auf die Woche" },
  { key: "telegram.weekly.day", type: "select", number: true, label: "Tag", options: TG_DAYS.map((d, i) => [String(i), d]) },
  { key: "telegram.weekly.time", type: "time", label: "Uhrzeit" },
];

function telegramSettingsHtml() {
  const t = tgSettings(), st = { telegram: t }, f = (key) => dpSetFieldHtml(TG_SET.find(x => x.key === `telegram.${key}`), st);
  const on = [t.morning.on ? t.morning.time : "", t.evening.on ? t.evening.time : ""].filter(Boolean).join(" und ");
  return `
    <details class="card fold-card" id="dp-telegram" data-dkey="dp-telegram">
      <summary class="card-head"><span class="card-title">Telegram</span><span class="card-note">${on ? `täglich ${escapeHtml(on)}` : "keine Tagesnachricht"}</span>${icon("down", 18)}</summary>
      <div class="dp-form">${f("morning.on")}${f("morning.time")}${f("evening.on")}${f("evening.time")}${f("weekly.on")}${f("weekly.day")}${f("weekly.time")}</div>
      <p class="card-note">Eine Nachricht kommt meist in den ersten 5 Minuten nach der Uhrzeit. Morgens kommt sie lautlos, damit sie dich nicht weckt.</p>
    </details>`;
}

/* ---------------------------------------------------------------------------
   Verletzung / Beschwerden
   --------------------------------------------------------------------------- */

const INJURY_AREAS = [["knie", "Knie"], ["fuss", "Fuß/Achillessehne"], ["wade", "Wade/Schienbein"],
  ["muskelkater", "Muskelkater"], ["ruecken", "Rücken"], ["sonstiges", "Sonstiges"]];

/** Laufende Beschwerden. Mit einem Enddatum gelten sie als vorbei (der Planer schont am letzten Tag noch). */
function activeInjury() {
  const inj = planInputs().injury;
  if (!inj || !inj.from) return null;
  if (inj.to && inj.to <= isoToday()) return null;
  if (inj.area === "muskelkater" && daysBetweenIso(inj.from, isoToday()) >= 2) return null;      // im Planer zwei Tage, dann von selbst vorbei
  return inj;
}

function injuryRowHtml() {
  const inj = activeInjury(), label = (a) => (INJURY_AREAS.find(x => x[0] === a) || [0, "Beschwerden"])[1];
  if (inj) {
    return `<div class="st-row"><span class="st-ic is-watch">${icon("warn", 20)}</span><span class="st-text"><b>${escapeHtml(label(inj.area))}</b><small>seit ${escapeHtml(pcDayShort(inj.from))} · ${escapeHtml(PC_PAIN_EFFECT[inj.area] || PC_PAIN_EFFECT.sonstiges)}</small></span>${canEdit() ? '<button class="btn-act" type="button" data-inj-end="1">Wieder gut</button>' : ""}</div>`;
  }
  if (!canEdit()) return "";
  return `<details class="st-more" data-dkey="coach-schmerz"><summary>Tut etwas weh?</summary><div class="cq-chips">${INJURY_AREAS.map(([k, l]) => `<button type="button" class="cq-chip" data-inj-start="${k}">${escapeHtml(l)}</button>`).join("")}</div></details>`;
}

function setInjury(area) {
  const label = (INJURY_AREAS.find(x => x[0] === area) || [0, "Beschwerden"])[1];
  return applyPlanChange(`${label} eingetragen`, plan => { plan.injury = { area, from: isoToday(), to: null }; });
}

/** Am selben Tag eingetragen und beendet = nie gewesen; sonst ist heute der letzte Schontag. */
function endInjury() {
  if (!activeInjury()) return false;
  return applyPlanChange("Wieder schmerzfrei", plan => {
    if (plan.injury.from >= isoToday()) delete plan.injury; else plan.injury = { ...plan.injury, to: isoToday() };
  });
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-inj-start], [data-inj-end]");
  if (b && canEdit()) coachConfirm(b.dataset.injStart ? pcPainChange(b.dataset.injStart) : pcPainEndChange());
});

/* ---------------------------------------------------------------------------
   Laufschuhe (Kilometer werden im Sync aus Garmin gezählt)
   --------------------------------------------------------------------------- */

function shoesListFromState(data) {
  const mine = planInputs().shoes || [];
  const computed = (data.planState && data.planState.shoes) || [];
  return mine.map(s => ({ ...s, km: (computed.find(c => c.id === s.id) || {}).km }));
}

function shoesCardHtml(data) {
  const shoes = shoesListFromState(data), edit = canEdit();
  if (!shoes.length && !edit) return "";
  const row = (s) => {
    const limit = s.retireKm || 700, km = typeof s.km === "number" ? s.km : null, pct = km == null ? 0 : clamp(km / limit * 100, 0, 100), old = km != null && km >= 0.9 * limit;
    const body = `
        <span class="shoe-name">${escapeHtml(s.name)}</span>
        <span class="shoe-km">${km == null ? "wird noch gezählt" : `<b>${fmtNum(km, 0)}</b> von ${fmtNum(limit, 0)} km`}</span>
        <span class="shoe-bar"><i class="${old ? "is-old" : ""}" style="width:${pct.toFixed(1)}%"></i></span>
        ${old ? '<span class="shoe-hint">Bald ersetzen: Schau dir die Sohle an.</span>' : ""}`;
    return edit ? `<button type="button" class="shoe" data-shoe="${escapeHtml(s.id)}">${body}</button>` : `<div class="shoe">${body}</div>`;
  };
  const active = shoes.filter(s => !s.retired), gone = shoes.filter(s => s.retired);
  return `
    <section class="card" id="shoes-card">
      <div class="card-head"><h2 class="card-title">Laufschuhe</h2>${edit ? `<button type="button" class="icon-btn wv-add" data-shoe="" aria-label="Neues Paar eintragen">${icon("plus", 22)}</button>` : ""}</div>
      ${active.length ? `<div class="shoes">${active.map(row).join("")}</div>` : '<p class="card-note">Noch kein Paar eingetragen.</p>'}
      ${gone.length ? `<details class="wv-more" data-dkey="shoes-gone"><summary>Ausgemustert (${gone.length})${icon("down", 16)}</summary><div class="shoes">${gone.map(row).join("")}</div></details>` : ""}
    </section>`;
}

/** Blatt: neues Paar (id leer) oder ein vorhandenes aendern */
function openShoeSheet(id) {
  const shoe = (planInputs().shoes || []).find(s => s.id === id);
  if (!canEdit() || (id && !shoe)) return;
  const change = (label, fn) => applyPlanChange(label, plan => { const s = (plan.shoes || []).find(x => x.id === id); if (s) fn(s, plan); });
  openSheet({
    title: shoe ? shoe.name : "Neues Paar",
    html: `
      <form class="wv-form" id="shoe-form">
        <label>Name<input type="text" class="text-input" id="shoe-name" maxlength="60" autocomplete="off" placeholder="Marke und Modell" value="${escapeHtml(shoe ? shoe.name : "")}"></label>
        <label>Getragen ab<input type="date" class="text-input" id="shoe-start" max="${isoToday()}" value="${escapeHtml(shoe ? shoe.startDate : isoToday())}"></label>
        <label>Schon vorher gelaufen (km)<input type="text" inputmode="decimal" class="text-input" id="shoe-startkm" autocomplete="off" value="${fmtNum((shoe && shoe.startKm) || 0)}"></label>
        <label>Ersetzen bei (km)<input type="text" inputmode="numeric" class="text-input" id="shoe-retire" autocomplete="off" value="${(shoe && shoe.retireKm) || 700}"></label>
        <button type="submit" class="btn-big is-primary">Speichern</button>
      </form>
      ${shoe ? `<div class="sheet-actions is-row"><button type="button" class="btn-big" id="shoe-gone">${shoe.retired ? "Wieder benutzen" : "Ausmustern"}</button><button type="button" class="btn-big is-danger" id="shoe-del">${icon("trash", 18)}Löschen</button></div>` : ""}`,
    onMount(el, close) {
      const val = (x) => el.querySelector(x).value.trim(), num = (x) => { const v = val(x).replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); return v === "" ? 0 : Number(v); };
      el.querySelector("#shoe-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = val("#shoe-name"), startDate = val("#shoe-start") || isoToday(), startKm = num("#shoe-startkm"), retireKm = Math.round(num("#shoe-retire"));
        const bad = !name ? "Bitte einen Namen eintragen." : !(startKm >= 0 && startKm <= 3000) ? "Die gelaufenen Kilometer passen nicht." : !(retireKm >= 100 && retireKm <= 3000) ? "„Ersetzen bei“ bitte zwischen 100 und 3.000 km." : "";
        if (bad) { toast({ kind: "warn", key: "shoe", title: "Bitte prüfen", text: bad }); return; }
        close();
        if (shoe) change("Schuh geändert", s => Object.assign(s, { name, startDate, startKm, retireKm }));
        else applyPlanChange(`${name} eingetragen`, plan => { plan.shoes = [...(plan.shoes || []), { id: "s-" + Date.now().toString(36), name, startDate, retireKm, startKm }]; });
      });
      const on = (x, fn) => { const b = el.querySelector(x); if (b) b.addEventListener("click", () => { close(); fn(); }); };
      on("#shoe-gone", () => change(shoe.retired ? "Wieder im Einsatz" : "Ausgemustert", s => { s.retired = !s.retired; }));
      on("#shoe-del", () => change("Schuh gelöscht", (s, plan) => { plan.shoes = plan.shoes.filter(x => x.id !== id); }));
    },
  });
}
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-shoe]"); if (b) openShoeSheet(b.dataset.shoe); });

/* ---------------------------------------------------------------------------
   Backup / Wiederherstellen (alle eigenen Eingaben, als Datei)
   --------------------------------------------------------------------------- */

function backupCardHtml() {
  if (!canEdit()) return "";
  return `
    <details class="card fold-card" id="dp-backup" data-dkey="dp-backup">
      <summary class="card-head"><span class="card-title">Sicherung</span><span class="card-note">alle Eingaben als Datei</span>${icon("down", 18)}</summary>
      <div class="dp-btns">
        <button type="button" class="btn-big" data-dp="backup-save">${icon("download", 18)}Sicherung speichern</button>
        <label class="btn-big dp-file">${icon("upload", 18)}Sicherung einlesen<input type="file" id="bk-upload" accept=".json,application/json"></label>
      </div>
      <p class="card-note">In der Datei steht dein Dienstplan. Bitte nicht weitergeben.</p>
    </details>`;
}

function downloadBackup() {
  const payload = { app: "willis-dashboard", version: 1, exportedAt: new Date().toISOString(), overrides: storeStrip(loadOverrides()) };
  const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `willi-backup-${isoToday()}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast({ kind: "ok", title: "Sicherung gespeichert", text: "Die Datei liegt in deinen Downloads." });
}

/** Nur ergaenzen, was fehlt. Zusammengehoerige Angaben (krank, Verletzung, Zwischenziel, eine Schicht) werden nie halb gemischt. */
const BK_WHOLE = new Set(["sick", "sickHistory", "injury", "bRace", "telegram", "progression", "lastImport", "restDays", "rosterUntil"]);
function backupFill(cur, bak) {
  if (cur === undefined) return fxClone(bak);
  if (fxIsObj(cur) && fxIsObj(bak)) {
    const out = { ...cur };
    Object.keys(bak).forEach(k => { out[k] = k in cur && BK_WHOLE.has(k) ? cur[k] : backupFill(cur[k], bak[k]); });
    return out;
  }
  const key = Array.isArray(cur) && Array.isArray(bak) && cur.length + bak.length ? fxArrayKey([cur, bak]) : null;
  if (key) {
    const have = new Set(cur.map(x => String(x[key]))), add = bak.filter(x => !have.has(String(x[key])));
    return add.length ? [...cur, ...fxClone(add)].sort((a, b) => (key === "date" ? String(a.date).localeCompare(String(b.date)) : 0)) : cur;
  }
  return cur;
}

/** Was steckt drin? [[Bezeichnung, Anzahl]] fuer die Vorschau */
function backupCounts(o) {
  const p = o.__plan || {}, days = Object.keys(o).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)), n = (x) => Object.keys(x || {}).length;
  return [
    ["Arbeitstage", n(p.shifts)], ["Termine", (p.events || []).length], ["Tage mit Haken", days.filter(d => n(o[d].units)).length], ["Notizen", days.filter(d => o[d].note).length],
    ["Gewichte beim Kraft-Training", Object.values(p.weightLog || {}).reduce((s, l) => s + (l || []).length, 0)], ["Körpergewicht", n(p.bodyWeights)], ["Eigene Übungslisten", n(p.library)],
  ];
}
const backupSick = (o) => { const s = (o.__plan || {}).sick; return s && s.from && !s.to; };

/** Datei pruefen, Vorschau zeigen, dann ergaenzen oder ersetzen. Beides laesst sich rueckgaengig machen. */
async function restoreBackup(file) {
  let obj;
  try { obj = JSON.parse(await file.text()); } catch { toast({ kind: "warn", title: "Datei nicht lesbar", text: "Das ist keine Sicherung dieser Seite." }); return; }
  const raw = obj && obj.app === "willis-dashboard" ? obj.overrides : null;
  if (!fxIsObj(raw)) { toast({ kind: "warn", title: "Keine Sicherung dieser Seite" }); return; }
  const bak = storeStrip(raw), have = backupCounts(bak);
  if (!fxIsObj(bak.__plan) || !have.some(([, n]) => n > 0)) { toast({ kind: "warn", title: "Diese Sicherung ist leer", text: "Es wurde nichts geändert." }); return; }
  const now = fxClone(storeStrip(loadOverrides())), filled = backupFill(now, bak), cur = backupCounts(now), plus = backupCounts(filled);
  const when = new Date(obj.exportedAt || NaN), date = Number.isNaN(when.getTime()) ? "" : ` vom ${when.toLocaleDateString("de-DE")}`;
  const canFill = !fxDeepEqual(now, filled);
  openSheet({
    title: `Sicherung${date}`,
    html: `
      <table class="bk-table"><thead><tr><th></th><th>jetzt</th><th>Datei</th></tr></thead><tbody>
        ${have.map(([label, n], i) => (n || cur[i][1] ? `<tr class="${n < cur[i][1] ? "is-less" : ""}"><td>${label}</td><td>${cur[i][1]}</td><td>${n}</td></tr>` : "")).join("")}
      </tbody></table>
      <div class="opt-list">
        <button type="button" class="opt-row" data-bk="fill" ${canFill ? "" : "disabled"}><span class="opt-main"><b>Nur Fehlendes ergänzen</b><small>${canFill ? `Alles von jetzt bleibt. ${plus.map(([l, n], i) => (n > cur[i][1] ? `+${n - cur[i][1]} ${l}` : "")).filter(Boolean).join(", ")}` : "Es fehlt nichts."}</small></span></button>
        <button type="button" class="opt-row is-danger" data-bk="replace"><span class="opt-main"><b>Ganz ersetzen</b><small>Alles, was seitdem dazukam, ist dann weg.${backupSick(bak) && !backupSick(now) ? " Du giltst dann wieder als krank." : !backupSick(bak) && backupSick(now) ? " Du giltst dann als gesund." : ""}</small></span></button>
      </div>`,
    onMount(el, close) {
      el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-bk]");
        if (!b) return;
        close();
        const fill = b.dataset.bk === "fill";
        const ok = editOverrides({ title: fill ? "Fehlendes ergänzt" : "Sicherung eingespielt", text: "", plan: true }, o => {
          const next = fill ? backupFill(fxClone(storeStrip(o)), bak) : fxClone(bak);
          Object.keys(o).forEach(k => { if (k !== "__rev" && !(k in next)) delete o[k]; });
          Object.assign(o, next);
        });
        if (!ok) toast({ kind: "info", title: "Es war schon alles gleich" });
      });
    },
  });
}

/* ---------------------------------------------------------------------------
   Gewichts-Tagebuch (Kraft): overrides.__plan.weightLog[Uebung] = [{date, kg, reps, sets}], angezeigt in js/kraft.js
   --------------------------------------------------------------------------- */

/** Gewichte, die nur in der Übungsliste stehen, ins Tagebuch uebernehmen (bevor die Liste zurueckgesetzt oder geloescht wird). */
function logWeightChanges(plan, oldEntry, newEntry) {
  const today = isoToday(), old = Object.fromEntries(((oldEntry && oldEntry.exercises) || []).map(e => [exName(e.name), e]));
  ((newEntry && newEntry.exercises) || []).forEach(e => {
    const name = exName(e.name), kg = Number(e.weightKg), prev = old[name], last = lastWeight(name);
    if (!(kg > 0) || (prev && Number(prev.weightKg) === kg) || (last && Number(last.kg) === kg)) return;
    if (!prev && last) return;                                       // das Tagebuch ist neuer als die Liste
    addWeightEntry(plan, name, { date: today, kg, reps: e.reps, sets: Number(e.sets) || 1 });
  });
}

/** Ein Eintrag je Übung und Tag; derselbe Tag wird ersetzt. Vorhandene Schreibweise des Namens ("… (Gewicht eintragen)") weiterbenutzen. */
function addWeightEntry(plan, name, entry) {
  const log = plan.weightLog = plan.weightLog || {}, want = exName(name).toLowerCase();
  const key = Object.keys(log).find(k => exName(k).toLowerCase() === want) || exName(name);
  const list = (Array.isArray(log[key]) ? log[key] : []).filter(x => x && x.date !== entry.date);
  log[key] = [...list, entry].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/* ---------------------------------------------------------------------------
   Warum ist der Plan so? (kurz; Langfassung mit allen Quellen: docs/TRAININGSREGELN.md)
   --------------------------------------------------------------------------- */

const PLAN_RULES = [
  ["Zwei verschiedene Beintage",
   "Einmal schwer (Kniebeuge, Kreuzheben, wenige Wiederholungen), einmal lang und leicht (Bein-Ausdauer). Schwer macht dich beim Laufen sparsamer, lang hält die Beine frisch, wenn es weh tut. Dazwischen liegen Tage zur Erholung.",
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC11052887"],
  ["Oberkörper kurz und oft",
   "EMOM (jede Minute Klimmzüge und Liegestütze) und einmal Schulter/Arme. Das kostet wenig Zeit und stört das Laufen kaum.",
   "https://pubmed.ncbi.nlm.nih.gov/27102172/"],
  ["Erst laufen, dann Beine",
   "Nach einem Beintag sind die Beine ein bis zwei Tage schwer, Laufen kostet dann mehr Kraft. Darum liegt kein Beintag direkt vor dem langen Lauf oder den Intervallen, und zwei Beintage folgen nie direkt aufeinander. Am selben Tag kommt der Lauf früh, die Kraft mindestens 4 Stunden später.",
   "https://pubmed.ncbi.nlm.nih.gov/28702901/"],
  ["Viel locker, wenig hart",
   "Etwa 80 % ganz locker, 20 % hart. Meist gibt es pro Woche eine harte Ausdauer-Einheit (Intervalle oder Ergo-Blöcke im Wechsel) und den langen Lauf. In leichten Wochen und in Wochen mit sehr langem Lauf (ab 22 km) gibt es nichts Hartes. Nie drei belastende Tage hintereinander, auch nicht vom Wochenende in den Montag.",
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC4621419/"],
  ["Sprünge nur mit frischen Beinen",
   "Sprünge stehen immer am Anfang, vor der Haupteinheit. Nie am Tag nach einem Beintag und nie am Tag des langen Laufs. Nach harten Sprüngen brauchen die Beine bis zu drei Tage.",
   "https://pubmed.ncbi.nlm.nih.gov/20386477/"],
  ["Laufen und Rad im Wechsel",
   "Dein Herz erholt sich schneller als Sehnen und Gelenke. Das Rad trainiert die Ausdauer ohne Stöße.",
   "https://runnersconnect.net/return-to-running/"],
  ["Warum nicht einfach mehr?",
   "Sehnen brauchen Wochen, um stärker zu werden. Ein einzelner Lauf wird deshalb höchstens etwa 10 % länger als der längste der letzten 30 Tage (bei kurzen Läufen: 1 km). Ausnahme ist die Backyard-Simulation, weil sie Pausen hat und ganz locker ist. Jede vierte Woche ist leichter. Die Kilometer steigen im Plan von selbst.",
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110"],
  ["Schlaf geht vor",
   "Nach einem späten Dienst beginnt das Training am nächsten Tag erst 9,5 Stunden nach der Heimkehr. Wer unter 6 Stunden schläft, erkältet sich etwa doppelt so oft.",
   "https://pubmed.ncbi.nlm.nih.gov/26118561/"],
  ["Nach einer Krankheit",
   "Erst ohne Fieber und ohne Husten aus der Brust. Nach langer Krankheit in Stufen: 2 Tage locker aufs Rad, ab Tag 3 kurze Läufe (zwei Wochen lang höchstens drei pro Woche, nie an zwei Tagen hintereinander), ab Woche 2 leichte Beine, ab Woche 3 Bein-Ausdauer und langer Lauf, ab Woche 4 Sprünge. Hartes kommt zuletzt: erst Ergo, dann Intervall-Läufe. Danach wachsen die Läufe noch vier Wochen in Stufen zurück zum alten Plan. Zwei Wochen nichts nüchtern.",
   "https://pubmed.ncbi.nlm.nih.gov/35863871/"],
  ["Runden für den Backyard",
   "Beim Backyard läufst du jede Stunde eine Runde und machst Pause. Genau das üben die Simulationen, mit Essen in jeder Pause. In manchen Wochen kommt ein zweiter langer Lauf dazu, immer am Tag nach dem langen Lauf: So übst du das Laufen mit müden Beinen. Danach folgt ein ruhiger Tag ohne Beintraining und ohne Sprünge.",
   "https://www.inov8.com/blog/post/backyard-ultra-training-plan"],
  ["Vor dem Wettkampf weniger",
   "In den letzten zwei bis drei Wochen sinkt der Umfang um etwa die Hälfte. So stehst du ausgeruht am Start.",
   "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10171681/"],
];

function planRulesCardHtml() {
  const rows = PLAN_RULES.map(([title, text, url]) => `<details class="rule-row" data-dkey="regel-${escapeHtml(title)}"><summary>${escapeHtml(title)}</summary><p>${escapeHtml(text)} <a href="${url}" target="_blank" rel="noopener">Quelle</a></p></details>`).join("");
  return `<details class="card fold-card" data-dkey="coach-regeln"><summary class="card-head"><span class="card-title">Warum ist der Plan so?</span>${icon("down", 18)}</summary><div class="rule-list">${rows}</div></details>`;
}
