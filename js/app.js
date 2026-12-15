/* Basis · Trainings-Dashboard — Rendering & Coach-Logik */

const WEEKDAYS_SHORT = { "Montag": "Mo", "Dienstag": "Di", "Mittwoch": "Mi", "Donnerstag": "Do", "Freitag": "Fr", "Samstag": "Sa", "Sonntag": "So" };
const MONTH_NAMES = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
const TYPE_ICON = { lauf: "🏃", rad: "🚴", kraft: "🏋", core: "◆", emom: "⏱", sonstiges: "•" };
const OVERRIDES_KEY = "basisOverrides_v2";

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
function fmtMin(min) {
  if (min === null || min === undefined || Number.isNaN(min)) return "–";
  if (min >= 60) {
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  return `${Math.round(min)} min`;
}
function fmtPace(secPerKm) {
  if (secPerKm === null || secPerKm === undefined || Number.isNaN(secPerKm)) return "–";
  const m = Math.floor(secPerKm / 60), s = Math.round(secPerKm % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fmtDuration(totalSec) {
  if (totalSec === null || totalSec === undefined || Number.isNaN(totalSec)) return "–";
  const h = Math.floor(totalSec / 3600), m = Math.floor((totalSec % 3600) / 60), s = Math.round(totalSec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtVal(v, unit = "") { return (v === null || v === undefined || Number.isNaN(v)) ? "–" : `${v}${unit}`; }
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function canEdit() {
  return typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE !== "viewer";
}
function statusDotHtml(dateStr, u) {
  if (!canEdit()) return `<span class="status-dot ${u.status}"></span>`;
  return `<span class="status-dot ${u.status} clickable" data-toggle-date="${dateStr}" data-toggle-unit="${escapeHtml(u.name)}"></span>`;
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

/* ---------- manual overrides (Abhaken + Tagesnotiz + Verschieben) ----------
   Werden lokal gecacht (sofortige Reaktion, funktioniert auch offline) UND
   verschluesselt zum Server gepusht, damit alle Geraete/Personen dieselben
   Aenderungen sehen statt nur der Browser, auf dem sie gemacht wurden. */

let CACHED_OVERRIDES = null;
let overridesPushTimer = null;
let OVERRIDES_BASE = null;             // Serverstand beim Laden/letzten Speichern - Grundlage fuer die Zusammenfuehrung (js/merge.js)
let OVERRIDES_SERVER_LOADED = false;   // erst pushen, wenn der Serverstand einmal geladen wurde - sonst koennte ein
                                       // veralteter lokaler Stand (ohne Dienstplan/Termine) den Serverstand ueberschreiben

function loadOverrides() {
  if (CACHED_OVERRIDES) return CACHED_OVERRIDES;
  try { return JSON.parse(localStorage.getItem(OVERRIDES_KEY) || "{}"); }
  catch { return {}; }
}
function saveOverrides(o, opts = {}) {
  CACHED_OVERRIDES = o;
  try { localStorage.setItem(OVERRIDES_KEY, JSON.stringify(o)); } catch { /* ignore */ }
  if (opts.push === false) return;
  clearTimeout(overridesPushTimer);
  overridesPushTimer = setTimeout(() => pushOverridesToServer(o), 1500);
}

async function initOverridesFromServer() {
  if (typeof IS_HOSTED === "undefined" || !IS_HOSTED || typeof CURRENT_DEK === "undefined" || !CURRENT_DEK) return;
  let encFile = null, missing = false;
  try {
    // frisch (Cache-Buster) - sonst koennte ein bis zu 5 Min alter Stand spaeter ueberschrieben werden
    encFile = await fetchFreshFile("data/overrides.enc.json");
  } catch (err) {
    if (err && err.status === 404) missing = true;
  }
  if (encFile) {
    try {
      CACHED_OVERRIDES = await decryptDataFile(CURRENT_DEK, encFile);
      OVERRIDES_BASE = typeof fxClone === "function" ? fxClone(CACHED_OVERRIDES) : null;
      OVERRIDES_SERVER_LOADED = true;
      return;
    } catch { /* nicht entschluesselbar -> lokaler Stand, aber nicht pushen */ }
  }
  OVERRIDES_SERVER_LOADED = missing;
  try { CACHED_OVERRIDES = JSON.parse(localStorage.getItem(OVERRIDES_KEY) || "{}"); }
  catch { CACHED_OVERRIDES = {}; }
}

let PLAN_LOCAL_CHANGE_AT = 0;          // letzte Aenderung der Plan-Eingaben (__plan) auf DIESER Seite (applyPlanChange / dpStage)

async function pushOverridesToServer(overrides) {
  if (typeof IS_HOSTED === "undefined" || !IS_HOSTED || typeof CURRENT_DEK === "undefined" || !CURRENT_DEK) return;
  if (!canEdit() || !OVERRIDES_SERVER_LOADED) return;
  try {
    // Schutz vor dem Ueberschreiben: aktuellen Serverstand holen und nur die eigenen Aenderungen dieser Seite
    // (gegenueber dem beim Laden gemerkten Stand) darueberlegen. So ersetzt eine alte, offene Seite nie wieder
    // Plan-Aenderungen, die zwischendurch ausserhalb der Seite gemacht wurden.
    let toSend = overrides;
    if (OVERRIDES_BASE && typeof fxMerge3 === "function") {
      try {
        const server = await decryptDataFile(CURRENT_DEK, await fetchFreshFile("data/overrides.enc.json"));
        if (server && typeof server === "object") {
          const merged = fxMerge3(OVERRIDES_BASE, overrides, server);
          if (merged && typeof merged === "object") {
            toSend = merged;
            CACHED_OVERRIDES = merged;
            try { localStorage.setItem(OVERRIDES_KEY, JSON.stringify(merged)); } catch { /* ignore */ }
          }
        }
      } catch { /* Serverstand nicht lesbar -> nicht blind schreiben, naechste Aenderung versucht es erneut */ return; }
    }
    const encrypted = await encryptJson(CURRENT_DEK, toSend);
    const res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save-overrides", payload: encrypted }),
    });
    if (res && res.ok && typeof fxClone === "function") OVERRIDES_BASE = fxClone(toSend);
  } catch { /* naechste Aenderung versucht es erneut */ }
}
const STATUS_CYCLE = { planned: "done", done: "skipped", skipped: "planned" };

function setUnitOverride(date, unitName, status) {
  const overrides = loadOverrides();
  const day = overrides[date] || { units: {}, note: "" };
  day.units[unitName] = status;
  overrides[date] = day;
  saveOverrides(overrides);
}
function setNoteOverride(date, text) {
  const overrides = loadOverrides();
  const day = overrides[date] || { units: {}, note: "" };
  day.note = text;
  overrides[date] = day;
  saveOverrides(overrides);
}
/* ---------- Coach-Rueckmeldung -> Planaenderung ----------
   Feste Stichwoerter statt KI. Alle Aktionen aendern nur die Plan-EINGABEN
   (Krankheit, Fortschritt, Deload) - der Planer im Sync berechnet daraus den
   neuen Plan. Jederzeit umkehrbar. */

const FB_LONGRIDE_ON_RE = /langes rad.*(rein|wieder|einbauen|dazu|einplanen|aktivier)|(rein|wieder|einbauen|dazu|einplanen).*langes rad/i;
const FB_LONGRIDE_OFF_RE = /langes rad.*(raus|weg|streichen|nicht mehr|ohne)|(kein|ohne) langes rad/i;
const FB_HEALTHY_RE = /wieder (gesund|fit)|bin gesund|nicht mehr krank|gesund geworden|krank(heit)? vorbei/i;
const FB_SICK_RE = /\b(bin|ich bin|bin grad|bin gerade)\b.*\b(krank|erkältet|erkaeltet|verletzt)\b|krank(heit)?|erkältung|erkaeltung|grippe|fieber|infekt/i;
const FB_ADVANCE_RE = /(hoch|steiger|mehr|aufstock|schneller)\w*.*(gehen|können|koennen|machen|werden)|können.*(hoch|steiger|mehr)|koennen.*(hoch|steiger|mehr)|fühlt sich (richtig |sehr |echt )?gut|fuehlt sich (richtig |sehr |echt )?gut|fühle mich (richtig |sehr |echt )?(gut|stark|fit)|läuft (richtig |sehr |echt )?gut/i;
const FB_HOLD_RE = /stagnier|nicht (weiter )?(hoch|steiger)|gleich lassen|so lassen|pause.*fortschritt|fortschritt.*pause|nicht mehr steigern/i;
const FB_DELOAD_RE = /beine.*(schwer|müde|kaputt)|müde beine|erschöpft|ausgelaugt|übertraining|zu viel training/i;
const FB_CLEAR_RE = /beine.*(gut|frisch|stark|erholt)|erholt heute/i;

const FB_PAIN_END_RE = /(knie|wade|schienbein|fuß|fuss|achilles|rücken|rueck|muskelkater|schmerz|weh)\w*.*(wieder gut|nicht mehr|weg|vorbei|schmerzfrei|besser)|(wieder|bin) schmerzfrei|keine schmerzen( mehr)?/i;
function detectInjuryArea(t) {
  if (/muskelkater/i.test(t)) return "muskelkater";
  if (/knie/i.test(t)) return "knie";
  if (/achilles|ferse|fuß|fuss|sprunggelenk/i.test(t)) return "fuss";
  if (/wade|schienbein/i.test(t)) return "wade";
  if (/rücken|ruecken/i.test(t)) return "ruecken";
  if (/schmerz|tut.*weh|zwickt|verletzt|hüfte|leiste|oberschenkel|zerrung/i.test(t)) return "sonstiges";
  return null;
}

function detectFeedbackAdjustment(text) {
  if (FB_PAIN_END_RE.test(text) && !/gesund|krank/i.test(text) && (activeInjury() || detectInjuryArea(text))) return "injury_end";
  const injArea = detectInjuryArea(text);
  if (injArea && !/krank|erkältung|erkaeltung|grippe|fieber/i.test(text)) return "injury_" + injArea;
  if (FB_LONGRIDE_OFF_RE.test(text)) return "longride_off";
  if (FB_LONGRIDE_ON_RE.test(text)) return "longride_on";
  if (FB_HEALTHY_RE.test(text)) return "healthy";
  if (FB_HOLD_RE.test(text)) return "hold";
  if (FB_SICK_RE.test(text) && !/nicht krank/i.test(text)) return "sick";
  if (FB_DELOAD_RE.test(text)) return "deload";
  if (FB_ADVANCE_RE.test(text)) return "advance";
  if (FB_CLEAR_RE.test(text)) return "clear";
  return null;
}

function setDeloadOverride(weekStart, active, reason) {
  const overrides = loadOverrides();
  overrides.__deload = overrides.__deload || {};
  if (active) overrides.__deload[weekStart] = { active: true, reason };
  else delete overrides.__deload[weekStart];
  saveOverrides(overrides, { push: false });
}

function getDeloadOverride(weekStart) {
  const overrides = loadOverrides();
  return (overrides.__deload && overrides.__deload[weekStart]) || null;
}

function applyDeload(data) {
  // Die Reduktion selbst rechnet der Planer (sync/planner.py) - hier nur Hinweis-Flags.
  const deload = getDeloadOverride(data.week.startDate);
  data.week.deloadActive = !!(deload && deload.active);
  data.week.deloadReason = deload ? deload.reason : null;
}

function applyOverrides(data) {
  const overrides = loadOverrides();
  const applyTo = (units, dateStr) => {
    const day = overrides[dateStr];
    if (!day || !day.units) return;
    units.forEach(u => {
      if (Object.prototype.hasOwnProperty.call(day.units, u.name)) {
        u.status = day.units[u.name];
      }
    });
  };
  applyTo(data.today.units, data.today.date);
  data.week.days.forEach(d => applyTo(d.units, d.date));
  applyTimeOverrides(data.today.units, data.today.date);
  data.week.days.forEach(d => applyTimeOverrides(d.units, d.date));
  data.today.note = (overrides[data.today.date] && overrides[data.today.date].note) || "";
}

/* ---------- manuelle Uhrzeit-Anpassung einer Einheit (z.B. "Rad morgens nicht
   geschafft, mache es nachmittags") - ersetzt eine evtl. vorhandene Zeit-
   Angabe im Detail-Text, statt sie zu duplizieren. ---------- */

const TIME_ANNOTATION_RE = / · \d{2}:\d{2} Uhr(, nüchtern)?( \(angepasst\))?$/;

function setTimeOverride(date, unitName, time) {
  const overrides = loadOverrides();
  overrides.__times = overrides.__times || {};
  const key = `${date}|${unitName}`;
  if (!time) delete overrides.__times[key];
  else overrides.__times[key] = time;
  saveOverrides(overrides);
}

function applyTimeOverrides(units, dateStr) {
  const overrides = loadOverrides();
  const times = overrides.__times || {};
  units.forEach(u => {
    const time = times[`${dateStr}|${u.name}`];
    if (!time) return;
    u.detail = `${u.detail.replace(TIME_ANNOTATION_RE, "")} · ${time} Uhr (angepasst)`;
    u.timeOverride = time;
  });
}

function timeOverrideHtml(u, currentDate) {
  if (!canEdit()) return "";
  return `<input type="time" class="text-input time-override-input" data-date="${currentDate}" data-unit="${escapeHtml(u.name)}" value="${u.timeOverride || ""}" title="Uhrzeit anpassen (z. B. Rad morgens nicht geschafft → nachmittags)" style="max-width:92px; padding:6px 8px; font-size:12px; flex-shrink:0;" />`;
}

/* ---------- manuelles Verschieben einer Einheit auf einen anderen Wochentag ---------- */

function setMoveOverride(weekStart, homeWeekday, unitName, targetDate) {
  const overrides = loadOverrides();
  overrides.__moves = overrides.__moves || {};
  const key = `${weekStart}|${homeWeekday}|${unitName}`;
  if (targetDate === null) delete overrides.__moves[key];
  else overrides.__moves[key] = targetDate;
  saveOverrides(overrides);
}

/* ---------- verworfene Tausch-Vorschläge bei Anfragen (persistiert, sonst
   taucht der Vorschlag beim naechsten Neu-Rendern/Reload wieder auf) ---------- */

function setSwapDismissed(issueNumber) {
  const overrides = loadOverrides();
  overrides.__dismissedSwaps = overrides.__dismissedSwaps || {};
  overrides.__dismissedSwaps[issueNumber] = true;
  saveOverrides(overrides);
}
function isSwapDismissed(issueNumber) {
  const overrides = loadOverrides();
  return !!(overrides.__dismissedSwaps && overrides.__dismissedSwaps[issueNumber]);
}

function applyMoves(data) {
  const overrides = loadOverrides();
  const moves = overrides.__moves || {};
  const weekStart = data.week.startDate;
  const dayByWeekday = {};
  data.week.days.forEach(d => {
    dayByWeekday[d.weekday] = d;
    d.units.forEach(u => { u.homeWeekday = d.weekday; });
  });
  Object.entries(moves).forEach(([key, targetDate]) => {
    const [wk, homeWeekday, unitName] = key.split("|");
    if (wk !== weekStart) return;
    const homeDay = dayByWeekday[homeWeekday];
    const targetDay = data.week.days.find(d => d.date === targetDate);
    if (!homeDay || !targetDay || homeDay.date === targetDate) return;
    const idx = homeDay.units.findIndex(u => u.name === unitName);
    if (idx === -1) return;
    const [unit] = homeDay.units.splice(idx, 1);
    unit.movedFromWeekday = homeWeekday;
    targetDay.units.push(unit);
  });
  const todayDay = data.week.days.find(d => d.date === data.today.date);
  if (todayDay) data.today.units = todayDay.units;
}

function moveSelectHtml(u, currentDate, weekDays, weekStart) {
  if (!canEdit()) return "";
  const options = weekDays.map(d =>
    `<option value="${d.date}" ${d.date === currentDate ? "selected" : ""}>${WEEKDAYS_SHORT[d.weekday]}</option>`
  ).join("");
  return `<select class="move-select" data-week-start="${weekStart}" data-home-weekday="${u.homeWeekday}" data-move-unit="${escapeHtml(u.name)}" title="Einheit auf anderen Tag verschieben">${options}</select>`;
}

function autoMoveButtonHtml(u, weekStart) {
  if (!canEdit()) return "";
  return `<button class="btn-small auto-move-btn" type="button" style="padding:6px 9px; font-size:12px;"
    data-auto-week="${escapeHtml(weekStart || "")}" data-auto-weekday="${u.homeWeekday}" data-auto-unit="${escapeHtml(u.name)}"
    title="Automatisch auf einen sinnvollen Tag verschieben – oder streichen, falls keiner passt">🪄</button>`;
}

/* ---------- Gewicht von Hand eintragen (vorübergehend statt Waage) ----------
   Gespeichert in overrides __plan.bodyWeights {"YYYY-MM-DD": kg}; der Sync übernimmt es wie eine Messung. */

function manualWeightToday(dateStr) {
  const bw = (((loadOverrides() || {}).__plan || {}).bodyWeights) || {};
  const v = Number(bw[dateStr]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function bodyWeightRowHtml(dateStr) {
  if (!canEdit() || typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE !== "owner") return "";
  const cur = manualWeightToday(dateStr);
  return `
    <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--line, #ffffff22); display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
      <span class="card-note">Gewicht heute:</span>
      <input id="bw-input" class="text-input" type="text" inputmode="decimal" placeholder="z. B. 82,4" value="${cur != null ? String(cur).replace(".", ",") : ""}" style="flex:0 0 100px; padding:7px 10px;" />
      <span class="card-note">kg</span>
      <button class="btn-small bw-save-btn" type="button" data-bw-date="${escapeHtml(dateStr)}">${cur != null ? "Ändern" : "Eintragen"}</button>
    </div>`;
}

function saveBodyWeight(dateStr) {
  const input = document.getElementById("bw-input");
  if (!input) return;
  const kg = Math.round(parseFloat(String(input.value).replace(",", ".")) * 10) / 10;
  if (!Number.isFinite(kg) || kg < 30 || kg > 250) {
    showToast(`<div class="title">Gewicht prüfen</div><div>Bitte eine Zahl in kg eingeben, z. B. 82,4.</div>`);
    return;
  }
  applyPlanChange(`Gewicht ${String(kg).replace(".", ",")} kg eingetragen`, plan => {
    plan.bodyWeights = plan.bodyWeights || {};
    plan.bodyWeights[dateStr] = kg;
  });
}

function showToast(html, ms = 7000) {
  const panel = document.getElementById("sync-panel");
  if (!panel) return;
  panel.innerHTML = html;
  panel.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => { panel.hidden = true; }, ms);
}

/**
 * Sucht regelbasiert den sinnvollsten verbleibenden Tag dieser Woche fuer eine
 * Einheit: Schluesseltage bleiben tabu, Tage mit bereits gleicher Pflicht-Sportart
 * (z. B. schon ein Pflicht-Lauf/-Rad) werden vermieden, sonst gewinnt der Tag mit
 * der geringsten bestehenden Last. Findet sich nichts Sinnvolles, wird die
 * Einheit stattdessen als "abgelehnt" markiert statt sie irgendwo reinzuquetschen.
 */
/* ---------- Zauberstab: Einheit automatisch auf einen sinnvollen Tag verschieben ----------
   Funktioniert in der aktuellen Woche UND in der Wochenvorschau.
   Studio-Einheiten (Stairmaster, Kraft, EMOM, Core …) landen bevorzugt an einem Tag,
   an dem du sowieso im Studio bist (andere Studio-Einheit oder Schicht) – direkt davor/danach. */

const GYM_UNIT_RE = /Studio|Stairmaster|Rückwärtsgehen|Laufband|Ergo|Rudern|Seilspringen|Sprung/i;
function isGymUnit(u) {
  if (!u || /Mobility/i.test(u.name || "")) return false;
  if (u.type === "kraft" || u.type === "emom" || u.type === "core") return true;
  return GYM_UNIT_RE.test(`${u.name || ""} ${u.detail || ""}`);
}

function unitStartMin(u) {
  const t = unitTimeInfo(u).time;
  return t ? hmToMin(t) : null;
}

function shiftIntervalsFor(dateStr) {
  return agendaItemsFor(dateStr)
    .filter(it => it.kind === "arbeit" && it.start && it.end)
    .map(it => [hmToMin(it.start), hmToMin(it.end)]);
}

function isRestLikeDay(day) {
  return /Ruhetag|kein Training|Prüfung|Pause/i.test(day.focus || "");
}

/** Startzeit (Minuten) für eine Studio-Einheit direkt neben den anderen Studio-Einheiten bzw. der Schicht – oder null. */
function gymSlotFor(day, unit) {
  const dur = unit.plannedDurationMin || 15;
  const DAY_START = 6 * 60, DAY_END = 22 * 60;
  const shifts = shiftIntervalsFor(day.date);
  const units = day.units.filter(u => u.name !== unit.name);
  const taken = units.map(u => { const s = unitStartMin(u); return s == null ? null : [s, s + (u.plannedDurationMin || 15)]; }).filter(Boolean);
  const blocked = [...shifts, ...taken];
  const free = (s) => s >= DAY_START && s + dur <= DAY_END && !blocked.some(([a, b]) => s < b && s + dur > a);
  const round5 = (m) => Math.ceil(m / 5) * 5;
  const anchors = [];
  const gym = units.filter(u => isGymUnit(u) && unitStartMin(u) != null).sort((x, y) => unitStartMin(x) - unitStartMin(y));
  if (gym.length) {
    const last = gym[gym.length - 1], first = gym[0];
    anchors.push(round5(unitStartMin(last) + (last.plannedDurationMin || 15)));   // direkt danach
    anchors.push(unitStartMin(first) - dur);                                      // direkt davor
  }
  shifts.forEach(([s, e]) => { anchors.push(e); anchors.push(s - dur); });        // direkt nach / vor der Schicht (Studio = Arbeitsplatz)
  const hit = anchors.find(free);
  return hit == null ? null : hit;
}

function autoRescheduleUnit(homeWeekday, unitName, weekStartArg) {
  if (!APP_DATA) return;
  const data = APP_DATA;
  const weekStart = weekStartArg || data.week.startDate;
  const todayDate = data.today.date;
  const days = weekStart === data.week.startDate ? data.week.days
    : (typeof futureWeekDays === "function" ? futureWeekDays(weekStart, data) : null);
  if (!days) {
    showToast(`<div class="title">Nicht möglich</div><div>Für diese Woche gibt es noch keinen Plan.</div>`);
    return;
  }

  let currentDay = null, unit = null;
  days.forEach(d => {
    const found = d.units.find(u => u.name === unitName && u.homeWeekday === homeWeekday);
    if (found) { currentDay = d; unit = found; }
  });
  if (!unit || !currentDay) {
    showToast(`<div class="title">Nicht gefunden</div><div>„${escapeHtml(unitName)}" steht nicht mehr in dieser Woche. Seite neu laden und nochmal versuchen.</div>`);
    return;
  }

  const gymUnit = isGymUnit(unit);
  let best = null, bestScore = Infinity, bestTime = null;
  days.forEach(d => {
    if (d.date < todayDate || d.date === currentDay.date) return;
    if (isRestLikeDay(d)) return;
    if (d.units.some(u => u.name === unitName)) return;
    if (unit.tag === "pflicht" && d.units.some(u => u.keySession)) return;
    if (unit.tag === "pflicht" && d.units.some(u => u.type === unit.type && u.tag === "pflicht")) return;
    let time = null, score = d.units.length;
    if (gymUnit) {
      const slot = gymSlotFor(d, unit);
      if (slot == null) return;
      time = minToHm(slot);
      const inGym = d.units.some(u => u.name !== unitName && isGymUnit(u)) || shiftIntervalsFor(d.date).length > 0;
      if (inGym) score -= 20;                    // da bist du sowieso im Studio
    } else {
      time = suggestTimeForDay(d.date, unit);
      if (!time) return;
    }
    if (d.units.some(u => u.keySession)) score += 5;   // neben einer Key-Einheit nur, wenn nichts Besseres frei ist
    if (score < bestScore) { bestScore = score; best = d; bestTime = time; }
  });

  if (!best) {
    setUnitOverride(currentDay.date, unitName, "skipped");
    showToast(`<div class="title">Kein guter Tag gefunden</div><div>An keinem anderen Tag dieser Woche passt „${escapeHtml(unitName)}" sinnvoll rein – darum für diese Woche gestrichen statt reingequetscht.</div>`);
  } else {
    // eine evtl. alte Uhrzeit am bisherigen Tag entfernen
    setTimeOverride(currentDay.date, unitName, "");
    const isHome = isoAddDays(weekStart, WD_NAMES.indexOf(homeWeekday)) === best.date;
    setMoveOverride(weekStart, homeWeekday, unitName, isHome ? null : best.date);
    setTimeOverride(best.date, unitName, bestTime || "");
    const why = gymUnit && bestScore < 0 ? "an dem Tag bist du sowieso im Studio" : "passend zu Dienstplan &amp; Terminen";
    showToast(`<div class="title">Automatisch verschoben</div><div>„${escapeHtml(unitName)}" → ${best.weekday} (${fmtDateShort(best.date)})${bestTime ? `, ${bestTime} Uhr` : ""} – ${why}.</div>`);
  }
  renderAll();
}

/* ---------- progress bar system ---------- */

function progressBar({ name, value, target, unit = "", decimals = 0, variant = "" }) {
  const pct = target > 0 ? (value / target) * 100 : 0;
  const widthPct = clamp(pct, 0, 100);
  const cls = pct > 100 ? "over" : variant;
  const valTxt = `${value.toFixed(decimals)}${unit}`;
  const targetTxt = `${target.toFixed(decimals)}${unit}`;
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

let ringCounter = 0;
function recoveryRing(pct, valueLabel, sublabel) {
  ringCounter++;
  const gid = `ring-grad-${ringCounter}`;
  const r = 40, c = 2 * Math.PI * r;
  const offset = c * (1 - clamp(pct, 0, 100) / 100);
  let stops;
  if (pct >= 70) stops = ["#2f7dc4", "#2fd6a0"];
  else if (pct >= 45) stops = ["#1d3a5f", "#5bc4f0"];
  else stops = ["#3a2712", "#f2a13c"];
  return `
    <div class="ring-wrap">
      <svg viewBox="0 0 96 96" width="96" height="96">
        <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${stops[0]}"/><stop offset="100%" stop-color="${stops[1]}"/>
        </linearGradient></defs>
        <circle class="ring-track" cx="48" cy="48" r="${r}"></circle>
        <circle class="ring-fill" cx="48" cy="48" r="${r}" stroke="url(#${gid})"
          stroke-dasharray="${c}" stroke-dashoffset="${offset}"></circle>
      </svg>
      <div class="ring-label"><span class="val">${valueLabel}</span><span class="lbl">${sublabel}</span></div>
    </div>`;
}

/* ---------- line charts (no external lib) ---------- */

function lineChartSVG(points, opts = {}) {
  const w = 640, h = opts.compact ? 70 : 200;
  if (!points || points.length === 0) {
    return opts.compact ? `<svg class="chart-svg" viewBox="0 0 ${w} ${h}"></svg>`
      : `<svg class="chart-svg" viewBox="0 0 ${w} ${h}"><text class="chart-axis-label" x="${w/2}" y="${h/2}" text-anchor="middle">noch keine Daten</text></svg>`;
  }
  const padL = opts.compact ? 2 : 40, padR = opts.compact ? 2 : 14;
  const padT = opts.compact ? 4 : 16, padB = opts.compact ? 4 : 26;
  const innerW = w - padL - padR, innerH = h - padT - padB;
  const values = points.map(p => p.value);
  let min = Math.min(...values), max = Math.max(...values);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.15;
  min -= pad; max += pad;
  const xStep = points.length > 1 ? innerW / (points.length - 1) : 0;

  const xy = points.map((p, i) => {
    const x = padL + i * xStep;
    const t = (p.value - min) / (max - min);
    const y = opts.invert ? padT + t * innerH : padT + innerH - t * innerH;
    return { x, y, label: p.label, value: p.value };
  });

  const pathD = xy.map((p, i) => (i === 0 ? "M" : "L") + p.x.toFixed(1) + "," + p.y.toFixed(1)).join(" ");
  const gid = "area-grad-" + Math.random().toString(36).slice(2, 8);
  const areaD = `${pathD} L${xy[xy.length - 1].x.toFixed(1)},${padT + innerH} L${xy[0].x.toFixed(1)},${padT + innerH} Z`;

  let gridLines = "", xLabels = "";
  if (!opts.compact) {
    gridLines = [0, 0.5, 1].map(f => {
      const y = padT + innerH * f;
      return `<line class="chart-grid-line" x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}"/>`;
    }).join("");
    const step = Math.max(1, Math.ceil(points.length / 6));
    xLabels = xy.filter((_, i) => i % step === 0 || i === xy.length - 1)
      .map(p => `<text class="chart-axis-label" x="${p.x}" y="${h - 8}" text-anchor="middle">${p.label}</text>`).join("");
  }
  const dots = xy.map(p => `<circle class="chart-dot" cx="${p.x}" cy="${p.y}" r="${opts.compact ? 2 : 3.2}"></circle>`).join("");

  return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#5bc4f0" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#5bc4f0" stop-opacity="0"/>
      </linearGradient></defs>
      ${gridLines}
      <path d="${areaD}" fill="url(#${gid})" stroke="none"></path>
      <path class="chart-line" d="${pathD}"></path>
      ${opts.compact ? "" : dots}
      ${xLabels}
    </svg>`;
}

/* ---------- gestapeltes Wochenplan-Balkendiagramm (Woche-Tab) ---------- */

function weekPlanBarsSVG(weeks) {
  const w = 640, h = 130;
  const padL = 28, padR = 10, padT = 8, padB = 18;
  const innerW = w - padL - padR, innerH = h - padT - padB;
  const totals = weeks.map(wk => wk.runHours + wk.bikeHours + wk.strengthHours);
  const maxTotal = Math.max(...totals, 1) * 1.15;
  const slot = innerW / weeks.length;
  const barWidth = Math.max(1.5, Math.min(20, slot * 0.65));
  const scale = innerH / maxTotal;
  const monthOf = (label) => (label || "").split(".")[1];
  const monthShort = (mm) => MONTH_NAMES[parseInt(mm, 10) - 1]?.slice(0, 3) || "";

  const gridCount = 4;
  const gridLines = Array.from({ length: gridCount + 1 }, (_, i) => {
    const frac = i / gridCount;
    const y = padT + innerH * (1 - frac);
    const val = Math.round(maxTotal * frac);
    return `<line class="chart-grid-line" x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}"/>` +
      `<text class="chart-axis-label" x="${padL - 6}" y="${y + 3}" text-anchor="end">${val}h</text>`;
  }).join("");

  const bars = weeks.map((wk, i) => {
    const x = padL + i * slot + (slot - barWidth) / 2;
    const segs = [
      { val: wk.runHours, color: "var(--sky-400)" },
      { val: wk.bikeHours, color: "var(--ocean-600)" },
      { val: wk.strengthHours, color: "var(--teal)" },
    ];
    let yCursor = padT + innerH;
    const rects = segs.filter(s => s.val > 0).map(seg => {
      const segH = Math.max(seg.val * scale, 1);
      yCursor -= segH;
      return `<rect x="${x.toFixed(1)}" y="${yCursor.toFixed(1)}" width="${barWidth}" height="${segH.toFixed(1)}" fill="${seg.color}" rx="1"></rect>`;
    }).join("");
    const highlight = wk.isCurrent
      ? `<rect x="${(x - 4).toFixed(1)}" y="${padT - 4}" width="${barWidth + 8}" height="${innerH + 8}" fill="none" stroke="var(--sky-400)" stroke-width="1.5" rx="6" opacity="0.55"></rect>`
      : "";
    const recoveryDot = wk.weekType === "recovery"
      ? `<circle cx="${(x + barWidth / 2).toFixed(1)}" cy="${padT - 1}" r="2" fill="var(--amber)"></circle>`
      : "";
    const noteDot = wk.note
      ? `<circle cx="${(x + barWidth / 2).toFixed(1)}" cy="${padT - 1}" r="2" fill="var(--sky-400)"></circle>`
      : "";

    const thisMonth = monthOf(wk.label);
    const prevMonth = i > 0 ? monthOf(weeks[i - 1].label) : null;
    const showLabel = i === 0 || thisMonth !== prevMonth;
    const labelStyle = wk.isCurrent ? ' style="fill:var(--ice-300); font-weight:700;"' : "";
    const label = showLabel
      ? `<text class="chart-axis-label" x="${(x + barWidth / 2).toFixed(1)}" y="${h - padB + 14}" text-anchor="middle"${labelStyle}>${monthShort(thisMonth)}</text>`
      : "";
    // Grosszuegiger unsichtbarer Hit-Bereich ueber den ganzen Slot, weil die
    // Balken bei 51 Wochen im Chart teils nur 1-2px schmal sind.
    const hit = `<rect class="week-bar-hit" data-week-idx="${i}" x="${(padL + i * slot).toFixed(1)}" y="${padT}" width="${slot.toFixed(1)}" height="${innerH}" fill="transparent" style="cursor:pointer;"></rect>`;
    return `${highlight}${rects}${recoveryDot}${noteDot}${label}${hit}`;
  }).join("");

  return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}">${gridLines}${bars}</svg>`;
}

function weekPlanDetailText(wk) {
  if (!wk) return "";
  const typeLabel = escapeHtml(wk.phaseLabel || (wk.weekType === "recovery" ? "Recovery-Woche" : "Aufbau-Woche"));
  const parts = [`<b>Woche ab ${escapeHtml(wk.label)}</b> – ${typeLabel}`];
  if (wk.note) parts.push(escapeHtml(wk.note));
  parts.push(`Geschätzt: ${wk.runHours}h Laufen, ${wk.bikeHours}h Rad, ${wk.strengthHours}h Kraft/Core`);
  return parts.join(" · ");
}

function weekPreviewDaysHtml(days) {
  if (!days) return "";
  return `<div class="week-grid" style="margin-top:10px;">${days.map(d => `
    <div class="day-col">
      <div class="day-col-head"><span class="day-name">${d.weekday}</span><span class="day-date">${fmtDateShort(d.date)}</span></div>
      ${dayFocusHtml(d.focus)}
      <div class="stack" style="gap:6px;">${d.units.length ? sortUnitsByTime(d.units).map(u => unitAccordionHtml(u, d.date, { statusDot: false, controls: false })).join("") : `<div class="card-note">Nichts geplant.</div>`}</div>
    </div>`).join("")}</div>`;
}

function setupWeekPlanClicks(weeks) {
  const detail = document.getElementById("week-plan-detail");
  const svg = detail ? detail.closest(".card").querySelector(".chart-svg") : null;
  if (!svg || !detail) return;
  svg.querySelectorAll(".week-bar-hit").forEach(hit => {
    hit.addEventListener("click", () => {
      const wk = weeks[Number(hit.dataset.weekIdx)];
      detail.style.display = "block";
      detail.innerHTML = weekPlanDetailText(wk) + weekPreviewDaysHtml(wk.days);
    });
  });
}

/* ---------- shared: full week overview (Heute + Woche + Kraft) ---------- */

/* ---------- Einheiten als aufklappbare, nach Uhrzeit sortierte Liste ----------
   Zugeklappt: Uhrzeit, Name, Kennzeichen, Dauer. Aufgeklappt: Beschreibung, Übungen, Steuerung. */

const OPEN_UNITS = new Set();          // aufgeklappte Einheiten bleiben beim Neuzeichnen offen
const UNIT_TIME_RE = / · (\d{2}):(\d{2}) Uhr(, [^·(]*)?( \(angepasst\))?/g;
const UNIT_LIB_KEY = { "Push": "push", "Pull": "pull", "Schweres Beintraining": "heavyLegsHybrid", "Core (zu Hause)": "core", "Core (Studio)": "coreGym",
  "Bein-Stabi": "legStabi", "Bein-Supersätze": "legSupersets", "Arme/Schultern": "armShoulders",
  "Bein-Ausdauer-Tag": "legEndurance", "Schulter/Arme": "armsHybrid", "Oberkörper-EMOM": "upperEmom1", "Core": "coreHybrid",
  "Ergo-Blöcke (Rudern/SkiErg)": "ergoBlocks", "Ergo-Blöcke (leicht)": "ergoBlocks", "Mobility Beine (12 min)": "mobilityLegs", "Plyometrie": "plyoHybrid" };

function unitTimeInfo(u) {
  const detail = u.detail || "";
  let last = null;
  for (const m of detail.matchAll(UNIT_TIME_RE)) last = m;
  const time = u.timeOverride || (last ? `${last[1]}:${last[2]}` : null);
  const note = last && last[3] ? last[3].replace(/^,\s*/, "").trim() : "";
  const body = last ? detail.replace(last[0], "") : detail;
  return { time, note, body: body.replace(/^ · |^· /, "").trim() };
}

function sortUnitsByTime(units) {
  const order = { rad: 0, lauf: 1, kraft: 2, core: 3, emom: 4 };
  const key = u => { const t = unitTimeInfo(u).time; return t ? parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3), 10) : 100000; };
  return units.map((u, i) => ({ u, i })).sort((a, b) => key(a.u) - key(b.u) || (order[a.u.type] ?? 9) - (order[b.u.type] ?? 9) || a.i - b.i).map(x => x.u);
}

function unitExercisesHtml(u) {
  let ex = u.exercises;
  if ((!ex || !ex.length) && UNIT_LIB_KEY[u.name] && typeof currentLibrary === "function" && typeof APP_DATA !== "undefined" && APP_DATA) {
    const entry = currentLibrary(APP_DATA)[UNIT_LIB_KEY[u.name]];
    ex = entry && entry.exercises;
  }
  if (!ex || !ex.length) return "";
  return `<ul class="uacc-ex">${ex.map(e => `<li><b>${escapeHtml(e.name)}</b> – ${escapeHtml(e.sets)} × ${escapeHtml(e.reps)}${e.rest && e.rest !== "-" ? ` · Pause ${escapeHtml(e.rest)}` : ""}${e.weightKg ? ` · ${escapeHtml(e.weightKg)} kg` : ""}</li>`).join("")}</ul>`;
}

/** opts: { weekDays, weekStart, controls: false schaltet Verschieben/Zeit ab, statusDot: false } */
function unitAccordionHtml(u, dateStr, opts = {}) {
  const info = unitTimeInfo(u);
  const key = `${dateStr}|${u.name}`;
  const showControls = opts.weekDays && opts.controls !== false && canEdit();
  const controls = showControls
    ? `<div class="uacc-controls">${timeOverrideHtml(u, dateStr)}${u.isExtra ? "" : moveSelectHtml(u, dateStr, opts.weekDays, opts.weekStart)}${u.isExtra ? "" : autoMoveButtonHtml(u, opts.weekStart)}</div>`
    : "";
  const chips = `${u.keySession ? '<span class="unit-key-badge">Key</span>' : ""}${u.planLabel ? `<span class="unit-key-badge" style="color:var(--sky-400);">${escapeHtml(u.planLabel)}</span>` : ""}${info.note ? `<span class="uacc-chip">${escapeHtml(info.note)}</span>` : ""}${u.tag === "bonus" ? '<span class="uacc-chip">optional</span>' : ""}`;
  return `
    <details class="unit-acc ${u.status || "planned"} t-${escapeHtml(u.type || "x")}" data-ukey="${escapeHtml(key)}" ${OPEN_UNITS.has(key) ? "open" : ""}>
      <summary>
        ${opts.statusDot === false ? "" : statusDotHtml(dateStr, u)}
        <span class="uacc-time">${info.time || "–"}</span>
        <span class="uacc-name">${escapeHtml(u.title || u.name)}</span>
        ${chips}
        <span class="uacc-dur">${u.plannedDurationMin ? `${u.plannedDurationMin} min` : ""}</span>
      </summary>
      <div class="uacc-body">
        ${info.body ? `<div class="unit-detail">${escapeHtml(info.body)}</div>` : ""}
        ${unitExercisesHtml(u)}
        ${u.why ? `<div class="uacc-why"><b>Warum:</b> ${escapeHtml(u.why)}</div>` : ""}
        ${u.movedFromWeekday ? `<div class="moved-note">verschoben von ${u.movedFromWeekday}</div>` : ""}
        ${controls}
      </div>
    </details>`;
}

/** Tageshinweis: erste Angabe sichtbar, der Rest (Abfahrt, Fahrzeiten ...) auf Klick */

/* ---------- Boots-Empfehlung pro Tag (Blackroll: Blau = Standard-Regeneration, Gelb = Mix, Gruen = locker/pulsierend) ---------- */
function recoveryForDay(units) {
  const list = (units || []).filter(u => u && u.status !== "skipped");
  let load = 0;
  list.forEach(u => {
    const n = String(u.name || "");
    const km = parseFloat(String(u.detail || "").replace(",", "."));
    if (/Langer Lauf|VO2|Intervall|Schwelle|Backyard|schwere?s? Bein|Beintraining/i.test(n)) load += 4;
    else if (u.type === "lauf") load += (km >= 10 ? 4 : 1.5);
    else if (u.type === "kraft") load += 1.5;
    else if (u.type === "rad") load += 1;
    else if (u.type === "emom") load += 1.5;
    else load += 0.25;
  });
  // Stufe 2–5 (die Boots haben fuenf Druckstufen, 20–120 mmHg; Stufe 1 bringt laut Willi nichts): je haerter der Tag, desto hoeher, Stufe 5 an den haertesten Tagen; Druck darf nie schmerzen
  const hardest = list.some(u => /Backyard|Simulation/i.test(String(u.name || ""))) || load >= 5.5;
  if (load >= 4) return { color: "blue", name: "Blau", level: hardest ? 5 : 4, min: "45–60 min", why: "Harter Tag: Standard-Regeneration nach der Einheit (Kammern von unten nach oben)." };
  if (load >= 1.5) return { color: "yellow", name: "Gelb", level: 3, min: "30–45 min", why: "Mittlerer Tag: Mix aus Regeneration und Durchblutung." };
  return { color: "green", name: "Grün", level: 2, min: "30 min", why: list.length ? "Lockerer Tag: leichte, pulsierende Durchblutung." : "Ruhetag: lockeres Durchbluten, Beine hoch." };
}

function recoveryChipHtml(units) {
  const r = recoveryForDay(units);
  const tip = "Boots: " + r.name + " · Stufe " + r.level + " von 5 · " + r.min + " – " + r.why + " Der Druck soll sich angenehm anfühlen, nie schmerzen (sonst eine Stufe runter).";
  return `<span class="rec-chip rec-${r.color}" title="${escapeHtml(tip)}"><i class="rec-dot"></i>Boots ${r.name} · Stufe ${r.level} · ${r.min}</span>`;
}

function dayFocusHtml(focus, hasAgenda) {
  const parts = String(focus || "").split(" · ").filter(Boolean);
  if (hasAgenda && parts.length && /^(Arbeit|Schule|Uni|Termin|Urlaub|Frei)/.test(parts[0])) parts.shift();   // steht schon als Kalendereintrag da
  if (parts.length <= 1) return parts.length ? `<div class="day-focus">${escapeHtml(parts[0])}</div>` : "";
  return `<details class="day-info"><summary>${escapeHtml(parts[0])}</summary><div class="day-focus">${escapeHtml(parts.slice(1).join(" · "))}</div></details>`;
}

document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (d && d.classList && d.classList.contains("unit-acc") && d.dataset.ukey) {
    if (d.open) OPEN_UNITS.add(d.dataset.ukey); else OPEN_UNITS.delete(d.dataset.ukey);
  }
}, true);
document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest(".unit-acc > summary .status-dot")) e.preventDefault();   // Statuspunkt hakt ab, klappt aber nicht auf
}, true);

