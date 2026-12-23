/* ---------------------------------------------------------------------------
   Daten laden und aktuell halten.

   Start:     Was auf dem Geraet liegt, ist sofort zu sehen. Das Netz liefert danach den neuen Stand nach.
   Sync:      Garmin, Waage und Planer laufen in der Cloud (Worker -> GitHub-Workflow). Die Seite stoesst sie an und wartet.
   Rueckkehr: Kommt man in die App zurueck, wird nachgeladen. Neuer Tag -> neu zeichnen. Neue Version -> neu laden.
   --------------------------------------------------------------------------- */

const FILE_DATA = "data/training-data.enc.json", FILE_PLAN = "data/plan.enc.json", FILE_AUTH = "data/auth-config.json";
const NET_MS = 15000;                      // laenger wartet keine Anfrage, dann gilt: kein Netz
const AUTO_SYNC_MIN = 30;                  // aeltere Daten: die Seite stoesst selbst einen Sync an
const ASSET_VERSION = (() => { const m = /[?&]v=([\w.-]+)/.exec((document.currentScript && document.currentScript.src) || ""); return m ? m[1] : ""; })();

/* ---------- Ruhe-Pruefung: nie unter den Fingern neu zeichnen ---------- */

let LAST_USER_ACTION = 0;
["pointerdown", "keydown", "input", "touchstart"].forEach(ev =>
  document.addEventListener(ev, () => { LAST_USER_ACTION = Date.now(); }, { capture: true, passive: true }));
function userIsBusy(calmMs = 15000) {
  const ae = document.activeElement;
  if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return true;
  const dirty = document.getElementById("dp-dirty-bar");
  if ((dirty && !dirty.hidden) || document.getElementById("layout-edit")) return true;      // Dienstplan oder Anordnung noch nicht gespeichert
  return Date.now() - LAST_USER_ACTION < calmMs;
}
async function waitUntilIdle(calmMs = 15000, maxMs = 300000) {
  const end = Date.now() + maxMs, late = () => end + (document.querySelector(".lay-ghost") ? 10000 : 0);      // nicht mitten im Ziehen einer Karte
  while (userIsBusy(calmMs) && Date.now() < late()) await new Promise(r => setTimeout(r, Math.min(1500, calmMs)));
}

/* ---------- Dateien holen ---------- */

async function fetchJson(url, ms = NET_MS, opts = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { cache: "no-store", ...opts, signal: ctl.signal });
    if (!res.ok) throw Object.assign(new Error(`Antwort ${res.status}`), { status: res.status });
    return await res.json();
  } finally { clearTimeout(timer); }
}

/* Der neueste Stand: Unter "main" gibt raw.githubusercontent.com bis zu 5 Minuten lang die alte Datei heraus, auch mit ?cb=
   (gemessen am 23.12.2026). Deshalb nennt zuerst die GitHub-API den letzten Commit, und die Dateien kommen unter dessen Kennung:
   sofort neu, und Daten und Plan gehoeren immer zusammen. Die API erlaubt nur 60 Fragen pro Stunde und Internet-Anschluss. Darum
   teilen sich mehrere Leser eine Antwort, und die letzten 25 bleiben fuer Speichern, Sync und Logins. Danach gilt "main". */
const HEAD = { sha: "", at: 0, past: {}, files: {}, ask: null, left: 60, reset: 0, failedAt: 0 };
const HEAD_SPARE = 25;
/** Wartet gerade jemand auf ein Ergebnis? Dann immer neu fragen, sonst reicht eine Antwort, die 15 s alt ist. */
const headUrgent = () => !!SYNC_UI.running || STORE.posted.length > 0 || (typeof LOGINS_UI !== "undefined" && LOGINS_UI.busy);

/** Adresse der GitHub-API. Ohne ?cb= kommt bis zu 60 s lang dieselbe alte Antwort, und sie zaehlt trotzdem (gemessen am 23.12.2026). */
const ghApi = (path) => `https://api.github.com/repos/${GITHUB_REPO}/${path}${path.includes("?") ? "&" : "?"}cb=${Date.now()}`;

