/* ---------------------------------------------------------------------------
   Taeglicher Check-in (Knie 0-10, Muedigkeit, Stimmung), Befinden im Verlauf, Saison-Zeitleiste.
   Daten: overrides.checkins[datum] = { knee, fatigue, mood, ill:{fever,cough,chest,weak} } (verschluesselt).
   Der Check-in aendert den Plan nicht: er liefert dem Coach Zahlen und warnt.
   --------------------------------------------------------------------------- */

const CK_FATIGUE = ["frisch", "gut", "ok", "müde", "platt"];
const CK_MOOD = ["mies", "naja", "ok", "gut", "top"];

function ckAll() { return (loadOverrides().checkins) || {}; }
function ckGet(date) { return ckAll()[date] || {}; }

/** Wert setzen; derselbe Wert nochmal angetippt = wieder loeschen */
function ckSet(date, field, value) {
  editOverrides({ quiet: true }, o => {
    o.checkins = o.checkins || {};
    const cur = { ...(o.checkins[date] || {}) };
    if (value == null || cur[field] === value) delete cur[field]; else cur[field] = value;
    delete cur.at;
    if (Object.keys(cur).length) o.checkins[date] = { ...cur, at: new Date().toISOString().slice(0, 16) }; else delete o.checkins[date];
  });
}
function ckSetIll(date, key) {
  const cur = ckGet(date).ill, next = {};
  if (key === "none") { if (!(cur && !Object.values(cur).some(Boolean))) next.none = true; }
  else { Object.assign(next, cur || {}); delete next.none; if (next[key]) delete next[key]; else next[key] = true; }
  const { none, ...rest } = next, value = none || Object.keys(rest).length ? rest : null;      // {} = "nichts davon"
  editOverrides({ quiet: true }, o => {
    o.checkins = o.checkins || {};
    const c = { ...(o.checkins[date] || {}) };
    if (value) c.ill = value; else delete c.ill;
    delete c.at;
    if (Object.keys(c).length) o.checkins[date] = { ...c, at: new Date().toISOString().slice(0, 16) }; else delete o.checkins[date];
  });
}

function ckKneeColor(v) { return `hsl(${Math.round(130 - v * 13)} 70% ${v > 8 ? 46 : 48}%)`; }      // 0 = gruen, 10 = rot
const ckKneeInk = (v) => (v > 8 ? "#fff" : "#06100a");                                      // Ziffer auf der vollen Farbe

/** Warnung aus den letzten Tagen: { level: "ok"|"watch"|"warn", text } */
function ckKneeAdvice(date) {
  const all = ckAll();
  const vals = [0, 1, 2].map(i => all[isoAddDays(date, -i)]).map(d => (d && d.knee != null ? d.knee : null));
  const today = vals[0];
  if (today == null) return null;
  const high2 = vals.slice(0, 2).every(v => v != null && v >= 4), high3 = vals.every(v => v != null && v >= 4);
  if (high3) return { level: "warn", text: "Drei Tage Knie ab 4: Das ist ein Warnzeichen. Lass es beim Arzt oder Physio ansehen und schreib es dem Coach." };
  if (today >= 6) return { level: "warn", text: "Knie 6 oder mehr: heute kein Lauf und keine Sprünge. Nur locker Rad oder Pause. Ist es morgen nicht besser, schreib es dem Coach." };
  if (today >= 5 || high2) return { level: "watch", text: "Das Knie meldet sich: heute lockerer, keine Sprünge, nicht bergab laufen." };
  if (today >= 3) return { level: "watch", text: "Leichtes Ziehen im Knie: gut aufwärmen, auf die Technik achten und beobachten." };
  return { level: "ok", text: "Knie ruhig. Weiter wie geplant." };
}

