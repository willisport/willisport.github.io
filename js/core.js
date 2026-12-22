/* Grundlagen: Formate, Balken, Ringe, Linien, Meldungen */

const WEEKDAYS_SHORT = { "Montag": "Mo", "Dienstag": "Di", "Mittwoch": "Mi", "Donnerstag": "Do", "Freitag": "Fr", "Samstag": "Sa", "Sonntag": "So" };
const MONTH_NAMES = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];

let APP_DATA = null;

/* ---------- utils ---------- */

function fmtDateLong(iso) {
  const d = new Date(iso + "T00:00:00");
  const weekday = Object.keys(WEEKDAYS_SHORT)[(d.getDay() + 6) % 7];
  return `${weekday}, ${d.getDate()}. ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}
function fmtDateShort(iso) {
  const d = new Date(iso + "T00:00:00");
  return `${String(d.getDate()).padStart(2,"0")}.${String(d.getMonth()+1).padStart(2,"0")}.`;
}
const isEmpty = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
/** Zahl auf Deutsch: 87.5 -> "87,5", 2730 -> "2.730", leer -> "–" */
const NUM_FMT = {};
function fmtNum(x, digits = 1) {
  if (isEmpty(x) || !Number.isFinite(Number(x))) return "–";
  NUM_FMT[digits] = NUM_FMT[digits] || new Intl.NumberFormat("de-DE", { maximumFractionDigits: digits });
  return NUM_FMT[digits].format(Number(x));
}
/** 75 -> "1 h 15 min" (erst runden, dann teilen - sonst entstehen "1 h 60 min") */
function fmtMin(min) {
  if (isEmpty(min)) return "–";
  const t = Math.round(min), h = Math.floor(t / 60), m = t % 60;
  if (t < 60) return `${t} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}
