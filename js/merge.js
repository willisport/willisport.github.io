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

function fxIsObj(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
function fxClone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

function fxArrayHasIds(arr) { return Array.isArray(arr) && arr.every(it => fxIsObj(it) && it.id != null); }

function fxMergeById(b, l, s) {
  const toMap = (arr) => new Map((arr || []).map(it => [String(it.id), it]));
  const bm = toMap(b), lm = toMap(l), sm = toMap(s);
  const ids = [...sm.keys(), ...[...lm.keys()].filter(k => !sm.has(k))];
  const out = [];
  ids.forEach(id => {
    const v = fxMerge3(bm.get(id), lm.get(id), sm.get(id));
    if (v !== undefined) out.push(v);
  });
  return out;
}

/** base = Stand beim Laden, local = Stand auf der Seite, server = aktueller Serverstand. */
function fxMerge3(b, l, s) {
  if (fxDeepEqual(l, b)) return fxClone(s);            // lokal nichts geaendert -> Serverstand uebernehmen
  if (fxDeepEqual(s, b)) return fxClone(l);            // Server unveraendert -> lokale Aenderung
  if (fxDeepEqual(l, s)) return fxClone(l);
  if (fxIsObj(l) && fxIsObj(s)) {
    const bb = fxIsObj(b) ? b : {};
    const keys = new Set([...Object.keys(l), ...Object.keys(s), ...Object.keys(bb)]);
    const out = {};
    keys.forEach(k => { const v = fxMerge3(bb[k], l[k], s[k]); if (v !== undefined) out[k] = v; });
    return out;
  }
  if (Array.isArray(l) && Array.isArray(s) && fxArrayHasIds(l) && fxArrayHasIds(s) && (b === undefined || fxArrayHasIds(b))) {
    return fxMergeById(b, l, s);
  }
  return fxClone(l);                                    // Konflikt: die Seite gewinnt
}