/** Kennung des letzten Commits; "" = gerade nicht zu erfahren */
function newestCommit(maxAge = headUrgent() ? 3000 : 15000) {
  const now = Date.now();
  if (HEAD.sha && Math.abs(now - HEAD.at) < maxAge) return Promise.resolve(HEAD.sha);
  if (now >= HEAD.reset) HEAD.left = 60;
  if (Math.abs(now - HEAD.failedAt) < 20000 || HEAD.left < 1 || (HEAD.left <= HEAD_SPARE && !headUrgent())) return Promise.resolve("");
  if (!HEAD.ask) HEAD.ask = askCommit().catch(() => { HEAD.failedAt = Date.now(); return ""; }).finally(() => { HEAD.ask = null; });
  return HEAD.ask;
}
async function askCommit() {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(ghApi("commits/main"), { cache: "no-store", headers: { Accept: "application/vnd.github.sha" }, signal: ctl.signal });
    const sha = res.ok ? (await res.text()).trim() : "", now = Date.now();
    const left = parseInt(res.headers.get("x-ratelimit-remaining"), 10), reset = parseInt(res.headers.get("x-ratelimit-reset"), 10) * 1000;
    if (Number.isFinite(left)) HEAD.left = left;
    if (res.status === 403 || res.status === 429) HEAD.left = 0;
    HEAD.reset = Math.min(Math.max(reset || 0, now + 60000), now + 3600000);      // die Uhr des Geraets kann falsch gehen
    if (!/^[0-9a-f]{40}$/.test(sha)) return "";
    // Gerade erst ueberholt und schon wieder da? Dann kam die Antwort von einem Server, der noch nicht so weit ist: nicht zurueckspringen.
    if (sha !== HEAD.sha && !(Math.abs(now - (HEAD.past[sha] || 0)) < 120000)) {
      if (Object.keys(HEAD.past).length > 50) HEAD.past = {};
      if (HEAD.sha) HEAD.past[HEAD.sha] = now;
      HEAD.sha = sha;
      HEAD.files = {};
    }
    HEAD.at = now;
    return HEAD.sha;
  } finally { clearTimeout(timer); }
}

/** {file, sure}. sure = so steht es gerade wirklich auf main; sonst kann die Datei bis zu 5 Minuten alt sein. */
async function fetchNewest(path, maxAge) {
  const sha = await newestCommit(maxAge);
  if (sha && sha === HEAD.sha && HEAD.files[path]) return { file: HEAD.files[path], sure: true };
  const bySha = async () => {
    const file = await fetchJson(`${RAW_BASE}/${sha}/${path}?cb=1`);
    if (file && file.iv && sha === HEAD.sha) HEAD.files[path] = file;             // nur Verschluesseltes merken, das aendert niemand
    return { file, sure: true };
  };
  const byMain = async () => ({ file: await fetchJson(`${RAW_DATA_BASE}/${path}?cb=${Date.now()}`), sure: false });
  const byApi = async () => ({ file: await fetchFileViaGithubApi(path), sure: true });
  let last;
  for (const from of sha ? [bySha, byApi, byMain] : [byMain, byApi]) {
    try { return await from(); } catch (err) {
      last = err;
      if (navigator.onLine === false || (err && err.status === 404 && from !== bySha)) break;      // kein Netz, oder die Datei gibt es nicht
    }
  }
  throw last;
}
async function fetchFreshFile(path) { return (await fetchNewest(path)).file; }
function fetchFileViaGithubApi(path) {
  return fetchJson(ghApi(`contents/${path}`), NET_MS, { headers: { Accept: "application/vnd.github.raw+json" } });
}

/** Letzter Stand vom Geraet (Zwischenspeicher des Service Workers, weiterhin verschluesselt) oder null */
async function cachedJson(path) {
  if (typeof caches === "undefined") return null;
  for (const url of [`${RAW_DATA_BASE}/${path}`, new URL(path, location.origin + location.pathname).href]) {
    try { const hit = await caches.match(url, { ignoreVary: true }); if (hit) return await hit.json(); } catch { /* weiter */ }
  }
  return null;
}

/* ---------- Trainingsdaten und Langzeitplan ---------- */

const FILE_IV = {};                        // Kennung der zuletzt uebernommenen Datei je Pfad

