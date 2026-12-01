/* ---------------------------------------------------------------------------
   Übungs-Animationen: eine Übung antippen -> oben der Name, darunter die Bewegung
   als kleine Animation mit Schritten und Tipps. Neue Übungen: unten in ANIMS
   eintragen (match = Teil des Namens, frame(p) = Strichfigur zum Zeitpunkt p).
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  const f1 = (n) => Number(n).toFixed(1);
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const rad = (deg) => (deg * Math.PI) / 180;

  /** Wiederholung: hoch (0-40 %), oben halten (bis 50 %), runter (bis 90 %), unten kurz warten. 0 = unten, 1 = oben. */
  function rep(p) {
    if (p < 0.4) return ease(p / 0.4);
    if (p < 0.5) return 1;
    if (p < 0.9) return 1 - ease((p - 0.5) / 0.4);
    return 0;
  }

  /** Punkt in Richtung deg (0 = nach unten, im Uhrzeigersinn: 90 = nach links) im Abstand len. */
  function pt(x, y, len, deg) {
    return [x - len * Math.sin(rad(deg)), y + len * Math.cos(rad(deg))];
  }

  /** Knie/Ellbogen zwischen Hüfte a und Knöchel b; forward = Gelenk zeigt nach rechts. */
  function joint(a, b, l1, l2, right) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01);
    const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    const ux = dx / d, uy = dy / d;
    const sgn = right ? -1 : 1;
    return [a[0] + ux * x + -uy * h * sgn, a[1] + uy * x + ux * h * sgn];
  }

  const line = (a, b, cls) => `<line class="${cls}" x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"/>`;
  const poly = (pts, cls) => `<polyline class="${cls}" points="${pts.map(q => f1(q[0]) + "," + f1(q[1])).join(" ")}"/>`;
  const dot = (c, r, cls) => `<circle class="${cls}" cx="${f1(c[0])}" cy="${f1(c[1])}" r="${r}"/>`;
  const label = (x, y, text, anchor) => `<text class="a-text" x="${x}" y="${y}" text-anchor="${anchor || "middle"}">${text}</text>`;

  /* ------------------------------------------------------------------ Kabelturm-Curl (Strict / Hammer / Switch) */

  function cableCurlFrame(variant) {
    return function (p) {
      const k = rep(p);
      const up = p < 0.5;
      const th = 5 + 135 * k;
      const S = [180, 74], H = [182, 132], E = [168, 112];
      const hand = pt(E[0], E[1], 38, th);
      const pulley = [43, 188];
      // Gewichtsblock im Turm hebt sich, wenn du ziehst
      let plates = "";
      for (let i = 0; i < 6; i++) plates += `<rect class="a-plate" x="34" y="${f1(98 + i * 13 - k * 14)}" width="18" height="10" rx="2"/>`;
      // Griff-Anzeige: Daumenrichtung von vorn gesehen
      let phi;
      if (variant === "hammer") phi = 0;
      else if (variant === "strict") phi = 90;
      else phi = 90 * clamp01((k - 0.3) / 0.5);
      const gc = [272, 46];
      const thumb = [gc[0] + 12 * Math.sin(rad(phi)), gc[1] - 12 * Math.cos(rad(phi))];
      let text;
      if (variant === "hammer") {
        text = p < 0.4 ? "Hoch: Daumen zeigt zur Decke, Ellbogen bleibt vorn am Körper"
          : p < 0.5 ? "Oben kurz anspannen"
          : p < 0.9 ? "Langsam ablassen (ca. 3 Sekunden)" : "Unten: Spannung halten, Arm nicht ganz durchstrecken";
      } else if (variant === "switch") {
        text = p < 0.4 ? (k < 0.3 ? "Start im Hammergriff: Daumen oben" : "Jetzt die Hand nach außen drehen, bis die Handfläche nach oben zeigt")
          : p < 0.5 ? "Oben: Handfläche zur Decke, kurz anspannen"
          : p < 0.9 ? (k > 0.5 ? "Langsam ablassen, Handfläche bleibt oben" : "Beim Ablassen zurück in den Hammergriff drehen") : "Unten: wieder Hammergriff, Spannung halten";
      } else {
        text = p < 0.4 ? "Hoch: Handfläche zeigt nach oben, Ellbogen bleibt vorn"
          : p < 0.5 ? "Oben kurz anspannen"
          : p < 0.9 ? "Langsam ablassen (ca. 3 Sekunden)" : "Unten: Spannung halten";
      }
      const svg = `
        <line class="a-prop" x1="16" y1="200" x2="304" y2="200"/>
        <rect class="a-prop" x="28" y="40" width="30" height="160" rx="4" fill="none"/>
        ${plates}
        ${dot(pulley, 7, "a-prop-fill")}
        ${line(pulley, hand, "a-cable")}
        ${line(S, [S[0], S[1] - 8], "a-neck")}
        ${dot([180, 52], 12, "a-head")}
        ${line(S, H, "a-body")}
        ${poly([H, [181, 166], [180, 197]], "a-body")}
        ${line([180, 198], [162, 198], "a-body")}
        <ellipse class="a-glow" cx="171" cy="93" rx="7" ry="17" transform="rotate(14 171 93)" style="opacity:${f1(0.15 + 0.7 * k)}"/>
        ${line(S, E, "a-limb")}
        ${line(E, hand, "a-limb")}
        ${dot(hand, 6, "a-hand")}
        ${dot(gc, 18, "a-inset")}
        ${dot(thumb, 4.5, "a-thumb")}
        ${label(gc[0], 78, "Griff von vorn")}
        ${label(gc[0], 90, "(Punkt = Daumen)")}
        ${label(43, 22, "Kabelturm")}
        ${label(43, 34, "tiefe Rolle")}`;
      return { svg, text };
    };
  }

  /* ------------------------------------------------------------------ Wadendehnung an der Wand */

  function calfFrame(p) {
    // 0-45 %: Knie gestreckt, 55-95 %: Knie leicht gebeugt, dazwischen weich übergehen
    let m;
    if (p < 0.45) m = 0;
    else if (p < 0.55) m = ease((p - 0.45) / 0.1);
    else if (p < 0.95) m = 1;
    else m = 1 - ease((p - 0.95) / 0.05);
    const alpha = 38;
    const sa = Math.sin(rad(alpha)), ca = Math.cos(rad(alpha));
    const backAnkle = [96, 194];
    const H = [backAnkle[0] + 100 * sa + 8 * m, backAnkle[1] - 100 * ca + 10 * m];
    const S = [H[0] + 58 * sa, H[1] - 58 * ca];
    const head = [S[0] + 21 * sa, S[1] - 21 * ca];
    const backKnee = m < 0.001 ? [backAnkle[0] + 48 * sa, backAnkle[1] - 48 * ca] : joint(H, backAnkle, 52, 48, true);
    const frontAnkle = [190, 194];
    const frontKnee = joint(H, frontAnkle, 52, 48, true);
    const hand = [248, 72];
    const elbow = joint(S, hand, 30, 30, false);
    const calfY = 0.38 + 0.4 * m;                  // Dehnung wandert beim Beugen tiefer (Soleus)
    const cx = backKnee[0] + (backAnkle[0] - backKnee[0]) * calfY;
    const cy = backKnee[1] + (backAnkle[1] - backKnee[1]) * calfY;
    const pulse = 0.45 + 0.35 * Math.sin(p * Math.PI * 8);
    const text = m < 0.5
      ? "Hinteres Knie gestreckt, Ferse am Boden: Becken nach vorn, du spürst den oberen Teil der Wade (ca. 45 s)"
      : "Hinteres Knie leicht beugen, Ferse bleibt unten: jetzt dehnt sich der tiefe Wadenmuskel (ca. 30 s)";
    const svg = `
      <line class="a-prop" x1="16" y1="200" x2="304" y2="200"/>
      <rect class="a-prop" x="250" y="26" width="16" height="174" fill="none"/>
      <path class="a-prop" d="M250 60 l16 -10 M250 90 l16 -10 M250 120 l16 -10 M250 150 l16 -10 M250 180 l16 -10"/>
      ${line([S[0], S[1] - 2], [head[0] - 4 * sa, head[1] + 4 * ca], "a-neck")}
      ${dot(head, 12, "a-head")}
      ${line(H, S, "a-body")}
      <ellipse class="a-glow" cx="${f1(cx)}" cy="${f1(cy)}" rx="8" ry="18" transform="rotate(${f1(-alpha + 8)} ${f1(cx)} ${f1(cy)})" style="opacity:${f1(pulse)}"/>
      ${poly([H, backKnee, backAnkle], "a-body")}
      ${line([backAnkle[0] - 8, 198], [backAnkle[0] + 26, 198], "a-body")}
      ${poly([H, frontKnee, frontAnkle], "a-body")}
      ${line([frontAnkle[0] - 6, 198], [frontAnkle[0] + 22, 198], "a-body")}
      ${poly([S, elbow, hand], "a-limb")}
      ${label(88, 216, "Ferse bleibt am Boden", "start")}
      ${label(192, 18, "Wand", "middle").replace('x="192"', 'x="258"')}`;
    return { svg, text };
  }

  /* ------------------------------------------------------------------ Registry */

  const CURL_TIPS = [
    "Zu schwer, wenn du den Rücken nach hinten lehnst oder aus der Hüfte schwingst.",
    "Beim Hochgehen ausatmen, beim Ablassen einatmen.",
  ];

  const ANIMS = [
    {
      id: "switchCurl", match: /switch/i, title: "Switch-Curl am Kabelturm", period: 5200, frame: cableCurlFrame("switch"),
      steps: [
        "Stell dich aufrecht vor den Kabelturm, die Rolle ganz unten. Füße hüftbreit, Schultern locker.",
        "Ellbogen bleiben vorn an den Rippen. Nur der Unterarm bewegt sich.",
        "Start im Hammergriff: Daumen zeigt nach oben.",
        "Beim Hochcurlen die Hand nach außen drehen, bis die Handfläche oben zur Decke zeigt.",
        "Oben 1 Sekunde anspannen, dann in ca. 3 Sekunden ablassen und zurück in den Hammergriff drehen.",
      ],
      tips: CURL_TIPS,
    },
    {
      id: "hammerCurl", match: /hammer/i, title: "Hammer-Curl am Kabelturm", period: 5200, frame: cableCurlFrame("hammer"),
      steps: [
        "Stell dich aufrecht vor den Kabelturm, die Rolle ganz unten. Seil- oder Hammergriff halten.",
        "Daumen zeigt die ganze Zeit nach oben, so hältst du einen Hammer.",
        "Ellbogen bleiben vorn an den Rippen. Hochcurlen, bis die Hand vor der Schulter ist.",
        "Oben 1 Sekunde anspannen, in ca. 3 Sekunden ablassen, nicht schwingen.",
      ],
      tips: CURL_TIPS.concat(["Der Hammergriff trainiert zusätzlich den Unterarm und den tiefen Armbeuger."]),
    },
    {
      id: "strictCurl", match: /curl/i, title: "Strict Curl (Bizepscurl)", period: 5200, frame: cableCurlFrame("strict"),
      steps: [
        "Aufrecht stehen, Griff mit nach oben gedrehten Handflächen halten.",
        "Ellbogen bleiben vorn an den Rippen, der Oberarm bewegt sich nicht.",
        "Hochcurlen, bis die Hand vor der Schulter ist. Oben 1 Sekunde anspannen.",
        "In ca. 3 Sekunden ablassen, nicht schwingen.",
      ],
      tips: CURL_TIPS,
    },
    {
      id: "calfStretch", match: /^Wadendehn|^Waden(?!heben)/i, title: "Wadendehnung an der Wand", period: 9000, frame: calfFrame,
      steps: [
        "Stell dich einen großen Schritt von der Wand entfernt hin, die Hände liegen auf Schulterhöhe an der Wand.",
        "Ein Bein weit nach hinten: Ferse bleibt am Boden, die Zehen zeigen nach vorn.",
        "Hinteres Knie gestreckt, Becken nach vorn schieben, bis die Wade zieht. 45 Sekunden halten.",
        "Dann das hintere Knie leicht beugen, die Ferse bleibt unten. So dehnst du den tiefen Wadenmuskel. 30 Sekunden.",
        "Seite wechseln.",
      ],
      tips: ["Kein Wippen. Die Dehnung soll ziehen, aber nicht wehtun.", "Bei Knieproblemen das hintere Knie nicht durchdrücken."],
    },
  ];

  function findAnim(name) {
    const n = String(name || "").trim();
    return ANIMS.find(a => a.match.test(n)) || null;
  }

  /* ------------------------------------------------------------------ Panel + Abspielen */

  const ACTIVE = [];
  let raf = 0;
  const reduceMotion = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function render(entry, now) {
    const t = entry.paused ? entry.pausedAt : now - entry.t0;
    const p = ((t % entry.anim.period) + entry.anim.period) % entry.anim.period / entry.anim.period;
    const out = entry.anim.frame(p);
    entry.stage.innerHTML = out.svg;
    if (entry.phase.textContent !== out.text) entry.phase.textContent = out.text;
  }

  function loop(now) {
    raf = 0;
    for (let i = ACTIVE.length - 1; i >= 0; i--) {
      const e = ACTIVE[i];
      if (!e.panel.isConnected) { ACTIVE.splice(i, 1); continue; }
      if (!e.paused) render(e, now);
    }
    if (ACTIVE.length) raf = requestAnimationFrame(loop);
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  function buildPanel(anim, name) {
    const panel = document.createElement("div");
    panel.className = "anim-panel";
    panel.innerHTML = `
      <div class="anim-title">${esc(anim.title)}</div>
      <div class="anim-sub">${esc(name)}</div>
      <svg class="anim-stage" viewBox="0 0 320 224" role="img" aria-label="Animation: ${esc(anim.title)}"></svg>
      <div class="anim-phase" aria-live="off"></div>
      <div class="anim-ctl"><button type="button" class="btn-small anim-toggle">Pause</button></div>
      <ol class="anim-steps">${anim.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
      <ul class="anim-tips">${anim.tips.map(s => `<li>${esc(s)}</li>`).join("")}</ul>`;
    const entry = { anim, panel, stage: panel.querySelector(".anim-stage"), phase: panel.querySelector(".anim-phase"), t0: performance.now(), paused: false, pausedAt: 0 };
    const btn = panel.querySelector(".anim-toggle");
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const now = performance.now();
      if (entry.paused) { entry.t0 = now - entry.pausedAt; entry.paused = false; btn.textContent = "Pause"; }
      else { entry.pausedAt = now - entry.t0; entry.paused = true; btn.textContent = "Abspielen"; }
      if (!raf && ACTIVE.length) raf = requestAnimationFrame(loop);
    });
    if (reduceMotion()) {
      entry.paused = true;
      entry.pausedAt = anim.period * 0.45;
      btn.textContent = "Abspielen";
    }
    render(entry, entry.t0);
    ACTIVE.push(entry);
    if (!raf) raf = requestAnimationFrame(loop);
    return panel;
  }

  /* ------------------------------------------------------------------ Antippen */

  const ROW_SEL = ".exercise-row, .uacc-ex li, .lib-ex";

  function rowName(row) {
    if (row.classList.contains("lib-ex")) { const i = row.querySelector(".lx-name"); return i ? i.value.trim() : ""; }
    const n = row.querySelector(".exercise-name, b");
    return (n ? n.textContent : row.textContent || "").trim();
  }

  function tagRows(root) {
    (root || document).querySelectorAll(ROW_SEL).forEach(row => {
      if (row.classList.contains("lib-ex")) {          // Bibliothek (bearbeiten): Abspiel-Knopf neben der Übung
        const btn = row.querySelector(".lx-anim");
        if (btn) btn.hidden = !findAnim(rowName(row));
        return;
      }
      if (row.dataset.animChecked === "1" || row.closest(".anim-panel")) return;
      row.dataset.animChecked = "1";
      const anim = findAnim(rowName(row));
      if (!anim) return;
      row.classList.add("has-anim");
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-label", `${rowName(row)}: Anleitung mit Animation anzeigen`);
    });
  }

  function toggle(row) {
    const next = row.nextElementSibling;
    const own = row.tagName === "LI" ? row.querySelector(":scope > .anim-panel") : (next && next.classList.contains("anim-panel") ? next : null);
    if (own) { own.remove(); row.classList.remove("anim-open"); return; }
    const name = rowName(row);
    const anim = findAnim(name);
    if (!anim) return;
    const panel = buildPanel(anim, name);
    if (row.tagName === "LI") row.appendChild(panel);
    else row.insertAdjacentElement("afterend", panel);
    row.classList.add("anim-open");
  }

  document.addEventListener("click", (e) => {
    const lib = e.target.closest ? e.target.closest(".lx-anim") : null;
    if (lib) { toggle(lib.closest(".lib-ex")); return; }
    if (e.target.closest(".anim-panel")) return;
    if (e.target.closest("input, select, textarea, button, a")) return;
    const row = e.target.closest ? e.target.closest(ROW_SEL) : null;
    if (row && row.classList.contains("has-anim")) toggle(row);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.classList && e.target.classList.contains("has-anim")) {
      e.preventDefault();
      toggle(e.target);
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.classList && e.target.classList.contains("lx-name")) {
      const row = e.target.closest(".lib-ex");
      const btn = row && row.querySelector(".lx-anim");
      if (btn) btn.hidden = !findAnim(rowName(row));
    }
  });

  let scheduled = false;
  function scheduleTag() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; tagRows(document); });
  }
  new MutationObserver((records) => {
    if (records.every(r => r.target.closest && r.target.closest(".anim-stage"))) return;      // nur die Animation selbst hat sich bewegt
    scheduleTag();
  }).observe(document.documentElement, { childList: true, subtree: true });
  scheduleTag();

  function register(list) {
    list.forEach(a => ANIMS.push(a));
    document.querySelectorAll('[data-anim-checked="1"]:not(.has-anim)').forEach(r => { delete r.dataset.animChecked; });     // Zeilen nochmal prüfen
    scheduleTag();
  }
  const mix = (a, b, k) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k);
  window.EA = { f1, ease, clamp01, rad, rep, pt, joint, line, poly, dot, label, mix, register };
  window.ExerciseAnim = { findAnim, tagRows, ANIMS };
})();
