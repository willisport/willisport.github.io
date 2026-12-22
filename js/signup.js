/* ---------------------------------------------------------------------------
   Anmelden und "Login anfragen": das Fenster vor der eigentlichen Seite.

   Neues Anmelde-Verfahren (Eintraege mit v:2 in data/auth-config.json):
   - Aus Name + Passwort rechnet dieses Geraet ein Schluesselpaar (X25519). Das Passwort verlaesst das Geraet nie.
   - In der Anfrage steht nur der oeffentliche Schluessel. Damit wird der Datenschluessel fuer diese Person verschlossen,
     oeffnen kann ihn nur, wer Name und Passwort kennt.
   - Anfragende Person und Besitzer sehen denselben kurzen Vergleichs-Code. So ist klar, von wem die Anfrage kommt.
   Aeltere Eintraege funktionieren weiter, bis sie ersetzt sind.

   Gegenstueck: sync/crypto_utils.py. sync/test_login_keys.py prueft, dass beide Seiten dasselbe rechnen.
   Braucht js/auth.js (b64ToBytes, sha256Hex, tryUnwrapDek, weakPasswordReason, saveSession).
   --------------------------------------------------------------------------- */

const LOGIN_V2 = {
  iterations: 600000, salt: "willis-dashboard/login/v2/",
  wrapInfo: "willis-dashboard/wrap/v2",
  codeIterations: 200000, codeSalt: "willis-dashboard/code/v2/",
  codeChars: "0123456789ABCDEFGHJKMNPQRSTVWXYZ",          // ohne I, L, O, U: nichts zum Verwechseln
  name: /^[a-z0-9_-]{2,24}$/,
  reserved: ["admin", "owner", "besitzer", "viewer", "constructor", "__proto__"],   // gleiche Liste in sync/login_config.py
  minPassword: 12,
};

/* ---------- Rechnen ---------- */

const utf8Bytes = (text) => new TextEncoder().encode(text);
const bytesToHex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
function hexToBytes(hex) {
  const pairs = /^([0-9a-f]{2})*$/i.test(hex) ? hex.match(/../g) || [] : null;
  if (!pairs) throw new Error("Kein Hex-Text");
  return Uint8Array.from(pairs, p => parseInt(p, 16));
}
function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

async function pbkdf2Bytes(secret, saltText, iterations, length) {
  const key = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: utf8Bytes(saltText), iterations }, key, length * 8));
}

const X25519_BASE = Uint8Array.from({ length: 32 }, (_, i) => (i ? 0 : 9));
const X25519_PKCS8 = hexToBytes("302e020100300506032b656e04220420");        // fester Vorspann, damit der Browser 32 rohe Bytes annimmt

/** X25519 aus dem Browser: iPhone/iPad ab iOS 18.4, Chrome ab 133, Firefox ab 130 */
async function x25519Native(privateKey, publicKey) {
  const own = await crypto.subtle.importKey("pkcs8", concatBytes(X25519_PKCS8, privateKey), { name: "X25519" }, false, ["deriveBits"]);
  const other = await crypto.subtle.importKey("raw", publicKey, { name: "X25519" }, false, []);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: other }, own, 256));
}

