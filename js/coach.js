/* Tab Coach: Empfehlung fuer heute, ein Feld fuer Fragen und Aenderungen, Stand (krank, Schmerzen, leichtere Woche).
   Saetze versteht js/plan-command.js. Gespeichert wird nur nach "Ja, ändern". */

/* ---------- leichtere Woche (Eintrag in overrides.__deload, setzen und loeschen: js/plan-command.js) ---------- */

function getDeloadOverride(weekStart) {
  const overrides = loadOverrides();
  return (overrides.__deload && overrides.__deload[weekStart]) || null;
}

function applyDeload(data) {
  // Die Reduktion selbst rechnet der Planer (sync/planner.py) - hier nur Hinweis-Flags.
  const deload = getDeloadOverride(data.week.startDate);
  data.week.deloadActive = !!(deload && deload.active);
  data.week.deloadReason = deload ? deload.reason : null;
}

/* ---------- Nachschlagen im Plan ---------- */

/** Fest vereinbarte Woche? Dann bewirken "Fortschritt" und aehnliche Regler nichts. */
function coachWeekFixed(monday) {
  const meta = (((PLAN_DATA || {}).weeks || {})[monday] || {}).meta || {};
  return typeof meta.fixed === "boolean" ? meta.fixed : !!(planInputs().runOverrides || {})[monday];
}

/** Die naechsten n Einheiten ab heute, die noch offen sind: [{date, unit}] */
function coachNextUnits(test, n = 1, from = isoToday(), days = 200) {
  const out = [];
  for (let i = 0; i < days && out.length < n; i++) {
    const date = isoAddDays(from, i), day = dayFor(date);
    if (!day.known && i > 13) break;
    if (day.sick) continue;
    sortUnitsByTime(day.units).forEach(unit => { if (out.length < n && pcIsOpen(unit) && test(unit)) out.push({ date, unit }); });
  }
  return out;
}

function coachRunKm(monday) {
  return (weekDays(monday) || []).reduce((sum, d) => sum + d.units.filter(u => u.type === "lauf" && u.status !== "skipped").reduce((a, u) => a + (unitKm(u) || 0), 0), 0);
}
/** "Er steigert sich von selbst: diese Woche 21 km Laufen, ab 01.02. 30 km." */
function coachVolumeText() {
  const monday = isoMondayOf(isoToday()), now = coachRunKm(monday);
  let best = null;
  for (let i = 1; i <= 6; i++) { const m = isoAddDays(monday, 7 * i), km = coachRunKm(m); if (km > now * 1.05 && (!best || km > best.km)) best = { m, km }; }
  return best ? `Der Plan steigert sich von selbst: diese Woche ${fmtNum(now, 0)} km Laufen, in der Woche ab ${fmtDateShort(best.m)} ${fmtNum(best.km, 0)} km.` : "";
}

/** So steigt die Belastung nach der Krankheit (gleiche Stufen wie im Planer) */
function coachComebackSteps(lengthDays) {
  const fast = (planInputs().settings || {}).returnRamp === "fast";
  if (lengthDays <= 3) return [["Tag 1", "ganz locker"], ["Tag 2–3", "etwa 70 %, nichts Hartes"], ["Danach", "normaler Plan"]];
  const hybridFrom = (planInputs().settings || {}).hybridFrom;
  if (lengthDays >= 8 && hybridFrom && String(hybridFrom) <= isoToday())           // lange Krankheit: feste Stufen wie im Planer
    return [["Tag 1–2", "ganz locker aufs Rad"], ["Tag 3–7", "kurze lockere Läufe, Oberkörper, Core"], ["Woche 2", "schwere Beine leicht, nichts Hartes"],
      ["Woche 3", "Bein-Ausdauer leicht, langer Lauf kurz"], ["Ab Woche 4", "Sprünge. Hartes kommt zuletzt: erst Ergo, dann Intervall-Läufe"]];
  return fast ? [["Tag 1", "ganz locker, am besten Rad"], ["Tag 2–7", "etwa 70 %, nichts Hartes"], ["Tag 8–14", "etwa 85 %, danach normal"]]
    : [["Tag 1–3", "ganz locker, am besten Rad"], ["Tag 4–7", "etwa 50 %, nichts Hartes"], ["Tag 8–21", "erst 70 %, dann 85 %, danach normal"]];
}

/* ---------- Empfehlung fuer heute ---------- */

/** Eine klare Aussage, hoechstens zwei kurze Gruende: {tone, icon, title, reasons, steps, chips} */
function coachToday(data = APP_DATA) {
  const today = isoToday(), day = dayFor(today), ck = ckGet(today), sleep = (data.today && data.today.date === today && data.today.sleep) || {};
  const score = computeRecoveryScore(sleep), open = openSickness(), last = planInputs().sick || {}, inj = activeInjury();
  const units = day.units.filter(u => u.status !== "skipped" && !isMorningUnit(u)), left = units.filter(pcIsOpen), main = left.filter(u => u.tag === "pflicht"), extra = left.filter(u => u.tag !== "pflicht");
  const shift = day.agenda.find(i => i.kind === "arbeit" && i.start), rec = (tone, ic, title, reasons, more = {}) => ({ tone, icon: ic, title, reasons: reasons.filter(Boolean).slice(0, 2), ...more });

  if (open) {
    const n = daysBetweenIso(open.from, today) + 1, adv = illAdvice(ck.ill);
    return rec("watch", "sick", "Heute Pause", [`Krank seit ${pcDayShort(open.from)}, Tag ${n}. ${n >= 14 ? "So lange krank: bitte vom Arzt ansehen lassen." : ""}`.trim(),
      adv && adv.level === "warn" ? adv.text : "Weiter geht es erst ohne Fieber und ohne Husten aus der Brust. Und du fühlst dich einen ganzen Tag lang gut."], { steps: coachComebackSteps(n) });
  }
  if (day.sick) return rec("watch", "heart", "Heute noch Pause", ["Schön, dass es dir besser geht.", "Ab morgen geht es ganz locker los."]);
  const back = last.to && last.from && daysBetweenIso(last.from, last.to) >= 3 ? daysBetweenIso(last.to, today) : 99;

  const what = (main.length ? main : left).map(u => unitTitle(u).split(" + ")[0]).join(" und ");      // ohne die Anhaengsel (Wandsitzen ...), die stehen bei der Einheit
  const slept = score == null ? (sleep.totalMin == null ? "" : `Geschlafen: ${fmtMin(sleep.totalMin)}.`) : `Deine Erholung ist ${score >= 70 ? "gut" : score >= 55 ? "in Ordnung" : "niedrig"} (${score} von 100).`;
  if (inj) return rec("watch", "warn", `${pcAreaLabel(inj.area)}: heute schonen`, ["Mach nur, was nicht weh tut.", what ? `Im Plan: ${what}.` : "Heute steht kein Training an."]);
  const exam = day.agenda.find(i => i.kind === "schule" && /prüfung/i.test(i.title || ""));
  if (!units.length && exam) return rec("ok", "check", "Heute ist deine Prüfung", [exam.start ? `Los geht es um ${exam.start} Uhr. Viel Erfolg!` : "Viel Erfolg!", slept]);
  if (!units.length && !day.known) return rec("rest", "calendar", "Der Plan für heute fehlt noch", ["Er erscheint von selbst, sobald er geladen ist."]);
  if (!units.length) return rec("rest", "rest", "Heute ist Ruhetag", [shift ? `Arbeit ${shift.start}–${shift.end}. ` + "Mehr brauchst du heute nicht." : "Erholung macht dich stärker. Mobility reicht.", slept]);
  if (!left.length) return rec("ok", "check", "Für heute ist alles erledigt", ["Gut gemacht. Jetzt essen, trinken, schlafen."]);
  if (ck.knee >= 6 && left.some(u => u.type === "lauf" || isLegStrength(u) || /Plyo|Sprung/.test(u.name))) {
    return rec("warn", "warn", "Heute kein Lauf und keine Beine", [`Dein Knie steht bei ${ck.knee} von 10.`, "Locker Rad geht, wenn es nicht weh tut. Sonst Pause."], { chips: [left.some(u => u.type === "lauf") ? "Heute kein Lauf" : "Heute kein Training", "Mein Knie tut weh"] });
  }
  const tired3 = [0, 1, 2].every(i => ckGet(isoAddDays(today, -i)).fatigue >= 4), alarm = !!(data.today && data.today.overloadWarning);
  const why = ck.fatigue === 5 ? "Du fühlst dich platt." : tired3 ? "Du bist seit drei Tagen müde." : ck.fatigue === 4 && ck.mood && ck.mood <= 2 ? "Du bist müde und schlecht drauf." : alarm ? "Mehrere Warnzeichen auf einmal: Puls, Schlaf und Erholung passen nicht." : score != null && score < 55 ? slept : "";
  if (why) {
    const hard = main.some(isHardUnit), chips = extra.length ? ["Heute nur das Wichtigste"] : [];
    return rec("watch", "info", main.length ? `Heute ruhig: ${what}` : "Heute darfst du alles weglassen", [why, hard ? "Der Plan bleibt, aber ohne Druck: langsamer anfangen, weniger Gewicht, früher aufhören ist ok." : "Locker machen, Optionales weglassen, früh schlafen."], { chips });
  }
  const kneeNote = ck.knee >= 4 ? `Knie bei ${ck.knee} von 10: keine Sprünge, nicht bergab, bei Schmerz aufhören.` : "";
  if (back <= 7) return rec("watch", "heart", `Locker bleiben: ${what.replace(/ \((locker|leicht)\)/g, "")}`, [`Tag ${back} nach der Krankheit. Puls niedrig halten, nichts Hartes.`, kneeNote || "Wird Husten oder Fieber wieder stärker: sofort Pause."]);
  const rows = dayTimeline(day).filter(r => r.kind === "unit" && left.includes(r.unit) && !isMorningUnit(r.unit)), first = rows.find(r => r.time), now = nowMin();
  const when = first ? (first.min >= now - 30 ? `Los geht es um ${first.time} Uhr${shift && hmToMin(shift.start) > first.min ? `, danach Arbeit ab ${shift.start}` : ""}.` : `${unitTitle(first.unit)} war für ${first.time} Uhr geplant und ist noch offen.`) : "";
  return rec("ok", unitIconName(main[0] || left[0]), main.length ? `Heute nach Plan: ${what}` : `Heute nur Kleines: ${what}`, [when, kneeNote || slept || "Schlafdaten von heute Nacht fehlen noch."]);
}
function unitIconName(u) { return (typeof TYPE_ICON_NAME !== "undefined" && TYPE_ICON_NAME[u.type]) || "target"; }

/* ---------- Antworten ---------- */

const coachTell = (lines, chips = []) => ({ lines: [].concat(lines).filter(Boolean), chips });
const coachMaybeSick = (iso) => (isAssumedHealthy(iso) ? "Training gilt nur, wenn du bis dahin gesund bist." : "");
const coachOn = (iso) => (/^(heute|morgen)$/.test(pcDateWord(iso)) ? `${pcCap(pcDateWord(iso))} (${pcDayShort(iso)})` : pcDay(iso));

/** Ein Tag mit Uhrzeiten */
function coachDayLines(iso) {
  const day = dayFor(iso), rows = [];
  if (!day.known && !day.agenda.length) return [`${coachOn(iso)}: So weit reicht dein Plan nicht.`];
  dayTimeline(day).forEach(r => {
    if (r.kind === "unit") {
      if (day.sick || r.unit.status === "skipped" || r.unit.tag === "bonus") return;
      const km = r.unit.type === "lauf" ? unitKm(r.unit) : null;
      rows.push([r.time || "–", `${unitTitle(r.unit)}${km ? `, ${fmtNum(km)} km` : r.unit.plannedDurationMin ? `, ${fmtMin(r.unit.plannedDurationMin)}` : ""}${r.unit.status === "done" ? " (erledigt)" : ""}`]);
    } else if (r.kind === "event") rows.push([r.time || "ganztags", `${eventTitle(r.it)}${r.it.end && r.time ? ` bis ${r.it.end}` : ""}`]);
    else if (r.kind === "depart") rows.push([r.time, `Losfahren${r.gymFirst ? ", erst ins Studio" : ""}`]);
  });
  const small = day.sick ? [] : day.units.filter(u => u.tag === "bonus" && u.status !== "skipped" && !isMorningUnit(u)).map(unitTitle);
  const trains = !day.sick && day.units.some(u => u.status !== "skipped" && !isMorningUnit(u));
  return [`${coachOn(iso)}: ${day.sick ? (openSickness() ? "Pause, du bist krank gemeldet" : iso === isoToday() ? "noch Pause, ab morgen geht es locker los" : "Pause wegen Krankheit") : day.known ? dayHeadline(day) : "noch kein Trainingsplan"}`, ...rows, small.length ? `Wenn du magst: ${small.join(", ")}.` : "", trains ? coachMaybeSick(iso) : ""];
}

