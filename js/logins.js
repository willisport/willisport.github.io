/* ---------------------------------------------------------------------------
   Tab Logins (nur Besitzer): Anfragen freischalten, Logins abmelden oder blockieren, neuen Schluessel vorbereiten.

   Freischalten, Abmelden und Blockieren laufen ueber den Worker (mit Freischalt-Code) in einem GitHub-Workflow.
   Erledigt ist etwas erst, wenn es in data/auth-config.json wiedergelesen wurde.
   Rechnen und Eingabefelder kommen aus js/signup.js.
   --------------------------------------------------------------------------- */

const ADMIN_KEY_STORAGE = "basisAdminKey";
function getAdminKey() {
  try { return localStorage.getItem(ADMIN_KEY_STORAGE) || ""; } catch { return ""; }
}
function setAdminKey(key) {
  try { if (key.trim()) localStorage.setItem(ADMIN_KEY_STORAGE, key.trim()); else localStorage.removeItem(ADMIN_KEY_STORAGE); } catch { /* ignore */ }
}

const LOGINS_UI = {
  requests: null,                          // { items: [...] } | { error }
  codes: new Map(),                        // "name|schluessel" -> Vergleichs-Code
  msg: {},                                 // Meldung je Karte: { text, kind }
  busy: false,                             // es laeuft gerade eine Aktion
  editAdmin: false, editKey: false,        // Eingabe trotz vorhandenem Wert offen
  ownerCode: "",                           // nur aus dem gerade eingetippten Passwort gerechnet, nie aus gespeicherten Daten
};

/* ---------- Anfragen lesen ---------- */

