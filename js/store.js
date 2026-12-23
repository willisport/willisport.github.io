/* ---------------------------------------------------------------------------
   Sicheres Speichern aller eigenen Eingaben ("Overrides": Haken, Notizen, Plan-Eingaben ...).

   Jede Aenderung wird SOFORT auf dem Geraet abgelegt und dann im Hintergrund auf den Server gebracht.
   Der Weg zum Server dauert (Worker -> GitHub-Workflow -> Commit) meist 15-25 Sekunden. Damit in dieser Zeit,
   ohne Netz oder beim Schliessen der App nichts verloren geht, gilt:

   1. "local" (CACHED_OVERRIDES) ist der Stand auf der Seite, "base" der zuletzt gesehene Serverstand.
      Was sich unterscheidet, ist noch nicht gespeichert - auch nach einem Neustart der App.
   2. Eine Aenderung gilt erst als gespeichert, wenn sie auf dem Server WIEDERGELESEN wurde.
   3. Jeder gesendete Stand traegt seine Vorgeschichte (__rev.hist = Kennungen der Staende, auf denen er aufbaut).
      Der Workflow (sync/save_overrides.py) uebernimmt nur Staende, die auf dem aktuellen aufbauen. Kommt etwas
      dazwischen (anderes Geraet, Aenderung von aussen), wird zusammengefuehrt (js/merge.js) und neu gesendet.
   --------------------------------------------------------------------------- */

const OVERRIDES_KEY = "basisOverrides_v2";
const STORE_KEY = "willi_store_v1";
const STORE_FILE = "data/overrides.enc.json";
const STORE_RESEND_MS = 150000;        // so lange warten, bis ein gesendeter, aber nie angekommener Stand nochmal gesendet wird
const storePatience = () => (STORE.sure ? STORE_RESEND_MS : 330000);      // die Antwort kann 5 Minuten alt sein: so lange nicht doppelt senden
const STORE_HIST_MAX = 48;
// So viele gesendete Staende merkt sich die Seite. Bei schnellem Antippen sind viele zugleich unterwegs. Kommt einer an, den sie nicht mehr
// kennt, taucht wieder auf, was danach zurueckgenommen wurde. Jeder ist eine volle Kopie (etwa 40 KB, localStorage fasst 5 MB).
const STORE_POSTED_MAX = 20;
const STORE_SEND_MS = 30000;           // haengt das Absenden laenger, gilt es als gescheitert
const STORE_SETTLE_MS = 120000;        // so lange nach einem neueren Stand ist ein aelterer nur eine verspaetete Antwort (storeReadServer)

let CACHED_OVERRIDES = null;
let PLAN_LOCAL_CHANGE_AT = 0;          // letzte Aenderung der Plan-Eingaben (__plan) auf DIESER Seite

const STORE = {
  iv: null, base: null, hist: [], at: 0,      // zuletzt gesehener Serverstand (iv = Kennung der Datei, at = seit wann er hier bekannt ist)
  old: [],                             // Kennungen frueher gesehener Serverstaende (nur um veraltete Antworten zu erkennen)
  posted: [],                          // gesendet, aber noch nicht wiedergelesen: [{iv, id, onIv, at, snap}] (neueste zuletzt)
  needPlan: false,                     // Plan-Eingaben geaendert: nach dem Speichern muss der Planer neu rechnen
  state: "saved",                      // saved | pending | saving | offline | error
  error: "",
  timer: null, running: false, again: false, fails: 0, sends: 0, waiters: [], sure: true,
};

function storeHosted() {
  return typeof IS_HOSTED !== "undefined" && IS_HOSTED && typeof CURRENT_DEK !== "undefined" && !!CURRENT_DEK;
}
function storeStrip(o) {
  if (!o || typeof o !== "object") return {};
  if (!("__rev" in o)) return o;
  const { __rev, ...rest } = o;
  return rest;
}

/* ---------- lesen / aendern (von ueberall benutzt) ---------- */