function coachWeekLines(monday) {
  const days = weekDays(monday);
  if (!days) return ["So weit reicht dein Plan nicht."];
  const km = coachRunKm(monday);
  return [`Woche ab ${fmtDateShort(monday)}${km ? `: ${fmtNum(km, 0)} km Laufen` : ""}`, ...days.map(d => { const x = dayFor(d.date), w = x.agenda.find(i => i.kind === "arbeit" && i.start); return [WEEKDAYS_SHORT[d.weekday], `${dayHeadline(x)}${w ? ` · Arbeit ${w.start}–${w.end}` : ""}`]; }), coachMaybeSick(isoAddDays(monday, 6))];
}

function coachUnitLines(hit) {
  const t = unitTimeInfo(hit.unit), km = hit.unit.type === "lauf" ? unitKm(hit.unit) : null, bits = t.body.split(" · ").filter(b => !/^optional$/i.test(b)).slice(0, 3);
  return [`${coachOn(hit.date)}${t.time ? `, ${t.time} Uhr` : ""}: ${unitTitle(hit.unit)}${km ? `, ${fmtNum(km)} km` : ""}${hit.unit.plannedDurationMin ? ` (${fmtMin(hit.unit.plannedDurationMin)})` : ""}`, bits.join(" · "), coachMaybeSick(hit.date)];
}

function coachWorkItems(iso) { return dayFor(iso).agenda.filter(i => ["arbeit", "schule", "termin"].includes(i.kind)); }
const coachItemText = (i) => `${eventTitle(i)}${i.start ? ` ${i.start}${i.end ? `–${i.end}` : ""}` : " (ganztags)"}`;
function coachRosterNote() { const u = planInputs().rosterUntil; return u ? `Dein Dienstplan ist bis ${pcDayShort(u)} eingetragen.` : ""; }

/** Vorschlag fuer den Wecker: 45 Minuten vor der ersten Sache des Tages (die Mobility ist darin enthalten) */
function coachWakeLines(iso) {
  const day = dayFor(iso), first = dayTimeline(day).find(r => r.time && r.min > 0 && !(r.kind === "unit" && (day.sick || r.unit.status !== "planned" || isMorningUnit(r.unit))) && r.kind !== "back");
  if (!first) return [`${coachOn(iso)}: Du kannst ausschlafen, es steht nichts mit Uhrzeit an.`];
  const label = first.kind === "depart" ? "Losfahren" : first.kind === "event" ? eventTitle(first.it) : unitTitle(first.unit), at = first.min - 45;
  return [`Wecker ${/^(heute|morgen)$/.test(pcDateWord(iso)) ? `${pcDateWord(iso)} (${pcDayShort(iso)})` : coachOn(iso)}: spätestens ${minToHm(Math.max(0, at))} Uhr`, `45 Minuten vor der ersten Sache: ${first.time} ${label}.`, at >= 9 * 60 ? "Du kannst also in Ruhe ausschlafen." : ""];
}

function coachLeaveLines(iso) {
  const day = dayFor(iso), way = wayTimes(day), ev = awayBlocks(iso).find(b => b.from < b.start);
  if (way.depart) return [`${coachOn(iso)}: Losfahren um ${way.depart} Uhr${way.gymFirst ? ", erst ins Studio" : ""}`, day.agenda.filter(i => i.start && ["arbeit", "schule"].includes(i.kind)).map(coachItemText).join(", "), way.back ? `Zu Hause etwa ${way.back} Uhr.` : ""];
  if (ev) return [`${coachOn(iso)}: Losfahren um ${minToHm(ev.from)} Uhr`, coachItemText(ev.it)];
  return null;
}

/** Was vor und nach einer Einheit auf den Teller kommt */
function coachFoodLines(hit) {
  const st = nutSettings(), kg = st.weightKg, u = hit.unit, t = unitTimeInfo(u).time, dur = Number(u.plannedDurationMin) || 45, name = unitTitle(u);
  const big = isHardUnit(u) || dur >= 75, start = t ? hmToMin(t) : null, end = start == null ? null : start + dur, at = (m) => (start == null ? "" : ` (${minToHm(m)})`);
  const head = `${coachOn(hit.date)}${t ? `, ${t} Uhr` : ""}: ${name}`;
  if (!big && start != null && start <= 510 && ["lauf", "rad"].includes(u.type)) return [head, "Vorher: nüchtern ist in Ordnung, Wasser oder Kaffee reicht.", `Danach: Frühstück bis ${minToHm(end + 60)} Uhr mit etwa ${Math.round(0.35 * kg)} g Eiweiß.`];
  if (big) return [head, `2 bis 3 Stunden vorher${at(start - 150)}: Nudeln, Reis oder Haferflocken mit Banane, etwa ${Math.round(1.5 * kg)} g Kohlenhydrate, wenig Fett.`, `45 Minuten vorher${at(start - 45)}: kleiner Snack, z. B. Banane. Danach Kohlenhydrate und ${Math.round(0.35 * kg)} g Eiweiß.`];
  return [head, `1 bis 2 Stunden vorher${at(start - 90)}: normale, leichte Mahlzeit, z. B. Brot mit Quark oder Haferflocken.`, `Danach: etwa ${Math.round(0.35 * kg)} g Eiweiß innerhalb einer Stunde.`];
}

function coachEventLines(q) {
  const today = isoToday(), marks = seasonMilestones().filter(m => m.date >= today), line = (date, label, extra = "") => `${label}: ${pcDay(date)}${date.slice(0, 4) !== today.slice(0, 4) ? date.slice(0, 4) : ""}, ${inDaysText(date)}${extra}`;
  const st = planInputs().settings || {}, race = st.bRace && st.bRace.date ? st.bRace : st.raceDate ? { date: st.raceDate, name: st.raceName } : null;
  const names = [[/pruefung/, /Prüfung/i], [/last light/, /Last Light/i], [/tharandt/, /Tharandt/i], [/simulation/, /Simulation/i], [/taper/, /Taper/i], [/spruenge/, /Sprünge/i]].filter(([a]) => a.test(q));
  let hits = names.length ? marks.filter(m => names.some(([, b]) => b.test(m.label))) : /backyard|wettkampf|rennen|marathon|wettlauf|saison|ziel/.test(q) ? marks.filter(m => m.big && !/Prüfung/i.test(m.label)) : [];
  if (!hits.length && !names.length && race && race.date >= today && /backyard|wettkampf|rennen|marathon/.test(q)) hits = [{ date: race.date, label: race.name }];
  if (hits.length) return [/\bmarathon\b/.test(q) && !/ultra/.test(q) ? "Ein normaler Marathon ist gerade nicht geplant. Das sind deine Ziele:" : "", ...hits.slice(0, 3).map(m => line(m.date, m.label))].filter(Boolean);
  // sonst in den Terminen nach den Woertern der Frage suchen
  const stop = /^(wann|muss|habe|mein|meine|meinen|noch|lange|bis|zum|zur|der|die|das|ist|sind|naechste\w*|viele|tage|wochen|termin\w*|steht|haette|einen?|wieder|heute|morgen|arbeit|frei|schule|training)$/;
  const words = (q.match(/[a-z]{4,}/g) || []).filter(w => !stop.test(w)), found = [];
  if (names.some(([a]) => a.source === "pruefung")) words.push("pruefung");
  for (let i = 0; i < 400 && found.length < 3 && words.length; i++) {
    const iso = isoAddDays(today, i);
    agendaItemsFor(iso).forEach(it => { const n = pcNorm(it.title || ""); if (["termin", "schule", "sonstiges"].includes(it.kind) && words.some(w => n.includes(w)) && found.length < 3) found.push(line(iso, it.title, it.start ? `, ${it.start} Uhr` : "")); });
  }
  if (!found.length && /\btermine?\b/.test(q)) for (let i = 0; i < 90 && found.length < 3; i++) { const iso = isoAddDays(today, i); agendaItemsFor(iso).filter(it => ["termin", "schule"].includes(it.kind)).forEach(it => { if (found.length < 3) found.push(line(iso, it.title, it.start ? `, ${it.start} Uhr` : "")); }); }
  return found.length ? found : null;
}

function coachSickLines(t) {
  const open = openSickness(), last = planInputs().sick || {}, n = open ? daysBetweenIso(open.from, isoToday()) + 1 : 0;
  if (/\bwie (lange|viele tage) (war|bin)\b|\bseit wann\b|\bgemeldet\b/.test(t)) return open ? [`Du bist krank gemeldet seit ${pcDay(open.from)}, heute ist Tag ${n}.`] : last.from ? [`Du bist nicht krank gemeldet. Zuletzt krank: ${pcDayShort(last.from)} bis ${pcDayShort(last.to)} (${daysBetweenIso(last.from, last.to) + 1} Tage).`] : ["Du bist nicht krank gemeldet."];
  if (!open && /\bkrank\b/.test(t) && /\b(werde|wenn|falls|passiert)\b/.test(t) && !/\b(darf|kann|soll|trainier\w*|lauf\w*|sport)\b/.test(t)) return ["Dann schreib „ich bin krank“. Das Training pausiert, bis du dich gesund meldest.", "Danach baut der Plan dich Schritt für Schritt wieder auf. Dein Ziel geht dabei nicht verloren."];
  if (!open && /\b(durchfall|uebel\w*)\b/.test(t)) return ["Nein, damit heute kein Training.", "Viel trinken und ausruhen. Locker weiter, wenn du dich einen ganzen Tag gut gefühlt hast."];
  if (!open && /\b(schnupfen|nase|hals\w+|kopf\w+)\b/.test(t) && !/\b(husten|huste|fieber|krank|grippe)\b/.test(t)) return ["Ohne Fieber und ohne Husten: ja, aber nur locker.", "Wird es dabei schlechter, hör auf. Mit Fieber oder Husten aus der Brust: kein Training."];
  return ["Trainieren erst wieder, wenn alles stimmt:", ["1.", "kein Fieber mehr, ohne Tabletten"], ["2.", "kein Husten aus der Brust, keine Luftnot. Nur Schnupfen ist ok"], ["3.", "einen ganzen Tag gut gefühlt"], ...(open ? [`Dann „Ich bin wieder gesund“ antippen. ${coachComebackSteps(n).map(([a, b]) => `${a}: ${b}`).join(". ")}.`] : ["Die ersten Tage locker, Hartes frühestens nach etwa einer Woche."])];
}

function coachPainLines(t) {
  if (/muskelkater/.test(t)) return ["Muskelkater ist harmlos und nach 2 bis 3 Tagen weg.", "Locker bewegen, essen, schlafen hilft. Keine schweren Beine, solange Treppen weh tun."];
  if (/\bknie/.test(t)) return ["Knie-Regel: bis 3 von 10 weitermachen, ab 4 lockerer, ab 6 kein Lauf und keine Sprünge.", "Nach drei Tagen über 4 oder bei Schwellung: Arzt oder Physio. Ich bin kein Arzt."];
  return ["Nicht in den Schmerz hinein trainieren. Locker Rad geht oft, wenn es nicht weh tut.", "Wird es nach einer Woche nicht besser oder ist es geschwollen: Arzt oder Physio. Ich bin kein Arzt."];
}

