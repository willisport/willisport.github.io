/* Plan-Steuerung: Eingaben (Dienstplan, Termine, Einstellungen, Krankheit,
   Fortschritt, Übungsbibliothek) werden verschlüsselt in den Overrides unter
   "__plan" gespeichert. Der Planer im Sync (sync/planner.py) erzeugt daraus den
   kompletten Plan bis September 2027 - die Website liefert nur die Eingaben und
   zeigt das Ergebnis. Kein Claude, keine KI, keine Kosten. */

let PLAN_DATA = null;          // entschlüsselter Langzeitplan (data/plan.enc.json)
let PLAN_BUSY = false;
let PLAN_PENDING = false;

function setPlanData(plan) {
  PLAN_DATA = plan;
  if (typeof PRISTINE_DATA !== "undefined" && PRISTINE_DATA) renderAll();
}

function planInputs() {
  const o = loadOverrides();
  return o.__plan || {};
}

function isoToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function isoAddDays(iso, n) {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function isoMondayOf(iso) {
  const d = new Date(iso + "T12:00:00");
  const wd = (d.getDay() + 6) % 7;
  return isoAddDays(iso, -wd);
}
function weekdayNameOf(iso) {
  return ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"][new Date(iso + "T12:00:00").getDay()];
}

/* ---------------------------------------------------------------------------
   Speichern -> Sync -> neuer Plan
   --------------------------------------------------------------------------- */

function planToast(title, text, ms = 8000) { return toast({ title, text, ms, key: "plan" }); }

let PLAN_STEP = null;          // laufende Neuberechnung: {title, text, undo}
let PLAN_AFTER = null;         // einmal aufrufen, sobald der neue Plan da ist; gibt einen kurzen Satz fuer die Meldung zurueck

/** Eine Meldung fuer den ganzen Weg: speichern -> Planer rechnet -> fertig. "Rueckgaengig" bleibt die ganze Zeit moeglich. */
function planStepToast(opts) {
  const s = PLAN_STEP || {};
  toast({ key: "plan", kind: "info", undo: s.undo || null, ...opts });
}

/** Plan-Eingaben auf den Server bringen (js/store.js) und danach den Planer im Sync neu rechnen lassen. */
async function queuePlanSync(label, { text = "", undo = null } = {}) {
  PLAN_STEP = { title: label, text, undo };
  if (typeof IS_HOSTED === "undefined" || !IS_HOSTED) {
    planStepToast({ kind: "ok", title: label, text: "Lokal gespeichert. Ohne die Online-Version wird kein Plan neu berechnet." });
    return true;
  }
  STORE.needPlan = true;
  storePersistMeta();
  const busyText = () => `${PLAN_STEP.text ? PLAN_STEP.text.replace(/([^.!?])$/, "$1.") + " " : ""}Der Plan wird neu berechnet, das dauert 1–2 Minuten.`;
  planStepToast({ title: PLAN_STEP.title, text: busyText(), busy: true });
  if (PLAN_BUSY) { PLAN_PENDING = true; return true; }
  PLAN_BUSY = true;
  try {
    do {
      PLAN_PENDING = false;
      const saved = await storeFlush();
      if (saved === "local") return true;
      if (saved === "offline") {
        planStepToast({ kind: "warn", title: PLAN_STEP.title, text: "Gerade kein Netz. Die Änderung ist auf dem Gerät gesichert und wird automatisch nachgeholt." });
        return true;
      }
      if (saved !== "saved") {
        planStepToast({ kind: "warn", title: PLAN_STEP.title, text: "Das Speichern dauert gerade lange. Die Änderung ist auf dem Gerät gesichert und wird weiter versucht." });
        return true;
      }
      const ok = await runHostedSync(renderAll, { needRev: STORE.iv, onStarted: () => { STORE.needPlan = false; storePersistMeta(); } });
      if (PLAN_PENDING) continue;
      if (ok) {
        const after = PLAN_AFTER;
        PLAN_AFTER = null;
        const extra = after ? after() : "";
        planStepToast({ kind: "ok", title: "Plan aktualisiert", text: extra || PLAN_STEP.title, ms: extra ? 12000 : 6000 });
      }
      else planStepToast({ kind: "warn", title: PLAN_STEP.title, text: "Gespeichert. Die neue Berechnung dauert diesmal länger, der Plan kommt von selbst nach." });
    } while (PLAN_PENDING);
    return true;
  } catch (err) {
    planStepToast({ kind: "error", title: "Plan noch nicht neu berechnet", text: `Deine Eingabe ist gespeichert, der nächste Sync übernimmt sie. (${String((err && err.message) || err)})` });
    return false;
  } finally {
    PLAN_BUSY = false;
  }
}

/** Ändert die Plan-Eingaben (__plan) und stößt die Neuberechnung an. opts: {text, undo: false = ohne "Rückgängig"} */
function applyPlanChange(label, mutator, opts = {}) {
  return editOverrides({ title: label, text: opts.text || "", plan: true, undo: opts.undo }, o => {
    o.__plan = o.__plan || { version: 1 };
    mutator(o.__plan);
  });
}

/** Bearbeiten auf einem Entwurf: base = Stand beim Oeffnen, draft = geaenderter Stand. Was inzwischen von einem anderen
    Geraet oder vom Coach dazukam, bleibt erhalten (js/merge.js). */
function applyPlanDraft(label, base, draft, opts = {}) {
  return applyPlanChange(label, plan => {
    const next = fxMerge3(base, draft, fxClone(plan)) || {};
    Object.keys(plan).forEach(k => { if (!(k in next)) delete plan[k]; });
    Object.assign(plan, next);
  }, opts);
}

/* ---------------------------------------------------------------------------
   Dienstplan-PDF lesen (Layout: ein Block pro Tag, Stunden-Spalten mit je zwei
   Halbstunden-Zellen, Kürzel in den Zellen, rechts eine Notizen-Spalte)
   --------------------------------------------------------------------------- */

const DP_WEEKDAY_RE = /Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag/;

function dpPad(n) { return String(n).padStart(2, "0"); }
function dpMinToHm(min) { min = Math.round(min); return `${dpPad(Math.floor(min / 60) % 24)}:${dpPad(min % 60)}`; }

/** pages: Array von Seiten, jede Seite = Array von {str, x, y} (y von oben nach unten). */
function dpParseDienstplanItems(pages, kuerzel = "WL") {
  const days = [];
  const kz = kuerzel.trim().toUpperCase();
  pages.forEach(rawItems => {
    const its = rawItems.map(i => ({ t: (i.str || "").trim(), x: i.x, y: i.y })).filter(i => i.t);
    const headers = [];
    its.forEach(it => {
      const m = it.t.match(/(\d{2})\.(\d{2})\.(\d{4})/);
      if (!m) return;
      const hasWeekday = DP_WEEKDAY_RE.test(it.t) || its.some(o => Math.abs(o.y - it.y) < 3 && DP_WEEKDAY_RE.test(o.t));
      if (hasWeekday) headers.push({ y: it.y, date: `${m[3]}-${m[2]}-${m[1]}` });
    });
    headers.sort((a, b) => a.y - b.y);

    headers.forEach((h, hi) => {
      const yTop = h.y - 3;
      const yBot = hi + 1 < headers.length ? headers[hi + 1].y - 3 : Infinity;
      const block = its.filter(o => o.y >= yTop && o.y < yBot);
      const notizen = block.find(o => o.t === "Notizen");
      // Notizen-Spalte beginnt direkt hinter der "23"-Spalte; lange, zentrierte Woerter
      // ("Geraeteschulung") ragen links ueber die Ueberschrift "Notizen" hinaus.
      const col23 = notizen ? block.find(o => o.t === "23" && Math.abs(o.y - notizen.y) < 3 && o.x < notizen.x) : null;
      const notesX = col23 ? col23.x + 8 : (notizen ? notizen.x - 14 : Infinity);
      // Zeitskala = die Zeile mit den meisten "hh:00"-Beschriftungen. Uhrzeiten aus der
      // Notizen-Spalte (z. B. "13:00" bei einem Gespraech) duerfen die Skala nicht verziehen.
      const cand = block.filter(o => /^\d{2}:00$/.test(o.t) && o.y > h.y && o.y < h.y + 30 && o.x < notesX);
      const byRow = {};
      cand.forEach(o => { (byRow[Math.round(o.y / 3)] = byRow[Math.round(o.y / 3)] || []).push(o); });
      const scaleRow = Object.values(byRow).sort((a, b) => b.length - a.length)[0] || [];
      const labels = scaleRow.filter(o => parseInt(o.t, 10) <= 21).sort((a, b) => a.x - b.x);
      if (labels.length < 3) return;
      const first = labels[0], last = labels[labels.length - 1];
      const h0 = parseInt(first.t, 10), h1 = parseInt(last.t, 10);
      const perHour = (last.x - first.x) / (h1 - h0);
      if (!(perHour > 5)) return;
      // Plausibilitaet: jede Beschriftung muss auf der Skala liegen, sonst lieber gar nichts uebernehmen
      if (labels.some(o => Math.abs(first.x + (parseInt(o.t, 10) - h0) * perHour - o.x) > perHour * 0.25)) return;
      const toMin = x => Math.round((h0 + (x - first.x - 1.0) / perHour) * 2) / 2 * 60;

      const wl = block.filter(o => o.t.toUpperCase() === kz && o.x < notesX && o.y > h.y + 20);
      const rows = {};
      wl.forEach(o => { (rows[Math.round(o.y / 3)] = rows[Math.round(o.y / 3)] || []).push(o); });
      const shifts = [];
      Object.values(rows).forEach(ws => {
        ws.sort((a, b) => a.x - b.x);
        let run = [ws[0]];
        const flush = () => {
          const start = toMin(run[0].x);
          shifts.push({ start: dpMinToHm(start), end: dpMinToHm(start + 30 * run.length) });
        };
        for (let i = 1; i < ws.length; i++) {
          if (ws[i].x - run[run.length - 1].x <= perHour / 2 * 1.6) run.push(ws[i]);
          else { flush(); run = [ws[i]]; }
        }
        flush();
      });

      // Kuerzel aller Leute in den Zeit-Zellen: 0 = fuer diesen Tag gibt es (noch) keinen Plan, das ist etwas anderes als "frei"
      const cells = block.filter(o => o.x < notesX && o.y > h.y + 20 && /^[A-ZÄÖÜ]{2,3}$/.test(o.t)).length;
      const filled = cells > 2 ? cells : 0;                    // ein einzelnes Kuerzel ist die Beschriftung der Zeile ("Stv. SL"), kein Dienst

      const noteItems = block.filter(o => o.x >= notesX && o.y > h.y + 14 && o.t !== "Notizen");
      const lineMap = {};
      noteItems.forEach(o => { (lineMap[Math.round(o.y / 4)] = lineMap[Math.round(o.y / 4)] || []).push(o); });
      const lineKeys = Object.keys(lineMap).map(Number).sort((a, b) => a - b);
      const notes = lineKeys.map(k => lineMap[k].sort((a, b) => a.x - b.x).map(o => o.t).join(" "));
      const noteYs = lineKeys.map(k => Math.min(...lineMap[k].map(o => o.y)));

      days.push({ date: h.date, filled, shifts, notes, ...dpInterpretNotes(notes, kz, noteYs) });
    });
  });
  days.sort((a, b) => a.date.localeCompare(b.date));
  return days;
}

/** Zeitspanne aus einer Notizzeile: "9:00-13:00" oder nur Stunden wie "8-12 Steg" / "13-17". */
function dpParseRange(line) {
  // "9:00-13:00", "14-17:30", "8-12:00", "8-12 Steg"; ohne Doppelpunkt nur am Zeilenanfang (sonst koennten Daten passen)
  const m = line.match(/(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?(?![\d.])/);
  if (!m) return null;
  const hasColon = m[2] !== undefined || m[4] !== undefined;
  if (!hasColon && m.index !== 0) return null;
  const s = +m[1] * 60 + +(m[2] || 0), e = +m[3] * 60 + +(m[4] || 0);
  if (+m[1] < 5 || +m[3] > 24 || e <= s) return null;
  return { start: `${dpPad(+m[1])}:${m[2] || "00"}`, end: `${dpPad(+m[3] % 24)}:${m[4] || "00"}` };
}

/** Notizen der Spalte rechts auswerten - nur Zeilen, die das eigene Kürzel enthalten.
    Ein Termin-Block steht je nach Layout als "Titel / Zeit / Kürzel" oder "Zeit / Kürzel / Titel". */
function dpInterpretNotes(lines, kz, ys) {
  const kzRe = new RegExp(`(^|[^A-ZÄÖÜa-zäöü])${kz}([^A-ZÄÖÜa-zäöü]|$)`, "i");
  const kuerzelOnly = /^[A-ZÄÖÜ]{2,3}([\s,\-/]+[A-ZÄÖÜ]{2,3})*[\s,\-/]*$/;       // "AB, CD EF", aber nicht zwei ganze Woerter
  const startsWithKuerzel = /^[A-ZÄÖÜ]{2,3}(\s|$)/;
  const events = [];
  let status = null;
  lines.forEach((line, k) => {
    if (!kzRe.test(line)) return;
    if (/krank/i.test(line)) { status = "krank"; return; }
    if (/frei/i.test(line)) { status = status || "frei"; return; }
    if (/urlaub|\burl\b/i.test(line)) { status = "urlaub"; return; }
    if (/\buni\b/i.test(line)) { if (status !== "urlaub" && status !== "krank") status = "uni"; return; }
    if (ys && ys.length === lines.length) {
      // Eintraege anhand der Zeilenabstaende trennen: Zeilen eines Eintrags liegen ca. 9 pt
      // auseinander, zwischen zwei Eintraegen ist eine Leerzeile (>= 18 pt). So ist egal, ob die
      // Zeit vor oder hinter dem Kuerzel steht ("WL,JA / Geraeteschulung / 14-17:30").
      let a = k, b = k;
      while (a > 0 && ys[a] - ys[a - 1] < 13) a--;
      while (b < lines.length - 1 && ys[b + 1] - ys[b] < 13) b++;
      const group = lines.slice(a, b + 1);
      const isKz = l => kuerzelOnly.test(l) || startsWithKuerzel.test(l);
      const rangeLine = group.find(l => dpParseRange(l));
      const timeLine = rangeLine ? null : (group.find(l => /^\d{1,2}:\d{2}$/.test(l.trim()))
        || (group.find(l => /(^|\s)\d{1,2}:\d{2}$/.test(l.trim())) || "").trim().split(/\s+/).pop() || null);
      const title = group.filter(l => !isKz(l) && !dpParseRange(l) && !/^\d{1,2}:\d{2}$/.test(l.trim()))
        .join(" ").replace(/\s+/g, " ").trim();
      const kind = /schul|seminar|uni|verkauf|steg/i.test(title) ? "schule" : "termin";
      if (rangeLine) {
        const r = dpParseRange(rangeLine);
        events.push({ title: title || "Termin laut Dienstplan", kind, start: r.start, end: r.end });
      } else if (timeLine) {
        const [hh, mm] = timeLine.trim().split(":").map(Number);
        events.push({ title: (title || "Termin laut Dienstplan") + " (Ende nicht angegeben)", kind,
          start: `${dpPad(hh)}:${dpPad(mm)}`, end: dpMinToHm(hh * 60 + mm + 180) });
      } else if (/schul|seminar/i.test(title)) {
        if (status !== "urlaub" && status !== "krank") status = "uni";
      }
      return;
    }
    // Ohne Zeilenpositionen (alte Aufrufe): Zeitspanne direkt vor der Kuerzel-Zeile (bis zu 3 Zeilen davor)
    let rangeIdx = -1;
    for (let j = k - 1; j >= Math.max(0, k - 3); j--) {
      if (dpParseRange(lines[j])) { rangeIdx = j; break; }
    }
    const before = [];
    for (let j = (rangeIdx >= 0 ? rangeIdx : k) - 1; j >= Math.max(0, (rangeIdx >= 0 ? rangeIdx : k) - 3); j--) {
      if (kuerzelOnly.test(lines[j]) || startsWithKuerzel.test(lines[j]) || dpParseRange(lines[j])) break;
      before.unshift(lines[j]);
    }
    // Titel kann auch HINTER der Kürzel-Zeile stehen ("13-17 / JA LZ WL / Verkauf / Schulung 1")
    const after = [];
    if (!before.length) {
      for (let j = k + 1; j < Math.min(lines.length, k + 4); j++) {
        if (kuerzelOnly.test(lines[j]) || startsWithKuerzel.test(lines[j]) || dpParseRange(lines[j])) break;
        after.push(lines[j]);
      }
    }
    const title = (before.length ? before : after).join(" ").replace(/\s+/g, " ").trim();
    if (rangeIdx >= 0) {
      const r = dpParseRange(lines[rangeIdx]);
      events.push({
        title: title || "Termin laut Dienstplan", kind: /schul|seminar|uni|verkauf|steg/i.test(title + " " + lines[rangeIdx]) ? "schule" : "termin",
        start: r.start, end: r.end,
      });
    } else if (/schul|seminar/i.test(title)) {
      if (status !== "urlaub") status = "uni";
    }
  });
  return { events, status, hints: dpOpenNotes(lines, ys, kuerzelOnly, startsWithKuerzel) };
}

/** Notizen ganz ohne Kuerzel gelten vielleicht fuer alle ("Besprechung / 14:30"): [{title, start, end}] */
function dpOpenNotes(lines, ys, kuerzelOnly, startsWithKuerzel) {
  if (!ys || ys.length !== lines.length) return [];
  const out = [];
  for (let a = 0; a < lines.length;) {
    let b = a;
    while (b < lines.length - 1 && ys[b + 1] - ys[b] < 13) b++;
    const group = lines.slice(a, b + 1).map(l => l.trim()).filter(Boolean);
    a = b + 1;
    if (!group.length || group.some(l => kuerzelOnly.test(l) || startsWithKuerzel.test(l))) continue;
    const range = group.map(dpParseRange).find(Boolean), clock = group.join(" ").match(/(^|\s)(\d{1,2}):(\d{2})(\s|$)/);
    const title = group.filter(l => !dpParseRange(l)).join(" ").replace(/(^|\s)\d{1,2}:\d{2}(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    if (!/[A-Za-zÄÖÜäöü]{3}/.test(title)) continue;
    out.push({ title: title.slice(0, 90), start: range ? range.start : clock ? `${dpPad(+clock[2])}:${clock[3]}` : null, end: range ? range.end : null });
  }
  return out;
}

/* PDF-Bibliothek erst laden, wenn wirklich ein Dienstplan hochgeladen wird (spart beim Start ca. 1 MB). Zwei Fassungen: die neue
   braucht ein aktuelles Safari, die zweite liest dasselbe PDF auch auf aelteren iPhones. Beide Ordner stehen in der CSP (index.html). */
const PDFJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/";
const PDFJS_VERSIONS = [["6.3.289/pdf.min.mjs", "6.3.289/pdf.worker.min.mjs"], ["3.11.174/pdf.min.js", "3.11.174/pdf.worker.min.js"]];
const PDFJS_MAX_MS = 25000;                      // so lange darf ein Versuch dauern, danach kommt die andere Fassung dran

async function loadPdfJs([lib, worker]) {
  const m = await import(PDFJS_URL + lib), pdfjs = m.getDocument ? m : window.pdfjsLib;      // die aeltere Fassung haengt sich an window
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_URL + worker;
  return pdfjs;
}

async function dpExtractPdfPages(file) {
  const buf = await file.arrayBuffer();
  let loaded = false;
  for (const version of PDFJS_VERSIONS) {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(no, PDFJS_MAX_MS, new Error("dauert zu lange")); });
    const read = async () => { const pdfjs = await loadPdfJs(version); loaded = true; return dpReadPdf(pdfjs, buf.slice(0)); };
    try { return await Promise.race([read(), late]); } catch { /* naechste Fassung */ } finally { clearTimeout(timer); }
  }
  throw new Error(loaded ? "PDF nicht lesbar" : "PDF-Bibliothek nicht geladen");
}

async function dpReadPdf(pdfjs, data) {
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const height = page.view[3];
    const content = await page.getTextContent();
    pages.push(content.items.filter(it => it.transform && it.str.trim()).map(it => ({ str: it.str, x: it.transform[4], y: height - it.transform[5] })));
  }
  return pages;
}

/* ---------------------------------------------------------------------------
   Neuer Dienstplan: vergleichen und uebernehmen
   Verglichen wird je Tag nur, was aus dem Dienstplan kommt: Schichten, Termine mit der Kennung "dp-…" und Frei/Urlaub/Uni.
   Von Hand eingetragene Termine bleiben immer unberuehrt.
   plan.rosterSeen {Datum: Kurzform} = was der zuletzt gelesene Dienstplan fuer den Tag sagte. Weicht der gespeicherte Tag
   davon ab, hat ihn jemand von Hand geaendert - so ein Tag wird nie still ueberschrieben.
   --------------------------------------------------------------------------- */

/** Mehrere PDFs zu einer Liste: je Tag gewinnt das PDF, das den Tag wirklich enthaelt; bei zwei Fassungen das zuletzt geaenderte.
    files: [{name, stamp, days}] */
function dpCombineFiles(files) {
  const map = new Map();
  files.slice().sort((a, b) => (a.stamp || 0) - (b.stamp || 0)).forEach(f => f.days.forEach(d => {
    const old = map.get(d.date);
    if (old && old.filled && !d.filled) return;
    map.set(d.date, old && old.filled && d.filled && dpSig(dpPdfState(old)) !== dpSig(dpPdfState(d)) ? { ...d, twice: true } : d);
  }));
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const dpByStart = (a, b) => String(a.start || "").localeCompare(String(b.start || ""));
const dpIsRosterEvent = (e) => String(e.id || "").startsWith("dp-");
/** Stand eines Tages aus den Eingaben bzw. aus dem PDF, gleiche Form: {shifts, events, status} */
function dpStoredState(plan, date) {
  return {
    shifts: ((plan.shifts || {})[date] || []).slice().sort(dpByStart),
    events: (plan.events || []).filter(e => e.date === date && dpIsRosterEvent(e)).sort(dpByStart),
    status: ((plan.dayStatus || {})[date] || {}).kind || null,
  };
}
function dpPdfState(d) {
  const events = [];                                                                            // je Uhrzeit ein Termin (das Kuerzel kann in einem Eintrag zweimal stehen)
  d.events.forEach(e => {
    const old = events.find(x => x.start === e.start);
    if (!old) events.push({ ...e });
    else if (!old.title.includes(e.title)) old.title = `${old.title} / ${e.title}`.slice(0, 90);
  });
  return { shifts: d.shifts.slice().sort(dpByStart), events: events.sort(dpByStart), status: d.status || null };
}
/** Kurzform zum Vergleichen. "Frei" zaehlt nicht: ein Tag ohne Schicht ist immer frei. */
function dpSig(st) {
  const list = (l) => l.map(x => `${x.start || ""}-${x.end || ""}`).join(",");
  return [list(st.shifts), list(st.events), st.status && st.status !== "frei" ? st.status : ""].join("|");
}
const DP_EMPTY_SIG = "||";

/** Was wuerde der neue Dienstplan aendern? -> {changes: [{date, type: neu|geaendert|entfaellt, mine, from, to, seenNew, twice, day}], same: [Tage], past, until, hints} */
function dpDiffDays(plan, days, today = isoToday()) {
  const seen = plan.rosterSeen || {}, out = { changes: [], same: [], past: 0, until: null, hints: [] };
  days.forEach(d => {
    if (d.filled && (!out.until || d.date > out.until)) out.until = d.date;
    if (d.date < today) { out.past++; return; }
    if (!d.filled && !d.shifts.length && !d.events.length && !d.status) return;                 // leerer Randtag: sagt nichts aus
    const from = dpStoredState(plan, d.date), to = dpPdfState(d);
    if (!d.filled && !d.shifts.length) to.shifts = from.shifts;                                 // nur eine Notiz, die Schichten fehlen im PDF
    const own = (plan.events || []).filter(e => e.date === d.date && !dpIsRosterEvent(e));
    to.events = to.events.filter(ev => !own.some(e => e.start === ev.start));                   // steht schon von Hand drin
    if (to.status === "uni" && from.status !== "uni" && own.some(e => e.kind === "schule")) to.status = from.status;
    d.hints.forEach(h => { if (d.filled && !(plan.events || []).some(e => e.date === d.date && (h.start ? e.start === h.start : e.title === h.title))) out.hints.push({ date: d.date, ...h }); });
    const a = dpSig(from), b = dpSig(to), known = seen[d.date];
    if (a === b) { out.same.push({ date: d.date, state: from, day: d, to }); return; }
    // Von Hand geaendert: anders als beim letzten Einlesen. Ohne diese Angabe zaehlt ein eigener Titel, Urlaub oder Krank als "von dir".
    const mine = known !== undefined ? a !== known : from.shifts.some(s => s.label && s.label !== "Arbeit") || (["urlaub", "krank"].includes(from.status) && !to.status);
    out.changes.push({
      date: d.date, mine, from, to, day: d, twice: !!d.twice, seenNew: known !== undefined && b !== known,
      type: a === DP_EMPTY_SIG ? "neu" : b === DP_EMPTY_SIG ? "entfaellt" : "geaendert",
    });
  });
  return out;
}

/** Uebernehmen: nur Tage ab heute; take(change) entscheidet je geaendertem Tag. Gibt den Eintrag fuer plan.lastImport zurueck. */
function dpApplyDays(plan, days, take, { today = isoToday(), now = new Date() } = {}) {
  const diff = dpDiffDays(plan, days, today), log = { at: now.toISOString(), added: [], changed: [], removed: [] };
  const travel = Number((plan.settings || {}).travelMin ?? 75);
  plan.shifts = plan.shifts || {};
  plan.events = plan.events || [];
  plan.dayStatus = plan.dayStatus || {};
  plan.rosterSeen = plan.rosterSeen || {};
  Object.keys(plan.rosterSeen).forEach(d => { if (d < isoAddDays(today, -14)) delete plan.rosterSeen[d]; });
  diff.same.forEach(s => {
    plan.rosterSeen[s.date] = dpSig(s.to);
    if (s.to.status === "frei" && !s.state.status) plan.dayStatus[s.date] = { kind: "frei" };
  });
  diff.changes.forEach(c => {
    plan.rosterSeen[c.date] = dpSig(c.to);
    if (!take(c)) return;
    const entry = { date: c.date, from: dpStateText(c.from), to: dpStateText(c.to) };           // vor dem Aendern: die Termine sind dieselben Objekte
    if (dpSig({ ...c.from, events: [], status: null }) !== dpSig({ ...c.to, events: [], status: null })) {
      if (c.to.shifts.length) plan.shifts[c.date] = c.to.shifts.map(s => ({ start: s.start, end: s.end, label: "Arbeit" }));
      else delete plan.shifts[c.date];
    }
    if (c.to.status) plan.dayStatus[c.date] = { kind: c.to.status }; else delete plan.dayStatus[c.date];
    const keep = c.from.events.filter(e => c.to.events.some(ev => ev.start === e.start));       // schon bekannt: eigene Angaben (Titel, Fahrzeit) behalten
    plan.events = plan.events.filter(e => !(e.date === c.date && dpIsRosterEvent(e)) || keep.includes(e));
    c.to.events.forEach(ev => {
      const old = keep.find(e => e.start === ev.start);
      if (old) { old.end = ev.end; return; }
      plan.events.push({ id: `dp-${c.date}-${ev.start.replace(":", "")}`, date: c.date, title: ev.title, kind: ev.kind, start: ev.start, end: ev.end, travelMin: travel, note: "aus Dienstplan" });
    });
    log[{ neu: "added", geaendert: "changed", entfaellt: "removed" }[c.type]].push(entry);
  });
  if (diff.until && (!plan.rosterUntil || diff.until > plan.rosterUntil)) plan.rosterUntil = diff.until;
  if (log.added.length + log.changed.length + log.removed.length) plan.lastImport = log;
  return log;
}

/** "10:00"–"16:00" -> "10–16", "15:30"–"21:30" -> "15:30–21:30" */
function dpSpan(start, end) {
  const short = (t) => (t || "").replace(/^0/, "").replace(/:00$/, "");
  const half = [start, end].some(t => t && !/:00$/.test(t));
  return end ? (half ? `${start}–${end}` : `${short(start)}–${short(end)}`) : start || "";
}
function dpStateText(st) {
  const parts = [
    ...st.shifts.map(s => `${s.label && s.label !== "Arbeit" ? s.label : "Arbeit"} ${dpSpan(s.start, s.end)}`),
    ...st.events.map(e => `${e.title} ${dpSpan(e.start, e.end)}`.trim()),
    ...(st.status && st.status !== "frei" ? [{ uni: "Uni", urlaub: "Urlaub", krank: "Krank" }[st.status] || st.status] : []),
  ];
  return parts.join(" + ") || "frei";
}

/* ---------- Welche Einheiten sind durch die Aenderung gewandert? ---------- */

const DP_SNAP_KEY = "willi_dp_snap";
/** Einheiten der naechsten 8 Wochen ab dem Tag "today": {today, weeks: [Montage, die es im Plan gibt], units: [[Montag, Name, Anzeige, Datum, Uhrzeit, wichtig]]} */
function dpPlanSnapshot(today = isoToday()) {
  const weeks = [], units = [];
  for (let w = 0, mon = isoMondayOf(today); w < 9; w++, mon = isoAddDays(mon, 7)) {
    const days = weekDays(mon);
    if (!days) continue;
    weeks.push(mon);
    days.forEach(d => {
      if (d.date < today) return;
      d.units.forEach(u => { if (!isMorningUnit(u) && !u.isExtra) units.push([mon, u.name, unitTitle(u), d.date, unitTimeInfo(u).time || "", isHardUnit(u) ? 1 : 0]); });
    });
  }
  return { today, weeks, units };
}
/** before/after = zwei Aufnahmen mit demselben "today" (auch wenn der neue Plan erst Tage spaeter ankommt), verglichen werden nur Wochen, die beide kennen.
    Vorher/nachher je Woche und Einheit: [{title, from, to, fromTime, toTime, hard}], Wichtiges zuerst. from/to null = neu bzw. faellt weg */
function dpMovedUnits(before, after) {
  const group = (list) => { const m = new Map(); list.forEach(x => { const k = `${x[0]}|${x[1]}`; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return m; };
  const both = (list) => list.units.filter(x => before.weeks.includes(x[0]) && after.weeks.includes(x[0]));
  const a = group(both(before)), b = group(both(after)), days = [], times = [];
  new Set([...a.keys(), ...b.keys()]).forEach(k => {
    const x = (a.get(k) || []).slice(), y = (b.get(k) || []).slice();
    for (let i = x.length - 1; i >= 0; i--) {                                                   // gleicher Tag: nur die Uhrzeit kann anders sein
      const j = y.findIndex(u => u[3] === x[i][3]);
      if (j < 0) continue;
      if (x[i][4] && y[j][4] && Math.abs(hmToMin(x[i][4]) - hmToMin(y[j][4])) >= 30) times.push({ title: y[j][2], from: x[i][3], to: y[j][3], fromTime: x[i][4], toTime: y[j][4], hard: y[j][5] });
      x.splice(i, 1); y.splice(j, 1);
    }
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const o = x[i], n = y[i];
      days.push({ title: (n || o)[2], from: o ? o[3] : null, to: n ? n[3] : null, fromTime: o ? o[4] : "", toTime: n ? n[4] : "", hard: (n || o)[5] });
    }
  });
  const order = (p, q) => q.hard - p.hard || (p.to || p.from).localeCompare(q.to || q.from);
  return [...days.sort(order), ...times.sort(order)];
}

/* ---------------------------------------------------------------------------
   Termine: ICS-Datei lesen (Google/Apple/Outlook-Export)
   --------------------------------------------------------------------------- */

function icsToLocalParts(value, tzid, isUtc) {
  // value: 20261007T090000(Z) oder 20261007
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/);
  if (!m) return null;
  if (!m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null };
  if (isUtc || m[7]) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}` };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}

function parseIcsEvents(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out = [];
  const blocks = unfolded.split(/BEGIN:VEVENT/).slice(1);
  blocks.forEach(b => {
    const body = b.split(/END:VEVENT/)[0];
    const get = (name) => {
      const re = new RegExp(`^${name}((?:;[^:\\n]*)?):(.*)$`, "mi");
      const m = body.match(re);
      return m ? { params: m[1] || "", value: m[2].trim() } : null;
    };
    const ds = get("DTSTART"), de = get("DTEND"), su = get("SUMMARY"), lo = get("LOCATION");
    if (!ds || !su) return;
    const s = icsToLocalParts(ds.value, null, ds.value.endsWith("Z"));
    const e = de ? icsToLocalParts(de.value, null, de.value.endsWith("Z")) : null;
    if (!s) return;
    const plain = (t) => t.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim();
    out.push({
      date: s.date, start: s.time, end: e && e.date === s.date ? e.time : null, allDay: !s.time,
      title: plain(su.value).slice(0, 90), location: lo ? plain(lo.value) : "",
      recurring: /^RRULE:/mi.test(body),
    });
  });
  return out.sort((a, b) => (a.date + (a.start || "")).localeCompare(b.date + (b.start || "")));
}

function eventFromForm({ date, start, end, title, kind, travelMin }) {
  return {
    id: `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    date, start: start || null, end: end || null, title: (title || "Termin").slice(0, 90),
    kind: kind || "termin", travelMin: travelMin === "" || travelMin == null ? null : Number(travelMin), note: "",
  };
}
