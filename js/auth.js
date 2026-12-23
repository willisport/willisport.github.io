/* Login und Entschlüsselung (Laden, Sync, Abmelden: js/boot.js).
   Lokal ohne data/auth-config.json läuft die Seite ohne Login. */

const AUTH_SESSION_KEY = "basisAuthSession_v2";
const GITHUB_REPO = "willisport/willisport.github.io";
const HOSTED_SYNC_WORKER_URL = "https://basis-sync-worker.willi-laurisch.workers.dev";
/* Datendateien direkt von GitHub, nicht ueber die Pages-Seite: Die braucht nach jeder Aenderung noch etwa eine Minute.
   Wie die Seite dort an den neuesten Stand kommt, steht in js/boot.js (fetchNewest). */
const RAW_BASE = `https://raw.githubusercontent.com/${GITHUB_REPO}`;
const RAW_DATA_BASE = `${RAW_BASE}/main`;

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

/** Kennung eines Datenschluessels (gleich in sync/crypto_utils.py: key_id) */
async function dataKeyId(dekRawBytes) {
  const label = new TextEncoder().encode("willis-dashboard/key-id/");
  const all = new Uint8Array(label.length + dekRawBytes.length);
  all.set(label);
  all.set(dekRawBytes, label.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return Array.from(hash.slice(0, 8), b => b.toString(16).padStart(2, "0")).join("");
}
/** Oeffnet der gespeicherte Schluessel die aktuellen Daten? Aeltere auth-config ohne keyId: gilt als passend. */
async function sessionKeyFits(session, auth) {
  if (!auth || !auth.keyId) return true;
  try { return await dataKeyId(b64ToBytes(session.dek)) === auth.keyId; } catch { return false; }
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

