/* ---------------------------------------------------------------------------
   Diagramme: eine gemeinsame Linien-/Balken-Funktion (chartHtml) und kleine Ringe.
   Gezeichnet wird in der echten Breite des Kastens, deshalb sind die Zahlen ueberall gleich gross; dreht man das Handy,
   aendert die Schriftgroesse oder klappt den Bereich auf, wird neu gezeichnet. Antippen zeigt die Werte einer Stelle.
   --------------------------------------------------------------------------- */

function fxEsc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

const CHARTS = new Map();            // Kennung -> Angaben zum Diagramm
let CHART_NO = 0;

/** Diagramm als HTML; gezeichnet wird es, sobald es auf der Seite steht.
    spec: { label: Titel fuer Screenreader, h: Hoehe, x: [{tick: kurz fuer die Achse, name: lang}], pos: [Zahl je Punkt] (Abstaende nach Datum),
      series: [{kind: "bar"|"line"|"dot", name, color, soft: blass, values: [Zahl|null]}], fmt: Zahl -> Text mit Einheit, tickFmt: Zahl -> Text der Achse,
      min, max: Achse festlegen, invert: klein = oben, now: Stelle der heute-Linie (Kommazahl), marks: [{at, text}] Striche mit Nummer,
      read: i -> Text beim Antippen, start: Text davor, legend: false, compact: true = nur die Linie } */
function chartHtml(spec) {
  const id = "ch" + (++CHART_NO);
  CHARTS.set(id, spec);
  if (CHARTS.size > 80) [...CHARTS.keys()].slice(0, 40).forEach(k => { if (!document.querySelector(`[data-ch="${k}"]`)) CHARTS.delete(k); });
  const h = spec.h || (spec.compact ? 48 : 170);
  if (spec.compact) return `<div class="ch is-compact" data-ch="${id}" role="img" aria-label="${fxEsc(chartText(spec))}"><div class="ch-box" style="height:${h}px"></div></div>`;
  const legend = spec.legend === false || spec.series.length < 2 ? "" : `<div class="ch-legend">${spec.series.map(s => `<span><i class="is-${s.kind}${s.soft ? " is-soft" : ""}" style="--sc:${s.color}"></i>${fxEsc(s.name)}</span>`).join("")}</div>`;
  return `
    <div class="ch" data-ch="${id}" role="group" tabindex="0" aria-label="${fxEsc(chartText(spec))}">
      <div class="ch-read" aria-live="polite">${fxEsc(chartStart(spec))}</div>
      <div class="ch-box" style="height:${h}px"></div>
      ${legend}
    </div>`;
}

const chartFmt = (spec, v) => (spec.fmt || (x => fmtNum(x)))(v);
function chartRead(spec, i) {
  if (spec.read) return spec.read(i);
  const vals = spec.series.filter(s => s.values[i] != null).map(s => `${spec.series.length > 1 ? s.name + " " : ""}${chartFmt(spec, s.values[i])}`);
  return `${spec.x[i].name || spec.x[i].tick}: ${vals.join(" · ") || "kein Wert"}`;
}
function chartStart(spec) {
  if (spec.start != null) return spec.start;
  for (let i = spec.x.length - 1; i >= 0; i--) if (spec.series.some(s => s.values[i] != null)) return chartRead(spec, i);
  return "";
}
/** Alles in Worten (fuer Screenreader); bei vielen Werten nur die letzten zwoelf */
function chartText(spec) {
  const all = spec.x.map((_, i) => i).filter(i => spec.series.some(s => s.values[i] != null));
  return `${spec.label || "Diagramm"}. ${all.slice(-12).map(i => chartRead(spec, i)).join("; ")}`;
}

/** Runde Zahlen fuer die Achse */
function niceTicks(min, max, count = 4) {
  const span = max - min || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6 || 0);
  return out;
}

