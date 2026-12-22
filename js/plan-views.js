/* Ansichten rund um den Plan: Übungen ändern + Extra-Einheiten, Wochenzahlen, Laufkilometer,
   Coach-Vorschlag, Performance-Diagramme. Ergänzt plan-ui.js. */

/* ---------------------------------------------------------------------------
   Kraft: Übungsbibliothek (unabhängig vom Wochentag) + Extra-Einheiten einfügen
   --------------------------------------------------------------------------- */

const LIB_ORDER = ["upperEmom1", "plyoHybrid", "heavyLegsHybrid", "legEndurance", "armsHybrid", "coreHybrid", "ergoBlocks", "mobilityLegs"];
/* Momentan nicht gebraucht: alte Listen bleiben erhalten, stehen aber getrennt */
const LIB_ARCHIVE = ["push", "pull", "heavyLegs", "core", "coreGym", "legStabi", "legSupersets", "legAccessory", "emom1", "emom2", "armShoulders"];

function currentLibrary(data) {
  const base = JSON.parse(JSON.stringify((data && data.library) || {}));
  const mine = planInputs().library || {};
  Object.entries(mine).forEach(([k, v]) => { base[k] = { ...(base[k] || {}), ...v }; });
  return base;
}

/** Aktive Listen. Eine eigene (x_…), die er geloescht hat, steht bis zum naechsten Sync noch in den Daten - hier nicht mehr. */
function libKeys(lib) {
  const mine = planInputs().library || {};
  const rest = Object.keys(lib).filter(k => !LIB_ORDER.includes(k) && !LIB_ARCHIVE.includes(k) && (!k.startsWith("x_") || mine[k])).sort();
  return [...LIB_ORDER.filter(k => lib[k]), ...rest];
}

const libName = (e, key) => unitTitle({ name: (e && e.name) || key });

/* ---------- Uebungen aendern: Liste, bearbeitet wird in einem Blatt (dort stoert kein Neuzeichnen) ---------- */

function kraftLibraryHtml(data) {
  if (!canEdit()) return "";
  const lib = currentLibrary(data), archived = LIB_ARCHIVE.filter(k => lib[k]);
  const row = (k) => `<button type="button" class="opt-row" data-lib-open="${escapeHtml(k)}"><span class="opt-main"><b>${escapeHtml(libName(lib[k], k))}</b><small>${(lib[k].exercises || []).length} Übungen · ${fmtMin(lib[k].durationMin || 15)}</small></span>${icon("edit", 18)}</button>`;
  return foldCardHtml("kraft-liste", "Übungen ändern", "", `
      <div class="opt-list">${libKeys(lib).map(row).join("")}</div>
      <div class="sheet-actions is-row"><button type="button" class="btn-big" data-lib-new>${icon("plus", 18)}Neue Liste</button><button type="button" class="btn-big" data-extra-open>${icon("calendar", 18)}Extra-Einheit einplanen</button></div>
      ${archived.length ? `<details class="lib-old" data-dkey="kraft-alt"><summary>Alte Listen (${archived.length}), der Plan nutzt sie nicht ${icon("down", 16)}</summary><div class="opt-list">${archived.map(row).join("")}</div></details>` : ""}`);
}

function libExerciseRowHtml(e, i, open = false) {
  return `
    <details class="lib-ex" ${i == null ? "" : `data-i="${i}"`} ${open ? "open" : ""}>
      <summary><span class="lx-head"><b>${escapeHtml(e.name || "Neue Übung")}</b><small>${escapeHtml([fmtSets(e), fmtRest(e.rest)].filter(Boolean).join(" · "))}</small></span>${icon("down", 18)}</summary>
      <label class="lx-f">Übung<input type="text" class="text-input lx-name" value="${escapeHtml(e.name)}" maxlength="160" autocomplete="off"></label>
      <div class="lx-3">
        <label class="lx-f">Sätze<input type="text" inputmode="numeric" class="text-input lx-sets" value="${escapeHtml(e.sets)}" maxlength="3" autocomplete="off"></label>
        <label class="lx-f">Wiederh.<input type="text" class="text-input lx-reps" value="${escapeHtml(e.reps)}" maxlength="40" placeholder="8–10" autocomplete="off"></label>
        <label class="lx-f">Pause<input type="text" class="text-input lx-rest" value="${escapeHtml(e.rest === "-" ? "" : e.rest)}" maxlength="60" placeholder="90 s" autocomplete="off"></label>
      </div>
      <div class="lx-actions">
        <button type="button" class="btn-small lx-anim" hidden>${icon("play", 16)}Zeigen</button>
        <button type="button" class="icon-btn lx-up" aria-label="Nach oben">${icon("back", 20)}</button>
        <button type="button" class="icon-btn lx-down" aria-label="Nach unten">${icon("back", 20)}</button>
        <button type="button" class="icon-btn lx-del" aria-label="Übung entfernen">${icon("trash", 20)}</button>
      </div>
    </details>`;
}

function libDetailFromExercises(key, dur, exs) {
  if (/emom/i.test(key)) return `${dur} min: jede Minute ` + exs.map(x => `${String(x.reps).replace(/\s*pro Minute/i, "")} ${x.name}`).join(" + ");
  return exs.map(x => x.name).join(", ");
}