function loadOverrides() {
  if (!CACHED_OVERRIDES) {
    try { CACHED_OVERRIDES = JSON.parse(localStorage.getItem(OVERRIDES_KEY) || "{}") || {}; } catch { CACHED_OVERRIDES = {}; }
  }
  return CACHED_OVERRIDES;
}

/** Aenderung uebernehmen: sofort aufs Geraet, kurz danach (gesammelt) zum Server. */
function saveOverrides(o) {
  // Eine noch offene Seite mit altem Stand kann einen Tag ohne "units" nicht abhaken.
  Object.keys(o).forEach(k => { if (/^\d{4}-/.test(k) && fxIsObj(o[k]) && !o[k].units) o[k].units = {}; });
  CACHED_OVERRIDES = o;
  storeTakeTab();
  storePersistLocal();
  if (!storeHosted() || !canEdit()) return;
  STORE.fails = 0;
  STORE.sends = 0;
  storeSetState("pending");
  storeKick(1200);
}

/* Eingaben (OVERRIDES_KEY) und Serverstand dazu (STORE_KEY) gehoeren zusammen: nur beide aus demselben Moment zeigen beim
   naechsten Start richtig, was noch nicht gespeichert ist. TAB_SEEN = was dieser Tab dort zuletzt gelesen oder geschrieben hat. */
const TAB_SEEN = { local: null, meta: null, failed: false };
const STORE_MARK = "\n";                 // Ende des abgelegten Textes. Fehlt es, hat ein noch offener Tab der alten Seite geschrieben.
function storeRaw(key) { try { return localStorage.getItem(key); } catch { return null; } }

function storePersistLocal() {
  const raw = JSON.stringify(CACHED_OVERRIDES || {}) + STORE_MARK;
  try { localStorage.setItem(OVERRIDES_KEY, raw); } catch { TAB_SEEN.failed = true; return false; }
  TAB_SEEN.local = raw;
  TAB_SEEN.failed = false;
  return true;
}
function storePersistMeta() {
  if (TAB_SEEN.failed && !storePersistLocal()) return;     // Speicher voll: lieber das alte Paar behalten als zwei Staende mischen
  const meta = { v: 1, iv: STORE.iv, base: STORE.base, hist: STORE.hist, old: STORE.old, at: STORE.at, needPlan: STORE.needPlan };
  for (const n of [STORE_POSTED_MAX, 6, 1]) {              // wird der Platz knapp, nur die neuesten gesendeten Staende
    const raw = JSON.stringify({ ...meta, posted: STORE.posted.slice(-n) });
    try { localStorage.setItem(STORE_KEY, raw); TAB_SEEN.meta = raw; return; } catch { try { localStorage.removeItem(STORE_KEY); } catch { /* gesperrt */ } }
  }
  TAB_SEEN.meta = null;                                    // passt nicht: beim naechsten Start gilt der Serverstand
}

/** Hat ein zweiter Tab dieses Geraets inzwischen etwas abgelegt? Dann erst uebernehmen (samt seinem Serverstand), sonst wuerde
    dieser Tab es mit seinem aelteren Stand ueberschreiben. true = auf der Seite hat sich etwas geaendert. */
function storeTakeTab() {
  if (!STORE.base || !storeHosted() || !canEdit()) return false;
  const rawLocal = storeRaw(OVERRIDES_KEY), rawMeta = storeRaw(STORE_KEY);
  if (!rawLocal || !rawMeta || (rawLocal === TAB_SEEN.local && rawMeta === TAB_SEEN.meta)) return false;
  if (!rawLocal.endsWith(STORE_MARK)) { storePersistLocal(); return false; }      // alte Seite: ihr Stand kann Tage alt sein. Ihre Aenderung kommt ueber den Server.
  try {
    const other = storeStrip(JSON.parse(rawLocal)), meta = JSON.parse(rawMeta), mine = storeStrip(loadOverrides());
    if (!meta || meta.v !== 1 || !meta.base) return false;
    const merged = fxMerge3(TAB_SEEN.local ? storeStrip(JSON.parse(TAB_SEEN.local)) : STORE.base, mine, other) || {};
    TAB_SEEN.local = rawLocal;
    TAB_SEEN.meta = rawMeta;
    storeUseMeta(meta);
    if (fxDeepEqual(merged, mine)) return false;
    CACHED_OVERRIDES = merged;
    return true;
  } catch { return false; }
}
function storeUseMeta(meta) {
  STORE.iv = meta.iv || null;
  STORE.base = meta.base;
  STORE.hist = Array.isArray(meta.hist) ? meta.hist : [];
  STORE.old = Array.isArray(meta.old) ? meta.old : [];
  STORE.at = meta.at || 0;
  STORE.posted = Array.isArray(meta.posted) ? meta.posted.filter(p => p && p.iv && p.snap) : [];
  STORE.needPlan = !!meta.needPlan;
}

