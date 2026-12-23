/* ---------------------------------------------------------------------------
   Ernährung: Uhrzeiten und Mengen der Mahlzeiten (passend zu Training, Fahrt und Schicht),
   Essen beim Laufen, Beispiele mit angepassten Mengen, Nährwert-Listen.
   Nährwerte sind gerundete Richtwerte pro 100 g (gekocht bzw. roh wie angegeben).
   --------------------------------------------------------------------------- */

/** c = Kohlenhydrate, p = Eiweiß, f = Fett (g pro 100 g); piece = Gramm pro Stück; ml = Getränk */
const NUT_FOODS = {
  oats:        { name: "Haferflocken",             c: 59, p: 13,  f: 7 },
  muesli:      { name: "Müsli (ohne Zucker)",      c: 60, p: 11,  f: 7 },
  rice:        { name: "Reis (roh)",               c: 77, p: 7,   f: 0.6 },
  pasta:       { name: "Nudeln (roh)",             c: 72, p: 12,  f: 1.5 },
  couscous:    { name: "Couscous (roh)",           c: 73, p: 13,  f: 1.5 },
  potato:      { name: "Kartoffeln (roh)",         c: 17, p: 2,   f: 0.1 },
  bread:       { name: "Vollkornbrot",             c: 40, p: 8,   f: 2 },
  toast:       { name: "Toast oder Weißbrot",      c: 50, p: 8,   f: 2.5 },
  bun:         { name: "Brötchen",                 c: 55, p: 9,   f: 1.5, piece: 60, one: "Brötchen", many: "Brötchen" },
  wrap:        { name: "Vollkorn-Wrap",            c: 50, p: 9,   f: 7,   piece: 60, one: "Wrap", many: "Wraps" },
  banana:      { name: "Banane",                   c: 23, p: 1.1, f: 0.3, piece: 120, one: "Banane", many: "Bananen" },
  apple:       { name: "Apfel",                    c: 12, p: 0.3, f: 0.2, piece: 180, one: "Apfel", many: "Äpfel" },
  honey:       { name: "Honig",                    c: 82, p: 0.3, f: 0 },
  ricecake:    { name: "Reiswaffeln",              c: 80, p: 7,   f: 2.5 },
  juice:       { name: "Apfelsaft",                c: 11, p: 0.1, f: 0.1, ml: true },
  berries:     { name: "Beeren",                   c: 10, p: 0.8, f: 0.3 },
  dates:       { name: "Datteln",                  c: 65, p: 2,   f: 0.4 },
  lentils:     { name: "Linsen (trocken)",         c: 50, p: 24,  f: 1.5 },
  skyr:        { name: "Skyr",                     c: 4,  p: 11,  f: 0.2 },
  quark:       { name: "Magerquark",               c: 4,  p: 12,  f: 0.3 },
  cottage:     { name: "Hüttenkäse",               c: 3,  p: 12,  f: 4 },
  chicken:     { name: "Hähnchenbrust (roh)",      c: 0,  p: 23,  f: 1.5 },
  turkey:      { name: "Putenbrust (roh)",         c: 0,  p: 24,  f: 1 },
  turkeycut:   { name: "Putenbrust-Aufschnitt",    c: 0,  p: 22,  f: 2 },
  tuna:        { name: "Thunfisch (Dose, naturell)", c: 0, p: 24,  f: 1 },
  egg:         { name: "Ei",                       c: 0.7, p: 12.5, f: 9.5, piece: 60, one: "Ei", many: "Eier" },
  salmon:      { name: "Lachs (roh)",              c: 0,  p: 20,  f: 13 },
  fish:        { name: "Seelachs oder Kabeljau (roh)", c: 0, p: 17, f: 0.7 },
  shrimp:      { name: "Garnelen",                 c: 0,  p: 18,  f: 1 },
  beef:        { name: "Rinderhack (mager, roh)",  c: 0,  p: 21,  f: 5 },
  tofu:        { name: "Tofu",                     c: 1.5, p: 12, f: 6.5 },
  whey:        { name: "Eiweißpulver",             c: 5,  p: 78,  f: 6 },
  milk:        { name: "Milch (1,5 %)",            c: 4.8, p: 3.4, f: 1.5, ml: true },
  veg:         { name: "Gemüse",                   c: 4,  p: 2,   f: 0.3 },
  tomato:      { name: "Tomatensauce",             c: 6,  p: 1.5, f: 1 },
  oil:         { name: "Olivenöl",                 c: 0,  p: 0,   f: 100 },
  walnuts:     { name: "Walnüsse",                 c: 7,  p: 15,  f: 65 },
  cheese:      { name: "Käse (Gouda o. ä.)",       c: 0,  p: 25,  f: 27 },
  avocado:     { name: "Avocado",                  c: 2,  p: 2,   f: 15 },
  nutbutter:   { name: "Erdnussmus",               c: 12, p: 25,  f: 50 },
};