/** Kurze feste Antworten: [Muster, Zeilen]. Gelten fuer Fragen und fuer Erzaehltes und aendern nie etwas. */
const COACH_TIPS = [
  [/\bseiten ?stechen\b/, () => ["Das ist harmlos: Tempo raus, tief ausatmen, kurz gehen.", "Iss in den zwei Stunden vor dem Laufen nichts Großes."]],
  [/\b(waden)?kr(ampf|aempfe|aempfen)\b/, () => ["Beim Krampf: stehen bleiben, Fußspitze zum Schienbein ziehen, 30 Sekunden halten.", "Meist sind die Muskeln einfach müde: danach locker weiter oder aufhören und trinken. Kommt es ständig wieder, geh zum Arzt."]],
  [/\bblasen?\b/, () => ["Sauber halten, Blasenpflaster drauf, nicht aufreißen.", "Lauf nur, wenn du normal auftreten kannst. Sonst lieber Rad."]],
  [/\b(alkohol|bier|wein|gluehwein|sekt|party|feiern|kater|verkatert|betrunken)\b/, () => (isSickToday() ? ["Solange du krank bist: lieber keinen Alkohol. Er bremst die Erholung."] : ["Alkohol macht Schlaf und Erholung schlechter. Iss vorher und trink Wasser dazu.", "Am Tag danach nur locker trainieren, mit Kater gar nicht."])],
  [/\b(suessigkeit\w*|suesses|schokolade|kuchen|plaetzchen|fast ?food|pizza|burger|doener)\b/, () => [`Ja, das ist in Ordnung. Wichtig ist, dass der Rest vom Tag stimmt: heute etwa ${nutDay(isoToday()).c.protein} g Eiweiß.`]],
  [/\b(form|fitness|fit|ausdauer|kraft|kondition|muskeln?|krankheit|pause)\b.*\b(verlier\w*|verloren|verlust|abgebaut|baue? ab)\b|\b(verlier\w*|verloren)\b.*\b(form|fitness|ausdauer|kraft|kondition|muskeln?)\b/, () => ["Weniger, als es sich anfühlt. Nach 10 Tagen Pause fehlt kaum etwas, nach 3 Wochen etwa 5 bis 7 % Ausdauer. Die Kraft bleibt fast ganz.", "Mit ein bis zwei Wochen lockerem Training ist das meiste wieder da."]],
  [/\bzone ?[12]\b.*\bzu (locker|leicht|wenig|langsam)\b/, () => ["Das ist Absicht. Locker heißt: Herz und Sehnen werden besser, ohne dass du müde wirst.", "Die meisten Einheiten sollen sich leicht anfühlen, wenige richtig hart."]],
  [/\bbringt\b.*\b(was|etwas|nichts|ueberhaupt)\b/, () => ["Ja. Auch 20 bis 30 Minuten halten Herz und Sehnen im Training.", "Am meisten zählt, dass du viele Wochen dranbleibst, nicht die einzelne Einheit."]],
];
function coachTip(s) {
  const hit = !PC_FREE.test(s.t) && !PC_MOVE.test(s.t) && !(s.kinds.length && PC_NEG.test(s.t)) && COACH_TIPS.find(([re]) => re.test(s.t));
  return hit ? hit[1](s) : null;
}

