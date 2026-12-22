"""Dienstplan-Vergleich im Browser-Code (js/plan.js) mit erfundenen Daten. Aufruf: python sync/test_dienstplan_js.py"""
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = r"""
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const el = () => ({ addEventListener() {}, classList: { add() {}, remove() {} }, style: {} });
const box = { console, setTimeout, clearTimeout, URL, navigator: { onLine: true }, location: { hostname: "x", search: "", hash: "", pathname: "/" },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, documentElement: el() },
  addEventListener() {}, fetch: () => Promise.reject(new Error("kein Netz")) };
box.window = box; vm.createContext(box);
for (const f of process.argv.slice(2)) vm.runInContext(fs.readFileSync(f, "utf8"), box, { filename: f });
const run = (code, data) => { box.__in = JSON.stringify(data); return JSON.parse(vm.runInContext(`(() => { const D = JSON.parse(__in); return JSON.stringify(${code}); })()`, box)); };
const sh = (start, end, label = "Arbeit") => ({ start, end, label });
const day = (date, shifts = [], more = {}) => ({ date, shifts, status: null, events: [], filled: 20, hints: [], ...more });
const today = "2030-03-10";
const plan = { shifts: { "2030-03-05": [sh("10:00", "16:00")], "2030-03-11": [sh("10:00", "16:00")], "2030-03-12": [sh("10:00", "16:00")], "2030-03-13": [sh("09:00", "11:00", "Arbeit (Testort)")], "2030-03-14": [sh("08:00", "14:00")] },
  events: [{ id: "eigen", date: "2030-03-12", start: "18:00", end: "19:00", title: "Eigener", kind: "termin", travelMin: null }], dayStatus: {}, settings: {} };
const days = [day("2030-03-05"), day("2030-03-11", [sh("15:00", "21:00")]), day("2030-03-12"), day("2030-03-13", [sh("10:00", "16:00")]), day("2030-03-14", [sh("08:00", "14:00")]), day("2030-03-15", [sh("16:00", "22:00")])];

const d = run("dpDiffDays(D.plan, D.days, D.today)", { plan, days, today });
const kinds = Object.fromEntries(d.changes.map(c => [c.date, c.type + (c.mine ? "!" : "")]));
assert.deepStrictEqual(kinds, { "2030-03-11": "geaendert", "2030-03-12": "entfaellt", "2030-03-13": "geaendert!", "2030-03-15": "neu" });

const r = run("(() => { const log = dpApplyDays(D.plan, D.days, c => D.take.includes(c.date), { today: D.today, now: new Date(D.now) }); return { log, plan: D.plan, again: dpDiffDays(D.plan, D.days, D.today).changes }; })()",
  { plan, days, today, now: today + "T09:00:00Z", take: ["2030-03-11", "2030-03-12", "2030-03-15"] });
assert.deepStrictEqual(r.plan.shifts["2030-03-05"], plan.shifts["2030-03-05"], "Vergangenes bleibt");
assert.strictEqual(r.plan.shifts["2030-03-11"][0].start, "15:00");
assert.ok(!r.plan.shifts["2030-03-12"], "entfallene Schicht ist wirklich weg");
assert.strictEqual(r.plan.shifts["2030-03-13"][0].label, "Arbeit (Testort)", "von Hand geaendert bleibt");
assert.strictEqual(r.plan.events.length, 1, "eigener Termin bleibt");
assert.strictEqual(r.plan.rosterUntil, "2030-03-15");
assert.deepStrictEqual([r.log.added.length, r.log.changed.length, r.log.removed.length], [1, 1, 1]);
assert.deepStrictEqual(r.again.map(c => c.date + (c.mine ? "!" : "")), ["2030-03-13!"], "zweites Einlesen meldet nur den eigenen Tag");

// Neues Ende eines Termins: "Letzte Aenderung" zeigt das alte Ende, und zwei gleiche Eintraege werden einer
const kurs = (end) => ({ title: "Kurs", kind: "schule", start: "14:00", end });
const ev = run("(() => { const log = dpApplyDays(D.plan, D.days, () => true, { today: D.today }); return { log, events: D.plan.events, again: dpDiffDays(D.plan, D.days, D.today).changes.length }; })()",
  { today, plan: { events: [{ id: "dp-2030-03-20-1400", date: "2030-03-20", ...kurs("16:00"), travelMin: 30 }] }, days: [day("2030-03-20", [], { events: [kurs("17:30"), kurs("17:30")] })] });
assert.deepStrictEqual(ev.log.changed[0], { date: "2030-03-20", from: "Kurs 14–16", to: "Kurs 14:00–17:30" });
assert.deepStrictEqual(ev.events.map(e => [e.id, e.end, e.travelMin]), [["dp-2030-03-20-1400", "17:30", 30]]);
assert.strictEqual(ev.again, 0);

// Gewanderte Einheiten: nur Wochen, die beide Aufnahmen kennen
const u = (mon, name, date) => [mon, name, name, date, "10:00", 0];
const moved = run("dpMovedUnits(D.a, D.b)", { a: { today, weeks: ["2030-03-04", "2030-03-11"], units: [u("2030-03-04", "Lauf", "2030-03-10"), u("2030-03-11", "Lauf", "2030-03-12")] },
  b: { today, weeks: ["2030-03-11", "2030-03-18"], units: [u("2030-03-11", "Lauf", "2030-03-13"), u("2030-03-18", "Lauf", "2030-03-20")] } });
assert.deepStrictEqual(moved.map(m => [m.from, m.to]), [["2030-03-12", "2030-03-13"]]);
console.log("Dienstplan-Vergleich: alles ok");
"""


FILES = ["plan.js"]


class DienstplanVergleich(unittest.TestCase):
    def test_compare_in_node(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node fehlt")
        files = [os.path.join(ROOT, "js", f) for f in FILES]
        res = subprocess.run([node, "-", *files], input=SCRIPT, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(res.returncode, 0, res.stderr[-1500:])


if __name__ == "__main__":
    unittest.main()