/** Dieselbe Rechnung zu Fuss (RFC 7748, Abschnitt 5) fuer aeltere Geraete. Geprueft mit den Testwerten aus der RFC. */
function x25519Plain(privateKey, publicKey) {
  const P = 2n ** 255n - 19n;
  const mod = (n) => { const r = n % P; return r < 0n ? r + P : r; };
  const toNumber = (bytes) => bytes.reduceRight((n, b) => (n << 8n) | BigInt(b), 0n);
  const k = Uint8Array.from(privateKey);
  k[0] &= 248;
  k[31] = (k[31] & 127) | 64;
  const scalar = toNumber(k), x1 = mod(toNumber(publicKey) & ((1n << 255n) - 1n));
  let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n;
  for (let t = 254n; t >= 0n; t--) {
    const swap = (scalar >> t) & 1n;
    if (swap) [x2, z2, x3, z3] = [x3, z3, x2, z2];
    const a = mod(x2 + z2), b = mod(x2 - z2), aa = mod(a * a), bb = mod(b * b), e = mod(aa - bb);
    const da = mod((x3 - z3) * a), cb = mod((x3 + z3) * b), sum = mod(da + cb), diff = mod(da - cb);
    x3 = mod(sum * sum);
    z3 = mod(x1 * mod(diff * diff));
    x2 = mod(aa * bb);
    z2 = mod(e * mod(aa + 121665n * e));
    if (swap) [x2, z2, x3, z3] = [x3, z3, x2, z2];
  }
  let inverse = 1n;                                        // 1/z2 = z2 hoch (P - 2)
  for (let base = z2, n = P - 2n; n > 0n; n >>= 1n, base = mod(base * base)) if (n & 1n) inverse = mod(inverse * base);
  let u = mod(x2 * inverse);
  return Uint8Array.from({ length: 32 }, () => { const b = Number(u & 255n); u >>= 8n; return b; });
}

async function x25519(privateKey, publicKey) {
  let shared;
  try { shared = await x25519Native(privateKey, publicKey); } catch { shared = x25519Plain(privateKey, publicKey); }
  if (shared.every(b => b === 0)) throw new Error("Unbrauchbarer Schlüssel");
  return shared;
}

/** Schluesselpaar aus Name + Passwort: { priv: Bytes, pub: 64 Hex-Zeichen } */
async function loginKeyPair(name, password) {
  const priv = await pbkdf2Bytes(utf8Bytes(`${name}:${password.normalize("NFC")}`), LOGIN_V2.salt + name, LOGIN_V2.iterations, 32);
  return { priv, pub: bytesToHex(await x25519(priv, X25519_BASE)) };
}

/** Datenschluessel aus einem v2-Eintrag holen; null = passt nicht */
async function openSealedKey(entry, pair) {
  try {
    const epk = hexToBytes(entry.epk);
    const shared = await crypto.subtle.importKey("raw", await x25519(pair.priv, epk), "HKDF", false, ["deriveKey"]);
    const hkdf = { name: "HKDF", hash: "SHA-256", salt: concatBytes(epk, hexToBytes(pair.pub)), info: utf8Bytes(LOGIN_V2.wrapInfo) };
    const key = await crypto.subtle.deriveKey(hkdf, shared, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(entry.iv) }, key, b64ToBytes(entry.wrappedKey)));
  } catch { return null; }
}

/** Login-Eintrag mit Name + Passwort oeffnen (neues oder aelteres Verfahren); null = Passwort passt nicht */
async function unlockLogin(entry, name, password, auth) {
  if (entry.v === 2) return openSealedKey(entry, await loginKeyPair(name, password));
  return tryUnwrapDek(await sha256Hex(`${name}:${password}`), entry, auth.kdf.iterations);
}

/** Vergleichs-Code zu Name + oeffentlichem Schluessel. Absichtlich langsam gerechnet: so laesst sich kein zweiter
    Schluessel mit demselben kurzen Code suchen. */
async function loginCode(name, pub) {
  const raw = await pbkdf2Bytes(hexToBytes(pub), LOGIN_V2.codeSalt + name, LOGIN_V2.codeIterations, 5);
  const bits = Array.from(raw, b => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g).map(five => LOGIN_V2.codeChars[parseInt(five, 2)]).join("");
}
const loginCodeText = (code) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** Warum das Passwort fuer einen neuen Login nicht reicht; leer = gut (gleiche Regeln in sync/login_config.py) */
function loginPasswordProblem(name, password) {
  if (password !== password.trim()) return "Am Anfang oder Ende vom Passwort steht ein Leerzeichen. Bitte weg damit.";
  if (password.length < LOGIN_V2.minPassword) return `Das Passwort braucht mindestens ${LOGIN_V2.minPassword} Zeichen.`;
  return weakPasswordReason(password, name);
}

