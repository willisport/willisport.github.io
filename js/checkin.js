/* ---------------------------------------------------------------------------
   Taeglicher Check-in (Knie 0-10, Muedigkeit, Stimmung) + Saison-Zeitleiste.
   Daten: overrides.checkins[datum] = { knee, fatigue, mood } (verschluesselt, wie alle Overrides).
   Der Check-in aendert den Plan NICHT automatisch: er liefert dem Coach Zahlen und warnt.
   --------------------------------------------------------------------------- */

const CK_FATIGUE = ["frisch", "gut", "ok", "müde", "platt"];
const CK_MOOD = ["mies", "naja", "ok", "gut", "top"];

function ckAll() { return (loadOverrides().checkins) || {}; }
function ckGet(date) { return ckAll()[date] || {}; }

function ckSet(date, field, value) {
  const o = loadOverrides();
  o.checkins = o.checkins || {};
  const cur = o.checkins[date] || {};
  cur[field] = value;
  cur.at = new Date().toISOString().slice(0, 16);
  o.checkins[date] = cur;
  saveOverrides(o);
}

function ckKneeColor(v) {
  const hue = Math.round(130 - v * 13);          // 0 = gruen, 10 = rot
  return `hsl(${hue} 80% 55%)`;
}

/** Warnung aus den letzten Tagen: { level: "ok"|"watch"|"warn", text } */
function ckKneeAdvice(date) {
  const all = ckAll();
  const vals = [0, 1, 2].map(i => all[isoAddDays(date, -i)]).map(d => (d && d.knee != null ? d.knee : null));
  const today = vals[0];
  if (today == null) return null;
  const high2 = vals.slice(0, 2).every(v => v != null && v >= 4);
  const high3 = vals.every(v => v != null && v >= 4);
  if (high3) return { level: "warn", text: "Drei Tage Knie ab 4: Das ist ein Warnzeichen. Lass es ärztlich oder beim Physio ansehen und sag mir Bescheid, dann passe ich den Plan an." };
  if (today >= 6) return { level: "warn", text: "Knie 6 oder mehr: heute kein Lauf und keine Sprünge. Nur locker Rad oder Pause. Wenn es morgen nicht besser ist, sag mir Bescheid." };
  if (today >= 5 || high2) return { level: "watch", text: "Das Knie meldet sich: heute lockerer, keine Sprünge, nicht bergab laufen. Der Plan bleibt, aber höre auf den Körper." };
  if (today >= 3) return { level: "watch", text: "Leichtes Ziehen im Knie: aufwärmen, auf die Technik achten und beobachten." };
  return { level: "ok", text: "Knie ruhig. Weiter wie geplant." };
}

function ckScale(field, labels, current) {
  return labels.map((l, i) => `<button type="button" class="ck-chip ${current === i + 1 ? "is-on" : ""}" data-ck="${field}" data-v="${i + 1}">${escapeHtml(l)}</button>`).join("");
}

function checkinInnerHtml(date) {
  const cur = ckGet(date), edit = canEdit();
  const knee = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(v =>
    `<button type="button" class="ck-knee ${cur.knee === v ? "is-on" : ""}" style="--kc:${ckKneeColor(v)}" data-ck="knee" data-v="${v}" ${edit ? "" : "disabled"}>${v}</button>`).join("");
  const advice = ckKneeAdvice(date);
  const last7 = [6, 5, 4, 3, 2, 1, 0].map(i => ({ d: isoAddDays(date, -i), v: (ckAll()[isoAddDays(date, -i)] || {}).knee }));
  const spark = typeof fxDayBarsHtml === "function" && last7.some(x => x.v != null)
    ? fxDayBarsHtml(last7.map(x => ({ label: fmtDateShort(x.d).slice(0, 5), value: (x.v == null ? 0 : x.v + 0.4), color: x.v == null ? "var(--muted)" : ckKneeColor(x.v), today: x.d === date })), { fmt: v => String(Math.max(0, Math.round(v - 0.4))), label: "Knie letzte 7 Tage" })
    : "";
  return `
    <div class="ck-block">
      <div class="ck-label">Knie <span class="card-note">0 = kein Schmerz · 10 = stark</span></div>
      <div class="ck-knees">${knee}</div>
    </div>
    <div class="ck-block">
      <div class="ck-label">Müdigkeit</div>
      <div class="ck-chips">${ckScale("fatigue", CK_FATIGUE, cur.fatigue).replace(/<button /g, `<button ${edit ? "" : "disabled "}`)}</div>
    </div>
    <div class="ck-block">
      <div class="ck-label">Stimmung</div>
      <div class="ck-chips">${ckScale("mood", CK_MOOD, cur.mood).replace(/<button /g, `<button ${edit ? "" : "disabled "}`)}</div>
    </div>
    ${advice ? `<div class="ck-advice ck-${advice.level}">${escapeHtml(advice.text)}</div>` : ""}
    ${spark}`;
}

