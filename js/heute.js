/* Tab Heute: was als Naechstes ansteht, der Tag nach Uhrzeit, morgen, Check-in, Erholung, Essen, Koerperwerte, Notiz */

/* ---------- Begruessung, Kalenderwoche, Countdown ---------- */

/* Name: Owner = "Willi", andere Logins = Benutzername (gross geschrieben); in den Einstellungen aenderbar */
function greetingName() {
  const custom = (typeof FX !== "undefined" && FX.get && FX.get("name") || "").trim();
  if (custom) return custom;
  const user = (typeof CURRENT_USERNAME !== "undefined" ? CURRENT_USERNAME : "").trim();
  return user ? user.charAt(0).toUpperCase() + user.slice(1) : "Willi";
}
function greetingText(now) {
  const h = (now || new Date()).getHours();
  const hello = h < 4 || h >= 22 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 14 ? "Guten Mittag" : h < 18 ? "Guten Tag" : "Guten Abend";
  return `${hello}, ${greetingName()}`;
}
function isoWeekNumber(iso) {
  const [y, m, day] = iso.split("-").map(Number), d = new Date(Date.UTC(y, m - 1, day));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}
/** "in 38 Tagen", "morgen", "heute" - immer ganze Kalendertage */
function inDaysText(iso, from = isoToday()) {
  const n = daysBetweenIso(from, iso);
  return n === 0 ? "heute" : n === 1 ? "morgen" : n > 1 && n < 70 ? `in ${n} Tagen` : n >= 70 ? `in ${Math.floor(n / 7)} Wochen` : `vor ${-n} Tagen`;
}
function weekInfoText(iso = isoToday()) { return `KW ${isoWeekNumber(iso)}`; }
function countdownChipsHtml() {
  if (CURRENT_ROLE !== "owner") return "";
  const list = seasonMilestones().filter(m => m.big && m.date >= isoToday()).slice(0, 2);      // mehr steht unter "Woche"
  return list.map(m => `<span class="chip"><i style="background:${m.color}"></i>${escapeHtml(m.label)} <b>${inDaysText(m.date)}</b></span>`).join("");
}

/* ---------- Als Naechstes ---------- */

const EVENT_LABEL = { arbeit: "Arbeit", schule: "Schule", termin: "Termin", frei: "Frei", urlaub: "Urlaub", krank: "Krank", verletzung: "Beschwerden", sonstiges: "Termin" };
const EVENT_ICON = { arbeit: "work", schule: "school", termin: "calendar", frei: "sun", urlaub: "sun" };
const eventTitle = (it) => (it.kind === "arbeit" ? it.title || "Arbeit" : it.title || EVENT_LABEL[it.kind] || "Termin");
const isOpenUnit = (u) => (u.status || "planned") === "planned";

/** Das Naechste, was heute zaehlt: {kind: unit|depart|event|current|late|untimed|done|sick, row, until} */
function nextUp(day, now = nowMin()) {
  const rows = dayTimeline(day), units = rows.filter(r => r.kind === "unit" && isOpenUnit(r.unit) && !day.sick);
  const depart = rows.find(r => r.kind === "depart" && r.min >= now - 5 && r.min <= now + 15);
  if (depart) return { kind: "depart", row: depart, until: depart.min };          // Losfahren darf nichts verdecken
  // Mobility nach dem Aufstehen, aber nur, solange nichts anderes dran ist (nachmittags wird sie nicht mehr vorgeschlagen)
  const early = units.find(r => r.min === 0), way = wayTimes(day), from = way.depart ? hmToMin(way.depart) : 0, home = way.back ? hmToMin(way.back) : 0;
  const away = way.depart && now > from && !(home > from && now >= home);          // home < from = erst nach Mitternacht zurueck
  const due = away || rows.some(r => r.time && r.min <= now + 15 && ((r.kind === "event" && now < r.end) || (units.includes(r) && r.min > 0 && r.min >= now - 45)));
  if (early && now < 12 * 60 && !due) return { kind: "unit", row: early };
  const current = rows.find(r => r.kind === "event" && r.time && r.min <= now && now < r.end);
  if (current) return { kind: "current", row: current, until: current.end };
  const soon = rows.filter(r => r.time && ((r.kind === "unit" && units.includes(r) && r.min >= now - 45) || ((r.kind === "depart" || r.kind === "event") && r.min > now)))[0];
  if (soon) return { kind: soon.kind, row: soon, until: soon.min };
  const late = units.find(r => r.time && r.min > 0);
  if (late) return { kind: "late", row: late };
  const untimed = units.find(r => r.min == null);
  if (untimed) return { kind: "untimed", row: untimed };
  return { kind: day.sick ? "sick" : "done", row: null };
}
function untilText(min) {
  const d = min - nowMin();
  return d > 0 ? `in ${fmtMin(d)}` : d > -46 ? "jetzt" : "";
}

