/* Knopf "Anpassen": die Karten einer Seite selbst verschieben.
   Die Seiten uebergeben ihre Karten mit fester Kennung an widgetCols(); die gemerkte Reihenfolge entscheidet, wo sie stehen.
   Gemerkt wird je Seite getrennt fuer schmal (Handy: eine Spalte) und breit (ab 1180 px: links und rechts).
   Besitzer: __plan.layout in den Eingaben, gilt auf allen Geraeten. Gaeste: nur auf ihrem Geraet (localStorage).
   Als Text gespeichert ("next,plan|sleep,note"): aendern zwei Geraete gleichzeitig, gilt eine Reihenfolge ganz und nicht ein Gemisch. */

const LAYOUT_WIDE = window.matchMedia("(min-width: 1180px)");
const LAYOUT_KEY = "willi_layout_v1";
const LAYOUT_LAST = {};            // Seite -> zuletzt gezeichnete Karten { left, right }, je [Kennung, Name, HTML]
const LAYOUT_FLOAT = { heute: "tomorrow", logins: "admin" };      // Karten, die von selbst wandern: "Morgen" steht abends weiter oben, der Freischalt-Code vorn, solange er fehlt
let LAYOUT_EDIT = null;            // { tab, wide, cols, leave }, solange "Anpassen" offen ist
let LAYOUT_DRAG = null;

function layoutAll() {
  if (canEdit()) return (loadOverrides().__plan || {}).layout || {};
  try { return JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {}; } catch { return {}; }
}
const layoutRead = (text) => (typeof text === "string" && text ? text.split("|").map(c => c.split(",").filter(Boolean)) : null);
const layoutText = (cols) => cols.map(c => c.join(",")).join("|");

/** Gemerkte Reihenfolge auf die Karten von heute anwenden: Unbekanntes faellt weg, Neues steht hinter seinem gewohnten Vorgaenger. */
function layoutMerge(saved, def) {
  if (!saved) return def.map(c => [...c]);
  const known = new Set(def.flat()), used = new Set();
  const cols = def.map((_, i) => (saved[i] || []).filter(k => known.has(k) && !used.has(k) && used.add(k)));
  def.forEach((c, i) => c.forEach((k, j) => {
    if (used.has(k)) return;
    const prev = c.slice(0, j).reverse().find(x => used.has(x)), at = prev ? cols.findIndex(x => x.includes(prev)) : i;
    cols[at].splice(prev ? cols[at].indexOf(prev) + 1 : 0, 0, k);
    used.add(k);
  }));
  return cols;
}

/** Spalten einer Seite. Ohne eigene Handy-Reihenfolge gilt dort die vom PC: erst links, dann rechts. */
function layoutCols(tab, wide, mine = layoutAll()[tab] || {}) {
  const { left, right, phone } = LAYOUT_LAST[tab], keys = (list) => list.map(w => w[0]), w = layoutRead(mine.w);
  return wide ? layoutMerge(w, [keys(left), keys(right)]) : layoutMerge(layoutRead(mine.p) || (w && [w.flat()]), [phone || [...keys(left), ...keys(right)]]);
}

/** Die zwei Spalten einer Seite. left/right: [[Kennung, Name, HTML], ...] in der gewohnten Reihenfolge.
    phone: gewohnte Reihenfolge am Handy als Kennungen, falls sie nicht "erst links, dann rechts" ist.
    Beim Anpassen bleibt die Seite unsichtbar stehen (css/layout.css): halb Getipptes und laufende Abfragen finden ihre Felder wieder. */
function widgetCols(tab, cls, left, right, phone) {
  LAYOUT_LAST[tab] = { left, right, phone };
  const html = new Map([...left, ...right].map(w => [w[0], w[2]])), cols = layoutCols(tab, LAYOUT_WIDE.matches);
  return `${LAYOUT_EDIT && LAYOUT_EDIT.tab === tab ? layoutEditorHtml() : ""}<div class="${cls}">${cols.map(c => `<div class="stack">${c.map(k => html.get(k)).join("")}</div>`).join("")}</div>
    <button type="button" class="lay-open" data-lay-open="${tab}">${icon("edit", 18)}<span>Anpassen</span></button>`;
}