/** Beispiele je Mahlzeit. Mengen sind nur der Startpunkt, sie werden an das Ziel angepasst. togo = geht auch in der Brotdose */
const NUT_EXAMPLES = {
  breakfast: [
    { name: "Haferflocken mit Skyr und Banane", items: [["oats", 80], ["skyr", 250], ["banana", 120], ["walnuts", 20]] },
    { name: "Vollkornbrot mit Eiern und Hüttenkäse", items: [["bread", 120], ["egg", 180], ["cottage", 100], ["veg", 100]] },
    { name: "Müsli mit Quark und Beeren", togo: true, items: [["muesli", 80], ["quark", 250], ["berries", 100], ["walnuts", 15]] },
    { name: "Brötchen mit Putenbrust und Rührei", togo: true, items: [["bun", 120], ["turkeycut", 80], ["egg", 120], ["veg", 100]] },
    { name: "Porridge mit Eiweißpulver und Apfel", items: [["oats", 70], ["milk", 250], ["whey", 25], ["apple", 180], ["honey", 10]] },
  ],
  lunch: [
    { name: "Reis mit Hähnchen und Gemüse", items: [["rice", 90], ["chicken", 150], ["veg", 200], ["oil", 10]] },
    { name: "Nudeln mit Thunfisch und Tomatensauce", togo: true, items: [["pasta", 110], ["tuna", 150], ["tomato", 150], ["oil", 10]] },
    { name: "Kartoffeln mit Lachs und Gemüse", items: [["potato", 400], ["salmon", 130], ["veg", 200]] },
    { name: "Couscous mit Putenbrust und Gemüse", togo: true, items: [["couscous", 90], ["turkey", 150], ["veg", 200], ["oil", 10]] },
    { name: "Wrap mit Hähnchen, Salat und Avocado", togo: true, items: [["wrap", 120], ["chicken", 130], ["veg", 150], ["avocado", 50]] },
    { name: "Reispfanne mit Tofu und Gemüse", items: [["rice", 90], ["tofu", 200], ["veg", 200], ["oil", 10]] },
  ],
  snackPre: [
    { name: "Banane mit Honigtoast", items: [["banana", 150], ["toast", 60], ["honey", 15]] },
    { name: "Reiswaffeln mit Honig und Banane", items: [["ricecake", 40], ["honey", 20], ["banana", 120]] },
    { name: "Brötchen mit Honig und Banane", items: [["bun", 60], ["honey", 20], ["banana", 100]] },
    { name: "Haferbrei mit Banane und Honig", items: [["oats", 60], ["milk", 200], ["banana", 120], ["honey", 10]] },
  ],
  snackPost: [
    { name: "Skyr mit Haferflocken und Beeren", items: [["skyr", 250], ["oats", 40], ["berries", 100], ["honey", 10]] },
    { name: "Eiweißshake mit Milch und Banane", items: [["whey", 30], ["milk", 300], ["banana", 120], ["oats", 30]] },
    { name: "Quark mit Müsli und Apfel", items: [["quark", 250], ["muesli", 50], ["apple", 180]] },
    { name: "Brötchen mit Putenbrust und Skyr", items: [["bun", 60], ["turkeycut", 60], ["skyr", 200], ["apple", 180]] },
  ],
  snackGeneral: [
    { name: "Quark mit Beeren und Nüssen", items: [["quark", 250], ["berries", 100], ["walnuts", 15], ["honey", 10]] },
    { name: "Vollkornbrot mit Erdnussmus und Banane", items: [["bread", 80], ["nutbutter", 20], ["banana", 100], ["skyr", 150]] },
    { name: "Hüttenkäse mit Apfel und Walnüssen", items: [["cottage", 200], ["apple", 180], ["walnuts", 15], ["honey", 10]] },
  ],
  dinner: [
    { name: "Kartoffeln mit Rinderhack und Gemüse", items: [["potato", 350], ["beef", 150], ["veg", 200], ["oil", 10]] },
    { name: "Linsen-Pfanne mit Ei", togo: true, items: [["lentils", 100], ["egg", 120], ["veg", 150], ["oil", 10]] },
    { name: "Nudeln mit Hähnchen und Gemüse", togo: true, items: [["pasta", 100], ["chicken", 150], ["veg", 200], ["tomato", 100], ["oil", 10]] },
    { name: "Reis mit Seelachs und Brokkoli", items: [["rice", 90], ["fish", 180], ["veg", 250], ["oil", 10]] },
    { name: "Abendbrot mit Ei und Käse", togo: true, items: [["bread", 150], ["egg", 180], ["cheese", 30], ["veg", 150]] },
    { name: "Reis mit Garnelen und Gemüse", items: [["rice", 90], ["shrimp", 200], ["veg", 250], ["oil", 10]] },
  ],
};

