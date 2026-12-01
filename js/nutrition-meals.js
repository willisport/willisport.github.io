/* ---------------------------------------------------------------------------
   Ernährung: Mahlzeiten-Slots (passend zum Training), Beispiel-Mahlzeiten mit
   automatisch angepassten Mengen, Kohlenhydrat- und Eiweiß-Helfer.
   Nährwerte sind gerundete Richtwerte pro 100 g (gekocht bzw. roh wie angegeben).
   --------------------------------------------------------------------------- */

/** c = Kohlenhydrate, p = Eiweiß, f = Fett (g pro 100 g); piece = Gramm pro Stück */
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
  milk:        { name: "Milch (1,5 %)",            c: 4.8, p: 3.4, f: 1.5 },
  veg:         { name: "Gemüse",                   c: 4,  p: 2,   f: 0.3 },
  tomato:      { name: "Tomatensauce",             c: 6,  p: 1.5, f: 1 },
  oil:         { name: "Olivenöl",                 c: 0,  p: 0,   f: 100 },
  walnuts:     { name: "Walnüsse",                 c: 7,  p: 15,  f: 65 },
  cheese:      { name: "Käse (Gouda o. ä.)",       c: 0,  p: 25,  f: 27 },
  avocado:     { name: "Avocado",                  c: 2,  p: 2,   f: 15 },
  nutbutter:   { name: "Erdnussmus",               c: 12, p: 25,  f: 50 },
};

/** Beispiele je Slot-Typ. Mengen sind nur der Startpunkt, sie werden auf das Slot-Ziel skaliert. */
const NUT_EXAMPLES = {
  breakfast: [
    { name: "Haferflocken mit Skyr und Banane", items: [["oats", 80], ["skyr", 250], ["banana", 120], ["walnuts", 20]] },
    { name: "Vollkornbrot mit Eiern und Hüttenkäse", items: [["bread", 120], ["egg", 180], ["cottage", 100], ["veg", 100]] },
    { name: "Müsli mit Quark und Beeren", items: [["muesli", 80], ["quark", 250], ["berries", 100], ["walnuts", 15]] },
    { name: "Brötchen mit Putenbrust und Rührei", items: [["bun", 120], ["turkeycut", 80], ["egg", 120], ["veg", 100]] },
    { name: "Porridge mit Eiweißpulver und Apfel", items: [["oats", 70], ["milk", 250], ["whey", 25], ["apple", 180], ["honey", 10]] },
  ],
  lunch: [
    { name: "Reis mit Hähnchen und Gemüse", items: [["rice", 90], ["chicken", 150], ["veg", 200], ["oil", 10]] },
    { name: "Nudeln mit Thunfisch und Tomatensauce", items: [["pasta", 110], ["tuna", 150], ["tomato", 150], ["oil", 10]] },
    { name: "Kartoffeln mit Lachs und Gemüse", items: [["potato", 400], ["salmon", 130], ["veg", 200]] },
    { name: "Couscous mit Putenbrust und Gemüse", items: [["couscous", 90], ["turkey", 150], ["veg", 200], ["oil", 10]] },
    { name: "Wrap mit Hähnchen, Salat und Avocado", items: [["wrap", 120], ["chicken", 130], ["veg", 150], ["avocado", 50]] },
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
    { name: "Linsen-Pfanne mit Ei", items: [["lentils", 100], ["egg", 120], ["veg", 150], ["oil", 10]] },
    { name: "Nudeln mit Hähnchen und Gemüse", items: [["pasta", 100], ["chicken", 150], ["veg", 200], ["tomato", 100], ["oil", 10]] },
    { name: "Reis mit Seelachs und Brokkoli", items: [["rice", 90], ["fish", 180], ["veg", 250], ["oil", 10]] },
    { name: "Abendbrot mit Ei und Käse", items: [["bread", 150], ["egg", 180], ["cheese", 30], ["veg", 150]] },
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
  { key: "breakfast", name: "Frühstück", time: "07:30", min: 450 },
  { key: "lunch", name: "Mittagessen", time: "12:30", min: 750 },
  { key: "snack", name: "Snack", time: "16:00", min: 960 },
  { key: "dinner", name: "Abendessen", time: "19:30", min: 1170 },
];

const nutHm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };
const nutFmtHm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const nutRound = (x, step) => Math.round(x / step) * step;

/** Einheiten des Tages mit Uhrzeit (nur echte Einheiten ab 25 Minuten, ohne Mobility/Core). */
function nutSessions(units) {
  return (units || []).filter(u => u.status !== "skipped").map(u => {
    const g = typeof unitHourGroup === "function" ? unitHourGroup(u) : null;
    if (!g || g === "Mobility" || g === "Core/Geräte") return null;
    const mins = Number(u.plannedDurationMin || 0);
    const t = typeof unitTimeInfo === "function" ? unitTimeInfo(u).time : null;
    if (!t || mins < 25) return null;
    const start = nutHm(t);
    return { name: u.title || u.name, start, end: start + mins, mins };
  }).filter(Boolean).sort((a, b) => a.start - b.start);
}