function chartLayout(spec, w, h) {
  const vals = spec.series.flatMap(s => s.values).filter(v => v != null && Number.isFinite(v)), n = spec.x.length;
  const bars = spec.series.some(s => s.kind === "bar");
  let lo = spec.min != null ? spec.min : bars ? 0 : Math.min(...vals), hi = spec.max != null ? spec.max : Math.max(...vals);
  if (!vals.length) { lo = 0; hi = 1; }
  if (hi <= lo) { hi = lo + 1; if (!bars && spec.min == null) lo -= 1; }
  const steps = spec.tickSteps;
  let ticks = steps ? (() => { const st = steps.find(s => (hi - lo) / s <= 4) || steps[steps.length - 1], out = []; for (let v = Math.floor(lo / st) * st; v < hi + st - 1e-9; v += st) out.push(Math.round(v * 1e6) / 1e6 || 0); return out; })() : niceTicks(lo, hi, 4);
  if (!steps) { const st = ticks[1] - ticks[0] || 1; if (spec.min == null && !bars && ticks[0] > lo) ticks.unshift(ticks[0] - st); if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + st); }
  if (spec.max != null) ticks = ticks.filter(t => t <= spec.max);
  lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
  const tickText = ticks.map(t => (spec.tickFmt || (v => fmtNum(v)))(t));
  const L = spec.compact ? 4 : 8 + Math.max(...tickText.map(t => t.length)) * 7, R = spec.compact ? 5 : 10, T = spec.compact ? 5 : spec.marks && spec.marks.length ? 24 : 8, B = spec.compact ? 5 : 24;
  const iw = Math.max(10, w - L - R), ih = Math.max(10, h - T - B), slot = iw / Math.max(1, n);
  const pos = spec.pos, p0 = pos ? pos[0] : 0, span = pos ? Math.max(1e-9, pos[pos.length - 1] - p0) : 1;
  const at = (i) => (bars ? L + slot * (i + 0.5) : n < 2 ? L + iw / 2 : L + iw * i / (n - 1));
  const X = (i) => (pos ? (n < 2 ? L + iw / 2 : L + iw * (pos[i] - p0) / span) : at(i));
  const Y = (v) => { const t = (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo); return spec.invert ? T + t * ih : T + ih - t * ih; };
  return { L, R, T, B, iw, ih, slot, n, X, Y, at, ticks, tickText, bars };
}