function nextCardHtml(day) {
  const n = nextUp(day), r = n.row;
  if (n.kind === "sick") return "";
  let ic = "check", title = "", sub = "", side = n.until != null && n.kind !== "current" ? `<span class="next-until" data-until="${n.until}">${untilText(n.until)}</span>` : "", actions = "", head = "Als Nächstes", warn = false;
  if (r && r.kind === "unit") {
    const u = r.unit, info = unitTimeInfo(u), key = escapeHtml(unitKey(u)), attrs = `data-date="${day.date}" data-key="${key}"`;
    const km = unitKm(u), parts = [r.min === 0 ? "direkt nach dem Aufstehen" : info.time ? `${info.time} Uhr` : "Zeit ist egal", u.plannedDurationMin ? fmtMin(u.plannedDurationMin) : "", km && ["lauf", "rad"].includes(u.type) ? `${fmtNum(km)} km` : "", info.note, u.tag === "bonus" ? "optional" : ""];
    ic = null;
    title = escapeHtml(unitTitle(u));
    sub = parts.filter(Boolean).map(escapeHtml).join(" · ");
    if (n.kind === "late") head = "Noch offen";
    const canStart = window.Workout && window.Workout.canStart(u);
    actions = canEdit() ? `<div class="next-actions">
        ${canStart ? `<button type="button" class="btn-big is-primary" data-workout="${day.date}|${key}">${icon("play", 20)}Starten</button>` : ""}
        <button type="button" class="btn-big ${canStart ? "" : "is-primary"}" data-unit-act="done" ${attrs}>${icon("check", 20)}Erledigt</button>
        <button type="button" class="btn-big" data-unit-act="move" ${attrs}>${canStart ? "Geht nicht" : "Geht heute nicht"}</button>
      </div>` : "";
    ic = unitIcon(u, 26);
    const knee = ckGet(day.date).knee, run = u.type === "lauf";
    if (knee >= 6 && (run || isLegStrength(u) || /Plyo|Sprung/.test(u.name))) {      // hier nicht zum Lauf auffordern, wenn der Coach davon abraet
      warn = true;
      head = `Knie ${knee} von 10`;
      side = "";
      ic = icon("warn", 26);
      sub = `Geplant war: ${title}. Locker Rad geht, wenn es nicht weh tut.`;
      title = run ? "Heute besser kein Lauf" : isLegStrength(u) ? "Heute besser keine Beine" : "Heute besser keine Sprünge";
      actions = canEdit() ? `<div class="next-actions">
        <button type="button" class="btn-big is-primary" data-unit-act="skip" ${attrs}>Heute weglassen</button>
        <button type="button" class="btn-big" data-coach-do="Mein Knie tut weh">Länger schonen</button>
      </div>` : "";
    }
  } else if (n.kind === "depart") {
    const shift = agendaItemsFor(day.date).find(x => ["arbeit", "schule"].includes(x.kind) && x.start);
    title = `Losfahren um ${r.time}`;
    sub = [r.gymFirst ? "erst ins Studio" : "", shift ? `${eventTitle(shift)} ${shift.start}–${shift.end || ""}` : ""].filter(Boolean).map(escapeHtml).join(" · ");
    ic = icon("bag", 26);
  } else if (n.kind === "current") {
    head = "Gerade";
    title = `${escapeHtml(eventTitle(r.it))} bis ${minToHm(r.end)}`;
    const rest = dayTimeline(day).find(x => x.min > nowMin() && x !== r && x.kind !== "back" && !(x.kind === "unit" && !isOpenUnit(x.unit)));
    const back = wayTimes(day).back;
    sub = rest ? `Danach: ${rest.kind === "unit" ? escapeHtml(unitTitle(rest.unit)) : rest.kind === "event" ? escapeHtml(eventTitle(rest.it)) : "Losfahren"}${rest.time ? ` um ${rest.time}` : ""}` : back ? `Zu Hause ca. ${back}` : "";
    ic = icon(EVENT_ICON[r.it.kind] || "calendar", 26);
  } else if (n.kind === "event") {
    title = `${escapeHtml(eventTitle(r.it))} um ${r.time}`;
    sub = r.it.end ? `bis ${r.it.end}` : "";
    ic = icon(EVENT_ICON[r.it.kind] || "calendar", 26);
  } else {
    const did = day.units.filter(u => u.status === "done").length, missing = !day.known && !day.units.length;
    head = missing ? "Dein Plan" : "Für heute fertig";
    title = missing ? "Der Plan für heute fehlt noch" : did ? (day.units.some(isOpenUnit) ? "Das Wichtigste ist erledigt" : "Alles erledigt") : day.isRest ? "Heute ist Ruhetag" : "Heute steht nichts mehr an";
    sub = missing ? "Er erscheint von selbst, sobald er geladen ist." : did ? "Gut gemacht. Trink genug und geh rechtzeitig schlafen." : "Erholung gehört zum Training dazu.";
    ic = icon(missing ? "info" : did ? "check" : "rest", 26);
  }
  return `
    <section class="card next-card k-${n.kind}${warn ? " is-warn" : r && r.kind === "unit" ? ` t-${escapeHtml(r.unit.type || "x")}` : ""}" id="next-card" data-next="${escapeHtml(nextKeyOf(n))}">
      <div class="next-head"><span>${head}</span>${side}</div>
      <div class="next-main"><span class="next-ic">${ic}</span><div><div class="next-title">${title}</div>${sub ? `<div class="next-sub">${sub}</div>` : ""}</div></div>
      ${actions}
    </section>`;
}
const nextKeyOf = (n) => `${n.kind}|${n.row ? (n.row.unit ? unitKey(n.row.unit) : n.row.time || "") : ""}`;