/** Helfer-Listen: Portion, Gramm Kohlenhydrate bzw. Eiweiß, kcal */
const NUT_CARB_FOODS = [
  { name: "Reis (roh gewogen)", portion: "60 g", g: 46, kcal: 210 },
  { name: "Nudeln (roh gewogen)", portion: "70 g", g: 50, kcal: 245 },
  { name: "Kartoffeln (roh, geschält)", portion: "250 g", g: 43, kcal: 190 },
  { name: "Süßkartoffel (roh)", portion: "250 g", g: 50, kcal: 215 },
  { name: "Couscous (roh gewogen)", portion: "60 g", g: 44, kcal: 215 },
  { name: "Haferflocken", portion: "60 g", g: 35, kcal: 225 },
  { name: "Vollkornbrot", portion: "2 Scheiben (80 g)", g: 32, kcal: 190 },
  { name: "Brötchen", portion: "1 Stück (60 g)", g: 33, kcal: 160 },
  { name: "Banane", portion: "1 mittelgroße (120 g)", g: 27, kcal: 105 },
  { name: "Reiswaffeln", portion: "3 Stück (25 g)", g: 20, kcal: 95 },
  { name: "Honig", portion: "1 EL (20 g)", g: 16, kcal: 60 },
  { name: "Datteln", portion: "3 Stück (45 g)", g: 30, kcal: 125 },
  { name: "Rosinen oder Trockenfrüchte", portion: "30 g", g: 22, kcal: 90 },
  { name: "Sportgetränk (6 %)", portion: "500 ml", g: 30, kcal: 120 },
  { name: "Energiegel", portion: "1 Gel (40 g)", g: 22, kcal: 90 },
];
const NUT_PROTEIN_FOODS = [
  { name: "Magerquark", portion: "250 g", g: 30, kcal: 170 },
  { name: "Skyr", portion: "250 g", g: 27, kcal: 160 },
  { name: "Hähnchenbrust (roh gewogen)", portion: "150 g", g: 34, kcal: 165 },
  { name: "Thunfisch (Dose, naturell)", portion: "1 Dose (120 g)", g: 28, kcal: 130 },
  { name: "Eier", portion: "3 Stück", g: 20, kcal: 220 },
  { name: "Hüttenkäse", portion: "200 g", g: 24, kcal: 200 },
  { name: "Rinderhack (mager, roh)", portion: "150 g", g: 31, kcal: 205 },
  { name: "Lachs (roh)", portion: "150 g", g: 30, kcal: 310 },
  { name: "Tofu", portion: "200 g", g: 24, kcal: 240 },
  { name: "Eiweißpulver", portion: "1 Messlöffel (30 g)", g: 23, kcal: 120 },
  { name: "Linsen (trocken gewogen)", portion: "80 g", g: 19, kcal: 265 },
  { name: "Milch (1,5 %)", portion: "300 ml", g: 10, kcal: 140 },
  { name: "Putenbrust-Aufschnitt", portion: "100 g", g: 22, kcal: 105 },
];