async function fetchLoginRequests() {
  try {
    const res = await fetch(ghApi("issues?labels=login-request&state=open&per_page=20"), {
      headers: { Accept: "application/vnd.github+json" }, cache: "no-store",
    });
    if (!res.ok) throw new Error(`GitHub antwortete mit ${res.status}`);
    return { items: (await res.json()).filter(i => !i.pull_request) };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
}

/** Name und oeffentlicher Schluessel aus dem Text der Anfrage, sonst null. Genau dieselben Regeln wie
    parse_request in sync/approve_login_from_issue.py: freigeschaltet wird, was hier zu sehen ist. */
function parseLoginRequest(body) {
  const text = String(body || ""), ws = "[ \\t\\r\\n\\f\\v]";
  const names = new Set([...text.matchAll(new RegExp(`Benutzername:${ws}*([^ \\t\\r\\n\\f\\v]+)`, "gi"))].map(m => m[1].toLowerCase()));
  const keys = new Set((text.match(/[0-9A-Za-z]+/g) || []).filter(w => /^[0-9a-fA-F]{64}$/.test(w)).map(w => w.toLowerCase()));
  if (names.size !== 1 || keys.size !== 1) return null;
  const [name] = names, [pub] = keys;
  if (!LOGIN_V2.name.test(name) || !new RegExp(`Credential[^:]*:${ws}*${pub}`, "i").test(text)) return null;
  return { name, pub };
}

function loginUser(name) {
  const users = (CURRENT_AUTH_CONFIG && CURRENT_AUTH_CONFIG.users) || {};
  return Object.prototype.hasOwnProperty.call(users, name) ? users[name] : null;
}

/** "bad" unbrauchbar | "locked" Name gesperrt | "done" schon frei | "taken" Name gibt es schon | "new" */
function loginRequestState(req) {
  if (!req) return "bad";
  const entry = loginUser(req.name);
  if (LOGIN_V2.reserved.includes(req.name) || (entry && entry.role === "owner")) return "locked";
  if (!entry) return "new";
  return entry.v === 2 && entry.pub === req.pub ? "done" : "taken";
}

/* ---------- zeichnen ---------- */

function renderLogins() {
  const panel = document.getElementById("tab-logins");
  if (!panel) return;
  if (typeof CURRENT_ROLE !== "undefined" && CURRENT_ROLE !== "owner") { panel.innerHTML = ""; return; }
  if (!panel.querySelector("#lg-box")) {
    panel.innerHTML = `
      <div class="page-head">
        <div class="page-title">Wer darf mitlesen?</div>
        <div class="page-sub">Freunde sehen deinen Plan, ändern kannst nur du ihn.</div>
      </div>
      <div id="lg-box"></div>`;
    if (!panel.dataset.lgBound) {
      panel.dataset.lgBound = "1";
      bindLogins(panel);
    }
    LOGINS_UI.requests = null;
  }
  paintLogins();
  if (!LOGINS_UI.requests) deferTabLoad("logins", loadLogins);
}

async function loadLogins() {
  const [requests, auth] = await Promise.all([fetchLoginRequests(), fetchFreshFile("data/auth-config.json").catch(() => null)]);
  if (auth) CURRENT_AUTH_CONFIG = auth;
  LOGINS_UI.requests = requests;
  paintLogins();
}

/** Karte neu fuellen - aber nie, waehrend dort jemand tippt oder schon etwas eingetippt hat. */
function paintCard(id, html) {
  const el = document.getElementById(id);
  if (!el || [...el.querySelectorAll("input")].some(i => i === document.activeElement || i.value !== i.defaultValue)) return;
  const open = new Set([...el.querySelectorAll("details[open]")].map(d => d.dataset.dkey));
  el.innerHTML = html;
  el.querySelectorAll("details").forEach(d => { if (open.has(d.dataset.dkey)) d.open = true; });
}

/** Karten an ihren Platz. Beim Umordnen wandern die vorhandenen Karten mit, damit ein halb getipptes Passwort nicht verloren geht.
    Fehlt der Freischalt-Code, steht seine Karte vorn (am Handy ganz oben), sonst hinten. */
function placeLogins(hasAdmin) {
  const box = document.getElementById("lg-box");
  if (!box) return;
  const card = (id, name) => [id, name, `<div${id === "admin" ? "" : ' class="card"'} id="lg-${id}"></div>`], admin = card("admin", "Freischalt-Code"), key = card("key", "Neuer Schlüssel");
  const html = widgetCols("logins", "wv-cols", [card("requests", "Offene Anfragen"), card("users", "Freigeschaltet")], hasAdmin ? [key, admin] : [admin, key], hasAdmin ? null : ["admin", "requests", "users", "key"]);
  if (box.firstChild && LOGINS_UI.frame === html) return;
  LOGINS_UI.frame = html;
  const next = document.createElement("div");
  next.innerHTML = html;
  ["requests", "users", "key", "admin"].forEach(id => { const old = document.getElementById("lg-" + id); if (old) next.querySelector("#lg-" + id).replaceWith(old); });
  box.replaceChildren(...next.childNodes);
}

function paintLogins() {
  const hasAdmin = !!getAdminKey();
  placeLogins(hasAdmin);
  paintCard("lg-admin", adminCardHtml(hasAdmin));
  paintCard("lg-requests", requestsCardHtml());
  paintCard("lg-users", usersCardHtml());
  paintCard("lg-key", keyCardHtml());
  paintLoginBusy();
  fillLoginCodes();
}

function paintLoginBusy() {
  document.querySelectorAll("#tab-logins [data-lg-act], #tab-logins form button[type=submit]").forEach(b => { b.disabled = LOGINS_UI.busy; });
}

const loginMsgHtml = (where) => {
  const m = LOGINS_UI.msg[where];
  return `<p class="lg-msg${m && m.text ? ` is-${m.kind}` : ""}" data-lg-msg="${where}" role="status">${m ? escapeHtml(m.text) : ""}</p>`;
};
/** kind: "info" laeuft | "ok" geschafft | "warn" Problem */
function loginMsg(where, text, kind = "info") {
  LOGINS_UI.msg[where] = { text, kind };
  const el = document.querySelector(`#tab-logins [data-lg-msg="${where}"]`);
  if (el) { el.textContent = text; el.className = `lg-msg${text ? ` is-${kind}` : ""}`; }
}

function requestsCardHtml() {
  const r = LOGINS_UI.requests;
  let body;
  if (!r) body = `<p class="lg-hint">Lade …</p>`;
  else if (r.error) body = `<p class="lg-hint">Die Anfragen lassen sich gerade nicht laden (${escapeHtml(r.error)}).</p>`;
  else if (!r.items.length) body = `<p class="lg-hint">Gerade keine offen. Wer mitlesen will, öffnet deine Seite und tippt auf „Hier anfragen“.</p>`;
  else {
    const all = r.items.map(issue => ({ issue, req: parseLoginRequest(issue.body) }));
    const count = {};
    all.forEach(({ req }) => { if (req) count[req.name] = (count[req.name] || 0) + 1; });
    body = all.map(({ issue, req }) => requestHtml(issue, req, req ? count[req.name] : 0)).join("")
      + `<p class="lg-hint">Kein Code auf dem anderen Handy? Dann dort die Seite neu laden und neu anfragen.</p>`;
  }
  return `
    <div class="lg-card-head"><h2 class="card-title">Offene Anfragen</h2><button type="button" class="btn-act" data-lg-act="reload">Neu laden</button></div>
    ${body}
    ${loginMsgHtml("requests")}`;
}

function requestHtml(issue, req, same) {
  const state = loginRequestState(req), nr = Number(issue.number) || 0;
  const when = new Date(issue.created_at);
  const time = Number.isNaN(when.getTime()) ? "" : when.toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + " Uhr";
  const text = {
    bad: "Unvollständig. Diese Anfrage lässt sich nicht freischalten.",
    locked: "Dieser Name ist gesperrt.",
    done: "Schon freigeschaltet.",
    taken: "Den Namen gibt es schon. Beim Freischalten wird der alte Login ersetzt.",
    new: "",
  }[state];
  const can = state === "new" || state === "taken";
  return `
    <div class="lg-item" data-issue="${nr}">
      <div class="lg-item-head"><b class="lg-name">${req ? escapeHtml(req.name) : "Unbekannt"}</b><span class="lg-side">${escapeHtml(time)}</span></div>
      ${text ? `<p class="lg-text">${text}</p>` : ""}
      ${can && same > 1 ? `<p class="lg-msg is-warn">Achtung: ${same} Anfragen mit diesem Namen. Echt ist nur die mit dem richtigen Code.</p>` : ""}
      ${can ? `
        <div class="lg-code" data-lg-code="${escapeHtml(req.name)}|${req.pub}" aria-label="Vergleichs-Code">${escapeHtml(codeOf(req) || "…")}</div>
        <p class="lg-hint">Frag nach dem Code. Nur freischalten, wenn er genau gleich ist.</p>
        <button type="button" class="btn-big is-primary lg-wide" data-lg-act="approve" data-issue="${nr}">Freischalten</button>` : ""}
      <a class="lg-link" href="https://github.com/${GITHUB_REPO}/issues/${nr}" target="_blank" rel="noopener">Auf GitHub ansehen</a>
    </div>`;
}

function codeOf(req) {
  const code = LOGINS_UI.codes.get(`${req.name}|${req.pub}`);
  return code ? loginCodeText(code) : "";
}
/** Codes nacheinander ausrechnen und eintragen (je ca. 0,1 s) */
async function fillLoginCodes() {
  for (const el of document.querySelectorAll("#tab-logins [data-lg-code]")) {
    const key = el.dataset.lgCode, [name, pub] = key.split("|");
    if (!LOGINS_UI.codes.has(key)) LOGINS_UI.codes.set(key, await loginCode(name, pub));
    el.textContent = loginCodeText(LOGINS_UI.codes.get(key));
  }
}

function usersCardHtml() {
  const auth = CURRENT_AUTH_CONFIG || {}, users = auth.users || {};
  const list = Object.keys(users).map(name => ({ name, owner: users[name].role === "owner", old: users[name].v !== 2 }))
    .sort((a, b) => b.owner - a.owner || a.name.localeCompare(b.name, "de"));
  const nameless = [auth.owner && "deins", auth.viewer && "eins zum Mitlesen"].filter(Boolean);
  return `
    <div class="lg-card-head"><h2 class="card-title">Freigeschaltet</h2></div>
    ${list.map(u => `
      <details class="lg-item" data-dkey="login-${escapeHtml(u.name)}">
        <summary><b class="lg-name">${escapeHtml(u.name)}</b><span class="lg-side">${u.owner ? "Besitzer" : "liest mit"}</span></summary>
        ${u.old && !u.owner ? `<p class="lg-text">Noch das alte Anmelde-Verfahren. Am besten neu anfragen lassen und hier ersetzen.</p>` : ""}
        <button type="button" class="btn-big lg-wide" data-lg-act="logout" data-user="${escapeHtml(u.name)}">Überall abmelden</button>
        <p class="lg-hint">Muss sich auf jedem Gerät neu anmelden. Das Passwort gilt weiter.${u.owner ? " Das gilt auch für dieses Gerät." : ""}</p>
        ${u.owner ? "" : `
        <button type="button" class="btn-big is-danger lg-wide" data-lg-act="block" data-user="${escapeHtml(u.name)}">Blockieren</button>
        <p class="lg-hint">Kommt nicht mehr rein. ${LOGIN_BLOCK_LIMIT}</p>`}
      </details>`).join("") || `<p class="lg-hint">Noch niemand.</p>`}
    ${nameless.length ? `<p class="lg-hint">Dazu ${nameless.length > 1 ? "gelten" : "gilt"} noch ${nameless.length > 1 ? "zwei Passwörter" : "ein Passwort"} ohne Namen (${nameless.join(" und ")}). Mit einem neuen Schlüssel ${nameless.length > 1 ? "fallen sie" : "fällt es"} weg.</p>` : ""}
    ${loginMsgHtml("users")}`;
}
const LOGIN_BLOCK_LIMIT = "Was schon einmal geöffnet war, kann aber kopiert sein. Ganz ausgesperrt ist jemand erst mit einem neuen Schlüssel.";

/** Der Name, unter dem sich der Besitzer kuenftig anmeldet; "" = er muss ihn eintippen */
function ownerLoginName() {
  if (CURRENT_USERNAME) return CURRENT_USERNAME;
  const users = (CURRENT_AUTH_CONFIG && CURRENT_AUTH_CONFIG.users) || {};
  const owners = Object.keys(users).filter(n => users[n].role === "owner");
  return owners.length === 1 ? owners[0] : "";
}

/** Von "Heute" direkt zur Karte. Darueber laden noch die Anfragen, danach steht sie an einer anderen Stelle. */
function openKeyCard() {
  const show = () => { const el = document.getElementById("lg-key"); if (el) el.scrollIntoView({ block: "start" }); };
  openTab("logins");
  show();
  const end = Date.now() + 4000, timer = setInterval(() => { if (LOGINS_UI.requests || Date.now() > end) { clearInterval(timer); show(); } }, 150);
}

function keyCardHtml() {
  const name = ownerLoginName(), entry = name ? loginUser(name) : null;
  const stored = ((loadOverrides().__plan || {}).ownerKey) || null;
  const head = `<div class="lg-card-head"><h2 class="card-title">Neuen Schlüssel vorbereiten</h2></div>`;
  const why = `<p class="lg-text">Der Schlüssel verschließt alle deine Daten. Mit einem neuen kommt nur noch rein, wen du behalten willst.</p>`;
  if (entry && entry.v === 2) return `${head}${why}<p class="lg-msg is-ok">Alles bereit ✓ Dein Login nutzt schon das neue Verfahren.</p>`;
  if (LOGINS_UI.ownerCode) {
    return `${head}
      <p class="lg-msg is-ok">Vorbereitet ✓</p>
      <p class="lg-text">Dein Code:</p>
      <div class="lg-code" id="lg-owner-code">${escapeHtml(LOGINS_UI.ownerCode)}</div>
      <button type="button" class="btn-big lg-wide" id="lg-owner-copy">Code kopieren</button>
      <p class="lg-hint">Schick ihn jetzt an Claude in den Chat. Er ist nicht geheim und zeigt nur, dass die Vorbereitung wirklich von dir ist.</p>
      ${loginMsgHtml("key")}`;
  }
  const at = stored && stored.at ? new Date(stored.at) : null;
  if (at && !Number.isNaN(at.getTime()) && !LOGINS_UI.editKey) {
    return `${head}${why}
      <p class="lg-msg is-ok">Vorbereitet ✓ am ${at.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}.</p>
      <button type="button" class="btn-big lg-wide" data-lg-act="editkey">Code nochmal zeigen</button>
      ${loginMsgHtml("key")}`;
  }
  return `${head}${why}
    <p class="lg-text">Dafür einmal dein Passwort. Es bleibt auf diesem Gerät.</p>
    <form class="lg-form" data-lg-form="key" novalidate>
      ${loginField({ id: "lg-key-name", label: "Name", autocomplete: "username", attrs: `name="username" maxlength="24" value="${escapeHtml(name)}" ${name ? "readonly" : ""}` })}
      ${loginField({ id: "lg-key-pw", label: "Dein Passwort", type: "password", autocomplete: "current-password", attrs: 'name="password" enterkeyhint="go"' })}
      <div id="lg-key-new" hidden>
        ${loginField({ id: "lg-key-new1", label: "Neues Passwort", type: "password", autocomplete: "new-password", hint: "Gilt ab dem neuen Schlüssel. Bis dahin meldest du dich wie bisher an." })}
        ${loginField({ id: "lg-key-new2", label: "Neues Passwort nochmal", type: "password", autocomplete: "new-password" })}
      </div>
      ${loginMsgHtml("key")}
      <button type="submit" class="btn-big is-primary lg-wide">Vorbereiten</button>
    </form>`;
}

function adminCardHtml(stored) {
  if (stored && !LOGINS_UI.editAdmin) {
    return `<div class="card">
      <div class="lg-card-head"><h2 class="card-title">Freischalt-Code</h2></div>
      <p class="lg-text">Auf diesem Gerät gespeichert.</p>
      <div class="lg-row"><button type="button" class="btn-big lg-wide" data-lg-act="editadmin">Ändern</button><button type="button" class="btn-big lg-wide" data-lg-act="dropadmin">Entfernen</button></div>
      ${loginMsgHtml("admin")}</div>`;
  }
  return `<div class="card">
    <div class="lg-card-head"><h2 class="card-title">Freischalt-Code eintragen</h2></div>
    <p class="lg-text">Ohne ihn kannst du nichts freischalten oder blockieren. Einmal eintragen reicht.</p>
    <form class="lg-form" data-lg-form="admin" novalidate>
      ${loginField({ id: "admin-key-field", label: "Freischalt-Code", type: "password", autocomplete: "off", attrs: 'enterkeyhint="done"' })}
      <button type="submit" class="btn-big is-primary lg-wide" id="admin-key-save">Speichern</button>
    </form>
    ${loginMsgHtml("admin")}</div>`;
}

/* ---------- Aktionen ---------- */

function bindLogins(panel) {
  bindPasswordEyes(panel);
  panel.addEventListener("click", (e) => {
    if (e.target.closest("#lg-owner-copy")) { copyLoginCode(e.target.closest("#lg-owner-copy"), LOGINS_UI.ownerCode); return; }
    const btn = e.target.closest("[data-lg-act]");
    if (!btn || btn.disabled) return;
    const act = btn.dataset.lgAct;
    if (act === "reload") { LOGINS_UI.msg.requests = null; LOGINS_UI.requests = null; paintLogins(); loadLogins(); }
    else if (act === "approve") approveLoginRequest(Number(btn.dataset.issue));
    else if (act === "logout") logoutUser(btn.dataset.user);
    else if (act === "block") revokeUser(btn.dataset.user);
    else if (act === "editkey") { LOGINS_UI.editKey = true; paintLogins(); }
    else if (act === "editadmin") { LOGINS_UI.editAdmin = true; paintLogins(); }
    else if (act === "dropadmin") { setAdminKey(""); LOGINS_UI.msg.admin = null; paintLogins(); }
  });
  panel.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-lg-form]");
    if (!form) return;
    e.preventDefault();
    if (form.dataset.lgForm === "admin") saveAdminKey(form.querySelector("input"));
    if (form.dataset.lgForm === "key") prepareOwnerKey(form);
  });
}