/* Jede Minute: Countdown und "jetzt"-Linie nachziehen; ist etwas Neues dran, wird der Tab neu gezeichnet. */
setInterval(() => {
  const g = document.getElementById("greeting");
  if (g) g.textContent = greetingText();
  if (!APP_DATA || ACTIVE_TAB !== "heute" || document.hidden) return;
  document.querySelectorAll("[data-until]").forEach(el => { el.textContent = untilText(Number(el.dataset.until)); });
  const card = document.getElementById("next-card"), day = dayFor(isoToday()), list = document.querySelector("#day-card .tl"), line = list && list.querySelector(".tl-now span");
  if (line) line.textContent = `jetzt ${minToHm(nowMin())}`;
  const n = nextUp(day), next = openSickness() || n.kind === "sick" ? "" : nextKeyOf(n);
  if (((card ? card.dataset.next : "") !== next || (list && list.dataset.now !== nowMark(day))) && !userIsBusy(4000)) renderTab("heute");
}, 60000);
/** Wie viele Zeilen des Tages schon begonnen haben und vorbei sind: aendert es sich, muss die Liste neu gezeichnet werden. */
function nowMark(day, now = nowMin()) {
  const rows = dayTimeline(day).filter(r => r.time);
  return `${rows.filter(r => r.min <= now).length}|${rows.filter(r => (r.end ?? r.min) < now).length}`;
}

/* ---------- Der Tag nach Uhrzeit ---------- */

function timelineRowHtml(r, day, { compact = false, now = null } = {}) {
  const past = now != null && r.min != null && r.min > 0 && (r.end ?? r.min) < now;
  const time = r.kind === "unit" ? (r.time || (r.min === 0 ? "früh" : "–")) : r.time || "";
  const li = (cls, body) => `<li class="tl-row ${cls}${past ? " is-past" : ""}"><span class="tl-time">${escapeHtml(time)}</span><div class="tl-body">${body}</div></li>`;
  if (r.kind === "depart") return li("tl-way", `<span class="tl-text">Losfahren${r.gymFirst ? " <small>erst ins Studio</small>" : ""}</span>`);
  if (r.kind === "back") return li("tl-way", `<span class="tl-text">Zu Hause <small>ungefähr</small></span>`);
  if (r.kind === "event") {
    const it = r.it, extra = [it.start && it.end ? `bis ${it.end}` : !it.start ? "ganzer Tag" : "", it.note && !/aus Dienstplan/i.test(it.note) ? it.note : ""].filter(Boolean).join(" · ");
    return li(`tl-event k-${escapeHtml(it.kind)}`, `<span class="tl-text">${icon(EVENT_ICON[it.kind] || "calendar", 18)}<span><b>${escapeHtml(eventTitle(it))}</b>${extra ? `<small>${escapeHtml(extra)}</small>` : ""}</span></span>`);
  }
  const u = r.unit;
  if (!compact) return li("tl-unit", unitAccordionHtml(u, day.date, { time: false }));
  return li(`tl-unit t-${escapeHtml(u.type || "x")}`, `<span class="tl-text">${unitIcon(u, 18)}<span><b>${escapeHtml(unitTitle(u))}</b><small>${[u.plannedDurationMin ? fmtMin(u.plannedDurationMin) : "", u.tag === "bonus" ? "optional" : ""].filter(Boolean).join(" · ")}</small></span></span>`);
}

