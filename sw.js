/* Service Worker: schneller Start und Betrieb ohne Netz.
   - Seite (HTML):               Netz zuerst, aber hoechstens 1,5 s warten, sonst der letzte vollstaendige Stand
   - CSS/JS mit ?v= in der URL:  Cache zuerst (die Version steckt in der URL)
   - Daten (data/*.json):        Netz zuerst, hoechstens 3 s, sonst der letzte Stand.
                                 Mit ?cb= will die Seite ausdruecklich das Neueste: dann nie etwas Altes liefern.
                                 Von GitHub kommen sie unter der Kennung des Commits, im Cache liegen sie unter "main" (plainKey).
   - Icons, Manifest:            aus dem Cache, im Hintergrund aktualisieren
   Eine neue Version der Seite kommt erst in den Cache, wenn auch alle ihre Dateien da sind. So startet sie ohne Netz nie halb.
   Ausschalten: Seite mit ?nosw=1 oeffnen. */

const CACHE = "willi-v2";
const PAGE_LIMIT_MS = 1500, DATA_LIMIT_MS = 3000;

/* Gleich beim Einrichten die ganze Seite holen, damit schon der zweite Start ohne Netz klappt. */
self.addEventListener("install", (event) => {
  self.skipWaiting();
  const home = self.registration.scope;
  event.waitUntil(fetch(home, { cache: "no-store" }).then(res => (res.ok ? keepPage(home, res) : null)).catch(() => { /* kein Netz: beim naechsten Laden */ }));
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

const isDataFile = (u) => /\/data\/[^/]+\.json$/.test(u.pathname);
/* Daten von GitHub kommen unter der Kennung des Commits (/<40 Zeichen>/data/...). Abgelegt wird immer unter "main": dort sucht sie die Seite ohne Netz. */
const plainKey = (u) => u.origin + (u.hostname === "raw.githubusercontent.com" ? u.pathname.replace(/^((?:\/[^/]+){2})\/[0-9a-f]{40}\//, "$1/main/") : u.pathname);

async function keepFile(key, res) {
  const cache = await caches.open(CACHE);
  await cache.put(key, res);
}

const filesOf = (html, key) => [...html.matchAll(/(?:href|src)="((?:css|js)\/[^"?]+\?v=[^"]+)"/g)].map(m => new URL(m[1], key).href);

/** Neue Seite merken: erst alle Dateien dieser Version, dann die Seite selbst, dann alte Versionen wegraeumen */
async function keepPage(key, res) {
  const cache = await caches.open(CACHE), files = filesOf(await res.clone().text(), key);
  if (!files.length) return;
  await Promise.all(files.map(async (url) => {
    if (await cache.match(url)) return;
    const file = await fetch(url);
    if (!file.ok) throw new Error(`${file.status} ${url}`);
    await cache.put(url, file);
  }));
  const before = await cache.match(key);
  await cache.put(key, res);
  // Die Fassung davor laedt vielleicht gerade noch: ihre Dateien gehen erst beim naechsten Start weg. Vom Server kaeme unter der alten Adresse schon der neue Inhalt.
  const wanted = new Set([...files, ...(before ? filesOf(await before.text(), key) : [])]);
  for (const req of await cache.keys()) if ((/\.(?:js|css)\?v=/.test(req.url) && !wanted.has(req.url)) || /\/[0-9a-f]{40}\/data\//.test(req.url)) await cache.delete(req);
}

/* Die Seite selbst immer beim Server erfragen: im Browser-Cache liegt sie bis zu 10 Minuten in der alten Fassung, und die startet mit den neuen Dateien nicht. */
const askPage = (req) => fetch(req.url, { cache: "no-cache", credentials: "same-origin", redirect: "manual" });

function networkFirst(event, key, limitMs, keep) {
  const net = keep === keepPage ? askPage(event.request) : fetch(event.request);
  event.waitUntil(net.then(res => (res.ok ? keep(key, res.clone()) : null)).catch(() => { /* kein Netz: alter Stand bleibt */ }));
  event.respondWith((async () => {
    const cached = await (await caches.open(CACHE)).match(key);
    if (!cached) return net;
    const late = new Promise(r => setTimeout(r, limitMs, null));
    const res = await Promise.race([net.catch(() => null), late]);
    return res && (res.ok || (res.status === 404 && keep !== keepPage)) ? res : cached;      // die Seite selbst gibt es immer: 404 = Stoerung
  })());
}

function networkOnly(event, key) {
  const net = fetch(event.request);
  if (key) event.waitUntil(net.then(res => (res.ok ? keepFile(key, res.clone()) : null)).catch(() => { /* ignore */ }));
  event.respondWith(net);
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  const fresh = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()).catch(() => {}); return res; }).catch(() => null);
  return cached || (await fresh) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const rawData = url.hostname === "raw.githubusercontent.com" && isDataFile(url);
  if (!sameOrigin && !rawData) return;                                    // GitHub-API, CDN-Skripte usw. nicht anfassen
  const newest = url.searchParams.has("cb");
  if (rawData || isDataFile(url)) {
    if (newest) networkOnly(event, plainKey(url)); else networkFirst(event, plainKey(url), DATA_LIMIT_MS, keepFile);
    return;
  }
  if (req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith(".html")) {
    if (newest) networkOnly(event); else networkFirst(event, plainKey(url), PAGE_LIMIT_MS, keepPage);
    return;
  }
  event.respondWith(url.searchParams.has("v") ? cacheFirst(req) : staleWhileRevalidate(req));
});