/** {iv, value}; value = null, wenn genau dieser Stand schon da ist */
async function readFresh(path) {
  const file = await fetchFreshFile(path);
  return { iv: file.iv, value: file.iv === FILE_IV[path] ? null : await decryptDataFile(CURRENT_DEK, file) };
}
const isOlderSync = (data) => !!(PRISTINE_DATA && PRISTINE_DATA.syncedAt && data.syncedAt && new Date(data.syncedAt) < new Date(PRISTINE_DATA.syncedAt));

let PLAN_RECHECK = false;                  // neue Daten kamen ohne neuen Plan: evtl. lieferte GitHub ihn noch alt -> einmal nachsehen
const planWanted = () => PLAN_RECHECK || !PLAN_DATA || !(PLAN_DATA.weeks || {})[isoMondayOf(isoToday())];

function adoptFresh(d, p) {
  const data = d && d.value && !isOlderSync(d.value) ? d : null;
  const overtaken = d && !data && d.iv !== FILE_IV[FILE_DATA];      // beim Warten kam schon etwas Neueres: der Plan dazu ist dann auch alt
  const plan = p && p.value && !overtaken ? p : null;
  if (data) PLAN_RECHECK = !plan;
  if (plan) { FILE_IV[FILE_PLAN] = plan.iv; PLAN_DATA = plan.value; }
  if (data) FILE_IV[FILE_DATA] = data.iv;
  return data || plan ? { data: data ? data.value : undefined } : null;
}

/** Neue Daten holen und uebernehmen. Gezeichnet wird nur, wenn sich etwas geaendert hat und gerade niemand tippt. */
async function refreshData({ calmMs = 15000 } = {}) {
  const d = await readFresh(FILE_DATA);
  if (d.value ? isOlderSync(d.value) : !planWanted()) return false;
  const p = await readFresh(FILE_PLAN).catch(() => null);
  if (!d.value && p) PLAN_RECHECK = false;
  if (!d.value && !(p && p.value)) return false;
  await waitUntilIdle(calmMs);
  const got = adoptFresh(d, p);
  if (got) renderAll(got.data);
  return !!got;
}
/** Nur den Langzeitplan neu laden */
async function reloadPlanData() {
  if (!CURRENT_DEK) return;
  const p = await readFresh(FILE_PLAN);
  if (p.value) { FILE_IV[FILE_PLAN] = p.iv; setPlanData(p.value); }
}

/* ---------- Start ---------- */

function sessionValid(session, auth) {
  if (!session || !session.dek) return false;
  if (!session.username) return true;
  const entry = (auth.users || {})[session.username];
  return !!entry && (entry.sessionVersion || 0) === (session.sessionVersion || 0);
}

/** Login-Liste. null = es gibt keine: die Seite laeuft lokal ohne Login. */
async function loadAuthConfig() {
  const own = fetchJson(FILE_AUTH).catch(err => { if (err.status === 404) return null; throw err; });
  // Haengt GitHub, reicht nach 8 s die eigene Kopie: sonst stuende hier bis zu 35 s "Lade deine Daten …".
  const raw = Promise.race([fetchFreshFile(FILE_AUTH), new Promise((_, no) => setTimeout(() => no(new Error("GitHub antwortet nicht")), 8000))]);
  raw.catch(() => { /* unten behandelt */ });
  if (await own.catch(() => true) === null && !/\.github\.io$/.test(location.hostname)) return null;      // dort waere eine fehlende Datei nur eine Stoerung
  try { return await raw; } catch (err) { const a = await own; if (!a) throw err; return a; }
}

async function bootApp() {
  const session = loadSession();
  const start = () => openWithKey(b64ToBytes(session.dek), session.role, session.username);
  if (session && session.dek) {                                   // schon angemeldet: nicht auf das Netz warten
    const known = await cachedJson(FILE_AUTH);
    if (known && sessionValid(session, known) && await sessionKeyFits(session, known)) {
      CURRENT_AUTH_CONFIG = known;
      IS_HOSTED = true;
      start();
      checkSession();                                             // inzwischen gesperrt oder abgemeldet worden?
      return;
    }
  }
  bootNote("Lade deine Daten …");
  let auth;
  try { auth = await loadAuthConfig(); } catch (err) { bootError(err, bootApp); return; }
  if (!auth) { bootLocal(); return; }
  CURRENT_AUTH_CONFIG = auth;
  IS_HOSTED = true;
  if (sessionValid(session, auth) && await sessionKeyFits(session, auth)) { start(); return; }
  if (session) { clearSession(); loginNote(); }
  bootNote("");
  showLoginOverlay(auth, openWithKey);
}