/** Gesamteindruck aus Knie, Muedigkeit und Stimmung (fuer Heute und Coach) */
function ckAdvice(date) {
  const c = ckGet(date), knee = ckKneeAdvice(date), out = [];
  if (knee) out.push(knee);
  if (c.fatigue === 5) out.push({ level: "watch", text: "Du bist platt: mach heute nur das Lockere, und lass Optionales weg. Morgen neu schauen." });
  else if (c.fatigue === 4 && c.mood && c.mood <= 2) out.push({ level: "watch", text: "Müde und schlechte Laune zusammen: geh es ruhig an und mach früh Feierabend." });
  const tired = [0, 1, 2].every(i => (ckAll()[isoAddDays(date, -i)] || {}).fatigue >= 4);
  if (tired) out.push({ level: "warn", text: "Drei Tage hintereinander müde: nimm dir einen echten Ruhetag und schlaf eine Stunde mehr." });
  return out;
}

const ckChips = (field, labels, current) => labels.map((l, i) => `<button type="button" class="ck-chip ${current === i + 1 ? "is-on" : ""}" data-ck="${field}" data-v="${i + 1}" aria-pressed="${current === i + 1}">${escapeHtml(l)}</button>`).join("");

function checkinCardHtml(data) {
  const date = data.today.date, cur = ckGet(date), edit = canEdit();
  const ill = !!openSickness();                                     // krank: die Fragen stehen schon in der Krank-Karte
  if (!edit) {                                                       // Gast: nur lesen, keine toten Knoepfe
    const read = [cur.knee != null ? `Knie ${cur.knee} von 10` : "", cur.fatigue ? CK_FATIGUE[cur.fatigue - 1] : "", cur.mood ? `Stimmung ${CK_MOOD[cur.mood - 1]}` : ""].filter(Boolean).join(" · ");
    return read ? `<section class="card" id="checkin-card"><div class="card-head" style="margin:0;"><span class="card-title">Befinden heute</span><span class="card-note">${escapeHtml(read)}</span></div></section>` : "";
  }
  const full = cur.knee != null && cur.fatigue && cur.mood, any = cur.knee != null || cur.fatigue || cur.mood;
  const knee = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(v =>
    `<button type="button" class="ck-knee ${cur.knee === v ? "is-on" : ""}" style="--kc:${ckKneeColor(v)};--ki:${ckKneeInk(v)}" data-ck="knee" data-v="${v}" aria-pressed="${cur.knee === v}" aria-label="Knie ${v} von 10">${v}</button>`).join("");
  const summary = any ? [cur.knee != null ? `Knie ${cur.knee}` : "", cur.fatigue ? CK_FATIGUE[cur.fatigue - 1] : "", cur.mood ? `Stimmung ${CK_MOOD[cur.mood - 1]}` : ""].filter(Boolean).join(" · ") : "10 Sekunden";
  return `
    <details class="card fold-card" id="checkin-card" data-dkey="checkin-${date}-${full || ill ? "voll" : "offen"}" ${full || ill ? "" : "open"}>
      <summary class="card-head"><span class="card-title">Wie fühlst du dich?</span><span class="card-note">${escapeHtml(summary)}</span>${icon("down", 18)}</summary>
      <div class="ck-block"><div class="ck-label">Knie <span class="card-note">0 = kein Schmerz, 10 = stark</span></div><div class="ck-knees">${knee}</div></div>
      <div class="ck-block"><div class="ck-label">Müdigkeit</div><div class="ck-chips">${ckChips("fatigue", CK_FATIGUE, cur.fatigue)}</div></div>
      <div class="ck-block"><div class="ck-label">Stimmung</div><div class="ck-chips">${ckChips("mood", CK_MOOD, cur.mood)}</div></div>
      ${!ill ? `<button type="button" class="link-btn" data-act="sick">Ich bin krank</button>` : ""}
    </details>
    ${ckAdvice(date).map(a => `<div class="ck-advice ck-${a.level}">${escapeHtml(a.text)}</div>`).join("")}`;
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const b = e.target.closest("[data-ck]");
  if (b && canEdit()) { ckSet(isoToday(), b.dataset.ck, Number(b.dataset.v)); return; }
  const ill = e.target.closest("[data-ill]");
  if (ill && canEdit()) ckSetIll(isoToday(), ill.dataset.ill);
});

/* ---------- Verlauf ---------- */

