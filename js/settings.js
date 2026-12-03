/* ---------------------------------------------------------------------------
   Einstellungen (Zahnrad): Optik und Effekte ein- und ausschalten.
   Gespeichert nur auf diesem Geraet (localStorage). Die Schalter setzen Klassen
   am <html>-Element, die CSS und fx.js auswerten.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  const KEY = "willi_fx_v1";
  const TH = window.THEME || { DEF: {}, TONES: [], ACCENTS: [], apply() {} };
  const DEFAULTS = Object.assign({ name: "", glow: "strong", aurora: true, hover: true, tabfx: true, tabfxv: "wave", countup: true, charts: true, cards: true, arrows: true }, TH.DEF);

  const ITEMS = [
    { key: "aurora", label: "Farbwolken im Hintergrund", hint: "Weiche, langsam wandernde Farben hinter den Karten." },
    { key: "hover", label: "Hover-Fenster", hint: "Mit der Maus über eine Einheit fahren zeigt Details, ohne zu klicken (nur am PC)." },
    { key: "countup", label: "Zahlen zählen hoch", hint: "Große Zahlen laufen beim Öffnen kurz hoch." },
    { key: "charts", label: "Diagramm-Animationen", hint: "Ringe und Balken zeichnen sich beim Öffnen." },
    { key: "cards", label: "Heutiger Tag pulsiert", hint: "Der heutige Tag in der Wochenansicht leuchtet sanft im Takt." },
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
    c.toggle("fx-no-tabfx", !state.tabfx);
    if (window.THEME) window.THEME.apply(state);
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

  function colorSection() {
    const tg = (id, label, on) => `<button type="button" class="fxs-seg ${on ? "is-on" : ""}" data-th-mode="${id}">${label}</button>`;
    const rg = (id, label) => `<button type="button" class="fxs-seg ${state.radius === id ? "is-on" : ""}" data-th-radius="${id}">${label}</button>`;
    const light = state.mode === "light";
    const tones = TH.TONES.map(t => {
      const sw = t.oled ? "#05070a" : (light ? `hsl(${t.h} ${Math.round(t.s * .6)}% 94%)` : `hsl(${t.h} ${t.s}% 15%)`);
      return `<button type="button" class="th-tone ${state.tone === t.id ? "is-on" : ""}" data-th-tone="${t.id}"><i style="background:${sw}"></i>${esc(t.name)}</button>`;
    }).join("");
    const accents = TH.ACCENTS.map(a => `<button type="button" class="${String(state.accent).toLowerCase() === a.c ? "is-on" : ""}" data-th-accent="${a.c}" title="${esc(a.n)}" style="background:${a.c};--sw:${a.c}"></button>`).join("");
    const isCustom = !TH.ACCENTS.some(a => a.c === String(state.accent).toLowerCase());
    return `
        <div class="fxs-row fxs-col">
          <div><div class="fxs-label">Farbmodus</div><div class="fxs-hint">Dunkel, hell oder passend zum Gerät.</div></div>
          <div class="fxs-segs">${tg("dark", "Dunkel", state.mode === "dark")}${tg("light", "Hell", state.mode === "light")}${tg("auto", "Automatisch", state.mode === "auto")}</div>
        </div>
        <div class="fxs-row fxs-col">
          <div><div class="fxs-label">Hintergrund</div><div class="fxs-hint">Grundton der Flächen. Mit dem Regler kannst du jeden Farbton selbst mischen.</div></div>
          <div class="th-tones">${tones}<button type="button" class="th-tone ${state.tone === "custom" ? "is-on" : ""}" data-th-tone="custom"><i style="background:conic-gradient(hsl(0 40% 45%),hsl(60 40% 45%),hsl(120 40% 45%),hsl(180 40% 45%),hsl(240 40% 45%),hsl(300 40% 45%),hsl(0 40% 45%))"></i>Eigener Ton</button></div>
          ${state.tone === "custom" ? `<input class="th-range" type="range" min="0" max="360" value="${Number(state.hue) || 0}" data-th-hue aria-label="Farbton">` : ""}
        </div>
        <div class="fxs-row fxs-col">
          <div><div class="fxs-label">Akzentfarbe</div><div class="fxs-hint">Buttons, Linien, Leuchten und Diagramme. Der Regenbogen-Kreis öffnet die freie Farbwahl.</div></div>
          <div class="th-sw">${accents}<span class="th-custom ${isCustom ? "is-on" : ""}" style="${isCustom ? `--sw:${esc(state.accent)};` : ""}display:inline-block;width:34px;height:34px;border-radius:50%;border:2px solid ${isCustom ? "var(--text)" : "transparent"};position:relative;overflow:hidden;background:${isCustom ? esc(state.accent) : "conic-gradient(#ff453a,#ff9f0a,#eab308,#30d158,#64d2ff,#0a84ff,#bf5af2,#ff375f,#ff453a)"}"><input type="color" value="${/^#[0-9a-f]{6}$/i.test(state.accent) ? state.accent : "#0a84ff"}" data-th-custom aria-label="Eigene Akzentfarbe" style="position:absolute;inset:-6px;width:60px;height:60px;opacity:0;cursor:pointer"></span></div>
        </div>
        <div class="fxs-row">
          <div><div class="fxs-label">Ecken</div><div class="fxs-hint">Wie rund Karten und Knöpfe sind.</div></div>
          <div class="fxs-segs">${rg("eckig", "Eckig")}${rg("normal", "Normal")}${rg("rund", "Rund")}</div>
        </div>
        <div class="fxs-row">
          <div><div class="fxs-label">Ruhiger Modus</div><div class="fxs-hint">Schaltet alle Animationen ab, für mehr Ruhe und weniger Akkuverbrauch.</div></div>
          <label class="fxs-switch"><input type="checkbox" data-th-calm ${state.calm ? "checked" : ""}><span></span></label>
        </div>`;
  }

  function panelHtml() {
    const seg = (v, label) => `<button type="button" class="fxs-seg ${state.glow === v ? "is-on" : ""}" data-fx-glow="${v}">${label}</button>`;
    return `
      <div class="fxs-head">
        <div><div class="fxs-title">Einstellungen</div><div class="fxs-sub">Optik und Effekte · nur auf diesem Gerät gespeichert</div></div>
        <button type="button" class="fxs-close" data-fx-close aria-label="Schließen">✕</button>
      </div>
      <div class="fxs-body">
        <div class="fxs-sec">Persönlich</div>
        <div class="fxs-row fxs-col">
          <div><div class="fxs-label">Dein Name</div><div class="fxs-hint">Für die Begrüßung („Guten Morgen, …“). Leer = dein Login-Name.</div></div>
          <input type="text" class="text-input" data-fx-name maxlength="24" placeholder="z. B. Willi" value="${esc(state.name || "")}" style="margin-top:8px;">
        </div>
        <div class="fxs-sec">Farben und Form</div>
        ${colorSection()}
        <div class="fxs-sec">Effekte</div>
        <div class="fxs-row">
          <div><div class="fxs-label">Glanz</div><div class="fxs-hint">Leuchtende Ränder, Linien und Balken. „Aus“ schaltet alle Glanz-Effekte ab.</div></div>
          <div class="fxs-segs">${seg("strong", "Stark")}${seg("light", "Leicht")}${seg("off", "Aus")}</div>
        </div>
        <div class="fxs-row fxs-col">
          <div><div class="fxs-label">Effekt beim Seitenwechsel</div><div class="fxs-hint">Antippen zeigt den Effekt sofort. „Zufällig“ nimmt bei jedem Wechsel einen anderen.</div></div>
          <div class="fxs-variants">
            ${(window.FXTAB ? window.FXTAB.variants : []).map(v => `<button type="button" class="fxs-var ${state.tabfx && state.tabfxv === v.id ? "is-on" : ""}" data-fx-var="${v.id}" title="${esc(v.hint)}"><b>${esc(v.name)}</b><span>${esc(v.hint)}</span></button>`).join("")}
            <button type="button" class="fxs-var ${state.tabfx && state.tabfxv === "random" ? "is-on" : ""}" data-fx-var="random"><b>Zufällig</b><span>jedes Mal ein anderer</span></button>
            <button type="button" class="fxs-var ${!state.tabfx ? "is-on" : ""}" data-fx-var="off"><b>Aus</b><span>kein Effekt</span></button>
          </div>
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
  /** Fenster kurz ausblenden, damit man den Effekt dahinter sieht, dann wieder zeigen. */
  function peek(play) {
    if (!overlay) return;
    overlay.classList.add("is-peek");
    setTimeout(play, 120);
    setTimeout(() => overlay && overlay.classList.remove("is-peek"), 1700);
  }
  function open() {
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "fxs-overlay";
      overlay.innerHTML = `<div class="fxs-sheet" role="dialog" aria-modal="true" aria-label="Einstellungen"></div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay || e.target.closest("[data-fx-close]")) { close(); return; }
        const vr = e.target.closest("[data-fx-var]");
        if (vr) {
          const id = vr.dataset.fxVar;
          if (id === "off") { FX.set("tabfx", false); render(); return; }
          FX.set("tabfx", true); FX.set("tabfxv", id); render();
          peek(() => { if (window.FXTAB) window.FXTAB.preview(id === "random" ? undefined : id); });
          return;
        }
        const g = e.target.closest("[data-fx-glow]");
        if (g) { FX.set("glow", g.dataset.fxGlow); render(); return; }
        const tm = e.target.closest("[data-th-mode]");
        if (tm) { FX.set("mode", tm.dataset.thMode); render(); return; }
        const tt = e.target.closest("[data-th-tone]");
        if (tt) { FX.set("tone", tt.dataset.thTone); render(); return; }
        const ta = e.target.closest("[data-th-accent]");
        if (ta) { FX.set("accent", ta.dataset.thAccent); render(); return; }
        const tr = e.target.closest("[data-th-radius]");
        if (tr) { FX.set("radius", tr.dataset.thRadius); render(); return; }
        if (e.target.closest("[data-fx-reset]")) { FX.reset(); render(); }
      });
      overlay.addEventListener("change", (e) => {
        const k = e.target && e.target.dataset && e.target.dataset.fxKey;
        if (k) FX.set(k, e.target.checked);
        if (e.target && e.target.matches && e.target.matches("[data-th-calm]")) FX.set("calm", e.target.checked);
        if (e.target && e.target.matches && e.target.matches("[data-th-custom]")) { FX.set("accent", e.target.value); render(); }
      });
      overlay.addEventListener("input", (e) => {
        if (e.target && e.target.matches && e.target.matches("[data-fx-name]")) {
          FX.set("name", e.target.value);
          const g = document.getElementById("greeting");
          if (g && typeof greetingText === "function") g.textContent = greetingText();
        }
        if (e.target && e.target.matches && e.target.matches("[data-th-hue]")) { FX.set("tone", "custom"); FX.set("hue", Number(e.target.value)); }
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
