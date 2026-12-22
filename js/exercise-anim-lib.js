/* ---------------------------------------------------------------------------
   Übungs-Animationen, Teil 2: die Übungen.
   Jede Übung: Name (match), Text je Phase, Haltung der Figur in Zentimetern (draw).
   Regel: lieber keine Animation als eine falsche. Alle Haltungen sind gegen die
   übliche Ausführung geprüft (Gelenkwinkel, Griff, Gerät, Weg der Hantel).
   Die Knöchel stehen im Stand 8 cm hoch, x = 0 ist die Fußgelenk-Mitte.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";
  const { rad, clamp01, ease, add, sub, mul, unit, mix, poseAt, scene, skeleton, ankleOnBall, register } = window.EA;

  /** Punkt am Rumpf: u cm vom Becken Richtung Kopf, f cm nach vorn (minus = hinten), z zur Seite. */
  const at = (P, lean, u, f, z) => {
    const s = Math.sin(rad(lean)), c = Math.cos(rad(lean));
    return [P[0] + u * s + f * c, P[1] + u * c - f * s, z || 0];
  };
  /** Teilstück eines Ablaufs: k zwischen a und b wird zu 0 … 1. */
  const part = (k, a, b) => ease(clamp01((k - a) / (b - a)));
  const both = (v) => [v, [v[0], v[1], -v[2]]];
  const LIN = (u) => u;

  /** Normale Wiederholung: hoch (Kraft), kurz halten, langsam zurück, unten. */
  const rep = (up, top, down, low, s) => {
    const t = s || [1.6, 1.4, 3, 1.4];
    return [{ s: t[0], say: up, k: [0, 1] }, { s: t[1], say: top, k: 1 }, { s: t[2], say: down, k: [1, 0] }, { s: t[3], say: low, k: 0 }];
  };
  /** Halteübung: Start, Aufbau, halten, zurück. */
  const hold = (start, build, keep, back) => [
    { s: 2.4, say: start, k: 0 }, { s: 1.8, say: build, k: [0, 1] },
    { s: 7, say: keep, k: 1, hold: true }, { s: 1.8, say: back, k: [1, 0] },
  ];
  const AS_PLANNED = "So lange halten, wie es im Plan steht, und ruhig weiteratmen.";

  /* ================================================================ Beine: Kraft */

  const STAND = { out: 12 };

  /** Kniebeuge: k 0 = oben, 1 = unten. mode: "bar" (Nacken) oder "front" (Gewicht vor der Brust). */
  function squat(k, mode) {
    const bar = mode === "bar";
    const P = bar ? [mix(2, -24, k), mix(95, 47, k), 0] : [mix(0, -20, k), mix(95.4, 46, k), 0];
    const lean = bar ? mix(9, 40, k) : mix(3, 24, k);
    const sc = scene({ yaw: 32, pitch: 8, x: 158, y: 206 }).floor();
    const pose = { P, lean, head: bar ? mix(3, 20, k) : mix(2, 8, k), leg: { a: [0, 8, 17], pole: [1, 0.1, 0.35], foot: STAND }, mus: ["quad", "glute"] };
    if (bar) {
      const b = at(P, lean, 55, -9.5);
      sc.barbell(b, { r: 20 });
      pose.arm = { h: [b[0], b[1], 34], pole: [-0.4, -1, 0.1] };
    } else {
      const g = at(P, lean, 43, 21);
      sc.dumbbell(g, [0, 1, 0], { bias: 6 });
      pose.arm = { h: [g[0] - 1, g[1] - 1, 6], pole: [0.1, -1, 0.35] };
    }
    return sc.person(pose);
  }
  const SQUAT = (down, up) => [
    { s: 2.4, say: down, k: [0, 1] }, { s: 1.3, say: "Unten kurz halten, der Oberschenkel ist waagerecht", k: 1 },
    { s: 1.5, say: up, k: [1, 0] }, { s: 1.4, say: "Oben gerade stehen, neu einatmen", k: 0 },
  ];

  /** Kreuzheben: Hände hängen gerade an der Schulter, die Stange bleibt nah am Bein. */
  function lift(P, lean, bx, o) {
    const S = at(P, lean, 52, 0), y = S[1] - Math.sqrt(63.7 * 63.7 - (S[0] - bx) * (S[0] - bx));
    const sc = scene({ yaw: 26, pitch: 8, x: 150, y: 206 }).floor();
    const db = o && o.dumbbells;
    if (db) both([bx, y, 22]).forEach(h => sc.dumbbell(h, [0, 0, 1])); else sc.barbell([bx, y, 0], { r: 22 });
    return sc.person({ P, lean, head: Math.max(lean - 14, lean * 0.8), leg: { a: [0, 8, 9.5], pole: [1, 0, 0.08], foot: { out: 6 } }, arm: { h: [bx, y, 22], pole: [-0.6, -0.4, 0.6] }, mus: ["ham", "glute", "back"], bias: { arm: 6 } });
  }
  const FLOOR = [{ P: [-31, 61, 0], lean: 60, b: 9.5 }, { P: [-29, 80, 0], lean: 60, b: 9.5 }, { P: [-1, 95, 0], lean: 1, b: 11 }];
  const RDL = [{ P: [-28, 90, 0], lean: 72, b: 8.5 }, { P: [-1, 95, 0], lean: 1, b: 11 }];
  const deadlift = (k) => { const q = poseAt(FLOOR, k * 2); return lift(q.P, q.lean, q.b); };
  const rdl = (k, o) => { const q = poseAt(RDL, k); return lift(q.P, q.lean, q.b, o); };
  const DL = [
    { s: 2, say: "Start: Stange über der Fußmitte, Rücken gerade, Arme lang", k: 0 },
    { s: 2, say: "Den Boden wegdrücken, Stange nah am Bein hoch", k: [0, 1] },
    { s: 1.4, say: "Oben gerade stehen, Po fest", k: 1 },
    { s: 2.2, say: "Hüfte zurück, dann Knie beugen: Stange kontrolliert ablegen", k: [1, 0] },
  ];
  const RD = [
    { s: 1.6, say: "Rumänisch: Start im Stand, Knie leicht gebeugt", k: 1 },
    { s: 2.6, say: "Hüfte nach hinten schieben, Stange gleitet am Bein runter", k: [1, 0] },
    { s: 1.4, say: "Unter dem Knie stoppen: Es zieht hinten am Oberschenkel", k: 0 },
    { s: 1.6, say: "Hüfte nach vorn schieben und aufrichten", k: [0, 1] },
  ];

  /** Hip Thrust: der Oberkörper kippt über die Bankkante, oben sind Schulter, Hüfte und Knie auf einer Höhe. */
  function hipThrust(k) {
    const a = mix(44, 0, k), piv = [-34, 51];                       // a = Neigung des Rumpfs gegen die Waagerechte
    const P = [piv[0] + 34 * Math.cos(rad(a)), piv[1] - 34 * Math.sin(rad(a)), 0], lean = -90 + a;
    const sc = scene({ yaw: 24, pitch: 12, s: 1.28, x: 160, y: 196 }).floor();
    sc.box(-64, -32, 0, 42, -48, 48, { bias: -60 });
    const b = at(P, lean, 4, 11);
    sc.barbell(b, { r: 20, half: 52, bias: 8 });
    return sc.person({ P, lean, head: mix(-22, -52, k), leg: { a: [44, 8, 13], pole: [0.2, 1, 0.1], foot: { out: 8 } }, arm: { h: [b[0], b[1], 28], pole: [-0.2, -0.5, 1] }, mus: ["glute", "ham"] });
  }

  /** Adduktoren-/Abduktoren-Maschine von vorn oben: w = Winkel der Beine nach außen, k = Pfeile zeigen. */
  function thighMachine(w, inner, k) {
    const P = [0, 52, 0], lean = -14;
    const sc = scene({ yaw: 82, pitch: 26, s: 1.18, x: 160, y: 168 }).floor(70);
    sc.box(-16, 30, 38, 43, -20, 20, { bias: -40 });                  // Sitz
    sc.box(-8, 8, 0, 38, -10, 10, { bias: -60 });
    sc.face([[-11, 44, -19], [-11, 44, 19], [-30, 104, 19], [-30, 104, -19]], { bias: -60 });      // Lehne
    sc.person({ P, lean, head: -4, leg: { hip: 76, abd: w, knee: 82, foot: { out: w * 0.8 } }, arm: { h: [6, 46, 25], pole: [-0.6, 0, 1] }, mus: [inner ? "add" : "abd"] });
    const b = sc.body;
    [["r", 1], ["l", -1]].forEach(([id, sd]) => {
      const L = b.leg[id], th = unit(sub(L.K, L.H)), side = unit([-th[2] * sd, 0, th[0] * sd]);      // zeigt nach außen
      const c = add(add(L.H, mul(th, 36)), mul(side, inner ? -11 : 11));
      sc.line([add(c, [0, 6, 0]), add(c, [0, -8, 0])], { w: 9, c: "load", bias: inner ? 6 : 9 });
      sc.line([add(c, [0, -10, 0]), [8, 30, sd * 6]], { w: 2.6, bias: -20 });
      if (k) { const o = mul(side, inner ? -1 : 1); sc.arrow(add(add(c, mul(o, inner ? -19 : 8)), [0, 2, 0]), add(add(c, mul(o, inner ? -5 : 24)), [0, 2, 0])); }
    });
    return sc;
  }

  /** Wadenheben: Fußballen auf der Stufe, die Ferse geht unter die Kante. */
  function calfRaise(k, heavy) {
    const H = 20, pitch = mix(-24, 40, k), A = ankleOnBall([0, H + 3.4, 0], pitch);
    const P = [mix(-6, -2, k), 0, 0];
    P[1] = A[1] + Math.sqrt(87.6 * 87.6 - (P[0] - A[0]) * (P[0] - A[0]));
    const s = heavy ? 0.9 : 0.96, sc = scene({ yaw: 22, pitch: 7, s, x: 92, y: 208 }).floor();
    sc.box(-4, 34, 0, H, -30, 30, { bias: -40 });
    const pose = { P, lean: 3, head: 2, leg: { a: [A[0], A[1], 9.5], pole: [1, 0, 0], foot: { pitch } }, mus: ["calf"] };
    if (heavy) {
      const b = at(P, 3, 55, -9.5);
      sc.barbell(b, { r: 19 });
      pose.arm = { h: [b[0], b[1], 34], pole: [-0.3, -1, 0.1] };
    } else {
      sc.wall(44, 205, { bias: -80 });
      pose.arm = { h: [40, P[1] + 38, 17], pole: [0, -1, 0.4] };
    }
    sc.person(pose);
    return sc.zoom([sc.body.leg.r.A[0] + 4, H + 4, 9.5], 62, 196, 88, 116, 116);
  }
  const CALF = (slow) => [
    { s: slow ? 3 : 1.6, say: slow ? "3 Sekunden lang hoch auf die Fußballen" : "Hoch auf die Fußballen", k: [0, 1] },
    { s: 1.4, say: "Oben kurz halten", k: 1 },
    { s: 3, say: "3 Sekunden lang senken", k: [1, 0] },
    { s: 1.8, say: "Ferse unter der Stufe: Wade dehnt sich", k: 0 },
  ];

  /** Beinstrecker: f = Beugung im Knie. */
  function legExtension(k) {
    const P = [0, 62, 0], lean = -14, f = mix(94, 6, k);
    const sc = scene({ yaw: 24, pitch: 9, s: 1.18, x: 118, y: 204 }).floor();
    sc.box(-20, 38, 44, 53, -24, 24, { bias: -50 });
    sc.box(-6, 14, 0, 44, -14, 14, { bias: -70 });
    sc.face([[-13, 54, -22], [-13, 54, 22], [-29, 118, 22], [-29, 118, -22]], { bias: -80 });
    sc.person({ P, lean, head: -6, leg: { hip: 76, knee: f, foot: { fl: 6 } }, arm: { h: [8, 52, 27], pole: [-1, 0, 0.4] }, mus: ["quad"], bias: { arm: 10 } });
    const L = sc.body.leg.r, M = sc.body.leg.l, pad = (q) => add(add(q.A, mul(q.sh, -7)), mul(q.an, 9.5));
    sc.line([[44, 62, 21], add(add(L.A, mul(L.sh, -7)), [0, 0, 11])], { w: 3, bias: 6 });
    sc.disc([44, 62, 21], [0, 0, 1], 5, { bias: 8, fill: "fill" });
    sc.line([add(pad(L), [0, 0, 8]), add(pad(M), [0, 0, -8])], { w: 10, c: "load", bias: 14 });
    return sc;
  }

  /** Beinbeuger liegend: Bauchlage, das Polster liegt hinten über der Ferse. */
  function legCurl(k) {
    const P = [0, 60, 0], f = mix(6, 122, k);
    const sc = scene({ yaw: 20, pitch: 10, s: 1.22, x: 146, y: 200 }).floor();
    sc.box(-38, 84, 42, 51, -22, 22, { bias: -50 });
    sc.box(-24, -14, 0, 42, -14, 14, { bias: -70 }); sc.box(60, 70, 0, 42, -14, 14, { bias: -70 });
    sc.person({ P, lean: 90, head: 82, leg: { hip: 0, knee: f, foot: { fl: 14 } }, arm: { h: [62, 34, 26], pole: [0.2, 0, 1] }, mus: ["ham"] });
    const L = sc.body.leg.r, M = sc.body.leg.l, pad = (q) => add(add(q.A, mul(q.sh, -5)), mul(q.an, -9.5));
    sc.line([[-44, 60, 21], add(add(L.A, mul(L.sh, -5)), [0, 0, 11])], { w: 3, bias: 6 });
    sc.disc([-44, 60, 21], [0, 0, 1], 5, { bias: 8, fill: "fill" });
    sc.line([add(pad(L), [0, 0, 8]), add(pad(M), [0, 0, -8])], { w: 10, c: "load", bias: 14 });
    return sc;
  }

  /** Wandsitzen: Knie und Hüfte im rechten Winkel, Rücken flach an der Wand. */
  function wallSit(k) {
    const P = [10, mix(92, 52, k), 0], sc = scene({ yaw: 28, pitch: 8, s: 1.05, x: 128, y: 206 }).floor();
    sc.wall(0, 185, { bias: -80 });
    return sc.person({ P, lean: 0, head: 0, leg: { a: [mix(38, 54, k), 8, 10], pole: [1, 0.3, 0], foot: { out: 4 } }, arm: { h: [mix(12, 14, k), P[1] - 9, 25], pole: [-0.6, -0.2, 0.5] }, mus: ["quad", "glute"], bias: { arm: 8 } });
  }

  /** Schienbeinheber: Rücken an der Wand, die Ferse bleibt liegen, der Vorfuß geht hoch. */
  function tibRaise(k) {
    const pitch = mix(0, -34, k), p = rad(pitch), H = [32, 0];                // H = Auflagepunkt der Ferse
    const A = [H[0] + 5 * Math.cos(p) + 4.6 * Math.sin(p), 3.4 - 5 * Math.sin(p) + 4.6 * Math.cos(p)];
    const P = [11, 0, 0]; P[1] = A[1] + Math.sqrt(87.8 * 87.8 - (P[0] - A[0]) * (P[0] - A[0]));
    const sc = scene({ yaw: 20, pitch: 7, s: 0.98, x: 70, y: 206 }).floor();
    sc.wall(1, 190, { bias: -80 });
    sc.person({ P, lean: -2, head: 0, leg: { a: [A[0], A[1], 9.5], pole: [1, 0, 0], foot: { pitch } }, arm: { h: [15, P[1] - 9, 25], pole: [-0.6, -0.2, 0.5] }, mus: ["tib"] });
    return sc.zoom([sc.body.leg.r.A[0] + 4, 16, 9.5], 62, 196, 84, 116, 116);
  }

  /** Ausfallschritt: großer Schritt nach vorn, hinteres Knie senkrecht unter der Hüfte. q: 0 stehen, 1 Schritt, 2 unten. */
  function lunge(k, weight) {
    const left = k >= 10, q = left ? k - 10 : k;                    // die zweite Wiederholung macht das linke Bein
    const L = [
      { P: [0, 95.6, 0], lean: 1, f: [0, 8], fp: 0, b: [0, 8] , bp: 0, w: 0 },
      { P: [22, 92, 0], lean: 3, f: [52, 20], fp: -8, b: [-3, 13], bp: 28, w: 0 },
      { P: [50, 57, 0], lean: 5, f: [84, 8], fp: 0, b: [4, 16], bp: 58, w: 1 },
    ];
    const s = poseAt(L, q), back = ankleOnBall([11.5, 3.4, 0], s.bp), z = left ? -1 : 1;
    const S = at(s.P, s.lean, 52, 0), sc = scene({ yaw: 22, pitch: 8, s: 1.02, x: 104, y: 206 }).floor();
    const front = { a: [s.f[0], s.f[1], 10 * z], pole: [1, 0.35, 0], foot: { pitch: s.fp } }, rear = { a: [back[0], back[1], -10 * z], pole: [1, -0.1, 0], foot: { pitch: s.bp } };
    const hand = [S[0] - 1, S[1] - 63, 24];
    if (weight) both(hand).forEach(h => sc.dumbbell(add(h, [0, -2, 0]), [1, 0, 0], { bias: 6 }));
    return sc.person({ P: s.P, lean: s.lean, head: 2, legs: left ? { l: front, r: rear } : { r: front, l: rear }, arm: { h: hand, pole: [-1, 0, 0.3] }, mus: ["quad", "glute"], bias: { arm: 4 } });
  }
  const LUNGE = [0, 10].reduce((l, o) => l.concat([
    { s: 1.4, say: o ? "Großer Schritt nach vorn: jetzt das andere Bein" : "Großer Schritt nach vorn", k: [o, o + 1] },
    { s: 1.6, say: "Gerade nach unten: hinteres Knie fast bis zum Boden", k: [o + 1, o + 2] },
    { s: 0.8, say: "Unten: beide Knie etwa im rechten Winkel", k: o + 2 },
    { s: 1.7, say: "Mit dem vorderen Fuß abdrücken und zurück in den Stand", k: [o + 2, o] },
    { s: 0.5, say: "Kurz gerade stehen, dann die Seite wechseln", k: o },
  ]), []);

  /** Wallball: Kniebeuge mit Ball, dann Wurf an die Wand. */
  const WB = (() => {
    const chest = (P, lean) => { const c = at(P, lean, 42, 24); return { P, lean, h: [c[0] - 3, c[1] - 5, 13], ball: [c[0], c[1], 0] }; };
    const top = chest([0, 95.4, 0], 2), low = chest([-20, 46, 0], 22);
    const out = { P: [3, 101, 0], lean: 3, h: [26, 207, 12] };
    return [low, { ...out, ball: [34, 215, 0], up: 1 }, { ...out, ball: [66, 275, 0], up: 1 }, { ...out, P: [1, 95.6, 0], ball: [34, 214, 0] }, { ...top }, low].map(q => ({ up: 0, ...q }));
  })();
  function wallball(k) {
    const q = poseAt(WB, k), sc = scene({ yaw: 18, pitch: 5, s: 0.72, x: 104, y: 210 }).floor();
    sc.wall(81, 286, { bias: -90 });
    sc.line([[80.5, 275, -16], [80.5, 275, 16]], { w: 3, c: "hint", bias: -80 });
    sc.ball(q.ball, 15, { bias: 12 });
    const A = ankleOnBall([11.5, 3.4, 0], 26 * q.up);
    return sc.person({ P: q.P, lean: q.lean, head: mix(q.lean * 0.3, -14, clamp01((q.h[1] - 140) / 60)), leg: { a: [A[0], A[1], 17], pole: [1, 0.1, 0.35], foot: { out: 12, pitch: 26 * q.up } }, arm: { h: q.h, pole: [0.25, -1, 0.45] }, mus: ["quad", "glute", "delt"] });
  }

  register([
    { id: "squatFront", match: /Kniebeugen? mit (Zusatz|Kettlebell|Kurzhantel)|Goblet/i, not: /einbeinig|Bulgar|Sprung/i, title: "Kniebeuge mit Zusatzgewicht", muscles: "vorderer Oberschenkel, Gesäß", phases: SQUAT("Runter, Gewicht bleibt nah an der Brust", "Mit dem ganzen Fuß nach oben drücken"), draw: (k) => squat(k, "front"),
      steps: ["Gewicht nah an die Brust, Füße etwa schulterbreit.", "Hüfte nach hinten und unten, Brust bleibt oben.", "Runter, bis die Oberschenkel waagerecht sind, dann hochdrücken."],
      tips: ["Knie zeigen immer in Richtung der Zehen.", "Die Fersen bleiben am Boden."] },
    { id: "squat", match: /Kniebeuge/i, not: /Zusatz|Bulgar|Sprung|einbeinig|Bein hinten|Front|vorn|Hack|Goblet|Sumo|Luft|ohne Gewicht|Körpergewicht|Maschine|Wand|Überkopf|Gürtel|Kettlebell|Kurzhantel/i, title: "Kniebeuge (Stange im Nacken)", muscles: "vorderer Oberschenkel, Gesäß", phases: SQUAT("Hüfte zurück und runter, Knie zeigen zu den Zehen", "Mit dem ganzen Fuß nach oben drücken"), draw: (k) => squat(k, "bar"),
      steps: ["Die Stange liegt auf dem oberen Rücken, nicht auf dem Hals.", "Tief einatmen, Bauch fest, Füße etwa schulterbreit.", "Hüfte nach hinten und unten, bis die Oberschenkel waagerecht sind.", "Mit dem ganzen Fuß hochdrücken."],
      tips: ["Wird der Rücken rund, ist das Gewicht zu schwer.", "Meldet sich das Knie, geh weniger tief."] },
    { id: "deadliftBoth", match: /Kreuzheben oder Rum/i, title: "Kreuzheben oder Rumänisches Kreuzheben", muscles: "Gesäß, hinterer Oberschenkel, Rückenstrecker", draw: (k) => (k >= 10 ? rdl(k - 10) : deadlift(k)), phases: [
      { ...DL[0], say: "Kreuzheben: Stange am Boden über der Fußmitte" }, DL[1], DL[2],
      { ...RD[1], say: "Rumänisch: nur die Hüfte geht zurück, Knie leicht gebeugt", k: [11, 10] }, { ...RD[2], k: 10 }, { ...RD[3], k: [10, 11] },
      { ...DL[3], say: "Kreuzheben: Hüfte zurück, Knie beugen, Stange ablegen" }],
      steps: ["Kreuzheben: Die Stange startet am Boden über der Fußmitte. Bein und Hüfte strecken sich zusammen.", "Rumänisch: Du startest im Stand. Die Knie bleiben leicht gebeugt, nur die Hüfte geht nach hinten, die Stange bleibt in der Luft.", "Bei beiden: Rücken gerade, Stange nah am Bein."],
      tips: ["Such dir eine der beiden Übungen aus.", "Wird der Rücken rund, ist das Gewicht zu schwer oder du gehst zu tief."] },
    { id: "rdlDb", match: /Rumän.*Kurzhantel/i, not: /einbeinig/i, title: "Rumänisches Kreuzheben (Kurzhanteln)", muscles: "hinterer Oberschenkel, Gesäß", phases: RD.map(f => ({ ...f, say: f.say.replace("Rumänisch: ", "").replace("Stange gleitet", "Hanteln gleiten") })), draw: (k) => rdl(k, { dumbbells: true }),
      steps: ["Hanteln vor den Oberschenkeln, Knie leicht gebeugt.", "Hüfte nach hinten schieben, bis es hinten am Oberschenkel zieht.", "Hüfte nach vorn schieben und aufrichten."],
      tips: ["Der Rücken bleibt die ganze Zeit gerade."] },
    { id: "rdl", match: /Rumän/i, not: /einbeinig/i, title: "Rumänisches Kreuzheben", muscles: "hinterer Oberschenkel, Gesäß", phases: RD.map(f => ({ ...f, say: f.say.replace("Rumänisch: ", "") })), draw: (k) => rdl(k),
      steps: ["Start im Stand, Stange vor den Oberschenkeln, Knie leicht gebeugt.", "Hüfte nach hinten schieben, bis es hinten am Oberschenkel zieht.", "Hüfte nach vorn schieben und aufrichten."],
      tips: ["Der Rücken bleibt die ganze Zeit gerade."] },
    { id: "deadlift", match: /Kreuzheben/i, not: /einbeinig|Sumo|Kurzhantel|Kettlebell|Trap|Hex|Defizit/i, title: "Kreuzheben", muscles: "Gesäß, hinterer Oberschenkel, Rückenstrecker", phases: DL, draw: deadlift,
      steps: ["Stange über der Fußmitte, Füße hüftbreit, Arme lang.", "Rücken gerade, Bauch fest, dann den Boden wegdrücken.", "Oben gerade stehen, nicht nach hinten lehnen.", "Hüfte zurück, Stange kontrolliert ablegen."],
      tips: ["Die Stange bleibt nah am Bein.", "Wird der Rücken rund, ist das Gewicht zu schwer."] },
    { id: "hipThrust", match: /Hip ?Thrust/i, not: /einbeinig|Maschine|Kurzhantel|ohne/i, title: "Hip Thrust", muscles: "Gesäß, hinterer Oberschenkel", phases: rep("Hüfte hochdrücken", "Oben: Schulter, Hüfte und Knie in einer Linie", "Langsam ablassen", "Unten nicht ablegen, Spannung halten"), draw: hipThrust,
      steps: ["Die Schulterblätter liegen an der Bankkante, die Stange über der Hüfte.", "Hüfte hochdrücken, bis Schulter, Hüfte und Knie eine Linie bilden.", "1 Sekunde halten, dann langsam ablassen."],
      tips: ["Oben stehen die Unterschenkel senkrecht.", "Kinn leicht zur Brust, kein Hohlkreuz.", "Polster unter die Stange."] },
    { id: "adductorIn", match: /Adduktor.*Innen/i, title: "Adduktoren (Innenseite) an der Maschine", muscles: "Innenseite der Oberschenkel", phases: rep("Beine zusammendrücken", "Kurz halten", "Langsam öffnen", "Offen: Spannung halten"), draw: (k, q) => thighMachine(mix(40, 6, k), true, q.i === 0),
      steps: ["Setz dich gerade hin, die Polster liegen innen an den Oberschenkeln.", "Drück die Beine ruhig zusammen und halte kurz.", "Lass sie in 3 Sekunden wieder auseinandergehen."],
      tips: ["Kein Schwung, das Gewicht schlägt nicht zurück.", "Weite so einstellen, dass es nur leicht zieht."] },
    { id: "adductorOut", match: /Adduktor.*Au(ß|ss)en|Abduktor/i, title: "Abduktoren (Außenseite) an der Maschine", muscles: "Außenseite der Hüfte (seitliches Gesäß)", phases: rep("Beine auseinanderdrücken", "Kurz halten", "Langsam schließen", "Fast zu: Spannung halten"), draw: (k, q) => thighMachine(mix(8, 38, k), false, q.i === 0),
      steps: ["Setz dich gerade hin, die Polster liegen außen an den Oberschenkeln.", "Drück die Beine nach außen und halte kurz.", "Lass sie in 3 Sekunden wieder zusammengehen."],
      tips: ["Der Rücken bleibt an der Lehne."] },
    { id: "calfHeavy", match: /Wadenheben schwer/i, not: /sitz|einbeinig|presse/i, title: "Wadenheben schwer (Stufe)", muscles: "Waden", phases: CALF(true), draw: (k) => calfRaise(k, true),
      steps: ["Fußballen auf die Stufe, die Fersen sind frei. Stange im Nacken.", "3 Sekunden hoch auf die Fußballen, Knie gestreckt.", "3 Sekunden runter, bis die Ferse unter der Stufe ist. Unten kurz dehnen."],
      tips: ["Am sichersten in der Multipresse oder im Rack, weil du dich nicht festhalten kannst."] },
    { id: "calfRaise", match: /Wadenheben/i, not: /sitz|einbeinig|presse/i, title: "Wadenheben (Stufe)", muscles: "Waden", phases: CALF(false), draw: (k) => calfRaise(k, false),
      steps: ["Fußballen auf die Stufe, die Fersen sind frei. Halte dich leicht fest.", "Hoch auf die Fußballen, Knie gestreckt.", "Langsam runter, bis die Ferse unter der Stufe ist."],
      tips: ["Das langsame Absenken ist der wichtigste Teil."] },
    { id: "legExtension", match: /Beinstrecker/i, not: /einbeinig/i, title: "Beinstrecker", muscles: "vorderer Oberschenkel", phases: rep("Knie strecken", "Oben kurz anspannen", "Langsam senken", "Unten: nicht ganz ablegen"), draw: legExtension,
      steps: ["Das Knie sitzt genau am Drehpunkt der Maschine. Das Polster liegt knapp über dem Fuß.", "Streck die Knie und spann oben kurz an.", "In 3 Sekunden senken."],
      tips: ["Kein Schwung. Meldet sich das Knie: weniger Gewicht."] },
    { id: "legCurl", match: /Beinbeuger/i, not: /sitz|Nordic|stehend|einbeinig|Ball/i, title: "Beinbeuger (liegend)", muscles: "hinterer Oberschenkel", phases: rep("Fersen Richtung Po ziehen", "Kurz halten", "Langsam strecken", "Fast gestreckt: Spannung halten"), draw: legCurl,
      steps: ["Leg dich auf den Bauch, die Knie liegen knapp hinter der Bankkante. Das Polster liegt über den Fersen.", "Zieh die Fersen Richtung Po.", "In 3 Sekunden wieder strecken."],
      tips: ["Kommt die Hüfte hoch, ist das Gewicht zu schwer."] },
    { id: "wallSit", match: /Wandsitz/i, title: "Wandsitzen", muscles: "vorderer Oberschenkel, Gesäß", hold: true, phases: hold("Rücken an die Wand, Füße einen großen Schritt davor", "An der Wand runterrutschen", "Halten: Knie im rechten Winkel, Rücken an der Wand", "Langsam wieder hochschieben"), draw: wallSit,
      steps: ["Rücken flach an die Wand, runterrutschen, bis die Oberschenkel waagerecht sind.", AS_PLANNED], tips: ["Die Knie stehen über den Füßen. Hände nicht auf die Oberschenkel stützen."] },
    { id: "tibialis", match: /Schienbein/i, not: /dehn|Rolle|sitz/i, title: "Schienbeinheber", muscles: "Schienbeinmuskel", phases: rep("Fußspitzen hochziehen, die Ferse bleibt am Boden", "Oben kurz halten", "Langsam senken", "Fuß fast ablegen", [1, 0.9, 1.6, 0.6]), draw: tibRaise,
      steps: ["Rücken an die Wand, die Füße stehen einen Schritt davor.", "Zieh die Fußspitzen so hoch, wie es geht.", "Kurz halten, langsam senken."],
      tips: ["Weiter weg von der Wand ist schwerer."] },
    { id: "lungeW", match: /Ausfallschritt.*(Zusatz|Kurzhantel|Gewicht)/i, not: /Sprung|Bank|seit|rückwärts|nach hinten|im Gehen|gehend/i, title: "Ausfallschritte mit Zusatzgewicht", muscles: "vorderer Oberschenkel, Gesäß", alternate: true, phases: LUNGE, draw: (k) => lunge(k, true),
      steps: ["Aufrecht stehen, die Gewichte hängen neben dem Körper.", "Großer Schritt nach vorn, dann gerade nach unten.", "Mit dem vorderen Fuß abdrücken, Seite wechseln."],
      tips: ["Das vordere Knie zeigt zu den Zehen und kippt nicht nach innen.", "Das hintere Knie nicht auf den Boden schlagen."] },
    { id: "lunge", match: /Ausfallschritt/i, not: /Sprung|Bank|seit|rückwärts|nach hinten|im Gehen|gehend/i, title: "Ausfallschritte", muscles: "vorderer Oberschenkel, Gesäß", alternate: true, phases: LUNGE, draw: (k) => lunge(k, false),
      steps: ["Aufrecht stehen, großer Schritt nach vorn.", "Gerade nach unten, bis das hintere Knie fast am Boden ist.", "Mit dem vorderen Fuß abdrücken, Seite wechseln."],
      tips: ["Das vordere Knie zeigt zu den Zehen und kippt nicht nach innen."] },
    { id: "wallball", match: /Wall ?ball/i, title: "Wallball", muscles: "vorderer Oberschenkel, Gesäß, Schulter", draw: wallball, phases: [
      { s: 0.8, say: "Unten: Ball vor der Brust, Oberschenkel waagerecht", k: 0 },
      { s: 0.9, say: "Kräftig hoch und den Ball werfen", k: [0, 1] },
      { s: 0.8, say: "Der Ball fliegt an die Wand, die Arme bleiben oben", k: [1, 2], e: (u) => 1 - (1 - u) * (1 - u) },
      { s: 0.8, say: "Ball mit gestreckten Armen auffangen", k: [2, 3], e: (u) => u * u },
      { s: 0.7, say: "Ball zur Brust holen", k: [3, 4], e: LIN },
      { s: 1.2, say: "Direkt wieder in die Kniebeuge", k: [4, 5] },
    ], steps: ["Ball vor die Brust, Füße schulterbreit, tief in die Kniebeuge.", "Kräftig hoch und den Ball an die Wand werfen.", "Auffangen und ohne Pause wieder runter."],
      tips: ["Die Kraft kommt aus den Beinen, nicht aus den Armen.", "Ausatmen beim Werfen."] },
  ]);

  /* ================================================================ Oberkörper */

  const CURL = (say) => rep(say, "Oben kurz anspannen, Ellbogen bleibt am Körper", "In 3 Sekunden senken", "Unten: Arme fast gestreckt");

  /** Curls: der Oberarm bleibt stehen, nur der Unterarm dreht sich im Ellbogen. kind: bar | hammer | supi */
  function curl(k, kind) {
    const wall = kind === "bar", P = [0, wall ? 94.6 : 95.6, 0], a = rad(mix(14, 138, k)), sc = scene({ yaw: wall ? 34 : 58, pitch: wall ? 7 : 12, s: 1.06, x: 150, y: 206 }).floor();
    if (wall) sc.wall(-10, 188, { bias: -80 });
    const fo = [Math.sin(a), -Math.cos(a), kind === "bar" ? 0.06 : 0.02], up = [0.09, -1, kind === "bar" ? 0.04 : 0.1];
    const pose = { P, lean: 0, head: 0, leg: { a: [wall ? 13 : 0, 8, 10], pole: [1, 0, 0], foot: { out: 8 } }, arm: { up, fo }, mus: ["bic"].concat(kind === "hammer" ? ["fore"] : []), bias: { arm: 10 } };
    const b = skeleton(pose).arm.r.W;
    if (kind === "bar") sc.barbell([b[0], b[1], 0], { r: 13, half: 46, bias: 12 });
    else both(b).forEach(h => sc.dumbbell(h, kind === "hammer" ? [Math.cos(a), Math.sin(a), 0] : [0, 0, 1], { bias: 14 }));
    return sc.person(pose);
  }

  /** Trizepsdrücken am Kabel: Ellbogen fest an den Rippen. */
  function pushdown(k) {
    const P = [-2, 95.2, 0], lean = 7, a = rad(mix(100, 9, k)), sc = scene({ yaw: 26, pitch: 6, s: 0.98, x: 126, y: 206 }).floor();
    const pose = { P, lean, head: 4, leg: { a: [-4, 8, 10], pole: [1, 0, 0], foot: { out: 5 } }, arm: { up: [0.05, -1, 0.04], fo: [Math.sin(a), -Math.cos(a), -0.12] }, mus: ["tri"], bias: { arm: 10 } };
    const h = skeleton(pose).arm.r.W;
    sc.box(56, 72, 0, 205, -14, 14, { bias: -40 });
    sc.line([[56, 198, 0], [42, 198, 0]], { w: 4 });
    sc.line([[42, 196, 0], [h[0], h[1], 0]], { w: 1.6, c: "load", bias: 6 });
    sc.line([[h[0], h[1], -20], [h[0], h[1], 20]], { w: 4, c: "load", bias: 12 });
    return sc.person(pose);
  }

  /** Überkopf-Strecken: das Gewicht läuft HINTER dem Kopf, die Oberarme bleiben neben den Ohren stehen. */
  function overheadTri(k) {
    const P = [0, 95.6, 0], a = rad(mix(138, 6, k)), sc = scene({ yaw: -38, pitch: 8, s: 0.87, x: 160, y: 208 }).floor();
    const pose = { P, lean: 0, head: 2, leg: { a: [-2, 8, 11], pole: [1, 0, 0], foot: { out: 8 } }, arm: { up: [0.16, 1, -0.08], fo: [-Math.sin(a) * 0.93, Math.cos(a), mix(-0.36, -0.34, k)] }, mus: ["tri"] };
    const h = skeleton(pose).arm.r.W;
    sc.dumbbell([h[0] - 1, h[1] - 6, 0], [0, 1, 0], { bias: 14 });
    return sc.person(pose);
  }

  /** Seitheben: von vorn, die Hände kommen nur bis Schulterhöhe. */
  function lateral(k) {
    const a = rad(mix(10, 88, k)), P = [0, 95.6, 0], sc = scene({ yaw: 74, pitch: 5, s: 1.02, x: 160, y: 206 }).floor();
    const pose = { P, lean: 2, head: 0, leg: { a: [0, 8, 10], pole: [1, 0, 0], foot: { out: 8 } }, arm: { up: [0.14, -Math.cos(a), Math.sin(a)], fo: [0.36, -Math.cos(a), Math.sin(a)] }, mus: ["delt"], bias: { arm: 6 } };
    both(skeleton(pose).arm.r.W).forEach(h => sc.dumbbell(h, [1, 0, mix(0, -0.35, k) * Math.sign(h[2])], { bias: 14 }));
    return sc.person(pose);
  }

  /** Schulterdrücken: Unterarme bleiben senkrecht unter dem Gewicht. */
  function press(k) {
    const P = [0, 95.6, 0], sc = scene({ yaw: 62, pitch: 5, s: 0.9, x: 162, y: 208 }).floor();
    const pose = { P, lean: 0, head: 0, leg: { a: [0, 8, 13], pole: [1, 0, 0], foot: { out: 8 } }, arm: { up: mix([0.34, -0.62, 0.62], [0.1, 1, 0.16], k), fo: mix([0.04, 1, 0.02], [-0.04, 1, -0.12], k) }, mus: ["delt", "tri"], bias: { arm: 6 } };
    both(skeleton(pose).arm.r.W).forEach(h => sc.dumbbell(add(h, [0, 3, 0]), [0, 0, 1], { bias: 14 }));
    return sc.person(pose);
  }

  /** Reverse Butterfly: Brust am Polster, die Arme öffnen sich auf Schulterhöhe nach hinten. Blick von schräg hinten. */
  function reverseFly(k) {
    const P = [0, 52, 0], a = rad(mix(6, 92, k)), e = a - rad(12), sc = scene({ yaw: -52, pitch: 24, s: 1.18, x: 152, y: 182 }).floor(60);
    sc.box(-16, 14, 38, 43, -17, 17, { bias: -30 }); sc.box(-5, 5, 0, 38, -5, 5, { bias: -50 });
    sc.box(11, 17, 62, 104, -14, 14, { bias: -6 }); sc.box(17, 46, 0, 60, -6, 6, { bias: -30 }); sc.box(36, 46, 60, 146, -6, 6, { bias: -30 });
    const pose = { P, lean: 2, head: 0, leg: { a: [38, 8, 17], pole: [0.4, 1, 0.3], foot: { out: 12 } }, arm: { up: [Math.cos(a), -0.06, Math.sin(a)], fo: [Math.cos(e), -0.02, Math.sin(e)] }, mus: ["upback", "delt"], bias: { arm: 4 } };
    both(skeleton(pose).arm.r.W).forEach(h => {
      sc.line([[h[0], h[1] - 9, h[2]], [h[0], h[1] + 9, h[2]]], { w: 4.5, c: "load", bias: 12 });
      sc.line([[h[0], h[1] + 9, h[2]], [h[0] * 0.6 + 6, 140, h[2] * 0.7], [38, 143, 5 * Math.sign(h[2])]], { w: 2.6, bias: -4 });
    });
    return sc.person(pose);
  }

  /** Klimmzug (von vorn): die Stange steht still, der Körper geht hoch, bis das Kinn darüber ist. */
  function pullUp(k) {
    const bar = 214, y = mix(bar - 61, bar - 7, k), lean = mix(0, -11, k), P = [0, 0, 0];
    P[1] = y - 52 * Math.cos(rad(lean)); P[0] = mix(-2, -2, k);
    const sc = scene({ yaw: 48, pitch: 3, s: 0.86, x: 160, y: 212 }).floor();
    sc.line([[0, bar, -58], [0, bar, 58]], { w: 4.4, bias: 4 });
    [-1, 1].forEach(z => sc.line([[0, 0, z * 58], [0, bar, z * 58]], { w: 3.4, bias: z * 40, op: 0.6 }));
    return sc.person({ P, lean, head: mix(-4, -14, k), leg: { hip: mix(4, 14, k), knee: 78, foot: { fl: 40 } }, arm: { h: [0, bar, 27], pole: [0.25, -1, 0.75] }, mus: ["lat", "bic"], bias: { arm: 8 } });
  }

  /** Liegestütz: gerade Linie von Kopf bis Ferse, Ellbogen schräg nach hinten. */
  function pushUp(k) {
    const w = mix(21.6, 2.8, k), a = rad(w), A = [0, 15.6], P = [A[0] + 88 * Math.cos(a), A[1] + 88 * Math.sin(a), 0];
    const sc = scene({ yaw: 24, pitch: 10, s: 1.34, x: 66, y: 190 }).floor();
    return sc.person({ P, lean: 90 - w, head: mix(64, 80, k), leg: { a: [0, 15.6, 7], pole: [0.2, -1, 0], foot: { pitch: 78 } }, arm: { h: [130, 4, 23], pole: [-0.85, 0.5, 0.7] }, mus: ["tri", "chest"], bias: { arm: 6 } });
  }

  /** Dips: Schultern bleiben über den Händen, runter bis der Oberarm etwa waagerecht ist. */
  function dip(k) {
    const bar = 112, lean = mix(6, 24, k), S = [mix(2, 14, k), bar + mix(63, 32, k)], P = [S[0] - 52 * Math.sin(rad(lean)), S[1] - 52 * Math.cos(rad(lean)), 0];
    const sc = scene({ yaw: 32, pitch: 7, s: 0.98, x: 150, y: 210 }).floor();
    [-1, 1].forEach(z => { sc.line([[-46, bar, z * 24], [40, bar, z * 24]], { w: 4.4, bias: -2 }); [-44, 38].forEach(x => sc.line([[x, 0, z * 24], [x, bar, z * 24]], { w: 3.2, op: 0.6, bias: z * 10 })); });
    return sc.person({ P, lean, head: mix(4, 14, k), leg: { hip: 8, knee: 84, foot: { fl: 40 } }, arm: { h: [0, bar + 3, 24], pole: [-1, 0.1, 0.25] }, mus: ["tri", "chest"], bias: { arm: 8 } });
  }

  register([
    { id: "strictCurl", match: /Strict Curl/i, title: "Strict Curls (Rücken an der Wand)", muscles: "Bizeps", phases: CURL("Hantel hochdrehen, der Rücken bleibt an der Wand"), draw: (k) => curl(k, "bar"),
      steps: ["Kopf, Schultern und Po an die Wand, die Füße stehen etwas davor.", "Handflächen zeigen nach vorn. Beuge nur die Ellbogen.", "In 3 Sekunden senken, bis die Arme fast gestreckt sind."],
      tips: ["Löst sich der Rücken von der Wand, ist das Gewicht zu schwer."] },
    { id: "hammerCurl", match: /Hammer ?curl/i, not: /Kabel|Seil|sitz|Bank/i, title: "Hammercurls", muscles: "Bizeps und Oberarmspeichenmuskel (außen am Unterarm)", phases: CURL("Hanteln hoch, Daumen zeigen nach oben"), draw: (k) => curl(k, "hammer"),
      steps: ["Aufrecht stehen, die Handflächen zeigen zueinander.", "Beuge nur die Ellbogen, die Hände drehen sich nicht.", "In 3 Sekunden senken."], tips: ["Der Oberkörper schwingt nicht mit."] },
    { id: "curl", match: /Bizeps ?curl/i, not: /Kabel|Maschine|SZ|Langhantel|Stange|sitz|Bank/i, title: "Bizepscurls", muscles: "Bizeps", phases: CURL("Hanteln hoch, Handflächen zeigen nach oben"), draw: (k) => curl(k, "supi"),
      steps: ["Aufrecht stehen, die Handflächen zeigen nach vorn.", "Beuge nur die Ellbogen, die Oberarme bleiben am Körper.", "In 3 Sekunden senken."], tips: ["Der Oberkörper schwingt nicht mit."] },
    { id: "pushdown", match: /Trizeps vor|Trizepsdrücken/i, not: /über ?kopf|hinter|Bank|Stirn|liegend|einarmig|vorgebeugt/i, title: "Trizeps vor dem Körper (Kabel)", muscles: "Trizeps", phases: rep("Griff nach unten drücken, bis die Arme gestreckt sind", "Unten kurz anspannen", "Langsam zurück bis zum rechten Winkel", "Ellbogen bleiben an den Rippen"), draw: pushdown,
      steps: ["Aufrecht vor das Kabel, die Ellbogen liegen an den Rippen.", "Drück den Griff nach unten, nur der Unterarm bewegt sich.", "Langsam zurück, bis der Ellbogen im rechten Winkel ist."], tips: ["Nicht mit dem Oberkörper drücken."] },
    { id: "overheadTri", match: /Trizeps hinter|Überkopf-?\s?Streck|Trizepsdrücken.*(über ?kopf|hinter)/i, not: /liegend|einarmig/i, title: "Trizeps hinter dem Körper (Überkopf)", muscles: "Trizeps, vor allem der lange Kopf", phases: rep("Arme nach oben strecken", "Oben kurz anspannen", "Langsam hinter den Kopf senken", "Unten: Ellbogen zeigen nach oben, der Trizeps dehnt sich"), draw: overheadTri,
      steps: ["Eine Hantel mit beiden Händen halten, sie hängt hinter dem Kopf.", "Streck die Arme nach oben, die Oberarme bleiben neben den Ohren.", "Langsam wieder hinter den Kopf senken."], tips: ["Rippen bleiben unten, kein Hohlkreuz.", "Am Seil geht es genauso: mit dem Rücken zum Kabel stehen."] },
    { id: "lateral", match: /Seitheben/i, not: /vorgebeugt|Kabel|Maschine|liegend|einarmig|hinter/i, title: "Seitheben", muscles: "seitliche Schulter", phases: rep("Arme zur Seite heben, bis auf Schulterhöhe", "Oben kurz halten", "In 3 Sekunden senken", "Unten: Schultern bleiben tief"), draw: lateral,
      steps: ["Aufrecht stehen, Ellbogen leicht gebeugt.", "Heb die Arme zur Seite, nicht höher als die Schulter.", "Langsam senken."], tips: ["Kein Schwung. Lieber leichter.", "Der Ellbogen führt, die Hand ist nie höher als er."] },
    { id: "press", match: /Schulterdrücken/i, not: /Maschine|Langhantel|Multipresse|sitz|einarmig/i, title: "Schulterdrücken", muscles: "Schulter (vorn und seitlich), Trizeps", phases: rep("Gewichte nach oben drücken", "Oben: Arme fast gestreckt", "Langsam zurück bis auf Ohrhöhe", "Unten: Unterarme stehen senkrecht"), draw: press,
      steps: ["Hanteln neben die Schultern, die Ellbogen zeigen leicht nach vorn.", "Drück sie nach oben, bis die Arme fast gestreckt sind.", "Langsam zurück."], tips: ["Bauch und Po fest, kein Hohlkreuz."] },
    { id: "reverseFly", match: /Reverse Butterfly/i, title: "Hintere Schulter (Reverse Butterfly)", muscles: "hintere Schulter, Muskeln zwischen den Schulterblättern", phases: rep("Arme nach außen und hinten öffnen", "Hinten kurz halten, Schulterblätter zusammen", "Langsam nach vorn", "Vorn: Spannung halten"), draw: reverseFly,
      steps: ["Brust ans Polster, Griffe auf Schulterhöhe, Ellbogen leicht gebeugt.", "Öffne die Arme im Bogen, bis sie neben dem Körper sind.", "Langsam wieder nach vorn."], tips: ["Schultern nicht hochziehen, die Brust bleibt am Polster."] },
    { id: "pullUp", match: /Klimmzüg|Klimmzug/i, not: /Latzug|Untergriff|Maschine|Rudern|einarmig|horizontal/i, title: "Klimmzüge", muscles: "breiter Rücken, Bizeps", phases: rep("Hochziehen, Ellbogen gehen nach unten", "Oben: Kinn über der Stange", "Langsam ablassen", "Unten: Arme gestreckt, Schultern bleiben aktiv", [1.4, 0.8, 2.2, 1]), draw: pullUp,
      steps: ["Stange etwas weiter als schulterbreit greifen, Handflächen zeigen nach vorn.", "Zieh zuerst die Schultern nach unten, dann den Körper hoch.", "Kinn über die Stange, dann langsam ablassen."], tips: ["Mit Gummiband: Fuß oder Knie ins Band stellen.", "Kein Schwung aus den Beinen."] },
    { id: "pushUp", match: /Liegestütz/i, not: /Knie|Wand|Pike|Handstand|erhöht|Bank|eng|Diamant|einarmig|Klatsch/i, title: "Liegestütze", muscles: "Brust, Trizeps, vordere Schulter", phases: [
      { s: 1.6, say: "Runter, der ganze Körper bleibt gerade", k: [0, 1] }, { s: 0.6, say: "Unten: Brust knapp über dem Boden", k: 1 },
      { s: 1.1, say: "Hochdrücken", k: [1, 0] }, { s: 0.8, say: "Oben: Arme gestreckt, Bauch und Po fest", k: 0 }], draw: pushUp,
      steps: ["Hände unter die Schultern, etwas weiter als schulterbreit.", "Bauch und Po fest, der Körper ist eine gerade Linie.", "Runter, bis die Brust fast am Boden ist, dann hochdrücken."], tips: ["Die Ellbogen zeigen schräg nach hinten, nicht gerade zur Seite.", "Die Hüfte hängt nicht durch."] },
    { id: "dip", match: /^Dips?\b/i, not: /Bank|Maschine|Stuhl/i, title: "Dips", muscles: "Trizeps, untere Brust, vordere Schulter", phases: [
      { s: 1.8, say: "Langsam runter, Ellbogen gehen nach hinten", k: [0, 1] }, { s: 0.7, say: "Unten: Oberarm etwa waagerecht, nicht tiefer", k: 1 },
      { s: 1.2, say: "Hochdrücken", k: [1, 0] }, { s: 0.9, say: "Oben: Arme gestreckt, Schultern tief", k: 0 }], draw: dip,
      steps: ["Stütz dich mit gestreckten Armen auf die Holme.", "Senk dich, bis die Oberarme etwa waagerecht sind.", "Drück dich wieder hoch."], tips: ["Zieht es vorn in der Schulter, geh weniger tief."] },
  ]);

  /* ================================================================ Core */

  /** Neigung des Rumpfs, wenn Becken P und Schulter S feststehen. */
  const leanOf = (P, S) => (Math.atan2(S[0] - P[0], S[1] - P[1]) * 180) / Math.PI;

  /** Unterarmstütz: Ellbogen unter der Schulter, Körper gerade. k 0 = noch auf den Knien. */
  function plank(k) {
    const a = rad(8), S = [138, 35], hi = [90, 53, 0], lo = [88 * Math.cos(a), 15.6 + 88 * Math.sin(a), 0], P = mix(hi, lo, k);
    const sc = scene({ yaw: 20, pitch: 10, s: 1.42, x: 50, y: 184 }).floor().mat(-12, 180);
    return sc.person({ P, lean: leanOf(P, S), head: mix(100, 84, k), leg: { a: [mix(46, 0, k), 15.6, 7], pole: [0.25, -1, 0], foot: { pitch: 78 } }, arm: { h: [S[0] + 33, 4, 16], pole: [0, -1, 0] }, mus: ["abs", "glute"] });
  }

  /** Seitstütz von vorn: Kopf links, Füße rechts, der rechte Unterarm stützt. k 0 = Hüfte am Boden. */
  function sidePlank(k) {
    const roll = mix(47, 73, k), r = rad(roll), Sy = 35 + 17.5 * Math.sin(r), Pz = 134 - 52 * Math.sin(r), P = [0, Sy - 52 * Math.cos(r), Pz];
    const sc = scene({ yaw: 66, pitch: 10, s: 1.42, x: 262, y: 182 }).floor(70);
    const sh = [0, Sy - 17.5 * Math.sin(r), 134 + 17.5 * Math.cos(r)], hip = [P[0], P[1] + 9.5 * Math.sin(r), P[2] - 9.5 * Math.cos(r)];
    const reach = (h, y) => [0, y, h[2] - Math.sqrt(87.9 * 87.9 - (h[1] - y) * (h[1] - y))];
    const hr = [0, P[1] - 9.5 * Math.sin(r), P[2] + 9.5 * Math.cos(r)], ar = reach(hr, 5.5), al = reach(hip, 13);
    return sc.person({
      P, lean: 0, roll, head: 0, legs: { r: { a: ar, pole: [1, 0, 0], foot: { fl: 0 } }, l: { a: al, pole: [1, 0, 0], foot: { fl: 0 } } },
      arms: { r: { h: [33, 4, sh[2]], pole: [0, -1, 0] }, l: { h: [hip[0] + 4, hip[1] + 5, hip[2] + 8], pole: [-0.3, 1, 0.2] } }, mus: ["obl"], bias: { armr: 8, arml: 6 },
    });
  }

  /** Russian Twist: sitzend, zurückgelehnt, Füße knapp über dem Boden. t = Drehung (+ = rechts). */
  function russian(t) {
    const lean = -38, tw = t * 52, P = [0, 10, 0], sc = scene({ yaw: 74, pitch: 26, s: 1.6, x: 172, y: 158 }).floor(70).mat(-30, 78);
    const pose = { P, lean, twist: tw, head: -26, leg: { a: [58, 20, 7], pole: [0, 1, 0], foot: { pitch: -16 } }, mus: ["obl", "abs"] };
    const b = skeleton(pose), c = add(add(b.S, mul(b.fs, 34)), [0, -20 - 9 * Math.abs(t), 0]), side = mul(b.rs, 5);
    sc.ball(c, 9.5, { bias: 16 });
    return sc.person({ ...pose, arms: { r: { h: add(c, side), pole: [-0.2, -1, 0] }, l: { h: sub(c, side), pole: [-0.2, -1, 0] } }, bias: { arm: 10 } });
  }

  /** Beinheben in Rückenlage. */
  function legRaise(k) {
    const sc = scene({ yaw: 20, pitch: 10, s: 1.42, x: 132, y: 184 }).floor().mat(-90, 104);
    return sc.person({ P: [0, 9, 0], lean: -90, head: -84, leg: { hip: mix(5, 88, k), knee: 4, foot: { fl: 30 } }, arm: { h: [9, 4, 22], pole: [0, 0.2, 1] }, mus: ["abs"] });
  }

  /** Bauchroller: die Knie bleiben stehen, Hüfte und Schulter gehen gemeinsam nach vorn. */
  function abWheel(k) {
    const th = rad(mix(104, 21, k)), ta = rad(mix(27, 13, k)), K = [0, 6];
    const P = [K[0] + 44 * Math.cos(th), K[1] + 44 * Math.sin(th), 0], S = [P[0] + 52 * Math.cos(ta), P[1] + 52 * Math.sin(ta)];
    const w = [S[0] + Math.sqrt(Math.max(0, 62 * 62 - (S[1] - 10) * (S[1] - 10))), 10], sc = scene({ yaw: 20, pitch: 10, s: 1.36, x: 88, y: 184 }).floor();
    sc.disc([w[0], w[1], 0], [0, 0, 1], 9, { fill: "load", fop: 0.35, c: "load", w: 3.2, bias: 4 });
    sc.line([[w[0], w[1], -15], [w[0], w[1], 15]], { w: 3.4, c: "load", bias: 2 });
    return sc.person({ P, lean: leanOf(P, S), head: leanOf(P, S) + mix(6, 0, k), leg: { a: [K[0] - 43.8, 8, 8], pole: [0.4, -1, 0], foot: { fl: 72 } }, arm: { h: [w[0], w[1], 12], pole: [-0.6, 0.3, 0.8] }, mus: ["abs"] });
  }

  /** Dead Bug: Arm und das andere Bein gehen gleichzeitig weg. t: +1 = rechter Arm und linkes Bein, -1 umgekehrt. */
  function deadBug(t) {
    const r = Math.max(0, t), l = Math.max(0, -t), sc = scene({ yaw: 24, pitch: 14, s: 1.2, x: 176, y: 184 }).floor().mat(-122, 100);
    const leg = (q) => ({ hip: mix(90, 9, q), knee: mix(90, 5, q), foot: { fl: 10 } }), arm = (q, z) => ({ up: mix([0, 1, 0.05 * z], [-1, 0.16, 0.1 * z], q), fo: mix([0, 1, 0], [-1, 0.12, 0], q) });
    return sc.person({ P: [0, 9, 0], lean: -90, head: -84, legs: { r: leg(l), l: leg(r) }, arms: { r: arm(r, 1), l: arm(l, -1) }, mus: ["abs"] });
  }

  /** Hollow Hold: der untere Rücken bleibt am Boden, Schultern und Beine schweben. */
  function hollow(k) {
    const sc = scene({ yaw: 20, pitch: 10, s: 1.22, x: 172, y: 184 }).floor().mat(-122, 100);
    return sc.person({ P: [0, 9, 0], lean: mix(-90, -72, k), head: mix(-84, -58, k), leg: { hip: mix(2, 32, k), knee: 2, foot: { fl: 50 } }, arm: { up: mix([-1, 0.02, 0.1], [-0.93, 0.44, 0.06], k), fo: mix([-1, 0.02, 0], [-0.93, 0.4, 0], k) }, mus: ["abs"] });
  }

  /** Beinheben im Hang. */
  function hangRaise(k) {
    const bar = 222, sc = scene({ yaw: 40, pitch: 4, s: 0.87, x: 140, y: 214 }).floor();
    sc.line([[0, bar, -52], [0, bar, 52]], { w: 4.4, bias: 4 });
    [-1, 1].forEach(z => sc.line([[0, 0, z * 52], [0, bar, z * 52]], { w: 3.4, bias: z * 40, op: 0.6 }));
    const lean = mix(0, -10, k);
    return sc.person({ P: [mix(0, 7, k), bar - 62 - 52 * Math.cos(rad(lean)), 0], lean, head: 0, leg: { hip: mix(4, 96, k), knee: mix(4, 10, k), foot: { fl: 34 } }, arm: { h: [0, bar, 24], pole: [0.2, -1, 0.6] }, mus: ["abs"], bias: { arm: 6 } });
  }

  register([
    { id: "sidePlank", match: /Seitlicher Plank|Seitstütz|Side ?Plank/i, title: "Seitlicher Plank", muscles: "seitlicher Bauch, seitliches Gesäß", hold: true, sides: true, phases: hold("Auf die Seite legen, Ellbogen unter die Schulter", "Hüfte hochheben", "Halten: Kopf, Hüfte und Füße in einer Linie", "Hüfte langsam ablegen"), draw: sidePlank,
      steps: ["Der Ellbogen steht genau unter der Schulter, der Unterarm zeigt nach vorn.", "Hüfte hoch, bis der Körper eine gerade Linie ist.", AS_PLANNED, "Dann die andere Seite."], tips: ["Die Hüfte sinkt nicht ab und kippt nicht nach vorn.", "Zu schwer? Knie beugen und auf den Knien stützen."] },
    { id: "plank", match: /Plank|Unterarmstütz/i, not: /Copenhagen|seit|side|dynam|Tap|Tipp|Reverse|umgekehrt|rückw|Knie|gestreckt|Jack|Säge/i, title: "Plank (Unterarmstütz)", muscles: "Bauch, Gesäß", hold: true, phases: hold("Auf Unterarme und Knie, Ellbogen unter die Schultern", "Füße zurück, Knie strecken", "Halten: gerade Linie von Kopf bis Ferse", "Knie wieder ablegen"), draw: plank,
      steps: ["Ellbogen genau unter die Schultern, Unterarme auf den Boden.", "Füße zurück, Bauch und Po fest anspannen.", AS_PLANNED], tips: ["Der Po ragt nicht hoch, die Hüfte hängt nicht durch.", "Blick auf den Boden, Nacken lang."] },
    { id: "russianTwist", match: /Russian Twist/i, title: "Russian Twist", muscles: "schräger und gerader Bauch", alternate: true, draw: russian, phases: [
      { s: 1.4, say: "Oberkörper nach rechts drehen", k: [0, 1] }, { s: 0.5, say: "Rechts kurz halten", k: 1 },
      { s: 1.8, say: "Über die Mitte nach links drehen", k: [1, -1] }, { s: 0.5, say: "Links kurz halten", k: -1 }, { s: 0.9, say: "Zurück zur Mitte", k: [-1, 0] }],
      steps: ["Hinsetzen, Knie gebeugt, Oberkörper leicht zurücklehnen.", "Füße anheben oder am Boden lassen.", "Dreh die Schultern mit, nicht nur die Arme."], tips: ["Der Rücken bleibt lang, nicht einrollen.", "Zu schwer? Füße auf den Boden oder ohne Gewicht."] },
    { id: "hangRaise", match: /Beinheben hängend|Beinheben im Hang|Hanging Leg/i, title: "Beinheben hängend", muscles: "Bauch, Hüftbeuger", phases: rep("Beine nach vorn hochheben", "Oben kurz halten", "Langsam senken", "Ruhig hängen, nicht schwingen"), draw: hangRaise,
      steps: ["An die Stange hängen, Schultern aktiv nach unten ziehen.", "Beine heben, bis sie etwa waagerecht sind.", "Langsam senken, ohne zu schwingen."], tips: ["Zu schwer? Knie beugen."] },
    { id: "legRaise", match: /Leg ?Raise|^Beinheben|Beinheben (liegend|in Rücken)/i, not: /seitlich|häng|Hang/i, title: "Leg Raises (Beinheben im Liegen)", muscles: "gerader Bauch, Hüftbeuger", phases: rep("Gestreckte Beine nach oben heben", "Oben: Beine senkrecht", "Langsam senken, 3 Sekunden", "Unten: Füße bleiben knapp in der Luft"), draw: legRaise,
      steps: ["Auf den Rücken legen, die Hände neben den Körper.", "Drück den unteren Rücken in den Boden.", "Beine heben, bis sie senkrecht stehen, dann langsam senken."], tips: ["Hebt der untere Rücken ab, stopp die Beine früher.", "Leichter: Knie etwas beugen."] },
    { id: "abWheel", match: /Bauchroller|Ab ?Wheel/i, title: "Bauchroller (kniend)", muscles: "ganzer Bauch", phases: [
      { s: 3, say: "Langsam ausrollen, der Bauch bleibt fest", k: [0, 1] }, { s: 0.8, say: "Nur so weit, wie der Rücken gerade bleibt", k: 1 },
      { s: 1.8, say: "Mit dem Bauch zurückziehen", k: [1, 0] }, { s: 1.4, say: "Das Rad steht unter den Schultern, kurz sammeln", k: 0 }], draw: abWheel,
      steps: ["Knien, das Rad unter die Schultern, Bauch und Po anspannen.", "Hüfte und Schultern gehen gemeinsam nach vorn.", "Zurückziehen, bevor der Rücken durchhängt."], tips: ["Fang mit kurzen Strecken an.", "Zieht es im unteren Rücken, war es zu weit."] },
    { id: "deadBug", match: /Dead ?Bug/i, title: "Dead Bug", muscles: "tiefer Bauch", alternate: true, draw: deadBug, phases: [
      { s: 2, say: "Ein Arm und das andere Bein langsam strecken", k: [0, 1] }, { s: 0.7, say: "Kurz halten, der Rücken bleibt am Boden", k: 1 }, { s: 1.5, say: "Zurück", k: [1, 0] }, { s: 0.4, say: "Mitte", k: 0 },
      { s: 2, say: "Jetzt die andere Seite", k: [0, -1] }, { s: 0.7, say: "Kurz halten, der Rücken bleibt am Boden", k: -1 }, { s: 1.5, say: "Zurück", k: [-1, 0] }, { s: 0.4, say: "Mitte", k: 0 }],
      steps: ["Rückenlage, Arme nach oben, Hüfte und Knie im rechten Winkel.", "Streck einen Arm und das Bein der anderen Seite weg.", "Zurück und Seite wechseln."], tips: ["Hebt der untere Rücken ab, streck das Bein weniger weit."] },
    { id: "hollow", match: /Hollow/i, title: "Hollow Hold", muscles: "ganzer Bauch", hold: true, phases: hold("Rückenlage, Arme und Beine lang", "Schultern und Beine ein Stück anheben", "Halten: unterer Rücken bleibt am Boden", "Langsam ablegen"), draw: hollow,
      steps: ["Drück den unteren Rücken fest in den Boden.", "Schultern und gestreckte Beine etwas anheben, Arme neben die Ohren.", AS_PLANNED], tips: ["Zu schwer? Beine höher halten oder Arme nach vorn nehmen."] },
  ]);

  /* ================================================================ Dehnen und Beweglichkeit */

  const STRETCH = "Es soll ziehen, aber nicht wehtun.";

  /** Sitzende Vorbeuge: die Beugung kommt aus der Hüfte. */
  function seatedFold(k) {
    const P = [0, 9, 0], lean = mix(2, 54, k), sc = scene({ yaw: 22, pitch: 10, s: 1.5, x: 104, y: 184 }).floor().mat(-26, 112);
    return sc.person({ P, lean, head: mix(0, 58, k), leg: { a: [87.4, 8, 9], pole: [0, 1, 0], foot: { fl: 0 } }, arm: { h: mix([42, 17, 15], [92, 20, 11], k), pole: [0, mix(0.2, -1, k), 0.6] }, mus: ["ham"], bias: { arm: 6 } });
  }

  /** Beinrückseite in Rückenlage: ein Bein senkrecht, das andere flach. Die Hände halten hinten am Oberschenkel. */
  function lyingHam(k) {
    const sc = scene({ yaw: 20, pitch: 10, s: 1.4, x: 132, y: 184 }).floor().mat(-90, 104), th = rad(mix(4, 88, k)), g = [22 * Math.cos(th) + 6 * Math.sin(th), 9 + 22 * Math.sin(th) - 6 * Math.cos(th)];
    const u = part(k, 0.3, 1), h = mix([10, 4, 24], [g[0], g[1], 15], u), h2 = mix([10, 4, -24], [g[0], g[1], 5], u);
    return sc.person({ P: [0, 9, 0], lean: mix(-90, -85, u), head: mix(-82, -74, u), legs: { r: { hip: mix(4, 88, k) + mix(0, 5, u), knee: 3, foot: { fl: -6 } }, l: { hip: mix(1, 5.5, u), knee: 2, foot: { fl: 12 } } }, arms: { r: { h, pole: [0, 0.1, 1] }, l: { h: h2, pole: [0, 0.1, -1] } }, mus: ["ham:r"], bias: { armr: 10 } });
  }

  /** Fersensitz, Hände hinten: Becken heben, bis Knie, Hüfte und Schulter eine Linie bilden. */
  function heelSit(k, go) {
    const th = rad(mix(156, 138, k)), P = [44 * Math.cos(th), 6 + 44 * Math.sin(th), 0], sc = scene({ yaw: 24, pitch: 11, s: 1.62, x: 210, y: 182 }).floor(70).mat(-104, 14);
    if (go && k > 0.05) sc.arrow([P[0] - 1, P[1] + 13, 12], [P[0] + 5, P[1] + 27, 12]);
    return sc.person({ P, lean: mix(-36, -56, k), head: mix(-22, -44, k), leg: { a: [-43.8, 8, 9], pole: [1, -0.5, 0], foot: { fl: 78 } }, arm: { h: [-90, 4, 20], pole: [-0.3, 0, 1] }, mus: ["quad"], bias: { arm: 6 } });
  }

  /** 90/90: Füße bleiben stehen, beide Knie kippen zur selben Seite, Oberkörper dreht mit. t: -1 links, 1 rechts. */
  function ninety(t) {
    const f = rad(t * 90), sc = scene({ yaw: 66, pitch: 24, s: 1.42, x: 164, y: 164 }).floor(90).mat(-44, 74, 66), y = mix(8, 13, Math.cos(f));
    const L = (z) => ({ a: [46, y - 2, z * 46], pole: [0, Math.cos(f) + 0.02, Math.sin(f)], foot: { out: 0, pitch: -14 * Math.cos(f) } });
    return sc.person({ P: [0, 10, 0], lean: -14, turn: t * 34, head: -6, legs: { r: L(1), l: L(-1) }, arms: { r: { h: [-32, 4, 24], pole: [-1, 0, 0.6] }, l: { h: [-32, 4, -24], pole: [-1, 0, -0.6] } }, bias: { arm: -6 } });
  }

  /** Taube: vorderes Schienbein quer vor dem Becken, hinteres Bein lang nach hinten. */
  function pigeon(k) {
    const P = [0, 17, 0], lean = mix(24, 73, k), S = at(P, lean, 52, 0), sc = scene({ yaw: 30, pitch: 19, s: 1.42, x: 160, y: 174 }).floor(80).mat(-108, 92);
    const h = mix([44, 4, 27], [S[0] + 32, 5, 15], k);
    return sc.person({ P, lean, head: mix(10, 80, k), legs: { r: { a: [46, 6, -15], pole: [0.35, -0.12, 1], foot: { fl: 6 } }, l: { a: [-86, 7, -13], pole: [0.1, -1, 0], foot: { fl: 80 } } }, arm: { h, pole: [mix(-0.8, 0, k), mix(0, -1, k), 0.35] }, mus: ["glute"], bias: { arm: 4, legr: 6 } });
  }

  /** Schmetterling: Fußsohlen aneinander, Knie sinken nach außen, Oberkörper kommt mit geradem Rücken vor. */
  function butterflyStretch(k) {
    const sc = scene({ yaw: 62, pitch: 22, s: 1.75, x: 168, y: 170 }).floor(60).mat(-22, 62, 58);
    return sc.person({ P: [0, 9, 0], lean: mix(2, 32, k), head: mix(0, 26, k), leg: { a: [33, 8, 5.2], pole: [0, mix(0.55, 0.14, k), 1], foot: { fl: 0 } }, arm: { h: [42, 13, 6], pole: [-0.4, 0.1, 1] }, mus: ["add"], bias: { arm: 8 } });
  }

  /** Wadendehnung: hinteres Bein, Ferse am Boden. k 0 = stehen, 1 = Knie gestreckt, 2 = Knie gebeugt. */
  function calfStretch(k) {
    const L = [{ P: [4, 94, 0], lean: 4, b: [-4, 8], f: [2, 8], h: [62, 128] }, { P: [20, 83, 0], lean: 28, b: [-25, 8], f: [44, 8], h: [84, 126] }, { P: [16, 73, 0], lean: 24, b: [-12, 8], f: [44, 8], h: [84, 120] }];
    const q = poseAt(L, k), sc = scene({ yaw: 20, pitch: 7, s: 1.06, x: 122, y: 206 }).floor();
    sc.wall(90, 188, { bias: -80 });
    if (k >= 1) sc.arrow([q.b[0] - 9, 40, 12], [q.b[0] - 9, 14, 12]);
    return sc.person({ P: q.P, lean: q.lean, head: q.lean - 4, legs: { r: { a: [q.b[0], q.b[1], 10], pole: [1, 0.1, 0], foot: {} }, l: { a: [q.f[0], q.f[1], -10], pole: [1, 0.3, 0], foot: {} } }, arm: { h: [q.h[0], q.h[1], 17], pole: [-0.2, -1, 0.3] }, mus: [k > 1.5 ? "soleus:r" : "calf:r"] });
  }

  /** Einbeinstand auf dem rechten Bein. */
  function oneLeg(k) {
    const sc = scene({ yaw: 40, pitch: 8, s: 1.08, x: 154, y: 206 }).floor();
    return sc.person({ P: [0, 95, mix(0, 6, k)], lean: 1, head: 0, legs: { r: { a: [-2, 8, 9], pole: [1, 0, 0], foot: { out: 6 } }, l: { a: mix([-2, 8, -10], [-2, 46, -9], k), pole: [1, 0.2, 0], foot: { pitch: mix(0, 26, k) } } }, arm: { up: [0.08, -1, mix(0.12, 0.5, k)], fo: [0.24, -1, mix(0.06, 0.36, k)] }, mus: ["glute", "calf:r"] });
  }

  register([
    { id: "seatedFold", match: /Sitzende Vorbeuge/i, title: "Sitzende Vorbeuge", muscles: "Beinrückseite, unterer Rücken", stretch: true, hold: true, phases: hold("Aufrecht sitzen, Beine gestreckt, Zehen zu dir", "Aus der Hüfte nach vorn beugen", "Halten: ruhig atmen, der Rücken bleibt lang", "Langsam wieder aufrichten"), draw: seatedFold,
      steps: ["Beine gestreckt, Rücken lang machen.", "Aus der Hüfte nach vorn, Hände zu den Füßen oder ans Schienbein.", AS_PLANNED], tips: [STRETCH, "Kommst du nicht an die Füße, beug die Knie leicht."] },
    { id: "lyingHam", match: /Beinrückseite in Rückenlage/i, title: "Beinrückseite in Rückenlage", muscles: "Beinrückseite", stretch: true, hold: true, sides: true, phases: hold("Rückenlage, beide Beine liegen flach", "Ein Bein nach oben strecken", "Halten: Zehen zu dir, das andere Bein bleibt liegen", "Bein langsam ablegen, dann Seite wechseln"), draw: lyingHam,
      steps: ["Auf den Rücken legen, ein Bein bleibt am Boden.", "Das andere Bein senkrecht nach oben strecken, mit den Händen hinter dem Oberschenkel halten.", AS_PLANNED, "Dann die andere Seite."], tips: [STRETCH, "Kommst du nicht hin, nimm ein Handtuch oder Band um den Fuß."] },
    { id: "heelSit", match: /Fersensitz/i, title: "Fersensitz mit Beckenheben", muscles: "vorderer Oberschenkel, Hüftbeuger", stretch: true, hold: true, phases: hold("Auf die Fersen setzen, Hände hinten auf den Boden", "Po fest anspannen und das Becken hochschieben", "Halten: Knie, Hüfte und Schulter in einer Linie", "Langsam zurück auf die Fersen"), draw: (k, q) => heelSit(k, q.i === 1),
      steps: ["Setz dich auf die Fersen, der Fußrücken liegt am Boden.", "Stütz die Hände hinter dir ab und schieb das Becken nach oben.", AS_PLANNED], tips: ["Kein Hohlkreuz, der Po bleibt fest.", "Drückt es im Knie, leg ein Kissen auf die Fersen oder lass die Übung weg."] },
    { id: "ninetyNinety", match: /90\s?\/\s?90/i, title: "90/90 Hüftrotation", muscles: "Hüfte: innen und außen drehen", stretch: true, alternate: true, draw: ninety, phases: [
      { s: 1.6, say: "Hinsetzen, Füße breit, Hände hinter dir", k: 0 }, { s: 1.8, say: "Beide Knie zur einen Seite kippen", k: [0, 1] }, { s: 1.4, say: "Beide Knie sind etwa im rechten Winkel", k: 1 },
      { s: 2.8, say: "Knie hoch und zur anderen Seite", k: [1, -1] }, { s: 1.4, say: "Kurz halten, Brust aufrecht", k: -1 }, { s: 1.8, say: "Zurück zur Mitte", k: [-1, 0] }],
      steps: ["Hinsetzen, die Füße stehen breiter als die Hüfte.", "Kipp beide Knie zur selben Seite, die Füße bleiben am Platz.", "Langsam zur anderen Seite wechseln."], tips: ["Ohne Schwung und nur so weit, wie es im Knie angenehm ist."] },
    { id: "pigeon", match: /^Taube|Pigeon/i, not: /Rücken|liegen/i, title: "Taube", muscles: "Gesäß, tiefe Hüftmuskeln", stretch: true, hold: true, sides: true, phases: hold("Ein Schienbein quer vor dich, das andere Bein lang nach hinten", "Mit geradem Rücken nach vorn lehnen", "Halten: auf die Unterarme stützen, ruhig atmen", "Langsam aufrichten, dann Seite wechseln"), draw: pigeon,
      steps: ["Das vordere Knie liegt außen vor der Hüfte, der Unterschenkel quer vor dir.", "Das hintere Bein liegt lang nach hinten, das Becken bleibt gerade.", "Nach vorn lehnen und auf die Unterarme stützen.", AS_PLANNED], tips: ["Hängt der Po in der Luft, leg ein Kissen darunter.", "Kein Schmerz im Knie: sonst den vorderen Fuß näher zum Körper ziehen."] },
    { id: "butterfly", match: /Schmetterling/i, not: /schwimm|liegend/i, title: "Schmetterling", muscles: "Innenseite der Oberschenkel", stretch: true, hold: true, phases: hold("Fußsohlen aneinander, Fersen nah zum Körper", "Knie sinken lassen, mit geradem Rücken vorbeugen", "Halten: ruhig atmen, Knie locker lassen", "Langsam aufrichten"), draw: butterflyStretch,
      steps: ["Aufrecht sitzen, Fußsohlen aneinander, Hände an den Füßen.", "Knie nach außen sinken lassen und aus der Hüfte vorbeugen.", AS_PLANNED], tips: ["Nicht mit den Händen auf die Knie drücken und nicht wippen.", STRETCH] },
    { id: "calfStretch", match: /Wadendehnung/i, not: /sitz|Stufe/i, title: "Wadendehnung an der Wand", muscles: "Waden (gestreckt: oberer Teil, gebeugt: unterer Teil)", stretch: true, hold: true, sides: true, draw: calfStretch, phases: [
      { s: 1.6, say: "Vor die Wand stellen, Hände an die Wand", k: 0 }, { s: 1.8, say: "Ein Bein weit nach hinten stellen", k: [0, 1] },
      { s: 5, say: "Halten: hinteres Knie gestreckt, Ferse am Boden", k: 1, hold: true }, { s: 1.8, say: "Etwas näher ran und das hintere Knie beugen", k: [1, 2] },
      { s: 4, say: "Halten: Knie gebeugt, Ferse bleibt am Boden", k: 2, hold: true }, { s: 1.8, say: "Zurück, dann Seite wechseln", k: [2, 0] }],
      steps: ["Hände an die Wand, ein Bein weit nach hinten, Zehen zeigen nach vorn.", "Zuerst mit gestrecktem Knie halten, die Ferse bleibt unten.", "Dann das hintere Knie beugen und weiter halten.", "Seite wechseln. Die Zeiten stehen im Plan."], tips: ["Hebt die Ferse ab, stell den Fuß näher zur Wand."] },
    { id: "oneLeg", match: /Einbeinstand/i, title: "Einbeinstand", muscles: "Fuß, Wade, seitliches Gesäß", hold: true, sides: true, phases: hold("Aufrecht stehen", "Ein Fuß vom Boden", "Halten: Becken gerade, Blick auf einen festen Punkt", "Fuß absetzen, dann Seite wechseln"), draw: oneLeg,
      steps: ["Steh auf einem Bein, das Knie ist ganz leicht gebeugt.", AS_PLANNED, "Dann die andere Seite."], tips: ["Zu leicht? Augen schließen oder auf ein Kissen stellen."] },
  ]);

  /* ================================================================ Ergometer */

  /** Rudergerät. k: 0 = vorn (Beine gebeugt), 1 = hinten (Griff am Bauch). Reihenfolge Beine, Oberkörper, Arme, zurück umgekehrt. */
  function rowErg(k) {
    const legs = part(k, 0, 0.55), swing = part(k, 0.35, 0.78), pull = part(k, 0.62, 1);
    const P = [mix(-41, -86, legs), 38, 0], lean = mix(26, -20, swing), S = at(P, lean, 52, 0), A = [0, 21];
    const y = 68, far = [S[0] + Math.sqrt(62.5 * 62.5 - (S[1] - y) * (S[1] - y)), y], end = at(P, lean, 33, 9.5), h = mix([far[0], far[1]], [end[0], end[1]], pull);
    const sc = scene({ yaw: 20, pitch: 8, s: 1.2, x: 188, y: 196 }).floor();
    sc.line([[-108, 26, 0], [30, 22, 0]], { w: 5, bias: -30 }); sc.line([[-104, 0, 0], [-104, 25, 0]], { w: 4, bias: -30 });
    sc.box(P[0] - 13, P[0] + 11, 27, 31, -13, 13, { bias: -20 });
    sc.disc([48, 34, 0], [0, 0, 1], 25, { bias: -20 }); sc.disc([48, 34, 0], [0, 0, 1], 5, { bias: -18, fill: "prop" });
    [1, -1].forEach(z => sc.line([[4, 8, z * 10], [15, 31, z * 10]], { w: 4, bias: -6 }));
    sc.line([[38, 56, 0], [h[0], h[1], 0]], { w: 1.8, c: "load", bias: -4 });
    sc.line([[h[0], h[1], -21], [h[0], h[1], 21]], { w: 3.8, c: "load", bias: 14 });
    return sc.person({ P, lean, head: mix(10, -8, swing), leg: { a: [A[0], A[1], 10], pole: [0.15, 1, 0.04], foot: { pitch: mix(-34, -46, legs) } }, arm: { h: [h[0], h[1], 18], pole: [-1, -0.45, 0.45] }, mus: ["quad", "glute", "upback"], bias: { arm: 12 } });
  }

  /** SkiErg: von oben mit Rumpf und Armen nach unten, die Knie geben nur leicht nach. */
  function skiErg(k) {
    const q = poseAt([
      { P: [-4, 95.4, 0], lean: 4, h: [28, 193, 13], pole: [1, -0.3, 0.5] },
      { P: [-13, 88, 0], lean: 26, h: [38, 137, 14], pole: [0.1, -1, 0.7] },
      { P: [-22, 78, 0], lean: 47, h: [-5, 65, 22], pole: [-1, -0.2, 0.3] }], k * 2);
    const sc = scene({ yaw: 28, pitch: 6, s: 0.96, x: 134, y: 208 }).floor();
    sc.box(60, 74, 0, 206, -13, 13, { bias: -60 }); sc.disc([67, 178, 16], [0, 0, 1], 15, { bias: -50 });
    both(q.h).forEach(h => { sc.line([[58, 202, 7 * Math.sign(h[2])], h], { w: 1.5, c: "load", bias: 4 }); sc.line([add(h, [-3, 3, 0]), add(h, [4, -4, 0])], { w: 4, c: "load", bias: 14 }); });
    return sc.person({ P: q.P, lean: q.lean, head: q.lean * 0.7, leg: { a: [-4, 8, 10], pole: [1, 0, 0.05], foot: { out: 4 } }, arm: { h: q.h, pole: q.pole }, mus: ["lat", "tri", "abs"], bias: { arm: 8 } });
  }

  /* ================================================================ Sprünge */

  /** Seilspringen: das Seil kommt von hinten über den Kopf und vorn herunter, unten sind die Füße in der Luft. t = Umdrehung. */
  function rope(t) {
    const w = (t % 1) * 2 * Math.PI;                                    // 0 = über dem Kopf, halbe Umdrehung = unter den Füßen
    const air = Math.max(0, -Math.cos(w) - 0.25) / 0.75, y = 11 * air, pitch = mix(10, 30, air), b = ankleOnBall([10, 3.4 + y, 0], pitch);
    const P = [0, b[1] + mix(84.5, 87.4, clamp01(air * 1.6)), 0], H = [12, P[1] + 7, 37], sc = scene({ yaw: 40, pitch: 5, s: 0.96, x: 160, y: 208 }).floor();
    const R = mix(104, H[1] - 1.2, air), pts = [];
    for (let i = 0; i <= 28; i++) { const u = (i / 28) * Math.PI, rr = R * Math.pow(Math.sin(u), 0.72); pts.push([H[0] + rr * Math.sin(w) * 0.9 - 6 * Math.sin(u), Math.max(1, H[1] + rr * Math.cos(w)), H[2] * Math.cos(u) * (1 + 0.25 * Math.sin(u))]); }
    const cut = (a, e, bias) => sc.line(pts.slice(a, e + 1), { w: 1.9, c: "load", bias });
    for (let i = 0; i < 28; i += 4) cut(i, i + 4, i > 4 && i < 20 && air > 0.6 ? 40 : 0);
    both(H).forEach(h => sc.line([add(h, [-4, 0, 0]), add(h, [5, 0, 0])], { w: 4.4, c: "load", bias: 10 }));
    return sc.person({ P, lean: 2, head: 0, leg: { a: [b[0], b[1], 6], pole: [1, 0, 0], foot: { pitch } }, arm: { h: H, pole: [-1, -0.2, 0.2] }, mus: ["calf"], bias: { arm: 6 } });
  }

  /** Boxjump: Ablauf als Liste von Haltungen, k = Nummer der Haltung. */
  const BOX = { x: 46, h: 48 };
  const BJ = (() => {
    const top = BOX.h, L = (x, y, p) => ({ a: [x, y, 0], p: p || 0 });
    const q = (P, lean, r, l, h, e) => ({ P: [P[0], P[1], 0], lean, r, l, h, e: e || [-0.6, -1, 0.3] });
    return [
      q([0, 95.6], 2, L(0, 8), L(0, 8), [6, 86, 24]),                                             // 0 stehen
      q([-20, 66], 40, L(0, 8), L(0, 8), [-24, 76, 26], [-0.6, 0.6, 0.6]),                       // 1 Schwung holen
      q([8, 105], 12, L(2, 18, 48), L(2, 18, 48), [48, 150, 22], [0.2, -1, 0.4]),                // 2 Absprung
      q([38, 112], 24, L(46, top + 27, 8), L(46, top + 27, 8), [78, 138, 22], [0.2, -1, 0.4]),   // 3 Flug
      q([46, top + 60], 34, L(68, top + 8), L(68, top + 8), [104, 118, 22], [0, -1, 0.4]),       // 4 weiche Landung
      q([68, top + 95.6], 2, L(68, top + 8), L(68, top + 8), [74, top + 86, 24]),                // 5 aufrichten
      q([46, top + 78], 18, L(34, top + 22, 16), L(64, top + 8), [66, top + 78, 26]),            // 6 ein Fuß nach hinten
      q([22, 90], 14, L(12, 14, 34), L(62, top + 8), [40, 82, 26]),                              // 7 fast unten
      q([10, 93], 6, L(4, 8), L(24, top + 16, 20), [18, 88, 25]),                                // 8 steht, zweiter Fuß löst sich
      q([0, 95.6], 2, L(0, 8), L(0, 8), [6, 86, 24]),                                             // 9 stehen
    ];
  })();
  function boxJump(k) {
    const q = poseAt(BJ, k), sc = scene({ yaw: 20, pitch: 7, s: 0.8, x: 112, y: 208 }).floor();
    sc.box(BOX.x, BOX.x + 56, 0, BOX.h, -28, 28, { bias: -50 });
    const leg = (f, z) => ({ a: [f.a[0], f.a[1], z], pole: [1, 0.3, 0.06 * z / 10], foot: { pitch: f.p } });
    return sc.person({ P: q.P, lean: q.lean, head: q.lean * 0.4, legs: { r: leg(q.r, 10), l: leg(q.l, -10) }, arm: { h: q.h, pole: q.e }, mus: ["quad", "glute", "calf"] });
  }

  /** Sprung-Ausfallschritt: der hintere Fuß liegt auf der Bank, das vordere Bein springt. */
  function splitJump(k) {
    const q = poseAt([
      { P: [-22, 56, 0], lean: 14, y: 0, p: 0, r: [12, 62], l: [-16, 58] },
      { P: [-12, 94.5, 0], lean: 5, y: 5, p: 30, r: [-6, 86], l: [14, 96] },
      { P: [-12, 104, 0], lean: 4, y: 15, p: 34, r: [-8, 96], l: [18, 108] }], k);
    const f = ankleOnBall([11.5, 3.4 + q.y * 0.9, 0], q.p), sc = scene({ yaw: 22, pitch: 8, s: 0.98, x: 186, y: 206 }).floor();
    sc.box(-104, -70, 34, 41, -24, 24, { bias: -40 }); sc.box(-92, -82, 0, 34, -14, 14, { bias: -60 });
    return sc.person({ P: q.P, lean: q.lean, head: 2, legs: { r: { a: [f[0], f[1], 9], pole: [1, 0.2, 0], foot: { pitch: q.p } }, l: { a: [-78, 48, -9], pole: [0.35, -1, 0], foot: { fl: mix(45, 88, clamp01(k)) } } },
      arms: { r: { h: [q.r[0], q.r[1], 24], pole: [-1, -0.3, 0.2] }, l: { h: [q.l[0], q.l[1], -24], pole: [-1, -0.3, -0.2] } }, mus: ["quad:r", "glute"], bias: { arm: 4 } });
  }

  const ERG = /Aufwärm|Einroll|Ausroll|Einfahr|Ausfahr| oder /i;

  register([
    { id: "rowErg", match: /Rudern|Ruderg|Ruderergo/i, not: new RegExp(ERG.source + "|Kabel|Maschine|hantel|vorgebeugt|sitz|T-Bar|Rücken|einarmig|TRX|Ringe|Ski", "i"), title: "Rudergerät", muscles: "Beine, Gesäß, Rücken", draw: rowErg, phases: [
      { s: 0.7, say: "Vorn: Unterschenkel senkrecht, Arme lang", k: 0 },
      { s: 1.7, say: "Zuerst die Beine drücken, dann Oberkörper, dann Arme", k: [0, 1], e: LIN, still: 0.45 },
      { s: 0.6, say: "Hinten: Griff unter der Brust, Oberkörper leicht zurück", k: 1 },
      { s: 2.4, say: "Zurück andersherum: Arme, Oberkörper, zuletzt die Knie", k: [1, 0], e: LIN, still: 0.45 }],
      steps: ["Vorn: Knie gebeugt, Arme lang, Oberkörper leicht nach vorn.", "Ziehen: Beine, Oberkörper, Arme.", "Zurück: Arme, Oberkörper, Beine. Der Rückweg dauert länger als das Ziehen."], tips: ["Die meiste Kraft kommt aus den Beinen.", "Die Knie erst beugen, wenn der Griff über sie hinweg ist."] },
    { id: "skiErg", match: /Ski ?Erg/i, not: new RegExp(ERG.source + "|Ruder", "i"), title: "SkiErg", muscles: "Rücken, Trizeps, Bauch", draw: skiErg, phases: [
      { s: 0.6, say: "Oben: Hände über dem Kopf, Körper lang", k: 0 },
      { s: 1.1, say: "Mit Bauch und Armen nach unten ziehen, Knie geben leicht nach", k: [0, 1], e: LIN },
      { s: 0.5, say: "Unten: Hände neben den Oberschenkeln", k: 1 },
      { s: 1.5, say: "Aufrichten, die Arme kommen vor dem Körper hoch", k: [1, 0] }],
      steps: ["Hüftbreit stehen, die Hände sind über dem Kopf.", "Zieh mit Oberkörper und Armen zugleich nach unten. Die Ellbogen sind leicht gebeugt.", "Richte dich auf und bring die Arme locker wieder hoch."], tips: ["Die Kraft kommt aus dem ganzen Oberkörper, nicht nur aus den Armen.", "Keine tiefe Kniebeuge machen."] },
    { id: "rope", match: /Seilspring|Springseil/i, title: "Seilspringen", muscles: "Waden, Füße", draw: rope, phases: [
      { s: 2.4, say: "Kleine Sprünge auf den Fußballen", k: [0, 2], e: LIN }, { s: 2.4, say: "Das Seil dreht sich aus den Handgelenken", k: [0, 2], e: LIN }],
      stills: [[0.001, "Seil oben: weich auf den Fußballen stehen"], [0.0625, "Seil vorn: gleich abspringen"], [0.125, "Seil unten: nur wenige Zentimeter springen"], [0.1875, "Seil hinten: leise auf den Fußballen landen"]],
      steps: ["Ellbogen nah am Körper, Hände auf Hüfthöhe.", "Nur so hoch springen, dass das Seil durchpasst.", "Leise landen, die Fersen setzen kaum auf."], tips: ["Der Boden ist heiß: so kurz wie möglich berühren.", "Zieht es an der Achillessehne, hör auf."] },
    { id: "boxJump", match: /Box ?jump|Boxsprung|Boxsprünge/i, title: "Boxjump", muscles: "Oberschenkel, Gesäß, Waden", draw: boxJump, phases: [
      { s: 0.9, say: "Vor die Box stellen", k: 0 }, { s: 0.9, say: "Leicht in die Hocke, Arme schwingen nach hinten", k: [0, 1], still: 1 }, { s: 0.45, say: "Kräftig abspringen, Arme nach vorn oben", k: [1, 2], still: 1 },
      { s: 0.75, say: "Knie hoch und leise auf der Box landen", k: [2, 4], e: LIN, still: 1 }, { s: 1, say: "Ganz aufrichten", k: [4, 5], still: 1 }, { s: 0.5, say: "Oben kurz stehen", k: 5 },
      { s: 2.6, say: "Runtersteigen: ein Fuß nach dem anderen, nicht springen", k: [5, 9], e: LIN, still: 0.5 }],
      steps: ["Stell dich etwa eine Fußlänge vor die Box.", "Schwung holen, abspringen, mit beiden Füßen ganz auf der Box landen.", "Aufrichten, dann heruntersteigen."], tips: ["Runtersteigen schont Achillessehne und Knie.", "Landest du tief in der Hocke, ist die Box zu hoch."] },
    { id: "splitJump", match: /Sprung-?\s?Ausfallschritt/i, title: "Sprung-Ausfallschritt (hinterer Fuß auf der Bank)", muscles: "vorderer Oberschenkel, Gesäß", sides: true, draw: splitJump, phases: [
      { s: 1.1, say: "Unten: vorderer Oberschenkel fast waagerecht", k: 0 }, { s: 0.55, say: "Mit dem vorderen Bein kräftig abspringen", k: [0, 2], e: LIN, still: 1 },
      { s: 0.6, say: "Weich auf dem Fußballen landen", k: [2, 1], still: 1 }, { s: 1.4, say: "Langsam und gerade nach unten", k: [1, 0], still: 0.5 }],
      steps: ["Der hintere Fuß liegt auf der Bank, der vordere steht einen großen Schritt davor.", "Runter, dann mit dem vorderen Bein abspringen.", "Weich landen und wieder absenken. Dann die andere Seite."], tips: ["Nur springen, wenn das Knie ruhig ist.", "Die Bank muss fest stehen."] },
  ]);
})();
