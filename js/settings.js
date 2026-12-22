/* ---------------------------------------------------------------------------
   Einstellungen: Design (schlicht/klassisch), Farben, Schriftgroesse, untere Leiste, Name, Effekte, Konto.
   Gespeichert nur auf diesem Geraet (localStorage). js/theme.js setzt daraus Farben und Design,
   die Schalter setzen Klassen am <html>-Element, die CSS und fx.js auswerten.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  const KEY = "willi_fx_v1";
  const TH = window.THEME || { DEF: {}, TONES: [], ACCENTS: [], apply() {} };
  const DEFAULTS = Object.assign({ name: "", fav: null, glow: "strong", aurora: true, hover: true, tabfx: true, tabfxv: "wave", countup: true, charts: true, cards: true, arrows: true }, TH.DEF);
  const canHover = !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);

  // Nur im klassischen Design: im schlichten bleiben diese Effekte aus (die Auswahl geht nicht verloren)
  const GLOW_ITEMS = [
    { key: "aurora", label: "Farbwolken im Hintergrund", hint: "Weiche Farben hinter den Karten." },
    { key: "countup", label: "Zahlen zählen hoch", hint: "Große Zahlen laufen beim Öffnen kurz hoch." },
    { key: "charts", label: "Diagramm-Animationen", hint: "Ringe und Balken zeichnen sich beim Öffnen." },
    { key: "cards", label: "Heutiger Tag leuchtet", hint: "Der heutige Tag in der Wochenansicht leuchtet beim Öffnen auf." },
  ];
  const PC_ITEMS = [
    { key: "hover", label: "Vorschau mit der Maus", hint: "Über eine Einheit fahren zeigt die Details, ohne zu klicken." },
    { key: "arrows", label: "Pfeiltasten zum Blättern", hint: "← → blättert in Woche und Ernährung." },
  ];
  const PLAIN_OFF = new Set(["tabfx", ...GLOW_ITEMS.map(i => i.key)]);

  /** Alte oder kaputte gespeicherte Werte: was es nicht (mehr) gibt, wird der Standard. Sonst waere im Fenster nichts ausgewaehlt. */
  function clean(raw) {
    const s = Object.assign({}, DEFAULTS, raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {});
    const pick = (k, list) => { if (!list.includes(s[k])) s[k] = DEFAULTS[k]; };
    pick("design", ["plain", "classic"]); pick("mode", ["dark", "light", "auto"]); pick("glow", ["strong", "light", "off"]);
    pick("size", Object.keys(TH.SIZES || {})); pick("radius", Object.keys(TH.RADII || {})); pick("tone", TH.TONES.map(t => t.id).concat("custom"));
    if (!/^#[0-9a-f]{6}$/i.test(s.accent)) s.accent = DEFAULTS.accent;
    if (!(Number(s.hue) >= 0 && Number(s.hue) <= 360)) s.hue = DEFAULTS.hue;
    Object.keys(DEFAULTS).forEach(k => { if (typeof DEFAULTS[k] === "boolean" && typeof s[k] !== "boolean") s[k] = DEFAULTS[k]; });
    if (typeof s.name !== "string") s.name = "";
    if (s.fav !== null && !Array.isArray(s.fav)) s.fav = null;
    return s;
  }

  let state = clean(null);
  try { state = clean(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* leer */ }

  const isPlain = () => state.design !== "classic";
  const isOn = (k) => (isPlain() && PLAIN_OFF.has(k) ? false : !!state[k]);
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ } }

  function apply() {
    const c = document.documentElement.classList;
    c.toggle("fx-glow-light", !isPlain() && state.glow === "light");
    c.toggle("fx-glow-off", !isPlain() && state.glow === "off");
    [...GLOW_ITEMS, ...PC_ITEMS].forEach(i => c.toggle("fx-no-" + i.key, !isOn(i.key)));
    c.toggle("fx-no-tabfx", !isOn("tabfx"));
    if (window.THEME) window.THEME.apply(state);
  }

  const FX = {
    get: (k) => (k in state ? state[k] : DEFAULTS[k]),
    on: isOn,
    set: (k, v) => { state[k] = v; save(); apply(); },
    /** Aussehen auf Standard; Name und untere Leiste bleiben. Gibt den alten Stand zurueck (fuer "Rueckgaengig"). */
    reset: () => { const old = Object.assign({}, state); state = Object.assign({}, DEFAULTS, { name: old.name, fav: old.fav }); save(); apply(); return old; },
    restore: (old) => { state = Object.assign({}, DEFAULTS, old); save(); apply(); },
    all: () => Object.assign({}, state),
    open,
  };
  window.FX = FX;
  apply();

  /* ------------------------------------------------------------ Oberflaeche */

  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const segs = (attr, cur, list) => `<div class="fxs-segs">${list.map(([v, label]) => `<button type="button" class="fxs-seg ${cur === v ? "is-on" : ""}" data-${attr}="${v}" aria-pressed="${cur === v}">${label}</button>`).join("")}</div>`;
  const row = (label, hint, control, col) => `<div class="fxs-row ${col ? "fxs-col" : ""}"><div><div class="fxs-label">${label}</div>${hint ? `<div class="fxs-hint">${hint}</div>` : ""}</div>${control}</div>`;
  const sw = (attr, on, label) => `<label class="fxs-switch"><input type="checkbox" ${attr} ${on ? "checked" : ""} aria-label="${esc(label)}"><span></span></label>`;

  function designSection() {
    const tile = (id, name, hint) => `
      <button type="button" class="ds-tile ds-${id} ${(state.design === "classic") === (id === "classic") ? "is-on" : ""}" data-design-pick="${id}" aria-pressed="${(state.design === "classic") === (id === "classic")}">
        <span class="ds-pic" aria-hidden="true"><i class="ds-t"></i><i class="ds-c"></i><i class="ds-c ds-c2"></i></span>
        <b>${name}</b><small>${hint}</small>
      </button>`;
    return `<div class="ds-tiles">${tile("plain", "Schlicht", "ruhig, klar, kein Leuchten")}${tile("classic", "Klassisch", "der alte Look mit Glanz")}</div>`;
  }

  function colorSection() {
    const light = document.documentElement.classList.contains("th-light");
    const tones = TH.TONES.map(t => {
      const bg = t.oled ? "#05070a" : (light ? `hsl(${t.h} ${Math.round(t.s * .6)}% 88%)` : `hsl(${t.h} ${t.s}% 20%)`);
      return `<button type="button" class="th-tone ${state.tone === t.id ? "is-on" : ""}" data-th-tone="${t.id}" aria-pressed="${state.tone === t.id}"><i style="background:${bg}"></i>${esc(t.name)}</button>`;
    }).join("");
    const cur = String(state.accent).toLowerCase(), isCustom = !TH.ACCENTS.some(a => a.c === cur);
    const accents = TH.ACCENTS.map(a => `<button type="button" class="${cur === a.c ? "is-on" : ""}" data-th-accent="${a.c}" title="${esc(a.n)}" aria-label="${esc(a.n)}" aria-pressed="${cur === a.c}" style="background:${a.c};--sw:${a.c}"></button>`).join("");
    return `
      ${row("Hell oder dunkel", "", segs("th-mode", state.mode, [["dark", "Dunkel"], ["light", "Hell"], ["auto", "Wie das Gerät"]]), true)}
      ${row("Schriftgröße", "", segs("th-size", state.size, [["normal", "Normal"], ["gross", "Groß"], ["riesig", "Sehr groß"]]), true)}
      ${row("Farbe", "Für Knöpfe, Linien und Diagramme.", `<div class="th-sw">${accents}<span class="th-custom ${isCustom ? "is-on" : ""}"${isCustom ? ` style="background:${esc(state.accent)}"` : ""}><input type="color" value="${/^#[0-9a-f]{6}$/i.test(state.accent) ? state.accent : "#0a84ff"}" data-th-custom aria-label="Eigene Farbe wählen"></span></div>`, true)}
      <details class="fxs-more" data-dkey="farben"><summary>Mehr Farben und Form</summary>
        ${row("Hintergrund", "Grundton der Flächen.", `<div class="th-tones">${tones}<button type="button" class="th-tone ${state.tone === "custom" ? "is-on" : ""}" data-th-tone="custom" aria-pressed="${state.tone === "custom"}"><i class="th-rainbow"></i>Eigener Ton</button></div>${state.tone === "custom" ? `<input class="th-range" type="range" min="0" max="360" value="${Number(state.hue) || 0}" data-th-hue aria-label="Farbton">` : ""}`, true)}
        ${row("Ecken", "", segs("th-radius", state.radius, [["eckig", "Eckig"], ["normal", "Normal"], ["rund", "Rund"]]), true)}
        ${row("Ruhiger Modus", "Schaltet jede Bewegung ab.", sw("data-th-calm", state.calm, "Ruhiger Modus"))}
      </details>`;
  }

  function favSection() {
    if (typeof TABS === "undefined") return "";
    const fav = favTabs();
    return `
      <div class="fxs-hint">Such dir vier Seiten aus. Alles andere liegt unter „Mehr“.</div>
      <div class="fav-list">${TABS.filter(t => tabAllowed(t.id)).map(t => {
        const i = fav.indexOf(t.id);
        return `<button type="button" class="fav-item ${i >= 0 ? "is-on" : ""}" data-fav="${t.id}" aria-pressed="${i >= 0}" ${t.id === "heute" ? "disabled" : ""}>${icon(t.icon, 20)}<span>${esc(t.label)}</span>${i >= 0 ? `<em>${i + 1}</em>` : ""}</button>`;
      }).join("")}</div>`;
  }

  /** Gewaehlter Seitenwechsel-Effekt; gibt es ihn nicht mehr, gilt der Standard */
  const fxVar = () => (state.tabfxv === "random" || (window.FXTAB && window.FXTAB.variants.some(v => v.id === state.tabfxv)) ? state.tabfxv : DEFAULTS.tabfxv);

  function effectSection() {
    if (isPlain()) return "";
    return `
      <div class="fxs-sec">Effekte im klassischen Design</div>
      ${row("Glanz", "Leuchtende Ränder, Linien und Balken.", segs("fx-glow", state.glow, [["strong", "Stark"], ["light", "Leicht"], ["off", "Aus"]]), true)}
      ${row("Effekt beim Seitenwechsel", "Antippen zeigt ihn sofort.", `<div class="fxs-variants">
          ${(window.FXTAB ? window.FXTAB.variants : []).map(v => `<button type="button" class="fxs-var ${state.tabfx && fxVar() === v.id ? "is-on" : ""}" data-fx-var="${v.id}"><b>${esc(v.name)}</b><span>${esc(v.hint)}</span></button>`).join("")}
          <button type="button" class="fxs-var ${state.tabfx && fxVar() === "random" ? "is-on" : ""}" data-fx-var="random"><b>Zufällig</b><span>jedes Mal ein anderer</span></button>
          <button type="button" class="fxs-var ${!state.tabfx ? "is-on" : ""}" data-fx-var="off"><b>Aus</b><span>kein Effekt</span></button>
        </div>`, true)}
      ${GLOW_ITEMS.map(i => row(esc(i.label), esc(i.hint), sw(`data-fx-key="${i.key}"`, state[i.key], i.label))).join("")}`;
  }

  function panelHtml() {
    const hosted = typeof IS_HOSTED !== "undefined" && IS_HOSTED;
    return `
      <div class="fxs-head"><div class="fxs-title">Einstellungen</div><button type="button" class="icon-btn" data-fx-close aria-label="Schließen">${icon("close", 22)}</button></div>
      <div class="fxs-sec" id="fxs-design">Design</div>
      ${designSection()}
      ${colorSection()}
      <div class="fxs-sec">Untere Leiste am Handy</div>
      ${favSection()}
      <div class="fxs-sec">Persönlich</div>
      ${row("Dein Name", "Für die Begrüßung. Leer = dein Login-Name.", `<input type="text" class="text-input" data-fx-name maxlength="24" autocomplete="off" placeholder="z. B. Willi" value="${esc(state.name || "")}">`, true)}
      ${canHover ? PC_ITEMS.map(i => row(esc(i.label), esc(i.hint), sw(`data-fx-key="${i.key}"`, state[i.key], i.label))).join("") : ""}
      ${effectSection()}
      <div class="fxs-foot">
        <button type="button" class="btn-big" data-fx-reset>Aussehen auf Standard</button>
        ${hosted ? `<button type="button" class="btn-big" data-fx-logout>${icon("logout", 20)}Abmelden</button>` : ""}
        <p class="fxs-hint">${hosted ? `${esc(accountLabel())}. ` : ""}Diese Einstellungen gelten nur auf diesem Gerät.</p>
      </div>`;
  }

  let overlay = null, before = null, release = null;
  /** Fenster kurz ausblenden, damit man den Effekt dahinter sieht, dann wieder zeigen. */
  function peek(play) {
    overlay.classList.add("is-peek");
    setTimeout(play, 120);
    setTimeout(() => overlay && overlay.classList.remove("is-peek"), 1700);
  }

  function pickFav(id) {
    let list = favTabs();
    if (list.includes(id)) {
      if (list.length <= 2) return;
      list = list.filter(x => x !== id);
    } else {
      if (list.length >= 4) list.pop();                       // voll: der letzte Platz wird frei
      list.push(id);
    }
    FX.set("fav", TABS.map(t => t.id).filter(x => list.includes(x)));
    if (typeof renderNav === "function") renderNav();
  }

  function onClick(e) {
    const t = e.target, hit = (sel) => t.closest(sel);
    if (t === overlay || hit("[data-fx-close]")) { close(); return; }
    let b;
    if ((b = hit("[data-design-pick]"))) FX.set("design", b.dataset.designPick);
    else if ((b = hit("[data-fav]"))) pickFav(b.dataset.fav);
    else if ((b = hit("[data-fx-var]"))) {
      const id = b.dataset.fxVar;
      FX.set("tabfx", id !== "off");
      if (id !== "off") { FX.set("tabfxv", id); peek(() => { if (window.FXTAB) window.FXTAB.preview(id === "random" ? undefined : id); }); }
    }
    else if ((b = hit("[data-fx-glow]"))) FX.set("glow", b.dataset.fxGlow);
    else if ((b = hit("[data-th-mode]"))) FX.set("mode", b.dataset.thMode);
    else if ((b = hit("[data-th-size]"))) FX.set("size", b.dataset.thSize);
    else if ((b = hit("[data-th-tone]"))) FX.set("tone", b.dataset.thTone);
    else if ((b = hit("[data-th-accent]"))) FX.set("accent", b.dataset.thAccent);
    else if ((b = hit("[data-th-radius]"))) FX.set("radius", b.dataset.thRadius);
    else if (hit("[data-fx-reset]")) {
      const old = FX.reset();
      toast({ key: "optik", kind: "ok", title: "Aussehen zurückgesetzt", undo: () => { FX.restore(old); if (overlay && overlay.classList.contains("is-open")) render(); } });
    }
    else if (hit("[data-fx-logout]")) { close(); logoutNow(); return; }
    else return;
    render();
  }

  function open(section) {
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "fxs-overlay";
      overlay.innerHTML = `<div class="fxs-sheet" role="dialog" aria-modal="true" aria-label="Einstellungen" tabindex="-1"></div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener("click", onClick);
      overlay.addEventListener("change", (e) => {
        const el = e.target;
        if (el.dataset.fxKey) FX.set(el.dataset.fxKey, el.checked);
        else if (el.matches("[data-th-calm]")) FX.set("calm", el.checked);
        else if (el.matches("[data-th-custom]")) { FX.set("accent", el.value); render(); }
      });
      overlay.addEventListener("input", (e) => {
        const el = e.target;
        if (el.matches("[data-fx-name]")) {
          FX.set("name", el.value);
          const g = document.getElementById("greeting");
          if (g && typeof greetingText === "function") g.textContent = greetingText();
        } else if (el.matches("[data-th-hue]")) { FX.set("tone", "custom"); FX.set("hue", Number(el.value)); }
      });
    }
    if (!overlay.classList.contains("is-open")) { before = document.activeElement; release = backLayer(close); }
    render();
    overlay.classList.add("is-open");
    document.body.classList.add("fxs-lock");
    const shell = document.querySelector(".shell");
    if (shell) shell.inert = true;
    const sheet = overlay.firstElementChild;
    sheet.scrollTop = 0;
    sheet.focus({ preventScroll: true });
    if (section === "design") { const el = document.getElementById("fxs-design"); if (el) el.scrollIntoView({ block: "start" }); }
  }
  /** Neu zeichnen, ohne Stelle, Fokus und aufgeklappte Bereiche zu verlieren */
  function render() {
    const sheet = overlay.querySelector(".fxs-sheet"), top = sheet.scrollTop;
    const opened = [...sheet.querySelectorAll("details[open]")].map(d => d.dataset.dkey);
    const ae = document.activeElement, keep = ae && sheet.contains(ae) ? [...ae.attributes].find(a => a.name.startsWith("data-")) : null;
    sheet.innerHTML = panelHtml();
    sheet.querySelectorAll("details[data-dkey]").forEach(d => { if (opened.includes(d.dataset.dkey)) d.open = true; });
    sheet.scrollTop = top;
    if (keep) { const el = sheet.querySelector(`[${keep.name}="${CSS.escape(keep.value)}"]`); if (el) el.focus({ preventScroll: true }); }
  }
  function close() {
    if (!overlay || !overlay.classList.contains("is-open")) return;
    overlay.classList.remove("is-open", "is-peek");
    release();
    document.body.classList.remove("fxs-lock");
    const shell = document.querySelector(".shell");
    if (shell && !document.querySelector(".sheet-wrap")) shell.inert = false;
    if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
})();