/** Antwort auf eine Frage: {lines, chips} oder null (weiss ich nicht). Aendert nie etwas. */
function coachAnswer(s, data = APP_DATA) {
  const t = s.t, today = isoToday(), tomorrow = isoAddDays(today, 1), day = s.dates[0], has = (re) => re.test(t), week = data.week || {}, act = week.actuals || {}, tar = week.targets || {}, sleep = (data.today || {}).sleep || {}, body = (data.today || {}).body || {};
  const kindTest = s.kinds.length ? (u) => s.kinds.some(k => k.test(u)) : null, open = openSickness();
  if (s.invalid.length) return coachTell([`Das Datum „${s.invalid[0]}“ gibt es nicht.`], ["Was steht morgen an?"]);
  if (/^((danke\w*|vielen dank|super|cool|top|ok|okay|ja|nein|noe|nee|doch|alles klar|kein (problem|stress|ding)|(doch|lieber) nicht|passt|gut|perfekt|prima|genau|verstanden|mach ich|lass (es )?so|dir|schoen|so|dann)( |$))+$/.test(s.norm.replace(/[.,!]/g, "").trim())) return coachTell([/^(danke|vielen)/.test(s.norm) ? "Gern!" : "Alles klar. Es ist nichts geändert."]);
  if (has(/^(hallo|hi|hey|moin|servus|na|guten tag|hallo coach)?$/)) return coachTell([`${greetingText()}! Frag mich etwas oder sag, was sich ändern soll.`], coachQuickQuestions().slice(0, 3));
  if (has(/^keine ahnung$|^weiss nicht$/)) return coachTell(["Kein Problem. Frag zum Beispiel:"], coachQuickQuestions().slice(0, 3));
  if (has(/\bwas kannst du\b|\bhilfe\b|\bwas kann ich (dich |hier )?(fragen|sagen|schreiben)/)) return coachTell(["Frag mich nach Training, Arbeit, Losfahren, Wecker, Essen, Schlaf, Kilometern oder Terminen.", "Oder sag, was sich ändern soll, z. B. „Freitag kein Training“ oder „Lauf auf Samstag“. Ich frage immer nach, bevor ich etwas ändere."], coachQuickQuestions().slice(0, 3));

  if (has(/\brueckgaengig\b/)) return coachTell(COACH_LOG.some(e => e.undo) ? ["Tippe bei der Änderung hier unten auf „Rückgängig“."] : ["Hier gibt es gerade nichts zum Zurücknehmen."]);
  if (has(/\berinner\w*\b/)) return coachTell(["Erinnern kann ich dich hier nicht."]);
  if (PC_WALK.test(t) && !s.kinds.length) return coachTell(pcWalkLines());
  if (/^ich bin (wieder (da|hier|zurueck)|zurueck)$/.test(t)) return coachTell(open ? ["Schön, dass du da bist! Du bist noch krank gemeldet.", "Sind Fieber und Husten weg?"] : ["Schön, dass du da bist!"], open ? ["Ich bin wieder gesund", "Wann darf ich wieder trainieren?"] : ["Was steht heute an?"]);
  const tip = coachTip(s);
  if (tip) return coachTell(tip, has(/\b(alkohol|bier|wein|party|feiern)\b/) ? ["Was steht morgen an?"] : []);
  if (has(/\bzu ?hause\b|\bdaheim\b/) && has(/\b(machen|trainieren|training|ueben)\b/) && has(/\bwas\b|\bwie\b|\bwelche\w*\b/) && !day) return coachTell(isSickToday() ? ["Gerade nur ausruhen, du bist krank gemeldet."] : ["Zu Hause gehen Core (16 Minuten), Mobility (10 Minuten) und das Rad.", "Beine, EMOM und Schulter/Arme brauchen das Studio."], isSickToday() ? [] : ["Wann ist Core?"]);
  if (has(/\b(gym|studio)\b/) && has(/\bvor der (arbeit|schicht)\b/)) {
    let iso = day || today;
    for (let i = 0; !day && i < 14 && !coachWorkItems(iso).some(x => x.kind === "arbeit"); i++) iso = isoAddDays(iso, 1);
    const w = wayTimes(dayFor(iso)), work = coachWorkItems(iso).some(x => x.kind === "arbeit");
    return coachTell([`${coachOn(iso)}: ${!work ? "Du musst nicht arbeiten." : w.gymFirst ? "Ja, erst ins Studio, dann zur Arbeit." : "Nein, direkt zur Arbeit."}`, work && w.depart ? `Losfahren um ${w.depart} Uhr.` : ""]);
  }
  if (has(/\blaufband\b/) && has(/\b(draussen|strasse|wald|park)\b/) && has(/\b(oder|besser|lieber)\b/)) return coachTell(["Beides zählt gleich viel. Bei Glätte, Dunkelheit oder Sturm: Laufband.", "Auf dem Laufband 1 % Steigung, gleicher Puls, gleiche Dauer."]);
  if (!s.kinds.length && has(/\bbeinen\b/) && has(/\b(uebung\w*|saetzen?)\b/)) return coachAnswer({ ...s, kinds: pcKinds("beine") }, data);
  if (has(/\bwer bist du\b|\bbist du (ein|eine|echt)\b/)) return coachTell(["Dein Trainings-Coach. Ich kenne deinen Plan, deinen Dienstplan und deine Garmin-Werte.", "Ich folge festen Regeln und ändere nie etwas ohne dein Ja."]);
  if (has(/\bwetter\b|\bregnet\b|\bregen\b|\bschneit\b|\bglatt\b|\bglaette\b/)) return coachTell(["Das Wetter kenne ich nicht.", "Bei Regen, Eis oder Sturm: Lauf aufs Laufband verlegen, gleicher Puls, gleiche Dauer."]);
  if (has(/\bwie spaet\b|\buhrzeit\b|\bwelcher tag\b|\bwelches datum\b/) && !day) return coachTell([`Es ist ${minToHm(nowMin())} Uhr, ${pcDay(today)}`]);
  if (has(/\b(kreatin|creatin|supplement\w*|vitamin\w*|magnesium|booster)\b/)) return coachTell(["Kreatin: 3 bis 5 g am Tag sind gut untersucht und helfen bei der Kraft. Es kann das Gewicht um 1 bis 2 kg erhöhen (Wasser).", "Alles andere brauchst du nur bei einem Mangel. Im Zweifel Arzt oder Apotheke fragen."]);
  if (s.kinds.some(k => ["push", "pull"].includes(k.k))) return coachTell(["Push und Pull gibt es im aktuellen Plan nicht mehr. Dafür kommen EMOM und Schulter/Arme.", "Kurz und mit wenig Muskelkater, damit Läufe und Beine frisch bleiben."], ["Wann ist EMOM?", "Wann ist Schulter/Arme?"]);

  if (has(/\b(arzt|aerztin|doktor)\b/) && (s.question ? has(/\b(muss|soll|sollte|wann|lieber|besser|oder|abwarten)\b/) : has(/\b(soll|sollte|lieber|besser|abwarten)\b/)) && !PC_PAIN.test(t)) return coachTell(["Zum Arzt, wenn eins davon stimmt:", ["1.", "Fieber länger als 3 Tage"], ["2.", "Luftnot, Druck in der Brust oder Blut beim Husten"], ["3.", "nach Tagen wieder schlimmer statt besser"], ["4.", "Husten länger als 3 Wochen"], "Abends und am Wochenende: 116 117. Bei starker Luftnot sofort 112."], open ? ["Wann darf ich wieder trainieren?"] : []);

  // Zaehne, krank, Schmerzen
  const tooth = pcAlarm(t) || pcTooth(s), up = pcEffort(t) || pcWeightUp(t);
  if (tooth) return tooth.answer;
  if (up) return up.answer;
  if (!open && !s.kinds.length && has(/\bwann\b/) && has(/\bwieder\b/) && has(/\b(trainier\w*|training|sport|anfange\w*|fange|los\w*|einsteig\w*)\b/) && !PC_SICK.test(t)) {
    const n = coachNextUnits(u => !isMorningUnit(u), 1)[0];
    return coachTell(["Du bist nicht krank gemeldet, der Plan läuft.", n ? `Als Nächstes: ${pcDay(n.date)}, ${unitTitle(n.unit)}.` : ""], ["Was steht heute an?"]);
  }
  // "Ich bin wieder fit, kann ich heute laufen?" ist ohne Krankmeldung eine ganz normale Frage nach dem Plan
  const fitAgain = !open && has(/\b(fit|gesund)\b/) && has(/\bwieder\b/) && has(/\b(kann|darf|soll|sollte)\b/) && !PC_SICK.test(t) && !PC_SYMPTOM.test(t);
  if (!fitAgain && (has(/\b(krank|krankgemeldet|gesund|husten|huste|fieber|erkaelt\w*|infekt|schnupfen|grippe|halsschmerzen|halsweh|halskratz\w*|kopfschmerzen|kopfweh|nase|durchfall|uebel\w*)\b/) || (has(/\bfit\b/) && has(/\bwieder\b/)) || (open && has(/\bwieder|weiter\b/) && (has(/\b(trainier\w*|weiter|sport|anfangen|einsteigen|laufen)\b/) || ((!day || day <= tomorrow) && !has(/\bmuss\b/) && has(/\b(training|anfange|fange|starte\w*|einsteige|loslegen|los)\b|\bdarf ich (endlich |schon |dann )?wieder$/)))))) {
    if (!open && has(/\bwann\b/) && has(/\b(gesund|fit)\b/)) return coachTell(["Du bist nicht krank gemeldet, der Plan läuft normal."], ["Ich bin krank"]);
    return coachTell(coachSickLines(t), open ? ["Ich bin wieder gesund"] : /\bich bin krank\b|\bbin krank\b/.test(t) && !/\b(wenn|falls)\b/.test(t) ? ["Ich bin krank"] : []);
  }
  if (PC_PAIN.test(t) && !has(/\bwarum\b.*\b(plan|training)\b/)) return coachTell(coachPainLines(t), activeInjury() ? [] : has(/\bknie/) ? ["Mein Knie tut weh"] : has(/muskelkater/) ? ["Ich habe Muskelkater"] : []);

  // "Ich will nur (noch) laufen": die Mischung ist so vereinbart und bleibt
  if (!day && !s.question && has(/\bnur (noch |mehr )?(laufen|joggen|rennen)\b/)) return coachTell(["Der Plan bleibt eine Mischung aus Laufen, Rad und Kraft.", "Das Rad gibt dir Ausdauer ohne Stöße. Kraft schützt Knie und Sehnen.", open ? "Gerade ist sowieso Pause, du bist krank gemeldet." : ""], open ? ["Wann darf ich wieder trainieren?"] : ["Wann ist der nächste Lauf?", "Warum Krafttraining?"]);

  // leichtere Woche
  if (has(/\b(leichtere?|ruhige|entlastungs?)[ -]?woche\b/)) {
    const on = getDeloadOverride(isoMondayOf(today));
    if (open) return coachTell(["Du bist krank gemeldet, das Training pausiert sowieso."]);
    if (on && on.active) return coachTell(["Ja, diese Woche ist als leichtere Woche eingetragen."], ["Meine Beine sind wieder gut"]);
    const r = coachToday(data);
    return coachTell([r.tone === "ok" ? "Nein, deine Werte sprechen nicht dafür. Es ist eine normale Woche." : "Es ist eine normale Woche. Heute sprechen deine Werte aber eher für locker.", ...r.reasons.slice(0, 2), "Sind die Beine zwei Tage lang schwer, dann nimm sie leichter."], ["Leichtere Woche"]);
  }

  // Wecker, Losfahren, zu Hause
  if (has(/\b(ins|im) bett\b|\bschlafen gehen\b|\bwann (soll |muss )?(ich )?schlafen\b/)) {
    const iso = day && day > today ? day : tomorrow, m = /(\d\d):(\d\d) Uhr/.exec(coachWakeLines(iso)[0]), up = m ? Math.min(+m[1] * 60 + +m[2], 9 * 60) : 8 * 60;
    return coachTell([`Spätestens um ${minToHm((up - 510 + 1440) % 1440)} Uhr ins Bett`, `Dann hast du 8 Stunden Schlaf, bevor du ${iso === tomorrow ? "morgen" : `am ${pcDay(iso)}`} um ${minToHm(up)} Uhr aufstehst (30 Minuten zum Einschlafen).`, "Eine Stunde vorher Handy weg und Licht runter hilft am meisten."]);
  }
  if (has(/\b(wecker|aufstehen|aufstehn|aufwachen|klingelt|raus aus dem bett|ausschlafen|wecken)\b|\bwann muss ich (@[\d-]+@ )?raus\b/)) return coachTell(coachWakeLines(day || (nowMin() < 6 * 60 ? today : tomorrow)));
  if (has(/\b(losfahren|abfahrt|abfahren|wegfahren|losgehen|aus dem haus)\b|\bmuss ich (@[\d-]+@ )?((dann|wieder) )?(los|weg)\b|\bwann (@[\d-]+@ )?los\b|\blos muessen\b|\blos muss\b/)) {
    if (day) { const l = coachLeaveLines(day); return l ? coachTell(l, ["Wann klingelt der Wecker?"]) : coachTell([`${coachOn(day)}: Du musst nicht weg.`], ["Wann muss ich arbeiten?"]); }
    for (let i = 0; i < 14; i++) {
      const iso = isoAddDays(today, i), l = coachLeaveLines(iso), dep = wayTimes(dayFor(iso)).depart;
      if (l && !(i === 0 && dep && hmToMin(dep) < nowMin())) return coachTell([...(i > 1 ? ["Heute und morgen musst du nicht weg."] : []), ...l], ["Wann klingelt der Wecker?"]);
    }
    return coachTell(["In den nächsten zwei Wochen steht kein Weg im Plan.", coachRosterNote()]);
  }
  if (has(/\b(zu ?hause|daheim|heimkommen|feierabend|schluss)\b/) && has(/\b(wann|wie spaet|bin|komme|habe)\b/)) {
    const iso = day || today, way = wayTimes(dayFor(iso));
    return coachTell(way.back ? [`${coachOn(iso)}: Zu Hause etwa ${way.back} Uhr`, coachWorkItems(iso).map(coachItemText).join(", ")] : [`${coachOn(iso)}: Du musst nicht weg.`]);
  }

  // Essen
  if (has(/\b(essen|esse|ess|iss|isst|fruehstueck\w*|snack|mahlzeit|mittagessen|abendessen|protein|eiweiss|kohlenhydrate|kalorien|kcal|makros|trinken|trinke|gegessen)\b/)) {
    const iso = day || today;
    if (has(/\bvor\b|\bvorher\b|\bnach\b|\bdanach\b|\bbeim?\b|\bwaehrend\b|\bnuechtern\b/)) {
      const hit = day ? { date: iso, unit: sortUnitsByTime(dayFor(iso).units).find(u => pcIsOpen(u) && !isMorningUnit(u) && (!kindTest || kindTest(u))) } : coachNextUnits(kindTest || (u => !isMorningUnit(u) && u.tag === "pflicht"), 1)[0];
      if (hit && hit.unit) return coachTell(coachFoodLines(hit), [{ label: "Alle Mahlzeiten", tab: "ernaehrung" }]);
      return coachTell(["Da steht keine passende Einheit im Plan. Iss ganz normal."], [{ label: "Alle Mahlzeiten", tab: "ernaehrung" }]);
    }
    const c = nutDay(iso).c;
    return coachTell([`${coachOn(iso)}: etwa ${fmtNum(c.kcal, 0)} kcal`, `${c.protein} g Eiweiß · ${c.carbs} g Kohlenhydrate · ${c.fat} g Fett`, has(/\btrink/) ? "Trinken: etwa 2 bis 3 Liter, an Trainingstagen eher mehr." : ""], ["Was esse ich vor dem Lauf?", { label: "Alle Mahlzeiten", tab: "ernaehrung" }]);
  }

  // Arbeit und freie Tage
  if (has(/\b(arbeit\w*|schicht\w*|dienst\w*|spaetschicht|fruehschicht)\b/) && !has(/\b(platt|muede|kaputt|fertig|erschoepft|schlapp)\b/) && !(s.kinds.length && has(/\b(kann|soll|darf|sollte)\b/))) {
    if (day && !s.weekOnly) { const l = coachWorkItems(day); return coachTell([`${coachOn(day)}: ${l.length ? l.map(coachItemText).join(", ") : planInputs().rosterUntil && day > planInputs().rosterUntil ? "Der Dienstplan dafür ist noch nicht da" : "Du musst nicht arbeiten"}`, ...(l.length ? (coachLeaveLines(day) || []).slice(0, 1).map(x => x.replace(/^.*?: /, "")) : [])], l.length ? ["Wann klingelt der Wecker?"] : []); }
    if (has(/\bwie ?viele? stunden\b/)) {
      const from = isoMondayOf(day || today); let min = 0, n = 0;
      for (let i = 0; i < 7; i++) dayFor(isoAddDays(from, i)).agenda.filter(x => x.kind === "arbeit" && x.start && x.end).forEach(x => { min += (hmToMin(x.end) - hmToMin(x.start) + 1440) % 1440; n++; });
      return coachTell([`${from === isoMondayOf(today) ? "Diese Woche" : `Woche ab ${fmtDateShort(from)}`}: ${n ? `${fmtMin(min)} in ${n} ${n === 1 ? "Schicht" : "Schichten"}` : "keine Schicht eingetragen"}`, "Pausen sind mitgezählt."]);
    }
    const out = [], from = s.weekOnly ? day : today, until = s.weekOnly ? 7 : 21;
    for (let i = 0; i < until && out.length < (s.weekOnly ? 7 : 4); i++) { const iso = isoAddDays(from, i); dayFor(iso).agenda.filter(x => x.kind === "arbeit" && x.start && !(iso === today && x.end && hmToMin(x.end) < nowMin())).forEach(x => out.push([pcDayShort(iso), `${x.start}–${x.end}`])); }
    return coachTell(out.length ? ["Deine nächsten Schichten:", ...out, coachRosterNote()] : ["Es ist keine Schicht eingetragen.", coachRosterNote()], ["Wann muss ich los?", "Wann habe ich frei?"]);
  }
  if (has(/\bfrei(e[nr]?)?\b|\bfreie tage\b/) && (has(/\bwann\b|\bnaechste\w*\b|\bwelche\w*\b/) || (day && has(/\b(habe|bekomme|kriege) ich\b/)))) {
    const until = planInputs().rosterUntil, free = [];
    if (day && !s.weekOnly) { const l = coachWorkItems(day).filter(x => x.kind !== "termin"); return coachTell([l.length ? `${coachOn(day)}: nein, ${l.map(coachItemText).join(", ")}.` : `${coachOn(day)}: ${until && day > until ? "Dafür ist noch kein Dienstplan da." : "ja, keine Schicht eingetragen."}`]); }
    for (let i = 0; i < 60 && free.length < 4; i++) { const iso = isoAddDays(s.weekOnly ? day : today, i); if (until && iso > until) break; if (!coachWorkItems(iso).some(x => x.kind !== "termin")) free.push(pcDay(iso)); }
    return coachTell(free.length ? [`Ohne Schicht und Schule: ${free.join(" · ")}`, coachRosterNote()] : ["Im Dienstplan steht kein freier Tag.", coachRosterNote()]);
  }

  // Messwerte
  if (has(/\b(schlecht|kaum|wenig|nicht|nix) (geschlafen|schlafen)\b|\bschlecht\b.*\bschlaf|\bschlaf\w*\b.*\bschlecht\b|\bnur\b[^,]*\bgeschlafen\b|\bgeschlafen\b[^,]*\bnur\b/) && !s.question) return coachTell(["Eine schlechte Nacht macht wenig aus.", dayFor(today).sick ? "Heute ist sowieso Pause, ruh dich aus." : dayFor(today).units.some(u => pcIsOpen(u) && isHardUnit(u)) ? "Heute steht etwas Hartes an: Fühlst du dich beim Aufwärmen noch platt, mach es nur locker." : "Heute steht nichts Hartes an, locker geht trotzdem.", sleep.totalMin != null ? `Deine Uhr sagt: ${fmtMin(sleep.totalMin)}, Schlafwert ${fmtVal(sleep.sleepScore)} von 100.` : ""], ["Wann soll ich ins Bett?"]);
  if (has(/\bschlaf\w*|\bgeschlafen\b|\btiefschlaf\b/)) return coachTell(sleep.totalMin == null ? [buildSleepTips(sleep)[0]] : [`Letzte Nacht: ${fmtMin(sleep.totalMin)}${sleep.sleepScore != null ? `, Schlafwert ${fmtVal(sleep.sleepScore)} von 100` : ""}`, sleep.deepMin != null ? `Tief ${fmtMin(sleep.deepMin)} · Traum ${fmtMin(sleep.remMin)} · Wach ${fmtMin(sleep.awakeMin)}` : "", buildSleepTips(sleep)[0]]);
  if (has(/\berhol(ung|t)\b|\bbody ?battery\b|\bhrv\b|\bruhepuls\b|\bstress\w*\b/)) {
    const sc = computeRecoveryScore(sleep);
    return coachTell(sc == null ? ["Von heute Nacht sind noch keine Messwerte da. Sie kommen, sobald sich deine Uhr mit Garmin verbunden hat."] : [`Erholung heute: ${sc} von 100, ${sc >= 70 ? "gut" : sc >= 55 ? "in Ordnung" : "niedrig"}`, [sleep.restingHr != null ? `Ruhepuls ${sleep.restingHr}` : "", sleep.hrv != null ? `HRV ${sleep.hrv} ms (sonst ${fmtVal(sleep.hrvBaseline)})` : "", sleep.bodyBattery != null ? `Body Battery ${sleep.bodyBattery}` : ""].filter(Boolean).join(" · ")]);
  }
  if (!s.question && /\b\d{2,3}([._]\d)? ?(kg|kilo\w*)\b/.test(t) && !s.kinds.length || (!s.question && has(/\bgewicht\b|\bwiege\b/) && /\b\d{2,3}([._]\d)?\b/.test(t))) return coachTell(["Dein Gewicht trägst du unter Heute bei „Heute gewogen“ ein."], [{ label: "Zu Heute", tab: "heute" }]);
  if (has(/\bgewicht\b|\bwiege\b|\bschwer bin ich\b|\bgewogen\b/) && !s.kinds.length) { const w = latestWeight(data); return coachTell(w ? [`Zuletzt ${fmtNum(w.kg)} kg${w.date ? ` (${w.date === today ? "heute" : pcDayShort(w.date)})` : ""}`] : ["Es ist noch kein Gewicht eingetragen. Das geht unter Heute, Körperwerte."], w ? [] : [{ label: "Zu Heute", tab: "heute" }]); }
  if (has(/\bvo2 ?max\b/) && !has(/\bintervall\w*|\bwann\b|\btraining\b/)) return coachTell([body.vo2max ? `Deine VO₂max: ${fmtNum(body.vo2max)}` : "Von Garmin ist noch kein VO₂max-Wert da."], [{ label: "Alle Werte", tab: "performance" }]);
  if (has(/\bftp\b|\bwatt\b|\bschwellenleistung\b/)) { const g = (((data.planState || {}).metrics || {}).targets) || {}, w = (planInputs().settings || {}).ftpW || g.ftpW; return coachTell(w ? [`FTP: ${w} Watt. Das ist, was du etwa eine Stunde lang treten kannst.`, g.z2Watt ? `Locker Rad: etwa ${g.z2Watt} Watt.` : ""] : ["Es ist noch kein FTP-Wert eingetragen."]); }
  if (has(/\bschritte\b/)) { const d = (week.days || []).find(x => x.date === (day || today)); return coachTell(d && d.steps != null ? [`${coachOn(d.date)}: ${fmtNum(d.steps, 0)} Schritte${d.stepGoal ? ` von ${fmtNum(d.stepGoal, 0)}` : ""}`] : ["Für den Tag habe ich keine Schritte."]); }
  if (has(/\bschuhe?\b|\blaufschuh\w*/)) { const l = (((data.planState || {}).shoes) || []).filter(x => !x.retired); return coachTell(l.length ? l.map(x => `${x.name}: ${fmtNum(x.km, 0)} von ${fmtNum(x.retireKm, 0)} km`).concat(has(/\bdrueckt|kaputt|neue\b/) ? ["Drückt ein Schuh oder ist die Sohle durch: nicht weiter damit laufen."] : []) : ["Es ist noch kein Schuh eingetragen."], [{ label: "Schuhe", tab: "performance" }]); }
  if (has(/\bboots?\b|\bdruckstufe\b/)) { const iso = day || today, r = recoveryForDay(dayFor(iso).units); return coachTell([`${coachOn(iso)}: Boots ${r.name}, Stufe ${r.level}, ${r.min}`, "Der Druck soll sich angenehm anfühlen, nie weh tun."]); }
  if (has(/\b(prognose|bestzeit|wie schnell (kann|koennte|waere|bin) ich)\b/)) { const p = (data.performance || {}).racePredictions || {}, l = [["time5KSec", "5 km"], ["time10KSec", "10 km"], ["timeHalfMarathonSec", "Halbmarathon"], ["timeMarathonSec", "Marathon"]].filter(([k]) => p[k]).map(([k, n]) => [n, fmtDuration(p[k])]); return coachTell(l.length ? ["Garmin schätzt:", ...l] : ["Garmin hat gerade keine Prognose."]); }

  // Kilometer und Wochenstand
  const month = PC_MONTHS.findIndex(m => new RegExp(`\\b${m}\\b`).test(s.norm));
  if (month >= 0 && !day && has(/\bwie viele?\b|\bkm\b|\bkilometer\b/)) {
    let y = +today.slice(0, 4), km = 0, days = 0;
    if (month + 1 < +today.slice(5, 7)) y++;
    const first = `${y}-${dpPad(month + 1)}-01`;
    for (let d = first; d.slice(0, 7) === first.slice(0, 7); d = isoAddDays(d, 1)) { const x = dayFor(d); if (x.known) days++; if (d >= today && !x.sick) x.units.forEach(u => { if (u.type === "lauf" && u.status !== "skipped") km += unitKm(u) || 0; }); }
    return coachTell(days ? [`${pcCap(PC_MONTHS[month].replace("ae", "ä"))} ${y}: ${first.slice(0, 7) === today.slice(0, 7) ? "ab heute noch " : ""}${fmtNum(km, 0)} km Laufen geplant`, days < 28 ? "Für den ganzen Monat reicht dein Plan noch nicht." : ""] : ["So weit reicht dein Plan nicht."]);
  }
  if (has(/\b(km|kilometer\w*|gelaufen|gefahren|wie viele? (laufe|fahre|bin ich)|umfang|wochenziel|trainiert|fortschritt|trainingszeit)\b/) && !(day && !s.weekOnly && day >= today) && !(s.kinds.some(k => k.k === "lang") && !/\bwoche\b/.test(s.norm)) && !PC_MORE.test(t) || (has(/\bwie viele?\b/) && /\bdiese\w* woche\b/.test(s.norm) && s.kinds.some(k => ["rad", "lauf"].includes(k.k)))) {
    const h = data.history || {};
    if (/\bmonat\b/.test(s.norm)) { const m = h.monthCompare; return coachTell(m && m.thisMonth ? [`${m.thisMonth.label}: ${fmtNum(m.thisMonth.distanceKm)} km in ${m.thisMonth.sessions} Einheiten`, m.lastMonth ? `Ganzer ${m.lastMonth.label}: ${fmtNum(m.lastMonth.distanceKm)} km` : ""] : ["Für den Monat habe ich noch keine Zahlen."], [{ label: "Verlauf", tab: "verlauf" }]); }
    if (day && !s.weekOnly && day < today) return coachPast(day, data);
    if (/\bletzte\w* woche\b/.test(s.norm)) { const w = (h.weekCompare || {}).lastWeek; return coachTell(w ? [`Letzte Woche: ${fmtNum(w.distanceKm)} km in ${w.sessions} Einheiten`] : ["Für letzte Woche habe ich keine Zahlen."], [{ label: "Verlauf", tab: "verlauf" }]); }
    if (s.weekOnly && day > today) return coachTell([`Woche ab ${fmtDateShort(day)}: ${fmtNum(coachRunKm(day), 0)} km Laufen geplant`, coachMaybeSick(day)]);
    if (week.startDate && week.startDate !== isoMondayOf(today)) return coachTell([`Diese Woche sind ${fmtNum(coachRunKm(isoMondayOf(today)), 0)} km Laufen geplant.`, "Deine echten Kilometer kommen mit dem nächsten Abgleich."], [{ label: "Verlauf", tab: "verlauf" }]);
    return coachTell([`Diese Woche bisher:`, ["Laufen", `${fmtNum(act.runVolumeKm || 0)} von ${fmtNum(weekRunKm(weekDays(week.startDate), tar), 0)} km`], ["Rad", `${fmtNum(act.bikeVolumeKm || 0)} von ${fmtNum(tar.bikeVolumeKm || 0)} km`], ["Zeit", `${fmtMin(act.timeMin || 0)} von ${fmtMin(tar.timeMin || 0)}`]], [{ label: "Verlauf", tab: "verlauf" }]);
  }

  // Wettkaempfe, Pruefung, Termine
  if (has(/\b(pruefung\w*|backyard|tharandt|last light|marathon|wettkampf\w*|rennen|taper\w*|simulation)\b/) || (has(/\bwie lange|wie viele (tage|wochen)|countdown\b/) && has(/\bbis\b/))) {
    const l = coachEventLines(s.norm);
    if (l && has(/\b(schaffe|schaff|trotzdem|klappt)\b/) && !has(/\brunden?\b/) && l.every(x => +(/in (\d+) Wochen/.exec([].concat(x).join(" ")) || [0, 0])[1] >= 8)) l.push("Der Plan baut dich bis dahin Schritt für Schritt auf. Eine Krankheit von ein, zwei Wochen ändert daran nichts.");
    if (l && has(/\brunden?\b/)) { const sim = coachNextUnits(u => /Simulation/.test(u.name), 1)[0]; l.push("Wie viele Runden es werden, kann ich nicht vorhersagen. Am besten zeigt es die Backyard-Simulation im Training.", sim ? `Die nächste: ${pcDay(sim.date)}` : ""); }
    if (l) return coachTell(l);
    return coachTell(["Dazu finde ich keinen Termin im Kalender."], ["Wie lange bis zum Backyard?", { label: "Dienstplan öffnen", tab: "dienstplan" }]);
  }

  if (has(/\burlaub\b/)) return coachTell(["Trag deinen Urlaub im Dienstplan ein, dann kenne ich ihn.", "Das Training bleibt, bis du etwas anderes sagst."], [{ label: "Dienstplan öffnen", tab: "dienstplan" }]);

  // Vergangenes
  if (day && day < today && !s.weekOnly && !has(/\bnachholen\b/)) return coachPast(day, data);

  if (has(/\b(nachholen|verpasst|versaeumt)\b/)) return coachTell(["Nein, Verpasstes nicht nachholen.", "Sonst kommen zwei Belastungen zu dicht zusammen. Einfach nach Plan weitermachen."], ["Was steht heute an?"]);
  if (has(/\b(schlimm|schlecht|passiert|egal|ok|okay)\b/) && has(/\b(wenn|falls)\b/) && (PC_NEG.test(t) || PC_FREE.test(t)) && !open) return coachTell(["Eine einzelne Einheit weglassen macht nichts.", "Wichtig ist, dass die meisten Wochen klappen. Am ehesten halten solltest du langen Lauf und Beintraining."], day && day >= today ? [`${pcCap(pcDateWord(day))} ${pcNo(s.kinds.length ? s.kinds[0].label : "Training")}`] : []);

  // Mehr machen?
  if (PC_MORE.test(t) && !PC_NEG.test(t) && (has(/\b(kann|koennen|soll|darf|sollte|duerfen|koennte|wollen)\b/) || has(/\bplan\b.*\bzu (wenig|leicht|locker|einfach)\b/))) return pcHold(s).answer;
  // "Kann ich den Lauf auf Samstag verschieben?", "Freitag frei?": zeigen, was passieren wuerde
  const planQ = s.question && (PC_MOVE.test(t) || /\b(auf|zum) (den )?@/.test(t) || /\btausch\w*/.test(t) || PC_FREE.test(t) || has(/\b(ausfallen|wegfallen|weglassen|auslassen|absagen|streichen)\b/));
  if (planQ && !has(/\bwas (kann|soll|koennte) ich\b/) && !has(/^(wann|wie|warum|wieso|welche\w*|bleib\w*|gilt|heisst|stimmt|verschiebt|faellt|faellen|wurden?|hast|bekomme|kriege)\b/) && !(has(/^was\b/) && !has(/\bwenn\b/)) && !has(/^(ist|sind|war|habe)\b/)) { const p = coachPreview(s, has(/^muss\b/) ? "Muss nicht. Wenn du willst, sähe es so aus:" : ""); if (p) return p; }

  const wish = PC_KM.exec(t);
  if (wish && day && day >= today && has(/\b(soll|sollte|kann|darf|koennte|duerfen)\b/)) return pcKm(s, parseFloat(wish[1].replace("_", "."))).answer;
  // "Statt laufen auch Rad?": die Laeufe zaehlen fuer den Backyard, das Rad schont
  const instead = /\b(statt|anstatt|anstelle)\b(.*)$/.exec(t), isK = (k) => s.kinds.some(x => x.k === k);
  if (s.question && instead && isK("lauf") && isK("rad") && !dayFor(day || today).sick) return coachTell(pcKinds(instead[2])[0] && pcKinds(instead[2])[0].k === "lauf"
    ? ["Ja, ab und zu geht das: locker, gleiche Dauer. Das schont die Beine.", "Nicht zur Gewohnheit machen: Für den Backyard zählen die Läufe."] : ["Lieber nicht. Das Rad schont Knie und Sehnen, mehr Läufe auf einmal belasten sie.", "Bleib beim Plan."]);
  if (s.question && instead && s.kinds.length > 1 && !dayFor(day || today).sick && !open) { const p = pcSwap(s); if (p) return coachTell(p.unclear.lines, p.unclear.chips); }
  if (has(/\blaufband\b/) && has(/\b(kaputt|defekt|besetzt|voll|belegt)\b/) && !dayFor(day || today).sick && !open) return coachTell(["Dann lauf draußen: gleicher Puls, gleiche Dauer.", "Geht das nicht: locker Rad, gleiche Dauer."]);
  // Soll ich, kann ich, darf ich trainieren?
  const may = has(/\b(soll|sollte|kann|darf|muss|koennte)\b/) || (has(/\b(wuerde|moechte|will)\b/) && has(/\b(geht|ginge|ok|okay|in ordnung|erlaubt)\b/));      // "Ich würde heute gern Rad fahren, geht das?"
  if (may && has(/\b(trainieren|training|sport|laufen|lauf|joggen|rad|radfahren|kraft|gym|studio)\b/)) {
    const iso = day || today;
    if (has(/\b(puls|herzfrequenz|tempo|pace|bpm|schnell)\b/) && has(/\bwie\b|\bwelche[rnsm]?\b/)) return coachUnitQuestion(s, day, kindTest);
    if (dayFor(iso).sick && !open) return coachTell(["Heute noch nicht. Ab morgen geht es ganz locker los."], ["Was steht morgen an?"]);
    if (dayFor(iso).sick) return coachTell([`${coachOn(iso)}: Nein, du bist krank gemeldet.`, "Erst wieder ohne Fieber und ohne Husten aus der Brust."], ["Wann darf ich wieder trainieren?"]);
    if (open && iso > today) return coachTell([`${coachOn(iso)}: Nur, wenn du bis dahin gesund bist. Gerade bist du krank gemeldet.`, `Im Plan steht: ${dayHeadline(dayFor(iso))}.`], ["Wann darf ich wieder trainieren?"]);
    if (has(/\bwie (schnell|lange|viel|weit|oft|locker)\b|\bwelche[rnsm]?\b|\bwarum\b|\bwieso\b|\bwann\b/)) return coachUnitQuestion(s, day, kindTest);
    const d = dayFor(iso), hit = kindTest && d.units.find(u => u.status !== "skipped" && kindTest(u));
    if (kindTest && !hit) { const n = coachNextUnits(kindTest, 1, iso)[0]; return coachTell([`${coachOn(iso)}: ${s.kinds[0].label} steht nicht im Plan, sondern ${dayHeadline(d)}.`, n ? `Als Nächstes: ${pcDay(n.date)}, ${unitTitle(n.unit)}.` : "", "Bleib am besten beim Plan."], n && isoMondayOf(n.date) === isoMondayOf(iso) ? [`${coachKindWord(n.unit)} von ${pcDateWord(n.date)} auf ${pcDateWord(iso)}`] : []); }
    if (iso === today) { const r = coachToday(data); return coachTell([r.title, ...r.reasons], r.chips || []); }
    if (d.isRest || !d.units.some(u => u.status !== "skipped" && !isMorningUnit(u))) return coachTell([`${coachOn(iso)}: Nein, da ist Ruhetag.`, "Pause gehört zum Training."]);
    return coachTell(["Ja, nach Plan:", ...coachDayLines(iso)]);
  }

  // muede, keine Lust, wenig Zeit
  if (has(/\b(muede|kaputt|platt|schlapp|erschoepft|antriebslos|fertig|ausgelaugt|keine lust|kein bock|keinen bock|unmotiviert|demotiviert|motivation)\b/) && !s.kinds.length && !has(/\b(laufband|uhr|handy|geraet|maschine|seil|rolle|rad|fahrrad|rennrad|schuhe?)\b/)) {
    const d = dayFor(today), main = d.units.find(u => pcIsOpen(u) && u.tag === "pflicht"), bonus = d.units.some(u => pcIsOpen(u) && u.tag !== "pflicht" && !isMorningUnit(u));
    if (d.sick) return coachTell([openSickness() ? "Das ist normal, wenn man krank ist. Heute nur ausruhen." : "Das ist nach einer Krankheit normal. Heute noch Pause, ab morgen ganz locker."]);
    return coachTell(main ? [`Heute zählt nur eins: ${unitTitle(main)}${main.plannedDurationMin ? ` (${fmtMin(main.plannedDurationMin)})` : ""}.`, "Fang mit 10 Minuten an, ganz locker. Geht es dann nicht, hör auf. Das ist kein Versagen."] : ["Heute steht nichts Wichtiges mehr an. Ruh dich aus und schlaf früh."], [...(main && bonus ? ["Heute nur das Wichtigste"] : []), "Leichtere Woche"]);
  }
  if (has(/\b(nur|bloss|wenig|kaum|kurz)\b/) && has(/\b(zeit|minuten|min|stunde)\b/)) {
    const d = dayFor(day || today), named = kindTest ? d.units.filter(u => pcIsOpen(u) && kindTest(u)) : [];      // "nur kurz Zeit fuer Beine"
    const main = named.length ? named : d.units.filter(u => pcIsOpen(u) && u.tag === "pflicht" && !isMorningUnit(u)).sort((a, b) => (a.plannedDurationMin || 0) - (b.plannedDurationMin || 0));
    if (d.sick) return coachTell(["Kein Problem: Da ist sowieso Pause."]);
    return coachTell(main.length ? [`Dann mach nur ${unitTitle(main[0])}, auch gekürzt.`, "Kurz und locker ist besser als gar nicht. Den Rest lässt du weg."] : ["Da steht nichts Wichtiges an, du verpasst nichts."], main.length ? [`${pcCap(pcDateWord(d.date))} nur ${coachKindWord(main[0])}`] : []);
  }

  return coachUnitQuestion(s, day, kindTest) || coachPlanQuestion(s, day);
}