/* ---------- Kleinigkeiten fuer beide Fenster ---------- */

const LOGIN_REQUEST_KEY = "willi_login_request";           // eigene offene Anfrage {name, pub, at}: nichts Geheimes

function loginRead(key) { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } }
function loginDrop(...keys) { keys.forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } }); }

/** Hier ist niemand angemeldet: Was der letzte Nutzer hinterlassen hat, gehoert nicht mehr auf dieses Geraet.
    Nur noch nicht gespeicherte Eingaben bleiben liegen - sie waeren sonst weg. true = davon gibt es welche. */
function forgetLastUser() {
  loginDrop(ADMIN_KEY_STORAGE, "autoSyncAt");
  const meta = loginRead(STORE_KEY), local = loginRead(OVERRIDES_KEY);
  const underway = (((meta || {}).posted) || []).some(p => p && p.snap && Math.abs(Date.now() - p.at) < 15 * 60000 && !fxDeepEqual(p.snap, meta.base));      // gesendet und wieder zurueckgenommen
  if (meta && meta.base && local && (underway || !fxDeepEqual(storeStrip(local), meta.base))) return true;
  loginDrop(OVERRIDES_KEY, STORE_KEY);
  return false;
}

function loginField({ id, label, type = "text", autocomplete, hint = "", attrs = "" }) {
  const secret = type === "password";
  return `
    <div class="lg-field">
      <label for="${id}">${label}</label>
      <div class="lg-input-row">
        <input id="${id}" class="text-input lg-input" type="${type}" autocomplete="${autocomplete}" autocapitalize="none" autocorrect="off" spellcheck="false" ${hint ? `aria-describedby="${id}-hint"` : ""} ${attrs} />
        ${secret ? `<button type="button" class="lg-eye" data-lg-show="${id}" aria-pressed="false" aria-label="Passwort zeigen">Zeigen</button>` : ""}
      </div>
      ${hint ? `<p class="lg-hint" id="${id}-hint">${hint}</p>` : ""}
    </div>`;
}

/** "Zeigen" neben Passwort-Feldern */
function bindPasswordEyes(root) {
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-lg-show]");
    if (!btn) return;
    const input = root.querySelector("#" + btn.dataset.lgShow), show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "Verbergen" : "Zeigen";
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", show ? "Passwort verbergen" : "Passwort zeigen");
  });
}

/** Meldung in einem Formular; field = Feld, um das es geht */
function loginSay(el, text, kind = "warn", field = null) {
  el.textContent = text;
  el.className = `lg-msg${text ? ` is-${kind}` : ""}`;
  const form = el.closest("form");
  if (form) form.querySelectorAll("[aria-invalid]").forEach(i => i.removeAttribute("aria-invalid"));
  if (field) { field.setAttribute("aria-invalid", "true"); field.focus(); }
}

function loginBusy(btn, text) {
  if (!btn.dataset.label) btn.dataset.label = btn.textContent;
  btn.disabled = !!text;
  btn.textContent = text || btn.dataset.label;
}

async function copyLoginCode(btn, code) {
  let ok = true;
  try { await navigator.clipboard.writeText(code); } catch { ok = false; }
  btn.textContent = ok ? "Kopiert" : "Bitte abtippen";
  setTimeout(() => { btn.textContent = "Code kopieren"; }, 2500);
}

/** Gleich ins erste Feld - aber nur mit Maus/Tastatur, auf dem Handy klappt sonst sofort die Tastatur auf */
function loginFocus(el) {
  if (el && window.matchMedia("(hover: hover) and (pointer: fine)").matches) el.focus();
}

/* ---------- Anmelden ---------- */