/** Eingaben im Blatt lesen: {entry, error, field}. Angaben, fuer die es kein Feld gibt (z. B. ein altes Gewicht), bleiben erhalten. */
function readLibSheet(el, key, orig) {
  const val = (root, sel) => root.querySelector(sel).value.trim(), fail = (field, error) => ({ field, error });
  const name = val(el, ".lb-name"), dur = Number(val(el, ".lb-dur").replace(",", ".")), exercises = [];
  if (!name) return fail(el.querySelector(".lb-name"), "Gib der Liste einen Namen.");
  if (!Number.isInteger(dur) || dur < 1 || dur > 240) return fail(el.querySelector(".lb-dur"), "Dauer: bitte 1 bis 240 Minuten.");
  for (const r of el.querySelectorAll(".lib-ex")) {
    const old = r.dataset.i === undefined ? null : (orig.exercises || [])[+r.dataset.i], n = val(r, ".lx-name");
    if (!n && !old) continue;                                                     // neu hinzugefuegt und leer gelassen
    if (!n) return fail(r.querySelector(".lx-name"), "Eine Übung hat keinen Namen. Zum Löschen den Papierkorb antippen.");
    const sets = Number(val(r, ".lx-sets")), reps = val(r, ".lx-reps"), rest = val(r, ".lx-rest");
    if (!Number.isInteger(sets) || sets < 1 || sets > 60) return fail(r.querySelector(".lx-sets"), `${n}: Sätze bitte als Zahl von 1 bis 60.`);
    if (!reps) return fail(r.querySelector(".lx-reps"), `${n}: Wie viele Wiederholungen?`);
    const same = (f, v) => (old && String(old[f] ?? "") === String(v) ? old[f] : v);              // unveraendert = genau der alte Wert
    exercises.push({ ...(old || {}), name: same("name", n), sets: same("sets", sets), reps: same("reps", reps), rest: rest || !old || old.rest !== "-" ? same("rest", rest) : "-" });
  }
  if (!exercises.length) return fail(null, "Die Liste braucht mindestens eine Übung.");
  return { entry: { name, durationMin: dur, detail: val(el, ".lb-detail"), exercises } };
}

/** Liste bearbeiten. draft = nicht gespeicherter Stand von eben ("Weiter bearbeiten") */
function openLibSheet(key, draft = null, isNew = false) {
  if (!canEdit()) return;
  const orig = isNew ? { name: "", durationMin: 15, detail: "", exercises: [] } : currentLibrary(APP_DATA)[key];
  if (!orig) return;
  const e = draft || orig, own = String(key).startsWith("x_"), changed = !!(planInputs().library || {})[key];
  let saved = false, last = draft;
  openSheet({
    title: isNew ? "Neue Liste" : libName(orig, key), cls: "lib-edit",
    html: `
      <label class="lx-f">Name<input type="text" class="text-input lb-name" value="${escapeHtml(e.name)}" maxlength="60" ${isNew && !draft ? 'placeholder="z. B. Rücken" data-autofocus' : ""} autocomplete="off"></label>
      <div class="sheet-label">Übungen</div>
      <div class="lib-exs">${(e.exercises || []).map((x, i) => libExerciseRowHtml(x, draft ? x._i : i)).join("") || libExerciseRowHtml({ name: "", sets: 3, reps: "10", rest: "60 s" }, null, true)}</div>
      <button type="button" class="btn-act lb-add">${icon("plus", 18)}Übung dazu</button>
      <div class="lx-2">
        <label class="lx-f">Dauer in Minuten<input type="text" inputmode="numeric" class="text-input lb-dur" value="${escapeHtml(e.durationMin || 15)}" maxlength="3" autocomplete="off"></label>
      </div>
      <label class="lx-f">Kurztext im Plan<textarea class="text-input lb-detail" rows="3" maxlength="600">${escapeHtml(e.detail || "")}</textarea></label>
      <p class="lb-err" role="alert" hidden></p>
      <div class="sheet-actions is-row">
        <button type="button" class="btn-big is-primary lb-save">Speichern</button>
        ${own && !isNew ? `<button type="button" class="btn-big is-danger lb-drop">${icon("trash", 18)}Liste löschen</button>` : changed ? '<button type="button" class="btn-big lb-reset">Auf Standard</button>' : ""}
      </div>`,
    onMount(el, close) {
      const start = JSON.stringify(snapshot(el));
      const err = el.querySelector(".lb-err"), box = el.querySelector(".lib-exs");
      const clean = () => box.querySelectorAll(".anim-panel").forEach(p => p.remove());
      function snapshot(root) {
        const v = (r, s) => r.querySelector(s).value;
        return { name: v(root, ".lb-name"), durationMin: v(root, ".lb-dur"), detail: v(root, ".lb-detail"),
          exercises: [...root.querySelectorAll(".lib-ex")].map(r => ({ ...(r.dataset.i === undefined ? {} : { _i: +r.dataset.i }), name: v(r, ".lx-name"), sets: v(r, ".lx-sets"), reps: v(r, ".lx-reps"), rest: v(r, ".lx-rest") })) };
      }
      const remember = () => { const now = snapshot(el); last = JSON.stringify(now) === start ? draft : now; };
      el.addEventListener("input", (ev) => {
        const r = ev.target.closest(".lib-ex");
        err.hidden = true;
        if (r) {
          const q = (s) => r.querySelector(s).value.trim();
          r.querySelector(".lx-head b").textContent = q(".lx-name") || "Neue Übung";
          r.querySelector(".lx-head small").textContent = [fmtSets({ sets: q(".lx-sets"), reps: q(".lx-reps") }), fmtRest(q(".lx-rest"))].filter(Boolean).join(" · ");
        }
        remember();
      });
      el.addEventListener("click", async (ev) => {
        const b = ev.target.closest("button"), r = b && b.closest(".lib-ex");
        if (!b) return;
        if (b.matches(".lx-del")) { clean(); r.remove(); remember(); }
        else if (b.matches(".lx-up, .lx-down")) {
          clean();
          const other = b.matches(".lx-up") ? r.previousElementSibling : r.nextElementSibling;
          if (other) { if (b.matches(".lx-up")) other.before(r); else other.after(r); b.focus(); }
          remember();
        } else if (b.matches(".lb-add")) {
          box.insertAdjacentHTML("beforeend", libExerciseRowHtml({ name: "", sets: 3, reps: "10", rest: "60 s" }, null, true));
          box.lastElementChild.querySelector(".lx-name").focus();
        } else if (b.matches(".lb-save")) {
          const res = readLibSheet(el, key, orig);
          if (res.error) {
            err.textContent = res.error; err.hidden = false;
            if (res.field) { const d = res.field.closest("details"); if (d) d.open = true; res.field.focus(); }
            return;
          }
          const k = isNew ? "x_" + res.entry.name.toLowerCase().replace(/[^a-z0-9äöüß]+/g, "_").slice(0, 24) : key;
          if (isNew && (planInputs().library || {})[k]) { err.textContent = `„${res.entry.name}“ gibt es schon. Nimm einen anderen Namen.`; err.hidden = false; return; }
          saved = true; close();
          saveLibEntry(k, orig, res.entry);
        } else if (b.matches(".lb-reset")) {
          if (!await confirmSheet({ title: "Auf Standard zurücksetzen?", text: `Deine Änderungen an „${libName(orig, key)}“ werden verworfen. Eingetragene Gewichte bleiben.`, ok: "Zurücksetzen" })) return;
          saved = true; close();
          applyPlanChange("Liste auf Standard", plan => { logWeightChanges(plan, {}, orig); if (plan.library) delete plan.library[key]; });
        } else if (b.matches(".lb-drop")) {
          if (!await confirmSheet({ title: "Liste löschen?", text: `„${libName(orig, key)}“ mit ${(orig.exercises || []).length} Übungen. Eingetragene Gewichte bleiben.`, ok: "Löschen", danger: true })) return;
          saved = true; close();
          applyPlanChange("Liste gelöscht", plan => { logWeightChanges(plan, {}, orig); if (plan.library) delete plan.library[key]; }, { text: libName(orig, key) });
        }
      });
    },
    onClose() {
      if (saved || !last) return;
      const keep = last;
      toast({ key: "liste", kind: "warn", title: "Nicht gespeichert", text: libName(isNew ? { name: keep.name || "Neue Liste" } : orig, key), ms: 12000, action: { label: "Weiter bearbeiten", fn: () => openLibSheet(key, keep, isNew) } });
    },
  });
}