function unitRowHtml(u, dateStr, weekDays, weekStart) {
  return unitAccordionHtml(u, dateStr, { weekDays, weekStart });
}

function buildWeekOverview(data) {
  const todayDate = data.today.date;
  return data.week.days.map(d => {
    const unitsHtml = sortUnitsByTime(d.units).map(u => unitRowHtml(u, d.date, data.week.days, data.week.startDate)).join("");
    return `
      <div class="day-col ${d.date === todayDate ? "is-today" : ""}">
        <div class="day-col-head"><span class="day-name">${d.weekday}</span><span class="day-date">${fmtDateShort(d.date)}</span>${recoveryChipHtml(d.units)}</div>
        ${dayFocusHtml(d.focus)}
        <div class="stack" style="gap:6px;">${unitsHtml}</div>
        ${d.fallbackNote ? `<div class="fallback-note">${escapeHtml(d.fallbackNote)}</div>` : ""}
      </div>`;
  }).join("");
}

/* ---------- sleep tips ---------- */

/** Ist er heute krank gemeldet (offene Krankheit oder Zeitraum, der heute einschliesst)? */
function isSickToday() {
  const s = (typeof planInputs === "function" && planInputs().sick) || {};
  const today = isoToday();
  return !!(s.from && s.from <= today && (!s.to || s.to >= today));
}