/** Vier Mahlzeiten mit Gramm-Zielen. Slots vor/nach einer Einheit bekommen eine Markierung und eine andere Verteilung. */
function nutSlots(units, c) {
  const sessions = nutSessions(units);
  const big = c.load === "hart" || c.load === "sehr hart" || c.trainMin >= 60;
  const slots = NUT_SLOTS.map(s => {
    const pre = sessions.find(x => x.start - s.min >= 45 && x.start - s.min <= 180);
    const post = [...sessions].reverse().find(x => s.min - x.end >= 0 && s.min - x.end <= 150);
    let tag = null, session = null;
    if (pre && (!post || pre.start - s.min <= 120)) { tag = "pre"; session = pre; }
    else if (post) { tag = "post"; session = post; }
    let min = s.min;
    if (tag === "pre") min = Math.round((session.start - 100) / 15) * 15;          // ca. 1,5 Stunden vor der Einheit
    else if (tag === "post") min = Math.round((session.end + 40) / 15) * 15;       // kurz nach der Einheit
    return { ...s, tag, session, min, time: nutFmtHm(min) };
  });
  const wC = [0.25, 0.3, 0.2, 0.25], wP = [0.25, 0.25, 0.25, 0.25], wF = [0.25, 0.3, 0.15, 0.3];
  slots.forEach((s, i) => {
    if (s.tag === "pre") { wC[i] += big ? 0.1 : 0.05; wF[i] *= 0.35; wP[i] *= 0.8; }
    if (s.tag === "post") { wC[i] += big ? 0.06 : 0.03; wP[i] *= 1.15; }
  });
  const norm = (w) => { const t = w.reduce((a, b) => a + b, 0); return w.map(x => x / t); };
  const nC = norm(wC), nP = norm(wP), nF = norm(wF);
  return slots.map((s, i) => ({
    ...s,
    carbs: Math.round(c.carbs * nC[i]), protein: Math.round(c.protein * nP[i]), fat: Math.round(c.fat * nF[i]),
    note: s.tag === "pre"
      ? `Vor der Einheit (${s.session.name} um ${nutFmtHm(s.session.start)}): viel Kohlenhydrate, wenig Fett und Ballaststoffe, damit der Magen ruhig bleibt.`
      : s.tag === "post"
        ? `Nach der Einheit (${s.session.name} bis ${nutFmtHm(s.session.end)}): Kohlenhydrate und Eiweiß, möglichst in den ersten 1–2 Stunden.`
        : "",
  }));
}

/** Menge der Zutaten so skalieren, dass Kohlenhydrate und Eiweiß zum Slot passen. */
function nutScaleMeal(meal, slot) {
  let items = meal.items.map(([key, g]) => ({ key, food: NUT_FOODS[key], g }));
  const kind = (it) => (it.food.c >= 15 ? "carb" : (it.food.p >= 15 && it.food.c < 6 ? "prot" : "fix"));
  const sum = (arr, k) => arr.reduce((s, it) => s + it.food[k] * it.g / 100, 0);
  const cBase = sum(items, "c");
  const cCarbItems = sum(items.filter(it => kind(it) === "carb"), "c");
  const fc = Math.max(0.5, Math.min(1.6, (slot.carbs - (cBase - cCarbItems)) / Math.max(cCarbItems, 1)));
  items = items.map(it => (kind(it) === "carb" ? { ...it, g: it.g * fc } : it));
  const pBase = sum(items, "p");
  const pProtItems = sum(items.filter(it => kind(it) === "prot"), "p");
  const fp = Math.max(0.5, Math.min(2.2, (slot.protein - (pBase - pProtItems)) / Math.max(pProtItems, 1)));
  items = items.map(it => (kind(it) === "prot" ? { ...it, g: it.g * fp } : it));
  items = items.map(it => {
    if (it.food.piece) { const n = Math.max(1, Math.round(it.g / it.food.piece)); return { ...it, g: n * it.food.piece, pieces: n }; }
    return { ...it, g: Math.max(5, nutRound(it.g, 5)) };
  });
  const c = Math.round(sum(items, "c")), p = Math.round(sum(items, "p")), f = Math.round(sum(items, "f"));
  return { name: meal.name, items, c, p, f, kcal: Math.round((c * 4 + p * 4 + f * 9) / 10) * 10 };
}

function nutExampleKey(slot) {
  if (slot.key === "snack") return slot.tag === "pre" ? "snackPre" : slot.tag === "post" ? "snackPost" : "snackGeneral";
  return slot.key;
}

