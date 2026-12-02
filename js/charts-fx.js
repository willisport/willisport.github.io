/* ---------------------------------------------------------------------------
   Kleine leuchtende Diagramme: Ring-Diagramm (Donut), Fortschrittsring,
   Tagesbalken. Reines SVG, zeichnen sich beim Einblenden (CSS-Animation).
   --------------------------------------------------------------------------- */

function fxEsc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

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
      <circle cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="${stroke}"/>
      ${segs}
      ${opts.big ? `<text class="fx-donut-big" x="${mid}" y="${mid + 1}" text-anchor="middle">${fxEsc(opts.big)}</text>` : ""}
      ${opts.small ? `<text class="fx-donut-small" x="${mid}" y="${mid + 15}" text-anchor="middle">${fxEsc(opts.small)}</text>` : ""}
    </svg>`;
}

/** Fortschrittsring: pct 0..100 */
function fxRingSVG(pct, opts = {}) {
  const size = opts.size || 96, stroke = opts.stroke || 10, color = opts.color || "var(--teal)";
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const len = (p / 100) * c;
  return `
    <svg class="fx-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${fxEsc(opts.label || "Fortschritt")}">
      <circle cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="${stroke}"/>
      <circle class="fx-donut-seg" cx="${mid}" cy="${mid}" r="${r.toFixed(2)}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" transform="rotate(-90 ${mid} ${mid})"
        style="--len:${len.toFixed(2)}; --rest:${(c - len).toFixed(2)}; --c:${c.toFixed(2)}; --seg:${color};"/>
      <text class="fx-donut-big" x="${mid}" y="${mid + 5}" text-anchor="middle" style="font-size:${Math.round(size * 0.22)}px">${fxEsc(opts.big != null ? opts.big : Math.round(p) + "%")}</text>
    </svg>`;
}

/** Tagesbalken: values [{label, value, color, today}] */
function fxDayBarsHtml(values, opts = {}) {
  const max = Math.max(1, ...values.map(v => v.value || 0));
  const fmt = opts.fmt || (v => v);
  return `
    <div class="fx-daybars" role="img" aria-label="${fxEsc(opts.label || "Pro Tag")}">
      ${values.map((v, i) => `
        <div class="fx-daybar ${v.today ? "is-today" : ""}" title="${fxEsc(v.label)}: ${fxEsc(fmt(v.value || 0))}">
          <div class="fx-daybar-val">${v.value ? fxEsc(fmt(v.value)) : ""}</div>
          <div class="fx-daybar-track"><div class="fx-daybar-fill" style="height:${Math.max(v.value ? 6 : 0, ((v.value || 0) / max) * 100).toFixed(1)}%; --bc:${v.color || "var(--sky-400)"}; animation-delay:${(i * 0.05).toFixed(2)}s;"></div></div>
          <div class="fx-daybar-lbl">${fxEsc(v.label)}</div>
        </div>`).join("")}
    </div>`;
}