const NUT_SLOTS = [
  { key: "breakfast", name: "Frühstück", min: 450 },
  { key: "lunch", name: "Mittagessen", min: 750 },
  { key: "snack", name: "Snack", min: 960 },
  { key: "dinner", name: "Abendessen", min: 1170 },
];
const NUT_MEAL_MIN = 20;               // so lange dauert eine Mahlzeit mindestens

const nutRound = (x, step) => Math.round(x / step) * step;

/* ---------- Einheiten mit Uhrzeit ---------- */

/** main = zaehlt fuers Essen (ab 25 min, ohne Mobility und Core); fasted = frueh und locker, vorher muss nichts gegessen werden */
function nutSessions(units) {
  return (units || []).filter(u => u.status !== "skipped").map(u => {
    const g = unitHourGroup(u), mins = Number(u.plannedDurationMin) || 0, start = unitStartMin(u);
    if (!g || start == null || mins <= 0) return null;
    const main = mins >= 25 && g !== "Mobility" && g !== "Core/Geräte", hard = mins >= 75 || g === "Ergo" || NUT_HARD_RE.test(`${u.name || ""} ${u.title || ""}`);
    const note = unitTimeInfo(u).note, fasted = main && ((/nüchtern/i.test(note) && !/nicht nüchtern/i.test(note)) || start < 8 * 60 || (start <= 8 * 60 + 30 && !hard));
    return { unit: u, name: unitTitle(u), group: g, start, end: start + mins, mins, main, hard, fasted };
  }).filter(Boolean).sort((a, b) => a.start - b.start);
}

/* ---------- Uhrzeiten der Mahlzeiten ----------
   Regeln, wichtigste zuerst: nie waehrend einer Einheit oder Fahrt; waehrend Schicht, Schule oder eines langen Termins nur "zum Mitnehmen", in einer Pruefung gar nicht;
   vor harten Einheiten gut 1,5 Stunden Abstand; bald nach dem Training essen; mindestens 2 Stunden zwischen den Mahlzeiten; moeglichst nah an den ueblichen Zeiten. */

/** Zwischen zwei Terminen bleibt keine Zeit fuer den Heimweg: dann isst er dort */
const nutStays = (a, b) => !!a && !!b && b.start - a.end >= 45 && a.to > b.from;