/** Fragen zu einer Einheit: warum, Uebungen, Tempo, Dauer, wann */
function coachUnitQuestion(s, day, kindTest) {
  const t = s.t, today = isoToday(), has = (re) => re.test(t);
  const hitOn = day ? { date: day, unit: dayFor(day).units.find(u => u.status !== "skipped" && (!kindTest || kindTest(u)) && (kindTest || !isMorningUnit(u))) } : kindTest ? coachNextUnits(kindTest, 1)[0] : null;
  if (!kindTest && has(/\b(warum|wieso|weshalb)\b/) && has(/\b(pause|ruhetag|frei)\b/)) {
    const d = dayFor(day || today), ill = openSickness();
    if (d.sick) return coachTell([ill ? `Du bist krank gemeldet (seit ${pcDayShort(ill.from)}).` : "Nach der Krankheit ist heute noch Pause.", "Training mit Fieber oder Husten macht es schlimmer und kann aufs Herz gehen."], ["Wann darf ich wieder trainieren?"]);
    return coachTell(d.units.some(u => u.status !== "skipped" && !isMorningUnit(u)) ? ["Da ist keine Pause:", ...coachDayLines(d.date)] : [`${coachOn(d.date)}: Ruhetag.`, "In der Pause werden Muskeln und Sehnen stärker. Sie gehört zum Training."]);
  }
  if (has(/\b(warum|wieso|weshalb|wozu|wofuer|was bringt)\b/)) return hitOn && hitOn.unit && hitOn.unit.why ? coachTell([unitTitle(hitOn.unit), hitOn.unit.why.replace(/^Bringt: /, "").split(/(?<=[.!]) (?=[A-ZÄÖÜ])/).slice(0, 2).map(pcCap).join(" ")]) : coachTell(["Alles im Plan dient einem Ziel: beim Backyard lange locker laufen, ohne dich zu verletzen.", "Viel lockeres Laufen und Rad für die Ausdauer, schwere Beine zum Schutz der Knie, wenig Hartes. Mehr steht unten bei „Warum ist der Plan so?“."]);
  if (openSickness() && !kindTest && has(/\bpause\b/) && has(/\bwie lange\b/) && !has(/\b(satz|saetzen?|zwischen|uebung\w*|runden?|nach de[rm])\b/) && !PC_EXERCISE.test(t)) return coachTell(coachSickLines(""), ["Ich bin wieder gesund"]);
  if (has(/\b(pause\w*|pausen)\b/) && has(/\bsaetzen?\b|\bwie lange\b|\bwie viel\b/)) return coachTell(["Schwere Beine: 2 bis 3 Minuten Pause zwischen den Sätzen.", "Core und Schulter/Arme: 60 bis 90 Sekunden. EMOM: der Rest der Minute."]);
  if (has(/\bletzte\w*\b/) && kindTest && !s.weekOnly) { const x = (((APP_DATA || {}).history || {}).log || []).filter(l => l.date <= today && s.kinds.some(k => (k.k === "rad" ? /rad|bike|zwift/i : ["lauf", "lang"].includes(k.k) ? /lauf|run/i : /kraft|training|gym/i).test(`${l.type || ""} ${l.name || ""}`))).sort((a, b) => b.date.localeCompare(a.date))[0]; if (x) return coachTell([`Zuletzt: ${pcDay(x.date)}, ${x.name}${x.distanceKm ? `, ${fmtNum(x.distanceKm)} km` : ""}, ${fmtMin(x.durationMin)}`], [{ label: "Verlauf", tab: "verlauf" }]); }
  if (kindTest && has(/\bwie (oft|viele)\b/) && !has(/\bsaetze\b/) && !(day && !s.weekOnly)) {
    const l = (weekDays(s.weekOnly ? day : isoMondayOf(today)) || []).flatMap(d => d.units.filter(u => u.status !== "skipped" && kindTest(u)).map(() => WEEKDAYS_SHORT[d.weekday]));
    return coachTell([`${s.weekOnly ? `Woche ab ${fmtDateShort(day)}` : "Diese Woche"}: ${l.length ? `${l.length}-mal (${l.join(", ")})` : "gar nicht"}`]);
  }
  if (kindTest && has(/\b(uebung\w*|gewicht\w*|kilo|kg|saetzen?|wiederholung\w*|was mache ich|was mach ich|was muss ich|wie geht|ablauf)\b/) && hitOn && hitOn.unit && !has(/\bwann\b/)) { const ex = unitExercises(hitOn.unit); return coachTell([...coachUnitLines(hitOn).slice(0, ex.length ? 1 : 2), ...ex.slice(0, 8).map(e => `${e.name}${fmtSets(e) ? `: ${fmtSets(e)}` : ""}`)]); }
  if (has(/\b(tempo|pace|wie schnell|puls|herzfrequenz|bpm|zone 2|zone2)\b/)) { const h = hitOn && hitOn.unit ? hitOn : coachNextUnits(u => u.type === "lauf", 1)[0]; if (h) { const b = unitTimeInfo(h.unit).body.split(" · ").filter(x => /bpm|km\/h|puls|locker|watt| W\b/i.test(x)); return coachTell([`${coachOn(h.date)}: ${unitTitle(h.unit)}`, ...(b.length ? b.slice(0, 2) : [unitTimeInfo(h.unit).body]).map(x => pcCap(x.replace(/ \(der Puls entscheidet[^)]*\)/, ""))), "Der Puls entscheidet, nicht das Tempo.", coachMaybeSick(h.date)]); } }
  if (day && !s.weekOnly && has(/\bwie lange?\b/) && !kindTest) { const l = dayFor(day).units.filter(u => u.status !== "skipped" && u.tag === "pflicht"), sum = l.reduce((a, u) => a + (Number(u.plannedDurationMin) || 0), 0); return coachTell([sum ? `${coachOn(day)}: ${fmtMin(sum)} Training` : `${coachOn(day)}: kein Training`, l.map(u => `${unitTitle(u)} ${fmtMin(u.plannedDurationMin)}`).join(" · ")]); }

  if (s.kinds.some(k => ["beine", "schwer", "ausdauer"].includes(k.k)) && has(/\b(hintereinander|nacheinander|direkt nach|am tag nach|zweimal am tag)\b/)) return coachTell(["Nein, besser nicht.", "Zwischen zwei Beintagen sollten zwei Tage liegen. Und kein Beintag direkt vor dem langen Lauf oder den Intervallen. So steht es auch im Plan."]);

  // eine bestimmte Einheit: an dem Tag oder die naechste
  if (kindTest) {
    if (s.kinds.some(k => ["push", "pull"].includes(k.k))) return coachTell(["Push und Pull gibt es im aktuellen Plan nicht mehr. Dafür kommen EMOM und Schulter/Arme."], ["Wann ist EMOM?", "Wann ist Schulter/Arme?"]);
    if (s.kinds.some(k => k.k === "langrad")) return coachTell(["Ein langes Rad steht nicht im Plan."], ["Wann ist Rad?"]);
    if (day && !s.weekOnly) {
      if (hitOn && hitOn.unit) return coachTell(coachUnitLines(hitOn));
      const n = coachNextUnits(kindTest, 1, day)[0];
      return coachTell([`${coachOn(day)}: ${pcNo(s.kinds[0].label)} im Plan.`, n ? `Als Nächstes: ${pcDay(n.date)}` : ""], [`Was steht ${/^(heute|morgen)$/.test(pcDateWord(day)) ? "" : "am "}${pcDateWord(day)} an?`]);
    }
    const next = coachNextUnits(kindTest, has(/\bwann\b/) ? 2 : 1, s.weekOnly ? day : today);
    return next.length ? coachTell([...coachUnitLines(next[0]), next[1] ? `Danach: ${pcDay(next[1].date)}` : ""]) : coachTell([`${pcCap(s.kinds[0].label)} finde ich in den nächsten Monaten nicht im Plan.`]);
  }
  if (has(/\bruhetage?\b/) && day && !s.weekOnly && !has(/\bnaechste\w*\b|\bwann\b/)) return coachTell(coachDayLines(day));
  if (has(/\bruhetage?\b/)) { for (let i = day ? 0 : 1; i < 21; i++) { const d = dayFor(isoAddDays(day || today, i)); if (d.known && !d.sick && !d.units.some(u => u.status !== "skipped" && !isMorningUnit(u))) return coachTell([`Nächster Ruhetag: ${pcDay(d.date)}, ${inDaysText(d.date)}`]); } return coachTell(["In den nächsten drei Wochen steht kein Ruhetag im Plan."]); }

  return null;
}

