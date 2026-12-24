/* ---------------------------------------------------------------------------
   Saetze an den Coach verstehen: Frage, Aenderung oder unklar? Feste Regeln statt KI.

   Grundsaetze:
   - Fragen, Verneinungen ("bin nicht krank") und Unsicheres ("vielleicht", "wenn") aendern nie etwas.
   - Eine erkannte Aenderung ist nur ein Vorschlag { say, title, lines, warn, alts, run }. Gespeichert wird erst mit run(),
     und das ruft nur der Knopf "Ja, ändern" auf (js/coach.js).
   - Einzelne Tage werden auf der Seite geaendert (ausfallen lassen, verschieben). Der Planer wuerde dafuer die ganze Woche umwerfen.

   Antwort ohne Aenderung: { answer: { lines: [Text | [Uhrzeit, Text]], chips: [Text | {label, tab}] } }
   --------------------------------------------------------------------------- */

const PC_WD = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"];
const PC_MONTHS = ["januar", "februar", "maerz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const PC_NUM = { ein: 1, eine: 1, einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, vierzehn: 14 };
const PC_FIX = { kien: "kein", kiene: "keine", keien: "keinen", keinn: "kein", heut: "heute", huete: "heute", moregn: "morgen", morgn: "morgen", mrogen: "morgen", uebermorgn: "uebermorgen",
  wochende: "wochenende", wochenend: "wochenende", trainig: "training", traning: "training", trainign: "training", krnak: "krank", kranck: "krank", gesudn: "gesund", gesun: "gesund", sonnabend: "samstag",
  hab: "habe", gehts: "geht es", gibts: "gibt es", wars: "war es", bins: "bin es", hatt: "hat", nich: "nicht", net: "nicht", ned: "nicht", nix: "nichts", gepennt: "geschlafen", gepoft: "geschlafen", pennen: "schlafen", bissl: "bisschen", bissle: "bisschen", nem: "einem", nen: "einen", ne: "eine", mim: "mit dem" };

const pcAnswer = (lines, chips = []) => ({ answer: { lines: [].concat(lines), chips } });
const pcDay = (iso) => `${weekdayNameOf(iso)}, ${fmtDateShort(iso)}`;
const pcDayShort = (iso) => `${WEEKDAYS_SHORT[weekdayNameOf(iso)]} ${fmtDateShort(iso)}`;
/** So kann man den Tag selbst schreiben: "heute", "morgen", "Freitag", "15.01." */
function pcDateWord(iso) {
  const n = daysBetweenIso(isoToday(), iso);
  return n === 0 ? "heute" : n === 1 ? "morgen" : n > 1 && n < 7 ? weekdayNameOf(iso) : fmtDateShort(iso);
}
/** "Freitag, 08.01." / "Samstag, 09.01. und Sonntag, 10.01." / "Donnerstag, 07.01. bis Samstag, 09.01." */
function pcDays(dates, word = pcDay) {
  const l = [...dates].sort(), run = l.length > 2 && daysBetweenIso(l[0], l[l.length - 1]) === l.length - 1;
  return run ? `${word(l[0])} bis ${word(l[l.length - 1])}` : l.length > 1 ? `${l.slice(0, -1).map(word).join(", ")} und ${word(l[l.length - 1])}` : word(l[0]);
}
/** Dasselbe zum Zuruecktippen: "Donnerstag bis Samstag", "Freitag" */
const pcSayDays = (dates) => (dates.length > 6 ? `Vom ${fmtDateShort(dates[0])} bis ${fmtDateShort(dates[dates.length - 1])}` : pcCap(pcDays(dates, (d) => pcDateWord(d))));
const pcCap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------- Text vereinheitlichen ---------- */

/** Abstand zweier Woerter; ein Buchstabendreher zaehlt als ein Fehler. */
function pcTypos(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

function pcWord(w) {
  if (PC_FIX[w]) return PC_FIX[w];
  const m = w.match(/^(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)(s|abends?|morgens?|frueh|vormittags?|nachmittags?|mittags?)$/);
  if (m) return m[2] === "s" ? `jeden ${m[1]}` : `${m[1]} ${m[2].replace(/s$/, "")}`;      // "freitags", "Freitagabend"
  if (w.length >= 5 && w.length <= 11 && !PC_WD.includes(w)) return PC_WD.find(d => pcTypos(w, d) === 1) || w;
  return w;
}

/** Kleinschreibung, keine Umlaute, Tippfehler weg. "5,5" wird "5_5", damit es kein Datum (5.5.) ist. */
function pcNorm(raw) {
  let t = String(raw || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[!"„“”'’()…]/g, " ").replace(/(\d),(\d)/g, "$1_$2").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  t = t.replace(/[a-z]+/g, pcWord).replace(/\bkrank(ge|en)?(schrieben|schreibung|schein)\b/g, "krank geschrieben").replace(/\b(leicht )?erhoehte temperatur\b/g, "fieber");
  t = t.replace(/\b(mo|di|mi|do|fr|sa)\b\.?/g, (_, k) => PC_WD[["mo", "di", "mi", "do", "fr", "sa"].indexOf(k)]);
  // "so" ist meistens kein Sonntag: nur nach einem anderen Wochentag, nach "am" oder direkt vor "frei", "kein", einer Einheit ...
  t = t.replace(/(montag|dienstag|mittwoch|donnerstag|freitag|samstag)(\s*(?:und|bis|[,/+-])\s*)so\b/g, "$1$2sonntag")
    .replace(/\bam so\b/g, "am sonntag").replace(/^so\b\.?(?=\s+(frei|kein|lauf|langer|rad|ruhetag|emom|training|\d))/, "sonntag");
  return t.replace(/(montag|dienstag|mittwoch|donnerstag|freitag|samstag)\s*[/+]\s*(?=[a-z]*(tag|woch)\b)/g, "$1 und ").replace(/\s+/g, " ").trim();
}

/* ---------- Tage und Uhrzeiten ---------- */

const PC_FEASTS = [[/\b(heiligabend|heilig ?abend)\b/g, 12, 24], [/\b(1\.?|ersten?r?) weihnachts(feier)?tag\b/g, 12, 25], [/\b(2\.?|zweiten?r?) weihnachts(feier)?tag\b/g, 12, 26], [/\bsilvester\b/g, 12, 31], [/\bneujahr(stag)?\b/g, 1, 1]];
const pcWdIndex = (iso) => (new Date(iso + "T12:00:00").getDay() + 6) % 7;
function pcIsoOrNull(y, m, d) {
  const x = new Date(y, m - 1, d, 12);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? `${y}-${dpPad(m)}-${dpPad(d)}` : null;
}

/** Ersetzt jede Tagesangabe durch @2027-01-08@ und jede Uhrzeit durch #18:30#. opts.back: "Montag" meint den letzten Montag ("seit Montag").
    -> { text, dates, invalid: [Text], weekOnly } */
function pcDates(norm, today = isoToday(), opts = {}) {
  let t = ` ${norm} `;
  const invalid = [], tok = (iso) => ` @${iso}@ `, monday = isoMondayOf(today);
  const num = (x) => PC_NUM[x] || Number(x) || 0;
  let weekOnly = false;

  t = t.replace(/\b(?:um |gegen |ab )?(\d{1,2})(?:[:._](\d{2}))?\s*uhr(?:\s*(\d{2})\b)?/g, (m, h, a, b) => (+h < 24 && +(a || b || 0) < 60 ? ` #${dpPad(+h)}:${a || b || "00"}# ` : m))
    .replace(/\b(?:um |gegen |ab )?(\d{1,2}):(\d{2})\b/g, (m, h, a) => (+h < 24 && +a < 60 ? ` #${dpPad(+h)}:${a}# ` : m))
    .replace(/\bum (\d{1,2})\b(?!\s*(km|min|\.|prozent|%))/g, (m, h) => (+h < 24 ? ` #${dpPad(+h)}:00# ` : m));
  t = t.replace(/\b(guten|gute|jeden|am) morgen\b/g, " ").replace(/\b(heute|gestern|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag) (morgen|frueh|vormittag|mittag|nachmittag|abend|nacht)\b/g, "$1")
    .replace(/\bmorgen (frueh|vormittag|mittag|nachmittag|abend)\b/g, "morgen");

  // "12.-14.01.", "vom 12. bis 14. Februar", "12., 13. und 14. Januar": der Monat gilt auch fuer die Tage davor
  const both = new RegExp(`(?<![.:\\d])\\b(\\d{1,2})\\.?\\s*(bis zum|bis|-|und|,|/)\\s*(?=(\\d{1,2})(?:\\.\\s?(\\d{1,2})(?:\\.\\s?(\\d{4}))?(?![\\d:]|\\s*(?:km|uhr|h\\b|min))|\\.? (${PC_MONTHS.join("|")})(?: (\\d{4}))?))`, "g");
  for (let i = 0; i < 3; i++) t = t.replace(both, (m, a, sep, b, mon, y1, name, y2) => {
    const k = name ? PC_MONTHS.indexOf(name) + 1 : +mon, y = y1 || y2;
    if (k < 1 || k > 12 || +a < 1 || +a > 31) return m;
    return `${a}.${+a > +b ? (k === 1 ? 12 : k - 1) : k}.${y ? (+a > +b && k === 1 ? y - 1 : y) : ""} ${sep} `;
  });
  PC_FEASTS.forEach(([re, mon, d]) => { t = t.replace(re, () => { let y = +today.slice(0, 4); const at = () => pcIsoOrNull(y, mon, d); if (opts.back && at() > today) y--; else if (!opts.back && at() < today) y++; return tok(at()); }); });

  const dmy = (m, d, mon, y) => {
    let year = y ? (y.length === 2 ? 2000 + +y : +y) : +today.slice(0, 4), iso = pcIsoOrNull(year, mon, +d);
    if (!iso && !y && mon === 2 && +d === 29) iso = pcIsoOrNull(year + 1, mon, +d);
    if (!iso) { invalid.push(m.trim()); return " "; }
    if (!y && !opts.back && iso < isoAddDays(today, -60)) iso = pcIsoOrNull(year + 1, mon, +d) || iso;
    if (!y && opts.back && iso > today) iso = pcIsoOrNull(year - 1, mon, +d) || iso;
    return tok(iso);
  };
  t = t.replace(/\b(\d{1,2})\.\s?(\d{1,2})(?:\.\s?(\d{4}|\d{2})?)?(?![\d:]|\s*(km|kilo\w*|kg|k\b|uhr|h\b|min|std|stunden|prozent|%|x\b|l\b|liter|grad|euro|watt))/g, (m, d, mon, y) => (+mon >= 1 && +mon <= 12 && +d >= 1 ? dmy(m, d, +mon, y) : (invalid.push(m.trim()), " ")));
  t = t.replace(new RegExp(`\\b(\\d{1,2})\\.?(?:ten|ter)? (${PC_MONTHS.join("|")})(?: (\\d{4}))?\\b`, "g"), (m, d, mon, y) => dmy(m, d, PC_MONTHS.indexOf(mon) + 1, y));

  const run = (from, n) => Array.from({ length: n }, (_, i) => tok(isoAddDays(from, i))).join("");
  t = t.replace(/\b(?:die |in den |fuer die )?(?:naechsten|kommenden) (\w+) tagen?\b/g, (m, n) => (num(n) > 1 && num(n) < 31 ? run(today, num(n)) : m))
    .replace(/\b(?:den |der |die )?(?:rest der|restliche[rn]?|rest dieser) woche\b/g, () => run(today, 7 - pcWdIndex(today)));

  t = t.replace(/\b(?:heute )?in (\w+) tagen?\b/g, (m, n) => (num(n) ? tok(isoAddDays(today, num(n))) : m))
    .replace(/\b(seit|vor) (\w+) tag(en)?\b/g, (m, a, n) => (num(n) ? `${a} ${tok(isoAddDays(today, -num(n)))}` : m))
    .replace(/\b(seit|vor) (\w+) wochen?\b/g, (m, a, n) => (num(n) ? `${a} ${tok(isoAddDays(today, -7 * num(n)))}` : m))
    .replace(/\bheute in (\w+) wochen?\b/g, (m, n) => (num(n) ? tok(isoAddDays(today, 7 * num(n))) : m));

  // "naechste Woche Mittwoch": gilt fuer alle Wochentage im Satz; ohne Wochentag ist die ganze Woche gemeint
  let base = null;
  const hasDay = new RegExp(`\\b(${PC_WD.join("|")}|wochenende)\\b`).test(t);
  t = t.replace(/\b(?:in der |in den |in |die |der )?(dieser|diese|naechster|naechste|naechsten|kommende[rn]?|uebernaechste[rn]?|letzte[rn]?|vergangene[rn]?) woche\b|\bin (\w+) wochen?\b/g, (m, w, n) => {
    const k = n ? num(n) : /^dies/.test(w) ? 0 : /^ueber/.test(w) ? 2 : /^(letzt|vergangen)/.test(w) ? -1 : 1;
    if (n && !k) return m;
    base = isoAddDays(monday, 7 * k);
    if (hasDay) return " ";
    if (n) return tok(isoAddDays(today, 7 * k));
    weekOnly = true;
    return Array.from({ length: 7 }, (_, i) => tok(isoAddDays(base, i))).join("");
  });
  t = t.replace(/\b(naechste[sn]? |kommende[sn]? |dieses |diesem |ganze |das |am )*wochenende\b/g, (m) => {
    const next = /naechst/.test(m) && !base, b = base || (next ? isoAddDays(monday, 7) : monday);
    return [5, 6].map(i => isoAddDays(b, i)).filter(d => base || d >= today || opts.back).map(tok).join("");
  });
  t = t.replace(/\buebermorgen\b/g, tok(isoAddDays(today, 2))).replace(/\bvorgestern\b/g, tok(isoAddDays(today, -2))).replace(/\bgestern\b/g, tok(isoAddDays(today, -1)))
    .replace(/\bmorgen\b/g, tok(isoAddDays(today, 1))).replace(/\bheute\b/g, tok(today));
  let prevDay = null;                                                 // "Montag und Dienstag": der zweite Tag liegt nach dem ersten
  t = t.replace(new RegExp(`\\b(?:(uebernaechste[nr]?|naechste[nr]?|kommende[nr]?|diese[nr]?|letzte[nmr]?|vergangene[nr]?|vorige[nr]?) )?(${PC_WD.join("|")})\\b`, "g"), (m, mod, wd, at, all) => {
    const i = PC_WD.indexOf(wd);
    if (base) return tok(isoAddDays(base, i));
    let diff = (i - pcWdIndex(today) + 7) % 7;
    if (opts.back || /^(letzt|vergangen|vorig)/.test(mod || "")) return tok(isoAddDays(today, diff === 0 ? (/^(letzt|vergangen|vorig)/.test(mod || "") ? -7 : 0) : diff - 7));
    if (diff === 0 && /^(naechst|kommend|uebern)/.test(mod || "")) diff = 7;
    if (/^uebern/.test(mod || "")) diff += 7;
    let iso = isoAddDays(today, diff);
    if (prevDay && iso < prevDay.iso && /^(\s|,|-|und|bis|zum|sowie)*$/.test(all.slice(prevDay.end, at))) iso = isoAddDays(iso, 7);
    prevDay = { iso, end: at + m.length };
    return tok(iso);
  });
  t = t.replace(/\b(am|auf den|vom|bis zum|bis) (\d{1,2})\.(?!\d)/g, (m, p, d) => {                         // "am 15."
    let y = +today.slice(0, 4), mo = +today.slice(5, 7), iso = pcIsoOrNull(y, mo, +d);
    if (!iso || iso < today) { mo = mo === 12 ? 1 : mo + 1; if (mo === 1) y++; iso = pcIsoOrNull(y, mo, +d); }
    if (!iso) { invalid.push(`${d}.`); return " "; }
    return `${p} ${tok(iso)}`;
  });

  // Zeitraeume: "vom A bis B", "bis B"
  const span = (a, b) => {
    const n = daysBetweenIso(a, b);
    if (n < 0) { invalid.push(`${fmtDateShort(a)} bis ${fmtDateShort(b)}`); return " "; }
    return Array.from({ length: Math.min(n, 30) + 1 }, (_, i) => tok(isoAddDays(a, i))).join("");
  };
  t = t.replace(/\s+/g, " ").replace(/(?:\b(?:vom|von|zwischen|ab) )?@([\d-]+)@ ?(?:bis(?: zum| einschliesslich)?|-) ?@([\d-]+)@/g, (_, a, b) => span(a, b))
    .replace(/(^|[^@\d] ?)\bbis(?: zum)? @([\d-]+)@/g, (m, p, b) => (opts.back || /\b(von|vom)\b/.test(m) ? m : `${p}${span(today, b)}`));
  t = t.replace(/\s+/g, " ").trim();
  return { text: t, dates: [...new Set([...t.matchAll(/@([\d-]+)@/g)].map(m => m[1]))], invalid, weekOnly };
}

/* ---------- Einheiten im Text ---------- */

const pcName = (re) => (u) => re.test(u.name || "");
/** Reihenfolge wichtig: das Genauere zuerst. test = gehoert die Einheit dazu? */
const PC_KINDS = [
  { k: "langrad", re: /\blange[sn]? rad\w*/, label: "langes Rad", test: () => false },
  { k: "lang", re: /\blange[rnm]? (lauf|laeufe)\b|\blang(er)?lauf\b|\blongrun\b|\blong run\b/, label: "langer Lauf", test: pcName(/Langer Lauf|Backyard-Simulation/) },
  { k: "ausdauer", re: /\bbein ?-?ausdauer(-?tag)?\b|\bhyrox\b/, label: "Bein-Ausdauer", test: pcName(/Bein-Ausdauer/) },
  { k: "schwer", re: /\bschwere[ns]? bein\w*|\bbeintraining\b|\bbeintag\b|\bleg ?day\b|\bkniebeugen?\b/, label: "Beintraining", test: pcName(/Schweres Beintraining/) },
  { k: "beine", re: /\bbeine\b|\blegs\b/, label: "Beintraining", test: pcName(/Beintraining|Bein-Ausdauer/) },
  { k: "arme", re: /\bschultern?( ?[/&]? ?(und )?arme)?\b|\barme\b/, label: "Schulter/Arme", test: pcName(/Schulter\/Arme/) },
  { k: "push", re: /\bpush\b/, label: "Push", test: pcName(/^Push$/) },
  { k: "pull", re: /\bpull\b/, label: "Pull", test: pcName(/^Pull$/) },
  { k: "emom", re: /\bemom\b|\boberkoerper\w*|\bklimmzuege?\b/, label: "EMOM", test: pcName(/EMOM/) },
  { k: "intervalle", re: /\bintervall\w*|\bvo2 ?max\b(?! wert)|\bvo2\b/, label: "Intervalle", test: pcName(/VO2max/) },
  { k: "ergo", re: /\bergo\b|\bergo-?bloecke\b|\brudern\b|\bski ?erg\b|\bschwelle\w*/, label: "Ergo-Blöcke", test: pcName(/Ergo|Schwelle/) },
  { k: "spruenge", re: /\bplyo\w*|\bspruenge\b|\bbox ?jumps?\b|\bseilspringen\b/, label: "Sprünge", test: pcName(/Plyometrie|Sprung/) },
  { k: "mobility", re: /\bmobility\b|\bdehnen\b|\bstretching\b/, label: "Mobility", test: pcName(/Mobility/) },
  { k: "core", re: /\bcore\b|\bbauch(training)?\b|\brumpf\w*/, label: "Core", test: pcName(/^Core/) },
  { k: "treppe", re: /\bstairmaster\b|\btreppen?\b/, label: "Stairmaster", test: pcName(/Stairmaster/) },
  { k: "rueck", re: /\brueckwaerts\w*/, label: "Rückwärtsgehen", test: pcName(/Rückwärts/) },
  { k: "kraft", re: /\bkraft(training|einheit)?\b|\bgym\b|\bstudio\b|\bgewichte\b/, label: "Kraft", test: (u) => u.type === "kraft" || u.type === "emom" },
  { k: "rad", re: /\brad(fahren|fahrt|einheit|training|tour|eln)?\b|\bfahrrad(fahren)?\b|\bzwift\b|\bbike\b/, label: "Rad", test: (u) => u.type === "rad" && !/Ergo/.test(u.name) },
  { k: "lauf", re: /\b(zone-?2-?|z2-?)?(lauf|laeufe|laufen|laufe|laufeinheit|lauftraining|joggen|jogge|run)\b/, label: "Lauf", test: (u) => u.type === "lauf" },
];
function pcKinds(text) {
  let t = text.replace(/\bzone ?2\b/g, " ");
  const out = [];
  PC_KINDS.forEach(x => { const m = x.re.exec(t); if (m) { out.push([m.index, x]); t = t.replace(new RegExp(x.re.source, "g"), (w) => " ".repeat(w.length)); } });
  return out.sort((a, b) => a[0] - b[0]).map(x => x[1]);             // wie im Satz
}

/* ---------- Frage, unsicher, Wunsch ---------- */

const PC_LEAD = /^(hey|hi|hallo|moin|servus|ey|na|coach|und|aber|also|sag mal|ok|okay|bitte|ach|eigentlich|ja|nein|du|so|mal|jetzt)\b[ ,.]*/;
const PC_SUBJ = "(ich|wir|man|es|das|der|die|den|dein|mein|meine|meinen|ein|eine|einen|da|denn)";
const PC_QSTART = new RegExp("^(" + [
  "(was|wann|wie|wo|wer|wem|wen|warum|wieso|weshalb|welche[rsnm]?|wieviele?|womit|wozu|woran|wofuer|worauf|wohin|ob)\\b",
  "(um|ab|bis|seit|an|in|fuer|mit|auf|zu|von) (wie|wann|welche[rsnm]?|was|wem)\\b",
  "(kann|koennen|koennte|koennten|soll|sollte|sollten|sollen|darf|duerfen|muss|muesste|muessen|sind|war|waren|wuerde|wird|braucht) " + PC_SUBJ + "\\b",
  "(bin|habe|haben|hatte|werde|werden|brauche|schaffe|trainiere?|mache?|laufe?|fahre?|bekomme|kriege|gehe?) (ich|wir|denn)\\b", "(hast|bist|warst|meinst|denkst|glaubst|findest|weisst) du\\b",
  "(faellt|faellen) (?!aus\\b)", "(bleibt|bleiben) (?!(so|alles|es|dabei|gleich|das)\\b)", "(gilt|wurden?|verschiebt sich|heisst (das|es)|stimmt (das|es)) ", "(war|sind) @", "tut (mir )?(mein|meine|das|der) \\w+ .*\\bweh\\b",
  "(ist|sind|steht|stehen|gibt|gibts|geht|gehts|lohnt|reicht|macht|passt|hilft|laeuft|liegt|findet) (?!(wieder|weg|gut|super|mir|alles|ok|okay|erledigt|vorbei|besser|nicht|noch|immer|schon|jetzt|klar|zu|echt|richtig|leider|ganz)\\b)",
].join("|") + ")");

function pcIsQuestion(raw, d) {
  let t = d, prev;
  do { prev = t; t = t.replace(PC_LEAD, ""); } while (t !== prev);
  if (/^(kannst|koenntest|wuerdest|kannste) du\b/.test(t) && !/^(kannst|koenntest|wuerdest|kannste) du (mir )?(sagen|erklaeren|zeigen|verraten)/.test(t) && !/\b(sagen|erklaeren|zeigen|verraten)$/.test(t.replace(/\?/g, "").trim())) return false;   // Bitte an den Coach
  if (/\?/.test(raw)) return true;
  if (PC_QSTART.test(t)) return true;
  if (/\b(weisst du|kannst du mir|sag mir|zeig|erklaer|erzaehl|frage mich|wissen|keine ahnung|weiss nicht (ob|wann|was|wie))\b/.test(t) || /\boder( nicht| was)?$/.test(t)) return true;
  if (/(^|[,@] ?)(was|wann|wie|wo|warum|wieso|welche[rsnm]?)\b/.test(t)) return true;                      // "morgen was steht an"
  if (/\b(darf|kann|soll|sollte|koennte) ich\b/.test(t) && !/\b(nicht|nichts|kein\w*)\b/.test(t)) return true;     // "bin krank darf ich laufen"
  if (/^(wenn|falls|sobald)\b.*\b(darf|kann|soll|muss|was|wie|passiert)\b/.test(t)) return true;
  return new RegExp(`@ (soll|sollte|kann|darf|muss) ${PC_SUBJ}\\b`).test(t) && !/\b(nicht|kein\w*)\b/.test(t);       // "morgen kann ich laufen"
}

const PC_MAYBE = /\b(vielleicht|eventuell|evtl|falls|wenn|sobald|sofern|moeglicherweise|womoeglich|mal (schauen|sehen|gucken)|koennte|weiss (noch )?nicht|ueberleg\w*|ggf|gegebenenfalls|angenommen|theoretisch|wuerde|waere|haette|glaube?|denke|vermute|befuerchte|hoffentlich|wahrscheinlich)\b/;
const PC_WISH = /\b(haette|wuerde|waere)\b.*\b(gern|gerne|lieber)\b|\b(gern|gerne|lieber)\b.*\b(haette|wuerde|waere)\b/;

/** Satz einmal lesen: alles, was die Regeln brauchen */
function pcRead(raw) {
  const norm = pcNorm(raw), d = pcDates(norm, isoToday(), { back: /^(und )?(war|hatte|wie (war|lief)|was (war|lief|habe ich)|wieviel bin ich)\b/.test(norm) && !/\bheute|frei machen|vor\b/.test(norm) });      // "Wie war Montag?" meint den letzten
  const wish = PC_WISH.test(norm), maybe = !wish && PC_MAYBE.test(norm);
  const question = pcIsQuestion(raw, d.text);
  let t = d.text.replace(/\?/g, " ").trim(), prev;
  do { prev = t; t = t.replace(PC_LEAD, ""); } while (t !== prev && t.includes(" "));
  return { raw, norm: norm.replace(/\?/g, " ").replace(/\s+/g, " ").trim(), t, dates: d.dates, invalid: d.invalid, weekOnly: d.weekOnly, question, maybe,
    part: (/\b(vormittag|nachmittag|mittag|abend)s?\b/.exec(norm) || [])[1] || null, time: (/#(\d{2}:\d{2})#/.exec(d.text) || [])[1] || null, kinds: pcKinds(d.text) };
}

/* ---------- krank und gesund ---------- */

const PC_SICK = /\b(krank|kranke|krankheit|krankgemeldet|erkaeltet|erkaeltung|grippe|fieber|infekt|corona|covid|angina|magen ?-?darm)\b/;
const PC_SYMPTOM = /\b(husten|huste|schnupfen|halsschmerzen|halsweh|halskratz\w*|kopfschmerzen|kopfweh|bauchschmerzen|schwindel\w*|uebel|uebelkeit|durchfall|uebergeben|schuettelfrost|gliederschmerzen|nase)\b/;
const PC_OTHERS = /\b(freundin|freund|frau|mann|mutter|mama|vater|papa|kind|sohn|tochter|kolleg\w*|chef\w*|bruder|schwester|oma|opa|hund|katze|trainer\w*|er|sie|kunde|mitschueler\w*)\b[^,]*\b(ist|hat|sind|wurde|war)\b/;

const PC_OTHER_NAME = /\b(freundin|freund|frau|mutter|mama|vater|papa|kind|sohn|tochter|kolleg\w*|chef\w*|bruder|schwester|oma|opa|hund|katze|trainer\w*|alle)\b/;
const PC_NOT_GONE = /\b(nicht|fast|kaum) (ganz |richtig )?(weg|vorbei|ueberstanden)\b/;      // "Das Fieber ist noch nicht weg"

function pcHealth(s) {
  const t = s.t, well = /\b(gesund|fit|genesen|auskuriert)\b/.test(t), sick = PC_SICK.test(t), sym = PC_SYMPTOM.test(t), open = openSickness();
  const allGone = sym && /\balles (ist )?((jetzt|heute|wieder|komplett|schon) )*(weg|vorbei|ueberstanden|gut)\b/.test(t);      // die Krankheit ist weg, nicht das Training
  if (open && well && !sick && !sym && !/\b(ich|bin|mich|mir|fuehle?)\b/.test(t) && PC_AREAS.some(([, re]) => re.test(t))) return pcStillHurt() || pcAnswer(["Schön! An deinem Plan ändert das nichts."]);      // "Mein Knie ist wieder fit"
  if (!sick && !(open && well) && !allGone && PC_FREE.test(t) && s.dates.length) return null;      // "Kopfschmerzen, heute kein Training": der Wunsch gilt
  if (!well && !sick && !sym) {
    if (/\bmir (geht es|ist)\b[^,]*\b(nicht (so )?(gut|besser)|schlecht\w*|mies|elend|uebel)\b|\bliege flach\b|\bpositiv getestet\b|\bangeschlagen\b|\bunwohl\b|\bfuehle?\b[^,]*\bnicht (so |ganz |besonders |richtig |wirklich |mehr |sehr |gerade )*(gut|wohl|besser)\b|\bgekotzt\b/.test(t))
      return open ? pcAnswer([`Du bist schon krank gemeldet (seit ${pcDayShort(open.from)}). Ruh dich aus, gute Besserung!`]) : { unclear: { lines: ["Bist du krank? Ich habe noch nichts eingetragen."], chips: ["Ich bin krank", "Heute kein Training"] } };
    const good = /\bfuehle? mich\b[^,]*\b(gut|besser|super|prima|topfit)\b/.test(t) && !/\b(nicht|kaum|nie|kein\w*|wenn|falls|sobald)\b/.test(t) && !s.kinds.length && !s.dates.some(d => d > isoToday());
    if (good || /\b(mir geht es|alles)\b[^,]*\b(gut|besser|super|prima)\b/.test(t)) return open ? pcAnswer(["Schön! Du bist aber noch krank gemeldet.", "Sind Fieber und Husten weg?"], ["Ich bin wieder gesund", "Wann darf ich wieder trainieren?"]) : activeInjury() && PC_AREAS.some(([, re]) => re.test(t)) ? null : pcStillHurt() || pcAnswer(["Schön, dann läuft der Plan normal weiter."], ["Was steht heute an?"]);
    return null;
  }
  if (well && !sick && !sym && !open) return /\b(nicht|kaum|nie)\b/.test(t)
    ? pcAnswer(["Hör auf deinen Körper: heute locker, Optionales weglassen.", "Bist du richtig krank, sag „ich bin krank“, dann pausiert der Plan."], ["Ich bin krank"])
    : pcStillHurt() || pcAnswer(["Schön! Du bist auch nicht krank gemeldet, der Plan läuft normal."], ["Was steht heute an?"]);
  const day = open ? daysBetweenIso(open.from, isoToday()) + 1 : 0, since = open ? `seit ${pcDayShort(open.from)}, Tag ${day}` : "";
  if ((PC_OTHERS.test(t) && !/\bbin\b/.test(t)) || (PC_OTHER_NAME.test(t) && !/\b(ich|mich|mir|bin)\b/.test(t))) return well && !sick ? pcAnswer(["Schön! An deinem Plan ändert das nichts."]) : pcAnswer(["Gute Besserung an die Person! An deinem Plan ändert das nichts.", "Springst du auf der Arbeit ein? Dann trag die Schicht im Dienstplan ein."], [{ label: "Dienstplan öffnen", tab: "dienstplan" }]);

  const still = /\b(noch|immer noch|weiterhin|aber|trotzdem)\b/.test(t), almost = /\b(fast|halb|bald|demnaechst|langsam|besser|noch nicht|nicht ganz|nicht richtig|nicht so)\b|\b(?!100\b)\d+ ?(%|prozent)/.test(t)
    // "gesund" nur, wenn er sich selbst und jetzt meint: nicht "Laufen ist gesund", "ich will gesund bleiben", "gesund essen"
    || (well && !/\b(melde\w*|trag\w*|eintragen)\b/.test(t) && (/\b(will|moechte|wuensch\w*|hoffe|werden?|bleib\w*|ess\w*|leb\w*|koch\w*|erst|dann|fit fuer)\b/.test(t) || (/ .* /.test(t) && !/\b(bin|fuehle|seit|wieder|endlich|geschrieben|gemeldet)\b/.test(t))));
  // Beginn nur aus "seit Montag", "Montag krank geworden", "gestern krank"; ein "bis Freitag" oder "morgen kein Lauf" gehoert nicht dazu
  const began = /\b(seit|geworden|eingefangen|erwischt|angefangen|begonnen)\b/.test(t);
  const back = (began ? pcDates(s.norm.replace(/\bbis (zum |zu |naechste\w* |einschliesslich )*\S+/g, " "), isoToday(), { back: true }).dates : s.dates).filter(d => d <= isoToday()).sort();
  const later = !began && s.dates.some(d => d > isoToday()) && !new RegExp(`\\b(bin|habe|fuehle|liege|melde)\\b[^@]*${PC_SICK.source}`).test(t);
  const notWell = /\b(nicht|kaum|nie)\b[^,]*\b(gesund|fit|genesen|auskuriert)\b/.test(t);
  const over = /\bnicht (mehr|laenger) krank\b|\b(krank|erkaeltung|grippe|infekt|corona|angina)\b.*\b(vorbei|weg|ueberstanden)\b/.test(t) || (well && !notWell);
  if (/\b(war|waren|hatte|gehabt|gewesen|damals|frueher)\b/.test(t) && (!/\bbin\b/.test(t) || /\bgewesen\b/.test(t)) && !(well && /\bwieder\b/.test(t)))
    return pcAnswer(open ? [`Das ist vorbei? Du bist noch krank gemeldet (${since}).`, "Ich habe nichts geändert."] : ["Ok. Vergangene Krankheiten trage ich nicht nach, am Plan ändert sich nichts."], open ? ["Ich bin wieder gesund"] : []);

  if (open) {
    if (over && !almost && !later && !(sym && still) && !/\b(gesund|fit|weg|vorbei)\b.*\baber\b/.test(t)) return { change: pcHealthyChange() };
    if (/\bnicht krank\b/.test(t)) return pcAnswer([`Du bist noch krank gemeldet (${since}).`, "Bist du wieder gesund?"], ["Ich bin wieder gesund"]);
    const cough = /\b(husten|huste)\b/.test(t), not = /\b(nicht (?!mehr\b)|nie|geht (einfach )?nicht|wenn|falls|sobald|bis|erst)\b/.test(t) || /\baber\b/.test(t);
    if (cough && !not && (/\bhuste nicht mehr\b(?! (so|ganz|richtig|viel|stark))|\bkein\w* husten\b/.test(t) || /\bhusten\b.*\b(weg|vorbei|ueberstanden)\b/.test(t)) && !/\b(fast|noch|kaum)\b/.test(t))
      return pcAnswer([...(/\bfieber\b/.test(t) ? ["Gut, dass Fieber und Husten weg sind.", "Fühlst du dich auch seit einem ganzen Tag gut? Dann melde dich gesund."] : ["Gut, dass der Husten weg ist.", "Auch kein Fieber, und seit einem ganzen Tag fit? Dann melde dich gesund."]), `Bis dahin bleibst du krank gemeldet (${since}).`], ["Ich bin wieder gesund", "Wann darf ich wieder trainieren?"]);
    if (cough && !not && /\b(besser|weniger|kaum|fast weg|laesst nach|nicht mehr (so|ganz|richtig|viel|stark))\b/.test(t))
      return pcAnswer(["Gut, es wird besser.", "Warte noch, bis der Husten ganz weg ist und du dich einen ganzen Tag gut fühlst.", `Du bleibst krank gemeldet (${since}).`], ["Wann darf ich wieder trainieren?"]);
    if (/\b(weg|vorbei|kein|keine|keinen)\b/.test(t) && /\bfieber\b/.test(t) && !PC_NOT_GONE.test(t)) return pcAnswer(["Gut, dass das Fieber weg ist.", "Warte noch, bis auch der Husten weg ist und du dich einen ganzen Tag gut fühlst.", `Du bleibst krank gemeldet (${since}).`], ["Wann darf ich wieder trainieren?", "Ich bin wieder gesund"]);
    return pcAnswer([`Verstanden, du bleibst krank gemeldet (${since}).`, "Es ändert sich nichts, das Training pausiert weiter. Gute Besserung!"], ["Wann darf ich wieder trainieren?", ...(!notWell && !PC_NOT_GONE.test(t) && (well || /\b(weg|vorbei|kein\w*)\b/.test(t)) ? ["Ich bin wieder gesund"] : [])]);
  }
  if (/\b(weg|vorbei|ueberstanden|fieberfrei|nicht mehr krank|kein\w* (fieber|husten) mehr)\b/.test(t) && /\b(noch|aber)\b.*\b(schlapp|schwach|platt|matt|muede|kaputt)\b/.test(t))
    return pcAnswer(["Dann warte noch: Training erst wieder, wenn du dich einen ganzen Tag gut fühlst.", "Du bist nicht krank gemeldet."], ["Ich bin krank"]);
  if ((sym || /\bfieber\b/.test(t)) && PC_NOT_GONE.test(t)) return pcAnswer(["Mit Fieber oder Husten aus der Brust: kein Training. Nur Schnupfen: locker ist in Ordnung.", "Du bist nicht krank gemeldet."], ["Ich bin krank"]);
  if (/\b(nicht|kein|keine|keinen|nie) ((so |richtig |wirklich |mehr |echt |ganz |sehr )*)(krank|fieber|erkaeltet|erkaeltung|grippe|infekt|husten|schnupfen)\b/.test(t) || over || (/\b(weg|vorbei|ueberstanden)\b/.test(t)))
    return sym && still && /\b(noch|aber)\b.*\b(husten|huste|schnupfen|halsschmerzen|nase)\b/.test(t) && !/\bkein\w* (husten|schnupfen|halsschmerzen)\b/.test(t) ? pcAnswer(["Mit Husten aus der Brust: kein Training. Nur Schnupfen: locker ist in Ordnung.", "Du bist nicht krank gemeldet."], ["Ich bin krank"]) : pcAnswer(["Alles gut: Du bist nicht krank gemeldet, der Plan läuft normal."], ["Was steht heute an?"]);
  if (later) return pcAnswer(["Krank melden geht nur für heute oder früher.", "Sag Bescheid, sobald es so weit ist."], []);
  if (!sick && /\b(durchfall|uebergeben|schuettelfrost|gliederschmerzen|schwindel\w*|uebel|uebelkeit|bauchschmerzen)\b/.test(t)) return pcAnswer(["Damit heute kein Training. Viel trinken und ausruhen.", "Ich habe noch nichts geändert."], ["Ich bin krank", "Heute kein Training"]);
  if ((/\bwerde\b.*\bkrank\b/.test(t) && !/\bgeworden\b/.test(t)) || !sick) return pcAnswer(["Nur Schnupfen, kein Fieber: locker trainieren ist in Ordnung.", "Husten aus der Brust, Fieber oder Gliederschmerzen: kein Training."], ["Ich bin krank"]);
  // Nur wenn er wirklich sich meint: "der Plan ist krank" oder "krank sein nervt" ist keine Meldung
  if (!/\b(bin|melde|melden|trag|trage|eintragen|habe|fuehle|geworden|geschrieben|seit|liege|wurde|erwischt|eingefangen)\b/.test(t) && !/^((immer|noch|wieder|leider|jetzt|auch|total|richtig|echt|schon|so|sehr|eine|@[\d-]+@),? )*(krank|krankgemeldet|erkaeltet|erkaeltung|grippe|fieber|infekt|corona|covid|angina|magen ?-?darm)( (leider|wieder|echt|@[\d-]+@))*$/.test(t))
    return { unclear: { lines: ["Bist du krank? Ich habe noch nichts eingetragen."], chips: ["Ich bin krank", "Was steht heute an?"] } };
  // Beginn: "seit Montag", "seit 3 Tagen", "gestern krank geworden"
  let from = back[0] || isoToday(), note = "";
  if (daysBetweenIso(from, isoToday()) > 30) return pcAnswer(["Das liegt mehr als 30 Tage zurück. So weit rückwirkend melde ich nicht krank.", "Sag z. B. „ich bin krank seit gestern“."], ["Ich bin krank"]);
  const last = planInputs().sick;
  if (last && last.to && from <= last.to) { from = isoAddDays(last.to, 1); note = last.to === isoToday() ? "Du hast dich heute erst gesund gemeldet. War das ein Versehen? Dann nimm dort lieber „Rückgängig“." : `Bis ${pcDayShort(last.to)} warst du schon krank gemeldet.`; if (from > isoToday()) from = isoToday(); }
  return { change: pcSickChange(from, note) };
}

function pcSickChange(from = isoToday(), note = "") {
  const today = from === isoToday();
  return { say: today ? "Ich bin krank" : `Ich bin krank seit ${fmtDateShort(from)}`, title: `Krank ab ${today ? "heute" : ""}${today ? ", " : ""}${pcDayShort(from)}`.replace("  ", " "),
    lines: ["Das Training pausiert, bis du dich gesund meldest.", "Schichten und Termine bleiben stehen."], warn: note, plan: true, run: () => reportSick(from) };
}
function pcHealthyChange() {
  const open = openSickness(), same = open && open.from >= isoToday();
  return { say: "Ich bin wieder gesund", title: "Wieder gesund ab heute", plan: true,
    lines: same ? ["Die Krankmeldung von heute wird gelöscht, der Plan läuft normal weiter."] : ["Heute ist noch Pause, ab morgen geht es ganz locker los.", "Danach steigt die Belastung Schritt für Schritt, nach langer Krankheit über vier Wochen."],
    warn: "Nur wenn Fieber und Husten weg sind und du dich seit gestern gut fühlst.", run: () => reportHealthy() };
}

/* Krank gemeldet und er sagt, dass es vorbei ist: "Alles weg", "Krankheit vorbei", "Bin wieder topfit, was steht morgen an?" */
const PC_GONE = /\balles (ist )?((jetzt|heute|nun|wieder|komplett|schon|endlich|auch) )*(weg|vorbei|ueberstanden|rum)\b/;
const PC_WELL = /\bkrankheit\b.*\b(weg|vorbei|ueberstanden|rum)\b|\b(topfit|kerngesund|putzmunter|einsatzbereit|einsatzfaehig|startklar)\b|\bwieder ((ganz|voll|komplett|richtig|total|voellig) )?(fit|gesund|auf dem damm|auf den beinen|auf der hoehe)\b/;
const PC_NOT_YET = /\b(nicht|nie|noch|fast|beinahe|kaum|halb\w*|bald|langsam|relativ|einigermassen|so gut wie|wenn|falls|sobald|ob|bis|erst|trotz|hoffe|hoffentlich|glaube|denke|vielleicht|will|moechte|werden?|wuensch\w*|wann|schnell\w*|muss|soll|waere)\b|\b(?!100\b)\d+ ?(%|prozent)/;
const PC_ILL = "husten|huste|schnupfen|fieber|halsschmerzen|kopfschmerzen|gliederschmerzen|schlapp|schwach|muede|platt|matt|angeschlagen";

function pcWellAgain(s) {
  const open = openSickness();
  if (!open) return null;
  const ill = new RegExp(`\\b(${PC_ILL})\\b`), text = s.norm.replace(new RegExp(`\\b(${PC_ILL}) (und|oder) (?=((der|die|das|auch|mein) )?(${PC_ILL})\\b)`, "g"), "$1 ");      // "Fieber und Husten sind weg" gehoert zusammen
  const parts = text.split(/\s*[,.;:]\s+|\s+(?:und|aber|doch|jedoch|sondern)\s+/).filter(Boolean), i = parts.findIndex(p => PC_GONE.test(p) || PC_WELL.test(p));
  if (!s.question && /\b(arzt|aerztin|doktor)\b/.test(text) && /\b(darf|sagt|meint)\b/.test(text))      // "Der Arzt sagt, ich darf wieder"
    return /\b(darf|kann)\b[^,]*\bwieder\b/.test(text) && !/\b(nicht|noch|erst|wenn|falls|sobald|ab|bis|frueh\w*|naechste\w*)\b/.test(text) && !ill.test(text) ? { change: pcHealthyChange() }
      : pcAnswer(["Dann gilt, was der Arzt sagt.", `Du bleibst krank gemeldet (seit ${pcDayShort(open.from)}).`], ["Wann darf ich wieder trainieren?"]);
  const since = `seit ${pcDayShort(open.from)}, Tag ${daysBetweenIso(open.from, isoToday()) + 1}`;
  if (i < 0) return /\bueber den berg\b|\bweg der besserung\b|^(es )?(wird|geht) (mir )?(\w+ )?besser$/.test(text) && !s.question ? pcAnswer(["Gut, es wird besser.", "Warte noch, bis der Husten ganz weg ist und du dich einen ganzen Tag gut fühlst.", `Du bleibst krank gemeldet (${since}).`], ["Wann darf ich wieder trainieren?"]) : null;
  const p = parts[i], gone = PC_GONE.test(p), re = gone ? PC_GONE : PC_WELL, me = /\b(ich|bin|mich|mir|fuehle?)\b/.test(p);
  if (PC_QSTART.test(p) || (/\?\s*$/.test(s.raw) && i === parts.length - 1)) return null;      // "Bin ich wieder gesund?"
  if (!me && (pcKinds(p).length || PC_OTHER_NAME.test(p) || PC_AREAS.some(([, x]) => x.test(p)) || /\b(er|sie|training|sport|plan|kalender|haken|eingab\w*|notiz\w*|seite|website|app|daten|termine?)\b/.test(p))) return null;      // "Mein Knie ist wieder fit", "Im Plan ist alles weg"
  const later = pcDates(p, isoToday(), { back: /\bseit\b/.test(p) }).dates.some(d => d > isoToday()), unsure = PC_NOT_YET.test(p) || /\b(hoffe|hoffentlich)\b/.test(text);
  const still = ill.test(p.slice(re.exec(p).index).replace(re, "")) || parts.some((x, j) => j !== i && ill.test(x) && !/\b(kein\w*|weg|vorbei|ueberstanden|gestern|vorgestern|hatte|war|letzte\w*|nicht mehr|ohne)\b/.test(x));
  if (!later && !unsure && !still) return { change: pcHealthyChange() };
  if (gone && !(later && !unsure)) return pcAnswer(["Dann warte noch: Training erst wieder, wenn du dich einen ganzen Tag gut fühlst.", `Du bleibst krank gemeldet (${since}).`], ["Wann darf ich wieder trainieren?"]);      // "Morgen alles weg" meint das Training
  if (!gone && later && !unsure && !still) return pcAnswer(["Gut! Melde dich dann gesund, wenn es wirklich so ist.", `Bis dahin bleibst du krank gemeldet (${since}).`], ["Ich bin wieder gesund"]);
  return null;
}

/* ---------- Schmerzen und Beschwerden ---------- */

/** Warnzeichen von Herz und Kreislauf: egal, was sonst im Satz steht, hier zaehlt nur aufhoeren und Arzt. Antibiotika: Pause. */
function pcAlarm(t) {
  const sick = dayFor(isoToday()).sick, end = sick ? "Heute ist sowieso Pause." : "Am Plan habe ich nichts geändert.", chips = sick ? [] : ["Heute kein Training"];
  if (/\bantibiotik\w*/.test(t)) return pcAnswer(["Solange du Antibiotika nimmst: kein Training.", "Frag deinen Arzt, wann du wieder anfangen darfst. Danach ein paar Tage nur locker.", end], chips);
  const hurt = "(schmerz\\w*|weh|stech\\w*|stich\\w*|sticht|druck|drueckt|enge?|brenn\\w*|rast|rasen|stolper\\w*|aussetzer)";
  const heart = new RegExp(`\\b(brust|herz)${hurt}\\b|\\b(brust|brustkorb|herz)\\b.*\\b${hurt}\\b|\\b${hurt}\\b.*\\b(brust|brustkorb|herz)\\b`).test(t) && !/\b(liegestuetz\w*|bankdruecken|muskelkater)\b/.test(t);
  const air = /\b(luftnot|atemnot|ohnmaechtig|ohnmacht|bewusstlos|zusammengebrochen|zusammengeklappt)\b|\bschwarz vor (den |meinen )?augen\b/.test(t) || (/\b(keine|kaum|schlecht|schwer|nicht genug) luft\b|\bumgekippt\b/.test(t) && !/\b(reifen|rad|fahrrad|schlauch|ball|intervall\w*|sprint\w*|vo2)\b/.test(t));
  const dizzy = /\bschwindel\w*/.test(t) && /\b(beim|waehrend|nach dem) (\w+ )?(lauf\w*|training|sport|rad\w*|joggen)\b/.test(t);
  if (!(heart || air || dizzy) || /\b(kein|keine|keinen|ohne) (\w+ )?(brust|herz|schmerz|stech|druck|luftnot|atemnot|schwindel)\w*/.test(t)) return null;
  return pcAnswer(["Das ist ein Warnzeichen: sofort aufhören, kein Training.", "Schmerz oder Druck in der Brust, Luftnot, Ohnmacht: 112 anrufen.", `Auch wenn es wieder weg ist: erst zum Arzt, dann wieder trainieren. ${end}`], chips);
}

/** Zaehne sind keine Beschwerde fuer den Plan: Zahnarzt, bis dahin locker. Nach einem Eingriff ein paar Tage nichts Anstrengendes. */
function pcTooth(s) {
  const t = s.t, done = /\b(gezogen|raus|draussen|op|operiert|operation|genaeht|faeden|behandlung|betaeubung|gebohrt|spritze)\b|\bzahn-?op\b|\bnach (dem |der |den |meinem )?(zahn|weisheits)\w*/.test(t);
  if (!/\b(zahn|zaehne|backenzahn|zahnschmerz\w*|zahnweh|weisheitsz\w*|kiefer|zahn-?op|wurzelbehandlung)\b/.test(t) && !(/\bzahnarzt\b/.test(t) && /\b(trainier\w*|sport|laufen|gezogen|betaeubung)\b/.test(t))) return null;
  const sick = dayFor(isoToday()).sick;
  if (!done && /\b(besser|wieder (gut|ok|okay|heil)|weg|nicht mehr)\b/.test(t)) return pcAnswer(["Schön! Hat der Zahnarzt nichts anderes gesagt, kannst du normal trainieren.", sick ? "Heute ist noch Pause." : "Am Plan habe ich nichts geändert."]);
  return pcAnswer([...(done ? ["Nach einem Eingriff am Zahn 2 bis 3 Tage nichts Anstrengendes und nichts Schweres heben, nach einer OP (Weisheitszahn) etwa eine Woche.", "Wann es wieder losgeht, sagt dir dein Zahnarzt. Pocht oder blutet es: aufhören."]
    : ["Damit am besten heute noch beim Zahnarzt anrufen.", "Bis dahin nur locker, wenn es dabei nicht pocht. Mit Fieber oder dicker Backe: kein Training."]), sick ? "Heute ist sowieso Pause." : "Am Plan habe ich nichts geändert."], sick ? [] : ["Heute kein Training"]);
}

const PC_AREAS = [["muskelkater", /muskelkater/], ["knie", /\bknie\w*/], ["fuss", /achilles\w*|\bferse\w*|\bfuss\w*|\bfuesse\b|sprunggelenk|\bknoechel/], ["wade", /\bwaden?\b|schienbein\w*|\bwadenkrampf/], ["ruecken", /\bruecken\w*|\bkreuz\b|hexenschuss/],
  ["arm", /\bschulter\w*|\barme?\b|ellenbogen|handgelenk|\bnacken\w*/], ["sonstiges", /\bsonstiges\b|\bhuefte\w*|\bleisten?\b|oberschenkel|\bzerrung|\bgesaess|\bsehnen?\b|\bzeh\w*|\bschmerzen\b/]];
const PC_PAIN = /schmerz\w*|\bweh\b|\bwehgetan\b|\b(ge)?zwick\w*|\bzieht\b|\bsticht\b|\bbrennt\b|\bverletzt\b|\bgezerrt\b|zerrung|\bgeschwollen\b|\bumgeknickt\b|\bverstaucht\b|\b(verrenkt|verdreht|verhoben|verzogen|verspannt|geprellt|gestaucht|ueberdehnt|blockiert)\b|muskelkater|hexenschuss|\bprobleme\b|\bentzuendet\b|\bschlimmer\b|\b([4-9]|10) von 10\b/;
const PC_PAIN_EFFECT = {
  knie: "Läufe, Sprünge und Beintraining fallen weg. Locker Rad bleibt, solange es nicht weh tut.", fuss: "Läufe, Sprünge und Beintraining fallen weg. Locker Rad bleibt, solange es nicht weh tut.",
  wade: "Läufe, Sprünge und Beintraining fallen weg. Locker Rad bleibt, solange es nicht weh tut.", muskelkater: "Zwei Tage ohne harte Einheiten und ohne Beintraining.",
  ruecken: "Beintraining und Core fallen weg.", sonstiges: "Harte Einheiten und Beintraining fallen weg.",
};
const pcAreaLabel = (a) => (INJURY_AREAS.find(x => x[0] === a) || [0, "Beschwerden"])[1];

/** "Alles gut", aber es sind noch Beschwerden eingetragen: so lange laeuft der Plan nicht normal */
function pcStillHurt() {
  const inj = activeInjury(), name = inj && pcAreaLabel(inj.area).split("/")[0];
  return inj ? pcAnswer([`Schön! ${name} ist aber noch eingetragen, so lange lässt der Plan einiges weg.`, "Tut es nicht mehr weh?"], [`${name} tut nicht mehr weh`]) : null;
}

function pcPain(s) {
  const t = s.t;
  if (/\bschuhe?\b/.test(t) || PC_OTHERS.test(t.replace(/\b(er|sie)\b/g, ""))) return null;
  const area = (PC_AREAS.find(([, re]) => re.test(t)) || [null])[0], inj = activeInjury();
  const free = /\bschmerzfrei\b/.test(t);
  if (!area && !free) return null;
  const less = /\bnicht mehr (ganz )?so\b|\b(weniger|kaum noch)\b|\bnicht (mehr |noch |viel )?schlimmer\b/.test(t);
  const until = /\bbis (das |der |die |mein |meine )?(knie|fuss|wade|ruecken|schulter|huefte|(achilles)?sehne|es|er|sie|das|alles)\b[^,]*\b(gut|besser|weg|ok|okay|heile?|verheilt|ruhig)\b/.test(t);      // "kein Laufen, bis das Knie gut ist": noch ist es das nicht
  const gone = !less && !until && (free || /\b(nicht mehr|gar nicht|kein|keine|keinen|weg|vorbei|verschwunden)\b/.test(t) || /\bwieder (gut|okay|ok|super|ruhig|heile?)\b/.test(t) || /\btut nicht weh\b/.test(t));
  const notYet = /\b(noch nicht|immer noch|nicht besser|noch)\b/.test(t), better = !until && (less || /\bbesser\b/.test(t));
  if (!PC_PAIN.test(t) && !(["knie", "fuss", "wade", "ruecken"].includes(area) && /\b(kaputt|dick|dickes|dicker|hinueber)\b/.test(t)) && !gone && !better && !notYet && !until) return null;
  if (notYet && (gone || better)) return pcAnswer(inj ? [`${pcAreaLabel(inj.area)} bleibt eingetragen. Es ändert sich nichts.`, "Nicht in den Schmerz hinein trainieren. Wird es nach einer Woche nicht besser: Arzt oder Physio."] : ["Danke, notiert. Es ist gerade nichts eingetragen."], inj || !area || area === "arm" ? [] : [`${pcAreaLabel(area).split("/")[0]} tut weh`]);
  if (!inj && !gone && ((/\b(bisschen|leicht|etwas|minimal|kaum)\b/.test(t) && /\b(aber|geht|nicht schlimm|halb so wild)\b/.test(t)) || /\b(gezwickt|wehgetan)\b/.test(t)) && area !== "arm")
    return pcAnswer([coachPainLines(t)[0], `Ich habe nichts eingetragen. ${dayFor(isoToday()).sick ? "Heute ist sowieso Pause." : "Der Plan läuft normal."}`], [area === "muskelkater" ? "Ich habe Muskelkater" : `${pcAreaLabel(area).split("/")[0]} tut weh`]);
  if (gone && !(/\b(aber|doch|wieder)\b.*\b(schmerz\w*|weh)\b/.test(t) && !free && !/\bnicht\b|\bkein/.test(t))) {
    if (!inj) return pcAnswer(["Schön! Es sind auch keine Beschwerden eingetragen, der Plan läuft normal."]);
    return { change: pcPainEndChange() };
  }
  if (better) return pcAnswer([inj ? "Gut. Ich lasse es noch eingetragen, bis es ganz weg ist." : "Gut. Es ist gerade nichts eingetragen, der Plan läuft normal."], inj ? [`${pcAreaLabel(inj.area).split("/")[0]} tut nicht mehr weh`] : []);
  if (area === "arm") {
    const hit = coachNextUnits(u => /Schulter\/Arme|EMOM/.test(u.name), 1)[0];
    return pcAnswer(["Lass Schulter/Arme und EMOM weg, bis es nicht mehr weh tut. Laufen, Rad und Beine gehen weiter."], hit ? [`${pcCap(pcDateWord(hit.date))} kein ${/EMOM/.test(hit.unit.name) ? "EMOM" : "Schulter/Arme"}`] : []);
  }
  if (inj && inj.area === area) return pcAnswer([`${pcAreaLabel(area)} ist schon eingetragen (seit ${pcDayShort(inj.from)}). Es ändert sich nichts.`, "Wird es nach einer Woche nicht besser: Arzt oder Physio."]);
  return { change: pcPainChange(area) };
}
function pcPainChange(area) {
  const old = activeInjury();                                         // der Plan kennt nur einen Eintrag auf einmal
  return { warn: old && old.area !== area ? `Ersetzt den Eintrag „${pcAreaLabel(old.area)}“. Es geht nur einer auf einmal.` : "", say: area === "muskelkater" ? "Ich habe Muskelkater" : `${pcAreaLabel(area).split("/")[0]} tut weh`, title: `Beschwerden ab heute: ${pcAreaLabel(area)}`, lines: [PC_PAIN_EFFECT[area], area === "muskelkater" ? "Danach geht der Plan von selbst normal weiter." : "Das gilt, bis du sagst, dass es wieder gut ist."], plan: true, run: () => setInjury(area) };
}
function pcPainEndChange() {
  const inj = activeInjury(), sameDay = inj.from >= isoToday();
  return { say: "Wieder schmerzfrei", title: `${pcAreaLabel(inj.area)}: wieder schmerzfrei`, lines: [sameDay ? "Der Eintrag von heute wird gelöscht, der Plan läuft normal weiter." : "Heute ist der letzte Schontag, ab morgen baut der Plan wieder auf."], plan: true, run: () => endInjury() };
}

/* ---------- leichtere Woche ---------- */

const PC_HEAVY = /\bbeine?\b.*\b(schwer|muede|kaputt|platt|tot|hinueber|blei|leer|im eimer)\b|\b(muede|tote|kaputte) beine\b|\b(habe|spuere|mit) .*\bschwere beine\b|^schwere beine$|\buebertrain\w*|\b(training|plan|woche)\b.*\bzu (viel|schwer|hart|anstrengend|heftig)\b|\bzu viel (training|gerade|im moment)\b|\b(leichte|ruhige|lockere) woche (bitte|machen|einlegen)\b|\bleichtere woche\b|\bwoche (\w+ ){0,3}(leichter|ruhiger|lockerer|entspannter)\b|\bentlastungswoche\b|\bweniger (training|trainieren|machen)\b/;
const PC_FRESH = /\bbeine?\b.*\b(gut|top|okay|ok|frisch|erholt|fit|locker|normal|nicht mehr (schwer|muede|kaputt))\b|\bnormale woche\b|\bwoche wieder normal\b/;

function pcLoad(s) {
  const order = s.dates.length && /\b(auf|nach|zum) (den )?@|\b(verschieb\w*|weglassen|ausfallen|auslassen|streich\w*|absagen|loesch\w*|raus\w*)\b/.test(s.t);      // "Beine auf Samstag, ok" sagt nichts ueber die Beine
  const heavy = PC_HEAVY.test(s.t), fresh = !order && PC_FRESH.test(s.t) && !(heavy && !/\bnicht mehr\b/.test(s.t)), burn = /\bbeine?\b.*\bbrennen\b/.test(s.t) || (heavy && !fresh && PC_FRESH.test(s.t)), monday = isoMondayOf(isoToday()), on = getDeloadOverride(monday);
  const next = s.weekOnly && s.dates[0] > isoToday();
  if (next && /\b(leichte\w*|leichter|ruhige\w*|locker\w*|weniger|entlastung\w*)\b/.test(s.t) && !PC_KM.test(s.t)) return pcAnswer(["Leichter machen geht nur für die laufende Woche. Ich habe nichts geändert.", "Sind deine Beine nächste Woche noch schwer, sag es mir dann nochmal."], ["Was steht nächste Woche an?"]);
  if ((!heavy && !fresh && !burn) || /\b(trainiert|gemacht)\b/.test(s.t)) return null;
  if (/\b(kein|keine|nicht) (leichtere|leichte|entlastungs)\w*/.test(s.t)) return on && on.active ? { change: pcLightEndChange() } : pcAnswer(["Ok, es bleibt bei der normalen Woche. Ich ändere nichts."]);
  if (openSickness()) return pcAnswer(["Du bist krank gemeldet, das Training pausiert sowieso. Es ändert sich nichts."], ["Wann darf ich wieder trainieren?"]);
  // "nicht ganz so frisch": weder super noch schlimm, also erst einmal nur locker anfangen
  if (!(on && on.active) && burn || fresh && !(on && on.active) && /\b(nicht|noch nicht) ((ganz|so|mehr|richtig|wirklich|super|100|prozent|hundertprozentig) )+(gut|frisch|erholt|fit|locker)\b/.test(s.t)) return pcAnswer(["Dann heute ganz locker anfangen. Wird es beim Aufwärmen nicht besser: kürzer und leichter.", "Sind die Beine zwei Tage lang schwer, nimm die Woche leichter. Ich habe nichts geändert."], ["Leichtere Woche"]);
  if (fresh && !/\bnicht\b[^,]*\b(gut|frisch|erholt|fit|locker)\b/.test(s.t)) return on && on.active ? { change: pcLightEndChange() } : pcStillHurt() || pcAnswer(["Schön, dann läuft die Woche ganz normal weiter."], ["Was steht heute an?"]);
  if (/\bnicht\b[^,]*\b(schwer|muede|kaputt|platt|hart|anstrengend)\b/.test(s.t)) return pcAnswer(["Schön, dann läuft die Woche ganz normal weiter."]);
  if (on && on.active) return pcAnswer(["Diese Woche ist schon als leichtere Woche eingetragen.", "Mach nur das Wichtige und lass bei der Kraft einen Satz pro Übung weg."], ["Meine Beine sind wieder gut"]);
  return { change: pcLightChange(s.raw) };
}

/** Optionale, noch offene Einheiten bis Sonntag (ohne Mobility) */
function pcOptionalLeft(from = isoToday()) {
  const out = [];
  for (let d = from; d <= isoAddDays(isoMondayOf(isoToday()), 6); d = isoAddDays(d, 1)) dayFor(d).units.forEach(u => { if (pcIsOpen(u) && u.tag === "bonus" && !isMorningUnit(u)) out.push({ date: d, unit: u }); });
  return out;
}
/** Alles Optionale faellt sofort weg; __deload sagt dem Planer, dass Laeufe kuerzer und Kraft-Saetze weniger werden (auch in fest vereinbarten Wochen). */
function pcLightChange(reason = "Beine schwer") {
  const monday = isoMondayOf(isoToday()), left = pcOptionalLeft(), names = [...new Set(left.map(x => unitTitle(x.unit)))];
  return {
    say: "Leichtere Woche", title: `Leichtere Woche bis ${pcDay(isoAddDays(monday, 6))}`, plan: true,
    lines: [left.length ? `Fällt aus: ${names.join(", ")} (${left.length} optionale Einheiten).` : "Diese Woche steht nichts Optionales mehr an.",
      "Läufe werden etwa 15 % kürzer, dazu weniger Intervalle. Bei der Kraft: 1 Satz weniger pro Übung.", "Das Rad bleibt, wie es ist."],
    run: () => editOverrides({ title: "Leichtere Woche eingetragen", plan: true }, o => {
      left.forEach(x => pcSetStatus(o, x.date, x.unit, "skipped"));
      (o.__deload = o.__deload || {})[monday] = { active: true, reason: String(reason).slice(0, 80), skipped: left.map(x => `${x.date}|${unitKey(x.unit)}`) };
    }),
  };
}
function pcLightEndChange() {
  const monday = isoMondayOf(isoToday()), cur = getDeloadOverride(monday) || {};
  const back = (cur.skipped || []).map(k => k.split("|")).filter(([d]) => d >= isoToday());
  return {
    say: "Meine Beine sind wieder gut", title: "Wieder normale Woche", plan: true,
    lines: [back.length ? `${back.length} optionale ${back.length === 1 ? "Einheit steht" : "Einheiten stehen"} wieder im Plan.` : "Ab jetzt gilt wieder der normale Plan."],
    run: () => editOverrides({ title: "Wieder normale Woche", plan: true }, o => {
      back.forEach(([d, k]) => { const u = findUnit(d, k); if (u && u.status === "skipped") pcSetStatus(o, d, u, "planned"); });
      if (o.__deload) { delete o.__deload[monday]; if (!Object.keys(o.__deload).length) delete o.__deload; }
    }),
  };
}

/* ---------- Aenderungen am Plan ---------- */

/** "kein Lauf", "keine Sprünge" */
const pcNo = (label) => `${/^(Bein-Ausdauer|Mobility|Sprünge|Intervalle|Ergo-Blöcke|Kraft)$/.test(label) ? "keine" : "kein"} ${label}`;
const pcIsOpen = (u) => (u.status || "planned") === "planned";
/** Wie setUnitOverride (js/day.js), aber fuer mehrere Einheiten in einem Schritt */
function pcSetStatus(o, date, u, status) {
  const d = o[date] = o[date] || {};
  d.units = d.units || {};
  unitKeysFor(u, dayFor(date).units).forEach(k => delete d.units[k]);
  if (status !== "planned" || u.syncStatus === "done") d.units[unitKey(u)] = status;
  tidyDay(o, date);
}
/** Wie moveUnit (js/day.js) fuer eine offene Einheit, damit mehrere Verschiebungen zusammen rueckgaengig gemacht werden koennen */
function pcSetMove(o, x, to, time) {
  const monday = isoMondayOf(x.date), homeDate = isoAddDays(monday, WD_NAMES.indexOf(x.unit.homeWeekday)), mk = `${monday}|${x.unit.homeWeekday}|${x.unit.name}`;
  o.__moves = o.__moves || {};
  if (to === homeDate) delete o.__moves[mk]; else o.__moves[mk] = to;
  o.__times = o.__times || {};
  unitKeysFor(x.unit, dayFor(x.date).units).forEach(k => delete o.__times[`${x.date}|${k}`]);
  if (time) o.__times[`${to}|${to === homeDate ? x.unit.name : `${x.unit.name}@${x.unit.homeWeekday}`}`] = time;
}

const PC_FREE = /\bleer (machen|halten|lassen)\b|\bfrei(e[nrs]?|geben|halten|nehmen|machen)?\b|\bruhetage?\b|(?<!\b(?:in|der|die|zur|ohne|mit|mehr|laengere|kurze) )\b(?:ruhe|pause)\b|\brest ?-?day\b|\bkeine? (training|sport|einheit(en)?|workout)\b|\bnichts? (trainieren|trainiere|machen)\b|\bkeine zeit\b|\b(alles|training|sport)\b.*\b(ausfallen|absagen|streichen|weglassen|faellt aus|ausfaellt|weg)\b/;
const PC_NEG = /\b(kein|keine|keinen|ohne|nicht|streich\w*|ausfallen|ausfaellt|faellt\b.*\baus|weglassen|weg|raus(nehm\w*|lass\w*|werf\w*|streich\w*)?|wegfall\w*|wegfaell\w*|absagen|sag\b.*\bab|auslassen|loesch\w*|entfern\w*|skip\w*|cancel\w*)\b/;
const PC_KEEP = new RegExp(["\\bnicht (ausfallen|streichen|weglassen|absagen|verschieben|loeschen|auslassen|vergessen|weg|raus)\\b", "\\bnicht (?!lauf|train|rad)[^,]*\\b(streich\\w*|gestrichen|verschieb\\w*|verschoben|verleg\\w*|legen|loesch\\w*|absagen|ausfallen|weglassen)\\b",
  "\\b(streich\\w*|verschieb\\w*|verleg\\w*|loesch\\w*|entfern\\w*)\\b[^,]*\\bnicht( bitte)?$", "\\bsag\\b[^,]*\\bnicht ab\\b"].join("|"));
const PC_CANT = /\b(kann|geht|klappt|passt|schaffe)\b/;
/** "nicht frei", "kein Ruhetag", "keine Pause" (Tagesangaben sind vorher herausgenommen) */
const PC_NOTFREE = /\b(kein\w*|nicht|nie|ohne) ((am|den|so|mehr|unbedingt|ganz|wieder|einen?) )*(frei\w*|ruhetage?|pause|ruhe)\b/;
const PC_MOVE = /\b(verschieb\w*|verleg\w*|schieb\w*|vorziehen|leg|lege|legen|pack|packen|setz\w*)\b/;
const PC_DONE = /\b(erledigt|geschafft|gemacht|fertig|abhaken|abgehakt|absolviert|trainiert|hinter mir)\b/;
const PC_MORE = /\bzu (leicht|einfach|wenig|locker)\b|\b(mehr|haerter|laenger|schneller|zusaetzlich\w*|extra|dazu|obendrauf|noch (ein|eine|einen)|steiger\w*|erhoeh\w*|aufstock\w*|verdopp\w*|doppelt|hochgehen|hochfahren|koennen hoch|einbauen|hinzu\w*)\b/;

/** Gesprochen fehlt das Komma: "heute kein Training morgen Beine", "heute keine Beine nur der Lauf", "Beine weglassen Lauf bleibt".
    Und eine Begruendung ("... weil ich morgen Pruefung habe") gehoert nicht zur Aenderung. */
function pcSpoken(t) {
  const act = (x) => PC_FREE.test(x) || pcKinds(x.replace(/@[\d-]+@/g, " ")).length > 0, before = (all, at) => all.slice(0, at).split(",").pop();
  return t.replace(/^weil [^,]*?\b(ist|sind|habe|muss|bin) (?=@)/, "").replace(/ (?:weil|denn|damit|wegen|da(?= (?:ich|wir|@)))\b([^,]*?)(?=,| aber |$)/g, (m, why, at, all) => {
    const a = before(all, at), parts = why.split(" und "), go = parts.findIndex((x, i) => i && act(x));
    return /@/.test(a) && act(a) ? (go > 0 ? ` und ${parts.slice(go).join(" und ")}` : "") : m;
  }).replace(/(@[\d-]+@) (?=(?:(?:der|die|das|den) )?([\w-]+) (?:am |auf )?@)/g, (m, d, w, at, all) => (act(before(all, at)) && pcKinds(w).length ? `${d} , ` : m)).replace(/ (?=(?:am |ab )?@[\d-]+@)/g, (m, at, all) => {
    const a = before(all, at), b = all.slice(at).split(",")[0];
    return /@/.test(a) && act(a) && (act(b) || /^ (ab )?@[\d-]+@ (dann )?(wieder|normal)\b/.test(b)) && !/(@|\b(auf|nach|von|vom|bis|zum|statt|anstatt|und|oder|den|dem|der|am|ab|aber|sowie|dann|nicht))$/.test(a) ? " , " : m;
  }).replace(/ (?=nur \w)/g, (m, at, all) => {
    const a = before(all, at);
    return act(a) && PC_NEG.test(a) && !/\bnicht$/.test(a) && pcKinds(all.slice(at).split(",")[0]).length ? " , " : m;
  }).replace(/ (?=(?:der |die |das |den )?[\w-]+ (?:bleibt|bleiben)\b)/g, (m, at, all) => (PC_NEG.test(before(all, at)) && act(before(all, at)) && !/ (der|die|das|den)$/.test(before(all, at)) ? " , " : m))
    .replace(/,? lieber (?=\w|@)/g, (m, at, all) => {
      const a = before(all, at), b = all.slice(at + m.length).split(",")[0];            // "kein Lauf, lieber Rad": Rad bleibt
      return PC_NEG.test(a) && act(a) && !/\b(kein|nicht)/.test(b) && pcKinds(b.replace(/@[\d-]+@/g, " ")).length ? " , aber " : m;
    }).replace(/ aber /g, " , aber ");
}

function pcSegments(t) {
  const segs = pcSpoken(t).split(/[;\n]|,|(?<!@) - | und | sowie | dann | & /).map(x => x.trim()).filter(Boolean).map(x => {
    const plain = x.replace(/@[\d-]+@|#[\d:]+#/g, " ").replace(/\s+/g, " "), named = pcKinds(plain).length > 0;      // "keine Zeit fuer Beine", "Beine nicht machen": nur die Beine
    const free = PC_FREE.test(named ? plain.replace(/\bkeine zeit\b|\bnicht (machen|trainieren)\b/g, " ") : plain), marks = [...x.matchAll(/(\S+ )?(\S+ )?@([\d-]+)@/g)];
    const pre = marks.map(m => `${m[1] || ""}${m[2] || ""}`);
    return {
      dates: [...x.matchAll(/@([\d-]+)@/g)].map(m => m[1]), to: (/\b(?:auf|zum|nach)(?: (?:den|die|dem))? @([\d-]+)@/.exec(x) || [])[1] || null, from: (/\b(?:von|vom|statt|anstatt)(?: (?:dem|am))? @([\d-]+)@/.exec(x) || [])[1] || null, pre,
      kinds: pcKinds(plain), free, neg: PC_NEG.test(plain), move: PC_MOVE.test(plain), done: PC_DONE.test(plain), time: (/#([\d:]+)#/.exec(x) || [])[1] || null,
      only: /\bnur (das |noch das )?(wichtig\w*|noetig\w*)|\boptional\w*/.test(plain), again: !free && /\bdoch\b/.test(plain) && !/\bdoch (nicht|kein\w*)\b/.test(plain), notFree: PC_NOTFREE.test(plain), from1: /\bab @/.test(x), every: /\bjeden @/.test(x), plain, but: /^aber\b(?! auch\b)/.test(x),
    };
  });
  const off = (x) => x.neg || x.free;
  // "heute Lauf und Beine weg": beides
  segs.forEach((x, i) => { const y = segs[i + 1]; if (y && !off(x) && x.kinds.length && !x.move && !x.time && !x.done && !y.but && y.kinds.length && !y.dates.length && /\b(weg|raus\w*|weglassen|ausfallen|auslassen|streichen|absagen)\b/.test(y.plain) && !/\b(nur|laufen|laufe|joggen|fahren|fahre|mach\w*|trainier\w*|geh\w*|bleib\w*)\b/.test(x.plain)) x.neg = true; });
  let kept = false;                                                   // im Teil nach "aber": "aber Core und Spruenge" bleibt beides
  // Unvollstaendiges mit dem Nachbarn zusammenfuehren: "Montag und | Dienstag frei", "Lauf und | Rad auf Samstag", "Freitag kein Lauf | und kein Rad"
  const out = [], hasAction = (x) => x.free || x.kinds.length || x.only;
  let carry = null;
  segs.forEach(x => {
    // "heute kein Lauf, aber die Beine mache ich", "aber morgen wieder", "Sonntag kuerzer": bleibt, wie es ist
    kept = !off(x) && !x.dates.length && (x.but || kept);
    if (!off(x) && !x.move && !x.time && segs.some(y => y !== x && off(y)) && (kept || (!x.kinds.length && (x.but || /\b(wieder|normal)\b/.test(x.plain))) || /\bkuerzer\b/.test(x.plain)
      || (x.kinds.length && !x.dates.length && (/^nur\b/.test(x.plain) ? false : /\b(mache?|trainiere?|gehe?|schaffe?|will|moechte) ich\b|\bich (mache?|trainiere?|gehe?|schaffe?|will|moechte)\b|\b(geht|klappt|passt)\b/.test(x.plain))))) return;
    if (x.neg && !x.free && !x.done && !x.dates.length && segs.some(y => y.done && !y.neg)) return;      // "Lauf gemacht, aber Beine nicht"
    if (!x.free && !x.neg && /\b(lass|lasse|lassen|bleibt?|bleiben)\b.*\b(so|wie|normal|gleich|drin|stehen)\b/.test(x.plain)) return;      // "Freitag alles so lassen, aber Samstag frei"
    if (!x.free && !x.neg && (/\b(soll|sollen|kann|darf)\b.*\bbleiben\b/.test(x.plain) || (out.length && /\b(schon|ja|gerne?|trotzdem|bleibt|bleiben|drin)$/.test(x.plain.trim())))) return;      // "kein Lauf, aber Beine schon"
    if (carry) {
      if (!hasAction(carry)) x.dates = [...carry.dates, ...x.dates];
      else if (!carry.dates.length && x.dates.length && (x.kinds.length || !hasAction(x))) { x.kinds = [...carry.kinds, ...x.kinds]; x.neg = x.neg || carry.neg; x.free = x.free || carry.free; x.move = x.move || carry.move; } else out.push(carry);
      carry = null;
    }
    const last = out[out.length - 1];
    if (hasAction(x) && x.dates.length) { out.push(x); return; }
    if (hasAction(x) && last && last.dates.length) { out.push({ ...x, dates: last.dates, to: last.to, neg: x.neg || (last.neg && !/^nur\b/.test(x.plain)), time: x.time || last.time }); return; }
    if (!hasAction(x) && !x.dates.length) return;                    // Fuellwoerter ("weil ich muede bin")
    if (!hasAction(x) && last && !x.free && last.dates.length && /^(auch|und)?\s*(@[\d-]+@\s*)+(auch)?$/.test(x.plain) === false && x.dates.length && !segs.slice(segs.indexOf(x) + 1).some(hasAction)) { last.dates = [...last.dates, ...x.dates]; return; }
    carry = x;
  });
  if (carry) out.push(carry);
  const only = out.filter(x => !off(x) && /^nur\b/.test(x.plain) && x.kinds.length);      // "heute kein Training, nur Mobility": das "nur" sagt schon alles
  if (only.length) out.splice(0, out.length, ...out.filter(x => !(off(x) && only.some(y => y.dates.join() === x.dates.join()))));
  // "Sonntag kein EMOM und kein Core" ist eine Aenderung
  return out.reduce((l, x) => {
    const a = l[l.length - 1];
    if (a && a.neg && x.neg && !a.free && !x.free && a.kinds.length && x.kinds.length && a.dates.length && a.dates.join() === x.dates.join()) a.kinds = [...new Set([...a.kinds, ...x.kinds])]; else l.push(x);
    return l;
  }, []);
}

const PC_KM = /\b(\d+(?:[._]\d+)?) ?(?:km|kilometer)\b/;

/** "Lauf statt Rad", "nicht Freitag, sondern Samstag", "Mittwoch und Freitag tauschen": beides auf einmal geht nicht, aber die passenden Einzelschritte anbieten */
function pcSwap(s) {
  const t = s.t.replace(/^(?=.*@.* lieber )(.*\bkein\w* .*?),? lieber (?=(am |auf )?@[\d-]+@$)/, "$1 dafuer "), today = isoToday(), m = /^(.*?)\b(statt|anstatt|sondern|dafuer)\b(.*)$/.exec(t), side = (x) => ({ d: [...x.matchAll(/@([\d-]+)@/g)].map(y => y[1]).find(d => d >= today), k: pcKinds(x.replace(/@[\d-]+@/g, " "))[0] });
  if (PC_KM.test(t) || s.kinds.some(k => ["push", "pull", "langrad"].includes(k.k))) return null;
  if (m) {
    const [l, r] = [side(m[1]), side(m[3])], [want, drop] = /statt/.test(m[2]) ? [l, r] : [r, l], chips = [], cap = (d) => pcCap(pcDateWord(d));
    if (!(l.d || l.k) || !(r.d || r.k)) return null;
    // "nicht den Lauf streichen, sondern die Beine": rechts steht, was wegfallen soll
    if (m[2] === "sondern" && r.k && /\bnicht\b/.test(m[1]) && /\b(streich\w*|weglassen|ausfallen|auslassen|absagen|loesch\w*|raus\w*|weg)\b/.test(t)) return { unclear: { lines: ["Meinst du das?"], chips: [`${cap(r.d || l.d || today)} ${pcNo(r.k.label)}`] } };
    const two = pcKinds(m[3].replace(/@[\d-]+@/g, " "));
    if (/statt/.test(m[2]) && !l.k && two.length === 2) want.k = two[1];                    // "heute statt Beine lieber Core"
    // "heute kein Training, dafuer Samstag": heute faellt aus. "nicht heute frei, sondern morgen": morgen
    if (PC_FREE.test(t) && !want.k && want.d) chips.push(`${cap((m[2] === "dafuer" || (m[2] === "sondern" && /\bkein/.test(m[1])) ? l.d : "") || want.d)} kein Training`);
    else if (want.d && drop.d && want.d !== drop.d && (want.k || drop.k)) chips.push(`${pcCap((drop.k || want.k).label)} von ${pcDateWord(drop.d)} auf ${pcDateWord(want.d)}`);
    else if (want.k && drop.k && want.k !== drop.k) { const d = want.d || drop.d || today; chips.push(`${cap(d)} ${pcNo(drop.k.label)}`, `${pcCap(want.k.label)} auf ${pcDateWord(d)}`); }
    if (chips.length) return { unclear: { lines: [chips.length > 1 ? "Das sind zwei Schritte. Tippe sie nacheinander an:" : "Meinst du das?"], chips } };
  }
  if (!/\btausch\w*/.test(t)) return null;
  return { unclear: { lines: ["Tauschen geht nur einzeln: verschiebe eine Einheit oder lass sie ausfallen."], chips: [`${s.kinds[0] ? pcCap(s.kinds[0].label) : "Lauf"} auf Samstag`, "Freitag kein Training"] } };
}

/** Aenderungen aus dem Satz -> { change } | { answer } | null (nichts davon gemeint) */
function pcPlan(s) {
  const t = s.t, today = isoToday(), free = PC_FREE.test(t);
  const swap = pcSwap(s);
  if (swap) return swap;
  if (PC_KEEP.test(t) && !PC_CANT.test(t)) return pcAnswer(["Ok, das bleibt genau so im Plan. Ich ändere nichts."]);
  if (!s.kinds.length && !free && !/\bnur (das |noch das )?(wichtig|noetig)|\boptional|\b\d+([._]\d+)? ?(km|kilometer)\b/.test(t)) return null;
  if (/\bzeit\b/.test(t) && /\bnur\b[^,]*(\b\d+ ?(min|minuten|h|stunden?)\b|\bkurz\b|\bwenig\b)/.test(t)) return null;      // wenig Zeit ist nicht "kein Training"
  const rest = /\brest\b[^,]*\b(weg\w*|raus\w*|ausfallen|streich\w*|absagen)\b/.test(t), [most, but] = rest ? ["weg", t] : t.split(/\b(?:ausser|bis auf)\b/), spare = but && pcKinds(but.replace(/@[\d-]+@/g, " "))[0];      // "alles weg ausser Lauf", "alles ausser Beine", "Lauf, Rest weg"
  if (spare) { const w = pcCap(pcDateWord(s.dates.find(d => d >= today) || today)); return { unclear: { lines: ["Meinst du das?"], chips: [PC_NEG.test(most) || free ? `${w} nur ${spare.label}` : `${w} ${pcNo(spare.label)}`] } }; }
  const segs = pcSegments(t), has = (k) => s.kinds.some(x => x.k === k);

  if (has("push") || has("pull")) {
    const d = s.dates.find(x => x >= today), w = d ? pcCap(pcDateWord(d)) : "Samstag";
    return pcAnswer(["Push und Pull gibt es im aktuellen Plan nicht mehr.", "Dafür trainierst du den Oberkörper mit EMOM (Klimmzüge, Liegestütze) und Schulter/Arme."], [`${w} EMOM`, `${w} Schulter/Arme`, "Wann ist Schulter/Arme?"]);
  }
  if (has("langrad")) return pcAnswer(["Das lange Rad ist im vereinbarten Plan nicht vorgesehen. Deine Zeit steckt in den Läufen, die bringen dir für den Backyard mehr."], ["Nächster langer Lauf"]);
  const km = PC_KM.exec(t);
  if (km && /\b(gelaufen|gefahren|gemacht|geschafft)\b/.test(t)) return pcAnswer(["Deine Uhr trägt die Kilometer selbst ein. Ich muss nichts ändern."]);
  if (km && !PC_NEG.test(t)) return pcKm(s, parseFloat(km[1].replace("_", ".")));
  const ahead = s.dates.filter(d => d >= today);
  if (/\boder\b(?! (so|was|nicht)\b)/.test(t) && ahead.length > 1 && ahead.length < 5)
    return { unclear: { lines: ["Welcher Tag soll es sein?"], chips: ahead.map(d => { const w = pcCap(pcDateWord(d)), k = s.kinds[0]; return !k ? `${w} kein Training` : PC_NEG.test(t) ? `${w} ${pcNo(k.label)}` : `${pcCap(k.label)} auf ${pcDateWord(d)}`; }) } };

  const changes = [];
  let same = null;
  for (const x of segs) {
    const r = pcSegChange(x, s, segs.length);
    if (!r) continue;
    if (r.same) { same = same || r; continue; }                       // steht schon so da: der Rest des Satzes gilt trotzdem
    if (!r.change) return r;                                          // lieber gar nichts als nur die Haelfte
    changes.push(r.change);
  }
  if (!changes.length) return same;
  const c = changes.length === 1 ? changes[0] : pcJoin(changes);
  return { change: same ? { ...c, lines: [...c.lines, same.answer.lines[0]] } : c };
}

function pcJoin(list) {
  return { say: list.map(c => c.say).join(", "), title: list.map(c => c.title).join(" · "), lines: list.flatMap(c => c.lines), warn: [...new Set(list.map(c => c.warn).filter(Boolean))].join(" "), alts: [], plan: list.some(c => c.plan),
    run: () => editOverrides({ title: "Plan geändert", text: list.map(c => c.title).join(" · "), plan: list.some(c => c.plan) }, o => list.forEach(c => c.mutate(o))) };
}

function pcSegChange(x, s, count) {
  const today = isoToday();
  let dates = [...new Set(x.dates)].sort();
  if (!dates.length) {
    if (x.done || x.time || x.only || /\bkeine zeit\b/.test(x.plain)) dates = [today];
    else if (x.free) return pcAnswer(["Welcher Tag soll frei sein?"], ["Heute kein Training", "Morgen kein Training", "Wochenende kein Training"]);
    else if ((x.neg || x.move) && openSickness()) dates = [today];
    else if (x.neg || x.move) {
      const next = coachNextUnits(u => x.kinds.some(k => k.test(u)), 3), label = x.kinds[0].label;
      return next.length ? pcAnswer([`Welcher Tag? ${label} im Plan:`, ...next.map(h => `${pcDay(h.date)}: ${unitTitle(h.unit)}`)], next.map(h => (x.neg ? `${pcCap(pcDateWord(h.date))} ${pcNo(label)}` : `${label} von ${pcDateWord(h.date)} auf …`)).filter(c => !c.includes("…")))
        : pcAnswer([`Ich finde in den nächsten Wochen ${pcNo(label)} im Plan.`]);
    } else return null;
  }
  if (x.every) return pcAnswer(["Jede Woche gleich kann ich hier nicht einstellen, nur einzelne Tage."], [x.kinds.length && !x.free ? `${pcCap(pcDateWord(dates[0]))} ${pcNo(x.kinds[0].label)}` : `${pcCap(pcDateWord(dates[0]))} kein Training`]);
  if (x.from1 && dates.length === 1 && (x.free || x.neg)) {
    const sun = isoAddDays(isoMondayOf(dates[0]), 6), what = x.free || !x.kinds.length ? "Training" : x.kinds[0].label, w = pcCap(pcDateWord(dates[0]));
    return { unclear: { lines: [`Ab ${pcDay(dates[0])}: bis wann?`], chips: [`${w} ${pcNo(what)}`, ...(sun > dates[0] ? [`${w} bis ${pcDateWord(sun)} ${pcNo(what)}`] : [])] } };
  }
  if (!x.done && dates.every(d => d < today)) return pcAnswer([`${pcDay(dates[0])} ist vorbei. Verpasstes nicht nachholen, einfach nach Plan weitermachen.`], ["Was steht heute an?"]);
  dates = x.done ? dates : dates.filter(d => d >= today);
  if (dates.length > 14) return pcAnswer(["Mehr als zwei Wochen auf einmal ändere ich nicht.", "Bist du länger weg oder krank? Dann melde dich krank oder trag Urlaub im Dienstplan ein."], [{ label: "Dienstplan öffnen", tab: "dienstplan" }]);
  const unknown = dates.find(d => !dayFor(d).known);
  if (unknown) return pcAnswer([`So weit reicht dein Plan nicht: ${pcDay(unknown)}${unknown.slice(0, 4)}.`]);

  // "ich habe Freitag frei": von der Arbeit oder vom Training? Nicht raten.
  if (x.free && !x.neg && /\b(frei\w*|urlaub|pause)\b/.test(x.plain) && /\b(habe|haben|bekomme|kriege|arbeit\w*|urlaub|schicht)\b/.test(s.t) && !/\b(training|trainings?frei|gern|gerne)\b/.test(s.t))
    return { unclear: { lines: ["Frei von der Arbeit oder kein Training? Das ist ein Unterschied."], chips: [`${pcCap(pcDateWord(dates[0]))} kein Training`, { label: "Dienstplan öffnen", tab: "dienstplan" }] } };

  if (openSickness()) {
    if (!x.free || x.notFree) return pcAnswer(["Du bist krank gemeldet, das Training pausiert sowieso.", "Nach der Gesundmeldung wird der Plan neu berechnet. Einzelne Einheiten änderst du am besten dann."], ["Wann darf ich wieder trainieren?"]);
    const later = dates.filter(d => d > today);
    if (!later.length) return pcAnswer(["Heute ist sowieso Pause, du bist krank gemeldet. Es ändert sich nichts."]);
    return { change: pcRestDayChange(later) };
  }
  if (x.notFree || (x.again && !x.neg)) return pcRestore(dates, x);
  if (x.only) return pcOnlyMain(dates);
  if (x.done && x.kinds.length) return x.neg ? null : pcDone(dates, x.kinds);
  if (x.free) return pcFree(dates, /\b(alles weglassen|nichts verschieben|ersatzlos)\b/.test(s.t), s.part || s.time);
  if (x.neg) return pcDrop(dates, x.kinds);
  if (/\bnur\b/.test(x.plain) && x.kinds.length && !x.move && !x.neg && s.weekOnly) return { unclear: { lines: ["Das geht nur für einzelne Tage. Ich habe nichts geändert."], chips: [`Heute nur ${x.kinds[0].label}`, `Morgen nur ${x.kinds[0].label}`] } };
  if (/\bnur\b/.test(x.plain) && x.kinds.length && !x.move && !x.time && dates.length === 1) {
    const day = dayFor(dates[0]), keep = (u) => x.kinds.some(k => k.test(u)), w = pcCap(pcDateWord(dates[0])), label = x.kinds.map(k => k.label).join(" und ");
    if (day.units.some(u => pcIsOpen(u) && keep(u))) return pcOnlyMain(dates, keep, label);
    if (day.units.some(u => pcIsOpen(u) && !isMorningUnit(u))) return { unclear: { lines: [`${label} steht ${/^(Heute|Morgen)$/.test(w) ? w.toLowerCase() : `am ${w}`} nicht im Plan. Das wären zwei Schritte:`], chips: [`${w} kein Training`, `${pcCap(x.kinds[0].label)} auf ${pcDateWord(dates[0])}`] } };
  }
  return pcMove(x, dates, s, count);
}

/** Einzelne Einheiten fallen aus */
function pcDrop(dates, kinds) {
  const hits = dates.flatMap(d => dayFor(d).units.filter(u => pcIsOpen(u) && kinds.some(k => k.test(u))).map(unit => ({ date: d, unit }))), label = kinds.map(k => k.label).join(" und ");
  if (!hits.length) return { same: true, ...pcAnswer([`${pcDays(dates)}: ${pcCap(pcNo(label))} offen. Es gibt nichts zu ändern.`], [`Was steht ${pcDateWord(dates[0]) === "heute" || pcDateWord(dates[0]) === "morgen" ? "" : "am "}${pcDateWord(dates[0])} an?`]) };
  const none = kinds.filter(k => !hits.some(h => k.test(h.unit)));
  const alt = hits.length === 1 && hits[0].unit.tag === "pflicht" ? suggestMoves(isoMondayOf(hits[0].date), hits[0].unit, hits[0].date)[0] : null;
  const rest = dates.length === 1 ? dayFor(dates[0]).units.filter(u => pcIsOpen(u) && !hits.some(h => h.unit === u) && !isMorningUnit(u)) : [];
  const mutate = (o) => hits.forEach(h => pcSetStatus(o, h.date, h.unit, "skipped"));
  const title = `${pcDays(dates)}: ${kinds.map(k => pcNo(k.label)).join(" und ")}`;
  return { change: {
    say: `${pcSayDays(dates)} ${kinds.map(k => pcNo(k.label)).join(" und ")}`, title, mutate,
    lines: [...hits.map(h => `${dates.length > 1 ? `${pcDayShort(h.date)}: ` : ""}${unitTitle(h.unit)} fällt aus.`), ...(none.length ? [`${none.map(k => k.label).join(" und ")}: steht da nicht im Plan.`] : []), ...(rest.length ? [`Bleibt: ${rest.map(unitTitle).join(", ")}.`] : [])],
    alts: alt ? [`${coachKindWord(hits[0].unit)} von ${pcDateWord(hits[0].date)} auf ${pcDateWord(alt.date)}`] : [], altText: alt ? "Lieber verschieben?" : "",
    run: () => editOverrides({ title: "Fällt aus", text: title }, mutate),
  } };
}

/** Ganze Tage ohne Training: Wichtiges wandert auf passende Tage der Woche (hoechstens zwei Einheiten), der Rest faellt aus. */
function pcFree(dates, dropAll, clock) {
  const items = dates.flatMap(d => dayFor(d).units.filter(u => pcIsOpen(u) && !isMorningUnit(u) && !u.isExtra).map(unit => ({ date: d, unit })));
  const extras = dates.flatMap(d => dayFor(d).units.filter(u => pcIsOpen(u) && u.isExtra).map(unit => ({ date: d, unit })));
  const head = pcDays(dates);
  if (!items.length && !extras.length) return { same: true, ...pcAnswer([`${head}: Da steht sowieso kein Training an. Es gibt nichts zu ändern.`]) };
  const rank = (u) => (u.keySession ? 0 : u.type === "lauf" ? 1 : isLegStrength(u) ? 2 : u.type === "kraft" ? 3 : 4), used = [], moves = [];
  if (!dropAll) items.filter(x => x.unit.tag === "pflicht").sort((a, b) => rank(a.unit) - rank(b.unit)).forEach(x => {
    if (moves.length >= 2) return;
    const slot = suggestMoves(isoMondayOf(x.date), x.unit, x.date).find(m => !dates.includes(m.date) && !used.includes(m.date) && dayFor(m.date).units.filter(u => pcIsOpen(u) && u.tag === "pflicht").length < 2);
    if (slot) { used.push(slot.date); moves.push({ ...x, to: slot.date, time: slot.time }); }
  });
  const off = [...items.filter(x => !moves.some(m => m.unit === x.unit)), ...extras];
  const mutate = (o) => { moves.forEach(m => pcSetMove(o, m, m.to, m.time)); off.forEach(x => pcSetStatus(o, x.date, x.unit, "skipped")); };
  const say = `${pcSayDays(dates)} kein Training`;
  return { change: {
    say, title: `${head}: kein Training`, mutate,
    lines: [...moves.map(m => `${unitTitle(m.unit)} wandert auf ${pcDayShort(m.to)}${m.time ? `, ${m.time} Uhr` : ""}.`), ...(off.length ? [`${off.length === 1 ? "Fällt" : "Fallen"} aus: ${[...new Set(off.map(x => unitTitle(x.unit)))].join(", ")}.`] : []), ...(clock ? ["Das gilt für den ganzen Tag, nicht nur für eine Uhrzeit."] : [])],
    alts: moves.length ? [`${say}, alles weglassen`] : [], altText: moves.length ? "Lieber nichts verschieben?" : "",
    run: () => editOverrides({ title: "Trainingsfrei eingetragen", text: head }, mutate),
  } };
}

/** Nur waehrend einer Krankheit: der Plan wird danach ohnehin neu berechnet, der Planer haelt den Tag dann frei. */
function pcRestDayChange(dates) {
  const mutate = (o) => { const p = o.__plan = o.__plan || { version: 1 }, st = p.settings = p.settings || {}; st.restDays = [...new Set([...(st.restDays || []), ...dates])].sort(); };
  const head = pcDays(dates);
  return { say: `${pcSayDays(dates)} kein Training`, title: `${head}: kein Training`, plan: true, mutate, lines: [`Der Planer hält ${dates.length > 1 ? "die Tage" : "den Tag"} frei, wenn er den Plan nach deiner Krankheit neu berechnet. Der Rest der Woche verteilt sich dann neu.`], run: () => editOverrides({ title: "Trainingsfrei eingetragen", text: head, plan: true }, mutate) };
}

/** "Freitag doch trainieren": Ausgefallenes wieder oeffnen, Verschobenes zurueckholen */
function pcRestore(dates, x) {
  const want = (u) => !x.kinds.length || x.kinds.some(k => k.test(u));
  const off = dates.flatMap(d => dayFor(d).units.filter(u => u.status === "skipped" && want(u)).map(unit => ({ date: d, unit })));
  const away = dates.flatMap(d => weekDays(isoMondayOf(d)).flatMap(o => o.units.filter(u => u.movedFromWeekday === weekdayNameOf(d) && pcIsOpen(u) && want(u)).map(unit => ({ date: o.date, unit, to: d }))));
  const rest = ((planInputs().settings || {}).restDays || []).filter(d => dates.includes(d));
  if (!off.length && !away.length && !rest.length) return pcAnswer([`${pcDays(dates)}: Da ist nichts ausgefallen oder verschoben. Es bleibt alles, wie es ist.`]);
  const mutate = (o) => {
    off.forEach(h => pcSetStatus(o, h.date, h.unit, "planned"));
    away.forEach(h => pcSetMove(o, h, h.to, ""));
    if (rest.length) o.__plan.settings.restDays = o.__plan.settings.restDays.filter(d => !rest.includes(d));
  };
  const title = `${pcDays(dates)}: doch wieder Training`;
  return { change: { say: `${pcCap(pcDateWord(dates[0]))} doch trainieren`, title, plan: rest.length > 0, mutate,
    lines: [...off.map(h => `${unitTitle(h.unit)} steht wieder im Plan.`), ...away.map(h => `${unitTitle(h.unit)} kommt von ${pcDayShort(h.date)} zurück.`), ...(rest.length ? ["Der Ruhetag wird gelöscht."] : [])],
    run: () => editOverrides({ title: "Steht wieder im Plan", text: title, plan: rest.length > 0 }, mutate) } };
}

/** "Heute nur das Wichtigste": optionale Einheiten fallen aus. "Heute nur Lauf": alles andere faellt aus. */
function pcOnlyMain(dates, keep = (u) => u.tag === "pflicht", word = "das Wichtigste") {
  const off = dates.flatMap(d => dayFor(d).units.filter(u => pcIsOpen(u) && !keep(u) && !isMorningUnit(u)).map(unit => ({ date: d, unit })));
  if (!off.length) return pcAnswer([word === "das Wichtigste" ? `${pcDays(dates)}: Da steht nichts Optionales im Plan.` : `${pcDays(dates)}: Außer ${word} steht da sowieso nichts im Plan.`]);
  const main = dates.flatMap(d => dayFor(d).units.filter(u => pcIsOpen(u) && keep(u) && !isMorningUnit(u))), mutate = (o) => off.forEach(h => pcSetStatus(o, h.date, h.unit, "skipped"));
  const title = `${pcDays(dates)}: nur ${word}`;
  return { change: { say: `${pcCap(pcDateWord(dates[0]))} nur ${word}`, title, mutate, lines: [`Fällt aus: ${off.map(h => unitTitle(h.unit)).join(", ")}.`, main.length ? `Bleibt: ${main.map(unitTitle).join(", ")}.` : "Sonst steht nichts an."], run: () => editOverrides({ title: `Nur ${word}`, text: title }, mutate) } };
}

function pcDone(dates, kinds) {
  const past = dates.filter(d => d <= isoToday());
  if (!past.length) return pcAnswer(["Das liegt noch in der Zukunft. Abhaken geht erst, wenn du es gemacht hast."]);
  const hits = past.flatMap(d => dayFor(d).units.filter(u => u.status !== "done" && kinds.some(k => k.test(u))).map(unit => ({ date: d, unit }))).slice(0, 3);
  if (!hits.length) return pcAnswer([dayFor(past[0]).units.some(u => kinds.some(k => k.test(u))) ? "Stark! Das ist schon abgehakt." : "Stark! Im Plan stand das an dem Tag nicht. Deine Uhr trägt die Einheit selbst ein."]);
  const mutate = (o) => hits.forEach(h => pcSetStatus(o, h.date, h.unit, "done")), title = `${pcDay(hits[0].date)}: ${hits.map(h => unitTitle(h.unit)).join(", ")} erledigt`;
  return { change: { say: `${coachKindWord(hits[0].unit)} ${pcDateWord(hits[0].date) === "heute" ? "heute " : ""}erledigt`, title, mutate, lines: ["Ich hake das für dich ab."], run: () => editOverrides({ title: "Erledigt", text: title }, mutate) } };
}

/** Kilometer wuenschen: weniger geht immer (ohne Eintrag), mehr nicht. */
function pcKm(s, km) {
  const date = s.dates.find(d => d >= isoToday()), run = s.kinds.some(k => ["lauf", "lang"].includes(k.k));
  if (!(km > 0)) return pcAnswer(["0 km ist kein Lauf. Soll er ausfallen?"], [`${date ? pcCap(pcDateWord(date)) : "Heute"} kein Lauf`]);
  if (!run && s.kinds.some(k => k.k === "rad")) return pcAnswer(["Beim Rad zählt die Zeit und der Puls, nicht die Kilometer. Ich ändere nichts."], ["Wann ist Rad?"]);
  if (s.weekOnly || /\bwoche\b/.test(s.norm)) {
    const mon = isoMondayOf(date || isoToday()), sum = coachRunKm(mon), w = mon === isoMondayOf(isoToday()) ? "Diese Woche" : `Woche ab ${fmtDateShort(mon)}`;
    return km < sum ? pcAnswer([`${w} stehen ${fmtNum(sum, 0)} km im Plan. Weniger geht immer, lauf einfach kürzer.`]) : pcHold(s, `${w} bleibt es bei ${fmtNum(sum, 0)} km Laufen.`);
  }
  if (!date) return pcAnswer(["Kilometer stelle ich nicht einzeln um. Der Plan steigert sich von selbst."], ["Nächster langer Lauf", "Wie viel laufe ich diese Woche?"]);
  const u = dayFor(date).units.find(x => x.type === "lauf" && x.status !== "skipped"), plan = u ? unitKm(u) : null;
  if (openSickness() && (!u || isSickOn(date))) return pcAnswer([date === isoToday() ? "Heute nicht, du bist krank gemeldet." : "Erst, wenn du wieder gesund bist.", "Laufen geht wieder ohne Fieber, ohne Husten aus der Brust und wenn du dich einen ganzen Tag gut fühlst."], ["Wann darf ich wieder trainieren?"]);
  if (!u) return pcHold(s, `${pcDay(date)} ist kein Lauf geplant.`);
  if (plan == null) return pcAnswer([`${pcDay(date)}: ${unitTitle(u)}. Kilometer stehen da nicht fest.`]);
  if (km < plan) return pcAnswer([`Ja, kürzer geht immer: ${pcDay(date)} ${fmtNum(km)} statt ${fmtNum(plan)} km.`, "Dafür muss ich nichts ändern, deine Uhr trägt die echten Kilometer ein."]);
  if (km === plan) return pcAnswer([`Passt, genau so steht es im Plan: ${pcDay(date)} ${fmtNum(plan)} km.`]);
  return pcHold(s, `${pcDay(date)} bleibt es bei ${fmtNum(plan)} km.`);
}

/** Verschieben: "Lauf auf Samstag", "Donnerstag Beine", "Lauf heute um 18 Uhr" */
function pcMove(x, dates, s, count) {
  const today = isoToday(), kinds = x.kinds;
  if (!kinds.length) return null;
  const to = x.to || (dates.length > 1 && (x.from || x.move) ? dates.find(d => d !== x.from) : dates[dates.length - 1]);
  if (dates.length > 2 && x.to) {                                      // "den langen Lauf am Wochenende auf Freitag": nur an einem der Tage steht so eine Einheit
    const has = dates.filter(d => d !== to && d >= today && dayFor(d).units.some(u => kinds.some(k => k.test(u)) && !u.isExtra && pcIsOpen(u)));
    if (has.length === 1) dates = [has[0], to];
  }
  const src = x.from || (dates.length === 2 ? dates.find(d => d !== to) : null);
  if (to < today) return pcAnswer([`${pcDay(to)} ist schon vorbei.`]);
  if (s.weekOnly) return pcAnswer(["Verschieben geht nur innerhalb einer Woche (Montag bis Sonntag)."], coachNextUnits(u => kinds[0].test(u), 1).map(h => `${pcCap(pcDateWord(h.date))} ${pcNo(kinds[0].label)}`));
  if (kinds.length > 1) return { unclear: { lines: ["Eins nach dem anderen, bitte:"], chips: kinds.slice(0, 3).map(k => `${pcCap(k.label)} auf ${pcDateWord(to)}`) } };
  if (s.part && !x.time) return { unclear: { lines: ["Um wie viel Uhr?"], chips: { vormittag: [9, 10, 11], mittag: [12, 13], nachmittag: [15, 16, 17], abend: [18, 19, 20] }[s.part].map(h => `${pcCap(kinds[0].label)} ${src ? `von ${pcDateWord(src)} ` : ""}auf ${pcDateWord(to)} um ${h} Uhr`) } };
  if (x.time && to === today && hmToMin(x.time) < nowMin()) return pcAnswer([`${x.time} Uhr ist heute schon vorbei.`]);
  if (dates.length > 2) return { unclear: { lines: ["Bitte nur einen Tag nennen, auf den die Einheit soll."], chips: [`${pcCap(kinds[0].label)} auf ${pcDateWord(dates[0])}`] } };
  const target = dayFor(to), monday = target.weekStart, label = kinds[0].label, isIt = (u) => kinds.some(k => k.test(u)) && !u.isExtra;
  const there = target.units.find(u => isIt(u) && u.status !== "skipped");
  if (there && !src) {
    if (x.time) return { change: pcMoveChange({ date: to, unit: there }, to, x.time) };
    const t = unitTimeInfo(there).time;
    return { same: true, ...pcAnswer([`Steht schon im Plan: ${pcDay(to)}${t ? `, ${t} Uhr` : ""}, ${unitTitle(there)}${there.status === "done" ? " (erledigt)" : ""}.`], [`Was steht ${/^(heute|morgen)$/.test(pcDateWord(to)) ? "" : "am "}${pcDateWord(to)} an?`]) };
  }
  if (src && isoMondayOf(src) !== monday) return pcAnswer(["Verschieben geht nur innerhalb einer Woche (Montag bis Sonntag).", "Sonst passt die Belastung in beiden Wochen nicht mehr."]);
  const cand = (weekDays(monday) || []).filter(d => d.date >= today && d.date !== to && (!src || d.date === src)).flatMap(d => d.units.filter(u => isIt(u) && pcIsOpen(u)).map(unit => ({ date: d.date, unit })))
    .sort((a, b) => (a.unit.keySession ? 1 : 0) - (b.unit.keySession ? 1 : 0) || Math.abs(daysBetweenIso(a.date, to)) - Math.abs(daysBetweenIso(b.date, to)));
  if (!cand.length) return src ? pcAnswer([`${pcDay(src)}: ${pcCap(pcNo(label))} offen.`]) : pcHold(s, `Diese Woche: ${pcNo(label)} mehr offen. Auf ${pcDayShort(to)} kann ich also nichts legen.`);
  if (there && src) return pcAnswer([`${pcDay(to)} steht schon ${unitTitle(there)}. Zweimal am selben Tag ist zu viel.`]);
  const c = pcMoveChange(cand[0], to, x.time);
  if (count === 1) {
    const others = cand.slice(1, 3).map(h => `${coachKindWord(h.unit)} von ${pcDateWord(h.date)} auf ${pcDateWord(to)}`);
    if (others.length && !c.alts.length) { c.alts = others; c.altText = "Oder eine andere Einheit?"; }
  }
  return { change: c };
}

/** Kurzwort, das der Coach selbst wieder versteht */
function coachKindWord(u) { const k = PC_KINDS.find(x => !["beine", "kraft"].includes(x.k) && x.test(u)); return k ? k.label.replace(/^langer/, "Langer") : unitTitle(u); }

function pcMoveChange(hit, to, time) {
  const { unit, date } = hit, same = to === date, target = dayFor(to), monday = target.weekStart, list = same ? [] : suggestMoves(monday, unit, date), good = list.find(m => m.date === to);
  const at = time || (same ? "" : (good && good.time) || suggestTimeForDay(to, unit) || ""), was = unitTimeInfo(unit).time, warns = [];
  if (!same) {
    const near = (n, test) => dayFor(isoAddDays(to, n)).units.some(u => u !== unit && u.status !== "skipped" && test(u));
    if (isLegStrength(unit) && [-1, 0, 1].some(n => near(n, isLegStrength))) warns.push("Der andere Beintag ist direkt daneben. Besser sind zwei Tage Abstand.");
    else if (isLegStrength(unit) && near(1, isKeyRun)) warns.push("Am Tag danach steht ein wichtiger Lauf. Mit schweren Beinen wird er zäh.");
    else if (isKeyRun(unit) && near(-1, isLegStrength)) warns.push("Am Tag davor ist Beintraining. Der Lauf wird mit schweren Beinen zäh.");
    else if (isHardUnit(unit) && [-1, 0, 1].some(n => near(n, isHardUnit))) warns.push("Direkt daneben liegt schon eine harte Einheit.");
    if (target.isRest) warns.push(`${target.weekday} ist eigentlich dein Ruhetag.`);
    if (!at) warns.push("Ich finde keine freie Zeit, die Einheit steht dann ohne Uhrzeit da.");
  }
  if (time) {                                                         // selbst gewaehlte Uhrzeit: liegt sie in Schicht oder Fahrt?
    const a = hmToMin(time), end = a + (Number(unit.plannedDurationMin) || 30), gym = isGymUnit(unit), busy = awayBlocks(to).find(b => a < (gym ? b.end : b.to) && end > (gym ? b.start : b.from));
    if (busy) warns.push(`Da passt es nicht: ${eventTitle(busy.it)} ${busy.it.start}${busy.it.end ? `–${busy.it.end}` : ""}, mit Fahrt unterwegs ${minToHm(Math.max(0, busy.from))}–${minToHm(Math.min(1439, busy.to))}.`);
  }
  const alt = warns.length ? list.filter(m => m.date !== to).slice(0, 2) : [], word = coachKindWord(unit);
  return {
    say: same ? `${word} ${pcDateWord(to)} um ${at} Uhr` : `${word} von ${pcDateWord(date)} auf ${pcDateWord(to)}`, title: `${unitTitle(unit)} auf ${pcDay(to)}${at ? `, ${at} Uhr` : ""}`,
    lines: [same ? (was ? `Bisher ${was} Uhr.` : "Bisher ohne feste Uhrzeit.") : `Bisher ${pcDay(date)}${was ? `, ${was} Uhr` : ""}. Der Rest der Woche bleibt gleich.`], warn: warns.join(" "),
    alts: alt.map(m => `${word} von ${pcDateWord(date)} auf ${pcDateWord(m.date)}`), altText: alt.length ? "Passt besser:" : "",
    mutate: (o) => pcSetMove(o, hit, to, at), run: () => moveUnit({ weekStart: monday, home: unit.homeWeekday, name: unit.name, to, time: at }),
  };
}

/* ---------- "Mehr machen": der Plan haelt ---------- */

function pcHold(s, first = "") {
  const w = coachVolumeText(), hint = APP_DATA && APP_DATA.planState && APP_DATA.planState.hint;
  if (hint && hint.type === "advance" && !coachWeekFixed(isoMondayOf(isoToday()))) return pcAnswer([`${first ? first + " " : ""}Deine Daten sprechen gerade für eine Steigerung.`, "Schau dir den Vorschlag weiter unten auf dieser Seite an."]);
  return pcAnswer([first || "Nein, der Plan bleibt so.", w || "Der Plan steigert sich von selbst.", "Zu schnell mehr ist der häufigste Grund für Verletzungen. Mehr gibt es, wenn deine Messwerte es zeigen, nicht nach Gefühl."], ["Was steht morgen an?", "Nächster langer Lauf"]);
}

/** Hanteln: hier darf es mehr werden, aber nach einer klaren Regel */
function pcWeightUp(t) {
  if (/\b(wiege|zugenommen|abgenommen)\b/.test(t) || !/\bmehr gewicht\b|\bgewichte?\b.*\b(steiger\w*|erhoeh\w*|hoeher|drauf\w*|zu (leicht|wenig))\b|\buebung(en)?\b.*\bzu (leicht|einfach)\b/.test(t)) return null;
  return pcAnswer(["Mehr Gewicht gibt es, wenn du in allen Sätzen die obere Zahl sauber schaffst, z. B. 6 bei „4–6“.", "Dann 2,5 kg mehr, an den Beinmaschinen 5 kg. Der Trainings-Modus schlägt es dir vor. Sätze und Übungen bleiben gleich."]);
}

const PC_EXERCISE = /\b(klimmzueg\w*|liegestuetz\w*|kniebeuge\w*|kreuzheben|dips?|planks?|rudern|latzug|curls?|ausfallschritt\w*|wallballs?|beinpresse|beinstrecker|beinbeuger|wadenheben|schulterdruecken|seitheben|leg raises?|bauchroller|russian twists?|uebung\w*)\b/;
/** "Klimmzüge waren zu leicht", "Liegestütze zu schwer": Regel fuers naechste Mal, der Plan bleibt */
function pcEffort(t) {
  const easy = /\bzu (leicht|einfach|wenig|locker)\b|\bschaffe\b.*\b\d+\b/.test(t), hard = /\bzu (schwer|viele?|hart|anstrengend)\b|\bnicht (ganz |alle |alles )?geschafft\b/.test(t);
  if (easy === hard || !(PC_EXERCISE.test(t) || (easy && /\b(emom|core|beintraining|krafttraining|beine)\b/.test(t)))) return null;
  if (easy) return pcAnswer(["Gut! Mehr gibt es, wenn du in allen Sätzen die obere Zahl sauber schaffst.", "Mit Gewicht: 2,5 kg mehr, an den Beinmaschinen 5 kg. Ohne Gewicht: 1 bis 2 Wiederholungen mehr pro Satz. Übungen und Sätze bleiben gleich."]);
  return pcAnswer(["Dann nimm beim nächsten Mal etwas weniger: 1 bis 2 Wiederholungen oder 2,5 bis 5 kg. Sauber geht vor schwer.",
    /\bklimmzueg/.test(t) ? "Klimmzüge: Gummiband nehmen oder langsam ablassen." : /\bliegestuetz/.test(t) ? "Liegestütze: Hände auf eine Bank stellen, das ist leichter." : "Übungen und Sätze bleiben gleich."]);
}

/** "Ich wiege 82 Kilo", "Trag 81,5 kg ein": als Gewicht eintragen, wie unter "Heute gewogen" */
function pcWeighIn(s) {
  const t = s.t, m = /\b(\d{2,3}(?:[._]\d)?) ?(?:kg|kilo\w*)\b/.exec(t) || (/\b(wiege|gewogen|waage)\b/.test(t) && /\b(\d{2,3}(?:[._]\d)?)\b/.exec(t));
  if (!m || s.kinds.length || s.dates.length > 1 || s.dates.some(d => d > isoToday()) || PC_EXERCISE.test(t)) return null;
  if (!/\b(wiege|gewicht|gewogen|waage)\b/.test(t) && !/^(@[\d-]+@ ?)?(\w+ ){0,2}(trag\w* )?(bitte )?(@[\d-]+@ ?)?\d{2,3}([._]\d)? ?(kg|kilo\w*)( ein| eintragen| bitte)*$/.test(t)) return null;
  if (/\b(mehr|weniger|zugenommen|abgenommen|abnehmen|zunehmen|ziel\w*|will|moechte|wog|war|hatte|frueher|bis)\b/.test(t)) return null;
  const kg = Math.round(parseFloat(m[1].replace("_", ".")) * 10) / 10, date = s.dates[0] || isoToday(), last = latestWeight(APP_DATA), day = date === isoToday() ? "heute" : pcDayShort(date);
  if (!(kg >= 30 && kg <= 250)) return null;
  if (manualWeightToday(date) === kg) return pcAnswer([`${fmtNum(kg)} kg sind für ${day} schon eingetragen.`]);
  return { change: { say: `Gewicht ${day}: ${fmtNum(kg)} kg`, title: `Gewicht ${day}: ${fmtNum(kg)} kg`, lines: ["Das zählt für deinen Verlauf und für die Ernährung."],
    warn: last && Math.abs(last.kg - kg) >= 4 ? `Zuletzt waren es ${fmtNum(last.kg)} kg. Stimmt die Zahl?` : "",
    run: () => editOverrides({ title: `${fmtNum(kg)} kg eingetragen` }, o => { o.__plan = o.__plan || { version: 1 }; (o.__plan.bodyWeights = o.__plan.bodyWeights || {})[date] = kg; }) } };
}

const PC_WALK = /\b(spazier\w*|spaziergang\w*|gassi|wandern|gewandert|wanderung)\b/;
const pcWalkLines = () => (isSickToday() ? ["Spazieren ist in Ordnung: langsam, warm angezogen und nur so lange, wie es dir gut tut.", "Mit Fieber bleib zu Hause."]
  : ["Spazieren zählt als Erholung, nicht als Lauf. Am Plan ändert sich nichts.", "Deine Uhr zählt die Schritte mit."]);

/** Schichten und Termine stehen im Dienstplan: hier nichts aendern, aber sagen, was eingetragen ist */
function pcRoster(s) {
  const t = s.t, d = s.dates.find(x => x >= isoToday());
  if (s.question || s.kinds.length || PC_FREE.test(t) || /\b(training|trainier\w*|sport|kann|geht|klappt|passt|schaff\w*)\b/.test(t)) return null;
  if (d && /\b(op|operation|operiert)\b/.test(t)) return pcAnswer(["Trag die OP im Dienstplan als Termin ein.", "Danach erst wieder trainieren, wenn dein Arzt es erlaubt. Sag mir dann, welche Tage frei sein sollen."], [{ label: "Dienstplan öffnen", tab: "dienstplan" }, `${pcCap(pcDateWord(d))} kein Training`]);
  const off = /\bfaellt\b.*\baus\b|\b(ausfaellt|ausgefallen|abgesagt|verschoben|verlegt|getauscht)\b/.test(t);
  const work = /\b(arbeite|arbeiten|arbeit|schicht\w*|\w+schicht|dienst\w*|termin\w*|schule|seminar\w*|pruefung\w*|unterricht)\b/.test(t) && (s.time || /\b(nicht|kein\w*|laenger|kuerzer|frueher|spaeter|statt|neue\w*|bis \d+|einspring\w*|zusaetzlich\w*)\b/.test(t));
  if (!work && !(off && d)) return null;
  const list = d ? coachWorkItems(d).map(coachItemText).join(", ") : "";
  return pcAnswer(["Schichten und Termine änderst du im Dienstplan, hier nur das Training.", ...(d ? [`Eingetragen für ${pcDay(d)}: ${list || "nichts"}.`] : [])], [{ label: "Dienstplan öffnen", tab: "dienstplan" }, ...(off && d && !/\bpruefung/.test(t) ? [`${pcCap(pcDateWord(d))} kein Training`] : [])]);
}

/** "Das alles auf morgen verschieben": eine Einheit nach der anderen anbieten */
function pcMoveAll(s) {
  const t = s.t, today = isoToday(), to = (/\b(?:auf|nach) @([\d-]+)@/.exec(t) || [])[1];
  if (!to || s.kinds.length || !PC_MOVE.test(t) || /\b(arbeit\w*|schicht\w*|termin\w*|pruefung\w*)\b/.test(t)) return null;
  const from = s.dates.find(d => d !== to && d >= today) || today, list = dayFor(from).units.filter(u => pcIsOpen(u) && !isMorningUnit(u) && !u.isExtra);
  if (openSickness()) return pcAnswer(["Du bist krank gemeldet, das Training pausiert sowieso."]);
  if (from === to || !list.length) return pcAnswer([`${pcDay(from)}: Da ist nichts offen, das ich verschieben kann.`]);
  return { unclear: { lines: ["Eins nach dem anderen. Was soll wandern?"], chips: [...list.slice(0, 3).map(u => `${coachKindWord(u)} von ${pcDateWord(from)} auf ${pcDateWord(to)}`), `${pcCap(pcDateWord(from))} kein Training`] } };
}

/* ---------- alles zusammen ---------- */

/** Satz (keine Frage) -> { change } | { answer } | { unclear } | null */
function pcStatement(s) {
  if (s.invalid.length) return pcAnswer([`Das Datum „${s.invalid[0]}“ gibt es nicht. Ich habe nichts geändert.`], ["Freitag kein Training", "Lauf auf Samstag"]);
  const illNow = PC_SICK.test(s.t) && /\b(bin|melde|liege|fuehle|habe)\b/.test(s.t) && !/\b(nicht|kein\w*) ((so|mehr|richtig) )*(krank|fieber|erkaelt\w*|grippe|infekt)\b/.test(s.t);
  const planish = s.dates.length && s.kinds.length && PC_NEG.test(s.t) && !illNow;      // "bin krank, morgen kein Lauf" ist eine Krankmeldung
  const tooth = pcAlarm(s.t) || (!planish && !PC_FREE.test(s.t) && pcTooth(s));
  if (tooth) return tooth;
  const again = pcWellAgain(s);
  if (again) return again;
  const health = !planish && pcHealth(s);
  if (health) return health;
  const pain = !planish && pcPain(s);
  if (pain) return pain;
  const load = pcLoad(s);
  if (load && !(s.dates.length && /\bschwere beine\b/.test(s.t) && !/\bhabe\b/.test(s.t)) && !(load.change && s.dates.length && !s.weekOnly && PC_FREE.test(s.t))) return load;
  if (PC_WALK.test(s.t) && !s.kinds.length && !PC_FREE.test(s.t)) return pcAnswer(pcWalkLines());
  if (/\bseil ?(spring\w*|spruenge\w*|gesprungen)\b/.test(s.t) && PC_DONE.test(s.t) && !/\b(nicht|kein\w*)\b/.test(s.t)) return pcAnswer(["Gut! Das Seilspringen gehört zum Aufwärmen. Du musst nichts eintragen."]);
  if (/\b(rolle|rad|fahrrad|rennrad)\b/.test(s.t) && /\b(kaputt|defekt|platten|werkstatt|inspektion)\b/.test(s.t) && !PC_MOVE.test(s.t) && !PC_FREE.test(s.t)) return pcAnswer(["Dann fällt das Rad so lange aus. Mach dafür keinen Lauf extra, das wäre zu viel für die Beine."], dayFor(isoToday()).units.some(u => pcIsOpen(u) && u.type === "rad") ? ["Heute kein Rad"] : []);
  const tip = !s.dates.some(d => d > isoToday()) && coachTip(s);
  if (tip) return pcAnswer(tip);
  const up = pcEffort(s.t) || pcWeightUp(s.t) || pcWeighIn(s) || pcRoster(s) || pcMoveAll(s);
  if (up) return up;
  const shorter = s.t.replace(/\b(kuerzer|verkuerz\w*|nicht (so|ganz so|zu) (lange?|weit|viel))\b/, "");
  if (shorter !== s.t && s.kinds.some(k => ["lauf", "lang"].includes(k.k)) && !PC_NEG.test(shorter) && !PC_FREE.test(shorter) && !PC_MOVE.test(shorter)) return openSickness() ? pcAnswer(["Du bist krank gemeldet, das Training pausiert sowieso."]) : pcAnswer(["Ja, kürzer geht immer. Lauf einfach weniger.", "Dafür muss ich nichts ändern, deine Uhr trägt die echten Kilometer ein."]);
  if (!s.dates.length && /\bplan\b.*\bloesch\w*|\bloesch\w*\b.*\bplan\b/.test(s.t)) return pcAnswer(["Den ganzen Plan kann ich nicht löschen.", "Einzelne Tage mache ich dir aber frei."], ["Heute kein Training"]);
  if (PC_MORE.test(s.t) && !PC_NEG.test(s.t) && !/\bmehr (schlaf\w*|ess\w*|zeit|trink\w*|pause)\b/.test(s.t) && !PC_FREE.test(s.t) && !/\b(arbeit\w*|schicht\w*|dienst)\b/.test(s.t)) return pcHold(s);
  const past = pcPast(s);
  if (past) return past;
  if (/\b(stagnier\w*|so lassen|(lass|lasse) (alles|es|das|den plan)( alles)? (so|wie)|nichts? (aendern|veraendern)|aendere? nichts|abbrechen|abbruch|vergiss (es|das)|bleiben so|bleibt so|gleich lassen|nicht (weiter )?steigern|nicht hoeher)\b/.test(s.t)) return pcAnswer(["Ok, der Plan bleibt, wie er ist. Ich ändere nichts."]);
  if ((s.kinds.length || /\blaeuft\b/.test(s.t)) && /\b(lief|laeuft|war|ging)\b.*\b(gut|super|schlecht|zaeh|okay|ok|schwer|hart|anstrengend|locker|leicht)\b/.test(s.t)) return null;
  const r = pcPlan(s);
  if (r) return r;
  // Ein Tag ist genannt, aber keine Einheit
  const d = s.dates.find(x => x >= isoToday());
  if (d && !/\b(arbeit\w*|schicht\w*|dienst\w*|essen|esse|gegessen|schlafen|wecker|aufsteh\w*|bett)\b/.test(s.t)) {
    if (/\b(kann|geht|klappt|passt|schaff\w*|packe?|will|mag|moechte)\b[^,]*\bnicht\b|\b(nichts|cancel\w*|absagen|streich\w*|loesch\w*|unterwegs|verreist|verhindert)\b|\bnicht (da|zu ?hause)\b|\bbin (ich )?weg\b|^(@[\d-]+@ ?){2,}bin ich in\b|\bbin (@[\d-]+@ ?){2,}in\b|^(@[\d-]+@ ?)+(lieber )?nicht$|^(lieber )?nicht (@[\d-]+@ ?)+$/.test(s.t)) return openSickness() && s.dates.every(x => x <= isoToday()) ? pcAnswer(["Heute ist sowieso Pause, du bist krank gemeldet. Es ändert sich nichts."]) : { unclear: { lines: [`${pcDays(s.dates.filter(x => x >= isoToday()))}: Soll das Training ausfallen?`], chips: [`${pcSayDays(s.dates.filter(x => x >= isoToday()))} kein Training`, `Was steht ${/^(heute|morgen)$/.test(pcDateWord(d)) ? "" : "am "}${pcDateWord(d)} an?`] } };
    if (/\b(training|trainier\w*|sport)\b/.test(s.t) && (s.part || /\b(spaeter|frueher|erst)\b/.test(s.t))) return { unclear: { lines: ["Welche Einheit und um wie viel Uhr?", `Schreib zum Beispiel: „Lauf ${pcDateWord(d)} um 18 Uhr“.`], chips: [`Was steht ${/^(heute|morgen)$/.test(pcDateWord(d)) ? "" : "am "}${pcDateWord(d)} an?`] } };
    if (s.time || /\btrag\w*\b.*\bein\b|\beintragen\b/.test(s.t)) return pcAnswer(["Termine und Schichten trägst du im Dienstplan ein. Hier ändere ich nur das Training."], [{ label: "Dienstplan öffnen", tab: "dienstplan" }]);
  }
  return null;
}

/** Erzaehlt, was war ("heute kein Training gemacht", "Freitag war frei"): keine Aenderung, hoechstens anbieten */
function pcPast(s) {
  const t = s.t, today = isoToday();
  if (/\bwar @[\d-]+@ (\w+ )?(frei|ruhetag)|@ war (\w+ )?(frei|ruhetag)/.test(t)) return pcAnswer(["Ok. Am Plan ändert sich nichts."]);
  if (!/\b(kein\w*|nicht|nichts)\b[^,]*\b(gemacht|trainiert|gelaufen|gefahren|geschafft)\b/.test(t)) return null;
  const open = (!s.dates.length || s.dates.includes(today)) && !openSickness() && dayFor(today).units.some(u => pcIsOpen(u) && !isMorningUnit(u));
  return open ? pcAnswer(["Der Tag ist noch nicht vorbei. Heute ist noch etwas offen."], ["Was steht heute an?", "Heute kein Training"]) : pcAnswer(["Nicht schlimm. Verpasstes nicht nachholen, einfach nach Plan weitermachen."], ["Was steht morgen an?"]);
}