/** compact = nur lesen (morgen, Woche); sonst mit Kreisen, Details und der "jetzt"-Linie */
function dayTimelineHtml(day, opts = {}) {
  let rows = dayTimeline(day);
  if (day.sick) rows = rows.filter(r => r.kind !== "unit" || r.unit.status === "done");
  const active = rows.filter(r => r.kind !== "unit" || r.unit.status !== "skipped"), off = rows.filter(r => r.kind === "unit" && r.unit.status === "skipped");
  const now = !opts.compact && day.date === isoToday() ? nowMin() : null;
  let html = "", drawn = now == null;
  active.forEach(r => {
    if (!drawn && r.time && r.min > now) { html += `<li class="tl-now" aria-hidden="true"><span>jetzt ${minToHm(now)}</span></li>`; drawn = true; }
    html += timelineRowHtml(r, day, { ...opts, now });
  });
  if (off.length && !opts.compact) html += off.map(r => timelineRowHtml({ ...r, time: "–", min: null }, day, opts)).join("");
  return html ? `<ol class="tl ${opts.compact ? "is-compact" : ""}"${now == null ? "" : ` data-now="${nowMark(day, now)}"`}>${html}</ol>` : "";
}

/** Kleiner Tagesfortschritt: wie viele der heutigen Einheiten sind erledigt (ausgefallene zaehlen nicht mit). */
function dayProgressHtml(units) {
  const open = units.filter(u => u.status !== "skipped");
  if (!open.length) return "";
  const done = open.filter(u => u.status === "done").length;
  return `<div class="day-progress"><div class="day-progress-track"><div class="day-progress-fill" style="width:${Math.round(done / open.length * 100)}%"></div></div><span class="day-progress-label">${done} von ${open.length} erledigt</span></div>`;
}

function dayCardHtml(day) {
  const list = dayTimelineHtml(day), r = recoveryForDay(day.units);
  const text = day.sick ? (openSickness() ? "Kein Training, solange du krank bist." : "Heute noch Pause, kein Training.") : !day.units.length ? (day.known ? "Heute steht kein Training an." : "Der Plan für heute fehlt noch.") : "";
  return `
    <section class="card" id="day-card">
      <div class="card-head"><span class="card-title">Dein Tag</span>${day.units.length && !day.sick && canEdit() ? '<span class="card-note">Kreis antippen = erledigt</span>' : ""}</div>
      ${day.sick ? "" : dayProgressHtml(day.units)}
      ${text ? `<p class="card-note" style="margin:0 0 8px;">${text}</p>` : ""}
      ${list}
      ${day.units.length && !day.sick ? `<details class="boots-row" data-dkey="boots"><summary><i class="rec-dot rec-${r.color}"></i><span>Abends Boots: <b>${r.name}, Stufe ${r.level}</b> · ${r.min}</span></summary><p>${escapeHtml(r.why)} Der Druck soll sich angenehm anfühlen. Wenn es weh tut, eine Stufe runter.</p></details>` : ""}
    </section>`;
}

/* ---------- Morgen ---------- */

function tomorrowCardHtml() {
  const day = dayFor(isoAddDays(isoToday(), 1));
  if (!day.known && !day.agenda.length) return "";
  const list = dayTimelineHtml(day, { compact: true });
  const open = day.units.filter(u => u.status !== "skipped");
  return `
    <section class="card ${day.maybe && open.length ? "is-maybe" : ""}" id="tomorrow-card">
      <div class="card-head"><span class="card-title">Morgen</span><span class="card-note">${escapeHtml(fmtDateLong(day.date).replace(/ \d{4}$/, ""))}</span></div>
      ${day.maybe && open.length ? '<p class="maybe-note">Das Training gilt nur, wenn du bis dahin gesund bist.</p>' : ""}
      ${isPlanBeforeRecovery() ? `<p class="card-note" style="margin:0${list ? " 0 8px" : ""};">Dein Training kommt gleich, der Plan wird gerade angepasst.</p>` : ""}
      ${list || (isPlanBeforeRecovery() ? "" : '<p class="card-note" style="margin:0;">Frei, kein Training und kein Termin.</p>')}
    </section>`;
}

/* ---------- Krank, wieder da ---------- */

const ILL_ITEMS = [["fever", "Fieber"], ["chest", "Brust oder Luft"], ["cough", "Husten"], ["weak", "Schlapp"]];

function illAdvice(ill) {
  if (!ill) return null;
  if (ill.fever || ill.chest) return { level: "warn", text: "Heute auf keinen Fall Sport. Viel trinken und schlafen. Fieber länger als drei Tage, Luftnot oder Schmerzen in der Brust: bitte zum Arzt." };
  if (ill.cough || ill.weak) return { level: "watch", text: "Noch kein Training. Ein ruhiger Spaziergang ist in Ordnung. Sobald das weg ist, geht es locker weiter." };
  return { level: "ok", text: "Das klingt gut. Geht es dir schon seit gestern so, kannst du dich gesund melden." };
}