function chartSvg(spec, w, h) {
  const g = chartLayout(spec, w, h), f = (x) => x.toFixed(1), base = g.T + g.ih;
  let out = "";
  if (!spec.compact) {
    out += g.ticks.map((t, k) => `<line class="ch-grid" x1="${g.L}" x2="${f(w - g.R)}" y1="${f(g.Y(t))}" y2="${f(g.Y(t))}"/><text class="ch-num" x="${g.L - 6}" y="${f(g.Y(t) + 4)}" text-anchor="end">${fxEsc(g.tickText[k])}</text>`).join("");
    // Beschriftung unten: vom letzten Punkt nach vorn, nur so viele wie Platz haben
    let limit = w + 1;
    for (let i = g.n - 1; i >= 0; i--) {
      const t = spec.x[i].tick;
      if (!t) continue;
      const tw = String(t).length * 6.6, x = Math.max(g.L + tw / 2 - 4, Math.min(w - tw / 2, g.X(i)));
      if (x + tw / 2 > limit) continue;
      out += `<text class="ch-num" x="${f(x)}" y="${h - 6}" text-anchor="middle">${fxEsc(t)}</text>`;
      limit = x - tw / 2 - 5;
    }
  }
  spec.series.filter(s => s.kind === "bar").forEach((s, k, all) => {
    const over = all.length > 1, bw = Math.max(2, Math.min(26, g.slot * 0.72)) * (over && k > 0 ? (g.slot < 14 ? 1 : 0.62) : 1);      // geplant breit und blass dahinter, gemacht davor
    out += s.values.map((v, i) => (v > 0 ? `<rect class="ch-bar${s.soft ? " is-soft" : ""}" x="${f(g.X(i) - bw / 2)}" y="${f(g.Y(v))}" width="${f(bw)}" height="${f(Math.max(1.5, base - g.Y(v)))}" rx="${Math.min(4, bw / 3).toFixed(1)}" style="fill:${s.color}"/>` : "")).join("");
  });
  if (spec.now != null && !spec.compact) {
    const i = Math.floor(spec.now), x = g.at(i) + (spec.now - i - (g.bars ? 0.5 : 0)) * (g.bars ? g.slot : g.iw / Math.max(1, g.n - 1));
    out += `<line class="ch-now" x1="${f(x)}" x2="${f(x)}" y1="${g.T}" y2="${f(base)}"/>`;
  }
  (spec.marks || []).forEach((m, k) => {
    const x = Math.max(9, Math.min(w - 9, g.X(Math.floor(m.at)) + (m.at % 1) * g.slot - g.slot / 2));
    out += `<line class="ch-mark" x1="${f(x)}" x2="${f(x)}" y1="${g.T - 4}" y2="${f(base)}"/><text class="ch-mark-no" x="${f(x)}" y="13" text-anchor="middle">${k + 1}</text>`;
  });
  spec.series.filter(s => s.kind !== "bar").forEach(s => {
    const pts = s.values.map((v, i) => (v == null ? null : { x: g.X(i), y: g.Y(v), i })).filter(Boolean);
    if (!pts.length) return;
    if (s.kind === "line" && pts.length > 1) out += `<path class="ch-line${s.soft ? " is-soft" : ""}" d="${pts.map((p, i) => `${i ? "L" : "M"}${f(p.x)},${f(p.y)}`).join("")}" style="stroke:${s.color}"/>`;
    const r = spec.compact ? 0 : s.kind === "dot" ? (g.slot < 14 ? 2.2 : 3.5) : pts.length > 24 ? 0 : 3;
    if (r) out += pts.map(p => `<circle class="ch-dot" cx="${f(p.x)}" cy="${f(p.y)}" r="${r}" style="fill:${s.color}"/>`).join("");
    if (s.kind === "line") { const p = pts[pts.length - 1]; out += `<circle class="ch-dot is-last" cx="${f(p.x)}" cy="${f(p.y)}" r="${spec.compact ? 3.5 : 5}" style="fill:${s.color}"/>`; }
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" focusable="false">${out}<line class="ch-cursor" x1="0" x2="0" visibility="hidden" y1="${g.T}" y2="${f(base)}"/></svg>`;
}

function drawChart(el) {
  const spec = CHARTS.get(el.dataset.ch), box = el.querySelector(".ch-box");
  if (!spec || !box) return;
  const w = Math.floor(box.clientWidth);
  if (!w || String(w) === el.dataset.w) return;
  el.dataset.w = w;
  box.innerHTML = spec.x.length ? chartSvg(spec, w, box.clientHeight) : "";
  if (el.dataset.at) chartPick(el, Number(el.dataset.at));
}

/** Stelle i auswaehlen: Strich im Bild und Text darueber */
function chartPick(el, i) {
  const spec = CHARTS.get(el.dataset.ch), box = el.querySelector(".ch-box"), svg = box && box.querySelector("svg"), read = el.querySelector(".ch-read");
  if (!spec || !svg || !read) return;
  i = Math.max(0, Math.min(spec.x.length - 1, i));
  el.dataset.at = i;
  const x = chartLayout(spec, box.clientWidth, box.clientHeight).X(i), c = svg.querySelector(".ch-cursor");
  c.setAttribute("x1", x); c.setAttribute("x2", x); c.removeAttribute("visibility");
  read.textContent = chartRead(spec, i);
}
function chartIndexAt(el, clientX) {
  const spec = CHARTS.get(el.dataset.ch), box = el.querySelector(".ch-box"), r = box.getBoundingClientRect();
  if (!spec || !r.width) return -1;
  const g = chartLayout(spec, box.clientWidth, box.clientHeight), x = (clientX - r.left) * box.clientWidth / r.width;
  let best = -1, d = Infinity;
  for (let i = 0; i < g.n; i++) if (spec.series.some(s => s.values[i] != null)) { const dx = Math.abs(g.X(i) - x); if (dx < d) { d = dx; best = i; } }
  return best;
}
document.addEventListener("click", (e) => {
  const box = e.target.closest && e.target.closest(".ch:not(.is-compact) .ch-box");
  if (!box) return;
  const el = box.closest(".ch"), i = chartIndexAt(el, e.clientX);
  if (i >= 0) chartPick(el, i);
});
document.addEventListener("pointermove", (e) => {                     // Maus: Wert unter dem Zeiger, ohne Klick
  if (e.pointerType !== "mouse" || !e.target.closest) return;
  const box = e.target.closest(".ch:not(.is-compact) .ch-box"), el = box && box.closest(".ch"), i = el ? chartIndexAt(el, e.clientX) : -1;
  if (i >= 0 && String(i) !== el.dataset.at) chartPick(el, i);
}, { passive: true });
document.addEventListener("keydown", (e) => {
  const el = e.target.classList && e.target.classList.contains("ch") ? e.target : null, step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!el || !step) return;
  const spec = CHARTS.get(el.dataset.ch);
  let i = el.dataset.at ? Number(el.dataset.at) + step : spec.x.length - 1;
  while (i > 0 && i < spec.x.length - 1 && !spec.series.some(s => s.values[i] != null)) i += step;
  e.preventDefault();
  chartPick(el, i);
});

/* Neue Diagramme zeichnen, sobald sie auf der Seite stehen; bei anderer Breite nochmal. */
const CHART_SIZE = new ResizeObserver(list => list.forEach(x => drawChart(x.target)));
new MutationObserver(() => {
  document.querySelectorAll(".ch:not([data-seen])").forEach(el => { el.dataset.seen = "1"; drawChart(el); CHART_SIZE.observe(el); });
}).observe(document.documentElement, { childList: true, subtree: true });

/** Einfache Linie: points [{value, label, name?}]; opts {compact, invert, fmt, min, max, label} */
function lineChartSVG(points, opts = {}) {
  const list = points || [];
  if (!list.length) return opts.compact ? "" : '<p class="card-note">Noch keine Daten.</p>';
  return chartHtml({
    label: opts.label || "Verlauf", compact: opts.compact, invert: opts.invert, fmt: opts.fmt, min: opts.min, max: opts.max, h: opts.h,
    x: list.map(p => ({ tick: p.label, name: p.name || p.label })), series: [{ kind: "line", name: "", color: "var(--sky-400)", values: list.map(p => p.value) }],
  });
}

/* ---------- Ringe ---------- */

/** items: [{label, value, color}] · opts: {size, stroke, big, small} */
function fxDonutSVG(items, opts = {}) {
  const size = opts.size || 132, stroke = opts.stroke || 15;
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const list = (items || []).filter(i => i.value > 0);
  const total = list.reduce((s, i) => s + i.value, 0);
  if (!total) return "";
  const gap = list.length > 1 ? 3 : 0;
  let offset = 0;
  const segs = list.map((it, i) => {
    const len = Math.max(0.5, (it.value / total) * c - gap), rest = c - len;
    const seg = `<circle class="fx-donut-seg" cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" stroke="${it.color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${len.toFixed(2)} ${rest.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${mid} ${mid})"
        style="--len:${len.toFixed(2)}; --rest:${rest.toFixed(2)}; --c:${c.toFixed(2)}; --seg:${it.color}; animation-delay:${(i * 0.09).toFixed(2)}s;"><title>${fxEsc(it.label)} ${fxEsc(it.text || "")}</title></circle>`;
    offset += len + gap;
    return seg;
  }).join("");
  return `
    <svg class="fx-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${fxEsc(opts.label || "Verteilung")}">
      <circle cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" class="fx-donut-track" stroke-width="${stroke}"/>
      ${segs}
      ${opts.big ? `<text class="fx-donut-big" x="${mid}" y="${mid + 1}" text-anchor="middle">${fxEsc(opts.big)}</text>` : ""}
      ${opts.small ? `<text class="fx-donut-small" x="${mid}" y="${mid + 15}" text-anchor="middle">${fxEsc(opts.small)}</text>` : ""}
    </svg>`;
}

/** Fortschrittsring: pct 0..100 · opts: {size, stroke, color, big, small, label} */
function fxRingSVG(pct, opts = {}) {
  const size = opts.size || 96, stroke = opts.stroke || 10, color = opts.color || "var(--teal)";
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const len = (p / 100) * c;
  return `
    <svg class="fx-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${fxEsc(opts.label || "Fortschritt")}">
      <circle cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" class="fx-donut-track" stroke-width="${stroke}"/>
      <circle class="fx-donut-seg" ${p ? "" : "visibility=\"hidden\""} cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" transform="rotate(-90 ${mid} ${mid})"
        style="--len:${len.toFixed(2)}; --rest:${(c - len).toFixed(2)}; --c:${c.toFixed(2)}; --seg:${color};"/>
      <text class="fx-donut-big" x="${mid}" y="${mid + (opts.small ? 2 : size * 0.08)}" text-anchor="middle" style="font-size:${Math.round(size * 0.22)}px">${fxEsc(opts.big != null ? opts.big : Math.round(p) + " %")}</text>
      ${opts.small ? `<text class="fx-donut-small" x="${mid}" y="${mid + 18}" text-anchor="middle">${fxEsc(opts.small)}</text>` : ""}
    </svg>`;
}