/* ---------- Bearbeiten ---------- */

function layoutEditorHtml() {
  const { tab, wide, cols } = LAYOUT_EDIT, last = LAYOUT_LAST[tab], info = new Map([...last.left, ...last.right].map(w => [w[0], w])), page = (TABS.find(t => t.id === tab) || {}).label || "Seite";
  const btn = (move, ic, label, off) => `<button type="button" class="lay-btn" data-lay-move="${move}" aria-label="${escapeHtml(label)}"${off ? " disabled" : ""}>${icon(ic, 20)}</button>`;
  const tile = (k, i, list, side) => {
    const [, name, html] = info.get(k);
    return `<div class="lay-tile" data-w="${k}"><span class="lay-hold"><span class="lay-grip" aria-hidden="true"></span><span class="lay-name">${escapeHtml(name)}${String(html).trim() ? "" : "<small>gerade nicht zu sehen</small>"}</span></span>${btn("up", "down", `${name} nach oben`, !i)}${btn("down", "down", `${name} nach unten`, i === list.length - 1)}${wide ? btn("side", side ? "back" : "chevron", `${name} nach ${side ? "links" : "rechts"}`) : ""}</div>`;
  };
  return `<section class="lay" id="layout-edit" aria-label="${escapeHtml(page)} anpassen">
      <div class="card"><h2 class="card-title">${escapeHtml(page)} anpassen</h2><p class="card-note">Zieh die Karten dahin, wo du sie haben willst. Oder nimm die Pfeile.</p></div>
      <div class="lay-cols${wide ? " is-wide" : ""}">${cols.map((c, i) => `<div class="lay-col">${wide ? `<h3>${i ? "Rechts" : "Links"}</h3>` : ""}${c.map((k, n) => tile(k, n, c, i)).join("")}</div>`).join("")}</div>
      <button type="button" class="link-btn lay-reset" data-lay-act="reset">Wie am Anfang</button>
      <div class="lay-bar"><button type="button" class="btn-big" data-lay-act="cancel">Abbrechen</button><button type="button" class="btn-big is-primary" data-lay-act="save">Speichern</button></div>
    </section>`;
}

function layoutOpen(tab) {
  if (!LAYOUT_LAST[tab]) return;
  closeToast("layout");                                    // "Rueckgaengig" der vorigen Seite: sonst trifft es ein Finger, der hier etwas anderes will
  LAYOUT_EDIT = { tab, wide: LAYOUT_WIDE.matches, cols: layoutCols(tab, LAYOUT_WIDE.matches), leave: backLayer(() => layoutClose()) };
  renderTab(tab);
  window.scrollTo({ top: 0 });
}
/** Bearbeiten beenden, ohne etwas zu speichern */
function layoutClose() {
  if (!LAYOUT_EDIT) return;
  const { tab, leave } = LAYOUT_EDIT;
  layoutDrop(false);
  LAYOUT_EDIT = null;
  leave();
  const box = document.getElementById("layout-edit");
  if (box) box.remove();                                   // auch wenn schon eine andere Seite offen ist: sonst liegen zwei Kachel-Listen herum
  renderTab(tab);
  window.scrollTo({ top: 0 });
}
function layoutSave() {
  const { tab, wide, cols } = LAYOUT_EDIT, key = wide ? "w" : "p", page = (TABS.find(t => t.id === tab) || {}).label || "Die Seite";
  // Steht die wandernde Karte an ihrem gewohnten Platz, wird ihre Stelle nicht gemerkt: dann wandert sie weiter.
  const free = cols.map(c => c.filter(k => k !== LAYOUT_FLOAT[tab])), order = layoutText(layoutText(layoutMerge(free, layoutCols(tab, wide, {}))) === layoutText(cols) ? free : cols);
  const put = (all) => {                                   // steht es sowieso schon so, wird nichts gemerkt
    const { [key]: _, ...rest } = all[tab] || {}, mine = layoutText(layoutCols(tab, wide, rest)) === layoutText(cols) ? rest : { ...rest, [key]: order }, next = { ...all, [tab]: mine };
    if (!Object.keys(mine).length) delete next[tab];
    return next;
  };
  layoutClose();
  const title = "Gespeichert", text = `„${page}“ bleibt jetzt so.`;
  if (canEdit()) {
    editOverrides({ plan: false, key: "layout", title, text }, o => {
      o.__plan = o.__plan || { version: 1 };
      const next = put(o.__plan.layout || {});
      if (Object.keys(next).length) o.__plan.layout = next; else delete o.__plan.layout;
    });
    return;
  }
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(put(layoutAll()))); } catch { /* voll oder gesperrt */ }
  renderTab(tab);
  toast({ kind: "ok", key: "layout", title, text });
}