function saveAdminKey(input) {
  if (!input.value.trim()) { loginMsg("admin", "Bitte den Code eintippen.", "warn"); input.focus(); return; }
  setAdminKey(input.value);
  input.value = "";
  input.blur();
  LOGINS_UI.editAdmin = false;
  loginMsg("admin", "Gespeichert.", "ok");
  paintLogins();
}

/** Vor jeder Aktion: laeuft schon eine, fehlt der Freischalt-Code? */
function loginReady(where) {
  if (LOGINS_UI.busy) return false;
  if (getAdminKey()) return true;
  loginMsg(where, "Erst den Freischalt-Code eintragen.", "warn");
  return false;
}

/** Immer nur eine Aktion gleichzeitig; Fehler stehen als Meldung in der Karte. */
async function loginAction(where, fn) {
  if (LOGINS_UI.busy) return;
  LOGINS_UI.busy = true;
  paintLoginBusy();
  try { await fn(); } catch (err) { loginMsg(where, (err && err.message) || String(err), "warn"); } finally {
    LOGINS_UI.busy = false;
    paintLogins();
  }
}

async function callLoginWorker(action, extra) {
  let res;
  try {
    res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra, adminKey: getAdminKey() }),
    });
  } catch { throw new Error("Gerade keine Verbindung. Bitte gleich nochmal versuchen."); }
  const out = await res.json().catch(() => ({}));
  if (out.ok) return;
  if (String(out.error || "").includes("Freischalt-Code")) setAdminKey("");      // falscher Code: neu eintragen lassen
  throw new Error(out.error ? `Hat nicht geklappt: ${out.error}` : "Der Server antwortet gerade nicht. Bitte später nochmal versuchen.");
}