function checkinCardHtml(data) {
  const date = data.today.date;
  return `
    <div class="card" id="checkin-card">
      <div class="card-head"><span class="card-title">Check-in heute</span><span class="card-note">zehn Sekunden · gibt dem Coach echte Zahlen</span></div>
      <div id="checkin-body">${checkinInnerHtml(date)}</div>
    </div>`;
}

/* ------------------------------------------------------------------ Saison-Zeitleiste */

function seasonMilestones() {
  const inp = planInputs(), st = inp.settings || {};
  const out = [];
  const add = (date, label, color) => { if (date && !out.some(m => m.date === date && m.label === label)) out.push({ date, label, color: color || "var(--sky-400)" }); };
  (inp.events || []).forEach(e => {
    if (/Lernzielprüfung/i.test(e.title) && /Theorie/i.test(e.title)) add(e.date, "Prüfung B-Lizenz", "var(--c-core)");
    if (/Last Light/i.test(e.title)) add(e.date, "Last Light", "var(--c-kraft)");
  });
  if (st.plyoFrom) add(st.plyoFrom, "Sprünge starten", "var(--c-rad)");
  Object.entries(st.bSims || {}).forEach(([d, laps]) => add(d, `Simulation ${laps} Runden`, "var(--c-lauf)"));
  const race = st.bRace || {};
  const raceDate = race.date || st.raceDate;
  if (raceDate) {
    const taper = isoAddDays(raceDate, -14);
    add(taper, "Taper beginnt", "var(--amber)");
    const rn = String(race.name || st.raceName || "Wettkampf");
    add(raceDate, /Tharandt/i.test(rn) ? "Tharandt" : rn.replace(/^\d+\.\s*/, "").slice(0, 22), "var(--teal)");
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function daysBetween(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000); }

function seasonCardHtml(data) {
  const today = data.today.date, st = planInputs().settings || {};
  const ms = seasonMilestones();
  const race = ms.length ? ms[ms.length - 1] : null;
  if (!race || race.date < today) return "";
  const start = st.hybridFrom && st.hybridFrom <= today ? st.hybridFrom : today;
  const total = Math.max(1, daysBetween(start, race.date));
  const pct = (d) => Math.max(0, Math.min(100, (daysBetween(start, d) / total) * 100));
  const done = pct(today);
  const upcoming = ms.filter(m => m.date >= today);
  const next = upcoming[0];
  const daysLeft = daysBetween(today, race.date);
  // Beschriftungen abwechselnd oben/unten, so dass sie sich nicht ueberdecken; Randbeschriftungen werden nach innen geschoben
  const W = 520, CH = 6.6;
  const ends = { up: -1e9, down: -1e9 };
  const dots = ms.filter(m => m.date >= start).map((m) => {
    const x = (pct(m.date) / 100) * W, w = Math.min(150, m.label.length * CH);
    let from = x - w / 2, shift = 0;
    if (from < -20) shift = -20 - from;
    if (from + w > W + 40) shift = W + 40 - (from + w);
    from += shift;
    const side = (from > ends.up + 8) ? "up" : (from > ends.down + 8 ? "down" : (ends.up <= ends.down ? "up" : "down"));
    ends[side] = from + w;
    return `
      <div class="sz-dot ${m.date < today ? "is-past" : ""}" style="left:${pct(m.date).toFixed(2)}%; --mc:${m.color};" title="${escapeHtml(fmtDateShort(m.date))} · ${escapeHtml(m.label)}">
        <i></i><span class="sz-${side}" style="--sh:${Math.round(shift)}px">${escapeHtml(m.label)}</span>
      </div>`;
  }).join("");
  const list = upcoming.slice(0, 5).map(m => `
      <li><i style="background:${m.color}"></i><b>${escapeHtml(fmtDateShort(m.date))}</b> ${escapeHtml(m.label)} <span class="card-note">in ${daysBetween(today, m.date)} Tagen</span></li>`).join("");
  return `
    <div class="card" id="season-card">
      <div class="card-head"><span class="card-title">Saison bis ${escapeHtml(race.label)}</span><span class="card-note">${Math.floor(daysLeft / 7)} Wochen · ${daysLeft} Tage</span></div>
      <div class="sz-track-wrap">
        <div class="sz-track"><div class="sz-fill" style="width:${done.toFixed(2)}%"></div><div class="sz-now" style="left:${done.toFixed(2)}%"></div></div>
        ${dots}
      </div>
      ${next ? `<div class="sz-next">Als Nächstes: <b>${escapeHtml(next.label)}</b> am ${escapeHtml(fmtDateShort(next.date))} (in ${daysBetween(today, next.date)} Tagen)</div>` : ""}
      <ul class="sz-list">${list}</ul>
    </div>`;
}

/* ------------------------------------------------------------------ in die Seiten einhaengen */

function ckBind() {
  const body = document.getElementById("checkin-body");
  if (!body || body.dataset.bound === "1") return;
  body.dataset.bound = "1";
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ck]");
    if (!b || b.disabled || !APP_DATA) return;
    ckSet(APP_DATA.today.date, b.dataset.ck, Number(b.dataset.v));
    body.innerHTML = checkinInnerHtml(APP_DATA.today.date);
    body.dataset.bound = "1";
    renderCheckinCoach(APP_DATA);
    renderCheckinVerlauf(APP_DATA);
  });
}