/** Wer ist das? { dek, role, version } oder { why } */
async function findLogin(auth, name, password) {
  if (!name) {                                             // aeltere Passwoerter ohne Namen
    for (const role of ["owner", "viewer"]) {
      const dek = auth[role] && await tryUnwrapDek(password, auth[role], auth.kdf.iterations);
      if (dek) return { dek, role, version: 0 };
    }
    return { why: "password" };
  }
  const entry = Object.prototype.hasOwnProperty.call(auth.users || {}, name) ? auth.users[name] : null;
  if (!entry) return { why: "name" };
  const dek = await unlockLogin(entry, name, password, auth);
  return dek ? { dek, role: entry.role === "owner" ? "owner" : "viewer", version: entry.sessionVersion || 0 } : { why: "password" };
}

function showLoginOverlay(authConfig, onSuccess, existingOverlay) {
  const unsaved = forgetLastUser();
  const overlay = existingOverlay || document.createElement("div");
  const shell = document.querySelector(".shell");
  let auth = authConfig;
  overlay.className = "lg-overlay";
  const nameless = !!(auth.owner || auth.viewer);
  overlay.innerHTML = `
    <form class="lg-card" novalidate aria-labelledby="login-title">
      <h1 class="lg-title" id="login-title">Willis Dashboard</h1>
      <p class="lg-sub">Melde dich mit Name und Passwort an.</p>
      <div class="lg-note" id="login-note" hidden></div>
      ${loginField({ id: "login-user", label: "Name", autocomplete: "username", hint: nameless ? "Nur ein Passwort bekommen? Dann hier leer lassen." : "", attrs: 'name="username" enterkeyhint="next" maxlength="24"' })}
      ${loginField({ id: "login-pw", label: "Passwort", type: "password", autocomplete: "current-password", attrs: 'name="password" enterkeyhint="go"' })}
      <p class="lg-msg" id="login-error" role="alert"></p>
      <button type="submit" id="login-submit" class="btn-big is-primary lg-wide">Anmelden</button>
      <button type="button" id="login-signup-link" class="link-btn lg-wide">Noch keinen Login? Hier anfragen</button>
    </form>`;
  if (!existingOverlay) document.body.appendChild(overlay);
  if (shell) shell.inert = true;

  const form = overlay.querySelector("form");
  const nameEl = overlay.querySelector("#login-user"), pwEl = overlay.querySelector("#login-pw");
  const btn = overlay.querySelector("#login-submit"), msg = overlay.querySelector("#login-error");
  bindPasswordEyes(form);
  overlay.querySelector("#login-signup-link").addEventListener("click", () => showSignupForm(overlay, auth, onSuccess));
  showLoginNote(overlay.querySelector("#login-note"), nameEl, auth, unsaved);
  loginFocus(nameEl.value ? pwEl : nameEl);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    const name = nameEl.value.trim().toLowerCase(), password = pwEl.value;
    if (!name && !nameless) { loginSay(msg, "Bitte tipp deinen Namen ein.", "warn", nameEl); return; }
    if (!password) { loginSay(msg, "Bitte tipp dein Passwort ein.", "warn", pwEl); return; }
    loginSay(msg, "");
    loginBusy(btn, "Einen Moment …");
    let hit;
    try {
      hit = await findLogin(auth, name, password);
      if (!hit.dek) {                                      // vielleicht gerade erst freigeschaltet: einmal frisch nachsehen
        const fresh = await fetchFreshFile("data/auth-config.json").catch(() => null);
        if (fresh && JSON.stringify(fresh) !== JSON.stringify(auth)) {
          auth = fresh;
          CURRENT_AUTH_CONFIG = fresh;
          hit = await findLogin(auth, name, password);
        }
      }
    } catch (err) {
      loginBusy(btn, "");
      loginSay(msg, `Das hat auf diesem Gerät nicht geklappt (${(err && err.message) || err}).`, "warn");
      return;
    }
    loginBusy(btn, "");
    if (hit.why === "name") { loginSay(msg, `Den Namen „${name}“ gibt es hier nicht. Richtig geschrieben? Nach einer Anfrage muss Willi dich erst freischalten.`, "warn", nameEl); return; }
    if (!hit.dek) { loginSay(msg, "Das Passwort passt nicht. Tipp auf „Zeigen“ und schau nach.", "warn", pwEl); return; }
    saveSession(hit.dek, hit.role, name, hit.version);
    if (name) loginDrop(LOGIN_REQUEST_KEY);
    if (hit.role !== "owner") loginDrop(OVERRIDES_KEY, STORE_KEY, "willi_workout_v1");      // jemand anderes: Reste vom Besitzer weg
    if (shell) shell.inert = false;
    overlay.remove();
    onSuccess(hit.dek, hit.role, name);
  });
}

