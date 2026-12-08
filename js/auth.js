/* Basis · Login & Entschlüsselung für die gehostete (GitHub-Pages-)Version.
   Lokal ohne data/auth-config.json bleibt alles wie bisher, ohne Login. */

const AUTH_SESSION_KEY = "basisAuthSession_v2";
const GITHUB_REPO = "willisport/willisport.github.io";
const HOSTED_SYNC_WORKER_URL = "https://basis-sync-worker.willi-laurisch.workers.dev";
/* Datendateien direkt von GitHub (raw), nicht ueber die Pages-Seite - so
   sind Freischaltungen/Syncs sofort sichtbar, ohne auf einen kompletten
   Pages-Rebuild warten zu muessen (der kann mehrere Minuten dauern). */
const RAW_DATA_BASE = `https://raw.githubusercontent.com/${GITHUB_REPO}/main`;

let CURRENT_ROLE = "owner";
let CURRENT_USERNAME = "";
let IS_HOSTED = false;
let CURRENT_AUTH_CONFIG = null;
let CURRENT_DEK = null;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function bytesToB64(bytes) {
  let bin = "";
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function deriveAesKey(password, saltB64, iterations) {
  const enc = new TextEncoder();
  const salt = b64ToBytes(saltB64);
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
  );
}

async function tryUnwrapDek(password, entry, iterations) {
  try {
    const key = await deriveAesKey(password, entry.salt, iterations);
    const iv = b64ToBytes(entry.iv);
    const wrapped = b64ToBytes(entry.wrappedKey);
    const dekBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, wrapped);
    return new Uint8Array(dekBuf);
  } catch {
    return null;
  }
}

async function streamToBytes(stream) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gzipBytes(bytes) {
  return streamToBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip")));
}
async function gunzipBytes(bytes) {
  return streamToBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));
}

async function decryptDataFile(dekRawBytes, encFile) {
  const dekKey = await crypto.subtle.importKey("raw", dekRawBytes, "AES-GCM", false, ["decrypt"]);
  const iv = b64ToBytes(encFile.iv);
  const ct = b64ToBytes(encFile.ciphertext);
  let plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, dekKey, ct));
  // gzip-komprimierte Nutzlast (grosse Overrides) erkennt man am Magic-Header 1f 8b
  if (plain[0] === 0x1f && plain[1] === 0x8b) plain = await gunzipBytes(plain);
  return JSON.parse(new TextDecoder().decode(plain));
}

/** Overrides ueber ~20.000 Zeichen werden vor dem Verschluesseln gzip-komprimiert:
    der Speicher-Workflow nimmt die Nutzlast als workflow_dispatch-Input und der ist
    auf 65.535 Zeichen begrenzt - Dienstplan + Termine eines Jahres wuerden das sonst sprengen. */
async function encryptJson(dekRawBytes, obj) {
  const dekKey = await crypto.subtle.importKey("raw", dekRawBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const json = JSON.stringify(obj);
  let plainBytes = new TextEncoder().encode(json);
  if (json.length > 20000 && typeof CompressionStream !== "undefined") plainBytes = await gzipBytes(plainBytes);
  const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dekKey, plainBytes);
  return { iv: bytesToB64(iv), ciphertext: bytesToB64(new Uint8Array(ctBuf)) };
}

function saveSession(dekRawBytes, role, username, sessionVersion) {
  try {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      dek: bytesToB64(dekRawBytes), role, username: username || "", sessionVersion: sessionVersion || 0,
    }));
  } catch { /* ignore */ }
}
function loadSession() {
  try { return JSON.parse(localStorage.getItem(AUTH_SESSION_KEY) || "null"); }
  catch { return null; }
}
function clearSession() {
  try { localStorage.removeItem(AUTH_SESSION_KEY); } catch { /* ignore */ }
}

/* Schwache Passwoerter ablehnen: das Repo ist oeffentlich, jeder kann sich die verschluesselten Daten
   herunterladen und offline raten versuchen (kein Server, der Versuche bremsen koennte). Mindestlaenge
   10 plus Buchstaben+Zahlen und eine kleine Sperrliste bekannter Passwoerter machen Raten unpraktikabel. */