function fmtPace(secPerKm) {
  if (isEmpty(secPerKm)) return "–";
  const t = Math.round(secPerKm);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fmtDuration(totalSec) {
  if (isEmpty(totalSec)) return "–";
  const t = Math.round(totalSec), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtVal(v, unit = "") { return isEmpty(v) ? "–" : `${typeof v === "number" ? fmtNum(v) : v}${unit}`; }
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function canEdit() {
  return typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE !== "viewer";
}
function computeRecoveryScore(sleep) {
  const parts = [];
  if (typeof sleep.sleepScore === "number") parts.push({ value: sleep.sleepScore, weight: 0.4 });
  if (typeof sleep.bodyBattery === "number") parts.push({ value: sleep.bodyBattery, weight: 0.35 });
  if (typeof sleep.hrv === "number" && typeof sleep.hrvBaseline === "number" && sleep.hrvBaseline > 0) {
    parts.push({ value: Math.min(150, (sleep.hrv / sleep.hrvBaseline) * 100), weight: 0.25 });
  }
  if (!parts.length) return null;
  const totalWeight = parts.reduce((s, p) => s + p.weight, 0);
  return Math.round(parts.reduce((s, p) => s + p.value * p.weight, 0) / totalWeight);
}

/* ---------- Uebungen: eine gemeinsame Darstellung ueberall ---------- */

/** "90 s" -> "90 s Pause"; "-" -> ""; Texte, die schon alles sagen, bleiben */
function fmtRest(rest) {
  const r = String(rest ?? "").trim();
  if (!r || r === "-" || r === "–") return "";
  if (/pause|direkt weiter/i.test(r)) return r;
  if (/^Rest der Minute$/i.test(r)) return "Rest der Minute Pause";
  const m = r.match(/^([^,]+)(,.*)$/);
  return m ? `${m[1]} Pause${m[2]}` : `${r} Pause`;
}
/** {sets: 3, reps: "45 s pro Seite"} -> "3 × 45 s pro Seite"; ein einzelner Satz mit Zeit/Text nur als Text */
function fmtSets(ex) {
  const sets = Number(ex && ex.sets) || 1, reps = String((ex && ex.reps) ?? "").trim();
  if (!reps) return sets > 1 ? `${sets} Sätze` : "";
  return sets === 1 && /[a-zäöü]/i.test(reps) ? reps : `${sets} × ${reps}`;
}
/** Zirkel (Uebungen hintereinander, Pause nach der Runde) oder EMOM? -> {kind, rounds, text} */
function exercisePlanInfo(list) {
  const ex = (list || []).filter(Boolean);
  if (ex.length < 2) return null;
  const sets = Number(ex[0].sets) || 1;
  const rests = ex.map(e => String(e.rest ?? "").trim());
  if (rests.every(r => /Rest der Minute/i.test(r))) return { kind: "emom", rounds: sets, text: `${sets} Minuten: jede Minute alle Übungen, dann Pause bis zur nächsten Minute` };
  const last = rests[rests.length - 1];
  if (sets > 1 && ex.every(e => (Number(e.sets) || 1) === sets) && rests.slice(0, -1).every(r => /direkt weiter|^-?$|^–$/i.test(r)) && /direkt weiter/i.test(rests.join(" "))) {
    const m = last.match(/(\d+(?:[–-]\d+)?\s*(?:s|min))/);
    return { kind: "zirkel", rounds: sets, text: `${sets} Runden im Kreis: alle Übungen direkt hintereinander${m ? `, dann ${m[1]} Pause` : ""}` };
  }
  return null;
}
/** Liste der Uebungen; jede Zeile traegt data-ex (antippen zeigt die Animation, js/exercise-anim.js). opts: {note} */
function exerciseListHtml(list, opts = {}) {
  const ex = (list || []).filter(e => e && e.name);
  if (!ex.length) return "";
  const info = exercisePlanInfo(ex);
  const row = (e) => {
    const rest = info ? "" : fmtRest(e.rest);
    const what = info ? String(e.reps ?? "").replace(/\s*pro Minute/i, "") : fmtSets(e);
    return `<div class="ex-row" data-ex="${escapeHtml(e.name)}"><span class="ex-name">${escapeHtml(e.name)}</span><span class="ex-spec">${[what, rest].filter(Boolean).map(escapeHtml).join(" · ")}</span>${e.weightKg ? `<span class="ex-kg">${fmtNum(e.weightKg)} kg</span>` : ""}</div>`;
  };
  return `${opts.note ? `<p class="ex-info is-note">${escapeHtml(opts.note)}</p>` : ""}${info ? `<p class="ex-info">${escapeHtml(info.text)}</p>` : ""}<div class="ex-list">${ex.map(row).join("")}</div>`;
}

/* ---------- progress bar system ---------- */

function progressBar({ name, value, target, unit = "", decimals = 0, variant = "" }) {
  const pct = target > 0 ? (value / target) * 100 : 0;
  const widthPct = clamp(pct, 0, 100);
  const cls = pct > 100 ? "over" : variant;
  const valTxt = `${fmtNum(value || 0, decimals)}${unit}`;
  const targetTxt = `${fmtNum(target || 0, decimals)}${unit}`;
  return `
    <div class="bar-block">
      <div class="bar-top"><span class="name">${name}</span><span class="value">${valTxt} <span style="color:var(--muted);font-weight:600;">/ ${targetTxt}</span></span></div>
      <div class="bar-track"><div class="bar-fill ${cls}" style="width:${widthPct}%"></div></div>
    </div>`;
}

function miniBar(value, target, variant = "") {
  const pct = target > 0 ? clamp((value / target) * 100, 0, 100) : 0;
  const cls = (target > 0 && value / target > 1) ? "over" : variant;
  return `<div class="bar-track bar-mini-track"><div class="bar-fill ${cls}" style="width:${pct}%"></div></div>`;
}

/* ---------- recovery ring ---------- */

/** Ring 0-100; ohne Wert (null) nur die graue Spur. Farbe nach Hoehe: gut = gruen, mittel = Akzent, niedrig = orange */
function recoveryRing(pct, valueLabel, sublabel) {
  const r = 40, c = 2 * Math.PI * r, has = !isEmpty(pct);
  const tone = !has ? "" : pct >= 70 ? "is-good" : pct >= 45 ? "is-mid" : "is-low";
  return `
    <div class="ring-wrap">
      <svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true">
        <circle class="ring-track" cx="48" cy="48" r="${r}"></circle>
        ${has ? `<circle class="ring-fill ${tone}" cx="48" cy="48" r="${r}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - clamp(pct, 0, 100) / 100)).toFixed(1)}"></circle>` : ""}
      </svg>
      <div class="ring-label"><span class="val">${valueLabel}</span><span class="lbl">${sublabel}</span></div>
    </div>`;
}