function buildSleepTips(sleep) {
  const tips = [];
  if (isSickToday()) {
    tips.push("Du bist krank – Schlaf ist gerade deine beste Medizin. Schlaf so viel du kannst, Training wartet.");
    if (sleep.totalMin != null && sleep.totalMin < 420) tips.push("Unter 7 h – wenn möglich heute Mittag noch hinlegen.");
    return tips;
  }
  if (sleep.totalMin != null && sleep.totalMin < 360) {
    tips.push("Unter 6 h Schlaf – priorisiere heute Nacht eine frühere Bettzeit, besonders vor anspruchsvollen Einheiten.");
  }
  if (sleep.awakeMin != null && sleep.totalMin > 0 && sleep.awakeMin / sleep.totalMin > 0.12) {
    tips.push("Recht viel Wachzeit in der Nacht – Bildschirmzeit/Koffein am Abend reduzieren, Zimmertemperatur prüfen.");
  }
  if (sleep.deepMin != null && sleep.totalMin > 0 && sleep.deepMin / sleep.totalMin < 0.10) {
    tips.push("Wenig Tiefschlaf-Anteil – späte, schwere Mahlzeiten oder Alkohol am Abend können das drücken.");
  }
  if (sleep.sleepScore != null && sleep.sleepScore < 60) {
    tips.push("Niedriger Schlaf-Score – heute bewusst genug Erholung zwischen den Einheiten einplanen.");
  }
  if (!tips.length) {
    tips.push("Guter Schlaf letzte Nacht – solide Basis für die heutigen Einheiten.");
  }
  return tips;
}

/* ---------- tab navigation ---------- */

let LAST_SPORT_TAB = "heute";

/** Netzwerk-Aufrufe eines Tabs erst ausfuehren, wenn der Tab offen ist. */
const DEFERRED_TAB_LOADS = {};
function deferTabLoad(tab, fn) {
  const panel = document.getElementById("tab-" + tab);
  if (panel && panel.classList.contains("is-active")) fn(); else DEFERRED_TAB_LOADS[tab] = fn;
}

function setupTabs() {
  document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      LAST_SPORT_TAB = tab;
      document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("is-active", b.dataset.tab === tab));
      document.querySelectorAll("[data-tab-panel]").forEach(p => p.classList.toggle("is-active", p.dataset.tabPanel === tab));
      window.scrollTo({ top: 0 });
      const pending = DEFERRED_TAB_LOADS[tab];
      if (pending) { delete DEFERRED_TAB_LOADS[tab]; pending(); }
    });
  });
}

function setupInteractions() {
  document.body.addEventListener("click", (e) => {
    const copyBtn = e.target.closest(".copy-cmd-btn");
    if (copyBtn) {
      const restore = copyBtn.textContent;
      const done = () => { copyBtn.textContent = "Kopiert!"; setTimeout(() => { copyBtn.textContent = restore; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(copyBtn.dataset.cmd).then(done).catch(done);
      } else {
        done();
      }
      return;
    }

    if (typeof CURRENT_ROLE !== "undefined" && CURRENT_ROLE === "viewer") return;

    const bwBtn = e.target.closest(".bw-save-btn");
    if (bwBtn) { saveBodyWeight(bwBtn.dataset.bwDate); return; }

    const autoBtn = e.target.closest(".auto-move-btn");
    if (autoBtn) {
      autoRescheduleUnit(autoBtn.dataset.autoWeekday, autoBtn.dataset.autoUnit, autoBtn.dataset.autoWeek);
      return;
    }

    const dot = e.target.closest(".status-dot.clickable");
    if (!dot) return;
    const current = ["done", "skipped", "planned"].find(s => dot.classList.contains(s)) || "planned";
    setUnitOverride(dot.dataset.toggleDate, dot.dataset.toggleUnit, STATUS_CYCLE[current]);
    if (PRISTINE_DATA) renderAll();
  });

  document.body.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target && e.target.id === "bw-input") {
      const b = document.querySelector(".bw-save-btn");
      if (b) saveBodyWeight(b.dataset.bwDate);
    }
  });

  document.body.addEventListener("change", (e) => {
    if (typeof CURRENT_ROLE !== "undefined" && CURRENT_ROLE === "viewer") return;

    const timeInput = e.target.closest(".time-override-input");
    if (timeInput) {
      setTimeOverride(timeInput.dataset.date, timeInput.dataset.unit, timeInput.value);
      if (PRISTINE_DATA) renderAll();
      return;
    }

    const sel = e.target.closest(".move-select");
    if (!sel) return;
    const targetDate = sel.value;
    const homeWeekday = sel.dataset.homeWeekday;
    const isHome = isoAddDays(sel.dataset.weekStart, WD_NAMES.indexOf(homeWeekday)) === targetDate;
    setMoveOverride(sel.dataset.weekStart, homeWeekday, sel.dataset.moveUnit, isHome ? null : targetDate);
    retimeMovedUnit(sel.dataset.weekStart, homeWeekday, sel.dataset.moveUnit, targetDate, isHome);
    if (PRISTINE_DATA) renderAll();
  });
}