const WEAK_PASSWORDS = new Set([
  "password", "passwort", "123456", "12345678", "123456789", "1234567890",
  "qwertz", "qwerty", "qwertzui", "asdfgh", "asdfghjk", "iloveyou",
  "trainingsplan", "willkommen", "hallo1234", "sommer2026", "winter2026",
  "willi1234", "passwort1", "passwort123",
]);
function weakPasswordReason(password, username) {
  if (!password || password.length < 10) return "Passwort braucht mindestens 10 Zeichen.";
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return "Passwort braucht Buchstaben und Zahlen.";
  const low = password.toLowerCase();
  if (WEAK_PASSWORDS.has(low) || (username && low.includes(username))) return "Dieses Passwort ist zu leicht zu erraten – nimm etwas Eigenes.";
  if (/^(.)\1+$/.test(password) || /^0123456789|^1234567890|^9876543210/.test(password)) return "Dieses Passwort ist zu leicht zu erraten – nimm etwas Eigenes.";
  return "";
}

function showSignupForm(overlay) {
  const card = overlay.querySelector(".login-card");
  card.innerHTML = `
    <div class="login-title">Login erstellen</div>
    <div class="login-sub">Wird als Anfrage an den Owner geschickt. Dein Passwort verlässt nie diesen Browser im Klartext.</div>
    <input type="text" id="signup-user" class="login-input" placeholder="Benutzername (z. B. max)" autofocus />
    <input type="password" id="signup-pw" class="login-input" placeholder="Passwort (dein eigenes, merken!)" style="margin-top:10px;" />
    <button id="signup-submit" class="login-submit-btn" style="margin-top:10px;">Anfrage senden</button>
    <div class="login-error" id="signup-error"></div>
    <div class="login-sub" id="signup-back" style="margin-top:14px; cursor:pointer; text-decoration:underline;">Zurück zum Login</div>`;

  card.querySelector("#signup-back").addEventListener("click", () => showLoginOverlay(CURRENT_AUTH_CONFIG, window.__basisLoginSuccess, overlay));

  card.querySelector("#signup-submit").addEventListener("click", async () => {
    const submitBtn = card.querySelector("#signup-submit");
    const username = card.querySelector("#signup-user").value.trim().toLowerCase();
    const password = card.querySelector("#signup-pw").value;
    const errorEl = card.querySelector("#signup-error");
    errorEl.style.color = "";
    if (!/^[a-z0-9_-]{2,24}$/.test(username)) {
      errorEl.textContent = "Benutzername: 2–24 Zeichen, nur a-z, 0-9, - und _.";
      return;
    }
    const weakCheck = weakPasswordReason(password, username);
    if (weakCheck) {
      errorEl.textContent = weakCheck;
      return;
    }
    submitBtn.disabled = true;
    errorEl.textContent = "Anfrage wird gesendet…";
    try {
      const credentialSecret = await sha256Hex(`${username}:${password}`);
      const res = await fetch(HOSTED_SYNC_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request-login", username, credential: credentialSecret }),
      });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");
      errorEl.style.color = "var(--teal)";
      errorEl.textContent = "Anfrage gesendet – der Owner schaltet dich frei, kein weiterer Schritt nötig.";
    } catch (err) {
      errorEl.textContent = `Fehler: ${err.message || err}`;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function showLoginOverlay(authConfig, onSuccess, existingOverlay) {
  window.__basisLoginSuccess = onSuccess;
  const overlay = existingOverlay || document.createElement("div");
  overlay.className = "login-overlay";
  overlay.innerHTML = `
    <div class="login-card">
        <div class="login-title">Willis Dashboard</div>
      <div class="login-sub">Passwort eingeben, um dein Trainings-Dashboard zu entschlüsseln.</div>
      <input type="text" id="login-user" class="login-input" placeholder="Benutzername (nur für persönlichen Login)" />
      <input type="password" id="login-pw" class="login-input" placeholder="Passwort" style="margin-top:10px;" autofocus />
      <button id="login-submit" class="login-submit-btn" style="margin-top:10px;">Entsperren</button>
      <div class="login-error" id="login-error"></div>
      <div class="login-sub" id="login-signup-link" style="margin-top:14px; cursor:pointer; text-decoration:underline;">Noch keinen Login? Login erstellen</div>
    </div>`;
  if (!existingOverlay) document.body.appendChild(overlay);

  const userInput = overlay.querySelector("#login-user");
  const pwInput = overlay.querySelector("#login-pw");
  const btn = overlay.querySelector("#login-submit");
  const errorEl = overlay.querySelector("#login-error");

  overlay.querySelector("#login-signup-link").addEventListener("click", () => showSignupForm(overlay));

  const attempt = async () => {
    const username = userInput.value.trim().toLowerCase();
    const password = pwInput.value;
    if (!password) return;
    btn.disabled = true;
    errorEl.textContent = "";
    const iterations = authConfig.kdf.iterations;

    let dek = null, role = null, sessionVersion = 0;

    if (username) {
      const entry = (authConfig.users || {})[username];
      if (entry) {
        const credentialSecret = await sha256Hex(`${username}:${password}`);
        dek = await tryUnwrapDek(credentialSecret, entry, iterations);
        role = entry.role || "viewer";
        sessionVersion = entry.sessionVersion || 0;
      }
    } else {
      dek = await tryUnwrapDek(password, authConfig.owner, iterations);
      role = "owner";
      if (!dek) {
        dek = await tryUnwrapDek(password, authConfig.viewer, iterations);
        role = "viewer";
      }
    }

    if (!dek) {
      errorEl.textContent = "Falsches Passwort oder unbekannter Benutzername.";
      btn.disabled = false;
      pwInput.select();
      return;
    }

    saveSession(dek, role, username, sessionVersion);
    overlay.remove();
    onSuccess(dek, role, username);
  };

  btn.addEventListener("click", attempt);
  pwInput.addEventListener("keydown", (e) => { if (e.key === "Enter") attempt(); });
}

let SYNC_STATUS_ISO = null;
let SYNC_STATUS_TIMER = null;

function showSyncStatus(syncedAtIso) {
  const el = document.getElementById("sync-status");
  if (!el) return;
  if (syncedAtIso) SYNC_STATUS_ISO = syncedAtIso;
  let label = "Automatisch synchronisiert";
  let stale = false;
  if (SYNC_STATUS_ISO) {
    const d = new Date(SYNC_STATUS_ISO);
    if (!Number.isNaN(d.getTime())) {
      const time = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      const ageMin = Math.round((Date.now() - d.getTime()) / 60000);
      const ageTxt = ageMin < 1 ? "gerade eben" : ageMin < 60 ? `vor ${ageMin} min` : `vor ${Math.round(ageMin / 60)} h`;
      label = `⟳ Zuletzt synchronisiert ${time} Uhr (${ageTxt})`;
      stale = ageMin > 12 * 60;
      if (stale) label += " – veraltet, „Sync auslösen“ drücken";
    }
  }
  el.textContent = label;
  el.classList.toggle("is-stale", stale);
  el.hidden = false;
  if (!SYNC_STATUS_TIMER) SYNC_STATUS_TIMER = setInterval(() => showSyncStatus(), 60000);   // Altersangabe laufend aktuell halten
}

function setupLogoutControl() {
  const el = document.getElementById("role-chip");
  if (!el) return;
  el.hidden = false;
  const label = CURRENT_ROLE === "owner" ? "Owner" : (CURRENT_USERNAME || "Viewer");
  el.textContent = `${label} · abmelden`;
  el.addEventListener("click", () => {
    clearSession();
    location.reload();
  });
}

/* Hintergrund-Aktualisierungen duerfen die Seite nicht unter den Fingern neu zeichnen:
   solange getippt/angetippt wird (Feld hat den Fokus oder letzte Beruehrung < 15 s), wird gewartet. */
let LAST_USER_ACTION = 0;
["pointerdown", "keydown", "input", "touchstart"].forEach(ev =>
  document.addEventListener(ev, () => { LAST_USER_ACTION = Date.now(); }, { capture: true, passive: true }));
function userIsBusy() {
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return true;
  if (ae && ae.isContentEditable) return true;
  const dirty = document.getElementById("dp-dirty-bar");
  if (dirty && !dirty.hidden) return true;
  return Date.now() - LAST_USER_ACTION < 15000;
}
async function waitUntilIdle() {
  while (userIsBusy()) await new Promise(r => setTimeout(r, 2000));
}

/** Startet den Sync beim Worker und wartet, bis frische Daten da sind (auch der
    Langzeitplan). Gibt true zurueck, wenn neue Daten uebernommen wurden. */
async function runHostedSync(onData, setStatus) {
  const say = (title, text) => { if (setStatus) setStatus(title, text); };
  say("Sync wird gestartet…", "");
  const res = await fetch(HOSTED_SYNC_WORKER_URL, { method: "POST" });
  const result = await res.json();
  if (!result.ok) throw new Error(result.error || "Unbekannter Fehler");

  say("Sync gestartet", "Läuft im Hintergrund, dauert ca. 1–2 Minuten…");
  const prevSyncedAt = (typeof APP_DATA !== "undefined" && APP_DATA) ? APP_DATA.syncedAt : undefined;
  const gotFreshData = await pollForFreshSync(prevSyncedAt);
  if (!gotFreshData) {
    say("Sync läuft noch", "Dauert diesmal ungewöhnlich lang – lad die Seite in ein paar Minuten neu.");
    return false;
  }
  if (!setStatus) await waitUntilIdle();           // automatischer Sync im Hintergrund: nicht mitten ins Tippen neu zeichnen
  try { await reloadPlanData(true); } catch { /* Plan bleibt beim alten Stand */ }
  onData(gotFreshData);
  showSyncStatus(gotFreshData.syncedAt);
  say("Sync erfolgreich", "Daten sind aktuell.");
  return true;
}

function setupHostedSyncButton(onData) {
  const btn = document.getElementById("hosted-sync-btn");
  const panel = document.getElementById("sync-panel");
  if (!btn) return;
  btn.hidden = false;

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.classList.add("is-syncing");
    const setStatus = (title, text) => {
      if (!panel) return;
      panel.innerHTML = `<div class="title">${title}</div>${text ? `<div>${text}</div>` : ""}`;
      panel.hidden = false;
    };
    try {
      await runHostedSync(onData, setStatus);
    } catch (err) {
      setStatus("Fehler beim Sync", escapeHtml(String(err.message || err)));
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-syncing");
      setTimeout(() => { if (panel) panel.hidden = true; }, 12000);
    }
  });
}

/** Haelt die Seite aktuell, wenn sie lange offen oder im Hintergrund war (Handy-App):
    beim Zurueckkehren bzw. alle 5 Minuten wird nachgeladen, wenn die Daten > 15 min alt sind
    oder ein neuer Tag begonnen hat. Steht der Sync fuer den neuen Tag noch aus, wird er
    einmal pro Tag selbst angestossen. Ungespeicherte Dienstplan-Eingaben bleiben unangetastet. */
function setupAutoRefresh(onData) {
  const localIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  let lastLoad = Date.now();
  let busy = false;
  const check = async () => {
    if (busy || document.hidden || !CURRENT_DEK || typeof APP_DATA === "undefined" || !APP_DATA) return;
    const dirty = document.getElementById("dp-dirty-bar");
    if (dirty && !dirty.hidden) return;
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;   // gerade am Tippen
    const newDay = !!(APP_DATA.today && APP_DATA.today.date !== localIso());
    const ageMin = APP_DATA.syncedAt ? (Date.now() - new Date(APP_DATA.syncedAt).getTime()) / 60000 : Infinity;
    if (!newDay && ageMin < AUTO_SYNC_MIN && Date.now() - lastLoad < 15 * 60000) return;
    busy = true;
    try {
      const data = await decryptDataFile(CURRENT_DEK, await fetchFreshFile("data/training-data.enc.json"));
      lastLoad = Date.now();
      if (data.syncedAt !== APP_DATA.syncedAt) {
        await waitUntilIdle();
        try { await reloadPlanData(true); } catch { /* Plan bleibt beim alten Stand */ }
        onData(data);
        showSyncStatus(data.syncedAt);
      }
      // GitHub startet den Zeitplan nur alle paar Stunden -> ist die Seite offen und sind die Daten
      // aelter als 30 min (oder ein neuer Tag), stoesst die Seite den Sync selbst an.
      // Hoechstens alle 25 min (geraeteweit, auch ueber mehrere Tabs).
      const dataAge = data.syncedAt ? (Date.now() - new Date(data.syncedAt).getTime()) / 60000 : Infinity;
      const stale = dataAge >= AUTO_SYNC_MIN || (data.today && data.today.date !== localIso());
      if (stale && CURRENT_ROLE === "owner") {
        let last = 0;
        try { last = Number(localStorage.getItem("autoSyncAt") || 0); } catch { /* ignore */ }
        if (Date.now() - last > 25 * 60000) {
          try { localStorage.setItem("autoSyncAt", String(Date.now())); } catch { /* ignore */ }
          runHostedSync(onData, null).catch(() => { /* naechster Versuch beim naechsten Mal */ });
        }
      }
    } catch { /* offline o. ae. - beim naechsten Mal wieder */ } finally { busy = false; }
  };
  document.addEventListener("visibilitychange", check);
  setInterval(check, 5 * 60000);
  setTimeout(check, 4000);                      // auch direkt nach dem Oeffnen pruefen
}
const AUTO_SYNC_MIN = 30;

/** Frische Dateiversion holen: raw.githubusercontent mit Cache-Buster (kein Rate-Limit),
    erst danach die GitHub-API (60 Anfragen/Stunde ohne Login - deshalb nur als Reserve). */
async function fetchFreshFile(path) {
  try {
    const res = await fetch(`${RAW_DATA_BASE}/${path}?cb=${Date.now()}`, { cache: "no-store" });
    if (res.ok) return await res.json();
    if (res.status === 404) { const e = new Error("Datei fehlt (404)"); e.status = 404; throw e; }
  } catch (err) {
    if (err && err.status === 404) throw err;
  }
  return fetchFileViaGithubApi(path);
}

async function fetchFileViaGithubApi(path) {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/contents/${path}`, {
    headers: { Accept: "application/vnd.github.raw+json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub API antwortete mit ${res.status}`);
  return res.json();
}