/** Hinweis ueber den Feldern: Grund fuers Abmelden, Ungespeichertes, Stand der eigenen Anfrage */
async function showLoginNote(el, nameEl, auth, unsaved) {
  const lines = [];
  try {
    const note = sessionStorage.getItem("willi_login_note");
    if (note) { sessionStorage.removeItem("willi_login_note"); lines.push(note); }
  } catch { /* ignore */ }
  if (unsaved) lines.push("Auf diesem Gerät liegen noch Eingaben, die nicht gespeichert sind. Nach dem Anmelden werden sie gesendet.");
  const mine = loginRead(LOGIN_REQUEST_KEY);
  if (mine && LOGIN_V2.name.test(mine.name) && /^[0-9a-f]{64}$/.test(mine.pub)) {
    const entry = (auth.users || {})[mine.name];
    nameEl.value = mine.name;
    if (entry && entry.pub === mine.pub) lines.push("Du bist freigeschaltet. Melde dich jetzt an.");
    else lines.push(`Deine Anfrage wartet noch auf Willi. Dein Code: ${loginCodeText(await loginCode(mine.name, mine.pub))}`);
  }
  el.innerHTML = lines.map(t => `<p>${escapeHtml(t)}</p>`).join("");
  el.hidden = !lines.length;
}

/* ---------- Login anfragen ---------- */