function sickCardHtml(day) {
  const s = openSickness();
  if (!s) return "";
  const n = daysBetweenIso(s.from, isoToday()) + 1, ill = ckGet(isoToday()).ill || null, adv = illAdvice(ill);
  const chip = ([k, label]) => `<button type="button" class="ck-chip ${ill && ill[k] ? "is-on" : ""}" data-ill="${k}" aria-pressed="${!!(ill && ill[k])}">${label}</button>`;
  return `
    <section class="card sick-card" id="sick-card">
      <div class="card-title-lg">${icon("sick", 22)}Gute Besserung</div>
      <p class="sick-lead">Krank seit ${escapeHtml(fmtDateShort(s.from))} · Tag ${n} · Training ist pausiert.</p>
      ${canEdit() ? `
      <div class="field-label">Was hast du heute noch?</div>
      <div class="ck-chips">${ILL_ITEMS.map(chip).join("")}<button type="button" class="ck-chip ${ill && !ILL_ITEMS.some(([k]) => ill[k]) ? "is-on" : ""}" data-ill="none" aria-pressed="${!!(ill && !ILL_ITEMS.some(([k]) => ill[k]))}">Nichts davon</button></div>
      ${adv ? `<div class="ck-advice ck-${adv.level}">${escapeHtml(adv.text)}</div>` : ""}
      <button type="button" class="btn-big ${adv && adv.level === "ok" ? "is-primary" : ""}" data-act="healthy">Ich bin wieder gesund</button>` : ""}
    </section>`;
}

/** Gesund gemeldet, aber der Plan ist noch mit "krank" gerechnet: die naechsten Tage stimmen erst nach dem Sync */
function isPlanBeforeRecovery() {
  const s = planInputs().sick, known = PRISTINE_DATA && PRISTINE_DATA.planState && PRISTINE_DATA.planState.sick;
  return !!(s && s.from && s.to && known && known.from && (known.to || "") !== s.to);
}

/** Die ersten Tage nach der Gesundmeldung: kurz sagen, wie es weitergeht */
function comebackCardHtml() {
  const s = planInputs().sick, today = isoToday();
  if (!s || !s.from || !s.to || s.to > today || daysBetweenIso(s.to, today) > 3 || daysBetweenIso(s.from, s.to) < 2) return "";
  const next = [1, 2, 3].map(i => dayFor(isoAddDays(today, i))).filter(d => d.known);
  return `
    <section class="card comeback-card" id="comeback-card">
      <div class="card-title-lg">${icon("heart", 22)}Schön, dass du wieder da bist</div>
      <p class="sick-lead">${s.to === today ? "Heute noch Pause. " : ""}Die ersten Tage bleiben locker, die Belastung steigt Schritt für Schritt. Werden Husten oder Fieber wieder stärker, oder kommen Brustschmerz, Herzstolpern oder Luftnot dazu: sofort Pause und zum Arzt.</p>
      ${isPlanBeforeRecovery() ? '<p class="card-note">Dein Plan wird gerade angepasst …</p>' : `<ul class="mini-days">${next.map(d => `<li><b>${WEEKDAYS_SHORT[d.weekday]}</b><span>${escapeHtml(dayHeadline(d))}</span></li>`).join("")}</ul>`}
    </section>`;
}

/* ---------- Hinweise oben ---------- */

function noticeHtml(tone, ic, title, text, action = "") {
  return `<section class="card notice is-${tone}"><span class="notice-ic">${icon(ic, 22)}</span><div><div class="notice-title">${escapeHtml(title)}</div><div class="card-note">${escapeHtml(text)}</div>${action}</div></section>`;
}
function noticesHtml(data, day) {
  const t = data.today, out = [], owner = CURRENT_ROLE === "owner";
  if (t.overloadWarning) {
    out.push(day.sick
      ? noticeHtml("info", "heart", "Dein Körper kämpft gegen den Infekt", `${t.overloadWarning.reasons.join(" · ")}. Das kommt von der Krankheit, nicht vom Training.`)
      : noticeHtml("warn", "warn", "Heute lieber lockerer", `${t.overloadWarning.reasons.join(" · ")}. Mehrere Warnsignale gleichzeitig: nimm Tempo raus oder mach heute Pause.`));
  }
  if (data.week.deloadActive && !day.sick) out.push(noticeHtml("info", "info", "Diese Woche ist leichter", `Du hattest geschrieben: „${data.week.deloadReason || ""}“. Der Umfang ist deshalb kleiner.`));
  const until = planInputs().rosterUntil;
  if (owner && until && daysBetweenIso(isoToday(), until) <= 7) out.push(noticeHtml("info", "clipboard", daysBetweenIso(isoToday(), until) < 0 ? "Dein Dienstplan ist abgelaufen" : `Dein Dienstplan geht nur bis ${fmtDateShort(until)}`, "Lies den nächsten ein, dann passt das Training wieder zu deinen Schichten.", '<button type="button" class="btn-small" data-tab="dienstplan">Dienstplan einlesen</button>'));
  return out.join("");
}