function nutBlocks(day, sessions) {
  const out = sessions.map(s => ({ from: s.start, to: s.end, kind: "train" })), way = wayTimes(day), away = awayBlocks(day.date).filter(b => b.start < 24 * 60);
  away.forEach((b, i) => {
    const end = b.end <= b.start ? 24 * 60 : b.end, back = b.end <= b.start ? 24 * 60 : b.to;
    const from = i === 0 && way.depart && b.it.kind !== "termin" ? Math.min(b.from, hmToMin(way.depart)) : b.from;
    const to = i === away.length - 1 && way.back && b.it.kind !== "termin" && hmToMin(way.back) > end ? Math.max(back, hmToMin(way.back)) : back;
    if (nutStays(away[i - 1], b)) out.push({ from: away[i - 1].end, to: b.start, kind: "gap", it: b.it });
    else if (from < b.start) out.push({ from, to: b.start, kind: "way" });
    const exam = /prüfung\b/i.test(b.it.title || "");                     // in einer Prüfung wird nicht gegessen, auch nicht nebenbei
    out.push({ from: b.start, to: end, kind: end - b.start >= 240 && !exam ? "long" : "way", it: b.it });
    if (to > end && !nutStays(b, away[i + 1])) out.push({ from: end, to, kind: "way" });
  });
  return out;
}

/** Beste vier Zeiten: [{min, togo, it}]; gerechnet ueber alle Moeglichkeiten im Viertelstunden-Raster */
function nutMealTimes(day, sessions, raceStart = null) {
  const blocks = nutBlocks(day, sessions), work = blocks.filter(b => b.kind === "long" || b.kind === "gap");
  const main = sessions.filter(s => s.main).concat(raceStart == null ? [] : { start: raceStart, end: 24 * 60, hard: true });      // vor dem Start essen wie vor einer harten Einheit
  const spots = [];
  for (let t = 5 * 60 + 30; t <= 22 * 60 + 45; t += 15) {
    const hit = blocks.filter(b => t < b.to && t + NUT_MEAL_MIN > b.from), long = hit.find(b => b.kind === "long"), gap = hit.find(b => b.kind === "gap");
    if (!hit.length) spots.push({ min: t, togo: false });
    else if (hit.length === 1 && long && t >= long.from + 45 && t + NUT_MEAL_MIN <= long.to - 30) spots.push({ min: t, togo: true, it: long.it });
    else if (hit.length === 1 && gap && t + NUT_MEAL_MIN <= gap.to - 15) spots.push({ min: t, togo: true, it: gap.it });
  }
  const cost = (slot, s) => {
    let c = Math.abs(s.min - slot.min) * (slot.key === "breakfast" && s.min < slot.min ? 1.3 : 1) + (s.togo ? (slot.key === "snack" ? 25 : 50) : 0);
    if (s.min < 390) c += (390 - s.min) * 2;
    if (s.min > 1290) c += (s.min - 1290) * 1.5;
    main.forEach(x => {
      const gap = x.start - s.min - NUT_MEAL_MIN;
      if (gap < 0) return;
      if (x.fasted) { c += 900; return; }
      const need = slot.key === "snack" ? (x.hard ? 60 : 40) : x.hard ? 100 : 60;
      if (gap < need) c += 40 + (need - gap) * 3;
    });
    return c;
  };
  const wait = (from, to) => main.reduce((c, x) => (x.end > from && x.end <= to && to - x.end > 75 ? c + Math.min(90, (to - x.end - 75) * 0.8) : c), 0);
  const solve = (maxTogo, minGap, second) => {
    let layer = spots.map(s => (s.togo && !maxTogo ? null : { cost: cost(NUT_SLOTS[0], s) + wait(0, s.min), togo: s.togo ? 1 : 0, path: [s] })).map(x => (x ? [x] : []));
    for (let i = 1; i < NUT_SLOTS.length; i++) {
      layer = spots.map((s, k) => {
        const best = {}, own = cost(NUT_SLOTS[i], s);
        for (let j = 0; j < k; j++) {
          const gap = s.min - spots[j].min;
          if (gap < minGap) break;
          layer[j].forEach(p => {
            const n = p.togo + (s.togo ? 1 : 0);
            if (n > maxTogo) return;
            const c = p.cost + own + (s.togo && p.togo ? second : 0) + wait(spots[j].min, s.min) + (gap < 165 ? 165 - gap : gap > 330 ? (gap - 330) * 0.5 : 0);
            if (!best[n] || c < best[n].cost) best[n] = { cost: c, togo: n, path: [...p.path, s] };
          });
        }
        return Object.values(best);
      });
    }
    const all = layer.flat().map(p => ({ ...p, cost: p.cost + (main.some(x => x.end > p.path[3].min && x.end < 21 * 60 + 30) ? 140 : 0) }));
    return all.sort((a, b) => a.cost - b.cost)[0] || null;
  };
  const second = work.some(b => b.to - b.from >= 450) || blocks.some(b => b.kind === "way" && b.to >= 21 * 60 + 30) ? 0 : 60;      // langer Tag oder spaet zu Hause: ruhig beides mitnehmen
  const hit = solve(raceStart != null ? 3 : work.length ? 2 : 0, 120, second) || solve(4, 120, 0) || solve(4, 75, 0);
  return hit ? hit.path : NUT_SLOTS.map(s => ({ min: s.min, togo: false }));
}