/** Nur wirklich geaenderte Felder schreiben; alles andere folgt weiter dem Standard. */
function saveLibEntry(key, orig, entry) {
  const patch = {}, exs = JSON.stringify(orig.exercises || []) !== JSON.stringify(entry.exercises);
  if (exs) patch.exercises = entry.exercises;
  if (entry.name !== (orig.name || "")) patch.name = entry.name;
  if (entry.durationMin !== (Number(orig.durationMin) || 15) || !orig.name) patch.durationMin = entry.durationMin;
  if (entry.detail !== (orig.detail || "").trim()) patch.detail = entry.detail;
  // Kurztext, der nur die Uebungen aufzaehlt, zieht mit um; einen selbst geschriebenen laesst er in Ruhe
  else if (exs && (!orig.detail || orig.detail === libDetailFromExercises(key, orig.durationMin, orig.exercises || []))) patch.detail = libDetailFromExercises(key, entry.durationMin, entry.exercises);
  if (!Object.keys(patch).length) { toast({ kind: "info", title: "Nichts geändert", ms: 2500 }); return false; }
  return applyPlanChange("Übungen gespeichert", plan => {
    plan.library = plan.library || {};
    plan.library[key] = { ...(plan.library[key] || {}), ...patch };
  }, { text: `${libName(entry, key)}.` });
}

/* ---------- Extra-Einheit einplanen ---------- */

function extrasList(from) {
  const ex = loadOverrides().__extras || {};
  return Object.keys(ex).filter(d => d >= from).sort().flatMap(d => (ex[d] || []).map((x, i) => ({ d, i, x })));
}

/** Eine Extra-Einheit entfernen. Haken und Uhrzeit haengen an der Nummer: die der geloeschten gehen mit, spaetere ruecken nach. */
function dropExtra(o, date, i, lib) {
  const list = (o.__extras || {})[date] || [], day = (o[date] || {}).units || {}, times = o.__times || {};
  const nameAt = (x, n) => `${(lib[x.key] || {}).name} (extra${n ? " " + (n + 1) : ""})`;
  const move = (map, from, to) => { const v = map[from]; delete map[from]; if (to && v !== undefined) map[to] = v; };
  list.slice(i).forEach((x, k) => {
    const from = nameAt(x, i + k), to = k ? nameAt(x, i + k - 1) : null;
    move(day, from, to);
    move(times, `${date}|${from}`, to && `${date}|${to}`);
  });
  list.splice(i, 1);
  if (!list.length && o.__extras) delete o.__extras[date];
  tidyDay(o, date);
}