function renderCheckinCoach(data) {
  const root = document.querySelector("#tab-coach .stack");
  if (!root) return;
  let el = document.getElementById("coach-checkin");
  const advice = ckKneeAdvice(data.today.date);
  const cur = ckGet(data.today.date);
  if (!advice) { if (el) el.remove(); return; }
  const html = `
      <div class="card ${advice.level === "warn" ? "accent-amber" : ""}" id="coach-checkin">
        <div class="card-head"><span class="card-title">Check-in: Knie</span><span class="card-note">${cur.knee != null ? `heute ${cur.knee} von 10` : ""}${cur.fatigue ? ` · ${CK_FATIGUE[cur.fatigue - 1]}` : ""}${cur.mood ? ` · Stimmung ${CK_MOOD[cur.mood - 1]}` : ""}</span></div>
        <div class="ck-advice ck-${advice.level}">${escapeHtml(advice.text)}</div>
      </div>`;
  if (el) el.outerHTML = html; else root.insertAdjacentHTML("afterbegin", html);
}

function renderCheckinVerlauf(data) {
  const root = document.querySelector("#tab-verlauf .stack") || document.querySelector("#tab-verlauf");
  if (!root) return;
  const days = [];
  for (let i = 29; i >= 0; i--) days.push(isoAddDays(data.today.date, -i));
  const pts = days.map(d => ({ date: d, c: ckAll()[d] })).filter(x => x.c && x.c.knee != null);
  let el = document.getElementById("verlauf-checkin");
  if (pts.length < 2) { if (el) el.remove(); return; }
  const avg = (f) => { const v = days.map(d => (ckAll()[d] || {})[f]).filter(x => x != null); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length) : null; };
  const f = avg("fatigue"), m = avg("mood");
  const html = `
      <div class="card" id="verlauf-checkin">
        <div class="card-head"><span class="card-title">Befinden · letzte 30 Tage</span><span class="card-note">Knie (0–10)${f ? ` · Ø Müdigkeit ${CK_FATIGUE[Math.round(f) - 1]}` : ""}${m ? ` · Ø Stimmung ${CK_MOOD[Math.round(m) - 1]}` : ""}</span></div>
        ${lineChartSVG(pts.map(x => ({ value: x.c.knee, label: fmtDateShort(x.date).slice(0, 5) })))}
      </div>`;
  if (el) el.outerHTML = html; else root.insertAdjacentHTML("afterbegin", html);
}

function renderExtras(data) {
  try {
    const stack = document.querySelector("#tab-heute .stack");
    if (stack) {
      const old = document.getElementById("checkin-card"); if (old) old.remove();
      const anchor = stack.querySelector(".card.accent-teal");
      const html = checkinCardHtml(data);
      if (anchor) anchor.insertAdjacentHTML("afterend", html); else stack.insertAdjacentHTML("afterbegin", html);
      ckBind();
    }
    const woche = document.querySelector("#tab-woche .stack");
    if (woche) {
      const oldS = document.getElementById("season-card"); if (oldS) oldS.remove();
      woche.insertAdjacentHTML("afterbegin", seasonCardHtml(data));
    }
    renderCheckinCoach(data);
    renderCheckinVerlauf(data);
  } catch (e) { console.error("Extras:", e); }
}