/** Ohne Login (nur auf dem eigenen Rechner): unverschluesselte Datei */
async function bootLocal() {
  IS_HOSTED = false;
  CURRENT_ROLE = "owner";
  startTab();
  try { renderAll(await fetchJson("data/training-data.json")); } catch (err) { bootError(err, bootLocal); }
}

async function openWithKey(dek, role, username) {
  // Bittet den Browser, die gespeicherte Anmeldung nicht bei Speicherknappheit/Inaktivitaet zu loeschen.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* ignore */ }
  CURRENT_ROLE = role;
  CURRENT_USERNAME = username || "";
  CURRENT_DEK = dek;
  document.body.classList.add("is-hosted");
  document.body.classList.toggle("is-viewer", role === "viewer");
  SYNC_UI.loading = true;
  startTab();
  updateSyncChip();
  const shown = await showFromDevice();
  if (!shown) bootNote("Lade deine Daten …");
  await firstLoad(shown);
}

/** Sofort anzeigen, was auf dem Geraet liegt. true = es ist etwas zu sehen. */
async function showFromDevice() {
  const own = storeLoadLocal();
  if (canEdit() && !own) return false;                            // eigene Eingaben fehlen noch: lieber kurz warten als Falsches zeigen
  try {
    const [d, p, o] = await Promise.all([cachedJson(FILE_DATA), cachedJson(FILE_PLAN), canEdit() ? null : cachedJson(STORE_FILE)]);
    if (!d) return false;
    const [data, plan, ovr] = await Promise.all([decryptDataFile(CURRENT_DEK, d), p && decryptDataFile(CURRENT_DEK, p).catch(() => null), o && decryptDataFile(CURRENT_DEK, o).catch(() => null)]);
    if (!canEdit()) CACHED_OVERRIDES = storeStrip(ovr || {});
    FILE_IV[FILE_DATA] = d.iv;
    if (plan) { PLAN_DATA = plan; FILE_IV[FILE_PLAN] = p.iv; }
    renderAll(data);
    return true;
  } catch { return false; }
}

async function firstLoad(shown) {
  SYNC_UI.loading = true;
  updateSyncChip();
  const ownP = initOverridesFromServer();                          // true = eigene Eingaben haben sich dadurch geaendert
  const planP = readFresh(FILE_PLAN).catch(() => null);            // der erste Sync mit Planer steht evtl. noch aus
  let d;
  try {
    d = await readFresh(FILE_DATA);
  } catch (err) {
    SYNC_UI.loading = false;
    if (err && err.name === "OperationError" && !await checkSession()) return;
    SYNC_UI.offline = true;
    updateSyncChip();
    if (shown) ownP.then(changed => { if (changed) renderAll(); });
    if (shown) keepFresh(); else bootError(err, () => firstLoad(false));
    return;
  }
  const [p, ownChanged] = await Promise.all([planP, ownP]);
  SYNC_UI.loading = false;
  SYNC_UI.offline = false;
  if (shown) await waitUntilIdle(1500, 20000);
  const got = adoptFresh(d, p);
  if (got || ownChanged || !shown) renderAll(got ? got.data : undefined); else updateSyncChip();
  keepFresh();
}

/* ---------- Hinweise beim Start ---------- */

function bootPanel() { return document.getElementById("tab-" + ACTIVE_TAB) || document.getElementById("tab-heute"); }
function bootNote(text) {
  const el = bootPanel();
  if (el && !APP_DATA) el.innerHTML = text ? `<div class="boot-note"><i class="spin"></i>${escapeHtml(text)}</div>` : "";
}
let BOOT_RETRY = null;
function bootError(err, retry) {
  const el = bootPanel();
  if (!el) return;
  clearTimeout(BOOT_RETRY);
  const again = () => { clearTimeout(BOOT_RETRY); window.removeEventListener("online", again); bootNote("Lade deine Daten …"); retry(); };
  el.innerHTML = `
    <div class="card boot-error"><div class="card-title-lg">Gerade keine Verbindung</div>
      <p class="card-note">Deine Daten konnten nicht geladen werden. Ich versuche es alle 15 Sekunden nochmal.</p>
      <button type="button" class="btn-big is-primary" id="boot-retry">Nochmal laden</button>
      <p class="card-note boot-detail">${escapeHtml(String((err && err.message) || err || ""))}</p></div>`;
  el.querySelector("#boot-retry").addEventListener("click", again);
  window.addEventListener("online", again);
  BOOT_RETRY = setTimeout(again, 15000);
}

