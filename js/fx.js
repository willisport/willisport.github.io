/* ---------------------------------------------------------------------------
   Effekte: Hover-Fenster fuer Einheiten (ohne Anklicken), Zahlen zaehlen hoch,
   Pfeiltasten zum Blaettern (Woche, Ernaehrung).
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const canHover = !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  const on = (k) => !window.FX || window.FX.get(k);          // Schalter aus den Einstellungen (Zahnrad)

  /* ------------------------------------------------------------ Hover-Fenster */

  const TYPE_COLORS = { lauf: "#30d158", rad: "#ff9f0a", kraft: "#bf5af2", emom: "#bf5af2", core: "#64d2ff" };
  let card = null, showTimer = 0, current = null, lastX = 0, lastY = 0, moveRaf = 0;

  function typeColor(det) {
    const m = (det.className || "").match(/\bt-(\w+)/);
    return TYPE_COLORS[m && m[1]] || "#0a84ff";
  }

  function build(det) {
    const sum = det.querySelector(":scope > summary");
    if (!sum) return "";
    const text = (sel) => ((sum.querySelector(sel) || {}).textContent || "").trim();
    const name = text(".uacc-name"), time = text(".uacc-time"), dur = text(".uacc-dur");
    const chips = [...sum.querySelectorAll(".uacc-chip, .unit-key-badge")].map(c => c.textContent.trim()).filter(Boolean);
    let html = `<div class="hc-title">${esc(name)}</div><div class="hc-meta">`;
    if (time && time !== "–") html += `<span class="hc-chip">${esc(time)} Uhr</span>`;
    if (dur) html += `<span class="hc-chip">${esc(dur)}</span>`;
    chips.forEach(c => { html += `<span class="hc-chip">${esc(c)}</span>`; });
    html += "</div>";
    const body = det.querySelector(":scope > .uacc-body");
    if (body) {
      const c = body.cloneNode(true);
      c.querySelectorAll(".uacc-controls, .moved-note, .anim-panel, .lx-anim").forEach(e => e.remove());
      c.querySelectorAll(".has-anim").forEach(e => {
        e.classList.remove("has-anim", "anim-open");
        ["tabindex", "role", "aria-label", "data-anim-checked"].forEach(a => e.removeAttribute(a));
      });
      html += c.innerHTML;
    }
    html += '<div class="hc-hint">Klicken öffnet die Einheit mit allen Details</div>';
    return html;
  }

  function place(x, y) {
    if (!card) return;
    const w = card.offsetWidth || 380, h = card.offsetHeight || 200;
    let left = x + 18, top = y + 14;
    if (left + w > window.innerWidth - 10) left = Math.max(10, x - w - 18);
    if (top + h > window.innerHeight - 10) top = Math.max(10, window.innerHeight - h - 10);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function show(det) {
    if (!card) {
      card = document.createElement("div");
      card.className = "hovercard";
      card.setAttribute("aria-hidden", "true");
      document.body.appendChild(card);
    }
    const html = build(det);
    if (!html) return;
    card.innerHTML = html;
    card.style.setProperty("--hc", typeColor(det));
    place(lastX, lastY);
    card.classList.add("is-on");
  }

  function hide() {
    clearTimeout(showTimer);
    current = null;
    if (card) card.classList.remove("is-on");
  }

  if (canHover) {
    document.addEventListener("mouseover", (e) => {
      if (!on("hover")) { if (current) hide(); return; }
      const sum = e.target.closest ? e.target.closest("summary") : null;
      const det = sum && sum.parentElement && sum.parentElement.classList.contains("unit-acc") ? sum.parentElement : null;
      if (!det) { if (current && !(e.target.closest && e.target.closest(".hovercard"))) hide(); return; }
      if (det === current) return;
      hide();
      if (det.open) return;                                    // aufgeklappt: steht ohnehin alles da
      current = det;
      lastX = e.clientX; lastY = e.clientY;
      showTimer = setTimeout(() => { if (current === det && !det.open) show(det); }, 150);
    });
    document.addEventListener("mousemove", (e) => {
      lastX = e.clientX; lastY = e.clientY;
      if (!current || !card || !card.classList.contains("is-on") || moveRaf) return;
      moveRaf = requestAnimationFrame(() => { moveRaf = 0; place(lastX, lastY); });
    });
    document.addEventListener("click", hide, true);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("blur", hide);
  }

  /* ------------------------------------------------------------ Zahlen zaehlen hoch */

  const counted = new Set();
  const NUM_RE = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/;

  function countUp(el) {
    if (reduceMotion || !on("countup") || el.dataset.cu === "1" || el.offsetParent === null) return;
    const node = el.firstChild;
    if (!node || node.nodeType !== 3) return;
    const original = node.nodeValue;
    const m = original.trim().match(NUM_RE);
    if (!m) return;
    const panel = el.closest(".tab-panel");
    const label = ((el.parentElement && el.parentElement.querySelector(".stat-label")) || {}).textContent || "";
    const key = `${panel ? panel.id : ""}|${label}|${original.trim()}`;
    el.dataset.cu = "1";
    if (counted.has(key)) return;
    counted.add(key);
    const dec = m[2] ? m[2].length : 0;
    const target = parseFloat(m[1].replace(/\./g, "") + (m[2] ? "." + m[2] : ""));
    if (!isFinite(target) || target === 0) return;
    const t0 = performance.now(), dur = 650;
    const fmt = (v) => v.toLocaleString("de-DE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    (function step(now) {
      const k = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      node.nodeValue = k >= 1 ? original : fmt(target * eased);
      if (k < 1 && node.parentNode) requestAnimationFrame(step);
    })(t0);
  }

  function scan(root) {
    (root || document).querySelectorAll(".tab-panel.is-active .stat-value").forEach(countUp);
  }
  let scanScheduled = false;
  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => { scanScheduled = false; scan(document); });
  }
  new MutationObserver((records) => {
    if (records.every(r => r.target.closest && (r.target.closest(".anim-stage") || r.target.closest(".hovercard")))) return;
    scheduleScan();
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("[data-tab]")) setTimeout(scheduleScan, 60); });

  /* ------------------------------------------------------------ Seitenwechsel: Laser + "Scan"-Einblendung */

  let lastTabIdx = -1;
  function tabOrder() { return [...document.querySelectorAll(".sidenav [data-tab]")].map(b => b.dataset.tab); }
  function tabEffect(tab) {
    const order = tabOrder(), idx = order.indexOf(tab);
    const up = lastTabIdx >= 0 && idx >= 0 && idx < lastTabIdx;
    if (idx >= 0) lastTabIdx = idx;
    if (reduceMotion || !on("tabfx")) return;
    const panel = document.getElementById("tab-" + tab);
    if (!panel) return;
    panel.classList.remove("fx-scan", "fx-scan-up");
    void panel.offsetWidth;
    panel.classList.add(up ? "fx-scan-up" : "fx-scan");
    setTimeout(() => panel.classList.remove("fx-scan", "fx-scan-up"), 900);
    const laser = document.createElement("div");
    laser.className = "fx-laser" + (up ? " is-up" : "");
    document.body.appendChild(laser);
    setTimeout(() => laser.remove(), 900);
  }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest ? e.target.closest("[data-tab]") : null;
    if (btn && btn.dataset.tab) tabEffect(btn.dataset.tab);
  });
  (function initTabIdx() { const a = document.querySelector(".sidenav [data-tab].is-active"); if (a) lastTabIdx = tabOrder().indexOf(a.dataset.tab); })();

  /* ------------------------------------------------------------ Pfeiltasten */

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (!on("arrows")) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (document.activeElement && document.activeElement.isContentEditable)) return;
    const panel = document.querySelector(".tab-panel.is-active");
    if (!panel) return;
    const ids = panel.id === "tab-woche" ? ["wp-prev", "wp-next"] : panel.id === "tab-ernaehrung" ? ["nut-prev", "nut-next"] : null;
    if (!ids) return;
    const btn = document.getElementById(ids[e.key === "ArrowLeft" ? 0 : 1]);
    if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  });
})();
