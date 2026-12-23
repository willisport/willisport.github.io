/* ---------------------------------------------------------------------------
   Dreiwege-Zusammenfuehrung fuer die Overrides (Schutz vor dem Ueberschreiben):
   Beim Speichern holt die Seite den aktuellen Serverstand und legt NUR ihre eigenen
   Aenderungen (lokal gegenueber dem beim Laden gemerkten Stand) darueber. So kann
   eine alte, lange offene Seite nie wieder meine (Claudes) Plan-Aenderungen ersetzen.
   Bei Konflikten (beide haben denselben Wert geaendert) gewinnt die Seite.
   --------------------------------------------------------------------------- */

function fxDeepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!fxDeepEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === "object") {
    if (Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!(k in b) || !fxDeepEqual(a[k], b[k])) return false; }
    return true;
  }
  return false;
}

/** Wie viele Einzelwerte unterscheiden sich ungefaehr? */
function fxDiffCount(a, b) {
  if (fxDeepEqual(a, b)) return 0;
  if (fxIsObj(a) && fxIsObj(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].reduce((n, k) => n + fxDiffCount(a[k], b[k]), 0);
  return Array.isArray(a) && Array.isArray(b) ? 1 + Math.abs(a.length - b.length) : 1;
}

function fxIsObj(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
function fxClone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

/** Woran erkennt man einen Listeneintrag wieder? Feld "id", sonst ein eindeutiges "date" (Tagebuch-Listen), "from" (Krankheiten),
    "key" (Extra-Einheiten) oder "name". null = Liste ohne Kennung. */
function fxArrayKey(arrays) {
  for (const field of ["id", "date", "from", "key", "name"]) {
    if (arrays.every(arr => arr.every(it => fxIsObj(it) && it[field] != null) && new Set(arr.map(it => String(it[field]))).size === arr.length)) return field;
  }
  return null;
}

function fxMergeByKey(field, b, l, s) {
  const toMap = (arr) => new Map((arr || []).map(it => [String(it[field]), it]));
  const bm = toMap(b), lm = toMap(l), sm = toMap(s);
  // Reihenfolge: hat nur die Seite umsortiert, gilt ihre; sonst die vom Server. Neues der anderen Seite kommt dahinter.
  const order = (x, y) => [...x.keys()].filter(k => y.has(k)).join("\n");
  const [first, second] = order(sm, bm) === order(bm, sm) ? [lm, sm] : [sm, lm];
  const ids = [...first.keys(), ...[...second.keys()].filter(k => !first.has(k))];
  const out = [];
  ids.forEach(id => {
    const v = fxMerge3(bm.get(id), lm.get(id), sm.get(id), ["", "", ""]);      // ein Eintrag ist keine Sammlung (fxIsMap): er bleibt ganz oder geht ganz
    if (v !== undefined) out.push(v);
  });
  if (field === "date") out.sort((x, y) => String(x.date).localeCompare(String(y.date)));
  return out;
}

/** Einfache Listen (z. B. Ruhetage): Hinzugefuegtes und Entferntes beider Seiten zusammenfuehren statt eine Liste ganz zu verwerfen. */
function fxMergeSet(b, l, s) {
  const bs = new Set(b), ls = new Set(l), ss = new Set(s);
  const out = s.filter(x => !(bs.has(x) && !ls.has(x)));
  l.forEach(x => { if (!bs.has(x) && !ss.has(x)) out.push(x); });
  const sorted = (arr) => arr.every((x, i) => i === 0 || arr[i - 1] <= x);
  return sorted(l) && sorted(s) ? out.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)) : out;
}

/** Listen, in denen dasselbe zweimal stehen darf (Extra-Einheiten eines Tages): eigener Stand, dazu das Neue der anderen Seite,
    ohne das, was sie entfernt hat. */
function fxMergeBag(b, l, s) {
  const without = (arr, minus) => { const rest = minus.map(x => JSON.stringify(x)); return arr.filter(x => { const i = rest.indexOf(JSON.stringify(x)); if (i >= 0) rest.splice(i, 1); return i < 0; }); };
  return fxClone([...without(l, without(b, s)), ...without(s, b)]);
}

/** Sammlung (Tage, Haken, Uhrzeiten ...), deren Teile einzeln zaehlen? Sonst ist es ein Eintrag, der nur als Ganzes Sinn hat (z. B. "sick"). */
const FX_PLAN_MAPS = ["shifts", "dayStatus", "bodyWeights", "weightLog", "library", "settings", "runOverrides", "layout"];
function fxIsMap(path) {
  if (path[0] === "__plan") return path.length < 2 || (path.length === 2 && FX_PLAN_MAPS.includes(path[1])) || (path.length === 3 && path[1] === "layout");      // Anordnung: jede Seite zaehlt einzeln, Handy und PC auch
  return path.length < 3 && !(path.length === 2 && path[0].startsWith("__"));
}

/** base = Stand beim Laden, local = Stand auf der Seite, server = aktueller Serverstand. path = Weg vom obersten Objekt aus. */
function fxMerge3(b, l, s, path = []) {
  if (fxDeepEqual(l, b)) return fxClone(s);            // lokal nichts geaendert -> Serverstand uebernehmen
  if (fxDeepEqual(s, b)) return fxClone(l);            // Server unveraendert -> lokale Aenderung
  if (fxDeepEqual(l, s)) return fxClone(l);
  // Eine Seite hat die ganze Sammlung geloescht (z. B. letzter Haken des Tages weg), die andere etwas dazugeschrieben: das Neue bleibt.
  const isList = Array.isArray(b), sameKind = (x) => x === undefined || (isList ? Array.isArray(x) : fxIsObj(x));
  if ((l === undefined || s === undefined) && (isList || (fxIsObj(b) && fxIsMap(path))) && sameKind(l) && sameKind(s)) {
    const none = isList ? [] : {}, out = fxMerge3(b, l ?? none, s ?? none, path);
    return out && Object.keys(out).length ? out : undefined;
  }
  if (fxIsObj(l) && fxIsObj(s)) {
    const bb = fxIsObj(b) ? b : {};
    const keys = new Set([...Object.keys(l), ...Object.keys(s), ...Object.keys(bb)]);
    const out = {};
    keys.forEach(k => { const v = fxMerge3(bb[k], l[k], s[k], [...path, k]); if (v !== undefined) out[k] = v; });
    return out;
  }
  if (Array.isArray(l) && Array.isArray(s) && (b === undefined || Array.isArray(b))) {
    const all = [b || [], l, s];
    const field = fxArrayKey(all);
    if (field && (l.length || s.length)) return fxMergeByKey(field, b, l, s);
    if (path[0] === "__extras") return fxMergeBag(b || [], l, s);
    if (all.every(arr => arr.every(x => typeof x === "string" || typeof x === "number") && new Set(arr).size === arr.length)) return fxMergeSet(b || [], l, s);
  }
  return fxClone(l);                                    // Konflikt: die Seite gewinnt
}