/* ---------- aktuell halten ---------- */

document.addEventListener("willi:render", () => {
  if (APP_DATA.today.planMissing) toast({ key: "noplan", kind: "warn", title: "Der Plan für heute fehlt noch", text: "Er erscheint von selbst, sobald er geladen ist.", ms: 60000 });
  else closeToast("noplan");
});

const FRESH = { on: false, busy: false, at: 0, versionAt: Date.now(), hiddenAt: 0 };

/** Neuer Tag: neu zeichnen, und zwar ohne die halb getippte Notiz von gestern in das Feld von heute zu uebernehmen. */
function showNewDay() {
  fieldsDone(document.getElementById("daily-note"));
  renderAll();
}

/** Beim Zurueckkehren und alle 5 Minuten: neue Daten holen, wenn sie alt sind; notfalls selbst einen Sync anstossen. */
function keepFresh() {
  if (!FRESH.on) {
    FRESH.on = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { FRESH.hiddenAt = Date.now(); return; }
      if (RENDERED_DAY !== isoToday()) showNewDay();               // ueber Nacht liegen gelassen: sofort der richtige Tag
      checkVersion(true);
      checkFresh();
    });
    window.addEventListener("online", () => { SYNC_UI.offline = false; updateSyncChip(); checkFresh(true); });
    window.addEventListener("offline", () => { SYNC_UI.offline = true; updateSyncChip(); });
    setInterval(() => { if (!document.hidden && RENDERED_DAY !== isoToday() && !userIsBusy()) { showNewDay(); checkFresh(true); } }, 30000);
    setInterval(() => { checkFresh(); checkVersion(false); }, 5 * 60000);
  }
  FRESH.at = Date.now();
  setTimeout(() => checkFresh(), 3000);
}

async function checkFresh(force = false) {
  if (FRESH.busy || document.hidden || !CURRENT_DEK || !PRISTINE_DATA) return;
  const ageMin = () => (PRISTINE_DATA.syncedAt ? (Date.now() - new Date(PRISTINE_DATA.syncedAt).getTime()) / 60000 : Infinity);
  const oldDay = () => !PRISTINE_DATA.today || PRISTINE_DATA.today.date !== isoToday();
  const looked = Date.now() - FRESH.at;
  FRESH.busy = true;
  try {
    if (force || SYNC_UI.offline || looked > 60000) {
      if (!await checkSession()) return;
      await refreshData();
      storeRefresh();
      FRESH.at = Date.now();
      if (SYNC_UI.offline) { SYNC_UI.offline = false; updateSyncChip(); }
    }
    // GitHub startet den Zeitplan nur alle paar Stunden -> bei offener Seite stoesst sie den Sync selbst an (hoechstens alle 25 min je Geraet).
    if (CURRENT_ROLE === "owner" && !SYNC_UI.running && !PLAN_BUSY && (ageMin() >= AUTO_SYNC_MIN || oldDay())) {
      let last = 0;
      try { last = Number(localStorage.getItem("autoSyncAt") || 0); } catch { /* ignore */ }
      if (Math.abs(Date.now() - last) > 25 * 60000) {
        try { localStorage.setItem("autoSyncAt", String(Date.now())); } catch { /* ignore */ }
        runHostedSync().catch(() => { /* naechster Versuch beim naechsten Mal */ });
      }
    }
  } catch {
    SYNC_UI.offline = true;
    updateSyncChip();
  } finally { FRESH.busy = false; }
}

/* ---------- Sync in der Cloud ---------- */

/** Sync anstossen und auf frische Daten warten. true = neue Daten sind auf der Seite.
    needRev: Kennung des gespeicherten Standes, den der Planer eingerechnet haben muss (sonst waere der Plan noch der alte). */