/** Ein Tipp auf einen Pfeil */
function layoutStep(btn) {
  const k = btn.closest(".lay-tile").dataset.w, cols = LAYOUT_EDIT.cols, c = cols.findIndex(x => x.includes(k)), i = cols[c].indexOf(k), move = btn.dataset.layMove;
  cols[c].splice(i, 1);
  if (move === "side") cols[1 - c].splice(Math.min(i, cols[1 - c].length), 0, k); else cols[c].splice(Math.max(0, i + (move === "up" ? -1 : 1)), 0, k);
  renderTab(LAYOUT_EDIT.tab);
  const tile = document.querySelector(`.lay-tile[data-w="${k}"]`), again = tile && (tile.querySelector(`[data-lay-move="${move}"]:not(:disabled)`) || tile);      // am Ende angekommen: nicht auf den Gegenpfeil springen, sonst schiebt der naechste Druck sie zurueck
  if (tile) { tile.classList.add("is-moved"); tile.scrollIntoView({ block: "nearest" }); }
  if (again && again === tile) tile.tabIndex = -1;
  if (again) again.focus({ preventScroll: true });
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-lay-open], [data-lay-act], [data-lay-move]");
  if (!b) return;
  if (b.dataset.layOpen !== undefined) { if (!LAYOUT_EDIT) layoutOpen(b.dataset.layOpen || ACTIVE_TAB); return; }      // oben in der Leiste: die offene Seite
  if (!LAYOUT_EDIT) return;
  if (b.dataset.layMove) layoutStep(b);
  else if (b.dataset.layAct === "save") layoutSave();
  else if (b.dataset.layAct === "cancel") layoutClose();
  else { LAYOUT_EDIT.cols = layoutCols(LAYOUT_EDIT.tab, LAYOUT_EDIT.wide, {}); renderTab(LAYOUT_EDIT.tab); }
});
document.addEventListener("willi:tab", (e) => { if (LAYOUT_EDIT && e.detail.tab !== LAYOUT_EDIT.tab) layoutClose(); });
LAYOUT_WIDE.addEventListener("change", () => {             // Fenster groesser gezogen, iPad gedreht
  if (LAYOUT_EDIT) layoutClose();
  markAllTabsStale();
  renderTab(ACTIVE_TAB);
});

/* ---------- Ziehen (Maus und Finger) ----------
   Die Kachel selbst bleibt bis zum Loslassen an ihrem Platz: Wird das angefasste Element mitten im Ziehen umgehaengt, kommen am iPhone keine Bewegungen mehr an. */