/** Fragen nach einem Tag oder einer Woche */
function coachPlanQuestion(s, day) {
  const t = s.t, today = isoToday(), has = (re) => re.test(t);
  if (has(/\b(zeig|zeige|wie sieht|was)\b.*\bwoche\b/) && !day) return coachTell(coachWeekLines(isoMondayOf(today)), [{ label: "Zur Woche", tab: "woche" }]);
  if (s.weekOnly || (/\b(diese|naechste) woche\b/.test(s.norm) && !day)) return coachTell(coachWeekLines(day || isoMondayOf(today)), [{ label: "Zur Woche", tab: "woche" }]);
  if (s.dates.length > 1 && s.dates.length <= 4) return coachTell(s.dates.flatMap(coachDayLines));
  if (s.dates.length > 4 && isoMondayOf(day) === isoMondayOf(s.dates[s.dates.length - 1])) return coachTell(coachWeekLines(isoMondayOf(day)), [{ label: "Zur Woche", tab: "woche" }]);
  if (day) return coachTell(coachDayLines(day), pcDateWord(day) === "morgen" ? ["Wann klingelt der Wecker?"] : []);
  if (has(/\b(steht|naechstes|gerade|jetzt|plan|ansteht|geplant)\b/) && has(/\b(was|steht|plan)\b/)) return coachTell(coachDayLines(today));
  if (has(/\btermine?\b|\bwann (ist|habe|muss|findet)\b/)) { const l = coachEventLines(s.norm); if (l) return coachTell(l); }
  return null;
}

