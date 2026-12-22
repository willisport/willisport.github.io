/* ---------------------------------------------------------------------------
   Aussehen: Design (schlicht/klassisch), Hell/Dunkel/Automatisch, Hintergrundton, Akzentfarbe, Ecken,
   Schriftgroesse, ruhiger Modus.
   Wird im <head> geladen, damit alles vor dem ersten Zeichnen steht (kein Aufblitzen).
   Speichert im selben Schluessel wie js/settings.js (willi_fx_v1); nur auf diesem Geraet.
   Schlicht (css/plain.css) arbeitet nur mit den Farbvariablen von hier; Klassisch behaelt den Glanz (css/glow.css, css/theme.css).
   --------------------------------------------------------------------------- */
(function () {
  "use strict";

  const KEY = "willi_fx_v1";
  const DEF = { design: "plain", size: "normal", mode: "dark", accent: "#0a84ff", tone: "blau", hue: 213, radius: "normal", calm: false };
  const SIZES = { normal: 1, gross: 1.1, riesig: 1.2 };

  const TONES = [
    { id: "blau", name: "Blau-Grau", h: 213, s: 30 },
    { id: "schwarz", name: "Schwarz", h: 220, s: 4, oled: true },
    { id: "graphit", name: "Graphit", h: 220, s: 9 },
    { id: "violett", name: "Violett", h: 265, s: 30 },
    { id: "gruen", name: "Wald", h: 155, s: 26 },
    { id: "petrol", name: "Petrol", h: 188, s: 30 },
    { id: "warm", name: "Warm", h: 28, s: 22 },
    { id: "wein", name: "Wein", h: 348, s: 28 },
  ];
  const ACCENTS = [
    { c: "#0a84ff", n: "Blau" }, { c: "#5e5ce6", n: "Indigo" }, { c: "#bf5af2", n: "Violett" }, { c: "#ff375f", n: "Pink" },
    { c: "#ff453a", n: "Rot" }, { c: "#ff9f0a", n: "Orange" }, { c: "#eab308", n: "Gelb" }, { c: "#84cc16", n: "Limette" },
    { c: "#30d158", n: "Grün" }, { c: "#14b8a6", n: "Türkis" }, { c: "#64d2ff", n: "Cyan" }, { c: "#9aa7bd", n: "Stahl" },
  ];
  const RADII = { eckig: [6, 8, 10], normal: [10, 14, 20], rund: [14, 20, 28] };

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; }
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return [10, 132, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0; const l = (mx + mn) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, s * 100, l * 100];
  }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(s)}% ${l}%)`;

  /* Lesbarkeit (WCAG): Leuchtdichte und Kontrast */
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
  const WHITE = [255, 255, 255], BLACK = [0, 0, 0], NIGHT = [16, 21, 28];
  /** Akzentfarbe so weit abdunkeln/aufhellen, bis sie auf dem Grund lesbar ist */
  function readable(rgb, ground, toward, min) {
    for (let t = 0; t <= 0.9; t += 0.04) { const c = mix(rgb, toward, t); if (contrast(c, ground) >= min) return c; }
    return toward;
  }

  function isDefault(st) {
    return st.design === "classic" && st.mode === DEF.mode && String(st.accent).toLowerCase() === DEF.accent && st.tone === DEF.tone && !st.calm && st.radius === DEF.radius;
  }

  const CLEAR = ["--ink", "--surface-1", "--surface-2", "--surface-3", "--border", "--border-soft", "--text", "--text-dim", "--muted",
    "--accent", "--acc-rgb", "--acc2-rgb", "--acc3-rgb", "--r-sm", "--r-md", "--r-lg", "--shadow-card", "--on-accent", "--accent-fill", "--sky-400", "--text-scale"];

  /** Farbe der Statusleiste am Handy passend zum Hintergrund */
  function paintBar(color) { const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", color); }

  function apply(partial) {
    const st = Object.assign({}, DEF, read(), partial || {});
    const root = document.documentElement;
    const plain = st.design !== "classic";
    CLEAR.forEach(k => root.style.removeProperty(k));
    root.classList.remove("th-on", "th-light", "th-calm");
    root.dataset.design = plain ? "plain" : "classic";
    if (SIZES[st.size] > 1) root.style.setProperty("--text-scale", String(SIZES[st.size]));
    if (isDefault(st)) { root.style.colorScheme = ""; paintBar("#0b1016"); return st; }

    let light = st.mode === "light";
    if (st.mode === "auto") light = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
    const tone = st.tone === "custom" ? { h: Number(st.hue) || 0, s: 30 } : (TONES.find(t => t.id === st.tone) || TONES[0]);
    const [h, s] = [tone.h, plain ? tone.s * 0.55 : tone.s];      // schlicht: fast neutrale Flaechen
    const set = (k, v) => root.style.setProperty(k, v);

    if (light) {
      set("--ink", hsl(h, s * 0.75, 95)); set("--surface-1", hsl(h, s * 0.5, 99)); set("--surface-2", hsl(h, s * 0.6, 96));
      set("--surface-3", hsl(h, s * 0.6, 90));
      set("--border", "rgba(20, 30, 50, 0.14)"); set("--border-soft", "rgba(20, 30, 50, 0.08)");
      set("--text", hsl(h, 30, 10)); set("--text-dim", hsl(h, 20, 24)); set("--muted", hsl(h, 12, 36));
      set("--shadow-card", "0 1px 0 rgba(255,255,255,.7) inset, 0 8px 24px rgba(30, 45, 80, 0.10)");
      if (plain) set("--surface-1", "#ffffff");
      root.classList.add("th-light");
    } else {
      const o = tone.oled;
      set("--ink", hsl(h, s, o ? 2 : 7)); set("--surface-1", hsl(h, s, o ? 6 : 11)); set("--surface-2", hsl(h, s, o ? 10 : 15));
      set("--surface-3", hsl(h, s, o ? 15 : 20));
      set("--muted", hsl(h, Math.min(14, s), 65)); set("--text-dim", hsl(h, Math.min(16, s), 82));
    }
    root.style.colorScheme = light ? "light" : "dark";

    const acc = String(st.accent || DEF.accent);
    const [r, g, b] = hexToRgb(acc);
    const [ah, as] = rgbToHsl(r, g, b);
    set("--accent", acc); set("--acc-rgb", `${r} ${g} ${b}`);
    set("--acc2-rgb", hslToRgb(ah + 48, Math.max(as, 55), 62).join(" "));
    set("--acc3-rgb", hslToRgb(ah - 62, Math.max(as, 55), 58).join(" "));
    // Text auf der Akzentfarbe: helle Farben bekommen dunkle Schrift, die anderen werden fuer weisse Schrift leicht abgedunkelt
    const darkInk = contrast(WHITE, [r, g, b]) < 2.6;
    set("--on-accent", darkInk ? "#10151c" : "#ffffff");
    set("--accent-fill", `rgb(${(darkInk ? readable([r, g, b], NIGHT, WHITE, 4.6) : readable([r, g, b], WHITE, BLACK, 4.6)).join(" ")})`);
    // Text in der Akzentfarbe (Links, aktive Menuepunkte)
    set("--sky-400", `rgb(${(light ? readable([r, g, b], [240, 243, 248], BLACK, 5.6) : readable([r, g, b], [38, 46, 58], WHITE, 5.6)).join(" ")})`);

    const rr = RADII[st.radius] || RADII.normal;
    if (st.radius && st.radius !== "normal") { set("--r-sm", rr[0] + "px"); set("--r-md", rr[1] + "px"); set("--r-lg", rr[2] + "px"); }
    if (st.calm) root.classList.add("th-calm");
    if (!plain) root.classList.add("th-on");                       // der Glanz des klassischen Designs in der gewaehlten Farbe
    paintBar(root.style.getPropertyValue("--ink").trim() || "#0b1016");
    return st;
  }

  window.THEME = { TONES, ACCENTS, RADII, SIZES, DEF, apply, isDefault };
  apply();
  try {
    const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)");
    if (mq && mq.addEventListener) mq.addEventListener("change", () => { if (read().mode === "auto") apply(); });
  } catch { /* ignore */ }
})();