async function runHostedSync(_onData, { needRev = null, onStarted = null, calmMs = 15000 } = {}) {
  const before = PRISTINE_DATA ? PRISTINE_DATA.syncedAt : undefined;
  const older = new Set(needRev ? [...STORE.hist, ...STORE.old] : []);
  const tooOld = (data) => !!(needRev && data.inputsRev && older.has(data.inputsRev));      // gerechnet mit dem Stand VOR der Aenderung
  SYNC_UI.running = (SYNC_UI.running || 0) + 1;
  updateSyncChip();
  try {
    const result = await fetchJson(HOSTED_SYNC_WORKER_URL, 25000, { method: "POST" });
    if (!result.ok) throw new Error(result.error || "Der Sync ließ sich nicht starten");
    if (onStarted) onStarted();
    const began = Date.now(), end = began + (needRev ? 420000 : 260000);
    for (let wait = 26000; Date.now() < end; wait = Date.now() - began < 90000 ? 7000 : 15000) {      // ein Lauf dauert 25 bis 55 s
      await new Promise(r => setTimeout(r, wait));
      try {
        const d = await readFresh(FILE_DATA);
        if (!d.value && PRISTINE_DATA && PRISTINE_DATA.syncedAt !== before && !tooOld(PRISTINE_DATA)) return true;      // checkFresh war schneller
        if (!d.value || d.value.syncedAt === before || isOlderSync(d.value) || tooOld(d.value)) continue;
        const p = await readFresh(FILE_PLAN).catch(() => null);
        await waitUntilIdle(needRev ? 1200 : calmMs);
        const got = adoptFresh(d, p);
        if (got) renderAll(got.data);
        FRESH.at = Date.now();
        return true;
      } catch { /* naechster Versuch */ }
    }
    return false;
  } finally {
    SYNC_UI.running = Math.max(0, SYNC_UI.running - 1);
    updateSyncChip();
  }
}

async function startManualSync() {
  if (!IS_HOSTED) { localSync(); return; }
  if (SYNC_UI.running) { toast({ key: "sync", title: "Läuft schon", text: "Neue Werte kommen in 1–2 Minuten." }); return; }
  toast({ key: "sync", busy: true, title: "Neue Werte werden geholt", text: "Garmin, Waage und Plan. Das dauert 1–2 Minuten, du kannst weitermachen." });
  try {
    const ok = await runHostedSync(null, { calmMs: 1500 });
    if (ok) toast({ key: "sync", kind: "ok", title: "Alles aktuell", text: PRISTINE_DATA.garminError ? "Der Plan ist neu, Garmin hat gerade keine neuen Werte geliefert." : "" });
    else toast({ key: "sync", kind: "warn", title: "Dauert länger als sonst", text: "Die neuen Werte erscheinen von selbst, sobald sie da sind." });
  } catch (err) {
    toast({ key: "sync", kind: "error", title: "Hat nicht geklappt", text: navigator.onLine === false ? "Gerade kein Netz." : String((err && err.message) || err), action: { label: "Nochmal", fn: startManualSync } });
  }
}

/** Nur auf dem eigenen Rechner ohne Login: der lokale Server holt die Daten selbst. */
async function localSync() {
  toast({ key: "sync", busy: true, title: "Synchronisiere …" });
  try {
    const result = await fetchJson("/api/sync", 240000, { method: "POST" });
    if (result.ok) renderAll(await fetchJson("data/training-data.json?_=" + Date.now()));
    toast({ key: "sync", kind: result.ok ? "ok" : "error", title: result.ok ? "Alles aktuell" : "Sync fehlgeschlagen", text: result.ok ? "" : String(result.log || "").trim().split("\n").pop() });
  } catch (err) { toast({ key: "sync", kind: "error", title: "Sync fehlgeschlagen", text: String((err && err.message) || err) }); }
}

/* ---------- neue Version der Seite ---------- */

/** Steht irgendwo etwas Angefangenes in einem Feld? Beim Neuladen waere es weg (die Tagesnotiz ist immer schon gespeichert). */
function halfTyped() {
  return [...document.querySelectorAll(".tab-panel")].some(p => [...p.querySelectorAll(FIELD_SEL)].some(el => !el.dataset.done && el.id !== "daily-note" && fieldKey(el) && fieldValue(el) !== fieldDefault(el)));
}