document.addEventListener("pointerdown", (e) => {
  const tile = LAYOUT_EDIT && !LAYOUT_DRAG && e.button === 0 && e.target.closest && e.target.closest(".lay-hold") && e.target.closest(".lay-tile");
  if (!tile) return;
  e.preventDefault();
  // Groessere Schrift ist ein zoom auf der Seite. Manche Browser geben Kanten darin ungezoomt an: rect rechnet auf die Stelle des Fingers um.
  const main = tile.closest(".main-col") || tile, zoom = parseFloat(getComputedStyle(main).zoom) || 1, k = Math.abs(main.getBoundingClientRect().width / (main.offsetWidth || 1) - zoom) < .02 ? 1 : zoom;
  const rect = (el) => { const b = el.getBoundingClientRect(); return { left: b.left * k, right: b.right * k, top: b.top * k, height: b.height * k }; };
  const r = rect(tile), ghost = tile.cloneNode(true), mark = document.createElement("div");
  ghost.classList.add("lay-ghost");
  ghost.style.width = `${tile.offsetWidth}px`;
  ghost.style.zoom = zoom;
  mark.className = "lay-mark";
  document.body.append(ghost);
  tile.classList.add("is-dragged");
  LAYOUT_DRAG = { id: e.pointerId, tile, ghost, mark, rect, zoom, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, lo: e.clientY, hi: e.clientY };
  layoutDragTo();
  requestAnimationFrame(layoutDragScroll);
});
document.addEventListener("pointermove", (e) => {
  if (!LAYOUT_DRAG || e.pointerId !== LAYOUT_DRAG.id) return;
  LAYOUT_DRAG.x = e.clientX;
  LAYOUT_DRAG.y = e.clientY;
  layoutDragTo();
});
document.addEventListener("pointerup", (e) => { if (LAYOUT_DRAG && e.pointerId === LAYOUT_DRAG.id) layoutDrop(true); });
document.addEventListener("pointercancel", (e) => { if (LAYOUT_DRAG && e.pointerId === LAYOUT_DRAG.id) layoutDrop(false); });

/** Kachel unter den Finger, Strich dahin, wo sie landen wuerde */
function layoutDragTo() {
  const d = LAYOUT_DRAG, away = (r) => Math.max(r.left - d.x, d.x - r.right, 0);
  d.ghost.style.transform = `translate(${Math.round((d.x - d.dx) / d.zoom)}px, ${Math.round((d.y - d.dy) / d.zoom)}px)`;
  const col = [...document.querySelectorAll(".lay-col")].map(el => [el, away(d.rect(el))]).sort((a, b) => a[1] - b[1])[0];
  if (!col) return;
  const next = [...col[0].querySelectorAll(".lay-tile")].find(t => { const r = d.rect(t); return t !== d.tile && d.y < r.top + r.height / 2; });
  if (next) next.before(d.mark); else col[0].append(d.mark);
}
/** Am oberen und unteren Rand laeuft die Seite mit, aber erst, wenn sich der Finger dorthin bewegt */
function layoutDragScroll() {
  const d = LAYOUT_DRAG;
  if (!d) return;
  if (!d.tile.isConnected) { layoutDrop(false); return; }   // Seite wurde neu gezeichnet: am iPhone kommt das Loslassen dann nicht mehr an, die Kachel hinge fest
  d.lo = Math.min(d.lo, d.y); d.hi = Math.max(d.hi, d.y);
  const by = d.y < 100 && d.y < d.hi - 8 ? -9 : d.y > window.innerHeight - 150 && d.y > d.lo + 8 ? 9 : 0, before = window.scrollY;
  if (by) window.scrollBy(0, by);
  if (window.scrollY !== before) layoutDragTo();
  requestAnimationFrame(layoutDragScroll);
}
function layoutDrop(keep) {
  const d = LAYOUT_DRAG;
  if (!d) return;
  LAYOUT_DRAG = null;
  d.ghost.remove();
  d.tile.classList.remove("is-dragged");
  if (keep && d.mark.isConnected && d.tile.isConnected) {
    d.mark.replaceWith(d.tile);
    LAYOUT_EDIT.cols = [...document.querySelectorAll(".lay-col")].map(c => [...c.querySelectorAll(".lay-tile")].map(t => t.dataset.w));
    renderTab(LAYOUT_EDIT.tab);
  } else d.mark.remove();
}