/** Karte fuer den Verlauf-Tab: Knie der letzten 30 Tage ("" = zu wenig Werte) */
function wellbeingCardHtml(date = isoToday()) {
  const days = Array.from({ length: 30 }, (_, i) => isoAddDays(date, i - 29));
  const pts = days.map(d => ({ date: d, c: ckAll()[d] })).filter(x => x.c && x.c.knee != null);
  if (pts.length < 2) return "";
  const avg = (f) => { const v = days.map(d => (ckAll()[d] || {})[f]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const f = avg("fatigue"), m = avg("mood");
  return `
    <section class="card" id="verlauf-checkin">
      <div class="card-head"><span class="card-title">Knie, letzte 30 Tage</span><span class="card-note">0 bis 10${f ? ` · meist ${CK_FATIGUE[Math.round(f) - 1]}` : ""}${m ? ` · Stimmung ${CK_MOOD[Math.round(m) - 1]}` : ""}</span></div>
      ${lineChartSVG(pts.map(x => ({ value: x.c.knee, label: fmtDateShort(x.date) })))}
    </section>`;
}

/* ---------- Saison ---------- */

function seasonMilestones() {
  const inp = planInputs(), st = inp.settings || {}, out = [];
  const add = (date, label, color, big = false) => { if (date && !out.some(m => m.date === date && m.label === label)) out.push({ date, label, color: color || "var(--sky-400)", big }); };
  (inp.events || []).forEach(e => {
    if (/Lernzielprüfung/i.test(e.title) && /Theorie/i.test(e.title)) add(e.date, "Prüfung B-Lizenz", "var(--c-core)", true);
    if (/Last Light/i.test(e.title)) add(e.date, "Last Light", "var(--c-kraft)", true);
  });
  if (st.plyoFrom) add(st.plyoFrom, "Sprünge starten", "var(--c-rad)");
  Object.entries(st.bSims || {}).forEach(([d, laps]) => add(d, `Simulation ${laps} Runden`, "var(--c-lauf)"));
  const race = st.bRace || {}, raceDate = race.date || st.raceDate;
  if (raceDate) {
    add(isoAddDays(raceDate, -14), "Taper beginnt", "var(--amber)");
    const rn = String(race.name || st.raceName || "Wettkampf");
    add(raceDate, /Tharandt/i.test(rn) ? "Tharandt" : rn.replace(/^\d+\.\s*/, "").slice(0, 22), "var(--teal)", true);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}


function seasonCardHtml() {
  const today = isoToday(), st = planInputs().settings || {}, ms = seasonMilestones(), race = ms[ms.length - 1];
  if (!race || race.date < today) return "";
  const start = st.hybridFrom && st.hybridFrom <= today ? st.hybridFrom : today, total = Math.max(1, daysBetweenIso(start, race.date));
  const pct = (d) => Math.max(0, Math.min(100, (daysBetweenIso(start, d) / total) * 100)).toFixed(2);
  const left = daysBetweenIso(today, race.date), upcoming = ms.filter(m => m.date >= today);
  return `
    <section class="card" id="season-card">
      <div class="card-head"><span class="card-title">Saison bis ${escapeHtml(race.label)}</span><span class="card-note">noch ${Math.floor(left / 7)} Wochen</span></div>
      <div class="sz-track-wrap" aria-hidden="true">
        <div class="sz-track"><div class="sz-fill" style="width:${pct(today)}%"></div><div class="sz-now" style="left:${pct(today)}%"></div></div>
        ${ms.filter(m => m.date >= start).map(m => `<div class="sz-dot ${m.date < today ? "is-past" : ""}" style="left:${pct(m.date)}%; --mc:${m.color};"><i></i></div>`).join("")}
      </div>
      <ul class="sz-list">${upcoming.slice(0, 5).map(m => `<li><i style="background:${m.color}"></i><b>${escapeHtml(fmtDateShort(m.date))}</b><span>${escapeHtml(m.label)}</span><small>${inDaysText(m.date)}</small></li>`).join("")}</ul>
    </section>`;
}
