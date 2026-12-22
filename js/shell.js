/* ---------------------------------------------------------------------------
   Rahmen der Seite: Navigation, Kopfzeile mit Datenstand, Meldungen (Toasts),
   Blaetter (Sheets) und das Zeichnen der Tabs.

   Gezeichnet wird immer nur der sichtbare Tab. Alle anderen gelten danach als veraltet und werden beim
   Oeffnen neu gezeichnet - das macht jedes Antippen auf dem Handy deutlich schneller.
   --------------------------------------------------------------------------- */

/** Ruhiger Modus oder "weniger Bewegung" am Geraet: nichts bewegt sich von selbst */
function calmMotion() {
  return document.documentElement.classList.contains("th-calm") || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/* ---------- Tabs und Navigation ---------- */

const TABS = [
  { id: "heute", label: "Heute", icon: "sun", group: "Training", hint: "Was heute ansteht" },
  { id: "woche", label: "Woche", icon: "calendar", group: "Training", hint: "Alle Wochen bis zum Wettkampf" },
  { id: "kraft", label: "Kraft", icon: "strength", group: "Training", hint: "Übungen, Gewichte, Trainings-Modus" },
  { id: "ernaehrung", label: "Ernährung", short: "Essen", icon: "food", group: "Training", owner: true, hint: "Ziele und Mahlzeiten für den Tag" },
  { id: "coach", label: "Coach", icon: "coach", group: "Training", owner: true, hint: "Einschätzung, Fragen, krank melden" },
  { id: "performance", label: "Performance", short: "Werte", icon: "chart", group: "Auswertung", hint: "Tempo, VO₂max, Schuhe, FTP" },
  { id: "verlauf", label: "Verlauf", icon: "clock", group: "Auswertung", owner: true, hint: "Deine letzten Einheiten" },
  { id: "dienstplan", label: "Dienstplan", short: "Dienst", icon: "clipboard", group: "Verwaltung", owner: true, hint: "PDF einlesen, Schichten, Termine, Plan-Einstellungen" },
  { id: "planaenderungen", label: "Anfragen", icon: "inbox", group: "Verwaltung", owner: true, hint: "Wünsche von Freunden" },
  { id: "logins", label: "Logins", icon: "key", group: "Verwaltung", owner: true, hint: "Wer deine Seite sehen darf" },
];
const DEFAULT_FAVS = ["heute", "woche", "kraft", "ernaehrung"];

let ACTIVE_TAB = "heute";

const TAB_ALIAS = { anfragen: "planaenderungen", essen: "ernaehrung", dienst: "dienstplan", werte: "performance" };
const tabId = (id) => TAB_ALIAS[id] || id;

function tabAllowed(id) {
  const t = TABS.find(x => x.id === tabId(id));
  return !!t && (!t.owner || typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE === "owner");
}

/** Die vier Tabs in der unteren Leiste (in den Einstellungen waehlbar); fuer Gaeste nur die erlaubten. */
function favTabs() {
  const saved = window.FX && window.FX.get("fav");
  const list = [...new Set(Array.isArray(saved) ? saved : DEFAULT_FAVS)].filter(id => TABS.some(t => t.id === id) && tabAllowed(id));
  if (Array.isArray(saved) && list.length >= 2) return list.slice(0, 4);      // selbst gewaehlt: abgewaehlte Seiten nicht wieder auffuellen
  [...DEFAULT_FAVS, ...TABS.map(t => t.id)].forEach(id => { if (list.length < 4 && tabAllowed(id) && !list.includes(id)) list.push(id); });
  return list.slice(0, 4);
}

function renderNav() {
  const side = document.getElementById("sport-nav"), bottom = document.getElementById("bottomnav-row");
  if (side) {
    let group = "";
    side.innerHTML = TABS.filter(t => tabAllowed(t.id)).map(t => {
      const head = t.group !== group ? `<div class="nav-group">${escapeHtml(t.group)}</div>` : "";
      group = t.group;
      return `${head}<button type="button" class="nav-item" data-tab="${t.id}"><span class="nav-icon">${icon(t.icon, 20)}</span><span>${escapeHtml(t.label)}</span></button>`;
    }).join("");
  }
  if (bottom) {
    bottom.innerHTML = favTabs().map(id => {
      const t = TABS.find(x => x.id === id);
      return `<button type="button" class="bn-item" data-tab="${t.id}"><span class="nav-icon">${icon(t.icon, 23)}</span><span>${escapeHtml(t.short || t.label)}</span></button>`;
    }).join("") + `<button type="button" class="bn-item" id="bn-more" aria-haspopup="dialog"><span class="nav-icon">${icon("more", 23)}</span><span>Mehr</span></button>`;
  }
  markActiveTab();
}

function markActiveTab() {
  let hit = false;
  document.querySelectorAll("[data-tab]").forEach(b => {
    const on = b.dataset.tab === ACTIVE_TAB;
    b.classList.toggle("is-active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    if (on && b.classList.contains("bn-item")) hit = true;
  });
  const more = document.getElementById("bn-more");
  if (more) more.classList.toggle("is-active", !hit);
  document.querySelectorAll("[data-tab-panel]").forEach(p => p.classList.toggle("is-active", p.dataset.tabPanel === ACTIVE_TAB));
  const t = TABS.find(x => x.id === ACTIVE_TAB), title = document.getElementById("topbar-title");
  if (title && t) title.textContent = t.label;
  document.documentElement.dataset.activeTab = ACTIVE_TAB;      // nicht data-tab: darauf hoeren die Klicks
}

/** Netzwerk-Aufrufe eines Tabs erst ausfuehren, wenn der Tab offen ist. */
const DEFERRED_TAB_LOADS = {};
function deferTabLoad(tab, fn) {
  tab = tabId(tab);
  if (ACTIVE_TAB === tab) fn(); else DEFERRED_TAB_LOADS[tab] = fn;
}

const tabUrl = (id) => (id === "heute" ? location.pathname + location.search : "#" + id);

function openTab(id) {
  id = tabId(id);
  if (!tabAllowed(id)) return;
  const again = ACTIVE_TAB === id;
  ACTIVE_TAB = id;
  markActiveTab();
  try { history.replaceState(history.state, "", tabUrl(id)); } catch { /* ignore */ }
  if (STALE_TABS.has(id)) renderTab(id);
  const pending = DEFERRED_TAB_LOADS[id];
  if (pending) { delete DEFERRED_TAB_LOADS[id]; pending(); }
  window.scrollTo({ top: 0, behavior: again && !calmMotion() ? "smooth" : "auto" });
  document.dispatchEvent(new CustomEvent("willi:tab", { detail: { tab: id, again } }));
}

/** Nach dem Anmelden: Navigation zur Rolle passend, gemerkter Tab (nach einem Neuladen) wieder offen. */
function startTab() {
  const wish = tabId(location.hash.replace("#", ""));
  ACTIVE_TAB = wish && tabAllowed(wish) ? wish : "heute";
  renderNav();
}

/** "Mehr": alle weiteren Seiten, Einstellungen, Synchronisieren, Abmelden */
function openMore() {
  const rest = TABS.filter(t => tabAllowed(t.id) && !favTabs().includes(t.id));
  const owner = typeof CURRENT_ROLE === "undefined" || CURRENT_ROLE === "owner";
  const row = (attrs, ic, label, hint, cls = "") => `<button type="button" class="more-row ${cls}" ${attrs}>${icon(ic, 22)}<span class="more-text"><b>${escapeHtml(label)}</b>${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</span>${icon("chevron", 16)}</button>`;
  openSheet({
    title: "Mehr",
    html: `<div class="more-list">
        ${rest.map(t => row(`data-more-tab="${t.id}"`, t.icon, t.label, t.hint, t.id === ACTIVE_TAB ? "is-active" : "")).join("")}
      </div>
      <div class="more-list">
        ${row('data-more="settings"', "settings", "Einstellungen", "Design, Farben, Schriftgröße")}
        ${owner ? row('data-more="sync"', "sync", "Jetzt synchronisieren", syncStateText().long) : ""}
        ${typeof IS_HOSTED !== "undefined" && IS_HOSTED ? row('data-more="logout"', "logout", "Abmelden", accountLabel()) : ""}
      </div>`,
    onMount(el, close) {
      el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-more-tab], [data-more]");
        if (!b) return;
        close();
        if (b.dataset.moreTab) openTab(b.dataset.moreTab);
        else if (b.dataset.more === "settings" && window.FX && window.FX.open) window.FX.open();
        else if (b.dataset.more === "sync") startManualSync();
        else if (b.dataset.more === "logout" && typeof logoutNow === "function") logoutNow();
      });
    },
  });
}