function nutSlotsCardHtml(slots, c) {
  const anyTag = slots.some(s => s.tag);
  return `
      <div class="card">
        <div class="card-head"><span class="card-title">Verteilung über den Tag</span><span class="card-note">Gramm je Mahlzeit, grob</span></div>
        <div class="nut-meals">
          ${slots.map(s => `
            <div class="nut-meal">
              <div class="nut-meal-name">${escapeHtml(s.name)} <span class="card-note">ca. ${s.time} Uhr</span>${s.tag === "pre" ? ' <span class="nut-tag nut-tag-pre">vor der Einheit</span>' : s.tag === "post" ? ' <span class="nut-tag nut-tag-post">nach der Einheit</span>' : ""}</div>
              <div class="nut-meal-vals"><span><b>${s.carbs}</b> g Kohlenhydrate</span><span><b>${s.protein}</b> g Eiweiß</span><span><b>${s.fat}</b> g Fett</span></div>
              ${s.note ? `<div class="card-note" style="margin-top:6px;">${escapeHtml(s.note)}</div>` : ""}
            </div>`).join("")}
        </div>
        <div class="card-note" style="margin-top:10px;">${anyTag
          ? "Die Mahlzeiten richten sich nach den Uhrzeiten deiner Einheiten: Vor einer Einheit mehr Kohlenhydrate und wenig Fett, danach Eiweiß dazu."
          : "Heute keine Einheit mit Uhrzeit, deshalb gleichmäßig verteilt."}
          Kohlenhydrate, die du während des Trainings isst (Gel, Riegel, Getränk), zählen mit.</div>
      </div>`;
}

function nutExamplesCardHtml(slots, dateIso) {
  const dayIdx = Math.floor(new Date((dateIso || "2026-12-01") + "T12:00:00").getTime() / 86400000);
  const sections = slots.map((s, si) => {
    const key = nutExampleKey(s);
    const list = NUT_EXAMPLES[key] || [];
    const picks = list.length <= 2 ? list : [list[(dayIdx * 2 + si) % list.length], list[(dayIdx * 2 + si + 1) % list.length]];     // wechselt jeden Tag
    const meals = picks.map(m => nutScaleMeal(m, s));
    return `
      <div class="nut-ex-slot">
        <div class="nut-meal-name">${escapeHtml(s.name)} <b>ca. ${s.time} Uhr</b> <span class="card-note">Ziel ca. ${s.carbs} g Kohlenhydrate · ${s.protein} g Eiweiß · ${s.fat} g Fett</span>${s.tag === "pre" ? ' <span class="nut-tag nut-tag-pre">vor der Einheit</span>' : s.tag === "post" ? ' <span class="nut-tag nut-tag-post">nach der Einheit</span>' : ""}</div>
        <div class="nut-ex-grid">
          ${meals.map(m => `
            <div class="nut-ex">
              <div class="nut-ex-title">${escapeHtml(m.name)}</div>
              <ul class="nut-ex-items">${m.items.map(it => `<li>${it.pieces ? `${it.pieces} ${it.pieces === 1 ? it.food.one : it.food.many}` : `${it.g} g ${escapeHtml(it.food.name)}`}</li>`).join("")}</ul>
              <div class="nut-ex-sum"><b>${m.c}</b> g KH · <b>${m.p}</b> g Eiweiß · <b>${m.f}</b> g Fett · ${m.kcal} kcal</div>
              ${m.c < s.carbs * 0.85 ? `<div class="card-note" style="margin-top:4px; color:var(--amber);">Es fehlen noch ca. ${s.carbs - m.c} g Kohlenhydrate: ergänze zum Beispiel eine Banane, Honig oder ein Sportgetränk.</div>` : ""}
            </div>`).join("")}
        </div>
      </div>`;
  }).join("");
  return `
      <div class="card">
        <div class="card-head"><span class="card-title">Beispiel-Mahlzeiten</span><span class="card-note">Mengen passen sich dem Ziel von heute an</span></div>
        <div class="stack" style="gap:16px;">${sections}</div>
        <div class="card-note" style="margin-top:12px;">Das sind nur Beispiele. Tausche Zutaten frei aus, solange Kohlenhydrate und Eiweiß ungefähr stimmen. Fett ergänzt du mit dem Fett-Helfer.</div>
      </div>`;
}

function nutHelperCardHtml(title, note, foods, unitLabel, goalText) {
  return `
      <div class="card">
        <div class="card-head"><span class="card-title">${escapeHtml(title)}</span><span class="card-note">${escapeHtml(goalText)}</span></div>
        <div class="card-note" style="margin-bottom:10px;">${escapeHtml(note)}</div>
        <div class="nut-fats">
          ${foods.map(f => `
            <div class="nut-fat">
              <div><b>${escapeHtml(f.name)}</b><div class="card-note">${escapeHtml(f.portion)} · ${f.kcal} kcal</div></div>
              <span class="nut-fat-g" style="color:${unitLabel.color};">${f.g} g</span>
            </div>`).join("")}
        </div>
      </div>`;
}