function coachPast(iso, data) {
  const log = ((data.history || {}).log || []).filter(x => x.date === iso), done = dayFor(iso).units.filter(u => u.status === "done").map(unitTitle);
  if (log.length) return coachTell([`${pcDay(iso)}:`, ...log.map(x => `${x.name}${x.distanceKm ? `, ${fmtNum(x.distanceKm)} km` : ""}, ${fmtMin(x.durationMin)}${x.note ? ` (${x.note})` : ""}`)], [{ label: "Verlauf", tab: "verlauf" }]);
  return coachTell([done.length ? `${pcDay(iso)}: ${done.join(", ")}` : `${pcDay(iso)}: Da ist nichts aufgezeichnet.`], [{ label: "Verlauf", tab: "verlauf" }]);
}

/** Was eine Aenderung bewirken wuerde, ohne sie anzubieten: nur als Antwort mit einem Knopf zum Weitermachen */
function coachPreview(s, intro = "") {
  const r = pcStatement({ ...s, question: false });
  if (!r) return null;
  if (r.answer) return r.answer;
  if (r.unclear) return r.unclear;
  const c = r.change;
  return coachTell([intro || (c.warn ? "Geht, passt aber nicht gut:" : "Ja, das geht. So sähe es aus:"), c.title, ...(c.warn ? [c.warn] : c.lines)], [c.say]);
}

/** "Weihnachten" sind drei Tage, 24. bis 26.12. Der Gruss "Frohe Weihnachten" und "nach Weihnachten" sind nicht gemeint. */
function coachFeastDays(text) {
  return text.replace(/(\S+\s+)?\bweihnachten\b/gi, (m, w = "") => (/^(froh|fröh|schön|gesegn|nach|vor|seit|ab)/i.test(w) ? m : /^bis\s/i.test(w) ? `${w}26.12.` : `${w}24.12. bis 26.12.`));
}

/** "Was steht Weihnachten an?", "Muss ich Weihnachten arbeiten?": alle drei Tage zeigen, nicht heute */
function coachFeastAnswer(s, raw) {
  if (/^(froh|froeh|schoen|gesegn)\w* (weihnacht|fest|feiertag)/.test(s.norm)) return coachTell(["Danke, dir auch frohe Weihnachten!"]);
  if (/^(frohes neues|gesundes neues|guten rutsch)\b/.test(s.norm)) return coachTell(["Danke, dir auch!"]);
  if (!s.question || s.dates.length) return null;
  if (/\bnach weihnachten\b/.test(s.norm)) return coachAnswer(pcRead(raw.replace(/\bnach weihnachten\b/i, "am 27.12.")));
  const days = pcRead(coachFeastDays(raw.replace(/\b(den )?weihnachtstagen?\b/gi, "Weihnachten"))).dates, until = planInputs().rosterUntil;
  if (days.length !== 3) return null;
  if (/\b(arbeit\w*|schicht\w*|dienst\w*)\b/.test(s.t) || /\b(habe?|bekomme|kriege) ich\b.*\bfrei\b/.test(s.t))
    return coachTell(days.map(d => { const l = coachWorkItems(d).filter(x => x.kind !== "termin"); return [pcDayShort(d), l.length ? l.map(coachItemText).join(", ") : until && d > until ? "Dienstplan noch nicht da" : "frei"]; }));
  return /\bwas (steht|mache?|ist|habe?|muss|kommt|liegt)\b|\bplan\b|\b(training|trainieren?|sport)\b/.test(s.t) && !PC_FREE.test(s.t) ? coachTell(days.flatMap(coachDayLines)) : null;
}

/** Eingabe -> { kind: "antwort"|"aenderung"|"unklar", lines, chips, change }. Speichert nichts. */
function coachReply(raw) {
  let s = pcRead(raw);
  if (!s.question) s = pcRead(coachFeastDays(raw));
  const again = s.question && !s.maybe && pcWellAgain(s);      // "Bin wieder fit, was steht morgen an?"
  if (again && again.change) return { kind: "aenderung", change: again.change };
  if (!s.question && !s.maybe) {
    const r = pcStatement(s);
    if (r && r.change && isSickToday() && / auf heute$/.test(r.change.say)) return { kind: "antwort", ...coachTell(["Heute noch nicht. Ab morgen geht es ganz locker los."], ["Was steht morgen an?"]) };      // gerade gesund gemeldet: heute zeigt der Plan noch Pause, die Einheit waere weg
    if (r && r.change) return { kind: "aenderung", change: r.change };
    if (r && r.answer) return { kind: "antwort", ...r.answer };
    if (r && r.unclear) return { kind: "unklar", ...r.unclear };
  } else if (s.maybe && !s.question && !/\b(regnet|schneit|regen|schnee)\b/.test(s.t)) {
    const p = coachPreview(s, "Klingt noch nicht sicher, ich ändere nichts. So sähe es aus:");
    if (p) return { kind: "antwort", ...p };
  }
  const a = coachFeastAnswer(s, raw) || coachAnswer(s);
  if (a) return { kind: "antwort", ...a };
  const d = s.dates.find(x => x >= isoToday()), w = d ? pcCap(pcDateWord(d)) : "Freitag";
  return { kind: "unklar", ...coachTell(["Das habe ich nicht sicher verstanden. Ich habe nichts geändert.", "Meinst du so etwas?"], [d ? `Was steht ${/^(heute|morgen)$/.test(pcDateWord(d)) ? "" : "am "}${pcDateWord(d)} an?` : "Was steht morgen an?", `${w} kein Training`, `Lauf auf ${d ? pcDateWord(d) : "Samstag"}`]) };
}

/* ---------- Gespraech ---------- */

let COACH_LOG = [];                  // neueste zuerst; bleibt beim Neuzeichnen und beim Tabwechsel, nicht nach dem Neuladen
let COACH_ID = 0;

function coachAsk(text) {
  const q = String(text || "").trim().slice(0, 300);
  if (!q || !APP_DATA) return;
  const wait = COACH_LOG.find(e => e.state === "offen"), short = pcNorm(q).replace(/[.,?]/g, "").trim();
  if (wait && /^(ja|jo|jep|jawohl)( bitte| gern| gerne| aendern| mach das| genau)?$/.test(short)) return coachDecide(wait.id, true);       // auch gesprochen
  if (wait && /^(nein|noe|nee|abbrechen|lieber nicht|doch nicht)( danke| bitte)?$/.test(short)) return coachDecide(wait.id, false);
  COACH_LOG.forEach(e => { if (e.state === "offen") e.state = "nein"; });      // nur eine offene Rueckfrage auf einmal
  let r;
  try { r = coachReply(q); } catch (err) { console.error("Coach:", err); r = { kind: "unklar", ...coachTell(["Da ist etwas schiefgegangen. Ich habe nichts geändert."], ["Was steht morgen an?"]) }; }
  if (r.kind === "aenderung" && !canEdit()) r = { kind: "antwort", ...coachTell(["Ändern kann das nur Willi."]) };
  COACH_LOG = [{ id: ++COACH_ID, q, ...r, state: r.kind === "aenderung" ? "offen" : "" }, ...COACH_LOG].slice(0, 20);
  renderTab("coach");
  const el = document.querySelector("#coach-log .cq");
  if (el) { const b = el.getBoundingClientRect(); if (b.bottom > innerHeight - 90 || b.top < 60) el.scrollIntoView({ block: "center", behavior: "smooth" }); }
}

function coachDecide(id, yes) {
  const e = COACH_LOG.find(x => x.id === id);
  if (!e || e.state !== "offen") return;
  if (!yes) { e.state = "nein"; renderTab("coach"); return; }
  const before = fxClone(storeStrip(loadOverrides()));
  e.state = "ja";
  let ok = false;
  try { ok = e.change.run(); } catch (err) { console.error("Coach:", err); }
  if (ok) e.undo = { before, after: fxClone(storeStrip(loadOverrides())) }; else e.state = "fehler";
  renderTab("coach");
}
function coachUndo(id) {
  const e = COACH_LOG.find(x => x.id === id);
  if (!e || !e.undo) return;
  const u = e.undo;
  e.undo = null;
  e.state = "zurueck";
  undoChange(u.before, u.after, { plan: !!e.change.plan });
  renderTab("coach");
}

/** Dieselbe Rueckfrage als Fenster (Knoepfe in der Status-Karte) */
async function coachConfirm(change) {
  if (await confirmSheet({ title: change.title, text: coachText([...change.lines, change.warn].filter(Boolean).join(" ")), ok: "Ja, ändern", cancel: "Nein" })) change.run();
}

/* ---------- Anzeige ---------- */

/** Datum am Satzende: "05.01.." wird "05.01." */
const coachText = (t) => String(t).replace(/(\d)\.\.(?!\.)/g, "$1.");
const coachLineHtml = (l, i) => (Array.isArray(l) ? `<div class="cq-row"><b>${escapeHtml(l[0])}</b><span>${escapeHtml(l[1])}</span></div>` : `<p class="${i === 0 ? "is-first" : ""}">${escapeHtml(coachText(l))}</p>`);
const coachChipsHtml = (chips) => (chips && chips.length ? `<div class="cq-chips">${chips.map(c => (typeof c === "string" ? `<button type="button" class="cq-chip" data-coach-say="${escapeHtml(c)}">${escapeHtml(c)}</button>` : `<button type="button" class="cq-chip is-link" data-tab="${escapeHtml(c.tab)}">${escapeHtml(c.label)}${icon("chevron", 14)}</button>`)).join("")}</div>` : "");

function coachEntryHtml(e) {
  const c = e.change, body = !c ? `<div class="cq-a">${e.lines.map(coachLineHtml).join("")}</div>${coachChipsHtml(e.chips)}` : `
    <div class="cq-change is-${e.state}">
      <div class="cq-label">${{ offen: "Verstanden, richtig so?", ja: "Geändert", nein: "Nicht geändert", zurueck: "Rückgängig gemacht", fehler: "Nichts geändert, vielleicht ist es schon eingetragen" }[e.state]}</div>
      <div class="cq-title">${escapeHtml(c.title)}</div>
      ${e.state === "nein" || e.state === "zurueck" ? "" : `<ul class="cq-list">${c.lines.map(l => `<li>${escapeHtml(coachText(l))}</li>`).join("")}</ul>${c.warn ? `<p class="cq-warn">${icon("warn", 18)}<span>${escapeHtml(c.warn)}</span></p>` : ""}`}
      ${e.state === "offen" ? `<div class="cq-btns"><button type="button" class="btn-big is-primary" data-coach-yes="${e.id}">Ja, ändern</button><button type="button" class="btn-big" data-coach-no="${e.id}">Nein</button></div>${c.alts && c.alts.length ? `<div class="cq-alt">${escapeHtml(c.altText || "Oder so:")}</div>${coachChipsHtml(c.alts)}` : ""}` : ""}
      ${e.undo ? `<button type="button" class="btn-act" data-coach-undo="${e.id}">${icon("undo", 18)}Rückgängig</button>` : ""}
    </div>`;
  return `<article class="cq" data-anchor="cq-${e.id}"><div class="cq-q">${escapeHtml(e.q)}</div>${body}</article>`;
}