function setupSyncButton() {
  const btn = document.getElementById("sync-btn");
  const panel = document.getElementById("sync-panel");
  const label = document.getElementById("sync-btn-label");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.classList.add("is-syncing");
    label.textContent = "Synchronisiere…";
    panel.hidden = true;

    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const result = await res.json();
      const lines = (result.log || "").split("\n").map(l => l.trim()).filter(Boolean);
      panel.innerHTML = `<div class="title">${result.ok ? "Sync erfolgreich" : "Sync fehlgeschlagen"}</div><ul>${lines.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
      panel.hidden = false;

      if (result.ok) {
        const freshData = await fetch("data/training-data.json?_=" + Date.now()).then(r => r.json());
        renderAll(freshData);
      }
    } catch (err) {
      panel.innerHTML = `<div class="title">Fehler beim Sync</div><div>${escapeHtml(String(err))}</div>`;
      panel.hidden = false;
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-syncing");
      label.textContent = "Synchronisieren";
      setTimeout(() => { panel.hidden = true; }, 10000);
    }
  });
}

/* ---------- render: Heute ---------- */

/* ---------- Heute: Tagesagenda (Schichten, Schule, Termine) ----------
   Kommt aus data.agenda (vom Sync aus Dienstplan + Terminen gebaut) - zeigt
   unter "Heute" nur heutige Eintraege, darunter separat die naechsten Tage. */

const AGENDA_KIND_LABEL = {
  arbeit: "Arbeit", schule: "Schule", termin: "Termin", frei: "Frei",
  urlaub: "Urlaub", krank: "Krank", verletzung: "Beschwerden", sonstiges: "Termin",
};

function agendaItemHtml(it) {
  const time = it.start ? `${it.start}${it.end ? "–" + it.end : ""}` : "ganztägig";
  return `<div class="day-mini-unit"><span class="agenda-kind agenda-${escapeHtml(it.kind)}">${escapeHtml(AGENDA_KIND_LABEL[it.kind] || it.kind)}</span>
    <span style="flex:1;">${escapeHtml(it.title || "")}<div class="unit-detail" style="margin-top:2px;">${escapeHtml(time)}${it.note ? " · " + escapeHtml(it.note) : ""}</div></span></div>`;
}

function renderHeuteAgendaBody(data) {
  const agenda = data.agenda || [];
  const todayStr = data.today.date;
  const todayEntry = agenda.find(d => d.date === todayStr);
  const todayItems = todayEntry ? todayEntry.items : [];
  const upcoming = agenda.filter(d => d.date > todayStr && d.items.length).slice(0, 4);

  const todayHtml = todayItems.length
    ? todayItems.map(agendaItemHtml).join("")
    : `<div class="card-note">Heute steht nichts im Kalender – frei.</div>`;
  const upcomingHtml = upcoming.length ? `
    <div class="card-note" style="margin:12px 0 6px; font-weight:700; text-transform:uppercase; letter-spacing:.05em;">Als Nächstes</div>
    ${upcoming.map(d => `
      <div class="agenda-day"><span class="agenda-day-label">${WEEKDAYS_SHORT[d.weekday] || d.weekday} ${fmtDateShort(d.date)}</span>
        <span class="agenda-day-items">${d.items.map(it => `${AGENDA_KIND_LABEL[it.kind] || it.kind}${it.start ? " " + it.start + (it.end ? "–" + it.end : "") : ""}${it.title && it.kind !== "arbeit" && it.title !== (AGENDA_KIND_LABEL[it.kind] || it.kind) ? " (" + escapeHtml(it.title) + ")" : ""}`).join(" · ")}</span></div>`).join("")}` : "";
  return `<div class="card-head"><span class="card-title">Heute im Kalender</span><span class="card-note">Dienstplan &amp; Termine</span></div>${todayHtml}${upcomingHtml}`;
}

/** Kleiner Tagesfortschritt: wie viele der heutigen Einheiten sind erledigt (ausgefallene zaehlen nicht mit). */
function dayProgressHtml(units) {
  const open = units.filter(u => u.status !== "skipped");
  if (!open.length) return "";
  const done = open.filter(u => u.status === "done").length;
  const pct = Math.round(done / open.length * 100);
  return `<div class="day-progress"><div class="day-progress-track"><div class="day-progress-fill" style="width:${pct}%"></div></div><span class="day-progress-label">${done} von ${open.length} erledigt</span></div>`;
}

/* Begruessung nach Tageszeit und Name: Owner = "Willi", andere Logins = Benutzername (gross geschrieben); in den Einstellungen aenderbar */
function greetingName() {
  const custom = (typeof FX !== "undefined" && FX.get && FX.get("name") || "").trim();
  if (custom) return custom;
  // Wer sich anmeldet, wird mit seinem Benutzernamen begruesst; ohne Benutzername (alter Owner-Login) bleibt es "Willi"
  const user = (typeof CURRENT_USERNAME !== "undefined" ? CURRENT_USERNAME : "").trim();
  if (!user) return "Willi";
  return user.charAt(0).toUpperCase() + user.slice(1);
}
/* Kalenderwoche (ISO) und Restzeit bis zum Zieltermin, immer aus dem heutigen Datum berechnet (nie veraltet) */
function weekInfoText(now) {
  const n = now || new Date();
  const d = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const kw = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  let text = `KW ${kw}`;
  try {
    const st = typeof dpSettings === "function" ? dpSettings() : null;
    if (st && st.raceDate) {
      const days = Math.ceil((new Date(st.raceDate + "T12:00:00") - n) / 86400000);
      const rn = String(st.raceName || "Wettkampf");
      const name = /Tharandt/i.test(rn) ? "Tharandt" : rn.replace(/^\d+\.\s*/, "").slice(0, 28);
      if (days > 13) text += ` · noch ${Math.round(days / 7)} Wochen bis ${name}`;
      else if (days > 0) text += ` · noch ${days} Tage bis ${name}`;
      else if (days === 0) text += ` · heute ${name}`;
    }
  } catch { /* ignore */ }
  return text;
}
function greetingText(now) {
  const h = (now || new Date()).getHours();
  const hello = h >= 4 && h < 11 ? "Guten Morgen" : h < 14 ? "Guten Mittag" : h < 18 ? "Guten Tag" : h < 22 ? "Guten Abend" : "Gute Nacht";
  return `${hello}, ${greetingName()}`;
}
setInterval(() => {
  const el = document.getElementById("greeting");
  if (el) el.textContent = greetingText();
}, 60000);

function renderHeute(data) {
  const t = data.today;
  const recoveryScore = computeRecoveryScore(t.sleep);

  const unitsHtml = sortUnitsByTime(t.units).map(u => unitAccordionHtml(u, t.date, { weekDays: data.week.days, weekStart: data.week.startDate })).join("");

  document.getElementById("tab-heute").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow" id="greeting">${escapeHtml(greetingText())}</div>
      <div class="page-sub" id="weekinfo">${escapeHtml(weekInfoText())}</div>
      <div class="page-title">${fmtDateLong(t.date)}</div>
      <div class="page-sub">${escapeHtml(t.dayFocus)}</div>
      <div class="page-sub">${recoveryChipHtml(t.units)}</div>
    </div>

    <div class="stack">
      ${t.overloadWarning && isSickToday() ? `
      <div class="card accent-amber">
        <div class="card-head"><span class="card-title">🤒 Dein Körper kämpft gegen den Infekt</span></div>
        <div class="card-note">${t.overloadWarning.reasons.map(escapeHtml).join(" · ")}</div>
        <div class="card-note" style="margin-top:6px;">Das kommt von der Krankheit, nicht vom Training. Erst wenn diese Werte wieder normal sind und du 2 Tage fieberfrei bist, geht es weiter.</div>
      </div>` : t.overloadWarning ? `
      <div class="card accent-amber">
        <div class="card-head"><span class="card-title">⚠ Überlastungs-Hinweis</span></div>
        <div class="card-note">${t.overloadWarning.reasons.map(escapeHtml).join(" · ")}</div>
        <div class="card-note" style="margin-top:6px;">Mehrere Warnsignale gleichzeitig – heute eher lockerer angehen oder einen Ruhetag einschieben.</div>
      </div>` : ""}

      ${data.week.deloadActive ? `
      <div class="card accent-amber">
        <div class="card-head"><span class="card-title">⚠ Belastung reduziert</span></div>
        <div class="card-note">Wegen deiner Rückmeldung im Coach-Tab („${escapeHtml(data.week.deloadReason || "")}") sind die Wochenziele um 15% runtergesetzt.</div>
      </div>` : ""}

      <div class="card accent-teal">
        <div class="card-head"><span class="card-title">Heutige Einheiten</span>${t.units.length ? '<span class="card-note" title="Kreis antippen: geplant → erledigt → ausgefallen · im Detail: Tag wählen, Zeit ändern, 🪄 automatisch verschieben">Antippen für Details · Kreis: geplant → erledigt → ausgefallen</span>' : ""}</div>
        ${t.units.length ? dayProgressHtml(t.units) : ""}
        ${t.units.length ? `<div class="unit-list">${unitsHtml}</div>` : '<div class="card-note">Heute steht kein Training an.</div>'}
      </div>

      <div class="card" id="heute-agenda-card">${renderHeuteAgendaBody(data)}</div>

      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><span class="card-title">Erholung</span><span class="card-note">Body Battery &amp; HRV</span></div>
          <div style="display:flex; align-items:center; gap:20px; flex-wrap:wrap;">
            ${recoveryRing(recoveryScore ?? 0, fmtVal(recoveryScore), "Score")}
            <div class="grid" style="flex:1; grid-template-columns:1fr 1fr; gap:14px; min-width:180px;">
              <div class="stat"><span class="stat-value">${fmtVal(t.sleep.restingHr)}<span class="unit">bpm</span></span><span class="stat-label">Ruhepuls</span></div>
              <div class="stat"><span class="stat-value">${fmtVal(t.sleep.hrv)}<span class="unit">ms</span></span><span class="stat-label">HRV</span></div>
              <div class="stat"><span class="stat-value">${fmtVal(t.sleep.bodyBattery)}</span><span class="stat-label">Body Battery</span></div>
              <div class="stat"><span class="stat-value">${fmtVal(t.sleep.sleepScore)}</span><span class="stat-label">Schlaf-Score</span></div>
              <div class="stat"><span class="stat-value">${fmtVal(t.sleep.stress)}</span><span class="stat-label">Stresslevel</span></div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><span class="card-title">Schlaf letzte Nacht</span><span class="card-note">${fmtMin(t.sleep.totalMin)} gesamt</span></div>
          <div class="sleep-bar">
            <div class="sleep-seg deep" style="width:${t.sleep.totalMin ? t.sleep.deepMin/t.sleep.totalMin*100 : 0}%"></div>
            <div class="sleep-seg light" style="width:${t.sleep.totalMin ? t.sleep.lightMin/t.sleep.totalMin*100 : 0}%"></div>
            <div class="sleep-seg rem" style="width:${t.sleep.totalMin ? t.sleep.remMin/t.sleep.totalMin*100 : 0}%"></div>
            <div class="sleep-seg awake" style="width:${t.sleep.totalMin ? t.sleep.awakeMin/t.sleep.totalMin*100 : 0}%"></div>
          </div>
          <div class="sleep-legend">
            <span class="lg"><span class="sw deep"></span>Tief ${fmtMin(t.sleep.deepMin)}</span>
            <span class="lg"><span class="sw light"></span>Leicht ${fmtMin(t.sleep.lightMin)}</span>
            <span class="lg"><span class="sw rem"></span>REM ${fmtMin(t.sleep.remMin)}</span>
            <span class="lg"><span class="sw awake"></span>Wach ${fmtMin(t.sleep.awakeMin)}</span>
          </div>
          <ul class="tips-list">${buildSleepTips(t.sleep).map(x => `<li>${x}</li>`).join("")}</ul>
        </div>
      </div>

      <div class="grid grid-2">
        ${typeof todayNutritionCardHtml === "function" ? todayNutritionCardHtml(data) : ""}

        <div class="card">
          <div class="card-head"><span class="card-title">Körperwerte</span></div>
          <div class="stat-row">
            <div class="stat"><span class="stat-value xl">${fmtVal(manualWeightToday(t.date) ?? t.body.weightKg)}<span class="unit">kg</span></span><span class="stat-label">Gewicht${manualWeightToday(t.date) != null ? " (eingetragen)" : ""}</span></div>
            <div class="stat"><span class="stat-value xl">${fmtVal(t.body.vo2max)}</span><span class="stat-label">VO2max</span></div>
          </div>
          ${bodyWeightRowHtml(t.date)}
          ${t.steps !== undefined && t.steps !== null ? `
          <div style="margin-top:14px;">
            ${progressBar({ name: "Schritte heute", value: t.steps, target: t.stepGoal || 10000, unit: "", decimals: 0 })}
          </div>` : ""}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><span class="card-title">Tagesnotiz</span><span class="card-note">fließt in die Coach-Einschätzung ein · <span id="note-saved-hint" class="note-saved-hint">gespeichert</span></span></div>
        <div style="display:flex; gap:8px; align-items:flex-start;">
          <textarea id="daily-note" class="note-box" ${canEdit() ? "" : "readonly"} placeholder="Wie fühlst du dich heute? z. B. Beine schwer, gut geschlafen, motiviert…">${escapeHtml(t.note || "")}</textarea>
          ${canEdit() ? `<button id="note-mic-btn" class="btn-small" type="button" title="Notiz per Sprache diktieren">🎤</button>` : ""}
        </div>
      </div>

    </div>`;

  const noteEl = document.getElementById("daily-note");
  if (noteEl) {
    let debounceTimer;
    noteEl.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        setNoteOverride(t.date, noteEl.value);
        if (APP_DATA) {
          APP_DATA.today.note = noteEl.value;
          renderCoach(APP_DATA);
        }
        const hint = document.getElementById("note-saved-hint");
        if (hint) {
          hint.classList.add("show");
          setTimeout(() => hint.classList.remove("show"), 1500);
        }
      }, 400);
    });
    attachSpeechButton(document.getElementById("note-mic-btn"), (transcript) => {
      noteEl.value = (noteEl.value ? noteEl.value.trim() + " " : "") + transcript;
      noteEl.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

/* ---------- render: Woche ---------- */

function weeklyStepsHtml(days, prevWeekAvg) {
  const maxSteps = Math.max(...days.map(d => d.steps || 0), prevWeekAvg || 0, 1);
  const barBlock = (value, label, color, has = true) => {
    const pct = has ? clamp((value / maxSteps) * 100, 3, 100) : 0;
    return `
      <div style="display:flex; flex-direction:column; align-items:center; gap:6px; flex:1;">
        <div style="font-size:11px; color:var(--muted);">${has ? Math.round(value).toLocaleString("de-DE") : "–"}</div>
        <div style="width:100%; height:50px; display:flex; align-items:flex-end; background:var(--surface-2); border-radius:4px; overflow:hidden;">
          <div style="width:100%; height:${pct}%; background:${color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-dim); font-weight:600;">${label}</div>
      </div>`;
  };
  const bars = days.map(d => {
    const has = d.steps !== undefined && d.steps !== null;
    const overGoal = has && d.stepGoal && d.steps >= d.stepGoal;
    return barBlock(d.steps || 0, WEEKDAYS_SHORT[d.weekday], overGoal ? "var(--teal)" : "var(--ocean-500)", has);
  }).join("");
  const prevBar = (prevWeekAvg !== undefined && prevWeekAvg !== null)
    ? `<div style="width:1px; background:var(--border-soft); align-self:stretch;"></div>${barBlock(prevWeekAvg, "Ø Vorwoche", "var(--amber)")}`
    : "";
  return `<div style="display:flex; gap:8px;">${bars}${prevBar}</div>`;
}

function renderWoche(data) {
  const w = data.week;
  const selfCoachHtml = w.selfCoaching.map(s => `<li>${escapeHtml(s)}</li>`).join("");

  document.getElementById("tab-woche").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">${w.startDate === w.endDate ? "" : `${fmtDateShort(w.startDate)} – ${fmtDateShort(w.endDate)}`}</div>
      <div class="page-title">${w.label}</div>
      <div class="page-sub">Zielrhythmus: ${escapeHtml(data.profile.cycle)}</div>
    </div>

    <div class="stack">
      ${raceCountdownHtml(data)}
      <div class="card">
        <div class="card-head"><span class="card-title">Wochenfortschritt im Detail</span></div>
        <div class="grid grid-2" style="gap:16px;">
          ${progressBar({ name: "Lauf", value: w.actuals.runVolumeKm, target: w.targets.runVolumeKm, unit: " km", decimals: 1 })}
          ${progressBar({ name: "Rad", value: w.actuals.bikeVolumeKm, target: w.targets.bikeVolumeKm, unit: " km", decimals: 1 })}
          ${progressBar({ name: "Zeit", value: w.actuals.timeMin, target: w.targets.timeMin, unit: " min" })}
          ${progressBar({ name: "Zone-2-Anteil", value: w.actuals.zone2SharePct, target: w.targets.zone2SharePct, unit: " %", variant: "good" })}
        </div>
        <div class="bar-block" style="margin-top:14px;">
          <div class="bar-top"><span class="name">Belastung vs. Schnitt (letzte 4 Wochen)</span><span class="value">${w.actuals.loadVsAvgPct > 0 ? "+" : ""}${w.actuals.loadVsAvgPct}%</span></div>
          <div class="bar-track"><div class="bar-fill ${w.actuals.loadVsAvgPct < -30 ? "low" : ""}" style="width:${clamp(w.actuals.loadVsAvgPct + 100, 0, 100)}%"></div></div>
          ${w.actuals.loadTrendNote ? `<div class="card-note" style="margin-top:6px; color:${w.actuals.loadTrendNote.level === "high" ? "var(--amber)" : "var(--text-dim)"};">${escapeHtml(w.actuals.loadTrendNote.text)}</div>` : ""}
        </div>
        <div class="card-note" style="margin-top:10px;">Höhenmeter diese Woche: <b>${(w.actuals.elevationGainM ?? 0).toLocaleString("de-DE")} hm</b></div>
      </div>

      ${weekRunControlHtml(w.startDate) ? `<div class="card">${weekRunControlHtml(w.startDate)}</div>` : ""}

      ${typeof weekHoursHtml === "function" ? weekHoursHtml(w.days, { card: true, title: "Stunden diese Woche" }) : ""}

      <div class="week-grid">${buildWeekOverview(data)}</div>

      ${wochePreviewHtml(data)}

      ${w.days.some(d => d.steps !== undefined && d.steps !== null) ? `
      <div class="card">
        <div class="card-head"><span class="card-title">Schritte diese Woche</span><span class="card-note">Ø ${Math.round(w.days.filter(d => d.steps != null).reduce((s, d) => s + d.steps, 0) / w.days.filter(d => d.steps != null).length).toLocaleString("de-DE")} / Tag</span></div>
        ${weeklyStepsHtml(w.days, data.performance?.weeks?.length > 1 ? data.performance.weeks[data.performance.weeks.length - 2].avgSteps : null)}
      </div>` : ""}

      <div class="card">
        <div class="card-head"><span class="card-title">Trainingsplan – nächste Wochen</span><span class="card-note">Anklicken für Details · <span style="color:var(--amber);">•</span> Recovery · <span style="color:var(--sky-400);">•</span> Besonderheit</span></div>
        ${weekPlanBarsSVG(data.upcomingPlan || [])}
        <div id="week-plan-detail" class="card-note" style="margin-top:8px; display:none;"></div>
        <div style="display:flex; gap:16px; margin-top:6px; font-size:11px; color:var(--muted); flex-wrap:wrap;">
          <span style="display:flex; align-items:center; gap:6px;"><span style="width:10px; height:10px; border-radius:3px; background:var(--sky-400); display:inline-block;"></span>Laufen</span>
          <span style="display:flex; align-items:center; gap:6px;"><span style="width:10px; height:10px; border-radius:3px; background:var(--ocean-600); display:inline-block;"></span>Radfahren</span>
          <span style="display:flex; align-items:center; gap:6px;"><span style="width:10px; height:10px; border-radius:3px; background:var(--teal); display:inline-block;"></span>Kraft/Core</span>
        </div>
      </div>
    </div>`;
  setupWeekPlanClicks(data.upcomingPlan || []);
  bindWochePreview(data);
}

/* ---------- render: Verlauf ---------- */

function renderVerlauf(data) {
  const h = data.history;

  const wc = h.weekCompare, mc = h.monthCompare;
  const compareBlock = (current, previous, currentHeading, previousHeading) => {
    const max = Math.max(current.distanceKm, previous.distanceKm, 1);
    const diff = current.distanceKm - previous.distanceKm;
    const pct = previous.distanceKm > 0 ? Math.round((diff / previous.distanceKm) * 100) : (current.distanceKm > 0 ? 100 : 0);
    const up = diff >= 0;
    const deltaText = Math.abs(diff) < 0.05
      ? "Genau wie zuvor"
      : `${up ? "+" : ""}${diff.toFixed(1)} km (${up ? "+" : ""}${pct}%) ${up ? "mehr" : "weniger"} als ${previousHeading.split(" ").map((w, i) => i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ")}`;
    return `
      <div class="compare-pair">
        <div class="compare-side">
          <div class="compare-heading">${currentHeading}</div>
          <span class="stat-value xl">${current.distanceKm}<span class="unit">km</span></span>
          <div class="stat-label">${current.label}</div>
          <div class="card-note">${current.sessions} Einheiten${current.note ? " · " + escapeHtml(current.note) : ""}</div>
        </div>
        <div class="compare-vs">vs</div>
        <div class="compare-side">
          <div class="compare-heading" style="color:var(--muted);">${previousHeading}</div>
          <span class="stat-value xl">${previous.distanceKm}<span class="unit">km</span></span>
          <div class="stat-label">${previous.label}</div>
          <div class="card-note">${previous.sessions} Einheiten${previous.note ? " · " + escapeHtml(previous.note) : ""}</div>
        </div>
      </div>
      <div class="compare-bars">
        <div class="compare-bar-row"><span class="compare-bar-label">${currentHeading}</span><div class="compare-bar-track"><div class="compare-bar-fill current" style="width:${(current.distanceKm / max * 100).toFixed(0)}%"></div></div></div>
        <div class="compare-bar-row"><span class="compare-bar-label">${previousHeading}</span><div class="compare-bar-track"><div class="compare-bar-fill previous" style="width:${(previous.distanceKm / max * 100).toFixed(0)}%"></div></div></div>
      </div>
      <div class="compare-delta ${up ? "up" : "down"}">${deltaText}</div>`;
  };

  const logHtml = h.log.map(l => `
    <div class="log-row">
      <span class="log-date">${fmtDateShort(l.date)}</span>
      <div style="display:flex; align-items:center; gap:10px;">
        <span class="type-chip">${TYPE_ICON[l.type] || "•"}</span>
        <div><div class="log-name">${escapeHtml(l.name)}</div>${l.note ? `<div class="log-note">${escapeHtml(l.note)}</div>` : ""}</div>
      </div>
      <span class="log-metric">${l.distanceKm ? l.distanceKm + " km" : fmtMin(l.durationMin)}</span>
    </div>`).join("");

  document.getElementById("tab-verlauf").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Verlauf</div>
      <div class="page-title">Wie du dich entwickelst</div>
      <div class="page-sub">Vergleich zu vorheriger Woche &amp; vorherigem Monat</div>
    </div>

    <div class="stack">
      <div class="grid grid-2">
        <div class="card"><div class="card-head"><span class="card-title">Diese Woche vs. letzte Woche</span></div>${compareBlock(wc.thisWeek, wc.lastWeek, "Diese Woche", "Letzte Woche")}</div>
        <div class="card"><div class="card-head"><span class="card-title">Dieser Monat vs. letzter Monat</span></div>${compareBlock(mc.thisMonth, mc.lastMonth, "Dieser Monat", "Letzter Monat")}</div>
      </div>

      <div class="card flush">
        <div style="padding:18px 20px 8px;"><span class="card-title">Log der letzten Einheiten</span></div>
        <div class="log-list" style="padding:0 20px 20px;">${logHtml}</div>
      </div>
    </div>`;
}

/* ---------- render: Performance ---------- */

function deltaInfo(firstVal, lastVal, { decimals = 0, unit = "", lowerIsBetter = false, sinceLabel, formatFn } = {}) {
  if (firstVal === null || firstVal === undefined || lastVal === null || lastVal === undefined) {
    return { text: "noch nicht genug Daten", up: true };
  }
  const diff = lastVal - firstVal;
  const better = lowerIsBetter ? diff <= 0 : diff >= 0;
  const shownDiff = formatFn ? formatFn(Math.abs(diff)) : Math.abs(diff).toFixed(decimals);
  const sign = diff === 0 ? "±" : (lowerIsBetter ? (diff < 0 ? "−" : "+") : (diff >= 0 ? "+" : "−"));
  return { text: `${sign}${shownDiff}${unit} seit ${sinceLabel}`, up: better };
}

function renderPerformance(data) {
  const weeks = data.performance.weeks;
  const first = weeks[0], last = weeks[weeks.length - 1];

  const statCard = (label, valNow, valUnit, spark, delta) => `
    <div class="card">
      <div class="stat"><span class="stat-value">${valNow}<span class="unit">${valUnit}</span></span><span class="stat-label">${label}</span></div>
      <div style="margin:8px 0 2px;">${lineChartSVG(spark, { compact: true })}</div>
      <span class="stat-delta ${delta.up ? "up" : "down"}">${delta.text}</span>
    </div>`;

  const sparkOf = (key) => weeks.map(w => ({ value: w[key], label: w.label })).filter(p => p.value !== null && p.value !== undefined);

  const runPacePoints = data.performance.runPace.map(p => ({ value: p.paceSecPerKm, label: fmtDateShort(p.date) }));
  const bikeSpeedPoints = data.performance.bikeSpeed.map(p => ({ value: p.avgSpeedKmh, label: fmtDateShort(p.date) }));

  document.getElementById("tab-performance").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Performance</div>
      <div class="page-title">Letzte 8 Wochen</div>
      <div class="page-sub">${first.label} – ${last.label}</div>
    </div>

    <div class="stack">
      <div class="grid-auto">
        ${statCard("VO2max", fmtVal(last.vo2max), "", sparkOf("vo2max"),
          deltaInfo(first.vo2max, last.vo2max, { sinceLabel: first.label }))}
        ${statCard("Zone-2-Pace", fmtPace(last.zone2PaceSecPerKm), "/km", sparkOf("zone2PaceSecPerKm"),
          deltaInfo(first.zone2PaceSecPerKm, last.zone2PaceSecPerKm, { unit: "s", sinceLabel: first.label, lowerIsBetter: true }))}
        ${statCard("Laufumfang", fmtVal(last.runVolumeKm), "km", sparkOf("runVolumeKm"),
          deltaInfo(first.runVolumeKm, last.runVolumeKm, { unit: " km", sinceLabel: first.label }))}
        ${statCard("Radumfang", fmtVal(last.bikeVolumeKm), "km", sparkOf("bikeVolumeKm"),
          deltaInfo(first.bikeVolumeKm, last.bikeVolumeKm, { unit: " km", sinceLabel: first.label }))}
        ${statCard("Gewicht", fmtVal(last.weightKg), "kg", sparkOf("weightKg"),
          deltaInfo(first.weightKg, last.weightKg, { decimals: 1, unit: " kg", sinceLabel: first.label, lowerIsBetter: true }))}
        ${weeks.some(w => w.avgSteps != null) ? statCard("Schritte Ø/Tag", fmtVal(last.avgSteps), "", sparkOf("avgSteps"),
          deltaInfo(first.avgSteps, last.avgSteps, { sinceLabel: first.label })) : ""}
        ${weeks.some(w => w.completionPct != null) ? statCard("Erledigungsquote", fmtVal(last.completionPct), "%", sparkOf("completionPct"),
          deltaInfo(first.completionPct, last.completionPct, { unit: " %", sinceLabel: first.label })) : ""}
      </div>

      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><span class="card-title">Lauf-Tempo</span><span class="card-note">Zone-2 · min/km · niedriger = schneller</span></div>
          ${lineChartSVG(runPacePoints, { invert: true })}
        </div>

        <div class="card">
          <div class="card-head"><span class="card-title">Rad-Schnitt</span><span class="card-note">km/h</span></div>
          ${lineChartSVG(bikeSpeedPoints)}
        </div>
      </div>

      ${perfFtpCardHtml(data)}

      ${shoesCardHtml(data)}

      ${perfExtrasHtml(data)}

      ${data.performance.racePredictions && Object.keys(data.performance.racePredictions).length ? `
      <div class="card">
        <div class="card-head"><span class="card-title">Geschätzte Wettkampfzeit</span><span class="card-note">Von Garmin anhand deiner aktuellen Fitness geschätzt, kein echtes Rennen nötig</span></div>
        <div class="stat-row">
          <div class="stat"><span class="stat-value">${fmtDuration(data.performance.racePredictions.time5kSec)}</span><span class="stat-label">5 km</span></div>
          <div class="stat"><span class="stat-value">${fmtDuration(data.performance.racePredictions.time10kSec)}</span><span class="stat-label">10 km</span></div>
          <div class="stat"><span class="stat-value">${fmtDuration(data.performance.racePredictions.timeHalfMarathonSec)}</span><span class="stat-label">Halbmarathon</span></div>
          <div class="stat"><span class="stat-value">${fmtDuration(data.performance.racePredictions.timeMarathonSec)}</span><span class="stat-label">Marathon</span></div>
        </div>
      </div>` : ""}
    </div>`;
  bindPerfFtp();
  bindShoes();
}

/* ---------- coach rule engine ---------- */

function buildCoachRecommendation(data) {
  const t = data.today, w = data.week;
  const recoveryScore = computeRecoveryScore(t.sleep);
  const recoveryLow = recoveryScore !== null && recoveryScore < 55;
  const dayIndex = w.days.findIndex(d => d.date === t.date);
  const todayPlan = w.days[dayIndex];
  const isKeyDay = todayPlan.units.some(u => u.keySession);
  const weekFraction = (dayIndex + 1) / 7;
  const expectedTimeMin = w.targets.timeMin * weekFraction;
  const timeGapPct = w.targets.timeMin > 0 ? ((w.actuals.timeMin - expectedTimeMin) / w.targets.timeMin) * 100 : 0;

  const reasons = [];
  const hrvNote = (t.sleep.hrv && t.sleep.hrvBaseline) ? `, HRV ${t.sleep.hrv} ms vs. Basis ${t.sleep.hrvBaseline} ms` : "";
  reasons.push(`Erholung: Score ${fmtVal(recoveryScore)} (Schlaf-Score ${fmtVal(t.sleep.sleepScore)}, Body Battery ${fmtVal(t.sleep.bodyBattery)}${hrvNote}).`);
  reasons.push(`Wochenfortschritt: ${fmtMin(w.actuals.timeMin)} von ${fmtMin(w.targets.timeMin)} Zielzeit (Lauf ${w.actuals.runVolumeKm} km, Rad ${w.actuals.bikeVolumeKm} km) – Tag ${dayIndex + 1} von 7.`);

  const sick = (typeof planInputs === "function" && planInputs().sick) || {};
  const sickOngoing = !!(sick.from && !sick.to);
  const sickDays = sickOngoing ? Math.round((new Date(t.date + "T12:00:00") - new Date(sick.from + "T12:00:00")) / 86400000) + 1 : 0;

  let headline;
  if (sickOngoing) {
    headline = `Du bist krank – heute nichts erzwingen. Erholung geht vor, der Plan wartet auf dich.`;
    reasons.length = 0;
    reasons.push(`Krank gemeldet seit ${sickDays} Tag${sickDays === 1 ? "" : "en"}. Training ist pausiert; sobald du dich gesund fühlst, im Coach-Tab „Ich bin wieder gesund“ drücken – der Plan baut dann sanft wieder auf.`);
    if (sickDays >= 14) reasons.push(`Bei so langer Dauer lohnt sich ein Arztbesuch (z. B. HNO bei Ohrdruck) – dauerhafte Beschwerden nicht „aussitzen“.`);
    reasons.push(`Erholung: Score ${fmtVal(recoveryScore)} (Schlaf-Score ${fmtVal(t.sleep.sleepScore)}, Body Battery ${fmtVal(t.sleep.bodyBattery)}${hrvNote}).`);
  } else if (recoveryLow && isKeyDay) {
    const key = todayPlan.units.find(u => u.keySession);
    headline = `Erholung ist niedrig, aber heute ist mit ${key.name} eine Schlüsseleinheit – lauf sie, nimm aber Tempo und Zusatzreize raus.`;
    reasons.push(`${key.name} bleibt bestehen – das ist eine der beiden Laufeinheiten, die nicht durchs Rad ersetzt werden sollten.`);
  } else if (recoveryLow) {
    headline = `Heute eher locker – deine Erholung ist niedrig, das ist kein Tag zum Kämpfen.`;
    reasons.push(`Falls die Beine grundsätzlich nicht mitmachen: ersatzweise ca. 90 min Rad Zone 2 statt der Laufeinheit.`);
  } else if (isKeyDay) {
    const key = todayPlan.units.find(u => u.keySession);
    headline = `Heute zählt: ${key.name}. Der Rest der Woche kann sich danach richten.`;
    reasons.push(`Erholung ist gut genug, um die Einheit wie geplant anzugehen (${escapeHtml(key.detail)}).`);
  } else if (timeGapPct < -20 && dayIndex > 1) {
    headline = `Du liegst zeitlich hinter deinem Wochenpensum – heute sauber Zone 2 abspulen, ohne zu überziehen.`;
    reasons.push(`Rückstand von ca. ${Math.abs(timeGapPct).toFixed(0)}% zur erwarteten Trainingszeit an diesem Wochentag.`);
  } else if (dayIndex === 0) {
    headline = `Sauberer Start in die Woche: heute geht es um Konstanz in Zone 2, nicht um Tempo.`;
    reasons.push(`Aerobe Basis entsteht über Wiederholbarkeit – lieber 5 bpm unter der Zielzone als 5 bpm drüber.`);
  } else {
    headline = `Konzentriere dich heute darauf, konstant in Zone 2 zu laufen.`;
    reasons.push(`Kein akuter Handlungsbedarf – bleib beim Plan und achte auf die HF-Zone.`);
  }

  if (recoveryScore !== null && recoveryScore >= 55 && recoveryScore < 65) {
    reasons.push(`Erholung ist solide, aber nicht top – Zusatzreize (Core, optionale Einheiten) bei Bedarf als erstes streichen.`);
  }

  if (t.note && t.note.trim()) {
    const note = escapeHtml(t.note.trim());
    const lower = t.note.toLowerCase();
    if (/müde|kaputt|schwer|erschöpft|schlapp/.test(lower)) {
      reasons.push(`Deine Notiz („${note}“) klingt nach Erschöpfung – nimm das ernst, auch wenn die Zahlen ok aussehen, und reduziere lieber Umfang oder Intensität.`);
    } else if (/gut|stark|frisch|motiviert|fit/.test(lower)) {
      reasons.push(`Deine Notiz („${note}“) klingt positiv – nutze den Schwung, ohne den Plan zu sprengen.`);
    } else {
      reasons.push(`Deine Notiz: „${note}“.`);
    }
  }

  return { headline, reasons, recoveryScore, dayIndex, isKeyDay, timeGapPct };
}

/* ---------- render: Coach ---------- */

function renderCoach(data) {
  const rec = buildCoachRecommendation(data);
  const w = data.week;

  document.getElementById("tab-coach").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Coach</div>
      <div class="page-title">Deine Einschätzung für heute</div>
      <div class="page-sub">Regelbasiert aus Erholung, Trainingslast, Wochenfortschritt, Konstanz &amp; deiner Notiz</div>
    </div>

    <div class="stack">
      ${w.deloadActive ? `
      <div class="card accent-amber">
        <div class="card-head"><span class="card-title">⚠ Belastung reduziert</span></div>
        <div class="card-note">Wegen deiner Rückmeldung „${escapeHtml(w.deloadReason || "")}" sind Lauf-/Rad-/Zeitziele diese Woche um 15% runtergesetzt. Tipp „Beine sind wieder gut" ins Feld unten, um das aufzuheben.</div>
      </div>` : ""}

      ${typeof planCommandCardHtml === "function" ? planCommandCardHtml() : ""}
      ${canEdit() ? planStateCardHtml() : ""}
      ${typeof planRulesCardHtml === "function" ? planRulesCardHtml() : ""}
      <div class="card accent-amber">
        <div class="card-head"><span class="card-title">Selbststeuerung &amp; Fallback</span></div>
        <ul class="coach-reasons">${(w.selfCoaching || []).map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      </div>

      ${planHintCardHtml(data)}

      <div class="card coach-hero">
        <div class="coach-headline">${rec.headline}</div>
        <ul class="coach-reasons">${rec.reasons.map(r => `<li>${r}</li>`).join("")}</ul>
      </div>

      <div class="grid-auto">
        <div class="card">
          <div class="stat"><span class="stat-value">${fmtVal(rec.recoveryScore)}</span><span class="stat-label">Erholungs-Score</span></div>
        </div>
        <div class="card">
          <div class="stat"><span class="stat-value">${fmtMin(w.actuals.timeMin)}<span class="unit">/ ${fmtMin(w.targets.timeMin)}</span></span><span class="stat-label">Wochenzeit</span></div>
          ${miniBar(w.actuals.timeMin, w.targets.timeMin)}
        </div>
        <div class="card">
          <div class="stat"><span class="stat-value">${w.actuals.runVolumeKm}<span class="unit">/ ${w.targets.runVolumeKm} km</span></span><span class="stat-label">Lauf diese Woche</span></div>
          ${miniBar(w.actuals.runVolumeKm, w.targets.runVolumeKm)}
        </div>
        <div class="card">
          <div class="stat"><span class="stat-value">${rec.dayIndex + 1}<span class="unit">/ 7</span></span><span class="stat-label">Wochentag</span></div>
        </div>
      </div>

      ${canEdit() ? `
      <div class="card">
        <div class="card-head"><span class="card-title">Frag den Coach</span><span class="card-note">Regelbasiert aus deinen Daten – kein echtes KI-Gespräch</span></div>
        <div style="display:flex; gap:8px;">
          <input type="text" id="coach-question" class="text-input" placeholder="z. B. „Wie ist mein Schlaf?“ oder „Soll ich heute laufen?“" />
          <button id="coach-mic-btn" class="btn-small" type="button" title="Frage per Sprache eingeben">🎤</button>
          <button id="coach-ask-btn" class="btn-small" type="button">Fragen</button>
        </div>
        <div id="coach-qa-log" class="stack" style="margin-top:12px; gap:8px;"></div>
      </div>` : ""}
    </div>`;

  setupCoachQA(data);
  bindPlanHint(data);
  bindPlanStatus(document.getElementById("tab-coach"));
}

/* Tagesplan (Einheiten + Kalender) fuer ein beliebiges Datum - aus dem Langzeitplan, sonst aus der laufenden Woche. */
function coachPlanForDate(iso, data) {
  const weekdays = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const wd = weekdays[new Date(iso + "T12:00:00").getDay()];
  const monday = isoMondayOf(iso);
  let day = null;
  if (typeof PLAN_DATA !== "undefined" && PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday]) day = PLAN_DATA.weeks[monday].days[wd];
  if (!day) day = (data.week.days || []).find(d => d.date === iso);
  const agenda = ((data.agenda || []).find(a => a.date === iso) || {}).items || [];
  const cal = agenda.filter(i => i.kind !== "krank").map(i => `${AGENDA_KIND_LABEL[i.kind] || i.kind}${i.start ? " " + i.start + (i.end ? "–" + i.end : "") : ""}${i.kind !== "arbeit" && i.title && i.title !== (AGENDA_KIND_LABEL[i.kind] || i.kind) ? " (" + i.title + ")" : ""}`);
  const sick = agenda.some(i => i.kind === "krank");
  const units = day ? day.units.map(u => u.name) : [];
  const label = `${wd}, ${fmtDateShort(iso)}`;
  const parts = [];
  if (cal.length) parts.push(`Kalender: ${cal.join(", ")}`);
  if (sick) parts.push("krank – Training pausiert");
  else if (units.length) parts.push(`Training: ${units.join(" + ")}`);
  else parts.push("kein Training geplant");
  return `${label}: ${parts.join(" · ")}.`;
}

/* Naechster Termin einer Einheit (z. B. "Langer Lauf") im Langzeitplan ab heute. */
function coachFindNextUnit(names, data) {
  const weekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
  const today = data.today.date;
  const weeks = (typeof PLAN_DATA !== "undefined" && PLAN_DATA && PLAN_DATA.weeks) || {};
  for (const monday of Object.keys(weeks).sort()) {
    for (let i = 0; i < 7; i++) {
      const iso = isoAddDays(monday, i);
      if (iso < today) continue;
      const u = (weeks[monday].days[weekdays[i]] || { units: [] }).units.find(x => names.includes(x.name));
      if (u) return { iso, wd: weekdays[i], unit: u };
    }
  }
  return null;
}

function coachDayFromQuestion(q) {
  const today = isoToday();
  if (/übermorgen/.test(q)) return isoAddDays(today, 2);
  if (/morgen/.test(q)) return isoAddDays(today, 1);
  if (/heute/.test(q)) return today;
  const names = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
  const hit = names.findIndex(n => q.includes(n));
  if (hit >= 0) {
    for (let i = 0; i < 8; i++) { const iso = isoAddDays(today, i); if (new Date(iso + "T12:00:00").getDay() === hit) return iso; }
  }
  return null;
}

function answerCoachQuestion(question, data) {
  const q = question.toLowerCase();
  const t = data.today, w = data.week;
  const recoveryScore = computeRecoveryScore(t.sleep);
  const nextText = (names, label) => {
    const hit = coachFindNextUnit(names, data);
    return hit ? `${label}: ${hit.wd}, ${fmtDateShort(hit.iso)} – ${hit.unit.detail}` : `Ich finde ${label} im Plan gerade nicht (z. B. weil du krank bist oder der Plan noch nicht berechnet wurde).`;
  };

  if (/marathon|wettkampf|countdown|wie lange noch|noch wie viele (tage|wochen)/.test(q)) {
    const st = dpSettings();
    const days = Math.ceil((new Date(st.raceDate + "T12:00:00") - new Date(isoToday() + "T12:00:00")) / 86400000);
    const rp = (data.performance || {}).racePredictions || {};
    const pred = rp.timeMarathonSec && /marathon/i.test(st.raceName || "") ? ` Garmin schätzt aktuell ${fmtDuration(rp.timeMarathonSec)}.` : "";
    return `${st.raceName || "Wettkampf"} am ${dpFmtDate(st.raceDate)} ${st.raceDate.slice(0, 4)}: noch ${days} Tage (${Math.floor(days / 7)} Wochen).${pred}`;
  }
  if (/\b(müde|kaputt|schlapp|erschöpft|keine lust|antriebslos)\b/.test(q)) {
    const sk = planInputs().sick || {};
    const tail = sk.from && !sk.to ? "" : " Wenn es länger anhält, sag es im Coach mit „stagniert, wir bleiben so“ oder „ich bin krank“.";
    return `${buildCoachRecommendation(data).headline} Erholungs-Score: ${fmtVal(recoveryScore)}.${tail}`;
  }
  if (/schlaf/.test(q)) {
    return `Letzte Nacht: ${fmtMin(t.sleep.totalMin)} gesamt, Schlaf-Score ${fmtVal(t.sleep.sleepScore)}. ${buildSleepTips(t.sleep)[0]}`;
  }
  if (/erholung|body battery|hrv/.test(q)) {
    return `Erholungs-Score heute: ${fmtVal(recoveryScore)} (Body Battery ${fmtVal(t.sleep.bodyBattery)}, Schlaf-Score ${fmtVal(t.sleep.sleepScore)}, Ruhepuls ${fmtVal(t.sleep.restingHr)} bpm).`;
  }
  if (/gewicht/.test(q)) {
    return `Aktuelles Gewicht: ${fmtVal(t.body.weightKg)} kg.`;
  }
  if (/vo2max/.test(q) && !/intervall/.test(q)) {
    return `Aktueller VO2max-Wert: ${fmtVal(t.body.vo2max)}.`;
  }
  if (/schuh/.test(q)) {
    const shoes = ((data.planState || {}).shoes) || [];
    return shoes.length ? shoes.map(sh => `${sh.name}: ${sh.km} km von ${sh.retireKm} km Richtwert`).join(" · ") : "Es ist noch kein Schuh eingetragen (Performance-Tab).";
  }
  if (/soll ich.*(laufen|trainieren|fahren)|heute.*(laufen|trainieren)|sollte ich/.test(q)) {
    return buildCoachRecommendation(data).headline;
  }
  if (/langer lauf|lange.* lauf/.test(q)) return nextText(["Langer Lauf", "Backyard-Simulation"], "Nächster langer Lauf");
  if (/intervall|vo2/.test(q)) return nextText(["VO2max-Intervalle"], "Nächste Intervalle");
  if (/schwelle/.test(q)) return nextText(["Schwellentraining Rad"], "Nächstes Schwellentraining");
  if (/beintraining|beine\b|leg day/.test(q)) return nextText(["Schweres Beintraining"], "Nächstes Beintraining");
  if (/\bpush\b/.test(q)) return nextText(["Push"], "Nächstes Push");
  if (/\bpull\b/.test(q)) return nextText(["Pull"], "Nächstes Pull");
  if (/\bcore\b/.test(q)) return nextText(["Core (zu Hause)", "Core (Studio)"], "Nächstes Core");
  const day = coachDayFromQuestion(q);
  if (day && /(was|steht|plan|ansteht|habe ich|geplant|machen|mach)/.test(q)) {
    return coachPlanForDate(day, data);
  }
  if (/\b(radfahren|rad|fahrrad)\b/.test(q)) {
    return `Diese Woche bisher ${w.actuals.bikeVolumeKm} von ${w.targets.bikeVolumeKm} km Rad-Ziel.`;
  }
  if (/(wie viel|wieviel|km).*lauf|lauf.*(woche|km)/.test(q)) {
    return `Diese Woche bisher ${w.actuals.runVolumeKm} von ${w.targets.runVolumeKm} km Lauf-Ziel.`;
  }
  if (/zeit|trainiert|umfang|fortschritt/.test(q)) {
    return `Diese Woche bisher ${fmtMin(w.actuals.timeMin)} von ${fmtMin(w.targets.timeMin)} Zielzeit trainiert.`;
  }
  if (/was.*heute|heute.*(einheit|plan)|heute/.test(q)) {
    return coachPlanForDate(isoToday(), data);
  }
  return "Dazu hab ich noch keine feste Antwort. Frag z. B.: „was steht morgen an“, „wann ist der nächste lange Lauf“, „wie lange noch bis zum Marathon“, nach Schlaf, Erholung, Gewicht, Schuhen oder ob du heute trainieren solltest.";
}

/**
 * Verbindet einen Mikrofon-Button per Web Speech API mit einer Callback-Funktion,
 * die den erkannten Text bekommt. Rein lokal im Browser, keine Daten verlassen das Geraet
 * ausser an die Spracherkennung des Browsers/Betriebssystems selbst.
 */
function attachSpeechButton(micBtn, onTranscript) {
  if (!micBtn) return;
  const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionImpl) {
    micBtn.disabled = true;
    micBtn.title = "Spracheingabe wird von diesem Browser nicht unterstützt";
    return;
  }
  const recognition = new SpeechRecognitionImpl();
  recognition.lang = "de-DE";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  micBtn.addEventListener("click", () => {
    micBtn.classList.add("is-listening");
    try { recognition.start(); } catch { /* schon aktiv */ }
  });
  recognition.addEventListener("result", (e) => onTranscript(e.results[0][0].transcript));
  recognition.addEventListener("end", () => micBtn.classList.remove("is-listening"));
  recognition.addEventListener("error", () => micBtn.classList.remove("is-listening"));
}

function setupCoachQA(data) {
  const input = document.getElementById("coach-question");
  const askBtn = document.getElementById("coach-ask-btn");
  const micBtn = document.getElementById("coach-mic-btn");
  const log = document.getElementById("coach-qa-log");
  if (!input) return;

  const ask = () => {
    const question = input.value.trim();
    if (!question) return;
    const adjustment = detectFeedbackAdjustment(question);
    if (adjustment && adjustment.startsWith("injury_")) {
      if (!canEdit()) { showToast(`<div class="title">Nur der Besitzer kann den Plan ändern</div>`); return; }
      input.value = "";
      if (adjustment === "injury_end") endInjury(); else setInjury(adjustment.slice(7));
      return;
    }
    const planCmd = {
      sick: ["Krank gemeldet", "Training pausiert, bis du „Ich bin wieder gesund“ sagst. Danach steigt die Belastung in ein paar Tagen wieder an.",
        p => { p.sick = { from: isoToday(), to: null }; }],
      healthy: ["Wieder gesund", "Der Plan fährt langsam wieder hoch (Tag 1–2 locker, dann 50 % / 70 % / 85 %).",
        p => { const s = p.sick || {}; p.sick = { from: s.from || isoToday(), to: isoToday() }; }],
      longride_on: ["Langes Rad eingeplant", "Ab der nächsten Berechnung steht einmal pro Woche ein langes Rad (Zone 2) im Plan.",
        p => { p.settings = { ...(p.settings || {}), includeLongRide: true }; }],
      longride_off: ["Langes Rad entfernt", "Das lange Rad ist wieder aus dem Plan raus.",
        p => { p.settings = { ...(p.settings || {}), includeLongRide: false }; }],
      advance: ["Plan wird gesteigert", "Der Aufbau springt eine Woche weiter (mehr Umfang ab nächster Woche).",
        p => { p.progression = { offsetWeeks: ((p.progression || {}).offsetWeeks || 0) + 1 }; }],
      hold: ["Plan bleibt auf dem Niveau", "Der Aufbau wird eine Woche angehalten.",
        p => { p.progression = { offsetWeeks: ((p.progression || {}).offsetWeeks || 0) - 1 }; }],
    }[adjustment];
    if (planCmd) {
      if (!canEdit()) { showToast(`<div class="title">Nur der Besitzer kann den Plan ändern</div>`); return; }
      input.value = "";
      applyPlanChange(planCmd[0], planCmd[2]);
      const item = document.createElement("div");
      item.className = "qa-item";
      item.innerHTML = `<div class="qa-question">${escapeHtml(question)}</div><div class="qa-answer">${escapeHtml(planCmd[0] + ": " + planCmd[1])}</div>`;
      log.prepend(item);
      return;
    }
    if (adjustment === "deload") {
      setDeloadOverride(data.week.startDate, true, question);
      input.value = "";
      showToast(`<div class="title">Belastung reduziert</div><div>Wegen „${escapeHtml(question)}" sind die Wochenziele (Lauf/Rad/Zeit) für diese Woche um 15% runtergesetzt. Sag „Beine sind wieder gut", um das aufzuheben.</div>`);
      if (PRISTINE_DATA) renderAll();
      return;
    }
    if (adjustment === "clear") {
      setDeloadOverride(data.week.startDate, false, null);
      input.value = "";
      showToast(`<div class="title">Belastung zurückgesetzt</div><div>Die Wochenziele laufen wieder normal.</div>`);
      if (PRISTINE_DATA) renderAll();
      return;
    }
    const answer = answerCoachQuestion(question, data);
    const item = document.createElement("div");
    item.className = "qa-item";
    item.innerHTML = `<div class="qa-question">${escapeHtml(question)}</div><div class="qa-answer">${escapeHtml(answer)}</div>`;
    log.prepend(item);
    input.value = "";
  };

  askBtn.addEventListener("click", ask);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });
  attachSpeechButton(micBtn, (transcript) => { input.value = transcript; });
}

/* ---------- render: Kraft ---------- */

function strengthUnitRow(u, dateStr) {
  return `
    <div class="exercise-row">
      <div style="display:flex; align-items:center; gap:10px; min-width:0;">
        ${statusDotHtml(dateStr, u)}
        <span class="exercise-name">${escapeHtml(u.name)}${u.keySession ? ' <span class="unit-key-badge">Key</span>' : ""}${u.planLabel ? ` <span class="unit-key-badge" style="color:var(--sky-400);">${escapeHtml(u.planLabel)}</span>` : ""}</span>
      </div>
      <span class="exercise-spec">${escapeHtml(u.detail)}${u.plannedDurationMin ? ` · ~${u.plannedDurationMin} min` : ""}</span>
    </div>`;
}

function strengthUnitBlock(u, dateStr) {
  if (u.exercises && u.exercises.length) {
    return `
      <div class="card accent-teal">
        <div class="card-head">
          <span class="card-title" style="display:flex; align-items:center; gap:8px; text-transform:none; font-size:15px;">
            ${statusDotHtml(dateStr, u)}
            ${escapeHtml(u.name)}
          </span>
          <span class="card-note">${u.plannedDurationMin ? `~${u.plannedDurationMin} min` : ""}</span>
        </div>
        <div class="exercise-list">${u.exercises.map(e => `
          <div class="exercise-row">
            <span class="exercise-name">${escapeHtml(e.name)}</span>
            <span class="exercise-spec">${e.sets}×${e.reps}${e.weightKg ? ` · ${e.weightKg} kg` : ""} · ${escapeHtml(e.rest)} Pause</span>
          </div>`).join("")}</div>
      </div>`;
  }
  return `<div class="card"><div class="exercise-list">${strengthUnitRow(u, dateStr)}</div></div>`;
}

function strengthReferenceBlock(u) {
  const spec = u.exercises && u.exercises.length
    ? `<div class="exercise-list">${u.exercises.map(e => `
        <div class="exercise-row">
          <span class="exercise-name">${escapeHtml(e.name)}</span>
          <span class="exercise-spec">${e.sets}×${e.reps}${e.weightKg ? ` · ${e.weightKg} kg` : ""} · ${escapeHtml(e.rest)} Pause</span>
        </div>`).join("")}</div>`
    : `<div class="unit-detail">${escapeHtml(u.detail)}</div>`;
  return `
    <div class="card">
      <div class="card-head">
        <span class="card-title" style="text-transform:none; font-size:15px;">${escapeHtml(u.name)}</span>
        <span class="card-note">${u.plannedDurationMin ? `~${u.plannedDurationMin} min` : ""}</span>
      </div>
      ${spec}
    </div>`;
}

function renderKraft(data) {
  const isStrength = (u) => u.type === "kraft" || u.type === "emom";
  const todayEntry = data.week.days.find(d => d.date === data.today.date);
  const todayUnits = todayEntry ? todayEntry.units.filter(isStrength) : [];

  const todayCard = `
    <div>
      <div class="card-title" style="margin-bottom:10px;">Heute</div>
      <div class="stack">
        ${todayUnits.length
          ? todayUnits.map(u => strengthUnitBlock(u, data.today.date)).join("")
          : '<div class="card"><div class="card-note">Heute kein Krafttraining.</div></div>'}
      </div>
    </div>`;

  const weekDays = data.week.days.map(d => {
    const units = d.units.filter(isStrength);
    return `
      <div class="day-col ${d.date === data.today.date ? "is-today" : ""}">
        <div class="day-col-head"><span class="day-name">${d.weekday}</span><span class="day-date">${fmtDateShort(d.date)}</span></div>
        ${units.length
          ? `<div class="stack" style="gap:6px;">${units.map(u => unitRowHtml(u, d.date, data.week.days, data.week.startDate)).join("")}</div>`
          : `<div class="card-note" style="margin-top:4px;">–</div>`}
      </div>`;
  }).join("");

  const seenNames = new Set();
  const referenceUnits = [];
  data.week.days.forEach(d => {
    d.units.filter(u => u.type === "kraft").forEach(u => {
      if (!seenNames.has(u.name)) { seenNames.add(u.name); referenceUnits.push(u); }
    });
  });
  const referenceCard = kraftLibraryHtml(data);

  document.getElementById("tab-kraft").innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Kraft</div>
      <div class="page-title">Kraft-Programm: Beine · EMOM · Schulter/Arme</div>
      <div class="page-sub">Schwere Beine 1×, Bein-Ausdauer 1×, Schulter/Arme 1×, EMOM 3× und Core pro Woche – Übungen, Sätze und Gewichte änderst du unten in der Bibliothek</div>
    </div>

    <div class="stack">
      ${todayCard}
      <div class="card">
        <div class="card-head"><span class="card-title">Diese Woche</span></div>
        <div class="week-grid">${weekDays}</div>
      </div>
      ${kraftExtrasHtml(data)}
      ${referenceCard}
      ${kraftWeightLogHtml()}
    </div>`;
  bindKraftLibrary();
}

/* ---------- render: Planänderungen / Anfragen (ueber GitHub Issues) ---------- */

let PLAN_REQUESTS_CACHE = null;

async function fetchPlanRequests() {
  const repo = typeof GITHUB_REPO !== "undefined" ? GITHUB_REPO : null;
  if (!repo) return { error: "Kein Repository konfiguriert (nur in der Online-Version verfügbar)." };
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues?labels=anfrage&state=all&per_page=20`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub antwortete mit ${res.status}`);
    return { items: await res.json() };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

async function fetchIssueComments(issueNumber) {
  const repo = typeof GITHUB_REPO !== "undefined" ? GITHUB_REPO : null;
  if (!repo) return [];
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}/comments`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return [];
    return await res.json();
  } catch { return []; }
}

const WEEKDAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

function mentionedDaysContext(text) {
  if (!text || typeof APP_DATA === "undefined" || !APP_DATA) return [];
  const lower = text.toLowerCase();
  return WEEKDAY_NAMES
    .filter(w => lower.includes(w.toLowerCase()))
    .map(w => APP_DATA.week.days.find(d => d.weekday === w))
    .filter(Boolean);
}

function findUnitMention(text) {
  if (!text || !APP_DATA) return null;
  const lower = text.toLowerCase();
  const candidates = [];
  APP_DATA.week.days.forEach(d => {
    d.units.forEach(u => {
      const key = u.name.split(/[\s-]/)[0].toLowerCase();
      if (key.length >= 4 && lower.includes(key)) candidates.push({ day: d, unit: u });
    });
  });
  candidates.sort((a, b) => b.unit.name.length - a.unit.name.length);
  return candidates[0] || null;
}

function suggestSwapForRequest(text) {
  if (!text || !APP_DATA) return null;
  const lower = text.toLowerCase();
  const targetDay = APP_DATA.week.days.find(d => lower.includes(d.weekday.toLowerCase()));
  if (!targetDay) return null;

  const mention = findUnitMention(text);
  if (!mention || mention.day.date === targetDay.date) return null;

  const sourceDay = mention.day;
  const sourceUnit = mention.unit;
  const targetUnit = targetDay.units.find(u => u.tag === "pflicht" && u.type !== "kraft");
  if (!targetUnit || targetUnit.name === sourceUnit.name) return null;

  const warnings = [];
  if (sourceUnit.keySession) warnings.push(`"${sourceUnit.name}" ist eine Schlüsseleinheit – nicht ideal zum Verschieben`);
  if (targetUnit.keySession) warnings.push(`"${targetUnit.name}" ist eine Schlüsseleinheit – nicht ideal zum Verschieben`);
  if (sourceDay.units.some(u => u.keySession && u.name !== sourceUnit.name)) {
    warnings.push(`An ${sourceDay.weekday} steht noch eine andere Schlüsseleinheit an`);
  }
  if (targetDay.units.some(u => u.keySession && u.name !== targetUnit.name)) {
    warnings.push(`An ${targetDay.weekday} steht noch eine andere Schlüsseleinheit an`);
  }

  return { sourceDay, sourceUnit, targetDay, targetUnit, warnings };
}

function swapSuggestionHtml(sug, issueNumber) {
  return `
    <div class="swap-suggestion" style="margin-top:8px; padding:10px; border-radius:8px; background:var(--surface-2);">
      <div class="card-note"><b>Vorschlag:</b> „${escapeHtml(sug.sourceUnit.name)}" (${sug.sourceDay.weekday}) ↔ „${escapeHtml(sug.targetUnit.name)}" (${sug.targetDay.weekday}) tauschen</div>
      <div class="card-note" style="margin-top:6px; color:${sug.warnings.length ? "var(--amber)" : "var(--teal)"};">
        Meine Einschätzung: ${sug.warnings.length ? sug.warnings.map(escapeHtml).join("; ") : "sieht unproblematisch aus."}
      </div>
      <div style="display:flex; gap:8px; margin-top:8px;">
        <button class="btn-small apply-swap-btn" type="button"
          data-source-date="${sug.sourceDay.date}" data-source-weekday="${sug.sourceUnit.homeWeekday}" data-source-unit="${escapeHtml(sug.sourceUnit.name)}"
          data-target-date="${sug.targetDay.date}" data-target-weekday="${sug.targetUnit.homeWeekday}" data-target-unit="${escapeHtml(sug.targetUnit.name)}"
          style="background:var(--teal); color:#fff;">✓ Tauschen</button>
        <button class="btn-small dismiss-swap-btn" type="button" data-issue-number="${issueNumber}">✗ Verwerfen</button>
      </div>
    </div>`;
}

function dayContextHtml(day) {
  const unitsHtml = day.units.length
    ? day.units.map(u => `<div class="day-mini-unit"><span style="flex:1;">${escapeHtml(u.name)}${u.keySession ? ' <span class="unit-key-badge">Key</span>' : ""}</span>${moveSelectHtml(u, day.date, APP_DATA.week.days, APP_DATA.week.startDate)}${autoMoveButtonHtml(u, APP_DATA.week.startDate)}</div>`).join("")
    : `<div class="card-note">Nichts geplant.</div>`;
  return `
    <div style="margin-top:8px; padding:10px; border-radius:8px; background:var(--surface-2);">
      <div class="card-note" style="margin-bottom:6px;"><b>${day.weekday} (${fmtDateShort(day.date)})</b> aktuell geplant – hier direkt verschieben, falls nötig:</div>
      ${unitsHtml}
    </div>`;
}

function requestItemHtml(issue, comments) {
  const isOpen = issue.state === "open";
  const commentsHtml = (comments || []).map(c => `
    <div class="qa-answer" style="margin-top:4px; padding-left:10px; border-left:2px solid var(--ocean-600);">${escapeHtml(c.body)}</div>`).join("");
  const fullText = `${issue.title} ${issue.body || ""}`;
  const swap = (canEdit() && isOpen && !isSwapDismissed(issue.number)) ? suggestSwapForRequest(fullText) : null;
  const days = (canEdit() && isOpen && !swap) ? mentionedDaysContext(fullText) : [];
  return `
    <div class="qa-item" data-issue-number="${issue.number}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <span class="qa-question">${escapeHtml(issue.title)}</span>
        <span class="tag ${isOpen ? "ergaenzung" : "pflicht"}">${isOpen ? "offen" : "erledigt"}</span>
      </div>
      ${issue.body && issue.body.trim() !== issue.title.trim() ? `<div class="qa-answer" style="margin-top:4px;">${escapeHtml(issue.body.slice(0, 300))}</div>` : ""}
      ${commentsHtml}
      <div class="card-note" style="margin-top:6px;">${new Date(issue.created_at).toLocaleDateString("de-DE")}</div>
      ${swap ? swapSuggestionHtml(swap, issue.number) : days.map(dayContextHtml).join("")}
      ${(canEdit() && isOpen) ? `
        <div style="display:flex; gap:8px; margin-top:8px;">
          <input type="text" class="text-input reply-request-input" placeholder="Antwort schreiben (optional)…" style="flex:1;" />
          <button class="btn-small reply-request-btn" type="button" data-issue-number="${issue.number}">Antworten &amp; schließen</button>
        </div>
        <div class="card-note reply-request-status" style="margin-top:4px;"></div>` : ""}
    </div>`;
}

async function renderRequestsList(result) {
  const list = document.getElementById("requests-list");
  if (!list) return;
  if (result.error) {
    list.innerHTML = `<div class="card-note">Konnte Anfragen nicht laden: ${escapeHtml(result.error)}</div>`;
    return;
  }
  if (!result.items.length) {
    list.innerHTML = `<div class="card-note">Noch keine Anfragen.</div>`;
    return;
  }
  list.innerHTML = `<div class="card-note">Lade…</div>`;
  const allComments = await Promise.all(result.items.map(issue => fetchIssueComments(issue.number)));
  list.innerHTML = result.items.map((issue, i) => requestItemHtml(issue, allComments[i])).join("");

  list.querySelectorAll(".reply-request-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = btn.closest("[data-issue-number]");
      const input = item.querySelector(".reply-request-input");
      const statusEl = item.querySelector(".reply-request-status");
      const replyText = input.value.trim();
      if (!replyText) return;
      replyToRequest(Number(btn.dataset.issueNumber), replyText, statusEl, btn);
    });
  });

  list.querySelectorAll(".apply-swap-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const d = btn.dataset;
      const weekStart = APP_DATA.week.startDate;
      setMoveOverride(weekStart, d.sourceWeekday, d.sourceUnit, d.targetDate);
      setMoveOverride(weekStart, d.targetWeekday, d.targetUnit, d.sourceDate);
      renderAll();
      btn.closest(".swap-suggestion").innerHTML = `<div class="card-note" style="color:var(--teal);">Getauscht.</div>`;
    });
  });
  list.querySelectorAll(".dismiss-swap-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      setSwapDismissed(btn.dataset.issueNumber);
      btn.closest(".swap-suggestion").remove();
    });
  });
}

async function replyToRequest(issueNumber, replyText, statusEl, btn) {
  const adminKey = getAdminKey();
  if (!adminKey) {
    statusEl.style.color = "var(--amber, orange)";
    statusEl.textContent = 'Erst im "Logins"-Tab den Freischalt-Code eingeben und speichern.';
    return;
  }
  btn.disabled = true;
  statusEl.style.color = "";
  statusEl.textContent = "Sende Antwort…";
  try {
    const res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reply-request", issueNumber, replyText, adminKey }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
    statusEl.style.color = "var(--teal)";
    statusEl.textContent = "Beantwortet und geschlossen.";
    setTimeout(() => { PLAN_REQUESTS_CACHE = null; renderPlanaenderungen(); }, 1500);
  } catch (err) {
    statusEl.style.color = "var(--amber, orange)";
    statusEl.textContent = `Fehler: ${err.message || err}`;
    btn.disabled = false;
  }
}

function renderPlanaenderungen() {
  const panel = document.getElementById("tab-planaenderungen");
  if (!panel) return;
  const repoConfigured = typeof GITHUB_REPO !== "undefined";

  panel.innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Anfragen</div>
      <div class="page-title">Planänderungen &amp; Anfragen</div>
      <div class="page-sub">Für Trainingspartner: hier eine Nachricht hinterlassen (z. B. Terminwunsch)</div>
    </div>

    <div class="stack">
      ${repoConfigured ? `
      <div class="card">
        <div class="card-head"><span class="card-title">Neue Anfrage</span></div>
        <textarea id="request-text" class="note-box" placeholder="z. B. „Ich würde gerne Donnerstag um 12 Uhr mit Willi laufen“"></textarea>
        <button id="request-send-btn" class="btn-small" type="button" style="margin-top:10px;">Anfrage senden</button>
        <div class="card-note request-send-status" style="margin-top:6px;"></div>
      </div>` : `
      <div class="card"><div class="card-note">Anfragen funktionieren nur in der online gehosteten Version.</div></div>`}

      <div class="card">
        <div class="card-head"><span class="card-title">Bisherige Anfragen</span><span class="card-note"><span id="requests-refresh" style="cursor:pointer; text-decoration:underline;">aktualisieren</span></span></div>
        <div id="requests-list" class="stack" style="gap:8px;"><div class="card-note">Lade…</div></div>
      </div>
    </div>`;

  const sendBtn = document.getElementById("request-send-btn");
  const sendStatus = panel.querySelector(".request-send-status");
  if (sendBtn) {
    sendBtn.addEventListener("click", async () => {
      const textEl = document.getElementById("request-text");
      const text = textEl.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      sendStatus.style.color = "";
      sendStatus.textContent = "Sende…";
      try {
        const title = text.length > 60 ? text.slice(0, 57) + "…" : text;
        const res = await fetch(HOSTED_SYNC_WORKER_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create-request", title, body: text }),
        });
        const result = await res.json();
        if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
        textEl.value = "";
        sendStatus.style.color = "var(--teal)";
        sendStatus.textContent = "Anfrage gesendet.";
        PLAN_REQUESTS_CACHE = null;
        loadAndRender();
      } catch (err) {
        sendStatus.style.color = "var(--amber, orange)";
        sendStatus.textContent = `Fehler: ${err.message || err}`;
      } finally {
        sendBtn.disabled = false;
      }
    });
  }

  const refreshEl = document.getElementById("requests-refresh");
  const loadAndRender = () => fetchPlanRequests().then(result => { PLAN_REQUESTS_CACHE = result; renderRequestsList(result); });
  if (refreshEl) refreshEl.addEventListener("click", loadAndRender);

  if (PLAN_REQUESTS_CACHE) {
    renderRequestsList(PLAN_REQUESTS_CACHE);
  } else if (repoConfigured) {
    deferTabLoad("planaenderungen", loadAndRender);      // erst beim Oeffnen des Tabs (schont das GitHub-Limit, startet schneller)
  }
}

/* ---------- render: Logins (nur Owner) ---------- */

let LOGIN_REQUESTS_CACHE = null;
const ADMIN_KEY_STORAGE = "basisAdminKey";

function getAdminKey() {
  try { return localStorage.getItem(ADMIN_KEY_STORAGE) || ""; } catch { return ""; }
}
function setAdminKey(key) {
  try { localStorage.setItem(ADMIN_KEY_STORAGE, key.trim()); } catch { /* ignore */ }
}

async function fetchLoginRequests() {
  const repo = typeof GITHUB_REPO !== "undefined" ? GITHUB_REPO : null;
  if (!repo) return { error: "Kein Repository konfiguriert." };
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues?labels=login-request&state=open&per_page=20`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub antwortete mit ${res.status}`);
    return { items: await res.json() };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

function parseLoginRequestBody(issue) {
  const body = issue.body || "";
  const userMatch = body.match(/Benutzername:\s*(\S+)/i);
  const credMatch = body.match(/Credential[^:]*:\s*([0-9a-f]{16,})/i);
  return {
    username: userMatch ? userMatch[1] : issue.title.replace(/^Login-Anfrage:\s*/i, "").trim(),
    credential: credMatch ? credMatch[1] : null,
  };
}

function loginRequestItemHtml(issue) {
  const { username, credential } = parseLoginRequestBody(issue);
  const command = credential ? `python approve_login.py ${username} ${credential}` : null;
  return `
    <div class="qa-item" data-request-item data-issue-number="${issue.number}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <span class="qa-question">${escapeHtml(username)}</span>
        <div style="display:flex; gap:6px;">
          <button class="btn-small approve-login-btn" type="button" data-issue-number="${issue.number}" data-username="${escapeHtml(username)}" style="padding:6px 12px; font-size:12px; background:var(--teal); color:#fff;">✓ Freischalten</button>
          <a href="${issue.html_url}" target="_blank" rel="noopener" class="btn-small" style="text-decoration:none; padding:6px 12px; font-size:12px;">GitHub</a>
        </div>
      </div>
      <div class="card-note approve-status" style="margin-top:8px;"></div>
      ${command
        ? `<div class="card-note" style="margin-top:10px; opacity:.6;">Alternative falls die Automatik mal ausfällt (lokal im sync-Ordner, dann committen &amp; pushen):</div>
           <div class="exercise-row" style="opacity:.6;">
             <span class="exercise-name" style="font-family:var(--font-display); font-size:11px; word-break:break-all;">${escapeHtml(command)}</span>
             <button class="btn-small copy-cmd-btn" type="button" data-cmd="${escapeHtml(command)}" style="padding:6px 10px; font-size:11px;">Kopieren</button>
           </div>`
        : ""}
    </div>`;
}

async function approveLoginRequest(issueNumber, statusEl, btn) {
  const adminKey = getAdminKey();
  if (!adminKey) {
    statusEl.style.color = "var(--amber, orange)";
    statusEl.textContent = "Erst oben den Freischalt-Code eingeben und speichern.";
    return;
  }
  btn.disabled = true;
  statusEl.textContent = "Wird freigeschaltet…";
  statusEl.style.color = "";
  try {
    const res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve-login", issueNumber, adminKey }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
    statusEl.style.color = "var(--teal)";
    statusEl.textContent = "Freigeschaltet, warte auf Bestätigung…";
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 3000));
      try {
        const config = await fetchFileViaGithubApi("data/auth-config.json");
        const username = btn.dataset.username;
        if (config.users && username && config.users[username]) {
          CURRENT_AUTH_CONFIG = config;
          break;
        }
      } catch { /* naechster Versuch */ }
    }
    LOGIN_REQUESTS_CACHE = null;
    renderLogins();
  } catch (err) {
    if (String(err.message || err).includes("Freischalt-Code")) setAdminKey("");
    statusEl.style.color = "var(--amber, orange)";
    statusEl.textContent = `Fehler: ${err.message || err}`;
    btn.disabled = false;
  }
}