function openExtraSheet() {
  if (!canEdit()) return;
  const lib = currentLibrary(APP_DATA), today = isoToday(), keys = [...libKeys(lib), ...LIB_ARCHIVE.filter(k => lib[k])];
  const min = isoAddDays(today, -7), max = isoAddDays(weekKeys().pop(), 6);      // danach gibt es noch keinen Plan, dort waere sie unsichtbar
  const name = (k) => libName(lib[k], k);
  openSheet({
    title: "Extra-Einheit einplanen",
    html: `
      <label class="lx-f">Einheit<select class="text-input" id="ex-key">${keys.map(k => `<option value="${escapeHtml(k)}">${escapeHtml(name(k))}</option>`).join("")}</select></label>
      <div class="lx-2"><label class="lx-f">Tag<input type="date" class="text-input" id="ex-date" value="${today}" min="${min}" max="${max}"></label><label class="lx-f">Uhrzeit (egal = leer)<input type="time" class="text-input" id="ex-time"></label></div>
      <p class="lb-err" role="alert" hidden></p>
      <div class="sheet-actions"><button type="button" class="btn-big is-primary" id="ex-add">Einplanen</button></div>
      <div id="ex-list"></div>`,
    onMount(el, close) {
      const drawList = () => {
        const list = extrasList(isoAddDays(today, -14));                  // auch gerade vergangene, damit ein falsches Datum loeschbar bleibt
        el.querySelector("#ex-list").innerHTML = list.length ? `<div class="sheet-label">Schon eingeplant</div><ul class="kw-hist">${list.map(r => `<li><span><b>${WEEKDAYS_SHORT[weekdayNameOf(r.d)]} ${fmtDateShort(r.d)}</b> ${escapeHtml(name(r.x.key))}${r.x.time ? `, ${escapeHtml(r.x.time)}` : ""}</span><button type="button" class="icon-btn" data-d="${r.d}" data-i="${r.i}" aria-label="Löschen">${icon("trash", 20)}</button></li>`).join("")}</ul>` : "";
      };
      drawList();
      el.addEventListener("click", (e) => {
        const del = e.target.closest("[data-d]");
        if (del) {
          editOverrides({ title: "Extra-Einheit entfernt", key: "extra" }, o => dropExtra(o, del.dataset.d, +del.dataset.i, lib));
          drawList();
          return;
        }
        if (!e.target.closest("#ex-add")) return;
        const key = el.querySelector("#ex-key").value, date = el.querySelector("#ex-date").value, time = el.querySelector("#ex-time").value || null, err = el.querySelector(".lb-err");
        if (!date || date < min || date > max) { err.textContent = `Bitte einen Tag vom ${fmtDateShort(min)} bis ${fmtDateShort(max)} wählen.`; err.hidden = false; return; }
        close();
        editOverrides({ title: "Extra-Einheit eingeplant", text: `${name(key)}, ${WEEKDAYS_SHORT[weekdayNameOf(date)]} ${fmtDateShort(date)}`, key: "extra" }, o => {
          o.__extras = o.__extras || {};
          (o.__extras[date] = o.__extras[date] || []).push({ key, time });
        });
      });
    },
  });
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-lib-open], [data-lib-new], [data-extra-open]");
  if (!b) return;
  if (b.dataset.libOpen) openLibSheet(b.dataset.libOpen);
  else if (b.dataset.libNew !== undefined) openLibSheet("x_neu", null, true);
  else openExtraSheet();
});

/* ---------------------------------------------------------------------------
   Woche: Stunden je Art, Laufkilometer
   --------------------------------------------------------------------------- */

/* Stunden je Gruppe (gleiche Aufteilung wie im Telegram-Wochenrückblick) */
const HOUR_GROUPS = [
  { key: "Laufen", color: "var(--c-lauf)" },
  { key: "Rad", color: "var(--c-rad)" },
  { key: "Ergo", color: "var(--c-ergo, #ffd60a)" },
  { key: "Kraft", color: "var(--c-kraft)" },
  { key: "Core/Geräte", color: "var(--c-core)" },
  { key: "Mobility", color: "var(--muted)" },
];

function unitHourGroup(u) {
  const name = `${u.name || ""} ${u.title || ""}`;
  if (u.type === "rad") return name.includes("Ergo") ? "Ergo" : "Rad";
  if (u.type === "lauf") return "Laufen";
  if (u.type === "kraft" || u.type === "emom") return "Kraft";
  if (u.type === "core") return name.includes("Mobility") ? "Mobility" : "Core/Geräte";
  return null;
}

/** Geplante und geschaffte Minuten einer Woche: {plan, done, sickDays, byGroup: {Laufen: {plan, done}}}.
    Ausgefallene Pflicht-Einheiten zaehlen mit (sonst stuende da "100 % geschafft"), weggelassene optionale und kranke Tage nicht. */
function weekStats(days) {
  const out = { plan: 0, done: 0, sickDays: 0, byGroup: {} };
  (days || []).forEach(d => {
    const sick = isSickOn(d.date);
    if (sick) out.sickDays++;
    (d.units || []).forEach(u => {
      const g = unitHourGroup(u), m = Number(u.plannedDurationMin || u.durationMin || 0), did = u.status === "done";
      if (!g || !(m > 0) || (!did && (sick || (u.status === "skipped" && u.tag !== "pflicht")))) return;
      const p = out.byGroup[g] = out.byGroup[g] || { plan: 0, done: 0 };
      p.plan += m; out.plan += m;
      if (did) { p.done += m; out.done += m; }
    });
  });
  return out;
}

/** Laufkilometer der Woche: aus den Einheiten, sobald der Planer plannedKm liefert; sonst das groessere aus Ziel und Text */
function weekRunKm(days, targets = {}) {
  const runs = (days || []).flatMap(d => (d.units || []).filter(u => u.type === "lauf"));
  const sum = runs.reduce((s, u) => s + (unitKm(u) || 0), 0);
  return runs.some(u => Number.isFinite(u.plannedKm)) ? sum : Math.max(Number(targets.runVolumeKm) || 0, sum);
}