function storeDirty() {
  if (!STORE.base) return false;
  return !fxDeepEqual(storeStrip(CACHED_OVERRIDES), STORE.base);
}
/** Noch nicht fertig: Ungespeichertes ODER ein abweichender Stand, der noch unterwegs ist. (Haken gesetzt, gesendet, zurueckgenommen:
    der gesendete Stand kommt noch auf dem Server an, also muss das Zuruecknehmen hinterher.) */
function storeOpen() {
  return storeDirty() || (!!STORE.base && STORE.posted.some(p => !fxDeepEqual(p.snap, STORE.base)));
}

/* ---------- Status (Anzeige oben in der Leiste) ---------- */

function storeSetState(state, error = "") {
  const changed = STORE.state !== state || STORE.error !== error;
  STORE.state = state;
  STORE.error = error;
  document.documentElement.dataset.save = state;
  if (changed) document.dispatchEvent(new CustomEvent("willi:store", { detail: storeStatus() }));
}
function storeStatus() {
  const text = {
    saved: "Alles gespeichert", pending: "Wird gespeichert …", saving: "Wird gespeichert …",
    offline: "Kein Netz – auf dem Gerät gesichert, wird nachgeholt",
    error: "Noch nicht auf dem Server – wird automatisch weiter versucht",
  }[STORE.state] || "";
  return { state: STORE.state, text, error: STORE.error };
}

/* ---------- Serverstand uebernehmen und zusammenfuehren ---------- */

/** Serverdatei (file = {iv, ciphertext}, S = Inhalt) einarbeiten. authoritative = sicher der neueste Stand (fetchNewest: sure).
    Rueckgabe: "same" | "stale" (sicher aelter) | "unsure" (baut nicht auf dem bekannten Stand auf) | "merged"; meldet ueber STORE.changedUi, ob sich der Stand auf der Seite geaendert hat. */
function storeAdopt(file, S, authoritative) {
  if (storeTakeTab()) STORE.changedUi = true;
  const rev = (S && S.__rev) || {};
  const hist = Array.isArray(rev.hist) ? rev.hist : [];
  if (file.iv === STORE.iv) return "same";
  if (!authoritative && STORE.iv && !hist.includes(STORE.iv)) {
    // indexOf > 0: die Kennung steckt schon in der Vorgeschichte (die iv fehlt dort, wenn dazwischen ein Werkzeug geschrieben hat)
    return STORE.hist.includes(file.iv) || STORE.old.includes(file.iv) || STORE.hist.indexOf(rev.id) > 0 ? "stale" : "unsure";
  }
  const server = fxClone(storeStrip(S));
  const local = storeStrip(loadOverrides());
  // Enthaelt der Serverstand schon etwas von mir Gesendetes? Dann ist genau dieser Schnappschuss der gemeinsame Ausgangspunkt.
  let hit = -1;
  STORE.posted.forEach((p, i) => { if (p.iv === file.iv || hist.includes(p.iv) || (p.id && (p.id === rev.id || hist.includes(p.id)))) hit = i; });
  // Von aussen geschriebene Dateien nennen ihre Vorgeschichte nicht: dann zaehlt, welcher Stand mit allen Aenderungen schon drinsteht.
  if (hit < 0 && STORE.base) {
    let most = 1;
    STORE.posted.forEach((p, i) => {
      const n = p.onIv === STORE.iv ? fxDiffCount(STORE.base, p.snap) : 0;
      if (n >= most && fxDeepEqual(fxMerge3(STORE.base, p.snap, server), server)) { hit = i; most = n; }
    });
  }
  const common = hit >= 0 ? STORE.posted[hit].snap : STORE.base;
  const merged = common ? fxMerge3(common, local, server) : server;
  // Die alte Seite schreibt beim ersten Haken eines Tages note:"" und loescht damit eine Notiz, die sie nicht kennt (die neue laesst das Feld weg).
  Object.keys(common || {}).forEach(k => { if (/^\d{4}-/.test(k) && local[k] && local[k].note && merged[k] && merged[k].note === "") merged[k].note = local[k].note; });
  if (hit >= 0) STORE.posted = STORE.posted.slice(hit + 1);
  if (STORE.iv) STORE.old = [STORE.iv, ...STORE.old.filter(iv => iv !== STORE.iv && iv !== file.iv)].slice(0, STORE_HIST_MAX);
  STORE.iv = file.iv;
  STORE.at = Date.now();
  STORE.hist = [rev.id, ...hist].filter(Boolean).slice(0, STORE_HIST_MAX);      // rev.id: ein Werkzeug kann die Datei mit neuer iv, aber altem __rev geschrieben haben
  STORE.base = server;
  if (!fxDeepEqual(merged, local)) {
    CACHED_OVERRIDES = merged;
    STORE.changedUi = true;
  }
  storePersistLocal();
  storePersistMeta();
  return "merged";
}