/* ---------- Erholung und Schlaf ---------- */

function buildSleepTips(sleep) {
  const tips = [], s = sleep || {};
  if (s.totalMin == null) return ["Von heute Nacht sind noch keine Schlafdaten da. Sie kommen, sobald sich deine Uhr mit Garmin verbunden hat."];
  if (isSickToday()) {
    tips.push(openSickness() ? "Du bist krank. Schlaf ist gerade deine beste Medizin." : "Heute ist noch Pause. Schlaf hilft dir jetzt am meisten.");
    if (s.totalMin < 420) tips.push("Das waren unter 7 Stunden. Leg dich wenn möglich heute Mittag nochmal hin.");
    return tips;
  }
  if (s.totalMin < 360) tips.push("Unter 6 Stunden: geh heute früher ins Bett, vor allem vor harten Einheiten.");
  if (s.awakeMin != null && s.totalMin > 0 && s.awakeMin / s.totalMin > 0.12) tips.push("Du warst oft wach. Abends weniger Bildschirm und Koffein, und das Zimmer kühl halten.");
  if (s.deepMin != null && s.totalMin > 0 && s.deepMin / s.totalMin < 0.10) tips.push("Wenig Tiefschlaf. Späte, schwere Mahlzeiten oder Alkohol können das drücken.");
  if (s.sleepScore != null && s.sleepScore < 60) tips.push("Der Schlafwert ist niedrig. Plane heute zwischen den Einheiten genug Pause ein.");
  if (!tips.length) tips.push(s.totalMin >= 420 ? "Gut geschlafen. Das ist eine solide Basis für heute." : "Der Schlaf war in Ordnung. Eine Stunde mehr würde dir guttun.");
  return tips;
}

function recoveryCardHtml(t) {
  const s = t.sleep || {}, score = computeRecoveryScore(s), pct = (v) => (s.totalMin && v ? v / s.totalMin * 100 : 0);
  const stat = (v, unit, label) => (v == null ? "" : `<div class="stat"><span class="stat-value">${fmtVal(v)}${unit ? `<span class="unit">${unit}</span>` : ""}</span><span class="stat-label">${label}</span></div>`);
  const seg = (cls, v) => (v ? `<div class="sleep-seg ${cls}" style="width:${pct(v).toFixed(1)}%"></div>` : "");
  const lg = (cls, label, v) => (v == null ? "" : `<span class="lg"><span class="sw ${cls}"></span>${label} ${fmtMin(v)}</span>`);
  return `
    <section class="card" id="recovery-card">
      <div class="card-head"><span class="card-title">Erholung und Schlaf</span>${s.totalMin != null ? `<span class="card-note">${fmtMin(s.totalMin)} geschlafen</span>` : ""}</div>
      ${score == null && s.totalMin == null ? "" : `
      <div class="rec-grid">
        ${recoveryRing(score, score == null ? "–" : fmtVal(score), "von 100")}
        <div class="rec-stats">${stat(s.restingHr, "bpm", "Ruhepuls")}${stat(s.hrv, "ms", "HRV")}${stat(s.bodyBattery, "", "Body Battery")}${stat(s.stress, "", "Stress")}</div>
      </div>
      ${s.totalMin ? `<div class="sleep-bar">${seg("deep", s.deepMin)}${seg("light", s.lightMin)}${seg("rem", s.remMin)}${seg("awake", s.awakeMin)}</div>
      <div class="sleep-legend">${lg("deep", "Tief", s.deepMin)}${lg("light", "Leicht", s.lightMin)}${lg("rem", "Traum", s.remMin)}${lg("awake", "Wach", s.awakeMin)}</div>` : ""}`}
      <ul class="tips-list">${buildSleepTips(s).map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
    </section>`;
}

/* ---------- Koerperwerte, Notiz ---------- */