/* Laufkilometer einer Woche aendern: nur longKm und z2Km, alles andere in runOverrides[montag] bleibt stehen.
   Der vereinbarte Stand wird beim ersten Aendern in __plan.agreedRuns[montag] gemerkt (null = es gab keinen Eintrag). */

const RUN_FIELDS = [["longKm", "long", "Langer Lauf"], ["z2Km", "z2", "Lockerer Lauf"]];

/** {longKm, z2Km} einer Woche, wie sie gerade gelten (eigene Aenderung vor Planer) */
function weekRunValues(monday, entry) {
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday], km = (wk && wk.meta && wk.meta.runKm) || {};
  const ov = entry !== undefined ? entry || {} : (planInputs().runOverrides || {})[monday] || {};
  return { longKm: Number(ov.longKm ?? km.long) || 0, z2Km: Number(ov.z2Km ?? km.z2) || 0 };
}
function hasAgreedRuns(monday) { return Object.prototype.hasOwnProperty.call(planInputs().agreedRuns || {}, monday); }

function weekRunControlHtml(monday) {
  const wk = PLAN_DATA && PLAN_DATA.weeks && PLAN_DATA.weeks[monday];
  if (!wk || !canEdit() || monday < currentMonday()) return "";
  const cur = weekRunValues(monday), types = Object.values(wk.days || {}).flatMap(d => (d.units || []).map(u => u.type));
  if (!types.includes("lauf") || !(cur.longKm > 0) || !(cur.z2Km > 0)) return "";      // z. B. Krankheitswoche: nichts zu steuern
  const field = ([f, , label]) => `
    <div class="rk-row"><label for="rk-${f}-${monday}">${label}</label>
      <button type="button" class="icon-btn" data-rk-step="-1" data-for="rk-${f}-${monday}" aria-label="${label} kürzer">${icon("minus", 20)}</button>
      <span class="rk-field"><input type="text" inputmode="decimal" class="text-input" id="rk-${f}-${monday}" data-rk="${f}" value="${fmtNum(cur[f])}" maxlength="5" autocomplete="off"><em>km</em></span>
      <button type="button" class="icon-btn" data-rk-step="1" data-for="rk-${f}-${monday}" aria-label="${label} länger">${icon("plus", 20)}</button>
    </div>`;
  return foldCardHtml("woche-km", "Laufkilometer ändern", hasAgreedRuns(monday) ? "von dir geändert" : "", `
    <form class="rk" data-monday="${monday}">
      ${RUN_FIELDS.map(field).join("")}
      <p class="rk-diff" role="status">${runDiffHtml(monday, cur, cur)}</p>
      <div class="sheet-actions is-row"><button type="submit" class="btn-big is-primary">Übernehmen</button>
      ${hasAgreedRuns(monday) ? '<button type="button" class="btn-big" data-rk-reset>Zurück zum vereinbarten Plan</button>' : ""}</div>
    </form>`);
}

function runDiffHtml(monday, from, to) {
  const parts = RUN_FIELDS.filter(([f]) => from[f] !== to[f]).map(([f, , label]) => `${label} <b>${fmtNum(from[f])} → ${fmtNum(to[f])} km</b>`);
  return parts.length ? parts.join("<br>") : "Gilt nur für diese Woche.";
}

/** "7,5" -> 7.5 (halbe Kilometer, so rechnet auch der Planer); null = keine gueltige Angabe */
function parseKm(raw) {
  const v = /^\s*\d{1,3}([.,]\d+)?\s*$/.test(String(raw)) ? Math.round(parseFloat(String(raw).replace(",", ".")) * 2) / 2 : NaN;
  return v >= 1 && v <= 60 ? v : null;
}
function readRunForm(form) {
  return Object.fromEntries([...form.querySelectorAll("[data-rk]")].map(i => [i.dataset.rk, parseKm(i.value)]));
}

/** Laengster Lauf zuletzt: Vorwoche; war die leichter als die davor, zaehlt die davor */
function lastLongKm(monday) {
  const a = weekRunValues(isoAddDays(monday, -7)).longKm, wk = (PLAN_DATA.weeks || {})[isoAddDays(monday, -7)];
  return wk && wk.meta && wk.meta.weekType === "recovery" ? Math.max(a, weekRunValues(isoAddDays(monday, -14)).longKm) : a;
}

/** Nur longKm/z2Km setzen, den vereinbarten Stand vorher merken. Auch fuer andere Stellen gedacht (Plan per Text). */
function setWeekRuns(monday, patch) {
  const cur = weekRunValues(monday), next = {};
  RUN_FIELDS.forEach(([f]) => { if (patch[f] != null && patch[f] !== cur[f]) next[f] = patch[f]; });
  if (!Object.keys(next).length) return false;
  return applyPlanChange("Laufkilometer geändert", plan => {
    plan.runOverrides = plan.runOverrides || {};
    plan.agreedRuns = plan.agreedRuns || {};
    const old = plan.runOverrides[monday];
    if (!Object.prototype.hasOwnProperty.call(plan.agreedRuns, monday)) plan.agreedRuns[monday] = old ? fxClone(old) : null;
    plan.runOverrides[monday] = { ...(old || {}), ...next };
  }, { text: RUN_FIELDS.filter(([f]) => f in next).map(([f, , l]) => `${l} ${fmtNum(cur[f])} → ${fmtNum(next[f])} km.`).join(" ") });
}
function resetWeekRuns(monday) {
  if (!hasAgreedRuns(monday)) return false;
  return applyPlanChange("Wieder der vereinbarte Plan", plan => {
    const old = plan.agreedRuns[monday];
    plan.runOverrides = plan.runOverrides || {};
    if (old) plan.runOverrides[monday] = fxClone(old); else delete plan.runOverrides[monday];
    delete plan.agreedRuns[monday];
    if (!Object.keys(plan.agreedRuns).length) delete plan.agreedRuns;
  });
}