/** Sechs Fragen, passend zur Lage */
function coachQuickQuestions() {
  const today = isoToday(), exam = seasonMilestones().find(m => /Prüfung/i.test(m.label) && m.date >= today), end = exam ? "Wie lange bis zur Prüfung?" : "Wie lange bis zum Backyard?";
  const run = dayFor(today).units.find(u => u.type === "lauf" && pcIsOpen(u));
  if (openSickness()) return ["Wann darf ich wieder trainieren?", "Wann muss ich arbeiten?", "Wann muss ich los?", "Wie war mein Schlaf?", "Was steht morgen an?", end];
  return ["Was steht morgen an?", "Wann muss ich los?", "Wann muss ich arbeiten?", run ? "Was esse ich vor dem Lauf?" : "Wann klingelt der Wecker?", "Nächster langer Lauf", nowMin() < 14 * 60 ? "Wie war mein Schlaf?" : end];
}

function coachTodayHtml(data) {
  const r = coachToday(data);
  return `
    <section class="card coach-now is-${r.tone}" id="coach-now">
      <div class="coach-now-head"><span class="coach-now-ic">${icon(r.icon, 24)}</span><div><div class="card-note">Empfehlung für heute</div><h2 class="coach-now-title">${escapeHtml(r.title)}</h2></div></div>
      <ul class="cq-list">${r.reasons.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      ${r.steps ? `<div class="coach-steps"><div class="field-label">So geht es danach weiter</div>${r.steps.map(([a, b]) => `<div class="cq-row"><b>${escapeHtml(a)}</b><span>${escapeHtml(b)}</span></div>`).join("")}</div>` : ""}
      ${coachChipsHtml(r.chips)}
    </section>`;
}

function coachAskHtml() {
  const mic = window.SpeechRecognition || window.webkitSpeechRecognition, fresh = COACH_LOG.slice(0, 3), old = COACH_LOG.slice(3);
  return `
    <section class="card" id="coach-ask">
      <div class="card-head"><span class="card-title">Fragen oder ändern</span></div>
      <div class="coach-quick">${coachQuickQuestions().map(q => `<button type="button" class="cq-chip" data-coach-say="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join("")}</div>
      <form class="coach-form" id="coach-form" autocomplete="off">
        <input type="text" id="coach-input" class="text-input" enterkeyhint="send" autocapitalize="sentences" maxlength="300" aria-label="Frage oder Änderung" placeholder="z. B. Freitag kein Training">
        ${mic ? `<button type="button" class="btn-big coach-mic" id="coach-mic" aria-label="Sprechen">${icon("mic", 22)}</button>` : ""}
        <button type="submit" class="btn-big is-primary coach-send" aria-label="Senden">${icon("chevron", 22)}</button>
      </form>
      <div id="coach-log" class="coach-log" aria-live="polite">${fresh.length ? fresh.map(coachEntryHtml).join("") : '<p class="card-note">Ich frage immer nach, bevor ich etwas ändere.</p>'}</div>
      ${old.length ? `<details class="coach-old" data-dkey="coach-alt"><summary>Ältere anzeigen (${old.length})</summary><div class="coach-log">${old.map(coachEntryHtml).join("")}</div></details>` : ""}
    </section>`;
}

/* ---------- Status: krank, Schmerzen, leichtere Woche, Trainingswerte ---------- */

function coachStatusHtml(data = APP_DATA) {
  const open = openSickness(), last = planInputs().sick || {}, today = isoToday(), monday = isoMondayOf(today), light = getDeloadOverride(monday), isLight = !!(light && light.active), edit = canEdit();
  const row = (ic, title, text, btn) => `<div class="st-row"><span class="st-ic">${icon(ic, 20)}</span><span class="st-text"><b>${escapeHtml(title)}</b>${text ? `<small>${escapeHtml(text)}</small>` : ""}</span>${edit ? btn : ""}</div>`;
  const health = open ? row("sick", "Krank gemeldet", `seit ${pcDayShort(open.from)}, Tag ${daysBetweenIso(open.from, today) + 1}`, '<button type="button" class="btn-act" data-act="healthy">Wieder gesund</button>')
    : row("heart", "Gesund", last.to && daysBetweenIso(last.to, today) <= 14 ? `seit ${fmtDateShort(last.to)}, es geht schrittweise hoch` : "", '<button type="button" class="btn-act" data-act="sick">Ich bin krank</button>');
  const week = open ? "" : isLight ? row("minus", "Leichtere Woche", "Optionales fällt aus", '<button type="button" class="btn-act" data-coach-week="normal">Wieder normal</button>')
    : row("calendar", "Normale Woche", "", '<button type="button" class="btn-act" data-coach-week="light">Beine schwer</button>');
  return `
    <section class="card" id="coach-status">
      <div class="card-head"><span class="card-title">Dein Stand</span></div>
      ${health}
      ${injuryRowHtml()}
      ${week}
      ${coachTargetsHtml(data)}
      ${edit && !open && !coachWeekFixed(monday) ? `
      <details class="st-more" data-dkey="coach-tempo"><summary>Aufbau schneller oder langsamer</summary>
        <p class="card-note">Verschiebt den Aufbau um eine Woche. Normal steigert sich der Plan von selbst.</p>
        <div class="cq-btns"><button type="button" class="btn-act" data-coach-shift="-1">Eine Woche zurück</button><button type="button" class="btn-act" data-coach-shift="1">Eine Woche weiter</button></div>
      </details>` : ""}
    </section>`;
}

/** Zielwerte, die der Planer aus den Garmin-Werten ableitet, ohne Fachwoerter */
function coachTargetsHtml(data) {
  const g = (((data && data.planState) || {}).metrics || {}).targets;
  if (!g) return "";
  const rows = [g.z2Watt ? ["Rad locker", `etwa ${g.z2Watt} Watt`] : null, g.thrLo ? ["Rad zügig", `${g.thrLo}–${g.thrHi} Watt${g.thrHr ? `, Puls ${g.thrHr[0]}–${g.thrHr[1]}` : ""}`] : null,
    g.ftpW ? ["FTP", `${g.ftpW} Watt (hältst du etwa 1 Stunde)`] : null, g.pace5kSec ? ["5 km schnell", `${fmtPace(g.pace5kSec)} min pro km`] : null].filter(Boolean);
  return `<details class="st-more" data-dkey="coach-werte"><summary>Deine Trainingswerte</summary>${rows.map(([a, b]) => `<div class="cq-row is-wide"><b>${escapeHtml(a)}</b><span>${escapeHtml(b)}</span></div>`).join("")}
    ${g.ftpStale ? '<p class="card-note">Dein FTP-Wert ist alt. Neu messen: 20 Minuten so stark wie möglich Rad fahren, Durchschnitt mal 0,95.</p>' : ""}</details>`;
}

/** Knoepfe laufen ueber die Klick-Regel unten; bleibt fuer Aufrufer, die binden wollen. */
function bindCoachStatus() {}

/* Wenn etwas nicht klappt: passend zum Hybrid-Plan (Laeufe, Rad, zwei Beintage, Schulter/Arme, EMOM) */
const COACH_FALLBACKS = [
  ["Wenig Zeit", "Nur die Pflicht-Einheit machen. Optionales weglassen, ohne schlechtes Gewissen."],
  ["Beine tot am Beintag", "1 Satz weniger pro Übung und etwas leichter. Zwei Wiederholungen im Tank lassen."],
  ["Laufen geht nicht", "45 bis 60 Minuten locker Rad statt Lauf. Den langen Lauf lieber verschieben als ersetzen."],
  ["Einheit verpasst", "Nicht nachholen und nicht doppeln. Morgen einfach mit dem Plan weiter."],
  ["Schlecht geschlafen", "Locker geht immer. Hartes eine Stufe ruhiger, dafür sauber."],
];

function renderCoach(data) {
  // ueber die Meldung unten zurueckgenommen? Dann steht es auch hier so
  COACH_LOG.forEach(e => { if (e.undo && fxDeepEqual(e.undo.before, storeStrip(loadOverrides()))) { e.undo = null; e.state = "zurueck"; } });
  document.getElementById("tab-coach").innerHTML = `
    ${widgetCols("coach", "coach-cols", [["today", "Empfehlung für heute", coachTodayHtml(data)], ["ask", "Fragen oder ändern", coachAskHtml()]], [
      ["hint", "Vorschlag aus deinen Daten", planHintCardHtml(data)],
      ["status", "Dein Stand", coachStatusHtml(data)],
      ["fallback", "Wenn etwas nicht klappt", `<details class="card fold-card" data-dkey="coach-fallback"><summary class="card-head"><span class="card-title">Wenn etwas nicht klappt</span>${icon("down", 18)}</summary>
          <div class="rule-list">${COACH_FALLBACKS.map(([a, b]) => `<div class="rule-row"><b>${escapeHtml(a)}</b><p>${escapeHtml(b)}</p></div>`).join("")}</div></details>`],
      ["rules", "Warum ist der Plan so?", planRulesCardHtml()],
    ])}`;
  attachSpeechButton(document.getElementById("coach-mic"), coachAsk);
}

document.addEventListener("submit", (e) => {
  if (!e.target || e.target.id !== "coach-form") return;
  e.preventDefault();
  const input = document.getElementById("coach-input"), text = input.value.trim();
  if (!text) { input.focus(); return; }
  input.value = "";
  fieldsDone(input);
  input.blur();                                                       // Tastatur weg, sonst ist die Antwort verdeckt
  coachAsk(text);
});

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-coach-say], [data-coach-do], [data-coach-yes], [data-coach-no], [data-coach-undo], [data-coach-week], [data-coach-shift]");
  if (!b) return;
  const d = b.dataset;
  if (d.coachSay) coachAsk(d.coachSay);
  else if (d.coachYes) coachDecide(Number(d.coachYes), true);
  else if (d.coachNo) coachDecide(Number(d.coachNo), false);
  else if (d.coachUndo) coachUndo(Number(d.coachUndo));
  else if (!canEdit()) return;
  else if (d.coachDo) { const r = coachReply(d.coachDo); if (r.change) coachConfirm(r.change); else coachAsk(d.coachDo); }      // Knopf ausserhalb des Coach-Tabs: gleich als Fenster fragen
  else if (d.coachWeek) coachConfirm(d.coachWeek === "light" ? pcLightChange() : pcLightEndChange());
  else if (d.coachShift) coachConfirm(coachShiftChange(Number(d.coachShift)));
});

/** Aufbau um eine Woche verschieben (nur in Wochen, die nicht fest vereinbart sind) */
function coachShiftChange(delta) {
  const title = delta > 0 ? "Aufbau eine Woche weiter" : "Aufbau eine Woche zurück";
  return { title, lines: [delta > 0 ? "Die nächsten Wochen werden etwas mehr." : "Die nächsten Wochen werden etwas weniger.", "Fest vereinbarte Wochen bleiben gleich."],
    run: () => applyPlanChange(title, plan => { plan.progression = { offsetWeeks: ((plan.progression || {}).offsetWeeks || 0) + delta }; }) };
}

/* ---------- Spracheingabe ---------- */

/**
 * Verbindet einen Mikrofon-Button per Web Speech API mit einer Callback-Funktion,
 * die den erkannten Text bekommt. Rein lokal im Browser, keine Daten verlassen das Geraet
 * ausser an die Spracherkennung des Browsers/Betriebssystems selbst.
 */
function attachSpeechButton(micBtn, onTranscript) {
  if (!micBtn) return;
  const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionImpl) {
    micBtn.disabled = true;
    micBtn.title = "Spracheingabe wird von diesem Browser nicht unterstützt";
    return;
  }
  const recognition = new SpeechRecognitionImpl();
  recognition.lang = "de-DE";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  micBtn.addEventListener("click", () => {
    micBtn.classList.add("is-listening");
    try { recognition.start(); } catch { /* schon aktiv */ }
  });
  recognition.addEventListener("result", (e) => onTranscript(e.results[0][0].transcript));
  recognition.addEventListener("end", () => micBtn.classList.remove("is-listening"));
  recognition.addEventListener("error", (e) => {
    micBtn.classList.remove("is-listening");
    if (e.error === "not-allowed") toast({ kind: "warn", title: "Mikrofon ist gesperrt", text: "Erlaube es in den Browser-Einstellungen oder tippe die Frage." });
  });
}