function renderLoginRequestsList(result) {
  const list = document.getElementById("login-requests-list");
  if (!list) return;
  if (result.error) {
    list.innerHTML = `<div class="card-note">Konnte Anfragen nicht laden: ${escapeHtml(result.error)}</div>`;
    return;
  }
  if (!result.items.length) {
    list.innerHTML = `<div class="card-note">Keine offenen Anfragen.</div>`;
    return;
  }
  list.innerHTML = result.items.map(loginRequestItemHtml).join("");
}

function renderLogins() {
  const panel = document.getElementById("tab-logins");
  if (!panel) return;
  if (typeof CURRENT_ROLE !== "undefined" && CURRENT_ROLE !== "owner") { panel.innerHTML = ""; return; }

  const usersMap = (typeof CURRENT_AUTH_CONFIG !== "undefined" && CURRENT_AUTH_CONFIG && CURRENT_AUTH_CONFIG.users) || {};
  const approvedUsers = Object.keys(usersMap)
    .map(u => ({ username: u, role: usersMap[u].role || "viewer" }))
    .sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0));

  panel.innerHTML = `
    <div class="page-head">
      <div class="page-eyebrow">Logins</div>
      <div class="page-title">Zugänge verwalten</div>
      <div class="page-sub">Nur für dich als Owner sichtbar</div>
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head">
          <span class="card-title">Freischalt-Code</span>
          <span class="card-note">Schützt "Freischalten" unten – nur du kennst ihn</span>
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="password" id="admin-key-field" class="login-input" style="max-width:260px;"
            autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false"
            placeholder="Freischalt-Code" value="${escapeHtml(getAdminKey())}" />
          <button id="admin-key-save" class="btn-small" type="button" style="padding:8px 14px;">Speichern</button>
          <span id="admin-key-status" class="card-note"></span>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">Offene Login-Anfragen</span>
          <span class="card-note"><span id="logins-refresh" style="cursor:pointer; text-decoration:underline;">aktualisieren</span></span>
        </div>
        <div id="login-requests-list" class="stack" style="gap:8px;"><div class="card-note">Lade…</div></div>
      </div>

      <div class="card">
        <div class="card-head"><span class="card-title">Freigeschaltete Logins</span></div>
        ${approvedUsers.length
          ? `<div class="stack" style="gap:6px;">${approvedUsers.map(u => `
              <div class="day-mini-unit">
                <span style="flex:1;">${escapeHtml(u.username)}</span>
                <span class="tag ${u.role === "owner" ? "pflicht" : "ergaenzung"}">${u.role === "owner" ? "Owner" : "viewer"}</span>
                <button class="btn-small logout-user-btn" type="button" data-username="${escapeHtml(u.username)}" style="padding:4px 10px; font-size:11px; margin-left:8px; background:var(--amber, #c07a1e); color:#fff;">Abmelden</button>
                <button class="btn-small revoke-user-btn" type="button" data-username="${escapeHtml(u.username)}" style="padding:4px 10px; font-size:11px; margin-left:6px; background:#c0392b; color:#fff;">Blockieren</button>
              </div>`).join("")}
             <div class="card-note revoke-status" style="margin-top:4px;"></div>`
          : `<div class="card-note">Noch niemand freigeschaltet.</div>`}
      </div>
    </div>`;

  const refreshEl = document.getElementById("logins-refresh");
  const loadAndRender = () => fetchLoginRequests().then(result => { LOGIN_REQUESTS_CACHE = result; renderLoginRequestsList(result); });
  if (refreshEl) refreshEl.addEventListener("click", loadAndRender);

  const adminKeyField = document.getElementById("admin-key-field");
  const adminKeySave = document.getElementById("admin-key-save");
  const adminKeyStatus = document.getElementById("admin-key-status");
  if (adminKeySave) adminKeySave.addEventListener("click", () => {
    setAdminKey(adminKeyField.value);
    adminKeyStatus.style.color = "var(--teal)";
    adminKeyStatus.textContent = "Gespeichert.";
    setTimeout(() => { adminKeyStatus.textContent = ""; }, 3000);
  });

  const listEl = document.getElementById("login-requests-list");
  if (listEl) listEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".approve-login-btn");
    if (!btn) return;
    const statusEl = btn.closest("[data-request-item]")?.querySelector(".approve-status");
    approveLoginRequest(Number(btn.dataset.issueNumber), statusEl, btn);
  });

  const revokeStatusEl = panel.querySelector(".revoke-status");
  panel.querySelectorAll(".revoke-user-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const username = btn.dataset.username;
      if (!window.confirm(`"${username}" wirklich blockieren? Kann sich danach nie wieder einloggen (nur per neuer Anfrage).`)) return;
      revokeUser(username, revokeStatusEl, btn);
    });
  });
  panel.querySelectorAll(".logout-user-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const username = btn.dataset.username;
      logoutUser(username, revokeStatusEl, btn);
    });
  });

  if (LOGIN_REQUESTS_CACHE) renderLoginRequestsList(LOGIN_REQUESTS_CACHE);
  else deferTabLoad("logins", loadAndRender);
}