async function storeReadServer() {
  // Kommt die Seite waehrend des Lesens selbst weiter (zweiter Tab; Start und erstes Speichern gleichzeitig), kann die Antwort schon
  // ueberholt sein: dann gilt sie nicht als sicher neuester Stand.
  const before = STORE.iv, passed = (f) => STORE.hist.includes(f.iv) || STORE.old.includes(f.iv);
  const adopt = (f, data) => { if (storeTakeTab()) STORE.changedUi = true; return storeAdopt(f, data, STORE.iv === before); };
  const { file, sure } = await fetchNewest(STORE_FILE, 0);      // 0 = immer neu fragen: mit einer nur 15 s alten Antwort gingen bei zwei Tabs selten Eingaben verloren
  const S = await decryptDataFile(CURRENT_DEK, file);
  STORE.sure = sure;
  const res = storeAdopt(file, S, false);
  if (res !== "stale" && res !== "unsure") return res;    // sonst: alter Zwischenspeicher oder von aussen geschrieben/wiederhergestellt? Eine zweite Quelle fragen.
  let f2, S2;
  try {
    f2 = await fetchFileViaGithubApi(STORE_FILE);
    S2 = await decryptDataFile(CURRENT_DEK, f2);
  } catch (err) {
    if (res === "stale") return res;                      // nur eine alte Kopie: nichts Neues zu erfahren
    if (STORE.posted.length && !sure) throw err;          // Unbekanntes mitten im Speichern: nicht raten, gleich nochmal versuchen
    return adopt(file, S);                                // sonst gilt Unbekanntes als neu
  }
  STORE.sure = true;
  // Von Hand zurueckgesetzt wurde die Datei nur, wenn beide Quellen denselben aelteren Stand nennen und der neuere nicht erst seit eben bekannt ist.
  if (passed(f2) && (f2.iv !== file.iv || Math.abs(Date.now() - STORE.at) < STORE_SETTLE_MS)) return res === "unsure" ? adopt(file, S) : res;
  return adopt(f2, S2);
}

/** Hat sich durch Aenderungen von aussen etwas auf der Seite geaendert: neu zeichnen, sobald nicht gerade getippt wird. */
async function storeRefreshUi() {
  if (!STORE.changedUi) return;
  STORE.changedUi = false;
  if (typeof waitUntilIdle === "function") await waitUntilIdle();
  try { if (typeof PRISTINE_DATA !== "undefined" && PRISTINE_DATA) renderAll(); } catch (e) { console.error(e); }
}

/* ---------- senden + bestaetigen ---------- */