/** Wartet, bis die Aenderung in data/auth-config.json angekommen ist (meist unter einer Minute). */
async function waitForAuthConfig(isThere, maxMs = 180000) {
  const began = Date.now(), end = began + maxMs;
  for (let wait = 15000; Date.now() < end; wait = Date.now() - began < 60000 ? 6000 : 15000) {
    await new Promise(r => setTimeout(r, wait));
    try {
      const auth = await fetchFreshFile("data/auth-config.json");
      if (isThere(auth.users || {})) { CURRENT_AUTH_CONFIG = auth; return true; }
    } catch { /* naechster Versuch */ }
  }
  return false;
}
const LOGIN_SLOW = "Dauert länger als sonst. Schau in ein paar Minuten nochmal rein (Neu laden).";

async function approveLoginRequest(nr) {
  const issue = ((LOGINS_UI.requests || {}).items || []).find(i => i.number === nr);
  const req = issue && parseLoginRequest(issue.body), state = loginRequestState(req);
  if ((state !== "new" && state !== "taken") || !loginReady("requests")) return;
  const code = loginCodeText(await loginCode(req.name, req.pub)), swap = state === "taken";
  if (!await confirmSheet({
    title: `${code}: Stimmt der Code?`,
    text: `Hat ${req.name} dir genau diesen Code geschickt? Nur dann freischalten. ${swap ? "Der alte Login mit diesem Namen wird ersetzt. " : ""}Danach kann ${req.name} alles auf deiner Seite lesen.`,
    ok: swap ? "Ja, ersetzen" : "Ja, freischalten", cancel: "Nein",
  })) return;
  await loginAction("requests", async () => {
    if (swap) {                                            // erst den alten Login entfernen, dann den neuen eintragen
      loginMsg("requests", "Schritt 1 von 2: Der alte Login wird entfernt …");
      await callLoginWorker("revoke-login", { username: req.name });
      if (!await waitForAuthConfig(users => !users[req.name])) { loginMsg("requests", LOGIN_SLOW, "warn"); return; }
    }
    loginMsg("requests", `${swap ? "Schritt 2 von 2: " : ""}${req.name} wird freigeschaltet. Das dauert etwa eine Minute …`);
    await callLoginWorker("approve-login", { issueNumber: nr });
    if (!await waitForAuthConfig(users => (users[req.name] || {}).pub === req.pub)) { loginMsg("requests", LOGIN_SLOW, "warn"); return; }
    loginMsg("requests", `${req.name} ist freigeschaltet und kann sich jetzt anmelden.`, "ok");
    LOGINS_UI.requests.items = LOGINS_UI.requests.items.filter(i => i.number !== nr);
  });
}