async function revokeUser(username, statusEl, btn) {
  const adminKey = getAdminKey();
  if (!adminKey) {
    if (statusEl) { statusEl.style.color = "var(--amber, orange)"; statusEl.textContent = "Erst oben den Freischalt-Code eingeben und speichern."; }
    return;
  }
  btn.disabled = true;
  if (statusEl) { statusEl.style.color = ""; statusEl.textContent = `Entferne "${username}"…`; }
  try {
    const res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "revoke-login", username, adminKey }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
    if (statusEl) { statusEl.style.color = "var(--teal)"; statusEl.textContent = `"${username}" wird entfernt, dauert ca. 30 Sek…`; }
    for (let i = 0; i < 12; i++) {
      await new Promise(r => setTimeout(r, 5000));
      try {
        const config = await fetchFileViaGithubApi("data/auth-config.json");
        if (!config.users || !config.users[username]) {
          CURRENT_AUTH_CONFIG = config;
          if (statusEl) statusEl.textContent = `"${username}" entfernt.`;
          renderLogins();
          return;
        }
      } catch { /* naechster Versuch */ }
    }
    if (statusEl) statusEl.textContent = `Dauert länger als erwartet – Seite in Kürze neu laden.`;
  } catch (err) {
    if (statusEl) { statusEl.style.color = "var(--amber, orange)"; statusEl.textContent = `Fehler: ${err.message || err}`; }
    btn.disabled = false;
  }
}