async function storeSend({ keepalive = false } = {}) {
  const snap = fxClone(storeStrip(loadOverrides()));
  const on = [...STORE.posted.map(p => p.iv).reverse(), STORE.iv].filter(Boolean);      // nur diese Staende darf er ersetzen (nicht: eine wiederhergestellte aeltere Datei)
  const hist = [...on, ...STORE.hist].slice(0, STORE_HIST_MAX);
  const id = bytesToB64(crypto.getRandomValues(new Uint8Array(9)));
  const encrypted = await encryptJson(CURRENT_DEK, { ...snap, __rev: { v: 1, id, at: new Date().toISOString(), hist, on } });
  // Schon vor dem Absenden merken: kommt die Antwort nicht mehr an (App geschlossen), wird der Stand trotzdem wiedererkannt.
  const entry = { iv: encrypted.iv, id, onIv: STORE.iv, at: Date.now(), snap };
  STORE.posted = [...STORE.posted, entry].slice(-STORE_POSTED_MAX);
  STORE.sends++;
  storePersistMeta();
  const mark = (failed) => {
    if (storeTakeTab()) STORE.changedUi = true;           // ein zweiter Tab kann inzwischen weiter sein: seinen Stand nicht mit diesem ueberschreiben
    STORE.posted = failed ? STORE.posted.map(p => (p.iv === entry.iv ? { ...p, failed } : p)) : STORE.posted.filter(p => p.iv !== entry.iv);
    storePersistMeta();
  };
  let res;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), STORE_SEND_MS);
  try {
    res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save-overrides", payload: encrypted }),
      signal: ctl.signal,
      ...(keepalive ? { keepalive: true } : {}),
    });
  } catch (err) {
    mark(true);                                           // vermutlich nie angekommen -> beim naechsten Versuch gleich neu senden
    throw err;
  } finally { clearTimeout(timer); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.ok === false) {
    mark(res.status >= 500);                              // bei einem Serverfehler kann er trotzdem noch ankommen
    throw Object.assign(new Error(out.error || `Speichern fehlgeschlagen (${res.status})`), { server: true });
  }
}

function storeKick(delay) {
  clearTimeout(STORE.timer);
  STORE.timer = setTimeout(storeRun, Math.max(0, delay));
}

function storeResolve(value) {
  const list = STORE.waiters;
  STORE.waiters = [];
  list.forEach(w => { clearTimeout(w.t); w.resolve(value); });
}

async function storeRun() {
  if (!storeHosted() || !canEdit()) return;
  if (STORE.running) { STORE.again = true; return; }
  clearTimeout(STORE.timer);
  STORE.running = true;
  let next = null;
  try {
    await storeReadServer();
    if (!storeOpen()) {
      STORE.fails = 0;
      STORE.sends = 0;
      if (STORE.posted.length) { STORE.posted = []; storePersistMeta(); }
      storeSetState("saved");
      storeResolve("saved");
    } else {
      const last = STORE.posted[STORE.posted.length - 1];
      const age = last ? Math.abs(Date.now() - last.at) : Infinity;   // abs: die Uhr des Geraets kann verstellt worden sein
      const sameAsLast = !!last && fxDeepEqual(last.snap, storeStrip(CACHED_OVERRIDES));
      const overtaken = !!last && last.onIv !== STORE.iv;            // inzwischen hat jemand anderes gespeichert -> mein Stand wird abgelehnt
      if (!sameAsLast || overtaken || last.failed || age > storePatience()) {
        storeSetState("saving");
        await storeSend();
        next = 16000;                                                // der Lauf braucht etwa 15 s
      } else {
        next = age < 60000 ? 6000 : 15000;                           // gesendet, auf die Bestaetigung warten
      }
      STORE.fails = 0;
      if (STORE.sends > 4) { storeSetState("error"); next = 60000; storeResolve("error"); }
    }
  } catch (err) {
    if (err && err.name === "OperationError" && typeof checkSession === "function") checkSession();
    STORE.fails++;
    const offline = !err || !err.server;
    storeSetState(offline ? "offline" : "error", String((err && err.message) || err || ""));
    next = Math.min(300000, 15000 * 2 ** Math.min(4, STORE.fails - 1));
    if (STORE.fails >= 2 || (typeof navigator !== "undefined" && navigator.onLine === false)) storeResolve(offline ? "offline" : "error");
  } finally {
    STORE.running = false;
  }
  storeRefreshUi();
  if (STORE.again) { STORE.again = false; storeKick(300); } else if (next != null) storeKick(next);
}