function accountLabel() {
  if (typeof CURRENT_ROLE !== "undefined" && CURRENT_ROLE === "viewer") return `Angemeldet als ${CURRENT_USERNAME || "Gast"}`;
  return `Angemeldet als ${(typeof CURRENT_USERNAME !== "undefined" && CURRENT_USERNAME) || "Besitzer"}`;
}

document.addEventListener("click", (e) => {
  const t = e.target.closest ? e.target.closest("[data-tab]") : null;
  if (t && t.dataset.tab) { openTab(t.dataset.tab); return; }
  if (!e.target.closest) return;
  if (e.target.closest("#bn-more")) { openMore(); return; }
  if (e.target.closest("#topbar-settings")) { if (window.FX && window.FX.open) window.FX.open(); return; }
  if (e.target.closest("#sync-chip")) onSyncChip();
});

/* ---------- Tabs zeichnen ---------- */

const STALE_TABS = new Set();
const TAB_RENDER = {
  heute: d => renderHeute(d),
  woche: d => renderWoche(d),
  kraft: d => renderKraft(d),
  ernaehrung: d => renderErnaehrung(d),
  performance: d => renderPerformance(d),
  verlauf: d => renderVerlauf(d),
  coach: d => renderCoach(d),
  dienstplan: () => renderDienstplan(),
  planaenderungen: d => renderPlanaenderungen(d),
  logins: () => renderLogins(),
};

