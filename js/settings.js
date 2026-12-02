/* ---------------------------------------------------------------------------
   Einstellungen (Zahnrad): Optik und Effekte ein- und ausschalten.
   Gespeichert nur auf diesem Geraet (localStorage). Die Schalter setzen Klassen
   am <html>-Element, die CSS und fx.js auswerten.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  const KEY = "willi_fx_v1";
  const DEFAULTS = { glow: "strong", aurora: true, hover: true, tabfx: true, countup: true, charts: true, cards: true, arrows: true };

  const ITEMS = [
    { key: "aurora", label: "Farbwolken im Hintergrund", hint: "Weiche, langsam wandernde Farben hinter den Karten." },
    { key: "hover", label: "Hover-Fenster", hint: "Mit der Maus über eine Einheit fahren zeigt Details, ohne zu klicken (nur am PC)." },
    { key: "tabfx", label: "Laser-Effekt beim Seitenwechsel", hint: "Ein Lichtstrahl fährt über die Seite, wenn du zwischen Heute, Woche, Ernährung usw. wechselst." },
    { key: "countup", label: "Zahlen zählen hoch", hint: "Große Zahlen laufen beim Öffnen kurz hoch." },
    { key: "charts", label: "Diagramm-Animationen", hint: "Ringe und Balken zeichnen sich beim Öffnen." },
    { key: "cards", label: "Einblend-Animation der Karten", hint: "Karten gleiten beim Öffnen sanft ein, der heutige Tag pulsiert." },
    { key: "arrows", label: "Pfeiltasten zum Blättern", hint: "← → blättert in Woche und Ernährung durch die Wochen." },
  ];

  let state = Object.assign({}, DEFAULTS);
  try { Object.assign(state, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* leer */ }

  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ } }

  function apply() {
    const c = document.documentElement.classList;
    c.toggle("fx-glow-light", state.glow === "light");
    c.toggle("fx-glow-off", state.glow === "off");
    ITEMS.forEach(i => c.toggle("fx-no-" + i.key, !state[i.key]));
  }

  const FX = {
    get: (k) => (k in state ? state[k] : DEFAULTS[k]),
    set: (k, v) => { state[k] = v; save(); apply(); },
    reset: () => { state = Object.assign({}, DEFAULTS); save(); apply(); },
    all: () => Object.assign({}, state),
  };
  window.FX = FX;
  apply();

  /* ------------------------------------------------------------ Oberflaeche */

  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function panelHtml() {
    const seg = (v, label) => `<button type="button" class="fxs-seg ${state.glow === v ? "is-on" : ""}" data-fx-glow="${v}">${label}</button>`;
    return `
      <div class="fxs-head">
        <div><div class="fxs-title">Einstellungen</div><div class="fxs-sub">Optik und Effekte · nur auf diesem Gerät gespeichert</div></div>
        <button type="button" class="fxs-close" data-fx-close aria-label="Schließen">✕</button>
      </div>
      <div class="fxs-body">
        <div class="fxs-row">
          <div><div class="fxs-label">Glanz</div><div class="fxs-hint">Leuchtende Ränder, Linien und Balken. „Aus“ schaltet alle Glanz-Effekte ab.</div></div>
          <div class="fxs-segs">${seg("strong", "Stark")}${seg("light", "Leicht")}${seg("off", "Aus")}</div>
        </div>
        ${ITEMS.map(i => `
        <div class="fxs-row">
          <div><div class="fxs-label">${esc(i.label)}</div><div class="fxs-hint">${esc(i.hint)}</div></div>
          <label class="fxs-switch"><input type="checkbox" data-fx-key="${i.key}" ${state[i.key] ? "checked" : ""}><span></span></label>
        </div>`).join("")}
      </div>
      <div class="fxs-foot"><button type="button" class="btn-small" data-fx-reset>Alles auf Standard</button></div>`;
  }

  let overlay = null;
  function open() {
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "fxs-overlay";
      overlay.innerHTML = `<div class="fxs-sheet" role="dialog" aria-modal="true" aria-label="Einstellungen"></div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay || e.target.closest("[data-fx-close]")) { close(); return; }
        const g = e.target.closest("[data-fx-glow]");
        if (g) { FX.set("glow", g.dataset.fxGlow); render(); return; }
        if (e.target.closest("[data-fx-reset]")) { FX.reset(); render(); }
      });
      overlay.addEventListener("change", (e) => {
        const k = e.target && e.target.dataset && e.target.dataset.fxKey;
        if (k) FX.set(k, e.target.checked);
      });
    }
    render();
    overlay.classList.add("is-open");
    document.body.classList.add("fxs-lock");
  }
  function render() { overlay.querySelector(".fxs-sheet").innerHTML = panelHtml(); }
  function close() { if (overlay) overlay.classList.remove("is-open"); document.body.classList.remove("fxs-lock"); }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay && overlay.classList.contains("is-open")) close(); });

  function mountButtons() {
    if (document.getElementById("fx-gear")) return;
    const gear = document.createElement("button");
    gear.id = "fx-gear";
    gear.type = "button";
    gear.className = "fx-gear";
    gear.title = "Einstellungen";
    gear.setAttribute("aria-label", "Einstellungen öffnen");
    gear.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03z"/></svg><span>Einstellungen</span>';
    gear.addEventListener("click", open);
    const footer = document.querySelector(".sidenav-footer");
    if (footer) footer.insertBefore(gear, footer.firstChild);
    else document.body.appendChild(gear);
    // Am Handy gibt es keine Seitenleiste: ein kleiner Knopf oben links
    const mobile = gear.cloneNode(true);
    mobile.id = "fx-gear-mobile";
    mobile.className = "fx-gear fx-gear-mobile";
    mobile.addEventListener("click", open);
    document.body.appendChild(mobile);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountButtons);
  else mountButtons();
})();