function showRunDiff(form) {
  const monday = form.dataset.monday, cur = weekRunValues(monday), to = readRunForm(form), out = form.querySelector(".rk-diff");
  const bad = Object.values(to).some(v => v == null);
  out.classList.toggle("is-bad", bad);
  out.innerHTML = bad ? "Bitte 1 bis 60 km eingeben, z. B. 7,5." : runDiffHtml(monday, cur, to);
}
document.addEventListener("input", (e) => { const f = e.target.matches && e.target.matches("[data-rk]") && e.target.closest(".rk"); if (f) showRunDiff(f); });
document.addEventListener("submit", async (e) => {
  const form = e.target.closest && e.target.closest(".rk");
  if (!form) return;
  e.preventDefault();
  const monday = form.dataset.monday, cur = weekRunValues(monday), to = readRunForm(form);
  if (Object.values(to).some(v => v == null)) { showRunDiff(form); return; }
  const prev = lastLongKm(monday);
  if (to.longKm > cur.longKm && prev > 0 && to.longKm - prev > 2 && to.longKm > prev * 1.2) {
    const ok = await confirmSheet({ title: "Das ist ein großer Sprung", danger: true, ok: "Trotzdem ändern", cancel: "Lieber nicht",
      text: `Zuletzt waren es ${fmtNum(prev)} km, jetzt ${fmtNum(to.longKm)} km. Ich rate klar ab: Knie und Sehnen brauchen länger als die Ausdauer. Besser sind höchstens ${fmtNum(Math.max(prev + 2, Math.floor(prev * 2.4) / 2))} km.` });
    if (!ok) return;
  }
  fieldsDone(form);
  if (!setWeekRuns(monday, to)) toast({ kind: "info", title: "Nichts geändert", ms: 2500 });
});
document.addEventListener("click", async (e) => {
  const step = e.target.closest && e.target.closest("[data-rk-step]"), reset = e.target.closest && e.target.closest("[data-rk-reset]");
  if (step) {
    const input = document.getElementById(step.dataset.for), v = parseKm(input.value);
    input.value = fmtNum(clamp((v == null ? weekRunValues(step.closest(".rk").dataset.monday)[input.dataset.rk] : v) + Number(step.dataset.rkStep), 1, 60));
    showRunDiff(step.closest(".rk"));
  } else if (reset) {
    const form = reset.closest(".rk"), monday = form.dataset.monday, cur = weekRunValues(monday), old = weekRunValues(monday, (planInputs().agreedRuns || {})[monday]);
    const known = (planInputs().agreedRuns || {})[monday];
    const text = known ? RUN_FIELDS.map(([f, , l]) => `${l}: ${fmtNum(cur[f])} → ${fmtNum(old[f])} km`).join(". ") + "." : "Für diese Woche rechnet dann wieder der Planer die Kilometer aus.";
    if (await confirmSheet({ title: "Zurück zum vereinbarten Plan?", text, ok: "Ja, zurück" })) { fieldsDone(form); resetWeekRuns(monday); }
  }
});

/* ---------------------------------------------------------------------------
   Coach: Vorschlag des Planers (wird nie automatisch angewendet)
   --------------------------------------------------------------------------- */

/** Nur zeigen, wenn der Vorschlag etwas bewirkt: in fest vereinbarten Wochen aendert "Fortschritt" nichts. */
function planHintCardHtml(data) {
  const hint = data.planState && data.planState.hint;
  if (!hint || !canEdit() || openSickness() || coachWeekFixed(isoMondayOf(isoToday()))) return "";
  let dismissed = null;
  try { dismissed = localStorage.getItem("planHintDismissed"); } catch { /* ignore */ }
  if (dismissed === hint.text) return "";
  return `
    <section class="card" id="plan-hint-card">
      <div class="card-head"><span class="card-title">Vorschlag aus deinen Daten</span></div>
      <p class="card-note" style="margin:0 0 12px;">${escapeHtml(hint.text)}</p>
      <div class="cq-btns"><button class="btn-big is-primary" type="button" data-coach-shift="${hint.type === "advance" ? 1 : -1}">Übernehmen</button><button class="btn-big" type="button" data-plan-hint="skip">Nein danke</button></div>
    </section>`;
}
document.addEventListener("click", (e) => {
  if (!e.target.closest || !e.target.closest('[data-plan-hint="skip"]')) return;
  try { localStorage.setItem("planHintDismissed", APP_DATA.planState.hint.text); } catch { /* ignore */ }
  renderTab("coach");
});

/* ---------------------------------------------------------------------------
   Performance: Zahlen je Woche (ein Diagramm, der Wert ist waehlbar)
   --------------------------------------------------------------------------- */

const PERF_METRICS = [
  { key: "bikeVolumeKm", plan: "plannedBikeKm", label: "Rad", color: "var(--c-rad)", fmt: v => `${fmtNum(v, 0)} km` },
  { key: "timeMin", label: "Zeit", color: "var(--sky-400)", scale: 1 / 60, fmt: v => fmtMin(v * 60) },
  { key: "elevationGainM", label: "Höhe", color: "var(--c-kraft)", fmt: v => `${fmtNum(v, 0)} Höhenmeter` },
  { key: "avgSteps", label: "Schritte", color: "var(--c-core)", fmt: v => `${fmtNum(v, 0)} am Tag`, tickFmt: v => (v >= 1000 ? `${fmtNum(v / 1000)}T` : fmtNum(v, 0)) },
  { key: "vo2max", label: "VO₂max", color: "var(--teal)", line: true, fmt: v => fmtNum(v) },
];
let PERF_METRIC = "bikeVolumeKm";