/** Essen und Trinken waehrend langer Laeufe (docs/TRAININGSREGELN.md: 30–60 g Kohlenhydrate und 300–600 ml je Stunde): {title, rows: [{label, text, carbs}], carbs, note} oder null */
const NUT_FUEL = {
  gel: { text: "1 Gel + 300 ml Sportgetränk", carbs: 40 },
  banana: { text: "1 Banane + 300 ml Sportgetränk", carbs: 45 },
  rice: { text: "3 Reiswaffeln + 500 ml Sportgetränk", carbs: 50 },
  more: { text: "1 Gel + 500 ml Sportgetränk", carbs: 52 },
  half: { text: "1 Gel + etwas Wasser", carbs: 22 },
};
function nutFuel(units, race = false) {
  const run = (units || []).find(u => u.type === "lauf" && u.status !== "skipped" && (Number(u.plannedDurationMin) >= 75 || /Backyard|Wettkampf|Simulation/i.test(u.name || "")));
  if (!run && !race) return null;
  const isRace = race || /Wettkampf/i.test(run.name || "");
  if (isRace || /Backyard|Simulation/i.test(run.name || "")) {
    const m = run && /(\d+) Runden/.exec(`${run.detail || ""} ${run.title || ""}`), laps = isRace ? null : m ? Number(m[1]) : Math.max(2, Math.round(Number(run.plannedDurationMin) / 60));
    const order = ["gel", "banana", "rice"], eat = laps ? laps - 1 : 0;
    const label = (i) => { const n = laps ? Array.from({ length: eat }, (_, k) => k + 1).filter(k => (k - 1) % 3 === i) : [i + 1, i + 4, i + 7]; return n.length ? `Nach Runde ${n.join(", ")}${laps ? "" : " …"}` : null; };
    const rows = order.map((k, i) => ({ label: label(i), ...NUT_FUEL[k] })).filter(r => r.label);
    let carbs = 0;
    for (let k = 0; k < eat; k++) carbs += NUT_FUEL[order[k % 3]].carbs;
    return { unit: run || null, race: isRace, title: "In jeder Pause", rows, carbs, note: `${isRace ? "Nur essen, was du kennst. " : "Üben wie am Renntag. "}Koffein erst in den späten Runden.` };
  }
  const mins = Number(run.plannedDurationMin), rows = [];
  for (let h = 1; (h - 1) * 60 < mins; h++) {
    const left = mins - (h - 1) * 60, f = left >= 45 ? (h >= 3 ? NUT_FUEL.more : NUT_FUEL.gel) : left >= 25 ? NUT_FUEL.half : null;
    if (f) rows.push({ label: `${h}. Stunde`, ...f });
  }
  return { unit: run, race: false, title: "Beim Lauf", rows, carbs: rows.reduce((s, r) => s + r.carbs, 0), note: "Alle 20 bis 30 Minuten ein bisschen. So lernt dein Magen für den Backyard." };
}