async function revokeUser(name) {
  const entry = loginUser(name);
  if (!entry || entry.role === "owner" || !loginReady("users")) return;
  if (!await confirmSheet({
    title: `${name} blockieren?`,
    text: `${name} kommt nicht mehr rein und wird überall abgemeldet. ${LOGIN_BLOCK_LIMIT}`,
    ok: "Blockieren", danger: true,
  })) return;
  await loginAction("users", async () => {
    loginMsg("users", `${name} wird blockiert. Das dauert etwa eine Minute …`);
    await callLoginWorker("revoke-login", { username: name });
    const gone = await waitForAuthConfig(users => !users[name]);
    loginMsg("users", gone ? `${name} ist blockiert.` : LOGIN_SLOW, gone ? "ok" : "warn");
  });
}

async function logoutUser(name) {
  const entry = loginUser(name);
  if (!entry || !loginReady("users")) return;
  const before = entry.sessionVersion || 0, self = name === CURRENT_USERNAME;
  if (!await confirmSheet({
    title: `${name} überall abmelden?`,
    text: self ? "Das gilt auch für dieses Gerät. Zum Anmelden brauchst du deinen Namen und dein Passwort." : `${name} muss sich auf jedem Gerät neu anmelden. Das Passwort gilt weiter.`,
    ok: "Abmelden",
  })) return;
  await loginAction("users", async () => {
    loginMsg("users", `${name} wird abgemeldet. Das dauert etwa eine Minute …`);
    await callLoginWorker("logout-login", { username: name });
    const done = await waitForAuthConfig(users => ((users[name] || {}).sessionVersion || 0) !== before);
    loginMsg("users", done ? `Erledigt. ${self ? "Beim nächsten Öffnen meldest du dich neu an." : `${name} muss sich neu anmelden.`}` : LOGIN_SLOW, done ? "ok" : "warn");
  });
}