/** Einen Tab neu zeichnen: sichtbar = sofort, sonst beim naechsten Oeffnen. Ein Fehler betrifft nur diesen Tab. */
function renderTab(id) {
  id = tabId(id);
  if (id !== ACTIVE_TAB) { STALE_TABS.add(id); return; }
  if (!APP_DATA || !TAB_RENDER[id] || !tabAllowed(id)) return;
  STALE_TABS.delete(id);
  const panel = document.getElementById("tab-" + id);
  redraw(panel, () => {
    try {
      TAB_RENDER[id](APP_DATA);
    } catch (err) {
      console.error(`Tab ${id}:`, err);
      panel.innerHTML = `<div class="card accent-amber"><div class="card-head"><span class="card-title">Hier ist etwas schiefgelaufen</span></div>
        <div class="card-note">Die anderen Seiten funktionieren weiter. (${escapeHtml(String((err && err.message) || err))})</div>
        <button type="button" class="btn-small" data-retry-tab="${id}" style="margin-top:10px;">Nochmal versuchen</button></div>`;
    }
  });
}
function markAllTabsStale() { TABS.forEach(t => STALE_TABS.add(t.id)); }
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-retry-tab]"); if (b) renderTab(b.dataset.retryTab); });

/* Neu zeichnen, ohne etwas zu verlieren: halb Getipptes, Fokus, aufgeklappte Bereiche und die Stelle auf dem Bildschirm bleiben.
   Felder werden ueber id, data-keep oder (in Listen) ueber data-keep-scope="…" am umgebenden Element wiedererkannt. */