/** Vier Mahlzeiten eines Tages mit Uhrzeit, Gramm und Hinweis */
function nutSlots(day, sessions, c, raceStart = null) {
  const times = nutMealTimes(day, sessions, raceStart), main = sessions.filter(s => s.main).concat(raceStart == null ? [] : { race: true, start: raceStart, end: 24 * 60, hard: true }), big = c.load === "hart" || c.load === "sehr hart" || c.trainMin >= 60;
  const slots = NUT_SLOTS.map((s, i) => {
    const { min, it } = times[i], togo = times[i].togo && !isOnlineEvent(it), next = times[i + 1], prev = times[i - 1];
    const pre = main.find(x => !x.fasted && x.start > min && x.start - min <= 210 && !(next && next.min < x.start)), post = [...main].reverse().find(x => x.end <= min && min - x.end <= 135 && !(prev && prev.min >= x.end));
    const tag = pre && (!post || pre.hard) ? "pre" : post ? "post" : pre ? "pre" : null;
    return { ...s, min, time: minToHm(min), togo, it, tag, session: tag === "pre" ? pre : tag === "post" ? post : null };
  });
  const wC = [0.25, 0.3, 0.2, 0.25], wP = [0.25, 0.25, 0.25, 0.25], wF = [0.25, 0.3, 0.15, 0.3];
  slots.forEach((s, i) => {
    if (s.tag === "pre") { wC[i] += big ? 0.1 : 0.05; wF[i] *= 0.35; wP[i] *= 0.8; }
    if (s.tag === "post") { wC[i] += big ? 0.06 : 0.03; wP[i] *= 1.15; }
  });
  const split = (total, w) => { const t = w.reduce((a, b) => a + b, 0), out = w.map(x => Math.round(total * x / t)); out[1] += total - out.reduce((a, b) => a + b, 0); return out; };      // die Summe stimmt genau
  const nC = split(c.carbs - c.fuelCarbs, wC), nP = split(c.protein, wP), nF = split(c.fat, wF);
  return slots.map((s, i) => ({ ...s, carbs: nC[i], protein: nP[i], fat: nF[i], hint: nutSlotHint(s) }));
}

function nutSlotHint(s) {
  const x = s.session, out = [];
  if (s.it && !s.togo) out.push("Dein Termin ist online: Iss kurz in der Pause.");
  if (s.togo) out.push(s.it && s.it.kind === "arbeit" ? "Während der Schicht: zu Hause vorbereiten und mitnehmen." : "Unterwegs: zu Hause vorbereiten und mitnehmen.");
  if (s.tag === "pre") out.push(x.race ? `Vor dem Start um ${minToHm(x.start)}: viel Kohlenhydrate, wenig Fett und Rohkost. Nur, was du kennst.` : x.hard ? `Vor „${x.name}“ um ${minToHm(x.start)}: viel Kohlenhydrate, wenig Fett und Rohkost.` : `Vor „${x.name}“ um ${minToHm(x.start)}: leicht und normal essen.`);
  else if (s.tag === "post") out.push(`${x.fasted ? "Vorher reicht Wasser oder Kaffee. " : ""}Nach „${x.name}“ (bis ${minToHm(x.end)}): Eiweiß und Kohlenhydrate.`);
  return out.join(" ");
}

/* ---------- Beispiele mit angepassten Mengen ---------- */

const NUT_SIDES = {                    // Beilagen, wenn die normale Portion nicht reicht (keine Riesen-Teller)
  breakfast: ["juice", "banana", "bun"], lunch: ["juice", "banana", "bread"], dinner: ["bread", "juice", "banana"],
  snackPre: ["juice", "banana", "ricecake"], snackPost: ["banana", "juice", "bun"], snackGeneral: ["banana", "juice", "bread"],
};
const NUT_SIDE_G = { juice: 300, banana: 120, bun: 60, bread: 80, ricecake: 40 };