function perfWeeksChartHtml(data) {
  const cur = isoMondayOf(isoToday()), all = perfWeeks(data), weeks = [...all.filter(w => w.monday < cur).slice(-8), ...all.filter(w => w.monday === cur)], m = PERF_METRICS.find(x => x.key === PERF_METRIC) || PERF_METRICS[0];      // acht ganze Wochen und die laufende
  const val = (k) => weeks.map(w => (isEmpty(w[k]) ? null : w[k] * (m.scale || 1)));
  const x = weeks.map(w => ({ tick: w.monday === cur ? "jetzt" : fmtDateShort(w.monday), name: w.monday === cur ? "Diese Woche (läuft noch)" : `Woche ab ${fmtDateShort(w.monday)}${WD_NAMES.filter((_, i) => isSickOn(isoAddDays(w.monday, i))).length >= 4 ? " (krank)" : ""}` }));
  const series = m.line ? [{ kind: "line", name: m.label, color: m.color, values: val(m.key) }]
    : [...(m.plan && weeks.some(w => w[m.plan] > 0) ? [{ kind: "bar", name: "geplant", soft: true, color: m.color, values: val(m.plan) }] : []), { kind: "bar", name: m.plan ? "gefahren" : m.label, color: m.color, values: val(m.key) }];
  return `
      <div class="wv-pick" role="group" aria-label="Was möchtest du sehen?">${PERF_METRICS.filter(p => weeks.some(w => !isEmpty(w[p.key]))).map(p => `<button type="button" class="ck-chip ${p === m ? "is-on" : ""}" data-perf-metric="${p.key}" aria-pressed="${p === m}">${p.label}</button>`).join("")}</div>
      ${series.some(s => s.values.some(v => v != null)) ? chartHtml({ label: `${m.label} je Woche`, h: 170, x, fmt: m.fmt, tickFmt: m.tickFmt || (v => fmtNum(v, m.line ? 1 : 0)), series }) : '<p class="card-note">Noch keine Daten.</p>'}`;
}
function perfExtrasHtml(data) {
  if (!perfWeeks(data).length) return "";
  return foldCardHtml("perf-weeks", "Zahlen je Woche", "8 Wochen und diese", `<div id="perf-weeks">${perfWeeksChartHtml(data)}</div>`);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-perf-metric]"), box = b && document.getElementById("perf-weeks");
  if (!box) return;
  PERF_METRIC = b.dataset.perfMetric;
  box.innerHTML = perfWeeksChartHtml(APP_DATA);
  const on = box.querySelector(".ck-chip.is-on");
  if (on) on.focus({ preventScroll: true });
});

/* ---------------------------------------------------------------------------
   Kalender-Export (.ics) - Import in Google/Apple/Outlook Kalender per Tipp
   --------------------------------------------------------------------------- */

function icsEscape(s) {
  return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function icsStamp(dateIso, hm) { return dateIso.replace(/-/g, "") + "T" + hm.replace(":", "") + "00"; }

/** Arbeit und Termine aus den Eingaben, auf Wunsch das Training der naechsten 8 Wochen (mit Verschiebungen, eigenen Uhrzeiten und Status). */
function buildIcsText(includeTraining) {
  const today = isoToday(), p = planInputs();
  const events = [];
  const add = (date, start, end, title, desc, uidBase) => {
    if (date < today || !start) return;
    const till = end && end > start ? end : minToHm(Math.min(23 * 60 + 59, hmToMin(start) + 60));
    events.push({ date, start, end: till, title, desc, uid: `${uidBase}@willisport.github.io` });
  };
  Object.entries(p.shifts || {}).forEach(([date, list]) => list.forEach(s => add(date, s.start, s.end, s.label || "Arbeit", "", `${date}-arbeit-${String(s.start || "").replace(":", "")}`)));
  (p.events || []).forEach(e => { if (e.kind !== "frei") add(e.date, e.start, e.end, e.title || "Termin", e.note && !/aus Dienstplan/i.test(e.note) ? e.note : "", `${e.date}-${e.kind || "termin"}-${String(e.start || "").replace(":", "")}`); });
  if (includeTraining) {
    for (let w = 0, mon = isoMondayOf(today); w < 9; w++, mon = isoAddDays(mon, 7)) {
      (weekDays(mon) || []).forEach(d => {
        if (isSickOn(d.date) || d.date > isoAddDays(today, 56)) return;
        d.units.forEach(u => {
          const info = unitTimeInfo(u);
          if (!info.time || ["skipped", "done"].includes(u.status)) return;
          // Kennung = Heimattag und Name: beim naechsten Einlesen wandert der alte Eintrag mit, statt doppelt dazustehen
          const home = isoAddDays(mon, Math.max(0, WD_NAMES.indexOf(u.homeWeekday || d.weekday)));
          add(d.date, info.time, minToHm(Math.min(23 * 60 + 59, hmToMin(info.time) + (Number(u.plannedDurationMin) || 45))), `Training: ${unitTitle(u)}`, info.body || "", `${home}-training-${encodeURIComponent(u.name).replace(/%/g, "")}`);
        });
      });
    }
  }
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Willis Dashboard//DE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Willis Plan"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  events.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).forEach(e => {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp}`, `DTSTART:${icsStamp(e.date, e.start)}`,
      `DTEND:${icsStamp(e.date, e.end)}`, `SUMMARY:${icsEscape(e.title)}`);
    if (e.desc) lines.push(`DESCRIPTION:${icsEscape(e.desc)}`);
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return { text: lines.join("\r\n") + "\r\n", count: events.length };
}