/** Langzeitplan (data/plan.enc.json) laden. fresh=true holt ueber die GitHub-API
    (ohne den bis zu 5 Minuten alten Raw-CDN-Cache). */
async function reloadPlanData(fresh) {
  if (!CURRENT_DEK) return;
  let encFile;
  if (fresh) {
    encFile = await fetchFreshFile("data/plan.enc.json");
  } else {
    const res = await fetch(`${RAW_DATA_BASE}/data/plan.enc.json`, { cache: "no-store" });
    if (!res.ok) throw new Error("plan.enc.json fehlt noch");
    encFile = await res.json();
  }
  const plan = await decryptDataFile(CURRENT_DEK, encFile);
  if (typeof setPlanData === "function") setPlanData(plan);
}

async function pollForFreshSync(prevSyncedAt, maxWaitMs = 240000, intervalMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise(r => setTimeout(r, intervalMs));
    try {
      const encFile = await fetchFreshFile("data/training-data.enc.json");
      const data = await decryptDataFile(CURRENT_DEK, encFile);
      if (data.syncedAt && data.syncedAt !== prevSyncedAt) return data;
    } catch { /* naechster Versuch */ }
  }
  return null;
}

function setupLoginsNavItem() {
  document.querySelectorAll('[data-tab="logins"]').forEach(el => { el.hidden = CURRENT_ROLE !== "owner"; });
  document.querySelectorAll('[data-tab="dienstplan"]').forEach(el => { el.hidden = CURRENT_ROLE !== "owner"; });
  // Eingeloggte Gaeste (Rolle viewer) sehen nur Heute, Woche, Kraft und Performance
  const ownerOnly = ["ernaehrung", "coach", "verlauf", "planaenderungen"];
  ownerOnly.forEach(tab => {
    document.querySelectorAll(`[data-tab="${tab}"]`).forEach(el => { el.hidden = CURRENT_ROLE !== "owner"; });
  });
}