function bodyCardHtml(data) {
  const t = data.today, w = latestWeight(data), vo2 = t.body && t.body.vo2max;
  const when = w ? (w.date ? (w.date === t.date ? "heute" : `vom ${fmtDateShort(w.date)}`) : "zuletzt") : "";
  return `
    <section class="card" id="body-card">
      <div class="card-head"><span class="card-title">Körperwerte</span></div>
      <div class="stat-row">
        <div class="stat"><span class="stat-value">${w ? fmtNum(w.kg) : "–"}<span class="unit">kg</span></span><span class="stat-label">Gewicht ${when}</span></div>
        ${vo2 ? `<div class="stat"><span class="stat-value">${fmtVal(vo2)}</span><span class="stat-label">VO₂max</span></div>` : ""}
      </div>
      ${bodyWeightRowHtml(t.date)}
      ${t.steps != null ? `<div style="margin-top:14px;">${progressBar({ name: "Schritte heute", value: t.steps, target: t.stepGoal || 10000, unit: "", decimals: 0 })}</div>` : ""}
    </section>`;
}

function noteStateText() {
  const st = storeStatus();
  return st.state === "saved" ? "gespeichert" : st.state === "offline" || st.state === "error" ? "auf dem Gerät gesichert" : "wird gespeichert …";
}
function noteCardHtml(t) {
  return `
    <section class="card" id="note-card">
      <div class="card-head"><label class="card-title" for="daily-note">Notiz für heute</label><span class="card-note" id="note-state">${t.note ? noteStateText() : "der Coach liest mit"}</span></div>
      <div class="note-row">
        <textarea id="daily-note" class="note-box" data-date="${t.date}" ${canEdit() ? "" : "readonly"} placeholder="Wie fühlst du dich? z. B. Beine schwer, gut geschlafen …">${escapeHtml(t.note || "")}</textarea>
        ${canEdit() ? `<button id="note-mic-btn" class="icon-btn" type="button" aria-label="Notiz diktieren">${icon("mic", 22)}</button>` : ""}
      </div>
    </section>`;
}
let NOTE_TIMER = null, NOTE_OPEN = null;                              // NOTE_OPEN = getippt, aber noch nicht abgelegt
function saveOpenNote() {
  clearTimeout(NOTE_TIMER);
  const n = NOTE_OPEN;
  NOTE_OPEN = null;
  if (n) { setNoteOverride(n.date, n.value); STALE_TABS.add("coach"); }
}
document.addEventListener("input", (e) => {
  if (!e.target || e.target.id !== "daily-note") return;
  NOTE_OPEN = { date: e.target.dataset.date, value: e.target.value };
  clearTimeout(NOTE_TIMER);
  NOTE_TIMER = setTimeout(saveOpenNote, 300);
});
// Feld verlassen oder App weggelegt: sofort sichern. Nur wirklich Getipptes: das Feld kann noch einen alten Text zeigen, waehrend vom anderen Geraet schon ein neuer da ist.
document.addEventListener("focusout", (e) => { if (e.target && e.target.id === "daily-note") saveOpenNote(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) saveOpenNote(); }, true);      // vor js/store.js, das hoert spaeter zu
document.addEventListener("willi:store", () => { const el = document.getElementById("note-state"), n = document.getElementById("daily-note"); if (el && n && n.value) el.textContent = noteStateText(); });

/* ---------- Was ist neu (einmal nach einer grossen Aenderung) ---------- */

const NEWS = {
  id: "2026-12",
  title: "Deine Seite ist neu",
  items: [
    ["next", "Als Nächstes", "Oben steht immer, was gerade dran ist, mit Countdown."],
    ["play", "Trainings-Modus", "„Starten“ führt dich Satz für Satz durch, mit Pausen-Uhr."],
    ["undo", "Rückgängig", "Vertippt? Jede Änderung lässt sich zurücknehmen."],
    ["settings", "Schlichteres Design", "Den alten Look holst du mit einem Tipp zurück."],
  ],
};
function newsCardHtml() {
  if (CURRENT_ROLE !== "owner") return "";
  try { if (localStorage.getItem("willi_news") === NEWS.id) return ""; } catch { return ""; }
  return `
    <section class="card news-card" id="news-card">
      <div class="card-title-lg">${NEWS.title}</div>
      <ul class="news-list">${NEWS.items.map(([ic, t, x]) => `<li>${icon(ic === "next" ? "target" : ic, 20)}<span><b>${escapeHtml(t)}</b><small>${escapeHtml(x)}</small></span></li>`).join("")}</ul>
      <div class="sheet-actions is-row"><button type="button" class="btn-big is-primary" data-act="news-ok">Alles klar</button><button type="button" class="btn-big" data-act="design">Design wählen</button></div>
    </section>`;
}

/* ---------- Noch offen: neuer Schluessel (einmalig, verschwindet von selbst) ---------- */