/** Wartet, bis alle Aenderungen auf dem Server angekommen sind: "saved" | "offline" | "error" | "timeout" | "local". */
function storeFlush(maxMs = 200000) {
  if (!storeHosted() || !canEdit()) return Promise.resolve("local");
  return new Promise(resolve => {
    const w = { resolve };
    w.t = setTimeout(() => { STORE.waiters = STORE.waiters.filter(x => x !== w); resolve("timeout"); }, maxMs);
    STORE.waiters.push(w);
    storeKick(0);
  });
}

/* ---------- Start ---------- */

/** Eigene Eingaben vom Geraet lesen (sofort, ohne Netz). true = es gibt einen verlaesslichen Stand. */
function storeLoadLocal() {
  let meta = null;
  try { meta = JSON.parse(localStorage.getItem(STORE_KEY) || "null"); } catch { /* unlesbar -> wie neu */ }
  CACHED_OVERRIDES = null;
  loadOverrides();
  TAB_SEEN.local = storeRaw(OVERRIDES_KEY);
  TAB_SEEN.meta = storeRaw(STORE_KEY);
  STORE.usable = !!(canEdit() && meta && meta.v === 1 && meta.base && typeof meta.base === "object");
  if (STORE.usable) {
    storeUseMeta(meta);
    if (TAB_SEEN.local && !TAB_SEEN.local.endsWith(STORE_MARK)) {      // zuletzt hat ein Tab der alten Seite geschrieben: es gilt der eigene letzte Stand
      CACHED_OVERRIDES = fxClone(STORE.posted.length ? STORE.posted[STORE.posted.length - 1].snap : STORE.base);
      storePersistLocal();
    }
    if (storeOpen()) storeSetState("pending");            // vom letzten Mal noch etwas unterwegs: nicht "gespeichert" behaupten
  }
  return STORE.usable;
}

/** Umstieg von der alten Seite: Sie konnte Haken, Notiz und Befinden ohne Netz nur auf dem Geraet ablegen. Fehlt davon etwas aus den
    letzten drei Tagen auf dem Server, kommt es dazu. Nur solange dort noch der alte Stand liegt - danach kann es absichtlich weg sein. */
function storeRescueOld(old, server) {
  const from = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), fill = (a, b) => ({ ...b, ...a });      // was auf dem Server steht, gilt
  Object.keys(old).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && k >= from && fxIsObj(old[k])).forEach(k => {
    const s = server[k] || {}, units = fill(s.units, old[k].units), note = s.note || old[k].note || "";
    if (Object.keys(units).length || note) server[k] = { ...s, units, note };
  });
  Object.keys(old.checkins || {}).filter(k => k >= from).forEach(k => { server.checkins = { ...server.checkins, [k]: fill((server.checkins || {})[k], old.checkins[k]) }; });
}