function showSignupForm(overlay, auth = CURRENT_AUTH_CONFIG, onSuccess = null) {
  overlay.innerHTML = `
    <form class="lg-card" novalidate aria-labelledby="signup-title">
      <h1 class="lg-title" id="signup-title">Login anfragen</h1>
      <p class="lg-sub">Denk dir Name und Passwort aus. Dann schaltet Willi dich frei.</p>
      ${loginField({ id: "signup-user", label: "Name", autocomplete: "username", hint: "2 bis 24 Zeichen: a–z, 0–9, - und _", attrs: 'name="username" enterkeyhint="next" maxlength="24"' })}
      ${loginField({ id: "signup-pw", label: "Passwort", type: "password", autocomplete: "new-password", hint: "Mindestens 12 Zeichen, mit Buchstaben und Zahl. Gut merken oder vom Handy speichern lassen.", attrs: `name="password" enterkeyhint="next" passwordrules="minlength: ${LOGIN_V2.minPassword}; required: lower; required: digit; allowed: upper, [-];"` })}
      ${loginField({ id: "signup-pw2", label: "Passwort nochmal", type: "password", autocomplete: "new-password", attrs: 'name="password2" enterkeyhint="send"' })}
      <p class="lg-msg" id="signup-error" role="alert"></p>
      <button type="submit" id="signup-submit" class="btn-big is-primary lg-wide">Anfrage senden</button>
      <button type="button" id="signup-back" class="link-btn lg-wide">Zurück zum Anmelden</button>
    </form>`;
  overlay.scrollTop = 0;
  const form = overlay.querySelector("form");
  const [nameEl, pwEl, pw2El] = ["#signup-user", "#signup-pw", "#signup-pw2"].map(s => overlay.querySelector(s));
  const btn = overlay.querySelector("#signup-submit"), msg = overlay.querySelector("#signup-error");
  const back = () => showLoginOverlay(auth, onSuccess, overlay);
  let sureAboutName = "";
  bindPasswordEyes(form);
  overlay.querySelector("#signup-back").addEventListener("click", back);
  loginFocus(nameEl);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    const name = nameEl.value.trim().toLowerCase(), password = pwEl.value;
    const entry = (auth.users || {})[name];
    if (!LOGIN_V2.name.test(name)) { loginSay(msg, "Der Name darf nur a–z, 0–9, - und _ haben (2 bis 24 Zeichen, keine Umlaute, keine Leerzeichen).", "warn", nameEl); return; }
    if (LOGIN_V2.reserved.includes(name) || (entry && entry.role === "owner")) { loginSay(msg, "Dieser Name ist schon vergeben. Bitte nimm einen anderen.", "warn", nameEl); return; }
    const problem = loginPasswordProblem(name, password);
    if (problem) { loginSay(msg, problem, "warn", pwEl); return; }
    if (password !== pw2El.value) { loginSay(msg, "Die beiden Passwörter sind nicht gleich.", "warn", pw2El); return; }
    if (entry && sureAboutName !== name) {
      sureAboutName = name;
      loginSay(msg, `Den Namen „${name}“ gibt es schon. Ist das dein Login? Dann tipp nochmal auf „Anfrage senden“, Willi ersetzt ihn dann. Sonst nimm einen anderen Namen.`, "warn");
      return;
    }
    loginSay(msg, "");
    loginBusy(btn, "Wird gesendet …");
    try {
      const { pub } = await loginKeyPair(name, password);
      await sendLoginRequest(name, pub);
      try { localStorage.setItem(LOGIN_REQUEST_KEY, JSON.stringify({ name, pub, at: new Date().toISOString() })); } catch { /* ignore */ }
      showSignupDone(overlay, loginCodeText(await loginCode(name, pub)), back);
    } catch (err) {
      loginBusy(btn, "");
      loginSay(msg, (err && err.message) || String(err), "warn");
    }
  });
}

/** Anfrage an den Worker: nur Name und oeffentlicher Schluessel */
async function sendLoginRequest(name, pub) {
  let res;
  try {
    res = await fetch(HOSTED_SYNC_WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "request-login", username: name, credential: pub }),
    });
  } catch { throw new Error("Gerade keine Verbindung. Bitte gleich nochmal versuchen."); }
  const out = await res.json().catch(() => ({}));
  if (!out.ok) throw new Error(out.error ? `Hat nicht geklappt: ${out.error}` : "Der Server antwortet gerade nicht. Bitte später nochmal versuchen.");
}

function showSignupDone(overlay, codeText, back) {
  overlay.innerHTML = `
    <div class="lg-card" role="status">
      <h1 class="lg-title" tabindex="-1">Anfrage ist raus</h1>
      <p class="lg-sub">Das ist dein Code:</p>
      <div class="lg-code" id="signup-code">${escapeHtml(codeText)}</div>
      <button type="button" class="btn-big lg-wide" id="signup-copy">Code kopieren</button>
      <ol class="lg-steps">
        <li>Schick Willi diesen Code.</li>
        <li>Er vergleicht ihn und schaltet dich frei.</li>
        <li>Dann meldest du dich hier an.</li>
      </ol>
      <button type="button" class="btn-big is-primary lg-wide" id="signup-done">Zum Anmelden</button>
    </div>`;
  overlay.scrollTop = 0;
  overlay.querySelector("h1").focus({ preventScroll: true });
  overlay.querySelector("#signup-copy").addEventListener("click", (e) => copyLoginCode(e.currentTarget, codeText));
  overlay.querySelector("#signup-done").addEventListener("click", back);
}