function keyTodoHtml() {
  if (CURRENT_ROLE !== "owner" || !IS_HOSTED || (loadOverrides().__plan || {}).ownerKey) return "";
  const entry = loginUser(ownerLoginName());
  if (!entry || entry.v === 2) return "";
  try { if (localStorage.getItem("willi_key_later") === isoToday()) return ""; } catch { return ""; }
  return `
    <section class="card" id="key-todo">
      <div class="card-title-lg">Noch offen: neuer Schlüssel</div>
      <p class="card-note">Gib dein Passwort ein und schick den Code an Claude. Das dauert 2 Minuten.</p>
      <div class="sheet-actions is-row"><button type="button" class="btn-big is-primary" data-act="key-go">Jetzt machen</button><button type="button" class="btn-big" data-act="key-later">Heute nicht</button></div>
    </section>`;
}

/* ---------- Zeichnen ---------- */

function renderHeute(data) {
  const t = data.today, day = dayFor(t.date), evening = nowMin() >= 17 * 60, sick = !!openSickness(), owner = CURRENT_ROLE === "owner";
  const resume = window.Workout && window.Workout.resumeCardHtml ? window.Workout.resumeCardHtml() : "";
  const today = sick ? "" : nextCardHtml(day), later = ["tomorrow", "Morgen", tomorrowCardHtml()], plan = ["day", "Dein Tag", dayCardHtml(day)], chips = countdownChipsHtml();
  document.getElementById("tab-heute").innerHTML = `
    <div class="page-head today-head">
      <div class="page-eyebrow"><span id="greeting">${escapeHtml(greetingText())}</span> · ${escapeHtml(weekInfoText(t.date))}</div>
      <h2 class="page-title">${escapeHtml(fmtDateLong(t.date).replace(/ \d{4}$/, ""))}</h2>
      ${chips ? `<div class="chip-row">${chips}</div>` : ""}
    </div>
    <div class="stack today-stack">
      ${resume || ""}
      ${newsCardHtml()}
      ${keyTodoHtml()}
      ${sickCardHtml(day)}
      ${comebackCardHtml()}
      ${noticesHtml(data, day)}
      ${widgetCols("heute", "today-cols", [["next", "Als Nächstes", today], ...(evening ? [later, plan] : [plan, later])], [
        ["checkin", "Wie fühlst du dich?", checkinCardHtml(data)],
        ["recovery", "Erholung und Schlaf", recoveryCardHtml(t)],
        ...(owner ? [["food", "Essen heute", typeof todayNutritionCardHtml === "function" ? todayNutritionCardHtml(data) : ""]] : []),
        ["body", "Körperwerte", bodyCardHtml(data)],
        ...(owner ? [["note", "Notiz für heute", noteCardHtml(t)]] : []),
      ])}
    </div>`;
  const mic = document.getElementById("note-mic-btn"), note = document.getElementById("daily-note");
  if (mic && note) {
    attachSpeechButton(mic, (transcript) => {
      const el = document.getElementById("daily-note") || note;
      el.value = `${el.value.trim()} ${transcript}`.trim();
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

/* ---------- Klicks auf Heute ---------- */

document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("[data-act]");
  if (!b) return;
  const act = b.dataset.act;
  if (act === "news-ok" || act === "design") {
    try { localStorage.setItem("willi_news", NEWS.id); } catch { /* ignore */ }
    renderTab("heute");
    if (act === "design" && window.FX && window.FX.open) window.FX.open("design");
  } else if (act === "key-later") {
    try { localStorage.setItem("willi_key_later", isoToday()); } catch { /* ignore */ }
    renderTab("heute");
  } else if (act === "key-go") {
    openKeyCard();
  } else if (act === "healthy") {
    const ill = ckGet(isoToday()).ill, still = ill && ILL_ITEMS.filter(([k]) => ill[k]).map(([, l]) => l);
    const text = still && still.length ? `Du hast heute noch „${still.join("“, „")}“ angegeben. Warte lieber, bis das weg ist. Zu früh anfangen kostet dich am Ende mehr Zeit.` : "Fieber weg, Husten weg, und du fühlst dich seit gestern gut? Dann ist heute noch Pause, und ab morgen geht es locker los.";
    if (await confirmSheet({ title: "Wieder gesund?", text, ok: still && still.length ? "Trotzdem gesund melden" : "Ja, wieder gesund", cancel: "Noch nicht" })) reportHealthy();
  } else if (act === "sick") {
    if (await confirmSheet({ title: "Krank melden?", text: "Das Training pausiert, bis du dich wieder gesund meldest. Schichten und Termine bleiben stehen.", ok: "Ja, ich bin krank", cancel: "Doch nicht" })) reportSick();
  }
});