function fieldKey(el) {
  if (el.id) return "#" + el.id + (el.dataset.date || "");             // Notizfeld eines anderen Tages = anderes Feld
  if (el.dataset.keep) return "k:" + el.dataset.keep;
  const scope = el.closest("[data-keep-scope]");
  if (!scope) return null;
  const same = [...scope.querySelectorAll(el.tagName)].filter(x => x.className === el.className && x.type === el.type);
  return `s:${scope.dataset.keepScope}|${el.tagName}|${el.type}|${el.className}|${same.indexOf(el)}`;
}
const fieldIsCheck = (el) => el.type === "checkbox" || el.type === "radio";
function fieldDefault(el) {
  if (fieldIsCheck(el)) return el.defaultChecked;
  if (el.tagName === "SELECT") { const o = [...el.options].find(x => x.defaultSelected) || el.options[0]; return o ? o.value : ""; }
  return el.defaultValue;
}
const fieldValue = (el) => (fieldIsCheck(el) ? el.checked : el.value);
const FIELD_SEL = "input:not([type=file]):not([type=password]):not([type=button]):not([type=color]), textarea, select";

/** Formular wurde uebernommen: Inhalte nicht mehr als "halb getippt" behandeln (sonst stehen sie nach dem Neuzeichnen wieder da). */
function fieldsDone(root) {
  if (!root) return;
  const list = root.matches && root.matches(FIELD_SEL) ? [root] : [...root.querySelectorAll(FIELD_SEL)];
  list.forEach(el => { el.dataset.done = "1"; });
}
document.addEventListener("input", (e) => { if (e.target && e.target.dataset && e.target.dataset.done) delete e.target.dataset.done; }, true);

const anchorKeyOf = (el) => (el.dataset.ukey ? `[data-ukey="${CSS.escape(el.dataset.ukey)}"]` : el.dataset.anchor ? `[data-anchor="${CSS.escape(el.dataset.anchor)}"]` : el.id ? "#" + CSS.escape(el.id) : null);
let LAST_TAP = null;
document.addEventListener("pointerdown", (e) => {
  const el = e.target.closest ? e.target.closest("[data-ukey], [data-anchor], .card[id]") : null;
  LAST_TAP = el ? { sel: anchorKeyOf(el), at: Date.now() } : null;
}, { capture: true, passive: true });

/** Knopf nach dem Neuzeichnen wiederfinden (Tastatur: der Fokus soll nicht an den Seitenanfang springen) */
function buttonSel(el) {
  if (el.id) return "#" + CSS.escape(el.id);
  if (el.tagName === "SUMMARY" && el.parentElement.dataset.ukey) return `[data-ukey="${CSS.escape(el.parentElement.dataset.ukey)}"] > summary`;
  const data = [...el.attributes].filter(a => a.name.startsWith("data-")).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
  return data ? el.tagName.toLowerCase() + data : null;
}

function redraw(root, fn) {
  if (!root) { fn(); return; }
  const visible = root.classList.contains("is-active") && window.scrollY > 0;
  // halb Getipptes
  const typed = new Map();
  root.querySelectorAll(FIELD_SEL).forEach(el => {
    if (el.dataset.done) return;
    const key = fieldKey(el);
    if (key && fieldValue(el) !== fieldDefault(el)) typed.set(key, { value: fieldValue(el), def: fieldDefault(el) });
  });
  const ae = document.activeElement;
  let focus = null;
  if (ae && ae !== document.body && root.contains(ae)) {
    const key = ae.matches(FIELD_SEL) ? fieldKey(ae) : null;
    if (!key) focus = { sel: buttonSel(ae) };
    if (key) { focus = { key }; try { focus.a = ae.selectionStart; focus.b = ae.selectionEnd; } catch { /* z. B. number-Felder */ } }
  }
  // aufgeklappte Bereiche
  const open = new Map();
  root.querySelectorAll("details[data-dkey], details[id]").forEach(d => open.set(d.dataset.dkey || "#" + d.id, d.open));
  // Bezugspunkt fuer die Bildschirmposition: zuletzt angetippt, sonst das erste sichtbare Element
  let anchor = null;
  if (visible) {
    const pick = (el) => { const sel = anchorKeyOf(el); return sel ? { sel, top: el.getBoundingClientRect().top } : null; };
    if (LAST_TAP && LAST_TAP.sel && Date.now() - LAST_TAP.at < 4000) { const el = root.querySelector(LAST_TAP.sel); if (el) anchor = pick(el); }
    if (!anchor) {
      const el = [...root.querySelectorAll("[data-ukey], [data-anchor], .card[id]")].find(x => { const r = x.getBoundingClientRect(); return r.height > 0 && r.bottom > 60 && r.top < innerHeight; });
      if (el) anchor = pick(el);
    }
  }

  fn();

  if (open.size) root.querySelectorAll("details[data-dkey], details[id]").forEach(d => { const k = d.dataset.dkey || "#" + d.id; if (open.has(k)) d.open = open.get(k); });
  if (focus && focus.sel) { const el = root.querySelector(focus.sel); if (el) el.focus({ preventScroll: true }); }
  if (typed.size || (focus && focus.key)) {
    root.querySelectorAll(FIELD_SEL).forEach(el => {
      const key = fieldKey(el);
      if (!key) return;
      const t = typed.get(key);
      if (t && t.def === fieldDefault(el)) { if (fieldIsCheck(el)) el.checked = t.value; else el.value = t.value; }
      if (focus && focus.key === key) {
        el.focus({ preventScroll: true });
        if (focus.a != null) { try { el.setSelectionRange(focus.a, focus.b); } catch { /* ignore */ } }
      }
    });
  }
  if (anchor) {
    const el = root.querySelector(anchor.sel);
    if (el) { const d = el.getBoundingClientRect().top - anchor.top; if (Math.abs(d) > 1) window.scrollBy(0, d); }
  }
}