async function logoutUser(username, statusEl, btn) {
  const adminKey = getAdminKey();
  if (!adminKey) {
    if (statusEl) { statusEl.style.color = "var(--amber, orange)"; statusEl.textContent = "Erst oben den Freischalt-Code eingeben und speichern."; }
    return;
  }
  btn.disabled = true;
  if (statusEl) { statusEl.style.color = ""; statusEl.textContent = `Melde "${username}" ab…`; }
  try {
    const res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout-login", username, adminKey }),
    });
    const result = await res.json();
    if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
    if (statusEl) { statusEl.style.color = "var(--teal)"; statusEl.textContent = `"${username}" wird beim nächsten Laden der Seite abgemeldet (Passwort bleibt gültig).`; }
  } catch (err) {
    if (statusEl) { statusEl.style.color = "var(--amber, orange)"; statusEl.textContent = `Fehler: ${err.message || err}`; }
  } finally {
    btn.disabled = false;
  }
}

/* ---------- boot ---------- */

let PRISTINE_DATA = null;

function renderAll(freshData) {
  if (freshData) PRISTINE_DATA = freshData;
  const data = structuredClone(PRISTINE_DATA);
  applyMoves(data);
  applyExtras(data);
  applyOverrides(data);
  applyDeload(data);
  APP_DATA = data;
  const sidenavGoalEl = document.getElementById("sidenav-goal");
  if (sidenavGoalEl) sidenavGoalEl.textContent = data.profile.goal;
  renderHeute(data);
  renderWoche(data);
  renderVerlauf(data);
  renderPerformance(data);
  renderCoach(data);
  renderKraft(data);
  if (typeof renderErnaehrung === "function") renderErnaehrung(data);
  renderPlanaenderungen(data);
  renderDienstplan();
  renderLogins();
  if (typeof renderExtras === "function") renderExtras(data);
}

document.addEventListener("DOMContentLoaded", () => {
  setupTabs();
  setupInteractions();
  setupSyncButton();
  bootWithAuth(renderAll);
});