/* ---------- Neuen Schluessel vorbereiten ----------
   Speichert nur den oeffentlichen Schluessel des Besitzers ({name, pub, at}) in __plan.ownerKey, verschluesselt wie alle
   Eingaben. sync/rotate_key.py nimmt ihn nur zusammen mit dem Vergleichs-Code an, den der Besitzer hier sieht. */
async function prepareOwnerKey(form) {
  const [nameEl, pwEl, new1, new2] = ["#lg-key-name", "#lg-key-pw", "#lg-key-new1", "#lg-key-new2"].map(s => form.querySelector(s));
  const btn = form.querySelector("button[type=submit]"), more = form.querySelector("#lg-key-new");
  const name = nameEl.value.trim().toLowerCase(), password = pwEl.value;
  const fail = (text, el) => { loginMsg("key", text, "warn"); if (el) el.focus(); };
  if (!LOGIN_V2.name.test(name)) return fail("Der Name darf nur a–z, 0–9, - und _ haben (2 bis 24 Zeichen).", nameEl);
  if (!password) return fail("Bitte tipp dein Passwort ein.", pwEl);
  const entry = loginUser(name), auth = CURRENT_AUTH_CONFIG;
  if (entry && entry.role !== "owner") return fail("Dieser Name gehört schon jemandem, der mitliest.", nameEl);
  loginMsg("key", "");
  loginBusy(btn, "Einen Moment …");
  try {
    // Stimmt das Passwort? Es muss genau den Datenschluessel oeffnen, mit dem diese Seite gerade arbeitet.
    let dek = entry ? await unlockLogin(entry, name, password, auth) : null;
    if (!dek && auth.owner) dek = await tryUnwrapDek(password, auth.owner, auth.kdf.iterations);
    if (!dek || bytesToHex(dek) !== bytesToHex(CURRENT_DEK)) return fail("Das Passwort passt nicht. Tipp auf „Zeigen“ und schau nach.", pwEl);
    let chosen = password;
    if (loginPasswordProblem(name, password)) {            // ein neuer Schluessel lohnt nur mit einem guten Passwort
      if (more.hidden) { more.hidden = false; return fail(`Dein Passwort stimmt, ist für den neuen Schlüssel aber zu leicht. Denk dir ein neues aus (mindestens ${LOGIN_V2.minPassword} Zeichen, Buchstaben und Zahl).`, new1); }
      const problem = loginPasswordProblem(name, new1.value);
      if (problem) return fail(problem, new1);
      if (new1.value !== new2.value) return fail("Die beiden neuen Passwörter sind nicht gleich.", new2);
      chosen = new1.value;
    }
    const { pub } = await loginKeyPair(name, chosen), code = loginCodeText(await loginCode(name, pub));
    form.reset();                                          // das Passwort bleibt auch nicht im Feld stehen
    if (document.activeElement && form.contains(document.activeElement)) document.activeElement.blur();
    editOverrides({ plan: false, undo: false, quiet: true }, o => {
      o.__plan = o.__plan || { version: 1 };
      o.__plan.ownerKey = { name, pub, at: new Date().toISOString() };
    });
    LOGINS_UI.ownerCode = code;
    LOGINS_UI.editKey = false;
    loginMsg("key", "Wird gespeichert …");
    paintLogins();
    const saved = await storeFlush(90000);
    if (saved === "saved" || saved === "local") loginMsg("key", chosen === password ? "Gespeichert." : "Gespeichert. Das neue Passwort gilt ab dem neuen Schlüssel.", "ok");
    else loginMsg("key", "Noch nicht auf dem Server. Das wird automatisch nachgeholt.", "warn");
  } catch (err) {
    fail(`Das hat auf diesem Gerät nicht geklappt (${(err && err.message) || err}).`);
  } finally {
    if (btn.isConnected) loginBusy(btn, "");
  }
}