/** Serverstand dazuholen. true = dadurch hat sich auf der Seite etwas geaendert. */
async function initOverridesFromServer() {
  if (!storeHosted()) return false;
  if (STORE.usable === undefined) storeLoadLocal();
  const usable = STORE.usable, before = fxClone(storeStrip(loadOverrides()));
  try {
    if (!usable) {                                        // erster Start mit dem neuen Speichern bzw. Gast: es gilt der Serverstand
      const file = await fetchFreshFile(STORE_FILE);
      const S = await decryptDataFile(CURRENT_DEK, file);
      STORE.iv = file.iv;
      STORE.at = Date.now();
      STORE.hist = [(S.__rev || {}).id, ...((S.__rev || {}).hist || [])].filter(Boolean).slice(0, STORE_HIST_MAX);
      STORE.base = fxClone(storeStrip(S));
      STORE.posted = [];
      CACHED_OVERRIDES = fxClone(storeStrip(S));
      if (canEdit() && !S.__rev) storeRescueOld(before, CACHED_OVERRIDES);
      if (canEdit()) { storePersistLocal(); storePersistMeta(); }
    } else {
      await storeReadServer();
      STORE.changedUi = false;                            // gezeichnet wird vom Aufrufer
    }
    STORE.usable = canEdit();
  } catch (err) {
    if (!usable) {
      if (err && err.status === 404) STORE.base = {};      // noch nie etwas gespeichert
      else if (canEdit()) { STORE.base = fxClone(before); STORE.iv = null; }   // ohne Netz: nur ab jetzt Geaendertes gilt als neu
      if (canEdit()) storePersistMeta();
    }
  }
  if (canEdit()) {
    if (storeOpen()) { storeSetState("pending"); storeKick(2500); }
    else {
      storeSetState("saved");
      if (STORE.needPlan) setTimeout(storeCatchUpPlan, 8000);
    }
  }
  return !fxDeepEqual(before, storeStrip(loadOverrides()));
}

/** Plan-Eingaben wurden gespeichert, aber die App war zu, bevor der Planer neu rechnen konnte: jetzt nachholen. */
async function storeCatchUpPlan() {
  if (!STORE.needPlan || typeof PLAN_BUSY === "undefined" || PLAN_BUSY) return;
  if (typeof queuePlanSync === "function") queuePlanSync("Letzte Änderung wird nachgeholt");
}

document.addEventListener("willi:store", () => { if (STORE.state === "saved" && STORE.needPlan) setTimeout(storeCatchUpPlan, 1500); });

/** Plan-Eingaben von aussen (oder von einem anderen Geraet) auch auf einer lange offenen Seite uebernehmen. */
async function storeRefresh() {
  if (!storeHosted() || STORE.running) return;
  if (canEdit()) { storeKick(0); return; }
  try {
    const file = await fetchFreshFile(STORE_FILE);
    if (file.iv === STORE.iv) return;
    CACHED_OVERRIDES = storeStrip(await decryptDataFile(CURRENT_DEK, file));
    STORE.iv = file.iv;
    STORE.changedUi = true;
    storeRefreshUi();
  } catch { /* naechstes Mal */ }
}

/* App wird weggelegt: Noch nicht Gesendetes sofort abschicken. Ohne vorher zu lesen - baut der Stand nicht auf dem aktuellen auf,
   lehnt der Workflow ihn ab, und er wird beim naechsten Oeffnen zusammengefuehrt. */
function storeSendOnHide() {
  if (!storeHosted() || !canEdit() || !STORE.iv) return;
  if (storeTakeTab()) STORE.changedUi = true;
  if (!storeOpen()) return;
  const last = STORE.posted[STORE.posted.length - 1];
  if (last && !last.failed && fxDeepEqual(last.snap, storeStrip(CACHED_OVERRIDES)) && Math.abs(Date.now() - last.at) < storePatience()) return;
  storeSend({ keepalive: true }).catch(() => { /* steht auf dem Geraet, wird nachgeholt */ });
}
document.addEventListener("visibilitychange", () => {
  if (!storeHosted() || !canEdit()) return;
  if (document.hidden) { storeSendOnHide(); return; }
  if (storeTakeTab()) { STORE.changedUi = true; storeRefreshUi(); }
  if (storeOpen() || STORE.posted.length) storeKick(300);
});
window.addEventListener("pagehide", storeSendOnHide);
window.addEventListener("online", () => { if (storeHosted() && storeOpen()) { STORE.fails = 0; storeKick(500); } });

/* Zweiter Tab auf demselben Geraet hat etwas geaendert: uebernehmen, statt es spaeter mit dem eigenen Stand zu ueberschreiben. */
window.addEventListener("storage", (e) => {
  if ((e.key !== OVERRIDES_KEY && e.key !== STORE_KEY) || !e.newValue || !storeTakeTab()) return;
  STORE.changedUi = true;
  storeKick(4000);
  storeRefreshUi();
});