/* ---------- Meldungen (Toasts): unten ueber der Leiste ---------- */

const TOASTS = [];
const TOAST_ICON = { ok: "check", info: "info", warn: "warn", error: "warn" };

/** toast({title, text, kind, ms, undo, action:{label, fn}, key, busy, html}) -> {close} */
function toast(opts) {
  const o = { kind: "info", ...opts };
  let box = document.getElementById("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    box.className = "toasts";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  const old = o.key ? TOASTS.find(t => t.key === o.key) : null;
  const el = old ? old.el : document.createElement("div");
  if (old) clearTimeout(old.timer);
  el.className = `toast toast-${o.kind}${o.busy ? " is-busy" : ""}`;
  el.innerHTML = `
    <span class="toast-ic">${o.busy ? '<i class="spin"></i>' : icon(TOAST_ICON[o.kind] || "info", 20)}</span>
    <div class="toast-text">${o.html || `${o.title ? `<div class="title">${escapeHtml(o.title)}</div>` : ""}${o.text ? `<div>${escapeHtml(o.text)}</div>` : ""}`}</div>
    ${o.undo ? `<button type="button" class="toast-btn" data-toast="undo">${icon("undo", 18)}Rückgängig</button>` : ""}
    ${o.action ? `<button type="button" class="toast-btn" data-toast="action">${escapeHtml(o.action.label)}</button>` : ""}
    <button type="button" class="toast-x" data-toast="close" aria-label="Meldung schließen">${icon("close", 18)}</button>`;
  const entry = old || { el, key: o.key };
  entry.close = () => { clearTimeout(entry.timer); const i = TOASTS.indexOf(entry); if (i >= 0) TOASTS.splice(i, 1); el.remove(); };
  el.onclick = (e) => {
    const b = e.target.closest("[data-toast]");
    if (!b) return;
    entry.close();
    if (b.dataset.toast === "undo") o.undo();
    if (b.dataset.toast === "action") o.action.fn();
  };
  if (!old) { TOASTS.push(entry); box.appendChild(el); }
  while (TOASTS.length > 3) TOASTS[0].close();
  const ms = o.ms || (o.busy ? 240000 : o.undo ? 9000 : o.kind === "ok" ? 4000 : o.kind === "info" ? 6000 : 11000);
  entry.timer = setTimeout(entry.close, ms);
  return entry;
}
function closeToast(key) { const t = TOASTS.find(x => x.key === key); if (t) t.close(); }

/** Alte Aufrufe mit fertigem HTML */

/* ---------- Zurueck-Taste ----------
   Solange ein Blatt oder die Einstellungen offen sind, liegt ein Eintrag im Verlauf: "Zurueck" schliesst dann das oberste
   Fenster statt der ganzen App. Der Trainings-Modus hat seinen eigenen Eintrag (js/workout.js). */

const BACK_LAYERS = [];
let BACK_SKIP = false;
try { history.scrollRestoration = "manual"; } catch { /* ignore */ }          // sonst springt die Seite beim Schliessen
const backState = (key) => !!(history.state && history.state[key]);
function backPush() { try { if (!backState("sheet") && !backState("workout")) history.pushState({ sheet: 1 }, "", location.href); } catch { /* ignore */ } }

/** Fenster anmelden; die Rueckgabe beim Schliessen aufrufen */
function backLayer(close) {
  const layer = { close };
  BACK_LAYERS.push(layer);
  backPush();
  return () => {
    const i = BACK_LAYERS.indexOf(layer);
    if (i < 0) return;
    BACK_LAYERS.splice(i, 1);
    setTimeout(() => {                                               // erst schauen, ob gleich das naechste Fenster aufgeht
      if (BACK_LAYERS.length || BACK_SKIP || !backState("sheet")) return;
      BACK_SKIP = true;
      history.back();
    }, 0);
  };
}
window.addEventListener("popstate", (e) => {
  if (BACK_SKIP) {
    BACK_SKIP = false;
    e.stopImmediatePropagation();
    try { history.replaceState(history.state, "", tabUrl(ACTIVE_TAB)); } catch { /* ignore */ }
    if (BACK_LAYERS.length) backPush();
    return;
  }
  if (!BACK_LAYERS.length || (window.Workout && window.Workout.isOpen())) return;
  e.stopImmediatePropagation();
  BACK_LAYERS[BACK_LAYERS.length - 1].close();
  if (BACK_LAYERS.length) backPush();
});

/* ---------- Blatt von unten (Handy) bzw. Fenster (PC) ---------- */

function openSheet({ title = "", html = "", onMount, onClose, cls = "" }) {
  const back = document.activeElement;
  const wrap = document.createElement("div");
  wrap.className = `sheet-wrap ${cls}`;
  wrap.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="sheet-head"><span class="sheet-title">${escapeHtml(title)}</span><button type="button" class="icon-btn" data-sheet-close aria-label="Schließen">${icon("close", 22)}</button></div>
      <div class="sheet-body">${html}</div>
    </div>`;
  const shell = document.querySelector(".shell");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    release();
    document.removeEventListener("keydown", onKey, true);
    wrap.remove();
    if (!document.querySelector(".sheet-wrap")) { document.body.classList.remove("sheet-open"); if (shell) shell.inert = false; }
    if (onClose) onClose();
    if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === "Escape" && wrap === [...document.querySelectorAll(".sheet-wrap")].pop()) { e.stopPropagation(); close(); } };
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-sheet-close]")) close(); });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(wrap);
  const release = backLayer(close);
  document.body.classList.add("sheet-open");
  if (shell) shell.inert = true;
  const el = wrap.querySelector(".sheet-body");
  if (onMount) onMount(el, close);
  const first = wrap.querySelector("[data-autofocus]") || wrap.querySelector("[data-sheet-close]");
  if (first) first.focus({ preventScroll: true });
  return { el, close };
}

/** Rueckfrage mit zwei grossen Knoepfen statt confirm(). */
function confirmSheet({ title, text = "", ok = "Ja", cancel = "Abbrechen", danger = false }) {
  return new Promise(resolve => {
    let answer = false;
    openSheet({
      title, cls: "is-confirm",
      html: `${text ? `<p class="sheet-text">${escapeHtml(text)}</p>` : ""}
        <div class="sheet-actions"><button type="button" class="btn-big ${danger ? "is-danger" : "is-primary"}" data-yes>${escapeHtml(ok)}</button><button type="button" class="btn-big" data-no>${escapeHtml(cancel)}</button></div>`,
      onMount(el, close) {
        el.querySelector("[data-yes]").addEventListener("click", () => { answer = true; close(); });
        el.querySelector("[data-no]").addEventListener("click", close);
      },
      onClose: () => resolve(answer),
    });
  });
}

/* ---------- Datenstand oben rechts: gespeichert? wie alt? laeuft ein Sync? ---------- */

const SYNC_UI = { running: 0, loading: false, iso: null, offline: false };

function syncStateText() {
  const st = typeof storeStatus === "function" ? storeStatus() : { state: "saved" };
  const d = SYNC_UI.iso ? new Date(SYNC_UI.iso) : null;
  const ok = d && !Number.isNaN(d.getTime());
  const ageMin = ok ? Math.max(0, Math.round((Date.now() - d.getTime()) / 60000)) : null;
  const age = ageMin == null ? "" : ageMin < 1 ? "gerade eben" : ageMin < 60 ? `vor ${ageMin} min` : ageMin < 48 * 60 ? `vor ${Math.round(ageMin / 60)} h` : `vor ${Math.round(ageMin / 1440)} Tagen`;
  const stand = ok ? `Garmin-Daten von ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr (${age})` : "Noch keine Daten";
  if (st.state === "offline" || SYNC_UI.offline) return { tone: "warn", short: "Offline", long: st.state === "offline" ? st.text : `Kein Netz. ${stand}` };
  if (st.state === "error") return { tone: "warn", short: "Nicht gespeichert", long: st.text };
  if (SYNC_UI.running) return { tone: "busy", short: "Lädt …", long: "Holt neue Daten von Garmin, dauert 1–2 Minuten" };
  if (SYNC_UI.loading) return { tone: "busy", short: "Lädt …", long: `Schaut nach neueren Daten. ${stand}` };
  if (st.state === "pending" || st.state === "saving") return { tone: "busy", short: "Speichert …", long: st.text };
  if (ageMin != null && ageMin > 12 * 60) return { tone: "warn", short: age, long: `${stand}. Antippen zum Aktualisieren.` };
  if (typeof PRISTINE_DATA !== "undefined" && PRISTINE_DATA && PRISTINE_DATA.garminError) return { tone: "warn", short: age || "Garmin?", long: `Garmin antwortet gerade nicht, der Plan ist aktuell. ${stand}` };
  return { tone: "ok", short: age || "Bereit", long: stand };
}

function updateSyncChip() {
  const chip = document.getElementById("sync-chip");
  if (!chip) return;
  const s = syncStateText();
  chip.hidden = !(typeof IS_HOSTED !== "undefined" && IS_HOSTED) && !SYNC_UI.iso;
  chip.dataset.tone = s.tone;
  chip.innerHTML = `${s.tone === "busy" ? '<i class="spin"></i>' : `<i class="dot"></i>`}<span>${escapeHtml(s.short)}</span>`;
  chip.title = s.long;
  chip.setAttribute("aria-label", s.long);
}
document.addEventListener("willi:store", updateSyncChip);
setInterval(updateSyncChip, 30000);

function onSyncChip() {
  const s = syncStateText();
  const st = typeof storeStatus === "function" ? storeStatus().state : "saved";
  if (st === "offline" || st === "error") {
    toast({ key: "stand", kind: "warn", title: "Noch nicht auf dem Server", text: "Deine Eingaben sind auf diesem Gerät gesichert. Ich versuche es jetzt nochmal." });
    if (typeof storeKick === "function") storeKick(0);
    return;
  }
  if (SYNC_UI.running) { toast({ key: "stand", title: "Läuft gerade", text: s.long }); return; }
  if (typeof canEdit === "function" && !canEdit()) { toast({ key: "stand", title: "Stand der Daten", text: s.long }); return; }
  startManualSync();
}

/* ---------- Tastatur: Klick-Flaechen mit role=button ---------- */
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target && e.target.getAttribute && e.target.getAttribute("role") === "button" && !/^(BUTTON|A|SUMMARY)$/.test(e.target.tagName)) {
    e.preventDefault();
    e.target.click();
  }
});
