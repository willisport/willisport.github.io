/* ---------------------------------------------------------------------------
   Trainings-Modus: fuehrt Schritt fuer Schritt durch eine Einheit (Vollbild).

   Aufbau:  1. Texte der Uebungsliste lesen (parseReps, parseRest) und daraus den Ablauf bauen (buildSteps, reine Funktion)
            2. Zustand (localStorage willi_workout_v1), Uhr aus Zeitstempeln, Schritt vor/zurueck/auslassen
            3. Ton, Bildschirm anlassen, Zurueck-Taste
            4. Bildschirme: Start, Uebung, Pause, Minuten-Takt, Ende
   Nach aussen: window.Workout = { canStart, partLabel, open, resumeCardHtml, isOpen, buildSteps }
   Knoepfe mit data-workout="<Datum>|<Status-Schluessel>" starten die Einheit.
   --------------------------------------------------------------------------- */
(function () {
  "use strict";

  const KEY = "willi_workout_v1", SOUND_KEY = "willi_workout_ton", MAX_AGE = 6 * 3600 * 1000;
  const FIRST_READY = 10, READY = 8, SWITCH = 5;                       // Sekunden: erste Uebung, naechste Uebung ohne Pause, Seitenwechsel

  /* ==================================================================== 1. Ablauf bauen (rein, ohne Seite testbar) */

  const NUM = "(\\d+(?:[.,]\\d+)?)", RANGE = `${NUM}(?:\\s*[–-]\\s*${NUM})?`;
  const TIME_RE = new RegExp(`^(ca\\.?\\s*)?${RANGE}\\s*(s|sek|sekunden|min|minuten)\\.?$`, "i");
  const REPS_RE = new RegExp(`^${RANGE}(?:\\s*(Sprünge|Wdh\\.?|Wiederholungen))?$`, "i");
  const num = (t) => parseFloat(String(t).replace(",", "."));

  function parseTime(text) {
    const m = TIME_RE.exec(String(text || "").trim());
    if (!m) return null;
    const f = /^m/i.test(m[4]) ? 60 : 1, lo = Math.round(num(m[2]) * f), hi = m[3] ? Math.round(num(m[3]) * f) : lo;
    return lo > 0 && hi >= lo ? { lo, hi, approx: !!m[1] } : null;
  }

  /** "45 s + 30 s pro Seite" -> {type:"time", parts:[{lo,hi},…], perSide} · "8–10" -> {type:"reps", lo, hi} · Unbekanntes -> {type:"text"} */
  function parseReps(raw) {
    const text = String(raw ?? "").trim();
    const both = /^(\d+)\s*\((\d+)\s*(?:pro|je) Seite\)$/i.exec(text);
    if (both) return { type: "reps", lo: +both[1], hi: +both[1], unit: "", note: `${both[2]} pro Seite`, text };
    const perSide = /\s*(pro|je) Seite$/i.test(text), perMin = /\s*pro Minute$/i.test(text);
    const core = text.replace(/\s*(pro|je) (Seite|Minute)$/i, "").trim();
    const parts = core.split(/\s*\+\s*/).map(parseTime);
    if (parts.length && parts.every(Boolean) && !perMin) return { type: "time", parts, perSide, text };
    const m = REPS_RE.exec(core);
    if (m && num(m[1]) > 0) {
      const lo = num(m[1]), hi = m[2] ? num(m[2]) : lo;
      if (hi >= lo) return { type: "reps", lo, hi, unit: /^Spr/i.test(m[3] || "") ? "Sprünge" : "", note: perSide ? "pro Seite" : "", perMin, text };
    }
    return { type: "text", text: text || "nach Gefühl" };
  }

  /** "90 s, dann nächste Runde" -> {type:"time", lo:90, hi:90, round:true} · "-" -> none · "direkt weiter" -> direct · Unbekanntes -> text */
  function parseRest(raw) {
    const text = String(raw ?? "").trim();
    if (!text || /^[-–—]$/.test(text)) return { type: "none" };
    if (/^direkt weiter$/i.test(text)) return { type: "direct" };
    if (/^Rest der Minute$/i.test(text)) return { type: "minute" };
    const round = /(nach der Runde|nächste Runde)$/i.test(text);
    const core = text.replace(/,?\s*(Pause\s+)?(nach der Runde|dann nächste Runde)$/i, "").replace(/\s*Pause$/i, "");
    const t = parseTime(core);
    return t ? { type: "time", lo: t.lo, hi: t.hi, round, text } : { type: "text", text, round };
  }

  /** Langer Name -> kurzer Name und Hinweis: "Bauchroller (kniend, …)" -> {short:"Bauchroller", cue:"kniend, …"} */
  function splitName(name) {
    let short = String(name || "").replace(/\s*\(Gewicht eintragen\)/i, "").trim(), cue = [];
    short = short.replace(/^[\wäöüÄÖÜ-]*Zirkel:\s*/i, "");
    const p = /^([^(]+?)\s*\(([^)]*)\)\s*(?:[–-]\s*)?(.*)$/.exec(short);
    if (p) { short = p[1]; cue = [p[2], p[3]]; }
    const c = /^([^,]+),\s+(.+)$/.exec(short);
    if (c) { short = c[1]; cue.unshift(c[2]); }
    return { short: short.trim(), cue: cue.filter(Boolean).join(" · ") };
  }

  const BODY_RE = /Klimmz|Liegest|Dips|Plank|Stütz|Dead Bug|Hollow|Leg Raises|Beinheben|Bauchroller|Sprung|Sprünge|jump|Seil|Einbeinstand|Hüftrotation|Rückenstrecker|Schienbeinheber/i;
  const LEG_MACHINE_RE = /Beinstrecker|Beinbeuger|Beinpresse|Adduktor|Abduktor/i;

  /** Teile der Liste erkennen: Minuten-Takt (emom), Zirkel (circuit) oder Satz fuer Satz (sets) */
  function groupList(unit, list) {
    const out = [], isCore = /^Core\b/i.test((unit && unit.name) || "");
    let i = 0;
    if (list[0] && list[0].rope) { out.push({ kind: "sets", items: [list[0]], rounds: list[0].sets }); i = 1; }
    while (i < list.length) {
      const e = list[i];
      let j = i;
      if (e.rest.type === "minute") {
        while (j + 1 < list.length && list[j + 1].rest.type === "minute" && list[j + 1].sets === e.sets) j++;
        out.push({ kind: "emom", items: list.slice(i, j + 1), rounds: e.sets });
      } else if (isCore && list.length - i > 1) {
        j = list.length - 1;
        out.push({ kind: "circuit", items: list.slice(i), rounds: Math.max(...list.slice(i).map(x => x.sets)) });
      } else {
        if (e.rest.type === "direct") while (list[j].rest.type === "direct" && j + 1 < list.length && list[j + 1].sets === e.sets) j++;
        else {
          const k = list.findIndex((x, n) => n >= i && x.rest.round);
          if (k > i && list.slice(i, k + 1).every(x => x.sets === e.sets && x.rest.type !== "direct")) j = k;
        }
        out.push({ kind: j > i ? "circuit" : "sets", items: list.slice(i, j + 1), rounds: e.sets });
      }
      i = j + 1;
    }
    return out;
  }

  /** Ablauf aus der Uebungsliste.
      -> { ex:[{name, short, cue, sets, target, kg, weighted}], groups:[{kind, rounds, ex:[Nr]}], steps:[…], total }
      Schritte: ready {s} · work {sid, ex, set, sets, target, side?, part?} · switch {s} · rest {s | text, sid} · emom {exs, set, sets, s:60}
      sid = ein zaehlbarer Satz (links + rechts = ein Satz). Die Pause gehoert zum Satz davor; nach dem allerletzten Satz entfaellt sie beim Abspielen. */
  function buildSteps(unit, exercises, opts = {}) {
    const items = (exercises || []).filter(e => e && e.name).map(e => ({ ...e }));
    const rope = /^Vorher Seil (\d+)\s*[×x]\s*(\d+) ·/.exec(String((unit && unit.detail) || ""));
    if (rope && !opts.part && items.length && !/Seil/i.test(items[0].name)) items.unshift({ name: "Seilspringen zum Aufwärmen", sets: +rope[1], reps: `${rope[2]} Sprünge`, rest: "30 s", rope: true });
    const strength = unit && unit.type === "kraft";
    const ex = items.map(e => {
      const target = parseReps(e.reps), { short, cue } = splitName(e.name);
      const kg = Number(e.weightKg) > 0 ? Number(e.weightKg) : null;
      return { name: e.name, short, cue, sets: Math.max(1, Math.round(Number(e.sets)) || 1), target, rest: parseRest(e.rest), rope: !!e.rope, kg,
        weighted: target.type === "reps" && (!!kg || (strength && !target.unit && !BODY_RE.test(e.name))) };
    });
    const steps = [], groups = [];
    let sidNo = 0;
    const timed = (s) => s && (s.t === "rest" ? s.s > 0 : s.t === "ready" || s.t === "switch");
    const ready = (sid, exNo) => { if (!timed(steps[steps.length - 1])) steps.push({ t: "ready", s: steps.length ? READY : FIRST_READY, ex: exNo, sid }); };
    const pushRest = (e, exNo, sid) => {
      if (e.rest.type === "time") steps.push({ t: "rest", s: e.rest.lo, max: e.rest.hi > e.rest.lo ? e.rest.hi : undefined, ex: exNo, sid });
      else if (e.rest.type === "text" || e.rest.type === "minute") steps.push({ t: "rest", s: 0, text: e.rest.text || "Rest der Minute", ex: exNo, sid });
    };
    const pushSet = (e, exNo, meta) => {
      const sid = ++sidNo, base = { t: "work", sid, ex: exNo, ...meta };
      if (e.target.type !== "time") { steps.push(base); }
      else {
        const sides = e.target.perSide ? ["links", "rechts"] : [null], parts = e.target.parts;
        ready(sid, exNo);
        sides.forEach((side, si) => {
          if (si) steps.push({ t: "switch", s: SWITCH, ex: exNo, sid });
          parts.forEach((p, pi) => steps.push({ ...base, lo: p.lo, hi: p.hi, ...(side ? { side } : {}), ...(parts.length > 1 ? { part: pi + 1, parts: parts.length } : {}) }));
        });
      }
      pushRest(e, exNo, sid);
    };
    groupList(unit, ex).forEach((g, gi) => {
      const nos = g.items.map(e => ex.indexOf(e));
      groups.push({ kind: g.kind, rounds: g.rounds, ex: nos });
      if (g.kind === "emom") {
        ready(sidNo + 1, nos[0]);
        for (let m = 1; m <= g.rounds; m++) steps.push({ t: "emom", sid: ++sidNo, ex: nos[0], exs: nos, set: m, sets: g.rounds, s: 60, g: gi });
      } else if (g.kind === "circuit") {
        for (let r = 1; r <= g.rounds; r++) {
          const now = g.items.filter(e => r <= e.sets);
          now.forEach((e, n) => pushSet(e, ex.indexOf(e), { set: r, sets: g.rounds, round: true, pos: n + 1, of: now.length, g: gi }));
        }
      } else for (let r = 1; r <= g.rounds; r++) pushSet(g.items[0], nos[0], { set: r, sets: g.rounds, g: gi });
    });
    return { ex, groups, steps, total: sidNo };
  }

  /** Geschaetzte Dauer in Minuten (Wiederholungssatz ca. 40 s) */
  function estimateMin(plan) {
    const sec = plan.steps.reduce((m, s, i) => m + (s.t === "work" ? s.lo || 40 : i === plan.steps.length - 1 && s.t === "rest" ? 0 : s.s || 0), 0);
    return Math.max(1, Math.round(sec / 60));
  }

  /* ---------- Welche Einheiten gehen? ---------- */

  const isRun = (u) => u.type === "lauf";
  const PART_RE = /^(Wandsitzen|Wadenheben|Rückwärtsgehen)/i;

  /** Lauf mit Anhang ("+ Wandsitzen/Waden"): nur der Teil nach dem Lauf */
  function partOf(u, list) {
    const run = list.findIndex(e => /^Laufen/i.test(e.name));
    return run < 0 ? [] : list.slice(run + 1).filter(e => PART_RE.test(e.name));
  }
  function partLabel(u) {
    if (!u || !isRun(u) || !canEdit()) return "";
    const names = partOf(u, unitExercises(u)).map(e => (/^Waden/i.test(e.name) ? "Waden" : /^Rück/i.test(e.name) ? "Rückwärtsgehen" : "Wandsitzen"));
    return [...new Set(names)].join(" + ");
  }
  /** Mit Uebungsliste und kein reiner Lauf / keine reine Radfahrt (die macht die Uhr). Laeufe mit Anhang: siehe partLabel. */
  function canStart(u) {
    if (!u || isRun(u) || !canEdit()) return false;
    const list = unitExercises(u);
    return list.length > 0 && !list.some(e => /^(Laufen|Radfahren)\b/i.test(e.name));
  }

  /* ==================================================================== 2. Zustand und Uhr */

  let S = null;                 // laufendes Training (wird gespeichert)
  let UI = null;                // {root, timer, raf, screen:"start"|"run", …} solange die Ansicht offen ist
  const now = () => Date.now();
  const cur = () => S.steps[S.i];
  const isTimedWork = (s) => s.t === "work" && s.lo > 0;
  const hasClock = (s) => (isTimedWork(s) || s.s > 0 || S.soon) && !S.wait;

  function save() { S.touched = now(); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* voller Speicher: laeuft ohne Sicherung weiter */ } }
  function drop() { S = null; try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
  /** Gespeichertes Training, hoechstens 6 Stunden alt (auch von gestern: wer um 23:40 Uhr anfaengt, verliert um Mitternacht nichts) */
  function stored() {
    try {
      const x = JSON.parse(localStorage.getItem(KEY) || "null");
      if (x && x.v === 1 && x.date <= isoToday() && now() - x.touched < MAX_AGE && Array.isArray(x.steps) && x.steps.length && x.i < x.steps.length) return x;
      if (x) localStorage.removeItem(KEY);
    } catch { /* unlesbar = keins */ }
    return null;
  }

  function weekIsLight(u, date) {
    if (u.setsNote) return true;
    const monday = isoMondayOf(date), wk = APP_DATA && APP_DATA.week && APP_DATA.week.startDate === monday ? APP_DATA.week : ((PLAN_DATA && PLAN_DATA.weeks) || {})[monday];
    return !!(wk && wk.meta && ["recovery", "taper", "erholung", "wettkampf"].includes(wk.meta.phase));
  }

  function newState(u, date) {
    const part = isRun(u), list = unitExercises(u), plan = buildSteps(u, part ? partOf(u, list) : list, { part });
    const days = loadOverrides(), light = weekIsLight(u, date);
    plan.ex.forEach(e => {
      const l = e.weighted ? lastWeight(e.name) : null;
      if (!l) return;
      const { hi } = e.target, trained = !!(days[l.date] || {}).sessions;     // nur wirklich trainierte Saetze zaehlen, nicht das Eintragen in der Bibliothek
      e.last = { kg: Number(l.kg), reps: String(l.reps ?? ""), sets: Number(l.sets) || 0 };
      if (!light && trained && /^\d+$/.test(e.last.reps) && Number(e.last.reps) >= hi && e.last.sets >= e.sets) e.more = LEG_MACHINE_RE.test(e.name) ? 5 : e.last.kg < 10 ? 1 : 2.5;
    });
    return { v: 1, date, key: unitKey(u), title: part ? partLabel(u) : unitTitle(u), type: u.type, part, note: u.setsNote || "", light,
      min: part ? estimateMin(plan) : u.plannedDurationMin || estimateMin(plan), startedAt: 0, touched: now(),
      ex: plan.ex, groups: plan.groups, steps: plan.steps, total: plan.total, i: 0, at: 0, log: {}, kg: plan.ex.map(e => e.kg), hist: [] };
  }

  const skipped = (s) => S.log[s.sid] && S.log[s.sid].r === "skip";
  const isWork = (s) => s.t === "work" || s.t === "emom";
  const nextWork = (i) => { for (let n = i + 1; n < S.steps.length; n++) if (isWork(S.steps[n]) && !skipped(S.steps[n])) return n; return -1; };
  const nextStep = (i) => { if (nextWork(i) < 0) return -1; let n = i + 1; while (skipped(S.steps[n])) n++; return n; };
  const doneCount = () => Object.values(S.log).filter(l => l.r === "done").length;

  /** Einen Schritt beginnen. at = Zeitpunkt (kann in der Vergangenheit liegen, wenn das Handy gesperrt war) */
  function enter(i, at = now(), opts = {}) {
    if (i < 0) { S.finished = true; S.endAt = at; S.go = 0; if (UI) UI.shownAt = performance.now(); save(); paint(); return; }
    const s = S.steps[i];
    S.i = i; S.at = at; S.hold = null; S.pausedDone = false; S.add = 0; S.soon = false;
    S.wait = !!opts.wait && isTimedWork(s);
    S.go = opts.go ? now() : 0;
    if (UI) UI.shownAt = performance.now();
    save(); paint();
  }
  /** Ende der Uhr (Millisekunden) bzw. bei Spannen das Mindestziel und die Obergrenze */
  function clock() {
    const s = cur(), t = S.hold ? S.hold.at : now(), add = (S.add || 0) * 1000;
    const lo = S.at + (isTimedWork(s) ? s.lo : s.s) * 1000 + add, hi = isTimedWork(s) ? S.at + s.hi * 1000 : lo;
    return { t, lo, hi, left: Math.max(0, t < lo ? lo - t : hi - t), goal: t >= lo && hi > lo };
  }

  /** Alle 200 ms und beim Zurueckkommen: abgelaufene Schritte weiterschalten */
  function tick() {
    if (!S || !UI || UI.screen !== "run" || S.finished) return;
    for (let guard = 0; guard < 400 && !S.finished; guard++) {
      const s = cur();
      if (!hasClock(s) || S.hold) break;
      const c = clock();
      if (c.t < c.hi) break;
      vibrate(s.t === "rest" ? [200, 80, 200] : [200]);
      if (s.t === "emom") { if (!S.log[s.sid]) S.log[s.sid] = { r: "done" }; }
      else if (s.t === "work") markDone(s);
      const n = nextStep(S.i), late = now() - c.hi > 3000, to = S.steps[n];
      // War das Handy laenger weg oder ist gerade eine Rueckfrage offen, startet eine Zeituebung nicht von allein: er tippt auf "Start".
      const asking = !!document.querySelector(".sheet-wrap");
      const same = to && to.t === "work" && s.t === "work" && to.sid === s.sid;
      enter(n, c.hi, { wait: (late || asking) && !same, go: to && isWork(to) && s.t !== "emom" && !same });
    }
    updateClock();
  }

  function pushHist() {
    S.hist.push({ i: S.i, log: JSON.stringify(S.log), kg: S.kg.slice(), ...(S.moved ? { steps: S.steps } : {}) });
    if (S.hist.length > 40) S.hist.shift();
  }
  /** Schritt fertig: zaehlt als Satz, wenn es der letzte Teil des Satzes war (links UND rechts) */
  function markDone(s, reps) {
    pushHist();
    const more = S.steps.some((x, n) => n > S.i && x.t === "work" && x.sid === s.sid);
    if (more) return;
    const e = S.ex[s.ex], t = e.target;
    S.log[s.sid] = { r: "done", ex: s.ex, ...(e.weighted ? { kg: S.kg[s.ex], reps: reps ?? (t.hi === t.lo ? String(t.hi) : null) } : {}) };
  }
  /** Pause (oder Wechsel) von Hand beenden. Folgt eine Zeituebung, bleiben noch 8 s, um das Handy wegzulegen und in Position zu gehen. */
  function goOn() {
    const s = cur(), to = S.steps[nextStep(S.i)];
    if (s.t === "rest" && !S.soon && to && isTimedWork(to) && (!s.s || clock().left > READY * 1000)) {
      S.at = now(); S.add = READY - s.s; S.soon = true;
      UI.shownAt = performance.now(); save(); paint();
    } else enter(nextStep(S.i));
  }
  function workDone() { const s = cur(); markDone(s); enter(nextStep(S.i)); }

  function goBack() {
    const h = S.hist.pop();
    if (!h) return;
    S.log = JSON.parse(h.log); S.kg = h.kg; S.finished = false; S.endAt = 0;
    if (h.steps) S.steps = h.steps;
    enter(h.i, now(), { wait: true });
  }

  /** Saetze auslassen. In der Pause laeuft die Pause weiter, nur "Als Naechstes" aendert sich. */
  function skipSids(sids) {
    pushHist();
    sids.forEach(id => { S.log[id] = { r: "skip" }; });
    const s = cur();
    if (s.t === "rest" || (s.t === "ready" && !skipped(s))) { if (nextWork(S.i) < 0) enter(-1); else { save(); paint(); } }
    else enter(nextStep(S.i), now(), { wait: true });                    // eine Zeituebung faengt danach nicht sofort an
  }
  const openSids = (test) => [...new Set(S.steps.filter((s, n) => n >= skipFrom() && s.t === "work" && !S.log[s.sid] && test(s)).map(s => s.sid))];
  /** Um welchen Satz geht es beim Auslassen? Mitten in der Uebung um diesen, in der Pause um den naechsten. */
  function skipFrom() { return cur().t === "work" ? S.i : nextWork(S.i); }

  function skipOptions() {
    const s = S.steps[skipFrom()];
    if (!s || s.t !== "work") return [];
    const e = S.ex[s.ex], out = [{ label: s.round ? "Diese Übung auslassen" : `Satz ${s.set} auslassen`, sub: e.short, sids: [s.sid] }];
    const all = openSids(x => x.ex === s.ex);
    if (all.length > 1) out.push({ label: s.round ? "In allen Runden auslassen" : "Ganze Übung auslassen", sub: `${e.short}, noch ${all.length} Sätze`, sids: all });
    if (s.round) {
      const round = openSids(x => x.g === s.g && x.set === s.set), rest = openSids(x => x.g === s.g);
      if (round.length > 1) out.push({ label: s.pos > 1 ? `Rest von Runde ${s.set} auslassen` : `Runde ${s.set} auslassen`, sub: `${round.length} Übungen`, sids: round });
      if (rest.length > round.length) out.push({ label: "Alle restlichen Runden auslassen", sub: `Runde ${s.set} bis ${s.sets}`, sids: rest });
    } else if (S.type === "kraft" && e.target.type !== "time" && !e.rope && S.steps.some((x, n) => n > S.i && x.t === "work" && x.ex !== s.ex && !S.log[x.sid])) out.push({ label: "Später machen", sub: "Gerät besetzt? Kommt ans Ende", later: s.ex });
    return out;
  }
  /** Gerade nicht moeglich (Geraet besetzt): die offenen Saetze der Uebung ans Ende */
  function doLater(exNo) {
    S.moved = true; pushHist();
    const from = skipFrom(), mine = (s, n) => n >= from && s.ex === exNo && !S.log[s.sid];
    const resting = cur().t === "rest";
    S.steps = S.steps.filter((s, n) => !mine(s, n)).concat(S.steps.filter(mine));
    if (resting) { save(); paint(); } else enter(nextStep(S.i - 1), now(), { wait: true });
  }

  const kgStep = (kg, up) => (up ? (kg >= 10 ? 2.5 : 1) : kg > 10 ? 2.5 : 1);
  function changeKg(exNo, up) {
    const kg = S.kg[exNo];
    if (kg == null) { askKg(exNo); return; }
    setKg(exNo, kg + (up ? 1 : -1) * kgStep(kg, up));
  }
  function setKg(exNo, kg) { S.kg[exNo] = kg > 0 ? Math.round(kg * 100) / 100 : null; save(); paint(true); }

  /* ---------- Speichern ---------- */

  /** Gewichte je Uebung: das am haeufigsten benutzte Gewicht, dazu die wenigsten Wiederholungen dieser Saetze */
  function usedWeights() {
    return S.ex.map((e, n) => {
      const emom = S.groups.some(g => g.kind === "emom" && g.ex.includes(n));
      if (emom) return S.kg[n] > 0 && doneCount() ? { name: e.name, short: e.short, kg: S.kg[n], reps: String(e.target.hi), sets: S.steps.filter(s => s.t === "emom" && s.exs.includes(n) && S.log[s.sid] && S.log[s.sid].r === "done").length } : null;
      const sets = Object.values(S.log).filter(l => l.r === "done" && l.ex === n && l.kg > 0);
      if (!sets.length) return null;
      const count = {};
      sets.forEach(l => { count[l.kg] = (count[l.kg] || 0) + 1; });
      const kg = Number(Object.keys(count).sort((a, b) => count[b] - count[a] || b - a)[0]), mine = sets.filter(l => l.kg === kg);
      const known = mine.every(l => l.reps != null);
      const low = known ? mine.map(l => l.reps).sort((a, b) => repNum(a) - repNum(b))[0] : e.target.text;
      return { name: e.name, short: e.short, kg, reps: low, sets: mine.length };
    }).filter(Boolean);
  }
  const repNum = (r) => (/^</.test(r) ? Number(r.slice(1)) - 0.5 : Number(r));
  const minutes = () => Math.max(1, Math.round(((S.endAt || now()) - S.startedAt) / 60000));

  function saveTraining() {
    if (!S.endAt) S.endAt = now();
    const s = S, done = doneCount(), of = s.total, min = minutes(), weights = usedWeights(), today = s.date;
    const start = new Date(s.startedAt), at = minToHm(start.getHours() * 60 + start.getMinutes());
    drop(); close();
    const day = dayFor(s.date), u = day.units.find(x => unitKey(x) === s.key);
    const ok = editOverrides({ title: "Training gespeichert", text: `${s.title}: ${done} von ${of} ${s.groups.every(g => g.kind === "emom") ? "Minuten" : "Sätzen"}, ${fmtMin(min)}`, quiet: false }, o => {
      const d = o[s.date] = o[s.date] || {};
      if (!s.part) {                                                     // beim Lauf hakt die Uhr ab, hier zaehlt nur der Teil danach
        d.units = d.units || {};
        if (u) unitKeysFor(u, day.units).forEach(k => delete d.units[k]);
        d.units[s.key] = "done";
      }
      d.sessions = d.sessions || {};
      d.sessions[s.key] = { at, min, done, of };
      if (!weights.length) return;
      const plan = o.__plan = o.__plan || {}, log = plan.weightLog = plan.weightLog || {};
      weights.forEach(w => {
        const want = exName(w.name).toLowerCase(), k = Object.keys(log).find(x => exName(x).toLowerCase() === want) || w.name;
        log[k] = (Array.isArray(log[k]) ? log[k] : []).filter(r => r && r.date !== today).concat({ date: today, kg: w.kg, reps: w.reps, sets: w.sets })
          .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-40);
      });
    });
    if (!ok) { S = s; save(); S = null; renderTab("heute"); toast({ kind: "error", title: "Nicht gespeichert", text: "Dein Training ist noch da. Versuch es gleich nochmal." }); }
  }

  /* ==================================================================== 3. Ton, Bildschirm, Zurueck-Taste */

  let AC = null, BEEPS = [];
  const soundOn = () => { try { return localStorage.getItem(SOUND_KEY) !== "aus"; } catch { return true; } };
  /** Erst nach einem Tippen erlaubt. "ambient" mischt sich unter seine Musik und haelt sie nie an
      (dafuer schweigt es, wenn der Stummschalter am iPhone an ist; "transient" kann je nach iOS-Version die Musik anhalten). */
  function unlockAudio() {
    if (!soundOn()) return;
    try {
      if (navigator.audioSession) navigator.audioSession.type = "ambient";
      const C = window.AudioContext || window.webkitAudioContext;
      if (!AC && C) AC = new C();
      if (AC && AC.state !== "running") AC.resume().then(scheduleBeeps).catch(() => { /* ohne Ton */ });
    } catch { AC = null; }
  }
  function endAudio() {
    stopBeeps();
    if (AC) { const a = AC; AC = null; try { a.close().catch(() => {}); } catch { /* ignore */ } }
    try { if (navigator.audioSession) navigator.audioSession.type = "auto"; } catch { /* ignore */ }
  }
  function stopBeeps() { BEEPS.forEach(o => { try { o.stop(); o.disconnect(); } catch { /* schon vorbei */ } }); BEEPS = []; }
  function beep(inSec, freq, len) {
    const t = AC.currentTime + inSec, o = AC.createOscillator(), g = AC.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(AC.destination);
    o.start(t); o.stop(t + len + 0.02);
    BEEPS.push(o);
  }
  /** Toene im Voraus einplanen (3-2-1-los): sie kommen puenktlich, auch wenn der Browser die Seite gerade bremst. */
  function scheduleBeeps() {
    stopBeeps();
    if (!UI || !S || UI.screen !== "run" || S.finished || S.hold || !AC || AC.state !== "running" || !soundOn() || !hasClock(cur())) return;
    const c = clock();
    const mark = (ms, count) => {
      const sec = (ms - now()) / 1000;
      if (count) [3, 2, 1].forEach(n => { if (sec - n > 0.02) beep(sec - n, 880, 0.12); });
      if (sec > 0.02) beep(sec, 1320, 0.4);
    };
    mark(c.lo, true);
    if (c.hi > c.lo) mark(c.hi, false);
  }
  function vibrate(p) { try { if (soundOn() && !document.hidden && navigator.vibrate) navigator.vibrate(p); } catch { /* iPhone kann es nicht */ } }

  let LOCK = null;
  async function keepAwake() {
    if (!UI || document.hidden || LOCK) return;
    try {
      if (!navigator.wakeLock) throw new Error("fehlt");
      const l = await navigator.wakeLock.request("screen");
      if (!UI) { l.release().catch(() => {}); return; }
      LOCK = l;
      l.addEventListener("release", () => { if (LOCK === l) LOCK = null; });
    } catch {
      if (UI && !UI.hinted) { UI.hinted = true; hint("Der Bildschirm kann ausgehen. Die Zeit läuft trotzdem richtig weiter."); }
    }
  }
  function letSleep() { if (LOCK) { LOCK.release().catch(() => {}); LOCK = null; } }
  function hint(text) {
    const h = UI && UI.root.querySelector(".wo-hint");
    if (!h) return;
    h.textContent = text; h.hidden = false;
    setTimeout(() => { h.hidden = true; }, 7000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!UI) return;
    if (document.hidden) { stopLoop(); return; }
    keepAwake(); tick(); startLoop();
    if (AC && AC.state !== "running") AC.resume().then(scheduleBeeps).catch(() => {}); else scheduleBeeps();
  });
  window.addEventListener("pageshow", () => { if (UI) tick(); });

  let IGNORE_POP = false;
  const pushState = () => { try { history.pushState({ workout: 1 }, "", location.href); } catch { /* ignore */ } };
  window.addEventListener("popstate", () => {
    if (IGNORE_POP) { IGNORE_POP = false; return; }
    if (!UI) return;
    pushState();                                                       // Zurueck-Taste/Wischen: nicht schliessen, sondern fragen
    const top = [...document.querySelectorAll(".sheet-wrap")].pop(), x = top && top.querySelector("[data-sheet-close]");
    if (x) x.click(); else if (!top) askExit();                        // eine offene Nachfrage schliessen, sonst fragen
  });
  document.addEventListener("keydown", () => { if (UI) UI.root.classList.add("is-keys"); }, true);         // Fokusrahmen nur, wenn wirklich mit der Tastatur bedient wird
  document.addEventListener("pointerdown", () => { if (UI) UI.root.classList.remove("is-keys"); }, true);
  document.addEventListener("keydown", (e) => {
    if (!UI || e.key !== "Escape" || document.querySelector(".sheet-wrap")) return;
    e.preventDefault(); e.stopPropagation(); askExit();
  }, true);

  /* ==================================================================== 4. Ansicht */

  const esc = (t) => escapeHtml(String(t ?? ""));
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const calm = () => document.documentElement.classList.contains("th-calm") || !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const animOf = (name) => (window.ExerciseAnim ? window.ExerciseAnim.findAnim(name) : null);
  const SOUND_ICON = (on, n = 22) => `<svg class="ic" viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.500L12 18.500v-13L7.500 9.500z"/>${on ? '<path d="M15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>' : '<path d="M16 9.500l5 5M21 9.500l-5 5"/>'}</svg>`;

  /** Bild der Uebung: Animation (data-live) oder Standbild; ohne Animation ein ruhiges Symbol */
  function picHtml(e, live) {
    const a = animOf(e.name), size = live ? 64 : 26;
    if (!a) return `<div class="wo-pic is-icon">${/^Rückwärtsgehen|Laufen/i.test(e.name) ? icon("run", size) : /^(Ein|Aus)rollen|\bRad\b/i.test(e.name) ? icon("bike", size) : unitIcon({ name: S.title, type: S.type }, size)}</div>`;
    return `<svg class="anim-stage wo-pic" viewBox="0 0 320 224" ${live ? `data-live="${S.ex.indexOf(e)}"` : ""} aria-hidden="true">${a.frame(0.45).svg}</svg>`;
  }
  function targetText(e) {
    const t = e.target;
    if (t.type === "time") return t.text;
    if (t.type === "text") return t.text;
    return `${t.lo === t.hi ? t.lo : `${t.lo}–${t.hi}`}${t.unit ? ` ${t.unit}` : "×"}${t.note ? ` ${t.note === "pro Seite" ? t.note : `(${t.note})`}` : ""}`;
  }
  const kgText = (kg) => `${fmtNum(kg, 2)} kg`;
  const placeText = (s) => (s.t === "emom" ? `Minute ${s.set} von ${s.sets}` : s.round ? `Runde ${s.set} von ${s.sets} · Übung ${s.pos} von ${s.of}` : s.sets > 1 ? `Satz ${s.set} von ${s.sets}` : "");
  const dotsHtml = (s) => (s.sets > 1 && s.sets <= 10 ? `<span class="wo-dots" aria-hidden="true">${Array.from({ length: s.sets }, (_, n) => `<i class="${n + 1 < s.set ? "is-done" : n + 1 === s.set ? "is-now" : ""}"></i>`).join("")}</span>` : "");

  /* ---------- Startbild ---------- */

  function startHtml() {
    const row = (n) => {
      const e = S.ex[n], g = S.groups.find(x => x.ex.includes(n));
      const spec = g.kind === "sets" && e.sets > 1 ? `${e.sets} × ${e.target.type === "reps" && !e.target.unit && !e.target.note ? targetText(e).replace("×", "") : targetText(e).replace("×", " ").trim()}` : targetText(e).replace(/×$/, " Wdh.").replace("× ", " ");
      return `<li class="wo-row">${picHtml(e, false)}<span><b>${esc(e.short)}</b><small>${esc(spec)}</small></span>${S.kg[n] ? `<em>${kgText(S.kg[n])}</em>` : ""}</li>`;
    };
    const head = (g) => {
      if (g.kind === "emom") return `<p class="wo-group">${icon("emom", 18)}${g.rounds} Minuten: jede Minute alles, dann Pause</p>`;
      if (g.kind !== "circuit") return "";
      const r = S.ex[g.ex[g.ex.length - 1]].rest;
      return `<p class="wo-group">${icon("sync", 18)}${g.rounds} Runden${r.type === "time" ? ` · ${mmss(r.lo)} Pause nach jeder Runde` : ""}</p>`;
    };
    // aufeinanderfolgende Einzeluebungen in eine Liste, Zirkel und Minuten-Takt mit eigener Ueberschrift
    const parts = [];
    S.groups.forEach(g => { const l = parts[parts.length - 1]; if (g.kind === "sets" && l && l.kind === "sets") l.ex.push(...g.ex); else parts.push({ ...g, ex: g.ex.slice() }); });
    const on = soundOn(), ios = /iPhone|iPad/.test(navigator.userAgent);
    return `
      <header class="wo-top"><button type="button" class="icon-btn" data-wo="close" aria-label="Schließen">${icon("close", 24)}</button><span class="wo-title"></span>
        <button type="button" class="wo-sound" data-wo="sound" aria-pressed="${on}">${SOUND_ICON(on)}<span>${on ? "Ton an" : "Ton aus"}</span></button></header>
      <main class="wo-main is-start">
        <div class="wo-intro">
          ${S.part ? '<p class="wo-eyebrow">Nach dem Lauf</p>' : ""}
          <h2 class="wo-h">${esc(S.title)}</h2>
          <p class="wo-facts"><span>${icon("clock", 18)}ca. ${fmtMin(S.min)}</span><span>${icon("list", 18)}${S.total} ${S.groups.every(g => g.kind === "emom") ? "Minuten" : S.total === 1 ? "Satz" : "Sätze"}</span></p>
          ${S.note ? `<p class="wo-light">${esc(S.note)}</p>` : ""}
          ${on && ios ? '<p class="wo-small">Kein Ton? Dann ist das iPhone auf lautlos.</p>' : ""}
        </div>
        <div class="wo-lists">${parts.map(g => `<section>${head(g)}<ul class="wo-list">${g.ex.map(row).join("")}</ul></section>`).join("")}</div>
      </main>
      <footer class="wo-foot"><button type="button" class="wo-go" data-wo="start" data-autofocus>${icon("play", 26)}Los geht's</button></footer>`;
  }

  /* ---------- waehrend des Trainings ---------- */

  function weightHtml(s) {
    const e = S.ex[s.ex], kg = S.kg[s.ex];
    if (!e.weighted) return "";
    const fresh = !Object.values(S.log).some(l => l.ex === s.ex && l.r === "done");
    const more = e.more && fresh && e.last && kg === e.last.kg ? `<button type="button" class="wo-more" data-wo="more" data-ex-no="${s.ex}">${icon("plus", 18)}${fmtNum(e.more)} kg probieren</button>` : "";
    const last = e.last ? `<span class="wo-last">Letztes Mal: ${kgText(e.last.kg)}${e.last.reps ? ` × ${esc(e.last.reps)}` : ""}</span>` : "";
    return `
      <div class="wo-kg">
        <button type="button" class="wo-round" data-wo="kg-" data-ex-no="${s.ex}" aria-label="Weniger Gewicht">${icon("minus", 26)}</button>
        <button type="button" class="wo-kgval" data-wo="kg" data-ex-no="${s.ex}" aria-label="Gewicht ${kg ? kgText(kg) : "eintragen"}">${kg ? `${fmtNum(kg, 2)}<small>kg</small>` : "<small>Gewicht?</small>"}</button>
        <button type="button" class="wo-round" data-wo="kg+" data-ex-no="${s.ex}" aria-label="Mehr Gewicht">${icon("plus", 26)}</button>
      </div>
      ${last || more ? `<div class="wo-lastrow">${last}${more}</div>` : ""}`;
  }

  /** "Wie viele geschafft?" nach einem Satz mit Gewicht: nur dann kann beim naechsten Mal mehr vorgeschlagen werden */
  function repsAskHtml(sid) {
    const l = S.log[sid];
    if (!l || l.r !== "done" || !("reps" in l)) return "";
    const { lo, hi } = S.ex[l.ex].target, step = hi > 15 ? 5 : 1, vals = [];
    for (let v = hi; v > 0 && vals.length < 5 && (v >= lo || vals.length < 4 - (step > 1 ? 1 : 0)); v -= step) vals.unshift(v);
    if (vals[0] > 1) vals.unshift(`<${vals[0]}`);
    return `<div class="wo-ask" role="group" aria-label="Wie viele geschafft?"><p>Wie viele geschafft?</p><div>${vals.map(v => `<button type="button" class="${String(v) === l.reps ? "is-on" : ""}" aria-pressed="${String(v) === l.reps}" data-wo="reps" data-sid="${sid}" data-n="${esc(v)}">${esc(v)}</button>`).join("")}</div></div>`;
  }

  const infoBtn = (e) => (animOf(e.name) || e.cue ? `<button type="button" class="wo-info" data-wo="info" data-ex-no="${S.ex.indexOf(e)}" aria-label="So geht die Übung">${icon("info", 22)}</button>` : "");
  const barHtml = '<div class="wo-bar" aria-hidden="true"><i data-bar></i></div>';

  function workHtml(s) {
    const e = S.ex[s.ex], t = e.target, isTime = isTimedWork(s);
    const words = s.part ? /(\p{L}+) erst (\p{L}+), dann (\p{L}+)/u.exec(e.name) : null;      // "Knie erst gestreckt, dann gebeugt"
    const partName = words ? `${words[1]} ${words[s.part + 1]}` : "";
    const place = placeText(s);
    const big = isTime ? `<span class="wo-big" data-clock>${mmss(s.lo)}</span>`
      : t.type === "text" ? `<span class="wo-big is-text">${esc(t.text)}</span>`
        : `<span class="wo-big ${t.lo === t.hi ? "" : "is-range"}">${t.lo === t.hi ? t.lo : `${t.lo}–${t.hi}`}</span><span class="wo-unit">${esc(t.unit || (t.note === "pro Seite" ? "pro Seite" : "Wiederholungen"))}${t.note && t.note !== "pro Seite" ? `<br>${esc(t.note)}` : ""}</span>`;
    const side = s.side ? `<span class="wo-side"><i class="${s.side === "links" ? "is-on" : ""}">links</i><i class="${s.side === "rechts" ? "is-on" : ""}">rechts</i></span>` : "";
    return {
      body: `
        <div class="wo-stage">${picHtml(e, true)}${infoBtn(e)}</div>
        <div class="wo-info-col">
          <div class="wo-name"><h2 class="wo-h">${esc(e.short)}</h2>${e.cue ? `<p class="wo-cue">${esc(e.cue)}</p>` : ""}</div>
          ${place || dotsHtml(s) ? `<p class="wo-place">${dotsHtml(s)}<span>${place}</span></p>` : ""}
          <div class="wo-target">${big}${side}</div>
          ${isTime ? barHtml + `<p class="wo-goal" data-goal>${s.part ? esc(partName || `Teil ${s.part} von ${s.parts}`) : s.hi > s.lo ? `Ziel ${mmss(s.lo)}, höchstens ${mmss(s.hi)}` : ""}</p>` : ""}
          ${weightHtml(s)}
        </div>`,
      main: !isTime ? { act: "done", icon: "check", text: t.type === "text" ? "Weiter" : "Satz fertig" } : S.wait ? { act: "begin", icon: "play", text: s.side ? `Start ${s.side}` : "Start" } : S.hold ? { act: "resume", icon: "play", text: "Weiter" } : { act: "pause", icon: "pause", text: "Anhalten", quiet: true },
    };
  }

  function nextHtml(n) {
    const s = S.steps[n];
    if (!s) return "";
    const list = (s.exs || [s.ex]).map(x => S.ex[x]), e = list[0], kg = S.kg[s.ex];
    return `<div class="wo-next">${picHtml(e, false)}<span><small>Als Nächstes</small><b>${esc(list.map(x => x.short).join(" + "))}</b><em>${[s.t === "emom" ? "" : targetText(e).replace(/×$/, " Wdh.").replace("× ", " "), e.weighted && kg ? kgText(kg) : ""].filter(Boolean).map(esc).join(" · ")}</em>${placeText(s) ? `<em>${placeText(s).split(" · ")[0]}</em>` : ""}</span></div>`;
  }
  const RING = 2 * Math.PI * 92;
  const ringHtml = (label) => `<div class="wo-ring"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="92"/><circle class="is-fill" data-ring cx="100" cy="100" r="92" stroke-dasharray="${RING.toFixed(1)}"/></svg><span class="wo-ringtext"><small>${label}</small><b data-clock></b></span></div>`;

  function restHtml(s) {
    const n = nextWork(S.i), nx = S.steps[n], roundEnd = nx && nx.round && nx.set > 1 && nx.pos === 1;
    const getReady = s.t === "ready" || S.soon, label = getReady ? "Mach dich bereit" : roundEnd ? "Pause nach der Runde" : "Pause";
    if (s.t === "switch") return { body: `<div class="wo-center">${ringHtml("Seite wechseln")}<p class="wo-huge">Jetzt rechts</p></div>`, main: { act: "next", icon: "skip", text: "Weiter" } };
    if (s.t === "rest" && !s.s && !getReady) return { body: `<div class="wo-center"><p class="wo-huge">${esc(s.text)}</p>${nextHtml(n)}</div>`, main: { act: "next", icon: "skip", text: "Weiter" } };
    const adj = (v) => `<button type="button" class="wo-round" data-wo="add" data-s="${v}" aria-label="${v > 0 ? "15 Sekunden länger" : "15 Sekunden kürzer"}">${v > 0 ? "+15" : "−15"}</button>`;
    return {
      body: `<div class="wo-restcol">
          <div class="wo-ringrow">${getReady ? "" : adj(-15)}${ringHtml(label)}${getReady ? "" : adj(15)}</div>
          ${s.max && !getReady ? `<p class="wo-small">bis ${mmss(s.max)} ist auch gut</p>` : ""}
        </div>
        <div class="wo-nextcol">${s.t === "rest" ? repsAskHtml(s.sid) : ""}${nextHtml(n)}</div>`,
      main: { act: "next", icon: "skip", text: getReady ? "Sofort starten" : "Weiter" },
    };
  }

  function emomHtml(s) {
    const out = S.log[s.sid] && S.log[s.sid].r === "skip", rest = S.pausedDone || out;
    const card = (x) => { const e = S.ex[x]; return `<div class="wo-emex"><div class="wo-stage">${picHtml(e, !rest)}</div><b>${e.target.type === "reps" ? (e.target.lo === e.target.hi ? e.target.hi : `${e.target.lo}–${e.target.hi}`) : esc(e.target.text)}</b><span>${esc(e.short)}${S.kg[x] ? ` · ${kgText(S.kg[x])}` : ""}</span></div>`; };
    return {
      body: `<div class="wo-emom ${rest ? "is-rest" : ""}">
          <div class="wo-emtop"><p class="wo-place">${dotsHtml(s)}<span>${placeText(s)}</span></p>
            <span class="wo-big" data-clock></span>${barHtml}
            <p class="wo-goal">${out ? "Diese Minute zählt nicht" : rest ? "Pause bis zur nächsten Minute" : "Schnell fertig = mehr Pause"}</p></div>
          <div class="wo-empair">${s.exs.map(card).join("")}</div>
        </div>`,
      main: rest ? { act: "", icon: "clock", text: "Pause", quiet: true, off: true } : { act: "emdone", icon: "check", text: "Geschafft, Pause" },
      skip: out ? "" : "Minute auslassen",
    };
  }

  function finishHtml() {
    const done = doneCount(), of = S.total, w = usedWeights(), emom = S.groups.some(g => g.kind === "emom"), word = S.groups.every(g => g.kind === "emom") ? "Minuten" : "Sätze";
    const lastSid = Number(Object.keys(S.log).filter(k => S.log[k].r === "done" && "reps" in S.log[k]).pop());
    const lastAsk = lastSid && S.steps.filter(s => s.t === "work").pop().sid === lastSid ? repsAskHtml(lastSid) : "";
    return `
      <main class="wo-main is-end">
        <div class="wo-center">
          <span class="wo-tick">${icon(done ? "check" : "flag", 56)}</span>
          <h2 class="wo-h is-xl">${done === 0 ? "Nichts gemacht" : done < of ? "Fertig!" : "Geschafft!"}</h2>
          <div class="wo-sum"><div><b>${fmtMin(minutes())}</b><span>Dauer</span></div>
            <div>${emom ? `<span class="wo-fix"><button type="button" class="wo-round" data-wo="em-" aria-label="Eine Minute weniger">${icon("minus", 20)}</button><b>${done}</b><button type="button" class="wo-round" data-wo="em+" aria-label="Eine Minute mehr">${icon("plus", 20)}</button></span>` : `<b>${done}</b>`}<span>von ${of} ${word === "Sätze" ? "Sätzen" : word}</span></div></div>
          ${lastAsk}
          ${w.length ? `<ul class="wo-weights">${w.map(x => `<li><span>${esc(x.short)}</span><b>${kgText(x.kg)}</b><small>${x.sets} × ${esc(x.reps)}</small></li>`).join("")}</ul>` : ""}
          ${S.part ? '<p class="wo-small">Den Lauf selbst hakt deine Uhr ab.</p>' : ""}
        </div>
      </main>
      <footer class="wo-foot">
        ${done ? `<button type="button" class="wo-go" data-wo="save">${icon("check", 26)}${S.part ? "Speichern" : "Als erledigt speichern"}</button>` : ""}
        <div class="wo-mini"><button type="button" data-wo="back" ${S.hist.length && cur().t !== "emom" ? "" : "disabled"}>${icon("back", 20)}Zurück</button><button type="button" data-wo="discard">${icon("close", 20)}${S.part ? "Nicht speichern" : "Nicht abhaken"}</button></div>
      </footer>`;
  }

  /* ---------- Zeichnen ---------- */

  /** Bildschirm neu aufbauen (nur beim Schrittwechsel; die Uhr aendert danach nur einzelne Stellen) */
  function paint(same = false) {
    if (!UI) return;
    const root = UI.root;
    if (UI.screen === "start") { root.dataset.tone = "work"; root.querySelector(".wo-in").innerHTML = startHtml(); focusMain(); return; }
    if (S.finished) {
      root.dataset.tone = "end"; stopBeeps(); root.querySelector(".wo-hint").hidden = true;
      root.querySelector(".wo-in").innerHTML = finishHtml();
      collectLive(); if (!same) focusMain();
      say(`Training fertig. ${doneCount()} von ${S.total}.`);
      return;
    }
    const s = cur(), v = s.t === "work" ? workHtml(s) : s.t === "emom" ? emomHtml(s) : restHtml(s);
    const ae = same && document.activeElement && document.activeElement.dataset ? document.activeElement.dataset : null;
    const count = doneCount(), canBack = S.hist.length && s.t !== "emom", skip = s.t === "emom" ? v.skip : "Auslassen";
    const on = soundOn(), scroll = same && root.querySelector(".wo-main") ? root.querySelector(".wo-main").scrollTop : 0;
    root.querySelector(".wo-in").innerHTML = `
      <header class="wo-top">
        <div class="wo-prog"><span><b>${esc(S.title)}</b><span class="wo-count">${count} / ${S.total}</span></span><i><i style="width:${(100 * count / S.total).toFixed(1)}%"></i></i></div>
        <button type="button" class="icon-btn" data-wo="sound" aria-pressed="${on}" aria-label="${on ? "Ton ausschalten" : "Ton einschalten"}">${SOUND_ICON(on, 24)}</button>
      </header>
      <main class="wo-main is-${s.t === "work" ? "work" : s.t === "emom" ? "emom" : "rest"}">${v.body}</main>
      <footer class="wo-foot">
        ${v.main ? `<button type="button" class="wo-go ${v.main.quiet ? "is-quiet" : ""}" ${v.main.off ? "disabled" : `data-wo="${v.main.act}"`}>${icon(v.main.icon, 26)}${esc(v.main.text)}</button>` : ""}
        ${S.hold && s.t === "work" ? `<button type="button" class="wo-go is-quiet is-second" data-wo="done">${icon("check", 22)}Satz zählt, weiter</button>` : ""}
        <div class="wo-mini">
          <button type="button" data-wo="back" ${canBack ? "" : "disabled"}>${icon("back", 20)}Zurück</button>
          ${skip ? `<button type="button" data-wo="skip">${icon("skip", 20)}${esc(skip)}</button>` : ""}
          <button type="button" data-wo="exit">${icon("close", 20)}Beenden</button>
        </div>
      </footer>`;
    if (scroll) root.querySelector(".wo-main").scrollTop = scroll;
    if (ae && ae.wo) { const b = root.querySelector(`[data-wo="${ae.wo}"]${ae.exNo ? `[data-ex-no="${ae.exNo}"]` : ""}${ae.n ? `[data-n="${CSS.escape(ae.n)}"]` : ""}`); if (b) b.focus({ preventScroll: true }); else focusMain(); }
    UI.shown = ""; collectLive(); updateClock();
    if (!same) { scheduleBeeps(); focusMain(); announce(s); }
  }

  function announce(s) {
    const e = S.ex[s.ex], n = S.steps[nextWork(S.i)];
    if (s.t === "work") say(`${e.short}. ${placeText(s)}. ${s.side || ""} ${targetText(e)}${e.weighted && S.kg[s.ex] ? `, ${kgText(S.kg[s.ex])}` : ""}`);
    else if (s.t === "emom") say(placeText(s));
    else if (s.t === "switch") say("Seite wechseln");
    else say(`${s.t === "ready" || S.soon ? "Gleich" : s.s ? `Pause ${s.s} Sekunden. Danach` : s.text}: ${n ? S.ex[n.ex].short : ""}`);
  }
  function say(t) { const l = UI && UI.root.querySelector(".wo-live"); if (l) l.textContent = t; }
  function focusMain() {
    const b = UI.root.querySelector("[data-autofocus], .wo-go:not(:disabled), .wo-mini button:not(:disabled)");
    if (b && !document.querySelector(".sheet-wrap")) b.focus({ preventScroll: true });
  }

  function updateClock() {
    if (!UI || UI.screen !== "run" || S.finished) return;
    const s = cur(), root = UI.root, base = s.t === "work" ? "work" : s.t === "emom" ? (S.pausedDone || skipped(s) ? "rest" : "work") : "rest";
    let tone = base;
    if (hasClock(s)) {
      const c = clock(), sec = Math.ceil(c.left / 1000 - 0.02), text = mmss(sec);
      const span = isTimedWork(s) ? (c.goal ? s.hi - s.lo : s.lo) : s.s + (S.add || 0), part = Math.max(0, Math.min(1, c.left / 1000 / (span || 1)));
      if (UI.shown !== text + c.goal) {
        UI.shown = text + c.goal;
        root.querySelectorAll("[data-clock]").forEach(el => { el.textContent = text; });
        const goal = root.querySelector("[data-goal]");
        if (goal && c.goal) goal.textContent = `Ziel geschafft! Noch bis ${mmss(s.hi)}`;
        const main = root.querySelector('[data-wo="pause"]');
        if (c.goal && main) { main.dataset.wo = "done"; main.classList.remove("is-quiet"); main.innerHTML = `${icon("check", 26)}Satz fertig`; }
      }
      const ring = root.querySelector("[data-ring]"), bar = root.querySelector("[data-bar]");
      if (ring) ring.style.strokeDashoffset = (RING * (1 - part)).toFixed(1);
      if (bar) bar.style.transform = `scaleX(${(1 - part).toFixed(4)})`;
      if (c.goal) tone = "go"; else if (sec <= 3 && !S.hold) tone = "soon";
    }
    if (tone === "work" && S.go && now() - S.go < 4000) tone = "go";
    if (root.dataset.tone !== tone) root.dataset.tone = tone;
  }

  /* ---------- Uebungsfigur bewegen (nur sichtbar und nur, solange der Modus offen ist) ---------- */

  function collectLive() {
    UI.live = [...UI.root.querySelectorAll("[data-live]")].map(el => ({ el, a: animOf(S.ex[Number(el.dataset.live)].name) })).filter(x => x.a && !x.a.hold);
    startLoop();
  }
  function startLoop() {
    if (!UI || UI.raf || !UI.live || !UI.live.length || calm() || document.hidden) return;
    let last = 0;
    const loop = (t) => {
      if (!UI) return;
      UI.raf = 0;
      if (!UI.live.length || calm() || document.hidden) return;
      if (t - last > 32) { last = t; UI.live.forEach(({ el, a }) => { el.innerHTML = a.frame((t % a.period) / a.period).svg; }); }
      UI.raf = requestAnimationFrame(loop);
    };
    UI.raf = requestAnimationFrame(loop);
  }
  function stopLoop() { if (UI && UI.raf) { cancelAnimationFrame(UI.raf); UI.raf = 0; } }

  /* ---------- Blaetter ueber dem Training (Rueckfragen, Gewicht, Anleitung) ---------- */

  function sheet(opts) {
    if (!UI) return null;
    UI.root.inert = true;
    return openSheet({ ...opts, cls: `wo-sheet ${opts.cls || ""}`, onClose() {
      if (opts.onClose) opts.onClose();
      if (UI) { UI.root.inert = false; lockPage(true); focusMain(); }     // openSheet gibt die Seite dahinter frei: wieder sperren
    } });
  }
  function choice(title, options, onPick, onClose) {
    sheet({ title, onClose, html: `<div class="opt-list">${options.map((o, n) => `<button type="button" class="opt-row ${o.main ? "is-main" : ""}" data-n="${n}" ${n ? "" : "data-autofocus"}><span class="opt-main">${esc(o.label)}${o.sub ? `<small>${esc(o.sub)}</small>` : ""}</span></button>`).join("")}</div>`,
      onMount(el, shut) { el.addEventListener("click", (e) => { const b = e.target.closest("[data-n]"); if (b) { shut(); onPick(options[Number(b.dataset.n)]); } }); } });
  }

  function askExit() {
    if (!UI) return;
    if (UI.screen === "start") { discard(); return; }
    if (S.finished) return;
    const s = cur(), held = isTimedWork(s) && !S.wait && !S.hold;
    if (held) hold(true);
    const done = doneCount(), word = S.groups.every(g => g.kind === "emom") ? "Minuten" : "Sätzen";
    let picked = false;
    choice("Training beenden?", [
      { label: "Weiter trainieren", main: true, go: () => { if (held) hold(false); } },
      ...(done ? [{ label: S.part ? `Speichern (${done} von ${S.total} ${word})` : `Als erledigt speichern (${done} von ${S.total} ${word})`, go: saveTraining }] : []),
      { label: S.part ? "Nicht speichern" : "Nicht abhaken", sub: "Dieses Training wird nicht gespeichert", go: discard },
    ], (o) => { picked = true; o.go(); }, () => setTimeout(() => { if (!picked && UI && held) hold(false); }, 0));
  }

  function askKg(exNo) {
    const e = S.ex[exNo];
    sheet({ title: e.short, html: `<label class="field-label" for="wo-kg-in">Gewicht in kg</label>
        <div class="sheet-row"><input class="text-input" id="wo-kg-in" type="text" inputmode="decimal" autocomplete="off" maxlength="6" value="${S.kg[exNo] ? fmtNum(S.kg[exNo], 2) : ""}" data-autofocus><button type="button" class="btn-big is-primary" data-ok>Übernehmen</button></div>`,
      onMount(el, shut) {
        const inp = el.querySelector("input");
        const ok = () => {
          const v = inp.value.trim(), kg = parseFloat(v.replace(",", "."));
          if (v && !(kg >= 0 && kg <= 500 && /^\d+([.,]\d+)?$/.test(v))) { inp.setAttribute("aria-invalid", "true"); inp.select(); return; }
          shut(); setKg(exNo, v ? kg : 0);
        };
        el.querySelector("[data-ok]").addEventListener("click", ok);
        inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ok(); });
        setTimeout(() => inp.select(), 30);
      } });
  }
  function showInfo(exNo) {
    const e = S.ex[exNo], a = animOf(e.name);
    sheet({ title: e.short, html: `${e.cue ? `<p class="sheet-text">${esc(e.cue)}</p>` : ""}${a ? `<ol class="anim-steps">${(a.steps || []).map(x => `<li>${esc(x)}</li>`).join("")}</ol>${(a.tips || []).length ? `<ul class="anim-tips">${a.tips.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` : ""}` });
  }

  /* ---------- Klicks ---------- */

  function hold(on) {
    if (UI) UI.shownAt = performance.now();
    if (on) S.hold = { at: now() };
    else if (S.hold) { S.at += now() - S.hold.at; S.hold = null; }
    save(); paint();
  }

  function onClick(e) {
    const b = e.target.closest("[data-wo]");
    if (!b || !S) return;
    if (b.classList.contains("wo-go") && performance.now() - UI.shownAt < 500) return;      // Doppeltipp: "Satz fertig" darf nicht gleich die Pause ueberspringen
    const act = b.dataset.wo, exNo = Number(b.dataset.exNo), s = cur();
    if (act !== "sound") { unlockAudio(); if (UI.screen === "run") tick(); }
    if (UI.screen === "run" && cur() !== s && !/^(sound|exit|info)$/.test(act)) return;      // Uhr hat genau jetzt weitergeschaltet: der Tipp galt dem alten Bild
    if (act === "start") { S.startedAt = now(); UI.screen = "run"; keepAwake(); enter(0); scheduleBeeps(); }
    else if (act === "close" || act === "exit") askExit();
    else if (act === "sound") {
      try { localStorage.setItem(SOUND_KEY, soundOn() ? "aus" : "an"); } catch { /* ignore */ }
      if (soundOn()) { unlockAudio(); if (AC) { const go = () => beep(0.02, 880, 0.15); if (AC.state === "running") go(); else AC.resume().then(go).catch(() => {}); } } else stopBeeps();
      paint(true); if (soundOn()) scheduleBeeps();
    }
    else if (act === "done") { if (S.hold) S.hold = null; workDone(); }
    else if (act === "begin") { S.wait = false; S.hold = null; S.at = now(); UI.shownAt = performance.now(); save(); paint(); }
    else if (act === "pause") hold(true);
    else if (act === "resume") hold(false);
    else if (act === "next") goOn();
    else if (act === "emdone") {
      S.log[s.sid] = { r: "done" };
      if (nextWork(S.i) < 0) enter(-1);       // letzte Minute: nicht mehr warten
      else { S.pausedDone = true; save(); paint(true); }
    }
    else if (act === "add") {
      const left = clock().left / 1000, v = Number(b.dataset.s);
      if (v < 0 && left <= 15) goOn();
      else { S.add = (S.add || 0) + v; save(); updateClock(); scheduleBeeps(); }
    }
    else if (act === "back") goBack();
    else if (act === "skip") {
      if (s.t === "emom") { S.log[s.sid] = { r: "skip" }; save(); paint(true); return; }
      const opts = skipOptions();
      if (opts.length === 1) skipSids(opts[0].sids);
      else if (opts.length) choice("Was auslassen?", opts, (o) => (o.later != null ? doLater(o.later) : skipSids(o.sids)));
      else if (s.t === "ready" && S.steps[nextWork(S.i)]) enter(nextStep(S.i));
    }
    else if (act === "kg-") changeKg(exNo, false);
    else if (act === "kg+") changeKg(exNo, true);
    else if (act === "kg") askKg(exNo);
    else if (act === "more") setKg(exNo, S.kg[exNo] + S.ex[exNo].more);
    else if (act === "reps") { const l = S.log[b.dataset.sid]; if (l) { l.reps = b.dataset.n; save(); paint(true); } }
    else if (act === "em-" || act === "em+") {
      const list = S.steps.filter(x => x.t === "emom"), hit = act === "em-" ? list.filter(x => S.log[x.sid] && S.log[x.sid].r === "done").pop() : list.find(x => !S.log[x.sid] || S.log[x.sid].r !== "done");
      if (hit) { S.log[hit.sid] = { r: act === "em-" ? "skip" : "done" }; save(); paint(true); }
    }
    else if (act === "info") showInfo(exNo);
    else if (act === "save") saveTraining();
    else if (act === "discard") discard();
  }

  /* ---------- Oeffnen und Schliessen ---------- */

  function lockPage(on) {
    const shell = document.querySelector(".shell");
    if (shell) shell.inert = on;
    document.documentElement.classList.toggle("wo-open", on);
  }

  function mount(screen) {
    if (UI) return;
    const root = document.createElement("div");
    root.className = "wo"; root.id = "workout"; root.dataset.tone = "work";
    root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", `Training: ${S.title}`);
    root.innerHTML = '<p class="wo-hint" role="status" hidden></p><div class="wo-in"></div><div class="wo-live" aria-live="polite"></div>';
    root.addEventListener("click", onClick);
    document.body.appendChild(root);
    UI = { root, screen, raf: 0, live: [], shownAt: 0, back: document.activeElement, timer: setInterval(tick, 200) };
    lockPage(true);
    if (!(history.state && history.state.workout)) pushState();         // nach dem Neuladen steht der Eintrag noch da
    paint();
    if (screen === "run") { keepAwake(); tick(); }
  }

  function close() {
    if (!UI) return;
    stopLoop(); clearInterval(UI.timer); endAudio(); letSleep();
    const { root, back } = UI;
    UI = null;
    root.remove(); lockPage(false);
    if (history.state && history.state.workout) { IGNORE_POP = true; history.back(); setTimeout(() => { IGNORE_POP = false; }, 1000); }
    if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
  }
  /** Nicht speichern. Waren schon Saetze gemacht, laesst sich ein Fehltipp noch zuruecknehmen. */
  function discard() {
    const s = S, some = doneCount() > 0;
    drop(); close(); renderTab("heute");
    if (some) toast({ kind: "info", key: "workout-weg", title: "Nicht gespeichert", text: s.title, undo: () => {
      if (UI) return;
      S = s; save(); mount("run");
    } });
  }

  async function open({ date, key } = {}) {
    if (UI || !canEdit()) return;
    const old = stored();
    if (old && old.date === date && old.key === key) {
      S = old;
      if (!S.finished && isTimedWork(cur()) && !S.wait && !S.hold && now() > S.at + cur().hi * 1000) S.wait = true;      // App war zu: ob er durchgehalten hat, weiss niemand
      mount("run"); return;
    }
    const u = findUnit(date, key);
    if (!u || !(canStart(u) || partLabel(u))) { toast({ kind: "warn", title: "Diese Einheit gibt es hier nicht mehr", text: "Schau unter Heute nach." }); return; }
    if (old && !(await confirmSheet({ title: `${old.title} läuft noch`, text: "Willst du es verwerfen und neu anfangen?", ok: "Neu anfangen", cancel: "Abbrechen", danger: true }))) return;
    if (old) drop();
    S = newState(u, date);
    if (!S.steps.length) { S = null; return; }
    mount("start");
  }

  function resumeCardHtml() {
    if (UI || !canEdit()) return "";
    const x = stored();
    if (!x) return "";
    const done = Object.values(x.log).filter(l => l.r === "done").length;
    return `<section class="card next-card wo-resume" id="wo-resume">
        <div class="next-head"><span>Training läuft</span><span class="next-until">${done} von ${x.total}</span></div>
        <div class="next-main"><span class="next-ic">${icon("play", 26)}</span><div><div class="next-title">${esc(x.title)}</div></div></div>
        <div class="next-actions"><button type="button" class="btn-big is-primary" data-workout="${esc(x.date)}|${esc(x.key)}">${icon("play", 20)}Weiter</button></div>
      </section>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-workout]");
    if (!b) return;
    const v = b.dataset.workout, cut = v.indexOf("|");
    e.preventDefault();
    open({ date: v.slice(0, cut), key: v.slice(cut + 1) });
  });

  window.Workout = { canStart, partLabel, open, resumeCardHtml, isOpen: () => !!UI, buildSteps, parseReps, parseRest };
})();