/**
 * Boot-Einstiegspunkt: prueft, ob eine verschluesselte gehostete Version
 * vorliegt (data/auth-config.json vorhanden). Falls nein: normales lokales
 * Verhalten wie bisher (training-data.json direkt laden, kein Login).
 * Falls ja: Login-Screen bzw. gespeicherte Session, dann training-data.enc.json
 * entschluesseln.
 */
async function bootWithAuth(onData) {
  let authConfig = null;
  try {
    const probe = await fetch("data/auth-config.json", { cache: "no-store" });
    if (probe.ok) {
      try {
        const fresh = await fetch(`${RAW_DATA_BASE}/data/auth-config.json`, { cache: "no-store" });
        authConfig = fresh.ok ? await fresh.json() : await probe.json();
      } catch {
        authConfig = await probe.json();
      }
    }
  } catch { /* kein Hosted-Modus */ }

  if (!authConfig) {
    IS_HOSTED = false;
    CURRENT_ROLE = "owner";
    fetch("data/training-data.json")
      .then(r => r.json())
      .then(data => { onData(data); setupLoginsNavItem(); })
      .catch(err => {
        document.getElementById("tab-heute").innerHTML =
          `<div class="card accent-amber"><b>Konnte Trainingsdaten nicht laden.</b><br>${err}<br><br>Läuft die Seite über einen lokalen Server (nicht direkt als Datei geöffnet)?</div>`;
      });
    return;
  }

  IS_HOSTED = true;
  CURRENT_AUTH_CONFIG = authConfig;
  document.body.classList.add("is-hosted");

  const loadEncryptedAndRender = async (dekRawBytes, role, username) => {
    // Bittet den Browser, die gespeicherte Anmeldung nicht bei Speicherknappheit/Inaktivitaet zu loeschen.
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* ignore */ }
    CURRENT_ROLE = role;
    CURRENT_USERNAME = username || "";
    CURRENT_DEK = dekRawBytes;
    document.body.classList.toggle("is-viewer", role === "viewer");
    try {
      // Alles gleichzeitig holen (Trainingsdaten, Overrides, Langzeitplan) statt nacheinander: der Start wartet nur auf die langsamste Datei.
      const dataFileP = fetch(`${RAW_DATA_BASE}/data/training-data.enc.json`, { cache: "no-store" }).then(r => r.json());
      const overridesP = initOverridesFromServer();
      const planP = fetch(`${RAW_DATA_BASE}/data/plan.enc.json`, { cache: "no-store" })
        .then(r => { if (!r.ok) throw new Error("plan.enc.json fehlt noch"); return r.json(); })
        .then(f => decryptDataFile(dekRawBytes, f))
        .catch(() => null);                   // erster Sync mit Planer steht evtl. noch aus
      const data = await decryptDataFile(dekRawBytes, await dataFileP);
      await overridesP;
      onData(data);
      setupLogoutControl();
      setupHostedSyncButton(onData);
      setupAutoRefresh(onData);
      setupLoginsNavItem();
      showSyncStatus(data.syncedAt);
      planP.then(plan => { if (plan && typeof setPlanData === "function") setPlanData(plan); });
    } catch (err) {
      document.getElementById("tab-heute").innerHTML =
        `<div class="card accent-amber"><b>Konnte Daten nicht entschlüsseln.</b><br>${err}</div>`;
    }
  };

  const session = loadSession();
  if (session && session.dek) {
    if (session.username) {
      const entry = (authConfig.users || {})[session.username];
      const stillValid = entry && (entry.sessionVersion || 0) === (session.sessionVersion || 0);
      if (!stillValid) clearSession();
    }
  }
  const validSession = loadSession();
  if (validSession && validSession.dek) {
    await loadEncryptedAndRender(b64ToBytes(validSession.dek), validSession.role, validSession.username);
    return;
  }

  showLoginOverlay(authConfig, loadEncryptedAndRender);
}