/** Mengen so anpassen, dass Kohlenhydrate, Eiweiss und Fett zur Mahlzeit passen; was fehlt, kommt als Beilage dazu. */
function nutScaleMeal(meal, slot, kind) {
  let items = meal.items.map(([key, g]) => ({ key, food: NUT_FOODS[key], g }));
  const type = (it) => (it.food.f >= 40 ? "fat" : it.food.c >= 15 ? "carb" : it.food.p >= 10 && it.food.c < 6 ? "prot" : "fix");
  const sum = (k, t) => items.reduce((s, it) => s + (!t || type(it) === t ? it.food[k] * it.g / 100 : 0), 0);
  const scale = (t, k, goal, lo, hi) => {
    const own = sum(k, t);
    if (own <= 0) return;
    const f = clamp((goal - (sum(k) - own)) / own, lo, hi);
    items = items.map(it => (type(it) === t ? { ...it, g: it.g * f } : it));
  };
  const snap = (it) => {
    if (!it.food.piece) return { ...it, g: Math.max(5, nutRound(it.g, it.g >= 100 ? 10 : 5)) };
    const n = Math.max(1, Math.round(it.g / it.food.piece));
    return { ...it, g: n * it.food.piece, pieces: n };
  };
  const add = (key, g) => {
    const old = items.find(it => it.key === key);
    if (old) old.g += g; else items.push({ key, food: NUT_FOODS[key], g });
    items = items.map(snap);
  };
  scale("carb", "c", slot.carbs, 0.4, 1.7);
  scale("prot", "p", slot.protein, 0.4, 1.8);
  items = items.map(snap);
  if (slot.protein - sum("p") >= 8) add("skyr", Math.min(250, nutRound((slot.protein - sum("p")) / 0.11, 50)));
  NUT_SIDES[kind].forEach(key => {
    const miss = slot.carbs - sum("c"), food = NUT_FOODS[key], per = food.c / 100, full = NUT_SIDE_G[key];
    if (miss < 12) return;
    const g = food.piece ? Math.min(2, Math.round(miss / (per * food.piece))) * food.piece : Math.min(full, nutRound(miss / per, food.ml ? 100 : 20));
    if (g > 0) add(key, g);
  });
  scale("fat", "f", slot.fat, 0.2, 2.5);
  items = items.map(snap);
  const fatMiss = slot.fat - sum("f");
  if (fatMiss >= 6) { if (kind === "lunch" || kind === "dinner") add("oil", Math.min(20, nutRound(fatMiss, 5))); else add("walnuts", Math.min(40, nutRound(fatMiss / 0.65, 5))); }
  const c = Math.round(sum("c")), p = Math.round(sum("p")), f = Math.round(sum("f"));
  return { name: meal.name, items, c, p, f, kcal: Math.round((c * 4 + p * 4 + f * 9) / 10) * 10 };
}
const nutItemText = (it) => (it.pieces ? `${it.pieces} ${it.pieces === 1 ? it.food.one : it.food.many}` : `${fmtNum(it.g, 0)} ${it.food.ml ? "ml" : "g"} ${it.food.name}`);

function nutExampleKey(slot) {
  if (slot.key === "snack") return slot.tag === "pre" ? "snackPre" : slot.tag === "post" ? "snackPost" : "snackGeneral";
  return slot.key;
}
/** Zwei Beispiele, die jeden Tag wechseln */
function nutExamples(slot, dateIso) {
  const kind = nutExampleKey(slot), all = NUT_EXAMPLES[kind], fits = slot.togo ? all.filter(m => m.togo) : all, list = fits.length ? fits : all;
  const n = Math.abs(daysBetweenIso("2026-12-01", dateIso)) * 2 + NUT_SLOTS.findIndex(s => s.key === slot.key);
  return [...new Set([list[n % list.length], list[(n + 1) % list.length]])].map(m => nutScaleMeal(m, slot, kind));
}