/** Eine lange offene App laeuft sonst tagelang mit altem Code weiter. Beim Zurueckkehren wird leise neu geladen, sonst gibt es einen Hinweis. */
async function checkVersion(returned) {
  if (!ASSET_VERSION || !IS_HOSTED || Date.now() - FRESH.versionAt < 20 * 60000) return;
  FRESH.versionAt = Date.now();
  let next = "";
  try {
    const res = await fetch(`index.html?cb=${Date.now()}`, { cache: "no-store" });
    const m = res.ok ? /js\/boot\.js\?v=([\w.-]+)/.exec(await res.text()) : null;
    next = m ? m[1] : "";
  } catch { return; }
  if (!next || next === ASSET_VERSION) return;
  let tried = "";
  try { tried = sessionStorage.getItem("willi_reload") || ""; } catch { /* ignore */ }
  const free = !storeOpen() && !userIsBusy(8000) && !halfTyped() && !document.querySelector(".sheet-wrap") && !(window.Workout && window.Workout.isOpen());
  const go = () => { try { sessionStorage.setItem("willi_reload", next); } catch { /* ignore */ } location.reload(); };
  if (returned && free && tried !== next) go();
  else toast({ key: "version", kind: "info", title: "Neue Version der Seite", ms: 60000, action: { label: "Laden", fn: go } });
}

/* ---------- Abmelden ---------- */

/** Alles Lesbare vom Geraet nehmen (im Zwischenspeicher liegen nur verschluesselte Dateien) und zum Login. */
function forgetDevice(message = "") {
  CURRENT_DEK = null;                                              // bis zum Neuladen nichts mehr senden oder ablegen
  clearTimeout(STORE.timer);
  [OVERRIDES_KEY, STORE_KEY, "basisAdminKey", "autoSyncAt", "willi_workout_v1", "willi_dp_snap"].forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
  clearSession();
  try { if (message) sessionStorage.setItem("willi_login_note", message); } catch { /* ignore */ }
  location.reload();
}

/* Anmeldung gilt nicht mehr (abgemeldet, blockiert, neuer Schluessel): zur Anmeldung, aber OHNE die Eingaben auf dem Geraet zu
   loeschen. Was noch nicht gespeichert ist, wird nach dem Anmelden gesendet; alles andere raeumt die Anmeldeseite weg (js/signup.js). */
function loginNote(message = "Bitte melde dich einmal neu an.") {
  try { sessionStorage.setItem("willi_login_note", message); } catch { /* ignore */ }
}
let SESSION_ENDED = false;
async function sessionExpired() {
  if (SESSION_ENDED) return;
  SESSION_ENDED = true;
  await waitUntilIdle(3000);                                       // nicht mitten im Tippen
  clearSession();
  CURRENT_DEK = null;                                              // mit dem alten Schluessel nichts mehr senden
  loginNote();
  location.reload();
}
/** Gilt die Anmeldung noch? Fragt immer die frische Login-Liste, nie die evtl. aeltere Kopie auf der Pages-Seite.
    Nein: zur Anmeldung. Ohne Netz: ja, weiter mit dem letzten Stand. */
async function checkSession() {
  try {
    const auth = await fetchFreshFile(FILE_AUTH), session = loadSession();
    if (sessionValid(session, auth) && await sessionKeyFits(session, auth)) { CURRENT_AUTH_CONFIG = auth; return true; }
  } catch { return true; }
  sessionExpired();
  return false;
}

async function logoutNow() {
  const open = canEdit() && storeOpen();
  if (!await confirmSheet({ title: "Abmelden?", text: `${open ? "Deine letzten Änderungen werden vorher noch gespeichert. " : ""}Zum Anmelden brauchst du wieder deinen Namen und dein Passwort.`, ok: "Abmelden" })) return;
  if (open) {
    toast({ key: "sync", busy: true, title: "Speichere noch …" });
    if (await storeFlush(60000) !== "saved") {
      closeToast("sync");
      if (!await confirmSheet({ title: "Noch nicht gespeichert", text: "Deine letzten Änderungen sind noch nicht auf dem Server (kein Netz?). Beim Abmelden gehen sie verloren.", ok: "Trotzdem abmelden", cancel: "Angemeldet bleiben", danger: true })) return;
    }
  }
  forgetDevice();
}