function downloadIcs(includeTraining) {
  const { text, count } = buildIcsText(includeTraining);
  if (!count) { toast({ kind: "info", title: "Noch nichts da", text: "Es gibt keine kommenden Arbeitstage oder Termine." }); return; }
  const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = includeTraining ? "willi-plan-mit-training.ics" : "willi-schichten-termine.ics";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast({ kind: "ok", title: "Kalender-Datei gespeichert", text: `${count} Einträge. Datei öffnen, dann stehen sie im Kalender.` });
}

/* ---------------------------------------------------------------------------
   Performance: FTP & 5-km-Zeit eintragen (Verlauf, W/kg, Test-Erinnerung)
   --------------------------------------------------------------------------- */

/** Geltende FTP: eigene Angabe vor Garmin */
function ftpNow(data) {
  const tg = data.planState && data.planState.metrics && data.planState.metrics.targets;
  return Number((planInputs().settings || {}).ftpW) || (tg && tg.ftpW) || null;
}

function perfFtpCardHtml(data) {
  const st = planInputs().settings || {}, tg = (data.planState && data.planState.metrics && data.planState.metrics.targets) || null, ftp = ftpNow(data);
  const hist = (planInputs().ftpHistory || []).filter(h => h && h.date && h.w > 0).sort((a, b) => a.date.localeCompare(b.date)), last = hist[hist.length - 1];
  const weeksAgo = last ? Math.floor(daysBetweenIso(last.date, isoToday()) / 7) : null, edit = canEdit(), fmt5k = st.ref5kSec ? fmtPace(st.ref5kSec) : "";
  if (!ftp && !edit) return "";
  const zone = (label, text) => `<li><span>${label}</span><b>${text}</b></li>`;
  return foldCardHtml("perf-ftp", "FTP und Zonen", ftp ? `${fmtNum(ftp, 0)} W` : "eintragen", `
      <div id="perf-ftp-card">
      ${tg ? `<ul class="wv-facts">${zone("Locker (Zone 2)", `${fmtNum(tg.z2Watt, 0)} W`)}${zone("Schwelle (Zone 4)", `${fmtNum(tg.thrLo, 0)}–${fmtNum(tg.thrHi, 0)} W`)}</ul>` : ""}
      ${hist.length > 1 ? chartHtml({ label: "FTP", h: 140, fmt: v => `${fmtNum(v, 0)} W`, tickFmt: v => fmtNum(v, 0), x: hist.map(h => ({ tick: fmtDateShort(h.date), name: fmtDateShort(h.date) + h.date.slice(0, 4) })), pos: hist.map(h => daysBetweenIso(hist[0].date, h.date)), series: [{ kind: "line", name: "FTP", color: "var(--c-rad)", values: hist.map(h => h.w) }] }) : ""}
      ${weeksAgo !== null && weeksAgo >= 8 ? `<p class="card-note wv-text">Dein letzter Test ist ${weeksAgo} Wochen her. Alle 6 bis 8 Wochen lohnt sich ein neuer.</p>` : ""}
      ${edit ? `
      <form class="wv-form" id="pf-form">
        <label>Neue FTP (Watt)<input type="text" inputmode="numeric" class="text-input" id="pf-ftp" maxlength="4" autocomplete="off" value="${st.ftpW || ""}"></label>
        <label>Getestet am<input type="date" class="text-input" id="pf-ftp-date" max="${isoToday()}" value="${isoToday()}"></label>
        <label>5-km-Zeit (leer = Schätzung von Garmin)<input type="text" class="text-input" id="pf-5k" maxlength="5" autocomplete="off" placeholder="25:30" value="${escapeHtml(fmt5k)}"></label>
        <button class="btn-big" type="submit">Speichern</button>
      </form>
      <p class="card-note">Der Plan rechnet deine Vorgaben für Rad und Lauf damit neu aus.</p>` : ""}
      </div>`);
}

document.addEventListener("submit", (e) => {
  const form = e.target;
  if (!form || form.id !== "pf-form") return;
  e.preventDefault();
  const val = (id) => form.querySelector(id).value.trim(), was = Number((planInputs().settings || {}).ftpW) || null, w = Math.round(Number(val("#pf-ftp").replace(",", "."))), date = val("#pf-ftp-date") || isoToday();
  const raw = val("#pf-5k"), m = raw.match(/^(\d{1,2})[:.,](\d{2})$/), sec = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  const only5k = !w && !!sec;                          // nur die 5-km-Zeit geaendert: die FTP bleibt, wie sie ist
  const bad = !only5k && !(w >= 80 && w <= 500) ? "Die FTP liegt zwischen 80 und 500 Watt." : raw && !(sec >= 720 && sec <= 3600 && Number(m[2]) < 60) ? "Die 5-km-Zeit bitte als Minuten:Sekunden, z. B. 25:30." : date > isoToday() ? "Das Datum liegt in der Zukunft." : "";
  if (bad) { toast({ kind: "warn", key: "ftp", title: "Bitte prüfen", text: bad }); return; }
  fieldsDone(form);
  applyPlanChange("Testwerte gespeichert", plan => {
    plan.settings = { ...(plan.settings || {}), ftpW: only5k ? was : w, ref5kSec: sec };
    if (only5k || (w === was && date === isoToday())) return;         // kein neuer Test
    plan.ftpHistory = [...(plan.ftpHistory || []).filter(h => h.date !== date), { date, w }].sort((a, b) => a.date.localeCompare(b.date));
  });
});
